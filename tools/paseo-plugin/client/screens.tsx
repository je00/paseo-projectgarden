// 「项目」页四层：项目列表、项目、需求、步骤详情。
// 桌面没有整页的总览，一进来就是分栏：项目栏三种摆法，只由顶栏最左的三态切换器换（左侧项目列表连栏底的「+ 接入项目」、左侧小图标条、
// 顶栏小图标条；顶栏那种左栏整个不画，下面的分栏占满宽），项目、需求、步骤详情一栏一栏往右开，换哪个直接点；
// 摆法、选中的项目、每个项目上次看的需求记在设备级设置里（client/memory.tsx useLayout）。
// 切换器后面是顶栏搜索（client/search.tsx）：左侧两态常显搜索框，顶栏小图标条那种同一位置一个放大镜、再隔一道线是图标排；手机总览顶栏也有同一个框。
// 左边看到哪和最右栏（步骤详情）开着哪一步分开记：切项目、切需求，最右栏默认选中所落视图的首个步骤，点了哪一步开哪一步；
// 在「需求」视图点「×」收起回三栏并记在设备级设置里，点了某一步才恢复；开着的步也记着，重开还属于眼下视图就回到它
// （照 sections.ts desktopNav、restoreNav、resolvePane）。栏头固定在栏顶，项目、需求两栏的标签只在本栏里换。
// 手机一层一页：第一页是项目列表，顶上是路径（每一级能点），页头的后退退一层；页面换回来还在原来滚到的地方。
// 一个项目都没接入时主区是接入卡片（client/adopt.tsx EmptyAdopt）；Paseo 里新加的项目在顶栏下面一条轻提示（桌面一直有，手机在第一页）。
// 刚接入的项目看板数据还没到时：桌面照样选中它、项目栏写「正在载入」，手机项目页同样写，数据到了照常画。
import type {
  PluginOpenScreenInput,
  PluginScreenParams,
  PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type LayoutChangeEvent,
  Pressable,
  type ScrollView as NativeScrollView,
  Text,
  View,
} from "react-native";
import type { Action, Layers } from "../shared/board";
import { RAIL_MODES, type RailMode, railModeSvg } from "../shared/layout";
import { useBoardView } from "./data";
import { type DispatchAsk, DispatchModals, SidebarDispatchHost, useDispatchController } from "./dispatch";
import { HoverContext, HoverLayer, useHoverStore, useTip } from "./hover";
import { ideaPop, IdeaPopLayer } from "./ideas";
import { IdeaModalHost } from "./sidebar-ideas";
import { noteBoardProject } from "./ideas-store";
import { InboxModals } from "./inbox";
import { createInboxStore, hostInboxDiscuss, type InboxAsk, openAskCard, pruneInboxDrafts } from "./inbox-store";
import { QuestionDetailHost } from "./question-detail";
import { draftsLoaded, subscribeDrafts } from "./question-store";
import { type Target, targetSelection } from "./live";
import { type I18n, useI18n } from "./i18n";
import { Scroll, useLayout, useTab } from "./memory";
import {
  IconStrip,
  OverviewPhone,
  PhoneSortButton,
  ProjectList,
  RAIL_OPEN_W,
  RAIL_SHUT_W,
  RailCard,
  TopIconStrip,
} from "./overview";
import {
  type Board,
  BoardContext,
  discussFrom,
  overviewOf,
  Pane,
  projectName,
  stepName,
  type Selection,
} from "./parts";
import {
  AdoptButton,
  AdoptHost,
  ArrivalBanner,
  ArrivalHost,
  arrivingName,
  EmptyAdopt,
  settleArriving,
  useArriving,
  useProjectOrder,
} from "./adopt";
import { graphWidths } from "./graphlayout";
import { ProjectPane, type ProjectTab } from "./project";
import { PhoneSearchBox, PhoneSearchSheet, SearchBox, SearchPopLayer, SearchToggle, useSearchHotkey } from "./search";
import { RequirementPane, reqTitle } from "./requirement";
import { noteNavigation } from "./jump";
import { StepPane } from "./step";
import {
  createEntryLedger,
  type DesktopEvent,
  type DesktopNav,
  desktopNav,
  entryKey,
  freshTarget,
  type LeftPick,
  desktopSelection,
  hasTarget,
  noteEntry,
  resolvePane,
  restoreNav,
  stepHome,
  withHome,
} from "./sections";
import { problemText } from "./problem";
import { makeStyles, PROJECT_ROW, type Styles } from "./style";
import { ToolchainGuide } from "./toolchain";
import { triageStore } from "./triage-store";
import { HostToolsHint } from "./hosttools";
import { FIXES } from "./words";

