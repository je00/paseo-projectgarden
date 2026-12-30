import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  askInputSchema, dismissQuestionRpc, fillRecommended, formatQuestionReply, normalizeQuestionReply, pendingQuestionFrom, plainAskToCard,
  questionCardSchema, questionReplySchema, questionRoundRpc, questionRoundSchema, resolveInputSchema, submitQuestionRpc,
} from "../shared/questions.ts";
import { canAsk, isQuestionPermission, matchingQuestionProject } from "../server/question-scope.ts";
import { questionWords } from "../server/i18n/questions.ts";
import { plugin, questionInput } from "./fixtures.mts";

test("question tools and timeline enforce the versioned shape", () => {
  const { questions } = askInputSchema.parse(questionInput);
  for (const invalid of [
    { ...questionInput, extra: true }, { ...questionInput, questions: [] },
    { ...questionInput, questions: [questions[0], questions[0]] },
    { ...questionInput, questions: [{ ...questions[0], kind: "text" }] },
    { ...questionInput, questions: [{ ...questions[0], options: [{ label: "A" }, { label: "A" }] }] },
    { ...questionInput, questions: [{ ...questions[0], options: [{ label: "A", recommended: true }, { label: "B", recommended: true }] }] },
  ]) assert.equal(askInputSchema.safeParse(invalid).success, false);
  assert.equal(resolveInputSchema.safeParse({ summary: "Discussed in chat" }).success, true);
  assert.equal(resolveInputSchema.safeParse({ round: 1 }).success, false);

  // 附件：整轮至多 8 条、每题至多 4 条，写正式附件或本机草稿的路径；时间线那份是带元数据的引用
  const paths = (n: number, root = "assets/") => Array.from({ length: n }, (_, i) => `${root}requirements/r/a${i}.png`);
  const withQuestion = (attachments: unknown) => ({ ...questionInput, questions: [{ ...questions[0], attachments }, ...questions.slice(1)] });
  for (const [name, input, ok] of [
    ["round assets", { ...questionInput, attachments: paths(8) }, true],
    ["round drafts", { ...questionInput, attachments: paths(2, "draft:") }, true],
    ["question assets and drafts", withQuestion([...paths(2), ...paths(2, "draft:")]), true],
    ["ninth round attachment", { ...questionInput, attachments: paths(9) }, false],
    ["fifth question attachment", withQuestion(paths(5)), false],
    ["path outside requirements and steps", { ...questionInput, attachments: ["assets/ideas/i/a.png"] }, false],
    ["a ref object instead of a path", { ...questionInput, attachments: [{ path: paths(1)[0], name: "a0.png" }] }, false],
  ] as const) assert.equal(askInputSchema.safeParse(input).success, ok, name);

  const pending = { ...questionInput, round: 1, state: "pending" };
  assert.equal(questionRoundSchema.safeParse(pending).success, true);
  const ref = { path: "draft:requirements/r/a.png", name: "a.png", kind: "image", size: 1, digest: "d" };
  const attached = questionRoundSchema.parse({ ...pending, project: "p", attachments: [ref], questions: [{ ...questions[0], attachments: [ref] }, ...questions.slice(1)] });
  assert.deepEqual([attached.project, attached.attachments, attached.questions[0]!.attachments], ["p", [ref], [ref]]);
  assert.equal(questionRoundSchema.safeParse({ ...pending, attachments: [ref.path] }).success, false);
  assert.equal(questionRoundSchema.safeParse({ ...pending, extra: true }).success, false);
  assert.equal(questionRoundSchema.safeParse({ ...pending, state: "answered" }).success, false);
  assert.equal(questionRoundSchema.safeParse({ ...pending, answers: [{ id: "layout", choices: ["Stack"] }] }).success, false);
});

test("the shared card takes an optional whole-card background; inbox replies use the same shape as a submitted round", () => {
  const card = { ...questionInput, detail: "Two findings need a call." };
  assert.deepEqual(askInputSchema.parse(card), questionCardSchema.parse(card));
  assert.equal(questionRoundSchema.parse({ ...card, round: 1, state: "pending" }).detail, card.detail);
  assert.equal(questionCardSchema.safeParse({ ...card, detail: " " }).success, false);
  assert.equal(questionCardSchema.safeParse({ ...card, attachments: [] }).success, false);
  assert.deepEqual(questionReplySchema.parse({ answers: [], note: "Later" }), { answers: [], note: "Later" });
  assert.equal(questionReplySchema.safeParse({ answers: [{ id: "layout", choices: ["Stack"] }], extra: 1 }).success, false);
  assert.equal(questionReplySchema.safeParse({ note: "x" }).success, false);
});

