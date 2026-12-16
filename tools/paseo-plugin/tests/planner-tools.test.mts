import assert from "node:assert/strict";
import { test } from "node:test";
import { ADVANCE_DONE, AUTO_DEPLOY_TIMING_LABEL, CLARIFY_MODE_LABEL, type InboxItem, type Requirement, type StepRow } from "../shared/board.ts";
import { clarifyHolder, ideaHeld, parseAgent, reopenableAdvance } from "../client/live.ts";
import { problem } from "../shared/problem.ts";
import { agent, live, paseo as link, plugin, req, step, stepData } from "./fixtures.mts";

import { attemptKey, deployLabels, groupLabels, labels, modes, plannerLabels, setup } from "./planner-setup.mts";

function pending(id: string, ...sessions: Requirement["sessions"]): Requirement {
  return { ...req(id, []), state: "to-clarify", sessions };
}

const clarify = (reqs: string[]) => ({ kind: "clarify", reqs });

const answered: InboxItem[] = [
  { id: "resume-work", kind: "ask", blocks: ["work"], refs: [{ req: "alpha", step: "work", name: "Work" }],
    created: "2026-01-01", rev: "a".repeat(12), prompt: "Which option?", response: "First", resolved_at: 1800000100, questions: null, answers: null },
  { id: "check-rollout", kind: "todo", blocks: ["rollout"], refs: [{ req: null, step: "rollout", name: "Rollout" }],
    created: "2026-01-01", rev: "b".repeat(12), prompt: "Check rollout", response: null, resolved_at: 1800000000, questions: null, answers: null },
];

test("推进中的 pg_sessions 报出停了没合并的步，也包括没有会话留下的步", async () => {
  const f = setup();
  const stopped = [
    { step: "work", at: 1800000000, seconds: 901, session: "Step", session_id: "worker" },
    { step: "gone", at: 1800000100, seconds: 801, session: "Previous", session_id: null },
  ];
  f.state.waiting = stopped.map(({ step, ...details }) => ({ project: "p", req: null, step,
    code: "stopped-unmerged", action: { id: "stopped-unmerged", step }, blocking_steps: [], stopped: details }));
  assert.deepEqual((await f.run("pg_sessions")).stopped, stopped);
  f.worker.pendingPermissions.push({});
  assert.deepEqual((await f.run("pg_sessions")).stopped, [stopped[1]]);
  assert.deepEqual([f.dispatched, f.archived, f.messages], [[], [], []]);
});

test("派活回执丢失后，pg_sessions 按本轮会话的领步绑定回查", async () => {
  const f = setup();
  // 重载后的插件只看到 Paseo 会话和看板，手里没有派活回执。
  const { id } = f.worker;
  f.worker.status = "running";
  f.state.row = step("work", "in-progress", { claimed: true, sessions: [link("previous"), link(id, "worktree")] });
  const dispatched = async () => (await f.run("pg_sessions")).dispatched;
  const session = { id, step: "work", kind: "start", status: "running", waiting: false, active: true };
  assert.deepEqual(await dispatched(), [{ ...session, claimed: false }]);
  f.state.row.sessions = [link(id)];
  assert.deepEqual(await dispatched(), [{ ...session, claimed: true }]);
  f.deploy.board = "unreadable";
  assert.deepEqual(await dispatched(), [{ ...session, claimed: null }]);
  assert.deepEqual(f.dispatched, []);
});

test("挂工具只认本插件规划场景，执行时重读场景和项目标签", async () => {
  const f = setup();
  const tools = await f.open(f.planner.labels);
  assert.deepEqual(tools.map((t) => t.name), ["pg_sessions", "pg_dispatch", "pg_deploy", "pg_archive", "pg_finish"]);
  for (const [name, invalid] of [
    ["pg_dispatch", [{ kind: "deploy" }, { kind: "release", step: "work" }, { kind: "start" }, { kind: "resume", step: "" }]],
    ["pg_archive", [{}, { step: "work", deploy: true }, { deploy: true }]],
    ["pg_deploy", [{}, { action: "finish", error: "" }, { action: "finish", error: "a".repeat(501) }, { action: "start", project: "other" }]],
  ] as const) {
    const schema = tools.find((t) => t.name === name)!.input;
    for (const input of invalid) assert.equal(schema.safeParse(input).success, false, JSON.stringify(input));
  }
  for (const [tags, names] of [
    [plannerLabels("organize"), ["pg_sessions"]], [plannerLabels("interactive"), []],
    [groupLabels("shared"), ["pg_dispatch"]], [groupLabels("per-requirement"), ["pg_dispatch"]],
    [{ "pg.kind": "plan", "pg.mode": "advance" }, []], [{ "pg.kind": "group", "pg.project": "p" }, []],
    [labels("detail"), []], [labels("promote"), []], [{}, []],
  ] as const) assert.deepEqual((await f.open(tags)).map((t) => t.name), names);
  f.planner.labels = plannerLabels("organize");
  assert.equal((await f.run("pg_dispatch", { kind: "start", step: "work" }, tools)).error.code, "planner-tool-unavailable");
  f.state.resolved = answered;
  const { planning, resolved } = await f.run("pg_sessions");
  assert.equal(planning[0].kind, "plan");
  assert.equal(resolved, null);
  const groupTools = await f.open(groupLabels("shared"));
  for (const tags of [plannerLabels("advance"), labels("group", { "pg.project": "" }), labels("promote")]) {
    f.planner.labels = tags;
    assert.equal((await f.run("pg_dispatch", clarify(["alpha"]), groupTools)).error.code, "planner-tool-unavailable");
  }
  assert.deepEqual(f.dispatched, []);
  assert.deepEqual(f.creates, []);
});

