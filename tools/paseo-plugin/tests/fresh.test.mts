// 项目数据的数旧没旧（shared/fresh.ts）：镜像过了 10 分钟没取成功、主干（pg 给的 head）变了 10 分钟代码健康还没量它，才标。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type HealthGroup, projectDataSchema } from "../shared/board.ts";
import { freshness, HEALTH_STALE_S, MIRROR_STALE_S } from "../shared/fresh.ts";

const AT = 1_800_000_000; // 取数那一刻（秒）
const group = (name: string, latest: { ts: number; commit: string } | null, head: { commit: string; ts: number } | null): HealthGroup => ({
  repo: "app", name, title: name, enabled: true,
  latest: latest && { ...latest, status: "ok", red: [], unmeasured: [], tighten: [], unsupported: [], missing: [] },
  compared_at: null,
  warn: [],
  head: head?.commit ?? null,
  head_at: head?.ts ?? null,
});
const data = (fetched_at: number | null, health: HealthGroup[] = []) => ({ fetched_at, health });

describe("Git 取的数", () => {
  test("取数前 10 分钟内取成功过：新的，不标", () => {
    assert.equal(freshness(data(AT - 30), AT * 1000).git, null);
    assert.equal(freshness(data(AT - MIRROR_STALE_S), AT * 1000).git, null);
  });
  test("超过 10 分钟没取成功：标出停在上次成功的时刻", () => {
    assert.deepEqual(freshness(data(AT - MIRROR_STALE_S - 1), AT * 1000).git, { since: AT - MIRROR_STALE_S - 1 });
  });
  test("按取数那一刻比，不按现在：界面隔几分钟才重取，刚取的不算旧", () => {
    assert.equal(freshness(data(AT - 60), AT * 1000).git, null);
  });
  test("fetched_at 是 null（镜像没建好、没取成过）：标「没取到」", () => {
    assert.deepEqual(freshness(data(null), AT * 1000).git, { since: null });
  });
});

describe("代码健康", () => {
  const FULL = "b2c3d4e5f60718293a4b5c6d7e8f901234567890";
  const OLD = AT - HEALTH_STALE_S - 60; // 主干变了 11 分钟
  test("记录量的就是主干最新的提交：新的", () => {
    const d = data(AT, [group("架构", { ts: AT - 50, commit: FULL }, { commit: FULL, ts: OLD })]);
    assert.equal(freshness(d, AT * 1000).health, null);
  });
  test("两边长短不一样按前缀比：短号是长号的开头就是同一笔", () => {
    const short = data(AT, [group("架构", { ts: AT - 50, commit: FULL.slice(0, 7) }, { commit: FULL, ts: OLD })]);
    assert.equal(freshness(short, AT * 1000).health, null);
    const reverse = data(AT, [group("架构", { ts: AT - 50, commit: FULL }, { commit: FULL.slice(0, 12), ts: OLD })]);
    assert.equal(freshness(reverse, AT * 1000).health, null);
  });
  test("主干变了超过 10 分钟、代码健康还没量它：标出停在记录的时刻；几组旧了取最早的", () => {
    const head = { commit: FULL, ts: OLD };
    const d = data(AT, [group("架构", { ts: AT - 5000, commit: "a1" }, head), group("测试", { ts: AT - 50, commit: FULL }, head)]);
    assert.deepEqual(freshness(d, AT * 1000).health, { since: AT - 5000 });
    const both = data(AT, [group("架构", { ts: AT - 5000, commit: "a1" }, head), group("测试", { ts: AT - 7000, commit: "a0" }, head)]);
    assert.deepEqual(freshness(both, AT * 1000).health, { since: AT - 7000 });
  });
  test("主干刚变、不到 10 分钟（代码健康可能还在跑）：不标；正好 10 分钟也不标", () => {
    const fresh = data(AT, [group("架构", { ts: AT - 5000, commit: "a1" }, { commit: FULL, ts: AT - 9 * 60 })]);
    assert.equal(freshness(fresh, AT * 1000).health, null);
    const edge = data(AT, [group("架构", { ts: AT - 5000, commit: "a1" }, { commit: FULL, ts: AT - HEALTH_STALE_S })]);
    assert.equal(freshness(edge, AT * 1000).health, null);
  });
  test("主干那一笔的提交时刻比记录还早也照标（快进合并留着原来的提交时刻）", () => {
    const d = data(AT, [group("架构", { ts: AT - 600, commit: "a1" }, { commit: FULL, ts: AT - 3600 })]);
    assert.deepEqual(freshness(d, AT * 1000).health, { since: AT - 600 });
  });
  test("读不到主干（null）、代码健康还没跑过：不标（没跑过的那一行自己写着「还没跑过」）", () => {
    const d = data(AT, [group("架构", { ts: AT - 5000, commit: "a1" }, null), group("测试", null, { commit: FULL, ts: OLD })]);
    assert.equal(freshness(d, AT * 1000).health, null);
  });
  test("主干提交和时刻为 null 时不标；旧 pg 没给不支持、缺测套名单的当空", () => {
    const raw = {
      project: { id: "p", name: "商城" },
      no_deploy: false,
      fetched_at: AT,
      health_at: AT - 5000,
      loc: [],
      days: [],
      deploys: [],
      health: [{ repo: "app", name: "arch", title: "架构", enabled: true, head: null, head_at: null, latest: { ts: AT - 5000, commit: "a1", status: "ok", red: [], unmeasured: [], tighten: [] }, compared_at: null, warn: [] }],
      reminders: [],
    };
    const parsed = projectDataSchema.parse(raw);
    assert.equal(parsed.health[0]!.head, null);
    assert.equal(parsed.health[0]!.head_at, null);
    assert.equal(parsed.test_duration, null);
    assert.deepEqual([parsed.health[0]!.latest!.unsupported, parsed.health[0]!.latest!.missing], [[], []]);
    assert.equal(freshness(parsed, AT * 1000).health, null);
  });
});
