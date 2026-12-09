// 候选页「待决策」那几个不起会话的按钮：界面和服务端之间的约定。「修补」把候选排进零碎修补（pg step move --fix），
// 「删除」直接删（pg step rm，不确认，删掉的在计划仓的历史里找得回）；理由由服务端按项目语言写。
// 「立项」「分流」起会话，走 shared/board.ts 的 promote、triage。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

export const CANDIDATE_ACTS = ["fix", "delete"] as const;
export type CandidateAct = (typeof CANDIDATE_ACTS)[number];

/** 「修补」「删除」一条候选（step 是候选的短名）。 */
export const candidateActRpc = defineRpc({
  name: "board.candidate-act",
  input: z.object({ project: z.string(), step: z.string(), act: z.enum(CANDIDATE_ACTS), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});
