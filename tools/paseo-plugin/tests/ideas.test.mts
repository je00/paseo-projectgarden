// 想法（client/ideas-store.ts、server/ideas.ts）：记、改、删、挪先画在界面上、写完收回，pg 没成以重取的数据为准；
// 选择模式、点开哪一行、操作行有什么、删除的确认、原地改怎么收场；输入框的按键、「记下」排在哪、一条想法画几行；想法草稿怎么取放、存、清。
// 从哪儿记想法（框在哪儿、栏头种子按钮、默认记到哪个项目、命令面板）在 idea-entry.test.mts，服务端那一半在 ideas-server.test.mts。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Idea } from "../shared/board.ts";
import { orderIdeas } from "../shared/ideas.ts";
import { problem } from "../shared/problem.ts";
import {
  createIdeaStore,
  headAction,
  createTypingStore,
  IDEA_TEXT_BOX,
  type IdeaCalls,
  ideaTextHeight,
  ideaClamp,
  type Later,
  NOT_SELECTING,
  openAdded,
  REMOVE_ARM_MS,
  savesOnKey,
  savePlace,
  type SavePlace,
  createRemoveArm,
  createSelectStore,
  createDraftStore,
  createOpenStore,
  DRAFT_SAVE_MS,
  type DraftSettings,
  editSession,
  ideaActs,
  shownIdeas,
  startSelecting,
  submitDraft,
} from "../client/ideas-store.ts";
import { notifyManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { refetchShown } from "../client/refetch.ts";
import { createPressWatch } from "../client/web.ts";
import { settleHeight } from "../client/inbox-store.ts";
import { readFileSync } from "node:fs";
import type { IdeaDrafts } from "../shared/layout.ts";

/** 一个等着手动放行的承诺。 */
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** 手动放的定时：pending 是还排着的几个的毫秒数，run 跑掉它们。 */
function manual() {
  const queue: { fn: () => void; ms: number; on: boolean }[] = [];
  const later: Later = (fn, ms) => {
    const item = { fn, ms, on: true };
    queue.push(item);
    return () => void (item.on = false);
  };
  return {
    later,
    pending: () => queue.filter((i) => i.on).map((i) => i.ms),
    run: () => queue.splice(0).forEach((i) => i.on && i.fn()),
  };
}

const idea = (id: string, text: string, created_at = 0): Idea => ({ id, text, created_at });

type Out = { ok: boolean; error: ReturnType<typeof problem> | null };

/** 假的服务端：每个写操作挂着等测试放行，记下调了什么、重取了几次；board 是重取回来的那份想法（测试里直接改）。 */
function fakeCalls(board: Idea[] = []) {
  const log: string[] = [];
  const pending = {
    add: gate<{ ok: boolean; error: ReturnType<typeof problem> | null; id: string | null }>(),
    edit: gate<{ ok: boolean; error: ReturnType<typeof problem> | null }>(),
    rm: gate<{ ok: boolean; error: ReturnType<typeof problem> | null }>(),
  };
  /** 存先后的：每交一次挂一个，按交的先后放行。 */
  const orders: ReturnType<typeof gate<Out>>[] = [];
  const calls: IdeaCalls = {
    add: (input) => {
      log.push(`add ${input.project} ${input.text}`);
      return pending.add.promise;
    },
    edit: (input) => {
      log.push(`edit ${input.project} ${input.idea} ${input.text}`);
      return pending.edit.promise;
    },
    rm: (input) => {
      log.push(`rm ${input.project} ${input.idea}`);
      return pending.rm.promise;
    },
    order: (input) => {
      log.push(`order ${input.project} ${input.order.join(",")}`);
      const it = gate<Out>();
      orders.push(it);
      return it.promise;
    },
    refresh: async () => {
      log.push("refresh");
    },
    ideas: () => board,
  };
  return { calls, log, pending, board, orders };
}

describe("记、改、删先画出来，写完收回", () => {
  test("记：分行照留、马上画在最上面（还在写、点不了），pg 回了编号、看板里有了就不再画两遍，重取完收掉", async () => {
    const store = createIdeaStore();
    const fakes = fakeCalls();
    const { log, pending } = fakes;
    const refreshed = gate<undefined>();
    const calls: IdeaCalls = {
      ...fakes.calls,
      refresh: () => {
        log.push("refresh");
        return refreshed.promise;
      },
    };
    const done = store.add(calls, "p", "  导出\r\n  也支持 --all ");
    const items = [idea("i20261201-000000", "旧的")];
    assert.deepEqual(shownIdeas(items, store.get(), "p"), [
      { key: "new-1", id: null, text: "导出\n  也支持 --all", pending: true },
      { key: "i20261201-000000", id: "i20261201-000000", text: "旧的", pending: false },
    ]);
    assert.deepEqual(shownIdeas(items, store.get(), "q").length, 1, "别的项目不画");
    pending.add.open({ ok: true, error: null, id: "i20261202-061547" });
    await new Promise((resolve) => setImmediate(resolve));
    const both = [idea("i20261202-061547", "导出\n  也支持 --all"), ...items];
    assert.equal(store.get().adds.length, 1, "重取还没回来，刚记的那条还留着");
    assert.deepEqual(
      shownIdeas(both, store.get(), "p").map((s) => [s.key, s.pending]),
      [
        ["i20261202-061547", false],
        ["i20261201-000000", false],
      ],
    );
    assert.deepEqual(shownIdeas(items, store.get(), "p")[0], {
      key: "i20261202-061547",
      id: null,
      text: "导出\n  也支持 --all",
      pending: true,
    });
    refreshed.open(undefined);
    assert.equal(await done, null);
    assert.deepEqual(store.get().adds, []);
    assert.deepEqual(log, ["add p 导出\n  也支持 --all", "refresh"]);
  });

  test("记：空的、只有空白的不记，什么都不调", async () => {
    const store = createIdeaStore();
    const { calls, log } = fakeCalls();
    assert.equal(await store.add(calls, "p", " \n\t "), null);
    assert.deepEqual(store.get().adds, []);
    assert.deepEqual(log, []);
  });

  test("记：pg 退 3 但标准输出里有编号（推送被拒，本地已记下）：重取前后都只画一条，不会消失了又冒出来", async () => {
    const store = createIdeaStore();
    const { calls, pending, board } = fakeCalls();
    const refreshed = gate<undefined>();
    const done = store.add({ ...calls, refresh: () => refreshed.promise }, "p", "甲\n乙");
    pending.add.open({ ok: false, error: problem("pg-failed", {}, "推送被拒"), id: "i9" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shownIdeas([], store.get(), "p").map((s) => [s.key, s.text, s.pending]), [["i9", "甲\n乙", true]]);
    board.push(idea("i9", "甲\n乙"));
    refreshed.open(undefined);
    assert.equal(await done, null);
    assert.deepEqual(shownIdeas(board, store.get(), "p").map((s) => [s.key, s.pending]), [["i9", false]]);
  });

  test("pg 没成（退 3、被拒、抛错）：重取回来已是写成的样子就收掉、不提示；不是（或重取也没成）才撤回、交回原因", async () => {
    const no = problem("pg-exit", { code: 3 });
    const old = [idea("i1", "旧的")];
    type Run = (store: ReturnType<typeof createIdeaStore>, calls: IdeaCalls) => Promise<unknown>;
    const cases: [string, Run, Idea[] | null, boolean, string?][] = [
      ["记：看板里原有同样字的不算", (s, c) => s.add(c, "p", "旧的"), old, false],
      ["记：没打出编号（插件杀掉 pg 前已提交），多了同样字的一条", (s, c) => s.add(c, "p", "新的"), [idea("i2", "新的"), ...old], true],
      ["记：打出了编号，数据里有它", (s, c) => s.add(c, "p", "新的"), [idea("i9", "新的"), ...old], true, "i9"],
      ["记：重取也没成", (s, c) => s.add(c, "p", "新的"), null, false, "i9"],
      ["改：还是旧字", (s, c) => s.edit(c, "p", "i1", "新的", "旧的"), old, false],
      ["改：已是新字", (s, c) => s.edit(c, "p", "i1", "新的", "旧的"), [idea("i1", "新的")], true],
      ["删：还在", (s, c) => s.remove(c, "p", "i1"), old, false],
      ["删：已经没了", (s, c) => s.remove(c, "p", "i1"), [], true],
    ];
    for (const [name, run, after, landed, id = null] of cases) {
      const store = createIdeaStore();
      let board: readonly Idea[] = old;
      const calls: IdeaCalls = {
        add: async () => ({ ok: false, error: no, id }),
        edit: async () => ({ ok: false, error: no }),
        rm: async () => ({ ok: false, error: no }),
        order: async () => ({ ok: false, error: no }),
        refresh: async () => {
          if (!after) throw new Error("断线了");
          board = after;
        },
        ideas: () => board,
      };
      assert.deepEqual(await run(store, calls), landed ? null : { problem: no }, name);
      assert.deepEqual(store.get(), { adds: [], edits: new Map(), removed: new Set(), orders: new Map() }, name);
    }
    const broken: IdeaCalls = { ...fakeCalls().calls, add: async () => Promise.reject(new Error("断线了")) };
    assert.deepEqual(await createIdeaStore().add(broken, "p", "y"), { thrown: "断线了" });
  });

  test("改：新字（分行照留）马上换上，写完、重取完收掉；没变的、删空的不交", async () => {
    const store = createIdeaStore();
    const { calls, log, pending } = fakeCalls();
    const items = [idea("i1", "旧的")];
    assert.equal(await store.edit(calls, "p", "i1", "旧的", "旧的"), null);
    assert.equal(await store.edit(calls, "p", "i1", "   ", "旧的"), null);
    assert.deepEqual(log, []);
    const done = store.edit(calls, "p", "i1", "新的\n一行 ", "旧的");
    assert.equal(shownIdeas(items, store.get(), "p")[0]!.text, "新的\n一行");
    pending.edit.open({ ok: true, error: null });
    assert.equal(await done, null);
    assert.equal(store.get().edits.size, 0);
    assert.deepEqual(log, ["edit p i1 新的\n一行", "refresh"]);
  });

  test("改：没改成换回原来的字，交回原因", async () => {
    const store = createIdeaStore();
    const board = [idea("i1", "旧的")];
    const { calls, pending } = fakeCalls(board);
    const done = store.edit(calls, "p", "i1", "新的", "旧的");
    pending.edit.open({ ok: false, error: problem("pg-failed", {}, "找不到想法"), id: null } as never);
    assert.deepEqual(await done, { problem: problem("pg-failed", {}, "找不到想法") });
    assert.equal(shownIdeas(board, store.get(), "p")[0]!.text, "旧的");
  });

  test("删：马上不画，没删掉回到原处", async () => {
    const items = [idea("i1", "甲"), idea("i2", "乙")];
    const store = createIdeaStore();
    const { calls, log, pending } = fakeCalls(items);
    const done = store.remove(calls, "p", "i1");
    assert.deepEqual(shownIdeas(items, store.get(), "p").map((s) => s.id), ["i2"]);
    assert.deepEqual(shownIdeas(items, store.get(), "q").map((s) => s.id), ["i1", "i2"], "别的项目同编号不受影响");
    pending.rm.open({ ok: false, error: problem("pg-exit", { code: 2 }) });
    assert.deepEqual(await done, { problem: problem("pg-exit", { code: 2 }) });
    assert.deepEqual(shownIdeas(items, store.get(), "p").map((s) => s.id), ["i1", "i2"]);
    assert.deepEqual(log, ["rm p i1", "refresh"]);
  });

  test("看订阅：每一下都通知", async () => {
    const store = createIdeaStore();
    const { calls, pending } = fakeCalls();
    let heard = 0;
    const stop = store.subscribe(() => {
      heard += 1;
    });
    const done = store.remove(calls, "p", "i1");
    pending.rm.open({ ok: true, error: null });
    await done;
    stop();
    assert.equal(heard, 2);
  });
});

describe("段头、选择模式、点开、操作行、删除", () => {
  test("段头「选择」右边一格：两条以上归类立项，只有一条立项（它在立项时不画），归类立项在跑时归类立项中", () => {
    const cases: [number, boolean, boolean, ReturnType<typeof headAction>][] = [
      [0, false, false, null],
      [1, false, false, "promote"],
      [1, false, true, null],
      [2, false, false, "group"],
      [5, false, false, "group"],
      [0, true, false, "group-busy"],
      [1, true, true, "group-busy"],
    ];
    for (const [count, grouping, oneHeld, want] of cases) assert.equal(headAction(count, grouping, oneHeld), want, `${count} ${grouping} ${oneHeld}`);
  });

  test("选择模式按项目记：没开勾不上；「选择」开、勾上又取消；「完成」关、换新快照、勾的清掉", () => {
    const select = createSelectStore();
    select.toggle("p", "a");
    assert.deepEqual(select.of("p"), NOT_SELECTING);
    select.start("p");
    for (const id of ["a", "c", "a"]) select.toggle("p", id);
    assert.deepEqual([select.of("p"), select.of("q")], [{ on: true, picked: ["c"] }, NOT_SELECTING]);
    const before = select.get();
    select.finish("p");
    assert.notEqual(select.get(), before);
    assert.deepEqual(select.of("p"), NOT_SELECTING);
  });

  test("删了的那条不再算勾着，留在选择模式；没勾的、没开的不管", () => {
    const select = createSelectStore();
    select.start("p");
    for (const id of ["a", "b"]) select.toggle("p", id);
    select.unpick("p", "a");
    select.unpick("p", "x");
    select.unpick("q", "a");
    assert.deepEqual([select.of("p"), select.of("q")], [{ on: true, picked: ["b"] }, NOT_SELECTING]);
  });

  test("删除：点「删除」这条等确认，点别的行的「删除」换过去；点别处（clear）、过 4 秒恢复；clearIf 只管等着的那条", () => {
    const timers = manual();
    const arm = createRemoveArm(timers.later);
    let heard = 0;
    arm.subscribe(() => heard++);
    arm.arm("p", "a");
    assert.deepEqual([arm.get(), timers.pending()], ["p/a", [REMOVE_ARM_MS]]);
    arm.arm("p", "b");
    assert.deepEqual([arm.get(), timers.pending()], ["p/b", [REMOVE_ARM_MS]], "前一个的定时撤了");
    arm.clearIf("p", "a");
    assert.equal(arm.get(), "p/b");
    timers.run();
    assert.equal(arm.get(), null);
    arm.arm("p", "c");
    arm.clear();
    arm.clear();
    assert.deepEqual([arm.get(), heard], [null, 5]);
  });

  test("点开按项目记、每个项目只开一行：点别的行这行收起，再点收起；closeIf 只管开着的那行；进选择模式先收起、别的项目不动；栏头记上的自动点开（没编号、选择模式里不点开）", () => {
    const open = createOpenStore();
    const select = createSelectStore();
    let heard = 0;
    open.subscribe(() => heard++);
    for (const [project, id] of [["p", "a"], ["q", "x"], ["p", "b"]] as const) open.toggle(project, id);
    assert.deepEqual([open.of("p"), open.of("q")], ["b", "x"]);
    open.toggle("p", "b");
    assert.equal(open.of("p"), null);
    open.open("p", "a");
    open.open("p", "a");
    open.closeIf("p", "b");
    assert.equal(open.of("p"), "a");
    startSelecting("p", open, select);
    assert.deepEqual([open.of("p"), open.of("q"), select.of("p").on, heard], [null, "x", true, 6]);
    openAdded("p", "n", open, select);
    select.finish("p");
    openAdded("p", null, open, select);
    assert.deepEqual([open.of("p"), heard], [null, 6]);
    openAdded("q", "n", open, select);
    assert.deepEqual([open.of("q"), heard], ["n", 7], "手动点开的那行收起，换最新的那条");
  });

  test("能不能点开、操作行有什么：没编号的点不开；正在立项的只为露全文（长的才点得开），没有立项、修改、删除；长的右端收起", () => {
    const cases: [string | null, boolean, boolean, ReturnType<typeof ideaActs>][] = [
      [null, false, true, { opens: false, edits: false, collapse: false }],
      ["a", false, false, { opens: true, edits: true, collapse: false }],
      ["a", false, true, { opens: true, edits: true, collapse: true }],
      ["a", true, false, { opens: false, edits: false, collapse: false }],
      ["a", true, true, { opens: true, edits: false, collapse: true }],
    ];
    for (const [id, held, long, want] of cases) assert.deepEqual(ideaActs({ id, held, long }), want, `${id} ${held} ${long}`);
  });

  test("原地改只收一次场：失焦等这一下按完、点到的按钮先办；「取消」不存，「保存」只存一次，别处存一次；手指先松开后失焦也一样", () => {
    // down、up 是整页的按下松开，blur 失焦，submit 回车或「保存」，cancel Esc 或「取消」，gone 这一块没了，tick 下一轮
    const cases: [string, string, number][] = [
      ["鼠标点「取消」", "down blur up cancel tick", 0],
      ["鼠标点「保存」", "down blur up submit tick", 1],
      ["鼠标点别处", "down blur up tick", 1],
      ["手指点「取消」，松开后才失焦、再派点击", "down up blur cancel tick", 0],
      ["手指点「取消」，松开就派点击", "down up cancel blur tick", 0],
      ["手指点别处", "down up blur tick", 1],
      ["回车，存完框没了", "submit blur tick gone", 1],
      ["Esc", "cancel blur tick gone", 0],
      ["键盘挪走焦点", "blur tick", 1],
      ["点了别的行，这一块先没了", "down blur up gone tick", 1],
    ];
    for (const [name, steps, saves] of cases) {
      const listeners = new Map<string, () => void>();
      const queue: (() => void)[] = [];
      const watch = createPressWatch({ addEventListener: (type, fn) => listeners.set(type, fn) }, (fn) => {
        queue.push(fn);
        return () => undefined;
      });
      const log: string[] = [];
      const edit = editSession({ close: () => log.push("close"), save: () => log.push("save"), afterPress: watch.afterPress });
      for (const step of steps.split(" ")) {
        if (step === "down") listeners.get("pointerdown")!();
        else if (step === "up") listeners.get("pointerup")!();
        else if (step === "tick") queue.splice(0).forEach((fn) => fn());
        else if (step === "gone") edit.submit();
        else edit[step as "blur" | "submit" | "cancel"]();
      }
      assert.deepEqual(log, saves ? ["close", "save"] : ["close"], name);
    }
  });

  test("先后表：照给的排；没列的（刚记的）放最上面、新的在上；列了数据里没有的跳过", () => {
    const items = [1, 2, 3, 5, 6].map((n) => idea("abcdef"[n - 1]!, "", n));
    assert.deepEqual(orderIdeas(items, ["c", "x", "a", "b", "c"]).map((i) => i.id), ["f", "e", "c", "a", "b"]);
  });
});

describe("挪先后：先画出来，最后那一下写完、看板重取回来再收", () => {
  /** 看板里的先后（新的在上）。 */
  const board = (ids = "abcd") => [...ids].map((id) => idea(id, id, "dcba".indexOf(id) + 1));
  const shown = (store: ReturnType<typeof createIdeaStore>, data: readonly Idea[]) =>
    shownIdeas(data, store.get(), "p").map((s) => s.id).join("");

  test("连拖两下：界面立刻照交的先后画，每下交整份；被顶掉的不重取不收，最后那下写完重取再收；挪着时新记的在最上、删了的不画", async () => {
    const store = createIdeaStore();
    const fakes = fakeCalls(board());
    const first = store.move(fakes.calls, "p", [..."acbd"]);
    assert.equal(shown(store, fakes.board), "acbd");
    const second = store.move(fakes.calls, "p", [..."cabd"]);
    assert.equal(shown(store, fakes.board), "cabd");
    assert.deepEqual(fakes.log, ["order p a,c,b,d", "order p c,a,b,d"]);
    fakes.board.splice(0, 4, idea("e", "e", 5), ...board("abcd").filter((i) => i.id !== "b"));
    assert.equal(shown(store, fakes.board), "ecad");
    fakes.orders[0]!.open({ ok: true, error: null });
    assert.equal(await first, null);
    assert.ok(!fakes.log.includes("refresh"));
    fakes.board.splice(0, 4, ...board("ecad"));
    fakes.orders[1]!.open({ ok: true, error: null });
    assert.equal(await second, null);
    assert.equal(store.get().orders.size, 0);
    assert.equal(shown(store, fakes.board), "ecad");
  });

  test("没挪动不交；没存上收掉叠加层、交回原因，重取回来已经是这个先后的不提示", async () => {
    const no = problem("pg-failed", {}, "推送被拒");
    const store = createIdeaStore();
    let data = board();
    let lands = false;
    const fakes = fakeCalls();
    const refresh = async () => void (lands && (data = board("bacd")));
    const calls: IdeaCalls = { ...fakes.calls, order: async () => ({ ok: false, error: no }), refresh, ideas: () => data };
    const still = { ...fakes.calls, ideas: () => data };
    assert.equal(await store.move(still, "p", [..."abcd"]), null);
    assert.deepEqual(fakes.log, []);
    assert.deepEqual(await store.move(calls, "p", [..."bacd"]), { problem: no });
    assert.deepEqual([store.get().orders.size, shown(store, data)], [0, "abcd"]);
    lands = true;
    assert.equal(await store.move(calls, "p", [..."bacd"]), null);
    const broken: IdeaCalls = { ...calls, order: async () => Promise.reject(new Error("断线了")), ideas: () => board() };
    assert.deepEqual(await store.move(broken, "p", [..."bacd"]), { thrown: "断线了" });
  });

  test("重取看板回来时，订阅看板的各屏已经拿到新的那份：收叠加层时画面不先闪回拖动前的先后", async () => {
    const queries = new QueryClient();
    let version = 0;
    const observer = new QueryObserver(queries, { queryKey: ["board"], queryFn: async () => ++version });
    let seen: number | undefined;
    // 跟 useQuery 一样：订阅者经 notifyManager 排到下一轮才拿到新数据
    const stop = observer.subscribe(notifyManager.batchCalls((result: { data?: number }) => void (seen = result.data)));
    for (let round = 0; round < 2; round++) {
      await refetchShown(queries, ["board"]);
      assert.equal(seen, version);
    }
    stop();
    queries.clear();
  });
});

describe("输入框和一条想法画几行", () => {
  test("回车记下，Shift+回车换行；输入法选字时的回车不算（Chrome 带 isComposing，Safari 只剩 keyCode 229）", () => {
    const keys = [{ key: "Enter" }, { key: "Enter", metaKey: true }, { key: "Enter", shiftKey: true }, { key: "a" }, { key: "Escape" }];
    const ime = [{ isComposing: true, keyCode: 229 }, { isComposing: false, keyCode: 229 }, { isComposing: false, keyCode: 13 }];
    assert.deepEqual(keys.map(savesOnKey), [true, true, false, false, false]);
    assert.deepEqual(ime.map((k) => savesOnKey({ key: "Enter", ...k })), [false, false, true]);
  });

  test("「记下」排在哪：空着在右端；字碰到按钮挪下去，删一两个字不回来，空出约两个字宽才回来；换了行挪下去，删了换行照宽算；还没量出来照旧", () => {
    const room = 150;
    const at = (filled: boolean, newline: boolean, width: number | null, now: SavePlace, space = room) => savePlace({ filled, newline, width, room: space, now });
    const cases: [string, SavePlace, SavePlace][] = [
      ["空着", at(false, false, 0, "below"), "right"],
      ["短字", at(true, false, 60, "right"), "right"],
      ["正好贴着", at(true, false, 150, "right"), "right"],
      ["碰到按钮", at(true, false, 151, "right"), "below"],
      ["挪下去后删 1 个字", at(true, false, 137, "below"), "below"],
      ["挪下去后删 2 个字", at(true, false, 123, "below"), "below"],
      ["删到空出两个字宽", at(true, false, 122, "below"), "right"],
      ["换了行（字还短）", at(true, true, 40, "right"), "below"],
      ["删了换行、字短", at(true, false, 40, "below"), "right"],
      ["删了换行、字还长", at(true, false, 140, "below"), "below"],
      ["字还没量出来", at(true, false, null, "below"), "below"],
      ["框还没量出来", at(true, false, 400, "right", 0), "right"],
    ];
    for (const [name, got, want] of cases) assert.equal(got, want, name);
  });

  test("字那一格只算字：一行起、长到 5 行封顶（行高 20：20 到 100），「记下」挪不挪都一样；量到的字高夹在里面", () => {
    assert.deepEqual(IDEA_TEXT_BOX, { min: 20, max: 100 });
    assert.deepEqual([0, 20, 40.2, 60, 100, 160].map(ideaTextHeight), [20, 20, 41, 60, 100, 100]);
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(ideas, /IDEA_BOX_BELOW/, "挪下去不再换上下限");
  });

  test("手机原生端框高：清空了直接回一行高（不等可能晚到、漏发的 onContentSizeChange），上下限换了照新的夹，其余不动", () => {
    const bounds = { min: 38, max: 118 };
    assert.equal(settleHeight(98, "", bounds, 38), 38, "提交清空");
    assert.equal(settleHeight(20, "", IDEA_TEXT_BOX, ideaTextHeight(0)), 20);
    assert.equal(settleHeight(21, "", { min: 21, max: Infinity }, 21), 21, "原地改删空回一行");
    assert.equal(settleHeight(160, "字", bounds, 38), 118, "上下限缩了不卡在旧高");
    assert.equal(settleHeight(10, "字", bounds, 38), 38);
    assert.equal(settleHeight(78, "字", bounds, 38), 78);
    assert.equal(settleHeight(400, "字", { min: 21, max: Infinity }, 21), 400, "原地改不封顶");
    const textbox = readFileSync(new URL("../client/textbox.ts", import.meta.url), "utf8");
    assert.match(textbox, /if \(web\) return fit\(\);\s*setHeight\(\(now\) => settleHeight\(now, value, bounds, toHeight\(0\)\)\);\s*\}, \[value, bounds\.min, bounds\.max\]\);/);
  });

  test("手机悬浮种子按钮藏不藏：哪个框聚焦着就藏，都失焦了才露；先后乱到也不错，重复失焦不多通知", () => {
    const typing = createTypingStore();
    let told = 0;
    const stop = typing.subscribe(() => told++);
    const [box, edit] = [{}, {}];
    typing.focus(box);
    typing.focus(edit);
    typing.blur(box);
    assert.equal(typing.get(), true, "另一个还聚焦着");
    typing.blur(edit);
    typing.blur(edit);
    assert.deepEqual([typing.get(), told], [false, 2]);
    stop();
    typing.focus(box);
    assert.equal(told, 2);
  });

  test("超过 4 行只露 4 行、末尾「展开」，展开了画全、末尾「收起」；没超、还没量出来的不带", () => {
    const line = 21;
    assert.deepEqual(ideaClamp(null, line, false), { lines: 4, toggle: null });
    assert.deepEqual(ideaClamp(4 * line, line, false), { lines: 4, toggle: null });
    assert.deepEqual(ideaClamp(4 * line, line, true), { lines: 4, toggle: null }, "改短了没超，展开过也不再带「收起」");
    assert.deepEqual(ideaClamp(5 * line, line, false), { lines: 4, toggle: "expand" });
    assert.deepEqual(ideaClamp(5 * line, line, true), { lines: null, toggle: "collapse" });
  });
});

