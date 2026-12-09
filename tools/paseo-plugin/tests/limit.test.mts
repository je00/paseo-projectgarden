// 并行步骤上限（shared/limit.ts、server/limit.ts）：认输入、排序和折叠、降额提示、交给 pg 的参数、读写和出错透传。
// 前几条直接调纯函数；读写用假的 pg 记下调了什么，不起子进程。pg limit show --json 的形状照 spec 的约定样例
// （spec/fixtures/parallel-limit.json，pgtool 的测试保证 pg 照它输出）。
// 跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { PgResult } from "../server/pg.ts";

const { foldLimitProjects, LIMIT_SHOWN, limitSetArgs, limitStatusSchema, lowersBelowUsed, parseLimit, sortLimitProjects } =
  await import("../shared/limit.ts");
const { setLimit, showLimit } = await import("../server/limit.ts");
const FIXTURE = JSON.parse(readFileSync(new URL("../../../spec/fixtures/parallel-limit.json", import.meta.url), "utf8")) as {
  set_values: Record<string, number | null | false>;
  show: unknown;
};

const row = (id: string, override: number | null = null) => ({ id, override });

// ---------- 纯函数 ----------

test("输入跟 pg 一个口径：只认不小于 1 的整数，空的单独提示", () => {
  for (const [text, value] of [["1", 1], ["123", 123], [" 5 ", 5]] as const) assert.deepEqual(parseLimit(text), { ok: true, value });
  assert.deepEqual(parseLimit(""), { ok: false, issue: "empty" });
  assert.deepEqual(parseLimit("   "), { ok: false, issue: "empty" });
  for (const text of ["0", "-1", "1.5", "abc", "03", "３", "1e3", "99999999999999999999"]) {
    assert.deepEqual(parseLimit(text), { ok: false, issue: "invalid" }, text);
  }
});

test("约定样例里 pg limit set 认不认的值，界面一个口径（default 走「恢复」按钮，不从输入框进）", () => {
  for (const [text, want] of Object.entries(FIXTURE.set_values)) {
    if (text === "default") continue;
    assert.deepEqual(parseLimit(text), want === false ? { ok: false, issue: "invalid" } : { ok: true, value: want }, text);
  }
});

test("约定样例的 pg limit show --json 解析得了", () => {
  const status = limitStatusSchema.parse(FIXTURE.show);
  assert.equal(status.default, 6);
  assert.deepEqual(status.projects[0], { id: "sample", name: "sample", override: 1, effective: 1, used: 2, error: null });
  assert.equal(status.projects[1]?.override, null);
});

test("降额提示：新值比进行中的步数少才提示", () => {
  assert.equal(lowersBelowUsed(2, 3), true);
  assert.equal(lowersBelowUsed(3, 3), false);
  assert.equal(lowersBelowUsed(1, null), false);
});

test("单独设过的在前，同组照 pg 给的先后", () => {
  const sorted = sortLimitProjects([row("a"), row("b", 2), row("c"), row("d", 1)]);
  assert.deepEqual(sorted.map((p) => p.id), ["b", "d", "a", "c"]);
});

test("不超过 6 个全露；超过的只露前 6 个，展开了全露", () => {
  const six = Array.from({ length: LIMIT_SHOWN }, (_, i) => row(`p${i}`));
  assert.deepEqual(foldLimitProjects(six, false), { shown: six, hidden: 0 });
  const nine = Array.from({ length: 9 }, (_, i) => row(`p${i}`));
  const folded = foldLimitProjects(nine, false);
  assert.deepEqual(folded.shown.map((p) => p.id), ["p0", "p1", "p2", "p3", "p4", "p5"]);
  assert.equal(folded.hidden, 3);
  assert.deepEqual(foldLimitProjects(nine, true), { shown: nine, hidden: 0 });
});

