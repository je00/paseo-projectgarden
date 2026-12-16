// 看板唯一的实时叠加层（client/overlay.ts）：一步叠上 Paseo 会话怎么改记号、在不在跑、动作；行状态跟 pg 的 work_status 同一套
// （spec/fixtures/layout/row-status.json）；整份看板叠完收掉过期的等你回话、重数等你的事和在跑数；依赖图跟着叠；需求行底行写哪步；
// 步骤详情叠完的样子；阻塞清单里那一步画什么。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { ADVANCE_DEPLOY, ADVANCE_DONE, autoDeployExhausted, type Layers, layersSchema, type Row, type StepData, type StepRow, stepRowsOf } from "../shared/board.ts";
import { blockerLook } from "../client/detail.ts";
import { advanceAutoDeploy, liveSnapshot, NOT_READY } from "../client/live.ts";
import { requirementRowStatus, stageDot, stageRows } from "../client/sections.ts";
import { sessionBadge } from "../client/session-badge.ts";
import { rowStatus } from "../client/status.ts";
import {
  liveIndex,
  NO_LIVE,
  overlayLayers,
  overlayStep,
  overlayStepData,
  quietStep,
  stepKey,
  type StepLive,
  stepSession,
  stepSessions,
  workStatus,
} from "../client/overlay.ts";
import { ZH } from "./i18n.mts";
import { agent, full, layersInput, live, paseo, plugin, req, row, step, stepData as makeStepData } from "./fixtures.mts";

const at = (state: StepLive["state"], gone = 0): StepLive => ({ state, agent: state ? "a" : null, gone });
const START = { id: "start", step: "s", mode: "take" };

test("顺手上线即时叠加上线中或一条回话，退出后回到看板原有的上线动作", () => {
  const base = layersInput();
  const action = { id: "deploy" };
  const data = layersSchema.parse({ ...base, overview: { ...base.overview, waiting_count: 1,
    waiting: [{ project: "p", req: null, step: null, code: "deploy", action, blocking_steps: [] }], projects: [{ id: "p", name: "P" }] } });
  const planner = agent("advance", { status: "running", labels: plugin("p", "plan", { "pg.mode": "advance" }),
    metadata: { [ADVANCE_DEPLOY]: { inline: true, inProgress: true } } });
  const child = agent("child");
  for (const [over, status, waiting, jump] of [
    [{}, "deploying", [], planner.id],
    [{ pending: 1 }, "waiting", ["reply"], planner.id],
    [{ subagents: { running: false, waitingId: child.id } }, "waiting", ["reply"], child.id],
    [{ status: "idle" }, undefined, ["deploy"], undefined],
  ] as const) {
    const snapshot = { ...live({ ...planner, ...over }), allAgents: live(planner, child).agents };
    const out = overlayLayers(data, liveIndex(snapshot, data));
    const deploy = out.rows.find((r) => r.kind === "deploy");
    assert.equal(deploy?.status_code, status);
    assert.equal(deploy?.action?.session_id ?? deploy?.session_id, jump);
    assert.equal(out.overview.projects[0]?.deploying, status === "deploying");
    assert.deepEqual(out.overview.waiting.map((w) => w.code), waiting);
  }
});

