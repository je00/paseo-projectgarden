// 「依赖图」标签：四层数据里的依赖图读得进、旧版 pg 降级；按需求筛选跟 pg graph --req 同源（读 spec 依赖图夹具的期望核对）；
// 选中链路、圆点悬停高亮和行的状态、需求选择列表；轨道布局（行高固定算坐标、商图收缩、泳道分配和复用、跳过线绕行）；桌面分栏的宽。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { type Graph, graphSchema, layersSchema } from "../shared/board.ts";
import {
  chainOf,
  COLLAPSED,
  crossPrereqs,
  DASHES,
  dashes,
  edgeKey,
  filterGraph,
  graphWidths,
  INDEP_ID,
  laneX,
  linkedChain,
  mergeSpans,
  mix,
  mutexSteps,
  nodeLook,
  type NodeRuntime,
  nodeRuntimes,
  onChain,
  overlapLines,
  RAIL,
  railLayout,
  railLit,
  relationOf,
  reqOptions,
  rhythm,
  roleOf,
  runningCount,
  unlocks,
  waits,
  waveId,
} from "../client/graphlayout.ts";
import { layersInput } from "./fixtures.mts";

const fixture = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/step-graph.json", import.meta.url), "utf8"));
const FULL: Graph = graphSchema.parse(fixture.expect);
const FILTERED: Record<string, Graph> = Object.fromEntries(Object.entries(fixture.filtered).map(([req, g]) => [req, graphSchema.parse(g)]));
const steps = (g: Graph) => g.nodes.map((n) => n.step);

describe("四层数据里的依赖图", () => {
  const detail = (extra: object) => layersSchema.parse(layersInput(extra)).project_details[0]!;

  test("pg 给的依赖图原样读进来（跟 pg graph --json 同一份）", () => {
    assert.deepEqual(detail({ graph: fixture.expect }).graph, FULL);
    assert.deepEqual(FULL, fixture.expect);
  });

  test("旧版 pg 没给依赖图、给的认不出都当 null，其余照常，不拖垮整份看板", () => {
    for (const graph of [undefined, { seats: 3 }]) assert.equal(detail({ graph }).graph, null);
    assert.deepEqual(detail({ graph: undefined, requirements: [] }).requirements, []);
  });

  test("没写成环的步当空", () => {
    const { cycle, ...rest } = fixture.expect;
    assert.deepEqual(cycle, []);
    assert.deepEqual(graphSchema.parse(rest).cycle, []);
  });
});

describe("按需求筛选", () => {
  test("带出跨需求前置时跟 pg graph --req 的期望一字不差", () => {
    assert.ok(Object.keys(FILTERED).length >= 2);
    for (const [req, expected] of Object.entries(FILTERED)) assert.deepEqual(filterGraph(FULL, req, true), expected, req);
  });

  test("不带跨需求前置时只剩这条需求的步，波次号、独立与否、先后不变", () => {
    for (const req of Object.keys(FILTERED)) {
      const own = filterGraph(FULL, req, false);
      assert.ok(own.nodes.length, req);
      assert.ok(own.nodes.every((n) => n.req === req), req);
      assert.deepEqual(steps(own), steps(FULL).filter((s) => own.nodes.some((n) => n.step === s)), req);
      for (const n of own.nodes) assert.equal(n.wave, FULL.nodes.find((m) => m.step === n.step)!.wave);
      assert.deepEqual(own.independent, FULL.independent.filter((s) => own.nodes.some((n) => n.step === s)));
      assert.ok(own.waves.every((w) => w.steps.length));
      assert.ok(own.edges.every((e) => own.nodes.some((n) => n.step === e.from) && own.nodes.some((n) => n.step === e.to)));
      assert.deepEqual(own.seats, FULL.seats);
    }
  });

  test("跨需求前置是期望里多出来的、不归这条需求的步；不拉入别的需求的后续", () => {
    for (const [req, expected] of Object.entries(FILTERED)) {
      const cross = crossPrereqs(FULL, req);
      assert.deepEqual([...cross], steps(expected).filter((s) => FULL.nodes.find((n) => n.step === s)!.req !== req), req);
      const ups = new Set(FULL.edges.map((e) => e.from));
      for (const s of cross) assert.ok(ups.has(s), `${req}：${s} 是前置`);
    }
    // publish 归 delivery、挡在 foundation 的 implementation 后面：筛 foundation 时不出现
    assert.equal(FULL.nodes.find((n) => n.step === "publish")!.req, "delivery");
    assert.ok(!steps(filterGraph(FULL, "foundation", true)).includes("publish"));
  });

  test("不筛是整张图本身", () => {
    assert.equal(filterGraph(FULL, null, true), FULL);
    assert.equal(filterGraph(FULL, null, false), FULL);
  });
});

