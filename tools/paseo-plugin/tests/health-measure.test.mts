// 补测（server/health.ts makeMeasurer）和切档不闪（shared/health.ts steady）：pg、后台刷新都是注入的假的，不起进程。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { finished, type HealthGroupSetting, type HealthShow, measuring, PENDING_WAIT_MS, steady } from "../shared/health.ts";
import { makeMeasurer, MEASURE_TIMEOUT_MS } from "../server/health.ts";
import type { RunResult } from "../server/refresh.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const OK = { ok: true, error: null };
const RUNNING = { state: "running", error: null };
const done = (code: number | null, stderr = "", timedOut = false): RunResult => ({ code, stdout: "", stderr, timedOut });

/** 每次起 pg、每次等刷新都挂住，测试里一个个放。 */
function harness() {
  const runs: { args: string[]; lang?: string; finish(r: RunResult): void }[] = [];
  const refreshes: (() => void)[] = [];
  const m = makeMeasurer({
    project: async (id) => (id === "p1" ? ({ key: "k1", name: "商城", config: "/c" } as never) : null),
    run: (args, lang) => new Promise((finish) => runs.push({ args, lang, finish })),
    refreshed: () => new Promise((resolve) => refreshes.push(resolve)),
  });
  const state = () => m.state({ project: "p1" }).repos;
  return { m, runs, refreshes, state, start: (repo: string, lang?: "zh") => m.measure({ project: "p1", repo, lang }) };
}

describe("补测", () => {
  test("点两次只起一个 pg；跑完等刷新回来才换状态，成了不留", async () => {
    const h = harness();
    assert.deepEqual([await h.start("app", "zh"), await h.start("app")], [OK, OK]);
    await settle();
    assert.deepEqual(h.runs.map((r) => [r.args, r.lang]), [[["health", "measure", "--repo", "app", "--project", "k1"], "zh"]]);
    h.runs[0]!.finish(done(0));
    await settle();
    assert.deepEqual([h.refreshes.length, h.state()], [1, { app: RUNNING }]);
    h.refreshes[0]!();
    await settle();
    assert.deepEqual(h.state(), {});
  });

  test("同一个项目两个仓库先后跑：前一个的 pg 回来才起后一个，都算在跑", async () => {
    const h = harness();
    await h.start("app");
    await h.start("ops");
    await settle();
    assert.deepEqual([h.runs.length, h.state()], [1, { app: RUNNING, ops: RUNNING }]);
    h.runs[0]!.finish(done(0));
    await settle();
    assert.deepEqual(h.runs.map((r) => r.args[3]), ["app", "ops"]);
  });

  const cases: [string, RunResult, unknown][] = [
    ["没过：留 pg 的原话", done(1, "app: tests failed on main abc1234567 (exit 1)\n"), { code: "pg-failed", params: {}, detail: "app: tests failed on main abc1234567 (exit 1)" }],
    ["超时：进程组停掉了，写等了几秒", done(null, "", true), { code: "pg-timeout", params: { seconds: MEASURE_TIMEOUT_MS / 1000 }, detail: null }],
  ];
  for (const [name, result, error] of cases) {
    test(`${name}；再点清掉`, async () => {
      const h = harness();
      await h.start("app");
      await settle();
      h.runs[0]!.finish(result);
      await settle();
      h.refreshes[0]!();
      await settle();
      assert.deepEqual(h.state(), { app: { state: "failed", error } });
      await h.start("app");
      assert.deepEqual(h.state(), { app: RUNNING });
    });
  }

  test("本机没有的项目不登记", async () => {
    const h = harness();
    assert.equal((await h.m.measure({ project: "nope", repo: "app" })).error?.code, "project-not-local");
    assert.deepEqual(h.runs, []);
  });

  test("界面按状态决定问得勤不勤、哪个仓库跑完了要重取", () => {
    const failed = { state: "failed" as const, error: null };
    assert.deepEqual([measuring(undefined), measuring({ repos: { app: failed } }), measuring({ repos: { app: RUNNING as never } })], [false, false, true]);
    assert.deepEqual(finished({ repos: { app: RUNNING as never, ops: RUNNING as never } }, { repos: { ops: RUNNING as never, web: failed } }), ["app"]);
    assert.deepEqual(finished(undefined, { repos: {} }), []);
  });
});

describe("切档不闪", () => {
  const metric = (level: "off" | "warn" | "block", status: string, used: number | null, suite: string | null = "unit") => ({
    id: "total-time", title: "整套测试时长", level, stable: true, status, now: used === null ? null : used * 30, limit: 30, used, unit: "CPU 秒", suite, step: null, reason: null,
  });
  const show = (pending: boolean, ...metrics: HealthGroupSetting["metrics"]): HealthShow => ({
    project: "k1",
    repos: [{ repo: "app", configured: true, groups: [{ name: "test", title: "", standard: "test", enabled: true, budget: {}, suites: [], metrics, missing: [], pending }] }],
  });
  const rows = (out: ReturnType<typeof steady>) => out.show.repos[0]!.groups[0]!.metrics.map((m) => [m.level, m.status, m.used]);
  const KEY = "k1/app/test";

  test("在等的组：档用新的，状态和数沿用上一份；上一份没有的照关着画；置忙", () => {
    let out = steady(show(false, metric("warn", "ok", 0.5)), { last: {}, wait: {} }, 0);
    assert.deepEqual([rows(out), out.waiting], [[["warn", "ok", 0.5]], []]);
    out = steady(show(true, metric("block", "unmeasured", null), metric("warn", "unmeasured", null, "e2e")), out.memo, 1000);
    assert.deepEqual([rows(out), out.waiting], [[["block", "ok", 0.5], ["warn", "off", null]], [KEY]]);
  });

  test("同一份设置等满 60 秒照实显示；又改了从改的时候重新算", () => {
    const first = steady(show(false, metric("warn", "ok", 0.5)), { last: {}, wait: {} }, 0);
    const pending = show(true, metric("block", "unmeasured", null));
    let out = steady(pending, first.memo, 1000);
    out = steady(pending, out.memo, 1000 + PENDING_WAIT_MS - 1);
    assert.deepEqual(out.waiting, [KEY]);
    out = steady(pending, out.memo, 1000 + PENDING_WAIT_MS);
    assert.deepEqual([rows(out), out.waiting], [[["block", "unmeasured", null]], []]);
    out = steady(show(true, metric("off", "unmeasured", null)), out.memo, 1000 + PENDING_WAIT_MS + 5);
    assert.deepEqual([rows(out), out.waiting], [[["off", "ok", 0.5]], [KEY]]);
  });
});
