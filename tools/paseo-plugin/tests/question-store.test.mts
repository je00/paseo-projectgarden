// 提问卡的本机草稿（client/question-store.ts）：点选、补充说明、已答几题、按推荐填、交上去的答复、主按钮的字、已答摘要、
// 胶囊上的字和弹层的题目导航、填入输入框接在原文后面、按会话和轮次分开存和收、存在这台设备上（载入叠加、停手再存、马上存、冲突重试）、
// 单题详情和整轮弹窗的开、切、收。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { QUESTION_DRAFTS, type QuestionDrafts } from "../shared/layout.ts";
import { askInputSchema, plainAskToCard, questionCardSchema, questionRoundSchema } from "../shared/questions.ts";
import {
  answeredCount,
  appendPrompt,
  askBadge,
  backToQuestionRound,
  clearDraft,
  closeQuestionDetail,
  createQuestionDrafts,
  detailNav,
  draftFromReply,
  drawerHeight,
  EMPTY_DRAFT,
  fillDraft,
  fitDraft,
  hasRecommendation,
  hostQuestionDetail,
  navRows,
  openQuestionDetail,
  openQuestionRound,
  type Later,
  openNote,
  pillLook,
  pruneDrafts,
  QUESTION_SAVE_MS,
  type QuestionDraftSettings,
  type QuestionTarget,
  questionDrafts,
  type QuestionDraft,
  readDraft,
  readQuestionDetail,
  recommendedReply,
  replyOf,
  sessionTarget,
  stepQuestionDetail,
  submitLabel,
  subscribeDrafts,
  summaryOf,
  syncQuestionDetail,
  targetKey,
  toggleChoice,
  updateDraft,
  withNote,
  withOverall,
} from "../client/question-store.ts";
import { questionInput } from "./fixtures.mts";
import { EN, ZH } from "./i18n.mts";

const { questions } = askInputSchema.parse(questionInput);
const [layout, checks, notes] = questions as [(typeof questions)[number], (typeof questions)[number], (typeof questions)[number]];
const draft = (over: Partial<QuestionDraft> = {}): QuestionDraft => ({ ...EMPTY_DRAFT, ...over });

describe("点选和补充说明", () => {
  const cases: [string, QuestionDraft, string, readonly string[] | undefined][] = [
    ["单选换成点的那项", toggleChoice(draft({ choices: { layout: ["Columns"] } }), layout, "Stack"), "layout", ["Stack"]],
    ["单选再点一次取消", toggleChoice(draft({ choices: { layout: ["Stack"] } }), layout, "Stack"), "layout", []],
    ["多选按选项先后排", toggleChoice(draft({ choices: { checks: ["Preview"] } }), checks, "Typecheck"), "checks", ["Typecheck", "Preview"]],
    ["多选再点去掉", toggleChoice(draft({ choices: { checks: ["Typecheck", "Preview"] } }), checks, "Typecheck"), "checks", ["Preview"]],
    ["开放题没有选项", toggleChoice(draft(), notes, "x"), "notes", undefined],
  ];
  for (const [what, out, id, want] of cases) test(what, () => assert.deepEqual(out.choices[id], want));

  test("已答几题：选了项或只写了补充说明都算，空白不算", () => {
    assert.equal(answeredCount(questions, draft()), 0);
    assert.equal(answeredCount(questions, withNote(draft({ choices: { checks: [] } }), "layout", "  ")), 0);
    assert.equal(answeredCount(questions, withNote(draft({ choices: { layout: ["Stack"] } }), "notes", "Ship it")), 2);
  });
});