describe("选中链路与圆点悬停", () => {
  test("选中一步：上游、下游走全，范围重叠分同波或实时（near）和跨波（far）", () => {
    const build = chainOf(FULL, "build")!;
    assert.deepEqual([...build.up], []);
    assert.deepEqual([...build.down].sort(), ["implementation", "publish"]);
    assert.deepEqual([...build.near], ["side"]);
    assert.deepEqual([...build.far], ["later"]);
    const publish = chainOf(FULL, "publish")!;
    assert.deepEqual([...publish.up].sort(), ["build", "candidate", "draft-api", "draft-design", "implementation"]);
    assert.deepEqual([...publish.down], []);
    assert.deepEqual([...publish.far], ["verify"]);
  });

  test("图里没有的步、没选中都不算链", () => {
    assert.equal(chainOf(FULL, null), null);
    assert.equal(chainOf(FULL, "nope"), null);
  });

  test("只有范围重叠、没有前后的步（独立步骤也算）一样进联动；前后、重叠都没有的只标选中本身，不亮链", () => {
    const roles = (focus: string, other: string) => [linkedChain(FULL, focus)?.focus ?? null, roleOf(linkedChain(FULL, focus), other)];
    assert.deepEqual([roles("verify", "publish"), roles("side", "build"), roles("reuse", "build"), roles("build", "side")], [["verify", "far"], ["side", "near"], [null, null], ["build", "near"]]);
  });

  test("链上的边：上半截两端都在上游里，下半截两端都在下游里；旁支不算", () => {
    const chain = chainOf(FULL, "implementation")!;
    const on = FULL.edges.filter((e) => onChain(chain, e)).map((e) => `${e.from}>${e.to}`);
    assert.deepEqual(on, ["build>implementation", "implementation>publish"]);
    const top = chainOf(FULL, "publish")!;
    assert.ok(onChain(top, { from: "draft-design", to: "draft-api" }));
    assert.ok(!onChain(top, { from: "probe", to: "later" }));
  });

  test("每行跟选中的关系：焦点、链上、同波重叠、跨波重叠；无关的不压灰（null），没选中也是 null", () => {
    const chain = chainOf(FULL, "build");
    assert.deepEqual(
      ["build", "implementation", "side", "later", "probe"].map((s) => roleOf(chain, s)),
      ["focus", "chain", "near", "far", null],
    );
    assert.equal(roleOf(null, "build"), null);
  });

  test("手机端的关系标分得清前置、后续、互斥、潜在重叠；焦点自己和无关的没有", () => {
    const chain = chainOf(FULL, "implementation");
    assert.deepEqual(["build", "publish", "implementation", "probe"].map((s) => relationOf(chain, s)), ["up", "down", null, null]);
    assert.deepEqual(["side", "later"].map((s) => relationOf(chainOf(FULL, "build"), s)), ["near", "far"]);
    assert.equal(relationOf(null, "build"), null);
  });

  test("轨道高亮：悬停圆点（有链或范围重叠）优先，没悬停回到选中的步；只有重叠的不亮线，圆点照样放大，重叠虚线照它画", () => {
    const rail = railLayout(FULL, new Set(), false);
    const chosen = [["build>implementation", "implementation>publish"], ["build", "implementation", "publish"], "implementation", "implementation"];
    const cases: [string | null, string | null, unknown[]][] = [
      ["implementation", null, chosen],
      ["implementation", "probe", [["probe>a-check", "probe>detail", "probe>later", "probe>z-check"], ["a-check", "detail", "later", "probe", "z-check"], "probe", "probe"]],
      ["implementation", "reuse", chosen],
      ["implementation", "side", [[], ["side"], "side", "side"]],
      ["verify", null, [[], ["verify"], "verify", "verify"]],
      ["reuse", null, [[], [], "reuse", "reuse"]],
      [null, null, [[], [], null, null]],
    ];
    for (const [focus, hover, want] of cases) {
      const lit = railLit(rail, FULL, focus, hover);
      assert.deepEqual([[...lit.edges].sort(), [...lit.items].sort(), lit.focus, lit.overlap], want, `${focus} ${hover}`);
    }
  });

  test("悬停折叠波次的双圈：亮进出这一波的线和两头的点，范围重叠照旧跟选中的步；选中的步在折起来的波里时焦点是那个双圈", () => {
    const rail = railLayout(FULL, new Set([2]), false);
    const id = waveId(2);
    const lit = railLit(rail, FULL, null, id);
    assert.equal(lit.focus, id);
    assert.equal(lit.overlap, null);
    assert.equal(railLit(rail, FULL, "side", id).overlap, "side");
    assert.deepEqual([...lit.edges].sort(), [`${id}>publish`, `build>${id}`, `draft-design>${id}`, `probe>${id}`].sort());
    assert.deepEqual([...lit.items].sort(), ["build", "draft-design", "probe", "publish", id].sort());
    const inside = railLit(rail, FULL, "implementation", null);
    assert.equal(inside.focus, id);
    assert.deepEqual([...inside.edges].sort(), [`build>${id}`, `${id}>publish`]);
    assert.equal(edgeKey({ from: "a", to: "b" }), "a>b");
  });
});