describe("a plain Needs response item becomes a one-question open card", () => {
  const long = "x".repeat(49);
  const cases: [string, string, string, string | undefined][] = [
    ["a ### heading names the question; the rest is its detail", "### Pick a port\n\nKeep **8080** free.\n", "Pick a port", "Keep **8080** free."],
    ["a short single line is the question itself", "  Clean the old numbers?  ", "Clean the old numbers?", undefined],
    ["a long single line falls back to where it hangs", long, "Payment callbacks", long],
    ["several paragraphs without a heading keep everything", "First.\n\nSecond.", "Payment callbacks", "First.\n\nSecond."],
    ["an empty ### heading is not a title", "###  \nBody", "Payment callbacks", "###  \nBody"],
  ];
  for (const [what, prompt, title, detail] of cases)
    test(what, () => {
      const card = plainAskToCard(prompt, "Payment callbacks");
      assert.deepEqual(card, { title, questions: [{ id: "response", title, kind: "text", ...(detail ? { detail } : {}) }] });
      assert.deepEqual(askInputSchema.parse(card), card);
    });
});

test("open questions accept omitted or empty options", () => {
  const question = { id: "notes", title: "Anything else?", kind: "text" };
  for (const textQuestion of [question, { ...question, options: [] }]) {
    const input = { title: "Feedback", questions: [textQuestion] };
    assert.deepEqual(askInputSchema.parse(input), input);
    assert.equal(questionRoundSchema.safeParse({ ...input, round: 1, state: "pending" }).success, true);
  }
  for (const kind of ["single", "multi"]) {
    assert.equal(askInputSchema.safeParse({ title: "Feedback", questions: [{ ...question, kind, options: [] }] }).success, false);
  }
});

test("RPCs and live summary address a specific agent without accepting unsafe filenames", () => {
  const address = { agentId: "agent-1", round: 1 };
  assert.equal(questionRoundRpc.input.safeParse({ agentId: address.agentId }).success, true);
  assert.equal(questionRoundRpc.output.safeParse({ round: null, language: null }).success, true);
  assert.equal(dismissQuestionRpc.input.safeParse(address).success, true);
  assert.equal(dismissQuestionRpc.input.safeParse({ ...address, round: 0 }).success, false);
  assert.equal(submitQuestionRpc.input.safeParse({ ...address, agentId: "../agent-1" }).success, false);
  assert.equal(submitQuestionRpc.input.safeParse({ ...address, note: "Overall" }).success, true);
  assert.equal(submitQuestionRpc.output.safeParse({ status: "submitted" }).success, true);
  const meta = { v: 1, round: 1, count: 3, title: "Next release", project: "p", req: "r" };
  assert.deepEqual(pendingQuestionFrom({ "pg.ask": meta }), meta);
  for (const value of [null, { ...meta, v: 2 }, { ...meta, count: 0 }, { ...meta, questions: [] }]) {
    assert.equal(pendingQuestionFrom({ "pg.ask": value }), null);
  }
});

test("recommendations fill unanswered choices and replies keep notes", () => {
  const round = askInputSchema.parse(questionInput);
  const choices = [{ id: "layout", choices: ["Columns"], note: "Works on desktop" }];
  assert.deepEqual(fillRecommended(round.questions, choices), [...choices, { id: "checks", choices: ["Typecheck", "Unit tests"] }]);
  assert.deepEqual(normalizeQuestionReply(round.questions, { answers: [{ id: "layout", note: "Either" }] }), { answers: [{ id: "layout", note: "Either" }] });
  for (const answers of [[{ id: "layout", choices: ["Unknown"] }], [{ id: "layout", choices: ["Stack", "Columns"] }], [{ id: "notes", choices: ["A"] }], [{ id: "notes", note: " " }]]) {
    assert.equal(normalizeQuestionReply(round.questions, { answers }), null);
  }
});