describe("自动推进接管上线", () => {
  const advance = (timing: "end" | "asap" | null, over: Partial<ReturnType<typeof agent>> = {}) => agent("advance", {
    status: "running",
    labels: plugin("p", "plan", { "pg.mode": "advance", ...(timing && { "pg.autodeploy": "1", "pg.autodeploy-timing": timing }) }),
    ...over,
  });
  const tried = (n: number, incident: number, error: string | null = "deploy-pending", inProgress = false) =>
    ({ metadata: { [ADVANCE_DEPLOY]: { v: 1, n, incident, error, inline: true, inProgress } } });
  // [为什么, 上线时机, 推进会话改哪些, 期望接管的时机]
  const cases: [string, "end" | "asap" | null, Partial<ReturnType<typeof agent>>, "end" | "asap" | null][] = [
    ["统一上线、推进在跑", "end", {}, "end"],
    ["尽快上线、推进在跑", "asap", {}, "asap"],
    ["没勾合并后自动上线", null, {}, null],
    ["已收尾", "end", { metadata: { [ADVANCE_DONE]: true } }, null],
    ["推进停着、没有派出的会话在做", "end", { status: "idle" }, null],
    ["统一上线失败第 1 次（还会重试）", "end", tried(1, 1), "end"],
    ["统一上线重试又失败", "end", tried(2, 1), null],
    ["统一上线重试中", "end", tried(2, 1, null, true), "end"],
    ["尽快上线失败第 1 次（还会修补）", "asap", tried(1, 1), "asap"],
    ["尽快上线修补后又失败", "asap", tried(3, 2), null],
    ["尽快上线成功过几趟", "asap", tried(3, 1, null), "asap"],
  ];
  for (const [why, timing, over, expect] of cases)
    test(why, () => {
      const planner = advance(timing, over);
      assert.equal(advanceAutoDeploy(live(planner), "p")?.timing ?? null, expect);
      assert.equal(autoDeployExhausted(planner), why.endsWith("又失败"));
    });

  test("推进停着、派出的会话还在做也算；别的项目、快照没到不算", () => {
    const child = agent("c", { status: "running", labels: plugin("p", "start", { "pg.advance": "advance", "pg.step": "s" }) });
    assert.deepEqual(advanceAutoDeploy(live(advance("asap", { status: "idle" }), child), "p"), { agentId: "advance", title: "advance", timing: "asap" });
    assert.equal(advanceAutoDeploy(live(advance("end")), "q"), null);
    assert.equal(advanceAutoDeploy(NOT_READY, "p"), null);
  });

  test("待上线不进待你处理、上线行照留青色动作；顺手上线在跑、等批时照旧；耗尽、收尾后恢复", () => {
    const base = layersInput();
    const deploy = { project: "p", req: null, step: null, code: "deploy", action: { id: "deploy" }, blocking_steps: [] };
    const other = { project: "p", req: "r", step: null, code: "clarify", action: { id: "clarify", req: "r" }, blocking_steps: [] };
    const data = layersSchema.parse({ ...base,
      rows: [{ project: "p", kind: "deploy", stage: "deploy", status_code: "waiting", action: { id: "deploy" }, waiting: [deploy] }],
      overview: { ...base.overview, waiting_count: 2, waiting: [deploy, other], projects: [{ id: "p", name: "P", waiting_count: 2 }] } });
    const inline = { metadata: { [ADVANCE_DEPLOY]: { v: 1, n: 1, incident: 1, error: null, inline: true, inProgress: true } } };
    for (const [why, over, waiting, status] of [
      ["统一上线接管", advance("end"), ["clarify"], "waiting"],
      ["尽快上线接管", advance("asap"), ["clarify"], "waiting"],
      ["顺手上线中", advance("asap", inline), ["clarify"], "deploying"],
      ["顺手上线等批", advance("asap", { ...inline, pending: 1 }), ["reply", "clarify"], "waiting"],
      ["重试耗尽", advance("end", tried(2, 1)), ["deploy", "clarify"], "waiting"],
      ["已收尾", advance("end", { metadata: { [ADVANCE_DONE]: true } }), ["deploy", "clarify"], "waiting"],
    ] as const) {
      const index = liveIndex(live(over), data);
      const out = overlayLayers(data, index);
      const row = out.rows.find((r) => r.kind === "deploy");
      assert.deepEqual(out.overview.waiting.map((w) => w.code), waiting, why);
      assert.equal(out.overview.projects[0]?.waiting_count, waiting.length, why);
      assert.equal(row?.status_code, status, why);
      assert.equal(Boolean(index.autoDeploy.p), waiting[0] === "clarify" && status === "waiting", why);
      if (index.autoDeploy.p) assert.equal(stageDot("deploy", [row!], 1), "teal", why);
    }
  });
});

