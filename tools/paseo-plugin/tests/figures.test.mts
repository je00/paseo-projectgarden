// 项目数据页：约定样例（spec/fixtures/layout/project-data.json）插件读得进；数和秒数的写法、最高最低、点到哪天、
// null 缺口和单点怎么连线、测试套怎么分线配色（shared/figures.ts）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { projectDataSchema } from "../shared/board.ts";
import { corners, dayAt, extent, lastIndex, LOC_COLORS, segment, spread, SUITE_COLORS, suiteSeries, total, xAt, yAt } from "../shared/figures.ts";
import { bareSeconds, lines, seconds, span } from "../client/texts.ts";
import { EN, ZH } from "./i18n.mts";

const fixture = new URL("../../../spec/fixtures/layout/project-data.json", import.meta.url);

describe("约定样例", () => {
  test("每条 expect 都过得了插件的 schema", () => {
    const cases = JSON.parse(readFileSync(fixture, "utf8")) as { why: string; expect: unknown }[];
    assert.ok(cases.length > 0);
    for (const c of cases) {
      const parsed = projectDataSchema.safeParse(c.expect);
      assert.ok(parsed.success, `${c.why}：${parsed.success ? "" : parsed.error.message}`);
    }
  });

  test("每天合并只有步骤合并，测试时长没配是 null", () => {
    const cases = JSON.parse(readFileSync(fixture, "utf8")) as { expect: unknown }[];
    const [full, bare] = cases.map((c) => projectDataSchema.parse(c.expect));
    assert.equal(full!.days.length, 7);
    for (const d of [...full!.days, ...bare!.days]) assert.deepEqual(Object.keys(d).sort(), ["date", "step_merges"]);
    assert.equal(full!.test_duration?.status, "ok");
    assert.equal(bare!.test_duration, null);
  });

  test("老的 pg 没给 test_duration：当 null，整块不画", () => {
    const cases = JSON.parse(readFileSync(fixture, "utf8")) as { expect: Record<string, unknown> }[];
    const { test_duration: _, ...old } = cases[0]!.expect;
    assert.equal(projectDataSchema.parse(old).test_duration, null);
  });
});

describe("数的写法", () => {
  test("不到一万照写；过万、过亿换单位，英文过万写 K、过百万写 M、过十亿写 B", () => {
    assert.equal(lines(ZH, 0), "0");
    assert.equal(lines(ZH, 9999), "9999");
    assert.equal(lines(ZH, 10000), "1.0 万");
    assert.equal(lines(ZH, 305_123), "30.5 万");
    assert.equal(lines(ZH, 3_051_230), "305 万");
    assert.equal(lines(ZH, 123_456_789), "1.2 亿");
    assert.equal(lines(ZH, 98_765_432_100), "988 亿");
    assert.equal(lines(EN, 9999), "9999");
    assert.equal(lines(EN, 10000), "10.0K");
    assert.equal(lines(EN, 305_123), "305K");
    assert.equal(lines(EN, 3_051_230), "3.1M");
    assert.equal(lines(EN, 1_234_567_890), "1.2B");
  });

  test("秒数：不到 100 留一位小数（整数不带 .0），到 100 取整", () => {
    assert.equal(seconds(EN, 25), "25s");
    assert.equal(seconds(EN, 11.8), "11.8s");
    assert.equal(seconds(EN, 11.84), "11.8s");
    assert.equal(seconds(EN, 99.96), "100s");
    assert.equal(seconds(EN, 100.4), "100s");
    assert.equal(seconds(EN, 1234.5), "1235s");
    assert.equal(seconds(EN, 0), "0s");
    assert.equal(seconds(ZH, 25), "25 秒");
    assert.equal(seconds(ZH, 3.5), "3.5 秒");
    assert.equal(bareSeconds(132.4), "132");
    assert.equal(bareSeconds(20), "20");
  });

  test("起止日期跨年才写年", () => {
    assert.deepEqual(span(ZH, "2026-11-16", "2026-11-29"), ["11-16", "11-29"]);
    assert.deepEqual(span(ZH, "2021-12-04", "2026-11-29"), ["2021-12-04", "2026-11-29"]);
    assert.deepEqual(span(EN, "2026-11-16", "2026-11-29"), ["Nov 16", "Nov 29"]);
    assert.deepEqual(span(EN, "2021-12-04", "2026-11-29"), ["Dec 4, 2021", "Nov 29, 2026"]);
  });
});

describe("最高最低", () => {
  test("几条线一起比；null 不算进去，也不当 0；一个数都没有给 null", () => {
    assert.equal(extent([]), null);
    assert.equal(extent([[], [null, null]]), null);
    assert.deepEqual(extent([[5], [1], [3]]), { max: 5, min: 1 });
    assert.deepEqual(extent([[30, 90], [2, 4], [7, 0]]), { max: 90, min: 0 });
    assert.deepEqual(extent([[null, null, 12, 14], [null, 20, 20, 21]]), { max: 21, min: 12 });
  });
});

