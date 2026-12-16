import { setTimeout as sleep } from "node:timers/promises";
import { defineAgentTool, type AgentToolContext, type AgentToolResult, type PluginHookAgent, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  ADVANCE_DEPLOY, ADVANCE_DONE, advanceInProgress, autoDeployTiming, discussionOpen, dispatchedBy, isAutoSession, isGroupSession, isPlanKind, labelIdeas, type Layers, openAdvance,
  plannerMode, PLUGIN_LABEL, runningBackground, sessionActive, sessionWaiting, type SessionActivity, type StepRow, stepRowsOf,
} from "../shared/board";
import { type Problem, problem } from "../shared/problem";
import {
  asapDeploy, asapFinishNeedsDeploy, commitHash, deployAttempt, deployAttemptEnded, deployBoardProblem, deploymentHolder, deployPending, deploySteps,
  deploySucceeded, type DeployAttempt, type Heads, merged, nextIncident, occupied, pendingDeploySteps,
} from "./autodeploy";
import { freshData, projectOf, readStep } from "./board";
import { dispatchClarificationFromGroup, dispatchFromPlanner, listWorkSessions, providerSubagents, withDeployLock, within } from "./dispatch";
import { findTarget, isProblem } from "./guard";
import { projectLang } from "./i18n/lang";
import { autoDeployMessage, clarificationMessage, finishCleanupMessage, finishMessage, type FinishRefusal, type TurnFact, turnMessage } from "./i18n/planner";
import { git, toProblem } from "./pg";
import type { PortfolioProject } from "./projects";

const CALLBACK_GRACE_MS = 5_000;
const BACKGROUND_CALLBACK_TIMEOUT_MS = 60_000;
const defaults = {
  freshData, projectOf, readStep, dispatchFromPlanner, git, claimTimeoutMs: 180_000, pollMs: 2_000,
  now: () => performance.now(),
  schedule(run: () => Promise<void>, delay: number) {
    const timer = setTimeout(() => void run(), delay);
    return () => clearTimeout(timer);
  },
};
type Deps = typeof defaults;
type Paseo = AgentToolContext["paseo"];
type AgentRef = ReturnType<Paseo["agents"]["ref"]>;
type Agent = NonNullable<Awaited<ReturnType<AgentRef["refresh"]>>>["agent"];
type WorkSessions = Awaited<ReturnType<typeof listWorkSessions>>;

async function mainHeads(deps: Deps, project: PortfolioProject | null): Promise<Heads> {
  if (!project) return {};
  const repos = project.repos.length ? project.repos : [{ name: ".", path: project.root }];
  const remote = `refs/remotes/origin/${project.main}`;
  const local = `refs/heads/${project.main}`;
  return Object.fromEntries(await Promise.all(repos.map(async ({ name, path }) => {
    const { ok, stdout } = await deps.git(path, ["for-each-ref", "--format=%(refname) %(objectname)", remote, local]);
    if (!ok) return [name, null];
    const refs = new Map(stdout.trim().split("\n").map((line) => {
      const [ref, hash] = line.split(" ", 2);
      return [ref, hash];
    }));
    return [name, commitHash.safeParse(refs.get(remote) ?? refs.get(local)).data ?? null];
  })));
}

function sameHeads(previous: Heads, current: Heads): boolean {
  const entries = Object.entries(previous);
  return entries.length === Object.keys(current).length
    && entries.every(([repo, hash]) => Object.hasOwn(current, repo) && current[repo] === hash);
}

function result(value: { ok: boolean } & Record<string, unknown>): AgentToolResult {
  return { text: JSON.stringify(value), ...(value.ok ? {} : { isError: true }) };
}

function refused(code: string) {
  return result({ ok: false, error: problem(code) });
}

async function snapshot(ref: AgentRef): Promise<Agent | null> {
  return (await within("agent.refresh", ref.refresh()))?.agent ?? null;
}

async function projectAgents(paseo: Paseo, project: string): Promise<Agent[]> {
  const { roots } = await listWorkSessions(paseo);
  return [...roots.values()].filter((agent) => !agent.background && agent.labels["pg.project"] === project && agent.labels["pg.plugin"] === PLUGIN_LABEL);
}

function dispatchedDeploy(agent: Agent, planner: Agent): boolean {
  return agent.labels["pg.kind"] === "deploy" && dispatchedBy(agent, planner);
}

function boardStep(data: Layers, project: string, step: string) {
  return stepRowsOf(data.project_details.find((row) => row.id === project)).find((row) => row.step === step);
}