describe("交上去的答复", () => {
  test("一题没答、没写总备注是 null；只写总备注也能交；部分作答照题目先后", () => {
    assert.equal(replyOf(questions, draft()), null);
    assert.deepEqual(replyOf(questions, withOverall(draft(), " later ")), { answers: [], note: "later" });
    assert.deepEqual(replyOf(questions, withNote(draft({ choices: { checks: ["Preview"] } }), "layout", "only note")), {
      answers: [{ id: "layout", note: "only note" }, { id: "checks", choices: ["Preview"] }],
    });
  });

  test("填入全部推荐只补没答的，答过的（含只写了补充说明的）不动；没得填原样返回", () => {
    const mine = draft({ choices: { checks: ["Preview"] }, notes: { layout: "decide later" } });
    assert.deepEqual(fillDraft(questions, draft()).choices, { layout: ["Stack"], checks: ["Typecheck", "Unit tests"] });
    assert.deepEqual(fillDraft(questions, mine).choices, { checks: ["Preview"] });
    assert.equal(fillDraft(questions, mine), mine);
  });

  test("全部按推荐提交：自己答过的照自己的，只写了补充说明的不补推荐项、说明照发，其余按推荐，总备注照带", () => {
    assert.deepEqual(recommendedReply(questions, draft({ choices: { layout: ["Columns"] }, note: "n" })), {
      answers: [{ id: "layout", choices: ["Columns"] }, { id: "checks", choices: ["Typecheck", "Unit tests"] }],
      note: "n",
    });
    assert.deepEqual(recommendedReply(questions, draft({ notes: { layout: "only note" } }))?.answers[0], { id: "layout", note: "only note" });
    assert.equal(hasRecommendation(questions), true);
    assert.equal(hasRecommendation([notes]), false);
  });

  test("已答的一轮摆回草稿的样子", () => {
    assert.deepEqual(draftFromReply({ answers: [{ id: "layout", choices: ["Stack"], note: "n" }, { id: "notes", note: "t" }], note: "all" }), {
      choices: { layout: ["Stack"] },
      notes: { layout: "n", notes: "t" },
      open: {},
      note: "all",
    });
  });

  const appendCases: [string, string, string][] = [
    ["输入框空着直接放", "", "A"],
    ["只有空白也当空的", "  \n", "A"],
    ["已有字时空一行接在后面", "why?\n", "why?\n\nA"],
  ];
  for (const [what, before, want] of appendCases) test(`填入输入框：${what}`, () => assert.equal(appendPrompt(before, "A"), want));
});

describe("主按钮的字和已答摘要", () => {
  const labels: [string, number, string, string, string][] = [
    ["都答了", 3, "", "Submit answers", "提交回答"],
    ["答了一部分", 1, "n", "Submit answered (1/3)", "提交已答 (1/3)"],
    ["一题没答、只写了总备注", 0, " n ", "Submit note", "提交备注"],
    ["一题没答、总备注只有空白（按钮置灰）", 0, "  ", "Submit answered (0/3)", "提交已答 (0/3)"],
  ];
  for (const [what, answered, note, en, zh] of labels)
    test(`主按钮：${what}`, () => assert.deepEqual([submitLabel(EN, answered, 3, note), submitLabel(ZH, answered, 3, note)], [en, zh]));
  const edits: [number, string, string, string][] = [
    [3, "", "Save changes", "保存修改"],
    [1, "n", "Save answered (1/3)", "保存已答 (1/3)"],
    [0, "n", "Save note", "保存备注"],
  ];
  for (const [answered, note, en, zh] of edits)
    test(`修改待消化的答复，主按钮：${zh}`, () => assert.deepEqual([submitLabel(EN, answered, 3, note, true), submitLabel(ZH, answered, 3, note, true)], [en, zh]));

  const open = plainAskToCard("Clean the old numbers?", "Payment").questions;
  const badges: [string, readonly (typeof questions)[number][], QuestionDraft, string, string, "warn" | "accent"][] = [
    ["没动过", questions, draft(), "待答 3 题", "3 to answer", "warn"],
    ["文字版没动过", open, draft(), "待答 1 题 · 开放", "1 to answer · Open", "warn"],
    ["只展开了补充说明框", questions, draft({ open: { layout: true } }), "待答 3 题", "3 to answer", "warn"],
    ["答了一部分", questions, draft({ choices: { layout: ["Stack"] } }), "已答 1/3 · 待提交", "1/3 answered · submit", "accent"],
    ["只写了总备注", questions, draft({ note: "n" }), "已答 0/3 · 待提交", "0/3 answered · submit", "accent"],
    ["文字版写了", open, draft({ notes: { response: "Yes" } }), "已填满 · 待提交", "All answered · submit", "accent"],
  ];
  for (const [what, qs, d, zh, en, tone] of badges)
    test(`看板摘要的草稿进度：${what}`, () => {
      assert.deepEqual(askBadge(ZH, qs, d), { text: zh, tone });
      assert.equal(askBadge(EN, qs, d).text, en);
    });

  const summaries: [string, (typeof questions)[number], object | undefined, [string, boolean, string | null]][] = [
    ["开放题直接是回答", notes, { id: "notes", note: "Ship it" }, ["Ship it", true, null]],
    ["开放题没答", notes, undefined, ["暂未作答", false, null]],
    ["单选没选、只写了补充说明", layout, { id: "layout", note: "later" }, ["未选选项", false, " · 补充：later"]],
    ["多选选了几项带补充说明", checks, { id: "checks", choices: ["Typecheck", "Preview"], note: "x" }, ["Typecheck、Preview", true, " · 补充：x"]],
    ["单选没答", layout, undefined, ["暂未作答", false, null]],
  ];
  for (const [what, question, answer, [main, chosen, note]] of summaries)
    test(`已答摘要：${what}`, () => assert.deepEqual(summaryOf(ZH, question, answer), { main, chosen, note }));
});

