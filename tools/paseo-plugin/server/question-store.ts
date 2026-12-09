import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { questionAgentIdSchema, questionRoundSchema, type QuestionRound } from "../shared/questions";

const storedRoundSchema = questionRoundSchema.safeExtend({
  askedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().optional(),
  project: z.string().min(1),
  req: z.string().min(1).optional(),
  language: z.enum(["en", "zh"]),
  watchingClarification: z.boolean().optional(),
  summary: z.string().optional(),
  needsSync: z.boolean().optional(),
  delivery: z.enum(["ready", "attempted", "sent"]).optional(),
});
const historySchema = z.strictObject({ v: z.literal(1), agent: questionAgentIdSchema, rounds: z.array(storedRoundSchema) });
export type QuestionHistory = z.infer<typeof historySchema>;
export type StoredRound = z.infer<typeof storedRoundSchema>;

export function pendingRound(history: QuestionHistory): StoredRound | undefined {
  const latest = history.rounds.at(-1);
  return latest?.state === "pending" ? latest : undefined;
}

export function closeRound(round: StoredRound, state: Exclude<QuestionRound["state"], "pending">): void {
  Object.assign(round, { state, closedAt: new Date().toISOString(), needsSync: true });
}

/** 进时间线的那份。带附件的一轮另带项目，卡片照它查附件；不带附件的跟原来一字不差，没刷新的旧页面照常解析。 */
export function timelineRound({ round, title, detail, state, questions, answers, note, attachments, project }: StoredRound): QuestionRound {
  const attached = !!attachments?.length || questions.some((question) => question.attachments?.length);
  return {
    round, title, ...(detail ? { detail } : {}), state, questions,
    ...(attachments?.length ? { attachments } : {}),
    ...(attached ? { project } : {}),
    ...(answers ? { answers } : {}),
    ...(note ? { note } : {}),
  };
}

/** The plugin process owns these files. Hold the agent lock through both the disk and SDK writes. */
export class QuestionStore {
  readonly directory: string;
  private readonly writers = new Map<string, Promise<unknown>>();

  constructor(directory: string) {
    this.directory = directory;
  }

  async forAgent<T>(agent: string, action: (history: QuestionHistory) => Promise<T>): Promise<T> {
    const task = (this.writers.get(agent) ?? Promise.resolve()).catch(() => undefined)
      .then(async () => action(await this.read(agent)));
    this.writers.set(agent, task);
    try {
      return await task;
    } finally {
      if (this.writers.get(agent) === task) this.writers.delete(agent);
    }
  }

  private path(agent: string): string {
    return join(this.directory, `${questionAgentIdSchema.parse(agent)}.json`);
  }

  private async read(agent: string): Promise<QuestionHistory> {
    try {
      const history = historySchema.parse(JSON.parse(await readFile(this.path(agent), "utf8")));
      if (history.agent !== agent) throw new Error("Question history has a different agent id");
      return history;
    } catch (caught) {
      if ((caught as NodeJS.ErrnoException).code !== "ENOENT") throw caught;
      return { v: 1, agent, rounds: [] };
    }
  }

  async save(history: QuestionHistory): Promise<void> {
    const path = this.path(history.agent);
    const temp = join(this.directory, `${randomUUID()}.tmp`);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temp, JSON.stringify(history), { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rename(temp, path);
    } catch (caught) {
      await unlink(temp).catch(() => undefined);
      throw caught;
    }
  }

  async agents(): Promise<string[]> {
    try {
      const files = await readdir(this.directory, { withFileTypes: true });
      return files.flatMap((file) => {
        if (!file.isFile() || !file.name.endsWith(".json")) return [];
        const agent = questionAgentIdSchema.safeParse(file.name.slice(0, -5));
        return agent.success ? [agent.data] : [];
      });
    } catch (caught) {
      if ((caught as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw caught;
    }
  }
}
