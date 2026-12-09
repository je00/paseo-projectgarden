// 项目数据页的标题行和折线图标签的宽（shared/figures.ts CHART）：最窄栏（卡片里 219）里标题、旧数据标记、选中日胶囊
// 放得下或整块换行，右端标签放得下长套名。换行、隐藏和比例尺在 .tsx 里，读源码断言。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { CHART } from "../shared/figures.ts";
import { cardInnerW, makeStyles, PROJECT_ROW, rowInnerW } from "../client/style.ts";
import { day } from "../client/i18n/format.ts";
import projectDataMessages from "../client/i18n/projectdata.ts";
import { barDays, healthGroupTitle, reviewSentence, seconds } from "../client/texts.ts";
import { CJK, EN, ZH } from "./i18n.mts";

const colors = new Proxy({}, { get: () => "#ffffff" });
const styles = makeStyles({ colors } as never, false);

/** 估的字宽：中日韩字一个字号宽；西文字母、数字、空格约 0.55 个字号（12 号的等宽数字 6.6）。 */
function textW(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += CJK.test(ch) ? size : 0.55 * size;
  return w;
}
const NUM = 12;
/** 卡片里最窄：项目栏最窄时卡片里能用的宽，跟「需求」那页的行一样。 */
const BODY_MIN = rowInnerW(PROJECT_ROW.minW);

/** 一行里几样东西（各自的宽）排成一行要多宽。 */
const row = (...widths: number[]) => widths.reduce((a, b) => a + b, 0) + CHART.titleGap * (widths.length - 1);
const title = (text: string) => textW(text, CHART.titleSize);
const pill = (text: string) => textW(`${text} ×`, NUM) + 2 * (CHART.pillPad + CHART.pillBorder);
/** 旧数据标记：圆点 6、空 4、左右各 6、边框各 1。 */
const staleMark = (text: string) => textW(text, NUM) + 6 + 4 + 2 * 6 + 2;

const I18NS = [
  ["中文", ZH],
  ["英文", EN],
] as const;

describe("最窄栏的标题行", () => {
  test("卡片里最窄 219，跟需求行同口径；标题字号、标题行的空就是样式表里的", () => {
    assert.equal(BODY_MIN, 219);
    assert.equal(cardInnerW(PROJECT_ROW.minW - PROJECT_ROW.columnBorder), BODY_MIN);
    assert.equal(styles.groups.padding, PROJECT_ROW.groupsPad);
    assert.equal(styles.cardPadded.padding, PROJECT_ROW.rowPad);
    assert.equal(CHART.titleSize, 14);
    assert.equal(styles.blockTitle.fontSize, CHART.titleSize);
    assert.equal(styles.cardHeadRow.columnGap, CHART.titleGap);
    assert.equal(styles.cardHeadRow.rowGap, CHART.titleRowGap);
  });

  for (const [name, i18n] of I18NS) {
    const date = day(i18n, "2026-11-29");
    const stale = i18n.t("projectdata.stale.at", { time: "11-29 10:32" });

    test(`${name}：每块标题、胶囊、旧数据标记单独一行都放得下（整块换行后不会再被压断）`, () => {
      for (const key of ["loc", "tests", "merges", "deploys", "health", "reminders"] as const) {
        const w = title(i18n.t(`projectdata.${key}.title`));
        assert.ok(w <= BODY_MIN, `${key} 标题 ${w}`);
      }
      assert.ok(pill(date) <= BODY_MIN);
      assert.ok(staleMark(stale) <= BODY_MIN);
    });

    test(`${name}：每天合并标题加当天旧数据标记一行排得下`, () => {
      const t = title(i18n.t("projectdata.merges.title"));
      const today = staleMark(i18n.t("projectdata.stale.at", { time: "10:32" }));
      assert.ok(row(t, today) <= BODY_MIN, `${row(t, today)}`);
    });
  }

  test("中文：代码量和测试时长标题加胶囊一行排得下", () => {
    const date = day(ZH, "2026-11-29");
    for (const key of ["loc", "tests"] as const) {
      const w = row(title(ZH.t(`projectdata.${key}.title`)), pill(date));
      assert.ok(w <= BODY_MIN, `${key} ${w}`);
    }
  });

  test("英文测试时长标题长：加胶囊放不下就整块换行（不是压断标题）", () => {
    const w = row(title(EN.t("projectdata.tests.title")), pill(day(EN, "2026-11-29")));
    assert.ok(w > BODY_MIN, `${w}`);
  });
});

