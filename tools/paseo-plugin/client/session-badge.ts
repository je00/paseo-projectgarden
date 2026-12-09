// 侧栏工作区徽标和对话顶栏按钮共用的一套判定：一个看板会话是五种角色里的哪种（图标）、此刻是官方五档语义色里的哪档（tone）、
// 跳到看板哪（client/live.ts agentTarget）、徽标上写什么；一个工作区几个会话按紧急度挑主会话。
// 成功色（success 档）只给看板有明确完成判据、已经落地的；没落地或没有独立终态标记的停下来一律灰。不引 react、react-native，离线测试直接引。
import { ADVANCE_DONE, advanceInProgress, type Layers, plannerMode, PLUGIN_LABEL, type Requirement, type StepRow, stepRowsOf } from "../shared/board";
import { gardenSvg, roleToolSvg } from "../shared/garden-icons";
import { reqTitle } from "./detail";
import type { I18n } from "./i18n";
import { agentTarget, askOf, inboxOnBoard, type LiveAgent, liveState, promotedReq, type Target } from "./live";
import { deployListIn } from "./sections";
import { isDone } from "./words";

type T = Pick<I18n, "t">;

/** 官方徽标的五档语义色（跟宿主的 WorkspaceRowBadgeTone 一样；引宿主的 ui 类型会把 react-native 的全局类型带进离线测试）。 */
export type WorkspaceRowBadgeTone = "danger" | "warning" | "info" | "success" | "muted";

/** 五种角色：项目统筹、需求规划、开发步骤、上线、复盘与维护。 */
export type SessionRole = "projectPlan" | "reqPlan" | "step" | "deploy" | "maintenance";

/** 交给宿主的图标：自画 SVG，颜色写 currentColor，跟徽标的语义色、顶栏的前景色走。 */
export interface RoleIcon {
  svg: string;
}

/**
 * 角色的图标：需求规划、开发步骤、上线是时间轴同款园艺图标的小图精简版（铲子、空心双露滴、嫩芽），项目统筹、复盘与维护是
 * 指南针、扳手（同样自画，粗细跟园艺图标一致；shared/garden-icons.ts）。
 */
export const SESSION_ROLE_ICONS: Readonly<Record<SessionRole, RoleIcon>> = {
  projectPlan: { svg: roleToolSvg("compass", "currentColor") },
  reqPlan: { svg: gardenSvg("tilling", "currentColor", { compact: true }) },
  step: { svg: gardenSvg("watering", "currentColor", { compact: true }) },
  deploy: { svg: gardenSvg("sprout", "currentColor", { compact: true }) },
  maintenance: { svg: roleToolSvg("wrench", "currentColor") },
};

const ROLE_OF_KIND: Readonly<Record<string, SessionRole>> = {
  plan: "projectPlan",
  promote: "reqPlan",
  group: "reqPlan",
  clarify: "reqPlan",
  detail: "reqPlan",
  triage: "reqPlan",
  digest: "reqPlan",
  discuss: "reqPlan",
  start: "step",
  resume: "step",
  reassign: "step",
  deploy: "deploy",
  review: "maintenance",
  sync: "maintenance",
  configure: "maintenance",
  health: "maintenance",
  "initial-commit": "maintenance",
};

/** 落到项目页时徽标写的任务名（nav.badge.task.*）。 */
export type BadgeTask =
  | "interactive"
  | "organize"
  | "advance"
  | "group"
  | "promote"
  | "clarify"
  | "detail"
  | "discuss"
  | "review"
  | "sync"
  | "configure"
  | "health"
  | "initialCommit";

const TASK_OF_KIND: Readonly<Record<string, BadgeTask>> = {
  group: "group",
  promote: "promote",
  clarify: "clarify",
  detail: "detail",
  discuss: "discuss",
  review: "review",
  sync: "sync",
  configure: "configure",
  health: "health",
  "initial-commit": "initialCommit",
};

/** 一个会话的徽标：跳到哪、角色和图标、颜色档；落到项目页的带任务名。 */
export interface SessionBadge {
  agent: LiveAgent;
  target: Target;
  role: SessionRole;
  icon: RoleIcon;
  tone: WorkspaceRowBadgeTone;
  task: BadgeTask | null;
}

