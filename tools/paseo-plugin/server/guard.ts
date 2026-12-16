// 起会话前后的判断：这件事现在还该不该派、有没有会话占着、模型名对不对、读回来对不对、开场白怎么写。
// 不碰 Paseo 和 pg，只收数据，测试直接调（tests/guard.test.ts）；所以这里只许 import type、shared/problem、
// shared/board 的纯函数和词表。
// 拒绝的原因是代号加参数（shared/problem.ts），界面按词典 problem 出字；会话名和开场白按项目语言（项目托管配置的 language）。
import type { Action, AutoDeployTiming, Blocker, ClarifyMode, DispatchKind, DispatchSubject, Idea, InboxItem, Layers, ModelPick, PlanMode, SessionActivity, SessionReservation, StepRef, StepRow, Waiting } from "../shared/board";
import { advanceInProgress, autoAllowed, byRecord, clarificationHolder, discussedInbox, discussionOpen, EXTRA_MAX, groupIdeas, isStepKind, labeledReservation, plannerMode, promotingCandidates, reservationConflict, sessionActive, sessionConflict, sessionWaiting, stepRowsOf } from "../shared/board";
import type { Offered } from "../shared/models";
import { type Problem, problem } from "../shared/problem";
import { titleFor } from "../shared/i18n/session-titles";
import { pendingQuestionFrom } from "../shared/questions";
import { type ProjectLang, projectLang } from "./i18n/lang";
import { SESSION_WORDS, type SessionWords } from "./i18n/session";
import type { ReadFirst } from "./projects";

export interface DispatchInput extends DispatchSubject {
  /** 确认框里写的补充要求原文（没写是空的）。 */
  extra?: string | null;
  mode?: PlanMode;
  autoDeploy?: boolean;
  autoDeployTiming?: AutoDeployTiming;
  /** 讨论：从答复、办完、修改弹窗切过来时带的未提交草稿。 */
  draft?: string | null;
}

/** 补充要求超过 EXTRA_MAX 个字不派（确认框已经截住，这里防别的调用方）；没超是 null。 */
export function extraProblem(extra: string | null | undefined): Problem | null {
  return extra && extra.length > EXTRA_MAX ? problem("extra-too-long", { max: EXTRA_MAX }) : null;
}

/** 讨论的那件事（刚取的数据里的）：待处理的（等你答复、等你去办）或待消化的，版本是派时看到的，会话照 pg inbox show 再核。 */
export interface DiscussItem {
  id: string;
  kind: "ask" | "todo";
  state: "pending" | "resolved";
  rev: string;
  /** 从弹窗带来的草稿（去掉首尾空白后为空是 null）。 */
  draft: string | null;
}

export interface Branch {
  repo: string;
  branch: string;
}

/** 按钮要派的那件事，从刚取的四层数据里认出来。 */
export interface Target {
  /** 项目在看板上的名字，会话名、开场白用。 */
  projectName: string;
  /** 项目语言（托管配置的 language，读不到当 zh）：会话名、开场白照它。 */
  lang: ProjectLang;
  /** 会话名，照技能 projectgarden-rules「会话命名」。 */
  title: string;
  plan?: { mode: PlanMode; timing: AutoDeployTiming | null };
  clarifyMode?: ClarifyMode;
  req: string | null;
  reqTitle: string | null;
  step: string | null;
  stepName: string | null;
  /** 重派、接手：还没合的分支（pg 给的这一步的动作里列的；没给是空的，会话照 pg step show 取）。 */
  branches: Branch[];
  /** 重派：出错时记下的原文；处理同步冲突：pg 记的同步报错。 */
  error: string | null;
  /** 接手：暂停时写的原因（本机的暂停记录），没有是 null。 */
  paused: string | null;
  /**
   * 接手的现场（pg 给的 resume_kind）：paused 是主动暂停、让出了位子；orphan 是原来的会话已经结束（归档或退出），
   * 分支和工作副本还在。别的、pg 没给是 null（开场白按 paused 写）。
   */
  resumeKind: NonNullable<Action["resume_kind"]> | null;
  /** 处理同步冲突：冲突文件（计划仓里的相对路径）。 */
  files: string[];
  /**
   * 开工、接手、重派：这一步或它的需求关联的待消化事项，开场白带上原话。
   * 消化：项目全部待消化的事（开场白只用件数）。别的是空的。
   */
  resolved: InboxItem[];
  /** 本机生效的时区（开场白里写处理时刻用）；四层数据没给是 null，按进程的时区。 */
  zone: string | null;
  /**
   * 立项：刚取的数据里要立的这几条想法，按记录先后（开场白引原话、标签 pg.idea 照它）；归类立项：此刻想法区的空闲想法，
   * 照看板上的先后（开场白逐条列出）。别的是空的。
   */
  ideas: Idea[];
  /** 立项：刚取的数据里的这条候选（短名、名字）；别的是 null。 */
  candidate: StepRef | null;
  /** 分流：这次要过的候选（待分流几条、要重过的待决策几条、跳过的正在立项的待决策名字）；别的是 null。 */
  triage: TriageScope | null;
  /**
   * 勾了自动（不追问，照 dev-workflow「Auto promotion」自己定）：dialog 是项目负责人在确认框勾的，group 是勾了自动的
   * 归类会话用 pg_dispatch 开的自动澄清（server/dispatch.ts 换上）；没勾是 null。
   */
  auto: "dialog" | "group" | null;
  /** 讨论：要讨论的那件事；别的是 null。 */
  inbox: DiscussItem | null;
  /** 消化：正被单独讨论、这次跳过的待消化事项短名，照看板上的先后；别的是空的。 */
  discussing: string[];
  /** 发布：项目的发布方式（每个要发布的仓库都配了自动才是 auto，开场白照它指到技能的哪一节）；别的是 null。 */
  release: "auto" | "manual" | null;
}

