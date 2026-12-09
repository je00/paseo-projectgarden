// 收件箱的四个写操作：答复、办完、修改、撤回（shared/board.ts 收件箱那几个 RPC）。
// 文字经标准输入交给 pg inbox，带看板读到的版本（--rev）；只写计划仓、刷新看板，不起会话、不给任何会话发消息
// （处理过的事由规划会话自己发现、消化，docs/adr 的收件箱答复流转）。调 pg、找配置、刷新都从 deps 进来，测试换成假的。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { inboxDoneRpc, inboxEditRpc, inboxReopenRpc, inboxRespondRpc } from "../shared/board";
import { problem } from "../shared/problem";
import type { QuestionReply } from "../shared/questions";
import type { PgLang } from "../shared/settings";
import { configOf, notLocal, refreshAfterChange } from "./board";
import { type PgResult, resultProblem, runPgResult } from "./pg";

export type InboxOp = "respond" | "done" | "edit" | "reopen";

export interface InboxDeps {
  /** 项目的托管配置路径；本机项目列表里没有是 null。 */
  config(project: string): Promise<string | null>;
  /** 跑一条 pg，input 交给标准输入。 */
  run(args: string[], input: string, lang?: PgLang): Promise<PgResult>;
  /** 改了计划以后重取看板（步的详情也重取）。 */
  refresh(): Promise<void>;
}

export const inboxDeps: InboxDeps = {
  config: configOf,
  run: (args, input, lang) => runPgResult(args, undefined, lang, input),
  refresh: refreshAfterChange,
};

type Output = RpcOutput<typeof inboxRespondRpc>;

interface WriteInput {
  project: string;
  inbox: string;
  rev: string;
  /** 答复或备注原文；撤回没有。 */
  text?: string;
  /** 提问卡的结构化答复（答复、修改）：给了就交它、不交 text。 */
  answers?: QuestionReply;
  lang?: PgLang;
}

/**
 * 跑一条 pg inbox <op>。提问卡的答复整份 JSON 经标准输入交给 --answers -，别的交原文。答复为空（没答一题也没写总备注）
 * 先在这里拒（pg 也会拒）。pg 拒了（多半是这件事刚变过）回 ok: false、原话放 detail，不重试；
 * 成没成都重取看板，界面拿到的是 pg 此刻的样子。
 */
export async function writeInbox(deps: InboxDeps, op: InboxOp, input: WriteInput): Promise<Output> {
  const answers = op === "respond" || op === "edit" ? input.answers : undefined;
  const text = op === "reopen" ? "" : answers ? JSON.stringify(answers) : (input.text ?? "");
  const empty = answers ? !answers.answers.length && !answers.note?.trim() : op === "respond" && !text.trim();
  if (empty) return { ok: false, error: problem("inbox-response-empty") };
  const config = await deps.config(input.project);
  if (!config) return { ok: false, error: notLocal(input.project) };
  const args = ["inbox", op, input.inbox, "--rev", input.rev, "--config", config, ...(answers ? ["--answers", "-"] : [])];
  const result = await deps.run(args, text, input.lang);
  await deps.refresh();
  return result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) };
}

/** 四个 RPC 的处理函数：只收入参，用不到 Paseo（不起会话、不发消息）。 */
export function inboxHandlers(deps: InboxDeps) {
  return {
    respond: (input: RpcInput<typeof inboxRespondRpc>) => writeInbox(deps, "respond", input),
    done: ({ note, ...input }: RpcInput<typeof inboxDoneRpc>) => writeInbox(deps, "done", { ...input, text: note ?? "" }),
    edit: (input: RpcInput<typeof inboxEditRpc>) => writeInbox(deps, "edit", input),
    reopen: (input: RpcInput<typeof inboxReopenRpc>) => writeInbox(deps, "reopen", input),
  };
}
