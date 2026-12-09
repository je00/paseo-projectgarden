// 拖动排序（client/drag-sort.ts）：被拖的行夹在列表里、越过谁的中点谁让位、落在第几位，松手后的整份先后，拖到边上自动滚多快、
// 到头不滚；整行直接拖什么时候接手、拖完拦掉的那一下点击（client/web.ts）；手拖的项目先后存进主机级设置的镜像（client/project-order.ts）。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dropAt, EDGE, edgeSpeed, MAX_SPEED, MOUSE_SLOP, mouseGrabs, placed, type RowBox } from "../client/drag-sort.ts";
import { createOrderStore, type OrderSettings } from "../client/project-order.ts";
import { createClickSwallow, offsetBox, SWALLOW_MS } from "../client/web.ts";
import type { ProjectOrder } from "../shared/project-order.ts";

/** 一列行，给各行的高，上下挨着排。 */
function column(...heights: number[]): RowBox[] {
  let y = 0;
  return heights.map((h) => {
    const row = { y, h };
    y += h;
    return row;
  });
}

describe("落在第几位、别的行让多少", () => {
  test("没动不换位、不让；往下拖下边到了下一行的中点（相等也算）才换，那一行往上让出被拖那行的高；往上看上边", () => {
    const rows = column(40, 40, 40, 40);
    assert.deepEqual(dropAt(rows, 1, 0), { offset: 0, to: 1, shifts: [0, 0, 0, 0] });
    assert.deepEqual(dropAt(rows, 1, 19), { offset: 19, to: 1, shifts: [0, 0, 0, 0] });
    assert.deepEqual(dropAt(rows, 1, 20), { offset: 20, to: 2, shifts: [0, 0, -40, 0] });
    assert.deepEqual(dropAt(rows, 1, -19).to, 1);
    assert.deepEqual(dropAt(rows, 1, -20), { offset: -20, to: 0, shifts: [40, 0, 0, 0] });
  });

  test("夹在列表里：拖出顶、底的算到顶、底，行高一样时也落得到第一位、最后一位", () => {
    const rows = column(40, 40, 40);
    assert.deepEqual(dropAt(rows, 1, -500), { offset: -40, to: 0, shifts: [40, 0, 0] });
    assert.deepEqual(dropAt(rows, 0, 500), { offset: 80, to: 2, shifts: [0, -40, -40] });
  });

  test("行高不一样：让的是被拖那行的高，越过的看各自的中点；高的行夹到顶也落得到第一位", () => {
    const rows = column(20, 84, 30);
    // 第 0 行（高 20）往下：下边到第 1 行的中点 62 要挪 42
    assert.equal(dropAt(rows, 0, 41).to, 0);
    assert.deepEqual(dropAt(rows, 0, 42), { offset: 42, to: 1, shifts: [0, -20, 0] });
    // 第 1 行（高 84）夹到顶：上边 0 过了第 0 行的中点 10（拿中心比是 42，到不了）
    assert.deepEqual(dropAt(rows, 1, -500), { offset: -20, to: 0, shifts: [84, 0, 0] });
  });

  test("正在立项的行（没把手）照常让位；还没量到位置的行不让、不算越过", () => {
    const rows: (RowBox | null)[] = column(40, 40, 40, 40);
    rows[2] = null;
    assert.deepEqual(dropAt(rows, 0, 120), { offset: 120, to: 2, shifts: [0, -40, 0, -40] });
    assert.deepEqual(dropAt([null, ...column(40)], 0, 30), { offset: 0, to: 0, shifts: [0, 0] });
  });

  test("松手后的整份先后：拿出来插到第几位，越界的夹到头尾", () => {
    const ids = [..."abcd"];
    assert.equal(placed(ids, "b", 3).join(""), "acdb");
    assert.equal(placed(ids, "d", 0).join(""), "dabc");
    assert.equal(placed(ids, "a", 9).join(""), "bcda");
    assert.equal(ids.join(""), "abcd");
  });
});