/** 分流会话这次过哪些：待分流全过，待决策跳过正在立项的。 */
export interface TriageScope {
  pending: number;
  decision: number;
  /** 正在立项、这次不动的待决策候选名字，照看板上的先后。 */
  skipped: string[];
}

export function isProblem(value: Target | Problem): value is Problem {
  return "code" in value;
}

/** 项目待消化的事里按短名取全文，照 ids 的先后（pg 给的，最近处理的在前）。 */
function resolvedOf(data: Layers, project: string, ids: readonly string[]): InboxItem[] {
  const items = data.project_details.find((p) => p.id === project)?.resolved.items ?? [];
  return ids.flatMap((id) => items.filter((item) => item.id === id));
}

function reqTitleOf(data: Layers, project: string, req: string | null): string | null {
  if (!req) return null;
  const detail = data.project_details.find((p) => p.id === project);
  return detail?.requirements.find((r) => r.req === req)?.title ?? req;
}

/** 等一串步：只点第 1 步的名，几步时带一共几步（code 是一步的代号，几步的加 -more）。 */
function waitingOn(code: string, refs: readonly StepRef[]): Problem | null {
  const first = refs[0];
  if (!first) return null;
  return refs.length > 1 ? problem(`${code}-more`, { name: first.name, count: refs.length }) : problem(code, { name: first.name });
}

/** pg 给的领不了的原因（StepRow.blocked）换成代号；认不得的代号原样放进 reason。 */
export function blockedProblem(blocked: Blocker): Problem {
  const name = blocked.name ?? blocked.step ?? "";
  switch (blocked.code) {
    case "after":
    case "overlap":
    case "unscoped":
      return problem(`blocked-${blocked.code}`, { name });
    case "full":
      return problem("blocked-full", { used: blocked.used ?? 0, limit: blocked.limit ?? 0 });
    case "bad-scope":
      return problem("blocked-bad-scope");
    default:
      return problem("blocked", { reason: blocked.code });
  }
}

/** 事项的头一行（提问卡用卡的标题）：会话名里的摘要。 */
function summaryOf(text: string | null, card: { title: string } | null): string {
  return card?.title ?? (text ?? "").trim().split("\n")[0] ?? "";
}

/** 讨论的那件事此刻在哪：待消化的、不挡步的待处理、挡步的待处理（总览等你的事），都没有是 null。 */
function inboxItemOf(data: Layers, project: string, slug: string | null | undefined): { item: Omit<DiscussItem, "draft">; summary: string } | null {
  if (!slug) return null;
  const detail = data.project_details.find((p) => p.id === project);
  const resolved = detail?.resolved.items.find((i) => i.id === slug);
  const pending = resolved ? undefined : detail?.nonurgent.items.find((i) => i.id === slug);
  const listed = resolved ?? pending;
  if (listed) {
    const state = resolved ? "resolved" : "pending";
    return { item: { id: slug, kind: listed.kind, state, rev: listed.rev }, summary: summaryOf(listed.prompt, listed.questions) };
  }
  const waiting = data.overview.waiting.find((w) => w.project === project && w.action?.inbox === slug
    && (w.action.id === "inbox-respond" || w.action.id === "inbox-done"));
  const action = waiting?.action;
  if (!waiting || !action?.rev) return null;
  const kind = action.id === "inbox-respond" ? "ask" : "todo";
  return { item: { id: slug, kind, state: "pending", rev: action.rev }, summary: summaryOf(waiting.detail, waiting.questions) };
}