function pluginKind(agent: LiveAgent): string | null {
  return agent.labels["pg.plugin"] === PLUGIN_LABEL ? (agent.labels["pg.kind"] ?? null) : null;
}

/** 插件派的照 pg.kind，手动开的照 pg 对上的是步还是上线。 */
function roleOf(agent: LiveAgent, target: Target): SessionRole {
  const kind = pluginKind(agent);
  if (kind && ROLE_OF_KIND[kind]) return ROLE_OF_KIND[kind];
  return target.kind === "deploy" ? "deploy" : "step";
}

function taskOf(agent: LiveAgent, target: Target): BadgeTask | null {
  if (target.kind !== "project") return null;
  const kind = pluginKind(agent);
  if (kind === "plan") return plannerMode(agent.labels) ?? "interactive";
  return kind ? (TASK_OF_KIND[kind] ?? null) : null;
}

function stepRowIn(data: Layers, project: string, step: string): StepRow | undefined {
  return stepRowsOf(data.project_details.find((p) => p.id === project)).find((s) => s.step === step);
}

function reqIn(data: Layers, project: string, req: string | undefined): Requirement | undefined {
  return req ? data.project_details.find((p) => p.id === project)?.requirements.find((r) => r.req === req) : undefined;
}

/** 需求已敲定并拆出步骤（或已上线）：澄清、立项落地了。 */
function settled(req: Requirement | undefined): boolean {
  return !!req && req.state !== "to-clarify" && (req.steps.length > 0 || req.state === "live");
}

/** 步的记号（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type Mark = string;
const URGENT_MARKS: ReadonlySet<Mark> = new Set(["stopped-unmerged", "action-needed"]);

/** 看板确认这件事已经落地：只认有明确机器终态判据的几类，别的一律不算（停下来是灰）。 */
function landed(agent: LiveAgent, target: Target, role: SessionRole, row: StepRow | undefined, data: Layers): boolean {
  const project = target.project;
  const detail = data.project_details.find((p) => p.id === project);
  if (role === "step") return !!row && (row.state === "merged" || isDone(row));
  if (role === "deploy") {
    const overview = [...data.overview.projects, ...data.overview.other_projects].find((p) => p.id === project);
    return !!detail && deployListIn(detail).total === 0 && overview?.deploying !== true;
  }
  const info = data.projects.find((p) => p.id === project);
  switch (pluginKind(agent)) {
    case "clarify":
      return settled(reqIn(data, project, agent.labels["pg.req"]));
    case "promote":
      return settled(promotedReq(agent, data));
    case "detail": {
      if (row) return row.state !== "needs-details";
      return !!reqIn(data, project, agent.labels["pg.req"])?.steps.some((s) => s.state !== "needs-details");
    }
    case "plan":
      return plannerMode(agent.labels) === "advance" && agent.metadata?.[ADVANCE_DONE] === true;
    case "triage":
      return !!detail && detail.candidate_triage.needs_triage.length === 0;
    case "digest":
      return !!detail && detail.resolved.count === 0;
    case "discuss": {
      const inbox = agent.labels["pg.inbox"];
      return !!detail && !!inbox && !inboxOnBoard(data, project, inbox);
    }
    case "sync":
      return !!info && info.plan_sync?.conflict !== true;
    case "configure":
      return !data.rows.some((r) => r.project === project && r.kind === "configure");
    case "initial-commit":
      return !!info && info.zero_commit !== true;
    default:
      return false;
  }
}

/** 五档按优先级：出错、等你处理、进行中、已落地，其余灰。开发步骤合并失败、停了没合并、被收件箱挡着只在还没合并、上线时算。 */
function toneOf(agent: LiveAgent, target: Target, role: SessionRole, data: Layers, all: Iterable<LiveAgent>): WorkspaceRowBadgeTone {
  const row = target.kind === "step" ? stepRowIn(data, target.project, target.step) : undefined;
  const open = role === "step" && !!row && row.state !== "merged" && row.state !== "live";
  const state = liveState(agent);
  if (state === "error" || (open && row?.mark === "merge-failed")) return "danger";
  if (state === "wait" || askOf(agent) !== null || (open && URGENT_MARKS.has(row?.mark ?? ""))) return "warning";
  if (state === "run" || (plannerMode(agent.labels) === "advance" && advanceInProgress(agent, all))) return "info";
  return landed(agent, target, role, row, data) ? "success" : "muted";
}