export const SCREENS = {
  main: "main",
  project: "project",
  need: "need",
  step: "step",
} as const;
export const SCREEN_IDS: string[] = Object.values(SCREENS);

/** 页面组件拿不到 openScreen，客户端入口注册时存进来。 */
let openScreen: ((input: PluginOpenScreenInput) => void) | null = null;
export function provideOpenScreen(
  open: (input: PluginOpenScreenInput) => void,
): void {
  openScreen = open;
}

/** 一个选中落到哪一页（手机）。 */
function screenFor(i18n: Pick<I18n, "t">, selection: Selection, data: Layers): PluginOpenScreenInput {
  const { project, req, step } = selection;
  if (project && step) {
    return {
      screenId: SCREENS.step,
      params: {
        project,
        req: req ?? stepHome(data, project, step) ?? FIXES,
        step,
        title: stepName(data, project, step),
      },
    };
  }
  if (project && req)
    return {
      screenId: SCREENS.need,
      params: { project, req, title: reqTitle(i18n, project, req, data) },
    };
  if (project)
    return {
      screenId: SCREENS.project,
      params: {
        project,
        title: data.projects.some((p) => p.id === project) ? projectName(data, project) : (arrivingName(project) ?? project),
      },
    };
  return { screenId: SCREENS.main };
}

/** 最近一次画看板页、侧栏徽标时是不是窄屏；入口里的顶栏按钮拿不到布局，照它开（还没画过是 null）。 */
let lastCompact: boolean | null = null;
export function noteCompact(compact: boolean): void {
  lastCompact = compact;
}

/**
 * 从会话跳到看板（侧栏徽标、顶栏按钮）：桌面开「项目」页选中那一处（页头还是「项目」；带个新的 at，同一处点第二次也换回去，
 * 有步骤时滚到最右），手机一层一页（步骤详情上面有面包屑）。不知道是哪种时按手机开，桌面上那几页也画成开栏的整页。
 */
export function targetScreen(i18n: Pick<I18n, "t">, target: Target, data: Layers, compact = lastCompact): PluginOpenScreenInput {
  const selection = targetSelection(target);
  if (compact === false) return { screenId: SCREENS.main, params: { ...selection, at: String(Date.now()) } };
  return screenFor(i18n, selection, data);
}

function selectionOf(params: PluginScreenParams): Selection {
  return { project: params.project, req: params.req, step: params.step };
}

function Problems({
  styles,
  error,
  data,
}: {
  styles: Styles;
  error: string | null;
  data: Layers;
}) {
  const i18n = useI18n();
  const broken = data.overview.projects.filter((p) => p.error);
  if (!error && !broken.length) return null;
  return (
    <View style={{ paddingHorizontal: styles.pad, paddingVertical: 6, gap: 2 }}>
      {error ? (
        <Text style={styles.warn}>{i18n.t("overview.screens.staleData", { error })}</Text>
      ) : null}
    </View>
  );
}

/**
 * 取数、样式、答复提问卡和办完确认框、起会话，几种页面共用。弹框用外部 store 隔离，开关和框内操作不触发看板重渲染。
 * 「答复」「修改」等你答复的开提问卡（client/question-detail.tsx 的宿主，侧栏收起、手机上也打得开），等你去办的开文字弹窗；
 * 看板数据变了、草稿设置读到了，收掉用不着的提问卡草稿。
 */