describe("胶囊上的字", () => {
  const pending = { v: 1, round: 2, title: "Round 2", count: 3, project: "p" } as const;
  const cases: [string, QuestionDraft, string, string][] = [
    ["没答照题数", draft(), "3 to answer", "待答 3 题"],
    ["减去本机已答的", draft({ choices: { layout: ["Stack"] }, notes: { notes: "x" } }), "1 to answer", "待答 1 题"],
    ["都答了", draft({ choices: { layout: ["Stack"], checks: ["Preview"] }, notes: { notes: "x" } }), "All answered · submit", "已填满 · 待提交"],
  ];
  for (const [what, d, en, zh] of cases)
    test(what, () => {
      assert.deepEqual(pillLook(EN, pending, d), { label: en, title: "Round 2" });
      assert.equal(pillLook(ZH, pending, d).label, zh);
    });

  test("抽屉限高 0.8 × 窗口高 − 96", () => assert.equal(drawerHeight(844), 579));

  test("弹层的题目导航：答了的写摘要（只写了补充说明的也算），没答的写暂未作答", () => {
    const rows = navRows(ZH, questions, draft({ choices: { checks: ["Typecheck", "Preview"] }, notes: { layout: "later", notes: " " } }));
    assert.deepEqual(rows.map(({ title, answered, summary }) => [title, answered, summary]), [
      ["Layout", true, "未选选项 · 补充：later"],
      ["Checks", true, "Typecheck、Preview"],
      ["Anything else?", false, "暂未作答"],
    ]);
  });
});

/** 假的设置：存成功换 revision、记下存了什么；conflicts 次数内回「别处改过」，那时 onConflict 先跑（模拟别的窗口刚存过）。 */
function settings(values: QuestionDrafts | null, revision = "r1") {
  const it: QuestionDraftSettings & { saves: QuestionDrafts[]; conflicts: number; reloads: number; onConflict?: () => void } = {
    status: values ? "ready" : "loading",
    values: values ?? undefined,
    revision: values ? revision : undefined,
    saves: [],
    conflicts: 0,
    reloads: 0,
    async save(next, at) {
      assert.equal(at, it.revision);
      if (it.conflicts > 0) {
        it.conflicts -= 1;
        it.onConflict?.();
        return false;
      }
      it.saves.push(next);
      it.values = next;
      it.revision = `${it.revision}+`;
      return true;
    },
    async reload() {
      it.reloads += 1;
    },
  };
  return it;
}

/** 手动放的定时器：pending 是排着的毫秒数，run 全放掉。 */
function manual() {
  const queue: { fn: () => void; ms: number; on: boolean }[] = [];
  const later: Later = (fn, ms) => {
    const item = { fn, ms, on: true };
    queue.push(item);
    return () => void (item.on = false);
  };
  return { later, pending: () => queue.filter((i) => i.on).map((i) => i.ms), run: () => queue.splice(0).forEach((i) => i.on && i.fn()) };
}

const noPause = async () => undefined;
const round = (over: Partial<QuestionDrafts["rounds"][string]> = {}) => ({ choices: {}, notes: {}, note: "", ...over });

