// 「依赖图」标签不碰界面的算法：按需求筛选和需求选择列表、选中链路和圆点悬停的高亮、一行写什么状态、顶上的节奏摘要、轨道布局。
// 波次、独立与否、范围重叠全照 pg 给的（shared/board.ts graphSchema，跟 pg graph --json 同一份），这里不重算。
// 轨道的行高、卡片边、波次间距都是定数，坐标全靠算，不量布局。不引 react、react-native，离线测试直接引。
import type { Graph, GraphEdge, GraphNode, StepRow } from "../shared/board";
import type { GraphSession } from "./overlay";
import { PROJECT_ROW } from "./style";

/** 步的短名、波次号（泛型参数写类型别名，过插件的网页写法审计）。 */
export type Slug = string;
export type WaveNo = number;
/** 轨道上的纵坐标（像素）。 */
type Px = number;
type Ids = ReadonlySet<Slug>;
type Next = ReadonlyMap<string, readonly string[]>;

/** 往上（前置）、往下（后续）的邻接表。 */
function links(edges: readonly GraphEdge[]): { up: Next; down: Next } {
  const up = new Map() as Map<string, string[]>;
  const down = new Map() as Map<string, string[]>;
  for (const e of edges) {
    up.set(e.to, [...(up.get(e.to) ?? []), e.from]);
    down.set(e.from, [...(down.get(e.from) ?? []), e.to]);
  }
  return { up, down };
}

/** 从 start 沿 next 走得到的步（不含 start 自己）。 */
function reach(start: string, next: Next): Set<Slug> {
  const seen = new Set() as Set<Slug>;
  const todo = [...(next.get(start) ?? [])];
  while (todo.length) {
    const step = todo.pop()!;
    if (seen.has(step)) continue;
    seen.add(step);
    todo.push(...(next.get(step) ?? []));
  }
  return seen;
}

/** 只留 keep 里的步：座位数、独立与否、波次号、先后照原样；空了的波次、没有步的需求、缺一端的边和重叠去掉。 */
function keepOnly(graph: Graph, keep: Ids): Graph {
  const nodes = graph.nodes.filter((n) => keep.has(n.step));
  return {
    seats: graph.seats,
    requirements: graph.requirements.filter((r) => nodes.some((n) => n.req === r.req)),
    independent: graph.independent.filter((s) => keep.has(s)),
    waves: graph.waves.map((w) => ({ wave: w.wave, steps: w.steps.filter((s) => keep.has(s)) })).filter((w) => w.steps.length),
    cycle: graph.cycle.filter((s) => keep.has(s)),
    nodes,
    edges: graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    overlaps: graph.overlaps.filter((o) => o.steps.every((s) => keep.has(s))),
  };
}

/**
 * 按需求筛选：只留这条需求的步；cross 为真再带上它们沿硬依赖往上的全部前置（跨需求前置，跟 pg graph --req 同一个口径），
 * 不带别的需求的后续。req 是 null 给整张图。
 */
export function filterGraph(graph: Graph, req: string | null, cross: boolean): Graph {
  if (req === null) return graph;
  const own = graph.nodes.filter((n) => n.req === req).map((n) => n.step);
  const keep = new Set(own);
  if (cross) {
    const { up } = links(graph.edges);
    for (const step of own) for (const before of reach(step, up)) keep.add(before);
  }
  return keepOnly(graph, keep);
}

/** 筛选某条需求时挡着它的跨需求前置：这条需求名下各步往上的前置里，不归这条需求的（含零碎修补、候选）。 */
export function crossPrereqs(graph: Graph, req: string): Set<Slug> {
  const mine = new Set(graph.nodes.filter((n) => n.req === req).map((n) => n.step));
  return new Set(filterGraph(graph, req, true).nodes.filter((n) => !mine.has(n.step)).map((n) => n.step));
}

/** 选中（或悬停圆点预览）一步：整条上游、下游，范围重叠的另一端分同波或实时（near，平时就画）和跨波潜在（far，只选中时画）。 */
export interface Chain {
  focus: string;
  up: Set<Slug>;
  down: Set<Slug>;
  near: Set<Slug>;
  far: Set<Slug>;
}

