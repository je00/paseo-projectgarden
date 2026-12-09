// 起会话的异步非阻塞加载与渲染隔离（client/dispatch-store.ts、shared/board.ts buildModels、server/providers.ts readOffered）：
// 立刻开框骨架、ticket 防竞态、重试、命中缓存后台静默刷新不冲掉用户改动、busy 与弹框监听器互不串扰、
// buildModels 不依赖 pg next、readOffered 直接读 snapshot 不调 waitForReady。家名都是造的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildModels, EXTRA_MAX, type Models, sessionReservation } from "../shared/board.ts";
import { type Cell, choicesOf, type Offered, type OfferedMode } from "../shared/models.ts";
import { chooseMode, chooseModel, type DispatchAsk, openConfirm, sendsOnKey, toggle } from "../client/confirm.ts";
import { cacheUsable, createDispatchStore, dispatchBusyKey, loadErrorText, missingStep } from "../client/dispatch-store.ts";
import { routeOf } from "../shared/modes.ts";
import { problem } from "../shared/problem.ts";
import { EN, ZH } from "./i18n.mts";
import { readOffered, type Snapshot } from "../server/providers.ts";

const AUTO: OfferedMode = { id: "auto", label: "Auto", description: "Runs on its own.", unattended: true };
const ASK: OfferedMode = { id: "ask", label: "Ask First", description: "Asks before edits.", unattended: false };

const OFFERED: Offered[] = [
  {
    provider: "zz-alpha",
    label: "Alpha Code",
    pending: false,
    mode: AUTO,
    modes: [AUTO, ASK],
    error: null,
    models: [
      { id: "alpha-big", name: "Alpha Big", efforts: ["low", "high"], defaultEffort: "low" },
      { id: "alpha-mid", name: "Alpha Mid", efforts: ["low", "high"], defaultEffort: "high" },
    ],
  },
  {
    provider: "zz-beta",
    label: "Beta Code",
    pending: false,
    mode: AUTO,
    modes: [AUTO],
    error: null,
    models: [{ id: "beta-one", name: "Beta One", efforts: ["max"], defaultEffort: "max" }],
  },
];

const big = { provider: "zz-alpha", model: "alpha-big", effort: "high" };
const mid = { provider: "zz-alpha", model: "alpha-mid", effort: "high" };
const beta = { provider: "zz-beta", model: "beta-one", effort: "max" };

function cell(over: Partial<Cell> = {}): Cell {
  return { here: null, used: null, gone: false, from: null, ...over };
}

function table(over: Partial<Models> = {}): Models {
  return {
    steps: { s1: big },
    origins: { s1: { row: "backend/hard", fallback: false, gone: false, written: null } },
    sessions: { dispatch: { pick: big, origin: { row: "dispatch", fallback: false, gone: false, written: null } } },
    fallback: beta,
    cells: { "backend/hard": big, dispatch: big, fallback: beta },
    owned: [],
    choices: choicesOf(OFFERED),
    offered: OFFERED,
    error: null,
    ...over,
  };
}

function ask(over: Partial<DispatchAsk> = {}): DispatchAsk {
  return { kind: "start", label: "开工", project: "p1", req: "r1", step: "s1", where: "第一步", ...over };
}

