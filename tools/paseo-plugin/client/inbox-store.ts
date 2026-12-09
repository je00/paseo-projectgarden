// 收件箱弹窗（client/inbox.tsx）的外部状态和不碰界面的算法；不引 react-native，离线测试直接引。
// 「等你答复」一律开主会话那张提问卡（文字版摆成一题开放卡，shared/questions.ts plainAskToCard）：开卡、交什么、撤回后草稿去哪、
// 看板刷新收哪些草稿在这里，草稿和弹窗本身在 client/question-store.ts（存在这台设备上）。
// 「等你去办」的办完、改备注还是文字弹窗：开着哪件、草稿放这里的外部 store（宿主按 Esc、点叉、点弹窗外面、窄屏下拖都直接关窗，
// 草稿放组件里一关就丢字；开关也不触发整张看板重渲染）。这份草稿只在内存，刷新页面就没了。
import type { InboxItem, Layers } from "../shared/board";
import {
  formatQuestionReply,
  plainAskToCard,
  PLAIN_QUESTION_ID,
  type Question,
  type QuestionCard,
  type QuestionLanguage,
  type QuestionReply,
} from "../shared/questions";
import type { InboxWrite } from "./data";
import type { I18n } from "./i18n";
import {
  draftAnswers,
  draftFromReply,
  EMPTY_DRAFT,
  fitDraft,
  inboxDraftKey,
  openQuestionRound,
  type QuestionDraft,
  type QuestionDraftStore,
  questionDrafts,
  type QuestionView,
  readQuestionDetail,
  targetKey,
} from "./question-store";
import { FIXES } from "./words";

type T = Pick<I18n, "t">;

/** 点「答复」「办完」「修改」「撤回」要开的那件事。 */
export interface InboxAsk {
  project: string;
  /** 所属位置一行（需求名、步名、「待跟进」这类）。 */
  where: string;
  inbox: string;
  /** 看板读到的版本：交给 pg，这件事在你看过之后变了就拒。 */
  rev: string;
  /** ask 是等你答复（答复必填），todo 是等你去办（备注可不写）。 */
  kind: InboxItem["kind"];
  /** 事项全文（Markdown；提问卡的是可读的文字版）。 */
  prompt: string;
  /** 提问卡；文字版是 null（开卡时照 prompt 摆成一题开放卡）。 */
  questions: QuestionCard | null;
  /** 修改待消化的事：原来的答复或备注（没写是 null）、提问卡的结构化答复，打开时预填。 */
  edit?: { response: string | null; answers?: QuestionReply | null };
}

/** 一件事从收件箱的数据拼成弹窗要的；edit 是修改待消化的事。 */
export function askOf(item: InboxItem, project: string, where: string, edit = false): InboxAsk {
  return {
    project,
    where,
    inbox: item.id,
    rev: item.rev,
    kind: item.kind,
    prompt: item.prompt,
    questions: item.questions,
    ...(edit ? { edit: { response: item.response, answers: item.answers } } : {}),
  };
}

/** 这件事画成的那张卡：有提问卡照卡，文字版摆成一题开放卡（题名取 ### 标题、短句，不然写挂在哪）。 */
export function askCard(ask: Pick<InboxAsk, "questions" | "prompt" | "where">): QuestionCard {
  return ask.questions ?? plainAskToCard(ask.prompt, ask.where);
}

/** 改待消化的答复时上次的作答：提问卡的照结构化答复，文字版的答复原文就是那一题的回答；待答的、没答过的是 null。 */
export function lastReply(ask: Pick<InboxAsk, "questions" | "edit">): QuestionReply | null {
  if (ask.questions) return ask.edit?.answers ?? null;
  const response = ask.edit?.response;
  return response ? { answers: [{ id: PLAIN_QUESTION_ID, note: response }] } : null;
}

/** 弹窗里待答（含修改）的那张卡。 */
export function askView(ask: InboxAsk): QuestionView {
  return { ...askCard(ask), state: "pending" };
}

/** 待消化卡片上回看的那张卡：带上次的作答。 */
export function answeredView(ask: InboxAsk): QuestionView {
  return { ...askCard(ask), state: "answered", ...(lastReply(ask) ?? { answers: [] }) };
}

/**
 * 点「答复」「修改」：开整轮提问卡（看板屏和侧栏挂的宿主画，client/question-detail.tsx）。修改那份草稿空着才用上次作答预填，
 * 改了一半的不盖；题目换过的草稿先去掉不存在的题和选项。
 */