function resolvedInbox(data: Layers, project: string, agents: readonly SessionActivity[]) {
  const items = data.project_details.find(({ id }) => id === project)?.resolved.items ?? [];
  const reqs = new Set<string>();
  const steps = new Set<string>();
  let allHeld = false;
  // 讨论会话没归档、没关闭（含空闲）就占着它那件事
  const discussed = new Set(agents.filter(discussionOpen).map(({ labels }) => labels["pg.inbox"]));
  for (const { labels } of agents.filter(occupied)) {
    const kind = labels["pg.kind"];
    if (kind === "digest" || kind === "sync" || kind === "review") {
      allHeld = true;
      break;
    }
    if (kind === "clarify" || kind === "detail") {
      const req = labels["pg.req"];
      const step = labels["pg.step"];
      if (req) reqs.add(req);
      if (step) steps.add(step);
    } else if (kind === "promote" && labels["pg.candidate"]) {
      steps.add(labels["pg.candidate"]);
    }
  }
  return items.map(({ id, kind, blocks, resolved_at, refs }) => ({
    id, kind, blocks, resolved_at,
    held: allHeld || discussed.has(id) || refs.some(({ req, step }) => (req !== null && reqs.has(req)) || (step !== null && steps.has(step))),
  }));
}

type Claim = "claimed" | "merged" | "waiting" | "stopped" | "unclaimed";

function claimedBy(row: StepRow | undefined, id: string): boolean {
  // 开工作副本也能占位，只有 pg take / start 的会话绑定能确认领步。
  return row?.claimed === true && row.sessions.some((s) => s.source === "paseo" && s.match === "binding" && s.id === id);
}

async function waitForClaim(deps: Deps, paseo: Paseo, id: string, project: string, step: string, signal: AbortSignal): Promise<Claim> {
  const until = Date.now() + deps.claimTimeoutMs;
  while (!signal.aborted && Date.now() < until) {
    const observed = await within("claim status", Promise.all([deps.freshData(), listWorkSessions(paseo)]), Math.max(1, until - Date.now()))
      .catch(() => null);
    if (observed) {
      const [fresh, { roots }] = observed;
      const agent = roots.get(id);
      const row = "data" in fresh ? boardStep(fresh.data, project, step) : undefined;
      if (merged(row)) return "merged";
      if (agent && sessionWaiting(agent)) return "waiting";
      if (claimedBy(row, id)) return "claimed";
      if (!agent || !sessionActive(agent)) return "stopped";
    }
    await sleep(Math.max(0, Math.min(deps.pollMs, until - Date.now())), undefined, { signal }).catch(() => undefined);
  }
  return "unclaimed";
}

type ArchiveEntry = { workspaceId: string; kind: "deploy" | "step"; step: string | null; titles: string[] };

async function archiveWorkspace(
  deps: Deps, paseo: Paseo, planner: Agent, step: string | undefined, workspaceId: string, archiving: Set<string>,
  mode: "manual" | "finish" = "manual",
): Promise<Problem | null> {
  if (workspaceId === planner.workspaceId) return problem("archive-planner-workspace");
  const ref = paseo.workspaces.ref(workspaceId);
  const directory = step ? (await within("workspace.refresh", ref.refresh()))?.workspaceDirectory : null;
  if (step && !directory) return problem("archive-worktree-unreadable");
  const readMembers = async () => {
    const tree = await listWorkSessions(paseo);
    const members = tree.members.filter((a) => a.workspaceId === workspaceId);
    const rootOf = (a: Agent) => tree.roots.get(tree.owners.get(a.id) ?? a.id) ?? a;
    const owns = (a: Agent) => step ? a.labels["pg.step"] === step && dispatchedBy(a, planner) : dispatchedDeploy(a, planner);
    if (step ? !members.some(owns) : !members.length) return problem(step ? "archive-step-not-dispatched" : "archive-deploy-not-dispatched");
    if ((!step || mode === "finish") && !members.every((a) => owns(rootOf(a)))) return problem("archive-workspace-shared");
    if (members.some((a) => sessionActive(rootOf(a)) || sessionWaiting(rootOf(a)))) return problem("archive-session-active");
    return members;
  };
  let members = await readMembers();
  if ("code" in members) return members;
  if (directory) {
    const status = await deps.git(directory, ["status", "--porcelain", "--untracked-files=all"]);
    if (!status.ok) return problem("archive-worktree-unreadable");
    if (status.stdout.trim()) return problem("archive-worktree-dirty");
    members = await readMembers();
    if ("code" in members) return members;
  }
  for (const member of members) archiving.add(member.id);
  let archived = false;
  try {
    const { error } = await within("workspaces.archive", ref.archive());
    archived = !error;
    return error ? problem("archive-failed", {}, error) : null;
  } catch (caught) {
    if (step && mode === "manual") throw caught;
    return problem("archive-failed", {}, toProblem(caught).detail);
  } finally {
    if (!archived) for (const member of members) archiving.delete(member.id);
  }
}