/** 认不出来（这件事已经办了、换了状态）就返回原因（代号加参数），给界面按词典出字。 */
export function findTarget(data: Layers, input: DispatchInput, held: readonly SessionReservation[] = []): Target | Problem {
  const { kind, project } = input;
  if (input.auto && !autoAllowed(kind)) return problem("auto-not-available");
  const named = data.projects.find((p) => p.id === project);
  if (!named) return problem("project-missing", { project });
  if (named.zero_commit && isStepKind(kind)) return problem("zero_commit");
  const name = named.name;
  const lang = projectLang(named.language);
  const base = {
    projectName: name,
    lang,
    req: null,
    reqTitle: null,
    step: null,
    stepName: null,
    branches: [],
    error: null,
    paused: null,
    resumeKind: null,
    files: [],
    resolved: [],
    zone: data.timezone?.effective ?? null,
    ideas: [],
    candidate: null,
    triage: null,
    auto: input.auto ? ("dialog" as const) : null,
    inbox: null,
    discussing: [],
    release: null,
  };
  const auto = Boolean(input.auto);
  const waiting = data.overview.waiting.filter((w) => w.project === project);

  if (kind === "initial-commit") {
    if (!named.zero_commit || named.error) return problem("initial-commit-not-needed");
    return { ...base, title: titleFor(lang, name, kind) };
  }

  if (kind === "plan") {
    const { mode, autoDeploy } = input;
    if (!mode) return problem("plan-mode-required");
    if (autoDeploy && data.project_details.find((p) => p.id === project)?.deploy_auto !== true) {
      return problem("autodeploy-not-available");
    }
    const timing = autoDeploy ? input.autoDeployTiming ?? "end" : null;
    return { ...base, title: titleFor(lang, name, { mode }), plan: { mode, timing } };
  }

  if (kind === "start" || kind === "resume" || kind === "reassign" || (kind === "detail" && input.step)) {
    const detail = data.project_details.find((p) => p.id === project);
    const step = stepRowsOf(detail).find((s) => s.step === input.step);
    if (!step) return problem("step-missing");
    const target: Target = {
      ...base,
      title: titleFor(lang, name, kind === "detail" ? kind : { step: step.name }),
      req: step.req,
      reqTitle: reqTitleOf(data, project, step.req),
      step: step.step,
      stepName: step.name,
      // 细化时，规划会话自行读取并消化这些事项。
      resolved: kind === "detail" ? [] : resolvedOf(data, project, step.resolved),
    };
    if (kind !== "reassign") {
      // 开工、接手、细化能不能派只认 pg 给这一步的动作（它照同一份事实算，看板按钮也是它）；不是这一种，再挑一条原因给人看
      const action = step.action;
      if (action?.id !== kind) return refused(kind, step, detail?.requirements.find((r) => r.req === step.req)?.state, waiting);
      if (kind !== "resume") return target;
      return { ...target, branches: action.branches ?? [], paused: step.paused_reason, resumeKind: action.resume_kind ?? null };
    }
    const ask = waiting.find((w) => w.action?.id === "reassign" && w.action.step === step.step);
    if (!ask) return problem("reassign-not-needed");
    return {
      ...target,
      branches: ask.action?.branches ?? [],
      error: ask.detail && ask.detail !== step.name ? ask.detail : null,
    };
  }

  const target = { ...base, title: titleFor(lang, name, kind, null, auto) };
  if (kind === "clarify") {
    const ask = waiting.find((w) => w.action?.id === "clarify" && w.action.req === input.req);
    if (!ask || !input.req) return problem("clarify-not-needed");
    const reqTitle = reqTitleOf(data, project, input.req);
    return { ...target, title: titleFor(lang, name, kind, reqTitle, auto), req: input.req, reqTitle };
  }

  if (kind === "detail") {
    const row = data.rows.find((r) => r.project === project && r.kind === "requirement" && r.req === input.req);
    if (!input.req || row?.action?.id !== "detail" || row.action.req !== input.req) return problem("detail-not-needed");
    return { ...target, req: input.req, reqTitle: reqTitleOf(data, project, input.req) };
  }

  if (kind === "digest") {
    // 待消化事项已处理或撤回时，不派会话；正被单独讨论的跳过，全在讨论也不派
    const items = data.project_details.find((p) => p.id === project)?.resolved.items ?? [];
    if (!items.length) return problem("digest-nothing");
    const discussing = discussedInbox(held, project);
    const free = items.filter((item) => !discussing.has(item.id));
    if (!free.length) return problem("digest-all-discussing");
    return { ...target, resolved: free, discussing: items.filter((item) => discussing.has(item.id)).map((item) => item.id) };
  }

  if (kind === "discuss") {
    const found = inboxItemOf(data, project, input.inbox);
    if (!found) return problem("inbox-gone");
    // 批量消化在做时，待消化的事交给它，不另开讨论；待处理的不受它管
    if (found.item.state === "resolved" && held.some((r) => r.kind === "digest" && r.project === project)) return problem("digest-running");
    const draft = input.draft?.trim() || null;
    return { ...target, title: titleFor(lang, name, kind, found.summary), inbox: { ...found.item, draft } };
  }

  if (kind === "sync") {
    const sync = named.plan_sync;
    if (!sync?.conflict) return problem("sync-no-conflict");
    return { ...target, files: sync.conflict_files, error: sync.last_error };
  }

  if (kind === "promote" && input.candidate) {
    // 点之前这条候选已经删了、转走了、立项了（分流会话、别处、命令行）：不派
    const step = data.project_details.find((p) => p.id === project)?.candidates.steps.find((s) => s.step === input.candidate);
    if (!step) return problem("candidate-gone");
    return { ...target, candidate: { step: step.step, name: step.name, req: null } };
  }

  if (kind === "promote") {
    // 点之前这几条想法里有一条已经删了、立项了（别处、命令行）：不派
    const items = data.project_details.find((p) => p.id === project)?.ideas.items ?? [];
    const wanted = [...new Set(input.ideas ?? [])];
    const ideas = items.filter((i) => wanted.includes(i.id));
    if (!wanted.length || ideas.length !== wanted.length) return problem("idea-gone");
    const ordered = byRecord(ideas);
    return { ...target, title: titleFor(lang, name, kind, ordered[0]?.text, auto), ideas: ordered };
  }

  if (kind === "group") {
    const items = data.project_details.find((p) => p.id === project)?.ideas.items ?? [];
    const ideas = groupIdeas(items, project, held);
    // 勾了自动的每条需求各开一个会话（只有一组时自己接着定），占位照「每条需求一个会话」认
    const clarifyMode = auto ? "per-requirement" : (input.clarifyMode ?? "shared");
    return typeof ideas === "string" ? problem(ideas) : { ...target, ideas, clarifyMode };
  }

  if (kind === "triage") {
    // 候选页的「分流」「重新分流」：过待分流，重过待决策里没在立项的；两样都没有（刚被分流会话过完、全在立项）就不派
    const groups = data.project_details.find((p) => p.id === project)?.candidate_triage;
    const promoting = promotingCandidates(held, project);
    const decision = groups?.needs_decision ?? [];
    const pending = groups?.needs_triage.length ?? 0;
    const free = decision.filter((row) => !promoting.has(row.step)).length;
    if (!pending && !free) return problem("triage-nothing");
    const skipped = decision.filter((row) => promoting.has(row.step)).map((row) => row.name);
    return { ...target, triage: { pending, decision: free, skipped } };
  }

  // 配测试健康按项目：按钮只在没开的项目上出（pg project-data 的 test_health），四层数据里没有这一项，这里不再认一遍；
  // 复盘随时能派（你点了就办），没有前提可认；配发布方式是项目数据页发布记录处的常驻入口，开没开发布都能派
  if (kind === "health" || kind === "review" || kind === "configure-release") return target;

  // 发布按项目：开了发布、待发布清单有步才派；它不进「等你处理」，没有等待行可认
  if (kind === "release") {
    const detail = data.project_details.find((p) => p.id === project);
    if (!detail || detail.no_release || detail.release_list.total <= 0) return problem("release-not-needed");
    return { ...target, release: detail.release_auto ? "auto" : "manual" };
  }

  // 部署、配置按项目：总览的等你的事里有，或者项目那层最上面那行有
  const has =
    waiting.some((w) => w.action?.id === kind) ||
    data.rows.some((r) => r.project === project && r.kind === kind && r.action?.id === kind);
  if (!has) return problem(kind === "deploy" ? "deploy-not-needed" : "deploy-configured");
  return target;
}

