// 看板唯一的实时叠加层：pg 给的四层数据、步的详情（静态的唯一出处，记号、在不在跑、能做的动作都由 pg 算）叠上 Paseo 推来的会话状态，
// 收成各屏共用的一份。各屏只读这一份（data.ts useBoardView、useStepView），不再各自拿会话快照重推记号、在不在跑、给不给按钮。
// 叠法：命中没归档、没关闭的 Paseo 主会话就听它（在跑、等回话、停着），动作一律收掉（有会话占着只给「前往会话」）；对上过、已结束的
// 不转，记号和动作照 pg，等名单变了重算的那份；没对上 Paseo 会话的（终端直开、没会话、快照还没到）照 pg 原样。
// 段照 pg 给的，只破一处例：规划会话这一轮在拆的需求挪回「立项」段写「细化中」（client/live.ts detailingAgent；轮次只有这里拿得到）。
// 规划会话停在提问卡上（会话元数据 pg.ask）时加一件「等你回话」，冲的需求行改成「等你」（不改段）；定法见 askingLayers 上面的注释。
// 未敲定需求的澄清会话在跑（没停在提问卡、待批准上）时收起 pg 给的「等你澄清」，行写「澄清中」；停下、等回话时照 pg 回到等你。
// 不引 react、react-native，离线测试直接引。
import {
  type Action,
  type Ask,
  type Layers,
  inlineDeployActive,
  isPerRequirementGroup,
  type OverviewProject,
  PLUGIN_LABEL,
  type ProjectDetail,
  type Row,
  type RowStage,
  type StepData,
  type StepRef,
  type StepRow,
  stepRowsOf,
  type Waiting,
} from "../shared/board";
import {
  type AdvanceAutoDeploy,
  advanceAutoDeploy,
  askOf,
  clarifyHolder,
  deployLinked,
  detailingAgent,
  type LiveView,
  type LiveAgent,
  type LiveState,
  linkFrom,
  liveState,
  lookOf,
  planAgent,
  replyTarget,
  stepLinked,
} from "./live";
import type { StageRows, TimelineStage } from "./sections";
import { isMerged } from "./stage-plan";

/**
 * 一步对上的 Paseo 会话：state 是主会话判成的（没有主会话是 null），agent 是主会话编号，gone 是对上过、已结束的个数。
 * activeAt 是主会话最近一次有动静（毫秒），只在它停着（本轮结束、空闲）时给：在跑时随输出刷新，带上会让叠加索引跟着一直变。
 */
export interface StepLive {
  state: LiveState | null;
  agent: string | null;
  gone: number;
  reply?: Action;
  activeAt?: number | null;
}

/**
 * 叠加要用的实时索引：steps 是「项目/步」→ 它对上的 Paseo 会话（只收对上过 Paseo 会话的步），
 * detailing 是「项目/需求」→ 在细化它的规划会话编号。clarifyingAfterGroup 收已经有人澄清的分会话归类需求。
 * clarifying 是「项目/需求」→ 在跑的澄清会话编号（未敲定的需求，会话没停在提问卡、待批准上）：「等你澄清」暂收。
 */
export interface LiveIndex {
  readonly steps: Readonly<Record<StepKey, StepLive>>;
  readonly detailing: Readonly<Record<ReqKey, string>>;
  readonly clarifyingAfterGroup: Readonly<Record<ReqKey, true>>;
  readonly clarifying: Readonly<Record<ReqKey, string>>;
  /** 停在提问卡上的会话，按会话编号排：project 是看板上的项目，req 是会话冲的需求（没挂需求的是 null）。 */
  readonly asking: readonly Asking[];
  readonly replies: readonly Waiting[];
  readonly deploying: Readonly<Record<ProjectId, string>>;
  /** 自动推进接管部署的项目（advanceAutoDeploy）：待部署不进「待你处理」。部署中、部署会话等你回话的项目不收。 */
  readonly autoDeploy: Readonly<Record<ProjectId, AdvanceAutoDeploy>>;
}

export type Asking = Ask & { project: string; req: string | null };

export const NO_LIVE: LiveIndex = { steps: {}, detailing: {}, clarifyingAfterGroup: {}, clarifying: {}, asking: [], replies: [], deploying: {}, autoDeploy: {} };

/** 「项目/步」「项目/需求」（插件网页端审计不让泛型里直接写小写类型名，起个别名）。 */
type StepKey = string;
type ReqKey = string;
type ProjectId = string;
type Mark = StepRow["mark"];

export function stepKey(project: string, step: string): StepKey {
  return `${project}/${step}`;
}