describe("一步叠上它的 Paseo 主会话", () => {
  const started = (mark: string | null, over: Partial<StepRow> = {}) => step("s", "in-progress", { mark, action: null, ...over });
  const RESUME = { id: "resume", step: "s" };
  // [为什么, pg 给的记号, 主会话, 有收件箱的事挡着, 期望的记号、在跑、动作]
  const cases: [string, string | null, StepLive["state"], boolean, [string | null, boolean, string | null]][] = [
    ["在跑：已暂停改开发中", "paused", "run", false, ["developing", true, null]],
    ["在跑：会话空闲改开发中", "session-idle", "run", false, ["developing", true, null]],
    ["在跑：只因等你回话的等你处理改开发中", "action-needed", "run", false, ["developing", true, null]],
    ["在跑：收件箱挡着的等你处理照旧", "action-needed", "run", true, ["action-needed", true, null]],
    ["在跑：合并失败照旧", "merge-failed", "run", false, ["merge-failed", true, null]],
    ["等回话：等你处理，不在跑", "developing", "wait", false, ["action-needed", false, null]],
    ["停着：合并失败照旧", "merge-failed", "idle", false, ["merge-failed", false, null]],
    ["本轮结束：等你处理照旧", "action-needed", "finished", false, ["action-needed", false, null]],
    ["对上过的会话全结束了：不在跑，记号照 pg", "developing", null, false, ["developing", false, null]],
  ];
  for (const [why, mark, state, held, expect] of cases)
    test(why, () => {
      const out = overlayStep(started(mark, { running: true }), at(state, 1), held);
      assert.deepEqual([out.mark, out.running, out.action?.id ?? null], expect);
    });

  test("停了没合并以后又动过（续跑完一轮、pg 还没重算）：本轮结束、空闲改会话空闲；没晚过停下时刻 1 秒、没有活动时刻、没给停下时刻的照旧", () => {
    const AT = 1_800_000_000;
    const mark = (state: StepLive["state"], activeAt: number | null, stoppedAt: number | null = AT) =>
      overlayStep(started("stopped-unmerged"), { ...at(state), activeAt }, false, stoppedAt).mark;
    assert.deepEqual(
      [
        mark("finished", AT * 1000 + 1001), mark("idle", AT * 1000 + 60_000), mark("finished", AT * 1000 + 1000),
        mark("idle", null), mark("error", AT * 1000 + 60_000), mark("idle", AT * 1000 + 60_000, null), mark("run", null),
      ],
      ["session-idle", "session-idle", "stopped-unmerged", "stopped-unmerged", "stopped-unmerged", "stopped-unmerged", "developing"],
    );
  });

  test("停着（本轮结束、空闲、出错）：开发中、合并中、审查中、已暂停改叫会话空闲，接手收掉", () => {
    for (const state of ["finished", "idle", "error"] as const)
      for (const mark of ["developing", "merging", "in-review", "paused"]) {
        const out = overlayStep(started(mark, { running: true, action: RESUME }), at(state));
        assert.deepEqual([out.mark, out.running, out.action], ["session-idle", false, null]);
      }
  });

  test("没开工的只在会话在跑、等回话时收掉开工，停着的照 pg 给；会话全结束的已暂停步照 pg 原样", () => {
    const ready = step("s", "ready", { action: START });
    assert.deepEqual(["run", "wait", "finished"].map((s) => overlayStep(ready, at(s as StepLive["state"])).action), [null, null, START]);
    const paused = started("paused", { action: RESUME });
    assert.equal(overlayStep(paused, at(null, 1)), paused);
  });

  test("没对上 Paseo 会话、已合并、已完成的原样不动", () => {
    for (const [s, l] of [
      [started("session-idle"), null],
      [step("m", "merged", { running: true }), at("run")],
      [step("d", "merged", { no_deploy: true }), at("idle")],
    ] as const)
      assert.equal(overlayStep(s, l), s);
  });
});

describe("行状态跟 pg 的 work_status 同一套（spec 样例）", () => {
  const cases = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/row-status.json", import.meta.url), "utf8")) as {
    why: string;
    req: string | null;
    steps: StepRow[];
    expect: { status_code: string; action_step?: string | null; action_req?: string | null; running_step: { step: string; name: string } | null };
  }[];
  for (const c of cases)
    test(c.why, () => {
      const out = workStatus(c.steps, c.req);
      assert.equal(out.status_code, c.expect.status_code);
      assert.equal(out.action?.step ?? null, c.expect.action_step ?? null);
      assert.equal(out.action?.req ?? null, c.expect.action_req ?? null);
      assert.deepEqual(out.running_step ?? null, c.expect.running_step);
    });
});

/** 项目 p：需求 r 下 s1（已开工，pg 说等你回话）、s2（待开工）；零碎修补 f1（pg 说在跑）；r 那行在「等你处理」，冲 s1 的等你回话。 */
function board(over: { s1?: Partial<StepRow>; f1?: Partial<StepRow>; graph?: boolean } = {}): Layers {
  const s1 = step("s1", "in-progress", { mark: "action-needed", action: null, ...over.s1 });
  const s2 = step("s2", "ready");
  const f1 = step("f1", "in-progress", { req: null, mark: "developing", running: true, action: null, ...over.f1 });
  const reply = { project: "p", req: "r", step: "s1", code: "reply", action: { id: "reply", step: "s1" }, blocking_steps: [] };
  const node = (s: StepRow, startable: boolean) => ({ ...s, req_confirmed: true, startable, blocker_codes: [], wave: 1 });
  const graph = {
    seats: { used: 1, limit: 3 },
    requirements: [{ req: "r", title: "R", confirmed: true }],
    independent: [],
    cycle: [],
    waves: [{ wave: 1, steps: ["s1", "s2"] }],
    nodes: [node(s1, false), node(s2, true)],
    edges: [],
    overlaps: [],
  };
  const input = layersInput(
    full({ requirements: [req("r", [s1, s2])], fixes: { count: 1, steps: [f1] }, ...(over.graph ? { graph } : {}) }),
  );
  return layersSchema.parse({
    ...input,
    rows: [
      row("r", "develop", { status_code: "waiting", action: reply.action, waiting: [{ code: "reply", action: reply.action }] }),
      row("", "develop", { kind: "fix", req: undefined, status_code: "running", running_step: { step: "f1", name: "f1" } }),
    ],
    overview: {
      ...input.overview,
      waiting: [reply],
      waiting_count: 1,
      projects: [{ id: "p", name: "P", running_steps: [{ step: "f1", name: "f1", req: null }], running_count: 1, waiting_count: 1 }],
    },
  });
}

