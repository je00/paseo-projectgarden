// 想法（client/ideas.tsx）不碰界面的那部分：记、改、删先在界面上画出来，等 pg 写完、看板重取回来再收掉（pg idea add 0.6 秒、
// 看板重取再 1 到 2 秒）；pg 没成也先不撤，重取回来以数据为准，真没写进去才撤回、交回原因给界面提示。三个入口（项目页、
// 侧栏「项目」行的种子按钮、命令面板）共用这一份，面板关了后面的事也照样做完。
// 挪先后也先画出来（顺序叠加层）：每拖一下把整份顺序交给服务端，服务端停手 2 秒存一次（server/ideas.ts），最后那一下写完、
// 看板取回来再收掉叠加层，数据跟叠加层不一样（别处又改过、没存上）以数据为准。还有选择模式（勾了哪几条）、操作行的删除点了一下
// 等确认的是哪一条、点开着哪一行、操作行有什么、原地改怎么收场，输入框的按键、一条想法画几行，想法草稿（框里没记下的字，存在这台设备上），
// 「记想法」默认记到哪个项目、命令面板要弹的框归谁画；侧栏和命令面板「想法」面板的那组状态、按钮、标签条数、派会话交给哪个宿主。
// 不引 react、react-native，离线测试直接引（tests/ideas.test.mts）。
import type { Idea } from "../shared/board";
import type { IdeaDrafts } from "../shared/layout";
import { ideaText, orderIdeas } from "../shared/ideas";
import { type Problem, problem } from "../shared/problem";
import { INPUT_LINE, type InputBounds } from "./inbox-store";
import type { WriteFailure } from "./problem";

/** 「项目/编号」：一条想法在界面上的位置（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type Slot = string;
export type Done = unknown;

/** 调服务端的四个写操作和重取看板，界面从 client/data.ts useIdeaCalls 拿，测试换成假的。 */
export interface IdeaCalls {
  add(input: { project: string; text: string }): Promise<{ ok: boolean; error: Problem | null; id: string | null }>;
  edit(input: { project: string; idea: string; text: string }): Promise<{ ok: boolean; error: Problem | null }>;
  rm(input: { project: string; idea: string }): Promise<{ ok: boolean; error: Problem | null }>;
  /** 交整份先后；服务端停手 2 秒才写，回的是那一次写成没成（被后来的顶掉的马上回成了）。 */
  order(input: { project: string; order: string[] }): Promise<{ ok: boolean; error: Problem | null }>;
  /** 重取看板，等各屏拿到新的这份再回（client/refetch.ts）。 */
  refresh(): Promise<Done>;
  /** 手上这份看板里这个项目的想法；看板还没取到、没有这个项目是 null。 */
  ideas(project: string): readonly Idea[] | null;
}


/** 刚记、还没在看板数据里的一条；id 是 pg 回的编号（回来之前是 null）。 */
interface PendingAdd {
  key: string;
  project: string;
  text: string;
  id: string | null;
}

/** 挪过、还没存好的先后：ids 是挪完的整份编号顺序，seq 是第几下（只有最后一下写完才收）。 */
interface PendingOrder {
  ids: readonly string[];
  seq: number;
}

export interface IdeaState {
  adds: readonly PendingAdd[];
  /** 「项目/编号」→ 改成的字。 */
  edits: ReadonlyMap<Slot, string>;
  /** 删了、还在等 pg 的：「项目/编号」。 */
  removed: ReadonlySet<Slot>;
  /** 项目 → 挪过、还没存好的先后（顺序叠加层）。 */
  orders: ReadonlyMap<string, PendingOrder>;
}

/** 界面上画的一行。key 稳定（刚记的那条从「还在写」到写完不换 key 也行，换了只是重画一下）；pending 的点不了。 */
export interface ShownIdea {
  key: string;
  id: string | null;
  text: string;
  pending: boolean;
}

/** 一条想法的「项目/编号」。 */
export const slot = (project: string, id: string): Slot => `${project}/${id}`;

function thrownText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * 写一下计划仓：成了等看板重取回来再收掉界面上的那一下，没成当场收掉、交回原因（服务端没给原因时用 fallback 这个代号）。
 * 被拒多半是这一条刚在别处变过：也重取一下，界面换成 pg 此刻的样子。候选（client/triage-store.ts）用；想法用下面的
 * settleIdeaWrite（没成先不撤，以重取的数据为准）。
 */
export async function settleWrite(
  write: () => Promise<{ ok: boolean; error: Problem | null }>,
  undo: () => void,
  refresh: () => Promise<Done>,
  fallback: string,
): Promise<WriteFailure | null> {
  try {
    const out = await write();
    if (!out.ok) {
      undo();
      void refresh().catch(() => undefined);
      return { problem: out.error ?? problem(fallback) };
    }
    await refresh().catch(() => undefined);
    undo();
    return null;
  } catch (caught) {
    undo();
    return { thrown: thrownText(caught) };
  }
}

/**
 * 写一下想法。pg 的退出码不作数：退 3 可能是推送被拒（本地提交已经装好），也可能是等锁超时（什么都没写），插件 60 秒杀掉 pg 时
 * 也可能留下本地提交。所以成了照旧等重取回来再收掉界面上那一下；没成（调用抛错也算）先不撤，重取看板再收，以数据为准：
 * 数据里已经是写成的样子（landed）就当成了、不提示（没推上去由「计划同步」提示条说）；不是才交回原因。
 */
