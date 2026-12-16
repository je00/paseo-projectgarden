// Paseo 本机会话的实时状态对到看板上：订阅推来的原始会话收成 LiveAgent，一个会话判成六种状态里的哪种、转不转；
// 一步、一条需求的规划、一个项目的部署挂着哪些没归档的会话、主会话是哪个；一个会话跳到看板哪一页（徽标的角色、颜色在 session-badge.ts）。
// 插件派的看标签（pg.step、pg.req、pg.kind），手动开的看 pg 给的 Paseo 会话号（步和需求的 sessions、项目的 deploy_sessions）。
// 命中没归档的会话就用实时合成态，空闲时也认 pg 给的本地运行时忙态。
// 没命中的（命令行会话、没会话、快照还没到）照 pg。pg 对上过、快照里却没有的当它归档了：不转，不给入口。
// 不引 react、react-native，离线测试直接引；订阅和存储在 livefeed.ts。
import {
  ADVANCE_DONE,
  advanceForProject,
  advanceInProgress,
  type AutoDeployTiming,
  autoDeployExhausted,
  autoDeployTiming,
  canUseRuntimeBusy,
  clarificationHolder,
  compareSessionPriority,
  discussionOpen,
  inlineDeployActive,
  isAutoSession,
  isPlanKind,
  labeledReservation,
  labelIdeas,
  type Layers,
  type LiveState,
  liveState,
  openAdvance,
  plannerMode,
  type PlanMode,
  PLUGIN_LABEL,
  type Requirement,
  type SessionActivity,
  sessionConflict,
  type SessionLink,
  sessionReplyId,
  type SessionReservation,
  sessionReservation,
  sessionTime,
  type StepRow,
  stepRowsOf,
} from "../shared/board";
import { type Problem, problem } from "../shared/problem";
import { type PendingQuestion, pendingQuestionFrom } from "../shared/questions";
import { foldSessions, type ProviderSubagents } from "../shared/subagents";
import { RELEASE, releaseListIn } from "./release-list";
import { deployListIn, needBadgeReq } from "./sections";
import { CANDIDATE_STEPS, DEPLOY, FIXES, NONURGENT, RESOLVED } from "./words";

/** 订阅推来的一个会话里看板用得着的（时刻是毫秒）。 */
export interface LiveAgent extends SessionActivity {
  id: string;
  workspaceId: string | null;
  /** initializing、idle、running、error、closed。 */
  status: string;
  title: string | null;
  provider: string | null;
  model: string | null;
  /** 思考强度（生效的那档）。 */
  thinking: string | null;
  /** 权限模式：有名字写名字，没有写代号。 */
  mode: string | null;
  labels: Readonly<Record<string, string>>;
  metadata?: Readonly<Record<string, unknown>>;
  /** 等批准、等回答的请求数。 */
  pending: number;
  /** 一轮结束后还在跑的后台任务数（宿主报的 runningCount，没有照 count；只挂心跳的是 0）。 */
  background: number;
  /** 隐藏会话只汇总到父会话。 */
  hidden?: boolean;
  attention: boolean;
  /** 最近一次有动静（随输出刷新）。 */
  activeAt: number | null;
  /** 这一轮从什么时候开始（在跑才有）。 */
  turnAt: number | null;
  previousTurnAt?: number;
}

/** 本机会话的实时快照：ready 是订阅的第一份到了没有，没到时一律照 pg。 */
export interface LiveView {
  readonly ready: boolean;
  readonly agents: ReadonlyMap<string, LiveAgent>;
  /** 会话列表拉全了：分页补完、订阅没出错（出错到下一份快照之间不算）。没给的当没拉全：列表里没有的会话说不准是不是没了。 */
  readonly complete?: boolean;
  /** 含隐藏后代，供等批跳转查找。 */
  readonly allAgents?: ReadonlyMap<string, LiveAgent>;
}

export const NOT_READY: LiveView = { ready: false, agents: new Map() };

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const positive = (v: unknown): number => (typeof v === "number" && v > 0 ? v : 0);

/** 后台在跑的任务数：runningCount 优先（只挂心跳、PR 监视的是 count 1、runningCount 0），旧守护进程没给照 count；键没有是 0。 */
function running(work: Raw | null): number {
  return positive(work?.runningCount ?? work?.count);
}

/** 原始会话（列表一项的 agent、upsert 推来的 agent）收成 LiveAgent；没编号的、归档了的给 null。 */
export function parseAgent(raw: unknown): LiveAgent | null {
  const a = obj(raw);
  const id = text(a?.id);
  if (!a || !id || a.archivedAt) return null;
  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj(a.labels) ?? {})) if (typeof value === "string") labels[key] = value;
  const modeId = text(a.currentModeId);
  const modes = Array.isArray(a.availableModes) ? a.availableModes.map(obj) : [];
  return {
    id,
    parentAgentId: text(a.parentAgentId),
    workspaceId: text(a.workspaceId),
    status: text(a.status) ?? "idle",
    title: text(a.title),
    provider: text(a.provider),
    model: text(a.model),
    thinking: text(a.effectiveThinkingOptionId) ?? text(a.thinkingOptionId),
    mode: modeId ? (text(modes.find((m) => m?.id === modeId)?.label) ?? modeId) : null,
    labels,
    metadata: obj(a.metadata) ?? undefined,
    pending: Array.isArray(a.pendingPermissions) ? a.pendingPermissions.length : 0,
    background: running(obj(a.backgroundWork)),
    hidden: a.background === true,
    attention: a.requiresAttention === true,
    activeAt: sessionTime(a.updatedAt) ?? sessionTime(a.lastActivityAt),
    turnAt: sessionTime(obj(a.activeTurn)?.startedAt),
  };
}

