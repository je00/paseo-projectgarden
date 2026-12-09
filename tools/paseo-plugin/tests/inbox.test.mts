import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  afterReopen,
  askCard,
  askOf,
  createInboxStore,
  currentOf,
  discussDraft,
  discussWhat,
  draftKey,
  formTitle,
  inboxDraftLive,
  inboxLookup,
  inboxSubmission,
  lastReply,
  openAskCard,
  INPUT_BORDER,
  INPUT_LINE,
  INPUT_MAX,
  INPUT_MIN,
  initialText,
  inputHeight,
  nonurgentGroups,
  nonurgentNote,
  promptHeight,
  refTarget,
  reopenText,
  resolvedNote,
  savedText,
  submission,
  submitLabel,
} from "../client/inbox-store.ts";
import { createQuestionDrafts, EMPTY_DRAFT, readQuestionDetail, closeQuestionDetail, targetKey, withNote, withOverall } from "../client/question-store.ts";
import { waitingLabel } from "../client/status.ts";
import { contentHeight } from "../client/web.ts";
import { type PgResult } from "../server/pg.ts";
import { type InboxDeps, inboxHandlers } from "../server/inbox.ts";
import {
  type InboxItem,
  inboxDoneRpc,
  inboxEditRpc,
  inboxReopenRpc,
  inboxRespondRpc,
  layersSchema,
  stepDataSchema,
} from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { plainAskToCard } from "../shared/questions.ts";
import { EN, ZH } from "./i18n.mts";

const fixture = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/inbox-protocol.json", import.meta.url), "utf8"));

test("pgtool and the board share the inbox protocol", () => {
  const layers = layersSchema.parse(fixture.layers);
  assert.deepEqual(layers.rows.map(({ stage, status_code }) => [stage, status_code]), [["develop", "waiting"]]);
  assert.deepEqual(layers.overview.waiting.map(({ code, action }) => [code, action?.inbox, action?.rev]), [
    ["inbox-respond", "choose", fixture.layers.overview.waiting[0].action.rev],
    ["inbox-done", "verify", fixture.layers.overview.waiting[1].action.rev],
  ]);
  assert.equal(waitingLabel(EN, "inbox-respond"), "Needs response");
  assert.equal(waitingLabel(ZH, "inbox-respond"), "等你答复");
  const detail = layers.project_details[0]!;
  assert.deepEqual(detail.nonurgent.items.map((item) => item.prompt), ["Check the candidate first"]);
  assert.equal(detail.resolved.count, 1);
  assert.deepEqual(detail.requirements[0]!.resolved, ["scope"]);
  assert.deepEqual(detail.requirements[0]!.steps[0]!.resolved, ["scope"]);
  assert.deepEqual(detail.candidates.steps[0]!.resolved, ["scope"]);

  const step = stepDataSchema.parse(fixture.step_data);
  assert.deepEqual(step.inbox_prerequisites, detail.nonurgent.items);
  assert.deepEqual(step.resolved, detail.resolved.items);
  assert.equal(step.resolved[0]!.response, "Cover both screens.\n\n## Details\nKeep the list.");

  // 提问卡：等待项带整张卡，文字版和旧版 pg 没有这两样是 null；卡认不得只让那一件退成文字版，不让整板读不了
  assert.deepEqual(layers.overview.waiting[0]!.questions, fixture.layers.overview.waiting[0].questions);
  assert.deepEqual([detail.nonurgent.items[0]!.questions, detail.resolved.items[0]!.answers, layers.overview.waiting[1]!.questions], [null, null, null]);
  const broken = structuredClone(fixture.layers);
  broken.overview.waiting[0].questions = { title: "", questions: [] };
  broken.project_details[0].resolved.items[0].answers = { note: 3 };
  const degraded = layersSchema.parse(broken);
  assert.deepEqual([degraded.overview.waiting[0]!.questions, degraded.project_details[0]!.resolved.items[0]!.answers], [null, null]);

  const item = detail.nonurgent.items[0]!;
  const input = { project: detail.id, inbox: item.id };
  assert.equal(inboxDoneRpc.input.safeParse(input).success, false);
  assert.equal(inboxDoneRpc.input.safeParse({ ...input, inbox: "--project", rev: item.rev }).success, false);
});

// ---------- 四个写操作（server/inbox.ts）：只调一次 pg、原文走标准输入、改完重取看板 ----------

