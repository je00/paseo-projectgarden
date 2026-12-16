// 几层共用的小件：项目进度（栏头、项目行、活跃底行）、进展条、警告色的数、按钮、要你做的事那张卡、折起来的一节、分组的卡片和沉底的已完成。
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { Children, createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  type GestureResponderEvent,
  Platform,
  type PointerEvent,
  Pressable,
  Text,
  View,
} from "react-native";
import {
  type Action,
  type Ask,
  DISPATCH_KINDS,
  type DispatchKind,
  type InboxItem,
  isPlanKind,
  type Layers,
  type OverviewProject,
  sessionReservation,
  type StepRef,
  type StepRow,
  stepRowsOf,
  type Waiting,
} from "../shared/board";
import { AiDraftedTag } from "./ai-drafted";
import { Card, type CardTone, cardStyle } from "./card";
import { byStepTable } from "./confirm";
import { type DispatchAsk, type DispatchStore, useDispatchBusy } from "./dispatch";
import { isTouch, measureIn, useHover, useHovered, usePointerTip } from "./hover";
import { discussWhat, type InboxAsk, inboxLookup, refTarget } from "./inbox-store";
import { AskBadge, AskSummary } from "./question-summary";
import { Scroll, useFold, useOpen, useScroll } from "./memory";
import { barColor, barCounts, barGap } from "./progress-bars";
import {
  type BarPart,
  barParts,
  deployListIn,
  deployJump,
  deployLanding,
  type Dot,
  LONG_FOLD,
  type ProjectProgress as ProjectProgressData,
  projectProgress,
  projectProgressText,
  projectProgressTip,
  stepHome,
} from "./sections";
import { type I18n, type Key, useI18n } from "./i18n";
import { en } from "./i18n/dict";
import { clock, quote } from "./i18n/format";
import { filterTone, LEVEL_SIZE, levelBars, type LevelSize, type Palette, PROJECT_ROW, type Styles, TABS } from "./style";
import { createSpinClock } from "./spin";
import { attachSharedSpin, SPIN_PERIOD_MS } from "./web";
import { advanceAutoDeploy, discussEntry, heldBy, type LiveAgent, type LiveState, type SessionLook } from "./live";
import { AttachedBody } from "./attachment-body";
import { useAttachmentScope } from "./attachment-cards";
import { useHeld, useLive } from "./livefeed";
import {
  busyActionLabel,
  boardMarkdown,
  FIXES,
  CANDIDATE_STEPS,
  lineCount,
  plain,
  type SessionLineKind,
  sessionSubLine,
} from "./words";

/** 选中了哪一层的哪一个。req 也可以是 FIXES、CANDIDATE_STEPS、NONURGENT、DEPLOY（待部署清单）。 */
export interface Selection {
  project?: string;
  req?: string;
  step?: string;
  /** 桌面最右栏那一步所属的项目；手机、go 收的选中不带。 */
  stepProject?: string;
}


export interface Board {
  data: Layers;
  theme: PluginTheme;
  /** 这台主机的 id：项目小图标取色用（照 shared/icons.ts viewKey）。 */
  hostId: string;
  styles: Styles;
  compact: boolean;
  selection: Selection;
  go(selection: Selection): void;
  /** 收件箱：开答复弹窗、办完确认框，或修改待消化的事（client/inbox.tsx）。 */
  askInbox(ask: InboxAsk): void;
  /** 收件箱：撤回待消化的事，先确认。 */
  askReopen(ask: InboxAsk): void;
  /** 起会话：开工、接手、重派、澄清、细化、部署、配置。 */
  dispatch(ask: DispatchAsk): void;
  /** 悬停/聚焦/按下按钮时的意图预热（模型表、重派的步详情）。 */
  prefetch(project: string, kind: DispatchKind, step?: string | null): void;
  /** 正在派的状态（按钮各自订阅，不触发整张看板重渲染）。 */
  dispatchStore: DispatchStore;
  openAgent(agentId: string, reply?: boolean): void;
  reply(action: Action): void;
}

export const BoardContext = createContext(null as Board | null);
export function useBoardContext(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error("BoardContext missing");
  return board;
}

export function projectName(data: Layers, id: string): string {
  return data.projects.find((p) => p.id === id)?.name ?? id;
}

/** 一步在四层数据里的那一行（需求名下、零碎修补、候选里找）。 */
export function stepRowOf(data: Layers, project: string, step: string): StepRow | undefined {
  return stepRowsOf(data.project_details.find((p) => p.id === project)).find((s) => s.step === step);
}

export function stepName(data: Layers, project: string, step: string): string {
  return stepRowOf(data, project, step)?.name ?? step;
}

/**
 * 三格阶梯图标：步骤列表（sm）、步骤详情和模型表（md）都用它，不各自手画；n 是亮几格（简单 1、中等 2、困难 3）。
 * 颜色照 levelBars：简单、中等两档中性灰，困难主字色，空柱在深浅色下都看得见。label 给读屏和悬停（「困难 · 后端」）。
 */
export function Level({ n, p, size = "md", label }: { n: number; p: Palette; size?: LevelSize; label?: string }) {
  const s = LEVEL_SIZE[size];
  const colors = levelBars(n, p);
  return (
    <View
      accessible={Boolean(label)}
      accessibilityLabel={label}
      style={{ flexDirection: "row", alignItems: "flex-end", flexShrink: 0, gap: s.gap, width: s.bar * 3 + s.gap * 2, height: s.heights[2] }}
    >
      {s.heights.map((height, i) => (
        <View key={height} style={{ width: s.bar, height, borderRadius: s.radius, backgroundColor: colors[i] }} />
      ))}
    </View>
  );
}

/** 选中行左边缩在行里的主题主色竖条；tight 是项目栏时间轴里左右收紧的行（styles.tlRow），竖条跟着往左挪。 */
export function OnBar({ on, tight = false }: { on: boolean; tight?: boolean }) {
  const { styles } = useBoardContext();
  return on ? <View style={tight ? styles.tlOnBar : styles.onBar} /> : null;
}

export function overviewOf(
  data: Layers,
  id: string,
): OverviewProject | undefined {
  return [...data.overview.projects, ...data.overview.other_projects].find(
    (p) => p.id === id,
  );
}

/** 等你的事在行上、卡上写的字（waiting.code、action.id：clarify、reply…）；认不得的照写代号。 */
export function waitingLabel(i18n: Pick<I18n, "t">, code: string): string {
  return Object.hasOwn(en.common.waiting, code) ? i18n.t(`common.waiting.${code}` as Key, {} as never) : code;
}

/** 按钮上的字（action.id、派会话的种类：开工、接手、办完…）；认不得的照写代号。 */
export function actionLabel(i18n: Pick<I18n, "t">, id: string): string {
  return Object.hasOwn(en.common.action, id) ? i18n.t(`common.action.${id}` as Key, {} as never) : id;
}

/** 一个项目的待部署清单：看板各处只经这里读 pg 给的那份（照 sections.ts deployListIn）。 */
export function deployListOf(data: Layers, project: string) {
  return deployListIn(data.project_details.find((p) => p.id === project));
}

/** 按项目算的事等着的是什么：「3 步待部署」「还没选部署方式」。步数照已拿到的数据数已合并没部署的。 */
export function projectWaitingWhat(
  i18n: Pick<I18n, "t">,
  data: Layers,
  project: string,
  kind: "deploy" | "configure",
): string {
  if (kind === "configure") return i18n.t("parts.waitingWhat.configure");
  const merged = deployListOf(data, project).total;
  return merged ? i18n.t("parts.waitingWhat.deploy", { count: merged }) : i18n.t("parts.waitingWhat.deployAny");
}

/** 一步挂在哪条需求下；零碎修补没有需求。 */
export function stepReq(
  data: Layers,
  project: string,
  step: string,
): string | null {
  const home = stepHome(data, project, step);
  return home === FIXES || home === CANDIDATE_STEPS ? null : home;
}

/** 项目行「部署中」那行：点了开这个项目的待部署清单（不连带点开整行）。 */
export function DeployingPress({
  project,
  compact,
  go,
  data,
  children,
}: {
  project: string;
  compact: boolean;
  go: Board["go"];
  data: Layers;
  children: ReactNode;
}) {
  const i18n = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("parts.active.deployingPress")}
      hitSlop={8}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        go(deployLanding(project, deployListOf(data, project), compact));
      }}
    >
      {children}
    </Pressable>
  );
}

// ---------- 进展 ----------

/**
 * 进度条本身（不带数）：做完（满成功色）、已合并待部署或待发布（浅一档成功色，跟做完那段隔 1px）、其余（灰）三段；
 * 给了 release（部署、发布都开）是四段：已落地、待发布、待部署、其余，段间 1px 分隔。各段是独立的块（照 client/progress-bars.ts barParts），0 步的段不画。
 * fill：铺满这一行剩下的宽，不然固定 width。
 */
