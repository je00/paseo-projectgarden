// 桌面「项目」页的悬浮：项目进度的细账、正在跑的步骤清单、需求行灰字「待开工」「已暂停」的阻塞气泡、标签页顶上进度条各段的一句、图标条的名片、按钮的一句说明（useTip）。
// 坐标是格子、图标的 measureInWindow 减根节点的（照 client/bubble.ts 定位）；浮层是根节点的最后一个子节点，不放进横向滚动的容器里。
// 状态放外部 store：指针进出只让对上的那几格、那层浮层重画，不触发整张看板重渲染。手机上不给 HoverContext，什么都不挂。
// 要防的（步「分栏近况、图标条与三段进度条」探路结论 2）：触屏点一下会连发进出、测量回调又是异步的，
// 所以跳过 pointerType 是 touch 的，测完再看指针还在不在同一格；容器一滚动就收起。
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type LayoutChangeEvent, Text, View } from "react-native";
import { EDGE, placeBubble, placeCard, placeCardBelow, type Rect, type Size } from "./bubble";
import type { BlockedItem, ProgressTipLine } from "./sections";
import { type BarKind, barColor } from "./progress-bars";
import type { Styles } from "./style";

/** 需求行阻塞气泡写什么：标题、受阻的步（照 sections.ts blockedTooltipItems）、末尾「还有 N 步」（more 为 0 不写）、已暂停那几步原因前的说法。 */
export interface BlockedTip {
  title: string;
  items: BlockedItem[];
  more: string | null;
  paused: string;
}

/**
 * 气泡写什么：项目进度的两行细账 progress（照 sections.ts projectProgressTip）、正在跑的步骤清单 running（一句头、步名），
 * 需求行的灰字写 blocked，进度条的一段写一句 line、带那段的颜色（需求栏栏头的条后面再接灰字动作提示 hint），
 * 按钮的说明只写一句 line、不带颜色（想法的「立项」「删除」）。
 */
export type TipBody =
  | { progress: ProgressTipLine[] }
  | { running: { head: string; steps: string[] } }
  | { blocked: BlockedTip }
  | { line: string; color?: string; hint?: string };

/** 气泡：哪一格（key）、格子的位置，加写什么。 */
export type Tip = { key: string; anchor: Rect } & TipBody;

/** 图标条的名片：哪个项目、图标的位置，出在图标哪边（左侧图标条 right 出在右边，顶栏图标条 below 出在下方；没给是 right）。 */
export interface HoverCard {
  project: string;
  anchor: Rect;
  side?: "right" | "below";
}

/** 指针离开图标这么久才收名片，好让指针移进名片里。 */
const CARD_CLOSE_MS = 150;

type Listener = () => void;

export function createHoverStore() {
  let pointer: string | null = null;
  let tip: Tip | null = null;
  let card: HoverCard | null = null;
  let cancelClose: (() => void) | null = null;
  const listeners = new Set<Listener>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const stopClosing = () => {
    cancelClose?.();
    cancelClose = null;
  };
  return {
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    pointer: () => pointer,
    tip: () => tip,
    card: () => card,
    /** 指针进了一格：先记下，测完位置还停在这格才出气泡。 */
    enter(key: string) {
      pointer = key;
      emit();
    },
    showTip(next: Tip) {
      if (pointer !== next.key) return;
      tip = next;
      emit();
    },
    leave(key: string) {
      if (pointer !== key) return;
      pointer = null;
      if (tip?.key === key) tip = null;
      emit();
    },
    openCard(next: HoverCard) {
      stopClosing();
      card = next;
      emit();
    },
    keepCard: stopClosing,
    closeCardSoon() {
      stopClosing();
      const id = setTimeout(() => {
        cancelClose = null;
        card = null;
        emit();
      }, CARD_CLOSE_MS);
      cancelClose = () => clearTimeout(id);
    },
    /** 滚动、换项目时全收起。 */
    hideAll() {
      stopClosing();
      if (!pointer && !tip && !card) return;
      pointer = null;
      tip = null;
      card = null;
      emit();
    },
  };
}

type CreateHoverStore = typeof createHoverStore;
export type HoverStore = ReturnType<CreateHoverStore>;

export interface HoverApi {
  store: HoverStore;
  root: RefObject<View | null>;
}

export const HoverContext = createContext(null as HoverApi | null);

/** 桌面上有，手机上是 null。 */
export function useHover(): HoverApi | null {
  return useContext(HoverContext);
}

/** 按钮的悬浮说明（桌面才有）：指针进来量位置出一句，出去收；按钮跟着那一行没了（删了、立项了）也收。 */
export function useTip(key: string, line: string) {
  const hover = useHover();
  const ref = useRef(null as View | null);
  useEffect(() => () => hover?.store.leave(key), [hover, key]);
  return {
    ref,
    onHoverIn: () => {
      if (!hover) return;
      hover.store.enter(key);
      measureIn(ref.current, hover.root.current, (anchor) => hover.store.showTip({ key, anchor, line }));
    },
    onHoverOut: () => hover?.store.leave(key),
  };
}

