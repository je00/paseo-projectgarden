// 只有网页端才有的东西放这里（scripts/check 的跨平台检查只放过这个文件）：用之前先看有没有，手机原生端一律当没有。
// 现在有：地址路径，这一下按完了没有，最近一下是鼠标还是手指，按在了某几块外面，整页按「/」，多行输入框里的字要多高、光标挪到末尾、聚焦不滚，
// 是不是网页端，弹框宿主看不看得见，选项里有没有拖选出的字，附件预览的 blob: 地址、下载、沙盒帧、图的原始宽高，提问卡看图浮窗的层、按键（Esc、左右方向键）和缩放拖拽手势，
// 挂在页面最上层的浮层（侧栏进行中悬浮菜单），跟 Paseo 原生运行环同相的转圈。
import { createElement, type ReactElement, type ReactNode } from "react";

/**
 * 画弹框的宿主现在看不看得见（client/onscreen.tsx），element 是它那个量位置的空元素。网页端切走的标签页 Paseo 会冻住：ref 摘掉了、
 * 挂载时登记的还在，算看不见；display:none 盖住的（收起的侧栏）量不到任何盒子。原生端的弹窗不看宿主显没显示，一律算看得见。
 */
export function shownOnScreen(web: boolean, element: unknown): boolean {
  if (!web) return true;
  const node = element as { getClientRects?(): { length: number } } | null | undefined;
  return !!node && (!node.getClientRects || node.getClientRects().length > 0);
}

/** 网页端此刻的地址路径（「记想法」从里面认所在的工作区）；手机原生端没有地址，给 null。 */
export function currentPath(): string | null {
  const place = (globalThis as { location?: { pathname?: unknown } }).location;
  return typeof place?.pathname === "string" ? place.pathname : null;
}

/** 挂得上按下、松开监听的东西（网页端是 document）。 */
export interface PressTarget {
  addEventListener(type: string, listener: () => void, capture: boolean): void;
}

/** 松开以后多久（毫秒）里还算刚按过：点在气泡、弹框外面时宿主等点击派完才关，这一下早就松开了。 */
export const PRESS_RECENT_MS = 1000;

/** 排一个下一轮跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Soon = (fn: () => void) => () => void;

const realSoon: Soon = (fn) => {
  const timer = setTimeout(fn, 0);
  return () => clearTimeout(timer);
};

/**
 * 失焦以后要做的，等让它失焦的这一下按完、点到的按钮先办完再做（想法原地改：失焦算保存，按在「取消」上的那一下却不能存，
 * client/ideas.tsx IdeaEdit）。鼠标按下就失焦，要等松开；手指是松开以后才失焦、紧接着派点击，所以没按着也排到下一轮。
 * 手机原生端没有网页的按下松开，一律排到下一轮。pressedLately：此刻按着、或松开不到 PRESS_RECENT_MS（「想法」面板里原地改的框跟着面板没了，
 * 刚按过是点到了外面、照常存，没按过是键盘 Esc 关的、不存）。
 */
export function createPressWatch(target: PressTarget | undefined, soon: Soon = realSoon, now: () => number = Date.now) {
  let down = false;
  let released = -Infinity;
  let waiting: (() => void)[] = [];
  const release = () => {
    down = false;
    released = now();
    const run = waiting;
    waiting = [];
    for (const fn of run) soon(fn);
  };
  target?.addEventListener("pointerdown", () => (down = true), true);
  target?.addEventListener("pointerup", release, true);
  target?.addEventListener("pointercancel", release, true);
  return {
    pressedLately: (): boolean => down || now() - released < PRESS_RECENT_MS,
    /** 这一下按完、点击派完再跑 fn。返回取消的函数。 */
    afterPress(fn: () => void): () => void {
      if (!down) return soon(fn);
      waiting.push(fn);
      return () => {
        waiting = waiting.filter((other) => other !== fn);
      };
    },
  };
}

type PressWatch = ReturnType<typeof createPressWatch>;
let pressing: PressWatch | null = null;

/** 整页一份，头一次用时挂上：输入框挂上时就要调，才赶得上让它失焦的那一下按下。 */
export function pressWatch(): PressWatch {
  pressing ??= createPressWatch((globalThis as { document?: PressTarget }).document);
  return pressing;
}