export function ProgressBar({
  done,
  merged = 0,
  total,
  release,
  width = 120,
  fill = false,
}: {
  done: number;
  merged?: number;
  total: number;
  /** 部署、发布都开时等发布的步数（merged 只算等部署）；没给画三段。 */
  release?: number;
  width?: number;
  fill?: boolean;
}) {
  const { styles } = useBoardContext();
  return (
    <View
      style={{
        ...(fill ? { flex: 1, minWidth: 40 } : { width, flexShrink: 0 }),
        height: 6,
        borderRadius: 3,
        backgroundColor: styles.p.gray,
        overflow: "hidden",
        flexDirection: "row",
      }}
    >
      {barParts(done, merged, total, release).map((part, index, parts) => (
        <View
          key={part.kind}
          style={{
            width: `${part.share * 100}%`,
            height: 6,
            backgroundColor: barColor(styles.p, part.kind),
            ...(barGap(parts, index) ? { borderLeftWidth: 1, borderLeftColor: styles.p.gray } : null),
          }}
        />
      ))}
    </View>
  );
}

/** 读屏念的进度：给了 release（部署、发布都开）分开念待部署、待发布。 */
function progressA11y(i18n: I18n, done: number, merged: number, total: number, release?: number): string {
  if (release !== undefined && (merged || release)) return i18n.t("sections.progress.a11yStages", { done, merged, release, total });
  return merged ? i18n.t("parts.progress.a11yMerged", { done, merged, total }) : i18n.t("parts.progress.a11y", { done, total });
}

/**
 * 一行里的进展：三段条（ProgressBar）后面「28/40」。项目栏需求行用。
 * fill：条铺满这一行剩下的宽，不然固定 width。
 */
export function Progress({
  done,
  merged = 0,
  total,
  release,
  width = 120,
  numWidth,
  fill = false,
}: {
  done: number;
  merged?: number;
  total: number;
  /** 部署、发布都开时等发布的步数（照 ProgressBar）。 */
  release?: number;
  width?: number;
  /** 数占固定的宽、靠右，上下行的条才对得齐。 */
  numWidth?: number;
  fill?: boolean;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <View
      accessibilityLabel={progressA11y(i18n, done, merged, total, release)}
      style={[styles.row, { gap: 8 }, fill ? { flex: 1, alignSelf: "stretch" } : null]}
    >
      <ProgressBar done={done} merged={merged} total={total} release={release} width={width} fill={fill} />
      <Text
        numberOfLines={1}
        style={[
          styles.num,
          { flexShrink: 0 },
          numWidth ? { minWidth: numWidth, textAlign: "right" } : null,
        ]}
      >
        {done}/{total}
      </Text>
    </View>
  );
}

/** 需求栏栏头那根条：色条多粗（筛着的那段加粗）、每段按得到的高（色条上下留的透明边也算）、只占 1 步的段至少多宽。 */
const REQ_BAR = { height: 6, bold: 9, hit: 20, minSegment: 14 };

/** 条上的一段：哪段、几步（定宽）、悬浮和读屏念的那句、动作提示（只有一段时没有）。 */
export interface BarSegment {
  kind: BarPart["kind"];
  count: number;
  text: string;
  hint: string | null;
}

/**
 * 需求栏栏头标题下、标签上的「[三段条] N/M」：样式跟项目栏需求行的条对齐（从左到右满成功色、浅成功色、灰），切到「需求说明」也在。
 * 有两段以上时点一段在「步骤」页只看这一段（onPress 收这一段，再点取消、点别的段换过去，照 sections.ts pressPart）；
 * 筛着时这段加粗、外圈同色描边，别的段压暗。只有一段时只能悬浮，点了没反应。各段照 FilterSegment。
 */
export function FilterBar({
  segments,
  done,
  merged,
  release,
  total,
  filter,
  scope,
  onPress,
}: {
  segments: BarSegment[];
  done: number;
  merged: number;
  /** 部署、发布都开时等发布的步数（merged 只算等部署）。 */
  release?: number;
  total: number;
  filter: BarPart["kind"] | null;
  scope: string;
  onPress(kind: BarPart["kind"]): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const clickable = segments.length > 1;
  return (
    <View style={[styles.row, { flex: 1, gap: 8, minHeight: REQ_BAR.hit }]}>
      <View style={{ flex: 1, minWidth: 40, flexDirection: "row", alignItems: "center", gap: 2, height: REQ_BAR.hit }}>
        {segments.map((segment, index) => (
          <FilterSegment
            key={segment.kind}
            segment={segment}
            hoverKey={`bar:${scope}:${segment.kind}`}
            first={index === 0}
            final={index === segments.length - 1}
            look={!filter ? "plain" : filter === segment.kind ? "on" : "dim"}
            onPress={clickable ? () => onPress(segment.kind) : undefined}
          />
        ))}
      </View>
      <Text numberOfLines={1} accessibilityLabel={progressA11y(i18n, done, merged, total, release)} style={[styles.num, { flexShrink: 0 }]}>
        {done}/{total}
      </Text>
    </View>
  );
}

/**
 * 条上的一段：宽按步数分，至少 REQ_BAR.minSegment；按得到的是整段 REQ_BAR.hit 高，色条居中。读屏念那句加动作提示；
 * 桌面上指针停上来出气泡（照 client/hover.tsx，触屏跳过），能点的色条加粗。筛着的（on）加粗、外圈描一道同色深一档的边
 * （跟色条隔一道页面底色），压暗的（dim）淡下去、指针停上来亮一些。
 */
function FilterSegment({
  segment,
  hoverKey,
  first,
  final,
  look,
  onPress,
}: {
  segment: BarSegment;
  hoverKey: string;
  first: boolean;
  final: boolean;
  look: "plain" | "on" | "dim";
  onPress?: () => void;
}) {
  const { styles } = useBoardContext();
  const hover = useHover();
  const hovered = useHovered(hoverKey);
  const ref = useRef(null as View | null);
  const { kind, count, text, hint } = segment;
  const p = styles.p;
  const color = kind === "rest" && look === "on" ? p.dotMuted : barColor(p, kind);
  const events = hover
    ? {
        onPointerEnter: (event: PointerEvent) => {
          if (isTouch(event)) return;
          hover.store.enter(hoverKey);
          measureIn(ref.current, hover.root.current, (anchor) =>
            hover.store.showTip({ key: hoverKey, anchor, line: text, hint: hint ?? undefined, color: kind === "rest" ? p.dotMuted : color }),
          );
        },
        onPointerLeave: () => hover.store.leave(hoverKey),
      }
    : null;
  const bold = look === "on" || (hovered && !!onPress);
  const radius = REQ_BAR.height / 2;
  const fill = (
    <View
      style={{
        height: bold ? REQ_BAR.bold : REQ_BAR.height,
        backgroundColor: color,
        borderTopLeftRadius: first || look === "on" ? radius : 0,
        borderBottomLeftRadius: first || look === "on" ? radius : 0,
        borderTopRightRadius: final || look === "on" ? radius : 0,
        borderBottomRightRadius: final || look === "on" ? radius : 0,
      }}
    />
  );
  const box = {
    flexGrow: count,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: REQ_BAR.minSegment,
    height: REQ_BAR.hit,
    justifyContent: "center" as const,
    opacity: look === "dim" ? (hovered ? 0.58 : 0.22) : 1,
  };
  const body =
    look === "on" ? (
      <View style={{ borderWidth: 1.5, borderColor: filterTone(p, kind).ring, borderRadius: radius + 3, padding: 1.5 }}>{fill}</View>
    ) : (
      fill
    );
  const label = hint ? `${text}, ${hint}` : text;
  if (!onPress)
    return (
      <View ref={ref} collapsable={false} accessible accessibilityLabel={label} {...events} style={box}>
        {body}
      </View>
    );
  return (
    <Pressable
      ref={ref}
      collapsable={false}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: look === "on" }}
      {...events}
      onPress={onPress}
      style={box}
    >
      {body}
    </Pressable>
  );
}

// ---------- 项目进度：按需求计数 ----------

/** 项目进度的悬停细账：有需求才出（照 sections.ts projectProgressTip），桌面才有、触屏不出。 */
function useProgressTip(key: string, progress: ProjectProgressData) {
  const i18n = useI18n();
  return usePointerTip(key, () => (progress.kind === "reqs" ? { progress: projectProgressTip(i18n, progress) } : null));
}

function useProjectProgress(project: string) {
  const i18n = useI18n();
  const { data } = useBoardContext();
  const progress = projectProgress(data.project_details.find((p) => p.id === project));
  return { progress, text: projectProgressText(i18n, progress) };
}