export function chainOf(graph: Graph, focus: string | null): Chain | null {
  if (!focus || !graph.nodes.some((n) => n.step === focus)) return null;
  const { up, down } = links(graph.edges);
  const near = new Set() as Set<Slug>;
  const far = new Set() as Set<Slug>;
  for (const o of graph.overlaps) {
    const at = o.steps.indexOf(focus);
    if (at < 0) continue;
    (o.same_wave || o.live_blocking ? near : far).add(o.steps[1 - at]!);
  }
  return { focus, up: reach(focus, up), down: reach(focus, down), near, far };
}

/** 有上游、下游或范围重叠的链（只有范围重叠的独立步骤也算）；前后、重叠都没有的步只标选中本身，没有链可亮，给 null。 */
export function linkedChain(graph: Graph, focus: string | null): Chain | null {
  const chain = chainOf(graph, focus);
  return chain && (chain.up.size || chain.down.size || chain.near.size || chain.far.size) ? chain : null;
}

/** 一条边在不在链上：后续是焦点或焦点的上游、前置也在上游（上半截），或者前置是焦点或焦点的下游、后续也在下游（下半截）。 */
export function onChain(chain: Chain, edge: Pick<GraphEdge, "from" | "to">): boolean {
  const { focus, up, down } = chain;
  return ((edge.to === focus || up.has(edge.to)) && up.has(edge.from)) || ((edge.from === focus || down.has(edge.from)) && down.has(edge.to));
}

/** 一行跟选中的链什么关系：链上、范围重叠（同波或实时 near、跨波 far）；焦点行另认，无关的和没选中都是 null（不压灰）。 */
export type RowRole = "focus" | "chain" | "near" | "far";

export function roleOf(chain: Chain | null, step: string): RowRole | null {
  if (!chain) return null;
  if (step === chain.focus) return "focus";
  if (chain.up.has(step) || chain.down.has(step)) return "chain";
  if (chain.near.has(step)) return "near";
  if (chain.far.has(step)) return "far";
  return null;
}

/** 关联行跟焦点步的细分关系：前置、后续、同波或实时重叠、跨波潜在重叠；焦点自己和无关的是 null（roleOf 把前后都归成链上）。 */
export type Relation = "up" | "down" | "near" | "far";

export function relationOf(chain: Chain | null, step: string): Relation | null {
  if (!chain || step === chain.focus) return null;
  if (chain.up.has(step)) return "up";
  if (chain.down.has(step)) return "down";
  if (chain.near.has(step)) return "near";
  return chain.far.has(step) ? "far" : null;
}

/** 轨道上亮起来的：哪几条线（RailEdge 的 from>to）、哪几个点（RailItem 的 id）、焦点是哪个点，范围重叠虚线照哪一步画。 */
export interface RailLit {
  edges: Set<Slug>;
  items: Set<Slug>;
  focus: string | null;
  /** 范围重叠虚线和圆点描色照这一步：悬停的步（有链）优先，没有回到选中的步（它没有重叠也算，只剩底层淡虚线）；都没有是 null。 */
  overlap: Slug | null;
}

export function edgeKey(edge: Pick<RailEdge, "from" | "to">): string {
  return `${edge.from}>${edge.to}`;
}

/**
 * 轨道亮哪些：悬停的圆点优先（悬停一步亮它的整条链和它的范围重叠；悬停折叠波次的双圈亮进出这一波的线和两头的点，范围重叠照旧跟选中的步），
 * 没悬停回到选中那步。hover 是 RailItem 的 id；悬停的步没有链（前后、重叠都没有）当没悬停。focus 是选中的步（桌面第 4 栏开着的那步）。
 * 选中的步没有链时不亮线，圆点照样放大，范围重叠虚线照它退成底层淡虚线。
 */
