// 词典：命名空间 graph（client/graph.tsx 项目那一栏的「依赖图」标签：节奏摘要、按需求筛选和需求选择层、依赖链和波次卡片、独立步骤子区、行上的字）。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 栏头标签（英文只写 Graph：三格在三栏布局的项目栏里放不下 Dependency Graph）。 */
  tab: "Graph",
  /** 旧版 pg 没给依赖图。 */
  oldPg: "This pg version has no dependency graph. Update pg to see it.",
  empty: "No unmerged steps right now.",
  /** 顶上的节奏摘要：一样一个名字，后面跟数。 */
  summary: {
    seats: "Parallel limit",
    startable: "Ready",
    waiting: "Needs you",
    waves: "Waves",
  },
  /** 按需求筛选：单行按钮（没筛时写全部需求和需求数）、选择层的标题、搜索框、清除、每条需求未合并几步、搜不到。 */
  filterAll: "All requirements ({{count}})",
  filterPick: "Filter by requirement",
  filterSearch: "Search requirements",
  filterClear: "Clear filter",
  filterSteps_one: "{{count}} unmerged",
  filterSteps_other: "{{count}} unmerged",
  filterNoMatch: "No requirement matches “{{query}}”",
  /** 筛选说明条：本需求几步、挡着它的跨需求前置几步，和带不带出它们的开关。 */
  filterWith: "This requirement: {{own}} · cross-requirement prerequisites: {{cross}}",
  filterWithout: "This requirement only: {{own}} ({{cross}} cross-requirement prerequisites hidden)",
  filterAlone: "This requirement only: {{own}} (no cross-requirement prerequisites)",
  crossToggle: "Include cross-requirement prerequisites ({{count}})",
  /** 筛选时带进来的别的需求的前置步，行上的小签。 */
  crossTag: "Cross-req prerequisite",
  /** 独立步骤：第一张波次卡片底部的子区（没有依赖链时独自一张卡片），标题条的徽章和说明。 */
  indep: "Independent",
  indepSub: "No prerequisites · parallel anytime",
  /** 依赖链那一块：标题、几步几波、一键折叠各波。 */
  chain: "Dependency chain",
  chainWaves_one: "{{count}} wave",
  chainWaves_other: "{{count}} waves",
  foldAll: "Fold waves",
  unfoldAll: "Unfold waves",
  /** 波次卡片的标题栏（几步并行只在两步以上时写）。 */
  wave: "Wave {{n}}",
  waveNow: "Moving in parallel now",
  waveAfter: "Unlocks after wave {{n}} prerequisites merge",
  waveRunning: "{{count}} in progress",
  waveReady: "{{count}} ready",
  waveParallel: "{{count}} in parallel",
  /** 成环的步：没法分波次，单独一块。 */
  cycle: "Dependency cycle",
  cycleHint: "These steps’ prerequisites form a loop. Run `pg plan check` to find it.",
  /** 行上：解锁几步、平时就标的互斥。 */
  unlocks: "unlocks {{count}}",
  mutex: "Exclusive",
  /** 手机端：副标题里等几步、泳道太多收起连线的提示、圆点原地高亮（读屏标签、顶上的轻条）和关联行的关系标（互斥沿用 mutex）。 */
  waits: "waits on {{count}}",
  collapsed: "Too many dependencies to draw lines · tap a dot to trace them",
  pinDot: "Highlight dependencies of {{name}}",
  unpinDot: "Stop highlighting {{name}}",
  pinned: "Highlighting: {{name}}",
  pinClear: "Clear",
  relation: {
    up: "Before",
    down: "After",
    far: "May overlap",
  },
  /** 行右边的状态字（别的照通用的步骤状态）。 */
  status: {
    overlap: "Scope overlap",
    full: "Limit reached",
    unclear: "Unclarified",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  tab: "依赖图",
  oldPg: "当前 pg 版本不提供依赖图，更新 pg 后即可查看。",
  empty: "目前没有未合并的步骤。",
  summary: {
    seats: "并行上限",
    startable: "可开工",
    waiting: "待你处理",
    waves: "依赖链波次",
  },
  filterAll: "全部需求 ({{count}})",
  filterPick: "按需求筛选",
  filterSearch: "搜索需求",
  filterClear: "清除筛选",
  filterSteps_one: "{{count}} 步未合并",
  filterSteps_other: "{{count}} 步未合并",
  filterNoMatch: "没有匹配「{{query}}」的需求",
  filterWith: "本需求 {{own}} 步 + 挡着它的跨需求前置 {{cross}} 步",
  filterWithout: "仅本需求 {{own}} 步（已隐藏 {{cross}} 步跨需求前置）",
  filterAlone: "仅本需求 {{own}} 步（无跨需求前置）",
  crossToggle: "带出跨需求前置（{{count}}）",
  crossTag: "跨需求前置",
  indep: "独立",
  indepSub: "无前置 · 随时可并行",
  chain: "依赖链",
  chainWaves_one: "共 {{count}} 波",
  chainWaves_other: "共 {{count}} 波",
  foldAll: "折叠各波",
  unfoldAll: "展开各波",
  wave: "第 {{n}} 波",
  waveNow: "当前并行推进",
  waveAfter: "等第 {{n}} 波前置合并解锁",
  waveRunning: "进行中 {{count}}",
  waveReady: "可开工 {{count}}",
  waveParallel: "{{count}} 步并行",
  cycle: "依赖成环",
  cycleHint: "这几步的前置绕成了环，运行 `pg plan check` 查找。",
  unlocks: "解锁 {{count}} 步",
  mutex: "互斥",
  waits: "等 {{count}} 步",
  collapsed: "依赖较多，已收起连线 · 点圆点看上下游",
  pinDot: "高亮「{{name}}」的上下游",
  unpinDot: "取消高亮「{{name}}」",
  pinned: "已高亮：{{name}}",
  pinClear: "清除",
  relation: {
    up: "前置",
    down: "后续",
    far: "潜在重叠",
  },
  status: {
    overlap: "范围重叠",
    full: "并行已满",
    unclear: "需求未澄清",
  },
};

export default { en, zh };
