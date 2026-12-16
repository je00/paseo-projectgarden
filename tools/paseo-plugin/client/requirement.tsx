// 需求：栏头固定（名字、标题下「[三段条] N/M」、两个标签）。「步骤」：先是要你做的那件事的原文（带按钮，写明挡的是哪一步），
// 然后一张卡列没做完的步（不分组，按推进先后），最底下沉底、默认折着的已部署（已完成）。点条上一段原地只看这一段，标签下吸顶一条提示和「显示全部 ×」。
// 「需求说明」：需求目标和验收标准全文，别的节各折一行。
// 零碎修补、候选、待跟进也在这一层，各是一张单子；待部署清单也在这一层：整个项目已合并没部署的步骤按需求分组，顶上带「部署」。
import { type ReactNode, useEffect, useMemo } from "react";
import { AttachmentSummary, attachmentCount, attachmentIndex, NO_ATTACHMENTS } from "./attachment-list";
import { AttachmentScope } from "./attachment-preview";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import { type AfterParts, afterParts, detailGuardParts, overlapParts } from "../shared/after";
import {
  type InboxItem,
  isAutoSession,
  type Layers,
  type ProjectDetail,
  type Requirement,
  type StepRef,
  type StepRow,
  suggestedPick,
  type Waiting,
} from "../shared/board";
import { effortName, findOffered, levelOf, pickName } from "../shared/models";
import { releaseLines, reqDocSections, sectionName, stepLook } from "./detail";
import { type Delivery, isMerged } from "./stage-plan";
import { useI18n } from "./i18n";
import { day } from "./i18n/format";
import { ResolvedCard, resolvedById, ResolvedHead, ResolvedList } from "./inbox";
import { nonurgentGroups, nonurgentNote } from "./inbox-store";
import { useModels } from "./data";
import { advanceAutoDeploy, askOf, liveState, lookOf, planAgent, stepLinked } from "./live";
import { useLive } from "./livefeed";
import { stepSession } from "./overlay";
import { useStickyTab, useTab } from "./memory";
import { filterTone } from "./style";
import { CandidateGroups, TriageButton } from "./triage";
import { ReqRmButton } from "./req-rm-button";
import { AiDraftedTag } from "./ai-drafted";
import { Card } from "./card";
import {
  ActionButton,
  ColumnHead,
  DeployingButton,
  deployListOf,
  DetailingButton,
  DocSections,
  FilterBar,
  FoldGroup,
  GoButton,
  RunningGoButton,
  GroupDot,
  GroupHead,
  Level,
  liveColor,
  OnBar,
  Pane,
  Spinner,
  Square,
  Tabs,
  useBoardContext,
  WaitingCard,
  waitingLabel,
} from "./parts";
import {
  type BarPart,
  barFilter,
  filterLine,
  foldSummary,
  inboxWaiting,
  isStartableReady,
  lastDone,
  paneHolds,
  partHint,
  partName,
  partSteps,
  partText,
  pausedLine,
  pressPart,
  projectRows,
  stepAction,
  stepBarParts,
  stepSections,
  waitingFor,
  waitingSteps,
} from "./sections";
import { afterSentence, afterSplit, gradeText } from "./texts";
import { bothStages } from "./progress-bars";
import { RELEASE } from "./release-list";
import { ReleaseListPane } from "./release-list-page";
import { DEPLOY, FIXES, CANDIDATE_STEPS, liveWord, modelText, NONURGENT, planLiveWord, RESOLVED, stepState } from "./words";

/** 需求栏的名字（client/detail.ts，离线测试在那里）。 */
export { reqTitle } from "./detail";

/** 步骤行状态字的语义色：待你处理警告色、可开工主题主色、已合并等部署浅成功色（都是够对比度的字色）。 */
const TONE_TEXT = { orange: "warningText", blue: "accentText", teal: "mergedText" } as const;

/**
 * 一步一行，最多两行：第一行方块、步名，右边三格小图标挨着状态字（有按钮的换成按钮）；第二行只放一样：
 * 领不了、接手不了的原因，等哪一步合并，暂停原因，或者「开工」「接手」会预填的模型。难度和类型的全称在图标的读屏和悬停上，列表不写字。
 * 已暂停、没事等你的步（sections.ts pausedLine）：没被挡住的给「接手」、第二行写暂停原因，被挡住的不给按钮、第二行写挡着它的。
 * 有会话真在跑时方块换成转圈；已开工的步命中没归档的 Paseo 会话时，状态字写会话此刻怎样（只写本轮结束、出错，别的转圈和按钮已经说了），
 * 行尾加「前往会话」或「回话」（步名可折两行）。没开工的步挂着会话（单步细化，overlay.ts stepSession）时同样转圈、步名可折两行：
 * 在跑行尾是运行蓝的「细化中」（点了进会话），停在提问卡、等批准是「回话」，本轮结束、空闲、出错写出来再加「前往会话」。
 */