interface Call {
  args: string[];
  input: string;
  lang?: string;
}

/** 假的 pg：记下每次调了什么，回 result；找配置、刷新也记下。 */
function fake(result: PgResult = { code: 0, stdout: "", stderr: "" }, config: string | null = "/plans/shop/config.json") {
  const calls: Call[] = [];
  let refreshed = 0;
  const deps: InboxDeps = {
    config: async () => config,
    run: async (args, input, lang) => {
      calls.push({ args, input, ...(lang ? { lang } : {}) });
      return result;
    },
    refresh: async () => {
      refreshed += 1;
    },
  };
  return { deps, calls, refreshed: () => refreshed };
}

const target = { project: "p1", inbox: "pick-export-format", rev: "0123456789ab" };
const args = (op: string) => ["inbox", op, target.inbox, "--rev", target.rev, "--config", "/plans/shop/config.json"];
const verbatim = 'Keep "quotes" `ticks` $HOME | pipe\n\n- second\n```\necho $(whoami)\n```\n';

test("答复：原文一字不改交给标准输入，带看板读到的版本和语言；改完重取看板", async () => {
  const { deps, calls, refreshed } = fake();
  const out = await inboxHandlers(deps).respond({ ...target, text: verbatim, lang: "en" });
  assert.deepEqual(out, { ok: true, error: null });
  assert.deepEqual(calls, [{ args: args("respond"), input: verbatim, lang: "en" }]);
  assert.equal(refreshed(), 1);
});

test("答复空着或只有空白：不调 pg、不刷新，回「先写答复」", async () => {
  for (const text of ["", "  \n\t\n"]) {
    const { deps, calls, refreshed } = fake();
    assert.deepEqual(await inboxHandlers(deps).respond({ ...target, text }), { ok: false, error: problem("inbox-response-empty") });
    assert.deepEqual(calls, []);
    assert.equal(refreshed(), 0);
  }
});

test("办完：备注可不写（标准输入空着），写了原样交；修改原样交；撤回标准输入空着", async () => {
  const { deps, calls } = fake();
  const inbox = inboxHandlers(deps);
  await inbox.done(target);
  await inbox.done({ ...target, note: "" });
  await inbox.done({ ...target, note: verbatim });
  await inbox.edit({ ...target, text: verbatim });
  await inbox.reopen(target);
  assert.deepEqual(calls, [
    { args: args("done"), input: "" },
    { args: args("done"), input: "" },
    { args: args("done"), input: verbatim },
    { args: args("edit"), input: verbatim },
    { args: args("reopen"), input: "" },
  ]);
});

test("提问卡的答复：结构化答复整份 JSON 经标准输入交给 --answers -；什么都没答不调 pg", async () => {
  const reply = { answers: [{ id: "display", choices: ["Stack"], note: verbatim }], note: "Later" };
  const { deps, calls } = fake();
  const inbox = inboxHandlers(deps);
  await inbox.respond({ ...target, answers: reply });
  await inbox.edit({ ...target, answers: reply });
  assert.deepEqual(calls, ["respond", "edit"].map((op) => ({ args: [...args(op), "--answers", "-"], input: JSON.stringify(reply) })));
  const empty = fake();
  assert.deepEqual(await inboxHandlers(empty.deps).respond({ ...target, answers: { answers: [], note: " " } }), { ok: false, error: problem("inbox-response-empty") });
  assert.deepEqual(empty.calls, []);
});

test("pg 拒了（这件事刚变过）：回 pg 的原话，不重试，照样重取看板", async () => {
  const refused = "This item changed after you viewed it. Refresh and try again.";
  const { deps, calls, refreshed } = fake({ code: 1, stdout: "", stderr: refused });
  const out = await inboxHandlers(deps).edit({ ...target, text: "x" });
  assert.equal(out.ok, false);
  assert.ok(out.error?.detail?.includes(refused), JSON.stringify(out.error));
  assert.equal(calls.length, 1);
  assert.equal(refreshed(), 1);
});