const s1Running = live(agent("a1", { status: "running", labels: plugin("p", "start", { "pg.step": "s1" }) }));

describe("整份看板叠上实时会话", () => {
  test("主会话已结束本轮但本地提供方仍忙：图、时间轴、总览和步详情继续进行中", () => {
    const session = { ...paseo("parent"), runtime_busy: true };
    const data = board({ graph: true, s1: { mark: "session-idle", sessions: [session] } });
    const snapshot = live(agent("parent", { attention: true }));
    const index = liveIndex(snapshot, data);
    const out = overlayLayers(data, index);
    const detail = stepData({ mark: "session-idle" });
    const viewed = overlayStepData(detail, index.steps[stepKey("p", "s1")]);
    assert.deepEqual([
      out.project_details[0]?.graph?.nodes[0]?.mark, out.rows[0]?.running_step?.step,
      out.overview.projects[0]?.running_count, out.project_details[0]?.requirements[0]?.steps[0]?.running, viewed.live,
    ], ["developing", "s1", 2, true, "run"]);
    const failed = liveIndex(live(agent("parent", { status: "error" })), data);
    assert.equal(failed.steps[stepKey("p", "s1")]?.state, "error");
  });

  test("子会话等批实时替换待处理入口，父会话自己只作回退", () => {
    const data = board({ graph: true, s1: { sessions: [paseo("main")] } });
    const child = agent("child", { hidden: true, parentAgentId: "main", pending: 1 });
    const index = liveIndex(liveSnapshot(new Map([["main", agent("main")], [child.id, child]])), data);
    const out = overlayLayers(data, index);
    const step = overlayStepData(stepData({ waiting: [reply] }), index.steps[stepKey("p", "s1")]);
    assert.equal(out.project_details[0]?.graph?.nodes[0]?.mark, "action-needed");
    assert.equal(out.overview.waiting_count, 1);
    for (const action of [out.rows[0]?.action, out.overview.waiting[0]?.action, step.waiting[0]?.action])
      assert.deepEqual([action?.id, action?.session_id, action?.session_parent_id], ["reply", child.id, "main"]);
  });

  /** s1 停了没合并：总览和需求行都挂着这件，记下的最近活动是 stopped.at（Unix 秒）。 */
  const stopped = { at: 1800000000, seconds: 901, session: "样例会话", session_id: "a1" };
  function stoppedBoard(): Layers {
    const base = board({ s1: { mark: "stopped-unmerged" } });
    const action = { id: "stopped-unmerged", step: "s1", session_id: "a1" };
    const item = { ...base.overview.waiting[0], code: action.id, action, stopped };
    return layersSchema.parse({ ...base,
      rows: [{ ...base.rows[0], action, waiting: [item] }, base.rows[1]],
      overview: { ...base.overview, waiting: [item] },
    });
  }

  test("待你处理保留停下的会话和时间，会话再跑或等批后收起旧提示", () => {
    const data = stoppedBoard();
    assert.deepEqual(data.overview.waiting[0].stopped, stopped);
    assert.equal(rowStatus(ZH, data.rows[0]), "停了没合并");
    for (const l of [s1Running, live(agent("a1", { status: "running", pending: 1, labels: plugin("p", "start", { "pg.step": "s1" }) }))]) {
      const next = overlayLayers(data, liveIndex(l, data));
      assert.equal(next.overview.waiting_count, 0);
      assert.equal(next.rows[0].status_code, "ready");
      assert.notEqual(stepRowsOf(next.project_details[0])[0].mark, "stopped-unmerged");
    }
  });

  test("停了没合并以后续跑完一轮：最近活动晚过停下时刻就收起旧提示、记号改会话空闲，没晚过的照留", () => {
    const data = stoppedBoard();
    const after = (activeAt: number) =>
      overlayLayers(data, liveIndex(live(agent("a1", { activeAt, attention: true, labels: plugin("p", "start", { "pg.step": "s1" }) })), data));
    const resumed = after(stopped.at * 1000 + 60_000);
    const kept = after(stopped.at * 1000);
    assert.deepEqual(
      [resumed, kept].map((d) => [d.overview.waiting_count, d.rows[0].status_code, stepRowsOf(d.project_details[0])[0].mark]),
      [[0, "ready", "session-idle"], [1, "waiting", "stopped-unmerged"]],
    );
  });

  test("同一步多会话不串扰：等批的旧会话土黄，在跑的蓝、空闲的灰；回话入口照指向旧会话", () => {
    const onF1 = plugin("p", "start", { "pg.step": "f1" });
    const old = agent("old", { labels: onF1, pending: 1, activeAt: 1 });
    const running = agent("run", { labels: onF1, status: "running", activeAt: 5 });
    const idle = agent("idle", { labels: onF1, activeAt: 3 });
    const reply = { project: "p", req: null, step: "f1", code: "reply", action: { id: "reply", step: "f1", session_id: "old" }, blocking_steps: [] };
    const base = board();
    const raw = layersSchema.parse({ ...base, overview: { ...base.overview, waiting: [reply], waiting_count: 1 } });
    const all = [old, running, idle];
    const data = overlayLayers(raw, liveIndex(live(...all), raw));
    assert.deepEqual(all.map((a) => sessionBadge(a, data, all)?.tone), ["warning", "info", "muted"]);
    assert.deepEqual(data.overview.waiting.map((w) => w.action?.session_id), ["old"]);
    // 旧会话不在快照里（另一台设备、快照没追上），pg 给的回话指着它：空闲的那个照样灰；单独停下等你回话的照样土黄
    const quiet = layersSchema.parse(raw);
    quiet.project_details[0]!.fixes.steps[0]!.mark = "action-needed";
    assert.equal(sessionBadge(idle, quiet, [idle])?.tone, "muted");
    assert.equal(sessionBadge(agent("old", { labels: onF1 }), quiet, [idle])?.tone, "warning");
  });

  test("快照没到、没对上任何会话：原样返回", () => {
    const data = board();
    assert.equal(overlayLayers(data, liveIndex(NOT_READY, data)), data);
    assert.equal(overlayLayers(data, NO_LIVE), data);
    assert.equal(overlayLayers(data, liveIndex(live(agent("x", { status: "running" })), data)), data);
  });

  test("等你回话的那步会话又跑起来：冲它的等你回话收掉，等你的事重数，那行不再等你、照步重算，段不变", () => {
    const data = board();
    const out = overlayLayers(data, liveIndex(s1Running, data));
    assert.deepEqual(out.overview.waiting, []);
    assert.equal(out.overview.waiting_count, 0);
    assert.equal(out.overview.projects[0]!.waiting_count, 0);
    const r = out.rows[0]!;
    assert.deepEqual([r.stage, r.status_code, r.action?.step, r.running_step?.step], ["develop", "ready", "s2", "s1"]);
    assert.deepEqual(r.waiting, []);
    assert.equal(out.rows[1]!.stage, "develop");
  });

  test("在跑的步按叠过的重数：pg 给的还在跑的照原先后，新跑起来的接在后面；会话结束的不再算", () => {
    const data = board();
    const out = overlayLayers(data, liveIndex(s1Running, data));
    assert.deepEqual(out.overview.projects[0]!.running_steps!.map((s) => s.step), ["f1", "s1"]);
    assert.equal(out.overview.projects[0]!.running_count, 2);
    const ended = board({ s1: { sessions: [paseo("gone")] }, f1: { sessions: [paseo("old")] } });
    const quiet = overlayLayers(ended, liveIndex(live(), ended));
    assert.deepEqual(quiet.overview.projects[0]!.running_steps, []);
    assert.equal(quiet.rows[1]!.status_code, "needs-details");
  });

  test("会话停着、出错的：等你回话照留，那行不动", () => {
    const data = board();
    for (const status of ["idle", "error"]) {
      const snapshot = live(agent("a1", { status, labels: plugin("p", "start", { "pg.step": "s1" }) }));
      const out = overlayLayers(data, liveIndex(snapshot, data));
      assert.equal(out.overview.waiting_count, 1);
      assert.equal(out.rows[0], data.rows[0]);
    }
  });

  test("实时叠加保留落地行、待澄清行和已敲定零步需求的细化入口", () => {
    const data = board();
    const done = row("d", "deliver", { status_code: "completed", completed: "2026-12-01" });
    const promote = row("r", "promote", { status_code: "waiting", action: { id: "clarify", req: "r" }, waiting: [{ code: "clarify", action: { id: "clarify", req: "r" } }] });
    const unsplit = row("unsplit", "promote", { status_code: "needs-details", action: { id: "detail", req: "unsplit" }, running_step: null });
    const p = data.project_details[0]!;
    const details = [{ ...p, requirements: [...p.requirements, { ...req("unsplit", []), state: "clarified" }] }];
    const more = layersSchema.parse({ ...data, rows: [...data.rows, done, promote, unsplit], project_details: details });
    const out = overlayLayers(more, liveIndex(s1Running, more));
    assert.equal(out.rows[2], more.rows[2]);
    assert.deepEqual([out.rows[3]!.stage, out.rows[3]!.status_code], ["promote", "waiting"]);
    assert.deepEqual(out.rows[4], more.rows[4]);
  });

  test("有收件箱的事挡着的步：会话跑起来也照留「等你处理」的记号", () => {
    const data = board();
    const inbox = { project: "p", req: "r", step: null, code: "inbox-respond", action: null, blocking_steps: [{ step: "s1", name: "s1", req: "r" }] };
    const held = layersSchema.parse({ ...data, overview: { ...data.overview, waiting: [inbox] } });
    const s1 = (d: Layers) => stepRowsOf(overlayLayers(d, liveIndex(s1Running, d)).project_details[0]!).find((s) => s.step === "s1")!;
    assert.equal(s1(held).mark, "action-needed");
    assert.equal(s1(data).mark, "developing");
  });

  test("依赖图跟着叠：记号换成叠过的，会话在跑的不再算可开工", () => {
    const data = board({ graph: true });
    const s2Running = live(agent("a2", { status: "running", labels: plugin("p", "start", { "pg.step": "s2" }) }), ...s1Running.agents.values());
    const graph = overlayLayers(data, liveIndex(s2Running, data)).project_details[0]!.graph!;
    assert.deepEqual(
      graph.nodes.map((n) => [n.step, n.mark, n.startable]),
      [
        ["s1", "developing", false],
        ["s2", null, false],
      ],
    );
  });
});