describe("草稿仓库", () => {
  test("按会话和轮次分开存，改了通知；读到设置后不在待答的轮次收掉，说不准的（undefined）不动", async () => {
    const saved = settings({ rounds: {} });
    questionDrafts.attach(saved);
    let calls = 0;
    const off = subscribeDrafts(() => calls++);
    updateDraft(sessionTarget("a", 1), (d) => toggleChoice(d, layout, "Stack"));
    updateDraft(sessionTarget("b", 1), (d) => withOverall(d, "b"));
    updateDraft(sessionTarget("c", 4), (d) => withOverall(d, "c"));
    updateDraft(sessionTarget("a", 1), (d) => d);
    assert.equal(calls, 3);
    assert.deepEqual(readDraft(sessionTarget("a", 1)).choices, { layout: ["Stack"] });
    assert.equal(readDraft(sessionTarget("a", 2)), EMPTY_DRAFT);
    const pending = { v: 1, title: "t", count: 1, project: "p" } as const;
    pruneDrafts((id) => (id === "a" ? { ...pending, round: 1 } : id === "b" ? { ...pending, round: 2 } : undefined));
    assert.equal(calls, 4);
    assert.equal(readDraft(sessionTarget("b", 1)), EMPTY_DRAFT);
    assert.equal(readDraft(sessionTarget("c", 4)).note, "c");
    clearDraft(sessionTarget("a", 1));
    clearDraft(sessionTarget("c", 4));
    assert.equal(readDraft(sessionTarget("a", 1)), EMPTY_DRAFT);
    assert.equal(calls, 6);
    await questionDrafts.flush();
    assert.deepEqual(saved.values, { rounds: {} }, "清掉的都从设置里删了");
    off();
  });
});