test("推进回查按看板顺序返回待消化事项，只标记活跃专项会话接管的条目", async () => {
  const f = setup();
  const resolved = async () => (await f.run("pg_sessions")).resolved;
  assert.deepEqual(await resolved(), []);
  f.state.resolved = answered;
  const specialist = { ...f.worker, id: "specialist" };
  f.agents.push(specialist);
  for (const [kind, tags, state, held] of [
    ["digest", labels("digest"), "running", [true, true]],
    ["sync", labels("sync"), "waiting", [true, true]],
    ["review", labels("review"), "running", [true, true]],
    ["clarify", labels("clarify", { "pg.req": "alpha" }), "running", [true, false]],
    ["detail", labels("detail", { "pg.step": "rollout" }), "waiting", [false, true]],
    ["promote step", labels("promote", { "pg.candidate": "rollout" }), "running", [false, true]],
    ["promote req", labels("promote", { "pg.candidate": "alpha" }), "running", [false, false]],
    ["ordinary session", labels("start", { "pg.step": "work" }), "running", [false, false]],
    ["idle", labels("digest"), "idle", [false, false]],
    ["archived", labels("digest"), "archived", [false, false]],
    ["other project", plugin("other", "digest"), "running", [false, false]],
    ["discuss idle", labels("discuss", { "pg.inbox": "check-rollout" }), "idle", [false, true]],
    ["discuss running", labels("discuss", { "pg.inbox": "resume-work" }), "running", [true, false]],
    ["discuss archived", labels("discuss", { "pg.inbox": "resume-work" }), "archived", [false, false]],
  ] as const) {
    Object.assign(specialist, { labels: tags, status: state === "archived" || state === "running" ? "running" : "idle",
      pendingPermissions: state === "waiting" ? [{}] : [], archivedAt: state === "archived" ? "archived" : null });
    assert.deepEqual(await resolved(), answered.map(({ id, kind, blocks, resolved_at }, i) => ({
      id, kind, blocks, resolved_at, held: held[i],
    })), kind);
  }
  for (const issue of ["board", "project", "finished"]) {
    f.deploy.board = issue === "board" ? "unreadable" : "";
    f.state.projectError = issue === "project" ? "project offline" : undefined;
    f.planner.metadata[ADVANCE_DONE] = issue === "finished";
    assert.equal(await resolved(), null, issue);
  }
});

test("归类逐条派本会话建的待澄清需求，沿用模型、档、权限、看板开场白和工作区做法", async () => {
  const f = setup();
  const owner = link(f.planner.id, "record");
  f.planner.labels = groupLabels("shared");
  f.state.requirements = [pending("alpha", { ...owner, created: true }), pending("foreign", owner),
    { ...pending("confirmed", { ...owner, created: true }), state: "clarified" }, pending("beta", { ...owner, created_only: true })];
  const sent = await f.run("pg_dispatch", clarify(["alpha", "foreign", "confirmed", "beta", "alpha"]));
  assert.equal(sent.ok, false);
  assert.deepEqual(sent.results.map((r: { req: string; agentId: string | null; error: { code: string } | null }) => [r.req, r.agentId ?? r.error?.code]), [
    ["alpha", "agent-1"], ["foreign", "group-clarify-not-created"], ["confirmed", "clarify-not-needed"],
    ["beta", "agent-2"], ["alpha", "planning-session-running"],
  ]);
  assert.match(sent.results[1].message, /this Group & Promote session did not create it/i);
  for (const [i, id] of ["alpha", "beta"].entries()) {
    const { input, workspaceId } = f.creates[i]!;
    assert.notEqual(workspaceId, f.planner.workspaceId);
    assert.equal(input.parent, undefined);
    assert.deepEqual(input.config, { provider: "test-provider/atlas", modeId: "prompt", thinkingOptionId: "high" });
    assert.deepEqual(input.labels, labels("clarify", { "pg.req": id, "pg.key": "plan:p" }));
  }
  const board = setup();
  board.state.requirements = [pending("alpha")];
  assert.equal((await board.clickClarify("alpha")).ok, true);
  assert.deepEqual(f.creates[0]!.input, board.creates[0]!.input);
});

