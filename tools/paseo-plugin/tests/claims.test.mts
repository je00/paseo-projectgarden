// 同一套占位规则用于派发中的请求、已有会话和看板按钮。标签照现有的规划会话填写。
import assert from "node:assert/strict";
import { test } from "node:test";
import { heldBy, planningBlocker, rowDiscussion } from "../client/live.ts";
import { sessionBadge } from "../client/session-badge.ts";
import { NONURGENT, RESOLVED } from "../client/words.ts";
import {
  type DispatchSubject, dispatchRpc, ideaLabel, type InboxItem, layersSchema, reservationConflict, type SessionConflict, sessionKey, sessionReservation,
} from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { findTarget, inboxSessions, isProblem, makeLocks, occupant, promptFor, type Target } from "../server/guard.ts";
import { agent, layersInput, live, paseo, plugin } from "./fixtures.mts";

const cases = {
  ideasAB: { kind: "promote", project: "p", ideas: ["a", "b"] },
  ideasBC: { kind: "promote", project: "p", ideas: ["b", "c"] },
  ideaD: { kind: "promote", project: "p", ideas: ["d"] },
  candidateR: { kind: "promote", project: "p", candidate: "r" },
  candidateQ: { kind: "promote", project: "p", candidate: "q" },
  clarifyR: { kind: "clarify", project: "p", req: "r" },
  detailR: { kind: "detail", project: "p", req: "r" },
  clarifyS: { kind: "clarify", project: "p", req: "s" },
  detailS: { kind: "detail", project: "p", req: "s" },
  stepR1: { kind: "detail", project: "p", req: "r", step: "r1" },
  stepR2: { kind: "detail", project: "p", req: "r", step: "r2" },
  stepS1: { kind: "detail", project: "p", req: "s", step: "s1" },
  group: { kind: "group", project: "p" },
  triage: { kind: "triage", project: "p" },
  digest: { kind: "digest", project: "p" },
  review: { kind: "review", project: "p" },
  plan: { kind: "plan", project: "p" },
  sync: { kind: "sync", project: "p" },
  otherSync: { kind: "sync", project: "other" },
  start: { kind: "start", project: "p", step: "r1" },
  deploy: { kind: "deploy", project: "p" },
  discussA: { kind: "discuss", project: "p", inbox: "a" },
  discussB: { kind: "discuss", project: "p", inbox: "b" },
} as const satisfies Record<string, DispatchSubject>;

type Case = keyof typeof cases;
const kinds = Object.keys(cases) as Case[];
const fromR: Case[] = ["clarifyR", "detailR", "stepR1", "stepR2"];
const overlaps: [Case[], Case[]][] = [
  [["ideasAB"], ["ideasBC", ...fromR]],
  [["candidateR"], fromR],
  [["clarifyR", "detailR"], fromR],
  [["clarifyS", "detailS"], ["clarifyS", "detailS", "stepS1"]],
];

function expected(request: Case, held: Case): SessionConflict | null {
  if (request === held) return request === "start" || request === "deploy" ? "session-running" : "planning-session-running";
  if (request === "start" || request === "deploy" || held === "start" || held === "deploy") return null;
  if (request === "otherSync" || held === "otherSync") return null;
  if (request === "sync") return "planning-blocks-sync";
  if (held === "sync") return "sync-running";
  return overlaps.some(([left, right]) => (left.includes(request) && right.includes(held)) || (left.includes(held) && right.includes(request)))
    ? "planning-session-running"
    : null;
}

function running({ kind, project, req, step, ideas, candidate, inbox }: DispatchSubject) {
  return agent("running", { status: "running", labels: plugin(project, kind, {
    "pg.key": sessionKey(kind, project, step),
    ...(req ? { "pg.req": req } : {}),
    ...(step ? { "pg.step": step } : {}),
    ...(ideas ? { "pg.idea": ideaLabel(ideas) } : {}),
    ...(candidate ? { "pg.candidate": candidate } : {}),
    ...(inbox ? { "pg.inbox": inbox } : {}),
  }) });
}

