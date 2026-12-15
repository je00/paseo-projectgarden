// 步骤栏头的「删除」（shared/step-rm.ts）：跟删需求（server/req-rm.ts）同一套做法和依赖。预览只读、不排队；执行跟别的计划写操作
// 排同一条队，只写计划仓、刷新看板，不起会话、不归档会话；每次带 --cascade 和预览的 rev，清单变了 pg 拒。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { problem } from "../shared/problem";
import { type stepRmPreviewRpc, stepRmPreviewSchema, type stepRmRpc } from "../shared/step-rm";
import { notLocal } from "./board";
import { STEP_RM_WHY } from "./i18n/step-rm";
import { resultProblem } from "./pg";
import { planWrites } from "./queue";
import type { ReqRmDeps } from "./req-rm";

export function stepRmHandlers(deps: ReqRmDeps) {
  return {
    async preview({ project, step, lang }: RpcInput<typeof stepRmPreviewRpc>): Promise<RpcOutput<typeof stepRmPreviewRpc>> {
      const found = await deps.project(project);
      if (!found) return { preview: null, error: notLocal(project) };
      const result = await deps.run(["step", "rm", step, "--preview", "--json", "--config", found.config], "", lang);
      if (result.code !== 0) return { preview: null, error: resultProblem(result) };
      try {
        return { preview: stepRmPreviewSchema.parse(JSON.parse(result.stdout)), error: null };
      } catch (caught) {
        const detail = caught instanceof Error ? caught.message : String(caught);
        return { preview: null, error: problem("pg-bad-output", { command: "pg step rm --preview" }, detail) };
      }
    },
    /** pg 拒了（清单变了、刚开工了、有了后续步）回原话、不重试；跑了就重取看板。 */
    async rm({ project, step, rev, why, lang }: RpcInput<typeof stepRmRpc>): Promise<RpcOutput<typeof stepRmRpc>> {
      const found = await deps.project(project);
      if (!found) return { ok: false, error: notLocal(project) };
      const reason = why.trim() || STEP_RM_WHY[found.language];
      const args = ["step", "rm", step, "--why", reason, "--cascade", "--rev", rev, "--config", found.config];
      const result = await planWrites(project, () => deps.run(args, "", lang));
      await deps.refresh();
      return result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) };
    },
  };
}