test("勾了自动的派出打 pg.auto；只有带 pg.auto 的归类会话能用 pg_dispatch 开自动澄清会话", async () => {
  const board = setup();
  board.state.ideas = ["reports", "folders"].map((item, i) => ({ id: `i20261202-06154${i}`, text: `Allow shared ${item}`, created_at: i }));
  board.state.requirements = [pending("beta")];
  for (const [subject, title, extra, said] of [
    [{ kind: "group" }, "P planning | auto-group & promote", { [CLARIFY_MODE_LABEL]: "per-requirement" }, /^You are the auto Group & Promote/],
    [{ kind: "clarify", req: "beta" }, "P planning | auto-clarify 需求beta", { "pg.req": "beta" }, /The Owner checked Auto-clarify in the dispatch dialog/],
  ] as const) {
    assert.equal((await board.click({ ...subject, auto: true })).ok, true);
    const { input } = board.creates.at(-1)!;
    assert.deepEqual([input.title, input.labels], [title, labels(subject.kind, { "pg.key": "plan:p", ...extra, "pg.auto": "1" })]);
    assert.match(input.prompt ?? "", said);
  }
  assert.equal((await board.click({ kind: "review", auto: true })).error?.code, "auto-not-available");
  const f = setup();
  f.state.requirements = [pending("alpha", { ...link(f.planner.id, "record"), created_only: true })];
  f.planner.labels = groupLabels("per-requirement");
  const refused = await f.run("pg_dispatch", { ...clarify(["alpha"]), auto: true });
  assert.deepEqual([refused.ok, refused.error.code, f.creates.length], [false, "group-auto-not-selected", 0]);
  assert.match(refused.message, /wasn't dispatched with Auto-promote/);
  f.planner.labels = { ...groupLabels("per-requirement"), "pg.auto": "1" };
  assert.equal((await f.run("pg_dispatch", { ...clarify(["alpha"]), auto: true })).ok, true);
  const { input } = f.creates[0]!;
  assert.ok(!("parent" in input));
  assert.deepEqual(input.config, { provider: "test-provider/atlas", modeId: "prompt", thinkingOptionId: "high" });
  assert.deepEqual([input.title, input.labels], ["P planning | auto-clarify 需求alpha", labels("clarify", { "pg.req": "alpha", "pg.key": "plan:p", "pg.auto": "1" })]);
  assert.match(input.prompt ?? "", /The Owner checked Auto-promote in the Group & Promote dispatch dialog, and the Group & Promote session opened this session/);
});

test("看板和归类一起派一条需求只开一个会话，源权限消失时说清原因", async () => {
  const f = setup();
  f.planner.labels = groupLabels("per-requirement");
  f.state.requirements = [pending("alpha", { ...link(f.planner.id, "record"), created_only: true })];
  f.state.modes = [modes[0]!];
  const launch = () => f.run("pg_dispatch", clarify(["alpha"]));
  assert.match((await launch()).results[0].message, /permission mode.*prompt/i);
  assert.deepEqual(f.creates, []);
  f.state.modes = modes;
  let creating!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { creating = resolve; });
  const pause = new Promise<void>((resolve) => { release = resolve; });
  f.state.beforeCreate = () => { creating(); return pause; };
  const first = launch();
  await Promise.race([entered, first.then(() => assert.fail("Clarification did not reach agent creation"))]);
  try {
    assert.equal((await f.clickClarify("alpha")).error?.code, "dispatch-busy");
    assert.equal((await launch()).results[0].error.code, "dispatch-busy");
  } finally {
    release();
  }
  assert.equal((await first).ok, true);
  assert.equal((await f.clickClarify("alpha")).error?.code, "planning-session-running");
  assert.equal(f.creates.length, 1);
});

test("并行立项和澄清的会话与工作区同名，看板按标签指回原对象", async () => {
  const f = setup();
  f.state.requirements = [pending("alpha"), pending("beta")].map((r) => ({ ...r, title: "Keyboard shortcuts" }));
  f.state.ideas = ["reports", "folders"].map((item, i) => ({ id: `i20261202-06154${i}`, text: `Allow shared ${item}`, created_at: i }));
  const { requirements, ideas } = f.state;
  const results = await Promise.all(requirements.map((r) => f.clickClarify(r.req)));
  for (const idea of ideas) results.push(await f.click({ kind: "promote", ideas: [idea.id] }));
  for (const result of results) assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(results.map((r) => r.title).sort(), [
    "P planning | clarify Keyboard shortcuts", "P planning | clarify Keyboard shortcuts · 2",
    "P planning | promote Allow shared…", "P planning | promote Allow shared… · 2",
  ]);
  for (const { workspaceId, input } of f.creates) {
    assert.equal(f.workspaceTitles.get(workspaceId), input.title);
    assert.match(input.prompt ?? "", /Read before starting: \/plan\/planning\.md/);
  }
  const snapshot = live(...f.agents.flatMap((a) => parseAgent({ ...a, status: a.labels["pg.kind"] === "promote" ? "running" : a.status }) ?? []));
  assert.deepEqual(requirements.map((r) => clarifyHolder(snapshot, "p", r)?.agentId), results.slice(0, 2).map((r) => r.agentId));
  assert.deepEqual(ideas.map((i) => ideaHeld(snapshot, "p", [i.id]).holder?.agentId), results.slice(2).map((r) => r.agentId));
});

test("派步须等新会话领走，收尾后拒绝派工", async () => {
  const f = setup();
  const launched = { kind: "start", step: "work" };
  f.worker.status = "running";
  f.state.row = step("work", "in-progress", { claimed: true, sessions: [link(f.worker.id, "worktree")] });
  f.state.beforeRead = (reads) => { if (reads === 2) f.state.row.sessions = [link(f.worker.id)]; };
  assert.equal((await f.run("pg_dispatch", launched)).claim, "claimed");
  assert.equal(f.state.reads, 2);
  assert.deepEqual(f.dispatched, [{ input: { ...launched, project: "p" }, advance: f.planner.id }]);
  f.worker.pendingPermissions = [{}];
  assert.equal((await f.run("pg_sessions")).dispatched[0].waiting, true);
  assert.equal((await f.run("pg_dispatch", { kind: "resume", step: "work" })).claim, "waiting");
  f.worker.status = "idle";
  f.worker.pendingPermissions = [];
  await f.run("pg_finish");
  assert.equal(f.planner.metadata[ADVANCE_DONE], true);
  assert.equal((await f.run("pg_dispatch", launched)).error.code, "advance-finished");
});

test("归档只处理本轮派出、已合并、空闲且干净的工作区", async () => {
  const f = setup();
  const archive = () => f.run("pg_archive", { step: "work" });
  for (const [run, state, status, dirty, code] of [
    ["other", "merged", "idle", false, "archive-step-not-dispatched"],
    ["run", "in-progress", "idle", false, "archive-step-not-merged"],
    ["run", "merged", "running", false, "archive-session-active"],
    ["run", "merged", "idle", true, "archive-worktree-dirty"],
    ["run", "merged", "idle", false, "archive-planner-workspace"],
  ] as const) {
    f.worker.labels["pg.advance"] = run;
    f.worker.status = status;
    f.state.row.state = state;
    f.state.dirty = dirty;
    f.worker.workspaceId = code === "archive-planner-workspace" ? f.planner.workspaceId : "tree";
    const reply = await archive();
    assert.equal(reply.error?.code ?? reply.refused[0].error.code, code);
  }
  assert.deepEqual(f.archived, []);
  f.state.dirty = false;
  f.worker.workspaceId = "tree";
  assert.deepEqual((await archive()).archived, ["tree"]);
  assert.deepEqual(f.archived, ["tree"]);
  assert.deepEqual(f.messages, []);
});

