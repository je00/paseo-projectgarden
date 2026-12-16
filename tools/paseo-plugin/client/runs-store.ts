// 侧栏「项目」行尾进行中菜单（桌面悬浮、手机底部抽屉，client/sidebar-runs.tsx）能离线测的几样：悬停开合和收起计时，
// 行尾图标三态的配色和悬浮高亮、行宽放不下时只留图标，手机抽屉的开合、停在哪个阶段和顶栏标题，项目分组收起的键，菜单每一行写什么，点会话行走缓存的导航还是开跳转屏接力（client/jump.tsx）。
// 不引 react、react-native，离线测试直接引。
import { type Layers, stepRowsOf } from "../shared/board";
import { reqTitle } from "./detail";
import type { I18n, Lang } from "./i18n";
import { type RunItem, type RunStage, RUN_STAGES, type StageCounts, type StageItems, type StageTally, type Target } from "./live";

type T = Pick<I18n, "t">;

// ---------- 悬停开合 ----------

/** 指针离开图标和菜单后过这么久收起（探路实测 150–180ms 之间不闪）。 */
export const CLOSE_MS = 160;

/** 菜单贴着的那一行在窗口里的位置（measureInWindow 量的）。 */
export interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HoverState {
  stage: RunStage | null;
  anchor: Anchor | null;
}

/** 排一个 ms 后跑的 fn，返回取消的函数（测试换成手动放的）。 */
export type Later = (fn: () => void, ms: number) => () => void;

const realLater: Later = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

const CLOSED: HoverState = { stage: null, anchor: null };

/**
 * 桌面悬浮菜单的开合：进图标就开（换阶段即时换），离开图标、菜单都排一次收起，到点时指针既不在图标上、也不在菜单上才收。
 * 不靠进出的先后：实测「进菜单」比「出图标」先到，横滑时「进下一个图标」也可能比「出上一个」先到，所以记的是指针在哪个图标上。
 */
export function createRunsHover(later: Later = realLater) {
  let state = CLOSED;
  let icon: RunStage | null = null;
  let menu = false;
  let cancel: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const set = (next: HoverState) => {
    if (next.stage === state.stage && next.anchor === state.anchor) return;
    state = next;
    for (const fn of listeners) fn();
  };
  const stop = () => {
    cancel?.();
    cancel = null;
  };
  const schedule = () => {
    stop();
    cancel = later(() => {
      cancel = null;
      if (icon === null && !menu) set(CLOSED);
    }, CLOSE_MS);
  };
  return {
    get: (): HoverState => state,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    enterIcon(stage: RunStage, anchor: Anchor) {
      icon = stage;
      stop();
      set({ stage, anchor });
    },
    leaveIcon(stage: RunStage) {
      if (icon === stage) icon = null;
      schedule();
    },
    enterMenu() {
      menu = true;
      stop();
    },
    leaveMenu() {
      menu = false;
      schedule();
    },
    /** 马上收（点了行、该阶段归零）。 */
    close() {
      stop();
      icon = null;
      menu = false;
      set(CLOSED);
    },
  };
}

// ---------- 手机抽屉 ----------

export interface DrawerState {
  open: boolean;
  /** 点的、切到的阶段；关了也记着（宽屏触屏弹层只切不开）。 */
  stage: RunStage | null;
}

/** 手机、窄屏的进行中抽屉（client/sidebar-runs.tsx RunsDrawerHost）开没开、停在哪个阶段；宽屏触屏弹层也从这里读阶段。 */
export function createRunsDrawer() {
  let state: DrawerState = { open: false, stage: null };
  const listeners = new Set<() => void>();
  const set = (next: DrawerState) => {
    if (next.open === state.open && next.stage === state.stage) return;
    state = next;
    for (const fn of listeners) fn();
  };
  return {
    get: (): DrawerState => state,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** 点了行尾图标：开在这个阶段。 */
    open: (stage: RunStage) => set({ open: true, stage }),
    /** 顶上切标签、宽屏触屏开弹层前：只换阶段。 */
    select: (stage: RunStage) => set({ open: state.open, stage }),
    close: () => set({ open: false, stage: state.stage }),
  };
}