/** 一页列表（开订阅时、重连后的 snapshot、补取的后几页）里的会话。 */
export function agentsOf(entries: unknown): LiveAgent[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => parseAgent(obj(entry)?.agent)).filter((a): a is LiveAgent => a !== null);
}

/**
 * 订阅推来的一条：upsert 换上新的（推来的已归档就撤掉），remove 撤掉；跟这份快照无关的给 null。
 * roster 是会话多了或少了：看板数据要立刻重取一次，pg 才对得上刚开的手动会话、刚归档的会话。
 */
export function applyUpdate(
  agents: ReadonlyMap<string, LiveAgent>,
  message: unknown,
): { agents: Map<string, LiveAgent>; roster: boolean } | null {
  const m = obj(message);
  const payload = obj(m?.payload);
  if (m?.type !== "agent_update" || !payload) return null;
  const id = payload.kind === "remove" ? text(payload.agentId) : text(obj(payload.agent)?.id);
  if (!id || (payload.kind !== "remove" && payload.kind !== "upsert")) return null;
  const agent = payload.kind === "upsert" ? parseAgent(payload.agent) : null;
  const previous = agents.get(id);
  if (!agent && !previous) return null;
  const next = new Map(agents);
  if (agent) next.set(id, rememberTurn(agent, previous));
  else next.delete(id);
  return { agents: next, roster: !agent || !previous };
}

export function rememberTurn(agent: LiveAgent, previous: LiveAgent | undefined): LiveAgent {
  const previousTurnAt = previous?.turnAt ?? previous?.previousTurnAt;
  return agent.turnAt === null && previousTurnAt !== undefined ? { ...agent, previousTurnAt } : agent;
}

type AgentId = string;

export function runtimeBusyIds(data: Layers | null): Set<AgentId> {
  const ids = new Set<AgentId>();
  for (const detail of data?.project_details ?? []) {
    for (const step of stepRowsOf(detail)) {
      for (const link of step.sessions) if (link.source === "paseo" && link.runtime_busy) ids.add(link.id);
    }
  }
  return ids;
}

export function liveSnapshot(
  allAgents: ReadonlyMap<AgentId, LiveAgent>,
  providers?: ProviderSubagents,
  runtimeBusy?: ReadonlySet<AgentId>,
  complete = true,
): LiveView {
  const { roots } = foldSessions(allAgents.values(), providers);
  for (const [id, agent] of roots) {
    if (agent.hidden) roots.delete(id);
    else if (runtimeBusy?.has(id) && canUseRuntimeBusy(agent)) roots.set(id, { ...agent, runtimeBusy: true });
  }
  return { ready: true, agents: roots, allAgents, complete };
}

/** 只有本地运行时的忙态时，宿主不一定会推下一条更新。 */
export function needsRuntimeRefresh(live: LiveView): boolean {
  for (const agent of live.agents.values()) {
    if (!agent.runtimeBusy || liveState(agent) !== "run") continue;
    if (liveState({ ...agent, runtimeBusy: false }) !== "run") return true;
  }
  return false;
}

/** 两份快照的会话是不是同一批（重连后的 snapshot 换进来时看要不要重取看板）。 */
export function sameRoster(a: ReadonlyMap<string, unknown>, b: ReadonlyMap<string, unknown>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a.keys()) if (!b.has(id)) return false;
  return true;
}

// ---------- 一个会话判成哪种 ----------

/** wait 等回话（等批准、等回答），run 进行中（含一轮结束后台任务还在），error 出错，finished 本轮结束没看，idle 空闲。 */
export { type LiveState, liveState };

/** 主会话在前：等回话、进行中、再按最近活跃；都一样的保持原先后（插件派的在前，再按 pg 给的 match 先后）。 */
export function byPriority(agents: readonly LiveAgent[]): LiveAgent[] {
  return [...agents].sort(compareSessionPriority);
}

// ---------- 一件事挂着哪些会话 ----------

/** 一件事（一步、一条需求的规划、一个项目的部署）挂着的会话。 */
export interface Linked {
  /** 对上的、快照里还在的 Paseo 会话，主会话在头一个。 */
  agents: LiveAgent[];
  /** pg 对上过、快照里已经没有的 Paseo 会话数：当它归档了。 */
  gone: number;
}

const NONE: Linked = { agents: [], gone: 0 };

function ours(agent: LiveAgent, project: string): boolean {
  return agent.labels["pg.plugin"] === PLUGIN_LABEL && agent.labels["pg.project"] === project;
}

/**
 * 收成一件事挂着的会话：found 是按标签认出来的，links 是 pg 对上的（只看 Paseo 的）。快照里没有的、已关闭（会话退出、没归档）的
 * 都当它已结束，算进 gone，不当主会话。
 */
export function linkFrom(live: LiveView, found: readonly LiveAgent[], links: readonly SessionLink[]): Linked {
  if (!live.ready) return NONE;
  const agents: LiveAgent[] = [];
  const seen = new Set<SessionLink["id"]>();
  const runtimeBusy = new Set(links.filter((l) => l.source === "paseo" && l.runtime_busy).map((l) => l.id));
  let gone = 0;
  const take = (agent: LiveAgent) => {
    const state = liveState(agent);
    if (agent.status === "closed" && state !== "run" && state !== "wait") gone += 1;
    else agents.push(runtimeBusy.has(agent.id) && canUseRuntimeBusy(agent) ? { ...agent, runtimeBusy: true } : agent);
  };
  for (const agent of found) {
    if (seen.has(agent.id)) continue;
    seen.add(agent.id);
    take(agent);
  }
  for (const l of links) {
    if (l.source !== "paseo" || seen.has(l.id)) continue;
    seen.add(l.id);
    const agent = live.agents.get(l.id);
    if (agent) take(agent);
    else gone += 1;
  }
  return { agents: byPriority(agents), gone };
}

