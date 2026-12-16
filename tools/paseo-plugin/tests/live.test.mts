// Paseo 实时状态对到看板（client/live.ts）：判状态、停转、挑主会话、对会话、算侧栏和顶栏跳去哪。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { type Layers, layersSchema, type SessionLink, sessionReservation } from "../shared/board.ts";
import type { JobRequest } from "../shared/rpc.ts";
import {
  agentTarget,
  applyUpdate,
  byPriority,
  byWorkspace,
  clarifyHolder,
  coarseChanged,
  deployLinked,
  detailingAgent,
  groupHeld,
  heldBy,
  ideaHeld,
  type Live,
  type LiveAgent,
  liveState,
  lookOf,
  NOT_HELD,
  NOT_READY,
  parseAgent,
  pendingAsk,
  planningBlocker,
  planLinked,
  planRunning,
  replyTarget,
  sameRoster,
  sessionLook,
  stepLinked,
  targetSelection,
} from "../client/live.ts";
import { liveNow, startLive, waitForAgent } from "../client/livefeed.ts";
import { liveIndex, overlayLayers } from "../client/overlay.ts";
import { badgeA11y, badgeLabel, headerLook, SESSION_ROLE_ICONS, sessionBadge, workspaceBadge } from "../client/session-badge.ts";
import { DEPLOY, FIXES, CANDIDATE_STEPS, RESOLVED } from "../client/words.ts";
import { agent, layersInput, live, paseo, plugin } from "./fixtures.mts";
import { EN, ZH } from "./i18n.mts";

/** 探路时订阅推来的一项（删掉了用不着的字段）。 */
const RAW = {
  id: "a1",
  provider: "claude",
  workspaceId: "w1",
  model: "claude-opus-5-5",
  thinkingOptionId: null,
  effectiveThinkingOptionId: "high",
  status: "running",
  updatedAt: "2026-11-30T17:03:48.630Z",
  activeTurn: { turnId: "t", startedAt: "2026-11-30T17:03:44.069Z" },
  currentModeId: "default",
  availableModes: [
    { id: "plan", label: "Plan Mode" },
    { id: "default", label: "Always Ask" },
  ],
  pendingPermissions: [{ id: "permission-1" }],
  title: "项目管理 某一步",
  labels: { "pg.plugin": "projectgarden", "pg.project": "p", "pg.kind": "start", "pg.step": "s1", "pg.req": "r1" },
  archivedAt: null,
  requiresAttention: false,
  backgroundWork: { count: 0 },
};

const native = (id: string): SessionLink => ({ id, source: "claude", provider: "claude", name: id, status: "busy", match: "worktree", at: null });

function stepRow(step: string, req: string | null, over: Record<string, unknown> = {}) {
  return { step, name: `步${step}`, req, state: "in-progress", mark: null, running: false, no_deploy: false, completed_on: null, resolved: [], ...over };
}

/** 一个项目：需求 r1 下 s1（计划里已挪到 r2）、s2；r2 下 s1；零碎修补 f1；候选 i1。 */
function board(over: { s2?: Record<string, unknown>; f1?: Record<string, unknown>; deploy?: SessionLink[] } = {}): Layers {
  return layersSchema.parse(
    layersInput({
      requirements: [
        { req: "r1", title: "需求一", state: "in-progress", progress: { total: 1, done: 0 }, sections: [], resolved: [], steps: [stepRow("s2", "r1", over.s2)] },
        { req: "r2", title: "需求二", state: "in-progress", progress: { total: 1, done: 0 }, sections: [], resolved: [], steps: [stepRow("s1", "r2")] },
      ],
      fixes: { count: 1, steps: [stepRow("f1", null, over.f1)] },
      candidates: { count: 1, steps: [stepRow("i1", null, { state: "candidate" })] },
      deploy_sessions: over.deploy ?? [],
    }),
  );
}

type BoardInput = { refresh?: boolean };

function boardRemote(read: (input: BoardInput) => Layers | null) {
  const results = new Map<string, Layers | null>();
  return async (_contract: unknown, request: JobRequest<BoardInput>) => {
    if (request.op === "poll") {
      assert.ok(results.has(request.id));
      return { state: "done", value: { data: results.get(request.id), at: null, error: null } };
    }
    const id = randomUUID();
    results.set(id, read(request.input));
    return { state: "running", id };
  };
}

describe("订阅推来的会话", () => {
  test("原始会话收成看板用的：待批数、模式名、思考强度、时刻（毫秒）", () => {
    const a = parseAgent(RAW)!;
    assert.equal(a.pending, 1);
    assert.equal(a.mode, "Always Ask");
    assert.equal(a.thinking, "high");
    assert.equal(a.activeAt, Date.parse("2026-11-30T17:03:48.630Z"));
    assert.equal(a.turnAt, Date.parse("2026-11-30T17:03:44.069Z"));
    assert.equal(a.labels["pg.step"], "s1");
  });

  for (const [why, raw] of [
    ["已归档", { ...RAW, archivedAt: "2026-11-30T18:00:00Z" }],
    ["没编号", { ...RAW, id: "" }],
    ["不是对象", "a1"],
  ] as const)
    test(`${why}的不收`, () => assert.equal(parseAgent(raw), null));

  const before = new Map([["a1", parseAgent(RAW)!]]);
  const upsert = (agent: object) => ({ type: "agent_update", payload: { kind: "upsert", agent } });
  for (const [why, message, ids, roster] of [
    ["新会话进来：会话多了", upsert({ ...RAW, id: "a2" }), ["a1", "a2"], true],
    ["老会话换状态：还是这一批", upsert({ ...RAW, status: "idle" }), ["a1"], false],
    ["撤掉：会话少了", { type: "agent_update", payload: { kind: "remove", agentId: "a1" } }, [], true],
    ["推来已归档的：当撤掉", upsert({ ...RAW, archivedAt: "2026-11-30T18:00:00Z" }), [], true],
  ] as const)
    test(why, () => {
      const out = applyUpdate(before, message)!;
      assert.deepEqual([...out.agents.keys()], ids);
      assert.equal(out.roster, roster);
    });

  for (const [why, message] of [
    ["撤一个本来就没有的", { type: "agent_update", payload: { kind: "remove", agentId: "zz" } }],
    ["别的消息", { type: "workspace_update", payload: { kind: "upsert" } }],
    ["没有的归档会话", upsert({ ...RAW, id: "zz", archivedAt: "x" })],
  ] as const)
    test(`${why}：不动`, () => assert.equal(applyUpdate(before, message), null));

  test("重连后是不是同一批会话", () => {
    assert.equal(sameRoster(new Map([["a", 1]]), new Map([["a", 2]])), true);
    assert.equal(sameRoster(new Map([["a", 1]]), new Map([["b", 1]])), false);
    assert.equal(sameRoster(new Map([["a", 1]]), new Map()), false);
  });
});