function reqKey(project: string, req: string): ReqKey {
  return `${project}/${req}`;
}

function liveOf(live: LiveView, found: readonly LiveAgent[], step: Pick<StepRow, "sessions">): StepLive | null {
  const linked = linkFrom(live, found, step.sessions);
  const main = linked.agents[0];
  if (!main && !linked.gone) return null;
  const reply = main && childReply(live, main);
  const state = main ? liveState(main) : null;
  const quiet = (state === "finished" || state === "idle") && main?.activeAt != null;
  return { state, agent: main?.id ?? null, gone: linked.gone, ...(reply && { reply }), ...(quiet && { activeAt: main.activeAt }) };
}

function childReply(live: LiveView, main: LiveAgent): Action | undefined {
  const id = replyTarget(live, main.id);
  if (id === main.id) return;
  return { id: "reply", session_id: id, session_parent_id: main.id, session: live.allAgents?.get(id)?.title ?? main.title };
}

function replyWaiting(project: string, req: string | null, step: string | null, reply: Action): Waiting {
  const action = { ...reply, ...(step && { step }), ...(req && { req }) };
  return { project, req, step, code: "reply", action, detail: null, questions: null, reasons: [], blocking_steps: [] };
}

/** 插件派的、点名了某一步的会话（pg.step），按「项目/步」分好。 */
function byStepLabel(live: LiveView): Map<string, LiveAgent[]> {
  const out = new Map<string, LiveAgent[]>();
  for (const agent of live.agents.values()) {
    const l = agent.labels;
    if (l["pg.plugin"] !== PLUGIN_LABEL || !l["pg.project"] || !l["pg.step"]) continue;
    const key = stepKey(l["pg.project"], l["pg.step"]);
    const list = out.get(key);
    if (list) list.push(agent);
    else out.set(key, [agent]);
  }
  return out;
}

/**
 * 整份看板的步对上了哪些 Paseo 会话、哪些需求在细化中（useLive 挑它：只结构比较这份小东西，会话输出刷新、对不上的会话变了都不重画）。
 * 步的认法跟 client/live.ts stepLinked 一样：标签 pg.step 是它的，加 pg 对上的 Paseo 会话；细化中照 detailingAgent。
 * 快照没到时是空的（全照 pg）。
 */
export function liveIndex(live: LiveView, data: Pick<Layers, "project_details"> | null | undefined): LiveIndex {
  if (!live.ready || !data) return NO_LIVE;
  const labeled = byStepLabel(live);
  const steps: Record<string, StepLive> = {};
  const detailing: Record<string, string> = {};
  const clarifyingAfterGroup: Record<ReqKey, true> = {};
  const clarifying: Record<ReqKey, string> = {};
  const replies: Waiting[] = [];
  const deploying: Record<ProjectId, string> = {};
  const autoDeploy: Record<ProjectId, AdvanceAutoDeploy> = {};
  const childWaiting = [...live.agents.values()].some((agent) => agent.subagents?.waitingId);
  for (const detail of data.project_details) {
    for (const step of stepRowsOf(detail)) {
      const key = stepKey(detail.id, step.step);
      const l = liveOf(live, labeled.get(key) ?? [], step);
      if (l) steps[key] = l;
      if (l?.reply && step.state === "in-progress") replies.push(replyWaiting(detail.id, step.req, step.step, l.reply));
    }
    for (const req of detail.requirements) {
      const key = reqKey(detail.id, req.req);
      const agent = detailingAgent(live, req);
      if (agent) detailing[key] = agent;
      const main = childWaiting ? planAgent(live, detail.id, req) : null;
      const reply = main && childReply(live, main);
      if (reply) replies.push(replyWaiting(detail.id, req.req, null, reply));
      if (req.state !== "to-clarify") continue;
      const holder = clarifyHolder(live, detail.id, req);
      if (holder && req.sessions.some((link) => {
        const group = link.source === "paseo" ? live.agents.get(link.id) : undefined;
        return group && isPerRequirementGroup(group.labels);
      })) {
        clarifyingAfterGroup[key] = true;
      }
      const clarifier = holder ? live.agents.get(holder.agentId) : undefined;
      if (clarifier && liveState(clarifier) === "run" && askOf(clarifier) === null) clarifying[key] = clarifier.id;
    }
    const deploy = detail.no_deploy ? undefined : deployLinked(live, detail.id, detail.deploy_sessions).agents[0];
    const inline = deploy !== undefined && inlineDeployActive(deploy);
    if (deploy && (deploy.subagents || inline)) {
      const state = liveState(deploy);
      const reply = childReply(live, deploy) ?? (inline && state === "wait"
        ? { id: "reply", session_id: deploy.id, session: deploy.title ?? deploy.id } : undefined);
      if (reply) replies.push(replyWaiting(detail.id, null, null, reply));
      else if (state === "run") deploying[detail.id] = deploy.id;
    }
    const auto = detail.no_deploy || deploying[detail.id] || replies.some((w) => w.project === detail.id && !w.req && !w.step)
      ? null
      : advanceAutoDeploy(live, detail.id);
    if (auto) autoDeploy[detail.id] = auto;
  }
  return { steps, detailing, clarifyingAfterGroup, clarifying, asking: askingOf(live, data.project_details), replies, deploying, autoDeploy };
}