test("只写计划仓：四个写操作碰都不碰 Paseo（不起会话、不给会话发消息）", async () => {
  const touched: string[] = [];
  const paseo = new Proxy({}, {
    get(_target, key) {
      touched.push(String(key));
      throw new Error(`碰了 Paseo：${String(key)}`);
    },
  });
  const { deps, calls } = fake();
  const inbox = inboxHandlers(deps) as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<{ ok: boolean }>>;
  for (const [op, input] of [
    ["respond", { ...target, text: "x" }],
    ["done", { ...target, note: "x" }],
    ["edit", { ...target, text: "x" }],
    ["reopen", target],
  ] as const) {
    assert.equal((await inbox[op]!(input, paseo)).ok, true, op);
  }
  assert.deepEqual(touched, []);
  assert.equal(calls.length, 4);
});

test("本机没有这个项目：不调 pg，回项目不在本机", async () => {
  const { deps, calls } = fake(undefined, null);
  const out = await inboxHandlers(deps).reopen(target);
  assert.equal(out.ok, false);
  assert.equal(out.error?.code, "project-not-local");
  assert.deepEqual(calls, []);
});

test("四个写操作的入参：都要版本；答复、修改要原文或结构化答复，办完的备注可不写，撤回没有原文", () => {
  for (const rpc of [inboxRespondRpc, inboxEditRpc]) {
    assert.equal(rpc.input.safeParse({ ...target, text: "x" }).success, true, rpc.name);
    assert.equal(rpc.input.safeParse({ ...target, answers: { answers: [], note: "x" } }).success, true, rpc.name);
    assert.equal(rpc.input.safeParse({ ...target, answers: { note: "x" } }).success, false, rpc.name);
    assert.equal(rpc.input.safeParse(target).success, false, rpc.name);
    assert.equal(rpc.input.safeParse({ project: "p1", inbox: target.inbox, text: "x" }).success, false, rpc.name);
  }
  assert.equal(inboxDoneRpc.input.safeParse(target).success, true);
  assert.equal(inboxDoneRpc.input.safeParse({ ...target, note: "x" }).success, true);
  assert.equal(inboxReopenRpc.input.safeParse(target).success, true);
  assert.equal(new Set([inboxRespondRpc, inboxDoneRpc, inboxEditRpc, inboxReopenRpc].map((rpc) => rpc.name)).size, 4);
});

// ---------- 弹窗的状态和算法（client/inbox-store.ts） ----------

const asked: InboxItem = {
  id: "pick-export-format",
  kind: "ask",
  blocks: [],
  refs: [],
  created: "2026-12-01",
  rev: "0123456789ab",
  prompt: "Shut the old export down too?",
  response: null,
  resolved_at: null,
  questions: null,
  answers: null,
};
const todo: InboxItem = { ...asked, id: "rotate-key", kind: "todo", prompt: "Rotate the deploy key" };
const card = {
  title: "Pick a display",
  detail: "Both can be switched later.",
  questions: [{ id: "display", title: "Default?", kind: "single" as const, options: [{ label: "Stack", recommended: true }, { label: "Columns" }] }],
};
const carded: InboxItem = { ...asked, id: "choose", questions: card };
const stack = { answers: [{ id: "display", choices: ["Stack"] }] };

test("办完和改备注才用文字弹窗：备注空着照交、原文不修剪，改备注走 edit", () => {
  const done = askOf(todo, "p1", "Alpha");
  assert.deepEqual(submission(done, ""), { op: "done", project: "p1", inbox: todo.id, rev: todo.rev, note: "" });
  assert.deepEqual(submission(done, "  Rotated.\n"), { op: "done", project: "p1", inbox: todo.id, rev: todo.rev, note: "  Rotated.\n" });
  assert.deepEqual(submission(askOf(todo, "p1", "Alpha", true), ""), { op: "edit", project: "p1", inbox: todo.id, rev: todo.rev, text: "" });
});

