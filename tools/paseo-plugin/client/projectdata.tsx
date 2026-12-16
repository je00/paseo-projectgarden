// 项目数据：顶上一行「最近复盘 11-28」和「复盘」按钮（派复盘会话，走确认框；只陈述日期，不变色、不催），
// 下面一个项目的七块，从上到下：代码量、测试时长、每天合并、部署记录、发布记录、代码健康、对账提醒（按 reminder_details 一类一句，client/reminders.ts）。
// 不部署的项目没有部署记录；发布记录常驻（标题行右边「配发布方式」），不发布的项目只写一句、不列记录（client/delivery-records.ts）；
// 测试健康没配或关着（test_duration 是 null）没有测试时长。
// 测试健康一个仓库都没配过的项目，对账提醒里提示一次（client/health.tsx）；提醒红了的指标后面带它的候选步。
// 图只用 View 拼：代码量、测试时长共用一个折线图（TrendChartBlock），相邻两个拐点之间一根转了角度的细 View；每天合并一天一根柱，柱顶写数。
// 数旧了（shared/fresh.ts）在那一块的标题后面标「停在 几点」，新的不占地方。
// 窄栏里标题、旧数据标记和胶囊放不下一行就整块换行。尺寸在 shared/figures.ts 的 CHART。
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type GestureResponderEvent,
  type LayoutChangeEvent,
  Pressable,
  Text,
  View,
} from "react-native";
import { type HealthGroup, type LocDay, type ProjectData, type HealthWarning, stepRowsOf, type TestDuration } from "../shared/board";
import {
  CHART,
  corners,
  dayAt,
  extent,
  lastIndex,
  LOC_COLORS,
  LOC_KEYS,
  type LocKey,
  segment,
  type Series,
  spread,
  suiteSeries,
  total,
  xAt,
  yAt,
} from "../shared/figures";
import { freshness, type Stale } from "../shared/fresh";
import { Card, CardHead } from "./card";
import { useProjectData } from "./data";
import { CandidateLink, HealthHintRow, MeasureButton, MeasureError, useHealthHint, useMeasure } from "./health";
import { useOpen } from "./memory";
import { ActionButton, overviewOf, projectName, useBoardContext } from "./parts";
import { cardInnerW, isDarkTheme } from "./style";
import { onSolid } from "./theme";
import { useI18n } from "./i18n";
import { clock, dateAt, day, stoppedAt, unbroken } from "./i18n/format";
import { problemText } from "./problem";
import { reminderSentence } from "./reminders";
import { bareSeconds, barDays, healthGroupTitle, lines, reviewSentence, seconds, span } from "./texts";
import { plain } from "./words";
import { deliveryRecords, type ReleaseRecord, releasePlace } from "./delivery-records";


const TREND_H = 130;
/** 右端标签离图的空。 */
const TAIL_GAP = 8;
/** 右端两行字至少隔这么高。 */
const END_GAP = 16;
/** 线粗、线尾的点、选中那天交点上的圆点（带一圈底色描边）。 */
const THICK = 2;
const DOT = 6;
const PICK_DOT = 10;
const PICK_RING = 2;
/** 线在图里左右各内收这么多：头尾两天的线尾点、选中日的圆点不出图；顶底两条线和起止日期照旧撑满。 */
const INSET = PICK_DOT / 2;
const MERGE_H = 72;
const DEPLOYS_SHOWN = 3;
const RELEASES_SHOWN = 3;
const REMINDERS_SHOWN = 4;

export function ProjectDataBody({ project }: { project: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [width, setWidth] = useState(0);
  const narrow = width > 0 && width < CHART.narrowW;
  // 两支的外层是同一个节点：网页端只在挂载时按有没有 onLayout 决定量不量，取数中那支不带就一直不量、按宽栏排
  const measure = (e: LayoutChangeEvent) => setWidth(cardInnerW(e.nativeEvent.layout.width));
  const query = useProjectData(project);
  const result = query.data;
  const data = result?.data;
  const fresh = data && result?.at ? freshness(data, result.at) : null;
  const git = fresh?.git ?? null;
  const health = fresh?.health ?? null;
  const error = result?.error ? problemText(i18n, result.error) : query.error ? query.error.message : null;
  if (!data) {
    // 还没取到数：按钮照样能点，那一句等数来了再写
    return (
      <View style={styles.groups} onLayout={measure}>
        <ReviewBar project={project} date={undefined} />
        {error && !query.isFetching ? <Text style={styles.warn}>{i18n.t("projectdata.load.failed", { error })}</Text> : <Loading />}
      </View>
    );
  }
  const records = deliveryRecords(data);
  // 用项目 key 清除切项目之前选中的日期
  return (
    // 外边距跟「需求」那一页一样（styles.groups），切过来卡片左右缘不动；窄不窄按卡片里能用的宽算
    <View style={styles.groups} onLayout={measure}>
      <ReviewBar project={project} date={data.last_review_date} />
      {error ? <Text style={styles.warn}>{i18n.t("projectdata.load.stale", { error })}</Text> : null}
      <LocBlock key={`loc:${project}`} loc={data.loc} stale={git} narrow={narrow} />
      <TestDurationBlock key={`tests:${project}`} duration={data.test_duration} stale={health} narrow={narrow} />
      <MergesBlock days={data.days} stale={git} narrow={narrow} />
      {records.deploys ? <DeploysBlock project={project} deploys={data.deploys} stale={git} narrow={narrow} /> : null}
      <ReleasesBlock project={project} releases={records.releases} stale={git} narrow={narrow} />
      <HealthBlock project={project} health={data.health} stale={health} narrow={narrow} />
      <RemindersBlock key={project} project={project} details={data.reminder_details} testHealth={data.test_health} />
    </View>
  );
}

/**
 * 顶上一行：左边一句最近复盘的日子（date 是 undefined 时还没取到数，先空着），右边「复盘」按钮。按钮跟别处派会话的
 * 一样（ActionButton）。点了走确认框派规划会话做复盘。项目已有规划会话在跑时，点了去看它。
 */
function ReviewBar({ project, date }: { project: string; date: string | null | undefined }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  return (
    <View style={[styles.row, { flexWrap: "wrap", justifyContent: "space-between", columnGap: 12, rowGap: 6 }]}>
      <Text style={styles.muted}>{date === undefined ? "" : reviewSentence(i18n, date, dateAt(i18n, Date.now()))}</Text>
      <ActionButton action={{ id: "review" }} project={project} where={projectName(data, project)} />
    </View>
  );
}

/** 没缓存的项目第一次要一分多钟：过了几秒开始数秒，看得出在取、没卡住。 */
function Loading() {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text style={styles.muted}>
      {elapsed >= 3 ? i18n.t("projectdata.load.loadingFor", { count: elapsed }) : i18n.t("projectdata.load.loading")}
    </Text>
  );
}

