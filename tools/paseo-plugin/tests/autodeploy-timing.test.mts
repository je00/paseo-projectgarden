import assert from "node:assert/strict";
import { test } from "node:test";
import { ADVANCE_DONE, dispatchRpc, type DeployList } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { step } from "./fixtures.mts";
import { attemptKey, deployLabels, plannerLabels, setup } from "./planner-setup.mts";

const timingLabel = "pg.autodeploy-timing";
const start = { action: "start" };
const finish = { action: "finish" };
const base = { kind: "plan", mode: "advance", project: "p", model: { provider: "test-provider", model: "atlas" } };
const group = (req: string | null, stage: DeployList["groups"][number]["stage"], ...steps: string[]) =>
  ({ req, title: req ? req.toUpperCase() : null, stage, steps: steps.map((step) => ({ req, step, name: step })) });
const whole = group("ready", "deploy", "ready-step");
const fix = group(null, "deploy", "fix");
const partial = group("partial", "develop", "partial-step");
const oldAttempt = { v: 1, n: 1, at: "2026-01-01T00:00:00Z", heads: {}, agentId: "worker", error: null };
const pendingAttempt = { ...oldAttempt, agentId: null, inline: true, inProgress: true, pending: ["ready-step"], incident: 1, repairs: [] };

function advance(timing: "end" | "asap" = "asap") {
  const f = setup();
  Object.assign(f.planner.labels, { "pg.autodeploy": "1", [timingLabel]: timing });
  Object.assign(f.deploy, { board: "deploy", groups: [whole] });
  return f;
}

test("派发协议只给勾选自动上线的推进会话带时机，派发实际写标签和项目语言开场白", async () => {
  for (const [input, valid] of [
    [{ autoDeploy: true }, true],
    [{ autoDeploy: true, autoDeployTiming: "end" }, true],
    [{ autoDeploy: true, autoDeployTiming: "asap" }, true],
    [{ autoDeploy: true, autoDeployTiming: "invalid" }, false],
    [{ autoDeployTiming: "asap" }, false],
    [{ autoDeploy: false, autoDeployTiming: "asap" }, false],
    [{ mode: "organize", autoDeploy: true, autoDeployTiming: "asap" }, false],
    [{ kind: "deploy", mode: undefined, autoDeployTiming: "end" }, false],
  ] as const) {
    const parsed = dispatchRpc.input.safeParse({ ...base, ...input });
    assert.equal(parsed.success, valid, JSON.stringify(input));
    if (!parsed.success) assert.ok(parsed.error.issues.some((issue) => issue.path[0] === "autoDeployTiming"));
  }
  const f = setup();
  for (const [lang, enabled, timing, expected, line] of [
    ["en", true, undefined, "end", "Automatic deployment is on (deploy at the end)."],
    ["en", true, "asap", "asap", "Automatic deployment is on (deploy as items finish)."],
    ["en", false, undefined, undefined, "Automatic deployment is off."],
    ["zh", true, "end", "end", "已勾选「合并后自动上线」，时机是「统一上线」。"],
    ["zh", true, "asap", "asap", "已勾选「合并后自动上线」，时机是「尽快上线」。"],
    ["zh", false, undefined, undefined, "未勾选「合并后自动上线」。"],
  ] as const) {
    f.state.lang = lang;
    f.planner.metadata[ADVANCE_DONE] = true;
    const sent = await f.click({ kind: "plan", mode: "advance", autoDeploy: enabled, autoDeployTiming: timing });
    assert.equal(sent.ok, true, JSON.stringify(sent.error));
    const { labels, prompt } = f.creates.at(-1)!.input;
    assert.deepEqual([labels?.["pg.autodeploy"], labels?.[timingLabel]], [enabled ? "1" : undefined, expected]);
    assert.ok(prompt?.includes(line), prompt);
    f.agents.pop();
  }
});