test("回合回话按现场和项目语言排队，本轮收尾时跳过", async () => {
  const f = setup();
  const stepLabels = f.worker.labels;
  for (const [lang, row, expect] of [
    ["en", step("work", "merged"), /merged.*Continue with the auto-advance procedure/],
    ["zh", step("work", "in-progress", { mark: "paused", paused_at: 1, paused_reason: "等配置" }), /已暂停.*等配置.*照自动推进规程/],
    ["en", step("work", "in-progress", { claimed: true }), /still holds a seat/],
    ["en", null, /Check the deployment result.*Continue with the auto-advance procedure/i],
    ["zh", null, /核对部署结果.*照自动推进规程/],
  ] as [typeof f.state.lang, StepRow | null, RegExp][]) {
    f.state.lang = lang;
    if (row) f.state.row = row;
    f.worker.labels = row ? stepLabels : deployLabels;
    f.planner.status = "closed";
    await f.turned();
    const message = f.messages.pop();
    assert.ok(message, "closed planner should receive the callback");
    assert.equal(message.id, f.planner.id);
    assert.match(message.text, expect);
    assert.deepEqual(message.options, { sourceAgentId: f.worker.id, activeTurnBehavior: "queue" });
  }
  f.worker.labels = stepLabels;
  await f.run("pg_finish");
  await f.turned();
  assert.equal(f.messages.length, 0);
});

test("后台任务仍在时，合并立即回调，未合并等任务结束或超时再回调一次", async () => {
  for (const outcome of ["merged", "drained", "merged-later", "timeout", "new-turn"] as const) {
    const f = setup();
    f.state.lang = outcome === "timeout" ? "en" : "zh";
    if (outcome !== "merged") f.state.row = step("work", "in-progress", { claimed: true });
    f.worker.backgroundWork.runningCount = 2;
    await f.turned();
    assert.deepEqual([f.messages.length, f.timers.size], outcome === "merged" ? [1, 0] : [0, 1], outcome);
    if (outcome === "merged") {
      assert.match(f.messages[0].text, /已合并.*还挂着 2 个后台任务/);
      assert.equal((await f.run("pg_archive", { step: "work" })).refused[0].error.code, "archive-session-active");
    } else {
      for (let tick = 0; tick < 11; tick++) await f.expire();
      assert.deepEqual([f.messages.length, f.timers.size], [0, 1], outcome);
      if (outcome === "merged-later") f.state.row = step("work", "merged");
      if (outcome === "drained" || outcome === "merged-later") f.worker.backgroundWork.runningCount = 0;
      if (outcome === "new-turn") await f.emit("agent.turn.before", f.worker.id);
      await f.expire();
      if (outcome === "drained") assert.doesNotMatch(f.messages[0].text, /后台任务/);
      if (outcome === "merged-later") assert.match(f.messages[0].text, /已合并/);
      if (outcome === "timeout") assert.match(f.messages[0].text, /2 background tasks are still running/);
    }
    await f.expire();
    assert.deepEqual([f.messages.length, f.timers.size], [outcome === "new-turn" ? 0 : 1, 0], outcome);
    f.stop();
  }
});

test("派出的主会话因隐藏后代或内置子代理停下时不回调、不收尾也不归档", async () => {
  for (const kind of ["host", "provider"] as const) {
    const f = setup();
    try {
      const child = kind === "host" ? f.addChild("hidden", f.worker.id, { pendingPermissions: [{}] }) : null;
      await f.emit("agent.turn.before", f.worker.id);
      if (!child) await f.provider("running");
      await f.turned();
      assert.equal(f.messages.length, 0, kind);
      const { dispatched } = await f.run("pg_sessions");
      assert.deepEqual([dispatched[0].waiting, dispatched[0].active, dispatched[0].status], [Boolean(child), !child, child ? "waiting" : "running"], kind);
      if (child) assert.deepEqual(await f.replyTo(child.id), { agentId: child.id, error: null });
      assert.equal((await f.run("pg_archive", { step: "work" })).refused[0].error.code, "archive-session-active");
      assert.equal((await f.run("pg_finish")).error.code, "finish-sessions-active");
      assert.equal(f.planner.metadata[ADVANCE_DONE], undefined);
    } finally { f.stop(); }
  }
});