function link(live: LiveView, labeled: (agent: LiveAgent) => boolean, links: readonly SessionLink[]): Linked {
  if (!live.ready) return NONE;
  return linkFrom(live, [...live.agents.values()].filter(labeled), links);
}

/** 一步：标签 pg.step 是它的（开工、接手、重派、细化这一步），加 pg 对上的 Paseo 会话（手动开的、审查子会话）。 */
export function stepLinked(live: LiveView, project: string, step: Pick<StepRow, "step" | "sessions">): Linked {
  return link(live, (a) => ours(a, project) && a.labels["pg.step"] === step.step, step.sessions);
}

/** 候选的立项会话：标签是 pg.kind=promote 加 pg.candidate=<候选短名>，不带 pg.step（stepLinked 认不到）；删候选时一起看。 */
export function candidateLinked(live: LiveView, project: string, candidate: string): Linked {
  return link(live, (a) => ours(a, project) && a.labels["pg.kind"] === "promote" && a.labels["pg.candidate"] === candidate, []);
}

/** 标签的值（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type LabelValue = string;
const PLAN_KINDS: ReadonlySet<LabelValue> = new Set(["clarify", "detail"]);

/** 立项会话的标签 pg.idea（几条用逗号连着）里有没有 ideas 里的一条：按成员比。 */
function promotes(labels: Readonly<Record<string, string>>, ideas: readonly string[]): boolean {
  return labelIdeas(labels["pg.idea"]).some((id) => ideas.includes(id));
}

/**
 * 一条需求的规划会话：澄清、细化这条需求、没点名哪一步的，以及 pg 记下的会话。
 * 立项会话派出去时还没有这条需求，标签里只有想法编号（pg.idea，几条用逗号连着）或候选的短名（pg.candidate）：拆出来的编号
 * 跟需求的 from_idea 有交集，或候选的短名对上需求的短名（会话照开场白用候选的短名建需求），也算这条需求的。
 */
export function planLinked(
  live: LiveView,
  project: string,
  req: string,
  fromIdeas: readonly string[] = [],
  links: readonly SessionLink[] = [],
): Linked {
  return link(
    live,
    (a) =>
      ours(a, project) &&
      !a.labels["pg.step"] &&
      ((a.labels["pg.req"] === req && PLAN_KINDS.has(a.labels["pg.kind"] ?? "")) ||
        (a.labels["pg.kind"] === "promote" && (promotes(a.labels, fromIdeas) || a.labels["pg.candidate"] === req))),
    links,
  );
}

/**
 * 这条需求此刻在细化中的规划会话编号，没有是 null（判法见 docs/adr「细化中由实时叠加层判」）：需求已敲定、没有步骤开工
 * （pg 的 clarified，0 步也算），pg 记下的会话里有一个没归档、没关闭、正在一轮里，并且它最后一次写这条需求不早于这一轮的起点。
 * 等批准、等提问框回话还在同一轮里。子 Agent 还在做时沿用上一轮起点，一轮结束后只挂后台命令的不算。
 */
export function detailingAgent(live: LiveView, req: Pick<Requirement, "state" | "sessions">): string | null {
  if (!live.ready || req.state !== "clarified") return null;
  for (const l of req.sessions) {
    if (l.source !== "paseo" || l.match !== "record" || l.at === null) continue;
    const agent = live.agents.get(l.id);
    if (!agent || agent.status === "closed") continue;
    const turnAt = agent.turnAt ?? ((agent.subagents || agent.runtimeBusy) ? agent.previousTurnAt : undefined);
    if (turnAt !== undefined && l.at * 1000 >= turnAt) return agent.id;
  }
  return null;
}

/** 一条需求此刻的主规划会话：待澄清的是占着澄清的会话（含一轮已经结束的），别的是 planLinked 的主会话；没有是 null。 */
export function planAgent(
  live: LiveView,
  project: string,
  req: Pick<Requirement, "req" | "state" | "from_idea" | "sessions">,
): LiveAgent | null {
  if (req.state === "to-clarify") return live.agents.get(clarifyHolder(live, project, req)?.agentId ?? "") ?? null;
  return planLinked(live, project, req.req, req.from_idea, req.sessions).agents[0] ?? null;
}

/** 一个项目的部署会话：独立部署、正在顺手部署的推进会话，加 pg 按部署会话名对上的。 */
export function deployLinked(live: LiveView, project: string, links: readonly SessionLink[]): Linked {
  return link(live, (a) => ours(a, project) && (a.labels["pg.kind"] === "deploy" || inlineDeployActive(a)), links);
}

/** 行上画成什么：main 是主会话（没有就照 pg 画、不给入口），state 是它判成的（照 pg 时 null），spin 转不转。 */
export interface Look {
  main: LiveAgent | null;
  state: LiveState | null;
  spin: boolean;
}

/** pgSpin 是 pg 那边算的在跑（步行的 running、项目在部署）：只在没命中、也没有归档了的 Paseo 会话时用。 */
export function lookOf(linked: Linked, pgSpin: boolean): Look {
  const main = linked.agents[0] ?? null;
  if (main) {
    const state = liveState(main);
    return { main, state, spin: state === "run" };
  }
  return { main: null, state: null, spin: linked.gone ? false : pgSpin };
}

// ---------- 侧栏「项目」行尾：按阶段数进行中、等回话的会话 ----------