/**
 * 项目栏头的进度（照 sections.ts projectProgress）：一道细的三段需求条，右边「53/66 需求 · 180 步」；桌面在标题正下方、想法输入框上面，
 * 手机在顶行左端。主数清晰、不缩；「· 180 步」淡一档，窄栏放不下时只缩它；0 步不写步数，0 需求只写「还没有需求」、不画条。
 * 桌面指针停上来出需求、步骤两行细账。
 */
export function ProjectHeadProgress({ project }: { project: string }) {
  const { styles } = useBoardContext();
  const { progress, text } = useProjectProgress(project);
  const tip = useProgressTip(`progress:head:${project}`, progress);
  return (
    <View
      ref={tip.ref}
      collapsable={false}
      {...tip.events}
      accessible
      accessibilityLabel={text.a11y}
      style={[styles.row, { gap: 8, minWidth: 0, alignSelf: "stretch" }]}
    >
      {progress.kind === "reqs" ? (
        <ProgressBar {...barCounts(progress.reqs, { no_deploy: progress.noDeploy, no_release: progress.noRelease })} fill />
      ) : null}
      <Text numberOfLines={1} style={[progress.kind === "reqs" ? styles.headNum : styles.eyebrow, { flexShrink: 0 }]}>
        {text.main}
      </Text>
      {text.sub ? (
        <>
          <Text style={styles.eyebrowSep}>·</Text>
          <Text numberOfLines={1} style={[styles.eyebrow, { flexShrink: 1, fontVariant: ["tabular-nums"] }]}>
            {text.sub}
          </Text>
        </>
      ) : null}
    </View>
  );
}

/**
 * 图标条名片上的进度：三段需求条（满成功色已部署或已完成、浅成功色待部署、灰其余）铺满行宽，右端「53/66 需求 · 180 步」（0 步不写步数）。
 * 0 需求只写「还没有需求」。
 */
export function ProjectProgressRow({ project }: { project: string }) {
  const { styles } = useBoardContext();
  const { progress, text } = useProjectProgress(project);
  if (progress.kind === "none")
    return (
      <Text numberOfLines={1} style={styles.small}>
        {text.main}
      </Text>
    );
  const { reqs } = progress;
  return (
    <View accessible accessibilityLabel={text.a11y} style={[styles.row, { gap: 8, alignSelf: "stretch" }]}>
      <ProgressBar {...barCounts(reqs, { no_deploy: progress.noDeploy, no_release: progress.noRelease })} fill />
      <Text numberOfLines={1} style={[styles.headNum, { flexShrink: 0 }]}>
        {text.main}
        {text.sub ? <Text style={{ color: styles.eyebrow.color }}>{` · ${text.sub}`}</Text> : null}
      </Text>
    </View>
  );
}

/**
 * 项目行下面的活跃底行（照项目栏需求行的 RunningLine）：有步在跑，运行蓝转圈「进行中 N 步」，点了只有一步到那一步、几步到项目，
 * 桌面指针停上来列出在跑的步；在部署，浅成功色转圈「部署中」，点了开待部署清单（DeployingPress）。都没有不画、不占行。small：桌面左栏的小一号；
 * single：项目行只写一句，有步在跑时不再写「部署中」。
 */
export function ProjectActiveLines({ project, small = false, single = false }: { project: OverviewProject; small?: boolean; single?: boolean }) {
  const i18n = useI18n();
  const { styles, go, data, compact } = useBoardContext();
  const running = project.running_count ?? 0;
  const steps = project.running_steps ?? [];
  const label = i18n.t("parts.active.running", { count: running });
  const tip = usePointerTip(`running:${project.id}`, () =>
    steps.length ? { running: { head: label, steps: steps.map((s) => s.name) } } : null,
  );
  if (!running && !project.deploying) return null;
  const font = [styles.status, { flexShrink: 1 }, small ? { fontSize: 12 } : null];
  const only = steps.length === 1 ? steps[0] : undefined;
  return (
    <View style={{ gap: 4 }}>
      {running ? (
        <Pressable
          ref={tip.ref}
          collapsable={false}
          {...tip.events}
          accessibilityRole="link"
          accessibilityLabel={only ? i18n.t("parts.active.runningOne", { name: only.name }) : label}
          hitSlop={4}
          style={[styles.row, { gap: 6, alignSelf: "flex-start" }]}
          onPress={(event: GestureResponderEvent) => {
            event.stopPropagation();
            go(only ? { project: project.id, req: only.req ?? FIXES, step: only.step } : { project: project.id });
          }}
        >
          <Spinner />
          <Text numberOfLines={1} style={[...font, { color: styles.p.infoText }]}>
            {label}
          </Text>
        </Pressable>
      ) : null}
      {project.deploying && !(single && running) ? (
        <DeployingPress project={project.id} compact={compact} go={go} data={data}>
          <View style={[styles.row, { gap: 6, alignSelf: "flex-start" }]}>
            <Spinner tone="teal" />
            <Text numberOfLines={1} style={[...font, { color: styles.p.mergedText }]}>
              {i18n.t("common.status.deploying")}
            </Text>
          </View>
        </DeployingPress>
      ) : null}
    </View>
  );
}

export function Badge({ count }: { count: number }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  if (!count) return null;
  return (
    <View style={styles.badge} accessibilityLabel={i18n.t("parts.badge.a11y", { count })}>
      <Text style={styles.badgeText}>{count}</Text>
    </View>
  );
}

export type SquareKind = "run" | "started" | "ready" | "blocked" | "later" | "merged" | "done";

/** 需求层步前面的小方块；步的详情里前置步、后续步也用。 */
export function Square({ kind }: { kind: SquareKind }) {
  const { styles } = useBoardContext();
  const p = styles.p;
  const base = { width: 10, height: 10, borderRadius: 2 };
  if (kind === "run")
    return <View style={[base, { backgroundColor: p.info }]} />;
  if (kind === "started")
    return <View style={[base, { backgroundColor: p.accentBorder }]} />;
  if (kind === "ready")
    return <View style={[base, { borderWidth: 1.5, borderColor: p.accent }]} />;
  if (kind === "blocked")
    return (
      <View
        style={[base, { borderWidth: 1.5, borderColor: styles.muted.color }]}
      />
    );
  // 已合并等部署：实心清晰成功色（mergedText）；满成功色只给做完的
  if (kind === "merged")
    return <View style={[base, { backgroundColor: p.mergedText }]} />;
  if (kind === "done")
    return <View style={[base, { backgroundColor: p.success }]} />;
  return <View style={[base, { backgroundColor: p.gray }]} />;
}

/**
 * 转圈，跟 Paseo 侧栏的一个样（探路时量的）：14 像素的盒，12 像素 1 像素边的底环（透明度 0.3）和只着色上边的弧（0.9），
 * 900 毫秒一圈，中间 6 像素实心点。进行中（tone blue）运行蓝（跟 Paseo 侧栏同色）、部署中（tone teal）成功色字色。
 * 全插件的转圈跟 Paseo 原生运行环同频同相（SpinRing 的共享时钟），系统开了「减弱动态效果」不转。占原来小方块的位置。
 * 时间轴节点（client/stages.tsx Rail）另给盒 size、外环 ring、圆点 core 的大小（style.ts RAIL_NODE）和圆点色 coreColor，
 * 环、点按整数坐标摆在盒正中（尺寸同奇偶）。项目栏时间轴的园艺图标节点给 children（中间画它、不画圆点）和外环边宽 ringW（GARDEN_NODE）。
 */
export function Spinner({ tone = "blue", ...rest }: { tone?: "blue" | "teal" } & Omit<SpinRingProps, "color">) {
  const { styles } = useBoardContext();
  const color = tone === "teal" ? styles.p.mergedText : styles.p.info;
  return <SpinRing color={color} {...rest} />;
}

interface SpinRingProps {
  color: string;
  label?: string;
  size?: number;
  ring?: number;
  ringW?: number;
  core?: number;
  coreColor?: string;
  /** false：不画转的弧，画一圈同大的静态实环（侧栏行尾只有等回话时）。 */
  spinning?: boolean;
  children?: ReactNode;
}

/** 手机原生端的共享时钟：所有转圈转同一个值（网页端用不着，一直是 0）。 */
const nativeTurn = new Animated.Value(0);
const nativeRotate = nativeTurn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
let nativeLoop: Animated.CompositeAnimation | null = null;
const nativeClock = createSpinClock({
  start() {
    nativeTurn.setValue(0);
    nativeLoop = Animated.loop(
      Animated.timing(nativeTurn, { toValue: 1, duration: SPIN_PERIOD_MS, easing: Easing.linear, useNativeDriver: Platform.OS !== "web" }),
    );
    nativeLoop.start();
  },
  stop() {
    nativeLoop?.stop();
    nativeLoop = null;
    nativeTurn.setValue(0);
  },
  watch(set) {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((still) => live && set(still));
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", set);
    return () => {
      live = false;
      sub.remove();
    };
  },
});