test("等你答复一律开提问卡：结构化的照卡，文字版适配成一题开放卡；结构化的交 answers，文字版把那一题的回答当原文交", () => {
  const plainAsk = askOf(asked, "p1", "Alpha");
  const cardAsk = askOf(carded, "p1", "Alpha");
  assert.deepEqual([askCard(plainAsk), askCard(cardAsk)], [plainAskToCard(asked.prompt, "Alpha"), card]);
  const base = { project: "p1", rev: asked.rev };
  assert.deepEqual(inboxSubmission(cardAsk, stack), { op: "respond", ...base, inbox: "choose", answers: stack });
  assert.deepEqual(inboxSubmission(plainAsk, { answers: [{ id: "response", note: "Yes." }] }), { op: "respond", ...base, inbox: asked.id, text: "Yes." });
  // 修改：上次作答（文字版从答复原文还原）
  const answered = { ...carded, answers: { ...stack, note: "n" }, response: "Q1: Stack", resolved_at: 1 };
  const plainEdit = askOf({ ...asked, response: "Yes.", resolved_at: 1 }, "p1", "Alpha", true);
  assert.deepEqual([lastReply(askOf(answered, "p1", "Alpha", true)), lastReply(plainEdit), lastReply(plainAsk)], [
    answered.answers,
    { answers: [{ id: "response", note: "Yes." }] },
    null,
  ]);
  assert.deepEqual(inboxSubmission(plainEdit, { answers: [{ id: "response", note: "No." }] }), { op: "edit", ...base, inbox: asked.id, text: "No." });
});

test("打开提问卡：整轮弹窗开收件箱那件；修改时修改那份草稿空着才用上次作答预填；撤回后修改那份清掉、上次作答进待答那份", () => {
  const drafts = createQuestionDrafts();
  const edit = askOf({ ...carded, answers: stack, resolved_at: 1 }, "p1", "Alpha", true);
  const respond = askOf(carded, "p1", "Alpha");
  const key = (ask: typeof edit) => targetKey({ kind: "inbox", ask });
  assert.deepEqual([key(respond), key(edit)], ["inbox:p1/choose/resolve", "inbox:p1/choose/edit"]);
  openAskCard(edit, drafts);
  const shown = readQuestionDetail();
  assert.deepEqual([shown.open, shown.mode, shown.round?.title, shown.target], [true, "round", card.title, { kind: "inbox", ask: edit }]);
  assert.deepEqual(drafts.read(key(edit)).choices, { display: ["Stack"] });
  drafts.update(key(edit), (d) => ({ ...d, choices: { display: ["Columns"] } }));
  openAskCard(edit, drafts);
  assert.deepEqual(drafts.read(key(edit)).choices, { display: ["Columns"] }, "改了一半的不盖");
  closeQuestionDetail();
  afterReopen(createInboxStore(), edit, drafts);
  assert.deepEqual([drafts.read(key(edit)), drafts.read(key(respond)).choices], [EMPTY_DRAFT, { display: ["Stack"] }]);
  // 文字版撤回：答复原文回到那一题
  afterReopen(createInboxStore(), askOf({ ...asked, response: "Yes.", resolved_at: 1 }, "p1", "Alpha", true), drafts);
  assert.equal(drafts.read(`inbox:p1/${asked.id}/resolve`).notes.response, "Yes.");
});

test("等你去办的草稿：关窗留着、按处理和改备注分开存；改备注预填原来的备注；撤回后原备注进办完那份", () => {
  const store = createInboxStore();
  const ask = askOf(todo, "p1", "Alpha");
  const edit = askOf({ ...todo, response: "Rotated." }, "p1", "Alpha", true);
  assert.notEqual(draftKey(ask), draftKey(edit));
  assert.equal(initialText(store, ask), "");
  assert.equal(initialText(store, edit), "Rotated.");

  store.ask(ask);
  const first = store.get().seq;
  store.keep(draftKey(ask), "half a sentence");
  store.close();
  assert.equal(store.get().form, null);
  store.ask(ask);
  assert.equal(store.get().seq, first + 1);
  assert.equal(initialText(store, ask), "half a sentence");

  store.keep(draftKey(edit), "Rotated, but");
  assert.equal(initialText(store, edit), "Rotated, but");
  afterReopen(store, edit, createQuestionDrafts());
  assert.equal(initialText(store, ask), "Rotated.");
  assert.equal(initialText(store, edit), "Rotated.");
  // 办完没写备注的撤回：不留空草稿
  const bare = { ...todo, id: "bare" };
  afterReopen(store, askOf(bare, "p1", "Alpha", true), createQuestionDrafts());
  assert.equal(store.draft(draftKey(askOf(bare, "p1", "Alpha"))), undefined);
});

test("弹窗开关通知订阅者；退订以后不再通知", () => {
  const store = createInboxStore();
  let heard = 0;
  const stop = store.subscribe(() => {
    heard += 1;
  });
  store.ask(askOf(asked, "p1", "Alpha"));
  store.askReopen(askOf(asked, "p1", "Alpha", true));
  store.closeReopen();
  stop();
  store.close();
  assert.equal(heard, 3);
});