describe("草稿存在这台设备上", () => {
  test("存的设置认不得的当空的，认不得的一轮当空的一轮", () => {
    assert.deepEqual(QUESTION_DRAFTS.schema.parse({ rounds: "x" }), { rounds: {} });
    assert.deepEqual(QUESTION_DRAFTS.schema.parse({ rounds: { "a#1": 3, "a#2": { choices: { q: ["A"] }, notes: 1 } } }), {
      rounds: { "a#1": round(), "a#2": round({ choices: { q: ["A"] } }) },
    });
  });

  test("打字停手才存一次，点选项、清掉马上存，只展开补充说明框不存；存的是叠在设置那份上的（别的轮次照留），没选没写的不存", async () => {
    const timers = manual();
    const store = createQuestionDrafts(timers.later, noPause);
    const saved = settings({ rounds: { "z#1": round({ note: "other" }) } });
    store.attach(saved);
    store.update("a#1", (d) => openNote(d, "layout"));
    assert.deepEqual([timers.pending(), saved.saves.length], [[], 0], "展开框不存");
    for (const text of ["l", "la", "later"]) store.update("a#1", (d) => withNote(d, "layout", text));
    assert.deepEqual(timers.pending(), [QUESTION_SAVE_MS], "只排着一次");
    store.update("a#1", (d) => toggleChoice(toggleChoice(d, checks, "Preview"), layout, "Stack"));
    await store.flush();
    assert.deepEqual([timers.pending(), saved.saves.at(-1)], [[], {
      rounds: { "z#1": round({ note: "other" }), "a#1": round({ choices: { checks: ["Preview"], layout: ["Stack"] }, notes: { layout: "later" } }) },
    }], "选项一变连着没存的字马上存");
    store.update("a#1", (d) => toggleChoice(toggleChoice(withNote(d, "layout", ""), checks, "Preview"), layout, "Stack"));
    await store.flush();
    assert.deepEqual(saved.saves.at(-1), { rounds: { "z#1": round({ note: "other" }) } }, "都空了删掉这一轮");
    store.update("a#2", (d) => withOverall(d, "n"));
    store.clear("a#2");
    await store.flush();
    assert.deepEqual([timers.pending(), saved.saves.length, store.read("a#2")], [[], 3, EMPTY_DRAFT]);
  });

  test("读到设置前改的逐题叠在存着的那份上、清掉的照删，读到时排着存；之后再读不把正在写的换回旧值", async () => {
    const timers = manual();
    const store = createQuestionDrafts(timers.later, noPause);
    let calls = 0;
    store.subscribe(() => calls++);
    store.attach(settings(null));
    store.update("a#1", (d) => toggleChoice(d, layout, "Columns"));
    store.clear("b#1");
    assert.deepEqual(timers.pending(), [], "还没读到不存");
    const stored = { rounds: { "a#1": round({ choices: { layout: ["Stack"] }, notes: { notes: "kept" }, note: "all" }), "b#1": round({ note: "gone" }) } };
    const saved = settings(stored);
    store.attach(saved);
    const mine = { choices: { layout: ["Columns"] }, notes: { notes: "kept" }, open: {}, note: "all" };
    assert.deepEqual([store.read("a#1"), store.read("b#1"), calls], [mine, EMPTY_DRAFT, 2]);
    store.update("a#1", (d) => withNote(d, "notes", "typing"));
    store.attach(settings({ rounds: { "a#1": round({ notes: { notes: "old" } }) } }, "r2"));
    assert.equal(store.read("a#1").notes.notes, "typing");
    timers.run();
    await store.flush();
    assert.deepEqual(store.read("a#1").notes, { notes: "typing" });
  });

  test("别处改过（revision 对不上）重读再存，存的时候又改了的那一轮留着下回存；三次都没存上不再自己排，设置换了再排", async () => {
    const timers = manual();
    const store = createQuestionDrafts(timers.later, noPause);
    const saved = settings({ rounds: {} });
    store.attach(saved);
    saved.conflicts = 1;
    saved.onConflict = () => store.update("a#1", (d) => withOverall(d, "newer"));
    store.update("a#1", (d) => withOverall(d, "older"));
    await store.flush();
    assert.deepEqual([saved.reloads, saved.saves.map((v) => v.rounds["a#1"]?.note)], [1, ["newer"]]);
    saved.conflicts = 3;
    saved.onConflict = undefined;
    store.update("a#1", (d) => withOverall(d, "stuck"));
    await store.flush();
    store.attach(saved);
    assert.deepEqual([saved.reloads, timers.pending()], [4, []], "设置没换不排");
    store.attach({ ...saved, revision: "r9" });
    assert.deepEqual(timers.pending(), [QUESTION_SAVE_MS]);
  });

  test("收不再待答的轮次：没读到设置不收，读到时再收；列表说不准（undefined）的不收；收了马上存", async () => {
    const store = createQuestionDrafts(manual().later, noPause);
    const pending = { v: 1, title: "t", count: 1, project: "p" } as const;
    const ask = (id: string) => (id === "live" ? { ...pending, round: 2 } : id === "unknown" ? undefined : null);
    store.update("gone#1", (d) => withOverall(d, "x"));
    store.prune(ask);
    assert.equal(store.read("gone#1").note, "x", "没读到设置不收");
    const saved = settings({ rounds: { "live#1": round({ note: "old round" }), "live#2": round({ note: "now" }), "unknown#3": round({ note: "?" }) } });
    store.attach(saved);
    store.prune(ask);
    await store.flush();
    assert.deepEqual(Object.keys(saved.saves.at(-1)!.rounds), ["live#2", "unknown#3"]);
  });
});