describe("拖到边上自动滚", () => {
  const view = { top: 100, height: 400, count: 5 };
  test("离上下边不到 48 才滚，越近越快、封顶；中间不滚", () => {
    assert.equal(edgeSpeed({ ...view, pointer: 300, to: 2 }), 0);
    assert.equal(edgeSpeed({ ...view, pointer: 100 + EDGE, to: 2 }), 0);
    assert.equal(edgeSpeed({ ...view, pointer: 100 + EDGE / 2, to: 2 }), -MAX_SPEED / 2);
    assert.equal(edgeSpeed({ ...view, pointer: 0, to: 2 }), -MAX_SPEED);
    assert.equal(edgeSpeed({ ...view, pointer: 500, to: 2 }), MAX_SPEED);
  });

  test("到头了不滚：落在第一位还往上、落在最后一位还往下；可见区太矮不滚", () => {
    assert.equal(edgeSpeed({ ...view, pointer: 110, to: 0 }), 0);
    assert.equal(edgeSpeed({ ...view, pointer: 490, to: 4 }), 0);
    assert.notEqual(edgeSpeed({ ...view, pointer: 490, to: 0 }), 0);
    assert.equal(edgeSpeed({ top: 0, height: 90, pointer: 2, to: 3, count: 5 }), 0);
  });
});

describe("整行直接拖", () => {
  // delta 是沿排序方向动的：竖排的 dy、顶栏图标条横排的 dx，阈值一样
  const cases: [string, "mouse" | "touch", number, number, boolean][] = [
    ["鼠标动过阈值：接手拖", "mouse", 3, MOUSE_SLOP + 1, true],
    ["往上（往左）也一样", "mouse", 3, -(MOUSE_SLOP + 1), true],
    ["没过阈值：还是点这一行", "mouse", 3, MOUSE_SLOP, false],
    ["只有一个项目：不拖", "mouse", 1, 40, false],
    ["手指：不接手，照常滚列表", "touch", 3, 40, false],
  ];
  for (const [name, kind, count, delta, want] of cases) test(name, () => assert.equal(mouseGrabs({ kind, count, delta }), want));

  test("按下时重量各行：网页端照节点此刻的上边和高（换过先后、onLayout 没报的也对）；原生端量不到", () => {
    const node = { offsetTop: 92, offsetHeight: 46, offsetLeft: 40, offsetWidth: 38 };
    assert.deepEqual(offsetBox(node), { y: 92, h: 46 });
    // 顶栏图标条横排：照左边和宽
    assert.deepEqual(offsetBox(node, "x"), { y: 40, h: 38 });
    assert.equal(offsetBox({ offsetTop: 92, offsetHeight: 46 }, "x"), null);
    assert.equal(offsetBox({}), null);
    assert.equal(offsetBox(null), null);
  });

  test("拖完松手：限时内头一下点击拦掉，之后的、过时的照常；再拖一次重新计时", () => {
    const listeners = new Set<(event: { stopPropagation(): void; preventDefault(): void }) => void>();
    const target = {
      addEventListener: (_type: string, fn: never) => listeners.add(fn),
      removeEventListener: (_type: string, fn: never) => listeners.delete(fn),
    };
    const timers: { fn: () => void; ms: number; off: boolean }[] = [];
    const later = (fn: () => void, ms: number) => {
      const timer = { fn, ms, off: false };
      timers.push(timer);
      return () => void (timer.off = true);
    };
    let stopped = 0;
    const click = () => {
      for (const fn of [...listeners]) fn({ stopPropagation: () => (stopped += 1), preventDefault: () => undefined });
    };
    const swallow = createClickSwallow(target, later);
    swallow();
    assert.equal(timers[0]!.ms, SWALLOW_MS);
    click();
    click();
    assert.equal(stopped, 1);
    swallow();
    swallow();
    assert.equal(listeners.size, 1);
    timers.at(-1)!.fn();
    click();
    assert.equal(stopped, 1);
    assert.equal(listeners.size, 0);
    createClickSwallow(undefined, later)();
  });
});