/** 按下时带的几样（网页端是浏览器的 PointerEvent）。 */
interface PointerLike {
  pointerType?: string;
  target?: unknown;
}

interface PointerTarget {
  addEventListener(type: string, listener: (event: PointerLike) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: PointerLike) => void, capture: boolean): void;
}

const pointerTarget = () => (globalThis as { document?: PointerTarget }).document;

let lastPointer: string | null = null;

/**
 * 最近一下按的是鼠标还是手指（笔算手指）：拖动把手用（client/drag.tsx），鼠标按下就拎起来、不锁列表滚动，手指要按住一会儿、
 * 按下就锁滚动。手机原生端一律是手指。网页端头一次调时在整页上挂监听（捕获阶段，赶在把手收到这一下之前），所以把手挂上时先调一次。
 */
export function pointerKind(): "mouse" | "touch" {
  const target = pointerTarget();
  if (!target) return "touch";
  if (lastPointer === null) {
    lastPointer = "mouse";
    target.addEventListener("pointerdown", (event) => (lastPointer = event.pointerType ?? "mouse"), true);
  }
  return lastPointer === "mouse" ? "mouse" : "touch";
}

interface Container {
  contains(other: unknown): boolean;
}

/** 网页端（有 document）还是手机原生端。 */
export function isWeb(): boolean {
  return !!(globalThis as { document?: unknown }).document;
}

/** 浏览器的 Selection 里用到的几样。 */
export interface SelectionLike {
  isCollapsed: boolean;
  anchorNode: unknown;
  focusNode: unknown;
  toString(): string;
}

/** 网页端此刻 node 里有没有拖选出的字（提问卡选项：拖选松手不算点它）；别处的选区不算，手机原生端给 false。 */
export function hasSelection(node: unknown, selection = (globalThis as { getSelection?: () => SelectionLike | null }).getSelection?.()): boolean {
  const box = node as Partial<Container> | null;
  if (!selection || selection.isCollapsed || !selection.toString() || typeof box?.contains !== "function") return false;
  return box.contains(selection.anchorNode) || box.contains(selection.focusNode);
}

/**
 * 网页端按在 node 外面时跑 fn（想法的「确认删除」点别处就恢复成 ✕，栏头种子按钮的小框点别处就关）：返回卸掉的函数。
 * node 可以给几块（小框和弹它的种子按钮），按在哪一块里面都不算；手机原生端没有网页节点，什么都不挂（靠到时恢复、勾别的行恢复）。
 */
export function onPressOutside(node: unknown, fn: () => void): () => void {
  const target = pointerTarget();
  const boxes = (Array.isArray(node) ? node : [node]) as (Partial<Container> | null)[];
  if (!target || !boxes.some((box) => typeof box?.contains === "function")) return () => undefined;
  const listener = (event: PointerLike) => {
    if (!boxes.some((box) => typeof box?.contains === "function" && box.contains(event.target))) fn();
  };
  target.addEventListener("pointerdown", listener, true);
  return () => target.removeEventListener("pointerdown", listener, true);
}

interface KeyLike {
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  preventDefault?(): void;
}

interface KeyTarget {
  addEventListener(type: string, listener: (event: KeyLike) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: KeyLike) => void, capture: boolean): void;
  activeElement?: { tagName?: unknown; isContentEditable?: unknown } | null;
}

/** 焦点在能打字的地方（输入框、多行框、下拉、可编辑块）：「/」是在打字，不抢。 */
function typingIn(active: KeyTarget["activeElement"]): boolean {
  const tag = typeof active?.tagName === "string" ? active.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active?.isContentEditable === true;
}

/**
 * 网页端整页按「/」（没按 Ctrl、Cmd、Alt，不在输入法选字中，焦点不在能打字的地方）时跑 fn，这一下不再交给浏览器（顶栏搜索框聚焦、展开）。
 * 返回卸掉的函数；手机原生端没有键盘事件，什么都不挂。
 */
export function onSlashKey(fn: () => void, target = (globalThis as { document?: KeyTarget }).document): () => void {
  if (!target) return () => undefined;
  const listener = (event: KeyLike) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (typingIn(target.activeElement)) return;
    event.preventDefault?.();
    fn();
  };
  target.addEventListener("keydown", listener, false);
  return () => target.removeEventListener("keydown", listener, false);
}