/** 一个会话的徽标；不是看板会话（对不上看板）是 null。all 是快照里全部会话（自动推进看它派出的会话还在不在做）。 */
export function sessionBadge(agent: LiveAgent, data: Layers, all: Iterable<LiveAgent>): SessionBadge | null {
  const target = agentTarget(agent, data);
  if (!target) return null;
  const role = roleOf(agent, target);
  return { agent, target, role, icon: SESSION_ROLE_ICONS[role], tone: toneOf(agent, target, role, data, all), task: taskOf(agent, target) };
}

const URGENCY: Readonly<Record<WorkspaceRowBadgeTone, number>> = { danger: 0, warning: 1, info: 2, success: 3, muted: 3 };

/** 工作区按看板会话取徽标。出错、等你处理、进行中在前，同档取最近活跃的会话。没有看板会话时返回 null。 */
export function workspaceBadge(agents: readonly LiveAgent[], data: Layers, all: Iterable<LiveAgent>): SessionBadge | null {
  const everyone = [...all];
  const badges = agents.map((a) => sessionBadge(a, data, everyone)).filter((b): b is SessionBadge => b !== null);
  badges.sort((a, b) => URGENCY[a.tone] - URGENCY[b.tone] || (b.agent.activeAt ?? 0) - (a.agent.activeAt ?? 0));
  return badges[0] ?? null;
}

function projectName(data: Layers, project: string): string {
  return data.projects.find((p) => p.id === project)?.name ?? project;
}

/** 徽标上写的字：步和需求写需求标题（零碎修补、候选、待消化），上线写「待上线清单」，项目页写任务名。 */
export function badgeLabel(i18n: T, badge: SessionBadge, data: Layers): string {
  const target = badge.target;
  if (target.kind === "deploy") return i18n.t("common.noun.deployList");
  if (target.kind === "project") return badge.task ? i18n.t(`nav.badge.task.${badge.task}`) : projectName(data, target.project);
  return reqTitle(i18n, target.project, target.req, data);
}

/** 读屏念的：先说状态，再说是什么、点了去哪。 */
export function badgeA11y(i18n: T, badge: SessionBadge, data: Layers): string {
  const target = badge.target;
  const title = badgeLabel(i18n, badge, data);
  const what =
    target.kind === "deploy"
      ? i18n.t("nav.needBadge.labelDeploy")
      : target.kind === "project"
        ? i18n.t("nav.needBadge.labelProject", { title, project: projectName(data, target.project) })
        : target.kind === "step"
          ? i18n.t("nav.needBadge.labelStep", { title, step: stepRowIn(data, target.project, target.step)?.name ?? target.step })
          : i18n.t("nav.needBadge.label", { title });
  return i18n.t("nav.needBadge.withState", { state: i18n.t(`nav.needBadge.tone.${badge.tone}`), what });
}

/** 顶栏按钮的样子：图标、短文案、完整标题。 */
export interface HeaderLook {
  icon: RoleIcon;
  label: string;
  title: string;
}

/** 顶栏按钮：图标跟侧栏徽标一个，label 按落点写「步骤 / 需求 / 待上线 / 项目」，title 说清去哪（窄屏只显示它）。 */
export function headerLook(i18n: T, badge: SessionBadge, data: Layers): HeaderLook {
  const target = badge.target;
  const name =
    target.kind === "step"
      ? (stepRowIn(data, target.project, target.step)?.name ?? target.step)
      : target.kind === "project" && badge.task
        ? i18n.t("nav.header.projectTask", { project: projectName(data, target.project), task: badgeLabel(i18n, badge, data) })
        : badgeLabel(i18n, badge, data);
  return { icon: badge.icon, label: i18n.t(`nav.header.${target.kind}`), title: i18n.t("nav.header.title", { name }) };
}