/**
 * pg 没给这一步所派的那种动作（开工、接手、细化）：挑一条原因给人看，不再自己判能不能派。
 * 接手时有等你重派的先说它（出错没人管的走重派）；有会话在跑、会话空闲着的说会话还在（去看它，不另派一个）；
 * 再按状态、没合的前置步（带一共几步）、pg 给的 blocked 说；都说不上的按「不是那个状态了」说。
 */
function refused(kind: "start" | "resume" | "detail", step: StepRow, reqState: string | undefined, waiting: Waiting[]): Problem {
  if (kind === "resume" && waiting.some((w) => w.action?.id === "reassign" && w.action.step === step.step))
    return problem("step-needs-reassign");
  if (step.running || step.mark === "session-idle") return problem("step-session-alive");
  const blocked = (fallback: string) => (step.blocked ? blockedProblem(step.blocked) : problem(fallback));
  if (kind === "start") {
    if (step.state !== "ready") return problem("step-not-ready");
    return waitingOn("blocked-after", step.waiting_after) ?? blocked("step-not-ready");
  }
  if (kind === "resume") {
    if (step.state !== "in-progress" || step.mark !== "paused") return problem("step-not-paused");
    return waitingOn("blocked-after", step.waiting_after) ?? blocked("step-not-paused");
  }
  if (step.state !== "needs-details") return problem("step-not-needs-details");
  if (reqState === "to-clarify") return problem("req-not-clear");
  // 有步负责细化它，或前置步没合：等它们合进主干，还缺细节时按钮再出来
  return (
    waitingOn("detail-owned", step.detailed_by) ??
    waitingOn("detail-waiting-after", step.waiting_after) ??
    blocked("step-not-needs-details")
  );
}

// ---------- 有没有会话占着 ----------

export interface AgentLike extends SessionActivity {
  title: string | null;
  workspaceId?: string | null;
}

/** 停在提问卡上等回话（元数据 pg.ask，shared/questions.ts）、没关没归档的会话：跟在跑的一样占着（客户端 client/live.ts isDoing 同口径）。 */
function asking(agent: AgentLike): boolean {
  return agent.status !== "closed" && !agent.archivedAt && pendingQuestionFrom(agent.metadata) !== null;
}

/** 在做：在跑、等批准，或停在提问卡上等回话。 */
function busy(agent: AgentLike): boolean {
  return sessionActive(agent) || sessionWaiting(agent) || asking(agent);
}

/** 查互斥会话。澄清会话空闲仍占用，同一件事的讨论会话没归档、没关闭也占着，其余看正在做（含停在提问卡上）或在跑的后台任务。 */
export function occupant(agents: readonly AgentLike[], reservation: SessionReservation, groupId?: string): Problem | undefined {
  for (const agent of agents) {
    const code = sessionConflict(reservation, agent);
    if (!code || (reservation.kind === "clarify" && code === "planning-session-running")) continue;
    if (code === "planning-session-running" && discussionOpen(agent)) return problem(code, { title: agent.title ?? agent.id });
    if (asking(agent) || (plannerMode(agent.labels) === "advance" ? advanceInProgress(agent, agents) : sessionActive(agent) || sessionWaiting(agent))) {
      return problem(code, { title: agent.title ?? agent.id });
    }
  }
  const holder = clarificationHolder(groupId ? agents.filter((agent) => agent.id !== groupId) : agents, reservation);
  if (holder) return problem("planning-session-running", { title: holder.title ?? holder.id });
}