for (const request of kinds) {
  test(`${request} 与各类会话的互斥关系`, () => {
    const reserved = (c: Case) => sessionReservation(cases[c], fromR.includes(c) ? { from_idea: ["a"], sessions: [] } : undefined);
    for (const held of kinds) {
      const code = expected(request, held);
      assert.equal(reservationConflict(reserved(request), reserved(held)), code, `在派的 ${held}`);

      // 已派出的需求标签只有需求短名。新派这条需求时用计划数据认出它来源的想法和候选。
      const liveCode = (request === "ideasAB" || request === "candidateR") && fromR.includes(held) ? null : code;
      const existing = running(cases[held]);
      const denied = liveCode ? problem(liveCode, { title: "running" }) : null;
      assert.deepEqual(occupant([existing], reserved(request)) ?? null, denied, `服务端 ${held}`);
      const snapshot = live(existing);
      const wholeProject = liveCode === "planning-blocks-sync" || liveCode === "sync-running";
      assert.equal(heldBy(snapshot, reserved(request)).holder?.agentId ?? null, liveCode && !wholeProject ? existing.id : null, `按钮 ${held}`);
      assert.deepEqual(planningBlocker(snapshot, reserved(request)), wholeProject ? denied : null, `提示 ${held}`);
    }
  });
}

test("同步取锁拦住重叠和整项目冲突，放开后可再派", () => {
  const locks = makeLocks();
  const a = sessionReservation(cases.ideasAB);
  const b = sessionReservation(cases.ideasBC);
  const d = sessionReservation(cases.ideaD);
  const sync = sessionReservation(cases.sync);
  assert.equal(locks.take(a), true);
  assert.equal(locks.take(b), false);
  assert.equal(locks.take(d), true);
  assert.equal(locks.take(sync), false);
  locks.drop(a);
  assert.equal(locks.take(b), true);
  locks.drop(b);
  locks.drop(d);
  assert.equal(locks.take(sync), true);
  assert.equal(locks.take(b), false);
  assert.equal(locks.take(sessionReservation(cases.deploy)), true);
});

test("关联到需求的 Paseo 会话按编号占位，仍可在其他需求规划", () => {
  const manual = agent("manual", { status: "running" });
  const group = running(cases.group);
  const external = agent("external", { status: "running" });
  const links = { from_idea: [], sessions: [paseo(manual.id), paseo(group.id), { ...paseo(external.id), source: "codex" }] };
  for (const target of [cases.clarifyR, cases.detailR, cases.stepR1]) {
    const reservation = sessionReservation(target, links);
    for (const existing of [manual, group]) {
      assert.deepEqual(occupant([existing], reservation), problem("planning-session-running", { title: existing.title ?? existing.id }));
      assert.equal(heldBy(live(existing), reservation).holder?.agentId, existing.id);
    }
    assert.equal(occupant([external], reservation), undefined);
    assert.equal(heldBy(live(external), reservation).holder, null);
    const idle = { ...manual, status: "idle" };
    const clarifying = target.kind === "clarify";
    const denied = clarifying ? problem("planning-session-running", { title: manual.title ?? manual.id }) : undefined;
    assert.deepEqual(occupant([idle], reservation), denied);
    const holders = heldBy(live(idle), reservation);
    assert.deepEqual([holders.holder?.agentId, holders.idle?.agentId], clarifying ? [manual.id, undefined] : [undefined, manual.id]);
    assert.equal(occupant([manual, group], sessionReservation(cases.clarifyS)), undefined);
  }
});

