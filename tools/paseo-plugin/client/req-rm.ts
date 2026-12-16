// 需求栏头「删除」的纯逻辑（界面在 client/req-rm-button.tsx）：哪些需求给按钮，关联的会话此刻让不让删。不引 react，离线测试直接引。
// 删步的护栏（client/step-rm.ts）只借这里的 planAgents 看所属需求自己的规划会话。
import type { Requirement } from "../shared/board";
import { type LiveView, type LiveAgent, liveState, planAgent, planLinked, stepLinked } from "./live";

/** 开工过的步的格：名下有这样的步，需求就不算没开工（待澄清的需求名下也可能有，pg 的需求状态先看敲没敲定）。 */
const STARTED = new Set(["in-progress", "merged", "deployed", "live"]);

/** 没开工的需求才给按钮：待澄清、已敲定，名下没有开工、合并、部署的步。别的情形 pg 的预览也会拦。 */
export function removable(req: Pick<Requirement, "state" | "steps">): boolean {
  return (req.state === "to-clarify" || req.state === "clarified") && !req.steps.some((s) => STARTED.has(s.state));
}

/** none：没有关联的会话；open：有，都没在跑（确认框提示不自动归档）；run：有一个正在跑，按钮禁用。 */
export type PlanGuard = "none" | "open" | "run";

/**
 * 这条需求自己的规划会话：澄清、细化、立项会话和 pg 记下写过它的会话（client/live.ts planLinked），加栏头那行画的主会话
 * （待澄清时是占着澄清的那个，可能是归类立项会话）。
 */
export function planAgents(live: LiveView, project: string, req: Pick<Requirement, "req" | "state" | "from_idea" | "sessions">): LiveAgent[] {
  const agents = planLinked(live, project, req.req, req.from_idea, req.sessions).agents;
  const main = planAgent(live, project, req);
  return main && !agents.some((a) => a.id === main.id) ? [...agents, main] : agents;
}

/** 有一个在跑判 run，否则有就判 open。等你回话、出错、空闲都不算在跑。 */
export function guardOf(agents: readonly LiveAgent[], running: readonly LiveAgent[] = agents): PlanGuard {
  if (running.some((a) => liveState(a) === "run")) return "run";
  return agents.length ? "open" : "none";
}

/** 删需求看的会话：自己的规划会话，加名下每一步的会话（细化某一步的会话带 pg.step，planLinked 认不到）；同一个会话只算一次。 */
export function planGuard(live: LiveView, project: string, req: Pick<Requirement, "req" | "state" | "from_idea" | "sessions" | "steps">): PlanGuard {
  const all = new Map<string, LiveAgent>();
  for (const a of [...planAgents(live, project, req), ...req.steps.flatMap((s) => stepLinked(live, project, s).agents)]) all.set(a.id, a);
  return guardOf([...all.values()]);
}