describe("代码健康组那行", () => {
  test("内置默认组（中英文名或空着）按界面语言出组名，自定义的原样", () => {
    const cases = [
      ["arch", "Architecture", "架构健康", "Architecture"],
      ["arch", "架构健康", "架构健康", "Architecture"],
      ["test", "", "测试健康", "Test health"],
      ["test", "测试健康", "测试健康", "Test health"],
      ["test", "Slow tests", "Slow tests", "Slow tests"],
      ["perf", "", "perf", "perf"],
    ] as const;
    for (const [group, title, zh, en] of cases) {
      assert.deepEqual([healthGroupTitle(ZH, { name: group, title }), healthGroupTitle(EN, { name: group, title })], [zh, en], `${group} ${title}`);
    }
    assert.deepEqual([ZH.t("projectdata.health.passed"), EN.t("projectdata.health.passed")], ["通过", "Passed"]);
  });
  for (const [name, i18n] of I18NS) {
    test(`${name}：最窄栏里状态圈加组名、状态（通过或没量到几项）、右边（比较日期加补测或补测中）换行后各自一行放得下`, () => {
      const button = Math.max(textW(i18n.t("health.measure.action"), 13), textW(i18n.t("health.measure.busy"), 13)) + 2 * 12;
      const compared = Math.max(44, textW(i18n.t("projectdata.health.compared", { date: day(i18n, "2026-12-01") }), NUM));
      const group = Math.max(...["arch", "test"].map((g) => textW(healthGroupTitle(i18n, { name: g, title: "" }), 15)));
      const status = Math.max(...[i18n.t("projectdata.health.passed"), i18n.t("projectdata.health.unmeasured", { count: 2 })].map((w) => textW(`${w} ›`, 13)));
      const units = [18 + 8 + group, status, compared + 8 + button];
      assert.ok(Math.max(...units) <= BODY_MIN, `${units}`);
    });
  }
});

describe("每天合并柱下的日期", () => {
  const week = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
  /** 最窄栏一根柱占的宽。 */
  const col = (BODY_MIN - 6 * CHART.barGap.narrow) / 7;
  const w = (text: string) => textW(text, CHART.barDateNarrow);

  test("窄栏：同月的只写几号，头一天和换月那天写全；宽栏都写全", () => {
    assert.deepEqual(barDays(ZH, week, true), ["11-25", "26", "27", "28", "29", "30", "12-01"]);
    assert.deepEqual(barDays(EN, week, true), ["Nov 25", "26", "27", "28", "29", "30", "Dec 1"]);
    assert.deepEqual(barDays(ZH, week, false), week.map((d) => day(ZH, d)));
  });

  for (const [name, i18n] of I18NS) {
    test(`${name}：最窄栏写全的日期放进定宽那格，溢出去的一半跟旁边的几号不相撞`, () => {
      const labels = barDays(i18n, week, true);
      for (const [i, label] of labels.entries()) {
        assert.ok(w(label) <= CHART.barDateW, `${label} ${w(label)}`);
        const next = labels[i + 1];
        if (next !== undefined) assert.ok(w(label) / 2 + w(next) / 2 + 4 <= col, `${label} ${next} 挤在 ${col}`);
      }
    });
  }
});

describe("右端标签", () => {
  /** 标签行：左空 8、色条 8、两个空 4。 */
  const room = (labelW: number) => labelW - 8 - 8 - 2 * 4;
  test("测试时长放得下「paseo-plugin 25s」这样的长套名，中文秒数也放得下", () => {
    assert.ok(textW("paseo-plugin", NUM) + textW(seconds(EN, 25), NUM) <= room(CHART.labelW.tests));
    assert.ok(textW("paseo-plugin", NUM) + textW(seconds(ZH, 25), NUM) <= room(CHART.labelW.tests) + 12);
  });
  test("代码量照旧放得下「测试 7186 万」", () => {
    assert.ok(textW("测试", NUM) + textW("7186 万", NUM) <= room(CHART.labelW.loc));
  });
});