test("单独设过的超过 6 个时全露，只折跟着默认的", () => {
  const list = sortLimitProjects([...Array.from({ length: 7 }, (_, i) => row(`own${i}`, 2)), row("a"), row("b")]);
  const folded = foldLimitProjects(list, false);
  assert.equal(folded.shown.length, 7);
  assert.ok(folded.shown.every((p) => p.override !== null));
  assert.equal(folded.hidden, 2);
});

test("满槽入口跳来的项目在折叠里就先展开，露着的不动", () => {
  const nine = Array.from({ length: 9 }, (_, i) => row(`p${i}`));
  assert.deepEqual(foldLimitProjects(nine, false, "p8"), { shown: nine, hidden: 0 });
  assert.equal(foldLimitProjects(nine, false, "p2").hidden, 3);
  assert.equal(foldLimitProjects(nine, false, "没有这个").hidden, 3);
});

test("交给 pg limit set 的参数：项目带 --project，恢复写 default", () => {
  assert.deepEqual(limitSetArgs({ project: null, value: 6 }), ["limit", "set", "6"]);
  assert.deepEqual(limitSetArgs({ project: null, value: null }), ["limit", "set", "default"]);
  assert.deepEqual(limitSetArgs({ project: "甲", value: 2 }), ["limit", "set", "2", "--project", "甲"]);
  assert.deepEqual(limitSetArgs({ project: "甲", value: null }), ["limit", "set", "default", "--project", "甲"]);
});

test("读不了的项目只有 id、name、error，别的键补成 null", () => {
  const parsed = limitStatusSchema.parse({
    initial: 4,
    default: 6,
    projects: [
      { id: "s", key: "local:s", name: "s", override: 1, effective: 1, used: 2 },
      { id: "bad", name: "坏的", error: "配置读不了" },
    ],
  });
  assert.deepEqual(parsed.projects[1], { id: "bad", name: "坏的", override: null, effective: null, used: null, error: "配置读不了" });
  assert.equal(parsed.projects[0]?.error, null);
});

// ---------- 假的 pg ----------

const SHOWN = JSON.stringify({ initial: 4, default: 4, projects: [{ id: "甲", name: "甲", override: 2, effective: 2, used: 1 }] });

function fake(results: Record<string, PgResult>) {
  const calls: string[][] = [];
  let refreshed = 0;
  const deps = {
    pg: async (args: string[]) => {
      calls.push(args);
      return results[args.slice(0, 2).join(" ")] ?? { code: 0, stdout: "", stderr: "" };
    },
    refresh: async () => {
      refreshed += 1;
    },
  };
  return { deps, calls, refreshed: () => refreshed };
}

test("改成了先重算看板再回新读的", async () => {
  const f = fake({ "limit show": { code: 0, stdout: SHOWN, stderr: "" } });
  const out = await setLimit(f.deps, { project: "甲", value: 2, lang: "zh" });
  assert.equal(out.ok, true);
  assert.equal(out.data?.projects[0]?.override, 2);
  assert.deepEqual(f.calls, [["limit", "set", "2", "--project", "甲"], ["limit", "show", "--json"]]);
  assert.equal(f.refreshed(), 1);
});

test("没改上：pg 的原话带回，不重算看板", async () => {
  const f = fake({ "limit set": { code: 1, stdout: "", stderr: "error: 没有这个项目 '乙'\n" } });
  const out = await setLimit(f.deps, { project: "乙", value: 3 });
  assert.equal(out.ok, false);
  assert.equal(out.error?.code, "pg-failed");
  assert.equal(out.error?.detail, "error: 没有这个项目 '乙'");
  assert.equal(f.refreshed(), 0);
});

test("读：pg 报错透传，输出不是 JSON 报 pg-bad-output", async () => {
  const failed = await showLimit(fake({ "limit show": { code: 2, stdout: "", stderr: "坏了" } }).deps);
  assert.deepEqual(failed, { data: null, error: { code: "pg-failed", params: {}, detail: "坏了" } });
  const bad = await showLimit(fake({ "limit show": { code: 0, stdout: "不是 JSON", stderr: "" } }).deps);
  assert.equal(bad.error?.code, "pg-bad-output");
});
