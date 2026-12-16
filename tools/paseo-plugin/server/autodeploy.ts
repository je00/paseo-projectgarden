import { z } from "zod";
import { ADVANCE_DEPLOY, inlineDeployActive, type Layers, type SessionActivity, sessionActive, sessionWaiting, type StepRow, stepRowsOf } from "../shared/board";
import { problem } from "../shared/problem";
import { findTarget, isProblem } from "./guard";

export const commitHash = z.string().regex(/^[0-9a-f]{40}$/);
const attemptSchema = z.object({
  v: z.literal(1),
  n: z.number().int().positive(),
  at: z.iso.datetime(),
  heads: z.record(z.string(), commitHash.nullable()),
  agentId: z.string().min(1).nullable(),
  error: z.string().min(1).nullable(),
  pending: z.array(z.string()).default([]),
  incident: z.number().int().positive().default(1),
  repairs: z.array(z.string()).default([]),
  inline: z.literal(true).optional(),
  inProgress: z.boolean().optional(),
}).refine(({ agentId, error, inline, inProgress }) => inline
  ? agentId === null && typeof inProgress === "boolean" && (!inProgress || error === null)
  : inProgress === undefined && (agentId === null) !== (error === null));

export type DeployAttempt = z.infer<typeof attemptSchema>;
export type Heads = DeployAttempt["heads"];

export function deployAttempt(planner: SessionActivity): DeployAttempt | null {
  return attemptSchema.safeParse(planner.metadata?.[ADVANCE_DEPLOY]).data ?? null;
}

function projectDetail(data: Layers, project: string) {
  return data.project_details.find((row) => row.id === project);
}

export function deployBoardProblem(data: Layers, project: string) {
  const row = data.projects.find(({ id }) => id === project);
  return row && !row.error && projectDetail(data, project) ? null : problem("board-unavailable", {}, row?.error);
}

function deployGroups(data: Layers, project: string) {
  return projectDetail(data, project)?.deploy_list.groups ?? [];
}

export function deploySteps(data: Layers, project: string) {
  return deployGroups(data, project).flatMap((group) => group.steps);
}

export function pendingDeploySteps(data: Layers, project: string): string[] {
  return deploySteps(data, project).map(({ step }) => step);
}

export function occupied(agent: SessionActivity): boolean {
  return sessionActive(agent) || sessionWaiting(agent);
}

export function deploymentHolder<A extends SessionActivity>(agents: readonly A[], project: string): A | undefined {
  return agents.find((agent) => agent.labels["pg.project"] === project
    && (inlineDeployActive(agent) || (agent.labels["pg.kind"] === "deploy" && occupied(agent))));
}

/** 已合进主干：已合并、已部署（等发布）、已到终点都算；跟 client/stage-plan.ts isMerged 同一口径。 */
export function merged(row?: Pick<StepRow, "state">): boolean {
  return row?.state === "merged" || row?.state === "deployed" || row?.state === "live";
}

export function deployPending(data: Layers, project: string): boolean {
  return data.rows.some((row) => row.project === project && row.kind === "deploy")
    || !isProblem(findTarget(data, { kind: "deploy", project }));
}

export function deployAttemptEnded(attempt: DeployAttempt, agents: readonly SessionActivity[]): boolean {
  if (attempt.inline) return !attempt.inProgress || !agents.some(inlineDeployActive);
  return Boolean(attempt.error) || !agents.some((agent) => agent.id === attempt.agentId && occupied(agent));
}

export function deploySucceeded(
  attempt: DeployAttempt | null, data: Layers | null, project: string, agents: readonly SessionActivity[],
): boolean | null {
  if (!attempt || !data) return null;
  if (attempt.error) return false;
  const remaining = new Set(pendingDeploySteps(data, project));
  if (attempt.pending.length ? !attempt.pending.some((step) => remaining.has(step)) : !deployPending(data, project)) return true;
  return deployAttemptEnded(attempt, agents) ? false : null;
}

export function nextIncident(attempt: DeployAttempt | null, succeeded: boolean | null): number {
  return attempt && succeeded !== true ? attempt.incident + 1 : 1;
}

export function asapDeploy(data: Layers, project: string, agents: readonly SessionActivity[]) {
  const reqs = [];
  const fixes = [];
  const partial = [];
  for (const { req, title, stage, steps } of deployGroups(data, project)) {
    if (!steps.length) continue;
    if (req === null) fixes.push(...steps.map(({ step, name }) => ({ step, name })));
    else if (stage === "deploy") reqs.push({ req, title });
    else partial.push({ req, title, steps: steps.map(({ step }) => step) });
  }
  const ready = (reqs.length > 0 || fixes.length > 0)
    && !isProblem(findTarget(data, { kind: "deploy", project }))
    && !deploymentHolder(agents, project);
  return { timing: "asap" as const, ready, reqs, fixes, partial };
}

export function asapFinishNeedsDeploy(
  data: Layers, project: string, agents: readonly SessionActivity[], attempt: DeployAttempt | null, succeeded: boolean | null,
): boolean {
  if (!asapDeploy(data, project, agents).ready) return false;
  if (!attempt || succeeded !== false) return true;
  return attempt.incident < 2 && stepRowsOf(projectDetail(data, project))
    .some((row) => merged(row) && attempt.repairs.includes(row.step));
}
