import { PLUGIN_LABEL, sessionActive, type SessionActivity, sessionTime, sessionWaiting, type SubagentActivity } from "./board";
import { pendingQuestionFrom } from "./questions";

type AgentId = string;

export function parentId(agent: SessionActivity): string | undefined {
  if (agent.labels["pg.plugin"] === PLUGIN_LABEL) return;
  return agent.parentAgentId || agent.labels["paseo.parent-agent-id"];
}

/** A dispatch owns a separate tree. Missing parents end the chain and cycles stay independent. */
export function foldSessions<A extends SessionActivity>(agents: Iterable<A>, providers?: ProviderSubagents) {
  const byId = new Map<AgentId, A>();
  for (const agent of agents) if (!agent.archivedAt) byId.set(agent.id, agent);
  const resolved = new Map<AgentId, AgentId | null>();
  const owners = new Map<AgentId, AgentId>();
  const activity = new Map<AgentId, SubagentActivity>();
  const latest = new Map<AgentId, number>();
  for (const agent of byId.values()) {
    let id = agent.id;
    const path = new Set<AgentId>();
    while (!resolved.has(id) && !path.has(id)) {
      const parent = parentId(byId.get(id)!);
      if (!parent || !byId.has(parent)) break;
      path.add(id);
      id = parent;
    }
    const owner = path.has(id) ? null : (resolved.has(id) ? resolved.get(id)! : id);
    for (const child of path) resolved.set(child, owner);
    if (owner && owner !== agent.id) owners.set(agent.id, owner);

    if (agent.status === "closed") continue;
    const root = owner ?? agent.id;
    const descendant = owners.has(agent.id);
    const running = Boolean(providers?.has(agent.id)) || (descendant && sessionActive(agent));
    const waiting = descendant && (sessionWaiting(agent) || Boolean(agent.metadata?.["pg.ask"] && pendingQuestionFrom(agent.metadata)));
    if (!running && !waiting) continue;
    const state = activity.get(root) ?? { running: false };
    state.running ||= running;
    if (waiting) {
      const at = agent.activeAt ?? sessionTime(agent.updatedAt) ?? sessionTime(agent.lastActivityAt) ?? 0;
      const previous = latest.get(root) ?? -Infinity;
      if (at > previous || (at === previous && agent.id > (state.waitingId ?? ""))) {
        state.waitingId = agent.id;
        latest.set(root, at);
      }
    }
    activity.set(root, state);
  }
  const roots = new Map<AgentId, A & Pick<SessionActivity, "subagents">>();
  for (const agent of byId.values()) {
    if (owners.has(agent.id)) continue;
    const subagents = activity.get(agent.id);
    roots.set(agent.id, subagents ? { ...agent, subagents } : agent);
  }
  return { roots, owners };
}

type ProviderUpdate =
  | { kind: "upsert"; subagent: { id: string; parentAgentId: string; status: string } }
  | { kind: "remove"; parentAgentId: string; subagentId: string }
  | { kind: "timeline" };

/** The host streams changes only. A reconnect starts with no provider subagents in the cache. */
export interface ProviderSubagents {
  has(parent: string): boolean;
  update(event: ProviderUpdate): { parentId: string; stopped: boolean } | null;
  delete(parent: string): boolean;
  retain(ids: ReadonlySet<AgentId>): void;
  clear(): void;
}

/** A factory rather than a class: older mobile Hermes rejects `class` syntax in plugin bundles. */
export function createProviderSubagents(): ProviderSubagents {
  const running = new Map<AgentId, Set<AgentId>>();
  return {
    has: (parent) => running.has(parent),
    update(event) {
      if (event.kind === "timeline") return null;
      const subagent = event.kind === "upsert" ? event.subagent : null;
      const parentId = event.kind === "upsert" ? event.subagent.parentAgentId : event.parentAgentId;
      const id = event.kind === "upsert" ? event.subagent.id : event.subagentId;
      const children = running.get(parentId);
      if (subagent?.status === "running") {
        if (children?.has(id)) return null;
        if (children) children.add(id);
        else running.set(parentId, new Set([id]));
        return { parentId, stopped: false };
      }
      if (!children?.delete(id)) return null;
      if (!children.size) running.delete(parentId);
      return { parentId, stopped: true };
    },
    delete: (parent) => running.delete(parent),
    retain(ids) {
      for (const id of running.keys()) if (!ids.has(id)) running.delete(id);
    },
    clear: () => running.clear(),
  };
}