/** 网页端多行输入框（textarea）量高要用的几样；手机原生端的输入框没有。 */
export interface BoxNode {
  style: { height: string };
  scrollHeight: number;
  scrollTop: number;
}

function isBoxNode(node: unknown): node is BoxNode {
  const it = node as Partial<BoxNode> | null;
  return typeof it?.scrollHeight === "number" && typeof it.scrollTop === "number" && typeof it.style?.height === "string";
}

/**
 * 网页端多行输入框里的字全部要多高（含上下内边距、不含边框）：框先压到 0 再读 scrollHeight，读完放回原高和滚动位置。
 * 不能直接读 scrollHeight：字比框矮时它报框里的高；onContentSizeChange 也是读它、数没变就不报，所以字删少了框缩不回，
 * 框被压矮了也撑不回（12-02 复现：折成几行的字删一个字，框缩成一行高）。不是网页端的框（手机原生端）给 null。
 */
export function contentHeight(node: unknown): number | null {
  if (!isBoxNode(node)) return null;
  const { height } = node.style;
  const top = node.scrollTop;
  node.style.height = "0px";
  const content = node.scrollHeight;
  node.style.height = height;
  node.scrollTop = top;
  return content;
}

/**
 * 网页端把多行输入框（textarea）的光标挪到字的末尾：带着草稿挂上、自己聚焦的框（种子按钮小框、命令面板的框）光标默认在最前，
 * 接着打的字会写到草稿前面。不是网页端的框（手机原生端）给 false。
 */
export function caretToEnd(node: unknown): boolean {
  const it = node as { value?: unknown; setSelectionRange?: unknown } | null;
  if (typeof it?.setSelectionRange !== "function" || typeof it.value !== "string") return false;
  const end = it.value.length;
  (it.setSelectionRange as (start: number, stop: number) => void).call(it, end, end);
  return true;
}

/**
 * 聚焦输入框，网页端不让浏览器顺带把它滚进视野（栏头种子按钮翻回「想法」段的框：看板自己滚，连段头一起露出来）；手机原生端照常聚焦。
 */
export function focusStill(node: unknown): void {
  const it = node as { focus?: (options?: { preventScroll: boolean }) => void } | null;
  it?.focus?.call(it, { preventScroll: true });
}

/** 挂得上、卸得掉点击监听的东西（网页端是 document）。 */
export interface ClickTarget {
  addEventListener(type: string, listener: (event: ClickLike) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: ClickLike) => void, capture: boolean): void;
}

interface ClickLike {
  stopPropagation?(): void;
  preventDefault?(): void;
}

/** 拖完松手后多久（毫秒）里来的那一下点击不认。 */
export const SWALLOW_MS = 300;

/** 排一个 ms 后跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Later = (fn: () => void, ms: number) => () => void;

const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/**
 * 鼠标直接拖完松手（client/drag.tsx useMouseDrag）：浏览器跟着派一下点击，Pressable 照它算点了这一行（切项目）。拖完的那一刻起
 * SWALLOW_MS 里来的头一下点击在整页的捕获阶段拦掉，过时或拦过一下就卸掉。手机原生端没有网页的点击，什么都不挂。
 */
export function createClickSwallow(target: ClickTarget | undefined, later: Later = realLater) {
  let undo: (() => void) | null = null;
  return function swallow(): void {
    if (!target) return;
    undo?.();
    let cancel = () => undefined as void;
    const listener = (event: ClickLike) => {
      event.stopPropagation?.();
      event.preventDefault?.();
      off();
    };
    const off = () => {
      cancel();
      target.removeEventListener("click", listener, true);
      if (undo === off) undo = null;
    };
    target.addEventListener("click", listener, true);
    cancel = later(off, SWALLOW_MS);
    undo = off;
  };
}

let swallowing: (() => void) | null = null;

/** 整页一份：拖完松手调一下，接下来那一下浏览器点击不认。 */
export function swallowClick(): void {
  swallowing ??= createClickSwallow((globalThis as { document?: ClickTarget }).document);
  swallowing();
}