test("pg_sessions 从待上线清单按组分类，按看板动作和在跑上线判就绪", async () => {
  const f = advance();
  for (const [groups, board, ready] of [
    [[whole, partial, fix], "deploy", true],
    [[fix], "overview", true],
    [[partial], "deploy", false],
    [[whole], "deploying", false],
    [[fix], "reply", false],
  ] as const) {
    Object.assign(f.deploy, { groups, board });
    assert.deepEqual((await f.run("pg_sessions")).autoDeploy, {
      timing: "asap", ready,
      reqs: groups.some((g) => g === whole) ? [{ req: "ready", title: "READY" }] : [],
      fixes: groups.some((g) => g === fix) ? [{ step: "fix", name: "fix" }] : [],
      partial: groups.some((g) => g === partial) ? [{ req: "partial", title: "PARTIAL", steps: ["partial-step"] }] : [],
    });
  }
  f.deploy.board = "deploy";
  f.agents.push({ ...f.worker, labels: deployLabels, status: "running" });
  assert.equal((await f.run("pg_sessions")).autoDeploy.ready, false);
  f.agents.pop();
  f.planner.metadata[attemptKey] = pendingAttempt;
  assert.equal((await f.run("pg_sessions")).autoDeploy.ready, false);
  for (const [enabled, timing, expected] of [[false, "asap", null], [true, undefined, "end"], [true, "unknown", "end"]] as const) {
    Object.assign(f.planner.labels, { "pg.autodeploy": enabled ? "1" : "0", [timingLabel]: timing });
    assert.deepEqual((await f.run("pg_sessions")).autoDeploy, expected ? { timing: expected } : null);
  }
});

test("上线成败看尝试时的待上线步，旧记录回落到项目待上线状态", async () => {
  const f = advance();
  for (const [pending, board, groups, status, error, succeeded] of [
    [undefined, "", [], "idle", null, true],
    [undefined, "deploy", [whole], "idle", null, false],
    [["ready-step"], "deploy", [fix], "idle", null, true],
    [["ready-step", "fix"], "deploy", [fix], "idle", null, false],
    [["ready-step"], "deploying", [whole], "running", null, null],
    [["ready-step"], "deploying", [whole], "idle", null, false],
    [["ready-step"], "", [], "idle", "launch-failed", false],
    [["ready-step"], "unreadable", [], "idle", "launch-failed", null],
  ] as const) {
    Object.assign(f.deploy, { board, groups });
    f.worker.status = status;
    const attempt = { ...oldAttempt, ...(pending ? { pending } : {}), agentId: error ? null : f.worker.id, error };
    f.planner.metadata[attemptKey] = attempt;
    assert.deepEqual((await f.run("pg_sessions")).deploy, { ...attempt, pending: pending ?? [], incident: 1, repairs: [], succeeded });
  }
  f.deploy.board = "";
  f.state.projectError = "project offline";
  const unreadable = await f.run("pg_sessions");
  assert.deepEqual([unreadable.autoDeploy, unreadable.deploy.succeeded], [null, null]);
  for (const attempt of [
    { ...pendingAttempt, agentId: "old" }, { ...pendingAttempt, inProgress: undefined }, { ...pendingAttempt, error: "failed" },
    { ...oldAttempt, inProgress: false }, { ...oldAttempt, agentId: null },
  ]) {
    f.planner.metadata[attemptKey] = attempt;
    assert.equal((await f.run("pg_sessions")).deploy, null);
  }
});