/** 有待答提问卡的会话（只收看板上有的项目）。看板上的 N 一律用轮次的题数：别的设备看不到本机草稿。 */
function askingOf(live: LiveView, details: readonly Pick<ProjectDetail, "id">[]): Asking[] {
  const out: Asking[] = [];
  for (const agent of live.agents.values()) {
    const ask = askOf(agent);
    if (!ask || !details.some((d) => d.id === ask.project)) continue;
    out.push({ agent: agent.id, count: ask.count, title: ask.title, session: agent.title, project: ask.project, req: ask.req ?? null });
  }
  return out.sort((a, b) => (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0));
}

/** 一步（步的详情）对上的 Paseo 会话；没对上是 null。 */
export function stepLive(live: LiveView, project: string, step: Pick<StepRow, "step" | "sessions">): StepLive | null {
  if (!live.ready) return null;
  return liveOf(live, byStepLabel(live).get(stepKey(project, step.step)) ?? [], step);
}

/** 主会话停着时，原先这几种记号改叫「会话空闲」（合并失败、等你处理照旧）。 */
const IDLE_FROM: ReadonlySet<Mark> = new Set(["developing", "merging", "in-review", "paused"]);

/**
 * 「停了没合并」记下以后主会话又动过（续跑完一轮停着、pg 还没重算）：主会话本轮结束或空闲，最近动静晚过记下的停下时刻 1 秒以上
 * （stoppedAt 是 Unix 秒，会话时刻是毫秒，留 1 秒免得取整误判）。没给停下时刻、没有动静时刻的不算。
 */
function resumedSince(l: StepLive | null | undefined, stoppedAt: number | null | undefined): boolean {
  if (!l || (l.state !== "finished" && l.state !== "idle") || l.activeAt == null || stoppedAt == null) return false;
  return l.activeAt > stoppedAt * 1000 + 1000;
}

/**
 * 一步叠上它的 Paseo 会话。inboxHeld：有收件箱的事挡着它（这时「等你处理」的记号不因会话又跑起来收掉）。
 * stoppedAt：pg 给的「停了没合并」记下的停下时刻（Unix 秒）；主会话之后又动过、此刻停着的，过期的「停了没合并」改叫会话空闲（resumedSince）。
 * 已合并、已完成的照 pg（会话可能还在收尾，不再算进行中）。running 只给已开工的步（跟 pgtool stepstate.py 一个口径）：
 * 没开工的步上在跑的是单步细化（或派去开工、还没领下来的）会话，不算进行中的步，由 stepSession 另画。
 */
export function overlayStep<S extends Pick<StepRow, "state" | "no_deploy" | "no_release" | "mark" | "running" | "action">>(
  step: S,
  l: StepLive | null | undefined,
  inboxHeld = false,
  stoppedAt: number | null = null,
): S {
  if (!l || isMerged(step)) return step;
  if (l.state === null) return step.running ? { ...step, running: false } : step;
  const started = step.state === "in-progress";
  let mark = step.mark;
  if (started && l.state === "run") {
    if (mark === "paused" || mark === "session-idle" || mark === "stopped-unmerged" || (mark === "action-needed" && !inboxHeld)) mark = "developing";
  } else if (started && l.state === "wait") mark = "action-needed";
  else if (started && l.state !== "run" && IDLE_FROM.has(mark)) mark = "session-idle";
  else if (started && mark === "stopped-unmerged" && resumedSince(l, stoppedAt)) mark = "session-idle";
  // 已开工的有会话挂着就不给开工、接手；没开工的（刚派出去还没领下来、领被拒的）只在会话在跑、等回话时收掉，停着的照 pg 给，
  // 按钮点了先问去看它还是再派一个
  const busy = l.state === "run" || l.state === "wait";
  return { ...step, running: started && l.state === "run", mark, action: started || busy ? null : step.action };
}