test("最后一个子 Agent 静默结束才补发一次，主会话醒来、已合并或卸载则取消", async () => {
  for (const outcome of ["host", "archive", "provider", "siblings", "wake", "merge", "reconnect", "unload"] as const) {
    const f = setup();
    f.state.row = step("work", "in-progress", { claimed: true });
    await f.emit("agent.turn.before", f.worker.id);
    const middle = f.addChild("middle", f.worker.id);
    const leaf = outcome === "provider" ? null : f.addChild("leaf", middle.id, { status: "running" });
    const sibling = outcome === "siblings" ? f.addChild("sibling", f.worker.id, { status: "running" }) : null;
    if (!leaf) await f.provider("running");
    await f.turned();
    assert.deepEqual([f.messages.length, f.timers.size], [0, 0], outcome);
    if (!leaf) await f.provider("completed");
    else if (outcome === "archive") {
      leaf.archivedAt = "archived";
      await f.emit("agent.archive.after", leaf.id, middle.id);
      await f.emit("agent.close.after", leaf.id, middle.id);
    } else {
      leaf.status = "idle";
      await f.turned(leaf.id, middle.id);
    }
    assert.equal(f.timers.size, 1, outcome);
    if (sibling) {
      await f.expire();
      assert.equal(f.messages.length, 0);
      sibling.status = "idle";
      await f.turned(sibling.id, f.worker.id);
    }
    if (outcome === "wake") await f.emit("agent.turn.before", f.worker.id);
    if (outcome === "merge") f.state.row = step("work", "merged");
    if (outcome === "reconnect") f.reconnect();
    if (outcome === "unload") f.stop();
    await f.expire();
    await f.expire();
    assert.equal(f.messages.length, ["host", "archive", "provider", "siblings"].includes(outcome) ? 1 : 0, outcome);
    if (outcome === "wake") {
      await f.turned();
      assert.equal(f.messages.length, 1);
    }
    f.stop();
  }
});

test("手动归档派出的会话时唤醒关闭的推进，已收尾、已归档或不相干的规划会话不收回调", async () => {
  for (const [tags, lang, expected] of [
    [labels("start", { "pg.step": "work", "pg.advance": "run" }), "en", /session was archived/],
    [deployLabels, "zh", /部署会话已被归档/],
    [labels("deploy", { "pg.advance": "elsewhere" }), "en", null],
  ] as const) {
    const f = setup();
    Object.assign(f.worker, { labels: tags, archivedAt: "archived" });
    f.state.lang = lang;
    f.planner.status = "closed";
    await f.turned();
    assert.equal(f.messages.length, 0);
    await f.archivedHook();
    if (expected) {
      const message = f.messages.pop();
      assert.ok(message, "the archive hook should send a callback");
      assert.equal(message.id, f.planner.id);
      assert.match(message.text, expected);
      assert.deepEqual(message.options, { sourceAgentId: f.worker.id, activeTurnBehavior: "queue" });
    }
    f.planner.metadata[ADVANCE_DONE] = true;
    await f.archivedHook();
    delete f.planner.metadata[ADVANCE_DONE];
    f.planner.archivedAt = "archived";
    await f.archivedHook();
    assert.deepEqual(f.messages, []);
  }
});

test("收尾拦本轮仍在跑或等批的步骤和部署会话，自动部署须读到最新看板", async () => {
  for (const [kind, status, permissions, board, lang, code, message] of [
    ["start", "running", [], "unreadable", "en", "finish-sessions-active", /Wait for their callbacks/],
    ["deploy", "idle", [{}], "deploy", "zh", "finish-sessions-active", /等它们的回调/],
    ["deploy", "idle", [], "unreadable", "en", "finish-board-unavailable", /board is unavailable/],
    ["deploy", "idle", [], "deploy", "zh", "finish-deploy-pending", /先调 pg_deploy \{action: "start"\}/],
  ] as const) {
    const f = setup();
    f.planner.labels["pg.autodeploy"] = "1";
    Object.assign(f.worker, { labels: { ...f.worker.labels, "pg.kind": kind }, status, pendingPermissions: permissions });
    f.state.lang = lang;
    f.state.resolved = code === "finish-deploy-pending" ? [] : answered;
    f.deploy.board = board;
    const out = await f.run("pg_finish");
    assert.equal(out.error?.code, code);
    assert.match(out.message, message);
    if (code === "finish-sessions-active") {
      assert.equal(out.error.params.sessions, f.worker.title);
      assert.equal(f.state.reads, 0);
    }
    if (code === "finish-board-unavailable") assert.equal(out.error.detail, "pg offline");
    assert.equal(f.planner.metadata[ADVANCE_DONE], undefined);
    assert.deepEqual(f.archived, []);
  }
});

test("收尾先拦最新的未接管答复，再检查是否待部署", async () => {
  for (const timing of [null, "end", "asap"] as const) {
    const f = setup();
    if (timing) {
      f.planner.labels["pg.autodeploy"] = "1";
      f.planner.labels[AUTO_DEPLOY_TIMING_LABEL] = timing;
      f.deploy.board = "deploy";
      f.deploy.groups = [{ req: null, title: null, stage: "deploy", steps: [{ step: "work", req: null, name: "Work" }] }];
      f.state.lang = "zh";
    } else {
      f.agents.pop();
    }
    await f.run("pg_sessions");
    f.state.beforeRead = () => { f.state.resolved = answered; };
    const out = await f.run("pg_finish");
    assert.equal(f.state.reads, 2);
    assert.equal(out.ok, false);
    const items = "resume-work, check-rollout";
    assert.deepEqual(out.error, problem("finish-inbox-resolved", { items }));
    assert.match(out.message, timing ? /待消化/ : /digest/i);
    for (const hint of [items, "pg inbox list --resolved", "pg inbox show", "pg inbox rm", "--rev", "pg_finish"]) {
      assert.ok(out.message.includes(hint), hint);
    }
    assert.equal(f.planner.metadata[ADVANCE_DONE], undefined);
    assert.deepEqual(f.archived, []);
    f.state.beforeRead = () => {};
    f.state.resolved = [];
    if (timing) {
      assert.equal((await f.run("pg_finish")).error?.code, "finish-deploy-pending");
      f.deploy.board = "";
      f.deploy.groups = [];
    }
    assert.equal((await f.run("pg_finish")).ok, true);
    assert.equal(f.planner.metadata[ADVANCE_DONE], true);
    assert.deepEqual(f.archived, timing ? ["tree"] : []);
  }
});

