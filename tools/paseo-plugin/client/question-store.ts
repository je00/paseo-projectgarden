// 提问卡的本机草稿：主会话的按「会话标识 + 轮次号」分开存（同一工作区开着的会话标签全都挂着，几张卡同时在），
// 看板上「等你答复」的按「项目/短名」、待答和修改各一份（QuestionTarget、targetKey）；
// 时间线卡片和输入框上方胶囊的弹层、抽屉、单题详情和整轮弹窗、看板摘要共用这一份，一处点选另一处立刻跟着变（useSyncExternalStore）。
// 存在这台设备的设置里（shared/layout.ts QUESTION_DRAFTS）：插件重载、刷新页面、切后台回来都还在；界面照内存里那一份画，
// 打字停手再存、点选项和清掉马上存（createQuestionDrafts）。服务端的轮次和待答状态不受影响。
// 交上、关掉、这一轮不再待答（被替代、口头答完、离开待澄清、会话归档）时清掉（client/question-pill.tsx 盯着会话列表收）；
// 收件箱的照看板收（client/inbox-store.ts inboxDraftLive，看板屏 client/screens.tsx 调）。
// 中间一截是单题详情和整轮弹窗：开着哪一张卡的第几题、只读不只读；时间线卡片、侧栏「项目」行和看板屏各挂一个宿主，打开时排最前的看得见的画（owner）。
// 下半截是纯函数：已答几题、按推荐填、交上去的答复、主按钮的字、已答摘要、胶囊上的数。不引 react-native，离线测试直接引。
import { useSyncExternalStore } from "react";
import type { QuestionDrafts, SavedRound } from "../shared/layout";
import {
  fillRecommended,
  normalizeQuestionReply,
  type PendingQuestion,
  type Question,
  type QuestionAnswer,
  type QuestionRound,
} from "../shared/questions";
import type { I18n } from "./i18n";
import type { InboxAsk } from "./inbox-store";

/** 一轮的草稿：选了哪些项、每题的补充说明（开放题的回答也写这里）、哪几题展开了补充说明框、整轮总备注。 */
export interface QuestionDraft {
  readonly choices: Readonly<Record<string, readonly string[]>>;
  readonly notes: Readonly<Record<string, string>>;
  readonly open: Readonly<Record<string, true>>;
  readonly note: string;
}

export const EMPTY_DRAFT: QuestionDraft = { choices: {}, notes: {}, open: {}, note: "" };

/** 交上去的答复（submitQuestionRpc 的 answers、note）。 */
export type Reply = { answers: QuestionAnswer[]; note?: string };

/** 一张提问卡答给谁：主会话的一轮，或看板上一件「等你答复」（ask.edit 给了是改待消化的答复）。 */
export type QuestionTarget = { kind: "session"; agentId: string; round: number } | { kind: "inbox"; ask: InboxAsk };

/** 弹窗、摘要画的一张卡：时间线的一轮去掉轮次号；收件箱的照提问卡（文字版摆成一题开放卡）加状态和答复。 */
export type QuestionView = Omit<QuestionRound, "round">;

export function sessionTarget(agentId: string, round: number): QuestionTarget {
  return { kind: "session", agentId, round };
}

// ---------- 草稿（存在这台设备上） ----------

/** 「会话标识#轮次号」，或「inbox:项目/短名/resolve|edit」（会话标识只有字母数字和 _-，撞不上）。 */
type Key = string;
const INBOX = "inbox:";
type Done = unknown;
/** 设置那一头存上了没有。 */
type Saved = boolean;

export function draftKey(agentId: string, round: number): Key {
  return `${agentId}#${round}`;
}

/** 收件箱一件事的草稿键：待答（resolve）、修改（edit）各一份。 */
export function inboxDraftKey(project: string, inbox: string, edit: boolean): Key {
  return `${INBOX}${project}/${inbox}/${edit ? "edit" : "resolve"}`;
}

/** 草稿存在哪个键：会话照旧（旧草稿照读），收件箱的待答、修改各一份。 */
export function targetKey(target: QuestionTarget): Key {
  if (target.kind === "session") return draftKey(target.agentId, target.round);
  return inboxDraftKey(target.ask.project, target.ask.inbox, !!target.ask.edit);
}