/**
 * 转圈本身（Spinner 的画法），颜色由调用方给：不在看板页里的地方（侧栏「项目」行尾，client/sidebar-runs.tsx）拿不到 BoardContext 时用它。
 * 网页端弧挂宿主同款的 Web Animations（client/web.ts attachSharedSpin，钉在页面时间轴零点，跟 Paseo 原生运行环同相）；
 * 手机原生端（或不能 animate 的节点）挂共享时钟 nativeClock。卸载、停转时摘下。
 */
export function SpinRing({ color, label, size = 14, ring = 12, ringW = 1, core = 6, coreColor, spinning = true, children }: SpinRingProps) {
  const arc = useRef<View>(null);
  useEffect(() => {
    if (!spinning) return;
    return attachSharedSpin(arc.current) ?? nativeClock.retain();
  }, [spinning]);
  const at = (d: number) => ({ position: "absolute" as const, width: d, height: d, borderRadius: d / 2, left: (size - d) / 2, top: (size - d) / 2 });
  const outer = { ...at(ring), borderWidth: ringW };
  return (
    <View accessible={!!label} accessibilityLabel={label} style={{ width: size, height: size, flexShrink: 0 }}>
      {spinning ? (
        <>
          <View style={[outer, { borderColor: color, opacity: 0.3 }]} />
          <Animated.View ref={arc} style={[outer, { borderColor: "transparent", borderTopColor: color, opacity: 0.9, transform: [{ rotate: nativeRotate }] }]} />
        </>
      ) : (
        <View style={[outer, { borderColor: color, opacity: 0.55 }]} />
      )}
      {children ? (
        <View style={{ position: "absolute", left: 0, top: 0, width: size, height: size, alignItems: "center", justifyContent: "center" }}>{children}</View>
      ) : (
        <View style={[at(core), { backgroundColor: coreColor ?? color }]} />
      )}
    </View>
  );
}

/** Paseo 会话状态字的颜色：等回话警告色、进行中运行蓝、出错危险色、本轮结束成功色、空闲灰（都是对比度够的字色）。 */
export function liveColor(styles: Styles, state: LiveState): string {
  if (state === "wait") return styles.p.warningText;
  if (state === "run") return styles.p.infoText;
  if (state === "error") return styles.p.dangerText;
  if (state === "finished") return styles.p.successText;
  return styles.muted.color;
}

/**
 * 时间轴行底下的一行子行（开发段的进行中、本轮结束、会话空闲、待部署，想法段的立项会话，立项段的澄清、细化会话都用它）：
 * 左边 14 × 18 的图标槽（styles.subSlot，转圈、圆点在里面居中），字 13 号 18 行高、窄栏里最多折两行；顶齐排，
 * 图标对着第一行字的中线，几行子行的图标竖着一列、字左缘齐平。
 */
export function SubLine({
  icon,
  text,
  color,
  label,
  tail,
  onPress,
}: {
  icon: ReactNode;
  text: string;
  color: string;
  /** 读屏念的；不给念 text。 */
  label?: string;
  /** 字后面不收缩的一样（自动会话的「AI 拟定」）：放不下时字先截。 */
  tail?: ReactNode;
  onPress(event: GestureResponderEvent): void;
}) {
  const { styles } = useBoardContext();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} style={[styles.row, { alignItems: "flex-start", gap: 6 }]} onPress={onPress}>
      <View style={styles.subSlot}>{icon}</View>
      <Text numberOfLines={2} style={[styles.status, { color, lineHeight: PROJECT_ROW.headLine, flexShrink: 1 }]}>
        {text}
      </Text>
      {tail}
    </Pressable>
  );
}

/** 子行图标槽里的 8 见方小圆点。 */
export function SubDot({ color }: { color: string }) {
  const { styles } = useBoardContext();
  return <View style={[styles.dot, { width: 8, height: 8, backgroundColor: color }]} />;
}

/**
 * 立项、澄清、细化会话的子行（照 words.ts sessionSubLine）：在跑转圈运行蓝字，等你回话警告色点、本轮结束成功色点、会话空闲灰点、出错危险色点，
 * 字跟点同色；勾了自动派的会话字后面带「AI 拟定」（client/ai-drafted.tsx）。点了跳进那个会话，不抢整行的点击（整行开需求详情、展开想法）。
 */
export function SessionSubLine({ kind, session }: { kind: SessionLineKind; session: SessionLook }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const line = sessionSubLine(i18n, kind, session.state, session);
  const color = liveColor(board.styles, line.state);
  const open = (event: GestureResponderEvent) => {
    event.stopPropagation();
    board.openAgent(session.id, line.state === "wait");
  };
  return (
    <SubLine
      icon={line.spin ? <Spinner /> : <SubDot color={color} />}
      text={line.text}
      color={color}
      label={i18n.t(line.state === "wait" ? "common.live.replyA11y" : "common.live.goA11y", { title: session.title || session.id })}
      tail={session.auto ? <AiDraftedTag on="session" tipKey={`ai-drafted:session:${session.id}`} color={board.styles.muted.color} onPress={open} /> : null}
      onPress={open}
    />
  );
}

/** 「待答 N 题」小签（看板上的 N 照轮次的题数）：警告色淡底细边警告色字，不收缩、不折行。 */
export function AskTag({ count }: { count: number }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const p = styles.p;
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: 7, borderRadius: 10, borderWidth: 1, borderColor: p.warningBorder, backgroundColor: p.warningTint }}>
      <Text numberOfLines={1} style={[styles.status, { color: p.warningText, fontWeight: "600", lineHeight: PROJECT_ROW.headLine - 2 }]}>
        {i18n.t("questions.left", { count })}
      </Text>
    </View>
  );
}

/**
 * 需求行停在提问卡上：单行「待答 N 题 + 澄清中：会话名」，签不折行、会话名放不下省略号截断；点了进那个会话。
 * 状态词照会话的 pg.kind（细化的写「细化中」，手动开的写「进行中」）。name 给了写它不写会话名（单步细化写步名）。
 */
export function AskLine({ ask, name: shown }: { ask: Pick<Ask, "agent" | "count" | "session">; name?: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const kind = useLive((snapshot) => snapshot.agents.get(ask.agent)?.labels["pg.kind"] ?? null);
  const name = shown || ask.session || ask.agent;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={i18n.t("common.live.replyA11y", { title: name })}
      style={[board.styles.row, { gap: 6, minWidth: 0 }]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        board.openAgent(ask.agent);
      }}
    >
      <AskTag count={ask.count} />
      <Text numberOfLines={1} style={[board.styles.status, { color: board.styles.p.warningText, flexShrink: 1, minWidth: 0 }]}>
        {`${busyActionLabel(i18n, kind as DispatchKind | null)}${i18n.t("common.punct.colon")}${name}`}
      </Text>
    </Pressable>
  );
}

/**
 * 跳到会话的紧凑按钮：停在批准、提问上写「回话」（警告色淡底细边，跟要你做的事一个样），其余写「前往会话」（灰框）。
 * 不抢整行的点击（整行开步骤详情）。只给快照里还在的会话，归档了的不给（跳过去是死页）。
 */
export function GoButton({ agent, wait }: { agent: Pick<LiveAgent, "id" | "title">; wait: boolean }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const title = agent.title ?? agent.id;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t(wait ? "common.live.replyA11y" : "common.live.goA11y", { title })}
      hitSlop={6}
      style={wait ? [styles.button, styles.buttonWarn] : styles.busy}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        board.openAgent(agent.id, wait);
      }}
    >
      <Text numberOfLines={1} style={wait ? [styles.buttonText, styles.buttonWarnText] : styles.busyText}>
        {wait ? i18n.t("common.action.reply") : i18n.t("common.live.go")}
      </Text>
    </Pressable>
  );
}

/**
 * 步骤列表上会话在跑的步（单步细化）：行尾运行蓝淡底细边的「细化中」（派去开工、还没领下来的写「进行中」），点了进那个会话，
 * 不抢整行的点击。
 */
export function RunningGoButton({ agent, label }: { agent: Pick<LiveAgent, "id" | "title">; label: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("common.live.goA11y", { title: agent.title ?? agent.id })}
      hitSlop={6}
      style={[styles.busy, styles.busyRun]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        board.openAgent(agent.id);
      }}
    >
      <Text numberOfLines={1} style={[styles.busyText, styles.busyRunText]}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 细化中的需求（实时叠加层挪回立项段的，行的 session_id 是在拆它的规划会话）：需求详情零步卡片上灰框的「细化中」，点了进那个会话
 * （时间轴的需求行上是 SessionSubLine）。
 */