function StepLine({
  project,
  req,
  step,
  waiting,
}: {
  project: string;
  req: string;
  step: StepRow;
  waiting: Waiting[];
}) {
  const i18n = useI18n();
  const { styles, go, selection } = useBoardContext();
  const on = paneHolds(selection, project, step.step);
  const l = stepLook(i18n, step, waiting);
  const color = l.tone === "muted" ? (on ? styles.mutedOn : styles.muted.color) : styles.p[TONE_TEXT[l.tone]];
  const startable = isStartableReady(step);
  const mine = waiting.some((w) => w.step === step.step);
  const paused = pausedLine(i18n, step, mine);
  const resumable = paused?.resume === true;
  const stuck = paused && !paused.resume ? paused : null;
  // 已合并（含已部署）、已完成的不画难度
  const merged = isMerged(step);
  const level = merged ? 0 : levelOf(step.difficulty);
  const grade = gradeText(i18n, step);
  const after =
    step.state === "ready"
      ? (afterParts(step.waiting_after) ?? overlapParts(step.overlapping_steps))
      : step.state === "needs-details"
        ? detailGuardParts(step)
        : (stuck?.parts ?? null);
  const why = l.why ?? stuck?.why ?? null;
  const reason = resumable ? paused.reason : null;
  const accessWhy = why ?? afterSentence(i18n, after) ?? reason;
  const action = stepAction(step);
  const muted = on ? { color: styles.mutedOn } : null;
  // 步是叠过实时会话的（client/overlay.ts）：转不转照 running；命中没归档的 Paseo 会话时，已开工的步右边写会话此刻怎样，
  // 行尾给「前往会话」或「回话」；已合并、已完成的字和行尾不动
  const live = useLive((snapshot) => {
    const look = lookOf(stepLinked(snapshot, project, step), false);
    return { state: look.state, agent: look.main ? { id: look.main.id, title: look.main.title } : null };
  });
  const started = step.state === "in-progress";
  const session = useLive((snapshot) => stepSession(snapshot, project, step));
  // 停在提问卡上的单步细化会话也是等你回话
  const liveState = started ? live.state : session ? (session.ask !== null ? "wait" : session.state) : null;
  const text = liveState ? liveWord(i18n, liveState) : l.text;
  const textColor = liveState && !on ? liveColor(styles, liveState) : color;
  const goTo = started ? live.agent : session ? { id: session.agent, title: session.title } : null;
  const spin = step.running || session?.state === "run";
  // 转圈说了在跑、待你处理的「回话」说了在等你、灰按钮说了有会话闲着，行尾不再写字，窄栏里给步名留地方（读屏名照旧带上）；
  // 本轮结束、出错要你去看，照写；没开工的步上会话闲着也写（不然看不出那个灰按钮是哪来的会话）
  const quiet = goTo !== null && (liveState === "run" || liveState === "wait" || (started && liveState === "idle"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${[step.name, text, level && grade ? grade : null].filter(Boolean).join(i18n.t("requirement.sep"))}${accessWhy ? `${i18n.t("common.punct.colon")}${accessWhy}` : ""}`}
      accessibilityState={{ selected: on }}
      style={[styles.cardRow, { gap: 3 }, on ? styles.lineOn : null]}
      onPress={() => go({ project, req, step: step.step })}
    >
      <OnBar on={on} />
      <View style={styles.stepHead}>
        {spin ? (
          // 转圈 14 像素，占小方块的 10 像素位置，下面一行不用跟着挪
          <View style={{ margin: -2 }}>
            <Spinner />
          </View>
        ) : (
          <Square kind={l.square === "run" ? "started" : l.square} />
        )}
        <Text numberOfLines={goTo ? 2 : 1} style={[styles.name, { flex: 1, minWidth: 0 }]}>
          {step.name}
        </Text>
        <View style={styles.stepRight}>
          {level ? <Level n={level} p={styles.p} size="sm" label={grade} /> : null}
          {action ? (
            <ActionButton action={action} project={project} where={step.name} />
          ) : quiet ? null : (
            <Text numberOfLines={1} style={[styles.stepStatus, { color: textColor }]}>
              {text}
            </Text>
          )}
          {goTo && session && liveState === "run" ? (
            <RunningGoButton agent={goTo} label={i18n.t(session.detail ? "common.status.detailing" : "common.status.running")} />
          ) : goTo ? (
            <GoButton agent={goTo} wait={liveState === "wait"} />
          ) : null}
        </View>
      </View>
      {why ? (
        <Text numberOfLines={1} style={[styles.small, styles.stepBelow, { lineHeight: 17 }, muted]}>
          {why}
        </Text>
      ) : after ? (
        <View style={styles.stepBelow}>
          <AfterLine project={project} parts={after} on={on} />
        </View>
      ) : reason ? (
        <Text numberOfLines={1} style={[styles.small, styles.stepBelow, { lineHeight: 17 }, muted]}>
          {reason}
        </Text>
      ) : startable || resumable ? (
        <SuggestLine project={project} step={step} on={on} />
      ) : null}
    </Pressable>
  );
}

const GO_TO = {
  after: "requirement.goTo.after",
  detail: "requirement.goTo.detail",
  overlap: "requirement.goTo.overlap",
} as const satisfies Record<AfterParts["role"], string>;

/**
 * 等前置步的一行：「等「步名」合并」或「等「步名」等 N 步合并」，只写第 1 个没合的；待细化的步先写
 * 「由「步名」细化」（几步「由「步名」等 N 步细化」），跳到负责细化它的步；跟已开工步重叠的写「与「步名」重叠」
 * （几步「与「步名」等 N 步重叠」），跳到那一步。整行不折，
 * 窄栏里只截中间的步名，前后两段整段露着；步名是主题主色字，点了跳到那一步（跨需求、零碎修补也跳），点行的别处照旧开这一步。
 */
function AfterLine({
  project,
  parts,
  on,
}: {
  project: string;
  parts: AfterParts;
  on: boolean;
}) {
  const i18n = useI18n();
  const { styles, go } = useBoardContext();
  const muted = [styles.small, { flexShrink: 0 }, on ? { color: styles.mutedOn } : null];
  const { first } = parts;
  const { head, tail } = afterSplit(i18n, parts);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}>
      <Text numberOfLines={1} style={muted}>
        {head}
      </Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={i18n.t(GO_TO[parts.role], { name: first.name })}
        style={{ flexShrink: 1, minWidth: 0 }}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          go({ project, req: first.req ?? FIXES, step: first.step });
        }}
      >
        <Text numberOfLines={1} style={[styles.small, styles.linkLine]}>
          {first.name}
        </Text>
      </Pressable>
      <Text numberOfLines={1} style={muted}>
        {tail}
      </Text>
    </View>
  );
}

/**
 * 可开工、可接手（没写暂停原因的）那步的第二行：「开工」「接手」会预填的模型和档，「Opus 5.5 · max」（模型表对得上、
 * 插件派得了的才写，对不上的点按钮时确认框自己展开模型那块）。没有可写的不占行。
 */
function SuggestLine({ project, step, on }: { project: string; step: StepRow; on: boolean }) {
  const { styles } = useBoardContext();
  const models = useModels(project, true).data;
  const pick = models ? suggestedPick(models, step) : null;
  if (!pick || !models) return null;
  const effort = pick.effort ? effortName(findOffered(models.offered, pick), pick.effort) : undefined;
  return (
    <Text numberOfLines={1} style={[styles.small, styles.stepBelow, { lineHeight: 17 }, on ? { color: styles.mutedOn } : null]}>
      {modelText(pick, pickName(models.offered, pick), effort)}
    </Text>
  );
}

/** 这个项目的部署、发布开关（进度条几段、做完那组叫什么）；找不到项目照旧版当部署、不发布。 */
function deliveryOf(detail: Pick<ProjectDetail, "no_deploy" | "no_release"> | undefined): Delivery {
  return { no_deploy: detail?.no_deploy ?? false, no_release: detail?.no_release ?? true };
}

function useDelivery(project: string): Delivery {
  const { data } = useBoardContext();
  return deliveryOf(data.project_details.find((p) => p.id === project));
}

/**
 * 「步骤」页的两段（需求、零碎修补共用，照 sections.ts stepSections）：lead（等你处理、待消化的卡）下面一张卡列没做完的步，
 * 不画组头、不折，按推进先后（等你处理、已开工、可开工、受阻、待细化、已合并）；底下沉底的已部署（不部署的项目叫已完成，最近完成的在前），
 * 默认折着，上面一步都没有或选中项在里面时自己展开。
 */
function StepList({
  project,
  req,
  steps,
  waiting,
  lead,
}: {
  project: string;
  req: string;
  steps: StepRow[];
  waiting: Waiting[];
  lead?: ReactNode;
}) {
  const i18n = useI18n();
  const { styles, selection } = useBoardContext();
  const mode = useDelivery(project);
  const picked = selection.stepProject === project ? selection.step : undefined;
  const { open, done, auto } = stepSections(steps, waitingSteps(waiting), mode);
  const line = (step: StepRow) => <StepLine key={step.step} project={project} req={req} step={step} waiting={waiting} />;
  return (
    <View style={styles.groups}>
      {lead}
      {open.length ? (
        <Card styles={styles} divided>
          {open.map(line)}
        </Card>
      ) : null}
      <FoldGroup
        // 沿用原来做完那组的键，用户点过的展开、收起照旧认
        memoKey={`done:req:${project}/${req}`}
        title={partName(i18n, "done", mode)}
        dot="green"
        count={done.length}
        summary={foldSummary(i18n, "steps", done.length, done[0]?.completed_on)}
        auto={auto}
        sink
        selected={done.find((s) => s.step === picked)?.name}
      >
        {done.map(line)}
      </FoldGroup>
    </View>
  );
}

/** 筛着某一段时的正文：这段的步一张卡（先后照 sections.ts partSteps）；退出筛选只走吸顶那条的「显示全部 ×」。 */
function PartList({
  project,
  req,
  steps,
  waiting,
  kind,
}: {
  project: string;
  req: string;
  steps: StepRow[];
  waiting: Waiting[];
  kind: BarPart["kind"];
}) {
  const { styles } = useBoardContext();
  const shown = partSteps(steps, kind, waitingSteps(waiting), useDelivery(project));
  return (
    <View style={styles.groups}>
      <Card styles={styles} divided>
        {shown.map((step) => (
          <StepLine key={step.step} project={project} req={req} step={step} waiting={waiting} />
        ))}
      </Card>
    </View>
  );
}

/** 筛着时标签下吸顶的一条（Pane 的 top，不随正文滚）：左边同色粗竖条、淡底、圆点、「仅看已部署 6/14 步」，右边「显示全部 ×」。 */
function FilterStrip({ text, kind, onClear }: { text: string; kind: BarPart["kind"]; onClear(): void }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const tone = filterTone(styles.p, kind);
  return (
    <View style={[styles.filterStrip, { borderLeftColor: tone.accent, backgroundColor: tone.tint }]}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: tone.accent }} />
      <Text numberOfLines={1} style={[styles.filterLabel, { color: tone.text }]}>
        {text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={i18n.t("sections.bar.a11yClear")}
        style={({ pressed }) => [styles.filterClear, pressed ? styles.pressed : null]}
        onPress={onClear}
      >
        <Text numberOfLines={1} style={styles.filterClearText}>
          {i18n.t("sections.bar.clear")}
        </Text>
      </Pressable>
    </View>
  );
}

/** 卡在名下某一步的事（等你回话、等你重派），给出那一步。 */
function stuckAt(w: Waiting, steps: StepRow[]): StepRef | undefined {
  const step =
    w.step && !w.blocking_steps.length
      ? steps.find((s) => s.step === w.step)
      : undefined;
  return step ? { step: step.step, name: step.name, req: step.req } : undefined;
}

/** 要你澄清的事：没写要你定什么时也说一句名下的步要等它。 */
function ClarifyExtra({ steps }: { steps: StepRow[] }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const waiting = steps.filter(
    (s) => !isMerged(s),
  ).length;
  return waiting ? (
    <Text style={styles.muted}>{i18n.t("requirement.clarifyExtra", { count: waiting })}</Text>
  ) : null;
}

/** 需求目标和验收标准默认展开，其余小节默认折着，每节都能点开收起；段名跟界面语言走（client/detail.ts）。 */
function ReqDoc({ project, req }: { project: string; req: Requirement }) {
  const i18n = useI18n();
  const { data, styles, theme, compact } = useBoardContext();
  const { shown, folded } = reqDocSections(req.sections);
  const own = req.attachments ?? NO_ATTACHMENTS;
  const known = useMemo(() => attachmentIndex(data, project), [data, project]);
  return (
    <AttachmentScope project={project} list={own} known={known} styles={styles} theme={theme} compact={compact}>
      <DocSections
        shown={shown}
        folded={folded}
        name={(section) => sectionName(i18n, section)}
        memoKey={`req-doc:${project}/${req.req}`}
        empty={i18n.t("requirement.docEmpty")}
        lead={own.length ? <AttachmentSummary own={own} memoKey={`req:${project}/${req.req}`} /> : null}
      />
    </AttachmentScope>
  );
}

function nonurgentItems(data: Layers, project: string): InboxItem[] {
  return data.project_details.find((p) => p.id === project)?.nonurgent.items ?? [];
}

/** 待跟进页的栏头：有事时副字写「等你答复 2 · 等你去办 3」，没有时写这页放什么。 */
function NonurgentHead({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, compact } = useBoardContext();
  const items = nonurgentItems(data, project);
  const sub = items.length ? nonurgentNote(i18n, items) : i18n.t("requirement.sub.nonurgent");
  return (
    <ColumnHead
      eyebrow={i18n.t("common.group.other")}
      // 手机上页头已经写着「待跟进」
      title={compact && sub ? null : i18n.t("common.noun.nonurgent")}
      sub={sub}
    />
  );
}

/** 待跟进页：一件一张「等你处理」的卡片（中性灰细边、登记日期、关联），等你答复在前、等你去办在后，两种都有才画组头。 */
function NonurgentList({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const { groups, headed } = nonurgentGroups(nonurgentItems(data, project));
  if (!groups.length) return <Text style={styles.hint}>{i18n.t("requirement.nonurgentEmpty")}</Text>;
  return (
    <View style={styles.groups}>
      {groups.map((group) => (
        <View key={group.kind} style={styles.groupBlock}>
          {headed ? (
            <GroupHead
              dot="orange"
              title={waitingLabel(i18n, group.kind === "ask" ? "inbox-respond" : "inbox-done")}
              count={group.items.length}
            />
          ) : null}
          <View style={{ gap: 10 }}>
            {group.items.map((item) => (
              <WaitingCard
                key={item.id}
                waiting={inboxWaiting(item)}
                tone="neutral"
                meta={day(i18n, item.created)}
                refs={item.refs}
                project={project}
                where={i18n.t("common.noun.nonurgent")}
                memoKey={`${project}/nonurgent/${item.id}`}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** 待部署清单的栏头：「待部署清单」、几步几个需求、右边「部署」；正在部署时换成「进行中」（能跳到会话）或只读的「部署中」。 */
function DeployHead({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, compact, styles } = useBoardContext();
  // 自动推进接管部署：副标题末尾写它按什么时机部署（整句折行不截，最窄栏也看得到），按钮是「手动部署」（parts.tsx ActionButton）
  const auto = useLive((snapshot) => advanceAutoDeploy(snapshot, project));
  const list = deployListOf(data, project);
  const reqs = list.groups.filter((g) => g.req !== FIXES).length;
  const fixes = list.groups.find((g) => g.req === FIXES)?.steps.length ?? 0;
  const sub = [
    i18n.t("common.count.steps", { count: list.total }),
    reqs ? i18n.t("requirement.deploy.reqs", { count: reqs }) : null,
    fixes ? i18n.t("requirement.deploy.fixes", { count: fixes }) : null,
    auto ? i18n.t(`project.autoDeployTiming.${auto.timing}`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const { deploy } = projectRows(data.rows.filter((r) => r.project === project));
  const deploying = deploy?.status_code === "deploying" ? deploy : undefined;
  const deployRow = deploy?.status_code === "waiting" ? deploy : undefined;
  const button = deploying ? (
    <DeployingButton project={project} sessionId={deploying.session_id} readonly />
  ) : list.total && deployRow?.action ? (
    <ActionButton action={deployRow.action} project={project} where={waitingLabel(i18n, deployRow.action.id)} />
  ) : null;
  // 手机上页头已经写着「待部署清单」
  const shown = auto ? <Text style={compact ? styles.muted : styles.small}>{sub}</Text> : sub;
  return <ColumnHead eyebrow={i18n.t("requirement.deploy.eyebrow")} title={compact ? null : i18n.t("common.noun.deployList")} right={button} sub={list.total ? shown : undefined} />;
}

/**
 * 待部署清单：一条需求一组（零碎修补排最后），组头点「需求页 ›」去那条需求，一步一行点了开那一步（桌面开在右边一栏，手机进下一页）。
 */
function DeployList({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles, selection, go } = useBoardContext();
  const list = deployListOf(data, project);
  if (!list.total) return <Text style={styles.hint}>{i18n.t("requirement.deploy.empty")}</Text>;
  const merged = stepState(i18n, "merged");
  return (
    <View style={styles.groups}>
      {list.groups.map((group) => {
        // 零碎修补那组没有标题
        const title = group.title ?? i18n.t("common.noun.fixes");
        return (
          <View key={group.req} style={styles.groupBlock}>
            <View style={styles.groupHead}>
              <GroupDot dot="teal" />
              <Text style={[styles.groupTitle, { flexShrink: 1 }]} numberOfLines={1}>
                {title}
              </Text>
              <Text style={styles.groupCount}>{group.steps.length}</Text>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={i18n.t("requirement.goTo.group", { name: title })}
                style={{ marginLeft: "auto" }}
                hitSlop={6}
                onPress={() => go({ project, req: group.req })}
              >
                <Text style={styles.link}>{i18n.t(group.req === FIXES ? "requirement.deploy.toFixes" : "requirement.deploy.toReq")}</Text>
              </Pressable>
            </View>
            <Card styles={styles} divided>
              {group.steps.map((step) => {
                const on = paneHolds(selection, project, step.step);
                return (
                  <Pressable
                    key={step.step}
                    accessibilityRole="button"
                    accessibilityLabel={`${step.name}${i18n.t("requirement.sep")}${merged}`}
                    accessibilityState={{ selected: on }}
                    style={[styles.cardRow, styles.lineMain, on ? styles.lineOn : null]}
                    onPress={() => go({ project, req: DEPLOY, step: step.step })}
                  >
                    <OnBar on={on} />
                    <GroupDot dot="teal" />
                    <Text style={[styles.name, { flex: 1 }]}>{step.name}</Text>
                    <Text style={[styles.status, { color: styles.p.mergedText, flexShrink: 0 }]}>{`${merged} ›`}</Text>
                  </Pressable>
                );
              })}
            </Card>
          </View>
        );
      })}
    </View>
  );
}

export type ReqTab = "doc" | "steps";

/**
 * 需求那一栏（手机上需求那一页）：固定的栏头（眉标、名字、汇总、标签），下面会滚的正文。
 * 需求有步骤时标签「需求说明 | 步骤 N」，头一回落在「步骤」，之后停在上回点的那个（换需求、换项目都不变）；两个标签各记各的滚动位置。
 * 还没拆步骤的需求不画标签，顶上留「等你澄清」卡或「还没拆步骤 · 细化」，下面直接是说明。
 * 零碎修补、候选、待跟进、待部署清单没有说明，不画标签。
 */
/** 需求栏头显示这条需求关联的规划会话、状态和会话入口。 */
function PlanLine({ project, requirement }: { project: string; requirement: Requirement }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const live = useLive((snapshot) => {
    const main = planAgent(snapshot, project, requirement);
    if (!main) return null;
    // 停在提问卡上的规划会话算等你，跟项目栏的「回话」一致（client/live.ts sessionLook）
    const state = askOf(main) ? "wait" : liveState(main);
    return { spin: state === "run", state, auto: isAutoSession(main.labels), agent: { id: main.id, title: main.title } };
  });
  if (!live) return null;
  const tone = liveColor(styles, live.state);
  return (
    <View style={[styles.row, { gap: 8, marginTop: 8 }]}>
      {live.spin ? <Spinner /> : <View style={[styles.dot, { backgroundColor: tone }]} />}
      <Text numberOfLines={1} style={[styles.small, { flex: 1, minWidth: 0 }]}>
        {live.agent.title ?? live.agent.id}
      </Text>
      <Text numberOfLines={1} style={[styles.small, { color: tone, flexShrink: 0 }]}>
        {planLiveWord(i18n, live.state, requirement.state)}
      </Text>
      {live.auto ? <AiDraftedTag on="session" tipKey={`ai-drafted:plan:${live.agent.id}`} color={styles.muted.color} /> : null}
      <GoButton agent={live.agent} wait={live.state === "wait"} />
    </View>
  );
}

/**
 * 需求涉及的发布目标和版本，栏头里一行一个：「仓库/目标  版本」，还没发的写待发布，胶囊上那个主版本加粗、带「主版本」小字。
 * 不涉及发布的需求不画。
 */
function ReleaseVersions({ requirement }: { requirement: Requirement }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const lines = releaseLines(requirement);
  if (!lines.length) return null;
  return (
    <View accessibilityLabel={i18n.t("requirement.release.label")} style={{ gap: 2, marginTop: 8 }}>
      {lines.map((line) => (
        <View key={line.name} style={[styles.row, { gap: 8 }]}>
          <Text numberOfLines={1} style={[styles.small, { flexShrink: 1 }]}>
            {line.name}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.small, line.version ? { color: styles.p.releaseText, fontWeight: line.main ? "700" : "400" } : null]}
          >
            {line.version ?? i18n.t("requirement.release.pending")}
          </Text>
          {line.main ? <Text style={styles.small}>{i18n.t("requirement.release.main")}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** 需求栏栏头右上：AI 拟定的需求先是「AI 拟定」（client/ai-drafted.tsx），再是「删除」（没开工的才有）。 */
function HeadRight({ project, requirement }: { project: string; requirement: Requirement }) {
  const { styles } = useBoardContext();
  return (
    <>
      {requirement.auto ? (
        <AiDraftedTag on="requirement" tipKey={`ai-drafted:head:${project}/${requirement.req}`} color={styles.muted.color} />
      ) : null}
      <ReqRmButton project={project} requirement={requirement} />
    </>
  );
}

export function RequirementPane({
  project,
  req,
  scrollPrefix = "",
}: {
  project: string;
  req: string;
  scrollPrefix?: string;
}) {
  const i18n = useI18n();
  const { data, styles, compact } = useBoardContext();
  const detail = data.project_details.find((p) => p.id === project);
  const requirement = detail?.requirements.find((r) => r.req === req);
  const hasSteps = !!requirement?.steps.length;
  // 标签全看板共用一份（换需求、换项目、路过没标签的视图都还停在上回点的那个，没标签时只读不改）；
  // 条上筛的哪段按「哪条需求」记，换了需求清掉。每次都调，hook 的先后不随分支变
  const [tab, setTab] = useStickyTab<ReqTab>("req", "steps");
  const [picked, setPicked] = useTab<BarPart["kind"] | "">("req-filter", `${project}/${req}`, "");
  const mode = deliveryOf(detail);
  const parts = stepBarParts(requirement?.steps ?? [], mode);
  // 切到「需求说明」、只剩一段、筛的那段没步了：回到看全部，记着的也清掉
  const filter = barFilter(picked || null, parts, tab);
  useEffect(() => {
    if (picked && !filter) setPicked("");
  });
  const scrollId = `${scrollPrefix}req:${project}/${req}`;
  // 手机上页头已经写着名字，有下一行时这里不再写一遍
  const title = (name: string, sub?: string) => (compact && sub ? null : name);
  if (req === NONURGENT) {
    return (
      <Pane head={<NonurgentHead project={project} />} scrollId={scrollId}>
        <NonurgentList project={project} />
      </Pane>
    );
  }
  if (req === RESOLVED) {
    return (
      <Pane head={<ResolvedHead project={project} />} scrollId={scrollId}>
        <ResolvedList project={project} />
      </Pane>
    );
  }
  if (req === DEPLOY) {
    return (
      <Pane head={<DeployHead project={project} />} scrollId={scrollId}>
        <DeployList project={project} />
      </Pane>
    );
  }
  // 待发布清单（client/release-list-page.tsx，栏头能派发布会话）
  if (req === RELEASE) return <ReleaseListPane project={project} scrollId={scrollId} />;
  if (req === FIXES || req === CANDIDATE_STEPS) {
    const candidates = req === CANDIDATE_STEPS;
    const list = candidates ? detail?.candidates : detail?.fixes;
    const steps = list?.steps ?? [];
    const waiting = waitingFor(data.overview.waiting, project, req, steps);
    const name = i18n.t(candidates ? "common.noun.candidates" : "common.noun.fixes");
    const sub = i18n.t(candidates ? "requirement.sub.candidates" : "requirement.sub.fixes");
    const cards = waiting.map((w, index) => (
      <WaitingCard
        key={index}
        waiting={w}
        project={project}
        where={name}
        memoKey={`${project}/${req}/${index}`}
        at={stuckAt(w, steps)}
      />
    ));
    const none = <Text style={styles.hint}>{i18n.t("requirement.none")}</Text>;
    // 候选分「待决策」「待分流」两组，栏头右上「分流」（client/triage.tsx）
    return (
      <Pane
        head={
          <ColumnHead
            eyebrow={i18n.t(candidates ? "common.group.other" : "requirement.fixesEyebrow")}
            title={title(name, sub)}
            sub={sub}
            right={candidates ? <TriageButton project={project} /> : undefined}
          />
        }
        scrollId={scrollId}
      >
        {candidates ? (
          <CandidateGroups
            project={project}
            lead={cards.length ? cards : null}
            line={(step) => <StepLine key={step.step} project={project} req={req} step={step} waiting={waiting} />}
            none={none}
          />
        ) : steps.length ? (
          <StepList project={project} req={req} steps={steps} waiting={waiting} lead={cards} />
        ) : (
          <>
            {cards.length ? <View style={styles.groups}>{cards}</View> : null}
            {none}
          </>
        )}
      </Pane>
    );
  }
  if (!requirement)
    return (
      <Pane head={<ColumnHead eyebrow={i18n.t("common.noun.requirement")} title={compact ? null : req} />} scrollId={scrollId}>
        <Text style={styles.hint}>{i18n.t("requirement.gone")}</Text>
      </Pane>
    );
  const waiting = waitingFor(data.overview.waiting, project, req, requirement.steps);
  const clarifying = requirement.state === "to-clarify";
  // 等你处理的卡片下面接这条需求关联的、你已经处理还没消化的事
  const resolved = resolvedById(data, project, requirement.resolved).map((item) => (
    <ResolvedCard key={`r-${item.id}`} item={item} project={project} foldable />
  ));
  const cards = waiting.map((w, index) => (
    <WaitingCard
      key={index}
      waiting={w.code === "clarify" && !w.detail ? { ...w, detail: i18n.t("requirement.clarifyEmpty") } : w}
      project={project}
      where={requirement.title}
      // 等你澄清的卡上写一句段名，下面是需求页追问段的原文
      note={w.code === "clarify" && w.detail ? i18n.t("common.section.questions") : undefined}
      memoKey={`${project}/${req}/${index}`}
      at={stuckAt(w, requirement.steps)}
      extra={w.code === "clarify" ? <ClarifyExtra steps={requirement.steps} /> : null}
    />
  )).concat(resolved);
  if (!hasSteps) {
    // 行是叠过实时会话的：规划会话这一轮在拆它时没有「细化」，换成进那个会话的「细化中」
    const reqRow = data.rows.find((r) => r.project === project && r.kind === "requirement" && r.req === req);
    const detailAction = reqRow?.action?.id === "detail" && reqRow.action.req === req ? reqRow.action : null;
    const detailing = reqRow?.status_code === "detailing" ? (reqRow.session_id ?? null) : null;
    const noSteps = i18n.t("common.noun.noStepsYet");
    const sub = clarifying && waiting.some((w) => w.code === "clarify") ? `${waitingLabel(i18n, "clarify")} · ${noSteps}` : noSteps;
    return (
      <Pane
        head={
          <ColumnHead
            eyebrow={i18n.t("common.noun.requirement")}
            title={compact ? null : requirement.title}
            right={<HeadRight project={project} requirement={requirement} />}
            count={<Text numberOfLines={1} style={styles.small}>{sub}</Text>}
          >
            <PlanLine project={project} requirement={requirement} />
          </ColumnHead>
        }
        scrollId={scrollId}
      >
        <View style={[styles.groups, { flexGrow: 0, paddingBottom: 0 }]}>
          {cards}
          {clarifying ? null : (
            <Card styles={styles} divided>
              <View style={[styles.cardRow, styles.lineMain]}>
                <Text style={[styles.muted, { flex: 1 }]}>{i18n.t("requirement.noStepsYet")}</Text>
                {detailing ? (
                  <DetailingButton agentId={detailing} />
                ) : detailAction ? (
                  <ActionButton action={detailAction} project={project} where={requirement.title} />
                ) : null}
              </View>
            </Card>
          )}
        </View>
        <ReqDoc project={project} req={requirement} />
      </Pane>
    );
  }
  const total = requirement.steps.length;
  const attached = attachmentCount(requirement.attachments);
  const docBadge = attached ? { count: attached, label: i18n.t("attachments.badge", { count: attached }) } : undefined;
  const last = lastDone(requirement.steps);
  const count = (kind: BarPart["kind"]) => parts.find((p) => p.kind === kind)?.count ?? 0;
  // 在「需求说明」页点一段：先切回「步骤」再筛
  const press = (kind: BarPart["kind"]) => {
    if (tab !== "steps") setTab("steps");
    setPicked(pressPart(filter, kind, parts) ?? "");
  };
  const clear = () => setPicked("");
  const head = (
    <ColumnHead
      eyebrow={i18n.t("common.noun.requirement")}
      title={compact ? null : requirement.title}
      right={<HeadRight project={project} requirement={requirement} />}
      // 标题下、标签上的「[三段条] N/M」，两个标签页都在
      sub={
        <FilterBar
          segments={parts.map((part) => ({
            kind: part.kind,
            count: part.count,
            text: partText(i18n, part, mode, last),
            hint: partHint(i18n, part.kind, filter, parts),
          }))}
          done={count("done")}
          merged={count("merged") + count("deploy")}
          release={bothStages(mode) ? count("release") : undefined}
          total={total}
          filter={filter}
          scope={`req:${project}/${req}`}
          onPress={press}
        />
      }
      tabs={
        // 三栏一样：默认看的那页在左
        <Tabs
          items={[
            { id: "steps", label: i18n.t("requirement.tabs.steps"), count: filter ? `${count(filter)}/${total}` : total },
            { id: "doc", label: i18n.t("requirement.tabs.doc"), badge: docBadge },
          ]}
          value={tab}
          onChange={(next) => {
            setTab(next);
            if (next === "doc") clear();
          }}
        />
      }
    >
      <PlanLine project={project} requirement={requirement} />
      <ReleaseVersions requirement={requirement} />
    </ColumnHead>
  );
  return (
    <Pane
      head={head}
      top={filter ? <FilterStrip kind={filter} text={filterLine(i18n, filter, count(filter), total, mode)} onClear={clear} /> : null}
      // 筛着时另记滚动位置：从头看这一段，点「显示全部」回到原来看到的地方
      scrollId={`${scrollId}${tab === "doc" ? ":doc" : filter ? `:only-${filter}` : ""}`}
    >
      {tab === "doc" ? (
        <ReqDoc project={project} req={requirement} />
      ) : filter ? (
        <PartList project={project} req={req} steps={requirement.steps} waiting={waiting} kind={filter} />
      ) : (
        <StepList project={project} req={req} steps={requirement.steps} waiting={waiting} lead={cards} />
      )}
    </Pane>
  );
}