test("讨论按单件占位：同一件的会话没归档、没关闭就拦（含空闲、本轮结束、出错），关闭、归档放开；看板入口取 holder ?? idle", () => {
  const request = sessionReservation(cases.discussA);
  const held = running(cases.discussA);
  for (const [status, attention, server, board] of [
    ["running", false, true, "holder"],
    ["idle", false, true, "idle"],
    ["idle", true, true, "idle"],
    ["error", false, true, "idle"],
    ["closed", false, false, null],
  ] as const) {
    const existing = { ...held, status, attention };
    const denied = server ? problem("planning-session-running", { title: existing.title ?? existing.id }) : undefined;
    assert.deepEqual(occupant([existing], request), denied, status);
    const { holder, idle } = heldBy(live(existing), request);
    assert.deepEqual([holder?.agentId ?? null, idle?.agentId ?? null], [board === "holder" ? held.id : null, board === "idle" ? held.id : null], status);
  }
  assert.equal(occupant([{ ...held, status: "idle", archivedAt: "2026-12-08T00:00:00Z" }], request), undefined, "归档");
  assert.equal(occupant([{ ...held, status: "idle" }], sessionReservation(cases.discussB)), undefined, "别的事项");
  // 空闲的讨论会话不挡同步冲突（同步只拦在做的）
  assert.equal(occupant([{ ...held, status: "idle" }], sessionReservation(cases.sync)), undefined, "同步");
});

const item = (id: string, kind: "ask" | "todo", over: Partial<InboxItem> = {}): InboxItem => ({
  id, kind, blocks: [], refs: [], created: "2026-12-08", rev: "0123456789ab", prompt: `${id} 的事项\n第二行`,
  response: null, resolved_at: null, questions: null, answers: null, ...over,
});

/** 项目 p：待处理挡步的 a（等你答复）、待跟进的 b（等你去办）、待消化的 c、d。 */
function inboxBoard() {
  const data = layersSchema.parse(layersInput({
    nonurgent: { count: 1, items: [item("b", "todo")] },
    resolved: { count: 2, items: [item("c", "ask", { response: "选 A", resolved_at: 1 }), item("d", "todo", { resolved_at: 2 })] },
  }));
  data.projects[0]!.language = "zh";
  data.overview.waiting.push({
    project: "p", req: "r", step: "r1", code: "inbox-respond", detail: "要不要换支付渠道？\n细节见附件", reasons: [], blocking_steps: [],
    action: { id: "inbox-respond", inbox: "a", rev: "aaaaaaaaaaaa" }, questions: null,
  });
  return data;
}

const discussing = (inbox: string) => sessionReservation({ kind: "discuss", project: "p", inbox });
const digesting = sessionReservation(cases.digest);

test("讨论认事项：挡步的、待跟进的、待消化的都认得出（状态、种类、版本、摘要），不在了拒派；草稿带进去", () => {
  const data = inboxBoard();
  const pick = (inbox: string, held = [] as ReturnType<typeof discussing>[]) => findTarget(data, { kind: "discuss", project: "p", inbox, draft: inbox === "a" ? "先选 A" : null }, held);
  for (const [slug, state, kind, rev, title] of [
    ["a", "pending", "ask", "aaaaaaaaaaaa", "P 规划｜讨论 要不要换支付渠道？"],
    ["b", "pending", "todo", "0123456789ab", "P 规划｜讨论 b 的事项"],
    ["c", "resolved", "ask", "0123456789ab", "P 规划｜讨论 c 的事项"],
  ] as const) {
    const target = pick(slug) as Target;
    assert.equal(isProblem(target), false, slug);
    assert.deepEqual([target.inbox?.id, target.inbox?.state, target.inbox?.kind, target.inbox?.rev, target.title, target.req, target.step], [slug, state, kind, rev, title, null, null], slug);
  }
  assert.equal((pick("a") as Target).inbox?.draft, "先选 A");
  assert.deepEqual(pick("zz"), problem("inbox-gone"));
  assert.deepEqual(findTarget(data, { kind: "discuss", project: "p" }), problem("inbox-gone"));
  // 批量消化在做：待消化的那件不让单独讨论，待处理的照常
  assert.deepEqual(pick("c", [digesting]), problem("digest-running"));
  assert.equal(isProblem(pick("a", [digesting])), false);
  assert.equal(isProblem(pick("b", [digesting])), false);
});

