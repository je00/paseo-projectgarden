import type { PluginRpcContract } from "@getpaseo/plugin";
import { type PluginClientContext, useRpc } from "@getpaseo/plugin/client";
import { useCallback, useMemo } from "react";
import type { ZodType } from "zod";
import { type JobReply, type JobRequest, jobRpc } from "../shared/rpc";

const POLL_MS = [250, 500, 1_000] as const;

export async function waitForRpcPoll(attempt: number) {
  const delay = POLL_MS[Math.min(attempt, POLL_MS.length - 1)];
  await new Promise((resolve) => setTimeout(() => resolve(null), delay));
}

/** 只发一次起任务，等到结果才结束原来的读数或写操作。轮询丢了编号时也不会重发写操作。 */
export async function callRpcJob<Input, Output>(
  send: (request: JobRequest<Input>) => Promise<JobReply<Output>>,
  input: Input,
  wait = waitForRpcPoll,
): Promise<Output> {
  let reply = await send({ op: "start", input });
  for (let attempt = 0; reply.state === "running"; attempt += 1) {
    if (attempt > 0) await wait(attempt - 1);
    reply = await send({ op: "poll", id: reply.id });
  }
  if (reply.state === "done") return reply.value;
  if (reply.state === "failed") throw new Error(reply.error);
  throw new Error("The plugin no longer has this request's status.");
}

export function useRpcJob<Input, WireInput, Output, WireOutput>(
  contract: PluginRpcContract<ZodType<Input, WireInput>, ZodType<Output, WireOutput>>,
) {
  const wire = useMemo(() => jobRpc(contract), [contract]);
  const send = useRpc(wire);
  return useCallback((input: WireInput) => callRpcJob<WireInput, Output>(send, input), [send]);
}

/** 同一个协议也用于插件入口的实时刷新和自动接入。 */
export function runRpcJob<Input, WireInput, Output, WireOutput>(
  client: Pick<PluginClientContext, "rpc">,
  contract: PluginRpcContract<ZodType<Input, WireInput>, ZodType<Output, WireOutput>>,
  input: WireInput,
) {
  const wire = jobRpc(contract);
  return callRpcJob<WireInput, Output>((request) => client.rpc(wire, request), input);
}
