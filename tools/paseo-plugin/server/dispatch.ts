// 起会话的按钮和「回话」落到 Paseo：先用刚取的数据认出这件事、拦重复派、对模型名，
// 再建工作区和会话（权限模式照确认框里定的，没定照设置解析：这一格的覆写、上级的覆写、这一家的默认，都没有用 Auto；确认框里写的补充要求接在开场白最后），把模型、思考强度、权限模式读回来核，之后在后台盯一小段时间看它起没起来（startwatch.ts）。
// 插件自己不部署、不改配置，只起会话。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { realpath } from "node:fs/promises";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  ADVANCE_DEPLOY,
  ADVANCE_DONE,
  ADVANCE_REOPENS,
  advanceForProject,
  AUTO_DEPLOY_LABEL,
  AUTO_DEPLOY_TIMING_LABEL,
  AUTO_LABEL,
  AUTO_VALUE,
  buildModels,
  CLARIFY_MODE_LABEL,
  type DispatchKind,
  type dispatchRpc,
  type dispatchWatchRpc,
  ideaLabel,
  isStepKind,
  type ModelPick,
  type modelsRpc,
  PLUGIN_LABEL,
  type ProjectDetail,
  type replyRpc,
  type reopenAdvanceRpc,
  sessionKey,
  sessionReservation,
  type SessionReservation,
  type StepKind,
  type StepRow,
  stepRowsOf,
} from "../shared/board";
import { configOf, freshData, hasBoardProject, notLocal, projectOf, projectSteps } from "./board";
import { type Cached, cachedNames, type Cell, chosenMode, type Offered } from "../shared/models";
import { cellMode, NO_MODES, routeOf } from "../shared/modes";
import { toolBlock, type ToolNeed, toolNeed, toolProblemCode } from "../shared/hosttools";
import { type Problem, problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { createProviderSubagents, foldSessions, type ProviderSubagents } from "../shared/subagents";
import {
  activePromotions,
  compareReadBack,
  createConfig,
  type Expected,
  extraProblem,
  findTarget,
  inboxSessions,
  isProblem,
  makeLocks,
  occupant,
  type Place,
  promptFor,
  type Target,
} from "./guard";
import { projectLang } from "./i18n/lang";
import { SESSION_WORDS } from "./i18n/session";
import { reopenMessage } from "./i18n/planner";
import { git, pgProblem, ProblemError, problemReason, runPg, toProblem } from "./pg";
import type { PortfolioProject } from "./projects";
import { savedModes } from "./modes";
import { offeredModes, readOffered } from "./providers";
import { failed, type Outcome, type Seen, startFailed, type WatchDeps, type WatchInput, watchStart } from "./startwatch";
import { type Deps, dropMadeBranch, type MadeBranch, openStepWorkspace, type StepBranch, type WorkspaceSource } from "./worktree";

type Paseo = PluginHandlerContext["paseo"];
type DispatchInput = RpcInput<typeof dispatchRpc>;
type DispatchOutput = RpcOutput<typeof dispatchRpc>;
type PlannerLaunch = { kind: "start" | "resume"; project: string; step: string };
type LaunchOrigin = { advanceId: string; group?: never } | { group: Snapshot; advanceId?: never };

const dispatchBoard = { freshData, projectOf, routeIn, branchesOf, git };

const MODELS_TTL_MS = 30_000;
/** 刚建好的会话还在起，读回来的字段可能是空的：隔一会儿再读，最多读这么多次。 */
const READ_BACK_TRIES = 10;
const READ_BACK_GAP_MS = 500;
/** 派之前读宿主配置最多等这么久，读不到当未知放行。 */
const CONFIG_TIMEOUT_MS = 5_000;
/** 调 Paseo 一次最多等这么久：守护进程卡住时锁也得放，不然这件事以后一直「正在派」。 */
const PASEO_TIMEOUT_MS = 30_000;
const CREATE_TIMEOUT_MS = 60_000;
/** 盯完的结果留这么久等界面来问；界面隔几秒问一次，问到就不再问。 */
const WATCH_KEEP_MS = 15 * 60_000;

const locks = makeLocks();

export async function withDeployLock<T>(project: string, run: () => Promise<T>): Promise<T | Problem> {
  const reservation = sessionReservation({ kind: "deploy", project });
  if (!locks.take(reservation)) return problem("dispatch-busy");
  try {
    return await run();
  } finally {
    locks.drop(reservation);
  }
}

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function fail(error: Problem): DispatchOutput {
  return { ok: false, error, title: null, agentId: null, mismatch: null };
}

/**
 * 等 Paseo 的一次调用，超过 ms 就按超时报（那次调用本身不撤，可能晚些还会做成）。what 是调的是哪一个（英文，
 * 写日志、放进 detail）。
 */
export function within<T>(what: string, promise: Promise<T>, ms = PASEO_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProblemError(problem("paseo-timeout", { seconds: ms / 1000 }, what))), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * 缺了看板工具就不派的会话（自动推进、自动整理、归类立项）：宿主明确关了总开关、锁住，或这家禁用了要的工具才拒；
 * 宿主没有 config、读不到、超时、判不出一律放行（shared/hosttools.ts）。
 */
async function toolsProblem(paseo: Paseo, provider: string, need: ToolNeed | null): Promise<Problem | null> {
  if (!need?.blocks) return null;
  try {
    const { config } = await within("config.get", paseo.config.get(), CONFIG_TIMEOUT_MS);
    const block = toolBlock(config, provider, need);
    return block && problem(toolProblemCode(block), { provider });
  } catch (caught) {
    console.error(`[dispatch] couldn't read Paseo's config, dispatching anyway: ${errorText(caught)}`);
    return null;
  }
}

// ---------- 模型 ----------

interface ModelsTable {
  shown: Record<string, Cell | undefined>;
  defaults: Record<string, Cell | undefined>;
  offered: Offered[];
  cached: Cached;
}

const tables = new Map<string, { at: number; loading: Promise<ModelsTable> }>();

/** 派发和设置共用。旧项目短名可能以连字符开头，和 --project= 连写才不会被当成选项。 */
export function modelTableArgs(project: string | null, ...command: ["show"] | ["set", string]): string[] {
  return ["models", ...command, ...(project ? [`--project=${project}`] : [])];
}

async function loadModelsTable(project: string, paseo: Paseo): Promise<ModelsTable> {
  if (!hasBoardProject(project) && !(await configOf(project))) throw new ProblemError(notLocal(project));
  const [table, base, offered] = await Promise.all([
    runPg(modelTableArgs(project, "show")),
    runPg(modelTableArgs(null, "show")),
    within("providers.snapshot", readOffered(paseo)),
  ]);
  const shown = JSON.parse(table) as { cells?: Record<string, Cell | undefined>; model_list?: unknown };
  return {
    shown: shown.cells ?? {},
    defaults: (JSON.parse(base) as { cells?: Record<string, Cell | undefined> }).cells ?? {},
    offered,
    cached: cachedNames(shown.model_list),
  };
}

/** 模型表改了、名单换了：下次开工重取。 */
export function forgetModels(): void {
  tables.clear();
}

function tableOf(project: string, paseo: Paseo): Promise<ModelsTable> {
  const cached = tables.get(project);
  if (cached && Date.now() - cached.at < MODELS_TTL_MS) return cached.loading;
  const entry = { at: Date.now(), loading: null as unknown as Promise<ModelsTable> };
  const loading = loadModelsTable(project, paseo).then(
    (result) => {
      if (tables.get(project) === entry) entry.at = Date.now();
      return result;
    },
    (caught: unknown) => {
      if (tables.get(project) === entry) tables.delete(project);
      throw caught;
    },
  );
  entry.loading = loading;
  tables.set(project, entry);
  return loading;
}

export async function getModels(
  { project }: RpcInput<typeof modelsRpc>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof modelsRpc>> {
  try {
    const [boardSteps, table] = await Promise.all([projectSteps(project), tableOf(project, paseo)]);
    return { ...buildModels(boardSteps, table.shown, table.defaults, table.offered), cached: table.cached, error: null };
  } catch (caught) {
    return { steps: {}, origins: {}, sessions: {}, fallback: null, cells: {}, owned: [], choices: [], offered: [], error: toProblem(caught) };
  }
}

/** 这次派活照模型表怎么派（shared/modes.ts routeOf）：表照 tableOf 取（有缓存）。 */
async function routeIn(project: string, kind: DispatchKind, step: StepRow | undefined, paseo: Paseo): Promise<{ model: ModelPick | null; chain: string[] }> {
  const { shown, defaults, offered } = await tableOf(project, paseo);
  return routeOf(buildModels(step ? [step] : [], shown, defaults, offered), kind, step);
}

// ---------- 派出去的会话 ----------

type AgentFilter = NonNullable<Parameters<Paseo["agents"]["list"]>[0]>["filter"];

export async function listAgents(paseo: Paseo, filter?: AgentFilter) {
  const agents = [];
  let cursor: string | undefined;
  do {
    const page = await within(
      "agents.list",
      paseo.agents.list({
        filter,
        page: { limit: 200, ...(cursor ? { cursor } : {}) },
      }),
    );
    agents.push(...page.entries.map((entry) => entry.agent));
    cursor = page.pageInfo.nextCursor ?? undefined;
  } while (cursor);
  return agents;
}

const providerWork = new WeakMap<Paseo, ProviderSubagents>();

export function providerSubagents(paseo: Paseo): ProviderSubagents {
  const existing = providerWork.get(paseo);
  if (existing) return existing;
  const providers = createProviderSubagents();
  providerWork.set(paseo, providers);
  return providers;
}

/** Read the whole tree before filtering by project or workspace. Descendants can be across workspaces. */
export async function listWorkSessions(paseo: Paseo) {
  const members = (await listAgents(paseo, { includeBackground: true })).filter((agent) => !agent.archivedAt);
  const providers = providerSubagents(paseo);
  providers.retain(new Set(members.filter((a) => a.status !== "closed").map((a) => a.id)));
  return { members, ...foldSessions(members, providers) };
}

// ---------- 起会话 ----------

export function dispatch(
  input: DispatchInput,
  { paseo }: PluginHandlerContext,
  board = dispatchBoard,
): Promise<DispatchOutput> {
  return launch(input, paseo, board);
}

/** 看板拾回与新开规划共用占位。规划工具继续按收尾标记判断。 */
export async function reopenAdvance(
  { project, agentId }: RpcInput<typeof reopenAdvanceRpc>,
  { paseo }: PluginHandlerContext,
  board: Pick<typeof dispatchBoard, "projectOf"> = dispatchBoard,
): Promise<RpcOutput<typeof reopenAdvanceRpc>> {
  const reservation = sessionReservation({ kind: "plan", project });
  if (!locks.take(reservation)) return { ok: false, error: problem("dispatch-busy") };
  try {
    const ref = paseo.agents.ref(agentId);
    const finished = async () => {
      const agent = (await within("agent.refresh", ref.refresh()))?.agent;
      if (!agent || !advanceForProject(agent, project)) throw new ProblemError(problem("reopen-unavailable"));
      if (agent.metadata?.[ADVANCE_DONE] !== true) throw new ProblemError(problem("advance-not-finished"));
      return agent;
    };
    await finished();
    const { roots } = await listWorkSessions(paseo);
    const agents = [...roots.values()].filter((a) => !a.background && a.labels["pg.plugin"] === PLUGIN_LABEL && a.labels["pg.project"] === project);
    const busy = occupant(agents, reservation);
    if (busy) return { ok: false, error: busy };
    const local = await board.projectOf(project);
    if (!local) return { ok: false, error: notLocal(project) };
    const agent = await finished();
    // 那个会话拿过看板工具（收尾标记只有 pg_finish 能置），但宿主现在关了的话续推也调不到
    const blocked = await toolsProblem(paseo, agent.provider, toolNeed("plan", "advance", false));
    if (blocked) return { ok: false, error: blocked };
    const previous = agent.metadata?.[ADVANCE_REOPENS];
    const reopens = Array.isArray(previous) ? previous : [];
    await within("agent.setMetadata", ref.setMetadata({
      [ADVANCE_DONE]: null,
      [ADVANCE_DEPLOY]: null,
      [ADVANCE_REOPENS]: [...reopens, new Date().toISOString()],
    }));
    try {
      await within("agent.send", ref.send(reopenMessage(projectLang(local.language)), { activeTurnBehavior: "queue" }));
      return { ok: true, agentId, warning: null };
    } catch (caught) {
      return { ok: true, agentId, warning: problem("reopen-prompt-failed", {}, errorText(caught)) };
    }
  } catch (caught) {
    return { ok: false, error: toProblem(caught) };
  } finally {
    locks.drop(reservation);
  }
}

/** 续推标签由服务端工具传入，不能经派发 RPC 设置。 */
export function dispatchFromPlanner(input: PlannerLaunch, paseo: Paseo, advanceId: string, board = dispatchBoard): Promise<DispatchOutput> {
  return launch(input, paseo, board, { advanceId });
}

/** auto：勾了自动的归类会话开自动澄清会话（planner-tools.ts 先核了它带 pg.auto）。 */
export function dispatchClarificationFromGroup(
  req: string, group: Snapshot, paseo: Paseo, board: Pick<typeof dispatchBoard, "freshData" | "projectOf"> = dispatchBoard, auto = false,
): Promise<DispatchOutput> {
  const input = { kind: "clarify" as const, project: group.labels["pg.project"]!, req, ...(auto ? { auto: true as const } : {}) };
  return launch(input, paseo, { ...dispatchBoard, freshData: board.freshData, projectOf: board.projectOf }, { group });
}

/**
 * 步或需求带附件时开场白末尾加的一句（不带附件内容）：开工、接手、重派、细化某一步看本步和所属需求的，
 * 澄清、细化需求看需求的；别的种类、没有附件的不加。
 */
export function attachmentHint(kind: DispatchKind, target: Pick<Target, "step" | "req" | "lang">, detail: ProjectDetail | undefined): string {
  const words = SESSION_WORDS[target.lang];
  const reqHas = (req: string | null | undefined) => !!detail?.requirements.find((item) => item.req === req)?.attachments?.length;
  if ((isStepKind(kind) || kind === "detail") && target.step) {
    const row = stepRowsOf(detail).find((item) => item.step === target.step);
    return row && (row.attachments.length || reqHas(row.req)) ? words.attachments("--step", target.step) : "";
  }
  if ((kind === "clarify" || kind === "detail") && target.req && reqHas(target.req)) return words.attachments("--req", target.req);
  return "";
}

async function launch(
  input: Omit<DispatchInput, "model"> & { model?: ModelPick },
  paseo: Paseo,
  board: typeof dispatchBoard,
  origin?: LaunchOrigin,
): Promise<DispatchOutput> {
  const tooLong = extraProblem(input.extra);
  if (tooLong) return fail(tooLong);
  const group = origin?.group;
  const { kind, project } = input;
  let held: SessionReservation | undefined;
  try {
    // 项目级部署在读取待部署清单前占位，与顺手部署共用这把锁。
    if (kind === "deploy") {
      const reservation = sessionReservation({ kind, project });
      if (!locks.take(reservation)) return fail(problem("dispatch-busy"));
      held = reservation;
    }
    // 按钮可能是几十秒前画的。用刚取的数据认目标和它的所属需求，再按对象占位。
    const fresh = await board.freshData();
    if ("error" in fresh) return fail(fresh.error);
    const detail = fresh.data.project_details.find((item) => item.id === project);
    const target = findTarget(fresh.data, input);
    if (isProblem(target)) {
      if (!held || target.code !== "deploy-not-needed") return fail(target);
      // pg 开始执行部署命令后会收掉动作，此时仍须指出占位的会话。
      const { roots } = await listWorkSessions(paseo);
      return fail(occupant([...roots.values()].filter((agent) => !agent.background), held) ?? target);
    }
    const requirement = isStepKind(kind) || !target.req ? undefined : detail?.requirements.find((item) => item.req === target.req);
    if (group && !requirement?.sessions.some((link) => link.source === "paseo" && link.id === group.id && (link.created || link.created_only))) {
      return fail(problem("group-clarify-not-created"));
    }
    const reservation = held ?? sessionReservation({
      kind, project, req: target.req, step: target.step,
      ideas: target.ideas.map((idea) => idea.id), candidate: target.candidate?.step, inbox: target.inbox?.id,
    }, requirement);
    const distinctTitle = kind === "clarify" || kind === "discuss" || (kind === "promote" && target.ideas.length > 0);
    if (!held) {
      if (!locks.take(reservation, distinctTitle)) return fail(problem("dispatch-busy"));
      held = reservation;
    }
    // 归类立项避开、分流跳过正在立项的想法和候选；消化跳过正被讨论的事，消化在做时待消化的事不另开讨论
    const avoidsPromotions = kind === "group" || kind === "triage";
    const coordinated = avoidsPromotions || kind === "digest" || kind === "discuss";
    const pending = coordinated ? locks.inFlight() : [];
    // 需求关联按编号找，标题去重按标题找，两种都要看手动开的会话。
    const roots = [...(await listWorkSessions(paseo)).roots.values()];
    const agents = roots.filter((agent) => !agent.background
      && (distinctTitle || reservation.linked.length || agent.labels["pg.plugin"] === PLUGIN_LABEL));
    const busy = occupant(agents, reservation, group?.id);
    if (busy) return fail(busy);
    // 查快照期间立项可能刚派成或刚开始，前后两次取在派的占位。
    const ready = coordinated
      ? findTarget(fresh.data, input, [...pending, ...locks.inFlight(), ...(avoidsPromotions ? activePromotions(agents) : inboxSessions(agents))])
      : target;
    if (isProblem(ready)) return fail(ready);
    const title = locks.title(reservation, ready.title, agents);
    const inherited = group && agentSettings(group);
    // 确认框连权限也定了的不用查表；别的照表取模型（没给的时候）和权限认哪几格
    const route = inherited || (input.model && input.modeId)
      ? null
      : await board.routeIn(project, kind, stepRowsOf(detail).find((row) => row.step === ready.step), paseo);
    const model = inherited
      ? inherited.model && { provider: inherited.provider, model: inherited.model, effort: inherited.thinkingOptionId }
      : input.model ?? route?.model;
    if (!model) return fail(problem(group ? "group-clarify-model-unavailable" : "planner-model-unavailable"));
    // 规划会话派的（带 origin）不拦：发起它的会话刚调到过看板工具，派出去的也不靠看板工具
    const blocked = origin ? null : await toolsProblem(paseo, model.provider, toolNeed(kind, input.mode, input.auto === true));
    if (blocked) return fail(blocked);
    return await dispatchHeld({ ...input, model, modeId: inherited ? inherited.currentModeId : input.modeId },
      { ...ready, title, auto: group && ready.auto ? "group" : ready.auto }, route?.chain ?? [], paseo, board, origin,
      attachmentHint(kind, ready, detail));
  } catch (caught) {
    return fail(toProblem(caught));
  } finally {
    if (held) locks.drop(held);
  }
}

async function dispatchHeld(
  input: DispatchInput, target: Target, chain: string[], paseo: Paseo, board: typeof dispatchBoard, origin?: LaunchOrigin, hint = "",
): Promise<DispatchOutput> {
  const { git } = board;
  const inheritSettings = origin?.group !== undefined;
  const [project, all, modesSaved] = await Promise.all([
    board.projectOf(input.project),
    within("providers.snapshot", readOffered(paseo)),
    inheritSettings ? undefined : savedModes(),
  ]);
  if (!project) return fail(notLocal(input.project));

  const pick = input.model;
  const provider = pick.provider;
  // 启用、可用的才派；模式用确认框定的，没定照设置解析（这一格的覆写、上级的覆写、这一家的默认，都没有用 Auto）
  const group = all.find((o) => o.provider === provider);
  if (!group) return fail(problem("provider-missing", { provider }));
  const name = group.label;
  if (group.pending) return fail(problem("provider-pending", { provider: name }));
  // 用不了的原因照 Paseo 快照里的代号（provider-disabled 等）原样交回，补上家名
  if (group.error) return fail({ ...group.error, params: { ...group.error.params, provider: name } });
  const [listed, got] = await Promise.all([
    within(`providers.listModels(${provider})`, paseo.providers.listModels(provider)),
    within(`providers.listModes(${provider})`, paseo.providers.listModes(provider)),
  ]);
  if (listed.error) return fail(problem("provider-models-failed", { provider: name }, listed.error));
  if (!listed.models?.length) return fail(problem("provider-models-empty", { provider: name }));
  // 快照里一个模式都没有的家（不分模式）取不到也照派，跟原来一样不传模式
  if (got.error && (group.mode || group.modes.length)) return fail(problem("provider-modes-failed", { provider: name }, got.error));
  const current = got.modes?.length ? { ...group, modes: offeredModes(got.modes) } : group;
  if (inheritSettings && !input.modeId && (current.mode || current.modes.length)) {
    return fail(problem("group-clarify-mode-unavailable"));
  }
  // 确认框定的模式照刚取的清单核，没有的不派
  const use = input.modeId ? chosenMode(current, input.modeId) : cellMode(current, modesSaved ?? NO_MODES, input.project, chain);
  if ("code" in use) return fail(use);
  if ("gone" in use && use.gone)
    console.error(`[dispatch] saved ${name} mode "${use.gone}" is gone from Paseo; using "${use.mode?.label ?? "Paseo default"}" this time`);
  const plan = createConfig(group, pick, listed.models, use.mode?.id ?? null);
  if ("code" in plan) return fail(plan);

  const labels: Record<string, string> = {
    "pg.plugin": PLUGIN_LABEL,
    "pg.project": input.project,
    "pg.kind": input.kind,
    "pg.key": sessionKey(input.kind, input.project, target.step),
    ...(target.plan ? { "pg.mode": target.plan.mode } : {}),
    ...(target.plan?.timing ? { [AUTO_DEPLOY_LABEL]: "1", [AUTO_DEPLOY_TIMING_LABEL]: target.plan.timing } : {}),
    ...(target.clarifyMode ? { [CLARIFY_MODE_LABEL]: target.clarifyMode } : {}),
    // 勾了自动的不追问：看板照它画「AI 拟定」，勾了自动的归类会话凭它才能用 pg_dispatch 开自动澄清会话
    ...(target.auto ? { [AUTO_LABEL]: AUTO_VALUE } : {}),
    ...(origin?.advanceId ? { "pg.advance": origin.advanceId } : {}),
    ...(target.req ? { "pg.req": target.req } : {}),
    ...(target.step ? { "pg.step": target.step } : {}),
    // 立项的会话认想法：几条按记录先后用逗号连起来；这几条显示「立项中」，建好需求后看板照需求的 from_idea 按成员把它认成
    // 这条需求的规划会话（client/live.ts planLinked）。归类立项不带：想法不锁
    ...(input.kind === "promote" && target.ideas.length ? { "pg.idea": ideaLabel(target.ideas.map((i) => i.id)) } : {}),
    // 立项的会话认候选：会话照开场白用候选的短名建需求，看板照它把会话认成那条需求的规划会话（同上）
    ...(target.candidate ? { "pg.candidate": target.candidate.step } : {}),
    // 讨论的会话认事项：不带 pg.req、pg.step，免得被当成某条需求、某一步的会话
    ...(target.inbox ? { "pg.inbox": target.inbox.id } : {}),
  };
  // 开工、接手、重派开这一步的工作副本，改动栏展示改动。规划、部署等会话绑项目根。
  let workspace: { id: string };
  let created = true;
  let copy: Copy | null = null;
  const place: Place = { root: project.root, plan: project.plan, readFirst: project.readFirst };
  const { kind } = input;
  if (kind === "initial-commit" && (await git(project.root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])).ok) {
    return fail(problem("initial-commit-not-needed"));
  }
  const opened = isStepKind(kind) ? await openForStep(paseo, board, project, target, kind, input.lang) : null;
  if (opened && "code" in opened) return fail(opened);
  if (opened) {
    workspace = opened.workspace;
    created = opened.created;
    place.worktree = opened.worktree;
    copy = { directory: opened.worktree.directory, kept: opened.worktree.kept, made: opened.made };
  } else {
    workspace = await within(
      "workspaces.create",
      paseo.workspaces.create({ source: { kind: "directory", path: project.root }, title: target.title }),
    );
  }
  let agent;
  try {
    agent = await within(
      "agents.create",
      paseo.workspaces.ref(workspace.id).agents.create({
        config: plan.config,
        // 只挂会话，工作区仍和手动开工一样平铺。
        ...(origin?.advanceId ? { parent: origin.advanceId } : {}),
        title: target.title,
        labels,
        prompt: [promptFor(input.kind, target, pick, place, input.extra), hint].filter(Boolean).join("\n\n"),
      }),
      CREATE_TIMEOUT_MS,
    );
  } catch (caught) {
    // 工作区是这次新建的，里面的会话（超时的话可能晚些建出来）跟着一起归档，这一趟分出来的分支也删，不留半截；
    // 接着用的旧工作区不动（Paseo 开的工作副本归档就删了，里面可能有没合的改动）
    const said = toProblem(caught).detail ?? errorText(caught);
    if (!created) return fail(problem("session-create-failed", {}, said));
    return fail(
      await within("workspaces.archive", paseo.workspaces.archive(workspace.id)).then(
        async () => {
          const left = copy?.made ? await dropMadeBranch(git, copy.made) : null;
          return left
            ? problem("session-create-failed-branch-left", { branch: left.branch }, said)
            : problem("session-create-failed", {}, said);
        },
        (archiveError: unknown) => problem("session-create-failed-unarchived", {}, `${said}\n${errorText(archiveError)}`),
      ),
    );
  }
  const started = Date.now();
  const back = await readBack(agent, plan.expected, target.title);
  const deps = startDeps(paseo, agent, workspace.id, copy, git);
  const watchInput: WatchInput = { created, step: kind === "start" };
  // 读回时已经出错了（多半是那一家没登录、额度用完）：当场收拾，按没派出去报；还在起、在跑的后台接着盯
  if (startFailed(back.seen)) return fail(await failed(deps, watchInput, back.seen));
  watch(agent.id, target.title, deps, { ...watchInput, elapsed: Date.now() - started });
  return { ok: true, error: null, title: target.title, agentId: agent.id, mismatch: back.mismatch };
}

// ---------- 会话起没起来 ----------

/** 这一步的工作副本：在哪、是不是 Paseo 这一趟开的、分支是不是这一趟分出来的。 */
interface Copy {
  directory: string;
  kept: boolean;
  made: MadeBranch | null;
}

function seenOf(snapshot: { status: string; lastError?: string | null; archivedAt?: string | null }): Seen {
  return { status: snapshot.status, lastError: snapshot.lastError ?? null, archived: Boolean(snapshot.archivedAt) };
}

function startDeps(paseo: Paseo, agent: Created, workspaceId: string, copy: Copy | null, git: Deps["git"]): WatchDeps {
  return {
    async look() {
      const snapshot = (await within("agent.refresh", agent.refresh()))?.agent;
      return snapshot ? seenOf(snapshot) : null;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    async clean() {
      if (!copy?.kept) return null;
      const status = await git(copy.directory, ["status", "--porcelain"]);
      return status.ok && !status.stdout.trim();
    },
    async archive() {
      await within("workspaces.archive", paseo.workspaces.archive(workspaceId));
    },
    dropBranch: async () => (copy?.made ? dropMadeBranch(git, copy.made) : null),
  };
}

const watches = new Map<string, { at: number; outcome: Outcome | null }>();

function watch(agentId: string, title: string, deps: WatchDeps, input: WatchInput): void {
  for (const [id, old] of watches) if (Date.now() - old.at > WATCH_KEEP_MS) watches.delete(id);
  const entry: { at: number; outcome: Outcome | null } = { at: Date.now(), outcome: null };
  watches.set(agentId, entry);
  void watchStart(deps, input).then(
    (outcome) => {
      if (outcome.state === "failed")
        console.error(`[dispatch] ${title}: failed to start (${outcome.error.code})${outcome.error.detail ? `: ${outcome.error.detail}` : ""}`);
      Object.assign(entry, { at: Date.now(), outcome });
    },
    (caught: unknown) => {
      console.error(`[dispatch] ${title}: error while watching it start: ${errorText(caught)}`);
      Object.assign(entry, { at: Date.now(), outcome: { state: "ok" } });
    },
  );
}

export async function watchDispatch({ agentId }: RpcInput<typeof dispatchWatchRpc>): Promise<RpcOutput<typeof dispatchWatchRpc>> {
  const entry = watches.get(agentId);
  if (!entry) return { state: "ok", error: null };
  if (!entry.outcome) return { state: "watching", error: null };
  return entry.outcome.state === "failed" ? { state: "failed", error: entry.outcome.error } : { state: "ok", error: null };
}

// ---------- 一步的工作副本 ----------

/**
 * 这一步要开工作副本的分支：重派、接手的用 pg 在按钮上给的没合的分支，没给的（需求那行只给第一个能接手的步）和开工的
 * 用 pg step show 列的分支；重派、接手只要没合的（step show 的 state：doing 没合，merged 合了，done 合了且部署或不用部署）。
 */
async function branchesOf(project: PortfolioProject, target: Target, kind: StepKind, lang?: PgLang): Promise<StepBranch[]> {
  if (kind !== "start" && target.branches.length) return target.branches;
  const shown = JSON.parse(await runPg(["step", "show", target.step ?? "", "--json", "--config", project.config], undefined, lang)) as {
    branches?: { repo: string; branch: string; state?: string | null }[];
  };
  return (shown.branches ?? [])
    .filter((b) => kind === "start" || (b.state !== "merged" && b.state !== "done"))
    .map(({ repo, branch }) => ({ repo, branch }));
}

function workspaceDeps(paseo: Paseo, git: Deps["git"]): Deps {
  return {
    git,
    realpath: (path) => realpath(path).catch(() => path),
    async projects() {
      return (await within("projects.list", paseo.projects.list())).projects;
    },
    async openProject(root) {
      return (await within("workspaces.open", paseo.workspaces.open(root))).projectId;
    },
    async workspaces(projectId) {
      const out = [];
      let cursor: string | undefined;
      do {
        const page = await within(
          "workspaces.list",
          paseo.workspaces.list({ filter: { projectId }, page: { limit: 200, ...(cursor ? { cursor } : {}) } }),
        );
        out.push(...page.entries.map((w) => ({ id: w.id, directory: w.workspaceDirectory ?? null })));
        cursor = page.pageInfo.nextCursor ?? undefined;
      } while (cursor);
      return out;
    },
    async create(source: WorkspaceSource, title) {
      const made = await within("workspaces.create", paseo.workspaces.create({ source, title }), CREATE_TIMEOUT_MS);
      return { id: made.id, directory: made.directory };
    },
    ref: (id, directory) => ({ id, directory }),
    async archive(id) {
      await within("workspaces.archive", paseo.workspaces.archive(id));
    },
  };
}

async function openForStep(paseo: Paseo, board: typeof dispatchBoard, project: PortfolioProject, target: Target, kind: StepKind, lang?: PgLang) {
  let branches: StepBranch[];
  try {
    branches = await board.branchesOf(project, target, kind, lang);
  } catch (caught) {
    return problem("step-branches-failed", {}, problemReason(pgProblem(caught)));
  }
  const opened = await openStepWorkspace(workspaceDeps(paseo, board.git), {
    root: project.root,
    branches,
    repos: project.repos,
    slug: target.step ?? "",
    base: project.main,
    title: target.title,
  });
  if ("code" in opened) return opened;
  const { main } = opened;
  return {
    workspace: opened.workspace,
    created: opened.created,
    made: opened.made,
    worktree: {
      directory: opened.directory,
      repo: main.repo,
      branch: main.branch,
      atRoot: main.shared === project.root,
      kept: opened.kept,
      others: branches.filter((b) => b.repo !== main.repo || b.branch !== main.branch),
    },
  };
}

type Created = Awaited<ReturnType<Awaited<ReturnType<Paseo["workspaces"]["create"]>>["agents"]["create"]>>;
type Snapshot = NonNullable<Awaited<ReturnType<Created["refresh"]>>>["agent"];

function agentSettings(snapshot: Snapshot) {
  const runtime = snapshot.runtimeInfo;
  return {
    provider: snapshot.provider,
    model: runtime?.model ?? snapshot.model,
    thinkingOptionId: runtime?.thinkingOptionId ?? snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId ?? null,
    currentModeId: runtime?.modeId ?? snapshot.currentModeId ?? null,
  };
}

/**
 * 会话建好了，读回它实际在用的模型、思考强度、权限模式核一遍；对不上的每样一条、读不回一条给界面（mismatch）。
 * seen 是最后读到的样子：已经出错、关了的由调用方当场收拾。
 */
async function readBack(agent: Created, expected: Expected, title: string): Promise<{ seen: Seen | null; mismatch: Problem[] | null }> {
  let snapshot: Snapshot | null = null;
  try {
    snapshot = (await within("agent.refresh", agent.refresh()))?.agent ?? null;
    // 刚建好还在起：实际生效的设置（runtimeInfo）要等提供方的会话起来才有；出错、关了的不用等
    const settled = () =>
      snapshot !== null &&
      (snapshot.status === "error" ||
        snapshot.status === "closed" ||
        (snapshot.status !== "initializing" && Boolean(snapshot.runtimeInfo?.model)));
    for (let i = 1; i < READ_BACK_TRIES && !settled(); i++) {
      await new Promise((resolve) => setTimeout(resolve, READ_BACK_GAP_MS));
      snapshot = (await within("agent.refresh", agent.refresh()))?.agent ?? snapshot;
    }
    if (!snapshot) return { seen: null, mismatch: [problem("readback-failed")] };
    const seen = seenOf(snapshot);
    if (startFailed(seen)) return { seen, mismatch: null };
    // 优先比实际生效的（runtimeInfo、effectiveThinkingOptionId）；还没有的退回建时记下的
    const mismatch = compareReadBack(expected, agentSettings(snapshot));
    if (mismatch) console.error(`[dispatch] ${title}: settings read back differently: ${mismatch.map((m) => JSON.stringify(m.params)).join("; ")}`);
    return { seen, mismatch };
  } catch (caught) {
    return { seen: snapshot && seenOf(snapshot), mismatch: [problem("readback-failed", {}, toProblem(caught).detail)] };
  }
}

// ---------- 回话 ----------

/**
 * pg 记的是提供方的会话号（Claude 的会话号、Codex 的线程号），Paseo 的会话把它存在
 * persistence（sessionId、nativeHandle）、runtimeInfo 里。
 */
export async function findReply(
  { sessionId }: RpcInput<typeof replyRpc>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof replyRpc>> {
  try {
    let cursor: string | undefined;
    do {
      const page = await within(
        "agents.list",
        paseo.agents.list({
          filter: { includeArchived: true, includeBackground: true },
          page: { limit: 200, ...(cursor ? { cursor } : {}) },
        }),
      );
      const hit = page.entries.find(
        ({ agent }) =>
          agent.id === sessionId ||
          agent.persistence?.sessionId === sessionId ||
          agent.persistence?.nativeHandle === sessionId ||
          agent.runtimeInfo?.sessionId === sessionId,
      );
      // 页面那头会在前面写「跳不到会话「名字」：」，这里不再带名字
      if (hit)
        return hit.agent.archivedAt
          ? { agentId: null, error: problem("session-archived") }
          : { agentId: hit.agent.id, error: null };
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    return { agentId: null, error: problem("session-not-found") };
  } catch (caught) {
    return { agentId: null, error: toProblem(caught) };
  }
}
