import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { attachmentRefSchema, parseAttachmentPath } from "./attachments";
import { questionReplyWords } from "./i18n/questions";

export const QUESTION_TIMELINE_KIND = "pg-question-round";
export const QUESTION_METADATA_KEY = "pg.ask";

const nonEmpty = z.string().trim().min(1);
const roundNumber = z.number().int().positive();
const languageSchema = z.enum(["en", "zh"]);
export const questionAgentIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);

const optionSchema = z.strictObject({
  label: nonEmpty.describe("Visible option label"),
  recommended: z.boolean().optional(),
  reason: nonEmpty.optional().describe("Why this option is recommended"),
});
const optionsSchema = z.array(optionSchema).min(1)
  .refine((options) => new Set(options.map(({ label }) => label)).size === options.length, "Use unique option labels");
export const ROUND_ATTACHMENTS_MAX = 8;
export const QUESTION_ATTACHMENTS_MAX = 4;

/** pg_ask 入参里的附件写路径；服务端补上元数据（attachmentRefSchema）再存、进时间线。 */
const attachmentPathSchema = z.string()
  .refine((path) => parseAttachmentPath(path) !== null, "Use assets/<requirements|steps>/<slug>/<file> or draft:<requirements|steps>/<slug>/<file>")
  .describe("A plan attachment path from pg attach list (assets/...) or a local draft from pg attach draft list (draft:...)");

/** 整轮、单题各一份附件列表：入参是路径，存下来、进时间线的是带元数据的引用。 */
function attachmentLists<A extends z.ZodType>(attachment: A) {
  return {
    round: z.array(attachment).max(ROUND_ATTACHMENTS_MAX).optional().describe("Files for the whole round, shown above the questions"),
    question: z.array(attachment).max(QUESTION_ATTACHMENTS_MAX).optional().describe("Files this question refers to, shown under it"),
  };
}
/** 收件箱提问卡不带附件（pg 拒认不得的键）。 */
const noAttachments = { round: z.never().optional(), question: z.never().optional() };

/**
 * 一张提问卡的字段：pg_ask 的入参、时间线、历史文件，和收件箱提问卡（pg inbox add --questions，看板读到的 questions）都是这几样。
 * detail 是整卡的背景说明，画在题目上面。附件只有主会话的提问卡有。
 */
function roundShape<R extends z.ZodType, Q extends z.ZodType>(attachments: { round: R; question: Q }) {
  const questionFields = {
    id: nonEmpty.describe("Unique identifier within the round"),
    title: nonEmpty,
    detail: nonEmpty.optional().describe("Context the reader needs to decide"),
    attachments: attachments.question,
  };
  const questions = z.array(z.discriminatedUnion("kind", [
    z.strictObject({ ...questionFields, kind: z.literal("single"), options: optionsSchema }),
    z.strictObject({ ...questionFields, kind: z.literal("multi"), options: optionsSchema }),
    z.strictObject({ ...questionFields, kind: z.literal("text"), options: z.array(optionSchema).max(0).optional() }),
  ])).min(1).superRefine((questions, ctx) => {
    if (new Set(questions.map(({ id }) => id)).size !== questions.length) {
      ctx.addIssue({ code: "custom", message: "Use unique question ids" });
    }
    questions.forEach((q, index) => {
      if (q.kind === "single" && (q.options ?? []).filter((option) => option.recommended).length > 1) {
        ctx.addIssue({ code: "custom", path: [index, "options"], message: "Recommend at most one option for a single-choice question" });
      }
    });
  });
  return {
    title: nonEmpty, detail: nonEmpty.optional().describe("Background for the whole card, shown above the questions"), questions,
    attachments: attachments.round,
  };
}

/** 主会话和收件箱共用的一张提问卡（收件箱的不带附件）。 */
export const questionCardSchema = z.strictObject(roundShape(noAttachments));
export const askInputSchema = z.strictObject(roundShape(attachmentLists(attachmentPathSchema)));
export const resolveInputSchema = z.strictObject({ summary: nonEmpty.optional() });

