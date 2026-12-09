import { join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { defineAgentTool, type AgentToolContext, type PluginServerContext } from "@getpaseo/plugin/server";
import type { Layers } from "../shared/board";
import {
  askInputSchema, dismissQuestionRpc, formatQuestionReply, normalizeQuestionReply, QUESTION_METADATA_KEY,
  QUESTION_TIMELINE_KIND, questionAgentIdSchema, questionRoundRpc, resolveInputSchema, submitQuestionRpc, type QuestionRound,
} from "../shared/questions";
import type { AttachmentRef } from "../shared/attachments";
import { attachmentDeps, attachmentHandlers } from "./attachments";
import { getBoard } from "./board";
import { within } from "./dispatch";
import type { rpcJobs } from "./rpc";
import { questionWords } from "./i18n/questions";
import { storeDir } from "./projects";
import { askName, canAsk, isQuestionPermission, questionTarget, resolveName, type QuestionTarget } from "./question-scope";
import { closeRound, pendingRound, QuestionStore, timelineRound, type QuestionHistory, type StoredRound } from "./question-store";

type Paseo = AgentToolContext["paseo"];
type AgentRef = ReturnType<Paseo["agents"]["ref"]>;
type TimelineAgent = Pick<NonNullable<ReturnType<AgentRef["current"]>>, "activeTurn" | "archivedAt">;

const TIMELINE_LIMIT = 65_536;
const OPEN_LOOKUP_MS = 5_000;

function fitsTimeline(data: QuestionRound): boolean {
  return Buffer.byteLength(JSON.stringify(data)) <= TIMELINE_LIMIT;
}

function requirementState(board: Layers | null, { project, req }: QuestionTarget): "clarifying" | "left" | undefined {
  if (!req || !board?.projects.some((row) => row.id === project && !row.error)) return;
  const detail = board.project_details.find(({ id }) => id === project);
  if (detail) return detail.requirements.some((item) => item.req === req && item.state === "to-clarify") ? "clarifying" : "left";
}

async function readableBoard(): Promise<Layers | null> {
  const board = await getBoard();
  return board.error ? null : board.data;
}

export type AttachmentLookup = (project: string, paths: string[]) => Promise<
  { refs: ReadonlyMap<string, AttachmentRef> } | { missing: string[] } | { error: string }
>;

/** 提问卡带的附件：一次 pg attach show 补上名字、类型、大小、摘要；有不在的（草稿换了机器、刚删）整轮拒掉、列出来。 */
export const lookupAttachments: AttachmentLookup = async (project, paths) => {
  const { items, error } = await attachmentHandlers(attachmentDeps).status({ project, paths });
  if (error) return { error: error.detail ?? error.code };
  const missing = items.filter((item) => !item.attachment).map((item) => item.path);
  if (missing.length) return { missing };
  return {
    refs: new Map(items.flatMap(({ path, attachment: a }) => (a ? [[path, { path, name: a.name, kind: a.kind, size: a.size, digest: a.digest }] as const] : []))),
  };
};

function report(operation: string, error: unknown): void {
  // SDK and schema errors can repeat question text. Keep that content out of plugin logs.
  console.error(`[questions] ${operation} failed (${error instanceof Error ? error.name : "error"})`);
}

export function registerQuestions(server: PluginServerContext, jobs: Pick<ReturnType<typeof rpcJobs>, "handle">, {
  store = new QuestionStore(join(storeDir(), "questions")),
  board = readableBoard,
  attachments = lookupAttachments,
}: { store?: QuestionStore; board?: () => Layers | null | Promise<Layers | null>; attachments?: AttachmentLookup } = {}) {
  const eligible = new Set<string>();
  let host: Paseo | undefined;
  let reconciling = false;

  function setPaseo(paseo: Paseo): void {
    // Paseo supplies its daemon-wide plugin SDK on hooks and RPCs. It owns that connection.
    host = paseo;
  }

  async function synchronize(ref: AgentRef, history: QuestionHistory, agent?: TimelineAgent): Promise<boolean> {
    const dirty = history.rounds.filter((round) => round.needsSync);
    if (!dirty.length) return true;
    const pending = pendingRound(history);
    // Paseo folds rows before the final assistant reply and keeps an upsert at its original position.
    // Publish the metadata now, but wait for the turn to finish before appending the card.
    let timelineSynced = Boolean(agent && (agent.archivedAt || !agent.activeTurn));
    try {
      if (timelineSynced && !agent?.archivedAt) {
        for (const round of dirty) {
          await ref.timeline.append({
            type: "plugin", id: `pg-ask-${round.round}`, kind: QUESTION_TIMELINE_KIND, version: 1, data: timelineRound(round),
          });
        }
      }
    } catch (caught) {
      timelineSynced = false;
      report("timeline update", caught);
    }
    try {
      await ref.setMetadata({
        [QUESTION_METADATA_KEY]: pending ? {
          v: 1, round: pending.round, title: pending.title, count: pending.questions.length, project: pending.project,
          ...(pending.req ? { req: pending.req } : {}),
        } : null,
      });
      if (!timelineSynced) return false;
      for (const round of dirty) delete round.needsSync;
      await store.save(history);
      return true;
    } catch (caught) {
      report("pending summary update", caught);
      return false;
    }
  }

  async function deliver(ref: AgentRef, history: QuestionHistory, round: StoredRound): Promise<boolean> {
    // Record the attempt before crossing into the daemon. Older supported daemons can enqueue
    // the same id again if the first receipt is lost, so replay only an unattempted send.
    const snapshot = await ref.refresh().catch(() => null);
    if (!snapshot || snapshot.agent.archivedAt) return false;
    round.delivery = "attempted";
    await store.save(history);
    try {
      await ref.send(formatQuestionReply(round, round, round.language), {
        activeTurnBehavior: "queue", messageId: `pg-ask-answer-${history.agent}-${round.round}`,
      });
      round.delivery = "sent";
      await store.save(history);
      return true;
    } catch (caught) {
      report("answer delivery", caught);
      return false;
    }
  }

  function toolsFor(agentId: string, target: QuestionTarget, clarify: boolean) {
    const words = questionWords(target.language);
    const ask = defineAgentTool({
      name: askName,
      description: "Show one round of planning questions as a card. End your turn and wait for the user's answers.",
      input: askInputSchema,
      execute: async (input, { agent, paseo, signal }) => {
        if (agent.id !== agentId) throw new Error("Question tool belongs to another agent");
        setPaseo(paseo);
        const paths = [...new Set([...(input.attachments ?? []), ...input.questions.flatMap((question) => question.attachments ?? [])])];
        const found = paths.length ? await attachments(target.project, paths) : { refs: new Map<string, AttachmentRef>() };
        if ("missing" in found) return { text: words.attachmentsMissing(found.missing.join(", ")), isError: true };
        if ("error" in found) return { text: words.attachmentsFailed(found.error), isError: true };
        const refs = (list?: readonly string[]) => (list?.length ? { attachments: list.map((path) => found.refs.get(path)!) } : {});
        const { attachments: _paths, questions, ...rest } = input;
        return store.forAgent(agentId, async (history) => {
          const state = requirementState(await board(), target);
          signal.throwIfAborted();
          const next: StoredRound = {
            ...rest, ...refs(input.attachments),
            questions: questions.map(({ attachments: own, ...question }) => ({ ...question, ...refs(own) })),
            ...target, round: (history.rounds.at(-1)?.round ?? 0) + 1,
            state: "pending", askedAt: new Date().toISOString(), needsSync: true,
            ...(state === "clarifying" || (target.req && state === undefined && clarify) ? { watchingClarification: true } : {}),
          };
          if (!fitsTimeline({ ...timelineRound(next), state: "superseded" })) return { text: words.tooLarge, isError: true };
          const previous = pendingRound(history);
          if (previous) closeRound(previous, "superseded");
          history.rounds.push(next);
          await store.save(history);
          const synced = await synchronize(paseo.agents.ref(agentId), history);
          return { text: synced ? words.asked : words.syncing };
        });
      },
    });
    const resolve = defineAgentTool({
      name: resolveName,
      description: "Close your current card when the user has answered in chat and no follow-up is needed.",
      input: resolveInputSchema,
      execute: async ({ summary }, { agent, paseo, signal }) => {
        if (agent.id !== agentId) throw new Error("Question tool belongs to another agent");
        setPaseo(paseo);
        return store.forAgent(agentId, async (history) => {
          signal.throwIfAborted();
          const round = pendingRound(history);
          if (!round) return { text: words.noRound };
          if (summary) round.summary = summary;
          closeRound(round, "resolved");
          await store.save(history);
          await synchronize(paseo.agents.ref(agentId), history);
          return { text: words.resolved };
        });
      },
    });
    return [ask, resolve];
  }

  async function submit(input: RpcInput<typeof submitQuestionRpc>, paseo: Paseo): Promise<RpcOutput<typeof submitQuestionRpc>> {
    return store.forAgent(input.agentId, async (history) => {
      const round = pendingRound(history);
      if (!round || round.round !== input.round) {
        const earlier = history.rounds.find((entry) => entry.round === input.round);
        return { status: earlier?.delivery === "attempted" || earlier?.delivery === "ready" ? "delivery-unconfirmed" : "stale" };
      }
      const reply = normalizeQuestionReply(round.questions, input);
      if (!reply) return { status: "invalid-answer" };
      const ref = paseo.agents.ref(input.agentId);
      if (!fitsTimeline({ ...timelineRound(round), ...reply, state: "answered" })) return { status: "too-large" };
      const snapshot = await ref.refresh();
      if (!snapshot || snapshot.agent.archivedAt) return { status: "stale" };
      closeRound(round, "answered");
      Object.assign(round, reply, { delivery: "ready" });
      await store.save(history);
      await synchronize(ref, history, snapshot.agent);
      return { status: (await deliver(ref, history, round)) ? "submitted" : "delivery-unconfirmed" };
    });
  }

  jobs.handle(questionRoundRpc, ({ agentId }, { paseo }) => {
    setPaseo(paseo);
    return store.forAgent(agentId, async (history) => {
      const round = pendingRound(history);
      return round ? { round: timelineRound(round), language: round.language } : { round: null, language: null };
    });
  });
  jobs.handle(submitQuestionRpc, (input, { paseo }) => {
    setPaseo(paseo);
    return submit(input, paseo);
  });
  jobs.handle(dismissQuestionRpc, ({ agentId, round: number }, { paseo }): Promise<RpcOutput<typeof dismissQuestionRpc>> => {
    setPaseo(paseo);
    return store.forAgent(agentId, async (history) => {
      const round = pendingRound(history);
      if (!round || round.round !== number) return { status: "stale" };
      closeRound(round, "dismissed");
      await store.save(history);
      const ref = paseo.agents.ref(agentId);
      const snapshot = await ref.refresh().catch(() => null);
      await synchronize(ref, history, snapshot?.agent);
      return { status: "dismissed" };
    });
  });

  const stops = [
    server.addHook("agent.open.before", async ({ request }, { paseo }) => {
      setPaseo(paseo);
      if (request.purpose !== "interactive") return;
      eligible.delete(request.agentId);
      if (!canAsk(request) || !questionAgentIdSchema.safeParse(request.agentId).success) return;
      try {
        const target = await within("question scope", Promise.resolve(board()).then((data) => questionTarget(request, paseo, data)), OPEN_LOOKUP_MS);
        if (!target) return;
        eligible.add(request.agentId);
        return {
          ...request,
          tools: [...request.tools, ...toolsFor(request.agentId, target, request.labels["pg.kind"] === "clarify")],
          appendSystemPrompt: [...(request.appendSystemPrompt ?? []), questionWords(target.language).prompt],
        };
      } catch (caught) {
        report("tool attachment", caught);
      }
    }),
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
      setPaseo(paseo);
      if (!eligible.has(agent.id) || !isQuestionPermission(request)) return;
      await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response: { behavior: "allow" } });
    }),
    server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
      setPaseo(paseo);
      if (!questionAgentIdSchema.safeParse(agent.id).success) return;
      await store.forAgent(agent.id, async (history) => {
        if (!history.rounds.some((round) => round.needsSync)) return;
        const ref = paseo.agents.ref(agent.id);
        const snapshot = await ref.refresh();
        if (snapshot && !snapshot.agent.activeTurn && !snapshot.agent.archivedAt) {
          await synchronize(ref, history, snapshot.agent);
        }
      });
    }),
    server.addHook("agent.archive.after", async ({ agent, archivedAt }, { paseo }) => {
      setPaseo(paseo);
      eligible.delete(agent.id);
      if (!questionAgentIdSchema.safeParse(agent.id).success) return;
      await store.forAgent(agent.id, async (history) => {
        const round = pendingRound(history);
        if (round) {
          closeRound(round, "closed");
          await store.save(history);
        }
        await synchronize(paseo.agents.ref(agent.id), history, { archivedAt });
      });
    }),
  ];

  async function reconcile(data: Layers | null): Promise<void> {
    const paseo = host;
    if (reconciling) return;
    reconciling = true;
    try {
      for (const agentId of await store.agents()) {
        await store.forAgent(agentId, async (history) => {
          const pending = pendingRound(history);
          if (pending) {
            const state = requirementState(data, pending);
            if (state === "left" && pending.watchingClarification) {
              closeRound(pending, "closed");
              await store.save(history);
            } else if (state === "clarifying" && !pending.watchingClarification) {
              pending.watchingClarification = true;
              await store.save(history);
            }
          }
          if (!paseo) return;
          const ready = history.rounds.filter((round) => round.delivery === "ready");
          if (!ready.length && !history.rounds.some((round) => round.needsSync)) return;
          const ref = paseo.agents.ref(agentId);
          const snapshot = await ref.refresh();
          if (!snapshot) return;
          const archived = Boolean(snapshot.agent.archivedAt);
          if (archived && pending?.state === "pending") {
            closeRound(pending, "closed");
            await store.save(history);
          }
          await synchronize(ref, history, snapshot.agent);
          if (!archived) for (const round of ready) await deliver(ref, history, round);
        }).catch((caught) => report("reconcile agent", caught));
      }
    } catch (caught) {
      report("reconcile histories", caught);
    } finally {
      reconciling = false;
    }
  }

  return { setPaseo, reconcile, stop: () => { host = undefined; stops.forEach((stop) => stop()); } };
}
