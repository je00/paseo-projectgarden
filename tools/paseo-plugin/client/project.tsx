// 项目：栏头眉标「项目」，右端「计划同步」（托管计划仓的项目）和「取消接入…」（client/adopt.tsx DetachModal；手机在「项目数据」页底下）；
// 标题行右端记想法的种子按钮和「规划」（桌面；种子按钮在「需求」页翻回「想法」段里的框，别的两页就地弹小框，client/ideas.tsx HeadIdeaButton；
// 手机栏头只有「规划」，种子按钮在三个标签页右下角悬浮，client/ideas.tsx ProjectIdeaFab），
// 有收尾的推进会话时下方是「继续推进」；标题下面一道细进度条和「53/66 需求 · 180 步」（悬停出细账，照 sections.ts projectProgress）。
// 正文从上到下：计划同步、待建初始提交、并行已满、等你配置几条提示条（有事才画），一根左侧时间轴（轨道零件照 client/stages.tsx RailSection，
// 紧凑尺寸照 style.ts PROJECT_TIMELINE）。「需求」页正文最顶上一排胶囊（OtherBar，随正文滚）：非零的「候选」「待跟进」「待消化」，点了在右边开那一页。
// 时间轴从上到下想法、立项、开发、部署、发布、落地，按项目开关 4 / 5 / 6 段（不开的部署、发布不画，sections.ts timelineStages），段由 pg 给（行上的 stage，sections.ts stageRows），
// 界面照原样放、不再排：等你处理的行 pg 排在段首、右上是待你处理按钮。只有规划会话这一轮在拆的需求由实时叠加层挪回立项段末尾（client/overlay.ts）。
// 立项段在澄清、细化的需求、想法段在立项的想法，条目下面一行会话子行「状态词：会话名」（parts.tsx SessionSubLine），点了进那个会话。
// 段头「圆点 段名 条数」（想法段右边还有「选择」「归类立项」，选择模式里换成「已选 N 条」「立项」「完成」、自己展开；段头下面是记想法的框，
// 段折着、没有想法、选择模式里都在，client/ideas.tsx IdeaInput），点了折叠、展开（照 useFold 记住），刚打开时只有落地折着
// （sections.ts stageAuto）；空段只占一行、空心灰圈，段里有等你处理的事警告色点，有条目主题主色点，落地成功色点（sections.ts stageDot）。
// 部署段顶上是按项目算的入口卡，跟下面整条已合并的需求分两张卡：「等你部署：N 步 [部署]」待部署浅绿淡底、整张卡开待部署清单，
// 有步留在部署段以外时第二行写「另有 N 步在开发段 · 待部署清单 ›」；正在部署写「部署中」，部署会话等你回话淡警告色底。
// 发布段顶上照 release_list 画待发布入口卡（client/stage-cards.tsx，只开清单、不进「等你处理」），下面是在等发布的需求、右边「待发布」。
// 落地段先列近 7 天完成的需求（pg 给的行），下面「更早 20 条」逐批补上更早完成的（从全部需求里取，零碎修补全做完、pg 不再给行时也在这，照 sections.ts earlierCompleted）；
// 发了版本的需求名字右边一个版本胶囊（client/release-pill.tsx）。
// 每行栏多宽都排两行：名字和顶在右上的按钮，下面左边条和数（AI 拟定的需求后面带「AI 拟定」，client/ai-drafted.tsx）、右边状态字（照 Line）；需求行的条照 client/progress-bars.ts
// 分做完、等部署或发布、其余三段（部署、发布都开时四段），
// 开发段的需求名下有待部署的步骤时下面再一行浅成功色字。
// 栏头固定（ProjectPane），标签「需求 | 依赖图 | 项目数据」在这一栏里原地换（依赖图见 client/graph.tsx）。
import { type ReactNode, useRef, useState } from "react";
import { type GestureResponderEvent, type LayoutChangeEvent, Pressable, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@getpaseo/plugin/client/ui";
import { type ProjectDetail, reopenAdvanceRpc, type Row, sessionReservation, type StepRef, type StepRow } from "../shared/board";
import { DetachLink } from "./adopt";
import { AiDraftedTag } from "./ai-drafted";
import { Card } from "./card";
import { usePrefetchModels } from "./data";
import { HeadIdeaButton, IdeaInput, IdeasHeadButtons, IdeasList, ideaPop, ProjectIdeaFab, useSelecting, useShownIdeas } from "./ideas";
import { openLimitSettings } from "./general";
import { isTouch, measureIn, useHover, useTip } from "./hover";
import {
  advanceAutoDeploy,
  clarifyHolder,
  deployLinked,
  lookOf,
  planRunning,
  reopenableAdvance,
  rowDiscussion,
  sessionLook,
} from "./live";
import { useDispatchBusy } from "./dispatch";
import { useLive } from "./livefeed";
import { useRpcJob } from "./rpc";
import { type QuietStep, quietStep, type StepSession, stagesWorking, stepSessions } from "./overlay";
import { timelineFold, useFold, useKeptCount, useTab } from "./memory";
import {
  ActionButton,
  actionLabel,
  ColumnHead,
  DeployingButton,
  deployListOf,
  GoButton,
  OnBar,
  overviewOf,
  Pane,
  Progress,
  ProjectHeadProgress,
  projectName,
  projectWaitingWhat,
  type Selection,
  SessionSubLine,
  AskLine,
  Spinner,
  SubDot,
  SubLine,
  Tabs,
  useBoardContext,
} from "./parts";
import { GraphPane } from "./graph";
import { ProjectDataBody } from "./projectdata";
import { ProjectIcon } from "./icon";
import { problemText } from "./problem";
import { RailSection } from "./stages";
import { useShownGroups } from "./triage";
import {
  blockedTooltipItems,
  deployLanding,
  deployProgress,
  deploySource,
  earlierCompleted,
  earlierShown,
  foldSummary,
  listedRows,
  projectFullBanner,
  projectRows,
  type RailSpin,
  requirementRowStatus,
  type StageDot,
  stageAuto,
  stageDot,
  stageRows,
  stageSpin,
  type TimelineStage,
  timelineStages,
} from "./sections";
import { barCounts, type Tally } from "./progress-bars";
import { RELEASE } from "./release-list";
import { ReleasePill } from "./release-pill";
import { ReleaseHeadRow } from "./stage-cards";
import { rowStatus } from "./status";
import { IDEA_FAB, PROJECT_ROW, stageNode } from "./style";
import { openSyncSettings, SyncGroup } from "./sync";
import { type I18n, useI18n } from "./i18n";
import { nonurgentNote, resolvedNote } from "./inbox-store";
import { day, list } from "./i18n/format";
import { DEPLOY, FIXES, CANDIDATE_STEPS, NONURGENT, planBusyLabel, RESOLVED } from "./words";
import { isMerged } from "./stage-plan";

export type ProjectTab = "reqs" | "graph" | "data";

/**
 * 项目那一栏（手机上项目那一页）：固定的栏头桌面眉标行「项目 · 28/40」（没有需求、还没拆步骤写一句），托管计划仓的项目右端「计划同步」（开设置里那一页）；
 * 标题行项目小图标、项目名、右端记想法的种子按钮和「规划」（种子按钮照 ideas.tsx HeadIdeaButton）；手机不画眉标和标题，一行左边进度、右边只有「规划」，
 * 记想法的种子按钮在三个标签页右下角悬浮（ideas.tsx ProjectIdeaFab），正文滚到底多留它的高（IDEA_FAB.room），
 * 再是标签「需求 N | 依赖图 | 项目数据」（记想法的框在「需求」页时间轴「想法」段里，不在栏头，三个标签页的标签行一样高）；
 * 标签在这一栏里原地换，右边开着的需求、步骤不动（桌面切到「依赖图」时由分栏那层收起需求栏，所以桌面传 tab、onTab 进来管，手机不传、自己记）。换了项目回到「需求」。
 */
export function ProjectPane({
  project,
  scrollPrefix = "",
  tab: given,
  onTab,
}: {
  project: string;
  scrollPrefix?: string;
  tab?: ProjectTab;
  onTab?(tab: ProjectTab): void;
}) {
  const i18n = useI18n();
  const { data, styles, compact } = useBoardContext();
  usePrefetchModels(project);
  const own = useTab<ProjectTab>("project", project, "reqs");
  const [tab, setTab] = given !== undefined && onTab ? [given, onTab] : own;
  const overview = overviewOf(data, project);
  const detail = data.project_details.find((p) => p.id === project);
  const managed = !!data.projects.find((p) => p.id === project)?.plan_sync;
  // 已完成按需求的状态数（不部署的项目做完也是 live）；「需求 N」写没做完的条数，含还没排进来的
  const total = detail?.requirements.length ?? overview?.requirements_count ?? 0;
  const done = detail?.requirements.filter((r) => r.state === "live").length ?? 0;
  const open = total - done;
  const headBox = useRef(null as View | null);
  const headRight = useRef(null as View | null);
  // 项目栏变了宽（开、关需求栏，拖窗口），栏头种子按钮的小框开着就重新量位置
  const head = (
    <View ref={headBox} collapsable={false} onLayout={() => ideaPop.moved(project)}>
      <ColumnHead
        eyebrow={i18n.t("common.noun.project")}
        title={compact ? null : (overview?.name ?? project)}
        icon={<ProjectIcon project={project} size={20} />}
        eyebrowRight={
          <View style={[styles.row, { gap: 12 }]}>
            {managed ? (
              <Pressable accessibilityRole="link" onPress={() => openSyncSettings(project)}>
                <Text style={[styles.small, { lineHeight: 16, textDecorationLine: "underline" }]}>{i18n.t("nav.settings.sync")}</Text>
              </Pressable>
            ) : null}
            {overview ? <DetachLink project={project} name={overview.name} /> : null}
          </View>
        }
        progress={<ProjectHeadProgress project={project} />}
        right={
          compact ? (
            <PlanButton project={project} />
          ) : (
            <View ref={headRight} collapsable={false} style={styles.headRight}>
              <HeadIdeaButton project={project} tab={tab} anchor={headRight} column={headBox} />
              <PlanButton project={project} />
            </View>
          )
        }
        tabs={
          <Tabs
            items={[
              { id: "reqs", label: i18n.t("project.reqsTab"), count: open },
              { id: "graph", label: i18n.t("graph.tab") },
              { id: "data", label: i18n.t("project.dataTab") },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
      >
        <ReopenAdvanceButton project={project} />
        {overview?.error ? (
          <Text style={styles.warn}>
            {i18n.t("common.load.unreadable")}
            {i18n.t("common.punct.colon")}
            {overview.error}
          </Text>
        ) : null}
        {detail?.unavailable_agents.length ? (
          <Text style={styles.warn}>
            {i18n.t("project.unavailableAgents", { names: list(i18n, detail.unavailable_agents) })}
          </Text>
        ) : null}
      </ColumnHead>
    </View>
  );
  const bottomPad = compact ? IDEA_FAB.room : undefined;
  const pane =
    tab === "graph" ? (
      <GraphPane project={project} head={head} scrollId={`${scrollPrefix}project-graph:${project}`} bottomPad={bottomPad} />
    ) : (
      <Pane head={head} scrollId={`${scrollPrefix}project${tab === "data" ? "-data" : ""}:${project}`} bottomPad={bottomPad}>
        {tab === "data" ? (
          <>
            <ProjectDataBody project={project} />
            {compact && overview ? (
              <View style={[styles.row, { justifyContent: "center", paddingBottom: 20 }]}>
                <DetachLink project={project} name={overview.name} />
              </View>
            ) : null}
          </>
        ) : (
          <ProjectBody project={project} />
        )}
      </Pane>
    );
  if (!compact) return pane;
  return (
    <View style={styles.fill}>
      {pane}
      <ProjectIdeaFab project={project} />
    </View>
  );
}

function ReopenAdvanceButton({ project }: { project: string }) {
  const i18n = useI18n();
  const { styles, openAgent } = useBoardContext();
  const toast = useToast();
  const reopen = useRpcJob(reopenAdvanceRpc);
  const agentId = useLive((live) => reopenableAdvance(live, project));
  const { mutate, isPending } = useMutation({
    mutationFn: reopen,
    onSuccess: (out) => {
      if (!out.ok) {
        toast.error(problemText(i18n, out.error) ?? out.error.code);
        return;
      }
      if (out.warning) toast.error(problemText(i18n, out.warning) ?? out.warning.code);
      openAgent(out.agentId);
    },
    onError: (error) => toast.error(error.message),
  });
  if (!agentId) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isPending, busy: isPending }}
      disabled={isPending}
      onPress={() => mutate({ project, agentId })}
      style={({ pressed }) => [styles.miniButton, { alignSelf: "flex-end" }, pressed ? styles.pressed : null, isPending ? { opacity: 0.5 } : null]}
    >
      <Text numberOfLines={1} style={styles.miniButtonText}>{i18n.t("project.reopenAdvance")}</Text>
    </Pressable>
  );
}

/**
 * 栏头「规划」（尺寸照 miniButton）：点了开派规划会话的确认框（三个场景）；同类会话停着先问去看它还是再派一个、处理同步冲突挡着时提示，
 * 都照 dispatch.tsx。项目级规划在做时（自动推进派出的会话还在做也算，live.ts planRunning）原地换成运行蓝淡底带点的「规划中」
 * 「自动整理中」「自动推进中」，点了进那个会话。按钮不缩、不折行，窄栏里让项目名截断（tests/project-layout）。
 */
function PlanButton({ project }: { project: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles, data } = board;
  const [hovered, setHovered] = useState(false);
  const running = useLive((live) => planRunning(live, project));
  const reservation = sessionReservation({ kind: "plan", project });
  const pending = useDispatchBusy(board.dispatchStore, running ? null : reservation);
  const hover = { onHoverIn: () => setHovered(true), onHoverOut: () => setHovered(false) };
  if (running?.waiting) return <GoButton agent={{ id: running.agentId, title: running.title }} wait />;
  if (running) {
    return (
      <Pressable
        {...hover}
        accessibilityRole="button"
        accessibilityLabel={i18n.t("common.live.goA11y", { title: running.title ?? running.agentId })}
        style={({ pressed }) => [styles.miniButton, styles.planBusy, pressed ? styles.pressed : hovered ? { backgroundColor: styles.p.infoTintHover } : null]}
        onPress={() => board.openAgent(running.agentId)}
      >
        <View style={styles.planHalo}>
          <View style={styles.planDot} />
        </View>
        <Text numberOfLines={1} style={[styles.miniButtonText, styles.planBusyText]}>
          {planBusyLabel(i18n, running.mode)}
        </Text>
      </Pressable>
    );
  }
  const label = actionLabel(i18n, "plan");
  const detail = data.project_details.find((p) => p.id === project);
  const language = data.projects.find((p) => p.id === project)?.language;
  return (
    <Pressable
      {...hover}
      accessibilityRole="button"
      accessibilityState={{ disabled: pending, busy: pending }}
      disabled={pending}
      style={({ pressed }) => [styles.miniButton, pressed ? styles.pressed : hovered ? styles.outlineHover : null, pending ? { opacity: 0.5 } : null]}
      onPress={() =>
        board.dispatch({
          kind: "plan",
          label,
          project,
          where: projectName(data, project),
          reservation,
          planning: { lang: language === "en" ? "en" : "zh", deployAuto: detail?.deploy_auto === true },
        })
      }
    >
      <Text numberOfLines={1} style={styles.miniButtonText}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 点了只办这一行：不让外面那一整行（点了到这条需求、收起第 4 栏）也收到。 */
function ownPress(onPress: () => void) {
  return (event: GestureResponderEvent) => {
    event.stopPropagation();
    onPress();
  };
}

/** 转圈加运行蓝字「进行中：步名」，点了到那一步。 */
function RunningLine({ step, onPress }: { step: StepRef; onPress(): void }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return <SubLine icon={<Spinner />} text={i18n.t("project.running", { name: step.name })} color={styles.p.infoText} onPress={ownPress(onPress)} />;
}

/** 底行成功色点「本轮结束：步名」、灰点「会话空闲：步名」，点了到那一步。 */
function QuietLine({ step, onPress }: { step: QuietStep; onPress(): void }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const finished = step.kind === "finished";
  const color = finished ? styles.p.successText : styles.muted.color;
  return (
    <SubLine
      icon={<SubDot color={finished ? styles.p.success : color} />}
      text={i18n.t(step.kind === "finished" ? "project.finished" : "project.sessionIdle", { name: step.name })}
      color={color}
      onPress={ownPress(onPress)}
    />
  );
}

/** 待部署浅绿字「● 待部署：步骤名 ›」（一步，点了到那一步）或「● N 步待部署 ›」（几步，点了到那条需求）。 */
function DeployLine({
  steps,
  onStep,
  onAll,
}: {
  steps: StepRef[];
  onStep(step: string): void;
  onAll(): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const only = steps.length === 1 ? steps[0] : undefined;
  return (
    <SubLine
      icon={<SubDot color={styles.p.deployText} />}
      text={only ? i18n.t("project.deployOne", { name: only.name }) : i18n.t("project.deploySteps", { count: steps.length })}
      color={styles.p.deployText}
      onPress={(event) => {
        event.stopPropagation();
        if (only) onStep(only.step);
        else onAll();
      }}
    />
  );
}

/**
 * 名下没开工的步挂着的会话（单步细化，overlay.ts stepSessions）：在跑运行蓝转圈「细化中：步名」、本轮结束成功色点「本轮结束：步名」，
 * 点了到那一步；停在提问卡上「待答 N 题 + 细化中：步名」，等批准警告色点「等你回话：步名」加「回话」，点了直达那个会话。
 * 派去开工、还没领下来的会话在跑写「进行中：步名」。
 */
function StepSessionLine({ session, onStep }: { session: StepSession; onStep(): void }) {
  const i18n = useI18n();
  const { styles, openAgent } = useBoardContext();
  const title = session.title || session.agent;
  const reply = (event: GestureResponderEvent) => {
    event.stopPropagation();
    openAgent(session.agent, true);
  };
  if (session.ask !== null) {
    return (
      <View style={{ paddingLeft: 20 }}>
        <AskLine ask={{ agent: session.agent, count: session.ask, session: session.title }} name={session.name} />
      </View>
    );
  }
  if (session.state === "wait") {
    return (
      <SubLine
        icon={<SubDot color={styles.p.warning} />}
        text={i18n.t("project.waitOne", { name: session.name })}
        color={styles.p.warningText}
        label={i18n.t("common.live.replyA11y", { title })}
        tail={<GoButton agent={{ id: session.agent, title: session.title }} wait />}
        onPress={reply}
      />
    );
  }
  if (session.state === "finished") return <QuietLine step={{ step: session.step, name: session.name, kind: "finished" }} onPress={onStep} />;
  return (
    <SubLine
      icon={<Spinner />}
      text={i18n.t(session.detail ? "project.detailing" : "project.running", { name: session.name })}
      color={styles.p.infoText}
      onPress={ownPress(onStep)}
    />
  );
}

/** 一行名下的步（零碎修补行是零碎修补的步）。 */
function stepsOf(row: Row, detail: ProjectDetail | undefined): StepRow[] {
  if (row.kind === "fix") return detail?.fixes.steps ?? [];
  return detail?.requirements.find((r) => r.req === row.req)?.steps ?? [];
}

function progressOf(row: Row, detail: ProjectDetail | undefined): Tally | null {
  const steps = stepsOf(row, detail);
  if (row.kind === "fix") return steps.length ? deployProgress(steps) : null;
  const req = detail?.requirements.find((r) => r.req === row.req);
  return req ? deployProgress(steps, req.progress) : null;
}

const R = PROJECT_ROW;

/**
 * 项目层的一行，栏多宽都排两行：第一行名字，有按钮时按钮顶在右上（名字补 pad 跟按钮中线齐平，名字折行时按钮还在首行右边）；
 * 第二行独占整行宽，没有就不画（栏最窄时的算账见 tests/project-layout）。
 */
function Line({
  first,
  second,
  button,
  pad,
}: {
  first: ReactNode;
  second?: ReactNode;
  button?: ReactNode;
  /** 有按钮时名字顶上补的留白：14 号名字 R.namePad，13 号状态标题 R.headPad。 */
  pad: number;
}) {
  const { styles } = useBoardContext();
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.row, { alignItems: "flex-start", gap: R.lineGap }]}>
        <View style={{ flex: 1, minWidth: 0, paddingTop: button ? pad : 0 }}>{first}</View>
        {button}
      </View>
      {second ?? null}
    </View>
  );
}

function RowView({ row, detail }: { row: Row; detail: ProjectDetail | undefined }) {
  const i18n = useI18n();
  const { data, styles, go, selection } = useBoardContext();
  const key = row.kind === "fix" ? FIXES : row.req;
  const on = selection.req === key && selection.project === row.project;
  // 名下的步是叠过实时会话的（client/overlay.ts）：在跑的照它，不直接用 running_steps
  const steps = stepsOf(row, detail);
  const running = steps.filter((s) => s.running && !isMerged(s));
  // 没有步在跑时底行写第一条本轮结束、再第一条会话空闲的步（只挑这一小块，会话输出刷新不重画）
  const quiet = useLive((snapshot) => (running.length ? null : quietStep(snapshot, row.project, steps)));
  // 名下没开工的步上的会话（单步细化）：行留在原段，另起子行；冲这一行的提问卡已经写在第二行的，那一个不再另起
  const sessions = useLive((snapshot) => stepSessions(snapshot, row.project, steps));
  const askStep = sessions.find((s) => s.agent === row.ask?.agent);
  const detailing = askStep ? sessions.filter((s) => s !== askStep) : sessions;
  const progress = progressOf(row, detail);
  // 浅成功色子行照待部署清单里这一行那组的步；部署段的需求整条都在等部署（右边写「已合并」），不再另起一行
  const toDeploy = row.stage === "deploy" ? [] : (deployListOf(data, row.project).groups.find((g) => g.req === key)?.steps ?? []);
  const title = row.kind === "fix" ? i18n.t("common.noun.fixes") : (row.title ?? row.req ?? "");
  // 不等你的行，状态字照叠过的行状态（sections.ts requirementRowStatus）：可接手、可开工的主题主色字（有步在跑也亮），
  // 在跑、会话空闲的留空，受阻的灰字能悬停看原因；底行有在跑、本轮结束、会话空闲的步时，只留主色字
  const look = requirementRowStatus(row);
  const tail = running.length > 0 || quiet !== null || detailing.length > 0;
  const statusText =
    look.code === null || (tail && look.tone !== "blue")
      ? ""
      : look.code === "to-release"
        ? i18n.t("project.release.row")
        : rowStatus(i18n, { ...row, status_code: look.code });
  const waiting = row.status_code === "waiting";
  // 立项段的会话子行：待澄清的需求有占着澄清的会话（含一轮已经结束的），或细化中（规划会话这一轮在拆它，实时叠加层挪回立项段的）
  const req = row.kind === "requirement" ? detail?.requirements.find((r) => r.req === row.req) : undefined;
  const subKind = look.code === "detailing" ? "detail" : "clarify";
  // 停在提问卡上的行（client/overlay.ts askingRow）：单行「待答 N 题 + 会话名」代替会话子行，同一个会话名不出现两次
  const sub = useLive((snapshot) =>
    row.ask ? null : sessionLook(
      snapshot,
      subKind === "detail"
        ? row.session_id
        : row.stage === "promote" && req?.state === "to-clarify"
          ? clarifyHolder(snapshot, row.project, req)?.agentId
          : null,
    ),
  );
  // 行名下的收件箱事项（等你的事、待跟进、待消化）有讨论会话：另起一条子行，停在提问卡上写「待答 N 题 + 讨论中：会话名」；右上的按钮不动
  const inboxes = [
    ...row.waiting.flatMap((w) => (w.action?.inbox ? [w.action.inbox] : [])),
    ...(row.nonurgent_items ?? []).map((item) => item.id),
    ...(req?.resolved ?? []),
  ];
  const talk = useLive((snapshot) => rowDiscussion(snapshot, row.project, inboxes));
  // 子行说了在澄清、细化，右上不再放灰框「澄清中」；收件箱的待你处理按钮照放
  const button = waiting && row.action && !(sub && row.action.id === "clarify") && row.action.id !== "stopped-unmerged" ? (
    <ActionButton action={row.action} project={row.project} where={title} />
  ) : null;
  const muted = on ? styles.mutedOn : styles.muted.color;
  // 状态字在第二行右边：等你的行带按钮的不写（按钮说了干什么），有会话子行的不写（子行说了）
  const status = button || sub
    ? ""
    : row.stage === "deliver" && row.completed
      ? i18n.t("project.completedOn", { day: day(i18n, row.completed) })
      : statusText;
  const tone =
    waiting
      ? { color: styles.p.warningText, fontWeight: "600" as const }
      : row.stage === "deliver"
        ? { color: styles.p.successText, fontWeight: "500" as const }
        : look.tone === "blue"
          ? { color: styles.p.accentText, fontWeight: "500" as const }
          : look.tone === "teal"
            ? { color: row.stage === "release" ? styles.p.releaseText : styles.p.deployText, fontWeight: "500" as const }
            : { color: muted, fontWeight: "400" as const };
  // 「澄清」按钮、会话子行和「待细化」「细化中」「澄清中」已经说明了下一步，省掉「还没拆步骤」。
  const noSteps = row.kind === "requirement" && (!progress || progress.total === 0) && !sub && !row.ask
    && row.action?.id !== "clarify" && look.code !== "needs-details" && look.code !== "detailing" && look.code !== "clarifying";
  const left = noSteps ? (
    <Text numberOfLines={1} style={[styles.small, on ? { color: styles.mutedOn } : null]}>
      {i18n.t("common.noun.noStepsYet")}
    </Text>
  ) : progress && progress.total > 0 ? (
    <Progress {...barCounts(progress, { no_deploy: !!detail?.no_deploy, no_release: detail?.no_release ?? true })} width={R.barW} />
  ) : null;
  const open = () => go({ project: row.project, req: key });
  // 落地段发了版本的需求：名字右边版本胶囊（主目标优先，悬停列全部目标；更早的行由 sections.ts earlierCompleted 带上版本）
  const pill =
    row.stage === "deliver" && (row.version || row.releases?.length) ? (
      <ReleasePill version={row.version ?? null} releases={row.releases ?? []} tipKey={`pill:${row.project}:${key}`} />
    ) : null;
  // 自动立项、自动澄清敲定的需求：第二行左边条和数后面带「AI 拟定」，放不下折到条下面，不挤状态字
  const drafted = req?.auto ? (
    <AiDraftedTag on="requirement" tipKey={`ai-drafted:${row.project}:${key}`} color={muted} onPress={open} />
  ) : null;
  // 停在提问卡上的行：第二行整行换成「待答 N 题 + 会话名」
  const second = row.ask ? (
    <AskLine ask={row.ask} name={askStep?.name} />
  ) :
    left || status || drafted ? (
      <View style={[styles.row, { gap: R.metaGap, minWidth: 0 }]}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: R.metaGap, rowGap: 4 }}>
          {left ? <View style={{ maxWidth: "100%" }}>{left}</View> : null}
          {drafted}
        </View>
        {status ? (
          look.hover && !button ? (
            <BlockedStatus hoverKey={`blocked:${row.project}:${key}`} steps={steps} text={status} style={tone} />
          ) : (
            <Text numberOfLines={1} style={[styles.small, { flexShrink: 0 }, tone]}>
              {status}
            </Text>
          )
        ) : null}
      </View>
    ) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status ? i18n.t("overview.pair", { a: title, b: status }) : title}
      accessibilityState={{ selected: on }}
      style={[styles.tlRow, on ? styles.lineOn : null]}
      onPress={open}
    >
      <OnBar on={on} tight />
      <Line
        first={
          pill ? (
            <View style={[styles.row, { alignItems: "flex-start", gap: R.lineGap }]}>
              <Text style={[styles.name, { lineHeight: R.nameLine, flex: 1, minWidth: 0 }]}>{title}</Text>
              <View style={{ paddingTop: 2 }}>{pill}</View>
            </View>
          ) : (
            <Text style={[styles.name, { lineHeight: R.nameLine }]}>{title}</Text>
          )
        }
        second={second}
        button={button}
        pad={R.namePad}
      />
      {sub ? <SessionSubLine kind={subKind} session={sub} /> : null}
      {talk ? (
        talk.ask ? (
          <AskLine ask={{ agent: talk.look.id, count: talk.ask, session: talk.look.title }} />
        ) : (
          <SessionSubLine kind="discuss" session={talk.look} />
        )
      ) : null}
      {running.map((step) => (
        <RunningLine
          key={step.step}
          step={step}
          onPress={() =>
            go({ project: row.project, req: key, step: step.step })
          }
        />
      ))}
      {detailing.map((session) => (
        <StepSessionLine key={session.step} session={session} onStep={() => go({ project: row.project, req: key, step: session.step })} />
      ))}
      {quiet ? <QuietLine step={quiet} onPress={() => go({ project: row.project, req: key, step: quiet.step })} /> : null}
      {toDeploy.length ? (
        <DeployLine
          steps={toDeploy}
          onStep={(step) => go({ project: row.project, req: key, step })}
          onAll={() => go({ project: row.project, req: key })}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * 需求行灰字「已细化」「已暂停」：桌面上指针停上来出气泡，逐条列名下受阻的步和简短原因（照 sections.ts blockedTooltipItems，
 * 气泡照 client/hover.tsx）；触屏跳过，手机上没有悬浮只写字，点行照旧进需求页看每步下面的原因。
 */
function BlockedStatus({
  hoverKey,
  steps,
  text,
  style,
}: {
  hoverKey: string;
  steps: StepRow[];
  text: string;
  style: { color: string; fontWeight: "400" | "500" | "600" };
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const hover = useHover();
  const ref = useRef(null as View | null);
  const label = (
    <Text numberOfLines={1} style={[styles.small, { flexShrink: 0 }, style]}>
      {text}
    </Text>
  );
  if (!hover) return label;
  return (
    <View
      ref={ref}
      collapsable={false}
      style={{ flexShrink: 0 }}
      onPointerEnter={(event) => {
        if (isTouch(event)) return;
        hover.store.enter(hoverKey);
        measureIn(ref.current, hover.root.current, (anchor) => {
          const { items, more } = blockedTooltipItems(i18n, steps);
          hover.store.showTip({
            key: hoverKey,
            anchor,
            blocked: {
              title: i18n.t("project.blockedTip"),
              items,
              more: more ? i18n.t("project.blockedMore", { count: more }) : null,
              paused: i18n.t("common.mark.paused"),
            },
          });
        });
      }}
      onPointerLeave={() => hover.store.leave(hoverKey)}
    >
      {label}
    </View>
  );
}

/**
 * 还没有提交的仓库（接入了有文件的普通文件夹、或本来就零提交）：时间轴顶上一条淡警告色的引导，右边「整理初始提交」派会话
 * （开在项目根，先核对 .gitignore、列出要提交的文件给人看过再提交）。读不到的项目不画。
 */
function ZeroCommitBar({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const overview = overviewOf(data, project);
  if (!overview?.zero_commit || overview.error) return null;
  return (
    <Card styles={styles} padded tone="warn" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
        <Text style={[styles.name, { fontWeight: "600" }]}>{i18n.t("adopt.zero.title")}</Text>
        <Text style={styles.muted}>{i18n.t("adopt.zero.body")}</Text>
      </View>
      <ActionButton action={{ id: "initial-commit" }} project={project} where={overview.name} />
    </Card>
  );
}

/**
 * 项目跑满并行步骤上限、又有步只卡在上限上（调大就能派）时，需求列表顶上一条中性提示（照 sections.ts projectFullBanner）：
 * 浅底细边、不用警告色，写占用和上限，右边主色字「调整上限 ›」开设置「通用」页、弹这个项目的编辑框。窄栏里整条折行。
 */
function FullBanner({ project }: { project: string }) {
  const i18n = useI18n();
  const toast = useToast();
  const { data, styles } = useBoardContext();
  const banner = projectFullBanner(data.project_details.find((p) => p.id === project));
  if (!banner) return null;
  const text = [styles.text, { fontSize: 13, lineHeight: 19 }];
  return (
    <Card
      styles={styles}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "flex-start",
        // 中文前段以全角逗号收尾，段间不再加空；英文两句之间留一个空格宽
        columnGap: i18n.lang === "zh-CN" ? 0 : 4,
        rowGap: 4,
        paddingVertical: 8,
        paddingHorizontal: 10,
      }}
    >
      {/* 前后两段各自成块，放不下只在段间折，不会单个字掉到下一行 */}
      <Text style={[text, { flexShrink: 1, minWidth: 0 }]}>
        {i18n.t("project.fullHead", { used: banner.used, limit: banner.limit })}
      </Text>
      <Text style={[text, { flexShrink: 1, minWidth: 0 }]}>
        {i18n.t(banner.resume ? "project.fullTailResume" : "project.fullTail")}
      </Text>
      <Pressable
        accessibilityRole="link"
        style={{ marginLeft: "auto", paddingLeft: 8 }}
        onPress={() => (openLimitSettings(project) ? null : toast.error(i18n.t("dispatch.noSettings")))}
      >
        <Text style={[styles.link, { fontSize: 13, lineHeight: 19 }]}>{`${i18n.t("step.adjustLimit")} ›`}</Text>
      </Pressable>
    </Card>
  );
}

/** 等你部署、部署中那一行的第一行字：「等你部署：3 步」，一步都没了（数据还没到、正在部署的刚上完）只写状态。 */
function deployHead(i18n: Pick<I18n, "t">, status: string, merged: number): string {
  return merged ? i18n.t("project.deployHead", { status, count: merged }) : status;
}

/** 入口卡的读屏名：第一行加上第二行（有的话）。 */
function deployLabel(i18n: Pick<I18n, "t">, text: string, source: [string, string] | null): string {
  return source ? i18n.t("overview.pair", { a: text, b: source.join(" ") }) : text;
}

/**
 * 自动推进接管部署时，入口卡一行至少多宽才把标题和「手动部署」并排；窄于此就把按钮折到卡片底部右齐，免得长英文标题被挤成四行。
 * 中文「手动部署」窄、标题短，最窄栏（199）也能并排 1-2 行；英文「Manual deploy」约 118、留 10 间距，要留够约 124 给标题（最多折两行）。
 */
const AUTO_DEPLOY_SIDE_W = { en: 252, zh: 160 } as const;

function autoDeployStack(rowW: number, lang: string): boolean {
  if (rowW <= 0) return false;
  return rowW < (lang === "zh-CN" ? AUTO_DEPLOY_SIDE_W.zh : AUTO_DEPLOY_SIDE_W.en);
}

/**
 * 「部署」段顶上按项目算的入口卡（自成一张卡，跟下面整条已合并的需求分开）：等你部署浅成功色淡底、竖条，「等你部署：N 步」加主操作按钮「部署」，
 * 有步留在部署段以外时第二行写几步在哪段（照 sections.ts deploySource）；整张卡能点，开待部署清单（只有一步时连那一步，照 sections.ts deployLanding），
 * 选中时换深一档的底；部署会话等你回话淡警告色底、警告色竖条，按钮跳到那个会话；正在部署照 DeployingRow。
 * 自动推进接管部署时（client/live.ts advanceAutoDeploy）第一行换成「待自动部署：N 步」，下面一行写部署时机（有来源行时放在它上面），
 * 按钮是次要描边的「手动部署」（parts.tsx ActionButton）；窄栏放不下同行时（AUTO_DEPLOY_SIDE_W）把按钮折到底部右齐，标题独占整行、不挤成多行。
 */
function DeployHeadRow({ row, project }: { row: Row; project: string }) {
  const i18n = useI18n();
  const { data, styles, selection } = useBoardContext();
  const [rowW, setRowW] = useState(0);
  const auto = useLive((snapshot) => advanceAutoDeploy(snapshot, project));
  if (row.status_code === "deploying") return <DeployingRow row={row} project={project} />;
  const status = rowStatus(i18n, row);
  const button = row.action ? <ActionButton action={row.action} project={project} where={status} /> : null;
  if (row.action?.id === "reply") {
    return (
      <View style={[styles.tlRow, { backgroundColor: styles.p.warningTint }]}>
        <View style={[styles.tlOnBar, { backgroundColor: styles.p.warning }]} />
        <Line
          first={<Text style={[styles.status, { color: styles.p.warningText, fontWeight: "600", lineHeight: R.headLine }]}>{status}</Text>}
          second={<Text style={styles.muted}>{i18n.t("overview.deploySession")}</Text>}
          button={button}
          pad={R.headPad}
        />
      </View>
    );
  }
  const list = deployListOf(data, project);
  const text = !auto
    ? deployHead(i18n, status, list.total)
    : list.total
      ? i18n.t("project.autoDeployQueuedCount", { count: list.total })
      : i18n.t("project.autoDeployQueued");
  const source = deploySource(i18n, list);
  const timing = auto ? i18n.t(`project.autoDeployTiming.${auto.timing}`) : null;
  const sourceLine = source ? <DeploySourceLine parts={source} project={project} /> : null;
  const stack = Boolean(auto) && Boolean(button) && autoDeployStack(rowW, i18n.lang);
  const measure = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    setRowW((prev) => (prev === next ? prev : next));
  };
  return (
    <DeployRowFrame project={project} label={deployLabel(i18n, timing ? i18n.t("overview.pair", { a: text, b: timing }) : text, source)}>
      <View style={{ gap: 6 }} onLayout={measure}>
        <Line
          first={<Text style={[styles.status, { color: styles.p.deployText, fontWeight: "600", lineHeight: R.headLine }]}>{text}</Text>}
          second={timing ? (
            <View style={{ gap: 2 }}>
              <Text style={[styles.muted, deployPicked(selection, project) ? { color: styles.mutedOn } : null]}>{timing}</Text>
              {sourceLine}
            </View>
          ) : (sourceLine ?? undefined)}
          button={stack ? null : button}
          pad={R.headPad}
        />
        {stack ? <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>{button}</View> : null}
      </View>
    </DeployRowFrame>
  );
}

/**
 * 入口卡第二行「另有 N 步在开发段 · 待部署清单 ›」：两块各自成块，放不下只在块间折（照 FullBanner），13 号灰字照「部署会话」那行；
 * 整张卡能点，这行不另做按钮。
 */
function DeploySourceLine({ parts, project }: { parts: [string, string]; project: string }) {
  const { styles, selection } = useBoardContext();
  const on = deployPicked(selection, project);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4 }}>
      {parts.map((part) => (
        <Text key={part} style={[styles.muted, { flexShrink: 1, minWidth: 0 }, on ? { color: styles.mutedOn } : null]}>
          {part}
        </Text>
      ))}
    </View>
  );
}