describe("一个会话判成六种，只有进行中转", () => {
  for (const [why, over, state] of [
    ["在跑却停在批准上", { status: "running", pending: 1 }, "wait"],
    ["在跑", { status: "running" }, "run"],
    ["在起", { status: "initializing" }, "run"],
    ["上一轮没看又被叫起来", { status: "running", attention: true }, "run"],
    ["出错", { status: "error", attention: true }, "error"],
    ["一轮结束、后台任务还在", { status: "idle", background: 2 }, "run"],
    ["本轮结束没看", { status: "idle", attention: true }, "finished"],
    ["看过了", { status: "idle" }, "idle"],
    ["守护进程重启后", { status: "closed" }, "idle"],
  ] as const)
    test(`${why}：${state}`, () => assert.equal(liveState(agent("a", over)), state));
});

test("实时快照把隐藏后代和内置子代理的状态汇总到主会话", async () => {
  const labels = { "paseo.parent-agent-id": "a1" };
  const root = { ...RAW, status: "idle", pendingPermissions: [], activeTurn: null, requiresAttention: true };
  const child = { id: "hidden", workspaceId: "w2", background: true, labels, status: "idle" };
  const grandchild = { id: "nested", parentAgentId: child.id, status: "running" };
  const independent = { id: "independent", labels: { ...labels, ...plugin("p", "clarify") }, status: "running" };
  const cycle = [{ id: "x", parentAgentId: "y", status: "running" }, { id: "y", parentAgentId: "x" }];
  let receive = (_message: unknown) => {};
  let provider = receive;
  let released = false;
  const requests: unknown[] = [];
  const client = {
    rpc: boardRemote(() => null),
    paseo: {
      agents: { list: async (input: object) => {
        requests.push(input);
        return { subscription: { subscribe({ snapshot, update }: { snapshot: (data: unknown) => void; update: typeof receive }) {
          receive = update;
          snapshot({ entries: [root, child, grandchild, independent, ...cycle].map((agent) => ({ agent })), pageInfo: { hasMore: false } });
          return () => {};
        }, release: async () => {} } };
      } },
      observeEvents: () => ({ subscribe: (observer: { update: typeof provider }) => { provider = observer.update; return () => {}; },
        release: async () => { released = true; } }),
    },
  } as unknown as PluginClientContext;
  const stop = startLive(client);
  try {
    await waitForAgent(root.id);
    assert.match(JSON.stringify(requests[0]), /"includeBackground":true/);
    const see = () => sessionLook(liveNow(), root.id)!;
    assert.deepEqual([see().state, see().id, liveNow().agents.has(child.id), liveNow().agents.has(grandchild.id)], ["run", root.id, false, false]);
    assert.equal(sessionLook(liveNow(), "y")?.state, "idle");
    const upsert = (agent: object) => receive({ type: "agent_update", payload: { kind: "upsert", agent } });
    for (const [pending, nestedStatus, expected, target] of [
      [[{}], "running", "wait", child.id], [[], "error", "finished", undefined],
    ] as const) {
      const before = liveNow();
      upsert({ ...child, pendingPermissions: pending, updatedAt: "2026-11-30T18:00:00Z" });
      upsert({ ...grandchild, status: nestedStatus, pendingPermissions: pending, updatedAt: "2026-11-30T17:00:00Z" });
      assert.deepEqual([see().state, replyTarget(liveNow(), root.id)], [expected, target ?? root.id]);
      assert.equal(coarseChanged(before, liveNow(), null), true);
    }
    upsert({ ...root, status: "running", activeTurn: { startedAt: 900_000 } });
    const requirement = { state: "clarified", sessions: [paseo(root.id, "record", 1_000)] };
    for (const [status, expected] of [["running", "run"], ["completed", "finished"]] as const) {
      provider({ type: "agent.provider_subagents.update", payload: { kind: "upsert", subagent: { id: "native", parentAgentId: child.id, status } } });
      upsert(root);
      assert.equal(see().state, expected);
      assert.equal(detailingAgent(liveNow(), requirement), expected === "run" ? root.id : null);
    }
  } finally {
    stop();
  }
  assert.equal(released, true);
});

