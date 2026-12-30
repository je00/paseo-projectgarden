// 项目那一栏的「依赖图」标签：照 pg 给的依赖图（shared/board.ts graphSchema）画纵向波次轨道，只读，行上不放按钮。
// 顶上一行节奏摘要、一个按需求筛选的单行按钮（点开是带步数和搜索的需求选择层），筛了需求有说明条和「带出跨需求前置」开关；
// 下面是依赖链（一波一张卡片，左边一条跨卡片贯通的轨道；独立步骤是第一张卡片底部默认展开的子区，没有依赖链时独自一张同款卡片）
// 和成环的步。两块、每个波次、独立子区都能折叠，折起来的波次收成标题栏上一个双圈点（client/graphlayout.ts railLayout）。
// 轨道只用 View 画：竖线、单角圆角的折弯、圆点、双圈、一段段小方块拼的范围重叠虚线（全局网格对齐，见 graphlayout.ts overlapLines）；
// 平时中性灰，亮起的链主题主色加粗画在最上面。
// 桌面点一步在右边并排开步骤详情（关详情用详情栏的 ×），选中的那步的链：轨道亮、上下游行铺极浅的主色底、范围重叠的对方铺淡警告色底或中性淡底，
// 别的行一律不变灰；鼠标停在左边轨道的圆点上只预览那一步的链和范围重叠（滚动时不算），行底不变。
// 手机点一步进步骤详情页；点行左边的圆点原地高亮那一步的链（关联行另带关系标），泳道超过 3 条时不画连线、收成一列状态点。
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type Graph, type GraphNode, stepRowsOf } from "../shared/board";
import { Card } from "./card";
import {
  type Chain,
  chainOf,
  COLLAPSED,
  crossPrereqs,
  DASHES,
  dashes,
  edgeKey,
  filterGraph,
  laneX,
  linkedChain,
  mix,
  mutexSteps,
  type NodeLook,
  nodeLook,
  nodeRuntimes,
  type NodeStatus,
  overlapLines,
  RAIL,
  type Rail,
  railLayout,
  type RailLit,
  railLit,
  relationOf,
  reqOptions,
  rhythm,
  type RowRole,
  roleOf,
  runningCount,
  type Runtimes,
  type Slug,
  unlocks,
  waits,
  type WaveNo,
} from "./graphlayout";
import { type Key, useI18n } from "./i18n";
import { useLive } from "./livefeed";
import { graphStepSessions } from "./overlay";
import { OnBar, Pane, Spinner, useBoardContext } from "./parts";
import { isDarkTheme, type Styles } from "./style";

/** 依赖图这一栏的看法：筛哪条需求、带不带跨需求前置、折了哪些。按项目记在内存里，换标签、开关步骤详情、手机进出页面都不丢。 */
interface Look {
  req: string | null;
  cross: boolean;
  folded: ReadonlySet<WaveNo>;
  indepShut: boolean;
  chainShut: boolean;
  cycleShut: boolean;
  /** 手机端点圆点原地高亮的步；桌面不用它，照右侧开着的那步。 */
  pin: Slug | null;
}
const FRESH: Look = { req: null, cross: true, folded: new Set(), indepShut: false, chainShut: false, cycleShut: false, pin: null };
const looks = new Map() as Map<string, Look>;

function useLook(project: string): [Look, (change: (now: Look) => Look) => void] {
  const [, bump] = useState(0);
  return [
    looks.get(project) ?? FRESH,
    (change) => {
      looks.set(project, change(looks.get(project) ?? FRESH));
      bump((n) => n + 1);
    },
  ];
}

const STATUS_KEY = {
  unclear: "graph.status.unclear",
  waiting: "common.group.action-needed",
  "stopped-unmerged": "common.mark.stopped-unmerged",
  running: "common.status.running",
  detailing: "common.status.detailing",
  started: "common.state.in-progress",
  paused: "common.mark.paused",
  "session-idle": "common.mark.session-idle",
  merging: "common.mark.merging",
  "merge-failed": "common.mark.merge-failed",
  "in-review": "common.mark.in-review",
  "needs-details": "common.status.needs-details",
  ready: "common.status.ready",
  overlap: "graph.status.overlap",
  full: "graph.status.full",
  blocked: "shared.blocker.blocked",
  candidate: "common.state.candidate",
} as const satisfies Record<NodeStatus, Key>;

const LINE = 2;
const BOLD = 3;
/** 圆点悬停的命中区边长：盖住圆点和双圈，不伸进行里的字。 */
const HIT = 22;
/** 滚动停下多久后圆点悬停才重新算数。 */
const SCROLL_QUIET_MS = 180;

type UsePaint = typeof usePaint;
type UseI18n = typeof useI18n;
type I18n = ReturnType<UseI18n>;
type Paint = ReturnType<UsePaint>;
type SetTimer = typeof setTimeout;
type Timer = ReturnType<SetTimer>;

/**
 * 这张图用的颜色：轨道灰、亮起的主题主色（lit，字和细线够对比度）、链上行的淡底（跟卡片底预混）、范围重叠色、卡片底和字色（取主题）、
 * 语义色（取看板色板）。范围重叠：同波或实时的用警告色（overlap.near），虚线三档：平时柔和（nearSoft）、选中或悬停时无关的退成极淡
 * （nearFaint）、当前步的饱满原色；跨波潜在重叠退成中性灰虚线（overlap.far）配中性淡底（farTint）。
 */
function usePaint() {
  const { theme, styles } = useBoardContext();
  const dark = isDarkTheme(theme);
  const c = theme.colors;
  const p = styles.p;
  const overlap = { near: c.statusWarning, far: c.foregroundMuted };
  const tint = dark ? 0.84 : 0.92;
  return {
    rail: mix(c.foregroundMuted, c.surface1, dark ? 0.45 : 0.4),
    dot: c.foregroundMuted,
    lit: p.accentText,
    chainTint: mix(p.accent, c.surface1, tint),
    /** 选中行的底：浅色照看板的深一档灰；深色那档灰压不过链上行的主色淡底，换成比 chainTint 浓一倍的主色。 */
    focusTint: dark ? mix(p.accent, c.surface1, 0.68) : c.surface2,
    farTint: c.surface2,
    nearSoft: mix(overlap.near, c.surface1, dark ? 0.38 : 0.32),
    nearFaint: mix(overlap.near, c.surface1, 0.78),
    overlap,
    card: c.surface1,
    head: c.surface2,
    /** 第一张卡片底部独立子区的标题条：比波次标题栏浅一档。 */
    sub: mix(c.surface2, c.surface1, 0.5),
    border: c.border,
    text: c.foreground,
    muted: c.foregroundMuted,
    p,
  };
}