describe("行上写什么", () => {
  const node = (over: object) => ({ req_confirmed: true, state: "ready", mark: null, startable: false, blocker_codes: [] as string[], ...over });

  test("需求没澄清的整行置灰，写需求未澄清", () => {
    assert.deepEqual(nodeLook(node({ req_confirmed: false, startable: true })), { status: "unclear", tone: "muted", fill: false, ring: false, spin: false, faint: true });
  });

  /** 状态字、字色、左边画什么：转圈（dual 是橙心蓝环）、橙点加外圈、实心、空心。 */
  const drawn = (over: object, runtime?: NodeRuntime) => {
    const l = nodeLook(node(over), runtime);
    return [l.status, l.tone, l.spin ? (l.core === "orange" ? "dual" : "spin") : l.ring ? "ring" : l.fill ? "dot" : "hollow"].join(" ");
  };

  test("已开工的：在跑一律转圈、留着原记号的字；停下回到静态点；没给运行态照记号猜", () => {
    const cases: [string | null, string, string, string][] = [
      // 记号、在跑、停着、没给运行态
      ["developing", "running info spin", "started muted hollow", "running info spin"],
      [null, "running info spin", "started muted hollow", "running info spin"],
      ["merging", "merging info spin", "merging muted hollow", "merging info spin"],
      ["in-review", "in-review info spin", "in-review muted hollow", "in-review muted hollow"],
      ["merge-failed", "merge-failed muted spin", "merge-failed muted hollow", "merge-failed muted hollow"],
      ["action-needed", "waiting orange dual", "waiting orange ring", "waiting orange ring"],
      ["stopped-unmerged", "running info spin", "stopped-unmerged orange ring", "stopped-unmerged orange ring"],
      ["paused", "running info spin", "paused muted hollow", "paused muted hollow"],
      ["session-idle", "running info spin", "session-idle muted hollow", "session-idle muted hollow"],
    ];
    for (const [mark, ...want] of cases)
      assert.deepEqual([{ running: true }, { running: false }, undefined].map((r) => drawn({ state: "in-progress", mark }, r)), want, String(mark));
  });

  test("没开工的步上有会话：在跑转圈写细化中或进行中，等你画橙点；需求没澄清的照旧弱化；没有会话的可开工留主题主色", () => {
    const session = (state: "run" | "wait", detail: boolean): NodeRuntime => ({ running: false, session: { state, detail } });
    for (const over of [{ state: "needs-details" }, { state: "candidate" }, { startable: true }, { blocker_codes: ["after"] }])
      assert.deepEqual([session("run", true), session("run", false), session("wait", true)].map((r) => drawn(over, r)), ["detailing info spin", "running info spin", "waiting orange ring"]);
    assert.equal(drawn({ req_confirmed: false }, session("run", true)), "unclear muted hollow");
    assert.equal(drawn({ startable: true }, { running: false, session: null }), "ready blue dot");
  });

  test("进行中几步只数已开工真在跑的；待你处理数等你处理、停了没合并和等你的未开工会话", () => {
    const rows: [string, string, string | null, boolean, ("run" | "wait")?][] = [
      ["a", "in-progress", "in-review", true], ["b", "in-progress", "merge-failed", true], ["c", "in-progress", "action-needed", true],
      ["d", "in-progress", "developing", false], ["e", "in-progress", "stopped-unmerged", false],
      ["f", "needs-details", null, false, "run"], ["g", "ready", null, false, "wait"],
    ];
    const graph = { ...FULL, nodes: rows.map(([step, state, mark]) => ({ ...FULL.nodes[0]!, ...node({ step, state, mark }) })) } as Graph;
    const runtimes = nodeRuntimes(rows.map(([step, , , running]) => ({ step, running })), Object.fromEntries(rows.flatMap(([step, , , , state]) => (state ? [[step, { state, detail: true }]] : []))));
    assert.deepEqual([runningCount(graph, rows.map(([s]) => s), runtimes), runningCount(graph, ["a", "f"], runtimes)], [3, 1]);
    assert.deepEqual([rhythm(graph, runtimes).waiting, rhythm(graph).waiting], [3, 2]);
  });

  test("源码：运行中的字用运行蓝、可开工用主题主色；待你处理又在跑的转圈给橙心，重叠圈画在转圈外面", () => {
    const source = readFileSync(new URL("../client/graph.tsx", import.meta.url), "utf8");
    for (const re of [/info: paint\.p\.infoText, blue: paint\.p\.accentText/, /r=\{11\}[\s\S]*<Spinner coreColor=\{look\.core === "orange" \? paint\.p\.warning : undefined\} \/>/]) assert.match(source, re);
  });

  test("待开工的：能领写待开工，等前置的不写，别的写挡着的原因", () => {
    assert.deepEqual([nodeLook(node({ startable: true })).status, nodeLook(node({ startable: true })).fill, nodeLook(node({ startable: true })).spin], ["ready", true, false]);
    assert.equal(nodeLook(node({ blocker_codes: ["after", "overlap"] })).status, null);
    assert.deepEqual([nodeLook(node({ blocker_codes: ["overlap"] })).status, nodeLook(node({ blocker_codes: ["overlap"] })).tone], ["overlap", "amber"]);
    assert.equal(nodeLook(node({ blocker_codes: ["full"] })).status, "full");
    assert.equal(nodeLook(node({ blocker_codes: ["unscoped"] })).status, "blocked");
    assert.equal(nodeLook(node({})).status, null);
  });

  test("待细化、候选照写", () => {
    assert.equal(nodeLook(node({ state: "needs-details" })).status, "needs-details");
    assert.equal(nodeLook(node({ state: "candidate" })).status, "candidate");
  });

  test("节奏摘要、解锁几步、互斥的步照这张图数", () => {
    const startable = FULL.nodes.filter((n) => n.startable).length;
    assert.ok(startable > 0);
    assert.deepEqual(rhythm(FULL), { used: 1, limit: 4, startable, waiting: 1, waves: 3 });
    assert.equal(unlocks(FULL).get("probe"), 4);
    assert.equal(unlocks(FULL).get("publish"), undefined);
    assert.deepEqual([waits(FULL).get("implementation"), waits(FULL).get("probe")], [1, undefined]);
    assert.deepEqual([...mutexSteps(FULL)].sort(), ["a-check", "build", "side", "z-check"]);
    assert.deepEqual(rhythm(filterGraph(FULL, "delivery", false)).waves, 3);
  });
});