export function railLit(rail: Pick<Rail, "items" | "edges" | "itemOf">, graph: Graph, focus: Slug | null, hover: string | null): RailLit {
  const own = focus !== null && graph.nodes.some((n) => n.step === focus) ? focus : null;
  const item = hover === null ? undefined : rail.items.find((it) => it.id === hover);
  if (item && item.kind === "wave") {
    const edges = rail.edges.filter((e) => e.from === item.id || e.to === item.id);
    return { edges: new Set(edges.map(edgeKey)), items: new Set([item.id, ...edges.flatMap((e) => [e.from, e.to])]), focus: item.id, overlap: own };
  }
  const peek = item && item.kind === "step" ? linkedChain(graph, item.id) : null;
  const chain = peek ?? linkedChain(graph, own);
  const overlap = peek ? peek.focus : own;
  if (!chain) return { edges: new Set(), items: new Set(), focus: overlap === null ? null : (rail.itemOf.get(overlap) ?? null), overlap };
  const items = new Set([chain.focus, ...chain.up, ...chain.down].map((s) => rail.itemOf.get(s)).filter((id): id is string => id !== undefined));
  const edges = rail.edges.filter((e) => [...e.edges, ...e.via].some((x) => onChain(chain, x)));
  // 约掉的跨波线改走的路上经过折叠波次的双圈：线亮着穿过去，双圈也亮，不在中间断开；经过的展开步不是链上的，不亮
  const folded = new Set(rail.items.filter((it) => it.kind === "wave").map((it) => it.id));
  for (const e of edges) if (e.via.some((x) => onChain(chain, x))) for (const id of [e.from, e.to]) if (folded.has(id)) items.add(id);
  return { edges: new Set(edges.map(edgeKey)), items, focus: rail.itemOf.get(chain.focus) ?? null, overlap };
}

/** 一行右边的状态：照 StepRow 的格、记号、阻塞和实时会话写；等前置合并的不写（波次已经说了）。 */
export type NodeStatus =
  | "unclear"
  | "waiting"
  | "stopped-unmerged"
  | "running"
  | "detailing"
  | "started"
  | "paused"
  | "session-idle"
  | "merging"
  | "merge-failed"
  | "in-review"
  | "needs-details"
  | "ready"
  | "overlap"
  | "full"
  | "blocked"
  | "candidate";

/** 一步此刻的运行态：running 是已开工的步在不在跑（叠过实时会话的 StepRow.running），session 是没开工的步上在跑、等你的会话。 */
export interface NodeRuntime {
  running?: boolean;
  session?: GraphSession | null;
}
export type Runtimes = ReadonlyMap<Slug, NodeRuntime>;

export function nodeRuntimes(steps: readonly Pick<StepRow, "step" | "running">[], sessions: Readonly<Record<Slug, GraphSession>>): Runtimes {
  return new Map(steps.map((s) => [s.step, { running: s.running, session: sessions[s.step] ?? null }]));
}

export interface NodeLook {
  status: NodeStatus | null;
  /** 状态字的色：info 是运行蓝（会话在跑），blue 是主题主色（静止的可开工）。 */
  tone: "info" | "blue" | "orange" | "amber" | "muted";
  /** 轨道上的圆点：实心（待开工、待你处理）还是空心；转圈的不画圆点。 */
  fill: boolean;
  /** 圆点外再套一圈橙：待你处理、停了没合并。 */
  ring: boolean;
  /** 会话在跑：圆点换成 Paseo 侧栏一样的蓝色转圈。 */
  spin: boolean;
  /** 转圈中间的点：待你处理的步会话还在跑时是橙的，不给就跟环同色。 */
  core?: "orange";
  /** 需求还没澄清、被已确认的步依赖带出来的：整行弱化。 */
  faint: boolean;
}