/**
 * 主会话又跑起来时收旧待办。若在等批，仅「停了没合并」过期；停着的，「停了没合并」记下以后又动过的也过期（resumedSince）。
 * stoppedAt 是「项目/步」→ 停下时刻（Unix 秒），给没带 stopped 的需求行用。
 */
function staleFor(
  steps: LiveIndex["steps"],
  project: string | undefined,
  w: Pick<Waiting, "code" | "action"> & { step?: string | null; stopped?: { at: number } },
  stoppedAt: Readonly<Record<StepKey, number>> = {},
): boolean {
  const step = w.action?.step ?? w.step;
  const key = project && step ? stepKey(project, step) : null;
  const l = key ? steps[key] : null;
  const state = l?.state ?? null;
  if (w.code === "stopped-unmerged") return state === "run" || state === "wait" || resumedSince(l, w.stopped?.at ?? (key ? stoppedAt[key] : null));
  return state === "run" && (w.code === "reply" || w.code === "reassign");
}

/** 总览里「停了没合并」记下的停下时刻：「项目/步」→ Unix 秒。 */
function stoppedTimes(waiting: readonly Waiting[]): Record<StepKey, number> {
  const out: Record<StepKey, number> = {};
  for (const w of waiting) if (w.code === "stopped-unmerged" && w.step && w.stopped) out[stepKey(w.project, w.step)] = w.stopped.at;
  return out;
}

/** 收件箱的事挡着的步（「项目/步」）：去办、答复点名的步和它挡着的步。侧栏徽标（client/session-badge.ts）共用这一份。 */
export function inboxHeldSteps(waiting: readonly Waiting[]): Set<StepKey> {
  const out = new Set<StepKey>();
  for (const w of waiting) {
    if (!w.code.startsWith("inbox-")) continue;
    if (w.step) out.add(stepKey(w.project, w.step));
    for (const b of w.blocking_steps) out.add(stepKey(w.project, b.step));
  }
  return out;
}

/**
 * 需求行、零碎修补行不等你时的状态，跟 pg 的 work_status 同一个先后（spec/README.md「Grouping」，
 * 样例 spec/fixtures/layout/row-status.json）：可接手、可开工、在跑、会话空闲、已暂停、已细化受阻、待细化、已合并，
 * 都不是时需求写待细化（动作是细化这条需求），零碎修补没有动作。动作、底行的在跑步按短名先后取第一个。
 */
export function workStatus(
  steps: readonly Pick<StepRow, "step" | "name" | "state" | "mark" | "running" | "action">[],
  req: string | null,
): Pick<Row, "status_code" | "action" | "running_step"> {
  const sorted = [...steps].sort((a, b) => (a.step < b.step ? -1 : a.step > b.step ? 1 : 0));
  const first = (id: string) => sorted.find((s) => s.action?.id === id)?.action ?? null;
  const running = sorted.find((s) => s.running);
  const running_step = running ? { step: running.step, name: running.name } : null;
  const marks = new Set(sorted.map((s) => s.mark));
  const states = new Set(sorted.map((s) => s.state));
  const resume = first("resume");
  const start = first("start");
  const pick = (status_code: string, action: Row["action"] = null) => ({ status_code, action, running_step });
  if (resume) return pick("ready-to-resume", resume);
  if (start) return pick("ready", start);
  if (running) return pick("running");
  if (marks.has("session-idle")) return pick("session-idle");
  if (marks.has("paused")) return pick("paused");
  if (states.has("ready")) return pick("ready");
  if (states.has("needs-details")) return pick("needs-details", first("detail"));
  if (states.has("merged")) return pick("merged");
  return pick("needs-details", req ? { id: "detail", req } : null);
}

function overlayDetail(detail: ProjectDetail, index: LiveIndex, held: ReadonlySet<StepKey>, stopped: Readonly<Record<StepKey, number>>): ProjectDetail {
  const one = <S extends StepRow>(step: S): S => {
    const key = stepKey(detail.id, step.step);
    return overlayStep(step, index.steps[key], held.has(key), stopped[key] ?? null);
  };
  const out = {
    ...detail,
    requirements: detail.requirements.map((r) => ({ ...r, steps: r.steps.map(one) })),
    fixes: { ...detail.fixes, steps: detail.fixes.steps.map(one) },
    candidates: { ...detail.candidates, steps: detail.candidates.steps.map(one) },
  };
  if (!detail.graph) return out;
  // 依赖图的步跟着叠过的那一行：记号换成叠过的，有会话在跑、等回话的不再算可开工
  const rows = new Map(stepRowsOf(out).map((s) => [s.step, s]));
  const nodes = detail.graph.nodes.map((n) => {
    const row = rows.get(n.step);
    if (!row) return n;
    const startable = n.startable && row.action?.id === "start";
    return row.mark === n.mark && startable === n.startable ? n : { ...n, mark: row.mark, startable };
  });
  return { ...out, graph: { ...detail.graph, nodes } };
}