describe("「复盘」按钮旁那一句", () => {
  test("今天、昨天写字（昨天按日历算：跨月、跨年、闰年二月都对），更早的写月日，跨年带年，从没复盘过写尚未复盘", () => {
    const today = "2026-12-01";
    assert.equal(reviewSentence(ZH, "2026-12-01", today), "最近复盘 今天");
    assert.equal(reviewSentence(ZH, "2026-11-30", today), "最近复盘 昨天");
    assert.equal(reviewSentence(ZH, "2026-11-28", today), "最近复盘 11-28");
    assert.equal(reviewSentence(ZH, "2025-11-28", today), "最近复盘 2025-11-28");
    assert.equal(reviewSentence(ZH, null, today), "尚未复盘");
    assert.equal(reviewSentence(EN, "2026-12-01", today), "Reviewed today");
    assert.equal(reviewSentence(EN, "2026-11-30", today), "Reviewed yesterday");
    assert.equal(reviewSentence(EN, "2026-11-28", today), "Reviewed Nov 28");
    assert.equal(reviewSentence(EN, "2025-11-28", today), "Reviewed Nov 28, 2025");
    assert.equal(reviewSentence(EN, null, today), "Not reviewed yet");
    assert.equal(reviewSentence(ZH, "2025-12-31", "2026-01-01"), "最近复盘 昨天");
    assert.equal(reviewSentence(ZH, "2028-02-29", "2028-03-01"), "最近复盘 昨天");
    assert.equal(reviewSentence(ZH, "2028-02-28", "2028-03-01"), "最近复盘 02-28");
  });

  /** 顶上那一行在 styles.groups 里，比卡片里宽出卡片的边框和内边。 */
  const BAR_MIN = BODY_MIN + 2 * (PROJECT_ROW.cardBorder + PROJECT_ROW.rowPad);
  const sentence = (i18n: typeof ZH, date: string | null) => textW(reviewSentence(i18n, date, "2026-12-01"), 13);
  for (const [name, i18n] of I18NS) {
    test(`${name}：同一年的几种写法加按钮在最窄栏一行排得下；跨年的放不下就整块换行，单独一行放得下`, () => {
      const button = textW(i18n.t("common.action.review"), 13) + 2 * 12;
      const busy = textW(i18n.t("common.busy.review"), 13) + 2 * 6 + 2;
      for (const date of ["2026-12-01", "2026-11-30", "2026-11-28", null]) {
        const w = sentence(i18n, date) + 12 + Math.max(button, busy);
        assert.ok(w <= BAR_MIN, `${date} ${w}`);
      }
      assert.ok(sentence(i18n, "2025-11-28") <= BAR_MIN);
    });
  }
});