const MARKS: Record<string, NodeStatus> = {
  "action-needed": "waiting",
  "stopped-unmerged": "stopped-unmerged",
  "session-idle": "session-idle",
  paused: "paused",
  merging: "merging",
  "merge-failed": "merge-failed",
  "in-review": "in-review",
};
const BLOCKERS: Record<string, NodeStatus> = { overlap: "overlap", full: "full", clarify: "unclear" };
/** 说会话停着的记号：会话真在跑时过期，改写进行中（跟 client/overlay.ts overlayStep 一个口径）。 */
const RESTING: ReadonlySet<NodeStatus> = new Set(["paused", "session-idle", "stopped-unmerged"]);

const QUIET = { tone: "muted", fill: false, ring: false, spin: false, faint: false } as const;
const NEEDS_YOU = { tone: "orange", fill: true, ring: true, spin: false, faint: false } as const;
const SPINNING = { tone: "info", fill: true, ring: false, spin: true, faint: false } as const;

/** 已开工的一步：转不转照 running，没给时照记号猜（开发中、合并中算在跑）。会话停了、记号还没重算的写「已开工」，不假转。 */
function startedLook(mark: string | null, running: boolean | undefined): NodeLook {
  const status = (mark && MARKS[mark]) || "running";
  const spin: boolean = running ?? (status === "running" || status === "merging");
  if (spin) {
    if (status === "waiting") return { ...SPINNING, status, tone: "orange", core: "orange" };
    if (status === "merge-failed") return { ...SPINNING, status, tone: "muted" };
    return { ...SPINNING, status: RESTING.has(status) ? "running" : status };
  }
  if (status === "waiting" || status === "stopped-unmerged") return { ...NEEDS_YOU, status };
  return { ...QUIET, status: status === "running" ? "started" : status };
}

export function nodeLook(node: Pick<GraphNode, "req_confirmed" | "state" | "mark" | "startable" | "blocker_codes">, runtime?: NodeRuntime): NodeLook {
  if (!node.req_confirmed) return { ...QUIET, status: "unclear", faint: true };
  if (node.state === "in-progress") return startedLook(node.mark, runtime?.running);
  const session = runtime?.session;
  if (session) return session.state === "wait" ? { ...NEEDS_YOU, status: "waiting" } : { ...SPINNING, status: session.detail ? "detailing" : "running" };
  if (node.state === "needs-details") return { ...QUIET, status: "needs-details" };
  if (node.state === "candidate") return { ...QUIET, status: "candidate" };
  if (node.startable) return { status: "ready", tone: "blue", fill: true, ring: false, spin: false, faint: false };
  const codes = node.blocker_codes;
  if (codes.includes("after")) return { ...QUIET, status: null };
  const status = codes.length ? (BLOCKERS[codes[0]!] ?? "blocked") : null;
  return { ...QUIET, status, tone: status === "overlap" ? "amber" : "muted" };
}

/** steps 里进行中几步：已开工、会话真在跑的（待审查、合并失败、待你处理的也算）；没开工的步上在跑的会话不算，跟左栏一个口径。 */
export function runningCount(graph: Pick<Graph, "nodes">, steps: readonly Slug[], runtimes?: Runtimes): number {
  return graph.nodes.filter((n) => n.state === "in-progress" && steps.includes(n.step) && nodeLook(n, runtimes?.get(n.step)).spin).length;
}

/** 这一步等不等你：已开工的看记号（需求没澄清也算），没开工的看它的会话停没停在等你上。 */
function needsYou(node: GraphNode, runtime: NodeRuntime | undefined): boolean {
  const { status } = node.state === "in-progress" ? startedLook(node.mark, runtime?.running) : nodeLook(node, runtime);
  return status === "waiting" || status === "stopped-unmerged";
}

/** 顶上的节奏摘要：并行上限占用、此刻可开工几步、待你处理几步、依赖链几波（按眼下画的这张图数）。 */
export function rhythm(graph: Graph, runtimes?: Runtimes): { used: number; limit: number; startable: number; waiting: number; waves: number } {
  return {
    used: graph.seats.used,
    limit: graph.seats.limit,
    startable: graph.nodes.filter((n) => n.startable).length,
    waiting: graph.nodes.filter((n) => needsYou(n, runtimes?.get(n.step))).length,
    waves: graph.waves.length,
  };
}