export function DetailingButton({ agentId }: { agentId: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const title = useLive((snapshot) => snapshot.agents.get(agentId)?.title ?? null) ?? agentId;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("common.live.goA11y", { title })}
      style={styles.busy}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        board.openAgent(agentId);
      }}
    >
      <Text numberOfLines={1} style={styles.busyText}>
        {i18n.t("common.status.detailing")}
      </Text>
    </Pressable>
  );
}

// ---------- 按钮 ----------

export function isDispatch(id: string): id is DispatchKind {
  return (DISPATCH_KINDS as readonly string[]).includes(id);
}

/** 鼠标停在起会话按钮上这么久才算有意点，顺手预热模型表和重派的步详情；划过不发请求。 */
const HOVER_INTENT_MS = 80;

type SetTimeout = typeof setTimeout;
type HoverTimer = ReturnType<SetTimeout>;

export function useActionPrefetch(
  kind: DispatchKind | null,
  project: string,
  step: string | undefined,
  prefetch: Board["prefetch"],
) {
  const timer = useRef(null as HoverTimer | null);
  const latest = useRef({ kind, project, step, prefetch });
  latest.current = { kind, project, step, prefetch };

  const cancel = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const fire = useCallback(() => {
    cancel();
    const cur = latest.current;
    if (cur.kind) cur.prefetch(cur.project, cur.kind, cur.step);
  }, [cancel]);

  const hover = useCallback(() => {
    if (!latest.current.kind || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const cur = latest.current;
      if (cur.kind) cur.prefetch(cur.project, cur.kind, cur.step);
    }, HOVER_INTENT_MS);
  }, []);

  useEffect(() => cancel, [cancel]);

  return useMemo(() => {
    if (!kind) return {};
    return Platform.OS === "web"
      ? { onPointerEnter: hover, onPointerLeave: cancel, onFocus: fire }
      : { onTouchStart: fire };
  }, [kind, hover, cancel, fire]);
}

/** 收件箱按钮要开的那件事；不是收件箱的按钮、缺短名或版本的是 null。 */
function inboxAskOf(data: Layers, action: Action, project: string, where: string, known?: Pick<InboxAsk, "prompt" | "questions">): InboxAsk | null {
  const kind = action.id === "inbox-respond" ? "ask" : action.id === "inbox-done" ? "todo" : null;
  if (!kind || !action.inbox || !action.rev) return null;
  const found = known ?? inboxLookup(data, project, action.inbox);
  return { project, where, inbox: action.inbox, rev: action.rev, kind, prompt: found?.prompt ?? "", questions: found?.questions ?? null };
}

/**
 * 行上、卡上的按钮。「答复」开答复弹窗，「办完」开办完确认框（都只写计划仓）；「回话」跳到那个会话；别的起会话。
 * 同一件事有会话进行中时，按钮换成灰框的「澄清中」「重派中」这类（照 words.ts busyActionLabel），点了跳到那个会话；正在派时变灰点不了。
 * label 换掉按钮上的字（确认框标题跟着换），比如候选页只剩待决策时的「重新分流」；进行中的字不换。
 * 自动推进接管部署时（client/live.ts advanceAutoDeploy），「部署」换成次要描边的「手动部署」，点了先弹提醒框。
 */
export function ActionButton({
  action,
  project,
  where,
  ask,
  label: shown,
}: {
  action: Action;
  project: string;
  where: string;
  /** 卡片上已有的事项全文和提问卡（没给的照短名找）。 */
  ask?: Pick<InboxAsk, "prompt" | "questions">;
  label?: string;
}) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const kind = isDispatch(action.id) ? action.id : null;
  const step = kind === "detail" && action.step ? stepRowOf(board.data, project, action.step) : undefined;
  const reqId = step ? step.req : action.req;
  const req = reqId && isPlanKind(kind ?? undefined)
    ? board.data.project_details.find((item) => item.id === project)?.requirements.find((item) => item.req === reqId)
    : undefined;
  const reservation = kind ? sessionReservation({ kind, project, req: reqId, step: action.step }, req) : null;
  const holder = useLive((snapshot) => (reservation ? heldBy(snapshot, reservation).holder : null));
  // 自动推进接管部署时，部署降成次要描边的「手动部署」，点了先提醒（dispatch.tsx 的提醒框）
  const manual = useLive((snapshot) => kind === "deploy" && Boolean(advanceAutoDeploy(snapshot, project)));
  const pending = useDispatchBusy(board.dispatchStore, holder ? null : reservation);
  const intent = useActionPrefetch(holder ? null : kind, project, action.step, board.prefetch);
  // 开工、接手、部署是主操作（主题主色实底）；别的是等你处理的事（警告色淡底细边）
  const primary = (kind === "start" || kind === "resume" || kind === "deploy");
  // 配发布方式是常驻入口、不是等你处理的事：次要描边
  const entry = kind === "configure-release";
  const tone = manual ? styles.buttonPlain : entry ? styles.buttonPlain : primary ? styles.buttonPrimary : styles.buttonWarn;
  const toneText = manual ? styles.buttonPlainText : entry ? styles.buttonPlainText : primary ? styles.buttonPrimaryText : styles.buttonWarnText;
  const label = shown ?? (manual ? i18n.t("common.action.manualDeploy") : actionLabel(i18n, action.id));
  // 收件箱的事：等你答复开提问卡，等你去办开办完确认框（行上的按钮只带短名，全文和提问卡到等你的事、待跟进里找）
  const inbox = inboxAskOf(board.data, action, project, where, ask);
  if ((action.id === "inbox-respond" || action.id === "inbox-done") && !inbox) return null;
  if (action.id === "stopped-unmerged" && !action.session_id) return null;
  if (holder) {
    const sessionLabel = kind === "clarify"
      ? i18n.t("common.live.goA11y", { title: holder.title ?? holder.agentId })
      : i18n.t("parts.button.holder", { title: quote(i18n, holder.title ?? "") });
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={sessionLabel}
        style={styles.busy}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          board.openAgent(holder.agentId);
        }}
      >
        <Text numberOfLines={1} style={styles.busyText}>
          {busyActionLabel(i18n, kind)}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      {...intent}
      accessibilityRole="button"
      accessibilityLabel={i18n.t("parts.button.a11y", { action: label, where: (inbox && plain(inbox.prompt).split("\n")[0]) || where })}
      accessibilityState={{ disabled: pending, busy: pending }}
      disabled={pending}
      style={[
        styles.button,
        tone,
        pending ? { opacity: 0.5 } : null,
      ]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        if (inbox) board.askInbox(inbox);
        else if (action.id === "reply") board.reply(action);
        else if (action.id === "stopped-unmerged" && action.session_id) board.openAgent(action.session_id);
        else if (kind && reservation) {
          board.dispatch({
            kind,
            label,
            project,
            req: action.req ?? null,
            step: action.step ?? null,
            reservation,
            // 弹框标题写冲哪儿去的：冲一步的写步名（需求卡上的「重派」写卡住的那一步），部署、配置按项目算，写项目名
            where: action.step
              ? stepName(board.data, project, action.step)
              : kind === "deploy" || kind === "configure"
                ? projectName(board.data, project)
                : where,
            // 开工、接手的弹框里写这一步的困难原因
            hits: byStepTable(kind) && action.step ? (stepRowOf(board.data, project, action.step)?.hits ?? null) : null,
            // 部署的弹框里列本次部署带哪些步
            deploy: kind === "deploy" ? deployListOf(board.data, project).groups : undefined,
          });
        }
      }}
    >
      <Text numberOfLines={1} style={[styles.buttonText, toneText]}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 收件箱一件事旁的「讨论」（等你答复、等你去办、待跟进、待消化的卡片上，跟原来的按钮并排，原来的照常能点）：没有讨论会话时是次按钮，
 * 点了走统一派发确认框，派出去后直接跳进新会话；这件事有没归档的讨论会话时原地换成「讨论中」（在跑）、「回话」（停在提问卡、等批准，
 * 警告色）或「前往会话」（空闲、本轮结束、出错），点了直达那个会话。ghost：待消化卡片底下那排灰底按钮的样子。
 */