/**
 * 不是按钮的一块（进度、底行）的悬浮（桌面才有，触屏跳过）：指针进来量位置出 body() 给的气泡（给 null 不出），出去收；这块没了也收。
 * 返回的 events 摊在 View、Pressable 上，ref 挂同一个节点。
 */
export function usePointerTip(key: string, body: () => TipBody | null) {
  const hover = useHover();
  const ref = useRef(null as View | null);
  useEffect(() => () => hover?.store.leave(key), [hover, key]);
  const events = hover
    ? {
        onPointerEnter: (event: { nativeEvent: { pointerType?: string } }) => {
          if (isTouch(event)) return;
          const tip = body();
          if (!tip) return;
          hover.store.enter(key);
          measureIn(ref.current, hover.root.current, (anchor) => hover.store.showTip({ key, anchor, ...tip }));
        },
        onPointerLeave: () => hover.store.leave(key),
      }
    : null;
  return { ref, events };
}

/** 这一格是不是指针停着的那格。 */
export function useHovered(key: string): boolean {
  const hover = useHover();
  const subscribe = hover?.store.subscribe ?? noSubscribe;
  return useSyncExternalStore(subscribe, () => hover?.store.pointer() === key);
}

function noSubscribe(): () => void {
  return () => {};
}

/** node 相对根节点的位置。 */
export function measureIn(node: View | null, root: View | null, done: (rect: Rect) => void): void {
  if (!node || !root) return;
  node.measureInWindow((x, y, width, height) => {
    root.measureInWindow((rx, ry) => done({ x: x - rx, y: y - ry, width, height }));
  });
}

/** 指针事件里是不是触屏：触屏不出悬浮。 */
export function isTouch(event: { nativeEvent: { pointerType?: string } }): boolean {
  return event.nativeEvent.pointerType === "touch";
}

/** 先透明画一次量尺寸，量到了再按位置画。 */
function useMeasured(): [Size | null, (event: LayoutChangeEvent) => void] {
  const [size, setSize] = useState(null as Size | null);
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (size?.width !== width || size?.height !== height) setSize({ width, height });
  };
  return [size, onLayout];
}

/** 阻塞气泡最宽多少：长步名、长原因在这个宽里折行，不截断；根节点更窄时再收。 */
const BLOCKED_MAX_W = 300;

/** 需求行阻塞气泡：标题，一步两行（步名、原因，都可折行），超过 5 步末尾一行「还有 N 步」。 */
function BlockedBubble({ tip, rootSize, styles }: { tip: Tip & { blocked: BlockedTip }; rootSize: Size; styles: Styles }) {
  const [size, onLayout] = useMeasured();
  const at = size ? placeBubble(tip.anchor, size, rootSize) : { left: 0, top: 0 };
  const { title, items, more, paused } = tip.blocked;
  const wrap = { flexShrink: 1, minWidth: 0 };
  return (
    <View
      pointerEvents="none"
      onLayout={onLayout}
      style={[
        styles.float,
        {
          left: at.left,
          top: at.top,
          opacity: size ? 1 : 0,
          zIndex: 70,
          maxWidth: Math.max(160, Math.min(BLOCKED_MAX_W, rootSize.width - 2 * EDGE)),
          paddingVertical: 8,
          paddingHorizontal: 10,
          gap: 6,
        },
      ]}
    >
      <Text style={[styles.small, wrap]}>{title}</Text>
      {items.map((item) => (
        <View key={item.step} style={[styles.row, { gap: 6, alignItems: "flex-start", minWidth: 0 }]}>
          <View style={{ width: 7, height: 7, borderRadius: 2, marginTop: 5, borderWidth: 1.5, borderColor: styles.muted.color }} />
          <View style={[wrap, { gap: 1 }]}>
            <Text style={[styles.text, wrap, { fontSize: 12, lineHeight: 17, fontWeight: "600" }]}>{item.name}</Text>
            <Text style={[styles.small, wrap, { lineHeight: 17 }]}>{item.paused ? `${paused} · ${item.reason}` : item.reason}</Text>
          </View>
        </View>
      ))}
      {more ? <Text style={[styles.small, wrap]}>{more}</Text> : null}
    </View>
  );
}