describe("坐标", () => {
  test("横向：左右各内收 pad，头尾在 pad、width - pad，只有一天放最右；点到哪落最近的一天，点到内收外面也落头尾", () => {
    for (const pad of [0, 5]) {
      const w = 400 + 2 * pad;
      assert.deepEqual([0, 2, 4].map((i) => xAt(i, 5, w, pad)), [pad, 200 + pad, 400 + pad]);
      assert.equal(xAt(0, 1, w, pad), 400 + pad);
      assert.deepEqual([-9, 0, 149, 151, 900].map((x) => dayAt(x + pad, 5, w, pad)), [0, 0, 1, 2, 4]);
      assert.equal(dayAt(30, 1, w, pad), 0);
    }
    assert.equal(dayAt(3, 5, 10, 5), 4); // 窄到放不下内收：不除零
  });

  test("纵向：最高贴顶、最低贴底（各留 2），一样高画中间", () => {
    const range = { max: 100, min: 0 };
    assert.equal(yAt(100, range, 120), 2);
    assert.equal(yAt(0, range, 120), 118);
    assert.equal(yAt(50, range, 120), 60);
    assert.equal(yAt(7, { max: 7, min: 7 }, 120), 60);
  });

  test("折点和线尾：等距等差的中间点不画，头尾总留着；头几天是 null 时第一个有数的点之前不起线、不补 0；中间断开分成两段，段和段之间不连；只有最后一天有数时一段只有一个点，线尾圆点就是它", () => {
    const cases: [(number | null)[], number[][]][] = [
      [[5], [[0]]],
      [[5, 5, 5, 5], [[0, 3]]],
      [[1, 2, 3, 3, 3, 9], [[0, 2, 4, 5]]],
      [[], []],
      [[null, null, 4, 4, 4, 6], [[2, 4, 5]]],
      [[1, 2, null, 5, 5], [[0, 1], [3, 4]]],
      [[null, 3, null], [[1]]],
      [[null, null, 7], [[2]]],
    ];
    for (const [values, want] of cases) assert.deepEqual(corners(values), want, JSON.stringify(values));
    for (const [values, last] of [[[null, null, 4, 4, 4, 6], 5], [[null, null, 7], 2], [[null, null], null]] as const) {
      assert.equal(lastIndex([...values]), last, JSON.stringify(values));
    }
  });

  test("连线的细条：水平的不转，竖直的转 90 度，长度带上两头的线粗", () => {
    const flat = segment(0, 10, 100, 10, 2);
    assert.deepEqual(flat, { left: -1, top: 9, width: 102, angle: 0 });
    const up = segment(50, 100, 50, 0, 2);
    assert.equal(up.width, 102);
    assert.ok(Math.abs(up.angle + Math.PI / 2) < 1e-9);
    assert.equal(up.left + up.width / 2, 50);
    assert.equal(up.top + 1, 50);
  });

  test("右端的字挨得近就推开，不出下边，顺序不乱", () => {
    assert.deepEqual(spread([10, 80, 50], 15, 140), [10, 80, 50]);
    assert.deepEqual(spread([60, 62, 61], 15, 140), [60, 90, 75]);
    assert.deepEqual(spread([138, 139, 140], 15, 140), [110, 125, 140]);
  });
});

describe("测试时长分线", () => {
  const day = (date: string, ...seconds: (number | null)[]) => ({ date, seconds });

  test("一个仓库写套名，颜色按序号给", () => {
    const series = suiteSeries(
      { suites: [{ repo: "app", name: "unit" }, { repo: "app", name: "e2e" }], days: [day("2026-02-14", 11.8, null), day("2026-02-15", 12, 30)] },
      false,
      "Other",
    );
    assert.deepEqual(series.map((s) => s.name), ["unit", "e2e"]);
    assert.deepEqual(series.map((s) => s.color), SUITE_COLORS.light.slice(0, 2));
    assert.deepEqual(series[1]!.values, [null, 30]);
  });

  test("几个仓库写「仓库/套名」；深色用深色那套", () => {
    const series = suiteSeries(
      { suites: [{ repo: "app", name: "unit" }, { repo: "worker", name: "unit" }], days: [day("2026-02-15", 1, 2)] },
      true,
      "Other",
    );
    assert.deepEqual(series.map((s) => s.name), ["app/unit", "worker/unit"]);
    assert.deepEqual(series.map((s) => s.color), SUITE_COLORS.dark.slice(0, 2));
    assert.equal(new Set(series.map((s) => s.key)).size, 2);
  });

  test("五套以内各一色、不循环；超过五套的并成一条灰色的「其他」（各套有数的相加）", () => {
    const suites = Array.from({ length: 7 }, (_, i) => ({ repo: "app", name: `s${i}` }));
    const series = suiteSeries({ suites, days: [day("d1", 1, 2, 3, 4, 5, 6, null), day("d2", 1, 2, 3, 4, 5, null, null)] }, false, "Other");
    assert.equal(series.length, 6);
    assert.deepEqual(series.slice(0, 5).map((s) => s.color), [...SUITE_COLORS.light]);
    assert.equal(new Set(SUITE_COLORS.light).size, 5);
    assert.equal(new Set(SUITE_COLORS.dark).size, 5);
    const other = series[5]!;
    assert.equal(other.name, "Other");
    assert.equal(other.color, null);
    assert.deepEqual(other.values, [6, null]);
  });

  test("颜色顺序固定：蓝、青、黄、粉、紫", () => {
    assert.deepEqual([...SUITE_COLORS.light], ["#2a78d6", "#1baf7a", "#eda100", "#e87ba4", "#6250d6"]);
    assert.deepEqual([...SUITE_COLORS.dark], ["#3987e5", "#199e70", "#c98500", "#d55181", "#9085e9"]);
  });

  test("代码量三条线跟测试时长共用一份数据色板（第 0、1、4 个），不另写一套", () => {
    for (const scheme of ["light", "dark"] as const) {
      const [code, test, , , doc] = SUITE_COLORS[scheme];
      assert.deepEqual(LOC_COLORS[scheme], { code, test, doc });
    }
  });

  test("合计：当天有数的相加，都没数给 null，留一位小数", () => {
    assert.equal(total([11.8, null, 13.3]), 25.1);
    assert.equal(total([0.1, 0.2]), 0.3);
    assert.equal(total([null, null]), null);
    assert.equal(total([]), null);
  });
});
