// 拖动排序（client/drag.tsx）不碰界面的那部分：被拖的行挪到哪、落在第几位、别的行各让多少，拖到可见区边上列表滚多快。
// 竖排（左栏、左侧图标条、手机总览）和横排（顶栏图标条）同一套算法：下面的「上、下、高」在横排里读作「左、右、宽」。
// 不引 react、react-native，离线测试直接引（tests/drag.test.mts）。

/** 沿哪个方向排：y 竖排（上下拖），x 横排（左右拖）。 */
export type Axis = "x" | "y";

/** 一行在列表里沿排序方向的位置：起点（竖排是上边，横排是左边，相对列表）和长（高或宽），照各行 onLayout 记。 */
export interface RowBox {
  y: number;
  h: number;
}

/** 鼠标按住沿排序方向动了多远（像素）拎起来：手抖一下的点按不算拖（把手、整行直接拖一样）。 */
export const MOUSE_SLOP = 3;

/**
 * 整行直接拖（桌面左栏、两种图标条，client/drag.tsx useMouseDrag）这一下要不要从行上的点按手里接过来：只认鼠标（手指照常滚列表、点行），
 * 两行以上才能排，沿排序方向动过 MOUSE_SLOP 才算拖（delta 是竖排的 dy、横排的 dx）；没过的松手还是点了这一行。
 */
export function mouseGrabs({ kind, count, delta }: { kind: "mouse" | "touch"; count: number; delta: number }): boolean {
  return kind === "mouse" && count >= 2 && Math.abs(delta) > MOUSE_SLOP;
}

/** 拖到可见区两头（上下边或左右边）这么近（像素）时列表自己滚。 */
export const EDGE = 48;
/** 自动滚每一下最多滚多少像素（16 毫秒一下）。 */
export const MAX_SPEED = 7;

/**
 * 被拖的第 from 行此刻往下挪了 offset（往上是负的）：先夹在列表里（上到第一行的顶、下到最后一行的底），再看越过了谁：往上拖看
 * 它的上边、往下拖看它的下边，到了谁的中点（相等也算）谁就往反方向让出被拖那行的高。不拿中心比：高的行夹到顶时中心够不着
 * 矮的第一行的中点，到不了第一位。返回夹过的位移、落在第几位、每行让多少（被拖的那行是 0）。还没量到位置的行不让、不算越过。
 */
export function dropAt(
  rows: readonly (RowBox | null | undefined)[],
  from: number,
  offset: number,
): { offset: number; to: number; shifts: number[] } {
  const shifts = rows.map(() => 0);
  const mine = rows[from];
  if (!mine) return { offset: 0, to: from, shifts };
  const first = rows[0];
  const last = rows[rows.length - 1];
  let moved = offset;
  if (first) moved = Math.max(first.y - mine.y, moved);
  if (last) moved = Math.min(last.y + last.h - (mine.y + mine.h), moved);
  const top = mine.y + moved;
  const bottom = top + mine.h;
  let to = from;
  rows.forEach((row, index) => {
    if (!row || index === from) return;
    const mid = row.y + row.h / 2;
    if (index < from && moved < 0 && top <= mid) {
      shifts[index] = mine.h;
      to -= 1;
    } else if (index > from && moved > 0 && bottom >= mid) {
      shifts[index] = -mine.h;
      to += 1;
    }
  });
  return { offset: moved, to, shifts };
}

/** 把 id 从原位拿出来插到第 to 位，返回新的整份先后（不改原数组）。 */
export function placed(ids: readonly string[], id: string, to: number): string[] {
  const next = ids.filter((other) => other !== id);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
  return next;
}

/**
 * 自动滚这一下滚多少：指针（窗口坐标，沿排序方向）离可见区上边或下边不到 EDGE 时滚，越近越快，最多 MAX_SPEED；往上（往左）是负的。
 * 被拖的行已经落在第一位还往上、落在最后一位还往下的不滚（到头了）。
 */
export function edgeSpeed({
  pointer,
  top,
  height,
  to,
  count,
}: {
  pointer: number;
  top: number;
  height: number;
  /** 被拖的行此刻落在第几位、一共几行。 */
  to: number;
  count: number;
}): number {
  if (height <= 2 * EDGE) return 0;
  const upper = top + EDGE;
  const lower = top + height - EDGE;
  const over = pointer < upper ? pointer - upper : pointer > lower ? pointer - lower : 0;
  if ((over < 0 && to <= 0) || (over > 0 && to >= count - 1)) return 0;
  return Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (over / EDGE) * MAX_SPEED));
}