/** 排一个 ms 毫秒后跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Later = (fn: () => void, ms: number) => () => void;

const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

const realPause = (ms: number) =>
  new Promise<Done>((done) => {
    setTimeout(() => done(undefined), ms);
  });

/** 设置那一头（client/memory.tsx 把 useSettings(QUESTION_DRAFTS) 给的交进来，测试换成假的）：读到了才有 values、revision。 */
export interface QuestionDraftSettings {
  status: string;
  values?: QuestionDrafts;
  revision?: string;
  /** 照 revision 存整份；别处改过（revision 对不上）回 false。 */
  save(values: QuestionDrafts, revision: string): Promise<Saved>;
  reload(): Promise<Done>;
}

/** 打字停手多久（毫秒）才存：连着敲只存一次。 */
export const QUESTION_SAVE_MS = 600;
/** 存的时候别处改过（revision 对不上）：重读、等页面拿到新的 revision 再存，最多几次。 */
const SAVE_TRIES = 3;
const RELOAD_MS = 50;

const NO_DRAFTS: QuestionDrafts = { rounds: {} };

/** 草稿里要存的几样：没选的题、空的补充说明不存，补充说明框展开没有不存；都空着是 null（删掉这一轮）。 */
export function savedOf(draft: QuestionDraft): SavedRound | null {
  const choices = Object.fromEntries(Object.entries(draft.choices).filter(([, labels]) => labels.length).map(([id, labels]) => [id, [...labels]]));
  const notes = Object.fromEntries(Object.entries(draft.notes).filter(([, text]) => text));
  if (!Object.keys(choices).length && !Object.keys(notes).length && !draft.note) return null;
  return { choices, notes, note: draft.note };
}

function draftOf(saved: SavedRound): QuestionDraft {
  return { choices: saved.choices, notes: saved.notes, open: {}, note: saved.note };
}

/** 读到设置前就改了的一轮叠在存着的那份上：逐题以改过的为准（点了又取消的、写了又删空的也算改过），总备注没写的照存着的。 */
function overlay(stored: QuestionDraft, local: QuestionDraft): QuestionDraft {
  return {
    choices: { ...stored.choices, ...local.choices },
    notes: { ...stored.notes, ...local.notes },
    open: local.open,
    note: local.note || stored.note,
  };
}

/** 把还没存上的几轮叠到 base 上（null 是删掉那一轮）。 */
function withRounds(base: QuestionDrafts, changes: ReadonlyMap<Key, SavedRound | null>): QuestionDrafts {
  const rounds = { ...base.rounds };
  for (const [key, saved] of changes) {
    if (saved) rounds[key] = saved;
    else delete rounds[key];
  }
  return { rounds };
}

const sameChoices = (a: QuestionDraft, b: QuestionDraft) => JSON.stringify(savedOf(a)?.choices ?? {}) === JSON.stringify(savedOf(b)?.choices ?? {});
const sameSaved = (a: QuestionDraft, b: QuestionDraft) => JSON.stringify(savedOf(a)) === JSON.stringify(savedOf(b));

/**
 * 提问卡草稿：界面照内存里这一份画，改了立刻画；打字（补充说明、总备注）停手 QUESTION_SAVE_MS 再存，点选项、清掉一轮马上存，
 * 离开页面、组件卸载前 flush。设置只在头一次读到时载入（读到之前改了的那几轮逐题叠在上面），之后再读（存完回来的、别的窗口改了、
 * 插件重载后的）不再盖回界面，免得把正在打的字换回旧值。存的时候把还没存上的几轮叠在设置此刻那份上，别的轮次照留；
 * revision 对不上重读再存，存的时候又改了的那一轮留着下回再存。清不再待答的轮次（prune）只在读到设置以后做。
 */
