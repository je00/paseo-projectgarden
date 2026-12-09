// 起会话前后的判断（server/guard.ts）：防连点、同一件事已有会话时不派、认按钮要派的事、开场白（模型名和读回来核对在 any-provider.test.mts）。
// 跑法：npm test（node 自己去掉类型再跑，不用编译；后缀 .mts 让 node 直接当 ES 模块读）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { Action, Blocker, InboxItem, Layers, StepRow, Waiting } from "../shared/board.ts";
import { dispatchRpc, EXTRA_MAX, layersSchema, PLUGIN_LABEL, sessionKey, sessionReservation } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { planSyncSchema } from "../shared/sync.ts";
import { clarifyHolder, heldBy, parseAgent, planningBlocker } from "../client/live.ts";
import { liveIndex, overlayLayers } from "../client/overlay.ts";
import { layersInput, live, paseo, plugin, req, row, step as fixtureStep } from "./fixtures.mts";
import {
  type AgentLike,
  blockedProblem,
  type DispatchInput,
  extraProblem,
  findTarget,
  makeLocks,
  occupant,
  type Place,
  promptFor,
  sh,
  type StepWorktree,
} from "../server/guard.ts";

const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;
const pick = { provider: "claude", model: "haiku", effort: "low" };
const root = { root: "/work/shop", plan: "/store/plans/shop-1a" };
const worktree = (branch = "ready1", over: Partial<StepWorktree> = {}): Place => ({
  ...root,
  worktree: { directory: `/paseo/worktrees/h/${branch}`, repo: "shop", branch, atRoot: true, kept: true, others: [], ...over },
});

function blocker(code: string, over: Partial<Blocker> = {}): Blocker {
  return { code, scope_items: [], missing: [], ...over };
}

/** 需求 alpha 下的一步，默认待开工、pg 没给动作（能派的在 layers 里写上）。 */
const step = (name: string, over: Partial<StepRow> = {}): StepRow =>
  fixtureStep(name, "ready", { name: `步${name}`, req: "alpha", action: null, ...over });

function layers(): Layers {
  const cand1 = step("cand1", { req: null, state: "candidate" });
  const cand2 = step("cand2", { req: null, state: "candidate" });
  const going = { step: "going1", name: "步going1", req: "alpha" };
  const scout = { step: "scout1", name: "探路：怎么做", req: "alpha" };
  const paused = (name: string, over?: Partial<StepRow>) => step(name, { state: "in-progress", mark: "paused", ...over });
  const vague = (name: string, over: Partial<StepRow>) => step(name, { state: "needs-details", ...over });
  const resume = (name: string, resume_kind: "paused" | "orphan", repos = ["code"]): Action => ({
    id: "resume", step: name, resume_kind, branches: repos.map((repo) => ({ repo, branch: name })),
  });
  const steps = [
    step("ready1", { action: { id: "start", step: "ready1", mode: "take", model: null } }),
    step("blocked1", { blocked: blocker("overlap", { step: "x", name: "x", req: null }) }),
    step("going1", { state: "in-progress", running: true, claimed: true }),
    step("broken1", { state: "in-progress", claimed: true }),
    step("idle1", { state: "in-progress", mark: "session-idle", claimed: true }),
    step("review1", { state: "in-progress", mark: "in-review", claimed: true }),
    vague("vague1", { action: { id: "detail", step: "vague1" } }),
    vague("owned1", { detailed_by: [scout], waiting_after: [going] }),
    vague("owned2", { detailed_by: [scout, { step: "scout2", name: "探路：另一处", req: "beta" }] }),
    vague("vagueafter1", { waiting_after: [going] }),
    step("after1", { blocked: blocker("after", going), waiting_after: [going] }),
    step("after2", { waiting_after: [going, { step: "fix1", name: "修个错", req: null }] }),
    paused("paused1", {
      paused_reason: "等上游接口定下来", paused_at: 1764500000, claimed: true, action: resume("paused1", "paused"),
    }),
    paused("paused2", { claimed: true, action: resume("paused2", "orphan", ["code", "ops"]) }),
    paused("pausedfull1", { blocked: blocker("full", { used: 1, limit: 1 }) }),
    paused("pausedafter1", { waiting_after: [going] }),
    paused("pausedbroken1"),
  ];
  const base = layersInput({
    id: "p1",
    requirements: [
      { ...req("alpha", steps), title: "甲", state: "in-development" },
      { ...req("beta", []), title: "乙", state: "to-clarify" },
      { ...req("gamma", []), title: "丙", state: "confirmed" },
    ],
    candidates: { count: 2, steps: [cand1, cand2] },
    ideas: { count: 2, items: [{ id: "i20261202-061547", text: "导出也支持 --all", created_at: 1796183142 }, { id: "i20261201-213000", text: "导入也要能跳过重复的", created_at: 1796151595 }] },
    candidate_triage: {
      needs_triage: [{ ...cand1, triage: null }],
      needs_decision: [{ ...cand2, triage: { on: "2026-12-02", suggestion: "fix", reason: "改一个文件就好" } }],
    },
  });
  const waiting = { project: "p1", detail: null, questions: null, reasons: [], blocking_steps: [] };
  const reassign = (step: string, detail: string, reason: string): Waiting => ({
    ...waiting, req: "alpha", step, code: "reassign", detail, reasons: [reason],
    action: { id: "reassign", step, branches: [{ repo: "code", branch: step }] },
  });
  return {
    ...base,
    projects: [{ id: "p1", name: "商城", language: "zh", zero_commit: false }],
    rows: [
      row("gamma", "develop", { project: "p1", status_code: "needs-details", action: { id: "detail", req: "gamma" }, title: "丙" }),
      { stage: null, status_code: "waiting", action: { id: "configure" }, project: "p1", kind: "configure", waiting: [] },
      row("alpha", "develop", {
        project: "p1",
        status_code: "paused",
        action: { id: "resume", step: "paused1", branches: [{ repo: "code", branch: "paused1" }] },
        title: "甲",
      }),
    ],
    overview: {
      ...base.overview,
      waiting_count: 2,
      waiting: [
        { ...waiting, req: "beta", step: null, code: "clarify", action: { id: "clarify", req: "beta" } },
        reassign("broken1", "测试红了", "merge-failed"),
        reassign("pausedbroken1", "额度用完", "session-error"),
      ],
    },
    timezone: null,
  };
}