describe("需求选择与混色", () => {
  test("需求选择层照整张图的先后列出，带名下未合并几步", () => {
    assert.deepEqual(reqOptions(FULL, ""), [
      { req: "delivery", title: "Delivery", count: 7 },
      { req: "foundation", title: "Foundation", count: 3 },
      { req: "draft", title: "Draft", count: 2 },
    ]);
  });

  test("搜索按标题或短名、不分大小写，空白当没搜，搜不到给空", () => {
    assert.deepEqual(reqOptions(FULL, " DEL ").map((o) => o.req), ["delivery"]);
    assert.deepEqual(reqOptions(FULL, "a").map((o) => o.req), ["foundation", "draft"]);
    assert.equal(reqOptions(FULL, "   ").length, 3);
    assert.deepEqual(reqOptions(FULL, "nope"), []);
  });

  test("混色出不透明的十六进制色，认不出的原样给", () => {
    assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
    assert.equal(mix("#7c3aed", "rgb(255, 255, 255)", 0), "#7c3aed");
    assert.equal(mix("var(--x)", "#ffffff", 0.5), "var(--x)");
  });
});

describe("轨道布局", () => {
  const ys = (rail: ReturnType<typeof railLayout>) => Object.fromEntries(rail.items.map((it) => [it.id, it.y]));
  const wave = (n: number, s: string[]) => ({ wave: n, steps: s });
  const after = (from: string, to: string) => ({ from, to, kind: "after" as const });

  test("全展开：行高固定，圆点在行中间，独立步骤接在第一波底部的子区标题条下，波次卡片之间留空，坐标全靠算", () => {
    const rail = railLayout(FULL, new Set(), false);
    const { row } = rail.metrics;
    const head = RAIL.border + RAIL.head;
    assert.equal(row, 52);
    assert.equal(ys(rail).build, head + row / 2);
    assert.equal(ys(rail).side, head + 4 * row + row / 2);
    assert.equal(ys(rail).verify, head + 5 * row + RAIL.sub + row / 2);
    assert.equal(ys(rail).reuse, head + 6 * row + RAIL.sub + row / 2);
    const second = head + 7 * row + RAIL.sub + RAIL.border + RAIL.gap;
    assert.equal(ys(rail)["a-check"], second + head + row / 2);
    assert.equal(rail.height, 3 * (2 * RAIL.border + RAIL.head) + 14 * row + RAIL.sub + 2 * RAIL.gap);
    assert.equal(railLayout(FULL, new Set(), true).metrics.row, 56);
  });

  test("泳道：竖线占着直到最后一个后续，正好是最后一个的接着用这条，别的挑最左边空着的", () => {
    const rail = railLayout(FULL, new Set(), false);
    const at = Object.fromEntries(rail.items.map((it) => [it.id, [it.dot, it.trunk]]));
    assert.deepEqual(at.build, [0, 0]);
    assert.deepEqual(at.probe, [1, 1]);
    assert.deepEqual(at.side, [4, null]);
    // probe 的最后一个后续 later 接着走 probe 那条；implementation 接 build 那条
    assert.deepEqual(at.later, [1, null]);
    assert.deepEqual(at.implementation, [0, 0]);
    // publish 的几个前置里，按边的先后第一个正好在这里结束的是 candidate
    assert.deepEqual(at.publish, [3, null]);
    // 独立步骤没有前后，挑空着的泳道，不跟穿过第一波往下走的竖线（0 到 3）撞
    assert.deepEqual(at.verify, [4, null]);
    assert.deepEqual(at.reuse, [4, null]);
    assert.equal(rail.width, laneX(rail, 4) + rail.metrics.lane + 22);
    assert.deepEqual(rail, railLayout(FULL, new Set(), false));
  });

  test("折一个波次：收成一个双圈点，进出的边合束去重，跳过它的线走自己那条泳道", () => {
    const rail = railLayout(FULL, new Set([2]), false);
    const id = waveId(2);
    const wave = rail.items.find((it) => it.id === id)!;
    assert.deepEqual(wave.steps, FULL.waves[1]!.steps);
    assert.equal(wave.y, 7 * 52 + RAIL.sub + 2 * RAIL.border + RAIL.head + RAIL.gap + RAIL.border + RAIL.head / 2);
    for (const s of wave.steps) assert.equal(rail.itemOf.get(s), id);
    const pairs = rail.edges.map((e) => `${e.from}>${e.to}`);
    assert.deepEqual(pairs, [`probe>${id}`, `build>${id}`, `draft-design>${id}`, "candidate>publish", `${id}>publish`]);
    assert.equal(rail.edges.find((e) => e.from === "probe")!.edges.length, 4);
    assert.equal(rail.edges.find((e) => e.from === id)!.edges.length, 2);
    const candidate = rail.items.find((it) => it.id === "candidate")!;
    const publish = rail.items.find((it) => it.id === "publish")!;
    assert.equal(candidate.trunk, publish.dot);
    assert.notEqual(candidate.trunk, wave.dot);
    assert.equal(rail.height, 3 * (2 * RAIL.border + RAIL.head) + 8 * 52 + RAIL.sub + 2 * RAIL.gap);
  });

  test("全折起来：一波一个点，跨波的冗余线约掉，一条竖线从上到下", () => {
    for (const graph of [FULL, filterGraph(FULL, "delivery", true)]) {
      const rail = railLayout(graph, new Set([1, 2, 3]), false);
      assert.deepEqual(rail.items.map((it) => it.id), [waveId(1), waveId(2), waveId(3)]);
      assert.deepEqual(rail.edges.map(edgeKey), [`${waveId(1)}>${waveId(2)}`, `${waveId(2)}>${waveId(3)}`]);
      assert.deepEqual(rail.items.map((it) => [it.dot, it.trunk]), [[0, 0], [0, 0], [0, null]]);
      assert.equal(rail.width, laneX(rail, 0) + rail.metrics.lane + 22);
    }
  });

  test("四波全折：几条跨波的线都约掉，只剩相邻两波之间的", () => {
    const rail = railLayout(
      {
        waves: [wave(1, ["a", "e", "x"]), wave(2, ["b"]), wave(3, ["c"]), wave(4, ["d"])],
        edges: [after("a", "b"), after("b", "c"), after("c", "d"), after("e", "d"), after("x", "c")],
      },
      new Set([1, 2, 3, 4]),
      false,
    );
    assert.deepEqual(rail.edges.map(edgeKey), [`${waveId(1)}>${waveId(2)}`, `${waveId(2)}>${waveId(3)}`, `${waveId(3)}>${waveId(4)}`]);
    assert.ok(rail.items.every((it) => it.dot === 0));
    assert.equal(rail.width, laneX(rail, 0) + rail.metrics.lane + 22);
  });

  test("全折时选中跨波那步：经过的线和中间的双圈连着亮；悬停双圈只亮进出它的线", () => {
    const rail = railLayout(FULL, new Set([1, 2, 3]), false);
    const lit = railLit(rail, FULL, "candidate", null);
    assert.equal(lit.focus, waveId(1));
    assert.deepEqual([...lit.edges].sort(), [`${waveId(1)}>${waveId(2)}`, `${waveId(2)}>${waveId(3)}`]);
    assert.deepEqual([...lit.items].sort(), [waveId(1), waveId(2), waveId(3)]);
    // 第 1、3 波折起、第 2 波展开：改走的路经过的展开步不是链上的，不亮
    const waves = [wave(1, ["a", "e"]), wave(2, ["b"]), wave(3, ["c"])];
    const small: Graph = { ...FULL, waves, edges: [after("a", "b"), after("b", "c"), after("e", "c")], overlaps: [], nodes: ["a", "e", "b", "c"].map((step) => ({ ...FULL.nodes[0]!, step })) };
    const mixed = railLayout(small, new Set([1, 3]), false);
    assert.deepEqual(mixed.edges.map(edgeKey), [`${waveId(1)}>b`, `b>${waveId(3)}`]);
    const through = railLit(mixed, small, "e", null);
    assert.equal(through.edges.size, 2);
    assert.deepEqual([...through.items].sort(), [waveId(1), waveId(3)]);
    const hovered = railLit(rail, FULL, null, waveId(1));
    assert.ok(!hovered.items.has(INDEP_ID));
    assert.deepEqual([...hovered.edges], [`${waveId(1)}>${waveId(2)}`]);
    assert.deepEqual([...hovered.items].sort(), [waveId(1), waveId(2)]);
  });

  test("不带跨需求前置筛完再全折：中间那波不连着就照实留跨波的线，不编出没有的依赖", () => {
    const own = railLayout(filterGraph(FULL, "delivery", false), new Set([1, 2, 3]), false);
    assert.deepEqual(own.edges.map(edgeKey), [`${waveId(1)}>${waveId(2)}`]);
    const skip = railLayout(
      { waves: [wave(1, ["a"]), wave(2, ["b"]), wave(3, ["c"])], edges: [{ from: "a", to: "c", kind: "after" }] },
      new Set([1, 2, 3]),
      false,
    );
    assert.deepEqual(skip.edges.map(edgeKey), [`${waveId(1)}>${waveId(3)}`]);
    assert.deepEqual(skip.items.map((it) => it.dot), [0, 1, 0]);
  });

  test("手机端超过 3 条泳道收成固定窄的一列点，折叠或筛掉后降回来就照画；桌面不收", () => {
    const fan = (n: number) => {
      const from = Array.from({ length: n }, (_, i) => `s${i}`);
      return { waves: [wave(1, from), wave(2, ["end"])], edges: from.map((s) => after(s, "end")) };
    };
    const look = (n: number, compact: boolean, folded: number[] = []) => {
      const rail = railLayout(fan(n), new Set(folded), compact);
      return [rail.collapsed, rail.width, new Set(rail.items.map((it) => laneX(rail, it.dot))).size];
    };
    assert.deepEqual([look(1, true), look(3, true)], [[false, 47, 1], [false, 69, 3]]);
    for (const n of [4, 9]) assert.deepEqual(look(n, true), [true, COLLAPSED.width, 1], String(n));
    assert.deepEqual([look(9, true, [1]), look(9, false)], [[false, 47, 1], [false, 148, 9]]);
    // 按需求筛掉几条并行的前置，泳道降回 3 条以内
    const full = fan(4);
    assert.equal(railLayout({ ...full, edges: full.edges.slice(1), waves: [wave(1, ["s1", "s2", "s3"]), wave(2, ["end"])] }, new Set(), true).collapsed, false);
  });

  test("用完的泳道后面能复用，泳道多了收窄", () => {
    const reuse = railLayout({ waves: [wave(1, ["a", "b"]), wave(2, ["c", "d"])], edges: [{ from: "a", to: "c", kind: "after" }, { from: "b", to: "d", kind: "after" }] }, new Set(), false);
    assert.deepEqual(reuse.items.map((it) => it.dot), [0, 1, 0, 1]);
    const wide = Array.from({ length: 8 }, (_, i) => `s${i}`);
    const stress = railLayout(
      { waves: [wave(1, wide), wave(2, ["end"])], edges: wide.map((s) => ({ from: s, to: "end", kind: "after" })) },
      new Set(),
      false,
    );
    assert.equal(stress.metrics.lane, 12);
    assert.equal(railLayout({ waves: [wave(1, wide), wave(2, ["end"])], edges: [] }, new Set(), true).metrics.lane, 11);
  });
});