/** 每步解锁几步：传递约简后它直接挡着的后续数。 */
export function unlocks(graph: Graph): Map<string, number> {
  const out = new Map() as Map<string, number>;
  for (const e of graph.edges) out.set(e.from, (out.get(e.from) ?? 0) + 1);
  return out;
}

/** 每步等几步：传递约简后直接挡着它的前置数。 */
export function waits(graph: Graph): Map<string, number> {
  const out = new Map() as Map<string, number>;
  for (const e of graph.edges) out.set(e.to, (out.get(e.to) ?? 0) + 1);
  return out;
}

/** 平时就标「互斥」的步：同波互斥或实时重叠的两端。 */
export function mutexSteps(graph: Graph): Set<Slug> {
  return new Set(graph.overlaps.filter((o) => o.same_wave || o.live_blocking).flatMap((o) => o.steps));
}

// ---------- 需求选择、配色 ----------

/** 需求选择层的一行：需求、标题、名下未合并几步（照整张图数）。 */
export interface ReqOption {
  req: string;
  title: string;
  count: number;
}

/** 需求选择层列哪些：照整张图 requirements 的先后，query 按标题或短名不分大小写找，空白当没搜。 */
export function reqOptions(graph: Pick<Graph, "requirements" | "nodes">, query: string): ReqOption[] {
  const q = query.trim().toLowerCase();
  return graph.requirements
    .map((r) => ({ req: r.req, title: r.title, count: graph.nodes.filter((n) => n.req === r.req).length }))
    .filter((o) => !q || o.title.toLowerCase().includes(q) || o.req.toLowerCase().includes(q));
}

/** 把颜色 a 往 b 混 t 出不透明色（client/theme.ts）：轨道灰、链上行的淡底预先混好，交叉处不叠深。 */
export { mix } from "./theme";

// ---------- 轨道 ----------

/** 波次卡片的标题栏高、第一张卡片底部独立步骤子区的标题条高、卡片的边、波次卡片之间的空。 */
export const RAIL = { head: 38, sub: 36, border: PROJECT_ROW.cardBorder, gap: 12 } as const;

/** 手机端占到第几条泳道（从 0 数）就不画连线，收成一列状态点：最多留 3 条泳道。 */
export const COMPACT_MAX_LANES = 3;
/** 收起态的轨道宽和圆点 x：行里的字从 width + 4 起排，左边正好让出 44 像素给圆点热区。手机端没有轨道的块同款。 */
export const COLLAPSED = { width: 40, dot: 20 } as const;

/** 行高（手机高一点）、第 0 条泳道离左边多远、泳道间距（泳道多了收窄）。 */
export function railMetrics(compact: boolean, maxLane: number): { row: number; pad: number; lane: number } {
  return { row: compact ? 56 : 52, pad: compact ? 14 : 18, lane: compact ? 11 : maxLane >= 6 ? 12 : 15 };
}

/**
 * 轨道上的一个点：展开的波次里一步一个（step）；折起来的波次整个收成一个双圈（wave，第一张卡片折起来时连它底部的独立步骤一起）；
 * 手动收起的独立步骤子区收成一个（indep，平时不画，被选中那步的范围重叠命中时才显出双圈）。
 */
export interface RailItem {
  id: string;
  kind: "step" | "wave" | "indep";
  /** 折起来的波次的号；别的是 null。 */
  wave: number | null;
  steps: string[];
  /** 圆点中心的 y（从第一张波次卡片的上边算）。 */
  y: number;
  /** 圆点在第几条泳道。 */
  dot: number;
  /** 有后续时往下的竖线走哪条泳道（就是圆点那条）；没有后续是 null。 */
  trunk: number | null;
}

/** 两个点之间的一条线：折叠后同一对点之间的几条原始边合成一条（edges 留着，高亮时认链上的）。 */
export interface RailEdge {
  from: string;
  to: string;
  edges: GraphEdge[];
  /** 折叠后成了冗余、被约掉的跨波线里的原始边，改走这条线经过（高亮时一样认）。 */
  via: GraphEdge[];
}