const answerSchema = z.strictObject({ id: nonEmpty, choices: z.array(nonEmpty).optional(), note: z.string().trim().optional() });
const draftFields = { answers: z.array(answerSchema).optional(), note: z.string().trim().optional() };
/** 交上去的一份答复：收件箱提问卡的 answers（pg inbox respond/edit --answers -）跟主会话交的同一个样子。 */
export const questionReplySchema = z.strictObject({ answers: z.array(answerSchema), note: z.string().trim().optional() });
const stateSchema = z.enum(["pending", "answered", "dismissed", "superseded", "resolved", "closed"]);
/** 时间线里的一轮。带附件的一轮另带项目（看板的项目 id），卡片照它查附件状态、取内容；不带附件的跟原来一样。 */
export const questionRoundSchema = z.strictObject({
  ...roundShape(attachmentLists(attachmentRefSchema)),
  project: nonEmpty.optional(), round: roundNumber, state: stateSchema, ...draftFields,
})
  .refine(({ questions, state, answers, note }) => state === "answered"
    ? normalizeQuestionReply(questions, { answers, note }) !== null
    : answers === undefined && note === undefined, "Only answered rounds contain a valid reply");

export const pendingQuestionSchema = z.strictObject({
  v: z.literal(1), round: roundNumber, title: nonEmpty, count: z.number().int().positive(), project: nonEmpty, req: nonEmpty.optional(),
});

export type AskInput = z.infer<typeof askInputSchema>;
export type QuestionCard = z.infer<typeof questionCardSchema>;
export type QuestionReply = z.infer<typeof questionReplySchema>;
export type QuestionRound = z.infer<typeof questionRoundSchema>;
/** 时间线里的一题（附件带元数据）。 */
export type RoundQuestion = QuestionRound["questions"][number];
type WithoutAttachments<Q> = Q extends unknown ? Omit<Q, "attachments"> : never;
/** 答题只看题目和选项：入参、时间线、收件箱里的题都能传。 */
export type Question = WithoutAttachments<AskInput["questions"][number]>;
export type QuestionAnswer = z.infer<typeof answerSchema>;
export type PendingQuestion = z.infer<typeof pendingQuestionSchema>;
export type QuestionLanguage = z.infer<typeof languageSchema>;

export function pendingQuestionFrom(metadata?: Readonly<Record<string, unknown>> | null): PendingQuestion | null {
  return pendingQuestionSchema.safeParse(metadata?.[QUESTION_METADATA_KEY]).data ?? null;
}

const roundAddress = z.strictObject({ agentId: questionAgentIdSchema, round: roundNumber });
export const questionRoundRpc = defineRpc({
  name: "questions.get",
  input: roundAddress.pick({ agentId: true }),
  output: z.strictObject({ round: questionRoundSchema.nullable(), language: languageSchema.nullable() }),
});
export const submitQuestionRpc = defineRpc({
  name: "questions.submit",
  input: roundAddress.extend(draftFields),
  output: z.strictObject({ status: z.enum(["submitted", "stale", "invalid-answer", "too-large", "delivery-unconfirmed"]) }),
});
export const dismissQuestionRpc = defineRpc({
  name: "questions.dismiss",
  input: roundAddress,
  output: z.strictObject({ status: z.enum(["dismissed", "stale"]) }),
});

type Reply = { answers: QuestionAnswer[]; note?: string };

/** 文字版的「等你答复」单行多长以内整句当题名。 */
const PLAIN_TITLE_MAX = 48;
/** 文字版那一题的题号：交的时候把这一题的回答当答复原文。 */
export const PLAIN_QUESTION_ID = "response";

/**
 * 文字版的「等你答复」（没有提问卡）摆成一题开放题的卡：首行是「### 题名」的取它当题名、其余当说明；
 * 不然一行 48 字以内的整句当题名；别的（多段、长句、空标题）题名写挂在哪（where），全文当说明。卡片标题跟题名一样。
 */