test("开始上线拒绝无资格、占位、用尽和看板不可读，收口遇看板不可读可重试", async () => {
  for (const [scenario, code] of [
    ["off", "autodeploy-not-selected"], ["manual", "autodeploy-not-available"],
    ["bad-input", "planner-deploy-input"], ["partial", "autodeploy-not-ready"], ["busy-asap", "autodeploy-not-ready"],
    ["busy-end", "session-running"], ["other-inline", "session-running"], ["end-empty", "deploy-not-needed"],
    ["exhausted", "autodeploy-exhausted"], ["unreadable", "board-unavailable"], ["project-offline", "board-unavailable"],
    ["finish-unreadable", "board-unavailable"], ["finish-no-start", "deploy-not-started"],
  ] as const) {
    const f = advance(["busy-end", "other-inline", "end-empty"].includes(scenario) ? "end" : "asap");
    const previous = scenario === "finish-no-start" ? oldAttempt : {
      ...pendingAttempt, incident: scenario === "exhausted" ? 2 : 1,
    };
    f.planner.metadata[attemptKey] = previous;
    f.state.beforeMetadata = () => assert.fail("refusal must not write an attempt");
    if (scenario === "off") delete f.planner.labels["pg.autodeploy"];
    if (scenario === "manual") f.deploy.auto = false;
    if (scenario === "partial") f.deploy.groups = [partial];
    if (scenario === "end-empty") f.deploy.board = "";
    if (scenario.includes("unreadable")) f.deploy.board = "unreadable";
    if (scenario === "project-offline") f.state.projectError = "project offline";
    if (scenario.startsWith("busy")) f.agents.push({ ...f.worker, title: "Manual", labels: deployLabels, pendingPermissions: [{}] });
    if (scenario === "other-inline") f.agents.push({ ...f.planner, id: "other", title: "Other", labels: plannerLabels("advance") });
    const out = await f.run("pg_deploy", scenario.startsWith("finish") ? finish : scenario === "bad-input" ? { ...start, error: "fail" } : start);
    assert.equal(out.error?.code, code, scenario);
    if (code === "autodeploy-not-ready" || code === "autodeploy-exhausted") assert.ok(out.message);
    if (code === "session-running") assert.equal(out.error.params.title, scenario === "busy-end" ? "Manual" : "Other");
  }
});

test("整份待上线清单、排修计数和重载后的收口保存在推进会话，新合入的步留给下一趟", async () => {
  const f = advance();
  assert.equal((await f.run("pg_dispatch", { kind: "start", step: "work" })).ok, true);
  f.deploy.groups = [whole, partial];
  const attempt = await f.run("pg_deploy", start);
  assert.deepEqual(attempt.steps, [...whole.steps, ...partial.steps]);
  assert.deepEqual(attempt.deploy, { ...pendingAttempt, at: attempt.deploy.at, heads: { ".": null }, pending: ["ready-step", "partial-step"] });
  assert.deepEqual((await f.run("pg_deploy", finish)).deploy, { ...attempt.deploy, inProgress: false, succeeded: false, error: "deploy-pending" });
  f.state.row = step("work", "in-progress");
  assert.equal((await f.run("pg_dispatch", { kind: "start", step: "work" })).claim, "stopped");
  f.state.row = step("work", "merged");
  assert.equal((await f.run("pg_dispatch", { kind: "resume", step: "work" })).ok, true);
  assert.equal((await f.run("pg_archive", { step: "work" })).ok, true);
  assert.deepEqual((await f.run("pg_sessions")).deploy.repairs, ["work"]);
  assert.equal((await f.run("pg_finish")).error?.code, "finish-deploy-pending");
  const retry = (await f.run("pg_deploy", start)).deploy;
  assert.deepEqual([retry.n, retry.incident, retry.repairs], [2, 2, []]);
  f.reload();
  assert.deepEqual((await f.run("pg_sessions")).deploy, { ...retry, succeeded: null });
  f.deploy.groups = [fix];
  const done = await f.run("pg_deploy", finish);
  assert.deepEqual(done.deploy, { ...retry, inProgress: false, succeeded: true });
  assert.deepEqual(done.pending, ["fix"]);
  assert.equal(done.autoDeploy.ready, true);
  assert.deepEqual(done.autoDeploy, (await f.run("pg_sessions")).autoDeploy);
  assert.equal((await f.run("pg_finish")).error.code, "finish-deploy-pending");
  assert.equal((await f.run("pg_deploy", start)).deploy.incident, 1);
  assert.deepEqual([f.archived, f.creates.length], [["tree"], 0]);
});

