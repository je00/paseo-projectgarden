// 词典：命名空间 parts（client/parts.tsx 几页共用的小件）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 项目行下面的活跃底行（ProjectActiveLines）：「进行中 N 步」、只有一步时读屏念步名；上线中点了开待上线清单（DeployingPress）。 */
  active: {
    runningOne: "In progress: {{name}}",
    running_one: "{{count}} step in progress",
    running_other: "{{count}} steps in progress",
    deployingPress: "Deploying. Open the deploy list",
  },
  /** 按项目算的事等着的是什么。 */
  waitingWhat: {
    configure: "No deploy method chosen yet",
    deploy_one: "{{count}} step to deploy",
    deploy_other: "{{count}} steps to deploy",
    deployAny: "Merged steps waiting to deploy",
  },
  /** 需求行、需求栏头的进展条「28/40」：读屏照 a11y 念全句。 */
  progress: {
    a11y: "{{done}} of {{total}} steps done",
    a11yMerged: "{{done}} of {{total}} steps done, {{merged}} to deploy",
  },
  badge: {
    a11y_one: "{{count}} item needs you",
    a11y_other: "{{count}} items need you",
  },
  button: {
    /** 按钮的读屏：「开工：步名」。 */
    a11y: "{{action}}: {{where}}",
    holder: "Session {{title}} is running. Open it",
    deployHolder: "Deploy session is running. Open it",
  },
  card: {
    stoppedSession: "“{{session}}” stopped at {{time}}",
    stoppedTime: "Stopped at {{time}}",
    showAll: "Show all",
    showLess: "Show less",
    stuckAt: "Stuck at:",
    blocking: "Blocking:",
    /** 待跟进的卡片底下：这件事挂的需求或步，点了过去。 */
    related: "Related:",
  },
  fold: {
    lines_one: "{{count}} line",
    lines_other: "{{count}} lines",
  },
  group: {
    a11yExpand: "{{title}}, expand",
    a11yCollapse: "{{title}}, collapse",
    a11yFolded: "{{title}}, {{summary}}, expand",
    a11yFoldedSelected: "{{title}}, {{summary}}, selected: {{selected}}, expand",
    a11yCollapseBottom: "Collapse {{title}}",
    expand: "Expand ›",
    collapse: "Collapse ⌄",
    collapseBottom: "Collapse ⌃",
    current: "Current: {{name}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  active: {
    runningOne: "进行中：{{name}}",
    running_one: "进行中 {{count}} 步",
    running_other: "进行中 {{count}} 步",
    deployingPress: "上线中，点了看待上线清单",
  },
  waitingWhat: {
    configure: "还没选上线方式",
    deploy_one: "{{count}} 步待上线",
    deploy_other: "{{count}} 步待上线",
    deployAny: "有已合并的步骤待上线",
  },
  progress: {
    a11y: "做完 {{done}} 步，共 {{total}} 步",
    a11yMerged: "做完 {{done}} 步，待上线 {{merged}} 步，共 {{total}} 步",
  },
  badge: {
    a11y_one: "待你处理 {{count}} 件",
    a11y_other: "待你处理 {{count}} 件",
  },
  button: {
    a11y: "{{action}}：{{where}}",
    holder: "会话{{title}}进行中，点了跳过去",
    deployHolder: "上线会话进行中，点了跳过去",
  },
  card: {
    stoppedSession: "「{{session}}」停于 {{time}}",
    stoppedTime: "停于 {{time}}",
    showAll: "看全文",
    showLess: "收起",
    stuckAt: "卡在：",
    blocking: "办完才能往下做：",
    related: "关联：",
  },
  fold: {
    lines_one: "{{count}} 行",
    lines_other: "{{count}} 行",
  },
  group: {
    a11yExpand: "{{title}}，展开",
    a11yCollapse: "{{title}}，收起",
    a11yFolded: "{{title}}，{{summary}}，展开",
    a11yFoldedSelected: "{{title}}，{{summary}}，当前选中：{{selected}}，展开",
    a11yCollapseBottom: "收起{{title}}",
    expand: "展开 ›",
    collapse: "收起 ⌄",
    collapseBottom: "收起 ⌃",
    current: "当前：{{name}}",
  },
};

export default { en, zh };