describe("buildModels（不调 pg next，照四层步和模型表算出建议）", () => {
  test("按步的主类型和难度算 steps 和 origins，未定级的步留 null，涵盖所有步；会话格的模型和来历（两张表都没写的跟规划），项目自己写的格", () => {
    const shown: Record<string, Cell> = {
      "backend/hard": cell({ here: big, used: big }),
      "frontend/medium": cell({ used: beta, from: "fallback" }),
      "docs/easy": cell({ here: { provider: "zz-alpha", model: "alpha-old" }, gone: true, used: beta }),
      dispatch: cell({ used: mid, from: "default" }),
      promote: cell({ used: mid, from: "dispatch" }),
      detail: cell({ here: big, used: big }),
      retro: cell({ used: big, from: "default" }),
      deploy: cell({ used: beta, from: "fallback" }),
      fallback: cell({ used: beta, from: "default" }),
    };
    const defaults: Record<string, Cell> = {
      "frontend/medium": cell({ used: beta, from: "fallback" }),
      dispatch: cell({ here: mid, used: mid }),
      retro: cell({ here: big, used: big }),
      fallback: cell({ here: beta, used: beta }),
    };
    const built = buildModels(
      [
        { step: "s-hard", difficulty: "hard", types: ["backend", "docs"] },
        { step: "s-fb", difficulty: "medium", types: ["frontend"] },
        { step: "s-gone", difficulty: "easy", types: ["docs"] },
        { step: "s-old", difficulty: null, types: [] },
      ],
      shown,
      defaults,
      OFFERED,
    );
    assert.deepEqual(built.steps, {
      "s-hard": big,
      "s-fb": beta,
      "s-gone": beta,
      "s-old": null,
    });
    assert.deepEqual(built.origins["s-hard"], { row: "backend/hard", fallback: false, gone: false, written: null });
    assert.deepEqual(built.origins["s-fb"], { row: "frontend/medium", fallback: true, gone: false, written: null });
    assert.deepEqual(built.origins["s-gone"], {
      row: "docs/easy",
      fallback: true,
      gone: true,
      written: { provider: "zz-alpha", model: "alpha-old" },
    });
    assert.equal(built.origins["s-old"], undefined);
    const fresh = { fallback: false, gone: false, written: null };
    assert.deepEqual(built.sessions, {
      dispatch: { pick: mid, origin: { row: "dispatch", ...fresh } },
      promote: { pick: mid, origin: { row: "dispatch", ...fresh } },
      detail: { pick: big, origin: { row: "detail", ...fresh } },
      retro: { pick: big, origin: { row: "retro", ...fresh } },
      deploy: { pick: beta, origin: { row: "deploy", fallback: true, gone: false, written: null } },
    });
    assert.deepEqual(built.owned, ["backend/hard", "docs/easy", "detail"]);
    assert.deepEqual(built.fallback, beta);
    assert.deepEqual(built.cells["backend/hard"], big);
    assert.equal(built.choices.length, 3);
  });
});

describe("服务端自己挑模型（自动推进的 pg_dispatch、没带模型的请求）", () => {
  test("开工照步的建议，会话照种类那一格（上线先查上线与配置，没设、思考强度对不上落到兜底），权限链跟着模型的来历；重派只认步的格", () => {
    const step = { step: "s1", difficulty: "hard", types: ["backend"] };
    const own = { fallback: false, gone: false, written: null };
    const atFallback = { row: "deploy", fallback: true, gone: false, written: null };
    const planning = { pick: big, origin: { row: "dispatch", ...own } };
    const cases: [string, Parameters<typeof routeOf>[1], Partial<Models>, object][] = [
      ["开工", "start", {}, { model: big, chain: ["backend/hard"] }],
      ["接手", "resume", {}, { model: big, chain: ["backend/hard"] }],
      ["重派", "reassign", {}, { model: big, chain: ["backend/hard"] }],
      ["上线：上线与配置写了", "deploy", { sessions: { deploy: { pick: mid, origin: { row: "deploy", ...own } } } }, { model: mid, chain: ["deploy"] }],
      ["上线：没设、跟兜底", "deploy", { sessions: { deploy: { pick: beta, origin: atFallback } } }, { model: beta, chain: ["deploy", "fallback"] }],
      ["上线：思考强度对不上，用兜底", "deploy", { sessions: { deploy: { pick: { ...mid, effort: "turbo" }, origin: { row: "deploy", ...own } } } },
        { model: beta, chain: ["deploy"] }],
      ["澄清：跟规划", "clarify", { sessions: { promote: planning } }, { model: big, chain: ["promote", "dispatch"] }],
      ["复盘：格都没取到，用兜底", "review", { sessions: {} }, { model: beta, chain: ["retro"] }],
    ];
    for (const [name, kind, over, want] of cases) assert.deepEqual(routeOf(table(over), kind, step), want, name);
  });
});