// 原生父子关系会让 Paseo 级联归档。只解开仍挂在本轮名下的步骤，pg.advance 继续标识派发归属。
async function detachRemainingSteps(paseo: Paseo, planner: Agent, dispatched: Agent[], archived: ArchiveEntry[]) {
  const archivedIds = new Set(archived.map(({ workspaceId }) => workspaceId));
  const attached = (a: SessionActivity) => !a.archivedAt
    && (a.parentAgentId === planner.id || a.labels["paseo.parent-agent-id"] === planner.id);
  const failed = [];
  for (const agent of dispatched) {
    const { id, workspaceId, title, labels } = agent;
    const step = labels["pg.step"];
    if (!step || (workspaceId && archivedIds.has(workspaceId)) || !attached(agent)) continue;
    // 归档期间可能已手动分离。读不到新状态时仍尝试分离，失败也不能当作已分离。
    let ref: AgentRef | undefined;
    try {
      ref = paseo.agents.ref(id);
      const current = await snapshot(ref).catch(() => null);
      if (current && !attached(current)) continue;
      await within("agent.detach", ref.detach());
    } catch (caught) {
      const current = ref && await snapshot(ref).catch(() => null);
      if (current && !attached(current)) continue;
      failed.push({ agentId: id, title: title || id, step, error: toProblem(caught) });
    }
  }
  return failed;
}

function callbackFact(step: StepRow | undefined, agent: Agent): TurnFact {
  if (!agent.labels["pg.step"]) return sessionWaiting(agent) ? "deploy-waiting" : "deploy";
  if (merged(step)) return "merged";
  if (sessionWaiting(agent)) return "waiting";
  if (step?.mark === "paused" && step.paused_at !== null) return "paused";
  if (!step) return "unreadable";
  return step.claimed ? "claimed" : "unclaimed";
}