export async function settleIdeaWrite(
  write: () => Promise<{ ok: boolean; error: Problem | null }>,
  undo: () => void,
  calls: Pick<IdeaCalls, "refresh" | "ideas">,
  project: string,
  landed: (ideas: readonly Idea[]) => boolean,
): Promise<WriteFailure | null> {
  let failure: WriteFailure;
  try {
    const out = await write();
    if (out.ok) {
      await calls.refresh().catch(() => undefined);
      undo();
      return null;
    }
    failure = { problem: out.error ?? problem("idea-write-failed") };
  } catch (caught) {
    failure = { thrown: thrownText(caught) };
  }
  const now = await calls.refresh().then(
    () => calls.ideas(project),
    () => null,
  );
  undo();
  return now && landed(now) ? null : failure;
}

type Listener = () => void;

export function createIdeaStore() {
  let state: IdeaState = { adds: [], edits: new Map(), removed: new Set(), orders: new Map() };
  let seq = 0;
  const listeners = new Set<Listener>();
  const set = (next: Partial<IdeaState>) => {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  };
  const dropAdd = (key: string) => set({ adds: state.adds.filter((a) => a.key !== key) });
  const dropEdit = (at: string, text: string) => {
    if (state.edits.get(at) !== text) return;
    const edits = new Map(state.edits);
    edits.delete(at);
    set({ edits });
  };
  const dropRemoved = (at: string) => {
    const removed = new Set(state.removed);
    removed.delete(at);
    set({ removed });
  };
  const dropOrder = (project: string, mine: number) => {
    if (state.orders.get(project)?.seq !== mine) return;
    const orders = new Map(state.orders);
    orders.delete(project);
    set({ orders });
  };
  return {
    get: (): IdeaState => state,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * 记一条：照 pg 规整（分行照留），空的不记（返回 null、什么都不做）。pg 打出了编号（没成也可能有）就按编号认那一条；
     * 没打出来时，重取回来多了一条同样字的（记之前没有的编号）就是记上了。
     */
    async add(calls: IdeaCalls, project: string, text: string): Promise<WriteFailure | null> {
      const body = ideaText(text);
      if (!body) return null;
      const key = `new-${++seq}`;
      const before = new Set((calls.ideas(project) ?? []).map((i) => i.id));
      let id: string | null = null;
      set({ adds: [{ key, project, text: body, id: null }, ...state.adds] });
      return settleIdeaWrite(
        async () => {
          const out = await calls.add({ project, text: body });
          // 有编号：看板重取回来之前就靠它去重（数据里已经有这条就不再画刚记的那行）
          id = out.id;
          if (id) set({ adds: state.adds.map((a) => (a.key === key ? { ...a, id } : a)) });
          return out;
        },
        () => dropAdd(key),
        calls,
        project,
        (now) => (id ? now.some((i) => i.id === id) : now.some((i) => !before.has(i.id) && i.text === body)),
      );
    },
    /** 改字：照 pg 规整，空的、没变的不交。 */
    async edit(calls: IdeaCalls, project: string, idea: string, text: string, was: string): Promise<WriteFailure | null> {
      const body = ideaText(text);
      if (!body || body === was) return null;
      const at = slot(project, idea);
      set({ edits: new Map(state.edits).set(at, body) });
      return settleIdeaWrite(
        () => calls.edit({ project, idea, text: body }),
        () => dropEdit(at, body),
        calls,
        project,
        (now) => now.find((i) => i.id === idea)?.text === body,
      );
    },
    /** 删：界面上点两下（removeArm）才调到这里，这里直接删。 */
    async remove(calls: IdeaCalls, project: string, idea: string): Promise<WriteFailure | null> {
      const at = slot(project, idea);
      set({ removed: new Set(state.removed).add(at) });
      return settleIdeaWrite(
        () => calls.rm({ project, idea }),
        () => dropRemoved(at),
        calls,
        project,
        (now) => !now.some((i) => i.id === idea),
      );
    },
    /**
     * 换成 next 这份先后（拖动松手时交的整份编号）：界面上马上照它画，整份交给服务端。跟此刻画着的一样什么都不做、返回 null。
     * 被后来那一下顶掉的不收叠加层、不提示，等最后那一下：它写完重取看板再收（数据以服务端改过的为准）；没写成同样重取再收，
     * 数据里已经是这个先后就不提示，不是才交回原因。
     */
    async move(calls: IdeaCalls, project: string, next: readonly string[]): Promise<WriteFailure | null> {
      const now = shownIdeas(calls.ideas(project) ?? [], state, project).flatMap((i) => (i.id ? [i.id] : []));
      if (sameOrder(next, now)) return null;
      const mine = ++seq;
      set({ orders: new Map(state.orders).set(project, { ids: next, seq: mine }) });
      const latest = () => state.orders.get(project)?.seq === mine;
      let failure: WriteFailure | null = null;
      try {
        const out = await calls.order({ project, order: [...next] });
        if (!out.ok) failure = { problem: out.error ?? problem("idea-write-failed") };
      } catch (caught) {
        failure = { thrown: thrownText(caught) };
      }
      if (!latest()) return null;
      const data = await calls.refresh().then(
        () => calls.ideas(project),
        () => null,
      );
      if (!latest()) return null;
      dropOrder(project, mine);
      return failure && !(data && ordered(data, next)) ? failure : null;
    },
  };
}

type CreateIdeaStore = typeof createIdeaStore;
export type IdeaStore = ReturnType<CreateIdeaStore>;

/** 三个入口共用的一份。 */
export const ideaStore = createIdeaStore();