test("输入框照内容撑高 96 到 200；宽屏事项区跟窗口高矮走，120 到 280", () => {
  assert.equal(inputHeight(0), INPUT_MIN);
  assert.equal(inputHeight(150.2), 153);
  assert.equal(inputHeight(5000), INPUT_MAX);
  // 网页端内容比框矮时报框高减边框：照它算出来还是原来的高，不会一画一缩撞上 React 的更新上限
  for (let height = INPUT_MIN; height <= INPUT_MAX; height += 1) assert.equal(inputHeight(height - INPUT_BORDER), height);
  assert.equal(promptHeight(400), 120);
  assert.equal(promptHeight(700), 195);
  assert.equal(promptHeight(1400), 280);
});

/** 假的网页端想法框：一行折 26 个字，不带换行符；scrollHeight 跟浏览器一样，字比框里矮时报框里的高。 */
function fakeBox(text: string, box: number, scrollTop = 0) {
  return {
    value: text,
    style: { height: `${box}px` },
    scrollTop,
    get scrollHeight() {
      return Math.max(Math.ceil(this.value.length / 26 || 1) * INPUT_LINE + 16, parseFloat(this.style.height) - INPUT_BORDER);
    },
  };
}

test("框高照字全部要多高（网页端压到 0 量）：不带换行、折成几行的字删一个字，框高不低于字高（12-02 复现缩成一行高）", () => {
  // 用 inboxInput 样式、1 到 5 行的框（当时的想法框）
  const IDEA_BOX = { min: INPUT_LINE + 16 + INPUT_BORDER, max: 5 * INPUT_LINE + 16 + INPUT_BORDER };
  const fit = (node: ReturnType<typeof fakeBox>) => inputHeight(contentHeight(node) ?? 0, IDEA_BOX);
  for (const lines of [2, 3, 4]) {
    const full = lines * INPUT_LINE + 16 + INPUT_BORDER;
    const node = fakeBox("字".repeat(lines * 26 - 10), full);
    node.value = node.value.slice(0, -1);
    assert.equal(fit(node), full, `${lines} 行`);
    node.style.height = `${IDEA_BOX.min}px`;
    assert.equal(fit(node), full, `${lines} 行，框已被压成一行高`);
  }
  // 顶到 5 行删到 4 行跟着缩、删空回一行高；超过 5 行框高不变，量完放回原高和滚动位置
  const node = fakeBox("字".repeat(4 * 26), IDEA_BOX.max);
  assert.equal(fit(node), IDEA_BOX.max - INPUT_LINE);
  node.value = "";
  assert.equal(fit(node), IDEA_BOX.min);
  const long = fakeBox("字".repeat(7 * 26), IDEA_BOX.max, 40);
  assert.deepEqual([fit(long), long.style.height, long.scrollTop], [IDEA_BOX.max, `${IDEA_BOX.max}px`, 40]);
  // 手机原生端的框不在这里量（照 onContentSizeChange）
  assert.equal(contentHeight({ scrollHeight: 76, scrollTop: 0 }), null);
});

