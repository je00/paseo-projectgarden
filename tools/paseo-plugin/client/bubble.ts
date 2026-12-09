// 悬浮气泡、名片放在哪：坐标都相对「项目」页的根节点（锚点、图标的 measureInWindow 减根节点的）。
// 悬浮气泡（项目进度细账、条的一段、需求行的灰字）贴在锚点下方，下面放不下翻到上方；左右夹在根节点里。左侧图标条的名片放在图标右边，上下夹在根节点里；
// 顶栏图标条的名片放在图标下方，左右夹在根节点里。
// 项目栏头种子按钮弹的记想法小框贴在栏头那一行下面，右端对齐「规划」右端、往左展开，不出项目栏。
// 侧栏「项目」行尾进行中图标的悬浮菜单贴在「项目」行下面，左右对齐行选中卡片；侧栏窄时保持最小宽、左缘对齐、右边探出，不出视窗。
// 不引 react、react-native，离线测试直接引（tests/bubble.test.mts）。

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** 气泡离格子、离根节点边缘的空隙。 */
export const BUBBLE_GAP = 6;
export const EDGE = 8;

/** 格子的气泡：水平居中对着格子，贴在下方；下面放不下且上面放得下就翻到上方，两边都放不下贴着下边缘往上挪。 */
export function placeBubble(anchor: Rect, bubble: Size, root: Size): { left: number; top: number; above: boolean } {
  const centered = anchor.x + anchor.width / 2 - bubble.width / 2;
  const left = clamp(centered, EDGE, root.width - bubble.width - EDGE);
  const below = anchor.y + anchor.height + BUBBLE_GAP;
  if (below + bubble.height <= root.height - EDGE) return { left, top: below, above: false };
  const up = anchor.y - BUBBLE_GAP - bubble.height;
  if (up >= EDGE) return { left, top: up, above: true };
  return { left, top: Math.max(EDGE, root.height - EDGE - bubble.height), above: false };
}

/** 图标条的名片：放在图标右边，顶边对齐图标；下面放不下往上挪，左右放不下贴右边缘。 */
export function placeCard(anchor: Rect, card: Size, root: Size): { left: number; top: number } {
  const left = clamp(anchor.x + anchor.width + BUBBLE_GAP, EDGE, root.width - card.width - EDGE);
  const top = clamp(anchor.y, EDGE, root.height - card.height - EDGE);
  return { left, top };
}

/** 顶栏图标条的名片：水平居中对着图标，贴在图标下方 BUBBLE_GAP 处；左右放不下贴着根节点边缘。 */
export function placeCardBelow(anchor: Rect, card: Size, root: Size): { left: number; top: number } {
  const left = clamp(anchor.x + anchor.width / 2 - card.width / 2, EDGE, root.width - card.width - EDGE);
  return { left, top: anchor.y + anchor.height + BUBBLE_GAP };
}

/**
 * 栏头种子按钮弹的记想法小框（client/ideas.tsx）：anchor 是种子按钮加「规划」那一块，小框贴在它下面，右端对齐它的右端（「规划」右端）往左展开，
 * 最宽 want；左端不出项目栏（column 左边往里 pad，跟栏头的字齐），也不出根节点左边缘（项目栏横着滚走了一截）；栏比小框窄就收窄到这么宽。
 */
export function placeIdeaPop(anchor: Rect, column: Rect, want: number, pad: number): { left: number; top: number; width: number } {
  const right = anchor.x + anchor.width;
  const width = Math.max(0, Math.min(want, right - Math.max(column.x + pad, EDGE)));
  return { left: right - width, top: anchor.y + anchor.height + BUBBLE_GAP, width };
}

/** 侧栏进行中悬浮菜单：最小宽、最高、离「项目」行底边的空隙。 */
export const RUNS_MENU_MIN_W = 300;
export const RUNS_MENU_MAX_H = 360;
export const RUNS_MENU_GAP = 2;

/**
 * 侧栏「项目」行尾进行中图标的悬浮菜单（client/sidebar-runs.tsx）：anchor 是整个「项目」行（含宿主行外层左右各 EDGE 的内边距），
 * 行选中卡片横跨 [x + EDGE, x + width - EDGE]。菜单宽取卡片净宽、不设上限，至少 RUNS_MENU_MIN_W，至多视窗可用宽；
 * 左缘对齐卡片左缘，右边放不下往左夹，夹在视窗左右各 EDGE 里。贴在行下 RUNS_MENU_GAP，最高 RUNS_MENU_MAX_H，不出视窗底，再矮也留 120。
 */
export function placeRunsMenu(anchor: Rect, viewport: Size): { left: number; top: number; width: number; maxHeight: number } {
  const width = Math.min(Math.max(RUNS_MENU_MIN_W, anchor.width - 2 * EDGE), Math.max(0, viewport.width - 2 * EDGE));
  const left = clamp(anchor.x + EDGE, EDGE, viewport.width - EDGE - width);
  const top = anchor.y + anchor.height + RUNS_MENU_GAP;
  return { left, top, width, maxHeight: Math.max(120, Math.min(RUNS_MENU_MAX_H, viewport.height - top - EDGE)) };
}

/** 夹在 [min, max]；max 比 min 小（放不下）时取 min。 */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