/** 侧栏「项目」行尾四类的数：立项与规划（含复盘与维护）、步骤开发、部署中、发布（配发布方式；client/sidebar-runs.tsx 画成园艺图标加转圈）。 */
export interface StageCounts {
  promote: number;
  develop: number;
  deploy: number;
  release: number;
}

export type RunStage = keyof StageCounts;
export const RUN_STAGES: readonly RunStage[] = ["promote", "develop", "deploy", "release"];

/**
 * 一条进行中或等回话（悬浮菜单、底部抽屉里的一行）：agentId 是这条的会话；终端里直接跑的步、命令行部署没有，terminal 为真，
 * 点了去看板 target（步骤详情、待部署清单）。规划会话的 target 是它在看板上的去处（徽标点了去的那里）。
 * waiting 是停在提问卡上或等批准（跟看板「等你回话」一个口径），askCount 是提问卡待答几题（没有提问卡是 null），
 * jumpAgentId 是点了跳进去的会话（等回话时照 replyTarget，子会话等批准直达子会话；没有会话是 null）。
 */
interface RunBase {
  project: string;
  agentId: string | null;
  terminal: boolean;
  target: Target;
  waiting: boolean;
  askCount: number | null;
  jumpAgentId: string | null;
}

/**
 * 立项与规划：task 是插件会话的 pg.kind（项目级规划换成它的场景 interactive、organize、advance；手动开、pg 记在需求上的是 null），
 * title 是会话标题。
 */
export interface PromoteRun extends RunBase {
  stage: "promote";
  task: string | null;
  title: string | null;
}

/** 步骤开发：step 是步短名，req 是它所属的需求（零碎修补是 FIXES）。 */
export interface DevelopRun extends RunBase {
  stage: "develop";
  step: string;
  req: string;
}

/** 部署中：title 是部署会话标题，inline 是自动推进顺手部署，pending 是待部署的步数。 */
export interface DeployRun extends RunBase {
  stage: "deploy";
  title: string | null;
  inline: boolean;
  pending: number;
}

/** 发布：配发布方式的插件会话，task 是 pg.kind，title 是会话标题（跟规划那一类同样写法）。 */
export interface ReleaseRun extends Omit<PromoteRun, "stage"> {
  stage: "release";
}

export type RunItem = PromoteRun | DevelopRun | DeployRun | ReleaseRun;

export interface StageItems {
  promote: PromoteRun[];
  develop: DevelopRun[];
  deploy: DeployRun[];
  release: ReleaseRun[];
}

/** 算进「立项与规划」的插件会话（pg.kind）：项目级规划、立项、归类、澄清、细化、分流、消化、讨论，复盘与维护几类。 */
const PROMOTE_KINDS: ReadonlySet<LabelValue> = new Set([
  "plan", "promote", "group", "clarify", "detail", "triage", "digest", "discuss", "review", "sync", "configure", "health", "initial-commit",
]);

/** 算进「发布」的插件会话（pg.kind）：配发布方式、发布。 */
const RELEASE_KINDS: ReadonlySet<LabelValue> = new Set(["configure-release", "release"]);

/** 「项目 id/步短名」，同一步只算一次。 */
type StepKey = string;

/** 等你回话：停在提问卡上，或等批准（liveState 已折进子会话的等批准）。跟看板「等你回话」、会话徽标的警告橙一个口径。 */
function waitingOn(agent: LiveAgent): boolean {
  return askOf(agent) !== null || liveState(agent) === "wait";
}

/** 一条里跟会话有关的几样：没有会话（终端运行）时都空。 */
function sessionPart(live: LiveView, agent: LiveAgent | null) {
  if (!agent) return { agentId: null, terminal: true, waiting: false, askCount: null, jumpAgentId: null };
  const waiting = waitingOn(agent);
  const jumpAgentId = waiting ? replyTarget(live, agent.id) : agent.id;
  return { agentId: agent.id, terminal: false, waiting, askCount: askOf(agent)?.count ?? null, jumpAgentId };
}

/**
 * 全部已接入项目此刻进行中、等你回话的看板会话，按时间轴四类活跃阶段列出来（data 是叠过实时会话的那份，client/overlay.ts）：
 * - develop：叠过以后还在跑的步（主会话在跑的，加没对上 Paseo 会话、pg 报在跑的终端步）、主会话等回话的已开工步，
 *   加插件派的开工、接手、重派会话在跑或等回话、pg 还没认成开工的步，一步一条；有会话等回话的那步算等回话；
 * - deploy：部署的主会话（独立部署、顺手部署、pg 对上的）在跑或等回话的项目，没对上 Paseo 部署会话时照 pg 的 deploying（命令行部署），
 *   一个项目一条；
 * - promote：别的在跑或等回话的插件规划会话（PROMOTE_KINDS）、pg 记在需求上的手动规划会话，加手动开、停在提问卡上、
 *   问的项目在看板上的会话，一个会话一条；
 * - release：在跑或等回话的配发布方式会话（RELEASE_KINDS），一个会话一条。
 * 只认在跑（run）和等回话（waitingOn）的：本轮结束、空闲、出错的不算，自动推进空闲着等回调的也不算；子会话已折进父会话（live.agents 只有顶层）。
 * 已经算进开发、部署的会话不再算进规划。顺序：项目照看板数据的先后，同一项目里照步、会话出现的先后（菜单再按用户的项目顺序分组、等回话置顶）。
 */
