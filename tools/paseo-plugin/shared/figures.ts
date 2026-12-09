// 项目数据页上的图怎么量：找最高最低、算画在哪、测试套怎么分线和配色，不另算统计口径（数都是 pg project-data 给的）。
// 数、秒数和起止日期的写法按界面语言出，在 client/texts.ts（lines、seconds、span）。
// 折线图的数可以是 null（某套测试第一次测之前）：不起线、不补 0，只连相邻两个都有数的点。
import type { TestDuration } from "./board";

export const LOC_KEYS = ["code", "test", "doc"] as const;
export type LocKey = (typeof LOC_KEYS)[number];

/** 折线图（代码量、测试时长）和每天合并的排版尺寸；布局单测（tests/projectdata-layout.test.mts）拿它们算宽。 */
export const CHART = {
  /** 项目数据卡片里能用的宽（client/style.ts 的 cardInnerW）比这窄就换窄栏排法：图例挪到图上面、柱子和日期挤紧、上线记录两行。 */
  narrowW: 380,
  /** 卡片标题的字号（styles.blockTitle）、标题行里各样东西之间的空、换行后两行之间的空（styles.cardHeadRow）。 */
  titleSize: 14,
  titleGap: 8,
  titleRowGap: 6,
  /** 右端写名字和数的宽：代码量「测试 7186 万」放得下，测试时长「paseo-plugin 25s」放得下。 */
  labelW: { loc: 104, tests: 124 },
  /** 每天合并七根柱之间的空；窄栏柱下日期的字号和写全的日期占的宽（比一格宽，溢到旁边只写几号那格的空白里）。 */
  barGap: { wide: 6, narrow: 2 },
  barDateNarrow: 10,
  barDateW: 40,
  /** 选中日的胶囊：左右留白、边框。 */
  pillPad: 8,
  pillBorder: 1,
} as const;

/**
 * 多条折线的数据色板（按深浅色各一套，过了色盲区分的校验）：插件配色只用主题色，这里是两处例外之一（docs/adr/0024），
 * Paseo 的 11 个主题色里只有一个主色、三个状态色，画不开最多 5 条线，也不该拿状态色画数据。
 * 测试时长按套序号固定给、不循环（SUITE_COLORS）；代码量三条线取其中三个（LOC_COLORS）。
 */
export const SUITE_COLORS = {
  light: ["#2a78d6", "#1baf7a", "#eda100", "#e87ba4", "#6250d6"],
  dark: ["#3987e5", "#199e70", "#c98500", "#d55181", "#9085e9"],
} as const;

/** 代码量三条线（代码、测试、文档）的颜色：同一份数据色板的第 0、1、4 个。 */
export const LOC_COLORS = {
  light: { code: SUITE_COLORS.light[0], test: SUITE_COLORS.light[1], doc: SUITE_COLORS.light[4] },
  dark: { code: SUITE_COLORS.dark[0], test: SUITE_COLORS.dark[1], doc: SUITE_COLORS.dark[4] },
} as const;

/** 一条折线：key 认它，name 是图例和右端标签写的名字，color 为 null 是并起来的「其他」（画灰色）。 */
export type Series = { key: string; name: string; color: string | null; values: (number | null)[] };

/** 几条线一起的最高、最低（纵轴就画这么高），null 不算。一个数都没有给 null。 */
export function extent(series: (number | null)[][]): { max: number; min: number } | null {
  let max = -Infinity;
  let min = Infinity;
  for (const values of series) {
    for (const v of values) {
      if (v === null) continue;
      max = Math.max(max, v);
      min = Math.min(min, v);
    }
  }
  return max === -Infinity ? null : { max, min };
}

/**
 * 第 i 天画在横向哪里：左右各内收 pad（线尾的点、选中日的圆点画在头尾也不出图），头一天在 pad、最后一天在 width - pad；
 * 只有一天放最右（width - pad）。
 */
export function xAt(i: number, n: number, width: number, pad = 0): number {
  const span = Math.max(0, width - 2 * pad);
  return pad + (n <= 1 ? span : (i / (n - 1)) * span);
}

/** 点在图上的横坐标落到最近的那一天，跟 xAt 同一个内收 pad：点到内收的那条边上也落头一天、最后一天。 */
export function dayAt(x: number, n: number, width: number, pad = 0): number {
  const span = width - 2 * pad;
  if (n <= 1 || span <= 0) return Math.max(0, n - 1);
  return Math.max(0, Math.min(n - 1, Math.round(((x - pad) / span) * (n - 1))));
}