describe("想法草稿：按项目存在这台设备上", () => {
  /** 假的设置：存成功换 revision、记下存了什么；conflicts 次数内回「别处改过」。 */
  function settings(values: IdeaDrafts | null, revision = "r1") {
    const it: DraftSettings & { saves: IdeaDrafts[]; conflicts: number; reloads: number } = {
      status: values ? "ready" : "loading",
      values: values ?? undefined,
      revision: values ? revision : undefined,
      saves: [],
      conflicts: 0,
      reloads: 0,
      async save(next, at) {
        assert.equal(at, it.revision);
        if (it.conflicts > 0) {
          it.conflicts -= 1;
          return false;
        }
        it.saves.push(next);
        return true;
      },
      async reload() {
        it.reloads += 1;
      },
    };
    return it;
  }
  const tick = () => new Promise((done) => setTimeout(done, 0));
  const empty = (): IdeaDrafts => ({ projects: {}, capture: "" });
  const noPause = async () => undefined;

  test("连着打字只在停手后存一次，存的是叠在设置里那份上的（别的项目的照留），删空了的那一份去掉", async () => {
    const timers = manual();
    const store = createDraftStore(timers.later, noPause);
    const saved = settings({ projects: { a: "甲", c: "丙" }, capture: "" });
    store.attach(saved);
    for (const text of ["乙", "乙的", "乙的想法"]) store.set("b", text);
    store.set("c", "");
    assert.deepEqual(timers.pending(), [DRAFT_SAVE_MS], "只排着一次");
    assert.equal(saved.saves.length, 0);
    timers.run();
    await tick();
    assert.deepEqual(saved.saves, [{ projects: { a: "甲", b: "乙的想法" }, capture: "" }]);
  });

  test("离开页面、换走项目前 flush 马上存还没存的那一笔；别处改过（revision 对不上）重读再存", async () => {
    const timers = manual();
    const store = createDraftStore(timers.later, noPause);
    const saved = settings(empty());
    store.attach(saved);
    store.set("a", "还没停手");
    saved.conflicts = 1;
    await store.flush();
    assert.deepEqual([saved.reloads, saved.saves], [1, [{ projects: { a: "还没停手" }, capture: "" }]]);
    assert.deepEqual(timers.pending(), [], "存了就不再排");
    await store.flush();
    assert.equal(saved.saves.length, 1, "没有要存的不存");
  });

  test("设置还没读到时打的字不丢，读到时叠在存的那份上再排着存；之后再读（别的窗口改了、存完回来）不把框里的字换回旧值", async () => {
    const timers = manual();
    const store = createDraftStore(timers.later, noPause);
    store.attach(settings(null));
    store.set("a", "先打的");
    assert.deepEqual(timers.pending(), [], "还没读到不存");
    const saved = settings({ projects: { a: "存着的", b: "乙" }, capture: "" });
    store.attach(saved);
    assert.deepEqual([store.get("a"), store.get("b")], ["先打的", "乙"]);
    const reread = settings({ projects: { a: "存着的" }, capture: "别处的" }, "r2");
    store.attach(reread);
    assert.deepEqual([store.get("a"), store.get("b"), store.get(null)], ["先打的", "乙", ""]);
    timers.run();
    await tick();
    assert.deepEqual([saved.saves, reread.saves], [[], [{ projects: { a: "先打的" }, capture: "别处的" }]], "存在最新读到的那份上");
  });

  test("看板上已经没有的项目，它的草稿读到时清掉（种子按钮那份不清）；还没拿到看板不清", async () => {
    const timers = manual();
    const store = createDraftStore(timers.later, noPause);
    const saved = settings({ projects: { a: "甲", gone: "删了的项目" }, capture: "种子按钮" });
    store.attach(saved);
    assert.equal(store.get("gone"), "删了的项目");
    store.prune(["a", "b"]);
    assert.deepEqual([store.get("a"), store.get("gone"), store.get(null)], ["甲", "", "种子按钮"]);
    timers.run();
    await tick();
    assert.deepEqual(saved.saves, [{ projects: { a: "甲" }, capture: "种子按钮" }]);
    const later = createDraftStore(manual().later, noPause);
    later.prune(["a"]);
    later.attach(settings({ projects: { a: "甲", gone: "x" }, capture: "" }));
    assert.equal(later.get("gone"), "", "先拿到看板、后读到设置的，读到时清");
  });

  test("记下：框马上空、马上存；记上了就是空的，没记上字放回去（框里又写了新的就不动）；没字不交", async () => {
    const store = createDraftStore(manual().later, noPause);
    const saved = settings(empty());
    store.attach(saved);
    const adds: string[] = [];
    const ok = async (body: string) => (adds.push(body), null);
    const no = async (body: string) => (adds.push(body), { problem: problem("idea-write-failed") });
    assert.equal(submitDraft(store, "a", ok), null, "没字");
    store.set("a", " \n  ");
    assert.equal(submitDraft(store, "a", ok), null, "只有空白也不交");
    store.set("a", "  一条想法\n第二行 ");
    const done = submitDraft(store, "a", ok);
    assert.equal(store.get("a"), "", "点了就空");
    assert.equal(await done, null);
    await tick();
    assert.deepEqual([adds, store.get("a"), saved.saves.at(-1)], [["一条想法\n第二行"], "", { projects: {}, capture: "" }]);
    store.set("a", "断网时记的");
    assert.deepEqual(await submitDraft(store, "a", no), { problem: problem("idea-write-failed") });
    assert.equal(store.get("a"), "断网时记的", "放回原样");
    store.set("a", "断网时记的");
    const failing = submitDraft(store, "a", no);
    store.set("a", "又写了新的");
    await failing;
    assert.equal(store.get("a"), "又写了新的");
    store.set(null, "种子按钮里记的");
    await submitDraft(store, null, no);
    assert.equal(store.get(null), "种子按钮里记的", "种子按钮、命令面板没记上的放回共用那份");
  });

  test("按项目各一份、换项目不串：框是复用的（桌面项目栏不换 key），换了项目看到、记下的都是新项目自己的；种子按钮和命令面板共用一份", async () => {
    const store = createDraftStore(manual().later, noPause);
    store.attach(settings({ projects: { 丙: "丙留的\n第二行" }, capture: "种子按钮里的" }));
    const added: [string, string][] = [];
    /** 照 client/ideas.tsx IdeaInput：字和记到哪都照此刻的 project。 */
    const box = (project: string) => ({
      text: () => store.get(project),
      type: (text: string) => store.set(project, text),
      submit: () => submitDraft(store, project, async (body) => (added.push([project, body]), null)),
    });
    box("甲").type("甲的字");
    assert.equal(box("乙").text(), "", "换到乙，框是空的");
    box("乙").type("乙的字");
    await box("乙").submit();
    assert.deepEqual(added, [["乙", "乙的字"]]);
    assert.deepEqual([box("甲").text(), box("乙").text(), box("丙").text(), store.get(null)], ["甲的字", "", "丙留的\n第二行", "种子按钮里的"]);
    const input = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const component = input.slice(input.indexOf("export function IdeaInput("), input.indexOf("/**\n * 一条想法。"));
    assert.match(component, /useIdeaDraft\(project\)/, "字从这个项目的草稿来");
    assert.match(component, /submitDraft\(draftStore, project, \(body\) => addIdea\(calls, project,/, "记到此刻的项目");
    assert.doesNotMatch(component, /useState\(""\)/, "不再记在组件自己身上");
    const memory = readFileSync(new URL("../client/memory.tsx", import.meta.url), "utf8");
    assert.match(memory, /useEffect\(\s*\(\) => \(\) => \{\s*void draftStore\.flush\(\);\s*\},\s*\[key\],?\s*\)/, "换项目、框拿掉前存掉");
  });
});