export function openAskCard(ask: InboxAsk, drafts: Pick<QuestionDraftStore, "read" | "update"> = questionDrafts): void {
  const target = { kind: "inbox", ask } as const;
  const key = targetKey(target);
  const card = askCard(ask);
  const last = ask.edit ? lastReply(ask) : null;
  if (last && drafts.read(key) === EMPTY_DRAFT) drafts.update(key, () => draftFromReply(last));
  drafts.update(key, (draft) => fitDraft(card.questions, draft));
  openQuestionRound(target, askView(ask));
}

/** 提问卡交的：结构化的交 answers；文字版把那一题的回答当原文交（磁盘上照旧是纯文本）。修改走 edit。 */
export function inboxSubmission(ask: InboxAsk, reply: QuestionReply): InboxWrite {
  const base = { op: ask.edit ? ("edit" as const) : ("respond" as const), project: ask.project, inbox: ask.inbox, rev: ask.rev };
  if (ask.questions) return { ...base, answers: reply };
  return { ...base, text: reply.answers.find((answer) => answer.id === PLAIN_QUESTION_ID)?.note ?? reply.note ?? "" };
}

/** 草稿按项目、短名、哪种操作分开存：处理（答复、办完）和修改各一份；跟提问卡草稿一个写法，看板刷新时一起收（pruneInboxDrafts）。 */
export function draftKey(ask: Pick<InboxAsk, "project" | "inbox" | "edit">): string {
  return inboxDraftKey(ask.project, ask.inbox, !!ask.edit);
}

/** 弹窗底栏「讨论」要做的：带着这件事和按项目语言写出的草稿，开统一派发确认框（client/screens.tsx 挂上）。 */
export type InboxDiscuss = (ask: InboxAsk, draft: (language: QuestionLanguage) => string | null) => void;

const discussHosts: InboxDiscuss[] = [];

/**
 * 看板屏挂上「讨论」的派法，返回撤掉的函数。答复提问卡的弹窗可能画在时间线卡片那边的宿主里（client/question-detail.tsx 排在最前的画），
 * 拿不到看板的上下文，经这里派；没有看板屏挂着时不画「讨论」。
 */
export function hostInboxDiscuss(discuss: InboxDiscuss): () => void {
  discussHosts.push(discuss);
  return () => {
    const at = discussHosts.indexOf(discuss);
    if (at >= 0) discussHosts.splice(at, 1);
  };
}

export function inboxDiscuss(): InboxDiscuss | null {
  return discussHosts[0] ?? null;
}

/** 「讨论」弹框标题、读屏念的那件事：提问卡的标题，文字版取 ### 标题或短句（照 askCard），都没有写挂在哪。 */
export function discussWhat(ask: Pick<InboxAsk, "questions" | "prompt" | "where">): string {
  return askCard(ask).title;
}

/**
 * 弹窗底栏「讨论」带进会话的没交的草稿：提问卡照 formatQuestionReply 写成逐题一行加总备注（跟填进会话输入框的一个写法），
 * 文字版只取那一题写的字；什么都没写是 null。language 是项目语言（开场白也是它）。
 */
export function discussDraft(
  ask: Pick<InboxAsk, "questions">,
  questions: readonly Question[],
  draft: QuestionDraft,
  language: QuestionLanguage,
): string | null {
  const text = ask.questions
    ? formatQuestionReply({ questions }, { answers: draftAnswers(questions, draft), note: draft.note }, language)
    : (draft.notes[PLAIN_QUESTION_ID] ?? "");
  return text.trim() || null;
}

interface Shown {
  form: InboxAsk | null;
  reopen: InboxAsk | null;
  /** 每开一次弹窗加一：弹窗按它重建，输入框照草稿重新填、光标挪到末尾。 */
  seq: number;
}

type Listener = () => void;