function useFrame(props: PluginScreenProps) {
  const { theme, layout } = props;
  const styles = useMemo(
    () => makeStyles(theme, layout.compact),
    [theme, layout.compact],
  );
  // 各屏读叠过实时会话的那份（client/overlay.ts）
  const board = useBoardView();
  const inboxStore = useMemo(() => createInboxStore(), []);
  const loaded = useSyncExternalStore(subscribeDrafts, draftsLoaded, draftsLoaded);
  const layers = board.data?.data ?? null;
  useEffect(() => {
    if (loaded && layers) pruneInboxDrafts(layers, inboxStore);
  }, [loaded, layers, inboxStore]);
  const controller = useDispatchController(props.navigation, layout.compact);
  // 弹窗底栏的「讨论」：草稿按项目语言写（开场白也是它）
  const i18n = useI18n();
  const latest = useRef(layers);
  latest.current = layers;
  useEffect(
    () =>
      hostInboxDiscuss((ask, draft) => {
        const language = latest.current?.projects.find((p) => p.id === ask.project)?.language === "en" ? "en" : "zh";
        discussFrom(controller, i18n, ask, draft(language));
      }),
    [controller, i18n],
  );
  const modal = (
    <>
      <InboxModals store={inboxStore} styles={styles} compact={layout.compact} />
      <DispatchModals controller={controller} styles={styles} />
      <IdeaModalHost theme={theme} compact={layout.compact} hostId={props.host.id} openScreen={(input) => openScreen?.(input)} />
      <SidebarDispatchHost theme={theme} compact={layout.compact} navigation={props.navigation} />
      <QuestionDetailHost theme={theme} compact={layout.compact} />
      <AdoptHost />
      <ArrivalHost />
    </>
  );
  // 页面上的按钮共用的那几样，Desktop、Phone 各自再加上选中和怎么换层
  const actions = useMemo(
    () => ({
      askInbox: (ask: InboxAsk) => (ask.kind === "ask" ? openAskCard(ask) : inboxStore.ask(ask)),
      askReopen: inboxStore.askReopen,
      dispatch: (ask: DispatchAsk) => controller.dispatch(ask),
      prefetch: controller.prefetch,
      dispatchStore: controller.store,
      openAgent: controller.openAgent,
      reply: (action: Action) => void controller.reply(action),
    }),
    [inboxStore, controller],
  );
  return { styles, board, modal, actions };
}

function Waiting({ styles, error }: { styles: Styles; error: string | null }) {
  const i18n = useI18n();
  return (
    <View style={[styles.root, { padding: styles.pad }]}>
      <Text style={styles.muted}>
        {error ? i18n.t("overview.screens.loadFailed", { error }) : i18n.t("overview.screens.loading")}
      </Text>
    </View>
  );
}

// ---------- 桌面 ----------

const STEP_MIN = 380;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 桌面各栏宽：左栏固定（列表、小图标条各一个宽，顶栏小图标条时没有左栏），项目、需求按剩下的分，步的详情至少 STEP_MIN，放不下就横着滚 */
function deskWidths(width: number, railMode: RailMode, req: boolean, step: boolean, graphOn: boolean) {
  const railW = railMode === "open" ? RAIL_OPEN_W : railMode === "rail" ? RAIL_SHUT_W : 0;
  const avail = Math.max(0, width - railW);
  let projectW = clamp(avail * 0.56, 360, 600);
  let reqW = 0;
  let stepW = 0;
  if (req) {
    projectW = clamp(
      avail * (step ? 0.24 : 0.4),
      step ? PROJECT_ROW.minW : 320,
      step ? 340 : 440,
    );
    reqW = step
      ? clamp(avail * 0.28, 300, 420)
      : Math.max(380, avail - projectW);
  }
  if (step) stepW = Math.max(STEP_MIN, avail - projectW - reqW);
  if (graphOn) {
    // 依赖图：不画需求栏，开着步骤详情时并排在右边，剩下的都给依赖图
    reqW = 0;
    ({ projectW, stepW } = graphWidths(avail, step, STEP_MIN));
  }
  return { railW, projectW, reqW, stepW, total: railW + projectW + reqW + stepW };
}

function Column({
  width,
  flex,
  children,
  styles,
  last,
}: {
  width?: number;
  flex?: boolean;
  children: ReactNode;
  styles: Styles;
  last?: boolean;
}) {
  return (
    <View
      style={[
        styles.column,
        flex ? { flex: 1, minWidth: width } : { width },
        last ? { borderRightWidth: 0 } : null,
      ]}
    >
      {children}
    </View>
  );
}

