import { defineRpc, type PluginRpcContract } from "@getpaseo/plugin";
import { z } from "zod";

/** Paseo 给单次插件 RPC 30 秒。会等子进程或 SDK 的操作先交回编号，随后只查这次的状态。 */
export function jobRpc<Input, WireInput, Output, WireOutput>(
  contract: PluginRpcContract<z.ZodType<Input, WireInput>, z.ZodType<Output, WireOutput>>,
) {
  const id = z.uuid();
  return defineRpc({
    name: contract.name,
    input: z.discriminatedUnion("op", [
      z.object({ op: z.literal("start"), input: contract.input }),
      z.object({ op: z.literal("poll"), id }),
    ]),
    output: z.discriminatedUnion("state", [
      z.object({ state: z.literal("running"), id }),
      z.object({ state: z.literal("done"), value: contract.output }),
      z.object({ state: z.literal("failed"), error: z.string() }),
      z.object({ state: z.literal("missing") }),
    ]),
  });
}

export type JobRequest<Input> = { op: "start"; input: Input } | { op: "poll"; id: string };
export type JobReply<Output> =
  | { state: "running"; id: string }
  | { state: "done"; value: Output }
  | { state: "failed"; error: string }
  | { state: "missing" };