/**
 * 「依赖图」标签整栏：栏头照项目那一栏传进来，旧版 pg 没给依赖图时写一句要更新 pg。
 * 桌面把摘要、筛选固定在标签下面不随正文滚（下沿一条细线）；手机地方小，跟正文一起滚。
 */
export function GraphPane({
  project,
  head,
  scrollId,
  bottomPad,
}: {
  project: string;
  head: ReactNode;
  scrollId: string;
  /** 滚到底多留多高（手机项目页让出右下角的悬浮种子按钮），照给 Pane。 */
  bottomPad?: number;
}) {
  const i18n = useI18n();
  const { data, styles, compact, selection, go } = useBoardContext();
  const detail = data.project_details.find((p) => p.id === project);
  const full = detail?.graph ?? null;
  // 已开工的步在不在跑看叠过实时会话的行；没开工的步上的会话（单步细化、刚派出去）另取
  const stepRows = detail ? stepRowsOf(detail) : [];
  const sessions = useLive((live) => graphStepSessions(live, project, stepRows));
  const [look, setLook] = useLook(project);
  // 鼠标停在哪个圆点上（轨道点的 id）；滚动时清掉，停下 SCROLL_QUIET_MS 前不认新的悬停
  const [dot, setDot] = useState(null as string | null);
  const scrolling = useRef(null as Timer | null);
  useEffect(
    () => () => {
      if (scrolling.current) clearTimeout(scrolling.current);
    },
    [],
  );
  // 筛的需求从图里没了（做完、删了），回到全部
  const req = look.req !== null && full?.requirements.some((r) => r.req === look.req) ? look.req : null;
  const graph = useMemo(() => (full ? filterGraph(full, req, look.cross) : null), [full, req, look.cross]);
  const rail = useMemo(() => (graph ? railLayout(graph, look.folded, compact, look.indepShut) : null), [graph, look.folded, compact, look.indepShut]);
  const cross = useMemo(() => (full && req !== null ? crossPrereqs(full, req) : new Set() as Set<Slug>), [full, req]);
  const paint = usePaint();
  // 高亮的步从图里没了（筛掉、合并了）就清掉，之后回来也不再亮
  const gone = look.pin !== null && graph !== null && !graph.nodes.some((n) => n.step === look.pin);
  useEffect(() => {
    if (gone) setLook((now) => ({ ...now, pin: null }));
  }, [gone]);
  if (!full || !graph || !rail)
    return (
      <Pane head={head} scrollId={scrollId} bottomPad={bottomPad}>
        <Text style={styles.hint}>{i18n.t("graph.oldPg")}</Text>
      </Pane>
    );

  const nodes = new Map(graph.nodes.map((n) => [n.step, n]));
  // 桌面：选中的就是第 4 栏开着的这个项目的那步。手机没有第 4 栏，点行进详情页，选中的是点圆点高亮的那步
  const open = compact ? (look.pin ?? undefined) : selection.stepProject === project ? selection.step : undefined;
  const focus = open !== undefined && nodes.has(open) ? open : null;
  const chain = linkedChain(graph, focus);
  const pinned = compact && focus !== null ? nodes.get(focus)!.name : null;
  const hovered = !compact && dot !== null && rail.items.some((it) => it.id === dot && it.kind !== "indep") ? dot : null;
  const onScroll = compact
    ? undefined
    : () => {
        if (scrolling.current) clearTimeout(scrolling.current);
        scrolling.current = setTimeout(() => {
          scrolling.current = null;
        }, SCROLL_QUIET_MS);
        setDot((now) => (now === null ? now : null));
      };
  const hoverDot = compact
    ? undefined
    : (id: string, on: boolean) => {
        if (on && scrolling.current) return;
        setDot((now) => (on ? id : now === id ? null : now));
      };
  const rows: RowsContext = {
    graph,
    full,
    runtimes: nodeRuntimes(stepRows, sessions),
    req,
    paint,
    chain,
    focus,
    lit: railLit(rail, graph, focus, hovered),
    cross,
    kids: unlocks(graph),
    mutex: mutexSteps(graph),
    waits: compact ? waits(graph) : new Map(),
    press: (step) => go({ project, step }),
    hoverDot,
    pin: compact ? (step) => setLook((now) => ({ ...now, pin: now.pin === step ? null : step })) : undefined,
  };

  const top = (
    <GraphTop
      full={full}
      graph={graph}
      runtimes={rows.runtimes}
      req={req}
      crossOn={look.cross}
      crossCount={cross.size}
      fixed={!compact}
      paint={paint}
      onReq={(next) => setLook((now) => ({ ...now, req: next }))}
      onCross={() => setLook((now) => ({ ...now, cross: !now.cross }))}
      pinned={pinned}
      onUnpin={() => setLook((now) => ({ ...now, pin: null }))}
    />
  );
  const empty = !graph.independent.length && !graph.waves.length && !graph.cycle.length;
  const toggle = (key: "indepShut" | "chainShut" | "cycleShut") => () => setLook((now) => ({ ...now, [key]: !now[key] }));
  return (
    <Pane head={head} top={compact ? null : top} scrollId={scrollId} onScroll={onScroll} bottomPad={bottomPad}>
      {compact ? top : null}
      {empty ? (
        <Text style={styles.hint}>{i18n.t("graph.empty")}</Text>
      ) : (
        <View style={styles.groups}>
          {graph.waves.length || graph.independent.length ? (
            <ChainSection
              rail={rail}
              rows={rows}
              folded={look.folded}
              shut={look.chainShut}
              indepShut={look.indepShut}
              onToggle={toggle("chainShut")}
              onIndep={toggle("indepShut")}
              onFold={(waves) => setLook((now) => ({ ...now, folded: waves }))}
            />
          ) : null}
          {graph.cycle.length ? (
            <Loose
              title={i18n.t("graph.cycle")}
              steps={graph.cycle}
              shut={look.cycleShut}
              onToggle={toggle("cycleShut")}
              rows={rows}
              note={i18n.t("graph.cycleHint")}
            />
          ) : null}
        </View>
      )}
    </Pane>
  );
}