test("讨论会话回到事项此刻在哪：挡一步去那一步、挡同一条需求的几步去需求页、待跟进、待消化；清掉了去项目页、算落地", () => {
  const data = inboxBoard();
  const look = (inbox: string) => {
    const a = agent("x", { labels: plugin("p", "discuss", { "pg.inbox": inbox }) });
    const badge = sessionBadge(a, data, [a]);
    return [badge?.target, badge?.role, badge?.task, badge?.tone];
  };
  const waiting = data.overview.waiting[0]!;
  assert.deepEqual(look("a"), [{ kind: "req", project: "p", req: "r" }, "reqPlan", null, "muted"]);
  waiting.blocking_steps = [{ step: "r1", name: "一", req: "r" }];
  assert.deepEqual(look("a")[0], { kind: "step", project: "p", req: "r", step: "r1" });
  waiting.blocking_steps.push({ step: "s1", name: "二", req: "s" });
  assert.deepEqual(look("a")[0], { kind: "project", project: "p" });
  assert.deepEqual(look("b")[0], { kind: "req", project: "p", req: NONURGENT });
  assert.deepEqual(look("c")[0], { kind: "req", project: "p", req: RESOLVED });
  assert.deepEqual(look("gone"), [{ kind: "project", project: "p" }, "reqPlan", "discuss", "success"]);
});

test("时间轴一行挑一个讨论会话：停在提问卡上的在前；别的项目、别的事项、关了的不算", () => {
  const talk = (id: string, inbox: string, over: Partial<ReturnType<typeof agent>> = {}, project = "p") =>
    agent(id, { labels: plugin(project, "discuss", { "pg.inbox": inbox }), ...over });
  const ask = { "pg.ask": { v: 1, round: 1, title: "问", count: 2, project: "p" } };
  const snapshot = live(
    talk("run", "a", { status: "running" }), talk("asking", "b", { metadata: ask }), talk("closed", "c", { status: "closed" }),
    talk("other", "a", { status: "running" }, "q"),
  );
  const pick = (inboxes: string[]) => {
    const got = rowDiscussion(snapshot, "p", inboxes);
    return got && [got.look.id, got.look.state, got.ask];
  };
  assert.deepEqual([pick(["a", "b", "c"]), pick(["a", "c"]), pick(["c", "z"]), pick([])], [["asking", "wait", 2], ["run", "run", 0], null, null]);
});

test("消化跳过正被讨论的待消化事项，全被讨论时拒派；占着的认在派的和没归档、没关闭的讨论会话，在做的消化会话", () => {
  const data = inboxBoard();
  const digest = (held: readonly ReturnType<typeof discussing>[]) => findTarget(data, { kind: "digest", project: "p" }, held);
  assert.deepEqual((digest([]) as Target).resolved.map((i) => i.id), ["c", "d"]);
  const some = digest([discussing("c"), discussing("a"), sessionReservation({ kind: "discuss", project: "other", inbox: "d" })]) as Target;
  assert.deepEqual([some.resolved.map((i) => i.id), some.discussing], [["d"], ["c"]]);
  assert.deepEqual(digest([discussing("c"), discussing("d")]), problem("digest-all-discussing"));

  const discuss = (status: string, inbox = "c") => ({ ...running({ kind: "discuss", project: "p", inbox }), id: `${status}-${inbox}`, status });
  const held = inboxSessions([
    discuss("idle"), discuss("closed", "d"), { ...discuss("idle", "a"), archivedAt: "2026-12-08T00:00:00Z" },
    { ...running(cases.digest), id: "busy-digest" }, { ...running(cases.digest), id: "idle-digest", status: "idle" }, running(cases.plan),
  ]);
  assert.deepEqual(held.map((r) => [r.kind, ...r.claims]), [["discuss", "plan:p/inbox/c"], ["digest", "plan:p/digest"]]);
});

