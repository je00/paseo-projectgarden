import { randomUUID } from "node:crypto";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import type { ZodType } from "zod";
import { type JobReply, jobRpc } from "../shared/rpc";

const RESULT_TTL_MS = 60_000;

type JobServer = Pick<PluginServerContext, "handle"> & {
  /** Paseo 0.22+ 在 contribute(server) 传入插件级长连 paseo；单次 RPC 的 context.paseo 在处理函数返回后即关闭。 */
  paseo?: PluginHandlerContext["paseo"];
};

/** 每个入口只认自己起的任务；工作沿用原来的超时和排队，状态查询只读内存。 */
export function rpcJobs(server: JobServer) {
  const prune: Array<(now: number) => void> = [];
  const sweep = (now: number) => prune.forEach((drop) => drop(now));
  const timer = setInterval(() => sweep(Date.now()), RESULT_TTL_MS).unref();

  function handle<Input, WireInput, Output, WireOutput>(
    contract: PluginRpcContract<ZodType<Input, WireInput>, ZodType<Output, WireOutput>>,
    run: (input: NoInfer<Input>, context: PluginHandlerContext) => NoInfer<WireOutput> | Promise<NoInfer<WireOutput>>,
  ): void {
    type Reply = JobReply<WireOutput>;
    const jobs = new Map<string, { reply: Reply; expiresAt: number }>();
    prune.push((now) => {
      for (const [id, job] of jobs) if (job.expiresAt <= now) jobs.delete(id);
    });

    server.handle(jobRpc(contract), (request, context): Reply => {
      if (request.op === "poll") {
        const job = jobs.get(request.id);
        return job && job.expiresAt > Date.now() ? job.reply : { state: "missing" };
      }

      const id = randomUUID();
      const reply = { state: "running", id } as const;
      const job: { reply: Reply; expiresAt: number } = { reply, expiresAt: Infinity };
      jobs.set(id, job);
      const finish = (result: Reply) => {
        job.reply = result;
        job.expiresAt = Date.now() + RESULT_TTL_MS;
      };
      // 任务在 RPC 返回后异步执行，优先用插件级长连 server.paseo；旧版宿主没有时沿用 context.paseo。
      const jobContext: PluginHandlerContext = server.paseo ? { ...context, paseo: server.paseo } : context;
      void Promise.resolve().then(() => run(request.input, jobContext)).then(
        (value) => finish({ state: "done", value }),
        (caught: unknown) => finish({ state: "failed", error: caught instanceof Error ? caught.message : String(caught) }),
      );
      return reply;
    });
  }

  return {
    handle,
    stop() {
      clearInterval(timer);
      sweep(Infinity);
    },
  };
}