describe("the reply written to the session skips titles and unanswered questions", () => {
  const round = askInputSchema.parse(questionInput);
  const all = [{ id: "layout", choices: ["Stack"] }, { id: "checks", choices: ["Typecheck", "Unit tests"] }];
  const cases: [string, { answers?: { id: string; choices?: string[]; note?: string }[]; note?: string }, string, string][] = [
    ["every recommendation, open question blank", { answers: all }, "All recommended", "全部按推荐"],
    ["a partial recommendation is not all", { answers: all.slice(0, 1) }, "Q1: Stack", "Q1：Stack"],
    ["a different choice", { answers: [{ id: "layout", choices: ["Columns"] }, all[1]!] }, "Q1: Columns\nQ2: Typecheck, Unit tests", "Q1：Columns\nQ2：Typecheck、Unit tests"],
    ["recommendations with an open answer", { answers: [...all, { id: "notes", note: "Ship it" }] }, "Q1: Stack\nQ2: Typecheck, Unit tests\nQ3: Ship it", "Q1：Stack\nQ2：Typecheck、Unit tests\nQ3：Ship it"],
    ["recommendations with a note", { answers: [{ id: "layout", choices: ["Stack"], note: "a\nb" }, all[1]!] }, "Q1: Stack (Note: a\n    b)\nQ2: Typecheck, Unit tests", "Q1：Stack（补充：a\n    b）\nQ2：Typecheck、Unit tests"],
    ["recommendations with an overall note", { answers: all, note: "Go" }, "Q1: Stack\nQ2: Typecheck, Unit tests\nOverall: Go", "Q1：Stack\nQ2：Typecheck、Unit tests\n总备注：Go"],
    ["skipped questions keep their numbers", { answers: [{ id: "checks", choices: ["Preview"] }, { id: "notes", note: "Later" }] }, "Q2: Preview\nQ3: Later", "Q2：Preview\nQ3：Later"],
    ["a note without a choice", { answers: [{ id: "layout", note: "Either" }] }, "Q1: Either", "Q1：Either"],
    ["only the overall note", { answers: [], note: "Not now" }, "Overall: Not now", "总备注：Not now"],
  ];
  for (const [what, reply, en, zh] of cases)
    test(what, () => {
      assert.equal(formatQuestionReply(round, reply, "en"), en);
      assert.equal(formatQuestionReply(round, reply, "zh"), zh);
    });

  test("a round without recommendations never collapses", () => {
    const text = askInputSchema.parse({ title: "T", questions: [questionInput.questions[2]] });
    assert.equal(formatQuestionReply(text, { answers: [], note: "x" }, "en"), "Overall: x");
  });
});

test("question tools target only eligible opens and match governed paths by directory", () => {
  const defaultOpen = { labels: {}, background: false, purpose: "interactive" };
  for (const kind of ["clarify", "promote", "group", "digest", "configure", "detail", "plan"]) {
    const request = { ...defaultOpen, labels: plugin("p", kind, { "pg.mode": "interactive" }) };
    assert.equal(canAsk(request), true, kind);
    assert.equal(canAsk({ ...request, labels: { ...request.labels, "pg.advance": "planner" } }), false, kind);
  }
  for (const kind of ["start", "resume", "reassign", "deploy", "sync", "health", "review", "triage", "initial-commit"]) {
    assert.equal(canAsk({ ...defaultOpen, labels: plugin("p", kind) }), false, kind);
  }
  for (const labels of [plugin("p", "plan", { "pg.mode": "organize" }), plugin("p", "plan", { "pg.mode": "advance" }), { "paseo.parent-agent-id": "parent" }]) {
    assert.equal(canAsk({ ...defaultOpen, labels }), false);
  }
  assert.equal(canAsk(defaultOpen), true);
  assert.equal(canAsk({ ...defaultOpen, background: true }), false);
  assert.equal(canAsk({ ...defaultOpen, purpose: "history" }), false);
  const governed = [{ root: "/repos/shop", repos: [{ path: "/repos/api" }] }];
  for (const path of ["/repos/shop", "/repos/shop/library", "/repos/api/specs"]) {
    assert.equal(matchingQuestionProject([path], governed), governed[0]);
  }
  assert.equal(matchingQuestionProject(["/repos/shop-demo", "/worktrees/cache"], governed), undefined);
});

test("only this plugin's two tool permission requests match", () => {
  for (const name of ["mcp__paseo__pg_ask", "mcp_paseo_pg_ask_resolve"]) {
    assert.equal(isQuestionPermission({ name, kind: "tool" }), true);
    assert.equal(isQuestionPermission({ name, kind: "question" }), false);
  }
  const fallback = { kind: "tool", name: "tool", description: 'Allow tool "pg_ask"', metadata: { serverName: "paseo" } };
  assert.equal(isQuestionPermission(fallback), true);
  assert.equal(isQuestionPermission({ ...fallback, metadata: { serverName: "other" } }), false);
  for (const name of ["pg_ask", "mcp__other__pg_ask", "mcp__paseo__pg_ask_more", "mcp__paseo__pg_dispatch"]) {
    assert.equal(isQuestionPermission({ kind: "tool", name }), false, name);
  }
});

test("中英文提问提示词都要求把要复制的命令写成代码块", () => {
  assert.match(questionWords("en").prompt, /command[^.]*fenced Markdown code block[^.]*detail or reason/);
  assert.match(questionWords("zh").prompt, /命令[^。]*detail[^。]*reason[^。]*代码块/);
});
