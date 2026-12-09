// 退回去回到原来滚到的地方、展开过的还开着：滚动位置和展开与否按「哪一层的哪一个」记在这里，页面换掉再开也认得。
// 左边项目栏收没收、选中哪个项目、每个项目上次看的需求记在设备级设置里（useLayout），插件重载、关了页面再开都还在。
// 记想法的框里没记下的字（想法草稿）也在设备级设置里（useIdeaDraft，内存那一份和怎么存在 client/ideas-store.ts createDraftStore）。
// 待答提问卡的草稿也是（useQuestionDraftSettings，内存那一份和怎么存在 client/question-store.ts createQuestionDrafts）。
import { useSettings } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, type ScrollView as NativeScrollView, View } from "react-native";
import { BOARD_LAYOUT, type BoardLayout, DEFAULT_LAYOUT, IDEA_DRAFTS, QUESTION_DRAFTS } from "../shared/layout";
import { type DraftKey, draftStore } from "./ideas-store";
import { layoutStore } from "./layout-store";
import { questionDrafts } from "./question-store";
import { stickyTabs } from "./tab-memory";
import { foldState } from "./sections";

const opened = new Map<string, boolean>();
const folded = new Map<string, boolean>();
const scrolled = new Map<string, number>();
const tabs = new Map<string, { key: string; tab: string }>();

const counts = new Map<string, number>();

/** 像 useState(initial)，只是记在 key 上（项目栏「落地」段点过几次「更早」）。 */
export function useKeptCount(key: string, initial: number): [number, (count: number) => void] {
  const [count, setCount] = useState(() => counts.get(key) ?? initial);
  return [
    count,
    (next: number) => {
      counts.set(key, next);
      setCount(next);
    },
  ];
}

/** 像 useState(false)，只是记在 key 上。 */
export function useOpen(
  key: string,
  initial = false,
): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => opened.get(key) ?? initial);
  return [
    open,
    (next: boolean) => {
      opened.set(key, next);
      setOpen(next);
    },
  ];
}

const foldWatch = new Set<() => void>();

/** 项目栏时间轴一段的折叠记在哪（client/project.tsx TimelineSection）。 */
export function timelineFold(project: string, stage: string): string {
  return `timeline:${project}/${stage}`;
}

/**
 * 从外面把一段展开（在折着的「想法」段里、栏头种子按钮的小框里记下一条）：记成点过展开，挂着的段跟着重画，没挂着的下回画出来就是开的。
 */
export function unfold(key: string): void {
  if (folded.get(key) === true) return;
  folded.set(key, true);
  for (const listener of [...foldWatch]) listener();
}

/**
 * 沉底的已完成组开不开：记住用户点过的展开、收起，没点过的每次照 auto（上面没有未完成的）和 holds（选中项在这组里）重算。
 * 选中项刚切进来、或刷新后上面只剩已完成，清掉先前的「收起」自己展开（照 sections.ts foldState）。外面 unfold 了也跟着开。
 */
export function useFold(
  key: string,
  auto: boolean,
  holds: boolean,
): [boolean, (open: boolean) => void] {
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = () => bump((n) => n + 1);
    foldWatch.add(listener);
    return () => {
      foldWatch.delete(listener);
    };
  }, []);
  const before = useRef(null as { key: string; auto: boolean; holds: boolean } | null);
  const last = before.current?.key === key ? before.current : null;
  const state = foldState(folded.get(key), { auto, holds }, last);
  if (state.explicit === undefined) folded.delete(key);
  else folded.set(key, state.explicit);
  before.current = { key, auto, holds };
  return [
    state.open,
    (next: boolean) => {
      folded.set(key, next);
      bump((n) => n + 1);
    },
  ];
}

/**
 * 一组标签停在哪一个：每个 scope 只记一处（key），换到别的项目、别的需求就回到 fallback，换回来也不认旧的；
 * 同一处里来回（桌面开关步骤详情、手机进出下一层）还停在原来那个。
 */
export function useTab<T extends string>(scope: string, key: string, fallback: T): [T, (tab: T) => void] {
  const [, bump] = useState(0);
  const saved = tabs.get(scope);
  if (saved?.key !== key) tabs.set(scope, { key, tab: fallback });
  const tab = (tabs.get(scope)!.tab as T) ?? fallback;
  return [
    tab,
    (next: T) => {
      tabs.set(scope, { key, tab: next });
      bump((n) => n + 1);
    },
  ];
}

/** 从外面把一组标签换到 tab（搜到的想法要落在项目的「需求」页）：下回这一处画出来就停在它。 */
export function showTab(scope: string, key: string, tab: string): void {
  tabs.set(scope, { key, tab });
}