test("提交被拒后看这件事现在的样子：还在等你给新版本和全文，不在这一状态了是 null", () => {
  const pending = { ...asked, rev: "111111111111", prompt: "Shut it down? (updated)" };
  const resolved = { ...todo, rev: "222222222222", response: "ok", resolved_at: 1 };
  const data = {
    rows: [{ project: "p1", action: { id: "inbox-respond", inbox: "row-only", rev: "333333333333" } }],
    overview: { waiting: [{ project: "p1", action: { id: "inbox-respond", inbox: "blocking", rev: "444444444444" }, detail: "Blocking?", questions: card }] },
    project_details: [{ id: "p1", nonurgent: { count: 1, items: [pending] }, resolved: { count: 1, items: [resolved] } }],
  } as never;
  assert.deepEqual(currentOf(data, askOf(asked, "p1", "Alpha")), { rev: pending.rev, prompt: pending.prompt, questions: null });
  assert.deepEqual(currentOf(data, askOf(todo, "p1", "Alpha", true)), {
    rev: resolved.rev,
    prompt: resolved.prompt,
    questions: null,
    edit: { response: "ok", answers: null },
  });
  // 处理过了就不在等你；撤回了、消化了就不在待消化
  assert.equal(currentOf(data, askOf(todo, "p1", "Alpha")), null);
  assert.equal(currentOf(data, askOf(asked, "p1", "Alpha", true)), null);
  assert.equal(currentOf(data, askOf(asked, "p2", "Alpha")), null);
  assert.equal(currentOf(null, askOf(asked, "p1", "Alpha")), null);
  const blocking = { ...asked, id: "blocking" };
  assert.deepEqual(currentOf(data, askOf(blocking, "p1", "Alpha")), { rev: "444444444444", prompt: "Blocking?", questions: card });
  const rowOnly = { ...asked, id: "row-only" };
  assert.deepEqual(currentOf(data, askOf(rowOnly, "p1", "Alpha")), { rev: "333333333333", prompt: asked.prompt, questions: null });
  // 行上的「答复」只带短名：到等你的事、项目的待跟进、行上的待跟进里找全文和提问卡
  assert.deepEqual(inboxLookup(data, "p1", "blocking"), { prompt: "Blocking?", questions: card });
  assert.deepEqual(inboxLookup(data, "p1", pending.id), { prompt: pending.prompt, questions: null });
  assert.equal(inboxLookup(data, "p1", "row-only"), null);
});

describe("看板刷新收掉用不着的收件箱草稿", () => {
  const data = {
    projects: [{ id: "p1" }, { id: "p2", error: "unreadable" }],
    rows: [{ project: "p1", nonurgent_items: [{ ...asked, id: "on-row" }] }],
    overview: { waiting: [
      { project: "p1", action: { id: "inbox-respond", inbox: "blocking", rev: "444444444444" } },
      { project: "p1", action: { id: "inbox-done", inbox: "to-do", rev: "444444444444" } },
    ] },
    project_details: [{ id: "p1", nonurgent: { items: [asked] }, resolved: { items: [{ ...asked, id: "answered", resolved_at: 1 }] } }],
  } as never;
  const live = inboxDraftLive(data);
  const cases: [string, string, boolean | undefined][] = [
    ["挡着步的仍待答", "inbox:p1/blocking/resolve", true],
    ["挡着步的等你去办", "inbox:p1/to-do/resolve", true],
    ["待跟进里仍待答", `inbox:p1/${asked.id}/resolve`, true],
    ["行上的待跟进仍待答", "inbox:p1/on-row/resolve", true],
    ["已答复的待答草稿收掉", "inbox:p1/answered/resolve", false],
    ["待消化里的留修改那份", "inbox:p1/answered/edit", true],
    ["不在待消化了的修改草稿收掉", `inbox:p1/${asked.id}/edit`, false],
    ["读不全的项目说不准", "inbox:p2/x/resolve", undefined],
    ["看板里没有的项目说不准", "inbox:p3/x/edit", undefined],
  ];
  for (const [what, key, want] of cases) test(what, () => assert.equal(live(key), want));
  test("弹窗正开着的那份说不准，别的照收", () => {
    const open = inboxDraftLive(data, "inbox:p1/answered/resolve");
    assert.deepEqual([open("inbox:p1/answered/resolve"), open(`inbox:p1/${asked.id}/edit`)], [undefined, false]);
  });
  test("等你去办的文字草稿一起收（讨论会话把事项清掉了也收）", () => {
    const store = createInboxStore();
    const keys = [draftKey(askOf({ ...todo, id: "to-do" }, "p1", "A")), draftKey(askOf(todo, "p1", "A")), draftKey(askOf(todo, "p2", "A"))];
    for (const key of keys) store.keep(key, "half");
    store.prune(live);
    assert.deepEqual(keys.map((key) => store.draft(key)), ["half", undefined, "half"]);
  });
});

test("「讨论」带进会话的草稿：提问卡逐题一行加总备注，文字版只取那一题，没写是 null；弹框标题照卡", () => {
  const plain = askCard(askOf(asked, "p1", "Alpha"));
  const cases: [string, string | null][] = [
    [String(discussDraft(asked, plain.questions, EMPTY_DRAFT, "en")), "null"],
    [String(discussDraft(asked, plain.questions, withNote(EMPTY_DRAFT, "response", " Keep it \n"), "en")), "Keep it"],
    [String(discussDraft(carded, card.questions, withOverall({ ...EMPTY_DRAFT, choices: { display: ["Columns"] } }, "later"), "zh")), "Q1：Columns\n总备注：later"],
    [discussWhat(askOf(carded, "p1", "Alpha")), "Pick a display"],
    [discussWhat(askOf({ ...asked, prompt: "### Old export\nShut it down?" }, "p1", "Alpha")), "Old export"],
  ];
  assert.deepEqual(cases.map(([got]) => got), cases.map(([, want]) => want));
});