test("没收口先拦派工和收尾，重新 start 与先 finish 再 start 记法一致", async () => {
  for (const [groups, incident] of [[[whole], 2], [[fix], 1]] as const) {
    for (const heal of [true, false]) {
      const f = advance();
      f.planner.metadata[attemptKey] = pendingAttempt;
      assert.equal((await f.run("pg_finish")).error.code, "deploy-unfinished");
      assert.equal((await f.run("pg_dispatch", { kind: "start", step: "work" })).error.code, "deploy-unfinished");
      f.planner.status = "idle";
      assert.equal((await f.run("pg_sessions")).deploy.succeeded, false);
      f.planner.status = "running";
      f.deploy.groups = [...groups];
      if (!heal) assert.equal((await f.run("pg_deploy", finish)).deploy.succeeded, incident === 1);
      assert.equal((await f.run("pg_deploy", start)).deploy.incident, incident);
    }
  }
});

test("手动与顺手上线用同一占位锁，同一推进会话的写工具也互斥", async () => {
  const f = advance();
  let reading!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { reading = resolve; });
  const paused = new Promise<void>((resolve) => { release = resolve; });
  f.state.beforeRead = () => { reading(); return paused; };
  const opening = f.run("pg_deploy", start);
  await Promise.race([entered, opening]);
  try {
    assert.equal((await f.click({ kind: "deploy" })).error?.code, "dispatch-busy");
    assert.equal((await f.run("pg_deploy", finish)).error.code, "planner-tool-busy");
  } finally { release(); }
  assert.equal((await opening).ok, true);
  for (const board of ["deploy", "deploying", ""]) {
    f.deploy.board = board;
    assert.deepEqual((await f.click({ kind: "deploy" })).error, problem("session-running", { title: f.planner.title }), board);
  }
  f.deploy.board = "deploy";
  f.planner.status = "error";
  assert.equal((await f.click({ kind: "deploy" })).ok, true);
  assert.equal(f.creates[0]!.input.labels?.["pg.kind"], "deploy");
});

test("尽快上线收尾只拦符合条件的下一次上线，并按最近尝试成败保留现场", async () => {
  for (const [groups, board, outcome, incident, repairs, blocked, archived] of [
    [[whole], "deploy", "none", 1, [], true, false],
    [[fix], "deploy", "succeeded", 1, [], true, false],
    [[partial], "deploy", "succeeded", 1, [], false, true],
    [[partial], "deploy", "none", 1, [], false, false],
    [[whole], "deploy", "failed", 1, [], false, false],
    [[whole], "deploy", "failed", 1, ["work"], true, false],
    [[whole], "deploy", "failed", 1, ["running"], false, false],
    [[whole], "deploy", "failed", 2, ["work"], false, false],
    [[whole], "deploying", "failed", 1, ["work"], false, false],
  ] as const) {
    const f = advance();
    const legacy = { ...f.worker, id: "release", workspaceId: "release", labels: deployLabels };
    f.agents.push(legacy);
    Object.assign(f.deploy, { groups, board });
    f.state.otherSteps = [step("running", "in-progress")];
    if (outcome !== "none") f.planner.metadata[attemptKey] = { ...oldAttempt, agentId: legacy.id,
      pending: [outcome === "succeeded" ? "previous" : "ready-step"], incident, repairs };
    const done = await f.run("pg_finish");
    assert.equal(done.error?.code, blocked ? "finish-deploy-pending" : undefined, JSON.stringify([groups, board, outcome, incident, repairs]));
    if (blocked) assert.match(done.message, /fully merged requirement or small fix/);
    assert.equal(f.archived.includes("release"), archived);
  }
});