describe("单题详情弹窗", () => {
  const round = questionRoundSchema.parse({ ...questionInput, round: 2, state: "pending" });
  const at = () => {
    const d = readQuestionDetail();
    return [d.open, d.index, d.readonly] as const;
  };

  test("打开时题号夹在范围里，翻题越过首末不动，关上后再开照新的", () => {
    openQuestionDetail(sessionTarget("a", 2), round, 9, false);
    assert.deepEqual(at(), [true, 2, false]);
    stepQuestionDetail(1);
    assert.deepEqual(at(), [true, 2, false]);
    stepQuestionDetail(-1);
    stepQuestionDetail(-1);
    stepQuestionDetail(-1);
    assert.deepEqual(at(), [true, 0, false]);
    closeQuestionDetail();
    assert.deepEqual(at(), [false, 0, false]);
    openQuestionDetail(sessionTarget("a", 2), round, 1, true);
    assert.deepEqual(at(), [true, 1, true]);
    closeQuestionDetail();
  });

  const navs: [number, number, ReturnType<typeof detailNav>][] = [
    [0, 1, { show: false, prev: false, next: false }],
    [0, 3, { show: true, prev: false, next: true }],
    [1, 3, { show: true, prev: true, next: true }],
    [2, 3, { show: true, prev: true, next: false }],
  ];
  for (const [index, total, want] of navs) test(`翻题：第 ${index + 1} / ${total} 题`, () => assert.deepEqual(detailNav(index, total), want));

  test("宿主排在最前的画，撤了换下一个", () => {
    const offA = hostQuestionDetail("A");
    const offB = hostQuestionDetail("B");
    assert.equal(readQuestionDetail().owner, "A");
    offA();
    assert.equal(readQuestionDetail().owner, "B");
    offB();
    assert.equal(readQuestionDetail().owner, null);
  });

  const opens: [string, () => void][] = [
    ["开单题", () => openQuestionDetail(sessionTarget("a", 2), round, 0, false)],
    ["开整轮", () => openQuestionRound(sessionTarget("a", 2), round)],
  ];
  for (const [what, open] of opens)
    test(`${what}：排最前的看不见（收起的侧栏里），换看得见的那个画`, () => {
      const shown = { A: false, B: false, C: true };
      const offs = (["A", "B", "C"] as const).map((id) => hostQuestionDetail(id, () => shown[id]));
      open();
      assert.equal(readQuestionDetail().owner, "C");
      // 开着、关着都不换人：同一个宿主把收起动画放完
      shown.A = true;
      open();
      closeQuestionDetail();
      assert.equal(readQuestionDetail().owner, "C");
      // 下次打开再挑
      open();
      assert.equal(readQuestionDetail().owner, "A");
      closeQuestionDetail();
      for (const off of offs) off();
    });

  test("开着时画弹窗的宿主撤了，换看得见的；一个都看不见就给排最前的", () => {
    const shown = { A: false, B: true, C: true };
    const [offA, offB, offC] = (["A", "B", "C"] as const).map((id) => hostQuestionDetail(id, () => shown[id]));
    openQuestionRound(sessionTarget("a", 2), round);
    assert.equal(readQuestionDetail().owner, "B");
    offB!();
    assert.equal(readQuestionDetail().owner, "C");
    shown.C = false;
    offC!();
    assert.equal(readQuestionDetail().owner, "A");
    closeQuestionDetail();
    offA!();
  });

  const pending = { v: 1, title: "t", count: 3, project: "p" } as const;
  const settle: [string, () => void, boolean, boolean][] = [
    ["待答弹窗那一轮交了就收起", () => syncQuestionDetail(sessionTarget("a", 2), { ...round, state: "answered", answers: [{ id: "layout", choices: ["Stack"] }] }), false, false],
    ["只读弹窗换上新内容不收", () => syncQuestionDetail(sessionTarget("a", 2), { ...round, state: "superseded" }), true, true],
    ["别的会话、别的轮次不管", () => syncQuestionDetail(sessionTarget("b", 2), { ...round, state: "dismissed" }), false, true],
    ["会话列表里换成新一轮就收起", () => pruneDrafts(() => ({ ...pending, round: 3 })), false, false],
    ["会话列表里说不准的不动", () => pruneDrafts(() => undefined), false, true],
  ];
  for (const [what, run, readonly, open] of settle)
    test(what, () => {
      openQuestionDetail(sessionTarget("a", 2), round, 0, readonly);
      run();
      assert.equal(readQuestionDetail().open, open);
      if (open && readonly) assert.equal(readQuestionDetail().round?.state, "superseded");
      closeQuestionDetail();
    });

  const fromRound = () => {
    openQuestionRound(sessionTarget("a", 2), round);
    openQuestionDetail(sessionTarget("a", 2), round, 2, false, true);
  };
  const answered = { ...round, state: "answered" as const, answers: [{ id: "layout", choices: ["Stack"] }] };
  const modes: [string, () => void, [boolean, string, boolean, number]][] = [
    ["「展开整轮宽窗」开整轮", () => openQuestionRound(sessionTarget("a", 2), round), [true, "round", false, 0]],
    ["整轮里点某题原地切到单题", fromRound, [true, "detail", true, 2]],
    ["从整轮点进的单题回到全部题目", () => (fromRound(), backToQuestionRound()), [true, "round", false, 2]],
    ["直接开的单题没有全部题目可回", () => (openQuestionDetail(sessionTarget("a", 2), round, 1, false), backToQuestionRound()), [true, "detail", false, 1]],
    ["开过整轮再开单题是单题", () => (openQuestionRound(sessionTarget("a", 2), round), openQuestionDetail(sessionTarget("a", 2), round, 1, true)), [true, "detail", false, 1]],
    ["整轮那一轮交了就收起", () => (openQuestionRound(sessionTarget("a", 2), round), syncQuestionDetail(sessionTarget("a", 2), answered)), [false, "round", false, 0]],
    ["整轮那一轮在会话列表里换了就收起", () => (openQuestionRound(sessionTarget("a", 2), round), pruneDrafts(() => ({ ...pending, round: 3 }))), [false, "round", false, 0]],
  ];
  for (const [what, run, want] of modes)
    test(`整轮弹窗：${what}`, () => {
      run();
      const d = readQuestionDetail();
      assert.deepEqual([d.open, d.mode, d.fromRound, d.index], want);
      closeQuestionDetail();
    });
});