/** 待部署清单是不是正开着（入口卡选中）。 */
function deployPicked(selection: Selection, project: string): boolean {
  return selection.project === project && selection.req === DEPLOY;
}

/** 待部署浅绿淡底（deployTint）、竖条、整行开待部署清单的一行（等你部署、部署中都用），选中时换深一档的底。 */
function DeployRowFrame({ project, label, children }: { project: string; label: string; children: ReactNode }) {
  const { data, styles, selection, compact, go } = useBoardContext();
  const on = deployPicked(selection, project);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      style={[styles.tlRow, on ? styles.lineOn : { backgroundColor: styles.p.deployTint }]}
      onPress={() => go(deployLanding(project, deployListOf(data, project), compact))}
    >
      <View style={[styles.tlOnBar, { backgroundColor: styles.p.deployText }, on ? { width: 4 } : null]} />
      {children}
    </Pressable>
  );
}

/** 「部署中：N 步」：浅成功色字，部署会话真在跑时前面一个同色转圈（等批准、停了不转）；有会话能跳时右边「进行中」。 */
function DeployingRow({ row, project }: { row: Row; project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const list = deployListOf(data, project);
  const text = deployHead(i18n, rowStatus(i18n, row), list.total);
  const source = deploySource(i18n, list);
  const links = data.project_details.find((p) => p.id === project)?.deploy_sessions ?? [];
  const spin = useLive((snapshot) => lookOf(deployLinked(snapshot, project, links), true).spin);
  const label = <Text style={[styles.status, { color: styles.p.deployText, fontWeight: "600", lineHeight: R.headLine }]}>{text}</Text>;
  return (
    <DeployRowFrame project={project} label={deployLabel(i18n, text, source)}>
      <Line
        first={
          spin ? (
            // 转圈放进跟子行一样的 14 × 18 槽、顶齐，对着第一行字的中线
            <View style={[styles.row, { alignItems: "flex-start", gap: 6 }]}>
              <View style={styles.subSlot}>
                <Spinner tone="teal" />
              </View>
              <View style={{ flexShrink: 1, minWidth: 0 }}>{label}</View>
            </View>
          ) : (
            label
          )
        }
        second={source ? <DeploySourceLine parts={source} project={project} /> : undefined}
        button={<DeployingButton project={project} sessionId={row.session_id} />}
        pad={R.headPad}
      />
    </DeployRowFrame>
  );
}

/** 正文顶上的「等你配置」提示条（跟计划同步、并行已满一样有事才画）：淡警告色底、警告色竖条，「等你配置」「还没选部署方式」，右边按钮「配置」。 */
function ConfigureBanner({ row, project }: { row: Row; project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const status = rowStatus(i18n, row);
  return (
    <Card styles={styles}>
      <View style={[styles.cardRow, { backgroundColor: styles.p.warningTint }]}>
        <View style={[styles.onBar, { backgroundColor: styles.p.warning }]} />
        <Line
          first={<Text style={[styles.status, { color: styles.p.warningText, fontWeight: "600", lineHeight: R.headLine }]}>{status}</Text>}
          second={<Text style={styles.muted}>{projectWaitingWhat(i18n, data, project, "configure")}</Text>}
          button={row.action ? <ActionButton action={row.action} project={project} where={status} /> : null}
          pad={R.headPad}
        />
      </View>
    </Card>
  );
}

/**
 * 时间轴上的一段（轨道零件照 stages.tsx RailSection）：段头「园艺图标 段名 条数」，折着的落地把条数换成「28 条 · 最后 12-02」；
 * 空段只占一行、不能点；有条目的点段头折叠、展开，按项目、段记住（useFold：auto 是默认开不开，holds 是选中项在这段里，在就自己展开）；
 * foldable 为假时（想法选择模式里）不画折叠箭头、点段头不折，省出的宽给段头按钮。
 * 竖线从第一段的节点连到最后一段的节点，都是淡灰的。
 */
function TimelineSection({
  project,
  stage,
  items,
  count,
  dot,
  spin,
  auto,
  holds,
  summary,
  right,
  fixed,
  foldable = true,
  first,
  last,
  children,
}: {
  project: string;
  stage: TimelineStage;
  /** 段里有几样（含部署段、发布段顶上那种按项目算的入口卡）：0 是空段。 */
  items: number;
  /** 段头写的条数（需求、零碎修补、想法），0 不写。 */
  count: number;
  dot: StageDot;
  spin: RailSpin;
  auto: boolean;
  holds: boolean;
  /** 折着时替掉条数的一句。 */
  summary?: string;
  /** 段头右边、折叠箭头前面的按钮（「想法」段的「选择」「归类立项」）。 */
  right?: ReactNode;
  /** 段头下面、折叠管不到的一格（「想法」段记想法的框）：段折着、段是空的也画。 */
  fixed?: ReactNode;
  /** 能不能点段头折叠（有箭头）：想法选择模式里暂停。 */
  foldable?: boolean;
  first: boolean;
  last: boolean;
  children: ReactNode;
}) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const [open, setOpen] = useFold(timelineFold(project, stage), auto, holds);
  const empty = items === 0;
  const name = i18n.t(`project.stage.${stage}`);
  const after = !open && summary ? summary : count ? String(count) : null;
  return (
    <RailSection
      node={stageNode(stage, dot, spin, styles.p)}
      top={first ? "transparent" : theme.colors.border}
      bottom={last ? "transparent" : theme.colors.border}
      last={last}
      name={name}
      nameStyle={empty ? { color: theme.colors.foregroundMuted, fontWeight: "500" } : { color: theme.colors.foreground, fontWeight: "600" }}
      after={after ? <Text numberOfLines={1} style={[styles.groupCount, { flexShrink: 1 }]}>{after}</Text> : null}
      right={right}
      fixed={fixed}
      open={!empty && open}
      onToggle={empty || !foldable ? undefined : () => setOpen(!open)}
      label={after ? i18n.t("overview.pair", { a: name, b: after }) : name}
      tight
    >
      {children}
    </RailSection>
  );
}

export function ProjectBody({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles, selection } = useBoardContext();
  const rows = data.rows.filter((row) => row.project === project);
  const detail = data.project_details.find((p) => p.id === project);
  const ideas = useShownIdeas(project);
  const selecting = useSelecting(project).on;
  const [requested, setRequested] = useKeptCount(`earlier:${project}`, 0);
  const { configure } = projectRows(rows);
  const byStage = stageRows(rows, project);
  // 零碎修补全做完超过 7 天 pg 不再给行：留在落地段「更早」里（选中它时 isPicked(FIXES) 让落地展开、列到它）
  const hasFixRow = listedRows(rows, project).some((row) => row.kind === "fix");

  const recent = byStage.deliver.rows;
  // 近 7 天以外完成的需求：pg 不给行，从全部需求里补，「更早」逐批列（照 sections.ts earlierCompleted、earlierShown）
  const earlier = earlierCompleted(detail, recent, !hasFixRow);
  const isPicked = (req: string) => selection.project === project && selection.req === req;
  const pickedEarlier = earlier.findIndex((r) => isPicked(r.req));
  const { shown, next } = earlierShown(earlier.length, requested, pickedEarlier);
  // 落地段里有零碎修补（近 7 天那行或「更早」里那条）时，折着的一句不说「N 条需求」
  const withFixes = recent.some((row) => row.kind === "fix") || earlier.some((r) => r.req === FIXES);
  const last = recent
    .map((row) => row.completed ?? "")
    .concat(earlier.map((r) => r.completed ?? ""))
    .sort()
    .pop();
  const stages = timelineStages(detail);
  // 发布段顶上的待发布入口卡：pg 不给发布行，照 release_list 有没有步来画（不是 waiting，不进角标）
  const releaseCard = (detail?.release_list.total ?? 0) > 0;
  const headOf = (stage: TimelineStage) => (stage === "release" ? (releaseCard ? 1 : 0) : stage !== "ideas" && byStage[stage].head ? 1 : 0);
  const working = useLive((snapshot) => stagesWorking(snapshot, project, byStage, detail));
  const rowsOf = (stage: TimelineStage): Row[] => (stage === "ideas" ? [] : byStage[stage].rows);
  const itemsOf = (stage: TimelineStage) =>
    stage === "ideas" ? ideas.length : stage === "deliver" ? recent.length + earlier.length : rowsOf(stage).length + headOf(stage);
  const othersEmpty = stages.every((stage) => stage === "deliver" || itemsOf(stage) === 0);
  const holds = (stage: TimelineStage) =>
    rowsOf(stage).some((row) => isPicked(row.kind === "fix" ? FIXES : (row.req ?? ""))) ||
    (stage === "deploy" && !!byStage.deploy.head && isPicked(DEPLOY)) ||
    (stage === "release" && releaseCard && isPicked(RELEASE)) ||
    (stage === "deliver" && pickedEarlier >= 0) ||
    (stage === "ideas" && selecting);
  const rowViews = (list: Row[]) => list.map((row) => <RowView key={row.req ?? row.kind} row={row} detail={detail} />);
  const body = (stage: TimelineStage): ReactNode => {
    if (stage === "ideas") return <IdeasList project={project} ideas={ideas} />;
    const { head, rows: own } = byStage[stage];
    if (stage === "deploy" || stage === "release") {
      // 按项目算的入口卡自成一张卡，跟下面整条已合并（已部署）的需求分开（段身 tlBody 自带间距）；哪样没有就不画那张
      const card = stage === "release" ? (releaseCard ? <ReleaseHeadRow project={project} /> : null) : head ? <DeployHeadRow row={head} project={project} /> : null;
      return (
        <>
          {card ? <Card styles={styles}>{card}</Card> : null}
          {own.length ? (
            <Card styles={styles} divided>
              {rowViews(own)}
            </Card>
          ) : null}
        </>
      );
    }
    if (stage !== "deliver") {
      return (
        <Card styles={styles} divided>
          {rowViews(own)}
        </Card>
      );
    }
    return (
      <Card styles={styles} divided>
        {rowViews(own)}
        {earlier.slice(0, shown).map((r) => (
          <RowView
            key={r.req}
            row={{
              stage: "deliver",
              status_code: "completed",
              action: null,
              waiting: [],
              project,
              ...(r.req === FIXES ? { kind: "fix" as const } : { kind: "requirement" as const, req: r.req, title: r.title }),
              ...(r.completed ? { completed: r.completed } : null),
              version: r.version,
              releases: r.releases,
              released_on: r.released_on,
            }}
            detail={detail}
          />
        ))}
        {next ? <EarlierButton count={next} onPress={() => setRequested(shown + next)} /> : null}
      </Card>
    );
  };
  return (
    <View style={styles.timeline}>
      <OtherBar project={project} />
      <SyncGroup project={project} />
      <ZeroCommitBar project={project} />
      <FullBanner project={project} />
      {configure ? <ConfigureBanner row={configure} project={project} /> : null}
      <View>
        {stages.map((stage, index) => {
          const items = itemsOf(stage);
          const own: Pick<Row, "status_code" | "action">[] = stage === "ideas" ? [] : [...rowsOf(stage), ...(byStage[stage].head ? [byStage[stage].head!] : [])];
          const dot = stageDot(stage, own, items);
          return (
            <TimelineSection
              key={stage}
              project={project}
              stage={stage}
              items={items}
              count={stage === "ideas" || stage === "deliver" ? items : rowsOf(stage).length}
              dot={dot}
              spin={stageSpin(stage, dot, !!working[stage])}
              auto={stageAuto(stage, othersEmpty)}
              holds={holds(stage)}
              summary={stage === "deliver" ? foldSummary(i18n, withFixes ? "items" : "requirements", items, last) : undefined}
              right={stage === "ideas" ? <IdeasHeadButtons project={project} ideas={ideas} /> : undefined}
              fixed={stage === "ideas" ? <IdeaInput project={project} /> : undefined}
              foldable={!(stage === "ideas" && selecting)}
              first={index === 0}
              last={index === stages.length - 1}
            >
              {body(stage)}
            </TimelineSection>
          );
        })}
      </View>
      {!rows.length && !detail?.requirements.length ? <Text style={styles.hint}>{i18n.t("project.noReqs")}</Text> : null}
    </View>
  );
}

/** 落地段最底下一行「更早 20 条」：每点一次多列一批，到头了不画。 */
function EarlierButton({ count, onPress }: { count: number; onPress(): void }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.tlRow, pressed ? styles.pressed : null]}
      onPress={onPress}
    >
      <Text style={[styles.status, styles.linkLine]}>{i18n.t("project.earlier", { count })}</Text>
    </Pressable>
  );
}

