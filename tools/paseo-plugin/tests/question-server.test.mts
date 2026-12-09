import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { AgentToolDefinition, PluginServerContext } from "@getpaseo/plugin/server";
import { callRpcJob } from "../client/rpc.ts";
import { layersSchema } from "../shared/board.ts";
import { askInputSchema, QUESTION_METADATA_KEY, QUESTION_TIMELINE_KIND } from "../shared/questions.ts";
import type { JobReply, JobRequest } from "../shared/rpc.ts";
import { type AttachmentLookup, registerQuestions } from "../server/questions.ts";
import { QuestionStore, timelineRound } from "../server/question-store.ts";
import { rpcJobs } from "../server/rpc.ts";
import { layersInput, plugin, questionInput, req } from "./fixtures.mts";

const agentId = "agent-1";
const board = (state: string) => layersSchema.parse({
  ...layersInput({ requirements: [{ ...req("r", []), state }] }), projects: [{ id: "p", name: "P", key: "local:/repo", language: "en" }],
});

async function host(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "pg-questions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const operations: string[] = [];
  const messages: { text: string; options: { activeTurnBehavior: string; messageId: string } }[] = [];
  const timeline = new Map<string, { kind: string; data: { state: string } }>();
  const agent = { id: agentId, metadata: {} as Record<string, unknown>, archivedAt: null as string | null, activeTurn: null as { turnId: string } | null };
  let timelineUnavailable = false;
  let sendUnavailable = false;
  const paseo = { agents: { ref: (id: string) => {
    assert.equal(id, agentId);
    return {
      refresh: async () => ({ agent }),
      timeline: { async append(item: { id: string; kind: string; data: { state: string } }) {
        if (timelineUnavailable) throw new Error("timeline unavailable");
        operations.push(`timeline:${item.data.state}`);
        timeline.set(item.id, item);
      } },
      async setMetadata(patch: typeof agent.metadata) {
        operations.push(patch[QUESTION_METADATA_KEY] === null ? "clear" : "metadata");
        Object.assign(agent.metadata, patch);
      },
      async send(text: string, options: (typeof messages)[number]["options"]) {
        operations.push("send");
        messages.push({ text, options });
        if (sendUnavailable) throw new Error("receipt unavailable");
      },
      async respondToPermission({ requestId }: { requestId: string }) { operations.push(`allow:${requestId}`); },
    };
  } } };
  const context = { paseo, agent, signal: new AbortController().signal };
  let data = board("to-clarify");
  // 假的附件查询：gone 里的算不在，别的都在；记下每次查了哪些
  const looked: string[][] = [];
  let gone: string[] = [];
  const attachments: AttachmentLookup = async (project, paths) => {
    looked.push([project, ...paths]);
    if (gone.length) return { missing: gone };
    return { refs: new Map(paths.map((path) => [path, { path, name: path.split("/").at(-1)!, kind: "image" as const, size: 1, digest: `d-${path}` }])) };
  };

  function start() {
    type Handler = (input: Record<string, unknown>, ctx: typeof context) => Promise<unknown>;
    type WireHandler = (input: JobRequest<Record<string, unknown>>, ctx: typeof context) => JobReply<unknown>;
    const hooks = new Map<string, Handler>();
    const rpc = new Map<string, WireHandler>();
    const server = {
      addHook(name: string, handler: Handler) { hooks.set(name, handler); return () => hooks.delete(name); },
      handle(contract: { name: string }, handler: WireHandler) { rpc.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    const jobs = rpcJobs(server);
    t.after(jobs.stop);
    const questions = registerQuestions(server, jobs, { store: new QuestionStore(directory), board: () => data, attachments });
    t.after(questions.stop);
    return {
      hooks, questions,
      turnEnded: () => hooks.get("agent.turn.after")?.({ agent, turnId: "turn-1", outcome: { kind: "completed" } }, context),
      rpc: (name: string, input: Record<string, unknown>) => callRpcJob(
        async (request) => rpc.get(`questions.${name}`)!(request, context),
        { agentId, ...input },
        () => new Promise((resolve) => setImmediate(resolve)),
      ),
      permission: (id: string, name: string) => hooks.get("agent.permission.before")!({ agent, request: { id, name, kind: "tool" } }, context),
      archive: () => {
        agent.archivedAt = "2026-01-01T00:00:00Z";
        return hooks.get("agent.archive.after")!({ agent, archivedAt: agent.archivedAt }, context);
      },
      async open(kind = "clarify") {
        const request = { agentId, labels: plugin("p", kind, { "pg.req": "r" }), background: false, purpose: "interactive", appendSystemPrompt: ["Keep existing"], tools: [{ name: "existing" }] };
        const opened = await hooks.get("agent.open.before")!({ request }, context) as typeof request & { tools: AgentToolDefinition[] };
        if (!opened) return;
        assert.equal(opened.tools[0]?.name, "existing");
        assert.equal(opened.appendSystemPrompt[0], "Keep existing");
        assert.match(opened.appendSystemPrompt[1]!, /pg_ask_resolve/);
        return {
          ask: (input: unknown = questionInput) => opened.tools[1]!.execute(input, context as unknown as Parameters<AgentToolDefinition["execute"]>[1]),
          resolve: (summary?: string) => opened.tools[2]!.execute({ summary }, context as unknown as Parameters<AgentToolDefinition["execute"]>[1]),
        };
      },
    };
  }
  const history = async () => JSON.parse(await readFile(join(directory, `${agentId}.json`), "utf8")).rounds;
  return { start, agent, operations, timeline, messages, history, looked, setGone: (paths: string[]) => { gone = paths; }, setBoard: (state: string) => (data = board(state)), failTimeline: () => { timelineUnavailable = true; }, restoreTimeline: () => { timelineUnavailable = false; }, failSend: () => { sendUnavailable = true; } };
}

test("server registers scoped tools and submits one queued message for a concurrent round", async (t) => {
  const h = await host(t);
  const s = h.start();
  assert.equal(await s.open("deploy"), undefined);
  await s.permission("excluded", "mcp__paseo__pg_ask");
  const tool = (await s.open())!;
  await s.permission("ask", "mcp__paseo__pg_ask");
  await s.permission("unrelated", "mcp__paseo__pg_dispatch");
  h.agent.activeTurn = { turnId: "turn-1" };
  assert.match((await tool.ask()).text ?? "", /wait/i);
  assert.deepEqual(h.agent.metadata[QUESTION_METADATA_KEY], { v: 1, round: 1, title: "Next release", count: 3, project: "p", req: "r" });
  await s.turnEnded();
  await s.questions.reconcile(board("to-clarify"));
  assert.equal(h.timeline.size, 0);
  h.agent.activeTurn = null;
  await s.turnEnded();
  assert.equal(h.timeline.get("pg-ask-1")?.kind, QUESTION_TIMELINE_KIND);
  assert.deepEqual(await s.rpc("submit", { round: 1, answers: [{ id: "layout", choices: ["Unknown"] }] }), { status: "invalid-answer" });
  const input = { round: 1, answers: [{ id: "layout", note: "Either" }, { id: "checks", choices: ["Typecheck"], note: "Also locally" }], note: "Ship tomorrow" };
  assert.deepEqual(await Promise.all([s.rpc("submit", input), s.rpc("submit", input)]), [{ status: "submitted" }, { status: "stale" }]);
  assert.deepEqual(h.operations.slice(-3), ["timeline:answered", "clear", "send"]);
  assert.deepEqual(h.operations.filter((event) => event.startsWith("allow:")), ["allow:ask"]);
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0]!.options.activeTurnBehavior, "queue");
  assert.ok(h.messages[0]!.options.messageId);
  assert.equal(h.messages[0]!.text, "Q1: Either\nQ2: Typecheck (Note: Also locally)\nOverall: Ship tomorrow");
  assert.deepEqual(await s.rpc("get", {}), { round: null, language: null });
  assert.deepEqual((await h.history())[0].answers, input.answers);
});