describe("readOffered 直接读快照，不等其他 loading 提供方", () => {
  test("只调 snapshot，不调 waitForReady；一家在 loading 时就绪的家立即可用", async () => {
    let snapshotCalls = 0;
    let waitCalls = 0;
    const snap = {
      entries: [
        {
          provider: "zz-alpha",
          label: "Alpha Code",
          status: "ready",
          enabled: true,
          defaultModeId: "auto",
          modes: [{ id: "auto", label: "Auto", colorTier: "moderate" }],
          models: [{ provider: "zz-alpha", id: "alpha-big", label: "Alpha Big" }],
        },
        {
          provider: "zz-slow",
          label: "Slow One",
          status: "loading",
          enabled: true,
        },
      ],
    } as unknown as Snapshot;
    const fakePaseo = {
      providers: {
        async snapshot() {
          snapshotCalls += 1;
          return snap;
        },
        async waitForReady() {
          waitCalls += 1;
          throw new Error("不该调 waitForReady");
        },
      },
    } as unknown as Parameters<typeof readOffered>[0];

    const offered = await readOffered(fakePaseo);
    assert.equal(snapshotCalls, 1);
    assert.equal(waitCalls, 0);
    assert.equal(offered.find((o) => o.provider === "zz-alpha")?.error, null);
    assert.equal(offered.find((o) => o.provider === "zz-slow")?.pending, true);
  });
});

