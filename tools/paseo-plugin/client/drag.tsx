// 拖动排序（想法选择模式里每行右上角的把手，client/ideas.tsx）：react-native 自带的 PanResponder 接手势、Animated 画位移，网页、
// 安卓、iOS 同一套，不加依赖（插件客户端引不到手势库）。被拖的行跟着指针走（垫底色和影子），别的行滑开让位；松手交整份新先后，
// 位移等新先后画出来时一起收回，不闪。落点怎么算、拖到边上滚多快在 client/drag-sort.ts。
// 鼠标按住一动（超过 MOUSE_SLOP）就拎起来；手指要按住 LONG_PRESS_MS 才拎，之前动了超过 SLOP 就当是要滚列表、这一下作废。
// 没拎起来就松手（鼠标没动、手指没按够久也没动）算点了一下（DragHandle onTap）。
// 桌面左栏、两种图标条不要把手，整行直接拖（useMouseDrag）：只认鼠标，动过 MOUSE_SLOP 才从行上的点按手里接过来，没动的照常是点这一行；
// 顶栏图标条横着排（axis x）：量位置、位移、指针、自动滚都换成左右，算法照旧（client/drag-sort.ts）；
// 拖完松手浏览器跟着派的那一下点击拦掉（client/web.ts swallowClick），免得拖完又切了项目。手指一按下就锁住列表滚动
// （等拎起来再锁的话安卓上手指一动滚动就先抢走了），作废、松手再放开；鼠标不锁（网页端锁滚动是改成不能滚，常显的滚动条一收宽度会抖）。
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, type LayoutChangeEvent, PanResponder, Platform, View } from "react-native";
import { type Axis, dropAt, edgeSpeed, MOUSE_SLOP, mouseGrabs, placed, type RowBox } from "./drag-sort";
import { useScroll } from "./memory";
import { offsetBox, pointerKind, swallowClick } from "./web";

/** 手指按住多久拎起来（毫秒）。 */
const LONG_PRESS_MS = 250;
/** 手指还没拎起来时动了多远（像素）算要滚列表。 */
const SLOP = 8;
/** 别的行让位滑多久（毫秒）。 */
const SHIFT_MS = 140;
/** 拎起来以后多久看一次要不要自动滚（毫秒）。 */
const TICK_MS = 16;

/** 计时器（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type Timeout = ReturnType<SetTimeout>;
type Interval = ReturnType<SetInterval>;
type SetTimeout = typeof setTimeout;
type SetInterval = typeof setInterval;

interface Dragging {
  id: string;
  from: number;
  to: number;
  touch: boolean;
  armed: boolean;
  dead: boolean;
  /** 手势从按下起沿排序方向挪了多少（往下、往右是正的）、指针此刻在窗口里沿排序方向的坐标。 */
  dy: number;
  pointer: number;
  /** 按下时列表滚到哪：位移 = dy +（此刻滚到哪 − 它），列表自己滚了行也跟着指针。 */
  start: number;
  timer: Timeout | null;
  ticker: Interval | null;
  /** 可见区在窗口里沿排序方向的起点和长（拎起来时量）。 */
  top: number;
  height: number;
}

/** 一个把手收到的手势：按下、移动、松手（commit 是 false 时作废；回 true 是没拎起来就松手，算点了一下）。 */
interface DragInput {
  begin(pointer: number): void;
  move(dy: number, pointer: number): void;
  end(commit: boolean): boolean;
}

export interface DragSort {
  /** 正在拖的那一条。 */
  active: string | null;
  onRowLayout(id: string): (event: LayoutChangeEvent) => void;
  /** 记下一行的节点：按下时网页端照它重量各行位置。 */
  rowRef(id: string): (node: unknown) => void;
  rowStyle(id: string): object;
  input(id: string): DragInput;
  /** 拎起来了：这时候不让滚动、别的手势抢走。 */
  holding(): boolean;
  /** 一共几条（不到两条不拖）。 */
  count: number;
  /** 沿哪个方向排：竖排 y，顶栏图标条横排 x。 */
  axis: Axis;
}

/**
 * ids：能排的几条此刻的先后（正在立项的也在里面，它们没把手、照常让位）；onDrop：松手后交整份新先后（先后变了才交）；
 * onStart：拎起来的那一刻（图标条收起悬停名片）；axis：沿哪个方向排（默认竖排，顶栏图标条给 x）。
 */