// ---------- 阶段 ----------

/** 有进行中的阶段，照行尾的先后。 */
export function activeStages(counts: StageCounts): RunStage[] {
  return RUN_STAGES.filter((stage) => counts[stage] > 0);
}

/** 抽屉此刻停在哪：点的那个还有就是它，归零了换成头一个还有的，全空是 null。 */
export function shownStage(wanted: RunStage | null, counts: StageCounts): RunStage | null {
  if (wanted && counts[wanted] > 0) return wanted;
  return activeStages(counts)[0] ?? null;
}

/** 手机抽屉顶栏：只一个阶段在进行中写「步骤开发进行中 · 2」（正文不再画阶段小标题），多个写「进行中会话」（下面是阶段标签）。 */
export function drawerTitle(i18n: T, stage: RunStage, counts: StageCounts): string {
  if (activeStages(counts).length > 1) return i18n.t("nav.runs.drawerTitle");
  return i18n.t("nav.runs.singleTitle", { head: i18n.t(`nav.runs.head.${stage}`), count: counts[stage] });
}

/** 行尾图标、数的某一处用阶段色（stage）还是警告橙（warning）。 */
export type TallyTone = "stage" | "warning";

/**
 * 行尾一类的三态：只在跑是阶段色转圈、阶段色图标和数；只等回话是不转的静态警告橙细环、警告橙图标和数；
 * 都有是阶段色转圈包警告橙图标、警告橙数。
 */
export function tallyLook(tally: StageTally): { ring: TallyTone; glyph: TallyTone; text: TallyTone; spinning: boolean } {
  if (tally.waiting === 0) return { ring: "stage", glyph: "stage", text: "stage", spinning: true };
  const spinning = tally.running > 0;
  return { ring: spinning ? "stage" : "warning", glyph: "warning", text: "warning", spinning };
}

// ---------- 行尾排不排得下个数 ----------

/** 行尾一类外壳的左右内距：带数时 4；只留图标时收到 1，三类都在、侧栏最窄（行宽 199）时中文「项目」也放得下。 */
export const SHELL_PAD = { counts: 4, icons: 1 } as const;
/** 一类外壳除内距外的宽：边 1×2、转圈环 18（client/sidebar-runs.tsx SHELL）。 */
const RING_W = 20;
/** 带个数时每类多出来的：环和数的间距 3，加每位数的宽（12 号半粗等宽数字，网页端量的 7.91）。 */
const NUM_GAP = 3;
const DIGIT_W = 8;
/** 类与类的间距。 */
const STAGE_GAP = 2;
/** 行尾进行中指示以外：和记想法按钮的间距 6、按钮 22（index.client.tsx BoardItem）。 */
const TRAIL_REST = 28;

/**
 * 宿主「项目」行除了行尾要留的宽：外层左右内距 8×2、按钮左右内距 8×2、列表图标 14、图标和字的间距 8、行尾槽右内距 8，共 62，
 * 再加标签字宽（14 号：「项目」27.8、“Projects” 52.8）。测试实例网页端量的，宿主语言跟插件界面语言一致时。
 */
const ROW_RESERVE: Readonly<Record<Lang, number>> = { "zh-CN": 90, en: 115 };

/** 「项目」行要多宽才不挤：留给宿主和标签的，加行尾（各类图标，withCounts 时连数，再加记想法按钮）。 */
export function rowNeeds(totals: readonly number[], withCounts: boolean, lang: Lang): number {
  const pad = withCounts ? SHELL_PAD.counts : SHELL_PAD.icons;
  const shells = totals.reduce((sum, n) => sum + RING_W + pad * 2 + (withCounts ? NUM_GAP + String(n).length * DIGIT_W : 0), 0);
  return ROW_RESERVE[lang] + TRAIL_REST + shells + STAGE_GAP * Math.max(totals.length - 1, 0);
}

/**
 * 行尾写不写个数：「项目」行（宿主不给侧栏宽，照这一行 onLayout 量的宽）放得下带数的行尾就写，放不下只留图标、个数去悬停的菜单头和读屏说明里看。
 * 只看行宽和各类个数，不看画出来的行尾，切了不会反过来改行宽，拖动侧栏不来回抖。还没量到行宽时照旧写个数。
 */