export function runningStageItems(live: LiveView, data: Layers | null | undefined): StageItems {
  const out: StageItems = { promote: [], develop: [], deploy: [], release: [] };
  if (!data) return out;
  const counted = new Set<AgentId>();
  const planLinks = new Map<AgentId, { project: string; req: string }>();
  const steps = new Map<StepKey, DevelopRun>();
  const stepTarget = (project: string, step: string, req: string | null): Extract<Target, { kind: "step" }> => ({
    kind: "step",
    project,
    step,
    req: needBadgeReq(data, { project, req, step }) ?? FIXES,
  });
  for (const detail of data.project_details) {
    const project = detail.id;
    for (const step of stepRowsOf(detail)) {
      if (!step.running && step.state !== "in-progress") continue;
      const linked = stepLinked(live, project, step).agents;
      const main = linked.find(waitingOn) ?? (step.running ? (linked.find((agent) => liveState(agent) === "run") ?? linked[0] ?? null) : null);
      if (!step.running && !main) continue;
      const target = stepTarget(project, step.step, step.req);
      steps.set(`${project}/${step.step}`, { stage: "develop", project, step: step.step, req: target.req, ...sessionPart(live, main), target });
      for (const agent of linked) counted.add(agent.id);
    }
    for (const req of detail.requirements)
      for (const l of req.sessions) if (l.source === "paseo" && !planLinks.has(l.id)) planLinks.set(l.id, { project, req: req.req });
    if (detail.no_deploy) continue;
    const linked = deployLinked(live, project, detail.deploy_sessions);
    for (const agent of linked.agents) counted.add(agent.id);
    const pg = data.overview.projects.find((p) => p.id === project)?.deploying ?? false;
    const look = lookOf(linked, pg);
    const main = linked.agents.find(waitingOn) ?? (look.spin ? look.main : undefined);
    if (main === undefined) continue;
    out.deploy.push({
      stage: "deploy",
      project,
      ...sessionPart(live, main),
      title: main?.title ?? null,
      inline: !!main && main.labels["pg.kind"] !== "deploy" && inlineDeployActive(main),
      pending: deployListIn(detail).total,
      target: { kind: "deploy", project },
    });
  }
  if (live.ready) {
    for (const agent of live.agents.values()) {
      const waiting = waitingOn(agent);
      if (counted.has(agent.id) || (!waiting && liveState(agent) !== "run")) continue;
      const l = agent.labels;
      const kind = l["pg.kind"] ?? "";
      const project = l["pg.project"] ?? "";
      const ours = l["pg.plugin"] === PLUGIN_LABEL && onBoard(data, project);
      const step = l["pg.step"];
      if (ours && step && !PROMOTE_KINDS.has(kind)) {
        const key = `${project}/${step}`;
        if (!steps.has(key) || (waiting && !steps.get(key)?.waiting)) {
          const target = stepTarget(project, step, l["pg.req"] ?? null);
          steps.set(key, { stage: "develop", project, step, req: target.req, ...sessionPart(live, agent), target });
        }
        continue;
      }
      const plan = planLinks.get(agent.id);
      const ask = askOf(agent);
      const base = { stage: "promote", ...sessionPart(live, agent), title: agent.title } as const;
      if (ours && RELEASE_KINDS.has(kind)) {
        out.release.push({ ...base, stage: "release", project, task: kind, target: labeledTarget(agent, project, data) ?? { kind: "project", project } });
      } else if (ours && PROMOTE_KINDS.has(kind)) {
        const target = labeledTarget(agent, project, data) ?? { kind: "project", project };
        out.promote.push({ ...base, project, task: kind === "plan" ? (plannerMode(l) ?? "interactive") : kind, target });
      } else if (!ours && plan) {
        out.promote.push({ ...base, project: plan.project, task: null, target: { kind: "req", project: plan.project, req: plan.req } });
      } else if (!ours && ask && onBoard(data, ask.project)) {
        const target: Target = ask.req ? { kind: "req", project: ask.project, req: ask.req } : { kind: "project", project: ask.project };
        out.promote.push({ ...base, project: ask.project, task: null, target });
      }
    }
  }
  out.develop = [...steps.values()];
  return out;
}

/** 一类里进行中几个、等回话几个、合计几个。 */
export interface StageTally {
  running: number;
  waiting: number;
  total: number;
}

/** 各类各几个：就是 runningStageItems 的条数，行尾的数和菜单的行永远对得上。 */
export function stageTallies(items: StageItems): Record<RunStage, StageTally> {
  const tally = (list: readonly RunItem[]): StageTally => {
    const waiting = list.filter((item) => item.waiting).length;
    return { running: list.length - waiting, waiting, total: list.length };
  };
  return { promote: tally(items.promote), develop: tally(items.develop), deploy: tally(items.deploy), release: tally(items.release) };
}

// ---------- pg 认得的会话换没换状态 ----------

/** pg 认得的会话（插件派的，或 pg 对到了某一步、某个项目的部署）各自判成哪种。 */
function coarse(snapshot: LiveView, data: Layers | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const agent of snapshot.agents.values()) {
    if (agent.labels["pg.plugin"] !== PLUGIN_LABEL && (!data || !agentTarget(agent, data))) continue;
    const state = agent.status === "closed" && !agent.subagents ? "closed" : liveState(agent);
    out.set(agent.id, inlineDeployActive(agent) ? `${state}:deploy` : state);
  }
  return out;
}

/** pg 认得的会话有没有换状态（含关闭）：快照第一份到之前不算。 */
export function coarseChanged(before: LiveView, after: LiveView, data: Layers | null): boolean {
  if (!before.ready) return false;
  const a = coarse(before, data);
  const b = coarse(after, data);
  if (a.size !== b.size) return true;
  for (const [id, state] of a) if (b.get(id) !== state) return true;
  return false;
}

// ---------- 同一件事有没有会话占着 ----------

/** 占着或停着的会话：点了去看它。kind 是它的 pg.kind。 */
export interface Holder {
  agentId: string;
  title: string | null;
  kind: string | null;
}