test("讨论的派发入参：必带事项短名，草稿只给讨论、最长两倍补充要求", () => {
  const base = { project: "p", model: { provider: "claude", model: "opus" } };
  assert.equal(dispatchRpc.input.safeParse({ ...base, kind: "discuss", inbox: "a", draft: "x".repeat(4000) }).success, true);
  for (const bad of [
    { kind: "discuss" }, { kind: "discuss", inbox: null }, { kind: "discuss", inbox: "Bad slug" }, { kind: "digest", inbox: "a" },
    { kind: "digest", draft: "x" }, { kind: "discuss", inbox: "a", draft: "x".repeat(4001) },
  ]) assert.equal(dispatchRpc.input.safeParse({ ...base, ...bad }).success, false, JSON.stringify(bad).slice(0, 60));
});

test("讨论的开场白：三种收法各只用一个旗（待处理 --why、待消化 --rev），去办没确认绝不清除，草稿逐行引用、标明是初步想法；消化点名跳过的", () => {
  const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;
  const place = { root: "/work/p", plan: "/plans/p" };
  const model = { provider: "claude", model: "opus", effort: "high" };
  for (const lang of ["zh", "en"] as const) {
    const data = inboxBoard();
    data.projects[0]!.language = lang;
    const say = (inbox: string, draft: string | null = null, extra: string | null = null) =>
      promptFor("discuss", findTarget(data, { kind: "discuss", project: "p", inbox, draft }) as Target, model, place, extra);
    const draft = lang === "zh" ? "先选 A\n再看看" : "Pick A first\nthen see";
    for (const [slug, own, other, must] of [
      ["a", "--why", "--rev <", lang === "zh" ? "不绕道待消化" : "don't route it through To Digest"],
      ["b", "--why", "--rev <", lang === "zh" ? "绝不清除这件待办" : "Never clear this to-do"],
      ["c", "--rev", "--why", lang === "zh" ? "改过或撤回" : "changed or reopened"],
    ] as const) {
      const text = say(slug, draft, slug === "a" ? (lang === "zh" ? "顺便看看价格" : "Check prices too") : null);
      assert.ok(text.includes(`pg inbox show ${slug}\``) && text.includes(`pg inbox rm ${slug} ${own}`) && text.includes(must), `${lang} ${slug}`);
      assert.doesNotMatch(text, /--why[^`]*--rev|--rev[^`]*--why/, `${lang} ${slug} 两个旗写在一条命令里`);
      if (slug === "c") assert.ok(!text.includes(other), `${lang} ${slug} 不该有 ${other}`);
      assert.ok(text.includes(`> ${draft.split("\n")[1]}`) && text.includes(lang === "zh" ? "初步想法" : "first thoughts"), `${lang} ${slug} 草稿`);
      assert.ok(text.includes(lang === "zh" ? "不要归档你自己这个会话" : "Don't archive your own session"), `${lang} ${slug}`);
      if (lang === "en") assert.doesNotMatch(text.replace(draft, ""), CJK, `${lang} ${slug}`);
    }
    assert.ok(say("b").includes("pg plan push inbox/b.md"), `${lang} 待办补说明`);
    assert.ok(!say("a").includes(lang === "zh" ? "初步想法" : "first thoughts"), `${lang} 没草稿不带那段`);
    assert.ok(say("a", null, lang === "zh" ? "顺便看看价格" : "Check prices too").endsWith(lang === "zh" ? "> 顺便看看价格" : "> Check prices too"), `${lang} 补充要求`);
    const digest = promptFor("digest", findTarget(data, { kind: "digest", project: "p" }, [discussing("c")]) as Target, model, place);
    assert.ok(digest.includes(lang === "zh" ? "这次跳过不收：c。" : "skip it this time: c."), `${lang} 消化跳过`);
  }
});