export function createInboxStore() {
  let shown: Shown = { form: null, reopen: null, seq: 0 };
  const drafts = new Map<string, string>();
  const listeners = new Set<Listener>();
  const set = (next: Partial<Shown>) => {
    shown = { ...shown, ...next };
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (): Shown => shown,
    ask: (form: InboxAsk) => set({ form, seq: shown.seq + 1 }),
    /** 开着的弹窗换成这件事现在的版本和全文，输入框里的字不动（不加 seq）。 */
    retarget: (form: InboxAsk) => set({ form }),
    /** 只关窗，草稿留着；提交成功才清（drop）。 */
    close: () => set({ form: null }),
    askReopen: (reopen: InboxAsk) => set({ reopen }),
    closeReopen: () => set({ reopen: null }),
    draft: (key: string): string | undefined => drafts.get(key),
    keep: (key: string, text: string) => void drafts.set(key, text),
    drop: (key: string) => void drafts.delete(key),
    /** 收掉用不着的草稿（alive 照 inboxDraftLive：false 才收，说不准的留着）。 */
    prune(alive: (key: string) => boolean | undefined) {
      for (const key of [...drafts.keys()]) if (alive(key) === false) drafts.delete(key);
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type CreateInboxStore = typeof createInboxStore;
export type InboxStore = ReturnType<CreateInboxStore>;

/** 打开时输入框里的字：有草稿用草稿，修改预填原来的答复或备注，不然空着。 */
export function initialText(store: Pick<InboxStore, "draft">, ask: InboxAsk): string {
  return store.draft(draftKey(ask)) ?? ask.edit?.response ?? "";
}

/** 等你去办点主按钮要交的：办完（备注空着照交）、改备注走 edit。文字原样交，不修剪。 */
export function submission(ask: InboxAsk, text: string): InboxWrite {
  const base = { project: ask.project, inbox: ask.inbox, rev: ask.rev };
  return ask.edit ? { op: "edit", ...base, text } : { op: "done", ...base, note: text };
}

/**
 * 撤回成功以后（必须在写操作成功之后：那时看板已重取、事项已回到待答，早了会被看板刷新当成用不着的收掉）：
 * 修改那份草稿清掉，原来的作答放进待答那份，再点「答复」时还在。等你答复的放提问卡草稿（勾选、补充说明、总备注照原样），
 * 等你去办的备注放文字弹窗的草稿。
 */
export function afterReopen(
  store: Pick<InboxStore, "keep" | "drop">,
  ask: InboxAsk,
  drafts: Pick<QuestionDraftStore, "clear" | "update"> = questionDrafts,
): void {
  if (ask.kind === "ask") {
    drafts.clear(inboxDraftKey(ask.project, ask.inbox, true));
    const last = lastReply(ask);
    if (last) drafts.update(inboxDraftKey(ask.project, ask.inbox, false), () => draftFromReply(last));
    return;
  }
  store.drop(draftKey({ ...ask, edit: { response: null } }));
  const response = ask.edit?.response;
  if (response) store.keep(draftKey({ ...ask, edit: undefined }), response);
}

export const INPUT_MIN = 96;
export const INPUT_MAX = 200;
/** 输入框上下边框加起来（style.ts inboxInput 的 borderWidth 1）：报来的内容高不含边框。 */
export const INPUT_BORDER = 2;
/** inboxInput 的行高；上下内边距加起来。 */
export const INPUT_LINE = 20;
const INPUT_PADDING = 16;
/** 用 inboxInput 样式的框只有一行时多高（确认框的补充要求框从这么高起）。 */
export const INPUT_ONE_LINE = INPUT_LINE + INPUT_PADDING + INPUT_BORDER;

/** 撑高的上下限：答复框 96 到 200（默认）；确认框的补充要求框另给（client/confirm.ts EXTRA_BOX）。 */
export interface InputBounds {
  min: number;
  max: number;
}
export const REPLY_BOX: InputBounds = { min: INPUT_MIN, max: INPUT_MAX };

const clampInput = (height: number, { min, max }: InputBounds) => Math.max(min, Math.min(max, Math.ceil(height)));

/**
 * 输入框照字的高撑高，到上限再在框里滚（输入框自己不会长高）。content 是字全部要多高（含上下内边距、不含边框）：
 * 网页端量出来的（client/web.ts contentHeight），手机原生端 onContentSizeChange 报的。加回边框，夹在上下限之间。
 */
export function inputHeight(content: number, bounds = REPLY_BOX): number {
  return clampInput(content + INPUT_BORDER, bounds);
}

/**
 * 手机原生端字变了、上下限变了框该多高（高只跟着 onContentSizeChange 走，这里补它管不到的两样）：清空了直接回到一行高
 * （empty，提交清空后那一下可能晚到、漏发，不等它），其余照眼下的高夹在上下限之间（上下限换了不卡在旧高）。
 */
export function settleHeight(height: number, value: string, bounds: InputBounds, empty: number): number {
  return value === "" ? empty : clampInput(height, bounds);
}

type Current = Pick<InboxAsk, "rev" | "prompt" | "questions" | "edit">;

/** 还在等你的这件事在待跟进（项目的、行上的）里的那一项。 */
function nonurgentItem(data: Layers, project: string, inbox: string): InboxItem | undefined {
  const detail = data.project_details.find((p) => p.id === project);
  const rows = data.rows.flatMap((r) => (r.project === project ? (r.nonurgent_items ?? []) : []));
  return [...(detail?.nonurgent.items ?? []), ...rows].find((i) => i.id === inbox);
}

/**
 * 看板此刻这件事的版本、全文和提问卡：修改找待消化里的（连上次作答），答复、办完找还在等你的（待跟进、等你的事、行上的按钮）。
 * 不在这一状态里了（别处处理了、撤回了、消化了）是 null。
 */
export function currentOf(data: Layers | null, ask: InboxAsk): Current | null {
  if (!data) return null;
  if (ask.edit) {
    const item = data.project_details.find((p) => p.id === ask.project)?.resolved.items.find((i) => i.id === ask.inbox);
    return item ? { rev: item.rev, prompt: item.prompt, questions: item.questions, edit: { response: item.response, answers: item.answers } } : null;
  }
  const item = nonurgentItem(data, ask.project, ask.inbox);
  if (item) return item.resolved_at === null ? { rev: item.rev, prompt: item.prompt, questions: item.questions } : null;
  const waiting = data.overview.waiting.find((w) => w.project === ask.project && w.action?.inbox === ask.inbox);
  if (waiting?.action?.rev) return { rev: waiting.action.rev, prompt: waiting.detail ?? ask.prompt, questions: waiting.questions };
  const row = data.rows.find((r) => r.project === ask.project && r.action?.inbox === ask.inbox);
  return row?.action?.rev ? { rev: row.action.rev, prompt: ask.prompt, questions: ask.questions } : null;
}

/** 行上的「答复」只带短名：到等你的事、待跟进里找全文和提问卡；都没有是 null。 */
export function inboxLookup(data: Layers, project: string, inbox: string): Pick<InboxAsk, "prompt" | "questions"> | null {
  const waiting = data.overview.waiting.find((w) => w.project === project && w.action?.inbox === inbox);
  if (waiting) return { prompt: waiting.detail ?? "", questions: waiting.questions };
  const item = nonurgentItem(data, project, inbox);
  return item ? { prompt: item.prompt, questions: item.questions } : null;
}

/**
 * 看板刷新后哪些收件箱草稿还用得着（提问卡的 client/question-store.ts pruneInbox、等你去办的文字草稿 createInboxStore prune）：还在等你的留待答那份，还在待消化的留修改那份，
 * 别的（处理过了、撤回了、消化了、删了）用不着；读不全（带 error）或看板里没有的项目说不准（undefined），留着。
 * open 是弹窗正开着的那份：字还在框里，也算说不准（交的时候再告诉你已经不在了）。
 */
export function inboxDraftLive(data: Layers, open: string | null = null): (key: string) => boolean | undefined {
  const known = new Set(data.projects.filter((p) => !p.error).map((p) => p.id));
  const live = new Set([] as string[]);
  const add = (project: string, inbox: string | undefined, op: "resolve" | "edit") => {
    if (inbox) live.add(inboxDraftKey(project, inbox, op === "edit"));
  };
  const pending = (id: string | undefined) => id === "inbox-respond" || id === "inbox-done";
  for (const w of data.overview.waiting) if (pending(w.action?.id)) add(w.project, w.action?.inbox, "resolve");
  for (const row of data.rows) {
    if (pending(row.action?.id)) add(row.project, row.action?.inbox, "resolve");
    for (const item of row.nonurgent_items ?? []) if (item.resolved_at === null) add(row.project, item.id, "resolve");
  }
  for (const detail of data.project_details) {
    for (const item of detail.nonurgent.items) if (item.resolved_at === null) add(detail.id, item.id, "resolve");
    for (const item of detail.resolved.items) add(detail.id, item.id, "edit");
  }
  return (key) => {
    const project = key.split("/").slice(0, -2).join("/").replace(/^inbox:/, "");
    return key !== open && known.has(project) ? live.has(key) : undefined;
  };
}

/**
 * 看板数据变了（屏幕上挂着的 client/screens.tsx 调）：收掉用不着的收件箱草稿（提问卡的和等你去办的文字草稿；讨论会话把事项清掉了也收），
 * 弹窗开着的那件不收。
 */
export function pruneInboxDrafts(data: Layers, texts?: Pick<InboxStore, "get" | "prune">): void {
  const open = readQuestionDetail();
  questionDrafts.pruneInbox(inboxDraftLive(data, open.open && open.target?.kind === "inbox" ? targetKey(open.target) : null));
  const form = texts?.get().form;
  texts?.prune(inboxDraftLive(data, form ? draftKey(form) : null));
}

/**
 * 宽屏弹窗里事项区最多多高：宿主把弹窗限在窗口的 85%，输入框撑到最高、错误行、按钮行也要在可见区；
 * 窗口矮就压矮（多的在里面滚），最高 280，最矮 120。事项短时不留白（只是上限）。
 */
export function promptHeight(windowHeight: number): number {
  return Math.max(120, Math.min(280, Math.round(windowHeight * 0.85) - 400));
}

/** 等你去办的弹窗标题：办完，改备注的写「修改备注」。 */
export function formTitle(i18n: T, ask: Pick<InboxAsk, "edit">): string {
  return i18n.t(ask.edit ? "inbox.editNote" : "common.action.inbox-done");
}

/** 等你去办的主按钮上的字。 */
export function submitLabel(i18n: T, ask: Pick<InboxAsk, "edit">): string {
  return i18n.t(ask.edit ? "inbox.save" : "common.action.inbox-done");
}

/** 提交成功的提示。 */
export function savedText(i18n: T, ask: Pick<InboxAsk, "kind" | "edit">): string {
  if (ask.edit) return i18n.t("inbox.savedToast");
  return i18n.t(ask.kind === "ask" ? "inbox.respondedToast" : "inbox.doneToast");
}

/** 撤回确认框那一句：答复、备注撤下来留作草稿；办完没写备注的只说回到等你去办。 */
export function reopenText(ask: Pick<InboxAsk, "kind" | "edit">): "inbox.reopenAsk" | "inbox.reopenTodo" | "inbox.reopenBare" {
  if (ask.kind === "ask") return "inbox.reopenAsk";
  return ask.edit?.response ? "inbox.reopenTodo" : "inbox.reopenBare";
}

/** 「已答复 2 · 已办完 1」：按 kind 数，只有一种就只写那一种（项目栏「需求」页顶上「待消化」的悬停细分、待消化页栏头）。 */
export function resolvedNote(i18n: T, items: readonly Pick<InboxItem, "kind">[]): string {
  const asks = items.filter((item) => item.kind === "ask").length;
  const todos = items.length - asks;
  return [
    asks ? i18n.t("inbox.countAsk", { count: asks }) : null,
    todos ? i18n.t("inbox.countTodo", { count: todos }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 「等你答复 2 · 等你去办 3」：待跟进页栏头和项目页顶上「待跟进」胶囊的悬停细分，只有一种就只写那一种。 */
export function nonurgentNote(i18n: T, items: readonly Pick<InboxItem, "kind">[]): string {
  const { groups } = nonurgentGroups(items);
  return groups.map((group) => i18n.t(group.kind === "ask" ? "inbox.pendingAsk" : "inbox.pendingTodo", { count: group.items.length })).join(" · ");
}

/** 待跟进页的分组：等你答复在前、等你去办在后，组内照原先后（登记最早在前）；空组不给，两种都有才画组头（headed）。 */
export function nonurgentGroups<I extends Pick<InboxItem, "kind">>(
  items: readonly I[],
): { groups: { kind: InboxItem["kind"]; items: I[] }[]; headed: boolean } {
  const groups = (["ask", "todo"] as const)
    .map((kind) => ({ kind, items: items.filter((item) => item.kind === kind) }))
    .filter((group) => group.items.length > 0);
  return { groups, headed: groups.length > 1 };
}

/** 一件事挂的需求或步点了去哪：只有需求开需求页，有步开步骤详情（不在需求下的算零碎修补），都没有给 null（只写字）。 */
export function refTarget(
  project: string,
  ref: Pick<InboxItem["refs"][number], "req" | "step">,
): { project: string; req: string; step?: string } | null {
  if (ref.step) return { project, req: ref.req ?? FIXES, step: ref.step };
  return ref.req ? { project, req: ref.req } : null;
}