/**
 * 一块：一张中性卡片，标题行（CardHead）容纳标题、计数、旧数据标记和日期胶囊。下面的内容靠留白隔开。
 * 有没有数、有没有提醒都是同一种卡片。
 */
function Block({
  title,
  count,
  stale,
  right,
  children,
}: {
  title: string;
  count?: number;
  stale?: Stale | null;
  right?: ReactNode;
  children: ReactNode;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <Card styles={styles} padded style={{ gap: 10 }}>
      <CardHead styles={styles} title={title} right={right}>
        {count ? (
          <View style={[styles.badge, { flexShrink: 0 }]} accessibilityLabel={i18n.t("projectdata.block.count", { title, count })}>
            <Text style={styles.badgeText}>{count}</Text>
          </View>
        ) : null}
        {stale ? <StaleMark title={title} stale={stale} /> : null}
      </CardHead>
      {children}
    </Card>
  );
}

/** 这一块的数旧了：警告色淡底细边一小格「停在 10:32」（不是今天的带日期），从没取到写「没取到」。 */
function StaleMark({ title, stale }: { title: string; stale: Stale }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const text =
    stale.since === null ? i18n.t("projectdata.stale.never") : i18n.t("projectdata.stale.at", { time: stoppedAt(i18n, stale.since) });
  return (
    <View
      accessibilityLabel={
        stale.since === null
          ? i18n.t("projectdata.stale.a11yNever", { title })
          : i18n.t("projectdata.stale.a11yAt", { title, time: clock(i18n, stale.since) })
      }
      style={[styles.row, { flexShrink: 0, gap: 4, paddingVertical: 1, paddingHorizontal: 6, borderRadius: 4, borderWidth: 1, borderColor: styles.p.warningBorder, backgroundColor: styles.p.warningTint }]}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: styles.p.warning }} />
      <Text numberOfLines={1} style={[styles.num, { color: styles.p.warningText, fontWeight: "600" }]}>{text}</Text>
    </View>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  const { styles } = useBoardContext();
  return <Text style={styles.muted}>{children}</Text>;
}

/** 图下面的起止日期。 */
function Ends({ first, last, width }: { first: string; last: string; width?: number }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [a, b] = span(i18n, first, last);
  // 只有一天时那个点画在最右，日期也写在右边
  return (
    <View style={[styles.row, { width, justifyContent: a === b ? "flex-end" : "space-between" }]}>
      <Text style={styles.num}>{a}</Text>
      {a !== b ? <Text style={styles.num}>{b}</Text> : null}
    </View>
  );
}

// ---------- 代码量、测试时长 ----------

/** 代码量：代码、测试、文档三条线。 */
function LocBlock({ loc, stale, narrow }: { loc: LocDay[]; stale: Stale | null; narrow: boolean }) {
  const i18n = useI18n();
  const { theme } = useBoardContext();
  const colors: Record<LocKey, string> = isDarkTheme(theme) ? LOC_COLORS.dark : LOC_COLORS.light;
  const series = useMemo(
    () => LOC_KEYS.map((key): Series => ({ key, name: i18n.t(`projectdata.loc.series.${key}`), color: colors[key], values: loc.map((d) => d[key]) })),
    [loc, colors, i18n],
  );
  const dates = useMemo(() => loc.map((d) => d.date), [loc]);
  return (
    <TrendChartBlock
      title={i18n.t("projectdata.loc.title")}
      empty={i18n.t("projectdata.loc.empty")}
      chartLabel={i18n.t("projectdata.loc.chart")}
      stale={stale}
      narrow={narrow}
      dates={dates}
      series={series}
      format={(n) => lines(i18n, n)}
      labelW={CHART.labelW.loc}
    />
  );
}

/**
 * 测试时长：一套测试一条线（几个仓库时名字带仓库），图例和读数带项目合计；不画预算线。
 * 测试健康没配或关着（null）整块不画；开着还没数按 status 给一句轻提示。
 */
