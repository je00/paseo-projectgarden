// 需求栏头的「删除」（shared/req-rm.ts）：预览只读、不排队；执行跟别的计划写操作排同一条队（server/queue.ts），只写计划仓、刷新看板，
// 不起会话、不归档会话。「删之前清单没变」由 pg 核：预览的 rev 原样交给 --rev，pg 在计划锁里重算，对不上就拒。
// 每次都带 --cascade：确认框已经把连带的步和事项列给人看过。调 pg、找项目、刷新都从 deps 进来，测试换成假的。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { problem } from "../shared/problem";
import { type reqRmPreviewRpc, reqRmPreviewSchema, type reqRmRpc } from "../shared/req-rm";
import { notLocal, projectOf, refreshAfterChange } from "./board";
import type { ProjectLang } from "./i18n/lang";
import { REQ_RM_WHY } from "./i18n/req-rm";
import type { InboxDeps } from "./inbox";
import { resultProblem, runPgResult } from "./pg";
import { planWrites } from "./queue";

export interface ReqRmDeps extends Omit<InboxDeps, "config"> {
  /** 项目的托管配置和语言；本机项目列表里没有是 null。 */
  project(id: string): Promise<{ config: string; language: ProjectLang } | null>;
}

export const reqRmDeps: ReqRmDeps = {
  project: projectOf,
  run: (args, input, lang) => runPgResult(args, undefined, lang, input),
  refresh: refreshAfterChange,
};

export function reqRmHandlers(deps: ReqRmDeps) {
  return {
    async preview({ project, req, lang }: RpcInput<typeof reqRmPreviewRpc>): Promise<RpcOutput<typeof reqRmPreviewRpc>> {
      const found = await deps.project(project);
      if (!found) return { preview: null, error: notLocal(project) };
      const result = await deps.run(["req", "rm", req, "--preview", "--json", "--config", found.config], "", lang);
      if (result.code !== 0) return { preview: null, error: resultProblem(result) };
      try {
        return { preview: reqRmPreviewSchema.parse(JSON.parse(result.stdout)), error: null };
      } catch (caught) {
        const detail = caught instanceof Error ? caught.message : String(caught);
        return { preview: null, error: problem("pg-bad-output", { command: "pg req rm --preview" }, detail) };
      }
    },
    /** pg 拒了（清单变了、刚开工了）回原话、不重试；跑了就重取看板。 */
    async rm({ project, req, rev, why, lang }: RpcInput<typeof reqRmRpc>): Promise<RpcOutput<typeof reqRmRpc>> {
      const found = await deps.project(project);
      if (!found) return { ok: false, error: notLocal(project) };
      const reason = why.trim() || REQ_RM_WHY[found.language];
      const args = ["req", "rm", req, "--why", reason, "--cascade", "--rev", rev, "--config", found.config];
      const result = await planWrites(project, () => deps.run(args, "", lang));
      await deps.refresh();
      return result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) };
    },
  };
}