export interface Rail {
  items: RailItem[];
  edges: RailEdge[];
  /** 每条步、每个折叠的波次归到哪个点。 */
  itemOf: Map<string, string>;
  /** 整条依赖链区域多高、轨道多宽（行里的字从这往右排）。 */
  height: number;
  width: number;
  metrics: { row: number; pad: number; lane: number };
  /** 手机端泳道太多、收成一列状态点：不画连线和重叠虚线，metrics 让各条泳道落在同一个 x。 */
  collapsed: boolean;
}

export function waveId(wave: number): string {
  return `wave:${wave}`;
}

/** 手动收起的独立步骤子区收成的那个点。 */
export const INDEP_ID = "indep:";

/**
 * 轨道布局：折起来的波次先收成一个点（商图，进出的边跟着收、同一对点只留一条，收完冗余的跨波线约掉），再从上到下分泳道：
 * 一个点的竖线占着它那条泳道，直到它最后一个后续；后续里正好是那最后一个的接着用这条（直着往下），别的挑最左边空着的。
 * 独立步骤放进第一张波次卡片底部的子区（先一条 RAIL.sub 高的标题条，展开时下面一步一行；收起时整个收成标题条上的一个点；
 * 第一张卡片折起来时一并收进它的双圈）；没有依赖链时独自一张卡片（标题栏 RAIL.head 高，收起就没有点）。
 * 独立步骤没有前后，分泳道时自然挑空着的，不跟穿过第一波往下走的竖线撞。同一输入结果一样；折叠前后泳道会左右换位，可以接受。
 */
export function railLayout(
  graph: Pick<Graph, "waves" | "edges"> & { independent?: readonly Slug[] },
  folded: ReadonlySet<WaveNo>,
  compact: boolean,
  indepShut = false,
): Rail {
  const base = railMetrics(compact, 0);
  const items = [] as RailItem[];
  const itemOf = new Map() as Map<string, string>;
  const loose = graph.independent ?? [];
  const rows = (steps: readonly Slug[], top: number): number => {
    let cursor = top;
    for (const s of steps) {
      items.push({ id: s, kind: "step", wave: null, steps: [s], y: cursor + base.row / 2, dot: 0, trunk: null });
      itemOf.set(s, s);
      cursor += base.row;
    }
    return cursor;
  };
  let y = 0;
  graph.waves.forEach((w, i) => {
    if (i) y += RAIL.gap;
    const inside = i === 0 ? loose : [];
    if (folded.has(w.wave)) {
      const id = waveId(w.wave);
      items.push({ id, kind: "wave", wave: w.wave, steps: [...w.steps, ...inside], y: y + RAIL.border + RAIL.head / 2, dot: 0, trunk: null });
      for (const s of [...w.steps, ...inside]) itemOf.set(s, id);
      y += RAIL.head + RAIL.border * 2;
      return;
    }
    let cursor = rows(w.steps, y + RAIL.border + RAIL.head);
    if (inside.length && indepShut) {
      items.push({ id: INDEP_ID, kind: "indep", wave: null, steps: [...inside], y: cursor + RAIL.sub / 2, dot: 0, trunk: null });
      for (const s of inside) itemOf.set(s, INDEP_ID);
      cursor += RAIL.sub;
    } else if (inside.length) cursor = rows(inside, cursor + RAIL.sub);
    y = cursor + RAIL.border;
  });
  if (!graph.waves.length && loose.length) y = (indepShut ? RAIL.border + RAIL.head : rows(loose, RAIL.border + RAIL.head)) + RAIL.border;

  const merged = new Map() as Map<string, RailEdge>;
  const children = new Map(items.map((it) => [it.id, [] as string[]]));
  const parents = new Map(items.map((it) => [it.id, [] as string[]]));
  for (const e of graph.edges) {
    const from = itemOf.get(e.from);
    const to = itemOf.get(e.to);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    let edge = merged.get(key);
    if (!edge) {
      edge = { from, to, edges: [], via: [] };
      merged.set(key, edge);
      children.get(from)!.push(to);
      parents.get(to)!.push(from);
    }
    edge.edges.push(e);
  }
  reduceQuotient(merged, children, parents);

  const index = new Map(items.map((it, i) => [it.id, i]));
  const byId = new Map(items.map((it) => [it.id, it]));
  /** 每条泳道的竖线要画到第几个点；null 是空着。 */
  const lanes = [] as (number | null)[];
  let maxLane = 0;
  items.forEach((item, i) => {
    for (let l = 0; l < lanes.length; l++) if (lanes[l] !== null && lanes[l]! < i) lanes[l] = null;
    let picked = -1;
    for (const p of parents.get(item.id)!) {
      const lane = byId.get(p)!.trunk;
      if (lane !== null && lanes[lane] === i) {
        picked = lane;
        break;
      }
    }
    if (picked < 0) picked = lanes.findIndex((v) => v === null);
    const kids = children.get(item.id)!;
    if (picked < 0) {
      picked = lanes.length;
      if (kids.length) lanes.push(null);
    }
    if (kids.length) {
      lanes[picked] = Math.max(...kids.map((k) => index.get(k)!));
      item.trunk = picked;
    }
    item.dot = picked;
    maxLane = Math.max(maxLane, picked, lanes.length - 1);
  });
  const collapsed = compact && maxLane >= COMPACT_MAX_LANES;
  const metrics = collapsed ? { ...railMetrics(compact, maxLane), pad: COLLAPSED.dot, lane: 0 } : railMetrics(compact, maxLane);
  return {
    items,
    edges: [...merged.values()],
    itemOf,
    height: y,
    width: collapsed ? COLLAPSED.width : metrics.pad + (maxLane + 1) * metrics.lane + 22,
    metrics,
    collapsed,
  };
}