/** 三态切换器的一格：只画图标（选中的浮起一层底），悬停说明、读屏写这种摆法叫什么。 */
function RailModeButton({ mode, on, onPress, styles }: { mode: RailMode; on: boolean; onPress(): void; styles: Styles }) {
  const i18n = useI18n();
  const label = i18n.t(`overview.screens.railMode.${mode}`);
  const tip = useTip(`rail-mode:${mode}`, label);
  const color = on ? styles.text.color : styles.muted.color;
  return (
    <Pressable
      ref={tip.ref}
      collapsable={false}
      onHoverIn={tip.onHoverIn}
      onHoverOut={tip.onHoverOut}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [
        { width: 24, height: 22, borderRadius: 5, alignItems: "center", justifyContent: "center" },
        on ? { backgroundColor: styles.root.backgroundColor, borderWidth: 1, borderColor: styles.hairline } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <Icon icon={{ svg: railModeSvg(mode, color) }} size={14} color={color} />
    </Pressable>
  );
}

/** 顶栏最左：项目栏三种摆法（左侧列表、左侧小图标条、顶栏小图标条）一点直达。只有点它才换，开关步骤详情、换项目都不动项目栏。 */
function RailModeSwitch({ mode, onPick, styles }: { mode: RailMode; onPick(mode: RailMode): void; styles: Styles }) {
  return (
    <View
      style={{
        height: 28,
        padding: 2,
        gap: 2,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: styles.hairline,
        backgroundColor: styles.inspectorBg,
        flexDirection: "row",
        alignItems: "center",
        flexShrink: 0,
      }}
    >
      {RAIL_MODES.map((m) => (
        <RailModeButton key={m} mode={m} on={m === mode} styles={styles} onPress={() => onPick(m)} />
      ))}
    </View>
  );
}

/** 这次运行里办过的外部入口（sections.ts createEntryLedger），宿主路由栈里的几份看板页共用。 */
const entries = createEntryLedger();

function Desktop({
  props,
  initial,
}: {
  props: PluginScreenProps;
  initial: Selection;
}) {
  const i18n = useI18n();
  const { styles, board, modal, actions } = useFrame(props);
  const layout = useLayout();
  const hoverStore = useHoverStore();
  const rootRef = useRef(null as View | null);
  const hover = useMemo(() => ({ store: hoverStore, root: rootRef }), [hoverStore]);
  // 还没点过（null）时照本机存的恢复（restoreNav），点过以后照 desktopNav 走
  const [touched, setNav] = useState(null as DesktopNav | null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const across = useRef(null as NativeScrollView | null);
  const data = board.data?.data;
  const ready = !!data && !layout.loading;
  const at = props.params.at;
  const entry = entryKey(initial, at);
  const target = freshTarget(initial, at, (key) => entries.done(key, layout.values.entries));
  const restored = restoreNav(layout.values, data ? withHome(data, target) : target);
  const nav = touched ?? restored;
  const ordered = useProjectOrder(data?.overview);
  const arriving = useArriving();
  const left: LeftPick = data ? desktopSelection(nav.left, data, ordered, layout.values, arriving?.project ?? null) : nav.left;
  const { project, req } = left;
  // 「记想法」默认记到看板上选中的项目（侧栏小框、命令面板的框读它）
  useEffect(() => noteBoardProject(project), [project]);
  // 刚接入的项目进了看板数据，不再等
  const landed = !!arriving && !!data && !!overviewOf(data, arriving.project);
  useEffect(() => {
    if (landed && arriving) settleArriving(arriving.project);
  }, [landed, arriving]);
  // 项目栏的标签由这一层管（切到「依赖图」要收起需求栏）
  const [tab, setTab] = useTab<ProjectTab>("project", project ?? "", "reqs");
  const graphOn = tab === "graph" && !!project;
  // 候选点了修补、删除先从界面收掉（client/triage-store.ts）：开着的正是它就顺延到剩下的首个步骤
  const hidden = useSyncExternalStore(triageStore.subscribe, triageStore.get);
  const pane = data ? resolvePane(nav, data, left, { graphOn, hidden }) : null;
  const paneKey = pane ? `${pane.project}/${pane.step}` : "";
  const selection: Selection = { ...left, step: pane?.step, stepProject: pane?.project };
  const send = (event: DesktopEvent) => {
    hoverStore.hideAll();
    // 在依赖图里被带去看某条需求（带需求、不带步）：切回「需求」标签，不然看不到变化
    if (graphOn && event.kind === "go" && event.to.req && !event.to.step && event.to.project === project) setTab("reqs");
    const placed = data && event.kind === "go" ? { ...event, to: withHome(data, event.to) } : event;
    setNav((now) => desktopNav(now ?? restored, placed));
  };

  // 带着参数打开（侧栏「项目」、侧栏徽标、顶栏按钮、侧栏进行中菜单），换到那一处（照 desktopNav：只带项目、需求的，最右栏选所落视图的首个步骤）；
  // 每次点都带个新的 at，同一条需求点第二次（中间往别处点过）也换回去。一次入口只办一回（freshTarget）：办的那一刻记进内存（entries），
  // 再记进本机（刷新页面不再办）。宿主每开一次都压一份新的看板页、下面的藏着照样重画，靠这一条不互相把对方的入口重新办一遍。
  // 刚打开时 restoreNav 已经算上了，再办一次结果一样
  const { project: atProject, req: atReq, step: atStep } = target;
  useEffect(() => {
    const to = { project: atProject, req: atReq, step: atStep };
    if (!ready || !hasTarget(to) || entry === null) return;
    entries.take(entry);
    send({ kind: "go", to });
    layout.update((now) => ({ ...now, entries: noteEntry(now.entries, entry) }));
  }, [ready, atProject, atReq, atStep, entry]);

  // 点到某一步（含带步的外部入口、侧栏徽标、顶栏按钮再点同一步）才横着滚到最右，等横着那条量出宽再滚；
  // 切需求、切项目、开着的步没了顺延、重开恢复出来的，默认选中首个步骤都不滚
  const measured = size.width > 0;
  const scrolled = useRef(0);
  useEffect(() => {
    if (nav.scroll <= scrolled.current || !paneKey || !measured) return;
    scrolled.current = nav.scroll;
    across.current?.scrollToEnd({ animated: true });
  }, [nav.scroll, paneKey, measured]);

  // 没点步骤也开着步骤栏（切需求、重开恢复、顺延）时，步骤栏放不下、横着滚只挤掉最左那栏（项目列表或小图标条）的，也滚到最右：
  // 不然步骤栏右边的关闭键、色签被切掉一截。挤得更多（窄窗口）照旧不滚，免得刚点的需求、项目栏被滚走
  const { railW, projectW, reqW, stepW, total } = deskWidths(size.width, layout.values.railMode, !!req, !!pane, graphOn);
  const over = total - size.width;
  useEffect(() => {
    if (!ready || !paneKey || !measured || over <= 0 || over > railW) return;
    across.current?.scrollToEnd({ animated: true });
  }, [ready, paneKey, measured, over, railW]);

  // 整页按「/」：顶栏搜索框聚焦（顶栏图标态先展开）；一个项目都没有时没有框
  useSearchHotkey(ready && ordered.length > 0, layout.values.railMode === "top");

  // 记下左边选中的项目和它这回看的需求，最右栏开着哪一步、在「需求」视图收没收起
  const closed = nav.closed;
  useEffect(() => {
    if (!ready) return;
    layout.update((now) => {
      const next = { ...now, step: pane, stepClosed: closed };
      if (!project) return next;
      return {
        ...next,
        project,
        reqs: req && now.reqs[project] !== req ? { ...now.reqs, [project]: req } : now.reqs,
      };
    });
  }, [ready, project, req, paneKey, closed]);

  if (!data || layout.loading)
    return (
      <Waiting
        styles={styles}
        error={problemText(i18n, board.data?.error) ?? board.error?.message ?? null}
      />
    );
  const railMode = layout.values.railMode;
  const width = size.width;
  const step = !!pane;
  const value: Board = {
    data,
    theme: props.theme,
    hostId: props.host.id,
    styles,
    compact: false,
    selection,
    go: (to) => send({ kind: "go", to }),
    ...actions,
  };

  // 一个项目都没接入时没有项目栏，顶栏只写一句，不挂三态切换器和搜索框；切换器、分隔线后面：左侧两态是常显的搜索框，
  // 顶栏小图标条那种是放大镜（搜索入口三态都在同一个横坐标起），再一道分隔线、后面是图标排（顶栏上下留白收窄，图标排自己留够角标的地方）
  const strip = !!ordered.length && railMode === "top";
  const top = (
    <View style={[styles.top, { flexWrap: "nowrap" }, strip ? { paddingVertical: 1 } : null]}>
      {ordered.length ? (
        <>
          <RailModeSwitch
            mode={railMode}
            styles={styles}
            onPick={(mode) => {
              hoverStore.hideAll();
              layout.update((now) => ({ ...now, railMode: mode }));
            }}
          />
          <View style={{ width: 1, height: 16, backgroundColor: styles.hairline }} />
          {strip ? (
            <>
              <SearchToggle />
              <View style={{ width: 1, height: 16, backgroundColor: styles.hairline }} />
              <TopIconStrip onScroll={hoverStore.hideAll} />
            </>
          ) : (
            <SearchBox variant="wide" />
          )}
        </>
      ) : (
        <Text style={styles.topText}>{i18n.t("adopt.empty.top")}</Text>
      )}
    </View>
  );

  const detail = project ? data.project_details.find((p) => p.id === project) : undefined;
  let body: ReactNode;
  if (!project) {
    // 一个项目都没接入
    body = <EmptyAdopt />;
  } else {
    body = (
      <ScrollView
        ref={across}
        horizontal
        style={{ flex: 1 }}
        contentContainerStyle={{ minWidth: "100%" }}
        scrollEventThrottle={64}
        onScroll={() => {
          hoverStore.hideAll();
          ideaPop.close();
        }}
      >
        <View
          style={{
            flexDirection: "row",
            width: Math.max(width, total),
            height: "100%",
          }}
        >
          {railMode === "open" ? (
            <Column width={railW} styles={styles}>
              <Scroll key="rail" id="rail" onScroll={hoverStore.hideAll}>
                <ProjectList />
              </Scroll>
              <AdoptButton />
            </Column>
          ) : railMode === "rail" ? (
            <Column width={railW} styles={styles}>
              <IconStrip onScroll={hoverStore.hideAll} />
            </Column>
          ) : null}
          <Column width={projectW} flex={graphOn} styles={styles} last={(!req || graphOn) && !pane}>
            {overviewOf(data, project) || arriving?.project !== project ? (
              <ProjectPane project={project} tab={tab} onTab={setTab} />
            ) : (
              <Text style={styles.hint}>{i18n.t("adopt.loadingProject")}</Text>
            )}
          </Column>
          {req && !graphOn ? (
            <Column
              width={step ? reqW : 380}
              flex={!step}
              styles={styles}
              last={!step}
            >
              <RequirementPane project={project} req={req} />
            </Column>
          ) : null}
          {pane ? (
            <Column width={stepW} flex styles={styles} last>
              <StepPane
                project={pane.project}
                step={pane.step}
                onClose={() => send({ kind: "close", graph: graphOn })}
              />
            </Column>
          ) : null}
          {!req && !pane && !graphOn ? (
            <View style={{ flex: 1 }}>
              <Text style={styles.hint}>
                {detail?.requirements.length ? i18n.t("overview.screens.pickReq") : i18n.t("overview.screens.noReqs")}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
    );
  }

  return (
    <BoardContext.Provider value={value}>
      <HoverContext.Provider value={hover}>
        <View
          ref={rootRef}
          collapsable={false}
          style={styles.root}
          onLayout={(event: LayoutChangeEvent) => {
            const { width: w, height: h } = event.nativeEvent.layout;
            setSize((old) => (old.width === w && old.height === h ? old : { width: w, height: h }));
          }}
        >
          {top}
          <ArrivalBanner />
          <ToolchainGuide styles={styles} />
          <HostToolsHint styles={styles} />
          <Problems
            styles={styles}
            error={problemText(i18n, board.data?.error)}
            data={data}
          />
          {body}
          {/* 顶栏搜索的结果浮层：盖在分栏上，在弹框、记想法浮层、悬浮说明下面 */}
          {ordered.length ? (
            <SearchPopLayer rootSize={size} root={rootRef} current={project ?? null} order={ordered.map((p) => p.id)} />
          ) : null}
          {modal}
          <IdeaPopLayer rootSize={size} />
          <HoverLayer rootSize={size} styles={styles} renderCard={(id) => <RailCard project={id} />} />
        </View>
      </HoverContext.Provider>
    </BoardContext.Provider>
  );
}

// ---------- 手机 ----------

function Crumbs({
  selection,
  data,
  styles,
}: {
  selection: Selection;
  data: Layers;
  styles: Styles;
}) {
  const i18n = useI18n();
  const { project, req, step } = selection;
  const levels: [string, Selection][] = [[i18n.t("nav.projects"), {}]];
  if (project && (req || step))
    levels.push([projectName(data, project), { project }]);
  if (project && req && step)
    levels.push([reqTitle(i18n, project, req, data), { project, req }]);
  return (
    // 一整段字，长的需求名照常折行
    <Text style={styles.crumbs}>
      {levels.map(([label, target], index) => (
        <Text key={index}>
          {index ? <Text style={styles.crumbSep}> › </Text> : null}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={() => openScreen?.(screenFor(i18n, target, data))}
          >
            {label}
          </Text>
        </Text>
      ))}
    </Text>
  );
}

function Phone({ props }: { props: PluginScreenProps }) {
  const i18n = useI18n();
  const { styles, board, modal, actions } = useFrame(props);
  const data = board.data?.data;
  const shownProject = selectionOf(props.params).project;
  useEffect(() => noteBoardProject(shownProject), [shownProject]);
  const ordered = useProjectOrder(data?.overview);
  const arriving = useArriving();
  const landed = !!arriving && !!data && !!overviewOf(data, arriving.project);
  useEffect(() => {
    if (landed && arriving) settleArriving(arriving.project);
  }, [landed, arriving]);
  if (!data)
    return (
      <Waiting
        styles={styles}
        error={problemText(i18n, board.data?.error) ?? board.error?.message ?? null}
      />
    );
  const selection = selectionOf(props.params);
  const { project, req, step } = selection;
  const value: Board = {
    data,
    theme: props.theme,
    hostId: props.host.id,
    styles,
    compact: true,
    selection: {},
    go: (next) => openScreen?.(screenFor(i18n, next, data)),
    ...actions,
  };
  let top: ReactNode = null;
  let pane: ReactNode;
  let guide = false;
  const prefix = "phone:";
  if (project && step) {
    top = <Crumbs selection={selection} data={data} styles={styles} />;
    pane = <StepPane project={project} step={step} scrollPrefix={prefix} />;
  } else if (project && req) {
    top = <Crumbs selection={selection} data={data} styles={styles} />;
    pane = <RequirementPane project={project} req={req} scrollPrefix={prefix} />;
  } else if (project) {
    top = <Crumbs selection={selection} data={data} styles={styles} />;
    pane = overviewOf(data, project) ? (
      <ProjectPane project={project} scrollPrefix={prefix} />
    ) : (
      <Text style={styles.hint}>
        {i18n.t(arriving?.project === project ? "adopt.loadingProject" : "overview.screens.projectGone")}
      </Text>
    );
  } else {
    guide = true;
    // 总览顶栏：搜索框占满，两个以上项目时右边「排序」
    top = ordered.length ? (
      <>
        <PhoneSearchBox />
        {ordered.length >= 2 ? <PhoneSortButton count={ordered.length} /> : null}
      </>
    ) : (
      <Text style={styles.topText}>{i18n.t("adopt.empty.top")}</Text>
    );
    pane = ordered.length ? (
      <Pane scrollId={`${prefix}overview`}>
        <OverviewPhone />
      </Pane>
    ) : (
      <EmptyAdopt />
    );
  }
  return (
    <BoardContext.Provider value={value}>
      <View style={styles.root}>
        {top ? <View style={[styles.top, { flexWrap: "nowrap" }]}>{top}</View> : null}
        {/* 顶栏下面这一块：总览上搜到的结果铺满它 */}
        <View style={styles.fill}>
          {/* Paseo 新项目的提示条、首次安装卡片、轻提示只在手机的项目总览上出，点进项目、需求、步骤不再占地方 */}
          {guide ? <ArrivalBanner /> : null}
          {guide ? <ToolchainGuide styles={styles} /> : null}
          {guide ? <HostToolsHint styles={styles} /> : null}
          <Problems
            styles={styles}
            error={problemText(i18n, board.data?.error)}
            data={data}
          />
          {pane}
          {guide && ordered.length ? <PhoneSearchSheet order={ordered.map((p) => p.id)} /> : null}
        </View>
        {modal}
      </View>
    </BoardContext.Provider>
  );
}

/**
 * 每一层一个页面（各造一个组件，换层时整页重挂）；选到哪一层看页面参数。桌面上哪一页都画成开栏的整页，选中的就是这一页的参数。
 */
export function screen() {
  return function BoardScreen(props: PluginScreenProps) {
    noteCompact(props.layout.compact);
    // 侧栏进行中菜单跳会话要用的导航（client/jump.tsx）
    noteNavigation(props.navigation);
    if (props.layout.compact) return <Phone props={props} />;
    return <Desktop props={props} initial={selectionOf(props.params)} />;
  };
}