export function DiscussButton({ project, inbox, what, ghost = false }: { project: string; inbox: string; what: string; ghost?: boolean }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const reservation = useMemo(() => sessionReservation({ kind: "discuss", project, inbox }), [project, inbox]);
  const session = useLive((snapshot) => discussEntry(snapshot, project, inbox));
  const pending = useDispatchBusy(board.dispatchStore, session ? null : reservation);
  const intent = useActionPrefetch(session ? null : "discuss", project, undefined, board.prefetch);
  if (session) {
    const wait = session.state === "wait";
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={i18n.t(wait ? "common.live.replyA11y" : "common.live.goA11y", { title: session.title ?? session.id })}
        hitSlop={6}
        style={wait ? [styles.button, styles.buttonWarn] : styles.busy}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          board.openAgent(session.id, wait);
        }}
      >
        <Text numberOfLines={1} style={wait ? [styles.buttonText, styles.buttonWarnText] : styles.busyText}>
          {wait ? i18n.t("common.action.reply") : session.state === "run" ? busyActionLabel(i18n, "discuss") : i18n.t("common.live.go")}
        </Text>
      </Pressable>
    );
  }
  const label = actionLabel(i18n, "discuss");
  return (
    <Pressable
      {...intent}
      accessibilityRole="button"
      accessibilityLabel={i18n.t("parts.button.a11y", { action: label, where: what })}
      accessibilityState={{ disabled: pending, busy: pending }}
      disabled={pending}
      style={[ghost ? styles.ghost : [styles.button, styles.buttonPlain], pending ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        board.dispatch({ kind: "discuss", label, project, inbox, where: what, reservation });
      }}
    >
      <Text numberOfLines={1} style={ghost ? styles.ghostText : [styles.buttonText, styles.buttonPlainText]}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 收件箱一件事开讨论（弹窗底栏的「讨论」：等你去办的文字弹窗、答复提问卡经 client/screens.tsx 挂的派法）：带着没交的草稿开统一派发确认框；
 * 这件事已有讨论会话时直接回到那个会话（client/dispatch.tsx）。
 */
export function discussFrom(board: Pick<Board, "dispatch">, i18n: Pick<I18n, "t">, ask: InboxAsk, draft: string | null): void {
  board.dispatch({
    kind: "discuss",
    label: actionLabel(i18n, "discuss"),
    project: ask.project,
    inbox: ask.inbox,
    where: discussWhat(ask),
    reservation: sessionReservation({ kind: "discuss", project: ask.project, inbox: ask.inbox }),
    draft,
  });
}

/**
 * 项目正在部署时的「进行中」（busyActionLabel(i18n, null)）：插件派的部署会话还在跑就开它，pg 给了会话号走「回话」那条路找会话；
 * 都没有（命令行在跑部署命令）且 readonly 时画一块只读的成功色字「部署中」，不然什么都不画。
 */
export function DeployingButton({
  project,
  sessionId,
  readonly,
}: {
  project: string;
  sessionId?: string | null;
  readonly?: boolean;
}) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const holder = useHeld(sessionReservation({ kind: "deploy", project })).holder;
  const jump = deployJump({ session_id: sessionId }, holder ?? undefined);
  if (!jump) {
    return readonly ? (
      <View accessibilityLabel={i18n.t("common.status.deploying")} style={[styles.busy, { borderColor: styles.p.mergedBorder }]}>
        <Text numberOfLines={1} style={[styles.busyText, { color: styles.p.mergedText }]}>
          {i18n.t("common.status.deploying")}
        </Text>
      </View>
    ) : null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("parts.button.deployHolder")}
      // 放在浅成功色淡底、会被选中换灰底的行里，原来的浅灰边框在深色下看不见，描浅成功色边
      style={[styles.busy, { borderColor: styles.p.mergedBorder }]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        if ("agentId" in jump) board.openAgent(jump.agentId);
        else board.reply({ id: "reply", session_id: jump.sessionId });
      }}
    >
      <Text numberOfLines={1} style={[styles.busyText, { color: styles.p.mergedText }]}>
        {busyActionLabel(i18n, null)}
      </Text>
    </Pressable>
  );
}

/**
 * 一件要你做的事：警告色细边框（等你部署是浅成功色细边框，待跟进传 tone 中性灰细边），上面行上的四个字（按 waiting.code，给了 title 写 title）、
 * 灰字 meta（登记日期）和右上的按钮（窄了整组挪到下一行、靠右），下面原文 detail（长的先露几行），再写它挡着哪几步、挂在哪些需求或步上。
 * 等你答复的不露原文：卡头加草稿进度签，下面是提问卡的紧凑摘要（client/question-summary.tsx；文字版摆成一题开放卡）。
 */
export function WaitingCard({
  waiting,
  title,
  project,
  where,
  memoKey,
  note,
  at,
  extra,
  tone,
  meta,
  refs,
}: {
  waiting: Pick<Waiting, "code" | "action" | "stopped"> & {
    detail?: string | null;
    questions?: Waiting["questions"];
    blocking_steps?: StepRef[];
  };
  /** 卡头的字不按 code 写时给（如步详情里「领之前要你先办」）。 */
  title?: string;
  project: string;
  where: string;
  memoKey: string;
  /** 卡片挂在哪：步的详情里列整条需求、按项目算的事时写一句。 */
  note?: string;
  /** 卡在哪一步（等你回话、等你重派）：需求层里写出来，点了到那一步。 */
  at?: StepRef;
  extra?: ReactNode;
  /** 不给时照 action 挑（等你部署浅成功色，别的警告色）。 */
  tone?: CardTone;
  /** 卡头类型后面的灰字（登记日期）。 */
  meta?: string;
  /** 这件事挂的需求或步（待跟进），写在卡片底下，点了过去。 */
  refs?: readonly InboxItem["refs"][number][];
}) {
  const i18n = useI18n();
  const { data, styles, go, theme, compact } = useBoardContext();
  const [open, setOpen] = useOpen(`card:${memoKey}`);
  const text = waiting.detail ?? "";
  const ask = waiting.action?.id === "inbox-respond" ? inboxAskOf(data, waiting.action, project, where, { prompt: text, questions: waiting.questions ?? null }) : null;
  const long = !ask && (lineCount(text) > 4 || text.length > 180);
  const teal = waiting.action?.id === "deploy";
  const heading = (
    <Text style={[styles.cardTitle, teal ? { color: styles.p.mergedText } : null]}>
      {title ?? waitingLabel(i18n, waiting.code)}
      {meta ? <Text style={styles.cardMeta}>{` · ${meta}`}</Text> : null}
    </Text>
  );
  const blocking = waiting.blocking_steps ?? [];
  const stopped = waiting.stopped;
  // 收件箱的事（等你答复、等你去办）旁边多一个「讨论」
  const inboxId = waiting.action?.id === "inbox-respond" || waiting.action?.id === "inbox-done" ? waiting.action.inbox : undefined;
  return (
    <Card styles={styles} padded tone={tone ?? (teal ? "merged" : "warn")}>
      <View style={styles.cardHead}>
        {ask ? (
          <View style={[styles.row, { flexWrap: "wrap", gap: 6, flexShrink: 1 }]}>
            {heading}
            <AskBadge ask={ask} theme={theme} compact={compact} />
          </View>
        ) : (
          heading
        )}
        {waiting.action ? (
          <View style={styles.cardActions}>
            {inboxId ? <DiscussButton project={project} inbox={inboxId} what={discussWhat({ prompt: text, questions: waiting.questions ?? null, where })} /> : null}
            <ActionButton action={waiting.action} project={project} where={where} ask={ask ?? { prompt: text, questions: null }} />
          </View>
        ) : null}
      </View>
      {stopped ? (
        <Text style={styles.text}>
          {stopped.session
            ? i18n.t("parts.card.stoppedSession", { session: stopped.session, time: clock(i18n, stopped.at) })
            : i18n.t("parts.card.stoppedTime", { time: clock(i18n, stopped.at) })}
        </Text>
      ) : null}
      {note ? <Text style={styles.muted}>{note}</Text> : null}
      {ask ? (
        <AskSummary ask={ask} theme={theme} compact={compact} />
      ) : text ? (
        open || !long ? (
          <BoardMarkdown>{text}</BoardMarkdown>
        ) : (
          <Text style={styles.text} numberOfLines={4}>
            {plain(text)}
          </Text>
        )
      ) : null}
      {long ? (
        <Pressable accessibilityRole="button" onPress={() => setOpen(!open)}>
          <Text style={styles.link}>{open ? i18n.t("parts.card.showLess") : i18n.t("parts.card.showAll")}</Text>
        </Pressable>
      ) : null}
      {at ? (
        <View style={[styles.row, { gap: 4 }]}>
          <Text style={styles.muted}>{i18n.t("parts.card.stuckAt")}</Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => go({ project, req: at.req ?? FIXES, step: at.step })}
          >
            <Text style={styles.link}>{at.name}</Text>
          </Pressable>
        </View>
      ) : null}
      <RefLine label={i18n.t("parts.card.blocking")} refs={blocking} project={project} />
      <RefLine label={i18n.t("parts.card.related")} refs={refs ?? []} project={project} />
      {extra}
    </Card>
  );
}