describe("独立步骤并入第一波", () => {
  const head = RAIL.border + RAIL.head;

  test("手动收起：整个子区收成标题条上的一个点；第一波折起来时一并收进它的双圈；没有依赖链时独自一张卡片，收起就没有点", () => {
    const rail = railLayout(FULL, new Set(), false, true);
    const item = rail.items.find((it) => it.id === INDEP_ID)!;
    assert.deepEqual([item.kind, item.y, item.steps, rail.itemOf.get("verify")], ["indep", head + 5 * 52 + RAIL.sub / 2, ["verify", "reuse"], INDEP_ID]);
    assert.equal(rail.height, 3 * (2 * RAIL.border + RAIL.head) + 12 * 52 + RAIL.sub + 2 * RAIL.gap);
    const folded = railLayout(FULL, new Set([1]), false);
    assert.deepEqual(folded.items[0]!.steps, [...FULL.waves[0]!.steps, "verify", "reuse"]);
    assert.ok(folded.itemOf.get("reuse") === waveId(1) && !folded.items.some((it) => it.kind === "indep" || it.id === "verify"));
    const alone = (shut: boolean) => railLayout({ waves: [], edges: [], independent: ["x", "y"] }, new Set(), false, shut);
    assert.deepEqual(alone(false).items.map((it) => [it.id, it.y, it.dot]), [["x", head + 26, 0], ["y", head + 78, 0]]);
    assert.deepEqual([alone(false).height, alone(true).items, alone(true).height], [head + 2 * 52 + RAIL.border, [], head + RAIL.border]);
  });
});