/** 归类立项要避开的运行中会话，和 occupant 对「在做」的判法一致。 */
export function activePromotions(agents: readonly AgentLike[]): SessionReservation[] {
  return agents.flatMap((agent) => {
    if (agent.labels["pg.kind"] !== "promote" || !busy(agent)) return [];
    const reservation = labeledReservation(agent.labels);
    return reservation ? [reservation] : [];
  });
}

/**
 * 消化和讨论要互相避开的会话：没归档、没关闭的讨论会话占着它那件事（消化跳过），在做的消化会话占着待消化的事（不另开讨论）。
 * 在做的判法跟 occupant 一致。
 */
export function inboxSessions(agents: readonly AgentLike[]): SessionReservation[] {
  return agents.flatMap((agent) => {
    const kind = agent.labels["pg.kind"];
    const holds = kind === "discuss" ? discussionOpen(agent) : kind === "digest" && busy(agent);
    const reservation = holds ? labeledReservation(agent.labels) : null;
    return reservation ? [reservation] : [];
  });
}

/** 防连点：同一件事正在派（建工作区、建会话、读回来那几秒）时，第二下直接拒。 */
export function makeLocks() {
  const held = new Map<SessionReservation, { title?: string; seenTitles?: Set<string> }>();
  return {
    take(reservation: SessionReservation, distinctTitle = false): boolean {
      for (const other of held.keys()) if (reservationConflict(reservation, other)) return false;
      const seenTitles = distinctTitle
        ? new Set([...held.values()].flatMap(({ title }) => title ? [title] : []))
        : undefined;
      held.set(reservation, { seenTitles });
      return true;
    },
    title(reservation: SessionReservation, base: string, agents: readonly AgentLike[]): string {
      const entry = held.get(reservation);
      if (!entry?.seenTitles) return entry?.title ?? base;
      const used = entry.seenTitles;
      for (const agent of agents) {
        if (agent.title && !agent.archivedAt && agent.status !== "closed") used.add(agent.title);
      }
      let title = base;
      for (let i = 2; used.has(title); i++) title = `${base} · ${i}`;
      entry.title = title;
      entry.seenTitles = undefined;
      // 其他派发读到的快照可能还没有这次新建的会话。
      for (const other of held.values()) other.seenTitles?.add(title);
      return title;
    },
    drop(reservation: SessionReservation): void {
      held.delete(reservation);
    },
    inFlight(): SessionReservation[] {
      return [...held.keys()];
    },
  };
}

// ---------- 模型名 ----------

export interface OfferedModel {
  id: string;
  thinkingOptions?: { id: string }[] | null;
}

/** 起之前对一遍 Paseo 给的清单：创建时不校验，写错的名字也建得出来。 */
export function checkOffered(
  provider: string,
  full: string,
  effort: string | null,
  offered: OfferedModel[],
): Problem | null {
  const model = offered.find((m) => m.id === full);
  if (!model) return problem("model-missing", { provider, model: full });
  const options = (model.thinkingOptions ?? []).map((o) => o.id);
  if (effort && options.length && !options.includes(effort))
    return problem("effort-missing", { model: full, effort, efforts: options.join(", ") });
  return null;
}

export interface CreateConfig {
  provider: string;
  modeId?: string;
  thinkingOptionId?: string;
}

/**
 * 起会话用的设置：哪一家、哪个模型、哪一档、哪个权限模式，全照 Paseo 给的定，不认家名。
 * group 是 Paseo 快照里的这一家（调用的一方已经用 providerProblem 拦掉没有、用不了的），
 * models 是刚向 Paseo 要的这一家的模型清单，mode 是照刚要的模式清单认出来的派出去用的模式（dispatchMode）；
 * mode 是 null（Paseo 一个模式都没给）就不传，读回时也不比。
 */
export function createConfig(
  group: Offered | undefined,
  pick: ModelPick,
  models: OfferedModel[],
  mode: string | null,
): { config: CreateConfig; expected: Expected } | Problem {
  if (!group || group.error || group.pending) return problem("provider-unavailable", { provider: pick.provider });
  const effort = pick.effort ?? null;
  const bad = checkOffered(group.label, pick.model, effort, models);
  if (bad) return bad;
  return {
    config: {
      provider: `${pick.provider}/${pick.model}`,
      ...(mode ? { modeId: mode } : {}),
      ...(effort ? { thinkingOptionId: effort } : {}),
    },
    expected: { model: pick.model, effort, mode },
  };
}

// ---------- 读回来核对 ----------

export interface Expected {
  model: string;
  effort: string | null;
  /** 派出去用的权限模式；Paseo 没给模式就是 null，不比。 */
  mode: string | null;
}

export interface ReadBack {
  model: string | null;
  thinkingOptionId?: string | null;
  currentModeId: string | null;
}