/**
 * 一组标签停在哪一个，不分哪一处：全看板共用一份（client/tab-memory.ts stickyTabs），换了需求、步、项目还停在上回点的那个。
 * 需求详情（"req"）、步骤详情（"step"）用；桌面和手机页面栈里同时挂着的几份详情跟着一起换。只读不写，点了才记。
 */
export function useStickyTab<T extends string>(scope: string, fallback: T): [T, (tab: T) => void] {
  const read = useCallback(() => stickyTabs.get(scope, fallback), [scope, fallback]);
  const tab = useSyncExternalStore(stickyTabs.subscribe, read, read);
  return [tab, useCallback((next: T) => stickyTabs.set(scope, next), [scope])];
}

// ---------- 布局偏好（设备级设置） ----------

/**
 * 「项目」页的布局偏好（内存那一份和怎么存在 client/layout-store.ts createLayoutStore）。loading 时别按默认值先画一遍（会闪），
 * 沿用「正在取」的占位；读出错、存的不认得按默认值（展开）画。update 收一个改法，跟当前值一样就不存；改了用它的地方都跟着重画。
 */
export function useLayout(): { loading: boolean; values: BoardLayout; update(change: (now: BoardLayout) => BoardLayout): void } {
  const settings = useSettings(BOARD_LAYOUT);
  useSyncExternalStore(layoutStore.subscribe, layoutStore.version, layoutStore.version);
  useEffect(() => layoutStore.attach(settings), [settings]);
  const values = layoutStore.read(settings);
  return { loading: !values && settings.status === "loading", values: values ?? DEFAULT_LAYOUT, update: layoutStore.update };
}

// ---------- 想法草稿、提问卡草稿（设备级设置） ----------

let leaveHooked = false;

/** 页面藏起来、关掉、刷新前（网页端照可见性，手机上应用退到后台）把停手前没存的那一笔存掉（两种草稿都存）。整个页面挂一次。 */
function flushOnLeave() {
  if (leaveHooked) return;
  leaveHooked = true;
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      void draftStore.flush();
      void questionDrafts.flush();
    }
  });
}

/**
 * 把此刻的草稿设置交给 draftStore（存的时候照它的 revision，头一次读到时载入）。用草稿的框都调；侧栏「项目」那一行一直挂着的
 * 命令面板弹框（client/ideas.tsx IdeaModalHost）也调，框关了、看板页没开时存草稿也拿得到新的 revision。
 */
export function useDraftSettings(): void {
  const settings = useSettings(IDEA_DRAFTS);
  useEffect(() => draftStore.attach(settings), [settings]);
  useEffect(flushOnLeave, []);
}

/**
 * 一份想法草稿（key 照 ideas-store.ts DraftKey：项目 id，或种子按钮和命令面板共用的 null）：像 useState，只是记在这台设备上。
 * 换了 key（桌面项目栏换项目时框是复用的）、框拿掉（换标签页、离开页面）前把还没存的那一笔存掉。
 */
export function useIdeaDraft(key: DraftKey): [string, (text: string) => void] {
  useDraftSettings();
  const read = useCallback(() => draftStore.get(key), [key]);
  const text = useSyncExternalStore(draftStore.subscribe, read, read);
  useEffect(
    () => () => {
      void draftStore.flush();
    },
    [key],
  );
  return [text, useCallback((next: string) => draftStore.set(key, next), [key])];
}

/**
 * 把此刻的提问卡草稿设置交给 questionDrafts（存的时候照它的 revision，头一次读到时载入）。一直挂着的单题详情弹窗宿主
 * （时间线卡片、侧栏「项目」那一行）和题目面板（卡片、胶囊弹层、抽屉）都调：弹层关了、换了界面也拿得到新的 revision。
 * 挂着的组件拿掉前把停手前没存的那一笔存掉。
 */
export function useQuestionDraftSettings(): void {
  const settings = useSettings(QUESTION_DRAFTS);
  useEffect(() => questionDrafts.attach(settings), [settings]);
  useEffect(flushOnLeave, []);
  useEffect(
    () => () => {
      void questionDrafts.flush();
    },
    [],
  );
}

// ---------- 滚动 ----------

interface ScrollApi {
  /**
   * 把这一块尽量滚进视野（横着滚的照左右）：上边连同上面再留的 above 露不全就往回滚到都露出来（记想法的框拿 above 带上段头），
   * 底边在下面就滚到底边露出来，放不下就让上边贴顶。
   */
  reveal(node: View | null, above?: number): void;
  /** 此刻滚到哪（自己刚滚过的以滚到的目标为准，不等节流过的滚动事件）。 */
  offset(): number;
  /** 再滚 d（到头就停），返回真滚了多少。拖动排序拖到边上时用。 */
  scrollBy(d: number): number;
  /** 可见区在窗口里沿滚动方向的起点和长（竖着滚是上边和高，横着滚是左边和宽）。 */
  frame(done: (start: number, length: number) => void): void;
  /** 锁住、放开手指滚动（拖动把手按下时锁，免得手指一动列表先滚走）。 */
  lock(on: boolean): void;
}
const ScrollContext = createContext(null as ScrollApi | null);
export function useScroll(): ScrollApi | null {
  return useContext(ScrollContext);
}