test("零提交项目先整理初始提交，会话要求核对忽略规则和候选文件，再请 Owner 确认", () => {
  const data = layers();
  const initial = dispatchRpc.input.parse({ kind: "initial-commit", project: "p1", model: pick });
  assert.deepEqual(findTarget(data, initial), problem("initial-commit-not-needed"));
  data.projects[0]!.zero_commit = true;
  for (const kind of ["start", "resume", "reassign"] as const) {
    assert.deepEqual(findTarget(data, { kind, project: "p1", step: "ready1" }), problem("zero_commit"));
  }
  for (const lang of ["zh", "en"] as const) {
    data.projects[0]!.language = lang;
    const target = findTarget(data, initial);
    assert.ok(!("code" in target));
    const text = promptFor(initial.kind, target, pick, root);
    assert.match(text, /\.gitignore/);
    assert.match(text, /(?:Owner.*确认|Owner.*approv)/i);
    assert.match(text, /(?:逐项暂存|stage the approved files individually)/);
  }
});

test("同一步在派时拦开工、接手、重派，派完放开", () => {
  const locks = makeLocks();
  const reserve = (kind: "start" | "resume" | "reassign", step = "a") => sessionReservation({ kind, project: "p1", step });
  const start = reserve("start");
  assert.equal(locks.take(start), true);
  assert.equal(locks.take(reserve("resume")), false);
  assert.equal(locks.take(reserve("reassign")), false);
  assert.equal(locks.take(reserve("start", "b")), true);
  locks.drop(start);
  assert.equal(locks.take(reserve("resume")), true);
});

test("前后端都认自动推进自己及其未归档的在跑或等批会话，收尾后释放占位", () => {
  const plan = sessionReservation({ kind: "plan", project: "p1" });
  const sync = sessionReservation({ kind: "sync", project: "p1" });
  const parent = { id: "plan", title: "Planner", status: "idle", labels: plugin("p1", "plan", { "pg.mode": "advance" }) };
  const child = { id: "child", title: "Step", status: "running", labels: plugin("p1", "start", { "pg.advance": "plan" }) };
  const selfRunning = { ...parent, status: "running" };
  const closed = { ...parent, status: "closed" };
  for (const [planner, worker, doing] of [
    [parent, child, true],
    [selfRunning, { ...child, status: "idle" }, true],
    [{ ...selfRunning, labels: plugin("p1", "plan", { "pg.mode": "interactive" }) }, child, true],
    [{ ...selfRunning, labels: plugin("p1", "plan", { "pg.mode": "organize" }) }, child, true],
    [{ ...selfRunning, labels: plugin("p2", "plan", { "pg.mode": "advance" }) }, child, false],
    [parent, { ...child, status: "idle", backgroundWork: { count: 1 } }, true],
    [parent, { ...child, status: "idle", backgroundWork: { count: 1, runningCount: 0 } }, false],
    [parent, { ...child, archivedAt: "2026-12-02T00:00:00Z" }, false],
    [parent, { ...child, labels: plugin("p1", "start", { "pg.advance": "another-run" }) }, false],
    [closed, child, true],
    [closed, { ...child, status: "idle", pendingPermissions: [{}], labels: plugin("p1", "deploy", { "pg.advance": "plan" }) }, true],
    [closed, { ...child, status: "closed" }, false],
    [{ ...parent, status: "running", metadata: { "pg.advance.done": true } }, child, false],
  ] as const) {
    const agents = [planner, worker];
    assert.equal(occupant(agents, plan)?.code, doing ? "planning-session-running" : undefined);
    const snapshot = live(...agents.flatMap((a) => parseAgent(a) ?? []));
    assert.equal(heldBy(snapshot, plan).holder?.agentId, doing ? "plan" : undefined);
    assert.equal(planningBlocker(snapshot, sync)?.code, doing ? "planning-blocks-sync" : undefined);
  }
});

test("推进占位承认本轮主会话及派出的工作会话名下的子 Agent", () => {
  const planner = agentLike("run", plugin("p1", "plan", { "pg.mode": "advance" }));
  const worker = agentLike("step", plugin("p1", "start", { "pg.advance": "run" }));
  const plan = sessionReservation({ kind: "plan", project: "p1" });
  for (const [main, dispatched] of [
    [{ ...planner, subagents: { running: true } }, worker],
    [{ ...planner, subagents: { running: false, waitingId: "review" } }, worker],
    [planner, { ...worker, subagents: { running: false, waitingId: "review" } }],
  ]) assert.equal(occupant([main, dispatched], plan)?.code, "planning-session-running");

  function agentLike(id: string, labels: Record<string, string>): AgentLike {
    return { id, labels, title: id, status: "idle" };
  }
});

test("派发只收当前操作的选项，并按项目配置核对自动上线", () => {
  const data = layers();
  for (const [kind, options, valid] of [
    ["plan", { mode: "interactive" }, true], ["plan", { mode: "organize" }, true], ["plan", { mode: "advance", autoDeploy: true }, true],
    ["plan", {}, false], ["plan", { mode: "other" }, false], ["plan", { mode: "interactive", autoDeploy: true }, false],
    ["review", { mode: "advance" }, false], ["review", { autoDeploy: false }, false], ["review", {}, true],
    ["group", {}, true], ["group", { clarifyMode: "shared" }, true], ["group", { clarifyMode: "per-requirement" }, true],
    ["group", { clarifyMode: "other" }, false], ["clarify", { clarifyMode: "shared" }, false], ["promote", { clarifyMode: "per-requirement" }, false],
    ["group", { auto: true }, true], ["group", { auto: true, clarifyMode: "shared" }, false], ["promote", { auto: false }, false],
  ] as const) {
    const parsed = dispatchRpc.input.safeParse({ kind, project: "p1", model: pick, ...options });
    assert.equal(parsed.success, valid, JSON.stringify({ kind, ...options }));
    if (kind === "group" && parsed.success) {
      const target = findTarget(data, parsed.data);
      assert.ok(!("code" in target));
      assert.equal(target.clarifyMode, "auto" in options ? "per-requirement" : ("clarifyMode" in options && options.clarifyMode) || "shared");
    }
  }
  const input = { kind: "plan", mode: "advance", autoDeploy: true, project: "p1" } as const;
  for (const deploy_auto of [undefined, false, true]) {
    const configured = layersSchema.parse({ ...data, project_details: [{ ...data.project_details[0], deploy_auto }] });
    const target = findTarget(configured, input);
    assert.deepEqual("code" in target ? target : null, deploy_auto ? null : problem("autodeploy-not-available"));
  }
});