export function showRunCounts(rowWidth: number | null, totals: readonly number[], lang: Lang): boolean {
  return rowWidth === null || rowWidth >= rowNeeds(totals, true, lang);
}

/** 行尾哪个图标亮悬浮高亮：宽屏、菜单开着的那个阶段还有进行中才亮（跟桌面悬浮菜单同一份状态），窄屏、归零、没开是 null。 */
export function activeHoverStage(hoverStage: RunStage | null, compact: boolean, counts: StageCounts): RunStage | null {
  return !compact && hoverStage !== null && counts[hoverStage] > 0 ? hoverStage : null;
}

/** 悬浮高亮的色调：运行蓝、成功绿、警告橙。 */
export type HoverTone = "info" | "merged" | "warning";

/** 悬浮高亮的色调：有等回话的跟警告橙，部署、发布是成功绿，规划和开发是运行蓝。 */
export function stageHoverTone(stage: RunStage, waiting = false): HoverTone {
  if (waiting) return "warning";
  return stage === "deploy" || stage === "release" ? "merged" : "info";
}

// ---------- 项目分组收起 ----------

/** 收起的键：「阶段/项目 id」。 */
export function runGroupKey(stage: RunStage, project: string): string {
  return `${stage}/${project}`;
}

/** 点了组头：收起的展开，展开的收起；顺手清掉已不在看板上的项目的键（projects 是看板上的项目 id）。 */
export function toggleRunGroup(collapsed: readonly string[], key: string, projects: readonly string[]): string[] {
  const kept = collapsed.filter((k) => k !== key && projects.includes(k.slice(k.indexOf("/") + 1)));
  return collapsed.includes(key) ? kept : [...kept, key];
}

// ---------- 菜单里的行 ----------

export interface RunRow {
  key: string;
  title: string;
  /** 第二行；没有可写的是 null。 */
  sub: string | null;
  /** 第二行前面的短签（规划的任务类型）。 */
  tag: string | null;
  terminal: boolean;
  agentId: string | null;
  target: Target;
  /** 等你回话（菜单里置顶、警告橙）；askCount 是提问卡待答几题（等批准是 null）；jumpAgentId 是点了跳进去的会话。 */
  waiting: boolean;
  askCount: number | null;
  jumpAgentId: string | null;
}

export interface RunGroup {
  project: string;
  name: string;
  rows: RunRow[];
  /** 组里等回话的条数（收起时组头照它标警告橙）。 */
  waiting: number;
}

/** 会话标题开头的项目名（「项目管理 侧栏…」，后面跟空格或分隔号的）去掉：组头已经写了项目名。 */
export function withoutProject(title: string, name: string): string {
  const rest = name && title.startsWith(name) ? title.slice(name.length) : "";
  const cut = rest.replace(/^[\s·:\uFF1A\-—|]+/, "");
  return cut && cut !== rest ? cut : title;
}

