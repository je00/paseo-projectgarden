// 步骤详情两个标签。「进展」按阶段分段（client/stages.tsx），左边一条竖向时间线串起各段，节点和连线颜色看出走到哪；
// 走过的段收成一行（点开看凭据），当前段先答「现在」（client/sections.ts stepNow，已暂停的写全暂停原因）、挡住的原因、有没有事等你，
// 标题行右边唯一的下一步按钮；没到的段写还差什么。事实行（会话、模型、难度、范围、前置后续、提交、部署标签）按产生它的阶段归段（detail.ts stepStages）。
// 领之前要你先点头的前提算「有事等你」，不折。栏头标题行右端一枚此刻这格的色签，两个标签都看得到（候选不在格子上，不画，正文照平铺）。
// 「步骤说明」是步文件：简介、验收标准、探路结论默认展开，别的几节默认折着，每节都能点开收起（detail.ts stepDocParts）。
// 当前会话照 Paseo 实时（client/live.ts）：命中没归档的会话就画它，没命中照 pg 的。
import { useWorkspace } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { AttachmentSummary, attachmentCount, attachmentIndex } from "./attachment-list";
import { AttachmentScope } from "./attachment-preview";
import { Pressable, Text, View } from "react-native";
import {
  type Layers,
  type StepData,
  type StepLink,
  type StepRef,
  type StepRow,
  type StepWaiting,
  stepRowsOf,
  suggestedPick,
} from "../shared/board";
import { type BlockerGroup, type BlockerStep, blockerGroups, shownItems } from "../shared/blockers";
import { effortName, findOffered, levelOf, pickName } from "../shared/models";
import { Card } from "./card";
import {
  blockerLook,
  cellName,
  linkSquare,
  reqTitle,
  rowTrack,
  sectionName,
  type StageFact,
  stageSummaryText,
  stepDocParts,
  stepStages,
  stepStateName,
  trackIndex,
} from "./detail";
import { openLimitSettings } from "./general";
import { useI18n } from "./i18n";
import { ResolvedCard } from "./inbox";
import { ago, clock, list, span } from "./i18n/format";
import { StepRmButton } from "./step-rm-button";
import { stepRemovable } from "./step-rm";
import { advanceAutoDeploy, deployLinked, type LiveAgent, type LiveState, liveState, lookOf, stepLinked } from "./live";
import { useLive } from "./livefeed";
import { stepLive } from "./overlay";
import { problemText } from "./problem";
import { useModels, useStepView } from "./data";
import { useOpen, useStickyTab } from "./memory";
import {
  ActionButton,
  ColumnHead,
  DocSections,
  GoButton,
  Level,
  deployListOf,
  liveColor,
  Pane,
  Spinner,
  Square,
  stepName,
  stepRowOf,
  Tabs,
  useBoardContext,
  WaitingCard,
} from "./parts";
import { ProjectIcon } from "./icon";
import {
  awaitsDeploy,
  inboxWaiting,
  isProjectReply,
  mainOnly,
  type StepCrumb,
  stepAction,
  stepCrumb,
  startedNow,
  stepNow,
  stepStageSpin,
  stepWaitingShown,
} from "./sections";
import { StageBadge, StageSection, type TrackStep } from "./stages";
import { blockerText, blockerTitle, difficultyName, scopeItemTexts, typesText } from "./texts";
import { FIXES, hitNames, isDone, liveWord, sessionStatus } from "./words";

const COMMITS_SHOWN = 3;

/** 「难度与类型」那一行画不画：登记了难度或类型的，或者待细化（缺的写「待补充」）。 */
function gradeShown(step: StepData): boolean {
  return step.state === "needs-details" || Boolean(step.difficulty || step.types.length);
}

/** 一行短事实：左列字段名，右列值；两列首行都是 21 高，平齐。 */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  const { styles } = useBoardContext();
  return (
    <View style={styles.fact}>
      <Text style={styles.factKey}>{label}</Text>
      <View style={styles.factValue}>{children}</View>
    </View>
  );
}

/** 档位签：「max」「medium」，浅底小圆角。 */
function EffortTag({ text }: { text: string }) {
  const { styles } = useBoardContext();
  return (
    <View style={styles.effortTag}>
      <Text numberOfLines={1} style={styles.effortTagText}>
        {text}
      </Text>
    </View>
  );
}

/** 一行模型：模型名（窄了截它）加档位签。 */
function ModelLine({ name, effort }: { name: string; effort?: string | null }) {
  const { styles } = useBoardContext();
  return (
    <View style={[styles.row, { gap: 6, minHeight: 21 }]}>
      <Text numberOfLines={1} style={[styles.text, { flexShrink: 1 }]}>
        {name}
      </Text>
      {effort ? <EffortTag text={effort} /> : null}
    </View>
  );
}

function started(step: StepData): boolean {
  return step.state === "in-progress" || step.state === "merged" || isDone(step);
}