/**
 * 一个项目此刻画哪几条：刚记的在最上面（看板里已经有了的不再画），再是看板里的（挪过还没存好的照叠加层的先后，改了的换成新字，
 * 删了的不画）。
 */
export function shownIdeas(items: readonly Idea[], state: IdeaState, project: string): ShownIdea[] {
  const known = new Set(items.map((i) => i.id));
  const fresh = state.adds
    .filter((a) => a.project === project && !(a.id && known.has(a.id)))
    .map((a) => ({ key: a.id ?? a.key, id: null, text: a.text, pending: true }));
  const order = state.orders.get(project);
  const listed = (order ? orderIdeas(items, order.ids) : items)
    .filter((i) => !state.removed.has(slot(project, i.id)))
    .map((i) => ({ key: i.id, id: i.id, text: state.edits.get(slot(project, i.id)) ?? i.text, pending: false }));
  return [...fresh, ...listed];
}

// ---------- 挪先后 ----------

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** 数据里已经是这个先后了（两边都有的那几条先后一样；删了的、新记的不管）。 */
function ordered(data: readonly Idea[], ids: readonly string[]): boolean {
  const have = new Set(data.map((i) => i.id));
  const want = ids.filter((id) => have.has(id));
  const wanted = new Set(want);
  return sameOrder(
    data.map((i) => i.id).filter((id) => wanted.has(id)),
    want,
  );
}

// ---------- 选择模式 ----------

/** 一个项目的选择模式：开没开、勾了哪几条（勾的先后）。 */
export interface Selecting {
  on: boolean;
  picked: readonly string[];
}

export const NOT_SELECTING: Selecting = { on: false, picked: [] };

/** 选择模式按项目记（不存本地）：「选择」开，「完成」、立项派出去后关，关了勾的清掉；行上删了一条留在选择模式。 */
export function createSelectStore() {
  let all: ReadonlyMap<string, Selecting> = new Map();
  const listeners = new Set<Listener>();
  const put = (project: string, next: Selecting | null) => {
    const copy = new Map(all);
    if (next) copy.set(project, next);
    else copy.delete(project);
    all = copy;
    for (const listener of [...listeners]) listener();
  };
  return {
    /** 全部项目的（快照，变了换一个新的）。 */
    get: (): ReadonlyMap<string, Selecting> => all,
    of: (project: string): Selecting => all.get(project) ?? NOT_SELECTING,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: (project: string) => put(project, { on: true, picked: [] }),
    finish: (project: string) => put(project, null),
    /** 勾上、取消一条（选择模式没开不管）。 */
    toggle(project: string, id: string) {
      const now = all.get(project);
      if (!now?.on) return;
      put(project, { on: true, picked: now.picked.includes(id) ? now.picked.filter((x) => x !== id) : [...now.picked, id] });
    },
    /** 删了的那条不再算勾着（没勾的不管）。 */
    unpick(project: string, id: string) {
      const now = all.get(project);
      if (now?.picked.includes(id)) put(project, { on: true, picked: now.picked.filter((x) => x !== id) });
    },
  };
}

export const selectStore = createSelectStore();

/** 操作行的「删除」点了一下、等确认多久（毫秒），过了恢复成「删除」。 */
export const REMOVE_ARM_MS = 4000;

/** 排一个 ms 毫秒后跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Later = (fn: () => void, ms: number) => () => void;

const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/**
 * 点开的行下面操作行的删除：点「删除」后这一条等确认（危险色字「确认删除」），再点才删。整页同时只有一条等着：点了别的行的「删除」换成那条；
 * 点别处、这一行收起（client/ideas.tsx）、过 REMOVE_ARM_MS 都恢复。armed 是「项目/编号」，没有是 null。
 */
export function createRemoveArm(later: Later = realLater) {
  let armed: Slot | null = null;
  let cancel = () => undefined as void;
  const listeners = new Set<Listener>();
  const set = (next: Slot | null) => {
    cancel();
    cancel = () => undefined;
    armed = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (): Slot | null => armed,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 这一条等确认（别的那条恢复），到时恢复。 */
    arm(project: string, id: string) {
      const at = slot(project, id);
      set(at);
      cancel = later(() => {
        if (armed === at) set(null);
      }, REMOVE_ARM_MS);
    },
    /** 都恢复成「删除」。 */
    clear() {
      if (armed !== null) set(null);
    },
    /** 只在等确认的是这一条时恢复。 */
    clearIf(project: string, id: string) {
      if (armed === slot(project, id)) set(null);
    },
  };
}

export const removeArm = createRemoveArm();

/**
 * 点开着的是哪一行（client/ideas.tsx IdeaRow）：按项目记在内存里，每个项目最多一行。点开一行，原先开着的那行就收起；
 * 切标签页、换项目回来还开着，刷新后都收起。进选择模式时收起（startSelecting），退出后不再点开。
 */
export function createOpenStore() {
  let all: ReadonlyMap<string, string> = new Map();
  const listeners = new Set<Listener>();
  const put = (project: string, id: string | null) => {
    if ((all.get(project) ?? null) === id) return;
    const copy = new Map(all);
    if (id) copy.set(project, id);
    else copy.delete(project);
    all = copy;
    for (const listener of [...listeners]) listener();
  };
  return {
    /** 全部项目的（快照，变了换一个新的）。 */
    get: (): ReadonlyMap<string, string> => all,
    of: (project: string): string | null => all.get(project) ?? null,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 点这一行：没开就点开（别的行收起），开着就收起。 */
    toggle: (project: string, id: string) => put(project, all.get(project) === id ? null : id),
    open: (project: string, id: string) => put(project, id),
    close: (project: string) => put(project, null),
    /** 只在开着的是这一行时收起（删掉了）。 */
    closeIf(project: string, id: string) {
      if (all.get(project) === id) put(project, null);
    },
  };
}