/**
 * 细化中：项目 p 有待澄清的 q、已敲定零步的 z（立项段待细化）、已开工的 w（开发段会话空闲）、已敲定两步待开工的 r（开发段待开工）。
 * z、r 记着规划会话 pl 在 at 那一刻写过（pg 按记录给的 sessions）。
 */
function detailingBoard(at = 1000, over: { r?: Partial<Row> } = {}): Layers {
  const sessions = [paseo("pl", "record", at)];
  const r = { ...req("r", [step("s1", "ready"), step("s2", "ready")]), state: "clarified", sessions };
  const z = { ...req("z", []), state: "clarified", sessions };
  const w1 = step("w1", "in-progress", { req: "w", mark: "session-idle", action: null });
  const w = { ...req("w", [w1]), state: "in-development", sessions };
  const input = layersInput(full({ requirements: [r, z, w] }));
  const clarify = { id: "clarify", req: "q" };
  return layersSchema.parse({
    ...input,
    rows: [
      row("q", "promote", { status_code: "waiting", action: clarify, waiting: [{ code: "clarify", action: clarify }] }),
      row("z", "promote", { status_code: "needs-details", action: { id: "detail", req: "z" }, running_step: null }),
      row("w", "develop", { status_code: "session-idle", running_step: null }),
      row("r", "develop", { status_code: "ready", action: { id: "start", step: "s1", mode: "take" }, running_step: null, ...over.r }),
    ],
  });
}