/** 画行要的东西，三块共用。 */
interface RowsContext {
  graph: Graph;
  full: Graph;
  /** 每步此刻在不在跑、没开工的步上有没有会话。 */
  runtimes: Runtimes;
  /** 筛的哪条需求：这条需求的步行上不再写需求名。 */
  req: string | null;
  paint: Paint;
  /** 选中那步的链（前后、范围重叠都没有的步没有）：行的淡底照它。 */
  chain: Chain | null;
  focus: Slug | null;
  /** 轨道上亮的线和点：圆点悬停优先，没悬停照选中的链。 */
  lit: RailLit;
  /** 筛选时带进来的跨需求前置。 */
  cross: ReadonlySet<Slug>;
  kids: ReadonlyMap<Slug, number>;
  mutex: ReadonlySet<Slug>;
  /** 手机端副标题里的「等 N 步」；桌面是空的。 */
  waits: ReadonlyMap<Slug, number>;
  press(step: Slug): void;
  /** 桌面才有：鼠标进出轨道上的一个点。 */
  hoverDot?(id: string, on: boolean): void;
  /** 手机才有：点行左边的圆点，高亮或取消这一步。 */
  pin?(step: Slug): void;
}

// ---------- 顶上：节奏摘要、需求筛选 ----------

function GraphTop({
  full,
  graph,
  runtimes,
  req,
  crossOn,
  crossCount,
  fixed,
  paint,
  onReq,
  onCross,
  pinned,
  onUnpin,
}: {
  full: Graph;
  graph: Graph;
  runtimes: Runtimes;
  req: string | null;
  crossOn: boolean;
  crossCount: number;
  fixed: boolean;
  paint: Paint;
  onReq(req: string | null): void;
  onCross(): void;
  /** 手机端高亮着的步名。 */
  pinned: string | null;
  onUnpin(): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const r = rhythm(graph, runtimes);
  const own = req === null ? 0 : graph.nodes.filter((n) => n.req === req).length;
  const figures: [string, string, string][] = [[i18n.t("graph.summary.seats"), `${r.used}/${r.limit}`, r.used >= r.limit ? paint.p.warningText : paint.text]];
  figures.push([i18n.t("graph.summary.startable"), String(r.startable), r.startable ? paint.p.accentText : paint.text]);
  if (r.waiting) figures.push([i18n.t("graph.summary.waiting"), String(r.waiting), paint.p.warningText]);
  if (r.waves) figures.push([i18n.t("graph.summary.waves"), String(r.waves), paint.text]);
  return (
    <View style={[{ paddingHorizontal: 12, paddingTop: 12, gap: 8 }, fixed ? { paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: paint.border } : null]}>
      <Text style={{ color: paint.muted, fontSize: 13, lineHeight: 18 }}>
        {figures.map(([label, value, color], i) => (
          <Text key={label}>
            {i ? "  ·  " : ""}
            {label}{" "}
            <Text style={{ color, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{value}</Text>
          </Text>
        ))}
      </Text>
      {full.requirements.length > 1 || req !== null ? <ReqFilter full={full} req={req} paint={paint} onReq={onReq} /> : null}
      {req !== null ? (
        <View style={[styles.crumbBar, { alignItems: "center", flexWrap: "wrap", rowGap: 4 }]}>
          <Text style={[styles.crumbBarText, { color: paint.text, minWidth: 160 }]}>
            {i18n.t(crossCount ? (crossOn ? "graph.filterWith" : "graph.filterWithout") : "graph.filterAlone", { own, cross: crossCount })}
          </Text>
          {crossCount ? <Check on={crossOn} label={i18n.t("graph.crossToggle", { count: crossCount })} paint={paint} onPress={onCross} /> : null}
        </View>
      ) : null}
      {pinned !== null ? (
        <View style={[styles.crumbBar, { alignItems: "center" }]}>
          <Text numberOfLines={1} style={[styles.crumbBarText, { color: paint.text }]}>
            {i18n.t("graph.pinned", { name: pinned })}
          </Text>
          <Pressable accessibilityRole="button" onPress={onUnpin} hitSlop={12}>
            <Text style={styles.crumbBarLink}>{i18n.t("graph.pinClear")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** 按需求筛选：一个单行按钮（没筛写「全部需求 (N)」，筛了写需求名、后面一个 ×），点开需求选择层。 */
function ReqFilter({ full, req, paint, onReq }: { full: Graph; req: string | null; paint: Paint; onReq(req: string | null): void }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useState(false);
  const current = req === null ? null : full.requirements.find((r) => r.req === req);
  const color = current ? paint.p.accentText : paint.text;
  return (
    <View style={{ flexDirection: "row" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexShrink: 1,
          minWidth: 0,
          height: 28,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: current ? paint.p.accent : paint.border,
          backgroundColor: current ? paint.p.accentTint : undefined,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n.t("graph.filterPick")}
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            flexShrink: 1,
            minWidth: 0,
            height: "100%",
            paddingLeft: 9,
            paddingRight: current ? 4 : 8,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="ListFilter" size={13} color={current ? paint.p.accentText : paint.muted} />
          <Text numberOfLines={1} style={{ color, fontSize: 12, flexShrink: 1 }}>
            {current ? current.title : i18n.t("graph.filterAll", { count: full.requirements.length })}
          </Text>
          {current ? null : <Icon name="ChevronDown" size={13} color={paint.muted} />}
        </Pressable>
        {current ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t("graph.filterClear")}
            onPress={() => onReq(null)}
            hitSlop={6}
            style={({ pressed }) => ({ height: "100%", justifyContent: "center", paddingLeft: 2, paddingRight: 7, opacity: pressed ? 0.7 : 1 })}
          >
            <Icon name="X" size={13} color={paint.p.accentText} />
          </Pressable>
        ) : null}
      </View>
      <Modal title={i18n.t("graph.filterPick")} open={open} onOpenChange={(next) => setOpen(next)}>
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 10 }}>
          {open ? (
            <ReqList
              full={full}
              req={req}
              styles={styles}
              onPick={(next) => {
                setOpen(false);
                onReq(next);
              }}
            />
          ) : null}
        </Modal.Content>
      </Modal>
    </View>
  );
}

/**
 * 需求选择层的正文：搜索框，下面「全部需求」和每条需求一行（右边未合并几步，选着的打勾）。
 * 手机上选择层渲染在看板的 BoardContext 外面，styles 由外面传进来，这里不取看板上下文。
 */
function ReqList({ full, req, styles, onPick }: { full: Graph; req: string | null; styles: Styles; onPick(req: string | null): void }) {
  const i18n = useI18n();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const options = reqOptions(full, query);
  const searching = query.trim().length > 0;
  const row = (key: string, title: string, count: number, on: boolean, pick: string | null) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={title}
      onPress={() => onPick(pick)}
      style={({ pressed }) => [styles.pickerRow, on ? styles.pickerRowOn : null, pressed ? styles.pressed : null]}
    >
      <Text numberOfLines={1} style={[styles.pickerRowText, on ? { fontWeight: "600" } : null]}>
        {title}
      </Text>
      <Text style={[styles.small, { flexShrink: 0, fontVariant: ["tabular-nums"] }]}>{i18n.t("graph.filterSteps", { count })}</Text>
      <View style={{ width: 16 }}>{on ? <Icon name="Check" size={16} color={styles.accent} /> : null}</View>
    </Pressable>
  );
  return (
    <>
      <View style={[styles.pickerSearch, focused ? styles.pickerSearchOn : null]}>
        <Icon name="Search" size={15} color={styles.iconMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={i18n.t("graph.filterSearch")}
          placeholderTextColor={styles.iconMuted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={i18n.t("graph.filterSearch")}
          style={styles.pickerInput}
        />
        {searching ? (
          <Pressable accessibilityRole="button" accessibilityLabel={i18n.t("modelpicker.clear")} hitSlop={8} onPress={() => setQuery("")}>
            <Icon name="X" size={15} color={styles.iconMuted} />
          </Pressable>
        ) : null}
      </View>
      <View accessibilityRole="radiogroup" style={{ gap: 2 }}>
        {searching ? null : row("", i18n.t("graph.filterAll", { count: full.requirements.length }), full.nodes.length, req === null, null)}
        {options.map((o) => row(o.req, o.title, o.count, req === o.req, o.req))}
        {searching && !options.length ? (
          <Text style={[styles.muted, { padding: 16, textAlign: "center" }]}>{i18n.t("graph.filterNoMatch", { query: query.trim() })}</Text>
        ) : null}
      </View>
    </>
  );
}

/**
 * 网页端读屏报「当前」：accessibilityState 的 selected 在网页上不落成 aria 属性，aria-selected 放在按钮上读屏又不认；
 * aria-current 按钮上合法，React Native 的类型里没有，这里绕一下。
 */
function currentOnWeb(on: boolean): object {
  return on ? { "aria-current": "true" } : {};
}

/** 勾选框：方框里打勾，后面一句话。 */
function Check({ on, label, paint, onPress }: { on: boolean; label: string; paint: Paint; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      onPress={onPress}
      hitSlop={4}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}
    >
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: 3,
          borderWidth: 1.5,
          borderColor: on ? paint.p.accent : paint.muted,
          backgroundColor: on ? paint.p.accent : undefined,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {on ? <Icon name="Check" size={10} color={paint.p.accentForeground} /> : null}
      </View>
      <Text style={{ color: paint.text, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

// ---------- 三块：独立步骤、依赖链、成环 ----------

/** 一块的标题行：折叠箭头、名字、数，后面可放一句灰字，最右可放按钮。整行点了折叠、展开。 */
function SectionHead({
  title,
  count,
  shut,
  onToggle,
  sub,
  right,
}: {
  title: string;
  count: string;
  shut: boolean;
  onToggle(): void;
  sub?: string;
  right?: ReactNode;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <View style={[styles.groupHead, { paddingHorizontal: 0 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !shut }}
        accessibilityLabel={i18n.t(shut ? "parts.group.a11yExpand" : "parts.group.a11yCollapse", { title })}
        onPress={onToggle}
        style={({ pressed }) => [{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4 }, pressed ? styles.pressed : null]}
      >
        <Icon name={shut ? "ChevronRight" : "ChevronDown"} size={14} color={styles.iconMuted} />
        <Text style={styles.groupTitle}>{title}</Text>
        <Text style={styles.groupCount}>{count}</Text>
        {sub ? (
          <Text numberOfLines={1} style={[styles.small, { flexShrink: 1 }]}>
            {sub}
          </Text>
        ) : null}
      </Pressable>
      {right}
    </View>
  );
}

/** 没有轨道的一块（成环的步）：一张卡片一步一行，圆点画在行里。 */
function Loose({
  title,
  steps,
  shut,
  onToggle,
  rows,
  note,
}: {
  title: string;
  steps: readonly Slug[];
  shut: boolean;
  onToggle(): void;
  rows: RowsContext;
  note?: string;
}) {
  const i18n = useI18n();
  const { styles, compact } = useBoardContext();
  const sub = counts(rows, steps, i18n).join(" · ");
  const row = compact ? 56 : 52;
  const dotX = compact ? COLLAPSED.dot : 16;
  return (
    <View style={styles.groupBlock}>
      <SectionHead title={title} count={String(steps.length)} shut={shut} onToggle={onToggle} sub={sub || undefined} />
      {shut ? null : (
        <>
          {note ? <Text style={[styles.small, { paddingHorizontal: 4, lineHeight: 17 }]}>{note}</Text> : null}
          <Card styles={styles}>
            {steps.map((s, i) => (
              <StepLine key={s} node={rows.graph.nodes.find((n) => n.step === s)!} rows={rows} left={compact ? COLLAPSED.width + 4 : 32} height={row} first={i === 0} dotX={dotX} />
            ))}
          </Card>
        </>
      )}
    </View>
  );
}

/** 一组步里进行中几步、可开工几步（是 0 的不写）。 */
function counts({ graph, runtimes }: Pick<RowsContext, "graph" | "runtimes">, steps: readonly Slug[], i18n: I18n): string[] {
  const running = runningCount(graph, steps, runtimes);
  const ready = graph.nodes.filter((n) => n.startable && steps.includes(n.step)).length;
  return [running ? i18n.t("graph.waveRunning", { count: running }) : null, ready ? i18n.t("graph.waveReady", { count: ready }) : null].filter((x) => x !== null);
}

/**
 * 依赖链：一波一张卡片，独立步骤放在第一张卡片底部的子区；没有依赖链时只剩一张独立步骤卡片，不写「依赖链」标题行。
 * 上面盖一层轨道（只有圆点处接悬停和点击，别处透给下面的行）。
 */
function ChainSection({
  rail,
  rows,
  folded,
  shut,
  indepShut,
  onToggle,
  onIndep,
  onFold,
}: {
  rail: Rail;
  rows: RowsContext;
  folded: ReadonlySet<WaveNo>;
  shut: boolean;
  indepShut: boolean;
  onToggle(): void;
  onIndep(): void;
  onFold(waves: ReadonlySet<WaveNo>): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const { graph, paint } = rows;
  const waves = graph.waves;
  const steps = waves.reduce((n, w) => n + w.steps.length, 0) + graph.independent.length;
  const indep = graph.independent.length ? <IndepPart rail={rail} rows={rows} shut={indepShut} alone={!waves.length} onToggle={onIndep} /> : null;
  if (!waves.length)
    return (
      <View style={styles.groupBlock}>
        <View>
          <Card styles={styles}>{indep}</Card>
          <RailLayer rail={rail} rows={rows} onWave={() => undefined} />
        </View>
      </View>
    );
  const allFolded = waves.every((w) => folded.has(w.wave));
  const toggleWave = (wave: WaveNo) => {
    const next = new Set(folded);
    if (next.has(wave)) next.delete(wave);
    else next.add(wave);
    onFold(next);
  };
  const right = shut ? null : (
    <Pressable
      accessibilityRole="button"
      onPress={() => onFold(allFolded ? new Set() : new Set(waves.map((w) => w.wave)))}
      hitSlop={6}
      style={({ pressed }) => [{ flexShrink: 0 }, pressed ? styles.pressed : null]}
    >
      <Text style={[styles.small, styles.linkLine]}>{i18n.t(allFolded ? "graph.unfoldAll" : "graph.foldAll")}</Text>
    </Pressable>
  );
  return (
    <View style={styles.groupBlock}>
      <SectionHead
        title={i18n.t("graph.chain")}
        count={i18n.t("common.count.steps", { count: steps })}
        sub={i18n.t("graph.chainWaves", { count: waves.length })}
        shut={shut}
        onToggle={onToggle}
        right={right}
      />
      {!shut && rail.collapsed ? <Text style={[styles.small, { paddingHorizontal: 4, lineHeight: 17 }]}>{i18n.t("graph.collapsed")}</Text> : null}
      {shut ? null : (
        <View>
          {waves.map((w, i) => (
            <WaveCard key={w.wave} wave={w} index={i} shut={folded.has(w.wave)} rail={rail} rows={rows} onToggle={() => toggleWave(w.wave)}>
              {i === 0 ? indep : null}
            </WaveCard>
          ))}
          <RailLayer rail={rail} rows={rows} onWave={toggleWave} />
        </View>
      )}
    </View>
  );
}

/** 一波一张卡片；第一张底部接着独立步骤子区（children），卡片折起来时一并收起。 */
function WaveCard({
  wave,
  index,
  shut,
  rail,
  rows,
  onToggle,
  children,
}: {
  wave: Graph["waves"][number];
  index: number;
  shut: boolean;
  rail: Rail;
  rows: RowsContext;
  onToggle(): void;
  children?: ReactNode;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const { graph, paint } = rows;
  const nodes = wave.steps.map((s) => graph.nodes.find((n) => n.step === s)!);
  const first = wave.wave === 1;
  const sub = first ? [i18n.t("graph.waveNow"), ...counts(rows, wave.steps, i18n)] : [i18n.t("graph.waveAfter", { n: wave.wave - 1 })];
  const title = i18n.t("graph.wave", { n: wave.wave });
  // 折起来的波次里（第一张连同底部的独立步骤）有选中的步或它链上的步：整张卡片描主色细边
  const inside = index === 0 ? [...wave.steps, ...graph.independent] : wave.steps;
  const hit = shut && inside.some((s) => s === rows.focus || roleOf(rows.chain, s) !== null);
  return (
    <Card styles={styles} style={[{ marginTop: index ? RAIL.gap : 0 }, first || hit ? { borderColor: paint.p.accentBorder } : null]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !shut }}
        accessibilityLabel={i18n.t(shut ? "parts.group.a11yExpand" : "parts.group.a11yCollapse", { title })}
        onPress={onToggle}
        style={({ pressed }) => ({
          height: RAIL.head,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: rail.width + 4,
          paddingRight: 12,
          backgroundColor: paint.head,
          borderBottomWidth: shut ? 0 : 1,
          borderBottomColor: paint.border,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <View style={{ paddingHorizontal: 7, height: 20, borderRadius: 5, justifyContent: "center", backgroundColor: first ? paint.p.accent : paint.card }}>
          <Text style={{ color: first ? paint.p.accentForeground : paint.text, fontSize: 12, fontWeight: "700" }}>{title}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.small, { flex: 1, minWidth: 0 }]}>
          {sub.join(" · ")}
        </Text>
        {wave.steps.length > 1 ? (
          <Text numberOfLines={1} style={[styles.small, { flexShrink: 0, fontVariant: ["tabular-nums"] }]}>
            {i18n.t("graph.waveParallel", { count: wave.steps.length })}
          </Text>
        ) : null}
        <Icon name={shut ? "ChevronRight" : "ChevronDown"} size={14} color={styles.iconMuted} />
      </Pressable>
      {shut ? null : nodes.map((n, j) => <StepLine key={n.step} node={n} rows={rows} left={rail.width + 4} height={rail.metrics.row} first={j === 0} />)}
      {shut ? null : children}
    </Card>
  );
}

/**
 * 独立步骤：第一张波次卡片底部的子区（标题条 RAIL.sub 高、上面一条分隔线），没有依赖链时（alone）独自一张卡片的标题栏（RAIL.head 高）。
 * 标题条跟波次标题栏同一套左右轴线：左边中性「独立」徽章（跟波次徽章同高同圆角、左缘对齐）、「无前置 · 随时可并行」和进行中、可开工数，
 * 右边步数和折叠箭头。整条点了收起、展开，字不变。收起时被选中那步的范围重叠命中：铺中性淡底、徽章描中性灰（轨道上同时显出中性灰双圈）。
 */
function IndepPart({ rail, rows, shut, alone, onToggle }: { rail: Rail; rows: RowsContext; shut: boolean; alone: boolean; onToggle(): void }) {
  const i18n = useI18n();
  const { styles, compact } = useBoardContext();
  const { graph, paint } = rows;
  const steps = graph.independent;
  const title = i18n.t("graph.indep");
  const ready = counts(rows, steps, i18n);
  // 收着的子区里藏着要看的步：桌面只提示跨波重叠；手机高亮时同波重叠和高亮步自己也提示
  const near = compact && shut && steps.some((s) => roleOf(rows.chain, s) === "near");
  const own = compact && shut && steps.some((s) => s === rows.focus);
  const hit = near || own || (shut && steps.some((s) => roleOf(rows.chain, s) === "far"));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !shut }}
        accessibilityLabel={i18n.t(shut ? "parts.group.a11yExpand" : "parts.group.a11yCollapse", { title })}
        onPress={onToggle}
        style={({ pressed }) => ({
          height: alone ? RAIL.head : RAIL.sub,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: rail.width + 4,
          paddingRight: 12,
          backgroundColor: own ? paint.focusTint : near ? paint.p.warningTint : hit ? paint.farTint : alone ? paint.head : paint.sub,
          borderTopWidth: alone ? 0 : 1,
          borderTopColor: paint.border,
          borderBottomWidth: alone && !shut ? 1 : 0,
          borderBottomColor: paint.border,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <View
          style={{
            paddingHorizontal: 7,
            height: 20,
            borderRadius: 5,
            justifyContent: "center",
            backgroundColor: paint.card,
            borderWidth: 1,
            borderColor: own ? paint.p.accent : near ? paint.overlap.near : hit ? paint.overlap.far : paint.border,
          }}
        >
          <Text style={{ color: hit ? paint.p.mutedStrong : paint.text, fontSize: 12, fontWeight: "700" }}>{title}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.small, { flex: 1, minWidth: 0 }]}>
          {[i18n.t("graph.indepSub"), ...ready].join(" · ")}
        </Text>
        <Text numberOfLines={1} style={[styles.small, { flexShrink: 0, fontVariant: ["tabular-nums"] }]}>
          {i18n.t("common.count.steps", { count: steps.length })}
        </Text>
        <Icon name={shut ? "ChevronRight" : "ChevronDown"} size={14} color={styles.iconMuted} />
      </Pressable>
      {shut
        ? null
        : steps.map((s, j) => (
            <StepLine key={s} node={graph.nodes.find((n) => n.step === s)!} rows={rows} left={rail.width + 4} height={rail.metrics.row} first={alone && j === 0} />
          ))}
    </>
  );
}

// ---------- 一行 ----------

/**
 * 一步一行，行高固定（轨道照它算坐标）：上面步名（筛选带进来的跨需求前置后面跟小签），下面灰字「需求名 · 解锁 N 步」
 * （筛了一条需求时这条需求的步不写需求名）；右边「互斥」和状态字。选中的行铺深一档的底（深色下是浓一档的主色）加主色竖条，它链上的行铺极浅的主色底，
 * 范围重叠的另一端淡警告色（同波、实时）或中性淡底（跨波）；别的行一律不变。需求没澄清的弱化。dotX：没有轨道的块把圆点画在行里。
 */
function StepLine({ node, rows, left, height, first, dotX }: { node: GraphNode; rows: RowsContext; left: number; height: number; first: boolean; dotX?: number }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const { paint, pin } = rows;
  const look = nodeLook(node, rows.runtimes.get(node.step));
  const on = node.step === rows.focus;
  const role = on ? "focus" : roleOf(rows.chain, node.step);
  const status = look.status === null ? null : i18n.t(STATUS_KEY[look.status]);
  const tone = { info: paint.p.infoText, blue: paint.p.accentText, orange: paint.p.warningText, amber: paint.p.warningText, muted: paint.muted }[look.tone];
  const kids = rows.kids.get(node.step) ?? 0;
  const before = rows.waits.get(node.step) ?? 0;
  const crossed = rows.cross.has(node.step);
  // 手机端高亮时关联行的关系标；同波重叠就是「互斥」那个标，状态字已经写范围重叠的也补上
  const relation = pin ? relationOf(rows.chain, node.step) : null;
  const mutex = relation === "near" || (rows.mutex.has(node.step) && look.status !== "overlap");
  const tag = relation === null || relation === "near" ? null : i18n.t(`graph.relation.${relation}`);
  const home = node.req === null ? i18n.t(node.state === "candidate" ? "common.noun.candidates" : "common.noun.fixes") : (rows.full.requirements.find((r) => r.req === node.req)?.title ?? node.req);
  const sub = [
    rows.req !== null && node.req === rows.req ? null : home,
    before ? i18n.t("graph.waits", { count: before }) : null,
    kids ? i18n.t("graph.unlocks", { count: kids }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const fade = look.faint ? 0.6 : 1;
  const tint = role === "chain" ? paint.chainTint : role === "near" ? paint.p.warningTint : role === "far" ? paint.farTint : undefined;
  const line = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      {...currentOnWeb(on)}
      accessibilityLabel={[node.name, home, tag, relation === "near" ? i18n.t("graph.mutex") : null, status].filter(Boolean).join(i18n.t("requirement.sep"))}
      onPress={() => rows.press(node.step)}
      style={({ pressed }) => [
        {
          height,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: left,
          paddingRight: 12,
          borderTopWidth: first ? 0 : 1,
          borderTopColor: paint.border,
        },
        on ? { backgroundColor: paint.focusTint } : tint ? { backgroundColor: tint } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <OnBar on={on} />
      {dotX !== undefined ? <NodeDot x={dotX} y={height / 2} look={look} role={role} lit={role !== null} paint={paint} /> : null}
      <View style={{ flex: 1, minWidth: 0, gap: 3, opacity: fade }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text numberOfLines={1} style={{ color: paint.text, fontSize: 14, fontWeight: "600", flexShrink: 1 }}>
            {node.name}
          </Text>
          {crossed ? (
            <Text numberOfLines={1} style={{ color: paint.muted, fontSize: 11, borderWidth: 1, borderColor: paint.border, borderRadius: 4, paddingHorizontal: 4, flexShrink: 0 }}>
              {i18n.t("graph.crossTag")}
            </Text>
          ) : null}
        </View>
        {sub ? (
          <Text numberOfLines={1} style={{ color: paint.muted, fontSize: 12 }}>
            {sub}
          </Text>
        ) : null}
      </View>
      {tag ? <Text style={{ color: relation === "far" ? paint.muted : paint.p.accentText, fontSize: 11, fontWeight: "600", flexShrink: 0 }}>{tag}</Text> : null}
      {mutex ? <Text style={{ color: paint.p.warningText, fontSize: 11, flexShrink: 0, opacity: fade }}>{i18n.t("graph.mutex")}</Text> : null}
      {status ? (
        <Text numberOfLines={1} style={{ color: tone, fontSize: 12, flexShrink: 0, maxWidth: "40%", textAlign: "right", opacity: fade }}>
          {status}
        </Text>
      ) : null}
    </Pressable>
  );
  if (!pin) return line;
  // 圆点热区跟整行并排、盖在行左边的留白上（不套在行里，点它不会同时进详情）
  return (
    <View>
      {line}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        aria-pressed={on}
        accessibilityLabel={i18n.t(on ? "graph.unpinDot" : "graph.pinDot", { name: node.name })}
        onPress={() => pin(node.step)}
        style={({ pressed }) => [{ position: "absolute", left: 0, top: 0, width: left, height }, pressed ? styles.pressed : null]}
      />
    </View>
  );
}

// ---------- 轨道 ----------

/**
 * 一步的圆点，按执行状态：会话在跑的是 Paseo 侧栏那样的运行蓝转圈（垫一块卡片底色的小圆，轨道线不穿过去），待你处理又在跑的中间点换警告色；
 * 待你处理、停了没合并警告色实心加一圈警告色；此刻可开工主题主色实心；别的中性灰空心（需求没澄清的再淡一点）。
 * 亮起的（链上）放大、空心的描主色，焦点再大一号；范围重叠的另一端描重叠色（转圈的外面套一圈重叠色）。
 */
function NodeDot({ x, y, look, role, lit, focus, paint }: { x: number; y: number; look: NodeLook; role: RowRole | null; lit: boolean; focus?: boolean; paint: Paint }) {
  const overlap = role === "near" ? paint.overlap.near : role === "far" ? paint.overlap.far : null;
  if (look.spin)
    return (
      <>
        {overlap ? <Circle x={x} y={y} r={11} line={2} stroke={overlap} fill={paint.card} /> : null}
        <View
          pointerEvents="none"
          style={{ position: "absolute", left: x - 9, top: y - 9, width: 18, height: 18, borderRadius: 9, backgroundColor: paint.card, alignItems: "center", justifyContent: "center" }}
        >
          <Spinner coreColor={look.core === "orange" ? paint.p.warning : undefined} />
        </View>
      </>
    );
  const big = focus ?? role === "focus";
  const r = big ? 5.5 : lit || role === "near" || role === "far" ? 4.6 : 4;
  const base = look.fill ? (look.ring ? paint.p.warning : paint.p.accent) : look.faint ? mix(paint.dot, paint.card, 0.5) : paint.dot;
  const stroke = overlap ?? (!look.fill && (lit || big) ? paint.lit : base);
  return (
    <>
      {look.ring ? <Circle x={x} y={y} r={r + 3.2} line={1.5} stroke={paint.p.warning} /> : null}
      <Circle x={x} y={y} r={r} line={big ? 2.4 : LINE} stroke={stroke} fill={look.fill ? stroke : paint.card} />
    </>
  );
}

function Circle({ x, y, r, line, stroke, fill }: { x: number; y: number; r: number; line: number; stroke: string; fill?: string }) {
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, borderWidth: line, borderColor: stroke, backgroundColor: fill }}
    />
  );
}

/** 一条线：同一条泳道一根竖条；换泳道是一个只画一侧竖边和底边、一个圆角的框（竖下去、圆角拐弯、横着接到圆点）。 */
function Segment({ x1, y1, x2, y2, color, width }: { x1: number; y1: number; x2: number; y2: number; color: string; width: number }) {
  const half = width / 2;
  if (x1 === x2) return <View pointerEvents="none" style={{ position: "absolute", left: x1 - half, top: y1, width, height: y2 - y1, backgroundColor: color }} />;
  const radius = Math.min(8, Math.abs(x2 - x1) * 0.6, (y2 - y1) * 0.4) + half;
  const right = x2 > x1;
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: Math.min(x1, x2) - (right ? half : 0),
          top: y1,
          width: Math.abs(x2 - x1) + half,
          height: y2 - y1 + half,
          borderColor: color,
          borderBottomWidth: width,
        },
        right ? { borderLeftWidth: width, borderBottomLeftRadius: radius } : { borderRightWidth: width, borderBottomRightRadius: radius },
      ]}
    />
  );
}

/**
 * 范围重叠的虚线：竖段照全局网格切成一列小方块（graphlayout.ts dashes；不用虚线边框，Android 上单边虚线在拐角处会断），
 * ticks 每个 y 往左伸一小段横脚（at 那个长一像素）。
 */
function Dashes({ x, spans, ticks, at, color, width }: { x: number; spans: [number, number][]; ticks: number[]; at?: number | null; color: string; width: number }) {
  const bar = { position: "absolute" as const, backgroundColor: color };
  return (
    <>
      {spans.flatMap(([top, bottom]) =>
        dashes(top, bottom).map(([y0, y1]) => <View key={`d${y0}`} pointerEvents="none" style={[bar, { left: x - width / 2, top: y0, width, height: y1 - y0 }]} />),
      )}
      {ticks.map((y) => {
        const len = y === at ? DASHES.tick + 1 : DASHES.tick;
        return <View key={`t${y}`} pointerEvents="none" style={[bar, { left: x - len, top: y - width / 2, width: len + width / 2, height: width }]} />;
      })}
    </>
  );
}

/**
 * 盖在波次卡片上的轨道层：线平时中性灰，亮起的（悬停圆点的链，没悬停是选中的链）主题主色加粗、画在最上面；
 * 范围重叠虚线三档（graphlayout.ts overlapLines）：没有焦点时同波和实时的柔和警告色 2 像素；有焦点（选中或悬停的步）时无关的退成极淡 1.5 像素，
 * 焦点自己的同波或实时（警告色）、跨波（中性灰）各合成一条 3 像素主干画在最上层，只在焦点和对方处伸横脚，两类并存时跨波的往左错开。
 * 再上面是圆点（重叠描色照焦点那步）。整层不拦点击（box-none），只在每个圆点、双圈上放一块透明的命中区：
 * 桌面悬停预览链和重叠，点了跟点那一行一样（双圈是折叠、展开那一波）；收起的独立子区那个点不接，点标题条就行。
 */
function RailLayer({ rail, rows, onWave }: { rail: Rail; rows: RowsContext; onWave(wave: WaveNo): void }) {
  const { graph, paint, lit } = rows;
  const chain = chainOf(graph, lit.overlap);
  const nodes = new Map(graph.nodes.map((n) => [n.step, n]));
  const byId = new Map(rail.items.map((it) => [it.id, it]));
  const quiet = [] as ReactNode[];
  const loud = [] as ReactNode[];
  for (const edge of rail.collapsed ? [] : rail.edges) {
    const from = byId.get(edge.from)!;
    const to = byId.get(edge.to)!;
    const on = lit.edges.has(edgeKey(edge));
    (on ? loud : quiet).push(
      <Segment key={edgeKey(edge)} x1={laneX(rail, from.trunk ?? from.dot)} y1={from.y} x2={laneX(rail, to.dot)} y2={to.y} color={on ? paint.lit : paint.rail} width={on ? BOLD : LINE} />,
    );
  }
  const lines = overlapLines(rail, graph, lit.overlap);
  const near = rail.width - DASHES.near;
  const faint = lit.overlap !== null;
  if (!rail.collapsed) quiet.push(
    <Dashes key="o:bg" x={near} spans={lines.spans} ticks={lines.ticks} color={faint ? paint.nearFaint : paint.nearSoft} width={faint ? 1.5 : LINE} />,
  );
  const comb = (key: string, x: number, ys: number[], color: string) =>
    ys.length > 1 ? <Dashes key={key} x={x} spans={[[ys[0]!, ys[ys.length - 1]!]]} ticks={ys} at={lines.at} color={color} width={BOLD} /> : null;
  if (!rail.collapsed) loud.push(comb("o:far", lines.near.length ? rail.width - DASHES.far : near, lines.far, paint.overlap.far), comb("o:near", near, lines.near, paint.overlap.near));
  // 折起来的点里有焦点那步的范围重叠对方：双圈描重叠色（跨波的优先）
  const hitBy = (item: { steps: string[] }) =>
    !chain ? null : item.steps.some((s) => chain.far.has(s)) ? paint.overlap.far : item.steps.some((s) => chain.near.has(s)) ? paint.overlap.near : null;
  const dots = rail.items.map((item) => {
    const x = laneX(rail, item.dot);
    const on = lit.items.has(item.id);
    const focus = lit.focus === item.id;
    if (item.kind === "step")
      return <NodeDot key={item.id} x={x} y={item.y} look={nodeLook(nodes.get(item.id)!, rows.runtimes.get(item.id))} role={roleOf(chain, item.id)} lit={on} focus={focus} paint={paint} />;
    const hit = hitBy(item);
    // 收起的独立子区：平时不画（免得像多出一波），被焦点的范围重叠命中才显出重叠色的小双圈
    if (item.kind === "indep")
      return hit ? (
        <View key={item.id} pointerEvents="none">
          <Circle x={x} y={item.y} r={6} line={2} stroke={hit} fill={paint.card} />
          <Circle x={x} y={item.y} r={2.6} line={0} stroke={hit} fill={hit} />
        </View>
      ) : null;
    // 折起来的波次：双圈，平时中性灰，链经过时主题主色，装着焦点的范围重叠对方时描重叠色
    const color = on ? paint.lit : (hit ?? paint.dot);
    return (
      <View key={item.id} pointerEvents="none">
        <Circle x={x} y={item.y} r={focus ? 7.6 : 7} line={focus ? 2.4 : 2} stroke={color} fill={paint.head} />
        <Circle x={x} y={item.y} r={3.4} line={0} stroke={color} fill={color} />
      </View>
    );
  });
  const hover = rows.hoverDot;
  const hits = hover
    ? rail.items
        .filter((item) => item.kind !== "indep")
        .map((item) => (
        <Pressable
          key={`hit:${item.id}`}
          accessible={false}
          onHoverIn={() => hover(item.id, true)}
          onHoverOut={() => hover(item.id, false)}
          onPress={() => (item.wave === null ? rows.press(item.id) : onWave(item.wave))}
          style={{ position: "absolute", left: laneX(rail, item.dot) - HIT / 2, top: item.y - HIT / 2, width: HIT, height: HIT, borderRadius: HIT / 2 }}
        />
      ))
    : null;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, top: 0, width: rail.width, height: rail.height }}>
      {quiet}
      {loud}
      {dots}
      {hits}
    </View>
  );
}
