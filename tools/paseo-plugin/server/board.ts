// 服务端存着四层数据：pg groups --layers 一次 1 到 2 秒，定时重算，界面来取时直接给存着的。
// 步的详情（pg step-data）点开才取，存一小会儿，连着点同一步只跑一次。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { boardRpc, StepData, StepRow, stepRpc } from "../shared/board";
import { layersSchema, type Layers, stepDataSchema, stepRowsOf } from "../shared/board";
import { orderIdeas } from "../shared/ideas";
import { type Problem, problem } from "../shared/problem";
import { pgError, pgProblem, ProblemError, problemReason, runPg } from "./pg";
import { portfolio, type PortfolioProject } from "./projects";

const REFRESH_MS = 60_000;
const STEP_TTL_MS = 20_000;
/**
 * 机器忙时 pg groups --layers 会超过一分钟。Paseo 的插件工具调用最多等 10 分钟，一次派发最坏要读两趟看板、
 * 建工作区和会话（各 60 秒）、等认领（180 秒），所以这里不能再往上放。
 */
const BOARD_TIMEOUT_MS = 120_000;

let data: Layers | null = null;
let at: number | null = null;
let error: Problem | null = null;
let running: Promise<void> | null = null;
/** 步的详情（pg step-data），按「项目/步」存一小会儿。 */
const steps = new Map<string, { at: number; loading: Promise<StepData> }>();

export function refresh(timeout = BOARD_TIMEOUT_MS): Promise<void> {
  running ??= (async () => {
    try {
      data = layersSchema.parse(JSON.parse(await runPg(["groups", "--layers"], timeout)));
      at = Date.now();
      error = null;
    } catch (caught) {
      error = pgProblem(caught);
      console.error(`[board] pg groups --layers failed: ${pgError(caught)}`);
    } finally {
      running = null;
    }
  })();
  return running;
}

export function startRefreshing(afterRefresh?: (board: Layers | null) => Promise<void>): () => void {
  async function tick() {
    await refresh();
    await afterRefresh?.(error ? null : data);
  }
  void tick();
  const timer = setInterval(() => void tick(), REFRESH_MS);
  return () => clearInterval(timer);
}

/**
 * refresh：会话多了少了、状态变了，客户端要等一趟这之后开始算的再拿（正在跑的那趟可能是变之前开始的）；
 * 步的详情也跟着重取（存着的是变之前取的）。
 */
export async function getBoard(input: RpcInput<typeof boardRpc> = {}) {
  if (input.refresh) {
    steps.clear();
    await running;
    await refresh();
  } else if (!data && running) await running;
  return { data, at, error };
}

/**
 * 起会话前用：正在跑的那趟可能是点之前就开始算的，等它完再取一趟；没取到就说没取到，不拿上一份凑。
 */
export async function freshData(timeout = BOARD_TIMEOUT_MS): Promise<{ data: Layers } | { error: Problem }> {
  await running;
  await refresh(timeout);
  if (error || !data) return { error: problem("board-unavailable", {}, error && problemReason(error)) };
  return { data };
}

/** 本机项目列表里没有这个项目。 */
export function notLocal(project: string): Problem {
  return problem("project-not-local", { project });
}

/** 按看板记录的项目键找到本机托管项目。 */
export async function projectOf(project: string): Promise<PortfolioProject | null> {
  const key = data?.projects.find((p) => p.id === project)?.key ?? project;
  return (await portfolio()).find((p) => p.key === key) ?? null;
}

export async function configOf(project: string): Promise<string | null> {
  return (await projectOf(project))?.config ?? null;
}

/** 缓存的四层数据里是否已有这个项目（不启子进程）。 */
export function hasBoardProject(project: string): boolean {
  return Boolean(data?.projects.some((p) => p.id === project));
}

/** 一个项目此刻四层数据里的全部步骤（读内存缓存；刚启动还没取完时等首趟）。 */
export async function projectSteps(project: string): Promise<StepRow[]> {
  if (!data && running) await running;
  return stepRowsOf(data?.project_details.find((p) => p.id === project));
}

export async function readStep(project: string, step: string): Promise<StepData> {
  const config = await configOf(project);
  if (!config) throw new ProblemError(notLocal(project));
  return stepDataSchema.parse(JSON.parse(await runPg(["step-data", step, "--config", config])));
}

export async function getStep({ project, step }: RpcInput<typeof stepRpc>): Promise<RpcOutput<typeof stepRpc>> {
  const key = `${project}/${step}`;
  const cached = steps.get(key);
  if (!cached || Date.now() - cached.at > STEP_TTL_MS) {
    const loading = readStep(project, step);
    steps.set(key, { at: Date.now(), loading });
  }
  try {
    return { data: await steps.get(key)!.loading, error: null };
  } catch (caught) {
    steps.delete(key);
    return { data: null, error: pgProblem(caught) };
  }
}

/**
 * 只改了一个项目的想法先后（pg idea order 写成了）：不重取，照同样的排法（shared/ideas.ts orderIdeas）把存着的那份改过来，
 * 停手后刷新页面就是新的先后。正在跑的那趟可能是写之前开始的，等它完了再改。
 */
export async function reorderIdeas(project: string, order: readonly string[]): Promise<void> {
  await running;
  if (!data) return;
  data = {
    ...data,
    project_details: data.project_details.map((p) =>
      p.id === project ? { ...p, ideas: { ...p.ideas, items: orderIdeas(p.ideas.items, order) } } : p,
    ),
  };
}

/** 改了计划或项目列表以后：正在跑的那趟是改之前取的，等它完再取一趟；步的详情也重取。 */
export async function refreshAfterChange(): Promise<void> {
  steps.clear();
  await running;
  await refresh();
}