function TestDurationBlock({ duration, stale, narrow }: { duration: TestDuration | null; stale: Stale | null; narrow: boolean }) {
  const i18n = useI18n();
  const { theme } = useBoardContext();
  const dark = isDarkTheme(theme);
  const series = useMemo(() => (duration ? suiteSeries(duration, dark, i18n.t("projectdata.tests.other")) : []), [duration, dark, i18n]);
  const dates = useMemo(() => duration?.days.map((d) => d.date) ?? [], [duration]);
  if (!duration) return null;
  const title = i18n.t("projectdata.tests.title");
  if (duration.status !== "ok") {
    return (
      <Block title={title} stale={stale}>
        <Quiet>{i18n.t(`projectdata.tests.${duration.status}`)}</Quiet>
      </Block>
    );
  }
  return (
    <TrendChartBlock
      title={title}
      empty={i18n.t("projectdata.tests.empty")}
      chartLabel={i18n.t("projectdata.tests.chart")}
      stale={stale}
      narrow={narrow}
      dates={dates}
      series={series}
      format={(n) => seconds(i18n, n)}
      axis={bareSeconds}
      withTotal
      labelW={CHART.labelW.tests}
    />
  );
}

/** 图例和读数里的一项：色条、名字、数整项不收缩，放不下整项换行。合计那项没有色条。 */
type Reading = { key: string; name: string; color: string | null; text: string };

/**
 * 折线图：几条线各画各的，不叠、不填色；最高、最低写在图里左上、左下角（垫卡片底色，线经过时让开数），下面写起止日期。
 * 图左缘跟标题齐平，左边不留刻度列。数是 null 的那几天不起线、不补 0。
 * 宽栏：右端写名字和最新的数；点了某天，标题行下面出一条淡底的读数条。
 * 窄栏：右端放不下，图上面常留一行图例，平时写最新一天的数，点了某天就地换成那天的数（不多一行、不跳高）。
 * 点了某天：标题行右侧只出胶囊（日期加 ×，点了收起），竖线和每条有数的线交点上画圆点。
 */