/** 卡片底下一行「办完才能往下做：」「关联：」加一串需求、步的名字，能点的点了过去（refTarget），没有就不画。 */
function RefLine({ label, refs, project }: { label: string; refs: readonly InboxItem["refs"][number][]; project: string }) {
  const i18n = useI18n();
  const { styles, go } = useBoardContext();
  if (!refs.length) return null;
  return (
    <View style={[styles.row, { flexWrap: "wrap", gap: 4 }]}>
      <Text style={styles.muted}>{label}</Text>
      {refs.map((ref, index) => {
        const target = refTarget(project, ref);
        // 分隔的「、」不进链接，不带下划线、点了不跳
        return (
          <View key={index} style={styles.row}>
            {target ? (
              <Pressable accessibilityRole="link" onPress={() => go(target)}>
                <Text style={styles.link}>{ref.name}</Text>
              </Pressable>
            ) : (
              <Text style={styles.text}>{ref.name}</Text>
            )}
            {index < refs.length - 1 ? <Text style={styles.muted}>{i18n.t("common.punct.listSep")}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * 看板上的 Markdown 都走这里（插件里只有这里直接用 Paseo 的 Markdown）：正文里的标题压到正文字号，
 * 不压过外面的折叠标题和卡头；落单的「~」先转义，不让 Paseo 画成删除线。
 */
export function BoardMarkdown({ children: text }: { children: string }) {
  const plain = (children: string) => <PlainMarkdown>{children}</PlainMarkdown>;
  // 需求说明、步骤说明里（有附件作用域）带附件引用的，切段混排（client/attachment-body.tsx），每段还是这里画
  return useAttachmentScope() && text.includes("assets/") ? <AttachedBody text={text} markdown={plain} /> : plain(text);
}

/** 同样的标题和「~」处理，不切附件段：附件文件自己的正文（预览、提问卡节选）用这个，里面提到的路径不画成卡片。 */
export function PlainMarkdown({ children }: { children: string }) {
  return <Markdown>{boardMarkdown(children)}</Markdown>;
}

/**
 * 需求说明、步骤说明一个排法：要紧的几节（shown）排前面、默认展开，别的（folded）照原先后排在下面、默认折着；
 * 每一节都是一个 Fold，点标题行展开收起，memoKey 加节名各记各的。一节都没有时写 empty。
 */
export function DocSections<S extends { title: string; text: string; section_id?: string | null }>({
  shown,
  folded,
  name,
  memoKey,
  empty,
  lead,
}: {
  shown: readonly S[];
  folded: readonly S[];
  name(section: S): string;
  memoKey: string;
  empty: string;
  /** 排在各节上面的一块（附件汇总卡）。 */
  lead?: ReactNode;
}) {
  const { styles } = useBoardContext();
  const all = [...shown.map((section) => ({ section, open: true })), ...folded.map((section) => ({ section, open: false }))];
  if (!all.length && !lead) return <Text style={styles.hint}>{empty}</Text>;
  return (
    <View style={[styles.body, { gap: 0, paddingTop: 6 }]}>
      {lead ? <View style={{ paddingTop: 6, paddingBottom: 10 }}>{lead}</View> : null}
      {all.length ? null : <Text style={styles.hint}>{empty}</Text>}
      {all.map(({ section, open }, index) => (
        <Fold
          key={section.title}
          title={name(section)}
          text={section.text}
          memoKey={`${memoKey}/${section.title}`}
          initial={open}
          first={index === 0}
        />
      ))}
    </View>
  );
}

/**
 * 可折叠的一节：标题行点了展开收起。折着时右边「N 行 ›」，展开时只剩「⌄」；
 * 节间一道细线，first 的那节顶上不画。initial：没点过时开不开。
 */
export function Fold({
  title,
  text,
  memoKey,
  initial = false,
  first = false,
}: {
  title: string;
  text: string;
  memoKey: string;
  initial?: boolean;
  first?: boolean;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useOpen(`fold:${memoKey}`, initial);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.fold, first ? { borderTopWidth: 0 } : null, pressed ? styles.pressed : null]}
        onPress={() => setOpen(!open)}
      >
        <Text style={[styles.foldHeading, { flex: 1 }]}>{title}</Text>
        {open ? null : <Text style={styles.small}>{i18n.t("parts.fold.lines", { count: lineCount(text) })}</Text>}
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} />
      </Pressable>
      {open ? (
        <View style={{ paddingBottom: 14 }}>
          <BoardMarkdown>{text}</BoardMarkdown>
        </View>
      ) : null}
    </View>
  );
}

/** 组头圆点的颜色。 */
export function dotColor(p: Palette, dot: Dot): string {
  return { orange: p.warning, blue: p.accent, gray: p.dotMuted, green: p.success, teal: p.mergedText }[dot];
}

export function GroupDot({ dot }: { dot: Dot }) {
  const { styles } = useBoardContext();
  return <View style={[styles.dot, { backgroundColor: dotColor(styles.p, dot) }]} />;
}

/** 卡片外上方的组标题：小圆点、名字、数；可点的（折叠组）右边写「收起」。 */
export function GroupHead({
  title,
  count,
  dot,
  toggle,
}: {
  title: string;
  count?: number;
  dot?: Dot;
  toggle?: { label: string; expanded: boolean; onPress(): void };
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const inner = (
    <>
      {dot ? <GroupDot dot={dot} /> : null}
      <Text style={styles.groupTitle}>{title}</Text>
      {count !== undefined ? <Text style={styles.groupCount}>{count}</Text> : null}
      {toggle ? (
        <View style={styles.groupRight}>
          <Text style={[styles.groupToggle, { marginLeft: 0 }]}>{toggle.label}</Text>
        </View>
      ) : null}
    </>
  );
  if (!toggle) return <View style={styles.groupHead}>{inner}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: toggle.expanded }}
      accessibilityLabel={i18n.t(toggle.expanded ? "parts.group.a11yCollapse" : "parts.group.a11yExpand", { title })}
      style={({ pressed }) => [styles.groupHead, pressed ? styles.pressed : null]}
      onPress={toggle.onPress}
    >
      {inner}
    </Pressable>
  );
}

/** 一组：组标题加一张卡片；空的不画。 */
export function Group({
  title,
  count,
  dot,
  quiet,
  children,
}: {
  title: string;
  count?: number;
  dot?: Dot;
  quiet?: boolean;
  children: ReactNode;
}) {
  const { styles } = useBoardContext();
  if (!Children.toArray(children).length) return null;
  return (
    <View style={styles.groupBlock}>
      <GroupHead title={title} count={count} dot={dot} />
      <Card styles={styles} divided quiet={quiet}>
        {children}
      </Card>
    </View>
  );
}

/**
 * 能折成一条的组：需求栏和零碎修补沉底的已部署（已完成）（sink：上面有未完成的时候前面放一块弹性留白，没超屏时压到栏底）。
 * 照 foldState 三态：auto 为真（上面没有未完工的）、或选中项在里面时自己展开，用户点过的展开、收起记住；
 * 手动收起了还藏着选中项，折叠栏上标出来。
 */
export function FoldGroup({
  memoKey,
  title,
  dot,
  count,
  summary,
  auto,
  sink,
  selected,
  shown = count,
  narrow = false,
  children,
}: {
  memoKey: string;
  title: string;
  dot: Dot;
  count: number;
  /** 展开后实际列出几行（项目页已完成的更早那批没点出来时比 count 少）：超过 LONG_FOLD 底下才补「收起」。 */
  shown?: number;
  /** 折叠栏上的一句：「4 条 · 最后 11-29」。 */
  summary: string;
  auto: boolean;
  sink?: boolean;
  /** 选中项在这一组里：它的名字。 */
  selected?: string;
  /** 左栏那么窄：折叠栏右边只放箭头，不写「展开」，让数字放得下。 */
  narrow?: boolean;
  children: ReactNode;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const scroll = useScroll();
  const [open, setOpen] = useFold(memoKey, auto, selected !== undefined);
  const block = useRef(null as View | null);
  // 点折叠栏展开的，排好版再把这组底边滚进视野
  const reveal = useRef(false);
  const settle = () => {
    if (!reveal.current) return;
    reveal.current = false;
    scroll?.reveal(block.current);
  };
  if (!count) return null;
  const expand = () => {
    reveal.current = true;
    setOpen(true);
  };
  const spacer = sink && !auto ? <View style={{ flex: 1, minHeight: 20 }} /> : null;
  if (!open) {
    const holding = selected !== undefined;
    return (
      <>
        {spacer}
        <Pressable
          ref={block}
          collapsable={false}
          onLayout={settle}
          accessibilityRole="button"
          accessibilityState={{ expanded: false }}
          accessibilityLabel={
            holding
              ? i18n.t("parts.group.a11yFoldedSelected", { title, summary, selected })
              : i18n.t("parts.group.a11yFolded", { title, summary })
          }
          style={({ pressed }) => [
            cardStyle(styles),
            styles.foldBar,
            holding ? styles.lineOn : null,
            pressed ? styles.pressed : null,
          ]}
          onPress={expand}
        >
          <OnBar on={holding} />
          <View style={styles.foldLine}>
            <GroupDot dot={dot} />
            {/* 窄栏里标题可以折成两行，数字不让挤掉 */}
            <Text numberOfLines={narrow ? 2 : 1} style={[styles.foldTitle, narrow ? { flexShrink: 1 } : null]}>
              {title}
            </Text>
            <Text numberOfLines={1} style={[styles.foldMeta, narrow ? { flexShrink: 0 } : null]}>
              {summary}
            </Text>
            <View style={styles.groupRight}>
              <Text numberOfLines={1} style={[styles.groupToggle, { marginLeft: 0, flexShrink: 0 }]}>
                {narrow ? "›" : i18n.t("parts.group.expand")}
              </Text>
            </View>
          </View>
          {/* 窄栏里放不下一行：选中项的名字另起一行，跟标题左缘对齐 */}
          {holding ? (
            <Text numberOfLines={1} style={[styles.foldMeta, { color: styles.p.accentText, fontWeight: "500", paddingLeft: 14 }]}>
              {i18n.t("parts.group.current", { name: selected })}
            </Text>
          ) : null}
        </Pressable>
      </>
    );
  }
  return (
    <>
      {spacer}
      <View
        ref={block}
        collapsable={false}
        style={styles.groupBlock}
        onLayout={settle}
      >
        <GroupHead
          title={title}
          count={count}
          dot={dot}
          toggle={{ label: narrow ? "⌄" : i18n.t("parts.group.collapse"), expanded: true, onPress: () => setOpen(false) }}
        />
        <Card styles={styles} divided>
          {children}
          {shown > LONG_FOLD ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: true }}
              accessibilityLabel={i18n.t("parts.group.a11yCollapseBottom", { title })}
              style={({ pressed }) => [styles.cardRow, pressed ? styles.pressed : null]}
              onPress={() => setOpen(false)}
            >
              <Text style={styles.small}>{i18n.t("parts.group.collapseBottom")}</Text>
            </Pressable>
          ) : null}
        </Card>
      </View>
    </>
  );
}