function rowSteps(row: Row, detail: ProjectDetail | undefined): StepRow[] {
  if (row.kind === "fix") return detail?.fixes.steps ?? [];
  return detail?.requirements.find((r) => r.req === row.req)?.steps ?? [];
}

/**
 * 一行叠过以后：等你的事收掉过期的（全收空了照叠过的步重算），不等你的需求行、零碎修补行照叠过的步重算状态字、动作、底行。
 * 段照 pg 给的；发布段（名下全合并、等发布，pg 写已合并或已部署）、落地段、按项目算的行和零步需求都用 pg 给的状态和动作。
 */
function liveRow(row: Row, detail: ProjectDetail | undefined, index: LiveIndex, stopped: Readonly<Record<StepKey, number>>): Row {
  if ((row.kind !== "requirement" && row.kind !== "fix") || row.stage === "release" || row.stage === "deliver") return row;
  const steps = rowSteps(row, detail);
  if (!steps.length) return row;
  const req = row.kind === "requirement" ? (row.req ?? null) : null;
  if (row.status_code === "waiting") {
    const rest = row.waiting.filter((w) => !staleFor(index.steps, row.project, w, stopped));
    if (rest.length === row.waiting.length) return row;
    if (rest.length) return { ...row, waiting: rest, status_code: "waiting", action: rest[0]!.action };
    return { ...row, waiting: [], ...workStatus(steps, req) };
  }
  return { ...row, ...workStatus(steps, req) };
}

/**
 * 细化中的需求行（agent 是在拆它的规划会话）：开发段的挪回立项段（接在段末，段内不重排），状态写「细化中」、收掉动作，
 * session_id 带上会话编号（点了进它）；零步需求的「待细化」「细化」同样换掉。等你处理的只挪段，状态字和按钮不动。
 */
function detailingRow(row: Row, agent: string | undefined): Row {
  if (!agent || row.kind !== "requirement" || (row.stage !== "promote" && row.stage !== "develop")) return row;
  if (row.status_code === "waiting") return row.stage === "promote" ? row : { ...row, stage: "promote" };
  return { ...row, stage: "promote", status_code: "detailing", action: null, session_id: agent };
}

/**
 * 澄清中的需求行（agent 是在跑的澄清会话）：收掉 pg 给的「等你澄清」；还有别的等你的事（收件箱的）照等你、按钮换成剩下的第一件，
 * 没有了写「澄清中」、收掉动作，session_id 带上会话编号。
 */
function clarifyingRow(row: Row, agent: string | undefined): Row {
  if (!agent || row.kind !== "requirement" || row.stage !== "promote") return row;
  const rest = row.waiting.filter((w) => w.code !== "clarify");
  if (rest.length === row.waiting.length && rest.length) return row;
  if (rest.length) return { ...row, waiting: rest, status_code: "waiting", action: rest[0]!.action };
  return { ...row, status_code: "clarifying", action: null, waiting: [], session_id: agent };
}

function overlayRow(row: Row, detail: ProjectDetail | undefined, index: LiveIndex, stopped: Readonly<Record<StepKey, number>>): Row {
  const out = liveRow(row, detail, index, stopped);
  if (row.kind === "deploy") return deployRow(out, index);
  if (row.stage === "deliver" || (row.kind !== "requirement" && row.kind !== "fix")) return out;
  const key = row.req === undefined ? undefined : reqKey(row.project, row.req);
  const current = key === undefined ? out : clarifyingRow(detailingRow(out, index.detailing[key]), index.clarifying[key]);
  const replies = index.replies.filter((w) => w.project === row.project && (w.step
    ? rowSteps(row, detail).some((step) => step.step === w.step)
    : row.kind === "requirement" && row.req === w.req));
  const updated = replies.length ? { ...current, waiting: mergeReplies(current.waiting, replies), status_code: "waiting", action: replies[0]!.action } : current;
  return row.req === undefined ? updated : askingRow(updated, askFor(index.asking, row.project, row.req));
}

function sameReply(a: Row["waiting"][number], b: Waiting): boolean {
  return a.code === "reply" && (a.action?.step ?? null) === b.step && (b.step !== null || (a.action?.req ?? null) === b.req);
}

function mergeReplies<W extends Row["waiting"][number]>(waiting: W[], replies: Waiting[]): (W | Waiting)[] {
  return [...replies, ...waiting.filter((w) => !replies.some((reply) => sameReply(w, reply)))];
}