/**
 * 网页端一块此刻在父块里沿排序方向的起点和长（竖排 offsetTop、offsetHeight，横排 offsetLeft、offsetWidth，不算 transform 的位移）：
 * 拖动排序按下时量各行（client/drag.tsx）。网页端的 onLayout 只在尺寸变了才报，换过先后、行没变大小时记的还是旧位置，
 * 下一次拖就算错落点。手机原生端给 null（照 onLayout）。
 */
export function offsetBox(node: unknown, axis: "x" | "y" = "y"): { y: number; h: number } | null {
  const it = node as { offsetTop?: unknown; offsetHeight?: unknown; offsetLeft?: unknown; offsetWidth?: unknown } | null;
  const at = axis === "x" ? it?.offsetLeft : it?.offsetTop;
  const size = axis === "x" ? it?.offsetWidth : it?.offsetHeight;
  return typeof at === "number" && typeof size === "number" ? { y: at, h: size } : null;
}

// ---------- 附件预览（client/attachment-preview.tsx、attachments-store.ts）：blob: 地址的建和收、下载、交互小样的沙盒帧 ----------

interface BlobHost {
  Blob?: new (parts: Uint8Array[], options: { type: string }) => object;
  URL?: { createObjectURL?(blob: object): string; revokeObjectURL?(url: string): void };
}

/** 字节变成 blob: 地址（图、PDF、下载用）；原生端造不出（没有 Blob 或 createObjectURL 抛错）给 null。 */
export function blobUrl(bytes: Uint8Array, mime: string): string | null {
  const host = globalThis as unknown as BlobHost;
  try {
    return host.Blob && host.URL?.createObjectURL ? host.URL.createObjectURL(new host.Blob([bytes], { type: mime })) : null;
  } catch {
    return null;
  }
}

/** 收回 blob: 地址（缓存丢掉它的时候）。 */
export function revokeUrl(url: string): void {
  if (url.startsWith("blob:")) (globalThis as unknown as BlobHost).URL?.revokeObjectURL?.(url);
}

interface LinkNode {
  href: string;
  download: string;
  rel: string;
  click(): void;
  remove(): void;
}

/** 下载：a[download] 加 blob: 地址。没有 document 的（原生端）回 false。 */
export function download(url: string, name: string): boolean {
  const doc = (globalThis as { document?: { createElement(tag: "a"): LinkNode; body: { appendChild(node: LinkNode): void } } }).document;
  if (!doc) return false;
  const link = doc.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  doc.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}

/** 交互小样的帧只给这一样：脚本能跑，不加 allow-same-origin（源是 null，读不到宿主的存储）。 */
export const FRAME_SANDBOX = "allow-scripts";

/**
 * 交互小样的沙盒帧：内容是服务端开头注入了内容安全策略的 HTML（server/attachments.ts FRAME_HEAD），两样缺一不可。
 * 只在网页端调（原生端没有 iframe，调到会崩）。paper 是小样没写底色时的纸色。
 */
export function sandboxFrame(html: string, title: string, paper: string): ReactElement {
  return createElement("iframe", {
    sandbox: FRAME_SANDBOX,
    srcDoc: html,
    title,
    referrerPolicy: "no-referrer",
    style: { flex: 1, border: "none", width: "100%", height: "100%", backgroundColor: paper },
  });
}

interface ImageNode {
  naturalWidth: number;
  naturalHeight: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  src: string;
}

/** 量不出宽高的图（没写宽高的 SVG）照浏览器的默认 300×150。 */
const DEFAULT_SIZE = { width: 300, height: 150 };

/**
 * 网页端按地址量图的原始宽高（new Image() 读 naturalWidth、naturalHeight，为 0 照 300×150）：onLoad 回调时事件的 target 已清空，
 * 读不到（探路 12-16）。原生端没有 Image 构造（用 react-native 的 Image.getSize），给 null。
 */
export function measureImage(url: string): Promise<{ width: number; height: number }> | null {
  const Ctor = (globalThis as { Image?: new () => ImageNode }).Image;
  if (typeof Ctor !== "function" || !(globalThis as { document?: unknown }).document) return null;
  return new Promise((resolve, reject) => {
    const node = new Ctor();
    node.onload = () =>
      resolve(node.naturalWidth > 0 && node.naturalHeight > 0 ? { width: node.naturalWidth, height: node.naturalHeight } : DEFAULT_SIZE);
    node.onerror = () => reject(new Error("image failed to load"));
    node.src = url;
  });
}