// ---------- 栏头和标签 ----------

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** 标签上的数：「14」，筛着时「6/14」。 */
  count?: number | string;
  /** 主色浅底的小胶囊（说明标签旁的附件数）；没有不占地方。 */
  badge?: { count: number; label: string };
}

/** 分段标签：一条浅底，几个等宽的格，选中那格抬成页面底色、主字色加粗。 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: TabItem<T>[];
  value: T;
  onChange(tab: T): void;
}) {
  const { styles } = useBoardContext();
  const i18n = useI18n();
  // 中文格等宽；英文词长（Requirements），格子按字宽分、左右留白收到 TABS.fitPad，270 宽的项目栏里三格才放得下
  const fit =
    i18n.lang === "zh-CN" ? null : { flex: undefined, flexGrow: 1, flexShrink: 1, flexBasis: "auto" as const, paddingHorizontal: TABS.fitPad };
  return (
    <View style={styles.seg} accessibilityRole="tablist">
      {items.map((item) => {
        const on = item.id === value;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            aria-selected={on}
            style={[fit ? { ...styles.segItem, ...fit } : styles.segItem, on ? styles.segOn : null]}
            onPress={() => onChange(item.id)}
          >
            <Text numberOfLines={1} style={on ? styles.segOnText : styles.segText}>
              {item.label}
              {item.count !== undefined ? <Text style={{ fontVariant: ["tabular-nums"] }}>{`  ${item.count}`}</Text> : null}
              {item.badge ? "  " : null}
              {item.badge ? (
                <Text accessibilityLabel={item.badge.label} style={styles.tabBadge}>{`\u2009${item.badge.count}\u2009`}</Text>
              ) : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * 栏头，固定在栏顶不随正文滚：桌面最上一行灰字眉标（项目、需求、步骤……，三栏对齐），再是标题（一行，右边可放东西，最右端可放常驻的进度 count）、
 * 一行汇总（一句字）、标签。眉标行右端可放小图标按钮、链接（eyebrowRight），不撑高这一行。手机上页头已经写着名字，不写眉标；title 给 null 就不画标题那行。inspector：步骤那一栏，浅底、小一档的标题。
 * progress（项目栏的「53/66 需求 · 180 步」，ProjectHeadProgress）：桌面接在眉标后面「项目 · 53/66 需求 · 180 步」，手机不画眉标和标题，放在标题那行左端、right 照样在右端。
 */
export function ColumnHead({
  eyebrow,
  eyebrowRight,
  title,
  right,
  icon,
  count,
  progress,
  sub,
  tabs,
  inspector,
  children,
}: {
  eyebrow?: string;
  /** 眉标行右端（步骤栏的关闭）：行高不变，跟左边几栏的眉标、标题照样对齐；手机上跟眉标一起不画。 */
  eyebrowRight?: ReactNode;
  title?: string | null;
  right?: ReactNode;
  /** 标题前的小图标（项目栏头放项目小图标）。 */
  icon?: ReactNode;
  /** 标题行最右端常驻的一样（步骤栏的标记、需求栏的一句）：手机上不写标题时这一行照样画。 */
  count?: ReactNode;
  /** 项目栏的进度：桌面在标题下面单独一行，手机（不写标题）在标题那行左端。 */
  progress?: ReactNode;
  /** 一行汇总：一句字，或别的一行。 */
  sub?: ReactNode;
  tabs?: ReactNode;
  inspector?: boolean;
  children?: ReactNode;
}) {
  const { styles, compact } = useBoardContext();
  const lead = compact && title == null ? progress : null;
  const titleRow =
    title != null || right || count || lead ? (
      <View style={styles.colTitleRow}>
        {title != null ? icon : null}
        {title != null ? (
          <Text numberOfLines={compact ? undefined : 1} style={[styles.colTitle, { flex: 1 }, inspector ? styles.inspectorTitle : null]}>
            {title}
          </Text>
        ) : (
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>{lead}</View>
        )}
        {right}
        {count ? <View style={styles.colCount}>{count}</View> : null}
      </View>
    ) : null;
  return (
    <View style={[styles.colHead, inspector ? { backgroundColor: styles.inspectorBg } : null]}>
      {!compact && eyebrow ? (
        eyebrowRight ? (
          <View style={styles.eyebrowRow}>
            <View style={styles.eyebrowLead}>
              <Text numberOfLines={1} style={[styles.eyebrow, { flexShrink: 0 }]}>
                {eyebrow}
              </Text>
            </View>
            <View style={styles.eyebrowRight}>{eyebrowRight}</View>
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.eyebrow}>
            {eyebrow}
          </Text>
        )
      ) : null}
      {titleRow}
      {progress && !lead ? progress : null}
      {typeof sub === "string" && sub ? (
        <View style={styles.colSub}>
          <Text numberOfLines={compact ? undefined : 1} style={compact ? styles.muted : styles.small}>
            {sub}
          </Text>
        </View>
      ) : sub ? (
        <View style={styles.colSub}>{sub}</View>
      ) : null}
      {children}
      {tabs}
    </View>
  );
}

/**
 * 一栏（手机上一页）：固定的栏头加下面会滚的正文；scrollId 换了从头看，换回来回到原处。
 * top：栏头下面、正文上面固定不滚的一条（依赖图的图例、需求栏筛着时的提示条）。
 * onScroll：正文一滚就叫（依赖图收起圆点悬停）。
 */
export function Pane({
  head,
  top,
  scrollId,
  onScroll,
  bottomPad,
  children,
}: {
  head?: ReactNode;
  top?: ReactNode;
  scrollId: string;
  onScroll?(): void;
  /** 滚到底多留多高（Scroll，不给照默认）。 */
  bottomPad?: number;
  children: ReactNode;
}) {
  // 栏里一滚动就收起悬浮（需求行灰字的阻塞气泡挂在根节点上，不跟着滚）
  const hover = useHover();
  return (
    <>
      {head}
      {top}
      <Scroll
        key={scrollId}
        id={scrollId}
        bottomPad={bottomPad}
        onScroll={() => {
          hover?.store.hideAll();
          onScroll?.();
        }}
      >
        {children}
      </Scroll>
    </>
  );
}