test("rounds survive reload and only the current round can be replaced, resolved or dismissed", async (t) => {
  const h = await host(t);
  const before = h.start();
  await (await before.open())!.ask();
  // Normal messages and a daemon stopping its runtime do not own the card lifecycle.
  for (const hook of ["agent.turn.before", "agent.close.after"]) assert.equal(before.hooks.has(hook), false);
  before.questions.stop();
  const s = h.start();
  assert.equal(((await s.rpc("get", {})) as { round: { round: number } }).round.round, 1);
  const tool = (await s.open())!;
  assert.equal((await tool.ask({ ...questionInput, title: "界".repeat(23_000) })).isError, true);
  assert.deepEqual((await h.history()).map((round: { state: string }) => round.state), ["pending"]);
  await tool.ask();
  assert.deepEqual(await s.rpc("dismiss", { round: 1 }), { status: "stale" });
  await tool.resolve("Discussed in chat");
  await tool.ask();
  assert.deepEqual(await s.rpc("dismiss", { round: 3 }), { status: "dismissed" });
  await s.turnEnded();
  assert.deepEqual([...h.timeline.values()].map((item) => item.data.state), ["superseded", "resolved", "dismissed"]);
  assert.equal(h.agent.metadata[QUESTION_METADATA_KEY], null);
});