test("只靠本地忙态时每 30 秒刷新，标记消失后结束补取", async ({ mock }) => {
  mock.timers.enable({ apis: ["setInterval"] });
  const id = "native-bound";
  const boards = [true, false].map((busy) => board({ s2: { sessions: [{ ...paseo(id), runtime_busy: busy }] } }));
  let refreshes = 0;
  const client = {
    rpc: boardRemote(({ refresh }) => {
      if (refresh) refreshes++;
      return boards[Math.min(refreshes, 1)]!;
    }),
    paseo: { agents: { list: async () => ({ subscription: {
      subscribe({ snapshot }: { snapshot: (data: unknown) => void }) {
        snapshot({ entries: [{ agent: { id, status: "idle" } }], pageInfo: { hasMore: false } });
        return () => {};
      }, release: async () => {},
    } }) } },
  } as unknown as PluginClientContext;
  const stop = startLive(client);
  try {
    await waitForAgent(id);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(sessionLook(liveNow(), id)?.state, "run");
    mock.timers.tick(29_999);
    assert.equal(refreshes, 0);
    mock.timers.tick(1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(sessionLook(liveNow(), id)?.state, "idle");
    mock.timers.tick(30_000);
    assert.equal(refreshes, 1);
  } finally { stop(); }
});

describe("挑主会话：等回话 > 进行中 > 最近活跃，都一样取靠前的", () => {
  for (const [why, agents, main] of [
    ["等回话压过在跑的", [agent("run", { status: "running", activeAt: 9 }), agent("wait", { status: "running", pending: 1, activeAt: 1 })], "wait"],
    ["在跑压过刚活跃的", [agent("idle", { activeAt: 9 }), agent("run", { status: "running", activeAt: 1 })], "run"],
    ["都停着：最近活跃的", [agent("old", { activeAt: 1 }), agent("new", { activeAt: 5 })], "new"],
    ["出错、本轮结束都按最近活跃", [agent("err", { status: "error", activeAt: 1 }), agent("fin", { attention: true, activeAt: 2 })], "fin"],
    ["一样时取靠前的（pg 的 match 先后）", [agent("first"), agent("second")], "first"],
  ] as const)
    test(why, () => assert.equal(byPriority(agents)[0]!.id, main));
});

describe("一步的状态：命中没归档的 Paseo 会话就全听它", () => {
  const s1 = (sessions: SessionLink[] = [], running = false) => ({ step: "s1", sessions, running });
  const mine = (over: Partial<LiveAgent>) => agent("a1", { labels: plugin("p", "start", { "pg.step": "s1" }), ...over });
  for (const [why, snapshot, row, expect] of [
    ["插件派的在跑，pg 还没轮询到：转", live(mine({ status: "running" })), s1(), { state: "run", spin: true, main: "a1" }],
    ["pg 说在跑，侧栏已变绿点：停", live(mine({ attention: true })), s1([], true), { state: "finished", spin: false, main: "a1" }],
    ["停在批准上：不转，等回话", live(mine({ status: "running", pending: 1 })), s1([], true), { state: "wait", spin: false, main: "a1" }],
    ["报错：不转", live(mine({ status: "error" })), s1([], true), { state: "error", spin: false, main: "a1" }],
    ["手动开的会话靠 pg 给的编号对上", live(agent("m1", { status: "running" })), s1([paseo("m1")]), { state: "run", spin: true, main: "m1" }],
    ["命令行会话：照 pg", live(), s1([native("c1")], true), { state: null, spin: true, main: null }],
    ["pg 说有 Paseo 会话、快照里没了：当归档，不转", live(), s1([paseo("gone")], true), { state: null, spin: false, main: null }],
    ["快照还没到：照 pg", NOT_READY, s1([paseo("m1")], true), { state: null, spin: true, main: null }],
    ["别的项目、别的步的标签不算", live(agent("x", { labels: plugin("q", "start", { "pg.step": "s1" }), status: "running" }), agent("y", { labels: plugin("p", "start", { "pg.step": "s2" }), status: "running" })), s1(), { state: null, spin: false, main: null }],
  ] as const)
    test(why, () => {
      const look = lookOf(stepLinked(snapshot, "p", row), row.running);
      assert.deepEqual({ state: look.state, spin: look.spin, main: look.main?.id ?? null }, expect);
    });

  test("一步几个会话：插件派的和 pg 对上的去重，主会话在头", () => {
    const linked = stepLinked(
      live(mine({ activeAt: 1 }), agent("m1", { status: "running", pending: 1 }), agent("m2", { activeAt: 5 })),
      "p",
      s1([paseo("m2"), paseo("a1"), paseo("m1", "worktree"), paseo("gone", "name")]),
    );
    assert.deepEqual(linked.agents.map((a) => a.id), ["m1", "m2", "a1"]);
    assert.equal(linked.gone, 1);
  });

  test("已关闭（退出、没归档）的会话当已结束：不当主会话，算进 gone", () => {
    const linked = stepLinked(live(mine({ status: "closed" }), agent("m1", { status: "closed" })), "p", s1([paseo("m1")]));
    assert.deepEqual(linked.agents, []);
    assert.equal(linked.gone, 2);
  });
});

describe("后台任务", () => {
  const raw = (backgroundWork: unknown) => parseAgent({ ...RAW, status: "idle", pendingPermissions: [], backgroundWork })!;
  for (const [why, work, state] of [
    ["只给 count 的旧版", { count: 2 }, "run"],
    ["runningCount 是 0：后台任务都停了，不算在跑", { count: 3, runningCount: 0 }, "idle"],
    ["runningCount 有数就听它", { count: 0, runningCount: 1 }, "run"],
    ["没给", undefined, "idle"],
  ] as const)
    test(why, () => assert.equal(liveState(raw(work)), state));
});

describe("pg 认得的会话换没换状态（换了立刻重取看板）", () => {
  const mine = (over: Partial<LiveAgent> = {}) => agent("a1", { labels: plugin("p", "start", { "pg.step": "s1" }), ...over });
  test("插件派的会话在跑、等回话、出错、本轮结束、空闲、关闭之间换：算", () => {
    for (const over of [{ status: "running" }, { pending: 1 }, { status: "error" }, { attention: true }, { status: "closed" }])
      assert.equal(coarseChanged(live(mine()), live(mine(over)), null), true, JSON.stringify(over));
  });
  test("只换了输出、标题这类：不算；快照第一份到之前不算", () => {
    assert.equal(coarseChanged(live(mine({ status: "running" })), live(mine({ status: "running", title: "新标题", activeAt: 9 })), null), false);
    assert.equal(coarseChanged(NOT_READY, live(mine({ status: "running" })), null), false);
  });
  test("pg 对上了某一步的手动会话算，无关的会话不算", () => {
    const data = board({ s2: { sessions: [paseo("m")] } });
    assert.equal(coarseChanged(live(agent("m")), live(agent("m", { status: "running" })), data), true);
    assert.equal(coarseChanged(live(agent("x")), live(agent("x", { status: "running" })), data), false);
  });
});

describe("同一件事有没有会话占着（标签 pg.key）", () => {
  const key = "step:p/s1";
  const subject = sessionReservation({ kind: "start", project: "p", step: "s1" });
  const held = (over: Partial<LiveAgent>) =>
    agent("h", { labels: plugin("p", "start", { "pg.key": key }), title: "项目 某一步", ...over });
  test("在跑、等回话的占着", () => {
    assert.equal(heldBy(live(held({ status: "running" })), subject).holder?.agentId, "h");
    assert.equal(heldBy(live(held({ pending: 1 })), subject).holder?.agentId, "h");
  });
  test("停着、出错、本轮结束的不占着，点了先问", () => {
    for (const over of [{}, { status: "error" }, { attention: true }]) {
      const h = heldBy(live(held(over)), subject);
      assert.equal(h.holder, null);
      assert.deepEqual(h.idle, { agentId: "h", title: "项目 某一步", kind: "start" });
    }
  });
  test("已关闭的、别的键、别的插件都不算", () => {
    const other = sessionReservation({ kind: "start", project: "p", step: "s2" });
    assert.deepEqual(heldBy(live(held({ status: "closed" })), subject), NOT_HELD);
    assert.deepEqual(heldBy(live(held({ status: "running" })), other), NOT_HELD);
    assert.deepEqual(heldBy(live(agent("x", { status: "running", labels: { "pg.key": key } })), subject), NOT_HELD);
  });
  test("快照没到：都不算", () => assert.deepEqual(heldBy(NOT_READY, subject), NOT_HELD));
});

describe("会话子行的「AI 拟定」：只认插件派的、标签 pg.auto 是 1 的会话", () => {
  test("立项、澄清带不带 pg.auto，别的值、不是插件派的", () => {
    const cases: [string, Record<string, string>, boolean][] = [
      ["自动立项", plugin("p", "promote", { "pg.auto": "1" }), true],
      ["自动澄清", plugin("p", "clarify", { "pg.auto": "1" }), true],
      ["当面立项", plugin("p", "promote"), false],
      ["当面澄清", plugin("p", "clarify"), false],
      ["别的值", plugin("p", "clarify", { "pg.auto": "0" }), false],
      ["不是插件派的", { "pg.auto": "1" }, false],
    ];
    for (const [what, labels, auto] of cases) assert.equal(sessionLook(live(agent("a", { labels })), "a")?.auto, auto, what);
  });
});

describe("想法的立项会话、项目的归类立项会话", () => {
  const promote = (ideas: string, status = "running") =>
    agent("pr", { labels: plugin("p", "promote", { "pg.key": "plan:p", "pg.idea": ideas }), status });
  test("pg.idea 是逗号连的几个编号：拆开按成员比（不按字串），勾的几条有一条在就算；停着的不锁、再点先问", () => {
    const snapshot = live(promote("i1,i2"));
    const holder = (ideas: string[], snap = snapshot, project = "p") => ideaHeld(snap, project, ideas).holder?.agentId ?? null;
    assert.deepEqual([holder(["i1"]), holder(["i3", "i2"]), holder(["i3"]), holder(["i1"], live(promote("i11"))), holder(["i1"], snapshot, "q")], ["pr", "pr", null, null, null]);
    assert.deepEqual(ideaHeld(live(promote("i1,i2", "idle")), "p", ["i2"]), { holder: null, idle: { agentId: "pr", title: "pr", kind: "promote" } });
  });
  test("归类立项只占段头的归类入口，立项按钮还能派", () => {
    const snapshot = live(agent("g", { labels: plugin("p", "group", { "pg.key": "plan:p" }), status: "running" }));
    assert.equal(groupHeld(snapshot, "p").holder?.agentId, "g");
    assert.deepEqual([ideaHeld(snapshot, "p", ["i1"]), groupHeld(live(promote("i1")), "p")], [NOT_HELD, NOT_HELD]);
  });
});

test("栏头「规划」：三个场景在做时带场景，自动推进停着等派出的会话也算；停着、收尾了、别的项目、专项都不算", () => {
  const plan = (mode: string, over: Partial<LiveAgent> = {}) => agent("pl", { labels: plugin("p", "plan", { "pg.key": "plan:p", "pg.mode": mode }), ...over });
  const child = agent("c", { status: "running", labels: plugin("p", "start", { "pg.advance": "pl" }) });
  const cases: [Live, string | null][] = [
    [live(plan("interactive", { status: "running" })), "interactive"],
    [live(plan("organize", { pending: 1 })), "organize"],
    [live(plan("advance"), child), "advance"],
    [live(plan("advance", { metadata: { "pg.advance.done": true } }), child), null],
    [live(plan("interactive")), null],
    [live(agent("r", { status: "running", labels: plugin("p", "review", { "pg.key": "plan:p" }) })), null],
    [live({ ...plan("organize", { status: "running" }), labels: plugin("q", "plan", { "pg.mode": "organize" }) }), null],
  ];
  for (const [snapshot, mode] of cases) assert.equal(planRunning(snapshot, "p")?.mode ?? null, mode);
  assert.equal(planRunning(live(plan("advance"), child), "p")?.agentId, "pl");
  const reservation = sessionReservation({ kind: "plan", project: "p" });
  const sync = sessionReservation({ kind: "sync", project: "p" });
  for (const [plannerStatus, status, pending, held] of [
    ["closed", "running", 1, true], ["closed", "running", 0, true], ["closed", "idle", 1, true],
    ["closed", "idle", 0, false], ["idle", "idle", 0, false], ["closed", "closed", 0, false],
  ] as const) {
    // 回放 Paseo 的 pendingPermissions，经 parseAgent 收成客户端 pending。
    const worker = parseAgent({ ...child, pending: undefined, status, pendingPermissions: Array.from({ length: pending }, () => ({})) })!;
    const snapshot = live(plan("advance", { status: plannerStatus }), worker);
    assert.equal(planRunning(snapshot, "p")?.mode, held ? "advance" : undefined);
    assert.equal(heldBy(snapshot, reservation).holder?.agentId, held ? "pl" : undefined);
    assert.equal(planningBlocker(snapshot, sync)?.code, held ? "planning-blocks-sync" : undefined);
    if (plannerStatus === "closed") assert.equal(heldBy(snapshot, reservation).idle, null);
  }
});

test("同步冲突处理停着时只显示在自己的入口，等回话时仍挡住其他规划会话", () => {
  const labels = plugin("p", "sync", { "pg.key": "plan:p" });
  const sync = agent("sync", { labels });
  const request = sessionReservation({ kind: "group", project: "p" });
  assert.deepEqual(heldBy(live(sync), request), NOT_HELD);
  assert.equal(heldBy(live(sync), sessionReservation({ kind: "sync", project: "p" })).idle?.agentId, "sync");
  assert.equal(planningBlocker(live(sync), request), null);
  assert.equal(planningBlocker(live({ ...sync, pending: 1 }), request)?.code, "sync-running");
  assert.equal(planningBlocker(live({ ...sync, status: "error", background: 1 }), request), null);
});

test("派完等实时快照出现这一次返回的编号", async () => {
  const entry = (id: string) => ({ agent: { id, status: "running", labels: plugin("p", "group", { "pg.key": "plan:p" }) } });
  const pageInfo = { hasMore: false, nextCursor: null };
  type Snapshot = { entries: ReturnType<typeof entry>[]; pageInfo: typeof pageInfo };
  type Receive = (snapshot: Snapshot) => void;
  let receive: Receive | undefined;
  const first = entry("already-running");
  const client = {
    rpc: async () => ({ data: null }),
    paseo: { agents: { list: async () => ({ subscription: {
      subscribe({ snapshot }: { snapshot: Receive }) {
        receive = snapshot;
        snapshot({ entries: [first], pageInfo });
        return () => {};
      },
      release: async () => {},
    } }) } },
  } as unknown as PluginClientContext;
  const stop = startLive(client);
  try {
    assert.equal(await waitForAgent(first.agent.id), true);
    assert.ok(receive);
    const waiting = waitForAgent("created");
    const unrelated = entry("also-dispatched");
    receive({ entries: [first, unrelated], pageInfo });
    assert.equal(await Promise.race([waiting, Promise.resolve("pending")]), "pending");
    receive({ entries: [first, unrelated, entry("created")], pageInfo });
    assert.equal(await waiting, true);
    assert.equal(await waitForAgent("created", 0), true);
    assert.equal(await waitForAgent("missing", 0), false);
  } finally {
    stop();
  }
});

test("会话列表分页补完、订阅没出错才算拉全；没拉全时列表里没有的会话待答说不准", async () => {
  const ask = { v: 1, round: 2, title: "t", count: 1, project: "p" };
  const entry = (id: string, metadata?: object) => ({ agent: { id, status: "idle", ...(metadata ? { metadata: { "pg.ask": metadata } } : {}) } });
  let observer: { snapshot: (data: unknown) => void; error: (error: unknown) => void } | undefined;
  let release = (_page: unknown) => {};
  const client = {
    rpc: async () => ({ data: null }),
    paseo: { agents: { list: async (input: { subscribe?: object }) =>
      input.subscribe
        ? { subscription: { subscribe(next: typeof observer) { observer = next; return () => {}; }, release: async () => {} } }
        : new Promise((done) => { release = done; }),
    } },
  } as unknown as PluginClientContext;
  const stop = startLive(client);
  const error = console.error;
  console.error = () => {};
  try {
    while (!observer) await new Promise((done) => setImmediate(done));
    const first = { entries: [entry("asking", ask)], pageInfo: { hasMore: true, nextCursor: "c" } };
    const look = () => [liveNow().complete, pendingAsk(liveNow(), "asking")?.round, pendingAsk(liveNow(), "later")];
    const steps: [string, () => void, unknown[]][] = [
      ["头一页到了、还在补页", () => observer!.snapshot(first), [false, 2, undefined]],
      ["补完", () => release({ entries: [entry("later")], pageInfo: { hasMore: false } }), [true, 2, null]],
      ["订阅出错（断线）", () => observer!.error(new Error("offline")), [false, 2, null]],
      ["重连后整份快照", () => observer!.snapshot({ entries: [entry("asking")], pageInfo: { hasMore: false } }), [true, undefined, null]],
    ];
    for (const [what, run, want] of steps) {
      run();
      await new Promise((done) => setImmediate(done));
      assert.deepEqual(look(), want, what);
    }
  } finally {
    console.error = error;
    stop();
  }
});

describe("需求的规划会话、项目的上线会话", () => {
  test("澄清中取实时标签和本机关联，优先回到这条需求的会话", () => {
    const sessions = ["tagged", "recent", "older", "closed"].map((id) => paseo(id, "record"));
    const recent = agent("recent", { activeAt: 20 });
    const older = agent("older", { activeAt: 10 });
    const closed = agent("closed", { status: "closed" });
    const tagged = agent("tagged", { labels: plugin("p", "clarify", { "pg.req": "r1" }), activeAt: null });
    const project = agent("project", { labels: plugin("p", "detail", { "pg.key": "plan:p", "pg.req": "r2" }), status: "running" });
    const snapshot = live(tagged, recent, older, closed, project);
    const linked = planLinked(snapshot, "p", "r1", [], sessions);
    assert.deepEqual({ ids: linked.agents.map((a) => a.id), gone: linked.gone }, { ids: ["recent", "older", "tagged"], gone: 1 });
    const owner = (snap: ReturnType<typeof live>) => clarifyHolder(snap, "p", { req: "r1", from_idea: [], sessions })?.agentId ?? null;
    assert.equal(owner(snapshot), "recent");
    assert.equal(owner(live(recent, { ...tagged, pending: 1 }, project)), "tagged");
    assert.equal(owner(live(tagged)), "tagged");
    assert.equal(owner(live(closed)), null);
    assert.equal(owner(live()), null);
    assert.equal(owner(live(project)), null);
  });

  test("规划会话按需求、候选短名或想法来源关联到需求", () => {
    const snapshot = live(
      agent("c", { labels: plugin("p", "clarify", { "pg.req": "r1" }) }),
      agent("d", { labels: plugin("p", "detail", { "pg.req": "r1", "pg.step": "s2" }) }),
      agent("otherReq", { labels: plugin("p", "clarify", { "pg.req": "r2" }) }),
      agent("pc", { labels: plugin("p", "promote", { "pg.candidate": "r1" }) }),
      agent("otherCandidate", { labels: plugin("p", "promote", { "pg.candidate": "r2" }) }),
      agent("single", { labels: plugin("p", "promote", { "pg.idea": "i1" }) }),
      agent("multiple", { labels: plugin("p", "promote", { "pg.idea": "i2,i3" }) }),
      agent("otherIdea", { labels: plugin("p", "promote", { "pg.idea": "i4" }) }),
    );
    assert.deepEqual(planLinked(snapshot, "p", "r1", ["i1", "i3"]).agents.map((a) => a.id), ["c", "pc", "single", "multiple"]);
    assert.deepEqual(planLinked(snapshot, "p", "r1").agents.map((a) => a.id), ["c", "pc"]);
  });

  test("上线：标签是上线的，加 pg 按上线会话名对上的", () => {
    const snapshot = live(agent("d1", { labels: plugin("p", "deploy") }), agent("d2", { status: "running" }));
    const linked = deployLinked(snapshot, "p", [paseo("d2", "name"), paseo("gone", "name")]);
    assert.deepEqual(linked.agents.map((a) => a.id), ["d2", "d1"]);
    assert.equal(lookOf(linked, false).spin, true);
    assert.equal(lookOf(deployLinked(live(), "p", [paseo("gone", "name")]), true).spin, false);
  });
});

describe("从工作区跳到看板哪", () => {
  const data = board({ f1: { state: "merged", sessions: [paseo("man")] }, deploy: [paseo("dep", "name")] });
  for (const [why, labels, target] of [
    ["做一步：所属需求照最新计划（标签上还是 r1）", plugin("p", "start", { "pg.step": "s1", "pg.req": "r1" }), { kind: "step", project: "p", step: "s1", req: "r2" }],
    ["细化某一步：去步骤详情", plugin("p", "detail", { "pg.step": "s2", "pg.req": "r1" }), { kind: "step", project: "p", step: "s2", req: "r1" }],
    ["零碎修补的步", plugin("p", "resume", { "pg.step": "f1" }), { kind: "step", project: "p", step: "f1", req: FIXES }],
    ["候选步", plugin("p", "reassign", { "pg.step": "i1" }), { kind: "step", project: "p", step: "i1", req: CANDIDATE_STEPS }],
    ["计划里查不到的步照标签", plugin("p", "start", { "pg.step": "old", "pg.req": "r9" }), { kind: "step", project: "p", step: "old", req: "r9" }],
    ["澄清需求：去需求页", plugin("p", "clarify", { "pg.req": "r1" }), { kind: "req", project: "p", req: "r1" }],
    ["上线：去待上线清单", plugin("p", "deploy"), { kind: "deploy", project: "p" }],
    ["配置：去项目页", plugin("p", "configure"), { kind: "project", project: "p" }],
    ["当面规划：去项目页", plugin("p", "plan", { "pg.mode": "interactive" }), { kind: "project", project: "p" }],
    ["分流：去候选页", plugin("p", "triage"), { kind: "req", project: "p", req: CANDIDATE_STEPS }],
    ["消化：去待消化页", plugin("p", "digest"), { kind: "req", project: "p", req: RESOLVED }],
    ["已取消接入的项目：不跳", plugin("gone", "start", { "pg.step": "s1" }), null],
    ["认不得的 pg.kind：不跳", plugin("p", "someday"), null],
  ] as const)
    test(why, () => assert.deepEqual(agentTarget(agent("a", { labels }), data), target));

  test("手动开的会话：pg 对到已合并的步也照跳（验收期保留）", () =>
    assert.deepEqual(agentTarget(agent("man"), data), { kind: "step", project: "p", step: "f1", req: FIXES }));
  test("手动开的上线会话：去待上线清单", () => assert.deepEqual(agentTarget(agent("dep"), data), { kind: "deploy", project: "p" }));
  test("无关的会话：不跳", () => assert.equal(agentTarget(agent("other"), data), null));

  test("立项的会话：想法、候选立成需求以后去那条需求，还没立成的去项目页", () => {
    const ideas = ["i20261202-061546", "i20261202-061547"];
    const promoted = layersSchema.parse(
      layersInput({
        requirements: [
          { req: "export-all", title: "导出全部", state: "to-clarify", progress: { total: 0, done: 0 }, sections: [], resolved: [], steps: [], from_idea: ideas, sessions: [] },
        ],
      }),
    );
    const labels = (idea: string) => plugin("p", "promote", { "pg.idea": idea });
    assert.deepEqual(agentTarget(agent("a", { labels: labels("i20261202-061547") }), promoted), { kind: "req", project: "p", req: "export-all" });
    assert.deepEqual(agentTarget(agent("a", { labels: labels("i20261202-061548") }), promoted), { kind: "project", project: "p" });
    assert.equal(agentTarget(agent("a", { labels: labels("i20261202-061548,i20261202-061546") }), promoted)?.kind, "req");
    const candidate = (step: string) => plugin("p", "promote", { "pg.candidate": step });
    assert.deepEqual(agentTarget(agent("a", { labels: candidate("export-all") }), promoted), { kind: "req", project: "p", req: "export-all" });
    assert.deepEqual(agentTarget(agent("a", { labels: candidate("not-yet") }), promoted), { kind: "project", project: "p" });
  });

  test("按工作区分组，没有工作区的不算", () => {
    const groups = byWorkspace(live(agent("a", { workspaceId: "w" }), agent("b", { workspaceId: "w" }), agent("c", { workspaceId: null })));
    assert.deepEqual([...groups].map(([w, list]) => [w, list.map((a) => a.id)]), [["w", ["a", "b"]]]);
  });

  test("去处在看板上选中哪", () => {
    assert.deepEqual(targetSelection({ kind: "step", project: "p", req: "r2", step: "s1" }), { project: "p", req: "r2", step: "s1" });
    assert.deepEqual(targetSelection({ kind: "req", project: "p", req: "r1" }), { project: "p", req: "r1" });
    assert.deepEqual(targetSelection({ kind: "deploy", project: "p" }), { project: "p", req: DEPLOY });
    assert.deepEqual(targetSelection({ kind: "project", project: "p" }), { project: "p" });
  });
});

describe("工作会话徽标：五种角色、五档颜色、一区挑主会话", () => {
  const idea = (n: number) => `i20261205-00000${n}`;
  const reqOf = (req: string, state: string, steps: object[], from_idea: string[] = []) =>
    ({ req, title: `需求${req}`, state, progress: { total: steps.length, done: 0 }, sections: [], resolved: [], steps, from_idea });
  /** 两份看板步都一样：rDone 已拆出步且 sDone 已合并，rOpen 待澄清，rNd 名下只有待细化的步；todo 那份项目级的待办都还在。 */
  function boards() {
    const detail = {
      requirements: [
        reqOf("rDone", "in-progress", [stepRow("sDone", "rDone", { state: "merged", sessions: [paseo("man")] })], [idea(1)]),
        reqOf("rOpen", "to-clarify", [], [idea(2)]),
        reqOf("rNd", "clarified", [stepRow("sNd", "rNd", { state: "needs-details" })]),
      ],
      fixes: { count: 1, steps: [stepRow("f1", null)] },
      candidates: { count: 1, steps: [stepRow("i1", null, { state: "candidate" })] },
      deploy_sessions: [paseo("dep", "name")],
    };
    const done = layersSchema.parse(layersInput(detail));
    const base = layersInput({
      ...detail,
      candidate_triage: { needs_triage: [stepRow("i1", null, { state: "candidate" })], needs_decision: [] },
      resolved: { count: 1, items: [] },
      deploy_list: { total: 1, outside: 0, outside_stages: [], groups: [] },
    });
    const todo = layersSchema.parse({
      ...base,
      projects: [{ id: "p", name: "P", plan_sync: { conflict: true }, zero_commit: true }],
      rows: [{ stage: null, status_code: "waiting", action: null, project: "p", kind: "configure", waiting: [] }],
      overview: { ...base.overview, projects: [{ id: "p", name: "P", deploying: true }] },
    });
    return { done, todo };
  }
  const { done, todo } = boards();
  const step = (id: string) => ({ "pg.step": id });
  const I = SESSION_ROLE_ICONS;
  // 停着的会话：去处、图标、任务名，看板上已落地（done）和还没落地（todo）各是哪档
  for (const [why, labels, target, icon, task, onDone, onTodo] of [
    ["当面规划", plugin("p", "plan", { "pg.mode": "interactive" }), { kind: "project", project: "p" }, "projectPlan", "interactive", "muted", "muted"],
    ["规划没写场景按当面", plugin("p", "plan"), { kind: "project", project: "p" }, "projectPlan", "interactive", "muted", "muted"],
    ["自动整理", plugin("p", "plan", { "pg.mode": "organize" }), { kind: "project", project: "p" }, "projectPlan", "organize", "muted", "muted"],
    ["自动推进没收尾", plugin("p", "plan", { "pg.mode": "advance" }), { kind: "project", project: "p" }, "projectPlan", "advance", "muted", "muted"],
    ["立项已拆出步", plugin("p", "promote", { "pg.idea": idea(1) }), { kind: "req", project: "p", req: "rDone" }, "reqPlan", null, "success", "success"],
    ["立项的需求待澄清", plugin("p", "promote", { "pg.idea": idea(2) }), { kind: "req", project: "p", req: "rOpen" }, "reqPlan", null, "muted", "muted"],
    ["立项还没建需求", plugin("p", "promote", { "pg.idea": idea(3) }), { kind: "project", project: "p" }, "reqPlan", "promote", "muted", "muted"],
    ["归类立项", plugin("p", "group"), { kind: "project", project: "p" }, "reqPlan", "group", "muted", "muted"],
    ["澄清已拆出步", plugin("p", "clarify", { "pg.req": "rDone" }), { kind: "req", project: "p", req: "rDone" }, "reqPlan", null, "success", "success"],
    ["澄清还没敲定", plugin("p", "clarify", { "pg.req": "rOpen" }), { kind: "req", project: "p", req: "rOpen" }, "reqPlan", null, "muted", "muted"],
    ["细化需求：有步不再待细化", plugin("p", "detail", { "pg.req": "rDone" }), { kind: "req", project: "p", req: "rDone" }, "reqPlan", null, "success", "success"],
    ["细化需求：步都待细化", plugin("p", "detail", { "pg.req": "rNd" }), { kind: "req", project: "p", req: "rNd" }, "reqPlan", null, "muted", "muted"],
    ["细化某一步：已细化", plugin("p", "detail", { "pg.req": "rDone", ...step("sDone") }), { kind: "step", project: "p", req: "rDone", step: "sDone" }, "reqPlan", null, "success", "success"],
    ["细化某一步：待细化", plugin("p", "detail", { "pg.req": "rNd", ...step("sNd") }), { kind: "step", project: "p", req: "rNd", step: "sNd" }, "reqPlan", null, "muted", "muted"],
    ["分流", plugin("p", "triage"), { kind: "req", project: "p", req: CANDIDATE_STEPS }, "reqPlan", null, "success", "muted"],
    ["消化", plugin("p", "digest"), { kind: "req", project: "p", req: RESOLVED }, "reqPlan", null, "success", "muted"],
    ["开工的步已合并", plugin("p", "start", step("sDone")), { kind: "step", project: "p", req: "rDone", step: "sDone" }, "step", null, "success", "success"],
    ["接手的零碎修补没合并", plugin("p", "resume", step("f1")), { kind: "step", project: "p", req: FIXES, step: "f1" }, "step", null, "muted", "muted"],
    ["重派的候选", plugin("p", "reassign", step("i1")), { kind: "step", project: "p", req: CANDIDATE_STEPS, step: "i1" }, "step", null, "muted", "muted"],
    ["上线", plugin("p", "deploy"), { kind: "deploy", project: "p" }, "deploy", null, "success", "muted"],
    ["复盘", plugin("p", "review"), { kind: "project", project: "p" }, "maintenance", "review", "muted", "muted"],
    ["计划同步", plugin("p", "sync"), { kind: "project", project: "p" }, "maintenance", "sync", "success", "muted"],
    ["上线配置", plugin("p", "configure"), { kind: "project", project: "p" }, "maintenance", "configure", "success", "muted"],
    ["测试健康", plugin("p", "health"), { kind: "project", project: "p" }, "maintenance", "health", "muted", "muted"],
    ["初始提交", plugin("p", "initial-commit"), { kind: "project", project: "p" }, "maintenance", "initialCommit", "success", "muted"],
  ] as const)
    test(why, () => {
      const a = agent("a", { labels });
      const got = (data: Layers) => sessionBadge(a, data, [a]);
      assert.deepEqual(
        [got(done)?.target, got(done)?.icon, got(done)?.task, got(done)?.tone, got(todo)?.tone],
        [target, SESSION_ROLE_ICONS[icon], task, onDone, onTodo],
      );
    });

  test("手动开的会话：pg 对上的步是露滴，上线是嫩芽；无关的、项目不在看板上的没有徽标", () => {
    const look = (a: LiveAgent, data: Layers) => sessionBadge(a, data, [a]) && [sessionBadge(a, data, [a])!.icon, sessionBadge(a, data, [a])!.tone];
    assert.deepEqual(look(agent("man"), done), [I.step, "success"]);
    assert.deepEqual(look(agent("dep"), done), [I.deploy, "success"]);
    assert.deepEqual(look(agent("dep"), todo), [I.deploy, "muted"]);
    assert.equal(sessionBadge(agent("other", { pending: 1 }), done, []), null);
    assert.equal(sessionBadge(agent("x", { labels: plugin("gone", "plan") }), done, []), null);
  });

  test("五档优先级：出错 > 等你处理 > 进行中 > 已落地 > 灰；步的记号只在没合并时算", () => {
    const ask = { "pg.ask": { v: 1, round: 1, title: "问", count: 2, project: "p" } };
    const tone = (stepId: string, mark: string | null, over: Partial<LiveAgent> = {}) => {
      const data = boards().done;
      const row = data.project_details[0]!.requirements.flatMap((r) => r.steps).concat(data.project_details[0]!.fixes.steps)
        .find((s) => s.step === stepId)!;
      row.mark = mark;
      const a = agent("a", { labels: plugin("p", "start", step(stepId)), ...over });
      return sessionBadge(a, data, [a])?.tone;
    };
    const cases: [string, string | undefined, string][] = [
      ["会话出错", tone("f1", null, { status: "error" }), "danger"],
      ["合并失败压过等批准", tone("f1", "merge-failed", { pending: 1 }), "danger"],
      ["等批准", tone("f1", null, { pending: 1 }), "warning"],
      ["停在提问卡", tone("f1", null, { metadata: ask }), "warning"],
      ["停了没合并", tone("f1", "stopped-unmerged"), "warning"],
      ["被收件箱挡着", tone("f1", "action-needed"), "warning"],
      ["在跑时残留的停了没合并不压过进行中", tone("f1", "stopped-unmerged", { status: "running" }), "info"],
      ["在跑时残留的旧等你处理不压过进行中", tone("f1", "action-needed", { status: "running" }), "info"],
      ["进行中", tone("f1", null, { status: "running" }), "info"],
      ["后台任务在跑", tone("f1", null, { background: 1 }), "info"],
      ["没合并的步空闲不误绿", tone("f1", null), "muted"],
      ["本轮结束没看也是灰", tone("f1", null, { attention: true }), "muted"],
      ["已合并的步留着旧记号照样绿", tone("sDone", "merge-failed"), "success"],
      ["已合并的步在跑是蓝", tone("sDone", null, { status: "running" }), "info"],
    ];
    assert.deepEqual(cases.map(([why, got]) => [why, got]), cases.map(([why, , want]) => [why, want]));
  });

  /** done 那份看板的总览换上这几件等你的事（零碎修补 f1 已开工、没合并）。 */
  const waitingOn = (...waiting: object[]) =>
    layersSchema.parse({ ...done, overview: { ...done.overview, waiting, waiting_count: waiting.length } });
  const onF1 = plugin("p", "start", step("f1"));

  test("同一步多会话不串扰：等批的旧会话土黄，在跑的蓝、空闲的灰；回话入口照指向旧会话", () => {
    const old = agent("old", { labels: onF1, pending: 1, activeAt: 1 });
    const running = agent("run", { labels: onF1, status: "running", activeAt: 5 });
    const idle = agent("idle", { labels: onF1, activeAt: 3 });
    const reply = { project: "p", req: null, step: "f1", code: "reply", action: { id: "reply", step: "f1", session_id: "old" }, blocking_steps: [] };
    const raw = waitingOn(reply);
    const all = [old, running, idle];
    const data = overlayLayers(raw, liveIndex(live(...all), raw));
    assert.deepEqual(all.map((a) => sessionBadge(a, data, all)?.tone), ["warning", "info", "muted"]);
    assert.deepEqual(data.overview.waiting.map((w) => w.action?.session_id), ["old"]);
    // 旧会话不在快照里（另一台设备、快照没追上），pg 给的回话指着它：空闲的那个照样灰；单独停下等你回话的照样土黄
    const quiet = waitingOn(reply);
    quiet.project_details[0]!.fixes.steps[0]!.mark = "action-needed";
    assert.equal(sessionBadge(idle, quiet, [idle])?.tone, "muted");
    assert.equal(sessionBadge(agent("old", { labels: onF1 }), quiet, [idle])?.tone, "warning");
  });

  test("步或它的需求被收件箱挡着：会话在跑也土黄", () => {
    const inbox = (over: object) => ({ project: "p", req: null, step: null, code: "inbox-respond", action: null, blocking_steps: [], ...over });
    const running = agent("run", { labels: onF1, status: "running" });
    for (const item of [inbox({ step: "f1" }), inbox({ req: "rDone", blocking_steps: [{ step: "f1", name: "步f1", req: null }] })]) {
      const raw = waitingOn(item);
      const data = overlayLayers(raw, liveIndex(live(running), raw));
      assert.equal(sessionBadge(running, data, [running])?.tone, "warning");
    }
  });

  test("看板给了本地运行时还忙：空闲的会话按进行中，没给的照灰", () => {
    const idle = agent("a", { labels: onF1 });
    const busy = waitingOn();
    busy.project_details[0]!.fixes.steps[0]!.sessions = [{ ...paseo("a"), runtime_busy: true }];
    assert.equal(sessionBadge(idle, busy, [idle])?.tone, "info");
    assert.equal(sessionBadge(idle, done, [idle])?.tone, "muted");
    assert.equal(sessionBadge(agent("a", { labels: onF1, archivedAt: "2026-12-15T00:00:00Z" }), busy, [])?.tone, "muted");
  });

  test("自动推进：派出的会话还在跑是蓝，收尾了绿，停着没收尾灰", () => {
    const planner = (over: Partial<LiveAgent> = {}) => agent("adv", { labels: plugin("p", "plan", { "pg.mode": "advance" }), ...over });
    const child = agent("c", { labels: plugin("p", "start", { ...step("f1"), "pg.advance": "adv" }), status: "running" });
    const closed = planner({ status: "closed" });
    assert.equal(sessionBadge(closed, done, [closed, child])?.tone, "info");
    assert.equal(sessionBadge(closed, done, [closed])?.tone, "muted");
    assert.equal(sessionBadge(planner({ metadata: { "pg.advance.done": true } }), done, [])?.tone, "success");
  });

  test("一区几个会话：只看看板会话，出错、等你处理、进行中在前，同档按最近活跃", () => {
    const cfg = agent("cfg", { labels: plugin("p", "configure"), activeAt: 9 });
    const running = agent("run", { labels: plugin("p", "start", step("f1")), status: "running", activeAt: 5 });
    const asking = agent("ask", { labels: plugin("p", "clarify", { "pg.req": "rOpen" }), activeAt: 1, metadata: { "pg.ask": { v: 1, round: 1, title: "问", count: 1, project: "p" } } });
    const stranger = agent("x", { status: "error", pending: 1 });
    const pick = (...list: LiveAgent[]) => workspaceBadge(list, done, list)?.agent.id ?? null;
    assert.equal(pick(cfg, running, asking, stranger), "ask");
    assert.equal(pick(cfg, running, stranger), "run");
    assert.equal(pick(cfg, agent("old", { labels: plugin("p", "review"), activeAt: 1 })), "cfg");
    assert.equal(pick(agent("new", { labels: plugin("p", "review"), activeAt: 20 }), cfg), "new");
    assert.equal(pick(stranger), null);
  });

  test("徽标的字、读屏念的、顶栏按钮：图标跟侧栏一套，短文案按落点", () => {
    const badgeOf = (labels: Record<string, string>) => sessionBadge(agent("a", { labels }), done, [])!;
    const plan = badgeOf(plugin("p", "plan", { "pg.mode": "organize" }));
    assert.equal(badgeLabel(ZH, plan, done), "自动整理");
    assert.equal(badgeLabel(EN, plan, done), "Auto-organize");
    assert.deepEqual(headerLook(ZH, plan, done), { icon: I.projectPlan, label: "项目", title: "看板 · P · 自动整理" });
    assert.deepEqual(headerLook(EN, plan, done), { icon: I.projectPlan, label: "Project", title: "Projects · P · Auto-organize" });
    assert.equal(badgeA11y(ZH, plan, done), "空闲。P的自动整理，点了打开这个项目");
    const fix = badgeOf(plugin("p", "resume", step("f1")));
    assert.equal(badgeLabel(ZH, fix, done), "零碎修补");
    assert.deepEqual(headerLook(ZH, fix, done), { icon: I.step, label: "步骤", title: "看板 · 步f1" });
    assert.deepEqual(headerLook(EN, badgeOf(plugin("p", "triage")), done), { icon: I.reqPlan, label: "Requirement", title: "Projects · Candidates" });
    assert.deepEqual(headerLook(ZH, badgeOf(plugin("p", "deploy")), done), { icon: I.deploy, label: "待上线", title: "看板 · 待上线清单" });
    assert.equal(badgeA11y(EN, badgeOf(plugin("p", "deploy")), done), "Landed, can archive. Deploy list. Opens it.");
  });
});

describe("细化中：规划会话这一轮写过这条需求（detailingAgent）", () => {
  /** 这一轮的起点（毫秒）；记录时刻是秒。 */
  const TURN = 1_000_000;
  const planner = (over: Partial<LiveAgent> = {}) => agent("pl", { status: "running", turnAt: TURN, ...over });
  const ended = planner({ status: "idle", turnAt: null });
  const next = live(planner({ turnAt: 2_000_000 }));
  const wrote = (at: number, id = "pl") => paseo(id, "record", at);
  const both = [wrote(1002, "other"), wrote(1001)];
  const cases: [string, Live, string, SessionLink[], string | null][] = [
    ["已敲定、没有步骤开工（0 步也算），这一轮写过它", live(planner()), "clarified", [wrote(1000)], "pl"],
    ["等批准、等提问框回话还在同一轮里", live(planner({ pending: 1 })), "clarified", [wrote(1001)], "pl"],
    ["pg 读不到快照时给的记录（unknown、没名字）照样拿实时快照对", live(planner()), "clarified", [{ ...wrote(1000), provider: null, name: null, status: "unknown" }], "pl"],
    ["没敲定的不算", live(planner()), "to-clarify", [wrote(1000)], null],
    ["已有步骤开工的不算", live(planner()), "in-development", [wrote(1000)], null],
    ["上线中的不算", live(planner()), "live", [wrote(1000)], null],
    ["不是记录对上的不算", live(planner()), "clarified", [paseo("pl", "binding", 1000)], null],
    ["写在上一轮不算：会话拆完再跑一轮、没写它，不回立项段", live(planner()), "clarified", [wrote(999)], null],
    ["这一轮结束就不算", live(ended), "clarified", [wrote(1000)], null],
    ["停着、后台任务还挂着的不算", live({ ...ended, background: 1 }), "clarified", [wrote(1000)], null],
    ["关闭的不算", live(planner({ status: "closed" })), "clarified", [wrote(1000)], null],
    ["归档的（快照里没有）不算", live(), "clarified", [wrote(1000)], null],
    ["几个会话都写过：取排在前面（最近写过）的那个在跑的", live(planner(), agent("other", { status: "running", turnAt: TURN })), "clarified", both, "other"],
    ["几个会话都写过：排在前面的不在跑，取下一个", live(planner()), "clarified", both, "pl"],
    ["局限 1：用普通文字问完停下当它收工，下一轮只回话、不写它，不回细化中", next, "clarified", [wrote(1000)], null],
    ["局限 1：下一轮又写它，回到细化中", next, "clarified", [wrote(2000)], "pl"],
    ["局限 3、5：一个会话管几条需求、回头改拆好的需求，这一轮写过的算", next, "clarified", [wrote(2001)], "pl"],
    ["局限 3：同一个会话这一轮没写过的不算", next, "clarified", [wrote(1500)], null],
    ["局限 7：快照还没到不算", NOT_READY, "clarified", [wrote(1000)], null],
    ["局限 8：会话不报轮次起点（别家没报）不算", live(planner({ turnAt: null })), "clarified", [wrote(1000)], null],
  ];
  for (const [name, snapshot, state, sessions, want] of cases)
    test(name, () => assert.equal(detailingAgent(snapshot, { state, sessions }), want));
});