export function createQuestionDrafts(later: Later = realLater, pause: (ms: number) => Promise<Done> = realPause) {
  let drafts = new Map<Key, QuestionDraft>();
  let loaded = false;
  let settings: QuestionDraftSettings | null = null;
  /** 改了还没存上的：哪一轮 → 要存的（null 是删）。 */
  const unsaved = new Map<Key, SavedRound | null>();
  let cancel = () => undefined as void;
  let running: Promise<Done> | null = null;
  let again = false;
  /** 几次都没存上时设置的 revision：设置没换之前别再自己排着存（改了照样存）。 */
  let stuck: string | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const schedule = () => {
    cancel();
    cancel = later(() => void flush(), QUESTION_SAVE_MS);
  };
  async function persist() {
    for (let tries = 0; tries < SAVE_TRIES; tries += 1) {
      const now = settings;
      if (!now?.revision || (now.status !== "ready" && now.status !== "invalid")) return;
      const batch = new Map(unsaved);
      if (!batch.size) return;
      const base = now.status === "ready" && now.values ? now.values : NO_DRAFTS;
      if (await now.save(withRounds(base, batch), now.revision)) {
        // 存的时候又改了的那一轮留着，下一轮再存
        for (const [key, saved] of batch) if (unsaved.get(key) === saved) unsaved.delete(key);
        return;
      }
      await now.reload();
      await pause(RELOAD_MS);
    }
    stuck = settings?.revision ?? null;
  }
  /** 马上存还没存上的（正在存就排在它后面再存一轮）；还没读到设置的先不存，读到时再存。 */
  function flush(): Promise<Done> {
    cancel();
    cancel = () => undefined;
    if (!loaded || !unsaved.size) return running ?? Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await persist();
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }
  /** 删掉一轮：返回删没删。 */
  const drop = (key: Key): boolean => {
    const had = drafts.delete(key);
    // 没读到设置前存着的那份还不知道有没有，照样记着删
    if (had || !loaded) unsaved.set(key, null);
    return had;
  };
  /** 清掉 gone 说的几轮并马上存；还没读到设置不清。 */
  const dropWhere = (gone: (key: Key) => boolean) => {
    if (!loaded) return;
    let changed = false;
    for (const key of [...drafts.keys()]) if (gone(key)) changed = drop(key) || changed;
    if (!changed) return;
    void flush();
    emit();
  };
  return {
    read(key: Key): QuestionDraft {
      return drafts.get(key) ?? EMPTY_DRAFT;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 改一轮：马上画；选项变了马上存，只改了字的停手再存，只展开了补充说明框的不存。 */
    update(key: Key, change: (draft: QuestionDraft) => QuestionDraft) {
      const before = drafts.get(key) ?? EMPTY_DRAFT;
      const after = change(before);
      if (after === before) return;
      drafts.set(key, after);
      if (!sameSaved(before, after)) {
        unsaved.set(key, savedOf(after));
        if (loaded) {
          if (sameChoices(before, after)) schedule();
          else void flush();
        }
      }
      emit();
    },
    /** 交上、关掉：清掉这一轮并马上存。 */
    clear(key: Key) {
      const had = drop(key);
      void flush();
      if (had) emit();
    },
    /** 留下 pending 说还在等的轮次，其余的清掉并马上存；pending 给 undefined 的会话不动，收件箱的不归它管。还没读到设置不清（读到时会再叫一次）。 */
    prune(pending: (agentId: string) => PendingQuestion | null | undefined) {
      dropWhere((key) => {
        if (key.startsWith(INBOX)) return false;
        const cut = key.lastIndexOf("#");
        const now = pending(key.slice(0, cut));
        return now !== undefined && now?.round !== Number(key.slice(cut + 1));
      });
    },
    /** 收件箱的草稿：live 说用不着了（false）的清掉，说不准（undefined）的留着。 */
    pruneInbox(live: (key: Key) => boolean | undefined) {
      dropWhere((key) => key.startsWith(INBOX) && live(key) === false);
    },
    /** 读到设置没有（没读到时不收草稿）。 */
    loaded: () => loaded,
    flush,
    /**
     * 交来此刻的设置（每次渲染拿到的都交）：存的时候照它的 revision。头一次读到（读出错、存的认不得都当空的）时载入：
     * 读到之前就改了的那几轮逐题叠在上面、清掉的照清，有要存的就排着存。
     */
    attach(next: QuestionDraftSettings) {
      settings = next;
      if (loaded) {
        // 上回没存上的（那时设置是旧的），拿到新的再存
        if (unsaved.size && !running && next.revision !== stuck) schedule();
        return;
      }
      if (next.status !== "ready" && next.status !== "invalid") return;
      loaded = true;
      const stored = next.status === "ready" && next.values ? next.values.rounds : {};
      const merged = new Map(Object.entries(stored).map(([key, saved]) => [key, draftOf(saved)]));
      for (const key of [...unsaved.keys()]) {
        const local = drafts.get(key);
        const was = merged.get(key);
        // 内存里没有的是清掉了的；存着的也没有就不用再存
        if (!local) {
          if (!merged.delete(key)) unsaved.delete(key);
        } else if (!was) merged.set(key, local);
        else {
          const both = overlay(was, local);
          merged.set(key, both);
          unsaved.set(key, savedOf(both));
        }
      }
      drafts = merged;
      if (unsaved.size) schedule();
      emit();
    },
  };
}

type CreateQuestionDrafts = typeof createQuestionDrafts;
export type QuestionDraftStore = ReturnType<CreateQuestionDrafts>;

/** 时间线卡片、胶囊弹层和抽屉、单题详情弹窗共用的一份。 */
export const questionDrafts = createQuestionDrafts();

const rounds = new Map<Key, QuestionRound>();

export function subscribeDrafts(listener: () => void): () => void {
  return questionDrafts.subscribe(listener);
}

export function readDraft(target: QuestionTarget): QuestionDraft {
  return questionDrafts.read(targetKey(target));
}

export function updateDraft(target: QuestionTarget, change: (draft: QuestionDraft) => QuestionDraft): void {
  questionDrafts.update(targetKey(target), change);
}

export function clearDraft(target: QuestionTarget): void {
  questionDrafts.clear(targetKey(target));
}

/** 草稿设置读到没有：看板屏等它读到再收收件箱的草稿。 */
export function draftsLoaded(): boolean {
  return questionDrafts.loaded();
}

/** 留下 pending 说还在等的轮次，其余的草稿和题目缓存都扔掉；pending 给 undefined 的会话不动（列表里没有它、又还没拉全，说不准）。
 * 开着的待答详情弹窗，那一轮不再待答了也一并收起。收件箱的草稿和弹窗不归这里管。 */
export function pruneDrafts(pending: (agentId: string) => PendingQuestion | null | undefined): void {
  const target = detail.target;
  if (detail.open && !detail.readonly && target?.kind === "session") {
    const now = pending(target.agentId);
    if (now !== undefined && now?.round !== target.round) closeQuestionDetail();
  }
  for (const key of [...rounds.keys()]) {
    const cut = key.lastIndexOf("#");
    const now = pending(key.slice(0, cut));
    if (now !== undefined && now?.round !== Number(key.slice(cut + 1))) rounds.delete(key);
  }
  questionDrafts.prune(pending);
}

/** 卡片画过的那一轮记下来：弹层拿不到时间线数据，先用它，没有再问服务端。 */
export function rememberRound(agentId: string, round: QuestionRound): void {
  if (round.state === "pending") rounds.set(draftKey(agentId, round.round), round);
}

export function knownRound(agentId: string, round: number): QuestionRound | undefined {
  return rounds.get(draftKey(agentId, round));
}

export function useDraft(target: QuestionTarget): QuestionDraft {
  const key = targetKey(target);
  const read = () => questionDrafts.read(key);
  return useSyncExternalStore(subscribeDrafts, read, read);
}

// ---------- 单题详情和整轮的弹窗 ----------

/**
 * 弹窗开着哪一张卡（target 答给谁，round 画的卡）的第几题（从 0 数）；readonly：已答、已关闭的卡片回看原题；owner：画弹窗的宿主。
 * mode：detail 是单题，round 是整轮（桌面胶囊弹层里点「展开整轮宽窗」、看板上点「答复」「修改」）；fromRound：从整轮里点进的单题，能回「全部题目」。
 */
export interface QuestionDetail {
  readonly open: boolean;
  readonly target: QuestionTarget | null;
  readonly round: QuestionView | null;
  readonly index: number;
  readonly readonly: boolean;
  readonly owner: string | null;
  readonly mode: "detail" | "round";
  readonly fromRound: boolean;
}

let detail: QuestionDetail = { open: false, target: null, round: null, index: 0, readonly: false, owner: null, mode: "detail", fromRound: false };
const detailHosts: { readonly id: string; readonly visible: () => boolean }[] = [];
const detailListeners = new Set<() => void>();

function setDetail(next: Partial<QuestionDetail>): void {
  detail = { ...detail, ...next };
  for (const listener of [...detailListeners]) listener();
}

export function readQuestionDetail(): QuestionDetail {
  return detail;
}

export function subscribeQuestionDetail(listener: () => void): () => void {
  detailListeners.add(listener);
  return () => {
    detailListeners.delete(listener);
  };
}

export function useQuestionDetail(): QuestionDetail {
  return useSyncExternalStore(subscribeQuestionDetail, readQuestionDetail, readQuestionDetail);
}

/** 排最前的看得见的宿主；都看不见就排最前的。 */
function pickHost(): string | null {
  return (detailHosts.find((host) => host.visible()) ?? detailHosts[0])?.id ?? null;
}

/** 打开时挑画弹窗的宿主；已经开着的不换人（整轮点进单题）。 */
const openingOwner = () => (detail.open ? detail.owner : pickHost());

export function openQuestionDetail(target: QuestionTarget, round: QuestionView, index: number, readonly: boolean, fromRound = false): void {
  setDetail({ open: true, target, round, index: Math.max(0, Math.min(index, round.questions.length - 1)), readonly, mode: "detail", fromRound, owner: openingOwner() });
}

/** 整轮的宽弹窗（只给待答的轮次）。 */
export function openQuestionRound(target: QuestionTarget, round: QuestionView): void {
  setDetail({ open: true, target, round, index: 0, readonly: false, mode: "round", fromRound: false, owner: openingOwner() });
}

/** 从整轮点进的单题回到「全部题目」；别的不动。 */
export function backToQuestionRound(): void {
  if (detail.open && detail.fromRound) setDetail({ mode: "round", fromRound: false });
}

export function closeQuestionDetail(): void {
  if (detail.open) setDetail({ open: false });
}

/** 翻题：越过首末题的不动。 */
export function stepQuestionDetail(delta: number): void {
  const total = detail.round?.questions.length ?? 0;
  const index = detail.index + delta;
  if (detail.open && index >= 0 && index < total) setDetail({ index });
}

/** 宿主挂上时登记（visible：它所在的页面现在看不看得见），返回撤销。 */
export function hostQuestionDetail(id: string, visible: () => boolean = () => true): () => void {
  const host = { id, visible };
  detailHosts.push(host);
  if (detail.owner === null) setDetail({ owner: id });
  return () => {
    const at = detailHosts.indexOf(host);
    if (at >= 0) detailHosts.splice(at, 1);
    if (detail.owner === id) setDetail({ owner: pickHost() });
  };
}

/** 详情弹窗底栏的翻题：一题的轮次不画；首题没有上一题、末题没有下一题。 */
export function detailNav(index: number, total: number): { show: boolean; prev: boolean; next: boolean } {
  return { show: total > 1, prev: index > 0, next: index < total - 1 };
}

/**
 * 拿到这张卡的新内容（时间线卡片画到新的一轮，收件箱交了被拒后看板重取的新版本）：弹窗开着同一张（同一个草稿键）就换上，
 * 收件箱的连版本一起换；待答的弹窗遇到这一轮已交、被替代、关掉时收起。题号越界的夹回来。
 */
export function syncQuestionDetail(target: QuestionTarget, round: QuestionView): void {
  if (!detail.open || !detail.target || targetKey(detail.target) !== targetKey(target) || detail.round === round) return;
  if (!detail.readonly && round.state !== "pending") closeQuestionDetail();
  else setDetail({ target, round, index: Math.min(detail.index, round.questions.length - 1) });
}

// ---------- 纯函数 ----------

function noted(draft: QuestionDraft, id: string): boolean {
  return !!draft.notes[id]?.trim();
}

/** 这一题算答了：选了项，或写了补充说明。 */
export function isAnswered(draft: QuestionDraft, id: string): boolean {
  return !!draft.choices[id]?.length || noted(draft, id);
}

export function answeredCount(questions: readonly Pick<Question, "id">[], draft: QuestionDraft): number {
  return questions.filter((q) => isAnswered(draft, q.id)).length;
}

/** 点一个选项：单选换成它（再点一次取消），多选勾上或去掉，按选项原先后排。 */
export function toggleChoice(draft: QuestionDraft, question: Question, label: string): QuestionDraft {
  if (question.kind === "text") return draft;
  const had = draft.choices[question.id] ?? [];
  const next =
    question.kind === "single"
      ? had.includes(label) ? [] : [label]
      : question.options.map((o) => o.label).filter((l) => (l === label ? !had.includes(l) : had.includes(l)));
  return { ...draft, choices: { ...draft.choices, [question.id]: next } };
}

export function withNote(draft: QuestionDraft, id: string, text: string): QuestionDraft {
  return { ...draft, notes: { ...draft.notes, [id]: text } };
}

export function openNote(draft: QuestionDraft, id: string): QuestionDraft {
  return draft.open[id] ? draft : { ...draft, open: { ...draft.open, [id]: true } };
}

export function withOverall(draft: QuestionDraft, note: string): QuestionDraft {
  return { ...draft, note };
}

/** 草稿按题目先后收成每题的答复（只收答了的）。 */
export function draftAnswers(questions: readonly Question[], draft: QuestionDraft): QuestionAnswer[] {
  return questions.flatMap((q) => {
    const choices = draft.choices[q.id] ?? [];
    const note = draft.notes[q.id]?.trim();
    if (!choices.length && !note) return [];
    return [{ id: q.id, ...(choices.length ? { choices: [...choices] } : {}), ...(note ? { note } : {}) }];
  });
}

/** 交上去的答复：没答一题也没写总备注是 null（按钮置灰）。 */
export function replyOf(questions: readonly Question[], draft: QuestionDraft): Reply | null {
  return normalizeQuestionReply(questions, { answers: draftAnswers(questions, draft), note: draft.note });
}

/**
 * 主按钮上的字：都答了「提交回答」，答了一部分「提交已答 (m/n)」，一题没答只写了总备注「提交备注」；
 * 改待消化的答复（edit）是「保存修改」「保存已答 (m/n)」「保存备注」。
 */
export function submitLabel(i18n: Pick<I18n, "t">, answered: number, total: number, note: string, edit = false): string {
  if (answered === total) return i18n.t(edit ? "questions.saveEdit" : "questions.submit");
  if (!answered && note.trim()) return i18n.t(edit ? "questions.saveNote" : "questions.submitNote");
  return i18n.t(edit ? "questions.savePartial" : "questions.submitPartial", { answered, total });
}

/**
 * 看板摘要卡头的草稿进度：本机草稿没答一题也没写总备注是警告色「待答 N 题」（文字版那一题是开放题，写「待答 1 题 · 开放」），
 * 动过了是主色淡底「已答 m/n · 待提交」，都答了「已填满 · 待提交」。
 */
export function askBadge(i18n: Pick<I18n, "t">, questions: readonly Question[], draft: QuestionDraft): { text: string; tone: "warn" | "accent" } {
  const total = questions.length;
  const answered = answeredCount(questions, draft);
  if (answered >= total) return { text: i18n.t("questions.full"), tone: "accent" };
  if (answered || draft.note.trim()) return { text: i18n.t("questions.badgePartial", { answered, total }), tone: "accent" };
  const left = i18n.t("questions.left", { count: total });
  const open = total === 1 && questions[0]?.kind === "text";
  return { text: open ? `${left} · ${i18n.t("questions.kind.text")}` : left, tone: "warn" };
}

/**
 * 题目换了（收件箱交了被拒、换成看板上的新版本）以后的草稿：去掉已不存在的题、不存在的选项和开放题的选项，
 * 不然交上去的答复认不得、主按钮无声置灰。都还在的原样返回。
 */
export function fitDraft(questions: readonly Question[], draft: QuestionDraft): QuestionDraft {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const allowed = (id: string, label: string) => {
    const q = byId.get(id);
    return !!q && q.kind !== "text" && q.options.some((o) => o.label === label);
  };
  const choices = Object.fromEntries(
    Object.entries(draft.choices).flatMap(([id, labels]) => {
      const kept = labels.filter((label) => allowed(id, label));
      return kept.length ? [[id, kept]] : [];
    }),
  );
  const notes = Object.fromEntries(Object.entries(draft.notes).filter(([id]) => byId.has(id)));
  const open = Object.fromEntries(Object.entries(draft.open).filter(([id]) => byId.has(id))) as Record<string, true>;
  const next = { ...draft, choices, notes, open };
  return JSON.stringify(next) === JSON.stringify(draft) ? draft : next;
}

/**
 * 已答摘要里一题箭头后面的那截：main 是选的项（开放题是回答），没有时写「未选选项」（只写了补充说明）或「暂未作答」，
 * chosen 说 main 是不是答的内容（是就照选项的字画，不是画斜体）；note 是再接在后面的「 · 补充：…」（开放题的回答已在 main，不再接）。
 */
export function summaryOf(
  i18n: Pick<I18n, "t">,
  question: Pick<Question, "kind">,
  answer: Pick<QuestionAnswer, "choices" | "note"> | undefined,
): { main: string; chosen: boolean; note: string | null } {
  const note = answer?.note || null;
  if (question.kind === "text") return note ? { main: note, chosen: true, note: null } : { main: i18n.t("questions.unanswered"), chosen: false, note: null };
  const choices = answer?.choices?.length ? answer.choices.join(i18n.t("questions.join")) : null;
  const main = choices ?? i18n.t(note ? "questions.noChoice" : "questions.unanswered");
  return { main, chosen: !!choices, note: note && i18n.t("questions.notePart", { note }) };
}

/** 桌面胶囊弹层的题目导航，每题一行：summary 是本机草稿的摘要（所选项或回答，再接补充说明），没答的是「暂未作答」。 */
export function navRows(i18n: Pick<I18n, "t">, questions: readonly Question[], draft: QuestionDraft): { title: string; answered: boolean; summary: string }[] {
  const answers = new Map(draftAnswers(questions, draft).map((answer) => [answer.id, answer]));
  return questions.map((question) => {
    const line = summaryOf(i18n, question, answers.get(question.id));
    return { title: question.title, answered: answers.has(question.id), summary: line.main + (line.note ?? "") };
  });
}

/** 有没有一题带推荐（没有就不给「填入全部推荐」「全部按推荐提交」）。 */
export function hasRecommendation(questions: readonly Question[]): boolean {
  return questions.some((q) => q.kind !== "text" && q.options.some((o) => o.recommended));
}

/** 「填入全部推荐」：没答的题填上推荐项，答了的（选了项或只写了补充说明）不动。 */
export function fillDraft(questions: readonly Question[], draft: QuestionDraft): QuestionDraft {
  const choices = { ...draft.choices };
  let changed = false;
  for (const answer of fillRecommended(questions, draftAnswers(questions, draft))) {
    if (isAnswered(draft, answer.id) || !answer.choices?.length) continue;
    choices[answer.id] = answer.choices;
    changed = true;
  }
  return changed ? { ...draft, choices } : draft;
}

/** 「全部按推荐提交」：自己答过的照自己的，其余按推荐，补充说明和总备注照带。 */
export function recommendedReply(questions: readonly Question[], draft: QuestionDraft): Reply | null {
  return replyOf(questions, fillDraft(questions, draft));
}

/** 胶囊上的数：left 是 count 减去本机草稿里已答的题数；full 是都答了、还没交。 */
export function pillCount(pending: Pick<PendingQuestion, "count">, draft: QuestionDraft): { left: number; full: boolean } {
  const answered = Object.keys({ ...draft.choices, ...draft.notes }).filter((id) => isAnswered(draft, id)).length;
  return { left: Math.max(0, pending.count - answered), full: answered >= pending.count };
}

/** 「填入输入框」：输入框空着直接放；已有字时空一行接在后面（setPrompt 是整段替换，不盖掉正在写的话）。 */
export function appendPrompt(prompt: string, text: string): string {
  const before = prompt.trimEnd();
  return before ? `${before}\n\n${text}` : text;
}

/** 已答的一轮照答复摆回草稿的样子（展开详情回看原题时标出选了哪些）。 */
export function draftFromReply(reply: Partial<Reply>): QuestionDraft {
  const choices: Record<string, readonly string[]> = {};
  const notes: Record<string, string> = {};
  for (const answer of reply.answers ?? []) {
    if (answer.choices?.length) choices[answer.id] = answer.choices;
    if (answer.note) notes[answer.id] = answer.note;
  }
  return { choices, notes, open: {}, note: reply.note ?? "" };
}

/** 胶囊上的字和标题（手机抽屉顶上那行由宿主照 title 画）。 */
export function pillLook(i18n: Pick<I18n, "t">, pending: PendingQuestion, draft: QuestionDraft): { label: string; title: string } {
  const { left, full } = pillCount(pending, draft);
  return { label: full ? i18n.t("questions.full") : i18n.t("questions.left", { count: left }), title: pending.title };
}

/** 桌面弹层的可见高度是 440，根节点限在 408，扣掉宿主两层上下内边距共 32（外层 8 + 内容区 24），避免触发外层双层滚动（Paseo 0.19.3 核实）。 */
export const POPOVER_H = 408;

/** 手机抽屉里根节点的高度上限：0.8 × 窗口高 − 96，取整。 */
export function drawerHeight(windowHeight: number): number {
  return Math.round(windowHeight * 0.8 - 96);
}