test("收尾只拦未接管的答复，全部接管、计划冲突或未勾自动部署时看板离线均可收尾", async () => {
  for (const scenario of ["held", "conflict", "unreadable"]) {
    const f = setup();
    f.state.resolved = answered;
    if (scenario === "held") {
      f.agents.push({ ...f.worker, id: "specialist", workspaceId: "clarify-tree",
        labels: labels("clarify", { "pg.req": "alpha" }), status: "running" });
      assert.deepEqual((await f.run("pg_finish")).error, problem("finish-inbox-resolved", { items: "check-rollout" }));
      f.agents.push({ ...f.worker, id: "digest", workspaceId: "digest-tree", labels: labels("digest"), status: "running" });
    } else if (scenario === "conflict") f.state.planSyncConflict = true;
    else f.deploy.board = "unreadable";
    assert.equal((await f.run("pg_finish")).ok, true, scenario);
    assert.equal(f.planner.metadata[ADVANCE_DONE], true, scenario);
    assert.deepEqual(f.archived, scenario === "unreadable" ? [] : ["tree"], scenario);
  }
});

test("收尾先标完结，再归档成功部署和已合并工作区，最后分离本轮遗留步骤，不唤醒规划", async () => {
  for (const [auto, board, state, archivesDeploy] of [
    [true, "", "merged", true], [false, "", "live", true],
    [true, "deploy", "merged", false], [false, "overview", "merged", false], [false, "deploying", "merged", false],
  ] as const) {
    const f = setup();
    if (auto) f.planner.labels["pg.autodeploy"] = "1";
    f.deploy.board = board;
    if (auto && board) {
      assert.equal((await f.run("pg_deploy", { action: "start" })).ok, true);
      assert.equal((await f.run("pg_deploy", { action: "finish" })).deploy.succeeded, false);
    }
    f.state.row = step("work", state);
    f.state.otherSteps = [step("ready", "ready"), step("paused", "in-progress", { mark: "paused", paused_at: 1 })];
    const attached = { ...f.worker, parentAgentId: f.planner.id };
    const deploy = { ...f.worker, id: "deploy", title: "Deploy", workspaceId: "deploy", labels: deployLabels };
    f.agents.push(deploy, { ...attached, id: "resumed", title: "Resumed" },
      { ...attached, id: "lost", workspaceId: "" }, { ...attached, id: "already", archivedAt: "archived" },
      { ...attached, id: "foreign", workspaceId: "", labels: { ...f.worker.labels, "pg.advance": "other" } },
      { ...attached, id: "moved", workspaceId: "", parentAgentId: "other" },
      { ...deploy, id: "past", workspaceId: "past", labels: labels("deploy", { "pg.advance": "other" }) },
      { ...deploy, id: "old-deploy", workspaceId: "already", archivedAt: "archived" },
      ...f.state.otherSteps.map(({ step: id }) => ({ ...attached, id, workspaceId: id, labels: { ...f.worker.labels, "pg.step": id } })),
      { ...f.worker, id: "manual", workspaceId: "paused", labels: { ...f.worker.labels, "pg.step": "paused" } });
    f.state.beforeArchive = () => assert.equal(f.planner.metadata[ADVANCE_DONE], true);
    const archived = [{ workspaceId: "tree", kind: "step", step: "work", titles: ["Step", "Resumed"] },
      ...(archivesDeploy ? [{ workspaceId: "deploy", kind: "deploy", step: null, titles: ["Deploy"] }] : [])];
    f.state.beforeDetach = () => assert.deepEqual(f.archived, archived.map(({ workspaceId }) => workspaceId));
    const reads = f.state.reads;
    const out = await f.run("pg_finish");
    assert.deepEqual(f.detached, ["lost", "ready", "paused"]);
    assert.equal(f.planner.metadata[ADVANCE_DONE], true);
    assert.equal(f.state.reads, reads + 1);
    assert.deepEqual(f.archived, archived.map(({ workspaceId }) => workspaceId));
    assert.deepEqual(out, { ok: true, archived, unarchived: [] });
    assert.deepEqual(f.messages, []);
  }
});

test("收尾保留归档失败的工作区并报出标题和原因，继续归档其他合格工作区", async () => {
  for (const [fault, code, detail] of [
    ["dirty", "archive-worktree-dirty", null], ["shared-step", "archive-workspace-shared", null],
    ["shared-deploy", "archive-workspace-shared", null], ["self", "archive-planner-workspace", null],
    ["rejected", "archive-failed", "archive offline"], ["thrown", "archive-failed", "archive offline"],
    ["board", "board-unavailable", "pg offline"], ["board-thrown", "board-unavailable", "pg offline"],
    ["project", "board-unavailable", "project offline"],
  ] as const) {
    const f = setup();
    const isDeploy = ["shared-deploy", "rejected", "board-thrown", "project"].includes(fault);
    if (isDeploy) f.worker.labels = deployLabels;
    else f.worker.labels["paseo.parent-agent-id"] = f.planner.id;
    if (fault === "self") f.worker.workspaceId = f.planner.workspaceId;
    if (fault.startsWith("shared")) f.agents.push({ ...f.worker, id: "foreign", labels: labels("start") });
    f.state.dirty = fault === "dirty";
    if (fault === "dirty") f.agents.push({ ...f.worker, id: "deploy", title: "Deploy", workspaceId: "deploy", labels: deployLabels });
    if (fault === "rejected") f.deploy.archiveError = detail;
    if (fault === "thrown") f.state.beforeArchive = () => { throw new Error(detail); };
    if (fault === "board") f.deploy.board = "unreadable";
    if (fault === "board-thrown") f.state.beforeRead = () => { throw new Error(detail); };
    if (fault === "project") f.state.projectError = detail;
    f.state.lang = isDeploy ? "zh" : "en";
    const out = await f.run("pg_finish");
    assert.equal(out.ok, true);
    assert.equal(f.planner.metadata[ADVANCE_DONE], true);
    assert.equal(f.worker.archivedAt, null);
    assert.deepEqual(f.detached, isDeploy ? [] : [f.worker.id]);
    assert.ok(!("detachFailed" in out));
    assert.deepEqual(out.archived, fault === "dirty" ? [{ workspaceId: "deploy", kind: "deploy", step: null, titles: ["Deploy"] }] : []);
    assert.deepEqual(out.unarchived, [{ workspaceId: f.worker.workspaceId, kind: isDeploy ? "deploy" : "step",
      step: isDeploy ? null : "work", titles: [f.worker.title], error: problem(code, {}, detail) }]);
    assert.match(out.message, isDeploy ? /收尾汇报/ : /closing report/);
    for (const text of [f.worker.workspaceId, f.worker.title, code, detail]) if (text) assert.ok(out.message.includes(text), text);
    assert.deepEqual(f.messages, []);
  }
});