/** holder 是在跑、等回话的（占着，不再派）；idle 是本轮结束、空闲、出错的（再点先问去看它还是再派一个）。 */
export interface Held {
  holder: Holder | null;
  idle: Holder | null;
}

export const NOT_HELD: Held = { holder: null, idle: null };

function holderOf(agent: LiveAgent): Holder {
  return { agentId: agent.id, title: agent.title, kind: agent.labels["pg.kind"] ?? null };
}

/** 会话子行要的那一小块：快照里还在的会话的编号、标题、此刻判成的状态，是不是勾了自动派的（带 pg.auto，子行旁画「AI 拟定」）；不在快照里是 null。 */
export interface SessionLook {
  id: string;
  title: string | null;
  state: LiveState;
  auto: boolean;
}

export function sessionLook(live: LiveView, agentId: string | null | undefined): SessionLook | null {
  const agent = agentId ? live.agents.get(agentId) : undefined;
  return agent
    ? { id: agent.id, title: agent.title, state: askOf(agent) ? "wait" : liveState(agent), auto: isAutoSession(agent.labels) }
    : null;
}

/** 在点击时再确认等批的子会话还在，消失后回到主会话。 */
export function replyTarget(live: LiveView, agentId: string): string {
  const agent = live.agents.get(agentId);
  if (!agent || askOf(agent)) return agentId;
  const replyId = sessionReplyId(agent);
  return live.allAgents?.has(replyId) ? replyId : agentId;
}

/**
 * 会话停在提问卡上：服务端 pg_ask 写进元数据 pg.ask 的待答摘要（shared/questions.ts），没有或认不出是 null。
 * 只凭这个键认，不看标签：手动开的会话也算。看板上的子行、按钮照它算「等你」，liveState 本身不改（它只看待批准的请求）。
 */
export function askOf(agent: Pick<LiveAgent, "metadata">): PendingQuestion | null {
  return pendingQuestionFrom(agent.metadata);
}

/** 收提问卡草稿用：这个会话此刻待答的那一轮（没有是 null）；列表里没有它、列表又没拉全（分页没补完、断线）时说不准，给 undefined。 */
export function pendingAsk(live: LiveView, agentId: string): PendingQuestion | null | undefined {
  const agent = live.agents.get(agentId);
  return agent ? askOf(agent) : live.complete ? null : undefined;
}

/** 澄清优先回到关联这条需求的会话，包括一轮已经结束的。 */
export function clarifyHolder(live: LiveView, project: string, req?: Pick<Requirement, "req" | "from_idea" | "sessions">): Holder | null {
  return req ? heldBy(live, sessionReservation({ kind: "clarify", project, req: req.req }, req)).holder : null;
}

/** 在做：在跑、等批准，或没关、停在提问卡上等回话（服务端 server/guard.ts occupant 同口径）；自动推进会话看推进还有没有活在做。 */
function isDoing(agent: LiveAgent, live: LiveView): boolean {
  if (agent.status !== "closed" && askOf(agent)) return true;
  if (plannerMode(agent.labels) === "advance") return advanceInProgress(agent, live.agents.values());
  const state = liveState(agent);
  return state === "run" || state === "wait";
}

/** 只找同一对象的会话。处理同步冲突跟其他规划会话的互斥由 planningBlocker 提示。 */
export function heldBy(live: LiveView, reservation: SessionReservation): Held {
  if (!live.ready) return NOT_HELD;
  if (reservation.kind === "clarify") {
    const agent = clarificationHolder(live.agents.values(), reservation);
    return agent ? { holder: holderOf(agent), idle: null } : NOT_HELD;
  }
  const mine = [...live.agents.values()].filter((agent) => {
    if (agent.status === "closed" && !isDoing(agent, live)) return false;
    const code = sessionConflict(reservation, agent);
    return code === "session-running" || code === "planning-session-running";
  });
  let holder: Holder | null = null;
  let idle: Holder | null = null;
  for (const agent of byPriority(mine)) {
    const it = holderOf(agent);
    if (isDoing(agent, live)) holder ??= it;
    else idle ??= it;
  }
  return { holder, idle };
}

/** 只对规划动作查正在整仓互斥的会话。 */
export function planningBlocker(live: LiveView, reservation: SessionReservation): Problem | null {
  if (!live.ready || !isPlanKind(reservation.kind)) return null;
  for (const agent of live.agents.values()) {
    if (!isDoing(agent, live)) continue;
    const code = sessionConflict(reservation, agent);
    if (code === "planning-blocks-sync" || code === "sync-running") return problem(code, { title: agent.title ?? agent.id });
  }
  return null;
}

/** 当前快照里还在立项的会话，归类立项时排除它们手上的想法。 */
export function livePromotions(live: LiveView): SessionReservation[] {
  if (!live.ready) return [];
  return [...live.agents.values()].flatMap((agent) => {
    if (agent.labels["pg.kind"] !== "promote" || agent.status === "closed" || !isDoing(agent, live)) return [];
    const reservation = labeledReservation(agent.labels);
    return reservation ? [reservation] : [];
  });
}

/** 立项 ideas 里任一条的会话（立项会话的 pg.idea 拆开按成员比）：一条想法「立项中」、几条想法派之前问一句都用它。 */
export function ideaHeld(live: LiveView, project: string, ideas: readonly string[]): Held {
  return heldBy(live, sessionReservation({ kind: "promote", project, ideas }));
}

/**
 * 这个项目在做的项目级规划会话（三个场景互斥，自动推进派出的会话还在做也算）和它的场景：栏头「规划」换成
 * 「规划中」「自动整理中」「自动推进中」，点了进去；没有在做的是 null。
 */