/** 自己滚过之后这么久（毫秒）里来的滚动事件不认：滚动事件节流 64 毫秒，晚到的会把刚滚到的位置盖回旧值。 */
const DRIVEN_MS = 200;

/**
 * 记得滚到哪的 ScrollView：key 换了（换了一个项目、一条需求）从头看，换回来回到原处。底下留白 bottomPad（手机项目页三页多留，
 * 末行露在右下角的悬浮种子按钮上面，style.ts IDEA_FAB）。
 * 内容撑满整栏（flexGrow），里面放一块 flex: 1 的留白就能把后面的组压到栏底；内容超出一屏时留白缩回最小高度，跟着一起滚。
 * 里面的东西经 useScroll 拿到滚动的几样（滚进视野、拖动排序时锁滚动、拖到边上自己滚）。
 * horizontal：横着滚（顶栏图标条），不留底，宽跟着内容、放不下才缩（style 给外层自己的伸缩），内容不撑满。
 */
export function Scroll({
  id,
  children,
  onScroll,
  bottomPad = 12,
  horizontal = false,
  style,
}: {
  id: string;
  children: ReactNode;
  onScroll?: () => void;
  bottomPad?: number;
  horizontal?: boolean;
  style?: object;
}) {
  const ref = useRef(null as NativeScrollView | null);
  const inner = useRef(null as View | null);
  const restored = useRef(false);
  const offset = useRef(0);
  const viewport = useRef(0);
  const content = useRef(0);
  const driven = useRef(0);
  const [locked, setLocked] = useState(false);
  const api = useRef(null as ScrollApi | null);
  const to = (at: number, animated: boolean) => ref.current?.scrollTo(horizontal ? { x: at, animated } : { y: at, animated });
  api.current ??= {
    offset: () => offset.current,
    scrollBy(d) {
      const max = Math.max(0, content.current - viewport.current);
      const next = Math.max(0, Math.min(max, offset.current + d));
      const applied = next - offset.current;
      if (!applied) return 0;
      offset.current = next;
      driven.current = Date.now();
      to(next, false);
      return applied;
    },
    frame(done) {
      inner.current?.measureInWindow((x, y) => done((horizontal ? x : y) + offset.current, viewport.current));
    },
    lock: setLocked,
    reveal(node, above = 8) {
      const base = inner.current;
      if (!node || !base) return;
      node.measureLayout(base, (x, y, w, h) => {
        const [at, size] = horizontal ? [x, w] : [y, h];
        const start = offset.current;
        const length = viewport.current;
        if (!length) return;
        if (at - above < start) {
          to(Math.max(0, at - above), true);
          return;
        }
        if (at + size <= start + length) return;
        to(Math.max(0, Math.min(at - above, at + size - length + 12)), true);
      });
    },
  };
  return (
    <ScrollView
      ref={ref}
      horizontal={horizontal}
      showsHorizontalScrollIndicator={false}
      style={style ?? { flex: 1 }}
      contentContainerStyle={horizontal ? null : { flexGrow: 1, paddingBottom: bottomPad }}
      scrollEventThrottle={64}
      scrollEnabled={!locked}
      // 手机原生端键盘开着时点按钮，按钮收得到（默认第一下只收键盘：想法修改中点「取消」会被当成点别处存上）；点空白处照旧收键盘
      keyboardShouldPersistTaps="handled"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        viewport.current = horizontal ? width : height;
      }}
      onScroll={(event) => {
        const { x, y } = event.nativeEvent.contentOffset;
        if (Date.now() - driven.current >= DRIVEN_MS) offset.current = horizontal ? x : y;
        if (restored.current) scrolled.set(id, offset.current);
        onScroll?.();
      }}
      onContentSizeChange={(width, height) => {
        const size = horizontal ? width : height;
        content.current = size;
        if (restored.current) return;
        const at = scrolled.get(id) ?? 0;
        // 内容还没长到原来的位置（数据还在取）就再等一轮
        if (at > 0 && size < at) return;
        restored.current = true;
        if (at > 0) to(at, false);
      }}
    >
      <ScrollContext.Provider value={api.current}>
        <View ref={inner} collapsable={false} style={horizontal ? { flexDirection: "row" } : { flexGrow: 1 }}>
          {children}
        </View>
      </ScrollContext.Provider>
    </ScrollView>
  );
}
