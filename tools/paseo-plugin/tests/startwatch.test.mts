// 会话刚起就出错（server/startwatch.ts）：盯一小段时间，出错、关了的归档这一趟建的工作区、删这一趟分出来的分支，
// 写一句给点按钮的人；第一轮做完停下、或者时间到算起来了。Paseo、git、时钟都换成假的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Seen, type WatchDeps, watchStart } from "../server/startwatch.ts";

const running: Seen = { status: "running", lastError: null, archived: false };
const broke = (lastError: string | null): Seen => ({ status: "error", lastError, archived: false });

/** looks 依次是每次读到的样子（读完了一直给最后一个）；clean、archive、dropBranch 照给的来，记下做了什么。 */
function fake(looks: (Seen | null | Error)[], over: Partial<Pick<WatchDeps, "clean" | "archive" | "dropBranch">> = {}) {
  let clock = 0;
  let i = 0;
  const did: string[] = [];
  const deps: WatchDeps = {
    async look() {
      const seen = looks[Math.min(i++, looks.length - 1)]!;
      if (seen instanceof Error) throw seen;
      return seen;
    },
    async sleep(ms) {
      clock += ms;
    },
    now: () => clock,
    clean: over.clean ?? (async () => true),
    async archive() {
      did.push("archive");
      await over.archive?.();
    },
    async dropBranch() {
      did.push("dropBranch");
      return (await over.dropBranch?.()) ?? null;
    },
  };
  return { deps, did, reads: () => i, clock: () => clock };
}

const START = { created: true, step: true };
const NOT_LOGGED_IN = "Codex 没登录：401 Unauthorized";

describe("盯多久", () => {
  test("一直在跑：盯满时间算起来了，什么都不动", async () => {
    const f = fake([running]);
    assert.deepEqual(await watchStart(f.deps, START, 60_000, 3_000), { state: "ok" });
    assert.equal(f.clock(), 60_000);
    assert.deepEqual(f.did, []);
  });
  test("读回设置已经花掉的时间从窗口里扣", async () => {
    const f = fake([running]);
    await watchStart(f.deps, { ...START, elapsed: 30_000 }, 60_000, 3_000);
    assert.equal(f.clock(), 30_000);
  });
  test("第一轮做完停下了（idle）：不再盯", async () => {
    const f = fake([running, { status: "idle", lastError: null, archived: false }]);
    assert.deepEqual(await watchStart(f.deps, START, 60_000, 3_000), { state: "ok" });
    assert.equal(f.reads(), 2);
  });
  test("别人已经把它归档了：不再管", async () => {
    const f = fake([{ ...broke("x"), archived: true }]);
    assert.deepEqual(await watchStart(f.deps, START, 60_000, 3_000), { state: "ok" });
    assert.deepEqual(f.did, []);
  });
  test("读一次没读到（守护进程卡了、抛错）：接着读", async () => {
    const f = fake([null, new Error("超时"), broke(NOT_LOGGED_IN)]);
    const out = await watchStart(f.deps, START, 60_000, 3_000);
    assert.equal(out.state, "failed");
    assert.equal(f.reads(), 3);
  });
});

describe("出错了", () => {
  test("Codex 没登录，三十几秒后才报错：归档刚建的工作区、删新分出来的分支，这一步回到待开工", async () => {
    const f = fake([...Array(11).fill(running), broke(NOT_LOGGED_IN)]);
    assert.deepEqual(await watchStart(f.deps, START, 120_000, 3_000), {
      state: "failed",
      error: { code: "start-failed-ready", params: {}, detail: NOT_LOGGED_IN },
    });
    assert.deepEqual(f.did, ["archive", "dropBranch"]);
  });
  test("关掉了、没说原因：照样处理", async () => {
    const closed = await watchStart(fake([{ status: "closed", lastError: null, archived: false }]).deps, START);
    assert.deepEqual(closed, { state: "failed", error: { code: "start-failed-ready", params: {}, detail: null } });
    const unknown = await watchStart(fake([broke(null)]).deps, START);
    assert.deepEqual(unknown, { state: "failed", error: { code: "start-failed-ready", params: {}, detail: null } });
  });
  test("规划、上线这类会话归档后只报归档结果", async () => {
    const out = await watchStart(fake([broke(NOT_LOGGED_IN)]).deps, { created: true, step: false });
    assert.deepEqual(out, { state: "failed", error: { code: "start-failed-archived", params: {}, detail: NOT_LOGGED_IN } });
  });
  test("工作区是接着用的旧的：不归档、不删分支，只报", async () => {
    const f = fake([broke(NOT_LOGGED_IN)]);
    const out = await watchStart(f.deps, { created: false, step: true });
    assert.deepEqual(out, { state: "failed", error: { code: "start-failed-kept", params: {}, detail: NOT_LOGGED_IN } });
    assert.deepEqual(f.did, []);
  });
  test("Paseo 开的副本里有没提交的改动：不归档（归档会删副本）", async () => {
    const f = fake([broke(NOT_LOGGED_IN)], { clean: async () => false });
    const out = await watchStart(f.deps, START);
    assert.deepEqual(out, { state: "failed", error: { code: "start-failed-dirty", params: {}, detail: NOT_LOGGED_IN } });
    assert.deepEqual(f.did, []);
  });
  test("不是 Paseo 开的副本（绑项目根、绑别处的副本，clean 给 null）：照归档", async () => {
    const f = fake([broke(NOT_LOGGED_IN)], { clean: async () => null });
    await watchStart(f.deps, START);
    assert.deepEqual(f.did, ["archive", "dropBranch"]);
  });
  test("归档失败：叫人到侧栏里归档，不删分支", async () => {
    const f = fake([broke(NOT_LOGGED_IN)], {
      archive: async () => {
        throw new Error("守护进程没回");
      },
    });
    const out = await watchStart(f.deps, START);
    assert.deepEqual(out, { state: "failed", error: { code: "start-failed-unarchived", params: {}, detail: `${NOT_LOGGED_IN}\n守护进程没回` } });
    assert.deepEqual(f.did, ["archive"]);
  });
  test("分支没删掉：说清这一步还算已开工", async () => {
    const f = fake([broke(NOT_LOGGED_IN)], { dropBranch: async () => ({ branch: "add-cart", why: "moved" }) });
    const out = await watchStart(f.deps, START);
    assert.deepEqual(out, { state: "failed", error: { code: "start-failed-branch-left", params: { branch: "add-cart" }, detail: NOT_LOGGED_IN } });
  });
});