export function useDragSort(ids: readonly string[], onDrop: (next: string[]) => void, onStart?: () => void, axis: Axis = "y"): DragSort {
  const scroll = useScroll();
  const boxes = useRef(new Map<string, RowBox>()).current;
  const nodes = useRef(new Map<string, unknown>()).current;
  const shifts = useRef(new Map<string, Animated.Value>()).current;
  const targets = useRef(new Map<string, number>()).current;
  const follow = useRef(new Animated.Value(0)).current;
  const drag = useRef(null as Dragging | null);
  const [active, setActive] = useState(null as string | null);
  const order = useRef(ids);
  order.current = ids;
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const started = useRef(onStart);
  started.current = onStart;
  const key = ids.join("\n");

  const shiftOf = (id: string) => {
    let value = shifts.get(id);
    if (!value) {
      value = new Animated.Value(0);
      shifts.set(id, value);
    }
    return value;
  };

  const reset = () => {
    follow.setValue(0);
    for (const [id, value] of shifts) {
      value.stopAnimation();
      value.setValue(0);
      targets.set(id, 0);
    }
  };

  // 先后换了（松手交上去、数据回来）：画出来之前把位移全收回，新先后和收回同一次画出来
  useLayoutEffect(reset, [key]);
  useEffect(
    () => () => {
      const now = drag.current;
      if (now?.timer) clearTimeout(now.timer);
      if (now?.ticker) clearInterval(now.ticker);
      if (now?.touch) scroll?.lock(false);
    },
    [scroll],
  );

  const place = () => {
    const now = drag.current;
    if (!now?.armed) return;
    const list = order.current;
    const scrolled = (scroll?.offset() ?? 0) - now.start;
    const at = dropAt(
      list.map((id) => boxes.get(id)),
      now.from,
      now.dy + scrolled,
    );
    follow.setValue(at.offset);
    list.forEach((id, index) => {
      const want = at.shifts[index] ?? 0;
      if ((targets.get(id) ?? 0) === want) return;
      targets.set(id, want);
      Animated.timing(shiftOf(id), { toValue: want, duration: SHIFT_MS, useNativeDriver: false }).start();
    });
    now.to = at.to;
  };

  const tick = () => {
    const now = drag.current;
    if (!now?.armed || !scroll) return;
    const speed = edgeSpeed({ pointer: now.pointer, top: now.top, height: now.height, to: now.to, count: order.current.length });
    if (speed) scroll.scrollBy(speed);
    place();
  };

  const arm = () => {
    const now = drag.current;
    if (!now || now.dead) return;
    now.armed = true;
    now.timer = null;
    setActive(now.id);
    started.current?.();
    scroll?.frame((top, height) => {
      now.top = top;
      now.height = height;
    });
    now.ticker = setInterval(tick, TICK_MS);
    place();
  };

  const finish = (commit: boolean): boolean => {
    const now = drag.current;
    if (!now) return false;
    drag.current = null;
    if (now.timer) clearTimeout(now.timer);
    if (now.ticker) clearInterval(now.ticker);
    if (now.touch) scroll?.lock(false);
    setActive(null);
    // 先后变了：位移在上面的 useLayoutEffect 里收；没变、作废的当场收
    if (commit && now.armed && now.to !== now.from) drop.current(placed(order.current, now.id, now.to));
    else reset();
    return commit && !now.armed && !now.dead;
  };

  const input = (id: string): DragInput => ({
    begin(pointer) {
      if (drag.current) finish(false);
      const from = order.current.indexOf(id);
      if (from < 0) return;
      // 网页端的 onLayout 只在尺寸变了才报：换过先后的行位置是旧的，按下时重量一遍（原生端量不到，照 onLayout）
      for (const row of order.current) {
        const box = offsetBox(nodes.get(row), axis);
        if (box) boxes.set(row, box);
      }
      const touch = pointerKind() === "touch";
      const now: Dragging = {
        id,
        from,
        to: from,
        touch,
        armed: false,
        dead: false,
        dy: 0,
        pointer,
        start: scroll?.offset() ?? 0,
        timer: null,
        ticker: null,
        top: 0,
        height: 0,
      };
      drag.current = now;
      if (!touch) return;
      scroll?.lock(true);
      now.timer = setTimeout(arm, LONG_PRESS_MS);
    },
    move(dy, pointer) {
      const now = drag.current;
      if (!now || now.dead) return;
      if (!now.armed && !now.touch) {
        // 鼠标按住动了：拎起来
        if (Math.abs(dy) <= MOUSE_SLOP) return;
        arm();
      }
      if (!now.armed) {
        // 还没拎起来就动了：当成要滚列表，这一下作废
        if (Math.abs(dy) <= SLOP) return;
        now.dead = true;
        if (now.timer) clearTimeout(now.timer);
        now.timer = null;
        scroll?.lock(false);
        return;
      }
      now.dy = dy;
      now.pointer = pointer;
      place();
    },
    end: finish,
  });

  return {
    active,
    onRowLayout: (id) => (event) => {
      const { x, y, width, height } = event.nativeEvent.layout;
      boxes.set(id, axis === "x" ? { y: x, h: width } : { y, h: height });
    },
    rowRef: (id) => (node) => {
      if (node) nodes.set(id, node);
      else nodes.delete(id);
    },
    rowStyle: (id) => {
      const along = (value: Animated.Value) => [axis === "x" ? { translateX: value } : { translateY: value }];
      return id === active ? { transform: along(follow), zIndex: 2, elevation: 4 } : { transform: along(shiftOf(id)) };
    },
    input,
    holding: () => !!drag.current?.armed,
    count: ids.length,
    axis,
  };
}