function deployRow(row: Row, index: LiveIndex): Row {
  const reply = index.replies.find((w) => w.project === row.project && !w.req && !w.step);
  if (reply) return { ...row, status_code: "waiting", action: reply.action, waiting: [reply], session_id: null };
  const agent = index.deploying[row.project];
  return agent ? { ...row, status_code: "deploying", action: null, waiting: [], session_id: agent } : row;
}

function askFor(asking: readonly Asking[], project: string, req: string): Asking | undefined {
  return asking.find((a) => a.project === project && a.req === req);
}

function askAction(ask: Asking): NonNullable<Row["action"]> {
  return { id: "reply", ...(ask.req ? { req: ask.req } : {}), session_id: ask.agent, ...(ask.session ? { session: ask.session } : {}) };
}

function askOnly(ask: Asking): Ask {
  return { agent: ask.agent, count: ask.count, title: ask.title, session: ask.session };
}

/** 一件「等你回话」：规划会话停在提问卡上（回话按钮直接开那个会话）。 */
function askWaiting(ask: Asking): Waiting {
  return {
    project: ask.project,
    req: ask.req,
    step: null,
    code: "reply",
    action: askAction(ask),
    detail: null,
    questions: null,
    reasons: [],
    blocking_steps: [],
    ask: askOnly(ask),
  };
}

/**
 * 需求的规划会话停在提问卡上：叠在细化中之后（行状态落在「等你」，段照细化中挪过的），等你的事换成这件回话（同一需求 pg 给的「等你澄清」去掉），
 * 带上 ask 让行写成单行「待答 N 题 + 会话名」，会话子行不再另写一遍。
 */
function askingRow(row: Row, ask: Asking | undefined): Row {
  if (!ask || row.kind !== "requirement") return row;
  const action = askAction(ask);
  return {
    ...row,
    status_code: "waiting",
    action,
    waiting: [{ code: "reply", action }, ...row.waiting.filter((w) => w.code !== "clarify")],
    session_id: ask.agent,
    ask: askOnly(ask),
  };
}

/**
 * 待答提问卡进「待你处理」的定法（探路 12-05）：一个会话只出一件，字用「待答 N 题」（它同时有待批准也一样）；
 * 冲的需求 pg 给了「等你澄清」的，原位换成这件，总数不变；其余的排在最前。没挂需求的只进「待你处理」，不改任何行。
 */
function askingWaiting(waiting: readonly Waiting[], asking: readonly Asking[]): Waiting[] {
  const used = new Set<Asking>();
  const swapped = waiting.map((w) => {
    const ask = w.code === "clarify" && w.req ? askFor(asking, w.project, w.req) : undefined;
    if (!ask || used.has(ask)) return w;
    used.add(ask);
    return askWaiting(ask);
  });
  const fresh = asking.filter((a) => !used.has(a)).map(askWaiting);
  return [...fresh, ...swapped];
}

/** 总览里一个项目：等你的事、在跑的步按叠过的重数。pg 给的在跑步还在跑的照原先后，新跑起来的接在后面。 */
function overlayOverview(project: OverviewProject, detail: ProjectDetail | undefined, waiting: readonly Waiting[]): OverviewProject {
  if (project.error || !detail) return project;
  const steps = stepRowsOf(detail).filter((s) => s.running);
  const kept = (project.running_steps ?? []).filter((r) => steps.some((s) => s.step === r.step));
  const added = steps.filter((s) => !kept.some((r) => r.step === s.step)).map((s): StepRef => ({ step: s.step, name: s.name, req: s.req }));
  const running_steps = [...kept, ...added];
  return {
    ...project,
    running_steps,
    running_count: running_steps.length,
    waiting_count: waiting.filter((w) => w.project === project.id).length,
  };
}

/**
 * 整份看板叠上实时会话：各项目名下的步换成叠过的；主会话在跑的步，冲它的「等你回话」「等你重派」从总览和行上收掉、重数等你的事；
 * 分会话归类的需求已有澄清会话时，总览收起那条「等你澄清」，需求行仍可点进该会话；澄清会话在跑（没停在提问卡、待批准上）时，
 * 总览和需求行都收起「等你澄清」（clarifyingRow），停下、等回话时照 pg 回来。
 * 需求行照叠过的步重算，细化中的挪回立项段；停在提问卡上的规划会话加一件「等你回话」（askingWaiting）、冲的需求行改等你（askingRow）；
 * 总览的在跑步、在跑数按叠过的重数。自动推进接管部署的项目，「等你部署」不进待你处理（部署行照留，按钮弱化见 parts.tsx ActionButton）。
 * index 是空的时原样返回。
 */