/** 数值画在纵向哪里（往下是正）：最高贴顶、最低贴底，上下各留 pad 让线不被切掉；一样高就画在中间。 */
export function yAt(value: number, range: { max: number; min: number }, height: number, pad = 2): number {
  if (range.max === range.min) return height / 2;
  return pad + (1 - (value - range.min) / (range.max - range.min)) * (height - 2 * pad);
}

/**
 * 一条线要画的点，按连着有数的几段分开：段内中间那天跟前后两天在一条直线上（等距、等差，比如几天没变）就不用画，
 * 画出来一模一样，但几千天的线能省下大半的细条。每段头尾总留着；null 那几天不在任何一段里，段和段之间不连。
 */
export function corners(values: (number | null)[]): number[][] {
  const runs: number[][] = [];
  let run: number[] | null = null;
  values.forEach((v, i) => {
    if (v === null) {
      run = null;
      return;
    }
    const prev = values[i - 1];
    const next = values[i + 1];
    if (!run) runs.push((run = [i]));
    else if (next === null || next === undefined || v - prev! !== next - v) run.push(i);
  });
  return runs;
}

/** 最后一个有数的那天；一个数都没有给 null。线尾的圆点画在这里。 */
export function lastIndex(values: (number | null)[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
  return null;
}

/** 当天几条线有数的相加（测试时长的项目合计）；都没数给 null。 */
export function total(values: (number | null)[]): number | null {
  let sum: number | null = null;
  for (const v of values) if (v !== null) sum = (sum ?? 0) + v;
  return sum === null ? null : Math.round(sum * 10) / 10;
}

/** 连两点的那根细条：放在两点中间，宽是两点距离加线粗（两头圆角盖住拐角的缝），转 angle 弧度。 */
export function segment(x1: number, y1: number, x2: number, y2: number, thick: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.sqrt(dx * dx + dy * dy) + thick;
  return {
    left: (x1 + x2) / 2 - length / 2,
    top: (y1 + y2) / 2 - thick / 2,
    width: length,
    angle: Math.atan2(dy, dx),
  };
}

/**
 * 右端的名字和数：照各自线尾的高度放，挨得太近就往上下推开，至少隔 gap，不出图的上下边。
 * 进来几个出去几个，顺序跟进来的一样。
 */
export function spread(ys: number[], gap: number, height: number): number[] {
  if (!ys.length) return [];
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  const placed = order.map((o) => o.y);
  for (let k = 1; k < placed.length; k++) placed[k] = Math.max(placed[k]!, placed[k - 1]! + gap);
  // 推出了下边就整体往上挪，再从上往下摆一遍
  const overflow = placed[placed.length - 1]! - height;
  if (overflow > 0) {
    placed[placed.length - 1] = height;
    for (let k = placed.length - 2; k >= 0; k--) placed[k] = Math.min(placed[k]!, placed[k + 1]! - gap);
  }
  const out = new Array<number>(ys.length);
  order.forEach((o, k) => (out[o.i] = placed[k]!));
  return out;
}

/**
 * 测试时长的几条线：一套一条，颜色按序号给（SUITE_COLORS）；超过 5 套的并成一条「其他」（各套有数的相加，color 为 null）。
 * 名字：只有一个仓库写套名，几个仓库写「仓库/套名」。other 是「其他」那条的名字（按界面语言给）。
 */
export function suiteSeries(duration: Pick<TestDuration, "suites" | "days">, dark: boolean, other: string): Series[] {
  const colors = dark ? SUITE_COLORS.dark : SUITE_COLORS.light;
  const multiRepo = new Set(duration.suites.map((s) => s.repo)).size > 1;
  const kept = duration.suites.slice(0, colors.length);
  const series: Series[] = kept.map((suite, i) => ({
    key: `${suite.repo}/${suite.name}`,
    name: multiRepo ? `${suite.repo}/${suite.name}` : suite.name,
    color: colors[i]!,
    values: duration.days.map((d) => d.seconds[i] ?? null),
  }));
  if (duration.suites.length > colors.length) {
    series.push({
      key: "other",
      name: other,
      color: null,
      values: duration.days.map((d) => total(d.seconds.slice(colors.length))),
    });
  }
  return series;
}