/**
 * 商图的传递约简：步之间 pg 已经约简过，折叠收缩后才会冒出冗余（第 1 波的一步直连第 3 波，同时第 1 波经第 2 波也到第 3 波）。
 * 一条线的终点从起点的另一个后续也走得到就约掉，它的原始边挂到剩下那条路（照后续的先后找第一条）的每段线上，选中时整条路连着亮。
 * 没折叠时步的图本来就是约简过的，什么都不动；中间那波不连着的跨波线照实留着。
 */
function reduceQuotient(merged: Map<string, RailEdge>, children: Map<string, string[]>, parents: Map<string, string[]>): void {
  const reach = new Map() as Map<string, Set<Slug>>;
  const below = (id: string): Set<Slug> => {
    let out = reach.get(id);
    if (out) return out;
    out = new Set();
    reach.set(id, out);
    for (const k of children.get(id)!) {
      out.add(k);
      for (const d of below(k)) out.add(d);
    }
    return out;
  };
  const dropped = [...merged.values()].filter((e) => children.get(e.from)!.some((c) => c !== e.to && below(c).has(e.to)));
  for (const e of dropped) {
    merged.delete(edgeKey(e));
    children.set(e.from, children.get(e.from)!.filter((c) => c !== e.to));
    parents.set(e.to, parents.get(e.to)!.filter((p) => p !== e.from));
  }
  const path = (from: string, to: string): string[] | null => {
    if (from === to) return [to];
    for (const c of children.get(from)!) {
      if (c !== to && !below(c).has(to)) continue;
      const rest = path(c, to);
      if (rest) return [from, ...rest];
    }
    return null;
  };
  for (const e of dropped) {
    const hops = path(e.from, e.to)!;
    for (let i = 1; i < hops.length; i++) merged.get(`${hops[i - 1]}>${hops[i]}`)!.via.push(...e.edges);
  }
}

/** 第 lane 条泳道的 x。 */
export function laneX(rail: Pick<Rail, "metrics">, lane: number): number {
  return rail.metrics.pad + lane * rail.metrics.lane;
}

// ---------- 范围重叠虚线 ----------

