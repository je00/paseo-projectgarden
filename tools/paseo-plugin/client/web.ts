// 只有网页端才有的东西放这里（scripts/check 的跨平台检查只放过这个文件）：用之前先看有没有，手机原生端一律当没有。
// 现在有：地址路径，这一下按完了没有，最近一下是鼠标还是手指，按在了某几块外面，整页按「/」，焦点在某个框上时先接 Esc，多行输入框里的字要多高、光标挪到末尾、聚焦不滚，
// 附件预览的 blob: 地址、下载、沙盒帧、图的原始宽高，挂在页面最上层的浮层（侧栏进行中悬浮菜单），跟 Paseo 原生运行环同相的转圈。
import { createElement, type ReactElement, type ReactNode } from "react";

/** 网页端此刻的地址路径（「记想法」从里面认所在的工作区）；手机原生端没有地址，给 null。 */
export function currentPath(): string | null {
  const place = (globalThis as { location?: { pathname?: unknown } }).location;
  return typeof place?.pathname === "string" ? place.pathname : null;
}

/** 挂得上按下、松开监听的东西（网页端是 document）。 */
export interface PressTarget {
  addEventListener(type: string, listener: () => void, capture: boolean): void;
}

/** 排一个下一轮跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Soon = (fn: () => void) => () => void;

const realSoon: Soon = (fn) => {
  const timer = setTimeout(fn, 0);
  return () => clearTimeout(timer);
};

/**
 * 失焦以后要做的，等让它失焦的这一下按完、点到的按钮先办完再做（想法原地改：失焦算保存，按在「取消」上的那一下却不能存，
 * client/ideas.tsx IdeaEdit）。鼠标按下就失焦，要等松开；手指是松开以后才失焦、紧接着派点击，所以没按着也排到下一轮。
 * 手机原生端没有网页的按下松开，一律排到下一轮。
 */
export function createPressWatch(target: PressTarget | undefined, soon: Soon = realSoon) {
  let down = false;
  let waiting: (() => void)[] = [];
  const release = () => {
    down = false;
    const run = waiting;
    waiting = [];
    for (const fn of run) soon(fn);
  };
  target?.addEventListener("pointerdown", () => (down = true), true);
  target?.addEventListener("pointerup", release, true);
  target?.addEventListener("pointercancel", release, true);
  return {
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
  stopPropagation?(): void;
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

/**
 * 网页端焦点在 node 上时按 Esc 先跑 fn，这一下不再往下传：在窗口的捕获阶段接，赶在宿主的气泡、弹框拿 Esc 去关自己之前
 * （「想法」面板里原地改按 Esc 只取消这次修改、面板不关）。输入法选字时的 Esc 不算。返回卸掉的函数；手机原生端什么都不挂。
 */
export function onEscapeIn(
  node: unknown,
  fn: () => void,
  target = (globalThis as { window?: KeyTarget }).window,
  doc = (globalThis as { document?: KeyTarget }).document,
): () => void {
  if (!target || !doc) return () => undefined;
  const listener = (event: KeyLike) => {
    if (event.key !== "Escape" || event.isComposing || !node || doc.activeElement !== node) return;
    event.stopPropagation?.();
    fn();
  };
  target.addEventListener("keydown", listener, true);
  return () => target.removeEventListener("keydown", listener, true);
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

/** 图加载完的宽高：先看 onLoad 带的 nativeEvent.source（原生端），网页端没带就从图片节点读 naturalWidth、naturalHeight。 */
export function loadedSize(event: unknown): { width: number; height: number } | null {
  const e = event as { nativeEvent?: { source?: { width?: unknown; height?: unknown }; target?: unknown }; target?: unknown } | null;
  const source = e?.nativeEvent?.source;
  if (typeof source?.width === "number" && typeof source.height === "number" && source.width > 0 && source.height > 0) {
    return { width: source.width, height: source.height };
  }
  for (const node of [e?.nativeEvent?.target, e?.target] as Array<{ naturalWidth?: unknown; naturalHeight?: unknown } | undefined>) {
    if (typeof node?.naturalWidth === "number" && typeof node.naturalHeight === "number" && node.naturalWidth > 0 && node.naturalHeight > 0) {
      return { width: node.naturalWidth, height: node.naturalHeight };
    }
  }
  return null;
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