describe("细化中：规划会话这一轮在拆的需求挪回立项段（只此一处改段）", () => {
  const TURN = 1_000_000;
  const planner = (turnAt: number | null = TURN) => live(agent("pl", { status: turnAt ? "running" : "idle", turnAt }));
  const shape = (d: Layers) => Object.entries(stageRows(d.rows, "p")).map(([stage, s]) => [stage, s.rows.map((r) => r.req)]);
  const byReq = (d: Layers, id: string) => d.rows.find((r) => r.req === id)!;

  test("这一轮在拆：开发段的接在立项段末尾、段内不重排；写细化中、收掉动作、带上会话编号；已开工的不动；名下的步照旧带开工动作（不拦领步）", () => {
    const data = detailingBoard();
    const out = overlayLayers(data, liveIndex(planner(), data));
    assert.deepEqual(shape(out), [["promote", ["q", "z", "r"]], ["develop", ["w"]], ["deploy", []], ["deliver", []]]);
    for (const id of ["z", "r"])
      assert.deepEqual([byReq(out, id).status_code, byReq(out, id).action, byReq(out, id).session_id], ["detailing", null, "pl"]);
    assert.deepEqual(byReq(out, "w"), byReq(data, "w"));
    const look = requirementRowStatus(byReq(out, "r"));
    assert.deepEqual([look.tone, rowStatus(ZH, { ...byReq(out, "r"), status_code: look.code ?? "" })], ["blue", "细化中"]);
    assert.equal(stageDot("promote", [byReq(out, "z"), byReq(out, "r")], 2), "blue");
    const r = out.project_details[0]!.requirements.find((x) => x.req === "r")!;
    assert.deepEqual(r.steps.map((s) => s.action?.id), ["start", "start"]);
  });

  test("照 pg 不叠：这一轮结束（立刻换回）、局限 2 看板数据还没重取（记下的时刻早于这一轮起点）、局限 7 会话快照还没到", () => {
    for (const [snapshot, at] of [[planner(null), 1000], [planner(), 999], [NOT_READY, 1000]] as const) {
      const data = detailingBoard(at);
      assert.equal(overlayLayers(data, liveIndex(snapshot, data)), data);
    }
    const data = detailingBoard();
    assert.deepEqual(shape(data), [["promote", ["q", "z"]], ["develop", ["w", "r"]], ["deploy", []], ["deliver", []]]);
    assert.deepEqual([rowStatus(ZH, byReq(data, "z")), byReq(data, "z").action, byReq(data, "r").action?.id], ["待细化", { id: "detail", req: "z" }, "start"]);
  });

  test("等你处理的只挪段，状态字和按钮不动", () => {
    const respond = { id: "inbox-respond", req: "r", inbox: "ask" };
    const data = detailingBoard(1000, { r: { status_code: "waiting", action: respond, waiting: [{ code: "inbox-respond", action: respond }] } });
    const out = overlayLayers(data, liveIndex(planner(), data));
    assert.deepEqual(byReq(out, "r"), { ...byReq(data, "r"), stage: "promote" });
  });
});