export function overlayLayers(data: Layers, index: LiveIndex): Layers {
  const keys = Object.keys(index.steps);
  const deploys = Object.keys(index.deploying);
  const quiet = !Object.keys(index.detailing).length && !Object.keys(index.clarifyingAfterGroup).length
    && !Object.keys(index.clarifying).length && !index.asking.length
    && !index.replies.length && !deploys.length && !Object.keys(index.autoDeploy).length;
  if (!keys.length && quiet) return data;
  const held = inboxHeldSteps(data.overview.waiting);
  const stopped = stoppedTimes(data.overview.waiting);
  const details = data.project_details.map((d) => overlayDetail(d, index, held, stopped));
  const detailOf = (id: string) => details.find((d) => d.id === id);
  const existing = data.overview.waiting.filter((w) =>
    !staleFor(index.steps, w.project, w, stopped)
    && !(w.code === "clarify" && w.req && (index.clarifyingAfterGroup[reqKey(w.project, w.req)] || index.clarifying[reqKey(w.project, w.req)]))
    && !(index.deploying[w.project] && (w.code === "deploy" || (!w.req && !w.step && w.code === "reply")))
    && !(w.code === "deploy" && Boolean(index.autoDeploy[w.project]))
    && !index.replies.some((reply) => reply.project === w.project && (sameReply(w, reply) || (!reply.req && !reply.step && w.code === "deploy"))));
  const waiting = askingWaiting([...index.replies, ...existing], index.asking);
  const rows = data.rows.map((row) => overlayRow(row, detailOf(row.project), index, stopped));
  for (const project of new Set([...deploys, ...index.replies.filter((w) => !w.req && !w.step).map((w) => w.project)])) {
    if (!rows.some((r) => r.project === project && r.kind === "deploy")) {
      rows.push(deployRow({ project, kind: "deploy", stage: "deploy", status_code: "deploying", action: null, waiting: [] }, index));
    }
  }
  const project = (p: OverviewProject) => {
    const out = overlayOverview(p, detailOf(p.id), waiting);
    return index.deploying[p.id] && !out.error ? { ...out, deploying: true } : out;
  };
  return {
    ...data,
    rows,
    overview: {
      ...data.overview,
      waiting,
      waiting_count: waiting.length,
      projects: data.overview.projects.map(project),
      other_projects: data.overview.other_projects.map(project),
    },
    project_details: details,
  };
}

/** 需求行底行的一步（没有步在跑时才看）：finished 是本轮结束、你还没看（成功色点），idle 是会话空闲（灰点）。 */
export interface QuietStep {
  step: string;
  name: string;
  kind: "finished" | "idle";
}

/**
 * 需求行没有步在跑时底行写哪一步：已开工的步里第一条本轮结束的，没有再第一条会话空闲的（Paseo 主会话空闲、出错，或没对上 Paseo 主会话、
 * pg 记号是会话空闲的，比如终端里停着）；都没有是 null。steps 是叠过的步。
 */
export function quietStep(live: LiveView, project: string, steps: readonly StepRow[]): QuietStep | null {
  let idle: QuietStep | null = null;
  for (const step of steps) {
    if (step.state !== "in-progress" || step.running) continue;
    const state = stepLive(live, project, step)?.state ?? null;
    if (state === "finished") return { step: step.step, name: step.name, kind: "finished" };
    if (!idle && (state === "idle" || state === "error" || (state === null && step.mark === "session-idle")))
      idle = { step: step.step, name: step.name, kind: "idle" };
  }
  return idle;
}

/**
 * 没开工的步挂着的会话（单步细化，或派去开工、还没领下来的）：不算进行中的步（overlayStep），由项目栏子行、步骤列表、
 * 步骤详情各自画。detail 是细化会话（pg.kind detail，写「细化中」），ask 是停在提问卡上的题数（看板上的 N 照轮次）。
 */
export interface StepSession {
  step: string;
  name: string;
  state: LiveState;
  agent: string;
  title: string | null;
  detail: boolean;
  ask: number | null;
}

/** 一步没开工、命中没归档的 Paseo 主会话时，那个会话此刻怎样；已开工、已合并、已完成或没命中是 null。 */
export function stepSession(
  live: LiveView,
  project: string,
  step: Pick<StepRow, "step" | "name" | "state" | "sessions" | "no_deploy" | "no_release">,
): StepSession | null {
  if (step.state === "in-progress" || isMerged(step)) return null;
  const main = stepLinked(live, project, step).agents[0];
  if (!main) return null;
  return {
    step: step.step,
    name: step.name,
    state: liveState(main),
    agent: main.id,
    title: main.title,
    detail: main.labels["pg.kind"] === "detail",
    ask: askOf(main)?.count ?? null,
  };
}