/**
 * 没命中 Paseo 会话时的谁在做（照 pg），一行：会话名（窄了截它）跟一段静默灰字「· 刚才活跃」（会话不在跑的先写它停着、结束了）；
 * pg 对上过的 Paseo 会话都不在快照里了写「已归档」，不给入口；开工了没有会话名的写会话怎样了；没开工的「还没人领」。
 */
function Who({ step, archived }: { step: StepData; archived: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const s = step.session;
  const status = sessionStatus(i18n, s.status);
  const active = s.last_at ? i18n.t("step.who.active", { ago: ago(i18n, s.last_at) }) : null;
  let name: string | null = null;
  let tail: string | null;
  if (s.name) {
    name = s.name;
    tail = archived
      ? i18n.t("common.live.archived")
      : [s.status === "busy" ? null : status, active].filter(Boolean).join(i18n.t("step.sep")) || null;
  } else if (started(step)) {
    name = s.status === "none" ? i18n.t("step.who.ended") : status;
    tail = active;
  } else tail = null;
  return (
    <>
      {name ? (
        <View style={[styles.row, { gap: 6, minHeight: 21 }]}>
          <Text numberOfLines={1} style={[styles.text, { flexShrink: 1 }]}>
            {name}
          </Text>
          {tail ? (
            <Text numberOfLines={1} style={[styles.muted, { lineHeight: 21, flexShrink: 0 }]}>
              · {tail}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text style={[styles.muted, { lineHeight: 21 }]}>{i18n.t("step.who.nobody")}</Text>
      )}
      {step.unavailable_agents.length ? (
        <Text style={styles.warn}>{i18n.t("step.who.unavailable", { list: list(i18n, step.unavailable_agents) })}</Text>
      ) : null}
    </>
  );
}

/** 开工了、知道用的哪家哪个模型的：「所用模型」一行，「codex · gpt-6.2-sol」加档位签。 */
function UsedModel({ step }: { step: StepData }) {
  const i18n = useI18n();
  const s = step.session;
  const name = [s.provider, s.model].filter(Boolean).join(" · ");
  if (!started(step) || !name) return null;
  return (
    <Fact label={i18n.t("step.fact.model")}>
      <ModelLine name={name} effort={s.effort} />
    </Fact>
  );
}

type Diff = { readonly additions: number; readonly deletions: number } | null;
const sameDiff = (a: Diff, b: Diff) => a?.additions === b?.additions && a?.deletions === b?.deletions;

/**
 * 一个 Paseo 会话，两行：转圈（真在跑）或状态点、会话标题、「前往会话」或「回话」；下面状态字加后台任务数、
 * 本轮已跑多久（在跑时）或多久前活跃、工作区的改动量「+N / −M」（本地检出类的工作区 Paseo 不给，不画）。只读，不放控制按钮。
 */
function LiveSession({ agent }: { agent: LiveAgent }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const diff = useWorkspace<Diff>(agent.workspaceId ?? "", (w) => w.diffStat, sameDiff);
  const state = liveState(agent);
  const tone = liveColor(styles, state);
  const when =
    state === "run" && agent.turnAt
      ? i18n.t("step.live.turn", { span: span(i18n, Date.now() - agent.turnAt) })
      : agent.activeAt
        ? i18n.t("step.who.active", { ago: ago(i18n, agent.activeAt / 1000) })
        : null;
  const facts = [
    state === "run" && agent.background ? i18n.t("common.live.background", { count: agent.background }) : null,
    when,
    diff ? `+${diff.additions} / −${diff.deletions}` : null,
  ].filter(Boolean);
  return (
    <View style={{ gap: 2 }}>
      <View style={[styles.row, { gap: 6, minHeight: 24 }]}>
        {state === "run" ? <Spinner /> : <View style={[styles.dot, { backgroundColor: tone, marginHorizontal: 3.5 }]} />}
        <Text numberOfLines={1} style={[styles.text, { flex: 1, minWidth: 0 }]}>
          {agent.title ?? agent.id}
        </Text>
        <GoButton agent={agent} wait={state === "wait"} />
      </View>
      <Text style={[styles.small, { marginLeft: 20 }]}>
        <Text style={{ color: tone, fontWeight: "600" }}>{liveWord(i18n, state)}</Text>
        {facts.length ? ` · ${facts.join(" · ")}` : ""}
      </Text>
    </View>
  );
}

/** 同一步另外几个没归档的会话：折成一行「另有 N 个相关会话」，展开逐条能跳。 */
function OtherSessions({ agents, memoKey }: { agents: LiveAgent[]; memoKey: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useOpen(`sessions:${memoKey}`);
  if (!agents.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
        <Text style={styles.link}>{open ? i18n.t("step.collapse") : i18n.t("step.live.others", { count: agents.length })}</Text>
      </Pressable>
      {open ? agents.map((agent) => <LiveSession key={agent.id} agent={agent} />) : null}
    </View>
  );
}

/** 主会话此刻用的：「claude · claude-opus-5-5」加思考强度签，下一行权限模式。 */
function LiveModel({ agent }: { agent: LiveAgent }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const name = [agent.provider, agent.model].filter(Boolean).join(" · ");
  if (!name && !agent.mode) return null;
  return (
    <Fact label={i18n.t("step.fact.model")}>
      {name ? <ModelLine name={name} effort={agent.thinking} /> : null}
      {agent.mode ? <Text style={styles.small}>{i18n.t("step.live.mode", { mode: agent.mode })}</Text> : null}
    </Fact>
  );
}

/**
 * 还没开工、登记了难度和主类型的步：「推荐模型」一行，「Opus 5.5」加档位签（pg next 的建议，没给的按主类型和难度查模型表；
 * 插件派得了、档对得上的才写）。查不出的整行不画。
 */
function Suggested({ project, step }: { project: string; step: StepData }) {
  const i18n = useI18n();
  const graded = !started(step) && Boolean(step.difficulty && step.types.length);
  const models = useModels(project, graded).data;
  const pick = graded && models ? suggestedPick(models, step) : null;
  if (!pick || !models) return null;
  const effort = pick.effort ? effortName(findOffered(models.offered, pick), pick.effort) : undefined;
  return (
    <Fact label={i18n.t("step.fact.suggested")}>
      <ModelLine name={pickName(models.offered, pick) ?? pick.model} effort={effort} />
    </Fact>
  );
}

/**
 * 难度与类型，一行：难度签（三格图标加「困难」，困难中性略深的描边、主字色，简单中等中性）加类型「后端（主）、文档」。
 * 待细化缺难度或类型的写「待补充」；别的没登记的（早先的步）返回 null，整行不画。
 */
function Grade({ step }: { step: StepData }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  if (step.state === "needs-details" && (!step.difficulty || !step.types.length))
    return <Text style={[styles.muted, { lineHeight: 21 }]}>{i18n.t("step.gradeMissing")}</Text>;
  const level = levelOf(step.difficulty);
  const types = typesText(i18n, step.types);
  if (!level && !types) return null;
  const hard = step.difficulty === "hard";
  return (
    <View style={[styles.row, { gap: 8, minHeight: 21, flexWrap: "wrap" }]}>
      {level ? (
        <View style={[styles.diffPill, hard ? styles.diffPillHard : null]}>
          <Level n={level} p={styles.p} />
          <Text style={[styles.diffPillText, hard ? styles.diffPillHardText : null]}>
            {difficultyName(i18n, step.difficulty!)}
          </Text>
        </View>
      ) : null}
      {types ? <Text style={[styles.text, { flexShrink: 1 }]}>{types}</Text> : null}
    </View>
  );
}

/** 前置步或后续步：一步一行，小方块加完整步名（主题主色字不截），点了跳到那一步（跨需求、收进 done/ 的也跳）。 */
function StepLinks({ project, links, waiting = false }: { project: string; links: StepLink[]; waiting?: boolean }) {
  const i18n = useI18n();
  const { data, styles, go } = useBoardContext();
  // 待开工的前置步、后续步此刻领不领得了，从四层数据里那一行看（detail.ts linkSquare）
  const rows = rowsOf(data, project);
  return (
    <>
      {links.map((link) => (
        <Pressable
          key={link.step}
          accessibilityRole="link"
          accessibilityLabel={`${link.name}${i18n.t("step.sep")}${stepStateName(i18n, link)}`}
          style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
          onPress={() => go({ project, req: link.req ?? FIXES, step: link.step })}
        >
          {/* 方块跟第一行字居中：行高 21，方块 10 */}
          <View style={{ paddingTop: 5.5 }}>
            <Square kind={linkSquare(link, rows.find((r) => r.step === link.step), waiting)} />
          </View>
          <Text style={[styles.link, { flex: 1, lineHeight: 21 }]}>{link.name}</Text>
        </Pressable>
      ))}
    </>
  );
}

function rowsOf(data: Layers, project: string): StepRow[] {
  return stepRowsOf(data.project_details.find((p) => p.id === project));
}

/** 负责细化的步只带短名和需求，格子从四层数据里找（它们都还没合，找不到画灰框）。 */
function linksOf(data: Layers, project: string, refs: StepRef[]): StepLink[] {
  const rows = rowsOf(data, project);
  return refs.map((ref) => {
    const row = rows.find((r) => r.step === ref.step);
    return { ...ref, state: row?.state ?? "needs-details", no_deploy: row?.no_deploy ?? false, no_release: row?.no_release ?? true };
  });
}

/** 单句里反引号括起的命令用等宽字。 */
function CodeLine({ text }: { text: string }) {
  const { styles } = useBoardContext();
  return (
    <Text style={styles.text}>
      {text.split("`").map((part, index) =>
        index % 2 ? (
          <Text key={index} style={styles.chipText}>
            {` ${part} `}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/** 已达并行步骤上限那一句，右端「调整上限」：打开设置「通用」页、弹这个项目的编辑框。 */
function FullLine({ text, project }: { text: string; project: string }) {
  const i18n = useI18n();
  const toast = useToast();
  const { styles } = useBoardContext();
  return (
    <View style={[styles.row, { alignItems: "flex-start", gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <CodeLine text={text} />
      </View>
      <Pressable
        accessibilityRole="link"
        onPress={() => (openLimitSettings(project) ? null : toast.error(i18n.t("dispatch.noSettings")))}
      >
        <Text style={[styles.link, { lineHeight: 21 }]}>{i18n.t("step.adjustLimit")}</Text>
      </Pressable>
    </View>
  );
}

/** 清单里一步：方块、主题主色字步名（点了跳过去）、暂停的补灰字；下面缩进到步名左缘，重叠的列路径标签，未写范围的写一句灰字。 */
function BlockerStepItem({
  project,
  code,
  item,
  row,
  memoKey,
}: {
  project: string;
  code: BlockerGroup["code"];
  item: BlockerStep;
  row: StepRow | undefined;
  memoKey: string;
}) {
  const i18n = useI18n();
  const { styles, go } = useBoardContext();
  const [open, setOpen] = useOpen(`overlap:${memoKey}/${item.ref.step}`);
  const live = useLive((snapshot) => (row ? (stepLive(snapshot, project, row)?.state ?? null) : null));
  const { square, suffix } = blockerLook(i18n, row, live);
  const paths = scopeItemTexts(i18n, item.items);
  const { shown, more } = shownItems(paths, open);
  const folds = paths.length > shown.length || (open && shownItems(paths, false).more > 0);
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${i18n.t("requirement.goTo.group", { name: item.ref.name })}${suffix ? `${i18n.t("step.sep")}${suffix}` : ""}`}
        style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
        onPress={() => go({ project, req: item.ref.req ?? FIXES, step: item.ref.step })}
      >
        {/* 方块跟第一行字居中：行高 21，方块 10 */}
        <View style={{ paddingTop: 5.5 }}>
          <Square kind={square} />
        </View>
        <Text style={{ flex: 1, lineHeight: 21 }}>
          <Text style={styles.link}>{item.ref.name}</Text>
          {suffix ? <Text style={styles.small}>{`  ${suffix}`}</Text> : null}
        </Text>
      </Pressable>
      {code === "overlap" && item.items.length ? (
        <View style={[styles.row, { flexWrap: "wrap", alignItems: "center", gap: 6, marginLeft: 18 }]}>
          {shown.map((path) => (
            <View key={path} style={styles.chip}>
              <Text style={styles.chipText}>{path}</Text>
            </View>
          ))}
          {folds ? (
            <Pressable accessibilityRole="button" onPress={() => setOpen(!open)}>
              <Text style={[styles.link, { fontSize: 13 }]}>
                {more ? i18n.t("step.morePaths", { count: more }) : i18n.t("step.collapse")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {code === "unscoped" ? <Text style={[styles.muted, { marginLeft: 18 }]}>{i18n.t("shared.blocker.unscopedNote")}</Text> : null}
    </View>
  );
}

/**
 * 待开工领不了、已暂停接手不了：中性浅底卡片（不标警告色、不算等你处理），一类一段按固定先后列（前置、重叠、未写范围、范围写法有误、并行上限）。
 */
function Blockers({ project, step, memoKey }: { project: string; step: StepData; memoKey: string }) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const groups = blockerGroups(step.blockers);
  if (!groups.length) return null;
  const rows = rowsOf(data, project);
  return (
    <Card styles={styles} divided>
      {groups.map((group) => (
        <View key={group.code} style={styles.blockerPart}>
          {group.titled ? <Text style={styles.blockerTitle}>{blockerTitle(i18n, group.code)}</Text> : null}
          {group.steps.map((item) => (
            <BlockerStepItem
              key={item.ref.step}
              project={project}
              code={group.code}
              item={item}
              row={rows.find((r) => r.step === item.ref.step)}
              memoKey={memoKey}
            />
          ))}
          {group.lines.map((b) => blockerText(i18n, b)).map((text) =>
            group.code === "full" ? <FullLine key={text} text={text} project={project} /> : <CodeLine key={text} text={text} />,
          )}
        </View>
      ))}
    </Card>
  );
}

function Commits({ step, memoKey }: { step: StepData; memoKey: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [open, setOpen] = useOpen(`commits:${memoKey}`);
  const main = mainOnly(step);
  if (!step.commits.length) {
    const count = step.branch_commits.count;
    return (
      <Text style={styles.text}>
        {count ? i18n.t("step.commits.onBranch", { count }) : i18n.t("step.commits.none")}
      </Text>
    );
  }
  const shown = open ? step.commits : step.commits.slice(0, COMMITS_SHOWN);
  return (
    <>
      {main ? (
        <Text style={styles.muted}>
          {i18n.t(main.plan ? "step.commits.planOnly" : "step.commits.mainOnly")}
        </Text>
      ) : null}
      {shown.map((commit) => (
        <View
          key={commit.sha}
          style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
        >
          <Text style={[styles.num, { lineHeight: 20 }]}>
            {clock(i18n, commit.ts)}
          </Text>
          <Text
            selectable
            style={[styles.text, { flex: 1, fontSize: 13, lineHeight: 20 }]}
          >
            {commit.subject}
          </Text>
        </View>
      ))}
      {step.commits.length > COMMITS_SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setOpen(!open)}>
          <Text style={styles.link}>
            {open ? i18n.t("step.collapse") : i18n.t("step.commits.more", { count: step.commits.length - COMMITS_SHOWN })}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

/** 栏头眉标行右端的关闭按钮，照 Paseo 自己的幽灵图标按钮：平时透明底灰图标，悬停浅底、图标提亮，按下再深一档底。 */
function CloseButton({ onPress }: { onPress(): void }) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("step.close")}
      hitSlop={4}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={({ pressed }) => [styles.ghostIcon, pressed ? styles.ghostIconPressed : hovered ? styles.ghostIconHover : null]}
    >
      <Icon name="X" size={16} color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/**
 * 最右栏这一步不归左边正看着的项目和需求时（左边在待部署清单、依赖图里点到的步），栏头标题下面一条淡底、左边竖条的两级路径：项目小图标、项目名 › 需求名。
 * 点项目名左边切到那个项目（回到它上次看的需求），点需求名左边对齐到这一步所属的需求（对齐了这条就收起）。
 */
function CrumbBar({ crumb, step }: { crumb: StepCrumb; step: string }) {
  const i18n = useI18n();
  const { styles, go } = useBoardContext();
  return (
    <View style={styles.crumbBar}>
      <ProjectIcon project={crumb.project} size={14} />
      <Text style={styles.crumbBarText}>
        <Text
          accessibilityRole="link"
          accessibilityLabel={i18n.t("step.crumb.project", { name: crumb.projectName })}
          style={styles.crumbBarLink}
          onPress={() => go({ project: crumb.project })}
        >
          {crumb.projectName}
        </Text>
        <Text style={styles.crumbSep}> › </Text>
        <Text
          accessibilityRole="link"
          accessibilityLabel={i18n.t("step.crumb.req", { name: crumb.homeTitle })}
          style={styles.crumbBarLink}
          onPress={() => go({ project: crumb.project, req: crumb.homeReq, step })}
        >
          {crumb.homeTitle}
        </Text>
      </Text>
    </View>
  );
}

type StepTab = "progress" | "doc";

/**
 * 步骤详情（桌面最右一栏，手机一页）。桌面栏头固定：浅底，眉标「步骤」那一行右端关闭，下一行小一档的步骤名、右端此刻这格的色签，
 * 不归左边正看着的项目和需求时再一条面包屑（CrumbBar），再下面「进展 | 步骤说明」两个标签。
 * 手机上页头已经写着步骤名和路径，栏头只留标签条、色签在它右端。
 * 色签在详情没到时照四层数据那一行先画；候选不在格子上，不画。标签全看板共用一份，头一回落在「进展」，之后换步、关了再开都停在上回点的那个；两个标签各记各的滚到哪。
 */
export function StepPane({
  project,
  step: name,
  onClose,
  scrollPrefix = "",
}: {
  project: string;
  step: string;
  onClose?: () => void;
  scrollPrefix?: string;
}) {
  const i18n = useI18n();
  const { styles, data, compact, selection } = useBoardContext();
  // 详情读叠过实时会话的那份（client/overlay.ts overlayStepData）：现状、按钮、等你的事都跟需求页、项目页一个口径
  const { query, step } = useStepView(project, name);
  const [tab, setTab] = useStickyTab<StepTab>("step", "progress");
  const crumb = compact ? null : stepCrumb(i18n, data, selection, { project, step: name });
  const noun = i18n.t("common.noun.step");
  const attached = attachmentCount(step?.attachments, step?.req_attachments);
  const docBadge = attached ? { count: attached, label: i18n.t("attachments.badge", { count: attached }) } : undefined;
  const tabs = (
    <Tabs
      items={[
        { id: "progress", label: i18n.t("step.tabs.progress") },
        { id: "doc", label: i18n.t("step.tabs.doc"), badge: docBadge },
      ]}
      value={tab}
      onChange={setTab}
    />
  );
  const row = stepRowOf(data, project, name);
  // 详情没到时照四层数据那一行先画色签；那一行也没有、候选不在格子上，色签不画
  const trackStep: TrackStep | null = step ?? (row ? { ...row, track: rowTrack(row) } : null);
  const badge = trackStep && trackIndex(trackStep) >= 0 ? <StageBadge step={trackStep} /> : null;
  // 「删除」读看板那一行（行没了：刚删完、看板还没画完，不画）；按步加 key，桌面顺延到别的步时确认框的状态不带过去
  const remove = row && stepRemovable(row) ? <StepRmButton key={`${project}/${name}`} project={project} row={row} /> : null;
  // 手机上页头已经写着步骤名，栏头没有标题行：色签放在标签条右端，不为它多占一行；能删的步「删除」和色签靠右另起一行，标签条独占下一行
  const head = !compact ? (
    <ColumnHead
      inspector
      eyebrow={noun}
      // 桌面「删除」放眉标行关闭键左边（按钮 24 高，眉标行负边距撑得下、行高不变）：不占标题行，窄栏里长步骤名不被挤掉
      eyebrowRight={
        remove || onClose ? (
          <View style={[styles.row, { gap: 8 }]}>
            {remove}
            {onClose ? <CloseButton onPress={onClose} /> : null}
          </View>
        ) : undefined
      }
      title={step?.name ?? stepName(data, project, name)}
      count={badge}
      tabs={tabs}
    >
      {crumb ? <CrumbBar crumb={crumb} step={name} /> : null}
    </ColumnHead>
  ) : remove ? (
    <ColumnHead right={remove} count={badge} tabs={tabs} />
  ) : (
    <ColumnHead
      tabs={
        badge ? (
          <View style={[styles.row, { gap: 10 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>{tabs}</View>
            {badge}
          </View>
        ) : (
          tabs
        )
      }
    />
  );
  const scrollId = `${scrollPrefix}step:${project}/${name}${tab === "doc" ? ":doc" : ""}`;
  if (!step) {
    const why = query.data?.error
      ? problemText(i18n, query.data.error)
      : query.error
        ? `${i18n.t("common.load.failed")}${i18n.t("common.punct.colon")}${query.error.message}`
        : null;
    return (
      <Pane head={head} scrollId={scrollId}>
        <Text style={styles.hint}>{why ?? i18n.t("common.load.loading")}</Text>
      </Pane>
    );
  }
  return (
    <Pane head={head} scrollId={scrollId}>
      {tab === "doc" ? <StepDoc project={project} step={step} /> : <StepBody project={project} step={step} />}
    </Pane>
  );
}

/** 「步骤说明」：最上面步骤简介，再是步文件的各节，排法跟需求说明一样。 */
function StepDoc({ project, step }: { project: string; step: StepData }) {
  const i18n = useI18n();
  const { data, styles, theme, compact } = useBoardContext();
  const { shown, folded } = stepDocParts(i18n, step.sections, step.intro);
  const { attachments: own, req_attachments: fromReq } = step;
  const list = useMemo(() => [...own, ...fromReq], [own, fromReq]);
  const known = useMemo(() => attachmentIndex(data, project), [data, project]);
  return (
    <AttachmentScope project={project} list={list} known={known} styles={styles} theme={theme} compact={compact}>
      <DocSections
        shown={shown}
        folded={folded}
        name={(section) => sectionName(i18n, section)}
        memoKey={`step-doc:${project}/${step.step}`}
        empty={i18n.t("step.docEmpty")}
        lead={list.length ? <AttachmentSummary own={own} fromReq={fromReq} memoKey={`step:${project}/${step.step}`} /> : null}
      />
    </AttachmentScope>
  );
}

/** 一行事实：哪一样（detail.ts StageFact）画成什么；这一步没有的画 null。 */
function StepFact({
  fact,
  project,
  step,
  live,
  memoKey,
}: {
  fact: StageFact;
  project: string;
  step: StepData;
  live: { main: LiveAgent | undefined; rest: LiveAgent[]; archived: boolean };
  memoKey: string;
}) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  switch (fact) {
    case "who":
      return (
        <Fact label={i18n.t("step.fact.who")}>
          {live.main ? (
            <>
              <LiveSession agent={live.main} />
              <OtherSessions agents={live.rest} memoKey={memoKey} />
            </>
          ) : (
            <Who step={step} archived={live.archived} />
          )}
        </Fact>
      );
    case "model":
      return live.main ? <LiveModel agent={live.main} /> : <UsedModel step={step} />;
    case "suggested":
      return <Suggested project={project} step={step} />;
    case "grade":
      return (
        <Fact label={i18n.t("step.fact.grade")}>
          <Grade step={step} />
        </Fact>
      );
    case "hardReasons": {
      const reason = step.difficulty === "hard" ? hitNames(i18n, step.hits) : null;
      return reason ? (
        <Fact label={i18n.t("step.fact.hardReasons")}>
          <Text style={styles.text}>{reason}</Text>
        </Fact>
      ) : null;
    }
    case "scope":
      return (
        <Fact label={i18n.t("step.fact.scope")}>
          {step.scope.length ? (
            <View style={[styles.row, { flexWrap: "wrap", gap: 6 }]}>
              {step.scope.map((path) => (
                <View key={path} style={styles.chip}>
                  <Text style={styles.chipText}>{path}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.muted}>{i18n.t("step.scopeNone")}</Text>
          )}
        </Fact>
      );
    case "after":
      return step.after.length ? (
        <Fact label={i18n.t("step.fact.after")}>
          <StepLinks project={project} links={step.after} />
        </Fact>
      ) : null;
    case "detailers": {
      // 新版 pg 给全（含做完的）；旧版只有还没合的 detailed_by
      const links = step.detailers.length ? step.detailers : linksOf(data, project, step.detailed_by);
      return links.length ? (
        <Fact label={i18n.t("step.fact.detailedBy")}>
          <StepLinks project={project} links={links} />
        </Fact>
      ) : null;
    }
    case "commits":
      return (
        <Fact label={i18n.t("step.fact.commits")}>
          <Commits step={step} memoKey={memoKey} />
        </Fact>
      );
    case "dependents":
      return step.dependents.length ? (
        <Fact label={i18n.t("step.fact.dependents")}>
          <StepLinks project={project} links={step.dependents} waiting={step.state !== "merged" && !isDone(step)} />
        </Fact>
      ) : null;
    case "tag": {
      const tag = step.track.find((cell) => cell.state === "live")?.tag;
      return tag ? (
        <Fact label={i18n.t("step.fact.tag")}>
          <View style={[styles.row, { minHeight: 21 }]}>
            <View style={styles.chip}>
              <Text selectable style={styles.chipText}>
                {tag}
              </Text>
            </View>
          </View>
        </Fact>
      ) : null;
  }
  }
}

/** 走过的「待开工」收着时的摘要：难度小标（三格图标加「困难」）加类型；都没登记的不画。 */
function GradeSummary({ step }: { step: StepData }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const level = levelOf(step.difficulty);
  const types = typesText(i18n, step.types);
  const hard = step.difficulty === "hard";
  return (
    <>
      {level ? (
        <View style={[styles.diffPill, hard ? styles.diffPillHard : null]}>
          <Level n={level} p={styles.p} />
          <Text style={[styles.diffPillText, hard ? styles.diffPillHardText : null]}>{difficultyName(i18n, step.difficulty!)}</Text>
        </View>
      ) : null}
      {types ? (
        <Text numberOfLines={1} style={[styles.small, { flexShrink: 1 }]}>
          {types}
        </Text>
      ) : null}
    </>
  );
}

/**
 * 「现在」那一块：一句现在（走完的不写）、领不了接手不了的原因、等你的事（cards，部署那件提到标题行时不在这里）、要你先点头的前提、
 * 部署那件的说明（deployNote，一行灰字）、都没有时一句「这一步现在没有要你做的事」（nothing；会话停在提问上时不写，等的就是你回话）、
 * 已办还没消化的回复。
 */
function NowBlock({
  project,
  step,
  memoKey,
  cards,
  deployNote,
  nothing,
  whose,
}: {
  project: string;
  step: StepData;
  memoKey: string;
  cards: StepWaiting[];
  deployNote: string | undefined;
  nothing: boolean;
  whose(w: StepWaiting): string | undefined;
}) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const n = stepNow(i18n, step);
  const toneColor = {
    green: styles.p.successText,
    blue: styles.p.infoText,
    orange: styles.p.warningText,
    teal: styles.p.mergedText,
    plain: theme.colors.foreground,
  }[n.tone];
  const prerequisites = step.inbox_prerequisites;
  const done = isDone(step);
  return (
    <>
      {done ? null : (
        <View style={{ gap: 10 }}>
          <Text style={[styles.text, { fontSize: 15, lineHeight: 23 }]}>
            <Text style={{ color: toneColor, fontWeight: "700" }}>{n.lead}</Text>
            {n.rest}
          </Text>
          {step.state === "ready" || (step.state === "in-progress" && step.mark === "paused") ? (
            <Blockers project={project} step={step} memoKey={memoKey} />
          ) : null}
        </View>
      )}
      {deployNote ? <Text style={styles.muted}>{deployNote}</Text> : null}
      {cards.length || prerequisites.length ? (
        <View style={{ gap: 10 }}>
          {cards.map((w, index) => (
            <WaitingCard
              key={`w${index}`}
              // 按项目算的事，上面那句已写清等着什么，pg 给的原文不再重复
              waiting={w.code === "deploy" || w.code === "configure" ? { ...w, detail: null } : w}
              project={project}
              where={step.name}
              memoKey={`${memoKey}/w${index}`}
              note={whose(w)}
            />
          ))}
          {prerequisites.map((item) => (
            <WaitingCard
              key={item.id}
              waiting={inboxWaiting(item)}
              title={item.kind === "todo" ? i18n.t("step.prerequisite") : undefined}
              project={project}
              where={step.name}
              memoKey={`${memoKey}/p-${item.id}`}
            />
          ))}
        </View>
      ) : nothing && startedNow(step) !== "wait" ? (
        <Text style={styles.muted}>{i18n.t("step.nothingForYou")}</Text>
      ) : null}
      {/* 这一步或它的需求关联的待消化事项，开工时会带上原话，消化前可以修改或撤回。 */}
      {step.resolved.length ? (
        <View style={{ gap: 10 }}>
          {step.resolved.map((item) => (
            <ResolvedCard key={item.id} item={item} project={project} foldable />
          ))}
        </View>
      ) : null}
    </>
  );
}

/**
 * 「进展」：track 有几格分几段（detail.ts stepStages，client/stages.tsx StageSection），段里放归它的事实行；当前段先放「现在」那一块，
 * 标题行右边唯一的按钮：等你部署时是「部署」（那件的说明留在段里一行灰字，不再画卡片），别的等你的事照旧是段里的卡片、标题行不放按钮，
 * 都没有时照需求页步骤行同一套判定给开工、接手或细化（sections.ts stepAction）。候选这类不在格子上的照原来平铺：「现在」一块、一道线、全部事实行。
 */
function StepBody({ project, step }: { project: string; step: StepData & { live?: LiveState | null } }) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const memoKey = `${project}/${step.step}`;
  const waiting = stepWaitingShown(step.waiting, step.deploying);
  const linked = useLive((snapshot) => stepLinked(snapshot, project, step));
  // 项目在部署时部署会话真在跑没有（命令行在部署也算，照项目栏的「部署中」）：「已合并」段浅成功色转
  const deployLinks = data.project_details.find((p) => p.id === project)?.deploy_sessions ?? [];
  const deploySpin = useLive((snapshot) => step.deploying && lookOf(deployLinked(snapshot, project, deployLinks), true).spin);
  // 自动推进接管部署时那行灰字改说待自动部署和部署时机
  const auto = useLive((snapshot) => advanceAutoDeploy(snapshot, project));
  const [main, ...rest] = linked.agents;
  const live = { main, rest, archived: linked.gone > 0 };
  // 不是只冲这一步来的事，写一句挂在哪：整条需求等你澄清，按项目算的部署、配置写等着的是什么
  const whose = (w: StepWaiting) => {
    if (w.step || w.blocking_steps?.length) return undefined;
    if (w.req) return i18n.t("step.whose.req", { title: reqTitle(i18n, project, w.req, data) });
    if (w.code === "deploy") {
      const count = deployListOf(data, project).total;
      const mine = awaitsDeploy(step) ? i18n.t("step.whose.mine") : "";
      if (auto) {
        const when = i18n.t(`step.whose.autoDeployWhen.${auto.timing}`);
        return count ? i18n.t("step.whose.autoDeploy", { count, mine, when }) : i18n.t("step.whose.autoDeployAny", { mine, when });
      }
      return count ? i18n.t("step.whose.deploy", { count, mine }) : i18n.t("step.whose.deployAny", { mine });
    }
    if (w.code === "configure") return i18n.t("step.whose.configure");
    if (isProjectReply(w)) return i18n.t("step.whose.reply");
    return undefined;
  };
  const fact = (key: StageFact) => <StepFact key={key} fact={key} project={project} step={step} live={live} memoKey={memoKey} />;
  const stages = stepStages(step, main !== undefined);
  if (!stages) {
    return (
      <View>
        <View style={styles.body}>
          <NowBlock
            project={project}
            step={step}
            memoKey={memoKey}
            cards={waiting}
            deployNote={undefined}
            nothing
            whose={whose}
          />
        </View>
        <View style={styles.rule} />
        <View style={[styles.body, { gap: 12 }]}>
          {fact("who")}
          {fact("model")}
          {fact("suggested")}
          {gradeShown(step) ? fact("grade") : null}
          {fact("hardReasons")}
          <View style={styles.factsSep} />
          {fact("scope")}
          {fact("detailers")}
          {fact("after")}
          {fact("dependents")}
          {fact("commits")}
        </View>
      </View>
    );
  }
  const deploy = waiting.find((w) => w.action?.id === "deploy");
  const cards = waiting.filter((w) => w !== deploy);
  const action =
    deploy?.action ??
    (cards.length || step.inbox_prerequisites.length
      ? null
      : stepAction(step));
  const done = isDone(step);
  // 换了格，段的展开收起回到默认（当前段开、走过的收）
  const stageKey = `${memoKey}@${step.state}`;
  return (
    <View style={styles.stages}>
      {stages.map((stage, index) => {
        const label = cellName(i18n, stage.state, step);
        const facts = stage.facts.length ? stage.facts.map(fact) : null;
        if (stage.place === "current") {
          return (
            <StageSection
              key={`${stage.state}@${step.state}`}
              stage={stage}
              label={label}
              memoKey={stageKey}
              first={index === 0}
              last={index === stages.length - 1}
              foldable={!done || stage.facts.length > 0 || step.resolved.length > 0}
              right={action ? <ActionButton action={action} project={project} where={step.name} /> : null}
              spin={stepStageSpin(stage, step, deploySpin)}
            >
              <NowBlock
                project={project}
                step={step}
                memoKey={memoKey}
                cards={cards}
                deployNote={deploy ? whose(deploy) : undefined}
                nothing={!done && !action}
                whose={whose}
              />
              {facts}
            </StageSection>
          );
        }
        const summary =
          stage.summary?.kind === "grade" ? <GradeSummary step={step} /> : stage.summary ? <Text numberOfLines={1} style={styles.small}>{stageSummaryText(i18n, stage.summary)}</Text> : null;
        return (
          <StageSection
            key={`${stage.state}@${step.state}`}
            stage={stage}
            label={label}
            memoKey={stageKey}
            first={index === 0}
            last={index === stages.length - 1}
            foldable={stage.place === "passed" && stage.facts.length > 0}
            summary={summary}
          >
            {facts}
          </StageSection>
        );
      })}
    </View>
  );
}