test("澄清中：未敲定需求的澄清会话在跑、没停在提问卡和待批准上才记；行写蓝字「澄清中」", () => {
  const data = layersSchema.parse(layersInput({ requirements: [{ ...req("r", []), state: "to-clarify" }, { ...req("c", []), state: "clarified" }] }));
  const index = (over: object, r = "r") => liveIndex(live(agent("a", { labels: plugin("p", "clarify", { "pg.req": r }), ...over })), data).clarifying;
  const ask = { metadata: { "pg.ask": { v: 1, round: 1, title: "t", count: 1, project: "p", req: "r" } } };
  assert.deepEqual(index({ status: "running" }), { "p/r": "a" });
  for (const over of [{ status: "running", pending: 1 }, { status: "running", ...ask }, { status: "finished" }, { status: "idle" }, { status: "error" }])
    assert.deepEqual(index(over), {}, JSON.stringify(over));
  assert.deepEqual(index({ status: "running" }, "c"), {});
  assert.deepEqual(NO_LIVE.clarifying, {});
  const look = requirementRowStatus(row("r", "promote", { status_code: "clarifying" }));
  assert.deepEqual([look.code, look.tone, rowStatus(ZH, { status_code: look.code ?? "", action: null })], ["clarifying", "blue", "澄清中"]);
});

describe("单步细化：没开工的步上的会话不算进行中的步", () => {
  const detailOn = (id: string, over = {}) => agent(`d-${id}`, { status: "running", labels: plugin("p", "detail", { "pg.step": id, "pg.req": "r" }), ...over });
  test("细化会话在跑：步不在跑、开工收掉；行状态、左栏进行中步数和在跑步都不算它", () => {
    const out = overlayLayers(board(), liveIndex(live(detailOn("s2")), board()));
    const s2 = out.project_details[0]!.requirements[0]!.steps.find((s) => s.step === "s2")!;
    const p = out.overview.projects[0]!;
    assert.deepEqual([s2.running, s2.action, p.running_steps!.map((s) => s.step), p.running_count, out.rows[0]!.running_step ?? null], [false, null, ["f1"], 1, null]);
  });
  test("会话此刻怎样：在跑、等批、停在提问卡、本轮结束都给，细化会话写 detail；已开工、已合并、没命中给 null", () => {
    const steps = ["a", "b", "c", "d", "e"].map((id) => step(id, id === "b" ? "ready" : "needs-details"));
    const ask = { "pg.ask": { v: 1, round: 1, title: "第 1 轮", count: 3, project: "p" } };
    const snapshot = live(detailOn("a"), agent("s-b", { status: "running", labels: plugin("p", "start", { "pg.step": "b" }) }),
      detailOn("c", { status: "idle", pending: 1 }), detailOn("d", { status: "idle", metadata: ask }), detailOn("e", { status: "idle" }));
    const look = (s: StepRow) => [stepSession(snapshot, "p", s)].map((x) => x && [x.state, x.detail, x.ask])[0];
    assert.deepEqual(steps.map(look), [["run", true, null], ["run", false, null], ["wait", true, null], ["idle", true, 3], ["idle", true, null]]);
    assert.deepEqual(stepSessions(snapshot, "p", steps).map((x) => x.step), ["a", "b", "c", "d"]);
    assert.deepEqual([step("a", "in-progress"), step("a", "merged"), step("x", "needs-details")].map(look), [null, null, null]);
  });
});