test("only a requirement leaving clarification or an archive closes the current round automatically", async (t) => {
  const h = await host(t);
  const s = h.start();
  await (await s.open())!.ask();
  await s.questions.reconcile(null);
  assert.equal(h.timeline.get("pg-ask-1")?.data.state, "pending");
  await s.questions.reconcile(h.setBoard("clarified"));
  assert.equal(h.timeline.get("pg-ask-1")?.data.state, "closed");
  await (await s.open("detail"))!.ask();
  await s.turnEnded();
  await s.questions.reconcile(board("clarified"));
  assert.equal(h.timeline.get("pg-ask-2")?.data.state, "pending");
  await s.archive();
  assert.equal(h.timeline.get("pg-ask-2")?.data.state, "pending");
  assert.equal((await h.history())[1].state, "closed");
  assert.equal(h.agent.metadata[QUESTION_METADATA_KEY], null);
});

test("projection failures can be repaired and an uncertain send is never blindly replayed", async (t) => {
  const h = await host(t);
  const s = h.start();
  await (await s.open())!.ask();
  h.failTimeline();
  await s.turnEnded();
  h.failSend();
  const input = { round: 1, note: "Keep the original answer" };
  assert.deepEqual(await s.rpc("submit", input), { status: "delivery-unconfirmed" });
  assert.equal(h.agent.metadata[QUESTION_METADATA_KEY], null);
  h.restoreTimeline();
  await s.questions.reconcile(board("to-clarify"));
  assert.equal(h.timeline.get("pg-ask-1")?.data.state, "answered");
  assert.equal(h.agent.metadata[QUESTION_METADATA_KEY], null);
  assert.deepEqual(await s.rpc("submit", input), { status: "delivery-unconfirmed" });
  assert.equal(h.messages.length, 1);
  assert.equal((await h.history())[0].note, input.note);
});

test("pg_ask attachments: one lookup fills in metadata, the timeline carries the project, a missing path refuses the round", async (t) => {
  const h = await host(t);
  const s = h.start();
  const tool = (await s.open())!;
  const [first, ...rest] = questionInput.questions;
  const asked = {
    ...questionInput,
    attachments: ["assets/requirements/r/a.png"],
    questions: [{ ...first, attachments: ["draft:requirements/r/b.html", "assets/requirements/r/a.png"] }, ...rest],
  };
  h.setGone(["draft:requirements/r/b.html"]);
  const refused = await tool.ask(asked);
  assert.deepEqual([refused.isError, /draft:requirements\/r\/b\.html/.test(refused.text ?? "")], [true, true]);
  assert.equal((await h.history().catch(() => [])).length, 0);
  h.setGone([]);
  assert.deepEqual(["assets/steps/s/x.zip", "assets/ideas/i/a.png"].map((path) => askInputSchema.safeParse({ ...asked, attachments: [path] }).success), [false, false]);
  await tool.ask(asked);
  assert.deepEqual(h.looked.at(-1), ["p", "assets/requirements/r/a.png", "draft:requirements/r/b.html"]);
  await s.turnEnded();
  const shown = h.timeline.get("pg-ask-1")!.data as unknown as { project?: string; attachments?: { digest: string }[]; questions: { attachments?: { name: string }[] }[] };
  assert.deepEqual([shown.project, shown.attachments?.map((item) => item.digest), shown.questions.map((question) => question.attachments?.map((item) => item.name))],
    ["p", ["d-assets/requirements/r/a.png"], [["b.html", "a.png"], undefined, undefined]]);
  await tool.ask();
  await s.turnEnded();
  assert.deepEqual(Object.keys(h.timeline.get("pg-ask-2")!.data).sort(), ["questions", "round", "state", "title"]);
});

test("one history file mixing rounds without attachment keys and older rounds with attachment refs reads back whole", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pg-questions-mixed-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ref = { path: "draft:requirements/r/a.png", name: "a.png", kind: "image", size: 1, digest: "d" };
  const [first, ...rest] = questionInput.questions;
  const stored = { ...questionInput, state: "closed", askedAt: "2026-01-01T00:00:00.000Z", project: "p", language: "en" };
  const rounds = [
    { ...stored, round: 1, attachments: [ref], questions: [{ ...first, attachments: [ref] }, ...rest] },
    { ...stored, round: 2 },
    { ...stored, round: 3, detail: "Why now", questions: [{ ...first, attachments: [ref] }, ...rest] },
  ];
  await writeFile(join(directory, "mixed.json"), JSON.stringify({ v: 1, agent: "mixed", rounds }));
  const read = await new QuestionStore(directory).forAgent("mixed", async (history) => history.rounds);
  const shown = read.map(timelineRound);
  assert.deepEqual(shown.map((round) => [round.project, round.attachments?.length, round.questions[0]!.attachments?.length, round.detail]),
    [["p", 1, 1, undefined], [undefined, undefined, undefined, undefined], ["p", undefined, 1, "Why now"]]);
  assert.deepEqual(Object.keys(shown[1]!).sort(), ["questions", "round", "state", "title"]);
});