test("看板和派发用同一份会话与写入记录认定澄清占用", () => {
  type Case = {
    why: string; holder: string | null; hide_waiting?: boolean;
    group?: { mode?: string; created_only?: boolean; status?: string; archived?: boolean };
    dedicated?: { req?: string; status?: string }; manual?: boolean; promotion?: boolean;
    other?: { kind: string; created?: boolean };
  };
  const cases: Case[] = JSON.parse(readFileSync(new URL("../../../spec/fixtures/clarify-holders.json", import.meta.url), "utf8"));
  const action = { id: "clarify", req: "alpha" };
  const waiting = { project: "p", req: "alpha", step: null, code: "clarify", action, blocking_steps: [] };
  const idea = "i20261202-061547";
  for (const c of cases) {
    const agents = [
      ...(c.group ? [{ id: "group", title: "group", status: c.group.status ?? "idle",
        archivedAt: c.group.archived ? "2026-12-02T00:00:00Z" : null,
        labels: plugin("p", "group", c.group.mode ? { "pg.clarify-mode": c.group.mode } : {}) }] : []),
      ...(c.dedicated ? [{ id: "dedicated", title: "dedicated", status: c.dedicated.status ?? "idle",
        labels: plugin("p", "clarify", { "pg.req": c.dedicated.req ?? "alpha" }) }] : []),
      ...(c.manual ? [{ id: "manual", title: "manual", status: "idle", labels: {}, updatedAt: "2026-12-02T12:00:00Z" }] : []),
      ...(c.promotion ? [{ id: "promotion", title: "promotion", status: "idle", labels: plugin("p", "promote", { "pg.idea": idea }) }] : []),
      ...(c.other ? [{ id: "other", title: "other", status: "idle", labels: plugin("p", c.other.kind, c.other.kind === "discuss" ? { "pg.inbox": "q1" } : {}) }] : []),
    ];
    const reqs = [{ ...req("alpha", []), state: "to-clarify", from_idea: [idea], sessions: [
      ...(c.group ? [{ ...paseo("group", "record", 2), created_only: c.group.created_only }] : []),
      ...(c.manual ? [paseo("manual", "record", 2)] : []),
      ...(c.other ? [{ ...paseo("other", "record", 3), created: c.other.created }] : []),
    ] }];
    const raw = layersInput({ requirements: reqs });
    const data = layersSchema.parse({ ...raw, overview: { ...raw.overview, waiting: [waiting], waiting_count: 1 } });
    const requirement = data.project_details[0]!.requirements[0]!;
    const reservation = sessionReservation({ kind: "clarify", project: "p", req: "alpha" }, requirement);
    const snapshot = live(...agents.flatMap((a) => parseAgent(a) ?? []));
    assert.equal(clarifyHolder(snapshot, "p", requirement)?.agentId ?? null, c.holder, c.why);
    assert.equal(occupant(agents, reservation)?.params.title ?? null, c.holder, c.why);
    if (c.group) assert.equal(Boolean(occupant(agents, reservation, "group")), c.holder !== null && c.holder !== "group", c.why);
    if (c.group && c.manual) assert.equal(occupant(agents.filter((a) => a.id !== "dedicated"), reservation, "group")?.params.title, "manual");
    const view = overlayLayers(data, liveIndex(snapshot, data));
    assert.equal(view.overview.waiting_count, c.hide_waiting ? 0 : 1, c.why);
  }
});

describe("同一件事已有会话", () => {
  const agent = (over: Partial<AgentLike>): AgentLike => ({
    id: "a1",
    title: "商城 步a",
    status: "running",
    labels: { "pg.plugin": PLUGIN_LABEL, "pg.key": "step:p1/a" },
    archivedAt: null,
    ...over,
  });
  const on = (agents: AgentLike[], step = "a") => occupant(agents, sessionReservation({ kind: "start", project: "p1", step }));
  const running = problem("session-running", { title: "商城 步a" });
  test("按会话状态和真实在跑的后台任务判占位", () => {
    const archivedAt = "2026-12-01T00:00:00Z";
    const backgroundWork = { count: 1, runningCount: 1 };
    for (const [over, held] of [
      [{ status: "initializing" }, true], [{ status: "running" }, true],
      [{ status: "running", archivedAt }, false], [{ status: "idle" }, false],
      [{ status: "error" }, false], [{ status: "closed" }, false],
      [{ status: "idle", backgroundWork }, true], [{ status: "error", backgroundWork }, true],
      [{ status: "idle", backgroundWork: { count: 1 } }, true],
      [{ status: "idle", backgroundWork: { count: 1, runningCount: 0 } }, false],
      [{ status: "idle", backgroundWork: { count: 0 } }, false],
      [{ status: "closed", backgroundWork }, false], [{ status: "idle", backgroundWork, archivedAt }, false],
    ] as const) assert.deepEqual(on([agent(over)]), held ? running : undefined, JSON.stringify(over));
    assert.equal(on([agent({})], "b"), undefined);
  });
});