// ---------- 提问卡看图浮窗（client/attachment-lightbox.tsx） ----------

interface WindowEvent {
  key?: string;
  repeat?: boolean;
  stopImmediatePropagation?(): void;
  preventDefault?(): void;
}

interface EventWindow {
  addEventListener(type: string, listener: (event: WindowEvent) => void, capture: boolean): void;
  removeEventListener(type: string, listener: (event: WindowEvent) => void, capture: boolean): void;
}

const eventWindow = () => {
  const host = globalThis as unknown as Partial<EventWindow> & { document?: unknown };
  return host.document && typeof host.addEventListener === "function" ? (host as EventWindow) : null;
};

function listen(type: string, listener: (event: WindowEvent) => void): () => void {
  const host = eventWindow();
  host?.addEventListener(type, listener, true);
  return () => host?.removeEventListener(type, listener, true);
}

/**
 * 吞掉这一下 Esc 的松开和长按重复（window 捕获阶段）：宽弹窗（RN Modal）在 Esc 松开时关，按下时关掉的浮窗不能把它也带走。
 * 吞完松开、或遇到别的按键、按下即撤；自己挂自己撤，关浮窗的组件卸掉了也照样吞得到。
 */
function swallowEscapeUp(): void {
  const offs: Array<() => void> = [];
  const off = () => offs.splice(0).forEach((fn) => fn());
  offs.push(
    listen("keydown", (event) => {
      if (event.key === "Escape" && event.repeat) event.stopImmediatePropagation?.();
      else off();
    }),
    listen("keyup", (event) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation?.();
      off();
    }),
    listen("pointerdown", off),
  );
}

/** 自绘看图浮窗开着时按 Esc 跑 fn（关自己），这一下不再往下传、松开也吞掉。返回撤掉的函数；手机原生端什么都不挂。 */
export function onEscape(fn: () => void): () => void {
  return listen("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopImmediatePropagation?.();
    event.preventDefault?.();
    if (event.repeat) return;
    swallowEscapeUp();
    fn();
  });
}

/** 看图浮窗开着时按左右方向键跑 step（-1 上一张、1 下一张），这一下不再往下传。返回撤掉的函数；手机原生端什么都不挂。 */
export function onArrows(step: (delta: -1 | 1) => void): () => void {
  return listen("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.stopImmediatePropagation?.();
    event.preventDefault?.();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });
}

/** 看图浮窗的手势报给谁。位置 at 是离画面中心多远；量到的画面宽高一起给。 */
export interface ViewerGestures {
  zoom(factor: number, at: { x: number; y: number }, stage: { width: number; height: number }): void;
  pan(dx: number, dy: number, stage: { width: number; height: number }): void;
  /** 只用过一根手指（不是鼠标）的一下松开了，总共划了多远。 */
  swipe(dx: number, dy: number): void;
  reset(): void;
}