describe("范围重叠虚线", () => {
  test("竖虚线照从轨道顶上算的全局网格切，起点不同的几段落在同一格上；底层区间交叠或隔 2 像素以内的并成一段", () => {
    assert.deepEqual([dashes(3, 21), dashes(13, 13)], [[[3, 4], [8, 12], [16, 20]], []]);
    for (const [y0, y1] of [...dashes(5, 90), ...dashes(26, 77.5)]) {
      const cell = Math.floor(y0 / DASHES.pitch) * DASHES.pitch;
      assert.ok(y0 >= cell && y1 <= cell + DASHES.dash, `${y0}-${y1}`);
    }
    assert.deepEqual(mergeSpans([[40, 50], [5, 20], [0, 10], [22, 30]]), [[0, 30], [40, 50]]);
  });

  test("底层画不含焦点的同波和实时；焦点自己的各合成一条主干，不连带上下游；对方折起来连到那个点，同一个点里不画；跨波主干错开不碰圆点", () => {
    const bg = [["build", "side"], ["a-check", "z-check"]];
    // 折的波次、独立子区收起、焦点；底层两端、同波主干、跨波主干、焦点所在的点
    const cases: [number[], boolean, string | null, string[][], string[], string[], string | null][] = [
      [[], false, null, bg, [], [], null],
      [[], false, "build", [bg[1]!], ["build", "side"], ["build", "later"], "build"],
      [[], false, "reuse", bg, [], [], "reuse"],
      [[], false, "implementation", bg, [], [], "implementation"],
      [[], false, "verify", bg, [], ["verify", "publish"], "verify"],
      [[2], false, "build", [], ["build", "side"], ["build", waveId(2)], "build"],
      [[2], false, "a-check", [bg[0]!], [], [], waveId(2)],
      [[], true, "publish", bg, [], [INDEP_ID, "publish"], "publish"],
    ];
    for (const [folded, shut, focus, spans, near, far, at] of cases) {
      const rail = railLayout(FULL, new Set(folded), false, shut);
      const y = (id: string) => rail.items.find((it) => it.id === id)!.y;
      const ys = (ids: string[]) => ids.map(y).sort((p, q) => p - q);
      assert.deepEqual(overlapLines(rail, FULL, focus), {
        spans: spans.map(ys),
        ticks: ys(spans.flat()),
        near: ys(near),
        far: ys(far),
        at: at === null ? null : y(at),
      }, `${folded} ${shut} ${focus}`);
    }
    const rail = railLayout(FULL, new Set(), false);
    assert.ok(DASHES.far - DASHES.near > DASHES.tick + 1);
    assert.ok(rail.width - DASHES.far - DASHES.tick - 1 > Math.max(...rail.items.map((it) => laneX(rail, it.dot))) + 7.6);
  });
});

describe("桌面切到依赖图的分栏宽", () => {
  test("不开步骤详情时依赖图占满；开着时详情并排在右边拿四成，夹在下限和 520 之间", () => {
    assert.deepEqual(graphWidths(1200, false, 380), { projectW: 1200, stepW: 0 });
    assert.deepEqual(graphWidths(1200, true, 380), { projectW: 720, stepW: 480 });
    assert.deepEqual(graphWidths(1600, true, 380), { projectW: 1080, stepW: 520 });
    assert.deepEqual(graphWidths(440, true, 380), { projectW: 360, stepW: 380 });
  });
});