export const openIdea = createOpenStore();

/**
 * 项目栏的输入框记上了一条（client/ideas.tsx IdeaInput）：拿到编号、这个项目没在选择模式，就把它点开，原先开着的（不管谁点开的）收起。
 * 没编号（没记上、pg 没打出编号）不点开任何一行。种子按钮和命令面板记的不走这里。
 */
export function openAdded(project: string, id: string | null, open = openIdea, select = selectStore) {
  if (id && !select.of(project).on) open.open(project, id);
}

/** 「选择」：先收起点开的行（行上的操作和段头的「立项」不同时出现），再进选择模式。 */
export function startSelecting(project: string, open = openIdea, select = selectStore) {
  open.close(project);
  select.start(project);
}

/**
 * 一行能不能点开（opens）、点开后操作行有什么：还在保存（没编号）的点不开；正在立项的只为露全文才点开（不超过 4 行的点不开），
 * 没有「立项」「修改」「删除」（edits）；超过 4 行的右端「收起」（collapse）。修改中的操作行是「保存」「取消」（client/ideas.tsx IdeaEdit）。
 */
export function ideaActs({ id, held, long }: { id: string | null; held: boolean; long: boolean }) {
  const opens = !!id && (!held || long);
  return { opens, edits: opens && !held, collapse: opens && long };
}

/** 排一个等这一下按完再跑的 fn（client/web.ts pressWatch().afterPress），返回取消的函数。 */
export type AfterPress = (fn: () => void) => () => void;

/**
 * 原地改一次怎么收场，只收一次：回车、「保存」存（submit），Esc、「取消」不存（cancel）；失焦（blur）等让它失焦的那一下按完、
 * 点到的按钮先办完（afterPress）：按在「取消」上不存，按在「保存」上只存一次，按在别处才存。存不存都先 close（回到点开的样子），
 * 没改动、删空了由 save 那头不交（ideaStore.edit）。
 */
export function editSession({ close, save, afterPress }: { close(): void; save(): void; afterPress: AfterPress }) {
  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    close();
    if (keep) save();
  };
  return {
    submit: () => finish(true),
    cancel: () => finish(false),
    blur: () => void afterPress(() => finish(true)),
  };
}

/**
 * 「想法」段头「选择」右边那一格（选择模式里换成「已选 N 条」「立项」「完成」）：归类立项的会话在跑、等回话时是「归类立项中」（group-busy）；拿到编号的
 * 想法两条以上是「归类立项」（group）；只有一条、它没在立项时是「立项」（promote，直接立这一条）；别的不画（null）。
 */
export type HeadAction = "group-busy" | "group" | "promote" | null;

export function headAction(count: number, grouping: boolean, oneHeld: boolean): HeadAction {
  if (grouping) return "group-busy";
  if (count >= 2) return "group";
  return count === 1 && !oneHeld ? "promote" : null;
}

// ---------- 输入框和一条想法画几行 ----------

/**
 * 想法输入框里字那一格（client/ideas.tsx IdeaBox 的 styles.ideaInput，零边框、零内边距）多高：只算字，从一行起，字多折行跟着长高，
 * 到 5 行再在格里滚；边框、留白、「记下」那一栏在外面那层（style.ts IDEA_SHELL），「记下」挪不挪上下限都不变。
 */
export const IDEA_TEXT_BOX: InputBounds = { min: INPUT_LINE, max: 5 * INPUT_LINE };

/** 字那一格照字高（网页端量的、手机原生端报的，都只有字）夹在 1 到 5 行之间。 */
export function ideaTextHeight(content: number): number {
  return Math.max(IDEA_TEXT_BOX.min, Math.min(IDEA_TEXT_BOX.max, Math.ceil(content)));
}