export function registerPlannerTools(server: PluginServerContext, overrides: Partial<Deps> = {}) {
  const deps = { ...defaults, ...overrides };
  // 同一个推进会话一次只执行一个写操作，派下一步须等前一步的领步结果。
  const mutating = new Set<string>();
  const archiving = new Set<string>();
  const callbacks = registerAdvanceCallbacks(server, deps, archiving);
  function tool<S extends z.ZodType>(
    name: string, description: string, input: S, audience: "planning" | "advance" | "group",
    run: (input: z.output<S>, ctx: AgentToolContext, planner: Agent, project: string) => Promise<AgentToolResult>,
  ) {
    const advanceOnly = audience === "advance";
    return defineAgentTool({
      name, description, input,
      async execute(input, ctx) {
        callbacks.setPaseo(ctx.paseo);
        const id = ctx.agent.id;
        if (advanceOnly && mutating.has(id)) return refused("planner-tool-busy");
        if (advanceOnly) mutating.add(id);
        try {
          const planner = await snapshot(ctx.paseo.agents.ref(id));
          const project = planner?.labels["pg.project"];
          if (!planner || planner.archivedAt || planner.status === "closed" || !project) return refused("planner-tool-unavailable");
          const mode = plannerMode(planner.labels);
          const allowed = audience === "group" ? isGroupSession(planner.labels) : mode === "advance" || (audience === "planning" && mode === "organize");
          if (!allowed) return refused("planner-tool-unavailable");
          return await run(input, ctx, planner, project);
        } catch (caught) {
          return result({ ok: false, error: toProblem(caught) });
        } finally {
          if (advanceOnly) mutating.delete(id);
        }
      },
    });
  }

  const sessions = tool("pg_sessions", "List active planning sessions and sessions dispatched by this run. In dispatched, claimed confirms a step claim bound to that session. Null means the step could not be read or the session is for deployment. During an open advance, resolved lists inbox replies and completed to-dos waiting to be digested. Items marked held are handled by an active specialist session. The stopped field lists claimed steps stopped without merging. Hold those steps for this run and record the reason.",
    z.strictObject({}), "planning", async (_input, { paseo }, planner, project) => {
      const [agents, board] = await Promise.all([
        projectAgents(paseo, project),
        openAdvance(planner) ? deps.freshData() : null,
      ]);
      const planning = agents.filter((a) => isPlanKind(a.labels["pg.kind"])
        && (plannerMode(a.labels) === "advance" ? advanceInProgress(a, agents) : occupied(a)));
      const active = new Set(agents.filter(occupied).map((a) => a.labels["pg.step"]));
      const stopped = board && "error" in board ? null : (board?.data.overview.waiting ?? []).flatMap((w) =>
        w.project === project && w.step && w.code === "stopped-unmerged" && w.stopped && !active.has(w.step)
          ? [{ step: w.step, ...w.stopped }]
          : []);
      const timing = openAdvance(planner) ? autoDeployTiming(planner.labels) : null;
      const data = board && "data" in board && !deployBoardProblem(board.data, project) ? board.data : null;
      const steps = new Map(stepRowsOf(data?.project_details.find(({ id }) => id === project)).map((row) => [row.step, row]));
      const attempt = deployAttempt(planner);
      const autoDeploy = timing === "end" ? { timing } : timing === "asap" && data ? asapDeploy(data, project, agents) : null;
      return result({
        ok: true,
        planning: planning.map(({ id, labels, title }) => ({
          id, title, kind: labels["pg.kind"], req: labels["pg.req"] ?? null, step: labels["pg.step"] ?? null,
          ideas: labelIdeas(labels["pg.idea"]), candidate: labels["pg.candidate"] ?? null, inbox: labels["pg.inbox"] ?? null,
        })),
        dispatched: agents.filter((a) => dispatchedBy(a, planner)).map((a) => {
          const step = a.labels["pg.step"] ?? null;
          const row = step ? steps.get(step) : undefined;
          const waiting = sessionWaiting(a);
          const active = sessionActive(a);
          const status = waiting ? "waiting" : active && a.status !== "initializing" ? "running" : a.status;
          return { id: a.id, step, kind: a.labels["pg.kind"], status, waiting, active, claimed: row ? claimedBy(row, a.id) : null };
        }),
        stopped,
        resolved: data ? resolvedInbox(data, project, agents) : null,
        autoDeploy,
        deploy: attempt ? { ...attempt, succeeded: deploySucceeded(attempt, data, project, agents) } : null,
      });
    });

  const dispatch = tool("pg_dispatch", "Start or resume a step. Wait for a step claim before dispatching again. If Plugin stopped interrupts a step dispatch, check pg_sessions for the session and its claim before deciding the result.",
    z.strictObject({ kind: z.enum(["start", "resume"]), step: z.string().min(1) }), "advance",
    async ({ kind, step }, { paseo, signal }, planner, project) => {
      if (!openAdvance(planner)) return refused("advance-finished");
      const attempt = deployAttempt(planner);
      if (attempt?.inProgress) return refused("deploy-unfinished");
      const repair = autoDeployTiming(planner.labels) === "asap" && attempt && !attempt.repairs.includes(step)
        && deployAttemptEnded(attempt, await projectAgents(paseo, project)) ? attempt : null;
      const sent = await deps.dispatchFromPlanner({ kind, step, project }, paseo, planner.id);
      if (!sent.ok || !sent.agentId) return result({ ...sent });
      if (repair) {
        await within("agent.setMetadata", paseo.agents.ref(planner.id).setMetadata({
          [ADVANCE_DEPLOY]: { ...repair, repairs: [...repair.repairs, step] },
        }));
      }
      const claim = await waitForClaim(deps, paseo, sent.agentId, project, step, signal);
      const ok = claim === "claimed" || claim === "merged";
      return result({ ...sent, ok, claim, error: ok ? null : problem(`step-claim-${claim}`) });
    });

  const deploy = tool("pg_deploy", "Call start before running each automatic deployment in the shared checkout, then always call finish to record its outcome. Pass error to finish when deployment or a required check fails.",
    z.strictObject({ action: z.enum(["start", "finish"]), error: z.string().min(1).max(500).optional() }), "advance",
    async ({ action, error }, { paseo }, planner, project) => {
      if (!openAdvance(planner)) return refused("advance-finished");
      const timing = autoDeployTiming(planner.labels);
      if (!timing) return refused("autodeploy-not-selected");
      const previous = deployAttempt(planner);
      const readBoard = async () => {
        const fresh = await deps.freshData();
        return "error" in fresh ? fresh.error : deployBoardProblem(fresh.data, project) ?? fresh.data;
      };
      const otherAgents = async () => (await projectAgents(paseo, project)).filter(({ id }) => id !== planner.id);
      const remember = (attempt: DeployAttempt) =>
        within("agent.setMetadata", paseo.agents.ref(planner.id).setMetadata({ [ADVANCE_DEPLOY]: attempt }));
      if (action === "finish") {
        if (!previous?.inProgress) return refused("deploy-not-started");
        const data = await readBoard();
        if ("code" in data) return result({ ok: false, error: data });
        const agents = await otherAgents();
        const closed = { ...previous, inProgress: false };
        const cleared = deploySucceeded(closed, data, project, agents) === true;
        const attempt = { ...closed, error: error ?? (cleared ? null : "deploy-pending") };
        await remember(attempt);
        const autoDeploy = timing === "asap" ? asapDeploy(data, project, agents) : { timing };
        return result({ ok: true, deploy: { ...attempt, succeeded: attempt.error === null },
          pending: pendingDeploySteps(data, project), autoDeploy });
      }
      if (error !== undefined) return refused("planner-deploy-input");
      const started = await withDeployLock(project, async () => {
        const data = await readBoard();
        if ("code" in data) return data;
        if (data.project_details.find(({ id }) => id === project)?.deploy_auto !== true) return problem("autodeploy-not-available");
        const agents = await otherAgents();

        // 进程中断后重试时，按先收口再开一趟的结果记账。
        const settled = previous?.inProgress ? { ...previous, inProgress: false } : previous;
        const succeeded = deploySucceeded(settled, data, project, agents);
        if (timing === "asap") {
          if (!asapDeploy(data, project, agents).ready) return problem("autodeploy-not-ready");
          if (succeeded === false && settled && settled.incident >= 2) return problem("autodeploy-exhausted");
        } else {
          const holder = deploymentHolder(agents, project);
          if (holder) return problem("session-running", { title: holder.title ?? holder.id });
          const target = findTarget(data, { kind: "deploy", project });
          if (isProblem(target)) return target;
        }
        const heads = await mainHeads(deps, await deps.projectOf(project));
        const steps = deploySteps(data, project);
        const attempt: DeployAttempt = {
          v: 1, n: (previous?.n ?? 0) + 1, at: new Date().toISOString(), heads, agentId: null, error: null,
          pending: steps.map(({ step }) => step), incident: nextIncident(settled, succeeded), repairs: [], inline: true, inProgress: true,
        };
        await remember(attempt);
        return { deploy: attempt, steps };
      });
      if (!("code" in started)) return result({ ok: true, ...started });
      if (timing === "asap") {
        const code = started.code === "dispatch-busy" ? "autodeploy-not-ready" : started.code;
        if (code === "autodeploy-not-ready" || code === "autodeploy-exhausted") {
          const lang = projectLang((await deps.projectOf(project).catch(() => null))?.language);
          return result({ ok: false, error: problem(code), message: autoDeployMessage(lang, code) });
        }
      }
      return result({ ok: false, error: started });
    });

  const clarify = tool("pg_dispatch", "Open a separate clarification session for each requirement the Owner chose. Use the short IDs of requirements you created in this session. Pass auto: true only in an auto Group & Promote session, to open auto-clarification sessions.",
    z.strictObject({ kind: z.literal("clarify"), reqs: z.array(z.string().min(1)).min(1), auto: z.literal(true).optional() }), "group",
    async ({ reqs, auto }, { paseo, signal }, group, project) => {
      const lang = projectLang((await deps.projectOf(project))?.language);
      // 自动澄清会话只能由勾了自动立项派出的归类会话开
      if (auto && !isAutoSession(group.labels)) {
        const error = problem("group-auto-not-selected");
        return result({ ok: false, error, message: clarificationMessage(lang, error, false) });
      }
      const results = [];
      for (const req of reqs) {
        const sent = signal.aborted
          ? { ok: false, error: problem("group-clarify-cancelled"), title: null, agentId: null, mismatch: null }
          : await dispatchClarificationFromGroup(req, group, paseo, deps, auto === true);
        results.push({ req, ...sent, message: clarificationMessage(lang, sent.error, Boolean(sent.mismatch?.length)) });
      }
      return result({ ok: results.every((sent) => sent.ok), results });
    });

  const archive = tool("pg_archive", "Archive this run's idle workspaces for a merged step with a clean worktree.",
    z.strictObject({ step: z.string().min(1) }),
    "advance", async ({ step }, { paseo }, planner, project) => {
      const agents = await projectAgents(paseo, project);
      const owned = agents.filter((a) => a.labels["pg.step"] === step && dispatchedBy(a, planner));
      const workspaces = new Set(owned.flatMap((a) => a.workspaceId ? [a.workspaceId] : []));
      if (!workspaces.size) return refused("archive-step-not-dispatched");
      const row = await deps.readStep(project, step);
      if (row.step !== step || !merged(row)) return refused("archive-step-not-merged");
      const archived: string[] = [];
      const refusedWorkspaces: { workspaceId: string; error: Problem }[] = [];
      for (const workspaceId of workspaces) {
        const error = await archiveWorkspace(deps, paseo, planner, step, workspaceId, archiving).catch(toProblem);
        if (error) refusedWorkspaces.push({ workspaceId, error });
        else archived.push(workspaceId);
      }
      return result({ ok: !refusedWorkspaces.length, archived, refused: refusedWorkspaces });
    });

  const finish = tool("pg_finish", "Finish this run after its sessions settle, outstanding inbox replies and completed to-dos are digested, and any pending automatic deployment has been attempted. Archive eligible workspaces, detach the remaining step sessions and report any failures.",
    z.strictObject({}), "advance", async (_input, { paseo }, planner, project) => {
      const attempt = deployAttempt(planner);
      if (attempt?.inProgress) return refused("deploy-unfinished");
      const timing = autoDeployTiming(planner.labels);
      const refuse = async (code: FinishRefusal, params: Problem["params"] = {}, detail?: string | null) => {
        const lang = projectLang((await deps.projectOf(project).catch(() => null))?.language);
        return result({ ok: false, error: problem(code, params, detail), message: finishMessage(lang, code, params, timing) });
      };
      const busyDispatched = (agents: Agent[]) => agents.filter(occupied).map((a) => a.title || a.id).join(", ");
      const agents = await projectAgents(paseo, project);
      const dispatched = agents.filter((a) => dispatchedBy(a, planner));
      const active = busyDispatched(dispatched);
      if (active) return refuse("finish-sessions-active", { sessions: active });

      const fresh = await deps.freshData().catch((caught) => ({ error: toProblem(caught) }));
      const data = "data" in fresh ? fresh.data : null;
      const boardError = "error" in fresh ? problem("board-unavailable", {}, fresh.error.detail) : deployBoardProblem(fresh.data, project);
      if (timing && (!data || boardError)) return refuse("finish-board-unavailable", {}, boardError?.detail);

      const projectRow = data?.projects.find((row) => row.id === project);
      if (data && !boardError && !projectRow?.plan_sync?.conflict) {
        const items = resolvedInbox(data, project, agents).filter(({ held }) => !held).map(({ id }) => id);
        if (items.length) return refuse("finish-inbox-resolved", { items: items.join(", ") });
      }

      const succeeded = deploySucceeded(attempt, boardError ? null : data, project, agents);
      if (timing && data) {
        if (timing === "asap") {
          if (asapFinishNeedsDeploy(data, project, agents, attempt, succeeded)) return refuse("finish-deploy-pending");
        } else if (!isProblem(findTarget(data, { kind: "deploy", project }))
          && (!attempt || !sameHeads(attempt.heads, await mainHeads(deps, await deps.projectOf(project))))) {
          return refuse("finish-deploy-pending");
        }
      }
      const activeNow = busyDispatched((await projectAgents(paseo, project)).filter((a) => dispatchedBy(a, planner)));
      if (activeNow) return refuse("finish-sessions-active", { sessions: activeNow });
      await within("agent.setMetadata", paseo.agents.ref(planner.id).setMetadata({ [ADVANCE_DONE]: true }));

      const candidates = dispatched.flatMap(({ workspaceId, labels, title, id }) => {
        const deploy = labels["pg.kind"] === "deploy";
        const step = deploy ? null : labels["pg.step"] || null;
        return workspaceId && (deploy || step) ? [{ workspaceId, step, title: title || id }] : [];
      });
      const pending = data && deployPending(data, project) && succeeded !== true;
      const targets = new Map<string, ArchiveEntry>();
      for (const { workspaceId, step, title } of candidates) {
        if (data && !boardError && (step ? !merged(boardStep(data, project, step)) : pending)) continue;
        const entry = targets.get(workspaceId);
        if (entry) entry.titles.push(title);
        else targets.set(workspaceId, { workspaceId, kind: step ? "step" : "deploy", step, titles: [title] });
      }
      const archived: ArchiveEntry[] = [];
      const unarchived: (ArchiveEntry & { error: Problem })[] = [];
      for (const entry of targets.values()) {
        const error = boardError ?? await archiveWorkspace(
          deps, paseo, planner, entry.step ?? undefined, entry.workspaceId, archiving, "finish",
        ).catch(toProblem);
        if (error) unarchived.push({ ...entry, error });
        else archived.push(entry);
      }
      const detachFailed = await detachRemainingSteps(paseo, planner, dispatched, archived);
      const summary = { ok: true, archived, unarchived, ...(detachFailed.length ? { detachFailed } : {}) };
      if (!unarchived.length && !detachFailed.length) return result(summary);
      const lang = projectLang(projectRow?.language ?? (await deps.projectOf(project).catch(() => null))?.language);
      return result({ ...summary, message: finishCleanupMessage(lang, unarchived, detachFailed) });
    });

  const removeOpen = server.addHook("agent.open.before", async ({ request }, ctx) => {
    try {
      callbacks.setPaseo(ctx?.paseo);
      if (isGroupSession(request.labels) && request.labels["pg.project"]) {
        return { ...request, tools: [...request.tools, clarify] };
      }
      const mode = plannerMode(request.labels);
      if (mode !== "organize" && mode !== "advance") return;
      const tools = mode === "advance" ? [sessions, dispatch, deploy, archive, finish] : [sessions];
      return { ...request, tools: [...request.tools, ...tools] };
    } catch (caught) {
      console.error("[planner-tools] agent.open.before failed", caught);
    }
  });

  return { setPaseo: callbacks.setPaseo, stop: () => { removeOpen(); callbacks.stop(); } };
}

