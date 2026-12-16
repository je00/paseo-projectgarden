import assert from "node:assert/strict";
import type { AgentToolContext, AgentToolDefinition, PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { CLARIFY_MODE_LABEL, type DeployList, type Idea, type InboxItem, layersSchema, type Requirement, type StepRow, type Waiting } from "../shared/board.ts";
import { dispatch, dispatchFromPlanner, findReply, reopenAdvance } from "../server/dispatch.ts";
import { registerPlannerTools } from "../server/planner-tools.ts";
import { problem } from "../shared/problem.ts";
import { layersInput, plugin, step, stepData } from "./fixtures.mts";

export const labels = (kind: string, extra = {}): Record<string, string> => plugin("p", kind, extra);
export const plannerLabels = (mode: string) => labels("plan", { "pg.mode": mode });
export const groupLabels = (mode: string) => labels("group", { [CLARIFY_MODE_LABEL]: mode });
type Create = Parameters<ReturnType<AgentToolContext["paseo"]["workspaces"]["ref"]>["agents"]["create"]>[0];
const model = { id: "atlas", label: "Atlas", thinkingOptions: [{ id: "low" }, { id: "high" }] };
export const modes = [{ id: "auto", label: "Auto" }, { id: "prompt", label: "Approval" }];
export const attemptKey = "pg.advance.deploy";
export const deployLabels = labels("deploy", { "pg.advance": "run" });

export function setup({ launchSteps = false } = {}) {
  // SDK refresh returns {agent}, the hook's agent payload only has identity; list returns pages of entries.
  const planner = { id: "run", title: "Plan", workspaceId: "root", labels: plannerLabels("advance"), status: "running",
    metadata: {} as Record<string, unknown>, archivedAt: null as string | null,
    provider: "test-provider", model: "older", currentModeId: "auto", thinkingOptionId: "low",
    runtimeInfo: { model: model.id, modeId: "prompt", thinkingOptionId: "high" } };
  const worker = { id: "worker", title: "Step", workspaceId: "tree", labels: labels("start", { "pg.step": "work", "pg.advance": "run" }),
    parentAgentId: null as string | null,
    status: "idle", background: false, pendingPermissions: [] as unknown[], backgroundWork: { runningCount: 0 }, archivedAt: null as string | null };
  const agents = [planner, ...(launchSteps ? [] : [worker])];
  const archived: string[] = [];
  const detached: string[] = [];
  const messages: { id: string; text: string; options: unknown }[] = [];
  const dispatched: { input: unknown; advance: string }[] = [];
  const creates: { workspaceId: string; input: Create }[] = [];
  const workspaces: Parameters<AgentToolContext["paseo"]["workspaces"]["create"]>[0][] = [];
  const workspaceTitles = new Map<string, string>();
  const state = { row: step("work", "merged"), lang: "en" as "zh" | "en", projectError: undefined as string | undefined,
    resolved: [] as InboxItem[], planSyncConflict: false, dirty: false, reads: 0, beforeRead: (_read: number): void | Promise<void> => {},
    otherSteps: [] as StepRow[], requirements: [] as Requirement[], ideas: [] as Idea[], waiting: [] as Partial<Waiting>[],
    beforeCreate: async () => {}, beforeList: () => {}, beforeSend: async () => {},
    beforeMetadata: () => {}, beforeArchive: (_id: string) => {}, beforeDetach: (_id: string) => {}, modes, hostConfig: undefined as unknown };
  const deploy = { board: "", auto: true, archiveError: "", main: "main", groups: [] as DeployList["groups"],
    refs: new Map<string, string>(), repos: [] as { name: string; path: string }[], detail: {} as object };
  const timers = new Set<() => Promise<void>>();
  let now = 0;
  const clock = { now: () => now, schedule(run: () => Promise<void>, delay: number) {
    assert.equal(delay, 5_000);
    timers.add(run);
    return () => { timers.delete(run); };
  } };
  let providerUpdate: (message: unknown) => void | Promise<void> = () => {};
  let providerSnapshot = () => {};
  const board = {
    routeIn: async () => ({ model: { provider: planner.provider, model: model.id, effort: "high" }, chain: [] }),
    branchesOf: async () => [{ repo: "repo", branch: state.row.step }],
    async git(_dir: string, args: string[]) {
      if (args[0] === "worktree") return { ok: true, stdout: "" };
      if (args[0] === "symbolic-ref") return { ok: true, stdout: state.row.step };
      assert.equal(args[0], "rev-parse");
      return { ok: args.at(-1) === `refs/heads/${state.row.mark === "paused" ? state.row.step : "main"}` || args.at(-1) === "HEAD", stdout: "abc" };
    },
    async freshData() {
      await state.beforeRead(++state.reads);
      if (deploy.board === "unreadable") return { error: problem("board-unavailable", {}, "pg offline") };
      const ideas = { count: state.ideas.length, items: state.ideas };
      const steps = [state.row, ...state.otherSteps];
      const total = deploy.groups.reduce((count, group) => count + group.steps.length, 0);
      const data = layersInput({ deploy_auto: deploy.auto, deploy_list: { total, outside: 0, outside_stages: [], groups: deploy.groups },
        fixes: { count: steps.length, steps }, requirements: state.requirements, ideas,
        resolved: { count: state.resolved.length, items: state.resolved }, ...deploy.detail });
      const clarifications = state.requirements.filter((r) => r.state === "to-clarify").map(({ req }) => ({
        project: "p", req, step: null, code: "clarify", action: { id: "clarify", req }, blocking_steps: [],
      }));
      const waiting = deploy.board === "overview"
        ? [...clarifications, { project: "p", req: null, step: null, code: "deploy", action: { id: "deploy" }, blocking_steps: [] }]
        : clarifications;
      return { data: layersSchema.parse({ ...data, projects: [{ id: "p", name: "P", language: state.lang, error: state.projectError,
        plan_sync: { mode: "origin", conflict: state.planSyncConflict } }],
        overview: { ...data.overview, waiting: [...waiting, ...state.waiting] },
        rows: deploy.board && deploy.board !== "overview" ? [{ project: "p", kind: "deploy", stage: "deploy", status_code: "deploying",
          action: deploy.board === "deploying" ? null : { id: deploy.board } }] : [],
      }) };
    },
    async projectOf() {
      return { name: "P", key: "p", keys: ["p"], config: "/plan/config.json", root: "/tmp/project", plan: "/plan",
        repos: deploy.repos, main: deploy.main, readFirst: { plan: ["{plan_dir}/planning.md"] }, language: state.lang };
    },
  };
  const api = {
    config: { get: async () => {
      if (state.hostConfig instanceof Error) throw state.hostConfig;
      return { requestId: "config", config: state.hostConfig };
    } },
    observeEvents: () => ({ subscribe(observer: { update: typeof providerUpdate; snapshot: () => void }) {
      providerUpdate = observer.update;
      providerSnapshot = observer.snapshot;
      providerSnapshot();
      return () => {};
    }, release: async () => {} }),
    agents: {
      list: async (input?: { filter?: { includeBackground?: boolean; includeArchived?: boolean } }) => {
        state.beforeList();
        return { entries: agents.filter((agent) => (input?.filter?.includeBackground || !("background" in agent && agent.background))
          && (input?.filter?.includeArchived || !agent.archivedAt)).map((agent) => ({ agent: structuredClone(agent) })),
          pageInfo: { nextCursor: null } };
      },
      ref: (id: string) => ({
        id,
        refresh: async () => ({ agent: structuredClone(agents.find((a) => a.id === id)) }),
        detach: async () => {
          detached.push(id);
          state.beforeDetach(id);
          const agent = agents.find((a) => a.id === id)!;
          if ("parentAgentId" in agent) agent.parentAgentId = null;
          delete agent.labels["paseo.parent-agent-id"];
        },
        setMetadata: async (patch: Record<string, unknown>) => {
          state.beforeMetadata();
          for (const [key, value] of Object.entries(patch)) {
            if (value === null) delete planner.metadata[key];
            else planner.metadata[key] = value;
          }
        },
        send: async (text: string, options: unknown) => {
          await state.beforeSend();
          messages.push({ id, text, options });
          if (id === planner.id && planner.status === "closed") planner.status = "running";
        },
      }),
    },
    providers: {
      snapshot: async () => ({ entries: [{ provider: planner.provider, status: "ready", models: [model], modes: state.modes }] }),
      listModels: async () => ({ models: [model] }),
      listModes: async () => ({ modes: state.modes }),
    },
    projects: { list: async () => ({ projects: [{ projectId: "project", projectRootPath: "/tmp/project" }] }) },
    workspaces: {
      create: async (input: typeof workspaces[number]) => {
        workspaces.push(input);
        const id = `workspace-${workspaceTitles.size + 1}`;
        workspaceTitles.set(id, input.title ?? "");
        return { id, directory: "/tmp/tree" };
      },
      ref: (id: string) => ({
        refresh: async () => ({ workspaceDirectory: "/tmp/tree" }),
        archive: async () => {
          state.beforeArchive(id);
          if (deploy.archiveError) return { error: deploy.archiveError };
          archived.push(id);
          for (const member of agents.filter((a) => a.workspaceId === id && !a.archivedAt)) {
            member.archivedAt = "archived";
            await archivedHook(member.id);
          }
          return { error: null };
        },
        agents: { create: async (input: Create) => {
          await state.beforeCreate();
          creates.push({ workspaceId: id, input });
          const agent = { ...worker, id: `agent-${creates.length}`, title: input.title ?? "", workspaceId: id,
            labels: input.labels ?? {}, runtimeInfo: { model: model.id, modeId: input.config.modeId, thinkingOptionId: input.config.thinkingOptionId } };
          agents.push(agent);
          return { id: agent.id, refresh: async () => ({ agent }) };
        } },
      }),
    },
  } as unknown as AgentToolContext["paseo"];
  const ctx = { agent: { id: planner.id }, paseo: api, signal: new AbortController().signal } as AgentToolContext;
  const hooks = new Map<string, (payload: unknown, context?: unknown) => Promise<unknown>>();
  const register = () => registerPlannerTools({ addHook: (name: string, fn: never) => {
    hooks.set(name, fn);
    return () => hooks.delete(name);
  } } as unknown as PluginServerContext, {
    ...board, ...clock,
    readStep: async () => stepData("work", state.row.state),
    dispatchFromPlanner: async (input, paseo, advance) => {
      dispatched.push({ input, advance });
      if (launchSteps) return dispatchFromPlanner(input, paseo, advance, board);
      return { ok: true, title: worker.title, agentId: worker.id, error: null, mismatch: null };
    },
    git: async (dir, args) => {
      if (args[0] === "for-each-ref") {
        assert.deepEqual(args.slice(1), ["--format=%(refname) %(objectname)", `refs/remotes/origin/${deploy.main}`, `refs/heads/${deploy.main}`]);
        return { ok: deploy.refs.has(dir), stdout: deploy.refs.get(dir) ?? "" };
      }
      assert.deepEqual(args, ["status", "--porcelain", "--untracked-files=all"]);
      return { ok: true, stdout: state.dirty ? "?? change\n" : "" };
    },
    claimTimeoutMs: 500, pollMs: 0,
  });
  let registration = register();
  const stop = () => registration.stop();
  const reload = () => { stop(); registration = register(); };
  async function open(labels: Record<string, string>) {
    const response = await hooks.get("agent.open.before")!({ request: { labels, tools: [] } });
    return (response as { tools: AgentToolDefinition[] } | undefined)?.tools ?? [];
  }
  async function run(name: string, input = {}, toolList?: AgentToolDefinition[]) {
    const tool = (toolList ?? await open(planner.labels)).find((t) => t.name === name);
    assert.ok(tool, `Tool ${name} must be attached`);
    return JSON.parse((await tool.execute(tool.input.parse(input), ctx)).text!);
  }
  const emit = (name: string, id: string, parentAgentId?: string) => hooks.get(name)?.({ agent: { id, parentAgentId } }, { paseo: api });
  const turned = (id = worker.id, parentAgentId?: string) => emit("agent.turn.after", id, parentAgentId);
  const archivedHook = (id = worker.id) => hooks.get("agent.archive.after")?.({ agent: { id } }, { paseo: api });
  const click = (subject: Pick<Parameters<typeof dispatch>[0], "kind" | "req" | "step" | "ideas" | "mode" | "auto" | "autoDeploy"> & { autoDeployTiming?: "end" | "asap" }) => dispatch({ ...subject, project: "p",
    model: { provider: planner.provider, model: model.id, effort: "high" }, modeId: "prompt" }, { paseo: api } as PluginHandlerContext, board);
  const clickClarify = (req: string) => click({ kind: "clarify", req });
  const reopen = (project = "p") => reopenAdvance({ project, agentId: planner.id }, { paseo: api } as PluginHandlerContext, board);
  const addChild = (id: string, parent: string, over: Partial<typeof worker> = {}) => {
    const child = { ...worker, id, parentAgentId: parent, workspaceId: `tree-${id}`, labels: { "paseo.parent-agent-id": parent }, background: true, ...over };
    agents.push(child);
    return child;
  };
  const provider = (status: string) => providerUpdate({ type: "agent.provider_subagents.update", payload: { kind: "upsert",
    subagent: { id: "native", parentAgentId: worker.id, status } } });
  const expire = async () => {
    now += 5_000;
    for (const timer of [...timers]) { timers.delete(timer); await timer(); }
  };
  const replyTo = (sessionId: string) => findReply({ sessionId }, { paseo: api });
  return { planner, worker, state, deploy, archived, detached, api, board, messages, dispatched, creates, workspaces, workspaceTitles, agents, open, run, turned, archivedHook,
    click, clickClarify, reopen, addChild, provider, reconnect: () => providerSnapshot(), replyTo, emit, timers, expire, stop, reload };
}