/**
 * 整行直接拖的手势（桌面左栏、两种图标条，不要把手）：鼠标按住沿排序方向动过 MOUSE_SLOP 才在捕获阶段从行上的点按手里接过来（mouseGrabs），
 * 没动的松手照常是点这一行，悬停、键盘聚焦都还是行自己的；手指不接（照常滚列表、点行）。拖完松手拦掉浏览器跟着派的那一下点击。
 */
function useMouseDrag(sort: DragSort, id: string) {
  const input = useRef(sort.input(id));
  input.current = sort.input(id);
  const held = useRef(sort.holding);
  held.current = sort.holding;
  const count = useRef(sort.count);
  count.current = sort.count;
  const x = sort.axis === "x";
  // 网页端先挂上认鼠标、手指的监听，赶在头一次按下之前
  useEffect(() => void pointerKind(), []);
  return useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, gesture) =>
          mouseGrabs({ kind: pointerKind(), count: count.current, delta: x ? gesture.dx : gesture.dy }),
        onPanResponderGrant: (event, gesture) => {
          const [delta, pointer] = x ? [gesture.dx, event.nativeEvent.pageX] : [gesture.dy, event.nativeEvent.pageY];
          input.current.begin(pointer - delta);
          input.current.move(delta, pointer);
        },
        onPanResponderMove: (event, gesture) =>
          x ? input.current.move(gesture.dx, event.nativeEvent.pageX) : input.current.move(gesture.dy, event.nativeEvent.pageY),
        onPanResponderRelease: () => {
          input.current.end(true);
          swallowClick();
        },
        onPanResponderTerminate: () => {
          input.current.end(false);
          swallowClick();
        },
        onPanResponderTerminationRequest: () => !held.current(),
      }).panHandlers,
    [x],
  );
}

/** 鼠标直接拖的行：网页端拖的时候不选中字。 */
const NO_SELECT = Platform.OS === "web" ? { userSelect: "none" } : null;

/**
 * 一行外面包的那层：记位置、带位移、拎起来的那行盖在别的行上面；拎起来的底色、影子由行自己画（sort.active 是它）。
 * mouse：整行直接用鼠标拖（useMouseDrag，桌面左栏、两种图标条）；style 给这层自己的（图标条每项两头留白，让位的步距跟图标的步距一样）。
 */
export function DragRow({
  sort,
  id,
  mouse = false,
  style,
  children,
}: {
  sort: DragSort;
  id: string;
  mouse?: boolean;
  style?: object;
  children: ReactNode;
}) {
  const handlers = useMouseDrag(sort, id);
  return (
    <Animated.View
      {...(mouse ? handlers : null)}
      ref={sort.rowRef(id)}
      onLayout={sort.onRowLayout(id)}
      style={[style, mouse ? NO_SELECT : null, sort.rowStyle(id)]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * 拖动把手（≡）：叠在勾选的那块上面、不放在它里面（网页端 Pressable 的点按是浏览器的 click，把手在里面的话拖完松手会勾上）。
 * 没拎起来就松手叫 onTap（跟点在这一行别处一样）。图标照 iconStyle 摆（看得见的那一小块），按得到的范围照 style。
 * 读屏念 label；不能用键盘拖。
 */
export function DragHandle({
  sort,
  id,
  label,
  color,
  style,
  iconStyle,
  onTap,
}: {
  sort: DragSort;
  id: string;
  label: string;
  color: string;
  style: object;
  iconStyle?: object;
  onTap?: () => void;
}) {
  const input = useRef(sort.input(id));
  input.current = sort.input(id);
  const held = useRef(sort.holding);
  held.current = sort.holding;
  const tap = useRef(onTap);
  tap.current = onTap;
  // 网页端先挂上认鼠标、手指的监听，赶在头一次按下之前
  useEffect(() => void pointerKind(), []);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => input.current.begin(event.nativeEvent.pageY),
        onPanResponderMove: (event, gesture) => input.current.move(gesture.dy, event.nativeEvent.pageY),
        onPanResponderRelease: () => {
          if (input.current.end(true)) tap.current?.();
        },
        onPanResponderTerminate: () => input.current.end(false),
        // 拎起来以后不让滚动、别的手势抢走；还没拎起来就让
        onPanResponderTerminationRequest: () => !held.current(),
      }),
    [],
  );
  const web = Platform.OS === "web" ? { cursor: sort.active === id ? "grabbing" : "grab", userSelect: "none" } : null;
  return (
    <View {...pan.panHandlers} accessible accessibilityRole="button" accessibilityLabel={label} style={[style, web]}>
      <View style={iconStyle}>
        <Icon name="GripVertical" size={16} color={color} />
      </View>
    </View>
  );
}