describe("需求行底行：没有步在跑时写哪一步", () => {
  const steps = [
    step("a", "in-progress", { mark: "session-idle" }),
    step("b", "in-progress", { mark: "developing" }),
    step("c", "in-progress", { mark: "developing" }),
  ];
  const on = (id: string, over = {}) => agent(id, { labels: plugin("p", "start", { "pg.step": id }), ...over });
  test("本轮结束的压过会话空闲", () => {
    assert.deepEqual(quietStep(live(on("b"), on("c", { attention: true })), "p", steps), { step: "c", name: "c", kind: "finished" });
  });
  test("没有本轮结束的：第一条会话空闲（Paseo 空闲、出错，或没对上、pg 记号是会话空闲）", () => {
    assert.deepEqual(quietStep(live(on("b"), on("c", { status: "error" })), "p", steps), { step: "a", name: "a", kind: "idle" });
    assert.deepEqual(quietStep(live(on("c", { status: "error" })), "p", steps.slice(1)), { step: "c", name: "c", kind: "idle" });
  });
  test("在跑的、没开工的不算；都没有是 null", () => {
    assert.equal(quietStep(live(on("b")), "p", [step("b", "in-progress", { running: true }), step("r", "ready")]), null);
    assert.equal(quietStep(NOT_READY, "p", steps.slice(1)), null);
  });
});

/** 步骤详情：已开工、pg 说等你回话（冲它的回话一条、不急的一条）。 */
const reply = { req: "r", step: "s1", code: "reply", action: { id: "reply", step: "s1" }, detail: null, questions: null, reasons: [], blocking_steps: [] };
const stepData = (over: Partial<StepData> = {}) =>
  makeStepData("s1", "in-progress", { mark: "action-needed", action: null, waiting: [reply, { ...reply, code: "nonurgent", action: null }], ...over });

describe("步骤详情叠上它的 Paseo 会话", () => {
  test("在跑：记号开发中，冲它的等你回话收掉，别的留着；live 是在跑", () => {
    const out = overlayStepData(stepData(), at("run"));
    assert.deepEqual([out.mark, out.running, out.live], ["developing", true, "run"]);
    assert.deepEqual(out.waiting.map((w) => w.code), ["nonurgent"]);
  });
  test("有收件箱的事挡着：跑起来也照留等你处理", () => {
    const inbox = stepData({ waiting: [{ ...reply, code: "inbox-respond", action: null }] });
    assert.equal(overlayStepData(inbox, at("run")).mark, "action-needed");
  });
  test("停了没合并以后续跑完一轮：最近活动晚过停下时刻就收起旧提示、记号改会话空闲，没晚过的照留", () => {
    const stopped = { at: 1_800_000_000, seconds: 901, session: "样例会话", session_id: "a" };
    const item = { ...reply, code: "stopped-unmerged", action: { id: "stopped-unmerged", step: "s1", session_id: "a" }, stopped };
    const data = stepData({ mark: "stopped-unmerged", waiting: [item] });
    const view = (activeAt: number) => overlayStepData(data, { ...at("finished"), activeAt });
    assert.deepEqual(
      [view(stopped.at * 1000 + 60_000), view(stopped.at * 1000)].map((v) => [v.mark, v.live, v.waiting.length]),
      [["session-idle", "finished", 0], ["stopped-unmerged", "finished", 1]],
    );
  });
  test("停着的：live 是会话此刻怎样，等你回话照留；没对上的 live 是 null", () => {
    const idle = overlayStepData(stepData({ mark: "developing" }), at("idle"));
    assert.deepEqual([idle.mark, idle.live, idle.waiting.length], ["session-idle", "idle", 2]);
    assert.equal(overlayStepData(stepData(), null).live, null);
  });
});

describe("阻塞清单里挡着它的那一步", () => {
  const look = (s: StepRow | undefined, l: StepLive["state"] = null) => {
    const out = blockerLook(ZH, s, l);
    return [out.square, out.suffix];
  };
  test("在跑实蓝；已开工没在跑的浅蓝，后缀写会话此刻怎样，没对上的照记号", () => {
    assert.deepEqual(look(step("s", "in-progress", { running: true }), "run"), ["run", null]);
    assert.deepEqual(look(step("s", "in-progress", { mark: "developing" }), "idle"), ["started", "会话空闲"]);
    assert.deepEqual(look(step("s", "in-progress", { mark: "developing" }), "finished"), ["started", "本轮结束"]);
    assert.deepEqual(look(step("s", "in-progress", { mark: "action-needed" })), ["started", "等你回话"]);
    assert.deepEqual(look(step("s", "in-progress", { mark: "paused" })), ["started", "已暂停"]);
  });
  test("待开工按 pg 给不给开工分蓝灰；找不到的灰框", () => {
    assert.deepEqual(look(step("s", "ready")), ["ready", null]);
    assert.deepEqual(look(step("s", "ready", { action: null })), ["blocked", null]);
    assert.deepEqual(look(undefined), ["blocked", null]);
    assert.deepEqual(look(step("s", "merged")), ["merged", null]);
  });
});