test("撤回确认框那一句跟实际一致：答复、备注留作草稿，回到的状态词跟看板上的一样", () => {
  assert.equal(reopenText({ kind: "ask" }), "inbox.reopenAsk");
  assert.equal(reopenText({ kind: "todo", edit: { response: "Rotated." } }), "inbox.reopenTodo");
  assert.equal(reopenText({ kind: "todo", edit: { response: null } }), "inbox.reopenBare");
  for (const i18n of [ZH, EN]) {
    assert.ok(i18n.t("inbox.reopenAsk").includes(waitingLabel(i18n, "inbox-respond")), i18n.lang);
    for (const key of ["inbox.reopenTodo", "inbox.reopenBare"] as const) {
      assert.ok(i18n.t(key).includes(waitingLabel(i18n, "inbox-done")), `${i18n.lang} ${key}`);
    }
    assert.match(i18n.t("inbox.reopenAsk"), /草稿|draft/);
  }
});

test("标题、主按钮、提示、待消化那行的副字：两种语言", () => {
  const ask = { kind: "ask" as const };
  const done = { kind: "todo" as const };
  const edit = { response: null, answers: null };
  assert.deepEqual([formTitle(ZH, {}), formTitle(ZH, { edit })], ["办完", "修改备注"]);
  assert.deepEqual([submitLabel(EN, {}), submitLabel(EN, { edit })], ["Done", "Save"]);
  assert.equal(submitLabel(ZH, { edit }), "保存");
  assert.match(savedText(ZH, ask), /待消化/);
  assert.equal(savedText(EN, { ...done, edit }), "Saved");
  assert.equal(resolvedNote(ZH, [asked, asked, todo]), "已答复 2 · 已办完 1");
  assert.equal(resolvedNote(EN, [todo]), "1 done");
  assert.equal(resolvedNote(EN, [asked]), "1 responded");
  assert.equal(resolvedNote(ZH, []), "");
});

test("待跟进：分组、栏头细分、关联去哪", () => {
  const ask = (id: string) => ({ id, kind: "ask" as const });
  const todo = (id: string) => ({ id, kind: "todo" as const });
  const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
  const cases: [string, { id: string; kind: "ask" | "todo" }[], [string, string[]][], boolean, string, string][] = [
    ["空", [], [], false, "", ""],
    ["只有答复", [ask("a1"), ask("a2")], [["ask", ["a1", "a2"]]], false, "等你答复 2", "Needs response 2"],
    ["只有待办", [todo("t1")], [["todo", ["t1"]]], false, "等你去办 1", "Your to-do 1"],
    [
      "混合：答复在前，组内保序",
      [todo("t1"), ask("a1"), todo("t2"), ask("a2"), todo("t3")],
      [["ask", ["a1", "a2"]], ["todo", ["t1", "t2", "t3"]]],
      true,
      "等你答复 2 · 等你去办 3",
      "Needs response 2 · Your to-do 3",
    ],
  ];
  for (const [name, items, groups, headed, zh, en] of cases) {
    const got = nonurgentGroups(items);
    assert.deepEqual(got.groups.map((group) => [group.kind, ids(group.items)]), groups, name);
    assert.equal(got.headed, headed, name);
    assert.equal(nonurgentNote(ZH, items), zh, name);
    assert.equal(nonurgentNote(EN, items), en, name);
  }
  const refs: [{ req: string | null; step: string | null }, ReturnType<typeof refTarget>][] = [
    [{ req: "login", step: null }, { project: "p", req: "login" }],
    [{ req: "login", step: "form" }, { project: "p", req: "login", step: "form" }],
    [{ req: null, step: "typo" }, { project: "p", req: ":fixes", step: "typo" }],
    [{ req: null, step: null }, null],
  ];
  for (const [ref, target] of refs) assert.deepEqual(refTarget("p", ref), target);
});