/** 规划会话的任务类型 → nav.badge.task 的键（带连字符的写成驼峰：initial-commit → initialCommit）。 */
function taskKey(task: string): string {
  return task.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** 任务名（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type TaskKey = string;
const TASKS: ReadonlySet<TaskKey> = new Set([
  "interactive", "organize", "advance", "group", "promote", "clarify", "detail", "triage", "digest", "discuss",
  "review", "sync", "configure", "configureRelease", "release", "health", "initialCommit",
]);

function taskName(i18n: T, task: string | null): string | null {
  if (!task || !TASKS.has(taskKey(task))) return null;
  return i18n.t(`nav.badge.task.${taskKey(task)}` as never);
}

function stepTitle(data: Layers, project: string, step: string): string {
  return stepRowsOf(data.project_details.find((p) => p.id === project)).find((s) => s.step === step)?.name ?? step;
}

/**
 * 一条进行中写成两行：开发步写步名、所属需求（零碎修补）；规划写需求名或任务名，第二行是任务类型短签加去掉项目名的会话标题；
 * 部署写部署会话（命令行部署写「命令行部署」），第二行是待部署几步、顺手部署。
 */
export function runRow(i18n: T, item: RunItem, data: Layers, name: string): RunRow {
  const { terminal, agentId, waiting, askCount, jumpAgentId } = item;
  const base = { terminal, agentId, target: item.target, waiting, askCount, jumpAgentId };
  const session = (title: string | null) => (title ? withoutProject(title, name) : null);
  if (item.stage === "develop") {
    return { ...base, key: `${item.project}/${item.step}`, title: stepTitle(data, item.project, item.step), sub: reqTitle(i18n, item.project, item.req, data), tag: null };
  }
  if (item.stage === "deploy") {
    const pending = i18n.t("nav.runs.pending", { count: item.pending });
    return {
      ...base,
      key: item.project,
      title: session(item.title) ?? i18n.t(item.terminal ? "nav.runs.cliDeploy" : "nav.runs.deploying"),
      sub: item.inline ? i18n.t("nav.runs.inline", { pending }) : pending,
      tag: null,
    };
  }
  const task = taskName(i18n, item.task);
  const target = item.target;
  const title = target.kind === "project" ? (task ?? name) : target.kind === "deploy" ? i18n.t("common.noun.deployList") : reqTitle(i18n, target.project, target.req, data);
  const sub = session(item.title);
  return { ...base, key: item.agentId ?? title, title, sub, tag: target.kind === "project" ? null : task };
}

/** 一个阶段的菜单：照项目先后（order 是排好的项目 id，排不上的接在后面）分组，组里等回话的在前，同档照原先后。 */
export function runGroups(i18n: T, stage: RunStage, items: StageItems, data: Layers, order: readonly string[]): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  for (const item of items[stage]) {
    let group = groups.get(item.project);
    if (!group) {
      const name = data.projects.find((p) => p.id === item.project)?.name ?? item.project;
      group = { project: item.project, name, rows: [], waiting: 0 };
      groups.set(item.project, group);
    }
    group.rows.push(runRow(i18n, item, data, group.name));
    if (item.waiting) group.waiting++;
  }
  for (const group of groups.values()) group.rows.sort((a, b) => Number(b.waiting) - Number(a.waiting));
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? order.length : at;
  };
  return [...groups.values()].sort((a, b) => rank(a.project) - rank(b.project));
}

// ---------- 跳到会话 ----------

/** 宿主给插件屏幕的导航（PluginScreenProps.navigation）里用得着的那一样。 */
export interface AgentNavigation {
  openAgent(input: { agentId: string }): void;
}

/** 跳转屏的参数：目标会话、项目（接力不成时开它的项目页）和一次性的 at。 */
export interface RelayParams {
  agent: string;
  project: string;
  at: string;
}

/** 接力挂着超过这么久还没跳走（宿主没给导航、跳不动），改开「项目」页。 */
export const RELAY_GIVE_UP_MS = 1500;

/**
 * 从侧栏（拿不到 navigation）跳到 Paseo 会话：插件屏幕渲染时把它的 navigation 交过来（note），离开那一页后照样能用；
 * 还没交过（冷启动后没开过插件屏幕）就开跳转屏（relay），跳转屏挂上时交出 navigation 并跳。同一对 agent@at 只接力一次。
 */
export function createJumper(relay: (params: RelayParams) => void, now: () => number = Date.now) {
  let navigation: AgentNavigation | null = null;
  let done: string | null = null;
  return {
    note(next: AgentNavigation | null | undefined) {
      if (next) navigation = next;
    },
    /** 跳；走的哪条路给测试看。 */
    open(agentId: string, project: string): "direct" | "relay" {
      if (navigation) {
        navigation.openAgent({ agentId });
        return "direct";
      }
      relay({ agent: agentId, project, at: String(now()) });
      return "relay";
    },
    /** 跳转屏挂上：这一对没办过就跳，返回办没办（没导航、办过的不办）。 */
    relayed(params: Partial<RelayParams>): boolean {
      const key = params.agent && params.at ? `${params.agent}@${params.at}` : null;
      if (!key || key === done || !navigation || !params.agent) return false;
      done = key;
      navigation.openAgent({ agentId: params.agent });
      return true;
    },
  };
}
