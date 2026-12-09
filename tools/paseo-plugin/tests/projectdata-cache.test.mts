// 项目数据的缓存（server/data.ts）：存的过了 4 分钟，或者托管计划仓换了提交（复盘记了一笔、计划改了）就重跑
// pg project-data；都没变直接给存的。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type ProjectDataDeps, projectDataStore } from "../server/data.ts";

const OUTPUT = {
  project: { id: "p1", name: "商城" },
  no_deploy: false,
  fetched_at: null,
  last_review_date: "2026-11-28",
  health_at: null,
  loc: [],
  days: [],
  deploys: [],
  health: [],
};

function fake() {
  const state = { now: 1_000_000, head: "a1" as string | null, runs: 0, heads: 0, review: "2026-11-28" as string | null, langs: [] as (string | undefined)[] };
  const deps: ProjectDataDeps = {
    project: async (id) => (id === "p1" ? { config: "/store/plans/p1/config.json", plan: "/store/plans/p1" } : null),
    pg: async (args, _timeout, lang) => {
      assert.deepEqual(args, ["project-data", "--config", "/store/plans/p1/config.json"]);
      state.runs += 1;
      state.langs.push(lang);
      return JSON.stringify({ ...OUTPUT, last_review_date: state.review });
    },
    head: async (plan) => {
      assert.equal(plan, "/store/plans/p1");
      state.heads += 1;
      return state.head;
    },
    now: () => state.now,
  };
  return { state, store: projectDataStore(deps) };
}

describe("项目数据的缓存", () => {
  test("头一次取跑 pg；没过期、计划仓没换提交就给存的", async () => {
    const { state, store } = fake();
    const first = await store.get("p1");
    assert.equal(first.data?.last_review_date, "2026-11-28");
    assert.equal(first.at, 1_000_000);
    state.now += 60_000;
    const again = await store.get("p1");
    assert.equal(state.runs, 1);
    assert.equal(again.at, 1_000_000);
  });

  test("复盘记了一笔（计划仓换了提交）：下一次来取当场重跑，日期跟着变", async () => {
    const { state, store } = fake();
    await store.get("p1");
    state.now += 30_000;
    state.head = "b2";
    state.review = "2026-12-01";
    const out = await store.get("p1");
    assert.equal(state.runs, 2);
    assert.equal(out.data?.last_review_date, "2026-12-01");
    // 重跑后记下新的提交号，再来不重跑
    await store.get("p1");
    assert.equal(state.runs, 2);
  });

  test("过了 4 分钟照旧重跑；计划仓的提交号读不到（null）不算换了", async () => {
    const { state, store } = fake();
    state.head = null;
    await store.get("p1");
    state.now += 3 * 60_000;
    await store.get("p1");
    assert.equal(state.runs, 1);
    state.now += 2 * 60_000;
    await store.get("p1");
    assert.equal(state.runs, 2);
  });

  test("设置改了（invalidate）：下次来取重跑，不等过期", async () => {
    const { state, store } = fake();
    await store.get("p1");
    store.invalidate("p1");
    await store.get("p1");
    assert.equal(state.runs, 2);
  });

  test("按界面语言分开存、各自带 PG_LANG 跑；设置改了两种语言都重跑", async () => {
    const { state, store } = fake();
    await store.get("p1", "en");
    await store.get("p1", "zh");
    await store.get("p1", "en");
    assert.deepEqual(state.langs, ["en", "zh"]);
    store.invalidate("p1");
    await store.get("p1", "en");
    await store.get("p1", "zh");
    assert.deepEqual(state.langs, ["en", "zh", "en", "zh"]);
  });

  test("本机没有这个项目：给原因，不跑 pg、不读提交号", async () => {
    const { state, store } = fake();
    const out = await store.get("nope");
    assert.equal(out.data, null);
    assert.equal(out.error?.code, "project-not-local");
    assert.equal(state.runs, 0);
    assert.equal(state.heads, 0);
  });
});