test("完结标记写失败时不归档任何工作区", async () => {
  const f = setup();
  f.state.beforeMetadata = () => { throw new Error("metadata offline"); };
  f.state.beforeArchive = () => assert.fail("archived before writing the finish marker");
  assert.deepEqual(await f.run("pg_finish"), { ok: false, error: problem("error", {}, "metadata offline") });
  assert.equal(f.planner.metadata[ADVANCE_DONE], undefined);
  assert.deepEqual(f.archived, []);
});

test("统一部署记录各仓主干，主干前进后须重试，显式错误优先于待部署清单", async () => {
  const a = "a".repeat(40), b = "b".repeat(40), c = "c".repeat(40);
  const f = setup();
  f.planner.labels["pg.autodeploy"] = "1";
  Object.assign(f.deploy, { main: "trunk", board: "deploy", repos: ["app", "lib", "missing", "empty"].map((name) => ({ name, path: name })) });
  const local = `refs/heads/trunk ${a}\n`;
  f.deploy.refs.set("app", local + `refs/remotes/origin/trunk ${b}\n`).set("lib", local).set("empty", "");
  const heads = { app: b, lib: a, missing: null, empty: null };
  f.planner.metadata[attemptKey] = { v: 1, n: "1", heads };
  assert.equal((await f.run("pg_sessions")).deploy, null);
  assert.equal((await f.run("pg_finish")).error?.code, "finish-deploy-pending");
  const first = await f.run("pg_deploy", { action: "start" });
  assert.equal(first.ok, true);
  assert.deepEqual(first.deploy, { v: 1, n: 1, at: new Date(first.deploy.at).toISOString(), heads, agentId: null,
    error: null, pending: [], incident: 1, repairs: [], inline: true, inProgress: true });
  assert.equal((await f.run("pg_deploy", { action: "finish" })).deploy.error, "deploy-pending");
  f.deploy.refs.set("lib", `refs/heads/trunk ${c}\n`);
  assert.equal((await f.run("pg_finish")).error?.code, "finish-deploy-pending");
  const retry = (await f.run("pg_deploy", { action: "start" })).deploy;
  assert.deepEqual([retry.heads, retry.n, retry.incident], [{ ...heads, lib: c }, 2, 2]);
  f.deploy.board = "";
  const done = await f.run("pg_deploy", { action: "finish", error: "guard did not stop a request" });
  assert.deepEqual(done, { ok: true, deploy: { ...retry, inProgress: false, succeeded: false, error: "guard did not stop a request" },
    pending: [], autoDeploy: { timing: "end" } });
  assert.equal((await f.run("pg_finish")).ok, true);
});

test("反复拾回保留自动部署时机，从首次计算故障并恢复派活和回调", async () => {
  const f = setup();
  f.planner.labels["pg.autodeploy"] = "1";
  const commands = [{ kind: "start", step: "work" }, { kind: "resume", step: "work" }];
  for (const [round, timing] of [[1, "end"], [2, "asap"]] as const) {
    f.planner.labels[AUTO_DEPLOY_TIMING_LABEL] = timing;
    f.state.row = step("work", "in-progress");
    await f.run("pg_finish");
    for (const command of commands) assert.equal((await f.run("pg_dispatch", command)).error.code, "advance-finished");
    assert.equal((await f.run("pg_deploy", { action: "start" })).error.code, "advance-finished");
    f.planner.status = "closed";
    assert.deepEqual(await f.reopen(), { ok: true, agentId: f.planner.id, warning: null });
    assert.equal(ADVANCE_DONE in f.planner.metadata, false);
    const { autoDeploy, deploy } = await f.run("pg_sessions");
    assert.deepEqual([autoDeploy.timing, deploy], [timing, null]);
    const times = f.planner.metadata["pg.advance.reopens"] as string[];
    assert.equal(times.length, round);
    assert.ok(times.every((at) => new Date(at).toISOString() === at));
    const prompt = f.messages.pop()!;
    assert.equal(prompt.id, f.planner.id);
    assert.match(prompt.text, /clicked “Continue advance”.*step 2.*only/is);
    assert.deepEqual(prompt.options, { activeTurnBehavior: "queue" });
    f.state.row = step("work", "merged");
    for (const command of commands) assert.equal((await f.run("pg_dispatch", command)).ok, true);
    const groups = [{ req: null, title: null, stage: "deploy", steps: [{ step: "work", req: null, name: "Work" }] }];
    Object.assign(f.deploy, { board: "deploy", groups });
    assert.equal((await f.run("pg_deploy", { action: "start" })).deploy.incident, 1);
    Object.assign(f.deploy, { board: "", groups: [] });
    assert.equal((await f.run("pg_deploy", { action: "finish" })).deploy.succeeded, true);
    assert.deepEqual((await f.run("pg_sessions")).deploy.heads, { ".": null });
    await f.turned();
    assert.deepEqual(f.messages.pop()?.options, { sourceAgentId: f.worker.id, activeTurnBehavior: "queue" });
  }
  await f.run("pg_finish");
  assert.equal(f.planner.metadata[ADVANCE_DONE], true);
});