function registerAdvanceCallbacks(server: PluginServerContext, deps: Deps, archiving: Set<string>) {
  type AgentId = string;
  type Timer = { cancel: () => void };
  type PendingTurn = { descendants?: Set<AgentId>; backgroundUntil?: number; timer?: Timer };
  const pending = new Map<AgentId, PendingTurn>();
  let terminalVersion = 0;
  let host: Paseo | undefined;
  let release: (() => void) | undefined;
  let stopped = false;

  function clear(id: string) {
    pending.get(id)?.timer?.cancel();
    pending.delete(id);
  }

  function reset() {
    if (host) providerSubagents(host).clear();
    for (const id of pending.keys()) clear(id);
  }

  function setPaseo(paseo: Paseo | undefined) {
    if (!paseo || stopped || host === paseo) return;
    release?.();
    release = undefined;
    reset();
    host = paseo;
    try {
      const observation = paseo.observeEvents?.(["agent.provider_subagents.update"]);
      if (!observation) return;
      let connected = false;
      const off = observation.subscribe({
        snapshot() {
          if (connected && host === paseo) reset();
          connected = true;
        },
        async update(message) {
          if (stopped || host !== paseo || message.type !== "agent.provider_subagents.update") return;
          const change = providerSubagents(paseo).update(message.payload);
          if (change?.stopped) await subagentEnded(paseo, change.parentId, true);
        },
        error() {
          if (stopped || host !== paseo) return;
          if (connected) reset();
          else providerSubagents(paseo).clear();
        },
      });
      release = () => { off(); void observation.release(); };
    } catch (caught) {
      console.info("[planner-tools] provider subagent events unavailable", caught);
    }
  }

  function dispatchInfo(child: Agent) {
    const { "pg.advance": planner, "pg.project": project, "pg.step": step, "pg.kind": kind } = child.labels;
    return !child.background && child.labels["pg.plugin"] === PLUGIN_LABEL && planner && project && (step || kind === "deploy")
      ? { planner, project, step } : null;
  }

  async function sendCallback(paseo: Paseo, child: Agent, mode: "turn" | "archive" | "delayed" | "merged-only", valid: () => boolean) {
    const info = dispatchInfo(child);
    if (!info) return;
    const { planner: parentId, project, step } = info;
    const fresh = await deps.freshData();
    if (!valid()) return;
    const data = "data" in fresh ? fresh.data : null;
    const row = step && data ? boardStep(data, project, step) : undefined;
    if (mode === "merged-only" && !merged(row)) return "wait-for-background";
    if (mode === "delayed" && merged(row)) return;
    const lang = projectLang(data?.projects.find((p) => p.id === project)?.language ?? (await deps.projectOf(project))?.language);
    const plannerRef = paseo.agents.ref(parentId);
    // 已收尾的标记在读取看板期间也可能被写入，所以最后再读规划会话。
    const planner = await snapshot(plannerRef);
    if (!valid() || !planner || !openAdvance(planner) || !dispatchedBy(child, planner)) return;
    const fact = mode === "archive" ? (step ? "archived" : "deploy-archived") : callbackFact(row, child);
    const why = fact === "paused" ? row?.paused_reason : null;
    const message = turnMessage(lang, row?.name ?? step ?? child.title ?? project, fact, why, runningBackground(child));
    await within("agent.send", plannerRef.send(message, { sourceAgentId: child.id, activeTurnBehavior: "queue" }));
  }

  function descendantsOf(tree: WorkSessions, id: string): Set<AgentId> {
    return new Set([...tree.owners].flatMap(([child, root]) => root === id ? [child] : []));
  }

  function defer(paseo: Paseo, id: string, entry: PendingTurn) {
    entry.timer?.cancel();
    const timer = { cancel: deps.schedule(async () => {
      const valid = () => pending.get(id) === entry && entry.timer === timer;
      if (!valid()) return;
      try {
        const version = terminalVersion;
        const tree = await listWorkSessions(paseo);
        if (!valid()) return;
        const child = tree.roots.get(id);
        if (child && child.status !== "closed") {
          const waitingForBackground = entry.backgroundUntil !== undefined;
          const background = runningBackground(child);
          if (background > 0 && entry.backgroundUntil !== undefined && deps.now() < entry.backgroundUntil) {
            defer(paseo, id, entry);
            return;
          }
          const blocked = waitingForBackground
            ? background <= 0 && (child.subagents?.running || child.subagents?.waitingId)
            : occupied(child);
          if (blocked) {
            entry.descendants = descendantsOf(tree, id);
            entry.timer = undefined;
            if (terminalVersion !== version) defer(paseo, id, entry);
            return;
          }
          // A background wait can be the only notification of a merge.
          await sendCallback(paseo, child, waitingForBackground ? "turn" : "delayed", valid);
        }
      } catch (caught) {
        console.error("[planner-tools] delayed turn callback failed", caught);
      } finally {
        if (valid()) clear(id);
      }
    }, CALLBACK_GRACE_MS) };
    entry.timer = timer;
  }

  async function subagentEnded(paseo: Paseo, id: string, includeSelf: boolean, parentId?: string | null) {
    const candidates = [...pending].filter(([root, entry]) => entry.descendants && (root !== id || includeSelf));
    if (!candidates.length && !parentId && !includeSelf) return;
    terminalVersion += 1;
    if (!candidates.length || (!parentId && !includeSelf && !candidates.some(([, entry]) => entry.descendants?.has(id)))) return;
    try {
      const tree = await listWorkSessions(paseo);
      const owner = tree.owners.get(id);
      for (const [rootId, entry] of candidates) {
        if (pending.get(rootId) !== entry) continue;
        if (entry.backgroundUntil !== undefined && entry.timer) continue;
        const root = tree.roots.get(rootId);
        if (!root || root.status === "closed") {
          clear(rootId);
          continue;
        }
        // 已归档的子会话可能不在新列表里，沿用上次确认过的归属。
        const related = owner === rootId || (includeSelf && rootId === id)
          || (!owner && !tree.roots.has(id) && entry.descendants?.has(id));
        if (!related) continue;
        entry.descendants = descendantsOf(tree, rootId);
        defer(paseo, rootId, entry);
      }
    } catch (caught) {
      console.error("[planner-tools] subagent completion could not be read", caught);
    }
  }

  async function onTurn({ agent }: { agent: PluginHookAgent }, { paseo }: { paseo: Paseo }) {
    if (stopped) return;
    setPaseo(paseo);
    const id = agent.id;
    clear(id);
    const entry: PendingTurn = {};
    pending.set(id, entry);
    const valid = () => pending.get(id) === entry;
    try {
      await subagentEnded(paseo, id, false, agent.parentAgentId);
      const child = await snapshot(paseo.agents.ref(id));
      if (!valid() || !child || child.archivedAt || !dispatchInfo(child)) return;
      const version = terminalVersion;
      const tree = await listWorkSessions(paseo);
      const current = tree.roots.get(id);
      if (!valid() || !current || current.status === "closed") return;
      if (runningBackground(current) > 0) {
        const until = deps.now() + BACKGROUND_CALLBACK_TIMEOUT_MS;
        const result = await sendCallback(paseo, current, "merged-only", valid);
        if (valid() && result === "wait-for-background") {
          entry.backgroundUntil = until;
          defer(paseo, id, entry);
        }
        return;
      }
      if (current.subagents?.running || current.subagents?.waitingId) {
        entry.descendants = descendantsOf(tree, id);
        // A completion can arrive during the list read, before this turn is tracked as suppressed.
        if (terminalVersion !== version) defer(paseo, id, entry);
        return;
      }
      await sendCallback(paseo, current, "turn", valid);
    } catch (caught) {
      console.error("[planner-tools] agent.turn.after failed", caught);
    } finally {
      if (valid() && !entry.descendants && !entry.timer) clear(id);
    }
  }

  function onClose(archived: boolean) {
    return async ({ agent }: { agent: PluginHookAgent }, { paseo }: { paseo: Paseo }) => {
      if (stopped) return;
      setPaseo(paseo);
      clear(agent.id);
      providerSubagents(paseo).delete(agent.id);
      const byTool = archived && archiving.delete(agent.id);
      await subagentEnded(paseo, agent.id, false, agent.parentAgentId);
      if (!archived || byTool || stopped || host !== paseo) return;
      try {
        const child = await snapshot(paseo.agents.ref(agent.id));
        if (child) await sendCallback(paseo, child, "archive", () => !stopped && host === paseo);
      } catch (caught) {
        console.error("[planner-tools] agent.archive.after failed", caught);
      }
    };
  }
  const hooks = [
    server.addHook("agent.turn.before", async ({ agent }, { paseo }) => { setPaseo(paseo); clear(agent.id); }),
    server.addHook("agent.turn.after", onTurn),
    server.addHook("agent.archive.after", onClose(true)),
    server.addHook("agent.close.after", onClose(false)),
  ];
  return { setPaseo, stop: () => {
    stopped = true;
    reset();
    release?.();
    host = undefined;
    hooks.forEach((off) => off());
  } };
}