describe("认按钮要派的事", () => {
  const data = layers();
  test("按步骤状态、前置步、并行位子和重派要求拒绝错误动作", () => {
    for (const [kind, step, error] of [
      ["start", "blocked1", problem("blocked-overlap", { name: "x" })],
      ["start", "broken1", problem("step-not-ready")],
      ["start", "nope", problem("step-missing")],
      ["start", "going1", problem("step-session-alive")],
      ["start", "after1", problem("blocked-after", { name: "步going1" })],
      ["start", "after2", problem("blocked-after-more", { name: "步going1", count: 2 })],
      ["resume", "going1", problem("step-session-alive")],
      ["resume", "idle1", problem("step-session-alive")],
      ["resume", "ready1", problem("step-not-paused")],
      ["resume", "review1", problem("step-not-paused")],
      ["resume", "pausedfull1", problem("blocked-full", { used: 1, limit: 1 })],
      ["resume", "pausedafter1", problem("blocked-after", { name: "步going1" })],
      ["resume", "pausedbroken1", problem("step-needs-reassign")],
      ["resume", "nope", problem("step-missing")],
      ["detail", "ready1", problem("step-not-needs-details")],
      ["detail", "owned1", problem("detail-owned", { name: "探路：怎么做" })],
      ["detail", "owned2", problem("detail-owned-more", { name: "探路：怎么做", count: 2 })],
      ["detail", "vagueafter1", problem("detail-waiting-after", { name: "步going1" })],
    ] as const) assert.deepEqual(findTarget(data, { kind, project: "p1", step }), error, step);
    assert.deepEqual(findTarget(data, { kind: "start", project: "p9", step: "ready1" }), problem("project-missing", { project: "p9" }));
    const errored = layers();
    errored.project_details[0]!.requirements[0]!.steps.find((s) => s.step === "pausedbroken1")!.mark = "session-idle";
    assert.deepEqual(findTarget(errored, { kind: "resume", project: "p1", step: "pausedbroken1" }), problem("step-needs-reassign"));
  });
  test("开工、接手、细化只认步骤动作，状态或需求行的动作不够", () => {
    for (const [kind, step, action, code] of [
      ["start", "ready1", null, "step-not-ready"],
      ["start", "ready1", { id: "detail", step: "ready1" }, "step-not-ready"],
      ["detail", "vague1", null, "step-not-needs-details"],
      ["resume", "paused1", null, "step-not-paused"],
    ] as const) {
      const copy = layers();
      copy.project_details[0]!.requirements[0]!.steps.find((s) => s.step === step)!.action = action;
      assert.deepEqual(findTarget(copy, { kind, project: "p1", step }), problem(code), step);
    }
  });
  test("pg 给的领不了的原因换成代号和参数；认不得的原样放进 reason", () => {
    assert.deepEqual(blockedProblem(blocker("unscoped", { step: "s", name: "步s" })), problem("blocked-unscoped", { name: "步s" }));
    assert.deepEqual(blockedProblem(blocker("full", { used: 3, limit: 3 })), problem("blocked-full", { used: 3, limit: 3 }));
    assert.deepEqual(blockedProblem(blocker("bad-scope")), problem("blocked-bad-scope"));
    assert.deepEqual(blockedProblem(blocker("details", { missing: ["scope"] })), problem("blocked", { reason: "details" }));
  });
  test("重派：要有等你重派，带上分支和出错原文", () => {
    const target = findTarget(data, { kind: "reassign", project: "p1", step: "broken1" });
    assert.ok("title" in target);
    assert.equal(target.title, "商城 步broken1");
    assert.deepEqual(target.branches, [{ repo: "code", branch: "broken1" }]);
    assert.equal(target.error, "测试红了");
    assert.deepEqual(findTarget(data, { kind: "reassign", project: "p1", step: "going1" }), problem("reassign-not-needed"));
  });
  test("接手：pg 给了接手的步，会话名「项目 步名」，带动作里列的分支、暂停原因和现场", () => {
    for (const [step, repos, why, kind] of [
      ["paused1", ["code"], "等上游接口定下来", "paused"],
      ["paused2", ["code", "ops"], null, "orphan"],
    ] as const) {
      const target = findTarget(data, { kind: "resume", project: "p1", step });
      assert.ok("title" in target);
      assert.equal(target.title, `商城 步${step}`);
      assert.deepEqual(target.branches, repos.map((repo) => ({ repo, branch: step })));
      assert.equal(target.paused, why);
      assert.equal(target.resumeKind, kind);
      assert.equal(target.error, null);
    }
    const old = layers();
    const row = old.project_details[0]!.requirements[0]!.steps.find((s) => s.step === "paused1")!;
    row.action = { id: "resume", step: "paused1", branches: [{ repo: "code", branch: "paused1" }] };
    assert.equal((findTarget(old, { kind: "resume", project: "p1", step: "paused1" }) as { resumeKind: unknown }).resumeKind, null);
  });
  test("只有需要规划的需求才能派澄清、细化", () => {
    assert.deepEqual(findTarget(data, { kind: "clarify", project: "p1", req: "alpha" }), problem("clarify-not-needed"));
    assert.deepEqual(findTarget(data, { kind: "detail", project: "p1", req: "alpha" }), problem("detail-not-needed"));
  });
  test("上线、配置按项目", () => {
    assert.equal((findTarget(data, { kind: "configure", project: "p1" }) as { title: string }).title, "商城 配上线方式");
    assert.deepEqual(findTarget(data, { kind: "deploy", project: "p1" }), problem("deploy-not-needed"));
  });
});

function withSync(data: Layers, over: Record<string, unknown>): Layers {
  const plan_sync = planSyncSchema.parse({ mode: "origin", ...over });
  return { ...data, projects: data.projects.map((p) => ({ ...p, key: "local:1", plan_sync })) };
}