export function planRunning(live: LiveView, project: string): (Holder & { mode: PlanMode | null; waiting: boolean }) | null {
  const holder = heldBy(live, sessionReservation({ kind: "plan", project })).holder;
  if (!holder) return null;
  const agent = live.agents.get(holder.agentId);
  return { ...holder, mode: (agent && plannerMode(agent.labels)) ?? null, waiting: sessionLook(live, holder.agentId)?.state === "wait" };
}

/** 自动推进接管了这个项目的部署：哪个推进会话、它的部署时机（统一部署 end、尽快部署 asap）。 */
export interface AdvanceAutoDeploy {
  agentId: string;
  title: string | null;
  timing: AutoDeployTiming;
}

/**
 * 这个项目有没有自动推进接管部署：推进没收尾、还有活在做、勾了合并后自动部署、自动重试没用完的推进会话（几条按 byPriority 取头一条）；
 * 没有是 null。尽快部署下待部署的只是没做完需求的部分步骤也算。部署入口照它弱化成「手动部署」、点了先提醒（GLOSSARY.md Auto-deploy Queued）。
 */
export function advanceAutoDeploy(live: LiveView, project: string): AdvanceAutoDeploy | null {
  if (!live.ready) return null;
  const found = [...live.agents.values()].filter((agent) => advanceForProject(agent, project) && openAdvance(agent)
    && autoDeployTiming(agent.labels) !== null && !autoDeployExhausted(agent) && advanceInProgress(agent, live.agents.values()));
  const [first] = byPriority(found);
  const timing = first && autoDeployTiming(first.labels);
  return first && timing ? { agentId: first.id, title: first.title, timing } : null;
}

/** 单独找最近活跃的已收尾会话，后开的其他规划会话和运行时回收都不影响入口。 */
export function reopenableAdvance(live: LiveView, project: string): string | null {
  if (!live.ready) return null;
  const [latest] = [...live.agents.values()]
    .filter((agent) => advanceForProject(agent, project) && agent.metadata?.[ADVANCE_DONE] === true)
    .sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0));
  return latest?.id ?? null;
}

/**
 * 收件箱一件事的讨论会话（没归档、没关的都算，空闲、本轮结束、出错的也是）和它此刻的样子：「讨论」按钮原地换成
 * 「讨论中」「回话」「前往会话」；没有是 null。
 */
export function discussEntry(live: LiveView, project: string, inbox: string): SessionLook | null {
  const { holder, idle } = heldBy(live, sessionReservation({ kind: "discuss", project, inbox }));
  return sessionLook(live, (holder ?? idle)?.agentId);
}

/** 讨论会话子行要的：会话的样子和待答题数（没停在提问卡上是 0）。 */
export interface Discussion {
  look: SessionLook;
  ask: number;
}

/**
 * 时间轴一行名下正被讨论的收件箱事项（行上等你的事、待跟进、需求的待消化里的短名）挑一个讨论会话：停在提问卡上的在前，
 * 再照会话优先级（等批准、在跑、其余，同档最近活跃）；一行只画一个，没有是 null。
 */
export function rowDiscussion(live: LiveView, project: string, inboxes: readonly string[]): Discussion | null {
  if (!live.ready || !inboxes.length) return null;
  const mine = [...live.agents.values()].filter(
    (agent) => discussionOpen(agent) && agent.labels["pg.project"] === project && inboxes.includes(agent.labels["pg.inbox"] ?? ""),
  );
  const [top] = mine.sort((a, b) => Number(!!askOf(b)) - Number(!!askOf(a)) || compareSessionPriority(a, b));
  const look = sessionLook(live, top?.id);
  return top && look ? { look, ask: askOf(top)?.count ?? 0 } : null;
}

/** 这个项目的归类立项会话（标签 pg.kind 是 group）：段头按钮在跑、等回话时写「归类立项中」，点了进去。 */
export function groupHeld(live: LiveView, project: string): Held {
  return heldBy(live, sessionReservation({ kind: "group", project }));
}

// ---------- 从会话跳到看板 ----------

/** 一个会话在看板上的去处：步骤详情、需求页（含候选页、待消化页）、待部署清单、项目页。 */
export type Target =
  | { kind: "step"; project: string; req: string; step: string }
  | { kind: "req"; project: string; req: string }
  | { kind: "deploy"; project: string }
  | { kind: "project"; project: string };

// pg 对上的会话号 → 去处，一份看板数据算一次
const byPg = new WeakMap<Layers, Map<string, Target>>();

function pgTargets(data: Layers): Map<string, Target> {
  const known = byPg.get(data);
  if (known) return known;
  const out = new Map<string, Target>();
  for (const detail of data.project_details) {
    const project = detail.id;
    for (const row of stepRowsOf(detail))
      for (const s of row.sessions)
        if (s.source === "paseo" && !out.has(s.id))
          out.set(s.id, { kind: "step", project, step: row.step, req: needBadgeReq(data, { project, req: row.req, step: row.step }) ?? FIXES });
    for (const s of detail.deploy_sessions) if (s.source === "paseo" && !out.has(s.id)) out.set(s.id, { kind: "deploy", project });
  }
  byPg.set(data, out);
  return out;
}

/** 落到项目页的插件会话：项目级规划、归类立项、复盘与维护几类（立项还没立成需求时也是），待发布清单空了的发布会话。 */
const PROJECT_KINDS: ReadonlySet<LabelValue> = new Set(["plan", "group", "review", "sync", "configure", "configure-release", "release", "health", "initial-commit"]);

