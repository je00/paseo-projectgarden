// 顶栏搜索的状态（client/search.tsx 画）：框里的字、轻节流后真去搜的字、浮层开没开、顶栏图标态的框展没展开、作用域、
// 键盘停在第几行，都在这个外部 store 里，敲字、换行只重画搜索框和浮层，不惊动看板那几栏。
// 另有一次性的「定位这条想法」信号（ideaFocus）：点了搜到的想法，「想法」段里那一行接到后滚进视野、闪一下底色，接完就清。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SearchScope } from "./search-index";

type Listener = () => void;

/** 停手多久（毫秒）才真去搜：连着敲字只搜最后一次。 */
export const SEARCH_DELAY_MS = 90;

export interface SearchState {
  /** 框里的字。 */
  text: string;
  /** 真去搜的字（text 停手 SEARCH_DELAY_MS 后跟上）。 */
  query: string;
  /** 结果浮层开着（字不空时才画）。 */
  popped: boolean;
  /** 顶栏图标态：框展开着（别的两态框一直在）。 */
  expanded: boolean;
  scope: SearchScope;
  /** 键盘停在结果的第几行。 */
  active: number;
}

/** 排一个 ms 后跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Later = (fn: () => void, ms: number) => () => void;

const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

const START: SearchState = { text: "", query: "", popped: false, expanded: false, scope: "all", active: 0 };

export function createSearchStore(later: Later = realLater) {
  let state = START;
  let cancel: (() => void) | null = null;
  const listeners = new Set<Listener>();
  const put = (patch: Partial<SearchState>) => {
    const next = { ...state, ...patch };
    if ((Object.keys(patch) as (keyof SearchState)[]).every((key) => next[key] === state[key])) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const settle = () => {
    cancel?.();
    cancel = null;
  };
  return {
    get: (): SearchState => state,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 敲字：框里马上变、浮层打开、键盘回到第一行；停手后再搜（空了马上清）。 */
    type(text: string) {
      settle();
      const empty = !text.trim();
      put({ text, popped: !empty, active: 0, ...(empty ? { query: "" } : null) });
      if (!empty) cancel = later(() => ((cancel = null), put({ query: state.text, active: 0 })), SEARCH_DELAY_MS);
    },
    /** 现在就搜框里的字（回车时没等到节流）。 */
    flush() {
      if (!cancel) return;
      settle();
      put({ query: state.text });
    },
    /** 清空（×）：字、结果都清，框还在。 */
    clear() {
      settle();
      put({ text: "", query: "", popped: false, active: 0 });
    },
    /** 框聚焦：有字就把浮层打开。 */
    focus() {
      if (state.text.trim()) put({ popped: true });
    },
    /** 收起浮层（Esc、点外面、跳走了）：字留着；顶栏图标态字是空的连框一起收。 */
    dismiss() {
      put({ popped: false, ...(state.text.trim() ? null : { expanded: false }) });
    },
    /** 顶栏图标态：点放大镜、按「/」展开框。 */
    expand: () => put({ expanded: true }),
    /** 顶栏图标态：Esc 收回成放大镜（字留着，下回展开还在）。 */
    collapse: () => put({ expanded: false, popped: false }),
    scope: (scope: SearchScope) => put({ scope, active: 0 }),
    /** 键盘上下移，到头绕回另一头；count 是露出来几行。 */
    move(delta: number, count: number) {
      if (count <= 0) return;
      put({ active: (((state.active + delta) % count) + count) % count });
    },
    /** 指针移到第几行。 */
    point: (active: number) => put({ active }),
  };
}

type CreateSearchStore = typeof createSearchStore;
export type SearchStore = ReturnType<CreateSearchStore>;

/** 整个插件一份（桌面、手机都用这一份，换页回来字还在）。 */
export const searchStore = createSearchStore();

/** 搜索状态里的一样（只在这一样变了时重画）。 */
export function useSearch<T>(pick: (state: SearchState) => T, store: SearchStore = searchStore): T {
  const get = () => pick(store.get());
  return useSyncExternalStore(store.subscribe, get, get);
}

// ---------- 定位想法 ----------

export interface IdeaFocus {
  project: string;
  id: string;
}

/** 一次性的「定位这条想法」：发一次，「想法」段里那一行接一次（接了就清），没人接的被下一次盖掉。 */
export function createIdeaFocus() {
  let pending: IdeaFocus | null = null;
  const listeners = new Set<Listener>();
  return {
    get: (): IdeaFocus | null => pending,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    send(focus: IdeaFocus) {
      pending = focus;
      for (const listener of [...listeners]) listener();
    },
    /** 是这条就接下（清掉信号）并回 true。 */
    take(project: string, id: string): boolean {
      if (pending?.project !== project || pending.id !== id) return false;
      pending = null;
      for (const listener of [...listeners]) listener();
      return true;
    },
  };
}

export const ideaFocus = createIdeaFocus();

/** 信号等着的是不是这个项目的某一条（「想法」段只露 3 条时，要定位的在后面就先展开全部）。 */
export function useIdeaFocusIn(project: string): string | null {
  const get = () => {
    const pending = ideaFocus.get();
    return pending?.project === project ? pending.id : null;
  };
  return useSyncExternalStore(ideaFocus.subscribe, get, get);
}

/** 闪多久（毫秒）。 */
export const FLASH_MS = 1600;
/** 挂上后等多久再滚（等外面那条滚动条恢复完原来的位置、这一行量得出来）。 */
const REVEAL_DELAY_MS = 120;

/**
 * 「想法」段的一行用：信号是这一条时，等一下调 reveal 把自己滚进视野、闪 FLASH_MS（回 true 的这段时间画闪的底），接下信号。
 */
export function useIdeaFlash(project: string, id: string | null, reveal: () => void): boolean {
  const waiting = useIdeaFocusIn(project) === id && id !== null;
  const [flash, setFlash] = useState(false);
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useEffect(() => {
    if (!waiting || !id) return;
    const timer = setTimeout(() => {
      if (!ideaFocus.take(project, id)) return;
      revealRef.current();
      setFlash(true);
    }, REVEAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [waiting, project, id]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(false), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  return flash;
}