/** 一样设了、读回来不一样：读回来是空的另一个代号。 */
function differs(field: "model" | "effort" | "mode", expected: string, got: string | null | undefined): Problem {
  return got ? problem(`readback-${field}`, { expected, got }) : problem(`readback-${field}-empty`, { expected });
}

/** 对不上的每样一条给界面看（模型、思考强度、权限模式）；都对上返回 null。 */
export function compareReadBack(expected: Expected, got: ReadBack): Problem[] | null {
  const diffs: Problem[] = [];
  if (got.model !== expected.model) diffs.push(differs("model", expected.model, got.model));
  if (expected.effort && (got.thinkingOptionId ?? null) !== expected.effort) diffs.push(differs("effort", expected.effort, got.thinkingOptionId));
  if (expected.mode && got.currentModeId !== expected.mode) diffs.push(differs("mode", expected.mode, got.currentModeId));
  return diffs.length ? diffs : null;
}

// ---------- 开场白 ----------

/** 做一步、接手一步的会话起在 Paseo 开的工作副本里（server/worktree.ts）。 */
export interface StepWorktree {
  directory: string;
  repo: string;
  branch: string;
  /** 这个仓库就是项目根（不是项目根下面的子仓库）。 */
  atRoot: boolean;
  /** 副本是 Paseo 这一趟开的，pg land 合完留着；绑过去的别处的副本（比如 pg 目录下的）合完由 pg 删。 */
  kept: boolean;
  /** 这一步别的仓库的分支：pg take 照旧开在 pg 的目录下，接手的各跑一次 pg start。 */
  others: Branch[];
}

/**
 * 会话起在哪。root 是项目根的绝对路径：工作副本开在项目根下面的子仓库上时，项目根的规矩要写出路径读。
 * plan 是托管计划仓目录。
 */
export interface Place {
  root: string;
  worktree?: StepWorktree;
  plan: string;
  readFirst?: ReadFirst;
}

/**
 * 读哪份规矩。工作副本开在项目根这个仓库上：副本里就有同一份 CLAUDE.md，CLAUDE.local.md 照 .worktreeinclude
 * 拷了进来，读副本里的（读共用检出在工作区外面，Claude 每次都要批权限）。开在子仓库上：项目根的规矩不在副本里，写出路径。
 */
function readRules(w: SessionWords, place: Place): string {
  const tree = place.worktree;
  if (!tree) return w.rules.root;
  if (tree.atRoot) return w.rules.worktree;
  return w.rules.sub(place.root);
}

function here(w: SessionWords, tree: StepWorktree): string {
  return tree.atRoot ? w.here.root(tree.branch) : w.here.sub(tree.repo, tree.branch);
}

/**
 * 命令里的一个参数：会话照抄进 shell 跑。只有字母数字和 ._/:=@%+- 的原样写，别的加单引号
 * （模型编号 claude-fable-5-2[1m] 不加引号 zsh 当通配符，找不到文件就报错不跑；会话名有空格）。
 */