test("拾回拒绝未收尾、归档、项目或场景不符及规划占位，并在写入前再次核对", async () => {
  for (const refusal of ["unfinished", "archived", "other-project", "organize", "busy", "archived-during-list"]) {
    const f = setup();
    if (refusal !== "unfinished") await f.run("pg_finish");
    if (refusal === "archived") f.planner.archivedAt = "archived";
    if (refusal === "organize") f.planner.labels = plannerLabels("organize");
    if (refusal === "busy") f.agents.push({ ...f.planner, id: "other", labels: plannerLabels("interactive") });
    if (refusal === "archived-during-list") f.state.beforeList = () => { f.planner.archivedAt = "archived"; };
    const out = await f.reopen(refusal === "other-project" ? "elsewhere" : "p");
    const code = { unfinished: "advance-not-finished", busy: "planning-session-running" }[refusal as "unfinished" | "busy"];
    assert.equal(out.ok, false, refusal);
    assert.equal(out.error.code, code ?? "reopen-unavailable", refusal);
    assert.equal(f.planner.metadata["pg.advance.reopens"], undefined);
    assert.deepEqual(f.messages, []);
  }
});

test("拾回持有看板派规划的同一把锁，提示没送达保留授权并报代号", async () => {
  const f = setup();
  const refused = async () => {
    const out = await f.reopen();
    assert.equal(out.ok, false);
    return out.error.code;
  };
  await f.run("pg_finish");
  let sending!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { sending = resolve; });
  const paused = new Promise<void>((resolve) => { release = resolve; });
  f.state.beforeSend = async () => {
    sending();
    await paused;
    throw new Error("Delivery failed");
  };
  const first = f.reopen();
  await Promise.race([entered, first.then(() => assert.fail("Reopen did not send a prompt"))]);
  try {
    assert.equal(await refused(), "dispatch-busy");
    assert.equal((await f.click({ kind: "plan", mode: "interactive" })).error?.code, "dispatch-busy");
  } finally {
    release();
  }
  const reopened = await first;
  assert.equal(reopened.ok, true);
  assert.equal(reopened.agentId, f.planner.id);
  assert.equal(reopened.warning?.code, "reopen-prompt-failed");
  assert.equal(ADVANCE_DONE in f.planner.metadata, false);
  assert.equal((f.planner.metadata["pg.advance.reopens"] as string[]).length, 1);
  assert.equal(await refused(), "advance-not-finished");
});

test("看板在后开的规划会话之外单独找最近收尾的一轮，closed 也可拾回", () => {
  const older = agent("older", { labels: plannerLabels("advance"), metadata: { [ADVANCE_DONE]: true } });
  const closed = { ...older, id: "closed", status: "closed", activeAt: 2000 };
  const planning = agent("planning", { labels: plannerLabels("interactive"), activeAt: 3000 });
  const ongoing = { ...closed, id: "ongoing", metadata: {}, activeAt: 4000 };
  assert.equal(reopenableAdvance(live(older, closed, planning, ongoing), "p"), "closed");
  assert.equal(reopenableAdvance(live(older, closed, planning, ongoing), "elsewhere"), null);
});

test("直接派自动推进、自动整理、归类立项和拾回前核宿主的看板工具，判不出或规划会话派的放行", async () => {
  const off = { mcp: { enabled: true, injectIntoAgents: false } };
  const locked = { tools: { enabled: true }, mcp: { enabled: false } };
  const policy = { tools: { enabled: true }, providers: { "test-provider": { paseoTools: { disabledTools: ["pg_finish"] } } } };
  const subjects = [{ kind: "plan", mode: "advance" }, { kind: "plan", mode: "organize" }, { kind: "group" }, { kind: "plan", mode: "interactive" }] as const;
  for (const [config, codes] of [[off, ["off", "off", "off", null]], [locked, ["locked", "locked", "locked", null]],
    [policy, ["provider", null, null, null]], [new Error("rpc_error"), [null, null, null, null]]] as const) {
    for (const [i, subject] of subjects.entries()) {
      const f = setup();
      Object.assign(f.planner, { archivedAt: "archived" });
      f.state.ideas = ["reports", "folders"].map((item, n) => ({ id: `i20261202-06154${n}`, text: `Allow shared ${item}`, created_at: n }));
      f.state.hostConfig = config;
      const out = await f.click(subject);
      assert.deepEqual([out.error?.code ?? null, f.creates.length], codes[i] ? [`board-tools-${codes[i]}`, 0] : [null, 1], `${codes[i]} ${i}`);
    }
  }
  const g = setup();
  Object.assign(g.state, { hostConfig: off, requirements: [pending("alpha", { ...link(g.planner.id, "record"), created: true })] });
  g.planner.labels = groupLabels("shared");
  assert.equal((await g.run("pg_dispatch", clarify(["alpha"]))).ok, true);
  const r = setup();
  await r.run("pg_finish");
  r.state.hostConfig = locked;
  const refused = await r.reopen();
  assert.deepEqual([refused.ok || refused.error.code, r.planner.metadata[ADVANCE_DONE], r.messages], ["board-tools-locked", true, []]);
  r.state.hostConfig = undefined;
  assert.equal((await r.reopen()).ok, true);
});