describe("草稿键：会话照旧，收件箱按项目、短名、待答还是修改分开", () => {
  const ask = { project: "p1", where: "Alpha", inbox: "pick", rev: "0123456789ab", kind: "ask" as const, prompt: "x", questions: null };
  const keys: [string, QuestionTarget, string][] = [
    ["会话（旧草稿照读）", sessionTarget("agent-1", 2), "agent-1#2"],
    ["收件箱待答", { kind: "inbox", ask }, "inbox:p1/pick/resolve"],
    ["收件箱修改", { kind: "inbox", ask: { ...ask, edit: { response: "x" } } }, "inbox:p1/pick/edit"],
  ];
  for (const [what, target, key] of keys) test(what, () => assert.equal(targetKey(target), key));

  test("收会话草稿不碰收件箱的（探路复现：拆不出会话就被删）；收件箱的照看板说的收，说不准的留着", async () => {
    const store = createQuestionDrafts(manual().later, noPause);
    const saved = settings({ rounds: { "agent1#2": round({ note: "s" }), "inbox:p1/pick/resolve": round({ note: "r" }), "inbox:p1/pick/edit": round({ note: "e" }) } });
    store.attach(saved);
    store.prune(() => null);
    store.pruneInbox((key) => (key.endsWith("/edit") ? false : undefined));
    await store.flush();
    assert.deepEqual(Object.keys(saved.saves.at(-1)!.rounds), ["inbox:p1/pick/resolve"]);
  });

  test("收件箱那件的整轮弹窗：版本冲突后换上新版本和新题目；别的事项、会话列表的收法都不管它", () => {
    const view = { ...questionCardSchema.parse(questionInput), state: "pending" as const };
    openQuestionRound({ kind: "inbox", ask }, view);
    syncQuestionDetail({ kind: "inbox", ask: { ...ask, inbox: "other" } }, { ...view, title: "Other" });
    pruneDrafts(() => null);
    assert.deepEqual([readQuestionDetail().open, readQuestionDetail().round?.title], [true, view.title]);
    const newer = { ...ask, rev: "111111111111" };
    syncQuestionDetail({ kind: "inbox", ask: newer }, { ...view, title: "Updated" });
    const d = readQuestionDetail();
    assert.deepEqual([d.open, d.round?.title, d.target], [true, "Updated", { kind: "inbox", ask: newer }]);
    closeQuestionDetail();
  });
});

describe("题目变了（版本冲突换成新版本后）：草稿去掉已不存在的题和选项，不然交不上、按钮无声置灰", () => {
  const kept = draft({ choices: { layout: ["Stack"] }, notes: { notes: "n" } });
  test("都还在的原样不动", () => assert.equal(fitDraft(questions, kept), kept));
  const cases: [string, QuestionDraft, QuestionDraft][] = [
    ["不存在的题去掉", draft({ choices: { gone: ["X"], layout: ["Stack"] }, notes: { gone: "y" }, open: { gone: true } }), draft({ choices: { layout: ["Stack"] } })],
    ["不存在的选项去掉", draft({ choices: { checks: ["Old", "Preview"] } }), draft({ choices: { checks: ["Preview"] } })],
    ["开放题不能有选项", draft({ choices: { notes: ["X"] }, notes: { notes: "n" } }), draft({ notes: { notes: "n" } })],
  ];
  for (const [what, before, want] of cases)
    test(what, () => {
      assert.deepEqual(fitDraft(questions, before), want);
      assert.notEqual(replyOf(questions, fitDraft(questions, before)), null);
    });
});