/**
 * 项目栏「需求」页正文最顶上（提示条、时间轴上面）的一排胶囊，随正文滚：依次列非零的「候选 N」「待跟进 N」「待消化 N」，
 * 三项都是 0 整条不画、不占高；放不下折行、不截字。要你本人看的（「候选」里有待决策、「待跟进」）主题主色淡底细边、字前一个主色点、主色数，
 * 别的（只有待分流的「候选」、「待消化」）中性浅底细边；点了在右边开那一页，开着的那项深一档主色淡底、实主色边、主色字加粗。桌面指针停在「候选」「待跟进」「待消化」上出细分
 * （「待分流 X · 待决策 Y」「等你答复 X · 等你去办 Y」「已答复 X · 已办完 Y」，照 hover.tsx useTip），触屏不弹。
 */
function OtherBar({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const detail = data.project_details.find((p) => p.id === project);
  const triage = useShownGroups(project);
  if (!detail) return null;
  const items = [
    {
      req: CANDIDATE_STEPS,
      name: i18n.t("common.noun.candidates"),
      count: detail.candidates.count,
      tip: i18n.t("triage.counts", { triage: triage.needsTriage.length, decision: triage.needsDecision.length }),
      attention: triage.needsDecision.length > 0,
    },
    { req: NONURGENT, name: i18n.t("common.noun.nonurgent"), count: detail.nonurgent.count, tip: nonurgentNote(i18n, detail.nonurgent.items), attention: true },
    { req: RESOLVED, name: i18n.t("common.noun.resolved"), count: detail.resolved.count, tip: resolvedNote(i18n, detail.resolved.items), attention: false },
  ].filter((item) => item.count > 0);
  if (!items.length) return null;
  return (
    <View style={styles.otherBar}>
      {items.map((item) => (
        <OtherItem key={item.req} project={project} {...item} />
      ))}
    </View>
  );
}

function OtherItem({
  project,
  req,
  name,
  count,
  tip,
  attention,
}: {
  project: string;
  req: string;
  name: string;
  count: number;
  tip: string | null;
  attention: boolean;
}) {
  const i18n = useI18n();
  const { styles, go, selection } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const hint = useTip(`other:${project}:${req}`, tip ?? "");
  const on = selection.req === req && selection.project === project;
  return (
    <Pressable
      ref={hint.ref}
      accessibilityRole="button"
      accessibilityLabel={tip ? i18n.t("overview.pair", { a: `${name} ${count}`, b: tip }) : `${name} ${count}`}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [
        styles.otherItem,
        attention ? styles.otherItemAttn : null,
        on ? styles.otherItemOn : hovered ? (attention ? styles.otherItemAttnHover : styles.outlineHover) : null,
        pressed ? styles.pressed : null,
      ]}
      onHoverIn={() => {
        setHovered(true);
        if (tip) hint.onHoverIn();
      }}
      onHoverOut={() => {
        setHovered(false);
        hint.onHoverOut();
      }}
      onPress={() => {
        hint.onHoverOut();
        go({ project, req });
      }}
    >
      {attention ? <View style={styles.otherDot} /> : null}
      <Text numberOfLines={1} style={[styles.otherText, attention ? styles.otherTextAttn : null, on ? styles.otherTextOn : null]}>
        {name}
      </Text>
      <Text numberOfLines={1} style={[styles.otherCount, attention ? styles.otherCountAttn : null, on ? styles.otherCountOn : null]}>
        {count}
      </Text>
    </Pressable>
  );
}