interface GestureEvent {
  pointerId: number;
  pointerType?: string;
  button?: number;
  clientX: number;
  clientY: number;
  deltaY: number;
  deltaMode?: number;
  ctrlKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface GestureNode {
  style?: { setProperty?(name: string, value: string): void };
  addEventListener(type: string, listener: (event: GestureEvent) => void, options?: { capture?: boolean; passive?: boolean }): void;
  removeEventListener(type: string, listener: (event: GestureEvent) => void, options?: { capture?: boolean }): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
}

/** 按住动过这么远就算拖，松手那一下点击吞掉（不然拖完就把浮窗关了）。 */
const DRAG_SLOP = 4;

/**
 * 网页端看图浮窗的手势，挂在整层 root 上、按 stage（放图的那块）量位置：滚轮（触控板捏合是带 Ctrl 的滚轮）和双指缩放、按住拖、
 * 单指划、双击复位。按下鼠标不挪焦点：浮窗画在宽弹窗外面，焦点一过来，宽弹窗的焦点陷阱就抢回去、顺带把它滚走。
 * 返回撤掉的函数；不是网页节点（手机原生端）什么都不挂。
 */
export function viewerGestures(root: unknown, stage: unknown, to: ViewerGestures): () => void {
  const node = root as Partial<GestureNode> | null;
  const box = stage as Partial<GestureNode> | null;
  if (typeof node?.addEventListener !== "function" || typeof box?.getBoundingClientRect !== "function") return () => undefined;
  const host = node as GestureNode;
  const rect = () => (box as GestureNode).getBoundingClientRect();
  const down = new Map<number, { x: number; y: number }>();
  let from = { x: 0, y: 0 };
  let moved = false;
  let pinched = false;
  const zoomAt = (factor: number, x: number, y: number) => {
    const at = rect();
    to.zoom(factor, { x: x - at.left - at.width / 2, y: y - at.top - at.height / 2 }, at);
  };
  const press = (event: GestureEvent) => {
    if (event.button) return;
    const point = { x: event.clientX, y: event.clientY };
    if (!down.size) {
      from = point;
      moved = pinched = false;
    } else pinched = true;
    down.set(event.pointerId, point);
  };
  const move = (event: GestureEvent) => {
    const last = down.get(event.pointerId);
    if (!last) return;
    const point = { x: event.clientX, y: event.clientY };
    const other = [...down].find(([id]) => id !== event.pointerId)?.[1];
    down.set(event.pointerId, point);
    if (Math.hypot(point.x - from.x, point.y - from.y) > DRAG_SLOP) moved = true;
    if (other) {
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      if (before > 0) zoomAt(Math.hypot(point.x - other.x, point.y - other.y) / before, (point.x + other.x) / 2, (point.y + other.y) / 2);
    } else if (moved) to.pan(point.x - last.x, point.y - last.y, rect());
  };
  const release = (event: GestureEvent) => {
    if (!down.delete(event.pointerId)) return;
    if (!down.size && !pinched && event.pointerType !== "mouse") to.swipe(event.clientX - from.x, event.clientY - from.y);
  };
  const cancel = (event: GestureEvent) => void down.delete(event.pointerId);
  const wheel = (event: GestureEvent) => {
    event.preventDefault();
    // 按行报的（deltaMode 1）折成像素；捏合的数小得多，系数大一档
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoomAt(Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), event.clientX, event.clientY);
  };
  const click = (event: GestureEvent) => {
    if (!moved) return;
    moved = false;
    event.stopPropagation();
    event.preventDefault();
  };
  const hold = (event: GestureEvent) => event.preventDefault();
  const double = () => to.reset();
  const offs = ([
    ["pointerdown", press], ["pointermove", move], ["pointerup", release], ["pointercancel", cancel], ["pointerleave", cancel],
    ["wheel", wheel], ["click", click], ["mousedown", hold], ["dblclick", double],
  ] as const).map(([type, listener]) => {
    const options = { capture: true, passive: false };
    host.addEventListener(type, listener, options);
    return () => host.removeEventListener(type, listener, options);
  });
  // 手指的划和捏交给上面这些，浏览器别拿去滚页面、缩放页面
  host.style?.setProperty?.("touch-action", "none");
  return () => offs.forEach((off) => off());
}

// ---------- 页面最上层的浮层 ----------

interface LayerNode {
  style: Record<string, string>;
}

interface LayerDocument {
  createElement(tag: string): LayerNode;
  body?: { appendChild(node: LayerNode): void } | null;
}

let layer: LayerNode | null = null;

/**
 * 挂在 body 下的浮层节点（整页一个，头一次要时建）：侧栏有两层带 overflow: hidden 和 transform 的容器，在侧栏里画的弹层
 * （连 position: fixed 也）会被裁掉，所以悬浮菜单画到这里（探路 12-08）。节点在视窗左上角、0×0，菜单在里面按窗口坐标绝对定位；
 * z-index 2 压过宿主自己的浮层根（#overlay-root 是 1）。手机原生端没有 document，给 null（调用方改用宿主的弹层）。
 */
export function floatLayer(): unknown {
  if (layer) return layer;
  const doc = (globalThis as { document?: LayerDocument }).document;
  if (!doc?.body || typeof doc.createElement !== "function") return null;
  const node = doc.createElement("div");
  Object.assign(node.style, { position: "fixed", left: "0", top: "0", width: "0", height: "0", zIndex: "2" });
  doc.body.appendChild(node);
  layer = node;
  return layer;
}

