// 测试健康的设置：读（pg health show --json --project <项目键>）、改（pg health set … --project --repo，起了就回，界面问 health.set-state）、
// 补测（pg health measure --repo --project，起了就回，界面问 health.measure-state）。
// 改动存在托管配置里，pg 当场生效，不往代码仓推提交；判定（改成拦截时在主干上重判）都由 pg 出，被拒时把标准错误原样交回界面。
// 判断只收注入的函数，测试直接调（tests/health.test.mts、tests/health-measure.test.mts）。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  type healthMeasureRpc,
  type healthMeasureStateRpc,
  type HealthSetInput,
  type healthSetRpc,
  healthSetArgs,
  type healthSetStateRpc,
  type healthShowRpc,
  healthShowSchema,
  type MeasureState,
} from "../shared/health";
import { type Problem, problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { notLocal, projectOf, refreshAfterChange } from "./board";
import { invalidateProjectData } from "./data";
import { HEALTH_WHY } from "./i18n/session";
import { envFor, type PgResult, resultProblem, runPgResult, toProblem } from "./pg";
import type { PortfolioProject } from "./projects";
import { makeQueue } from "./queue";
import { refreshProjectNow, runGroup, type RunResult } from "./refresh";

/** 改成拦截时 pg 在主干上重判（可能要跑一趟测试），给足时间。 */
const SET_TIMEOUT_MS = 10 * 60_000;

export interface HealthDeps {
  project(id: string): Promise<PortfolioProject | null>;
  pg(args: string[], timeout?: number, lang?: PgLang): Promise<PgResult>;
  /**
   * 改上以后：看板、项目数据重取，「项目数据」里的提醒跟着变；这个项目现在就再量一次（不等），
   * 各项的现值、界限、状态是上次量的，量过才按新预算、新档判，界面下一次来取时看到。
   */
  changed(project: PortfolioProject, id: string): Promise<void>;
}

const realDeps: HealthDeps = {
  project: projectOf,
  pg: (args, timeout, lang) => runPgResult(args, timeout, lang),
  async changed(project, id) {
    invalidateProjectData(id);
    void refreshProjectNow(project).then(() => invalidateProjectData(id));
    await refreshAfterChange();
  },
};

type ShowOutput = RpcOutput<typeof healthShowRpc>;
/** 一组最近一次改动的状态；改完的结果（ok、error）同形。 */
type SetState = NonNullable<RpcOutput<typeof healthSetStateRpc>>;
type SetResult = { ok: boolean; error: SetState["error"] };

async function show(deps: HealthDeps, project: PortfolioProject, lang?: PgLang): Promise<ShowOutput> {
  const result = await deps.pg(["health", "show", "--json", "--project", project.key], undefined, lang);
  // 没成时标准错误是原因（「主干有红项…未保存」），标准输出是红的那几处和怎么改，两段都要
  if (result.code !== 0) return { data: null, error: resultProblem(result, true) };
  try {
    return { data: healthShowSchema.parse(JSON.parse(result.stdout)), error: null };
  } catch (caught) {
    return { data: null, error: problem("pg-bad-output", { command: "pg health show" }, caught instanceof Error ? caught.message : String(caught)) };
  }
}

/** 读设置：指标名、不支持的原因由 pg 按界面语言（lang）说，不按项目语言。 */
export async function showHealth(deps: HealthDeps, id: string, lang?: PgLang): Promise<ShowOutput> {
  const project = await deps.project(id);
  if (!project) return { data: null, error: notLocal(id) };
  return show(deps, project, lang);
}

/**
 * 改一样。先读一遍现在的设置：要知道这一改是不是放宽（降档、关总开关、调大预算），放宽的带 --why
 * （界面上是人点的，插件按项目语言带「设置页上改的」）；组不在了就不改。pg 按界面语言（input.lang）报原话。
 */
export async function setHealth(deps: HealthDeps, input: HealthSetInput): Promise<SetResult> {
  const project = await deps.project(input.project);
  if (!project) return { ok: false, error: notLocal(input.project) };
  const now = await show(deps, project, input.lang);
  if (!now.data) return { ok: false, error: now.error };
  const group = now.data.repos.find((r) => r.repo === input.repo)?.groups.find((g) => g.name === input.group);
  if (!group) return { ok: false, error: problem("health-group-gone", { repo: input.repo, group: input.group }) };
  const args = healthSetArgs(input, group, HEALTH_WHY[project.language]);
  if (!Array.isArray(args)) return { ok: false, error: args };
  const result = await deps.pg([...args, "--project", project.key, "--repo", input.repo], SET_TIMEOUT_MS, input.lang);
  if (result.code !== 0) return { ok: false, error: resultProblem(result, true) };
  await deps.changed(project, input.project);
  return { ok: true, error: null };
}

/**
 * 改设置起了就回：守护进程给插件 RPC 只等 30 秒，改成拦截时 pg 在主干上重判常常更久，等不完界面就报超时，pg 却照样存上。
 * 一组一条状态只放内存，编号跨重启也不重（取当时的毫秒数）；同一个项目的 pg 排队一个个跑；同一组还在改时再点不起第二个 pg。
 */
export function makeSetter(deps: HealthDeps) {
  const states = new Map<string, SetState>();
  const queue = makeQueue();
  let last = 0;
  const keyOf = (where: { project: string; repo: string; group: string }) => JSON.stringify([where.project, where.repo, where.group]);

  function start(input: HealthSetInput): RpcOutput<typeof healthSetRpc> {
    const key = keyOf(input);
    if (states.get(key)?.state === "running") return { id: null, error: problem("health-set-busy") };
    const id = (last = Math.max(last + 1, Date.now()));
    states.set(key, { id, state: "running", error: null });
    void queue(input.project, () => setHealth(deps, input))
      .catch((caught: unknown): SetResult => ({ ok: false, error: toProblem(caught) }))
      .then((out) => states.set(key, { id, state: out.ok ? "done" : "failed", error: out.error }));
    return { id, error: null };
  }

  function state(where: RpcInput<typeof healthSetStateRpc>): RpcOutput<typeof healthSetStateRpc> {
    return states.get(keyOf(where)) ?? null;
  }

  return { start, state };
}

const setter = makeSetter(realDeps);

// ---------- 补测 ----------

/** 补测一个仓库的上限：缺换算比的先校准，再一套套补跑（本仓库 pgtool 一套约 2 分钟）；超了连它起的测试一起停。 */
export const MEASURE_TIMEOUT_MS = 60 * 60_000;

export interface MeasureDeps {
  project(id: string): Promise<PortfolioProject | null>;
  /** 跑 pg health measure：自成进程组，超时先 SIGTERM 整组再 SIGKILL（server/refresh.ts runGroup）。 */
  run(args: string[], lang?: PgLang): Promise<RunResult>;
  /** 跑完（成没成都算）：等这个项目一轮后台刷新跑完，再让项目数据缓存失效。 */
  refreshed(project: PortfolioProject, id: string): Promise<void>;
}

/** 补测没成的原因：超时 pg-timeout，别的照 resultProblem（pg 打在标准错误里的哪套、为什么）。成了是 null。 */
function measureProblem(result: RunResult): Problem | null {
  if (result.timedOut) return resultProblem({ ...result, timedOut: MEASURE_TIMEOUT_MS / 1000 });
  return result.code === 0 ? null : resultProblem({ ...result, timedOut: undefined });
}

/**
 * 各项目各仓库的补测，状态只放内存。点了登记就回；同一个项目的 pg 排队一个个跑（pg 的补测锁是项目级的）；
 * 跑完等一轮后台刷新、项目数据缓存失效之后才换状态，界面看到状态变了再取就是新的。
 */
export function makeMeasurer(deps: MeasureDeps) {
  const states = new Map<string, Map<string, MeasureState>>();
  const queue = makeQueue();

  async function run(project: PortfolioProject, repo: string, lang: PgLang | undefined): Promise<Problem | null> {
    try {
      return measureProblem(await deps.run(["health", "measure", "--repo", repo, "--project", project.key], lang));
    } catch (caught) {
      return toProblem(caught);
    }
  }

  async function measure(input: RpcInput<typeof healthMeasureRpc>): Promise<RpcOutput<typeof healthMeasureRpc>> {
    const project = await deps.project(input.project);
    if (!project) return { ok: false, error: notLocal(input.project) };
    let mine = states.get(input.project);
    if (!mine) states.set(input.project, (mine = new Map()));
    if (mine.get(input.repo)?.state === "running") return { ok: true, error: null };
    mine.set(input.repo, { state: "running", error: null });
    void queue(project.key, () => run(project, input.repo, input.lang)).then(async (error) => {
      // 刷新没成自己记日志；状态照样换
      await deps.refreshed(project, input.project).catch(() => undefined);
      if (error) mine.set(input.repo, { state: "failed", error });
      else mine.delete(input.repo);
    });
    return { ok: true, error: null };
  }

  function state({ project }: RpcInput<typeof healthMeasureStateRpc>): RpcOutput<typeof healthMeasureStateRpc> {
    return { repos: Object.fromEntries(states.get(project) ?? []) };
  }

  return { measure, state };
}

const measurer = makeMeasurer({
  project: projectOf,
  run: (args, lang) => runGroup(args, MEASURE_TIMEOUT_MS, envFor(lang)),
  async refreshed(project, id) {
    await refreshProjectNow(project);
    invalidateProjectData(id);
  },
});

// ---------- RPC ----------

export function handleHealthShow({ project, lang }: RpcInput<typeof healthShowRpc>): Promise<ShowOutput> {
  return showHealth(realDeps, project, lang);
}

export async function handleHealthSet(input: RpcInput<typeof healthSetRpc>): Promise<RpcOutput<typeof healthSetRpc>> {
  return setter.start(input);
}

export function handleHealthSetState(input: RpcInput<typeof healthSetStateRpc>): RpcOutput<typeof healthSetStateRpc> {
  return setter.state(input);
}

export async function handleHealthMeasure(input: RpcInput<typeof healthMeasureRpc>): Promise<RpcOutput<typeof healthMeasureRpc>> {
  return measurer.measure(input);
}

export async function handleHealthMeasureState(input: RpcInput<typeof healthMeasureStateRpc>): Promise<RpcOutput<typeof healthMeasureStateRpc>> {
  return measurer.state(input);
}