export function sh(arg: string): string {
  return /^[A-Za-z0-9._/:=@%+-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
}

function flags(pick: ModelPick): string {
  return [
    `--provider ${sh(pick.provider)}`,
    `--model ${sh(pick.model)}`,
    ...(pick.effort ? [`--effort ${sh(pick.effort)}`] : []),
  ].join(" ");
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** 处理时刻写成「12-01 14:03」（照本机生效的时区；时区认不得的按进程的）。 */
export function handledAt(seconds: number, zone: string | null): string {
  const options: Intl.DateTimeFormatOptions = { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", zone ? { ...options, timeZone: zone } : options);
  } catch {
    format = new Intl.DateTimeFormat("en-US", options);
  }
  const part = Object.fromEntries(format.formatToParts(new Date(seconds * 1000)).map((p) => [p.type, p.value]));
  return `${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

/**
 * 开工、接手、重派时这一步关联的、还没消化的事：事项和答复（备注）原话逐行引用、不截断，会话照原话做；
 * 没有就一行都不加。条目留给规划会话收，这里不叫它 pg inbox rm。
 */
function handled(w: SessionWords, t: Target): string[] {
  if (!t.resolved.length) return [];
  const r = w.resolved;
  return [
    r.intro(t.resolved.length),
    ...t.resolved.flatMap((item) => {
      const ask = item.kind === "ask";
      const at = item.resolved_at === null ? null : handledAt(item.resolved_at, t.zone);
      return [
        r.head(item.id, ask, at),
        r.prompt,
        quote(item.prompt),
        ...(item.response ? [ask ? r.response : r.note, quote(item.response)] : [r.noNote]),
      ];
    }),
  ];
}

/** 重派、接手怎么认下已有的分支：每个没合的分支一条 pg start；已经在工作副本里的，这个分支就在这里认。 */
function handover(w: SessionWords, t: Target, pick: ModelPick, tree: StepWorktree | undefined): string {
  const start = (b: Branch) => `\`pg start ${sh(t.title)} ${sh(b.branch)} --repo ${sh(b.repo)} ${flags(pick)}\``;
  const rest = tree ? tree.others : t.branches;
  if (tree) return w.handover.inWorktree(here(w, tree), start(tree), rest.length ? w.list(rest.map(start)) : null);
  const starts = rest.length
    ? w.list(rest.map(start))
    : w.handover.unknownBranch(
        `\`pg start ${sh(t.title)} ${w.handover.branchPlaceholder} ${flags(pick)}\``,
        `\`pg step show ${sh(t.step ?? "")}\``,
      );
  return w.handover.outside(starts, rest.length > 1);
}

/**
 * 开场白：先读项目的规矩，再照技能 dev-workflow 用 pg 办。--model 写模型名单里的编号，跟模型表对得上。
 * 做一步、接手一步的会话已经在这一步的工作副本里（place.worktree），pg take、pg start 认下它，不另开。
 * 按项目语言出（t.lang）；不用称呼，要人拍板的说 Owner。确认框里写了补充要求（extra，去掉首尾空白后不为空）的，
 * 照种类组好以后空一行接一段：引导句（算作 Owner 的话）加逐行引用的原文；没写的跟原来一字不差。
 */
export function promptFor(kind: DispatchKind, t: Target, pick: ModelPick, place: Place, extra?: string | null): string {
  const base = basePrompt(kind, t, pick, place);
  const said = extra?.trim();
  if (!said) return base;
  const words = SESSION_WORDS[t.lang];
  return `${base}\n\n${t.plan ? words.planExtra : words.extra}\n${quote(said)}`;
}

function basePrompt(kind: DispatchKind, t: Target, pick: ModelPick, place: Place): string {
  const w = SESSION_WORDS[t.lang];
  const P = t.projectName;
  const readingKind = isStepKind(kind)
    ? "step"
    : kind === "release"
      ? "release"
      : kind === "deploy" || kind === "configure" || kind === "configure-release" ? "deploy" : "plan";
  const paths = place.readFirst?.[readingKind];
  const reading = Array.isArray(paths) && paths.length && paths.every((path) => typeof path === "string")
    ? w.readFirst(w.list(paths.map((path) => path.replaceAll("{plan_dir}", () => place.plan))))
    : "";
  if (t.plan) return [w.plan[t.plan.mode](P, t.plan.timing), reading].filter(Boolean).join("\n");
  const rules = `1. ${readRules(w, place)}\n   ${w.planAt(place.plan)}${reading ? `\n   ${reading}` : ""}`;
  const tree = place.worktree;
  const done = (end: string) => `${end}${t.lang === "en" ? " " : ""}${w.dontArchive}`;
  // 勾了自动的照「Auto promotion」敲定，带 --skill auto（看板照 confirmed_with 画「AI 拟定」）
  const confirm = (slug: string) => `\`pg req confirm ${slug}${t.auto ? " --skill auto" : ""}\``;
  const a = w.auto;
  if (kind === "start") {
    const take = `\`pg take ${sh(t.step ?? "")} ${flags(pick)}\``;
    return [
      w.start.intro(P, t.stepName ?? "", t.step ?? ""),
      rules,
      tree ? w.start.inWorktree(here(w, tree), take, tree.others.length > 0, tree.kept) : w.start.outside(take),
      ...handled(w, t),
      done(w.start.end),
    ].join("\n");
  }
  if (kind === "reassign" || kind === "resume") {
    // 接手分两种现场：主动暂停让出了位子（带暂停原因），原来的会话已经结束、没人接着做（pg 的 resume_kind 是 orphan）
    const orphan = kind === "resume" && t.resumeKind === "orphan";
    const why =
      kind === "reassign"
        ? [w.takeover.reassignWhy, ...(t.error ? [w.takeover.reassignRecorded, quote(t.error)] : [])]
        : orphan
          ? [w.takeover.orphanWhy]
          : [w.takeover.resumeWhy, ...(t.paused ? [w.takeover.resumeRecorded, quote(t.paused)] : [])];
    const check = kind === "reassign" ? w.takeover.reassignCheck : orphan ? w.takeover.orphanCheck : w.takeover.resumeCheck;
    return [
      w.takeover.intro(P, t.stepName ?? "", t.step ?? "", why[0]!),
      ...why.slice(1),
      rules,
      w.takeover.next(handover(w, t, pick, tree), check, Boolean(tree?.kept)),
      ...handled(w, t),
      done(w.takeover.end),
    ].join("\n");
  }
  if (kind === "clarify")
    return [
      t.auto ? a.clarify(P, t.reqTitle ?? "", t.req ?? "", t.auto === "group") : w.clarify.intro(P, t.reqTitle ?? "", t.req ?? ""),
      rules,
      t.auto ? a.decide(2, confirm(sh(t.req ?? ""))) : w.clarify.next(confirm(sh(t.req ?? ""))),
      done(t.auto ? a.end(3) : w.clarify.end),
    ].join("\n");
  if (kind === "promote" && t.candidate) {
    const c = t.candidate;
    const slug = sh(c.step);
    return [
      t.auto ? a.candidate(P, c.name, c.step) : w.promoteCandidate.intro(P, c.name, c.step),
      rules,
      w.promoteCandidate.read(`\`pg step show ${slug}\``),
      w.promoteCandidate.add(`\`pg req add ${slug} "${w.promote.title}" --original "${w.promoteCandidate.original}"\``),
      w.promoteCandidate.remove(`\`pg step rm ${slug} --why "${w.promoteCandidate.why}"\``),
      t.auto ? a.decide(5, `${confirm(slug)}${a.renamed}`) : w.promoteCandidate.next(confirm(slug)),
      done(t.auto ? a.end(6) : w.promoteCandidate.end),
    ].join("\n");
  }
  if (kind === "promote" && t.ideas.length) {
    const ids = t.ideas.map((i) => i.id);
    const add = `\`pg req add ${w.promote.slug} "${w.promote.title}" ${ids.map((id) => `--from-idea ${sh(id)}`).join(" ")}\``;
    const many = ids.length > 1;
    return [
      t.auto ? a.promote(P, ids) : w.promote.intro(P, ids),
      many ? w.promote.originals : w.promote.original,
      ...(many ? t.ideas.flatMap((i) => [w.promote.ideaHead(i.id), quote(i.text)]) : [quote(t.ideas[0]!.text)]),
      rules,
      w.promote.add(add, many),
      t.auto ? a.decide(3, confirm(w.promote.slug)) : w.promote.next(confirm(w.promote.slug)),
      done(t.auto ? a.end(4) : w.promote.end),
    ].join("\n");
  }
  if (kind === "group") {
    const add = `\`pg req add ${w.promote.slug} "${w.promote.title}" --from-idea <${w.group.id}> --from-idea <${w.group.id}> …\``;
    const ideas = t.ideas.flatMap((i) => [w.promote.ideaHead(i.id), quote(i.text)]);
    if (t.auto) {
      // 自己分组、每条想法都分进组；多于一组时给每条需求开自动澄清会话后结束，只有一组自己接着定
      const g = a.group;
      const open = w.group.tool(`\`{"kind":"clarify","reqs":["${w.promote.slug}", …],"auto":true}\``);
      return [g.intro(P, t.ideas.length), ...ideas, rules, g.propose, g.add(add), g.next(confirm(w.promote.slug), open), done(g.end)].join("\n");
    }
    const open = w.group.tool(`\`{"kind":"clarify","reqs":["${w.promote.slug}", …]}\``);
    const split = t.clarifyMode === "per-requirement";
    return [
      w.group.intro(P, t.ideas.length),
      ...ideas,
      rules,
      w.group.propose,
      w.group.add(add),
      (split ? w.group.split : w.group.next)(confirm(w.promote.slug), open),
      done(split ? w.group.splitEnd : w.group.end),
    ].join("\n");
  }
  if (kind === "detail")
    return [
      t.step ? w.detail.introStep(P, t.stepName ?? "", t.step) : w.detail.introReq(P, t.reqTitle ?? "", t.req ?? ""),
      rules,
      t.step ? w.detail.nextStep(`\`pg step detail ${sh(t.step)}\``) : w.detail.nextReq,
      done(w.detail.end),
    ].join("\n");
  if (kind === "digest")
    // 条目原文不抄进来：派出去到会话读之间可能又改了，以 pg inbox list 为准
    return [
      w.digest.intro(P, t.resolved.length),
      ...(t.discussing.length ? [w.digest.skip(t.discussing)] : []),
      rules,
      w.digest.list,
      w.digest.clear,
      done(w.digest.end),
    ].join("\n");
  if (kind === "discuss" && t.inbox) {
    // 事项原文不抄进来（以 pg inbox show 为准）；草稿是负责人的初步想法，逐行引用
    const { id, state, kind: itemKind, rev, draft } = t.inbox;
    const which = state === "resolved" ? "resolved" : itemKind;
    const d = w.discuss;
    return [
      d.intro(P, id, which),
      ...(draft ? [d.draft, quote(draft)] : []),
      rules,
      d.read(`\`pg inbox show ${sh(id)}\``, rev),
      d.talk,
      d.close(which, sh(id)),
      done(d.end),
    ].join("\n");
  }
  if (kind === "sync")
    return [
      w.sync.intro(P),
      ...(t.files.length ? [w.sync.files(t.files)] : []),
      ...(t.error ? [w.sync.recorded, quote(t.error)] : []),
      rules,
      w.sync.next,
      done(w.sync.end),
    ].join("\n");
  if (kind === "deploy") return [w.deploy.intro(P), rules, w.deploy.next, done(w.deploy.end)].join("\n");
  if (kind === "health") return [w.health.intro(P), rules, w.health.next, done(w.health.end)].join("\n");
  if (kind === "configure-release") {
    const r = w.configureRelease;
    return [r.intro(P), rules, r.next, done(r.end)].join("\n");
  }
  if (kind === "release") {
    const r = w.release;
    const mode = t.release ?? "manual";
    return [r.intro(P, mode), rules, r.next[mode], done(r.end)].join("\n");
  }
  if (kind === "initial-commit") return [w.initialCommit.intro(P), rules, done(w.initialCommit.next)].join("\n");
  if (kind === "review") return [w.review.intro(P), rules, w.review.next, done(w.review.end)].join("\n");
  if (kind === "triage" && t.triage) {
    const { skipped } = t.triage;
    return [
      w.triage.intro(P, t.triage.pending, t.triage.decision),
      ...(skipped.length ? [w.triage.skip(skipped)] : []),
      rules,
      w.triage.next,
      w.triage.act,
      done(w.triage.end),
    ].join("\n");
  }
  return [w.configure.intro(P), rules, w.configure.next, w.configure.scope, done(w.configure.end)].join("\n");
}