/**
 * 把 children 渲染进 node（floatLayer 给的）的 portal：插件运行时不放行 react-dom，拿不到 createPortal，照 React 内部的 portal
 * 元素形状手工拼（宿主 0.19.3、0.20.2 都是 React 19.2.3）。这是 React 的内部约定，宿主把 React 升大版本后要重核这里。
 */
export function portal(children: ReactNode, node: unknown): ReactElement {
  return { $$typeof: Symbol.for("react.portal"), key: null, children, containerInfo: node, implementation: null } as unknown as ReactElement;
}

/**
 * 桌面应用的窗口拖动区（顶上约 72 高）里，点在 node 上算点、不算拖窗口：自绘看图浮窗画在 topLayer 里，宿主给不到它
 * 不可拖拽（实测 12-16：宽弹窗的遮罩是 no-drag，自绘浮窗整层是 none，关闭按钮上半截压在拖动区上）。不是网页节点的什么都不做。
 */
export function noDrag(node: unknown): void {
  const style = (node as { style?: { setProperty?(name: string, value: string): void } } | null)?.style;
  style?.setProperty?.("-webkit-app-region", "no-drag");
}

let viewerLayer: LayerNode | null = null;

/**
 * 自绘看图浮窗画进的层（整页一个，头一次要时建）：floatLayer() 的层级是 2，被宽弹窗（9999）压住，这里另开 10000 的（探路 12-16）。
 * 手机原生端给 null。
 */
export function topLayer(): unknown {
  if (viewerLayer) return viewerLayer;
  const doc = (globalThis as { document?: LayerDocument }).document;
  if (!doc?.body || typeof doc.createElement !== "function") return null;
  const node = doc.createElement("div");
  Object.assign(node.style, { position: "fixed", left: "0", top: "0", width: "0", height: "0", zIndex: "10000" });
  doc.body.appendChild(node);
  viewerLayer = node;
  return viewerLayer;
}

// ---------- 跟 Paseo 原生运行环同相的转圈 ----------

/** Paseo 原生运行环（StatusRing）的节拍：900ms 一圈，按 30 帧量化成 27 步（宿主 0.19.3 运行包实查）。 */
export const SPIN_PERIOD_MS = 900;
export const SPIN_STEPS = 27;

interface SpinAnimation {
  startTime: number | null;
  cancel(): void;
}

/** 「减弱动态效果」的媒体查询（matchMedia 给的那个）。 */
export interface MotionQuery {
  matches: boolean;
  addEventListener?(type: "change", listener: () => void): void;
  removeEventListener?(type: "change", listener: () => void): void;
}

function reduceMotionQuery(): MotionQuery | null {
  const match = (globalThis as { matchMedia?: (query: string) => MotionQuery }).matchMedia;
  return typeof match === "function" ? match.call(globalThis, "(prefers-reduced-motion: reduce)") : null;
}

/**
 * 网页端让 node 跟 Paseo 原生侧栏运行环同频同相地转：关键帧、节拍照宿主的，动画起点钉在 document.timeline 零点（startTime = 0），
 * 谁先谁后挂上都落在同一相位。系统开了「减弱动态效果」不转（停在 0 度），关了再转。返回卸载时调的清理；
 * node 不能 animate（手机原生端）给 null，调用方走自己的共享时钟（client/spin.ts）。
 */
export function attachSharedSpin(node: unknown, motion: MotionQuery | null = reduceMotionQuery()): (() => void) | null {
  const el = node as { animate?: (keyframes: object[], options: object) => SpinAnimation } | null;
  if (typeof el?.animate !== "function") return null;
  const animate = el.animate.bind(el);
  let anim: SpinAnimation | null = null;
  const sync = () => {
    if (motion?.matches) {
      anim?.cancel();
      anim = null;
    } else if (!anim) {
      anim = animate([{ transform: "rotate(0deg)", easing: `steps(${SPIN_STEPS})` }, { transform: "rotate(360deg)" }], {
        duration: SPIN_PERIOD_MS,
        iterations: Number.POSITIVE_INFINITY,
      });
      anim.startTime = 0;
    }
  };
  sync();
  motion?.addEventListener?.("change", sync);
  return () => {
    motion?.removeEventListener?.("change", sync);
    anim?.cancel();
    anim = null;
  };
}
