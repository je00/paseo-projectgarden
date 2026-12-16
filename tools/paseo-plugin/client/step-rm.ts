// 步骤栏头「删除」的纯逻辑（界面在 client/step-rm-button.tsx）：哪些步给按钮，关联的会话此刻让不让删，删成后去哪。
// 不引 react，离线测试直接引。会话的口径跟删需求（client/req-rm.ts）一样：只有在跑的禁用，等你回话、出错、空闲照样能删。
import type { Requirement, StepRow } from "../shared/board";
import { candidateLinked, type LiveView, stepLinked } from "./live";
import { guardOf, type PlanGuard, planAgents } from "./req-rm";

/** 没开工的步才给按钮：待细化、待开工、候选（待分流、待决策都是 candidate）。暂停的步是 in-progress，不给。 */
const UNSTARTED = new Set(["needs-details", "ready", "candidate"]);

export function stepRemovable(step: Pick<StepRow, "state">): boolean {
  return UNSTARTED.has(step.state);
}

/**
 * 删一步看的会话：这一步自己的（stepLinked 加候选的立项会话）在跑禁用、开着提示不自动归档；所属需求只看它自己的规划会话，
 * 在跑也禁用，空闲不提（不看兄弟步的会话，免得别的步开工就删不了）。零碎修补、候选没有所属需求，parent 给 null。
 */
export function stepGuard(
  live: LiveView,
  project: string,
  step: Pick<StepRow, "step" | "sessions">,
  parent: Pick<Requirement, "req" | "state" | "from_idea" | "sessions"> | null,
): PlanGuard {
  const own = [...stepLinked(live, project, step).agents, ...candidateLinked(live, project, step.step).agents];
  return guardOf(own, [...own, ...(parent ? planAgents(live, project, parent) : [])]);
}

/**
 * 删成后去哪：桌面 null（不调 go；看板重取后步骤栏自己顺延到这个视图的首个步骤，没有就收起；依赖图里 go 会切回需求标签）；
 * 手机回删前记下的上级页（需求、零碎修补、候选），没有归属回项目页。home 要在删之前用 stepHome 取，删完就查不到了。
 */
export function landing(compact: boolean, project: string, home: string | null): { project: string; req?: string } | null {
  if (!compact) return null;
  return home ? { project, req: home } : { project };
}
