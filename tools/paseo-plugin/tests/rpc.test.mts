import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { defineRpc, type PluginRpcContract } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z, type ZodType } from "zod";
import { callRpcJob } from "../client/rpc.ts";
import { rpcJobs } from "../server/rpc.ts";
import { type JobRequest, jobRpc } from "../shared/rpc.ts";

const countRpc = defineRpc({
  name: "probe.count",
  input: z.object({ count: z.string().transform(Number) }),
  output: z.object({ count: z.number().transform(String) }),
});
const otherRpc = { ...countRpc, name: "probe.other" };

function host(t: TestContext) {
  const handlers = new Map<string, (input: unknown) => unknown>();
  const context = {} as PluginHandlerContext;
  const jobs = rpcJobs({
    handle<Input>(contract: PluginRpcContract<ZodType<Input>>, run: (input: Input, ctx: PluginHandlerContext) => unknown) {
      handlers.set(contract.name, (input) => run(contract.input.parse(input), context));
    },
  } as Pick<PluginServerContext, "handle">);
  t.after(jobs.stop);
  return {
    jobs,
    call(contract: typeof countRpc, request: JobRequest<{ count: string }>) {
      const wire = jobRpc(contract);
      return wire.output.parse(handlers.get(wire.name)!(request));
    },
  };
}

test("a slow RPC acknowledges once, allows polling while blocked, and returns the original validated result", { timeout: 2_000 }, async (t) => {
  const { jobs, call } = host(t);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  let executions = 0;
  jobs.handle(countRpc, async ({ count }) => {
    executions += 1;
    await gate;
    return { count: count + 1 };
  });
  const calls: string[] = [];
  const out = await callRpcJob(
    async (request) => {
      calls.push(request.op);
      return call(countRpc, request);
    },
    { count: "4" },
    async () => {
      finish();
      await new Promise((resolve) => setImmediate(resolve));
    },
  );
  assert.deepEqual(out, { count: "5" });
  assert.deepEqual(calls, ["start", "poll", "poll"]);
  assert.equal(executions, 1);
});

test("polls return the same failure, cannot cross RPCs, and expire after completion", async (t) => {
  const { jobs, call } = host(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  jobs.handle(countRpc, () => { throw new Error("operation failed"); });
  jobs.handle(otherRpc, ({ count }) => ({ count }));
  const started = call(countRpc, { op: "start", input: { count: "2" } });
  assert.equal(started.state, "running");
  const poll = { op: "poll", id: started.id } as const;
  assert.deepEqual(call(otherRpc, poll), { state: "missing" });
  await new Promise((resolve) => setImmediate(resolve));
  for (let repeat = 0; repeat < 2; repeat += 1) {
    assert.deepEqual(call(countRpc, poll), { state: "failed", error: "operation failed" });
  }
  now += 61_000;
  assert.deepEqual(call(countRpc, poll), { state: "missing" });
});

test("lost job state reports a failure without restarting the operation", async () => {
  let starts = 0;
  await assert.rejects(callRpcJob(async (request) => {
    if (request.op === "poll") return { state: "missing" };
    starts += 1;
    return { state: "running", id: "old" };
  }, {}), /no longer has this request's status/);
  assert.equal(starts, 1);
});

test("async jobs use long-lived server.paseo when present and fall back to context.paseo on older hosts", async (t) => {
  const longLived = { id: "server-paseo" } as unknown as PluginHandlerContext["paseo"];
  let scopedClosed = false;
  const scoped = {
    get state() {
      if (scopedClosed) throw new Error("Daemon client closed");
      return "open";
    },
  } as unknown as PluginHandlerContext["paseo"];

  const handlers = new Map<string, (input: unknown) => unknown>();
  const jobs = rpcJobs({
    paseo: longLived,
    handle<Input>(contract: PluginRpcContract<ZodType<Input>>, run: (input: Input, ctx: PluginHandlerContext) => unknown) {
      handlers.set(contract.name, (input) => {
        scopedClosed = false;
        try {
          return run(contract.input.parse(input), { paseo: scoped });
        } finally {
          scopedClosed = true;
        }
      });
    },
  } as Pick<PluginServerContext, "handle"> & { paseo: PluginHandlerContext["paseo"] });
  t.after(jobs.stop);

  let seen: PluginHandlerContext["paseo"] | undefined;
  jobs.handle(countRpc, async ({ count }, { paseo }) => {
    seen = paseo;
    return { count: count + 1 };
  });

  const wire = jobRpc(countRpc);
  const out = await callRpcJob(
    async (request) => wire.output.parse(handlers.get(wire.name)!(request)),
    { count: "7" },
    () => new Promise((resolve) => setImmediate(resolve)),
  );
  assert.deepEqual(out, { count: "8" });
  assert.equal(seen, longLived);

  // 旧版宿主没有 server.paseo 时沿用 context.paseo。
  const legacyHandlers = new Map<string, (input: unknown) => unknown>();
  const legacyPaseo = { id: "legacy-paseo" } as unknown as PluginHandlerContext["paseo"];
  const legacyJobs = rpcJobs({
    handle<Input>(contract: PluginRpcContract<ZodType<Input>>, run: (input: Input, ctx: PluginHandlerContext) => unknown) {
      legacyHandlers.set(contract.name, (input) => run(contract.input.parse(input), { paseo: legacyPaseo }));
    },
  } as Pick<PluginServerContext, "handle">);
  t.after(legacyJobs.stop);

  let legacySeen: PluginHandlerContext["paseo"] | undefined;
  legacyJobs.handle(countRpc, async ({ count }, { paseo }) => {
    legacySeen = paseo;
    return { count: count + 2 };
  });
  const legacyOut = await callRpcJob(
    async (request) => wire.output.parse(legacyHandlers.get(wire.name)!(request)),
    { count: "7" },
    () => new Promise((resolve) => setImmediate(resolve)),
  );
  assert.deepEqual(legacyOut, { count: "9" });
  assert.equal(legacySeen, legacyPaseo);
});

test("server RPCs only bypass the job boundary for in-memory starts and status reads", () => {
  const sources = ["../index.server.ts", "../server/questions.ts"].map((file) =>
    readFileSync(new URL(file, import.meta.url), "utf8"),
  );
  const directlyHandled = sources.flatMap((source) => [...source.matchAll(/\bserver\.handle\(\s*(\w+)/g)].map((m) => m[1]));
  assert.deepEqual(directlyHandled.sort(), ["attachmentBytesRpc", "dispatchWatchRpc", "healthMeasureStateRpc", "healthSetRpc", "healthSetStateRpc"]);
});