function TipBubble({ tip, rootSize, styles }: { tip: Tip; rootSize: Size; styles: Styles }) {
  const [size, onLayout] = useMeasured();
  if ("blocked" in tip) return <BlockedBubble tip={tip} rootSize={rootSize} styles={styles} />;
  const at = size ? placeBubble(tip.anchor, size, rootSize) : { left: 0, top: 0 };
  if ("line" in tip) {
    return (
      <View
        pointerEvents="none"
        onLayout={onLayout}
        style={[
          styles.float,
          styles.row,
          { left: at.left, top: at.top, opacity: size ? 1 : 0, zIndex: 70, maxWidth: 240, paddingVertical: 6, paddingHorizontal: 10, gap: 6 },
        ]}
      >
        {tip.color ? <View style={{ width: 8, height: 10, borderRadius: 2, backgroundColor: tip.color }} /> : null}
        <Text style={[styles.text, { fontSize: 12, lineHeight: 17, fontWeight: "600", fontVariant: ["tabular-nums"], flexShrink: 1 }]}>
          {tip.line}
          {tip.hint ? <Text style={{ color: styles.muted.color, fontWeight: "400" }}>{` · ${tip.hint}`}</Text> : null}
        </Text>
      </View>
    );
  }
  const box = [
    styles.float,
    { left: at.left, top: at.top, opacity: size ? 1 : 0, zIndex: 70, maxWidth: 260, paddingVertical: 7, paddingHorizontal: 10, gap: 4 },
  ];
  if ("running" in tip)
    return (
      <View pointerEvents="none" onLayout={onLayout} style={box}>
        <Text style={[styles.small, { color: styles.p.infoText }]}>{tip.running.head}</Text>
        <RunningNames names={tip.running.steps} styles={styles} />
      </View>
    );
  // 细账固定两行（需求、步骤），不折行：气泡按内容放宽，最宽到根节点减两边留白
  const dot = (kind: BarKind) => barColor(styles.p, kind);
  return (
    <View pointerEvents="none" onLayout={onLayout} style={[box, { maxWidth: rootSize.width - 2 * EDGE }]}>
      {tip.progress.map((line) => (
        <View key={line.label} style={[styles.row, { gap: 8 }]}>
          <Text style={[styles.text, { fontSize: 12, lineHeight: 17, fontWeight: "600" }]}>{line.label}</Text>
          {line.parts.map((part) => (
            <View key={part.kind} style={[styles.row, { gap: 4 }]}>
              <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: dot(part.kind) }} />
              <Text style={[styles.text, { fontSize: 12, lineHeight: 17, fontVariant: ["tabular-nums"] }]}>{part.text}</Text>
            </View>
          ))}
          <Text style={[styles.small, { lineHeight: 17, fontVariant: ["tabular-nums"] }]}>{line.total}</Text>
        </View>
      ))}
    </View>
  );
}

/** 正在跑的步一行一个：运行蓝小方块加步名（最多两行）。悬停清单、图标条名片共用。 */
export function RunningNames({ names, styles }: { names: string[]; styles: Styles }) {
  return (
    <View style={{ gap: 3 }}>
      {names.map((name, index) => (
        <View key={index} style={[styles.row, { gap: 6, alignItems: "flex-start" }]}>
          <View style={{ width: 7, height: 7, borderRadius: 2, marginTop: 5, backgroundColor: styles.p.info }} />
          <Text numberOfLines={2} style={[styles.text, { fontSize: 12, lineHeight: 17, flexShrink: 1 }]}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

function CardFloat({
  card,
  rootSize,
  styles,
  store,
  children,
}: {
  card: HoverCard;
  rootSize: Size;
  styles: Styles;
  store: HoverStore;
  children: ReactNode;
}) {
  const [size, onLayout] = useMeasured();
  const place = card.side === "below" ? placeCardBelow : placeCard;
  const at = size ? place(card.anchor, size, rootSize) : { left: 0, top: 0 };
  return (
    <View
      onLayout={onLayout}
      onPointerEnter={store.keepCard}
      onPointerLeave={store.closeCardSoon}
      style={[
        styles.float,
        { left: at.left, top: at.top, opacity: size ? 1 : 0, zIndex: 60, minWidth: 176, paddingVertical: 8, paddingHorizontal: 10, gap: 6 },
      ]}
    >
      {children}
    </View>
  );
}

/** 根节点最后一个子节点：名片在下、气泡在上。renderCard 画名片里的东西（项目名、进度、状态、在跑的步）。 */
export function HoverLayer({
  rootSize,
  styles,
  renderCard,
}: {
  rootSize: Size;
  styles: Styles;
  renderCard(project: string): ReactNode;
}) {
  const hover = useHover();
  const subscribe = hover?.store.subscribe ?? noSubscribe;
  const tip = useSyncExternalStore(subscribe, () => hover?.store.tip() ?? null);
  const card = useSyncExternalStore(subscribe, () => hover?.store.card() ?? null);
  if (!hover) return null;
  return (
    <>
      {card ? (
        <CardFloat key={card.project} card={card} rootSize={rootSize} styles={styles} store={hover.store}>
          {renderCard(card.project)}
        </CardFloat>
      ) : null}
      {tip ? <TipBubble key={tip.key} tip={tip} rootSize={rootSize} styles={styles} /> : null}
    </>
  );
}

/** 桌面页用：store 只建一次。 */
export function useHoverStore(): HoverStore {
  return useMemo(() => createHoverStore(), []);
}