/** 网页端按的那一下（onKeyPress 的 nativeEvent 就是浏览器的 KeyboardEvent）。 */
export interface IdeaKey {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * 网页端这一下是不是记下：回车记下，Shift+回车换行；输入法选字时按的回车不算。Chrome 选字时的回车带 isComposing，
 * Safari 先结束选字再发回车（isComposing 已是 false），keyCode 都还是 229。手机端不走这里（submitBehavior）。
 */
export function savesOnKey(key: IdeaKey): boolean {
  return key.key === "Enter" && !key.shiftKey && !(key.isComposing || key.keyCode === 229);
}

/** 「记下」排在哪：框里右端（字那一格右边让出按钮），或框里最下面单独一行（字用满框宽，框高加一行按钮的高）。 */
export type SavePlace = "right" | "below";

/** 挪到下一行以后，字在右端排法下还要空出这么宽（约两个 14 号字）才挪回右端：临界点加减一两个字不来回跳。 */
export const SAVE_BACK = 28;

/**
 * 「记下」这一回排在哪（client/ideas.tsx IdeaBox）。空着在右端；有换行挪到下一行；其余看 width（字排成一行多宽，
 * 总按右端排法的字号量，跟眼下排法无关）和 room（右端排法下一行能用的宽）：右端时字碰到按钮（宽过 room）就挪下去，
 * 下一行时要空出 SAVE_BACK 才挪回来。还没量出来（null、room 不到 0）照眼下的。
 */
export function savePlace({
  filled,
  newline,
  width,
  room,
  now,
}: {
  filled: boolean;
  newline: boolean;
  width: number | null;
  room: number;
  now: SavePlace;
}): SavePlace {
  if (!filled) return "right";
  if (newline) return "below";
  if (width === null || room <= 0) return now;
  if (now === "right") return width > room ? "below" : "right";
  return width + SAVE_BACK <= room ? "right" : "below";
}

/** 一条想法最多画几行，多了末尾点「展开」。 */
export const IDEA_LINES = 4;

/** 全文量出来超过 4 行（半行以内的出入不算超；还没量出来的不算）。 */
export function ideaLong(full: number | null, lineHeight: number): boolean {
  return full !== null && full > (IDEA_LINES + 0.5) * lineHeight;
}

/**
 * 一条想法画几行、末尾点什么：full 是全文量出来的高（不限行数），超过 4 行就只露 4 行、末尾「展开」；展开了画全、末尾「收起」。
 * 还没量出来（null）先露 4 行。lineHeight 是字的行高（style.ts text），半行以内的出入不算超。
 */
export function ideaClamp(
  full: number | null,
  lineHeight: number,
  open: boolean,
): { lines: number | null; toggle: "expand" | "collapse" | null } {
  if (!ideaLong(full, lineHeight)) return { lines: IDEA_LINES, toggle: null };
  return open ? { lines: null, toggle: "collapse" } : { lines: IDEA_LINES, toggle: "expand" };
}

// ---------- 想法草稿 ----------

/** 草稿归哪：项目栏头的框按项目各一份（项目 id），侧栏种子按钮和命令面板的框共用一份、不分项目（null）。 */
export type DraftKey = string | null;
/** 设置那一头存上了没有。 */
type Saved = boolean;
type ProjectId = string;

/** 设置那一头（client/memory.tsx 把 useSettings(IDEA_DRAFTS) 给的交进来，测试换成假的）：读到了才有 values、revision。 */
export interface DraftSettings {
  status: string;
  values?: IdeaDrafts;
  revision?: string;
  /** 照 revision 存整份；别处改过（revision 对不上）回 false。 */
  save(values: IdeaDrafts, revision: string): Promise<Saved>;
  reload(): Promise<Done>;
}

const NO_DRAFTS: IdeaDrafts = { projects: {}, capture: "" };

/** 打字停手多久（毫秒）才存：连着敲只存一次。 */
export const DRAFT_SAVE_MS = 600;

/** 存的时候别处改过（revision 对不上）：重读、等页面拿到新的 revision 再存，最多几次。 */
const DRAFT_TRIES = 3;
const DRAFT_RELOAD_MS = 50;

const realPause = (ms: number) =>
  new Promise<Done>((done) => {
    setTimeout(() => done(undefined), ms);
  });

/** 把还没存上的几笔叠到 base 上（"" 是删掉那一份）。 */
function withDrafts(base: IdeaDrafts, changes: ReadonlyMap<DraftKey, string>): IdeaDrafts {
  const projects = { ...base.projects };
  let capture = base.capture;
  for (const [key, text] of changes) {
    if (key === null) capture = text;
    else if (text) projects[key] = text;
    else delete projects[key];
  }
  return { projects, capture };
}

/**
 * 想法草稿：框里还没记下的字，存在这台设备的设置里（shared/layout.ts IDEA_DRAFTS），换标签页、换项目、去别的页面、刷新都还在，
 * 记下或自己删空才清掉。界面照内存里这一份画，改了立刻画、停手 DRAFT_SAVE_MS 再存；设置只在头一次读到时载入，之后再读
 * （存完回来的、别的窗口改了、插件重载后的）不再盖回框里，免得把正在打的字换回旧值。存的时候把还没存上的几笔叠在设置里
 * 此刻那份上，别的项目的草稿照留；revision 对不上重读再存。看板上已经没有的项目，它的草稿读到时清掉（prune）。
 */
export function createDraftStore(later: Later = realLater, pause: (ms: number) => Promise<Done> = realPause) {
  let drafts: IdeaDrafts = NO_DRAFTS;
  let loaded = false;
  let settings: DraftSettings | null = null;
  /** 改了还没存上的：哪一份 → 字（"" 是删）。 */
  const unsaved = new Map<DraftKey, string>();
  /** 看板上此刻有的项目；还没拿到看板是 null（不清）。 */
  let known: ReadonlySet<ProjectId> | null = null;
  let cancel = () => undefined as void;
  let running: Promise<Done> | null = null;
  let again = false;
  /** 几次都没存上时设置的 revision：设置没换之前别再自己排着存（打字、记下照样存）。 */
  let stuck: string | null = null;
  const listeners = new Set<Listener>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const get = (key: DraftKey): string => (key === null ? drafts.capture : (drafts.projects[key] ?? ""));
  const put = (key: DraftKey, text: string) => {
    drafts = withDrafts(drafts, new Map([[key, text]]));
    unsaved.set(key, text);
  };
  const schedule = () => {
    cancel();
    cancel = later(() => void flush(), DRAFT_SAVE_MS);
  };
  /** 清掉看板上已经没有的项目的草稿：清了返回 true。 */
  const dropGone = (): boolean => {
    if (!known) return false;
    const gone = Object.keys(drafts.projects).filter((id) => !known!.has(id));
    for (const id of gone) put(id, "");
    return gone.length > 0;
  };
  async function persist() {
    for (let tries = 0; tries < DRAFT_TRIES; tries += 1) {
      const now = settings;
      if (!now?.revision || (now.status !== "ready" && now.status !== "invalid")) return;
      const batch = new Map(unsaved);
      if (!batch.size) return;
      const base = now.status === "ready" && now.values ? now.values : NO_DRAFTS;
      if (await now.save(withDrafts(base, batch), now.revision)) {
        // 存的时候又打了字的那一份留着，下一轮再存
        for (const [key, text] of batch) if (unsaved.get(key) === text) unsaved.delete(key);
        return;
      }
      await now.reload();
      await pause(DRAFT_RELOAD_MS);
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
  return {
    get,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 框里的字变了：马上画，停手再存。 */
    set(key: DraftKey, text: string) {
      if (get(key) === text) return;
      put(key, text);
      if (loaded) schedule();
      emit();
    },
    flush,
    /**
     * 交来此刻的设置（每次渲染拿到的都交）：存的时候照它的 revision。头一次读到（读出错、存的认不得都当空的）时载入：
     * 读到之前就打了的字叠在上面，再清掉看板上已经没有的项目的，有要存的就排着存。
     */
    attach(next: DraftSettings) {
      settings = next;
      if (loaded) {
        // 上回没存上的（那时设置是旧的），拿到新的再存
        if (unsaved.size && !running && next.revision !== stuck) schedule();
        return;
      }
      if (next.status !== "ready" && next.status !== "invalid") return;
      loaded = true;
      drafts = withDrafts(next.status === "ready" && next.values ? next.values : NO_DRAFTS, unsaved);
      dropGone();
      if (unsaved.size) schedule();
      emit();
    },
    /** 看板上此刻有的项目（全部，读不了的也算）：别的项目的草稿清掉。 */
    prune(ids: readonly string[]) {
      known = new Set(ids);
      if (!loaded || !dropGone()) return;
      schedule();
      emit();
    },
    /** 记下：拿走框里的字、框清空并马上存；没字（只有空白也算）不拿、返回 null。 */
    take(key: DraftKey): string | null {
      const text = get(key);
      if (!ideaText(text)) return null;
      put(key, "");
      emit();
      void flush();
      return text;
    },
    /** 没记上：字放回框里；框里又写了新的就不动。 */
    restore(key: DraftKey, text: string) {
      if (get(key) !== "") return;
      put(key, text);
      if (loaded) schedule();
      emit();
    },
  };
}

type CreateDraftStore = typeof createDraftStore;
export type DraftStore = ReturnType<CreateDraftStore>;

/** 项目栏头、种子按钮、命令面板几个框共用的一份。 */
export const draftStore = createDraftStore();

/**
 * 记下框里的草稿：拿走字（框马上空）交给 add；真没记上把字放回框里（又写了新的不动）。框里没字时什么都不做、返回 null。
 */
export function submitDraft(
  store: Pick<DraftStore, "take" | "restore">,
  key: DraftKey,
  add: (body: string) => Promise<WriteFailure | null>,
): Promise<WriteFailure | null> | null {
  const text = store.take(key);
  if (text === null) return null;
  return add(ideaText(text)).then((failure) => {
    if (failure) store.restore(key, text);
    return failure;
  });
}

// ---------- 默认记到哪个项目 ----------

export interface IdeaProject {
  id: string;
  name: string;
  root?: string;
}

const norm = (path: string) => path.replace(/^\/private(?=\/(tmp|var)\/)/, "").replace(/\/+$/, "");

/** 工作区的项目根对到看板上的项目：一样的，或者在项目根下面的（项目根下面的子仓库），取项目根最长的那个。 */
export function projectOfRoot(projects: readonly IdeaProject[], root: string | null | undefined): string | null {
  if (!root) return null;
  const at = norm(root);
  let best: { id: string; length: number } | null = null;
  for (const p of projects) {
    if (!p.root) continue;
    const base = norm(p.root);
    if ((at === base || at.startsWith(`${base}/`)) && (!best || base.length > best.length)) best = { id: p.id, length: base.length };
  }
  return best?.id ?? null;
}

/**
 * 默认记到哪：先看此刻所在的工作区属于哪个项目，再看看板上选中的项目，再看上次记想法用的，都没有就第一个。
 * 给的项目不在 projects 里的跳过。
 */
export function defaultProject(
  projects: readonly IdeaProject[],
  { workspace, selected, last }: { workspace: string | null; selected: string | null; last: string | null },
): string | null {
  const has = (id: string | null) => (id && projects.some((p) => p.id === id) ? id : null);
  return has(workspace) ?? has(selected) ?? has(last) ?? projects[0]?.id ?? null;
}

let boardProject: string | null = null;
let lastIdeaProject: string | null = null;

/** 看板上此刻选中的项目（client/screens.tsx 换项目时记）。 */
export function noteBoardProject(project: string | null | undefined): void {
  if (project) boardProject = project;
}

export function boardProjectNow(): string | null {
  return boardProject;
}

/** 上次记想法用的项目。 */
export function noteIdeaProject(project: string): void {
  lastIdeaProject = project;
}

export function lastIdeaProjectNow(): string | null {
  return lastIdeaProject;
}

// ---------- 命令面板的「记想法」：弹框归谁画 ----------

/**
 * 命令面板里点了「记想法」拿不到宿主的小框（openPopover），改由一直挂着的组件画一个弹框：侧栏「项目」那一行和看板各页
 * 都挂一个画框的（hosts，先挂的先画），open 一变谁画谁弹。一个都没挂着时由命令自己开看板页，那一页挂上就弹。
 */
export interface Capture {
  open: boolean;
  /** 每弹一次加一：框按它重建，字清空、重新聚焦。 */
  seq: number;
  /** 此刻由哪一个画框；一个都没挂是 null。 */
  owner: string | null;
}

export function createCaptureStore() {
  let shown: Capture = { open: false, seq: 0, owner: null };
  const hosts: { readonly id: string; readonly visible: () => boolean }[] = [];
  const listeners = new Set<Listener>();
  const set = (next: Partial<Capture>) => {
    shown = { ...shown, ...next };
    for (const listener of [...listeners]) listener();
  };
  /** 排最前的看得见的宿主；一个都看不见是 null。 */
  const seen = () => hosts.find((host) => host.visible())?.id ?? null;
  return {
    get: () => shown,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open: () => set({ open: true, seq: shown.seq + 1, owner: seen() }),
    close: () => set({ open: false }),
    /** 挂一个能画框的（visible：它现在看不看得见）；返回撤掉的函数。 */
    host(id: string, visible: () => boolean = () => true): () => void {
      const host = { id, visible };
      hosts.push(host);
      if (shown.open && shown.owner === null) set({ owner: seen() });
      return () => {
        const at = hosts.indexOf(host);
        if (at >= 0) hosts.splice(at, 1);
        if (shown.owner !== id) return;
        const owner = seen();
        set({ owner, open: shown.open && owner !== null });
      };
    },
  };
}

export const captureStore = createCaptureStore();

// ---------- 项目栏头的种子按钮 ----------

/**
 * 栏头种子按钮弹的小框（client/ideas.tsx）开着哪个项目的：同时只开一个；再点同一个种子按钮关，换标签页、换项目、点别处、Esc、记下了也关。
 * Pop 是弹出来要带的东西（怎么量种子按钮和项目栏的位置）。
 */
export function createPopStore<Pop extends { project: string }>() {
  let shown: Pop | null = null;
  const listeners = new Set<Listener>();
  const put = (next: Pop | null) => {
    if (next === shown) return;
    shown = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (): Pop | null => shown,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 点种子按钮：这个项目的开着就关，没开（或开着别的项目的）就换成它。 */
    toggle: (next: Pop) => put(shown?.project === next.project ? null : next),
    close: () => put(null),
    /** 只在开着的是这个项目的时关（这个项目换了标签页、种子按钮没了）。 */
    closeIf(project: string) {
      if (shown?.project === project) put(null);
    },
    /** 开着的是这个项目的就让画它的重新量位置（项目栏变了宽）。 */
    moved(project: string) {
      if (shown?.project === project) put({ ...shown });
    },
  };
}

/**
 * 手机项目页右下角的悬浮种子按钮（client/ideas.tsx ProjectIdeaFab）这会儿藏不藏：「需求」页「想法」段的框、原地改的框聚焦着就藏
 * （键盘顶上来时按钮会挡住光标），都失焦了再露出来。每个框拿自己的 key 记，一个刚失焦、另一个刚聚焦，先后怎么到都不乱。
 */
/** 记着聚焦的是哪个框：各框自己的一个对象（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type TypingKey = object;

export function createTypingStore() {
  const on = new Set<TypingKey>();
  const listeners = new Set<Listener>();
  const put = (key: TypingKey, focused: boolean) => {
    const was = on.size > 0;
    if (focused) on.add(key);
    else on.delete(key);
    if (on.size > 0 !== was) for (const listener of [...listeners]) listener();
  };
  return {
    get: (): boolean => on.size > 0,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    focus: (key: TypingKey) => put(key, true),
    blur: (key: TypingKey) => put(key, false),
  };
}

export const typingStore = createTypingStore();

/** 「需求」页栏头的种子按钮叫「想法」段里的框：翻回去、聚焦。只有挂着的框听得到（不在「需求」页的不记着）。 */
export function createBoxCall() {
  const listeners = new Set<(project: string) => void>();
  return {
    call(project: string) {
      for (const listener of [...listeners]) listener(project);
    },
    listen(listener: (project: string) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const boxCall = createBoxCall();

// ---------- 侧栏种子按钮和命令面板的「想法」面板 ----------

type CreateOpenStore = typeof createOpenStore;
type CreateSelectStore = typeof createSelectStore;
type CreateRemoveArm = typeof createRemoveArm;
export type OpenStore = ReturnType<CreateOpenStore>;
export type SelectStore = ReturnType<CreateSelectStore>;
export type RemoveArm = ReturnType<CreateRemoveArm>;

/**
 * 一组想法的行跟着哪几份状态走（client/ideas.tsx IdeaRow、段头按钮）：点开着哪一行、选择模式、删除等确认的是哪一条。
 * 项目页用全局那几份（pageScope）；侧栏和命令面板的「想法」面板用自己的一组（panelScope），两边各点各的、各选各的。
 * inline：选择模式的勾选框画在行里左边（面板里没有时间轴轨道），也没有拖动把手。
 */
export interface IdeaScope {
  open: OpenStore;
  select: SelectStore;
  arm: RemoveArm;
  inline: boolean;
}

export const pageScope: IdeaScope = { open: openIdea, select: selectStore, arm: removeArm, inline: false };

/** 面板那一组：reset 在换了项目、面板关掉时叫（点回当前项目、收起项目列表不叫），收起点开的行、退出选择模式、等确认的删除恢复。 */
export function createPanelScope(later: Later = realLater): IdeaScope & { reset(project: string | null): void } {
  const open = createOpenStore();
  const select = createSelectStore();
  const arm = createRemoveArm(later);
  return {
    open,
    select,
    arm,
    inline: true,
    reset(project) {
      arm.clear();
      if (!project) return;
      open.close(project);
      select.finish(project);
    },
  };
}

export const panelScope = createPanelScope();

/**
 * 面板列表顶上那一条的按钮（没有拖动排序）：两条以上才有「选择」；右边一格照 headAction（归类立项中、归类立项、只有一条没在立项时的「立项」）。
 * 所以 0 条什么都没有（归类在跑时仍是「归类立项中」），1 条只有「立项」。count 是拿到编号的想法条数。
 */
export function panelHead(count: number, grouping: boolean, oneHeld: boolean): { select: boolean; action: HeadAction } {
  return { select: count >= 2, action: headAction(count, grouping, oneHeld) };
}

/**
 * 面板顶栏项目标题、项目列表各行写的数，跟选这个项目时看到的条数一样：叠过还没写完的记、删之后这个项目画几条想法，加上「立项」组列的需求条数
 * （promoting，立项段的需求）；0 条不写数（null）。
 */
export function tabCount(items: readonly Idea[], state: IdeaState, project: string, promoting: number): number | null {
  const count = shownIdeas(items, state, project).length + promoting;
  return count > 0 ? count : null;
}

/** 面板顶栏的项目标题能不能点开项目列表：两个项目以上才能（只有一个时不画下拉箭头、点了也不开）。 */
export function canOpenProjectPicker(projectCount: number): boolean {
  return projectCount > 1;
}

/**
 * 项目列表的搜索：词按空白拆开，每个词都得出现在项目名里（不分大小写）；没有词原样返回（看板上手排的先后），有词时也照这个先后。
 */
export function filterPanelProjects<P extends { name: string }>(projects: readonly P[], query: string): P[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...projects];
  return projects.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
}

/** 项目列表里键盘上下挪高亮：照 delta 走一格，到头绕回另一头；还没高亮（-1）时往下到第一项、往上到最后一项；列表空了是 -1。 */
export function stepProjectIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return delta > 0 ? 0 : total - 1;
  return (current + delta + total) % total;
}

/**
 * 项目列表滚到哪能看全一行：列表此刻滚到 offset、可见高 view，那行在内容里从 y 起、高 h。已经看全不用滚（null）；在上面贴上沿、
 * 在下面贴下沿，各留 pad。键盘挪高亮挪到看不见的行时用（回车选的就是看得见的那行）。
 */
export function scrollToShow(offset: number, view: number, y: number, h: number, pad = 4): number | null {
  if (y < offset) return Math.max(0, y - pad);
  if (y + h > offset + view) return y + h - view + pad;
  return null;
}

/**
 * 面板列表区画哪几组（同一个滚动区，「想法」在上、「立项」在下，空的组不画小标题和卡片）：「想法」组有想法或归类立项在跑时画
 * （没有想法时只有小标题和段头按钮那一行），「立项」组有立项段的需求时画。focus 是一打开要不要把光标放进框里：宽屏都放；
 * 窄屏只在两组都空时放（键盘顶上来会挡住列表）。
 */
export function panelGroups(ideas: number, promoting: number, grouping: boolean, compact: boolean): { ideas: boolean; promote: boolean; focus: boolean } {
  return { ideas: ideas > 0 || grouping, promote: promoting > 0, focus: !compact || (ideas === 0 && promoting === 0) };
}

/**
 * 面板里点了「立项」「立项 N」「归类立项」、点了进行中的会话：先收起面板（close），下一轮再弹派会话确认框、跳会话（run）。
 * Paseo 网页端气泡、弹框还没收掉就开新的弹框会卡死，所以不在同一轮里开。
 */
export function handOff(close: () => void, run: () => void, later: Later = realLater): void {
  close();
  later(run, 0);
}

/**
 * 面板派会话交给谁：侧栏「项目」行、看板各页和会话页各挂一个全局派发宿主（client/dispatch.tsx SidebarDispatchHost），只有一个画确认框、
 * 接派发（owner）：先是排在最前的，派之前它看不见就换成看得见的（pick）；它撤了换下一个。Run 是宿主交来的那份起会话控制器。
 */
export function createDispatchBridge<Run>() {
  type Host = { readonly id: string; readonly run: Run; readonly visible: () => boolean };
  const hosts: Host[] = [];
  let owner: Host | null = null;
  const listeners = new Set<Listener>();
  const settle = (next: Host | null) => {
    if (next === owner) return;
    owner = next;
    for (const listener of [...listeners]) listener();
  };
  const seen = () => hosts.find((host) => host.visible()) ?? null;
  return {
    /** 此刻画确认框的那个宿主（没挂是 null）。 */
    owner: (): string | null => owner?.id ?? null,
    /** 它的控制器（没挂是 null）。 */
    run: (): Run | null => owner?.run ?? null,
    /** 要派了：画确认框的那个看不见就换成排最前的看得见的（都看不见不换），返回它的控制器。 */
    pick(): Run | null {
      if (owner && !owner.visible()) settle(seen() ?? owner);
      return owner?.run ?? null;
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 挂一个宿主；返回撤掉的函数。 */
    host(id: string, run: Run, visible: () => boolean = () => true): () => void {
      const entry = { id, run, visible };
      hosts.push(entry);
      settle(owner ?? entry);
      return () => {
        const at = hosts.indexOf(entry);
        if (at >= 0) hosts.splice(at, 1);
        if (owner === entry) settle(seen() ?? hosts[0] ?? null);
      };
    },
  };
}