/** 看板上还有这个项目（已取消接入的项目留下的会话不给去处）。 */
function onBoard(data: Layers, project: string): boolean {
  return data.projects.some((p) => p.id === project) || data.project_details.some((p) => p.id === project);
}

/** 立项会话立成的需求（想法拆开跟需求的 from_idea 按成员比，候选照需求的短名认）；还没立成是 undefined。 */
export function promotedReq(agent: Pick<LiveAgent, "labels">, data: Layers): Requirement | undefined {
  const l = agent.labels;
  const candidate = l["pg.candidate"];
  return data.project_details
    .find((p) => p.id === l["pg.project"])
    ?.requirements.find((r) => promotes(l, r.from_idea) || (candidate !== undefined && r.req === candidate));
}

/**
 * 一个会话跳到哪：插件派的看标签（做一步的、细化某一步的去步骤详情，澄清、细化需求的去需求页，分流去候选页，消化去待消化页，
 * 部署去待部署清单，发布去待发布清单，立项立成需求后去那条需求，项目级的去项目页），手动开的看 pg 有没有把它对到某一步、某个项目的部署。
 * 步所属的需求照最新的计划反查（sections.ts needBadgeReq）。项目不在看板上、认不得的 pg.kind 不跳。
 */
export function agentTarget(agent: LiveAgent, data: Layers): Target | null {
  const l = agent.labels;
  const project = l["pg.project"];
  const target = l["pg.plugin"] === PLUGIN_LABEL && project ? labeledTarget(agent, project, data) : (pgTargets(data).get(agent.id) ?? null);
  return target && onBoard(data, target.project) ? target : null;
}

function labeledTarget(agent: LiveAgent, project: string, data: Layers): Target | null {
  const l = agent.labels;
  const kind = l["pg.kind"] ?? "";
  const step = l["pg.step"];
  if (step) return { kind: "step", project, step, req: needBadgeReq(data, { project, req: l["pg.req"] ?? null, step }) ?? FIXES };
  if (kind === "deploy") return { kind: "deploy", project };
  // 发布会话去待发布清单；发完清单空了去项目页
  if (kind === "release" && releaseListIn(data.project_details.find((p) => p.id === project)).total > 0) return { kind: "req", project, req: RELEASE };
  if (PLAN_KINDS.has(kind)) return l["pg.req"] ? { kind: "req", project, req: l["pg.req"] } : { kind: "project", project };
  if (kind === "triage") return { kind: "req", project, req: CANDIDATE_STEPS };
  if (kind === "digest") return { kind: "req", project, req: RESOLVED };
  if (kind === "discuss") return inboxPlace(data, project, l["pg.inbox"]);
  if (kind === "promote") {
    const req = promotedReq(agent, data);
    return req ? { kind: "req", project, req: req.req } : { kind: "project", project };
  }
  return PROJECT_KINDS.has(kind) ? { kind: "project", project } : null;
}

function inboxWaiting(data: Layers, project: string, inbox: string) {
  return data.overview.waiting.find((w) => w.project === project && w.action?.inbox === inbox);
}

/** 收件箱这件事还在看板上（等你的事、待跟进、待消化里有它）；讨论会话把它清掉了就不在了。 */
export function inboxOnBoard(data: Layers, project: string, inbox: string): boolean {
  const detail = data.project_details.find((p) => p.id === project);
  return (
    !!inboxWaiting(data, project, inbox) ||
    !!detail?.nonurgent.items.some((item) => item.id === inbox) ||
    !!detail?.resolved.items.some((item) => item.id === inbox)
  );
}

/**
 * 收件箱一件事此刻在看板哪：待消化的去待消化页，待跟进的去待跟进页，等你的事挡着一步的去那一步的详情、挡着的步都在一条需求里的去需求页，
 * 别的（挡着几条需求的步、已经清掉了）去项目页。
 */
export function inboxPlace(data: Layers, project: string, inbox: string | undefined): Target {
  const detail = data.project_details.find((p) => p.id === project);
  if (!inbox || !detail) return { kind: "project", project };
  if (detail.resolved.items.some((item) => item.id === inbox)) return { kind: "req", project, req: RESOLVED };
  if (detail.nonurgent.items.some((item) => item.id === inbox)) return { kind: "req", project, req: NONURGENT };
  const waiting = inboxWaiting(data, project, inbox);
  const steps = waiting?.blocking_steps ?? [];
  const homes = new Set(steps.length ? steps.map((s) => needBadgeReq(data, { project, req: s.req, step: s.step }) ?? FIXES) : waiting?.req ? [waiting.req] : []);
  const [req] = homes;
  const [only] = steps;
  if (steps.length === 1 && only && req) return { kind: "step", project, req, step: only.step };
  if (homes.size === 1 && req && req !== FIXES) return { kind: "req", project, req };
  return { kind: "project", project };
}

/** 按工作区分组（没有工作区的不算）。 */
export function byWorkspace(live: LiveView): Map<string, LiveAgent[]> {
  const out = new Map<string, LiveAgent[]>();
  for (const agent of live.agents.values()) {
    if (!agent.workspaceId) continue;
    const list = out.get(agent.workspaceId);
    if (list) list.push(agent);
    else out.set(agent.workspaceId, [agent]);
  }
  return out;
}

/** 去处在看板上选中哪：步骤详情带它所属的需求，待部署清单是 DEPLOY 那一栏，项目页只选项目（不带 req 键）。 */
export function targetSelection(target: Target): { project: string; req?: string; step?: string } {
  if (target.kind === "step") return { project: target.project, req: target.req, step: target.step };
  if (target.kind === "req") return { project: target.project, req: target.req };
  if (target.kind === "deploy") return { project: target.project, req: DEPLOY };
  return { project: target.project };
}