export function plainAskToCard(prompt: string, where: string): QuestionCard {
  const text = prompt.trim();
  const [first = "", ...rest] = text.split("\n");
  const heading = first.match(/^###[ \t]+(\S.*)$/);
  const [title, detail] = heading
    ? [heading[1]!.trim(), rest.join("\n").trim()]
    : text && !text.includes("\n") && text.length <= PLAIN_TITLE_MAX
      ? [text, ""]
      : [where, text];
  return { title, questions: [{ id: PLAIN_QUESTION_ID, title, kind: "text", ...(detail ? { detail } : {}) }] };
}

export function normalizeQuestionReply(questions: readonly Question[], draft: Partial<Reply>): Reply | null {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const seen = new Set<string>();
  const answers: QuestionAnswer[] = [];
  for (const { id, choices = [], note: rawNote } of draft.answers ?? []) {
    const question = byId.get(id);
    if (!question || seen.has(id) || new Set(choices).size !== choices.length) return null;
    if (question.kind === "single" && choices.length > 1) return null;
    const allowed = question.kind === "text" ? [] : question.options.map(({ label }) => label);
    if (choices.some((choice) => !allowed.includes(choice))) return null;
    seen.add(id);
    const note = rawNote?.trim();
    if (choices.length || note) answers.push({ id, ...(choices.length ? { choices } : {}), ...(note ? { note } : {}) });
  }
  const note = draft.note?.trim();
  return answers.length || note ? { answers, ...(note ? { note } : {}) } : null;
}

/** With no draft, returns every recommendation. With a draft, fills only unanswered questions. */
export function fillRecommended(questions: readonly Question[], draft: readonly QuestionAnswer[] = []): QuestionAnswer[] {
  const answered = new Map(draft.filter(({ choices, note }) => choices?.length || note?.trim()).map((answer) => [answer.id, answer]));
  return questions.flatMap((question) => {
    const answer = answered.get(question.id);
    if (answer) return [answer];
    const choices = question.kind === "text" ? [] : question.options.filter((option) => option.recommended).map(({ label }) => label);
    return choices.length ? [{ id: question.id, choices }] : [];
  });
}

/** Every question with a recommendation took exactly it, the rest stayed blank, and nothing was written. */
function allRecommended(questions: readonly Question[], reply: Partial<Reply>): boolean {
  if (reply.note?.trim()) return false;
  const byId = new Map(reply.answers?.map((answer) => [answer.id, answer]));
  let any = false;
  for (const question of questions) {
    const answer = byId.get(question.id);
    if (answer?.note?.trim()) return false;
    const want = question.kind === "text" ? [] : question.options.filter((option) => option.recommended).map(({ label }) => label);
    const got = answer?.choices ?? [];
    if (want.length) any = true;
    if (got.length !== want.length || got.some((choice) => !want.includes(choice))) return false;
  }
  return any;
}

/** One line per answered question with its original number; the round's title and question texts stay out of the session. */
export function formatQuestionReply(round: { questions: readonly Question[] }, reply: Partial<Reply>, language: QuestionLanguage): string {
  const words = questionReplyWords[language];
  if (allRecommended(round.questions, reply)) return words.allRecommended;
  const indent = (text: string) => text.replaceAll("\n", "\n    ");
  const byId = new Map(reply.answers?.map((answer) => [answer.id, answer]));
  const lines = round.questions.flatMap((question, index) => {
    const answer = byId.get(question.id);
    const choices = answer?.choices?.join(words.join);
    const note = answer?.note?.trim();
    if (!choices && !note) return [];
    const body = choices ? `${choices}${note ? words.note(indent(note)) : ""}` : indent(note!);
    return [`Q${index + 1}${words.colon}${body}`];
  });
  const note = reply.note?.trim();
  return [...lines, ...(note ? [`${words.overall}${words.colon}${indent(note)}`] : [])].join("\n");
}
