import assert from "node:assert/strict";
import { test } from "node:test";
import { ADVANCE_DONE } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { foldSessions } from "../shared/subagents.ts";
import { paseo, step } from "./fixtures.mts";
import { setup } from "./planner-setup.mts";

const parent = "paseo.parent-agent-id";

test("自动推进开工、接手、拾回续派只挂会话，手动开工不挂", async () => {
  for (const [kind, source] of [["start", "advance"], ["resume", "advance"], ["start", "reopen"], ["start", "board"]] as const) {
    const f = setup({ launchSteps: true });
    f.deploy.repos = [{ name: "repo", path: "/tmp/project" }];
    if (source === "reopen") {
      assert.equal((await f.run("pg_finish")).ok, true);
      f.planner.status = "idle";
      assert.equal((await f.reopen()).ok, true);
    }
    f.state.row = kind === "start" ? step("work", "ready") : step("work", "in-progress", { mark: "paused" });
    f.state.beforeRead = () => {
      if (f.creates.length) f.state.row = step("work", "in-progress", { claimed: true, sessions: [paseo("agent-1")] });
    };
    const input = { kind, step: "work" };
    const manual = source === "board";
    const out = manual ? await f.click(input) : await f.run("pg_dispatch", input);
    assert.equal(out.ok, true, JSON.stringify(out));
    const sent = f.creates[0]!.input;
    assert.equal(f.workspaces[0]!.source.kind, "worktree");
    assert.ok(!("callerAgentId" in f.workspaces[0]!));
    assert.equal(sent.parent, manual ? undefined : f.planner.id);
    assert.equal(sent.labels?.["pg.advance"], sent.parent);
    assert.equal("parent" in sent, !manual);
    f.stop();
  }
});

test("原生挂载的步骤单独计审批，等审查子会话停下才回调一次", async () => {
  const f = setup();
  f.worker.parentAgentId = f.worker.labels[parent] = f.planner.id;
  f.state.row = step("work", "in-progress");
  const review = f.addChild("review", f.worker.id, { pendingPermissions: [{}] });
  const tree = foldSessions(f.agents);
  assert.equal(tree.owners.get(review.id), f.worker.id);
  assert.equal(tree.roots.get(f.worker.id)?.subagents?.waitingId, review.id);
  assert.equal(tree.roots.get(f.planner.id)?.subagents, undefined);
  await f.turned(f.worker.id, f.planner.id);
  assert.equal((await f.run("pg_sessions")).dispatched[0].waiting, true);
  assert.equal((await f.run("pg_finish")).error.code, "finish-sessions-active");
  review.pendingPermissions = [];
  await f.turned(review.id, f.worker.id);
  assert.equal(f.messages.length, 0);
  await f.expire();
  assert.deepEqual(f.messages.map(({ id }) => id), [f.planner.id]);
});

test("手动分离只解除父子关系，推进照常等候、收回调、归档", async () => {
  for (const byTool of [true, false]) {
    const f = setup();
    f.worker.labels[parent] = f.planner.id;
    await f.api.agents.ref(f.worker.id).detach();
    f.worker.status = "running";
    assert.equal((await f.run("pg_sessions")).dispatched[0].active, true);
    assert.equal((await f.run("pg_finish")).error.code, "finish-sessions-active");
    f.worker.status = "idle";
    await f.turned();
    if (byTool) assert.deepEqual((await f.run("pg_archive", { step: "work" })).archived, ["tree"]);
    else {
      f.worker.archivedAt = "archived";
      await f.archivedHook();
    }
    assert.deepEqual(f.messages.map(({ id }) => id), byTool ? ["run"] : ["run", "run"]);
  }
});

test("分离失败不影响完结或下一条分离，收尾汇报同时保留归档错误", async () => {
  for (const [lang, merged] of [["zh", false], ["zh", true], ["en", true]] as const) {
    const f = setup();
    f.state.lang = lang;
    if (!merged) f.state.row = step("work", "in-progress");
    f.deploy.archiveError = "archive offline";
    f.worker.labels[parent] = f.planner.id;
    f.agents.push({ ...f.worker, id: "second", labels: { ...f.worker.labels } });
    f.state.beforeDetach = (id) => { if (id === f.worker.id) throw new Error("detach unavailable"); };
    const out = await f.run("pg_finish");
    assert.deepEqual(f.detached, ["worker", "second"]);
    assert.equal(f.planner.metadata[ADVANCE_DONE], true);
    assert.equal(out.ok, true);
    assert.deepEqual(out.detachFailed, [{ agentId: "worker", title: "Step", step: "work", error: problem("error", {}, "detach unavailable") }]);
    assert.match(out.message, lang === "zh" ? /分离/ : /detach/i);
    for (const text of ["Step", "worker", "detach unavailable"]) assert.ok(out.message.includes(text));
    if (merged) assert.match(out.message, /archive-failed.*archive offline/);
    else assert.deepEqual(out.unarchived, []);
  }
});

test("分离报错时复核并发归档、手动分离，不误报失败", async () => {
  for (const archived of [false, true]) {
    const f = setup();
    f.worker.labels[parent] = f.planner.id;
    f.state.row = step("work", "in-progress");
    f.state.beforeDetach = () => {
      if (archived) f.worker.archivedAt = "archived";
      else delete f.worker.labels[parent];
      throw new Error("already done");
    };
    assert.deepEqual(await f.run("pg_finish"), { ok: true, archived: [], unarchived: [] });
    assert.deepEqual(f.detached, ["worker"]);
  }
});