/** 项目栏一行名下没开工的步上要画子行的会话：在跑、等你（等批准或停在提问卡上）、本轮结束的，按步的先后；空闲、出错的不画（进步骤看）。 */
export function stepSessions(live: LiveView, project: string, steps: readonly StepRow[]): StepSession[] {
  return steps.flatMap((step) => {
    const s = stepSession(live, project, step);
    return s && (s.state === "run" || s.state === "wait" || s.state === "finished" || s.ask !== null) ? [s] : [];
  });
}

/** 依赖图上没开工的步挂着的会话：在跑，或者在等你（等批准、停在提问卡上）；detail 是细化会话。 */
export interface GraphSession {
  state: "run" | "wait";
  detail: boolean;
}

/** 依赖图要画的、没开工的步上在跑和等你的会话，按步的短名收（本轮结束、空闲、出错的不收）。给普通对象，不给 Map：useLive 按 JSON 比。 */
export function graphStepSessions(live: LiveView, project: string, steps: readonly StepRow[]): Record<string, GraphSession> {
  const out: Record<string, GraphSession> = {};
  for (const step of steps) {
    const s = stepSession(live, project, step);
    if (!s) continue;
    if (s.ask !== null || s.state === "wait") out[step.step] = { state: "wait", detail: s.detail };
    else if (s.state === "run") out[step.step] = { state: "run", detail: s.detail };
  }
  return out;
}

/**
 * 时间轴各段有没有会话真在跑（liveState 是 run，不含空闲、本轮结束、等回话，停在提问卡上的也不算）：「立项」「开发」看段里需求的规划会话
 * （澄清、细化）、名下在跑的步（叠过实时会话的）和名下没开工的步上在跑的单步细化会话，「部署」看项目在部署、部署会话在跑
 * （命令行在部署也算，照 DeployingRow）。
 */
export function stagesWorking(
  live: LiveView,
  project: string,
  byStage: Readonly<Record<RowStage, StageRows>>,
  detail: ProjectDetail | undefined,
): Partial<Record<TimelineStage, boolean>> {
  const rowWorking = (row: Row) => {
    const steps = rowSteps(row, detail);
    if (steps.some((s) => s.running && !isMerged(s))) return true;
    // 单步细化：名下没开工的步上有会话在跑
    if (stepSessions(live, project, steps).some((s) => s.state === "run" && s.ask === null)) return true;
    const req = row.kind === "requirement" ? detail?.requirements.find((r) => r.req === row.req) : undefined;
    const main = req ? planAgent(live, project, req) : null;
    return !!main && liveState(main) === "run" && !askOf(main);
  };
  return {
    promote: byStage.promote.rows.some(rowWorking),
    develop: byStage.develop.rows.some(rowWorking),
    deploy:
      byStage.deploy.head?.status_code === "deploying" && lookOf(deployLinked(live, project, detail?.deploy_sessions ?? []), true).spin,
  };
}

/** 步的详情叠过以后：多一项 live，是主会话此刻判成的（没对上 Paseo 主会话是 null，照 pg 的 session）。 */
export type StepView = StepData & { live: LiveState | null };

/**
 * 步的详情叠上它的 Paseo 会话：规则同 overlayStep；主会话在跑时冲它的「等你回话」「等你重派」收掉，
 * 停着的收掉记下以后又动过的「停了没合并」。
 */
export function overlayStepData(step: StepData, l: StepLive | null | undefined): StepView {
  const held = step.waiting.some((w) => w.code.startsWith("inbox-")) || step.inbox_prerequisites.length > 0;
  const stoppedAt = step.waiting.find((w) => w.code === "stopped-unmerged")?.stopped?.at ?? null;
  const out = overlayStep(step, l, held, stoppedAt);
  const live = out === step ? null : (l?.state ?? null);
  if (live && resumedSince(l, stoppedAt)) return { ...out, live, waiting: out.waiting.filter((w) => w.code !== "stopped-unmerged") };
  if (!l || (live !== "run" && live !== "wait")) return { ...out, live };
  const steps = { [stepKey(step.project.id, step.step)]: l };
  const waiting = out.waiting.filter((w) => !staleFor(steps, step.project.id, w));
  const replies = live === "wait" && l.reply ? [replyWaiting(step.project.id, step.req, step.step, l.reply)] : [];
  return { ...out, live, waiting: mergeReplies(waiting, replies) };
}