function TrendChartBlock({
  title,
  empty,
  chartLabel,
  stale,
  narrow,
  dates,
  series,
  format,
  axis = format,
  withTotal = false,
  labelW,
}: {
  title: string;
  empty: string;
  chartLabel: string;
  stale: Stale | null;
  narrow: boolean;
  dates: string[];
  series: Series[];
  format(n: number): string;
  /** 图里左上、左下角最高最低的写法；不给就跟 format 一样。 */
  axis?(n: number): string;
  withTotal?: boolean;
  labelW: number;
}) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState(null as number | null);
  const [measured, setMeasured] = useState({} as Record<string, number>);
  const chartRef = useRef(null as View | null);
  const n = dates.length;
  const range = extent(series.map((s) => s.values));
  if (!n || !range) {
    return (
      <Block title={title} stale={stale}>
        <Quiet>{empty}</Quiet>
      </Block>
    );
  }
  const other = styles.muted.color;
  const colorOf = (s: Series) => s.color ?? other;
  const none = i18n.t("projectdata.trend.none");
  const at = picked !== null && picked < n ? picked : null;
  const readings = (i: number): Reading[] => {
    const out: Reading[] = series.map((s) => {
      const v = s.values[i] ?? null;
      return { key: s.key, name: s.name, color: colorOf(s), text: v === null ? none : format(v) };
    });
    if (withTotal) {
      const sum = total(series.map((s) => s.values[i] ?? null));
      out.push({ key: "total", name: i18n.t("projectdata.tests.total"), color: null, text: sum === null ? none : format(sum) });
    }
    return out;
  };
  // 右端的标签：每条线写在自己线尾的高度，挨得近就推开
  const tails = series.flatMap((s) => {
    const i = lastIndex(s.values);
    return i === null ? [] : [{ s, value: s.values[i]! }];
  });
  // 右端标签按字量出来的宽收紧，剩下的都给图。没量到先用定宽
  const measure = (key: string) => (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    setMeasured((m) => (m[key] === w ? m : { ...m, [key]: w }));
  };
  const fit = (keys: string[], pad: number, fallback: number) => {
    const widths = keys.map((k) => measured[k]);
    return widths.every((w) => w !== undefined) ? pad + Math.max(...(widths as number[])) : fallback;
  };
  const tailKey = (s: Series, value: number) => `tail:${s.name}:${format(value)}`;
  const tailW = narrow ? 0 : Math.min(labelW, fit(tails.map(({ s, value }) => tailKey(s, value)), TAIL_GAP, labelW));
  // 窄栏没有右端标签，图撑满卡片；头尾的点靠 INSET 收在图里
  const chartW = Math.max(0, width - (narrow ? 0 : tailW));
  const ends = spread(
    tails.map((t) => yAt(t.value, range, TREND_H)),
    END_GAP,
    TREND_H,
  );
  return (
    <Block
      title={title}
      stale={stale}
      right={
        at !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t("projectdata.trend.closeDay", { date: day(i18n, dates[at]!) })}
            onPress={() => setPicked(null)}
            style={{
              paddingHorizontal: CHART.pillPad,
              paddingVertical: 1,
              borderRadius: 10,
              borderWidth: CHART.pillBorder,
              borderColor: styles.p.accentBorder,
              backgroundColor: styles.p.accentTint,
            }}
          >
            <Text numberOfLines={1} style={[styles.num, { color: styles.p.accentText, fontWeight: "600" }]}>
              {day(i18n, dates[at]!)} ×
            </Text>
          </Pressable>
        ) : null
      }
    >
      <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
        {width ? (
          <>
            {narrow ? (
              <Readings items={readings(at ?? n - 1)} style={{ marginBottom: 12 }} />
            ) : at !== null ? (
              <Readings
                items={readings(at)}
                style={{ marginBottom: 12, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
              />
            ) : null}
            <View style={{ flexDirection: "row" }}>
              <Pressable
                ref={chartRef}
                accessibilityRole="adjustable"
                accessibilityLabel={chartLabel}
                // locationX 在网页端是相对点到的那一小段的，不可靠：拿点的位置减去图在窗口里的位置
                onPress={(e: GestureResponderEvent) => {
                  const { pageX } = e.nativeEvent;
                  chartRef.current?.measureInWindow((left) => setPicked(dayAt(pageX - left, n, chartW, INSET)));
                }}
                style={{ width: chartW, height: TREND_H }}
              >
                <View pointerEvents="none" style={[guide(styles.rule.backgroundColor), { top: 0, width: chartW }]} />
                <View pointerEvents="none" style={[guide(styles.rule.backgroundColor), { bottom: 0, width: chartW }]} />
                {at !== null ? (
                  <View
                    pointerEvents="none"
                    style={{ position: "absolute", top: 0, bottom: 0, left: xAt(at, n, chartW, INSET) - 0.5, width: 1, backgroundColor: styles.muted.color }}
                  />
                ) : null}
                <TrendLines series={series} n={n} width={chartW} max={range.max} min={range.min} other={other} />
                {/* 最高贴顶、最低贴底，压在线和竖线上面；一样高只写一个 */}
                <Bound text={axis(range.max)} at={{ top: 3 }} />
                {range.min !== range.max ? <Bound text={axis(range.min)} at={{ bottom: 3 }} /> : null}
                {/* 选中那天的交点：在线那层外面画，选日子不重画线；没数的线不画 */}
                {at !== null
                  ? series.map((s) => {
                      const v = s.values[at] ?? null;
                      if (v === null) return null;
                      return (
                        <View
                          key={s.key}
                          pointerEvents="none"
                          style={{
                            position: "absolute",
                            left: xAt(at, n, chartW, INSET) - PICK_DOT / 2,
                            top: yAt(v, range, TREND_H) - PICK_DOT / 2,
                            width: PICK_DOT,
                            height: PICK_DOT,
                            borderRadius: PICK_DOT / 2,
                            borderWidth: PICK_RING,
                            borderColor: theme.colors.surface1,
                            backgroundColor: colorOf(s),
                          }}
                        />
                      );
                    })
                  : null}
              </Pressable>
              {/* 右端：名字和最新的数，名字长了省略名字，数不截 */}
              {narrow ? null : (
                <View style={{ width: tailW, height: TREND_H }}>
                  {tails.map(({ s, value }, i) => (
                    <View
                      key={s.key}
                      onLayout={measure(tailKey(s, value))}
                      style={[styles.row, { position: "absolute", left: TAIL_GAP, maxWidth: labelW - TAIL_GAP, top: ends[i]! - 8, gap: 4 }]}
                    >
                      <View style={{ width: 8, height: 3, borderRadius: 1.5, backgroundColor: colorOf(s), flexShrink: 0 }} />
                      <Text numberOfLines={1} style={[styles.num, { color: styles.text.color, lineHeight: 16, flexShrink: 1 }]}>
                        {s.name}
                      </Text>
                      <Text numberOfLines={1} style={[styles.num, { color: styles.text.color, lineHeight: 16, flexShrink: 0 }]}>
                        {format(value)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
            <View style={{ marginTop: 6 }}>
              <Ends first={dates[0]!} last={dates[n - 1]!} width={Math.max(chartW, 120)} />
            </View>
          </>
        ) : (
          <View style={{ height: TREND_H + 22 }} />
        )}
      </View>
    </Block>
  );
}

/** 图例、读数条：一项「色条、名字、数」整项不收缩，放不下整项换到下一行。名字和数用正文色，不用线的颜色。 */
function Readings({ items, style }: { items: Reading[]; style?: object }) {
  const { styles } = useBoardContext();
  return (
    <View style={[styles.row, { flexWrap: "wrap", columnGap: 14, rowGap: 4 }, style]}>
      {items.map((item) => (
        <View key={item.key} style={[styles.row, { gap: 4, flexShrink: 0 }]}>
          {item.color ? <View style={{ width: 8, height: 3, borderRadius: 1.5, backgroundColor: item.color }} /> : null}
          <Text numberOfLines={1} style={[styles.num, { color: styles.text.color }, item.color ? null : { fontWeight: "600" }]}>
            {item.name} {item.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** 图里角上的最高或最低：垫一块卡片底色，没线经过时看不出底，有线经过时数不跟线糊在一起；不挡点图。 */
function Bound({ text, at }: { text: string; at: { top: number } | { bottom: number } }) {
  const { styles, theme } = useBoardContext();
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: 0, ...at, paddingHorizontal: 3, paddingVertical: 1, borderRadius: 3, backgroundColor: theme.colors.surface1 }}
    >
      <Text numberOfLines={1} style={styles.num}>
        {text}
      </Text>
    </View>
  );
}

function guide(color: string) {
  return { position: "absolute" as const, left: 0, height: 1, backgroundColor: color };
}

/**
 * 几条线，每两个拐点之间一根转了角度的细 View；几天没变、匀速变的中间那几天不用画（画出来一样）。
 * null 的那几天断开不连；线尾（最后一个有数的那天）一个点，只有一天有数就只有这个点。
 * 几千天也是这一份，数据没变就不重画。
 */
const TrendLines = memo(function TrendLines({
  series,
  n,
  width,
  max,
  min,
  other,
}: {
  series: Series[];
  n: number;
  width: number;
  max: number;
  min: number;
  other: string;
}) {
  const range = { max, min };
  const marks: ReactNode[] = [];
  for (const s of series) {
    const color = s.color ?? other;
    const at = (i: number) => [xAt(i, n, width, INSET), yAt(s.values[i]!, range, TREND_H)] as const;
    corners(s.values).forEach((run, r) => {
      for (let k = 1; k < run.length; k++) {
        const [x1, y1] = at(run[k - 1]!);
        const [x2, y2] = at(run[k]!);
        const seg = segment(x1, y1, x2, y2, THICK);
        marks.push(
          <View
            key={`${s.key}:${r}:${k}`}
            style={{
              position: "absolute",
              left: seg.left,
              top: seg.top,
              width: seg.width,
              height: THICK,
              borderRadius: THICK / 2,
              backgroundColor: color,
              transform: [{ rotate: `${seg.angle}rad` }],
            }}
          />,
        );
      }
    });
    const last = lastIndex(s.values);
    if (last === null) continue;
    const [x, y] = at(last);
    marks.push(
      <View
        key={`${s.key}:end`}
        style={{ position: "absolute", left: x - DOT / 2, top: y - DOT / 2, width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: color }}
      />,
    );
  }
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width, height: TREND_H }}>
      {marks}
    </View>
  );
});

// ---------- 每天合并 ----------

/** 柱高按七天内最多的步骤合并数缩放。窄栏缩小柱距和日期字号。 */
function MergesBlock({ days, stale, narrow }: { days: ProjectData["days"]; stale: Stale | null; narrow: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  if (!days.length) return null;
  const max = Math.max(...days.map((d) => d.step_merges));
  const barH = max > 0 ? MERGE_H : 0;
  const labels = barDays(i18n, days.map((d) => d.date), narrow);
  return (
    <Block title={i18n.t("projectdata.merges.title")} stale={stale}>
      <View style={{ flexDirection: "row", gap: narrow ? CHART.barGap.narrow : CHART.barGap.wide }}>
        {days.map((d, i) => {
          const c = d.step_merges;
          return (
            <View key={d.date} style={{ flex: 1, alignItems: "center", gap: 4 }}>
              <View style={{ height: barH + 18, justifyContent: "flex-end", alignItems: "center", alignSelf: "stretch" }}>
                <Text style={[styles.num, c ? { color: styles.text.color, fontWeight: "600" } : null]}>{c}</Text>
                {barH > 0 ? (
                  <View
                    style={{
                      marginTop: 3,
                      alignSelf: "stretch",
                      marginHorizontal: narrow ? "14%" : "18%",
                      height: c ? Math.max((c / max) * barH, 3) : 2,
                      borderTopLeftRadius: c ? 4 : 0,
                      borderTopRightRadius: c ? 4 : 0,
                      backgroundColor: c ? styles.p.success : styles.p.gray,
                    }}
                  />
                ) : null}
              </View>
              {/* 窄栏写全的日期比一格宽：外面一层定宽居中，溢到旁边只写几号那格的空白里 */}
              <View style={narrow ? { width: CHART.barDateW, alignItems: "center" } : null}>
                <Text numberOfLines={1} style={[styles.num, narrow ? { fontSize: CHART.barDateNarrow } : null]}>
                  {labels[i]}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </Block>
  );
}

// ---------- 部署记录 ----------

function DeploysBlock({
  project,
  deploys,
  stale,
  narrow,
}: {
  project: string;
  deploys: ProjectData["deploys"];
  stale: Stale | null;
  narrow: boolean;
}) {
  const i18n = useI18n();
  const [more, setMore] = useOpen(`data:${project}:deploys`);
  if (!deploys.length) {
    return (
      <Block title={i18n.t("projectdata.deploys.title")} stale={stale}>
        <Quiet>{i18n.t("projectdata.deploys.empty")}</Quiet>
      </Block>
    );
  }
  const shown = more ? deploys : deploys.slice(0, DEPLOYS_SHOWN);
  return (
    <Block title={i18n.t("projectdata.deploys.title")} stale={stale}>
      <View>
        {shown.map((d, i) => (
          <DeployRow key={`${d.ts}:${d.commit}`} deploy={d} first={i === 0} narrow={narrow} />
        ))}
        <More hidden={deploys.length - DEPLOYS_SHOWN} open={more} setOpen={setMore} unit="deploys" />
      </View>
    </Block>
  );
}

/** 一次部署：时间、提交号、说明（先露一行，点开全文）。窄栏排两行：时间和提交号一行，说明另起一行。 */
function DeployRow({ deploy, first, narrow }: { deploy: ProjectData["deploys"][number]; first: boolean; narrow: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useState(false);
  const note = plain(deploy.note);
  if (narrow) {
    return (
      <Pressable
        accessibilityRole={note ? "button" : undefined}
        disabled={!note}
        onPress={() => setOpen(!open)}
        style={{ gap: 4, paddingVertical: 7, borderTopWidth: first ? 0 : 1, borderTopColor: styles.rule.backgroundColor }}
      >
        <View style={[styles.row, { gap: 10 }]}>
          <Text style={[styles.text, { fontVariant: ["tabular-nums"] }, first ? { fontWeight: "600" } : null]}>{unbroken(clock(i18n, deploy.ts))}</Text>
          <View style={styles.chip}>
            <Text style={[styles.chipText, { color: styles.muted.color }]}>{deploy.commit.slice(0, 7)}</Text>
          </View>
        </View>
        {note ? (
          <Text selectable={open} numberOfLines={open ? undefined : 1} style={styles.muted}>
            {note}
          </Text>
        ) : null}
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole={note ? "button" : undefined}
      disabled={!note}
      onPress={() => setOpen(!open)}
      style={[styles.row, { gap: 10, alignItems: "flex-start", paddingVertical: 7, borderTopWidth: first ? 0 : 1, borderTopColor: styles.rule.backgroundColor }]}
    >
      <Text style={[styles.text, { fontVariant: ["tabular-nums"], width: i18n.lang === "zh-CN" ? 88 : 104 }, first ? { fontWeight: "600" } : null]}>{unbroken(clock(i18n, deploy.ts))}</Text>
      <Text style={[styles.chipText, { color: styles.muted.color, marginTop: 2 }]}>{deploy.commit.slice(0, 7)}</Text>
      {note ? (
        <Text selectable={open} numberOfLines={open ? undefined : 1} style={[styles.muted, { flex: 1 }]}>
          {note}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 列表露几条之后的「还有 3 次 ›」；unit 选数的是部署、发布（次）还是提醒（条）。 */
function More({
  hidden,
  open,
  setOpen,
  unit,
}: {
  hidden: number;
  open: boolean;
  setOpen(open: boolean): void;
  unit: "deploys" | "releases" | "reminders";
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  if (hidden <= 0) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ paddingTop: 6 }}>
      <Text style={styles.small}>{open ? i18n.t("projectdata.more.collapse") : i18n.t(`projectdata.more.${unit}`, { count: hidden })}</Text>
    </Pressable>
  );
}

// ---------- 发布记录 ----------

/**
 * 发布记录：标题行右边常驻「配发布方式」（次要描边，派配发布方式会话，开没开发布都在）；项目不发布（releases 是 null）只写一句，
 * 开了的按版本一条：时间、版本号、仓库和目标、头一次盖住几步（点开列步名）。
 */
function ReleasesBlock({
  project,
  releases,
  stale,
  narrow,
}: {
  project: string;
  releases: readonly ReleaseRecord[] | null;
  stale: Stale | null;
  narrow: boolean;
}) {
  const i18n = useI18n();
  const { data } = useBoardContext();
  const [more, setMore] = useOpen(`data:${project}:releases`);
  const title = i18n.t("projectdata.releases.title");
  const entry = <ActionButton action={{ id: "configure-release" }} project={project} where={projectName(data, project)} />;
  if (!releases?.length) {
    return (
      <Block title={title} stale={releases ? stale : null} right={entry}>
        <Quiet>{i18n.t(releases ? "projectdata.releases.empty" : "projectdata.releases.off")}</Quiet>
      </Block>
    );
  }
  const names = new Map(stepRowsOf(data.project_details.find((p) => p.id === project)).map((s) => [s.step, s.name]));
  const shown = more ? releases : releases.slice(0, RELEASES_SHOWN);
  return (
    <Block title={title} stale={stale} right={entry}>
      <View>
        {shown.map((r, i) => (
          <ReleaseRow key={`${r.repo}:${r.target}:${r.tag ?? r.version ?? i}`} record={r} names={names} first={i === 0} narrow={narrow} />
        ))}
        <More hidden={releases.length - RELEASES_SHOWN} open={more} setOpen={setMore} unit="releases" />
      </View>
    </Block>
  );
}

/** 一个版本：时间、版本号、仓库和目标、几步；点开列这些步的名字（看板上已没有的写短名）。窄栏时间和版本一行，其余另起一行。 */
function ReleaseRow({ record, names, first, narrow }: { record: ReleaseRecord; names: ReadonlyMap<string, string>; first: boolean; narrow: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useState(false);
  const steps = record.steps.map((step) => names.get(step) ?? step);
  const when = record.at === null ? "" : unbroken(clock(i18n, record.at));
  const what = [releasePlace(record), steps.length ? i18n.t("projectdata.releases.steps", { count: steps.length }) : ""].filter(Boolean).join(" · ");
  const rule = { borderTopWidth: first ? 0 : 1, borderTopColor: styles.rule.backgroundColor };
  const version = (
    <View style={styles.chip}>
      <Text style={[styles.chipText, { color: styles.muted.color }]}>{record.version ?? record.tag ?? ""}</Text>
    </View>
  );
  const detail = open && steps.length ? <Text selectable style={styles.muted}>{steps.join(i18n.t("common.punct.listSep"))}</Text> : null;
  return (
    <Pressable
      accessibilityRole={steps.length ? "button" : undefined}
      accessibilityState={steps.length ? { expanded: open } : undefined}
      disabled={!steps.length}
      onPress={() => setOpen(!open)}
      style={[{ gap: 4, paddingVertical: 7 }, rule]}
    >
      <View style={[styles.row, { gap: 10, flexWrap: narrow ? "wrap" : "nowrap" }]}>
        <Text style={[styles.text, { fontVariant: ["tabular-nums"] }, narrow ? null : { width: i18n.lang === "zh-CN" ? 88 : 104 }, first ? { fontWeight: "600" } : null]}>{when}</Text>
        {version}
        {narrow ? null : <Text numberOfLines={1} style={[styles.muted, { flex: 1 }]}>{what}</Text>}
      </View>
      {narrow ? <Text style={styles.muted}>{what}</Text> : null}
      {detail}
    </Pressable>
  );
}

// ---------- 代码健康 ----------

function HealthBlock({ project, health, stale, narrow }: { project: string; health: HealthGroup[]; stale: Stale | null; narrow: boolean }) {
  const i18n = useI18n();
  if (!health.length) {
    return (
      <Block title={i18n.t("projectdata.health.title")}>
        <Quiet>{i18n.t("projectdata.health.empty")}</Quiet>
      </Block>
    );
  }
  const showRepo = new Set(health.map((group) => group.repo)).size > 1;
  return (
    <Block title={i18n.t("projectdata.health.title")} stale={stale}>
      <View style={{ gap: 14 }}>
        {health.map((group) => (
          <HealthGroupRows key={`${group.repo}/${group.name}`} project={project} group={group} narrow={narrow} showRepo={showRepo} />
        ))}
      </View>
    </Block>
  );
}

const COUNT_W = 60;
const DELTA_W = 56;
/** 窄栏里数和增减两列收紧，左边的缩进也小一点，类名少截几个字。 */
const COUNT_W_NARROW = 44;
const DELTA_W_NARROW = 44;
const INDENT = 26;
const INDENT_NARROW = 18;

function HealthGroupRows({ project, group, narrow, showRepo }: { project: string; group: HealthGroup; narrow: boolean; showRepo: boolean }) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const deltaW = narrow ? DELTA_W_NARROW : DELTA_W;
  const indent = narrow ? INDENT_NARROW : INDENT;
  const latest = group.latest;
  const groupKey = `${group.repo}/${group.name}`;
  const [open, setOpen] = useOpen(`data:${project}:health:${groupKey}`);
  let mark = "○";
  let color = styles.muted.color;
  let word = group.enabled ? i18n.t("projectdata.health.notRun") : i18n.t("projectdata.health.off");
  if (latest?.status === "ok") {
    mark = "✓";
    color = styles.p.success;
    word = group.warn.some((warning) => warning.count > 0) ? i18n.t("projectdata.health.warned") : i18n.t("projectdata.health.passed");
  } else if (latest?.status === "red") {
    mark = "✕";
    color = styles.p.danger;
    word = i18n.t("projectdata.health.blocked", { count: latest.red.length });
  } else if (latest?.status === "unmeasured") {
    word = i18n.t("projectdata.health.unmeasured", { count: latest.unmeasured.length });
  }
  const details = latest ? [...new Set([...latest.red, ...latest.unmeasured])] : [];
  // 不支持的不改组状态，只在展开里排在红和没量到之后、弱化；只有不支持项的组也能展开
  const unsupported = latest?.unsupported ?? [];
  const more = details.length + unsupported.length > 0;
  const missing = latest?.missing.length ? latest.missing : null;
  const measure = useMeasure(project, group.repo, missing !== null);
  const compared = group.warn.length && group.compared_at ? group.compared_at : null;
  return (
    <View style={{ gap: 2 }}>
      <Pressable
        accessibilityRole={more ? "button" : undefined}
        accessibilityState={more ? { expanded: open } : undefined}
        disabled={!more}
        onPress={() => setOpen(!open)}
        style={[styles.row, { gap: 8, rowGap: 4, minHeight: 26, flexWrap: "wrap" }]}
      >
        <View style={{ width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: latest?.status === "ok" || latest?.status === "red" ? color : "transparent", borderWidth: latest?.status === "ok" || latest?.status === "red" ? 0 : 1.5, borderColor: color }}>
          {latest?.status === "ok" || latest?.status === "red" ? (
            <Text style={{ color: onSolid(color, theme.colors), fontSize: 11, fontWeight: "700", lineHeight: 14 }}>{mark}</Text>
          ) : null}
        </View>
        <Text style={[styles.nameStrong, { fontSize: 14 }]}>{healthGroupTitle(i18n, group)}</Text>
        {showRepo ? <Text style={styles.muted}>{group.repo}</Text> : null}
        <Text style={[styles.status, { color: latest?.status === "red" ? styles.p.dangerText : styles.muted.color }]}>
          {word}
          {more ? (open ? " ⌄" : " ›") : ""}
        </Text>
        {compared !== null || missing ? (
          <View style={[styles.row, { gap: 8, marginLeft: "auto", flexShrink: 0 }]}>
            {compared !== null ? (
              <Text numberOfLines={1} style={[styles.num, { minWidth: deltaW, textAlign: "right" }]}>
                {i18n.t("projectdata.health.compared", { date: day(i18n, dateAt(i18n, compared * 1000)) })}
              </Text>
            ) : null}
            {missing ? <MeasureButton measure={measure} styles={styles} /> : null}
          </View>
        ) : null}
      </Pressable>
      {missing && measure.error ? <MeasureError text={measure.error} styles={styles} indent={indent} /> : null}
      {open
        ? details.map((text, i) => (
            <Text key={i} selectable style={[styles.muted, { paddingLeft: indent, fontSize: 12 }]}>
              · {text}
            </Text>
          ))
        : null}
      {open
        ? unsupported.map((text, i) => (
            <Text key={`u${i}`} selectable style={[styles.muted, { paddingLeft: indent, fontSize: 12, opacity: 0.7 }]}>
              · {i18n.t("projectdata.health.unsupported", { text })}
            </Text>
          ))
        : null}
      {group.warn.map((warning) => (
        <HealthWarningRow key={warning.metric} project={project} groupKey={groupKey} warning={warning} compared={group.compared_at !== null} narrow={narrow} />
      ))}
    </View>
  );
}

function HealthWarningRow({
  project,
  groupKey,
  warning,
  compared,
  narrow,
}: {
  project: string;
  groupKey: string;
  warning: HealthWarning;
  compared: boolean;
  narrow: boolean;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const countW = narrow ? COUNT_W_NARROW : COUNT_W;
  const deltaW = narrow ? DELTA_W_NARROW : DELTA_W;
  const indent = narrow ? INDENT_NARROW : INDENT;
  const [open, setOpen] = useOpen(`data:${project}:health:${groupKey}:${warning.metric}`);
  const delta = compared ? warning.delta : null;
  return (
    <View>
      <Pressable
        accessibilityRole={warning.items.length ? "button" : undefined}
        accessibilityState={warning.items.length ? { expanded: open } : undefined}
        disabled={!warning.items.length}
        onPress={() => setOpen(!open)}
        style={[styles.row, { gap: narrow ? 6 : 8, paddingLeft: indent, minHeight: 24 }]}
      >
        <Text numberOfLines={1} style={[styles.name, { flexShrink: 1, fontSize: 13 }]}>
          {warning.label}
          {warning.items.length ? (open ? " ⌄" : " ›") : ""}
        </Text>
        {warning.step ? <CandidateLink project={project} step={warning.step} /> : null}
        <View style={{ flex: 1 }} />
        <Text style={[styles.num, { width: countW, textAlign: "right", color: styles.text.color }]}>{i18n.t("projectdata.health.count", { count: warning.count })}</Text>
        <Text
          style={[
            styles.num,
            { width: deltaW, textAlign: "right", fontWeight: delta ? "600" : "400" },
            delta ? { color: delta > 0 ? styles.p.warningText : styles.p.successText } : null,
          ]}
        >
          {delta === null ? "" : delta === 0 ? i18n.t("projectdata.health.flat") : delta > 0 ? `▲ ${delta}` : `▼ ${-delta}`}
        </Text>
      </Pressable>
      {open
        ? warning.items.map((item, i) => (
            <Text key={i} selectable style={[styles.muted, { paddingLeft: indent + 12, fontSize: 12 }]}>
              {item.new ? <Text style={{ color: styles.p.warningText, fontWeight: "700" }}>{`${i18n.t("projectdata.health.new")} `}</Text> : "· "}
              {item.text}
            </Text>
          ))
        : null}
    </View>
  );
}

// ---------- 对账提醒 ----------

function RemindersBlock({
  project,
  details,
  testHealth,
}: {
  project: string;
  details: ProjectData["reminder_details"];
  testHealth: string;
}) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const [more, setMore] = useOpen(`data:${project}:reminders`);
  // 还没有提交的仓库先整理初始提交，不提测试健康
  const hint = useHealthHint(project, overviewOf(data, project)?.zero_commit ? undefined : testHealth);
  const reminders = details.map((detail) => reminderSentence(i18n, detail));
  // 提到 Git 钩子时补一句装钩子只动什么（跟接入弹框、设置页同一句）
  const hooks = details.some((detail) => detail.kind.startsWith("hook-"));
  const shown = more ? reminders : reminders.slice(0, REMINDERS_SHOWN);
  return (
    <Block title={i18n.t("projectdata.reminders.title")} count={reminders.length + (hint ? 1 : 0)}>
      {reminders.length || hint ? (
        <View>
          {hint ? <HealthHintRow project={project} first /> : null}
          {shown.map((text, i) => (
            <Reminder key={i} text={text} first={i === 0 && !hint} />
          ))}
          <More hidden={reminders.length - REMINDERS_SHOWN} open={more} setOpen={setMore} unit="reminders" />
          {hooks ? <Text style={[styles.small, { paddingTop: 6, lineHeight: 17 }]}>{i18n.t("adopt.hooksNote")}</Text> : null}
        </View>
      ) : (
        <Quiet>{i18n.t("projectdata.reminders.none")}</Quiet>
      )}
    </Block>
  );
}

function Reminder({ text, first }: { text: string; first: boolean }) {
  const { styles } = useBoardContext();
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen(!open)}
      style={[styles.row, { gap: 10, alignItems: "flex-start", paddingVertical: 7, borderTopWidth: first ? 0 : 1, borderTopColor: styles.rule.backgroundColor }]}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 8, backgroundColor: styles.p.warning }} />
      <Text selectable={open} numberOfLines={open ? undefined : 2} style={[styles.text, { flex: 1, fontSize: 13, lineHeight: 20 }]}>
        {text}
      </Text>
    </Pressable>
  );
}