describe("createDispatchStore 非阻塞弹框与竞态保护", () => {
  test("自动推进接管上线的提醒框：开了带上这次上线和推进会话，关了只清它、不动别的框，重复关不再通知", () => {
    const store = createDispatchStore();
    let hits = 0;
    store.subscribeModal(() => { hits += 1; });
    const deploy = ask({ kind: "deploy", label: "手动上线", req: null, step: null, where: "P" });
    const advance = { agentId: "a1", title: "自动推进", timing: "asap" as const };
    store.openAsking(ask());
    store.openAdvanceDeploy(deploy, advance);
    assert.deepEqual(store.modalSnapshot().advanceDeploy, { ask: deploy, advance });
    assert.equal(EN.t(`dispatch.advanceDeploy.${advance.timing}`, { title: advance.title }).includes("“自动推进”"), true);
    assert.equal(ZH.t("dispatch.title", { action: deploy.label, where: deploy.where }), "手动上线：P");
    store.closeAdvanceDeploy();
    store.closeAdvanceDeploy();
    assert.equal(store.modalSnapshot().advanceDeploy, null);
    assert.equal(store.modalSnapshot().asking?.kind, "start");
    assert.equal(hits, 3);
  });

  test("无缓存立刻开骨架，数据回来切到 ready，不触发 busy 监听器", () => {
    const store = createDispatchStore();
    let modalHits = 0;
    let busyHits = 0;
    store.subscribeModal(() => { modalHits += 1; });
    store.subscribeBusy(() => { busyHits += 1; });

    const ticket = store.openLoading(ask(), true);
    assert.equal(modalHits, 1);
    assert.equal(busyHits, 0);
    assert.equal(store.modalSnapshot().confirmOpen, true);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "loading");

    store.resolve(ticket, table(), null);
    assert.equal(modalHits, 2);
    assert.equal(busyHits, 0);
    const phase = store.modalSnapshot().confirm?.phase;
    assert.equal(phase?.status, "ready");
    if (phase?.status === "ready") {
      assert.deepEqual(phase.c.pick, big);
      assert.equal(phase.refreshing, false);
    }
  });

  test("加载中关框或切到另一个按钮：旧 ticket 回包和报错都被丢弃；关框留着内容供淡出", () => {
    const store = createDispatchStore();
    const t1 = store.openLoading(ask({ step: "s1", where: "第一步" }), true);
    store.closeConfirm();
    assert.equal(store.modalSnapshot().confirmOpen, false);
    assert.equal(store.modalSnapshot().confirm?.ask.step, "s1", "关框时保留上次内容供宿主淡出");

    store.resolve(t1, table(), null);
    assert.equal(store.modalSnapshot().confirmOpen, false);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "loading", "过期回包不改已关上的状态");

    const t2 = store.openLoading(ask({ step: "s2", where: "第二步" }), true);
    const t3 = store.openLoading(ask({ step: "s1", where: "第一步" }), true);
    assert.ok(t3 > t2);
    store.failLoad(t2, { kind: "thrown", message: "旧请求超时" });
    assert.equal(store.modalSnapshot().confirm?.phase.status, "loading", "旧请求失败不冲掉新弹框");
    store.resolve(t3, table(), null);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "ready");
  });

  test("加载失败在框内显示错误，点重试切回骨架并分配新 ticket", () => {
    const store = createDispatchStore();
    const t1 = store.openLoading(ask(), true);
    store.failLoad(t1, { kind: "thrown", message: "pg 没回" });
    assert.deepEqual(store.modalSnapshot().confirm?.phase, { status: "error", error: { kind: "thrown", message: "pg 没回" } });

    const next = store.retryConfirm();
    assert.ok(next && next.ticket > t1);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "loading");
    store.failLoad(t1, { kind: "thrown", message: "过期错误" });
    assert.equal(store.modalSnapshot().confirm?.phase.status, "loading");

    store.resolve(next!.ticket, table(), null);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "ready");
  });

  test("命中过期缓存立刻开 ready：用户没改时静默更新，用户改过或进了选模型器时保留用户选择，后台失败保留可用缓存", () => {
    const store = createDispatchStore();
    const oldTable = table({ steps: { s1: mid } });
    const c0 = openConfirm(ask(), oldTable, { scrollable: true });
    const t1 = store.openReady(ask(), c0, oldTable, true);
    assert.equal(store.modalSnapshot().confirm?.phase.status, "ready");

    // 用户未改，后台新表回来时安静更新预填模型
    const freshTable = table({ steps: { s1: big } });
    store.resolve(t1, freshTable, null);
    let phase = store.modalSnapshot().confirm?.phase;
    assert.equal(phase?.status, "ready");
    if (phase?.status === "ready") {
      assert.deepEqual(phase.c.pick, big);
      assert.equal(phase.refreshing, false);
    }

    // 用户手动改了模型和权限后，后台刷新不覆盖用户的选择
    const t2 = store.openReady(ask(), c0, oldTable, true);
    store.updateConfirm((cur) => chooseMode(chooseModel(cur, OFFERED, "zz-beta", "beta-one"), "auto"));
    store.resolve(t2, freshTable, null);
    phase = store.modalSnapshot().confirm?.phase;
    assert.equal(phase?.status, "ready");
    if (phase?.status === "ready") {
      assert.deepEqual(phase.c.pick, beta);
      assert.equal(phase.c.mode, "auto");
      assert.equal(phase.table, freshTable);
      assert.equal(phase.refreshing, false);
    }

    // 用户已切进选模型器时也不打断
    const t3 = store.openReady(ask(), c0, oldTable, true);
    store.updateConfirm((cur) => toggle(cur, "model"));
    store.resolve(t3, freshTable, null);
    phase = store.modalSnapshot().confirm?.phase;
    if (phase?.status === "ready") {
      assert.equal(phase.c.open, "model");
    }

    // 后台刷新失败时保留已经打开的缓存结果
    const t4 = store.openReady(ask(), c0, oldTable, true);
    store.failLoad(t4, { kind: "thrown", message: "网络抖动" });
    phase = store.modalSnapshot().confirm?.phase;
    assert.equal(phase?.status, "ready");
    if (phase?.status === "ready") {
      assert.deepEqual(phase.c.pick, mid);
      assert.equal(phase.refreshing, false);
    }
  });

  test("勾了同时应用、派出前写配置：写着时框里改不了，没写成放开留在框里；写着时关了框或换了一件，就不派了", () => {
    const store = createDispatchStore();
    const t = table();
    const ticket = store.openReady(ask(), openConfirm(ask(), t, { scrollable: true }), t, false);
    const ready = () => store.modalSnapshot().confirm?.phase;
    store.setSaving(true);
    store.updateConfirm((cur) => chooseModel(cur, OFFERED, "zz-beta", "beta-one"));
    const held = ready();
    assert.equal(held?.status === "ready" && held.saving, true);
    assert.deepEqual(held?.status === "ready" && held.c.pick, big, "写着时改不了");
    assert.equal(store.stillOpen(ticket), true);
    store.setSaving(false);
    store.updateConfirm((cur) => chooseModel(cur, OFFERED, "zz-beta", "beta-one"));
    const phase = ready();
    assert.equal(phase?.status === "ready" && phase.c.pick?.provider, "zz-beta", "放开后又能改");
    store.closeConfirm();
    assert.equal(store.stillOpen(ticket), false);
    const next = store.openReady(ask({ step: "s2" }), openConfirm(ask(), t, { scrollable: true }), t, false);
    assert.equal(store.stillOpen(ticket), false, "换了一件");
    assert.equal(store.stillOpen(next), true);
  });

  test("补充要求：按哪一件存，取消、派失败留着，派成功清掉，刚起就出错放回去；截在上限；⌘回车才派", () => {
    const store = createDispatchStore();
    const extra = () => store.modalSnapshot().confirm?.extra;
    const s1 = ask();
    store.openLoading(s1, true);
    store.setExtra("先做 A\n别碰 B");
    store.closeConfirm();
    store.setExtra("关着的框不收字");
    store.openReady(s1, openConfirm(s1, table(), { scrollable: true }), table());
    assert.equal(extra(), "先做 A\n别碰 B", "取消、派失败（没清）再开还在");
    store.openLoading(ask({ step: "s2" }), true);
    assert.equal(extra(), "", "别的按钮各是各的");
    store.dropExtra(s1);
    store.openLoading(s1, true);
    assert.equal(extra(), "", "派成功清掉");
    store.restoreExtra(s1, "先做 A");
    store.openLoading(s1, true);
    assert.equal(extra(), "先做 A", "刚起就出错放回去");
    store.setExtra("字".repeat(EXTRA_MAX + 5));
    assert.equal(extra()?.length, EXTRA_MAX);
    assert.deepEqual(
      [{ key: "Enter" }, { key: "Enter", shiftKey: true }, { key: "Enter", metaKey: true }, { key: "Enter", ctrlKey: true }, { key: "a", metaKey: true }].map(sendsOnKey),
      [false, false, true, true, false],
    );
  });

  test("规划框的场景、归类立项的澄清方式：模型表还在取时就能选，取回来、重试都不重置，只改点了的那一项；别的种类没有", () => {
    const store = createDispatchStore();
    const group = store.openLoading({ kind: "group", project: "p", label: "归类立项", where: "P" }, true);
    assert.equal(store.modalSnapshot().confirm?.clarify, null);
    store.setClarify("per-requirement");
    store.resolve(group, table(), null);
    store.retryConfirm();
    assert.equal(store.modalSnapshot().confirm?.clarify, "per-requirement");
    const plan: DispatchAsk = { kind: "plan", project: "p", label: "规划", where: "P", planning: { lang: "zh", deployAuto: true } };
    const ticket = store.openLoading(plan, true);
    store.setPlan({ mode: "advance" });
    assert.deepEqual(store.modalSnapshot().confirm?.plan, { mode: "advance", autoDeploy: null, autoDeployTiming: null });
    store.setPlan({ autoDeploy: true, autoDeployTiming: "asap" });
    store.resolve(ticket, table(), null);
    store.retryConfirm();
    store.setPlan({ mode: "organize" });
    assert.deepEqual(store.modalSnapshot().confirm?.plan, { mode: "organize", autoDeploy: true, autoDeployTiming: "asap" });
    store.closeConfirm();
    store.openLoading(plan, true);
    assert.deepEqual(store.modalSnapshot().confirm?.plan, { mode: "interactive", autoDeploy: null, autoDeployTiming: null });
    store.openReady(ask(), openConfirm(ask(), table(), { scrollable: true }), table());
    store.setPlan({ mode: "organize" });
    store.setClarify("shared");
    assert.deepEqual([store.modalSnapshot().confirm?.plan, store.modalSnapshot().confirm?.clarify], [null, null]);
  });

  test("「自动立项」「自动澄清」每次打开都不勾，取回来、重试不重置；不画勾选框的种类不理", () => {
    const store = createDispatchStore();
    const auto = () => store.modalSnapshot().confirm?.auto;
    const ticket = store.openLoading(ask({ kind: "promote", step: null, ideas: ["i1"] }), true);
    assert.equal(auto(), false);
    store.setAuto(true);
    store.resolve(ticket, table(), null);
    store.retryConfirm();
    assert.equal(auto(), true);
    store.closeConfirm();
    const seen = (["promote", "clarify", "group", "start"] as const).map((kind) => {
      store.openReady(ask({ kind }), openConfirm(ask({ kind }), table(), { scrollable: true }), table());
      const opened = auto();
      store.setAuto(true);
      return [opened, auto()];
    });
    assert.deepEqual(seen, [[false, true], [false, true], [false, true], [false, false]]);
  });

  test("几条想法一起立项的补充要求：按勾的是哪几条存，勾的先后不算", () => {
    const store = createDispatchStore();
    const open = (ideas: string[]) => store.openLoading(ask({ kind: "promote", step: null, req: null, ideas }), true);
    open(["i1", "i2"]);
    store.setExtra("合成一条");
    const seen = [["i2", "i1"], ["i1", "i3"]].map((ideas) => (open(ideas), store.modalSnapshot().confirm?.extra));
    assert.deepEqual(seen, ["合成一条", ""]);
    // 讨论按收件箱事项各存各的
    const talk = (inbox: string) => store.openLoading(ask({ kind: "discuss", step: null, req: null, inbox }), true);
    talk("a");
    store.setExtra("先问价格");
    talk("b");
    const other = store.modalSnapshot().confirm?.extra;
    talk("a");
    assert.deepEqual([other, store.modalSnapshot().confirm?.extra], ["", "先问价格"]);
  });

  test("正在派只去重完全相同的一组想法，不影响弹框和别的组合", () => {
    const store = createDispatchStore();
    let modalHits = 0;
    let busyHits = 0;
    store.subscribeModal(() => { modalHits += 1; });
    store.subscribeBusy(() => { busyHits += 1; });

    const key = (...ideas: string[]) => dispatchBusyKey(sessionReservation({ kind: "promote", project: "p1", ideas }));
    assert.equal(store.hold(key("i1", "i2")), true);
    assert.equal(store.hold(key("i2", "i1", "i2")), false, "同一组不多发通知");
    assert.equal(store.isBusy(key("i1", "i2")), true);
    for (const other of [["i2", "i3"], ["i4"], ["i1"]]) assert.equal(store.isBusy(key(...other)), false);
    assert.equal(modalHits, 0);
    assert.equal(busyHits, 1);

    store.release(key("i2", "i1"));
    assert.equal(store.isBusy(key("i1", "i2")), false);
    assert.equal(modalHits, 0);
    assert.equal(busyHits, 2);
  });

  test("取模型表没成的那句：服务端的出错带原话，名单空的、抛出来的照写", () => {
    assert.match(loadErrorText(ZH, { kind: "problem", problem: problem("pg-failed", {}, "坏了") }), /坏了$/);
    assert.equal(loadErrorText(ZH, { kind: "empty" }), "模型名单是空的");
    assert.equal(loadErrorText(EN, { kind: "empty" }), "The model list is empty");
    assert.equal(loadErrorText(EN, { kind: "thrown", message: "timeout" }), "timeout");
  });

  test("cacheUsable 和 missingStep 边界判断", () => {
    assert.equal(cacheUsable(null), false);
    assert.equal(cacheUsable(table({ error: problem("pg-failed", {}, "坏了") })), false);
    assert.equal(cacheUsable(table({ choices: [] })), false);
    assert.equal(cacheUsable(table()), true);
    assert.equal(missingStep(ask({ step: "s1" }), table()), false);
    assert.equal(missingStep(ask({ step: "s-new" }), table()), true);
    assert.equal(missingStep(ask({ kind: "deploy", step: null }), table()), false);
    assert.equal(missingStep(ask({ kind: "resume", step: "s-new" }), table()), true, "接手跟开工一样要这一步的建议");
    assert.equal(missingStep(ask({ kind: "reassign", step: "s-new" }), table()), false, "重派照上次会话");
  });
});
