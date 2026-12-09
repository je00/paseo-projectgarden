// 候选页「待决策」的「修补」「删除」（shared/triage.ts）：只写计划仓、刷新看板，不起会话。理由按项目语言写（server/i18n/triage.ts）。
// 跑之前照刚取的数据核这一步还是候选：分流会话可能刚把它转成零碎修补，这时再删就删掉了一步修补。
// 跟想法的写操作共用一条按项目排的队（server/queue.ts）。调 pg、找配置、取数据、刷新都从 deps 进来，测试换成假的。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { Layers } from "../shared/board";
import type { Problem } from "../shared/problem";
import { problem } from "../shared/problem";
import type { candidateActRpc } from "../shared/triage";
import { configOf, freshData, notLocal, refreshAfterChange } from "./board";
import { projectLang } from "./i18n/lang";
import { TRIAGE_WORDS } from "./i18n/triage";
import type { InboxDeps } from "./inbox";
import { resultProblem, runPgResult } from "./pg";
import { planWrites } from "./queue";

export interface TriageDeps extends InboxDeps {
  /** 刚取的四层数据（等正在跑的那趟完了再取一趟）。 */
  fresh(): Promise<{ data: Layers } | { error: Problem }>;
}

export const triageDeps: TriageDeps = {
  config: configOf,
  run: (args, input, lang) => runPgResult(args, undefined, lang, input),
  refresh: refreshAfterChange,
  fresh: freshData,
};

type Output = RpcOutput<typeof candidateActRpc>;

/** pg 拒了（这一步刚被别处转走、删了）回 ok: false、原话放 detail，不重试；跑了就重取看板。 */
export function triageHandlers(deps: TriageDeps) {
  return {
    async act({ project, step, act, lang }: RpcInput<typeof candidateActRpc>): Promise<Output> {
      const got = await deps.fresh();
      if ("error" in got) return { ok: false, error: got.error };
      const detail = got.data.project_details.find((p) => p.id === project);
      if (!detail?.candidates.steps.some((s) => s.step === step)) return { ok: false, error: problem("candidate-gone") };
      const config = await deps.config(project);
      if (!config) return { ok: false, error: notLocal(project) };
      const words = TRIAGE_WORDS[projectLang(got.data.projects.find((p) => p.id === project)?.language)];
      const args = act === "fix" ? ["step", "move", step, "--fix", "--why", words.fix] : ["step", "rm", step, "--why", words.delete];
      const result = await planWrites(project, () => deps.run([...args, "--config", config], "", lang));
      await deps.refresh();
      return result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) };
    },
  };
}