/**
 * 范围重叠的竖虚线：一律按从轨道顶上算的同一张网格画（每 PITCH 像素一格，前 DASH 像素实），几段叠在同一列也对得齐，不叠成实线。
 * 同波或实时的主干离轨道右边 near、跨波的 far（两类并存时错开，横脚 tick 长，互不碰头；只有跨波时它也画在 near）。
 */
export const DASHES = { pitch: 8, dash: 4, near: 7, far: 17, tick: 5 } as const;

/** top 到 bottom 之间照全局网格切出的实段 [起, 止]：头尾截在 top、bottom 上，截没了的不给。 */
export function dashes(top: number, bottom: number): [number, number][] {
  const out = [] as [number, number][];
  for (let y = Math.floor(top / DASHES.pitch) * DASHES.pitch; y < bottom; y += DASHES.pitch) {
    const y0 = Math.max(top, y);
    const y1 = Math.min(bottom, y + DASHES.dash);
    if (y1 > y0) out.push([y0, y1]);
  }
  return out;
}

/** 把几段 [上, 下] 合并：按上沿排，跟前一段相接（隔 2 像素以内）或交叠的并成一段。 */
export function mergeSpans(spans: readonly (readonly [number, number])[]): [number, number][] {
  const out = [] as [number, number][];
  for (const [top, bottom] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && top <= last[1] + 2) last[1] = Math.max(last[1], bottom);
    else out.push([top, bottom]);
  }
  return out;
}

/**
 * 轨道上的范围重叠虚线要画什么：
 * - 底层 spans、ticks：同波或实时的重叠（不含 focus 自己的）合并后的竖段和两头横脚的 y（去重）；跨波的平时不画。
 * - near、far：focus 自己的直接重叠，各合成一条主干，数组是要伸横脚的 y（focus 和真正重叠的对方，由小到大、去重），没有是空。
 * - at：focus 所在的点的 y（横脚长一像素），没有 focus 是 null。
 * 两端按 rail.itemOf 落到点上：对方在折起来的波次或收起的独立子区里就连到那个点；两端落在同一个点上的不画。
 */
export interface OverlapLines {
  spans: [number, number][];
  ticks: number[];
  near: number[];
  far: number[];
  at: number | null;
}

export function overlapLines(rail: Pick<Rail, "items" | "itemOf">, graph: Pick<Graph, "overlaps">, focus: Slug | null): OverlapLines {
  const y = new Map(rail.items.map((it) => [it.id, it.y]));
  const spans = [] as [number, number][];
  const ticks = new Set() as Set<Px>;
  const near = new Set() as Set<Px>;
  const far = new Set() as Set<Px>;
  for (const o of graph.overlaps) {
    const [a, b] = o.steps.map((s) => rail.itemOf.get(s));
    if (a === undefined || b === undefined || a === b) continue;
    const ya = y.get(a)!;
    const yb = y.get(b)!;
    const close = o.same_wave || o.live_blocking;
    if (focus !== null && o.steps.includes(focus)) for (const v of [ya, yb]) (close ? near : far).add(v);
    else if (close) {
      spans.push([Math.min(ya, yb), Math.max(ya, yb)]);
      ticks.add(ya).add(yb);
    }
  }
  const sorted = (set: Set<Px>) => [...set].sort((p, q) => p - q);
  const at = focus === null ? undefined : rail.itemOf.get(focus);
  return { spans: mergeSpans(spans), ticks: sorted(ticks), near: sorted(near), far: sorted(far), at: at === undefined ? null : y.get(at)! };
}

/**
 * 桌面切到「依赖图」时项目那一栏（依赖图）和步骤详情的宽：不画需求栏；开着步骤详情时它并排在右边，
 * 给四成（至少 stepMin、最多 520），剩下的都给依赖图（至少 360，放不下照别的分栏横着滚）。
 */
export function graphWidths(avail: number, step: boolean, stepMin: number): { projectW: number; stepW: number } {
  const stepW = step ? Math.max(stepMin, Math.min(520, avail * 0.4)) : 0;
  return { projectW: Math.max(360, avail - stepW), stepW };
}
