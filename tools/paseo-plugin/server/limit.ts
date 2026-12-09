// 设置页「通用」的并行步骤上限：读调 pg limit show --json，改调 pg limit set，改成了马上重算看板（阻塞跟着变）再回新读的。
// 判断只收注入的函数，测试直接调（tests/limit.test.mts）。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { type LimitSetInput, limitSetArgs, type limitSetRpc, type limitShowRpc, limitStatusSchema } from "../shared/limit";
import { problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { refreshAfterChange } from "./board";
import { type PgResult, resultProblem, runPgResult } from "./pg";

export interface LimitDeps {
  /** 跑一条 pg；lang 是界面语言（pg 报的原话跟界面一个语言）。 */
  pg(args: string[], lang?: PgLang): Promise<PgResult>;
  refresh(): Promise<void>;
}

const realDeps: LimitDeps = {
  pg: (args, lang) => runPgResult(args, undefined, lang),
  refresh: refreshAfterChange,
};

export async function showLimit(deps: Pick<LimitDeps, "pg">): Promise<RpcOutput<typeof limitShowRpc>> {
  const result = await deps.pg(["limit", "show", "--json"]);
  if (result.code !== 0) return { data: null, error: resultProblem(result) };
  try {
    return { data: limitStatusSchema.parse(JSON.parse(result.stdout)), error: null };
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : String(caught);
    return { data: null, error: problem("pg-bad-output", { command: "pg limit show" }, detail) };
  }
}

export async function setLimit(deps: LimitDeps, input: LimitSetInput): Promise<RpcOutput<typeof limitSetRpc>> {
  const result = await deps.pg(limitSetArgs(input), input.lang);
  if (result.code !== 0) return { ok: false, data: null, error: resultProblem(result) };
  await deps.refresh();
  const shown = await showLimit(deps);
  // 改上了、重读没成：照样算成，界面重取时再报
  return { ok: true, data: shown.data, error: null };
}

// ---------- RPC ----------

export function handleLimitShow(): Promise<RpcOutput<typeof limitShowRpc>> {
  return showLimit(realDeps);
}

export function handleLimitSet(input: RpcInput<typeof limitSetRpc>): Promise<RpcOutput<typeof limitSetRpc>> {
  return setLimit(realDeps, input);
}
