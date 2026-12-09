import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { problem } from "../shared/problem";
import { type quotaSetRpc, type quotaShowRpc, quotaStatus } from "../shared/quota";
import { resultProblem, runPgResult } from "./pg";

export function quotaHandlers(pg = runPgResult) {
  return {
    async show(): Promise<RpcOutput<typeof quotaShowRpc>> {
      const result = await pg(["quota", "--json"]);
      if (result.code !== 0) return { data: null, error: resultProblem(result) };
      try {
        return { data: quotaStatus.parse(JSON.parse(result.stdout)), error: null };
      } catch (caught) {
        return { data: null, error: problem("pg-bad-output", { command: "pg quota" }, caught instanceof Error ? caught.message : String(caught)) };
      }
    },
    /** pg 按界面语言报原话，标准错误里的提醒原样当 warning 交回。 */
    async set({ quota, lang }: RpcInput<typeof quotaSetRpc>): Promise<RpcOutput<typeof quotaSetRpc>> {
      const result = await pg(["quota", "set", String(quota)], undefined, lang);
      if (result.code !== 0) return { ok: false, warning: null, error: resultProblem(result) };
      return { ok: true, warning: result.stderr.trim() || null, error: null };
    },
  };
}

export const { set: handleQuotaSet, show: handleQuotaShow } = quotaHandlers();