describe("源码里的排法", () => {
  const src = readFileSync(new URL("../client/projectdata.tsx", import.meta.url), "utf8");
  const fn = (name: string) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `找不到 ${name}`);
    const next = src.indexOf("\nfunction ", start + 1);
    const nextConst = src.indexOf("\nconst ", start + 1);
    const ends = [next, nextConst].filter((i) => i > 0);
    return src.slice(start, ends.length ? Math.min(...ends) : undefined);
  };

  test("每块是一张中性内容卡片，标题行用 CardHead：整块换行，标题一行不收缩，右侧靠 marginLeft auto 靠右", () => {
    const block = fn("Block");
    assert.match(block, /<Card styles=\{styles\} padded style=\{\{ gap: 10 \}\}>/);
    assert.doesNotMatch(block, /tone=|quiet/);
    assert.match(block, /<CardHead styles=\{styles\} title=\{title\} right=\{right\}>/);
    assert.equal(styles.cardHeadRow.flexWrap, "wrap");
    const card = readFileSync(new URL("../client/card.tsx", import.meta.url), "utf8");
    const head = card.slice(card.indexOf("export function CardHead("));
    assert.match(head, /numberOfLines=\{1\} style=\{\[styles\.blockTitle, \{ flexShrink: 0 \}\]\}/);
    assert.match(head, /marginLeft: "auto", flexShrink: 0/);
    assert.doesNotMatch(head, /\{ flex: 1 \}/);
    assert.match(fn("StaleMark"), /flexShrink: 0/);
  });

  test("外边距跟需求页一样（styles.groups），窄不窄按卡片里的宽算、取数中也量；刷新失败的提示在卡片外最上面", () => {
    const body = fn("ProjectDataBody");
    assert.match(body, /const measure = \(e: LayoutChangeEvent\) => setWidth\(cardInnerW\(e\.nativeEvent\.layout\.width\)\);/);
    // 取数中那支也带：网页端只在挂载时按有没有 onLayout 决定量不量，两支是同一个节点
    assert.deepEqual(body.match(/<View style=\{styles\.groups\}[^>]*>/g), Array(2).fill("<View style={styles.groups} onLayout={measure}>"));
    assert.doesNotMatch(body, /styles\.body/);
    const groups = body.indexOf("<View style={styles.groups}");
    const warn = body.indexOf('projectdata.load.stale');
    assert.ok(groups < warn && warn < body.indexOf("<LocBlock"));
  });

  test("复盘：顶上一行，在刷新失败的提示和第一块之前；取数时也在；按钮走派会话的 ActionButton", () => {
    const body = fn("ProjectDataBody");
    const bar = body.lastIndexOf("<ReviewBar");
    assert.ok(bar > body.indexOf("<View style={styles.groups}"));
    assert.ok(bar < body.indexOf("projectdata.load.stale") && bar < body.indexOf("<LocBlock"));
    // 还没取到数时（转圈、取失败）按钮也在
    const loading = body.slice(0, body.indexOf("<LocBlock"));
    assert.equal(loading.match(/<ReviewBar /g)?.length, 2);
    const review = fn("ReviewBar");
    assert.match(review, /<ActionButton action=\{\{ id: "review" \}\} project=\{project\}/);
    // 只陈述日期：不变色、不催
    assert.match(review, /styles\.muted/);
    assert.doesNotMatch(review, /warn|orange|red/);
  });

  test("每天合并只按步骤合并缩放，全零时不留柱高", () => {
    const merges = fn("MergesBlock");
    assert.doesNotMatch(merges, /useState|total_merges|accessibilityRole="radiogroup"|right=/);
    assert.doesNotMatch(fn("ProjectDataBody"), /<MergesBlock\s+key=/);
    assert.match(merges, /const max = Math\.max\(\.\.\.days\.map\(\(d\) => d\.step_merges\)\)/);
    assert.match(merges, /const barH = max > 0 \? MERGE_H : 0/);
    assert.match(merges, /Math\.max\(\(c \/ max\) \* barH, 3\)/);
    assert.deepEqual(projectDataMessages.en.merges, { title: "Daily merges" });
    assert.deepEqual(projectDataMessages.zh.merges, { title: "每天合并" });
  });

  test("测试时长：紧跟代码量；没配或关着整块不画；没数按 status 给轻提示", () => {
    assert.ok(src.indexOf("<TestDurationBlock") > src.indexOf("<LocBlock"));
    assert.ok(src.indexOf("<TestDurationBlock") < src.indexOf("<MergesBlock"));
    const tests = fn("TestDurationBlock");
    assert.match(tests, /if \(!duration\) return null;/);
    assert.match(tests, /<Quiet>\{i18n\.t\(`projectdata\.tests\.\$\{duration\.status\}`\)\}<\/Quiet>/);
    assert.match(tests, /withTotal/);
  });

  test("两张折线图共用 TrendChartBlock，左边不留刻度列，最高最低写在图里角上；交点圆点画在线那层外面", () => {
    assert.match(fn("LocBlock"), /<TrendChartBlock/);
    assert.match(fn("TestDurationBlock"), /<TrendChartBlock/);
    const chart = fn("TrendChartBlock");
    assert.match(chart, /<TrendLines /);
    assert.match(chart, /PICK_DOT/);
    // 交点圆点的描边跟卡片底色一样
    assert.match(chart, /borderColor: theme\.colors\.surface1/);
    assert.doesNotMatch(chart, /surface0/);
    assert.doesNotMatch(src, /const TrendLines = memo[\s\S]*PICK_DOT/);
    // 左边不留刻度列，图和起止日期跟标题齐平；线左右内收 INSET，画线、竖线、交点、点图换算同一个口径
    assert.doesNotMatch(src, /axisW|AXIS_W|AXIS_GAP|`axis:|xAt\([^)]*chartW\)/);
    assert.match(chart, /const chartW = Math\.max\(0, width - \(narrow \? 0 : tailW\)\);[\s\S]*<View style=\{\{ marginTop: 6 \}\}>\s*<Ends /);
    assert.match(src, /const INSET = PICK_DOT \/ 2;[\s\S]*dayAt\(pageX - left, n, chartW, INSET\)[\s\S]*xAt\(i, n, width, INSET\)/);
    // 最高最低垫卡片底色写在图里角上：压在线和竖线上、交点圆点下，不挡点图
    const max = chart.indexOf("<Bound text={axis(range.max)} at={{ top: 3 }} />");
    assert.ok(chart.indexOf("<TrendLines ") < max && max < chart.indexOf("? <Bound text={axis(range.min)} at={{ bottom: 3 }} />"));
    assert.ok(chart.indexOf("at={{ bottom: 3 }}") < chart.indexOf("- PICK_DOT / 2"));
    assert.match(fn("Bound"), /pointerEvents="none"[\s\S]*backgroundColor: theme\.colors\.surface1/);
  });

  test("代码健康组那行能整块换行，比较日期和「补测」靠右；按钮在可点的行里不让点到行上", () => {
    const rows = fn("HealthGroupRows");
    assert.match(rows, /flexWrap: "wrap"/);
    assert.match(rows, /marginLeft: "auto", flexShrink: 0[\s\S]*<MeasureButton /);
    assert.doesNotMatch(rows, /\{ flex: 1 \}/);
    const health = readFileSync(new URL("../client/health.tsx", import.meta.url), "utf8");
    assert.match(health.slice(health.indexOf("export function MeasureButton(")), /event\.stopPropagation\(\);\s*measure\.start\(\);/);
  });

  test("测试时长的轻提示两种都有词", () => {
    for (const i18n of [ZH, EN]) {
      for (const status of ["empty", "uncalibrated"] as const) {
        assert.notEqual(i18n.t(`projectdata.tests.${status}`), `projectdata.tests.${status}`);
      }
    }
  });
});