describe("手拖的项目先后：主机级设置的镜像", () => {
  /** 假的设置：revision 是数，存一次加一；conflict 次数内存会被别处抢先（revision 对不上）。 */
  function fakeSettings(ids: string[] | null, conflict = 0) {
    const saves: string[][] = [];
    let remote: ProjectOrder = { ids: ids ?? [] };
    let rev = 1;
    const now = (): OrderSettings =>
      ids === null && rev === 1
        ? { status: "loading", save: async () => false, reload: async () => undefined }
        : { status: "ready", values: remote, revision: String(rev), save, reload: async () => undefined };
    async function save(values: ProjectOrder, revision: string) {
      if (conflict > 0 || revision !== String(rev)) {
        conflict -= 1;
        rev += 1;
        return false;
      }
      saves.push(values.ids);
      remote = values;
      rev += 1;
      return true;
    }
    return { saves, now, remote: (next: string[]) => ((remote = { ids: next }), (rev += 1)) };
  }
  const pause = async () => undefined;

  test("没读到是 null；读到载入；拖完立刻换、存一份；跟现在一样不存", async () => {
    const fake = fakeSettings(["a", "b"]);
    const store = createOrderStore(pause);
    let emits = 0;
    store.subscribe(() => (emits += 1));
    assert.equal(store.get(), null);
    store.attach(fake.now());
    assert.deepEqual(store.get(), ["a", "b"]);
    const saving = store.set(["b", "a"]);
    assert.deepEqual(store.get(), ["b", "a"]);
    await saving;
    await store.set(["b", "a"]);
    assert.deepEqual(fake.saves, [["b", "a"]]);
    assert.equal(emits, 2);
  });

  test("revision 对不上：重读再存，最多三次；存的时候别处换了的不盖回来", async () => {
    const fake = fakeSettings(["a", "b", "c"], 2);
    const store = createOrderStore(async () => store.attach(fake.now()));
    store.attach(fake.now());
    await store.set(["c", "a", "b"]);
    assert.deepEqual(fake.saves, [["c", "a", "b"]]);
    assert.deepEqual(store.get(), ["c", "a", "b"]);
    const stuck = fakeSettings(["a", "b"], 9);
    const gaveUp = createOrderStore(pause);
    gaveUp.attach(stuck.now());
    await gaveUp.set(["b", "a"]);
    assert.deepEqual(stuck.saves, []);
  });

  test("同一台宿主机另一端拖过（revision 换了）：没在存时照它换；旧的 revision 不认", async () => {
    const fake = fakeSettings(["a", "b"]);
    const store = createOrderStore(pause);
    store.attach(fake.now());
    fake.remote(["b", "a"]);
    store.attach(fake.now());
    assert.deepEqual(store.get(), ["b", "a"]);
    store.attach({ status: "ready", values: { ids: ["a", "b"] }, revision: "1", save: async () => false, reload: async () => undefined });
    store.attach(fake.now());
    assert.deepEqual(store.get(), ["b", "a"]);
  });

  test("设置还没读到就拖了：先照拖的画，读到时存上、不被读到的盖掉", async () => {
    const fake = fakeSettings(null);
    const store = createOrderStore(pause);
    store.attach(fake.now());
    await store.set(["b", "a"]);
    assert.deepEqual(store.get(), ["b", "a"]);
    fake.remote(["x"]);
    store.attach(fake.now());
    await store.set(["b", "a"]);
    assert.deepEqual(fake.saves, [["b", "a"]]);
    assert.deepEqual(store.get(), ["b", "a"]);
  });

  test("取消接入：拿掉那一个；看板上暂时没有的拖完照留", async () => {
    const fake = fakeSettings(["a", "gone", "b", "c"]);
    const store = createOrderStore(pause);
    store.attach(fake.now());
    await store.remove("b");
    store.attach(fake.now());
    await store.remove("nope");
    await store.drag(["c", "a"]);
    assert.deepEqual(fake.saves, [["a", "gone", "c"], ["c", "a", "gone"]]);
  });
});