describe("开场白", () => {
  const data = layers();
  function say(input: Omit<DispatchInput, "project">, place: Place = root, model = pick) {
    const target = findTarget(data, { ...input, project: "p1" });
    assert.ok("title" in target);
    return promptFor(input.kind, target, model, place);
  }
  test("开工在现有工作副本里读规则、领步、合入主干", () => {
    const text = say({ kind: "start", step: "ready1" }, worktree());
    assert.match(text, /先读工作副本根的 CLAUDE\.md（没有就读 AGENTS\.md）/);
    assert.doesNotMatch(text, /\/work\/shop/);
    assert.ok(text.indexOf("CLAUDE.md") < text.indexOf("pg take"));
    assert.match(text, /`pg take ready1 --provider claude --model haiku --effort low`/);
    assert.match(text, /不要归档你自己/);
    assert.match(text, /你已经在这一步的工作副本里（分支 `ready1`）/);
    assert.match(text, /领下来就在这里做，做完 `pg land` 合进主干；合完工作副本留着，不用换目录/);
    assert.doesNotMatch(text, /CLAUDE\.local\.md|别的仓库/);
    assert.match(text, /托管计划仓在 `\/store\/plans\/shop-1a`/);
    assert.match(text, /`pg plan push <你改的文件路径> …`/);
    assert.match(text, /报读不了或写不了计划仓.*申请在沙盒外重跑同一条命令.*没人批准就停下说明/);
    assert.doesNotMatch(text, /pg (req|step) body/);
  });
  test("主仓库是项目根下的子仓库时写明仓库和根规则，其他副本由 pg take 开", () => {
    const place = worktree("ready1", { repo: "code", atRoot: false, others: [{ repo: "ops", branch: "ready1" }] });
    const text = say({ kind: "start", step: "ready1" }, place);
    assert.match(text, /先读项目根 `\/work\/shop` 的 CLAUDE\.md（没有就读 AGENTS\.md），再读同一目录的 CLAUDE\.local\.md（有的话）/);
    assert.match(text, /工作副本里（仓库 code 的分支 `ready1`）/);
    assert.match(text, /别的仓库的工作副本它照旧开好、打出路径/);
  });
  test("有冲突才派处理会话，开场白带上冲突文件和原话", () => {
    const action = { kind: "sync", project: "p1" } as const;
    assert.deepEqual(findTarget(data, action), problem("sync-no-conflict"));
    const t = findTarget(withSync(data, { conflict: true, conflict_files: ["PLAN.md", "steps/a.md"], last_error: "两边都改了" }), action);
    assert.ok(!("code" in t));
    const text = promptFor("sync", t, pick, root);
    assert.match(text, /^你是项目「商城」的规划会话：计划同步冲突了/);
    assert.match(text, /冲突文件：PLAN\.md、steps\/a\.md/);
    assert.match(text, /> 两边都改了/);
    assert.match(text, /`pg plan pull --use-remote`/);
    assert.match(text, /refs\/pg\/backup\//);
    assert.match(text, /补完用带文件路径的 `pg plan push`/);
    assert.match(text, /不要归档你自己这个会话。/);
  });
  test("重派带出错原文和各分支的接手命令", () => {
    const action = { kind: "reassign", step: "broken1" } as const;
    const outside = say(action);
    assert.match(outside, /`pg start '商城 步broken1' broken1 --repo code --provider claude --model haiku --effort low`/);
    assert.match(outside, /> 测试红了/);
    const place = worktree("broken1", { repo: "code", others: [{ repo: "ops", branch: "broken1" }] });
    const text = say(action, place);
    assert.match(text, /你已经在这一步的工作副本里（分支 `broken1`）：.*用 `pg start '商城 步broken1' broken1 --repo code [^`]*` 认下来就在这里做/);
    assert.match(text, /别的分支各跑一次 `pg start '商城 步broken1' broken1 --repo ops /);
    assert.match(text, /合完工作副本留着，不用换目录/);
  });
  test("接手主动暂停的步时引用已有原因，按工作副本位置给命令", () => {
    const target = findTarget(data, { kind: "resume", project: "p1", step: "paused1" });
    assert.ok(!("code" in target));
    const place = worktree("paused1", { repo: "code" });
    for (const resumeKind of ["paused", null] as const) {
      const text = promptFor("resume", { ...target, resumeKind }, pick, place);
      assert.match(text, /^你接手项目「商城」的步「步paused1」（短名 paused1）：它暂停了，原来的会话让出了位子。$/m);
      assert.match(text, /暂停时写的原因：\n> 等上游接口定下来/);
      assert.match(text, /先读工作副本根的 CLAUDE\.md/);
      assert.match(text, /你已经在这一步的工作副本里（分支 `paused1`）：.*用 `pg start '商城 步paused1' paused1 --repo code --provider claude --model haiku --effort low` 认下来就在这里做/);
      assert.match(text, /做完 `pg land` 合进主干；合完工作副本留着，不用换目录/);
      assert.match(text, /不要归档你自己这个会话。/);
      assert.doesNotMatch(text, /出过错|出错时记下的|原来的会话已经结束/);
    }
    const outside = promptFor("resume", { ...target, paused: null }, pick, root);
    assert.doesNotMatch(outside, /暂停时写的原因/);
    assert.match(outside, /接手：`pg start '商城 步paused1' paused1 --repo code --provider claude --model haiku --effort low`/);
  });
  test("接手原来的会话已经结束的步（pg 给 orphan）：说会话结束了、副本还在，不说让出位子、不引暂停原因；分支照动作里的", () => {
    const t = findTarget(data, { kind: "resume", project: "p1", step: "paused2" });
    assert.ok(!("code" in t), JSON.stringify(t));
    const text = promptFor("resume", t, pick, worktree("paused2", { repo: "code", others: [{ repo: "ops", branch: "paused2" }] }));
    assert.match(text, /^你接手项目「商城」的步「步paused2」（短名 paused2）：原来的会话已经结束（归档或退出），分支和工作副本还在，没人接着做。$/m);
    assert.match(text, /先核现场（分支到哪、工作副本里有没有没提交的改动）再接着做/);
    assert.match(text, /别的分支各跑一次 `pg start '商城 步paused2' paused2 --repo ops /);
    assert.doesNotMatch(text, /让出了位子|暂停时写的原因|暂停的原因还在不在/);
    // 就算记着暂停原因也不引（那条记录对不上现在的分支）
    const noted = promptFor("resume", { ...t, paused: "旧的原因" }, pick, root);
    assert.doesNotMatch(noted, /旧的原因/);
    assert.match(noted, /接手：`pg start '商城 步paused2' paused2 --repo code [^`]*`、`pg start '商城 步paused2' paused2 --repo ops /);
  });
  test("绑过去的别处的副本（pg 目录下的，合完由 pg 删）：不说合完留着", () => {
    const at = { start: "ready1", reassign: "broken1", resume: "paused1" } as const;
    for (const kind of ["start", "reassign", "resume"] as const) {
      const text = say({ kind, step: at[kind] }, worktree(at[kind], { kept: false }));
      assert.match(text, /你已经在这一步的工作副本里/, kind);
      assert.match(text, /做完 `pg land` 合进主干。/, kind);
      assert.doesNotMatch(text, /留着/, kind);
    }
  });
  test("命令里的参数会话照抄进 shell 也不走样：带方括号、空格、单引号的加引号", () => {
    assert.equal(sh("claude-fable-5-2[1m]"), "'claude-fable-5-2[1m]'");
    assert.equal(sh("gpt-6.2-sol"), "gpt-6.2-sol");
    assert.equal(sh("某人's 步"), "'某人'\\''s 步'");
    const text = say({ kind: "start", step: "ready1" }, worktree(), { provider: "claude", model: "claude-fable-5-2[1m]", effort: "high" });
    assert.match(text, /--model 'claude-fable-5-2\[1m\]' --effort high`/);
  });
  test("规划、上线、配置照技能 dev-workflow 的那一节，起在项目根、读项目根的规矩", () => {
    const clarify = promptFor("clarify", findTarget(data, { kind: "clarify", project: "p1", req: "beta" }) as never, pick, root);
    assert.match(clarify, /planning\.md`「Questioning」.*pg req confirm beta/);
    assert.match(clarify, /^1\. 先读项目根的 CLAUDE\.md（没有就读 AGENTS\.md），照它的规矩做。$/m);
    assert.match(promptFor("detail", findTarget(data, { kind: "detail", project: "p1", step: "vague1" }) as never, pick, root), /「Splitting into steps」/);
    assert.match(promptFor("configure", findTarget(data, { kind: "configure", project: "p1" }) as never, pick, root), /deploy\.md`「Setting the deploy method」/);
    const group = (clarifyMode: "shared" | "per-requirement") => say({ kind: "group", clarifyMode });
    assert.match(group("shared"), /逐条照.*「Questioning」.*要单独开会话澄清，就调看板工具 `pg_dispatch`（参数 `\{"kind":"clarify","reqs":\["<短名>", …\]\}`）替他开，这条你跳过/);
    assert.match(group("per-requirement"), /只建了一条，就直接照.*「Questioning」.*推荐先澄清哪一条.*先不澄清.*`pg_dispatch`.*一次开出来.*回先不澄清就不开.*「待你处理」.*坚持就在这里问.*\n5\. 说完开了哪几条/s);
    assert.doesNotMatch(group("shared"), /推荐先澄清/);
  });
  test("配测试健康：按项目起在项目根，照技能那一节配到「提醒」为止，不让会话改成拦截", () => {
    const target = findTarget(data, { kind: "health", project: "p1" }) as { title: string };
    assert.equal(target.title, "商城 配测试健康");
    assert.equal(sessionKey("health", "p1"), "health:p1");
    const text = promptFor("health", target as never, pick, root);
    assert.match(text, /^你来给项目「商城」配测试健康，只动这一个项目。$/m);
    assert.match(text, /code-health\.md`「Setting up test health」/);
    assert.match(text, /先登记一步零碎修补领下来，在工作副本里 `pg health init`/);
    assert.match(text, /pg health init --finish/);
    assert.match(text, /不要把任何一项改成「拦截」/);
    assert.match(text, /^1\. 先读项目根的 CLAUDE\.md/m);
  });
  test("复盘：照规则技能的清单走完后运行 pg review --mark", () => {
    const target = findTarget(data, { kind: "review", project: "p1" });
    assert.ok(!("code" in target), JSON.stringify(target));
    assert.equal(target.title, "商城 复盘");
    const text = promptFor("review", target, pick, root);
    assert.match(text, /^你是项目「商城」的规划会话，按固定清单复盘这个项目。$/m);
    assert.match(text, /^1\. 先读项目根的 CLAUDE\.md/m);
    assert.match(text, /projectgarden-rules「Review \(on demand, fixed order\)」/);
    assert.match(text, /先跑 `pg review`/);
    assert.match(text, /reconciliation-and-review\.md`「Review」/);
    assert.match(text, /`pg review --mark`/);
    assert.match(text, /不要归档你自己这个会话。$/);
    assert.doesNotMatch(text, /周复盘|每周/);
  });
});

describe("会话标题和开场白照项目语言", () => {
  /** 同一份数据换成英文项目：项目 language 写 en，计划里的中文换成英文（开场白里会引用步名、原话）。 */
  function english(language: "en" | "zh" = "en"): Layers {
    const raw = JSON.stringify(layers()).replaceAll("商城", "Shop").replaceAll("步", "Step ").replace(/[　-〿㐀-鿿＀-￯]+/g, "text");
    const data = JSON.parse(raw) as Layers;
    data.projects = data.projects.map((p) => ({ ...p, language }));
    data.overview.waiting.push({ project: "p1", req: null, step: null, code: "deploy", action: { id: "deploy" }, detail: null, questions: null, reasons: [], blocking_steps: [] });
    return withSync(data, { conflict: true, conflict_files: ["PLAN.md"], last_error: "both sides changed" });
  }

  const cases: { kind: DispatchInput["kind"]; input: Partial<DispatchInput>; inTree?: string; title?: string; task?: readonly [string, string] }[] = [
    { kind: "plan", input: { mode: "interactive" }, task: ["当面规划", "interactive"] },
    { kind: "plan", input: { mode: "organize" }, task: ["自动整理", "auto-organize"] },
    { kind: "plan", input: { mode: "advance" }, task: ["自动推进", "auto-advance"] },
    { kind: "start", input: { step: "ready1" }, inTree: "ready1", title: "Step ready1" },
    { kind: "start", input: { step: "ready1" } },
    { kind: "reassign", input: { step: "broken1" }, inTree: "broken1" },
    { kind: "reassign", input: { step: "broken1" } },
    { kind: "resume", input: { step: "paused1" }, inTree: "paused1" },
    { kind: "resume", input: { step: "paused1" } },
    { kind: "resume", input: { step: "paused2" }, inTree: "paused2" },
    { kind: "resume", input: { step: "paused2" } },
    { kind: "clarify", input: { req: "beta" }, task: ["澄清 text", "clarify text"] },
    { kind: "detail", input: { step: "vague1" }, task: ["细化", "detail"] },
    { kind: "detail", input: { req: "gamma" }, task: ["细化", "detail"] },
    { kind: "sync", input: {}, task: ["同步冲突", "sync conflict"] },
    { kind: "deploy", input: {}, title: "deploy" },
    { kind: "configure", input: {}, title: "deploy setup" },
    { kind: "health", input: {}, title: "test health setup" },
    { kind: "review", input: {}, title: "review" },
    { kind: "promote", input: { ideas: ["i20261202-061547"] }, task: ["立项 text --all", "promote text --all"] },
    { kind: "promote", input: { ideas: ["i20261202-061547", "i20261201-213000"] }, task: ["立项 text", "promote text"] },
    { kind: "group", input: {}, task: ["归类立项", "group & promote"] },
    { kind: "group", input: { clarifyMode: "per-requirement" }, task: ["归类立项", "group & promote"] },
    { kind: "promote", input: { candidate: "cand2" }, task: ["立项", "promote"] },
    { kind: "triage", input: {}, task: ["分流", "triage"] },
  ];
  const readFirst = { plan: ["{plan_dir}/planning.md"], step: ["{plan_dir}/step.md", "local rules.md"], deploy: ["DEPLOY.md"] };
  const run = (data: Layers, c: (typeof cases)[number]) => {
    const t = findTarget(data, { kind: c.kind, project: "p1", ...c.input });
    assert.ok(!("code" in t), `${c.kind} ${JSON.stringify(t)}`);
    const place = c.inTree ? worktree(c.inTree) : root;
    const withReading = { ...place, readFirst };
    const prompt = promptFor(c.kind, t, pick, place);
    const text = promptFor(c.kind, t, pick, withReading);
    return { title: t.title, text, prompt };
  };

  for (const language of ["en", "zh"] as const)
    test(`${language} 项目的会话标题和开场白`, () => {
      const data = english(language);
      const label = language === "en" ? "Read before starting:" : "开工先读：";
      for (const c of cases) {
        const { title, text, prompt } = run(data, c);
        const expected = ["start", "resume", "reassign"].includes(c.kind)
          ? [root.plan + "/step.md", "local rules.md"]
          : ["deploy", "configure"].includes(c.kind) ? ["DEPLOY.md"] : [root.plan + "/planning.md"];
        const reading = text.split("\n").map((line) => line.trim()).filter((line) => line.startsWith(label));
        assert.equal(reading.length, 1, c.kind);
        assert.deepEqual(reading[0]!.slice(label.length).trim().split(language === "en" ? ", " : "、"), expected, c.kind);
        assert.ok(!prompt.includes(label), c.kind);
        assert.doesNotMatch(`${title}\n${text}`, /\u8001\u677f|\u0062oss/i, c.kind);
        if (c.task) assert.equal(title, language === "en" ? `Shop planning | ${c.task[1]}` : `Shop 规划｜${c.task[0]}`, c.kind);
        if (c.kind === "plan") {
          const section = { interactive: "Interactive planning", organize: "Auto-organize", advance: "Auto-advance" };
          assert.ok(text.includes("references/planning.md") && text.includes(section[c.input.mode!]), text);
          if (c.input.mode !== "interactive") assert.match(text, language === "en" ? /without waiting.*Needs you.*English/s : /不等人.*待你处理.*中文/s);
          if (c.input.mode === "advance") assert.match(text, language === "en" ? /automatic deployment is off/i : /未勾选.*自动上线/);
        }
        if (language === "en") {
          if (c.title) assert.equal(title, `Shop ${c.title}`, c.kind);
          assert.doesNotMatch(`${title}\n${text}`, CJK, c.kind);
          if (c.kind !== "plan") assert.match(text, /Don't archive your own session\.$/, c.kind);
        }
      }
    });

  test("缺省语言用英文，说明并成一行并按字符截断", () => {
    const data = layers();
    delete data.projects[0]!.language;
    const detail = data.project_details[0]!;
    detail.requirements[1]!.title = `需求标题 ｜ ${"长".repeat(34)}`;
    detail.ideas.items[0]!.text = "  批量导出\n  范围可以覆盖🚀所有报表  ";
    assert.equal(run(data, { kind: "clarify", input: { req: "beta" } }).title, `商城 planning | clarify 需求标题 ｜ ${"长".repeat(33)}…`);
    assert.equal(run(data, { kind: "promote", input: { ideas: ["i20261202-061547"] } }).title, "商城 planning | promote 批量导出 范围可以覆盖🚀…");
    detail.deploy_auto = true;
    assert.match(run(data, { kind: "plan", input: { mode: "advance", autoDeploy: true } }).text, /Automatic deployment is on/);
  });

  test("英文开场白照样带命令和原话：pg take、pg start 的参数、冲突文件", () => {
    const data = english();
    const start = run(data, { kind: "start", input: { step: "ready1" }, inTree: "ready1" }).text;
    assert.match(start, /`pg take ready1 --provider claude --model haiku --effort low`/);
    assert.match(start, /`pg land`/);
    const reassign = run(data, { kind: "reassign", input: { step: "broken1" } }).text;
    assert.match(reassign, /`pg start 'Shop Step broken1' broken1 --repo code --provider claude --model haiku --effort low`/);
    const sync = run(data, { kind: "sync", input: {} }).text;
    assert.match(sync, /PLAN\.md/);
    assert.match(sync, /> both sides changed/);
    assert.match(sync, /`pg plan pull --use-remote`/);
  });

  test("补充要求：不为空的空一行接引导句加逐行引用的原文，没写、全是空白的一字不差；超过上限不派", () => {
    const guide = { zh: /算作项目负责人的话：跟步骤文件冲突时以它为准；超出这次范围的新要求.*登记成新需求；改变了做法的.*写进计划/, en: /count as the Owner's words\. Where they conflict with the step file, they win\. Register new requests beyond .* as new requirements .* into the plan/ };
    for (const language of ["en", "zh"] as const) {
      for (const c of cases) {
        const t = findTarget(english(language), { kind: c.kind, project: "p1", ...c.input });
        assert.ok(!("code" in t));
        const say = (extra?: string | null) => promptFor(c.kind, t, pick, c.inTree ? worktree(c.inTree) : root, extra);
        for (const blank of [undefined, null, "", " \n "]) assert.equal(say(blank), say());
        const [base, tail] = say("  先做 A\nkeep B  \n").split("\n\n");
        assert.equal(base, say(), c.kind);
        const [lead, ...quoted] = tail!.split("\n");
        assert.match(lead!, c.kind === "plan" ? (/项目负责人|Owner/) : guide[language]);
        if (language === "en") assert.doesNotMatch(lead!, CJK);
        assert.deepEqual(quoted, ["> 先做 A", "> keep B"]);
      }
    }
    assert.equal(extraProblem("字".repeat(EXTRA_MAX)), null);
    assert.equal(extraProblem(null), null);
    assert.deepEqual(extraProblem("字".repeat(EXTRA_MAX + 1)), problem("extra-too-long", { max: EXTRA_MAX }));
  });
});

describe("收件箱：消化，开工带上已处理还没消化的事", () => {
  const answered: InboxItem = {
    id: "pick-export-format",
    kind: "ask",
    blocks: ["alpha"],
    refs: [{ req: "alpha", step: null, name: "甲" }],
    created: "2026-12-01",
    rev: "0123456789ab",
    prompt: "旧的导出接口要不要一起关掉？\n\n- 还有人在用",
    response: "关掉。\n旧脚本我来通知 `export --old`。",
    resolved_at: 1796133780,
    questions: null,
    answers: null,
  };
  const done: InboxItem = { ...answered, id: "rotate-key", kind: "todo", rev: "abcdef012345", prompt: "换一把部署钥匙", response: null };
  /** 项目有两件待消化的事；linked 里的步关联了它们（pg 给的步行 resolved）。 */
  function withResolved(linked: string[] = []): Layers {
    const data = layers();
    data.timezone = { configured: null, effective: "UTC" };
    const detail = data.project_details[0]!;
    detail.resolved = { count: 2, items: [answered, done] };
    for (const row of detail.requirements[0]!.steps) if (linked.includes(row.step)) row.resolved = [answered.id, done.id];
    return data;
  }
  const prompt = (data: Layers, kind: "start" | "resume" | "reassign" | "digest", step?: string) => {
    const t = findTarget(data, { kind, project: "p1", step });
    assert.ok(!("code" in t), JSON.stringify(t));
    return promptFor(kind, t, pick, step ? worktree(step) : root);
  };

  test("有待消化事项才派会话，写件数和消化步骤", () => {
    const action = { kind: "digest", project: "p1" } as const;
    assert.deepEqual(findTarget(layers(), action), problem("digest-nothing"));
    const t = findTarget(withResolved(), action);
    assert.ok(!("code" in t));
    assert.equal(t.title, "商城 规划｜消化");
    const text = promptFor("digest", t, pick, root);
    assert.match(text, /^你是项目「商城」的规划会话：有 2 件项目负责人已经处理的事等着消化。/);
    assert.match(text, /`pg inbox list --resolved`/);
    assert.match(text, /`pg inbox rm <短名> --rev <版本>`/);
    assert.match(text, /不替项目负责人答复、修改或撤回/);
    assert.match(text, /4\. 都收完就结束。不要归档你自己这个会话。$/);
    for (const raw of [answered.prompt, answered.response!, done.prompt, answered.id]) assert.ok(!text.includes(raw.split("\n")[0]!), raw);
  });

  test("开工、接手、重派：这一步关联了待消化的事，原话逐行引用、不截断，冲突时以原话为准，不叫它 pg inbox rm", () => {
    const data = withResolved(["ready1", "paused1", "broken1"]);
    for (const [kind, step] of [["start", "ready1"], ["resume", "paused1"], ["reassign", "broken1"]] as const) {
      const text = prompt(data, kind, step);
      assert.match(text, /这一步有 2 件项目负责人已经处理、还没写进文件的事，原话在下面。照原话做，跟步文件或需求页冲突时以原话为准；这些条目留给规划会话收，不要 `pg inbox rm`。/, kind);
      assert.ok(
        text.includes(
          "[pick-export-format] 答复于 12-01 14:03\n事项：\n> 旧的导出接口要不要一起关掉？\n> \n> - 还有人在用\n答复：\n> 关掉。\n> 旧脚本我来通知 `export --old`。\n",
        ),
        `${kind}:\n${text}`,
      );
      // 办完没写备注的写一句
      assert.ok(text.includes("[rotate-key] 办完于 12-01 14:03\n事项：\n> 换一把部署钥匙\n已办完，没写备注\n"), kind);
      // 原话在领步那一行后面、结束那一行前面
      assert.ok(text.indexOf("pg take") < text.indexOf("[pick-export-format]") || text.indexOf("pg start") < text.indexOf("[pick-export-format]"), kind);
      assert.ok(text.indexOf("[rotate-key]") < text.indexOf("不要归档你自己"), kind);
    }
  });

  test("没关联待消化的事：开场白跟原来一字不差；细化（规划）不带原话", () => {
    for (const [kind, step] of [["start", "ready1"], ["resume", "paused1"], ["reassign", "broken1"]] as const) {
      assert.equal(prompt(withResolved(), kind, step), prompt(layers(), kind, step), kind);
    }
    const vague = withResolved(["vague1"]);
    const t = findTarget(vague, { kind: "detail", project: "p1", step: "vague1" });
    assert.ok(!("code" in t));
    assert.doesNotMatch(promptFor("detail", t, pick, root), /pick-export-format/);
  });

  test("英文项目：原话照样带上，标签换成英文；处理时刻照本机时区", () => {
    const data = withResolved(["ready1"]);
    data.projects = data.projects.map((p) => ({ ...p, name: "Shop", language: "en" }));
    data.timezone = { configured: "Asia/Tokyo", effective: "Asia/Tokyo" };
    const text = prompt(data, "start", "ready1");
    assert.match(text, /This step has 2 items the Owner has already handled that aren't written into the files yet/);
    assert.ok(text.includes("[pick-export-format] responded 12-01 23:03\nItem:\n> "), text);
    assert.ok(text.includes("\nResponse:\n> "), text);
    assert.ok(text.includes("[rotate-key] done 12-01 23:03\nItem:\n> 换一把部署钥匙\nDone, no note\n"), text);
    const target = findTarget(data, { kind: "digest", project: "p1" });
    assert.ok(!("code" in target));
    assert.equal(target.title, "Shop planning | digest");
    const digest = promptFor("digest", target, pick, root);
    assert.match(digest, /^You are the planning session for project “Shop”: 2 items the Owner has already handled are waiting to be digested\./);
    assert.doesNotMatch(digest.replaceAll("Shop", ""), CJK);
    for (const each of [text, digest, prompt(withResolved(["ready1"]), "start", "ready1"), prompt(withResolved(), "digest")]) {
      assert.doesNotMatch(each, /\u8001\u677f|\u0062oss/i);
    }
  });
});

describe("立项：把一条想法立成需求", () => {
  const idea = "i20261202-061547";

  test("勾的想法有一条已经删了、立项了（数据里没有了）：不派，回 idea-gone", () => {
    assert.deepEqual(findTarget(layers(), { kind: "promote", project: "p1", ideas: [idea, "i20261202-000000"] }), problem("idea-gone"));
    assert.deepEqual(findTarget(layers(), { kind: "promote", project: "p1" }), problem("idea-gone"));
  });

  test("开场白：引原话，起短名标题后用 --from-idea 建需求（不抄原话、不用 --original），再追问、拆步", () => {
    const t = findTarget(layers(), { kind: "promote", project: "p1", ideas: [idea] });
    assert.ok(!("code" in t));
    assert.deepEqual(t.ideas, [{ id: idea, text: "导出也支持 --all", created_at: 1796183142 }]);
    const text = promptFor("promote", t, pick, root);
    assert.match(text, /^你是项目「商城」的规划会话：项目负责人要把一条想法（编号 i20261202-061547）立成需求，再当面追问确认。/);
    assert.match(text, /^> 导出也支持 --all$/m);
    assert.match(text, /`pg req add <短名> "<标题>" --from-idea i20261202-061547`/);
    assert.match(text, /不要用 `--original`/);
    assert.match(text, /planning\.md`「Questioning」.*`pg req confirm <短名>`.*「Splitting into steps」/);
    assert.match(text, /不要归档你自己这个会话。$/);
  });
});
