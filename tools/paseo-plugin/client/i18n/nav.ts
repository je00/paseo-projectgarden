// 词典：命名空间 nav。插件登记的屏幕、侧栏项、设置页和工作区角标的标题（index.client.tsx）、侧栏「项目」行尾进行中、等你回话会话数的读法，设置页的标签标题各页自己也用；
// 行尾阶段图标弹出的进行中菜单（client/sidebar-runs.tsx）；工作区徽标和顶栏按钮的字（client/session-badge.ts）。
import type { Mirror } from "./mirror";

const en = {
  projects: "Projects",
  /** 侧栏「项目」行尾按阶段的进行中会话数（读屏、悬停说明）。 */
  running: {
    promote_one: "{{count}} planning session running",
    promote_other: "{{count}} planning sessions running",
    develop_one: "{{count}} step session running",
    develop_other: "{{count}} step sessions running",
    deploy_one: "{{count}} project deploying",
    deploy_other: "{{count}} projects deploying",
    release_one: "{{count}} release setup session running",
    release_other: "{{count}} release setup sessions running",
  },
  /** 侧栏「项目」行尾按阶段等你回话（提问卡、等批准）的会话数（读屏、悬停说明）；both 是同一类又有进行中的（running 是上面那句）。 */
  waiting: {
    promote_one: "{{count}} planning session needs your reply",
    promote_other: "{{count}} planning sessions need your reply",
    develop_one: "{{count}} step session needs your reply",
    develop_other: "{{count}} step sessions need your reply",
    deploy_one: "{{count}} deploy needs your reply",
    deploy_other: "{{count}} deploys need your reply",
    release_one: "{{count}} release setup session needs your reply",
    release_other: "{{count}} release setup sessions need your reply",
    both_one: "{{running}}, {{count}} needs your reply",
    both_other: "{{running}}, {{count}} need your reply",
  },
  /** 悬停（桌面）、点（手机、窄屏、触屏）行尾阶段图标弹出的进行中菜单（client/sidebar-runs.tsx）。 */
  runs: {
    /** 菜单头：哪个阶段在进行中。 */
    head: {
      promote: "Planning in progress",
      develop: "Steps in progress",
      deploy: "Deploying",
      release: "Release setup in progress",
    },
    /** 抽屉顶上切阶段的标签。 */
    tab: {
      promote: "Planning",
      develop: "Steps",
      deploy: "Deploying",
      release: "Release",
    },
    /** 手机抽屉顶栏：多个阶段在进行中时。 */
    drawerTitle: "Running sessions",
    /** 手机抽屉顶栏：只一个阶段时，阶段头加条数。 */
    singleTitle: "{{head}} · {{count}}",
    open: "Open ›",
    openA11y: "Open {{project}} on the board",
    groupA11y: "{{project}}, {{count}} running. Tap to collapse or expand.",
    groupWaitA11y: "{{project}}, {{count}} in total, {{waiting}} waiting for your reply. Tap to collapse or expand.",
    terminal: "Terminal",
    sessionA11y: "{{title}}. Opens the session.",
    waitingA11y: "{{title}}, {{status}}. Opens the session.",
    terminalA11y: "{{title}}, running in a terminal. Opens it on the board.",
    pending_one: "{{count}} step to deploy",
    pending_other: "{{count}} steps to deploy",
    inline: "Deploying during auto-advance · {{pending}}",
    deploying: "Deploy session",
    cliDeploy: "Deploying from the command line",
  },
  settings: {
    general: "General",
    models: "Model table",
    sync: "Plan sync",
    health: "Test health",
    how: "How it works",
  },
  /** 设置页上那排标签（窄屏五个要放得下，英文用短名；页里提到它们用 settings.*）。 */
  tabs: {
    general: "General",
    models: "Models",
    sync: "Sync",
    health: "Health",
    how: "How it works",
  },
  /** 侧栏工作区那一行的徽标：title 是「显示」菜单里的开关名，其余给读屏（先念状态，再念去哪）。 */
  needBadge: {
    title: "Work sessions",
    label: "Requirement: {{title}}. Opens this requirement.",
    labelStep: "Requirement: {{title}}. Opens step “{{step}}”.",
    labelDeploy: "Deploy list. Opens it.",
    labelProject: "{{title}} in {{project}}. Opens the project.",
    withState: "{{state}}. {{what}}",
    tone: {
      danger: "Error",
      warning: "Needs you",
      info: "In progress",
      success: "Landed, can archive",
      muted: "Idle",
    },
  },
  /** 落到项目页的会话在徽标上写的任务名。 */
  badge: {
    task: {
      interactive: "Interactive planning",
      organize: "Auto-organize",
      advance: "Auto-advance",
      group: "Group & promote",
      promote: "Promote",
      clarify: "Clarify",
      detail: "Detail",
      discuss: "Discuss",
      triage: "Triage",
      digest: "Digest",
      review: "Review",
      sync: "Plan sync",
      configure: "Deploy setup",
      configureRelease: "Release setup",
      health: "Test health",
      initialCommit: "Initial commit",
    },
  },
  /** 对话顶栏的按钮：label 跟看板栏名一个词，title 说清去哪（窄屏进菜单只显示 title）。「待部署」不写成「部署」，免得当成点了就部署。 */
  header: {
    step: "Step",
    req: "Requirement",
    deploy: "To deploy",
    project: "Project",
    title: "Projects · {{name}}",
    projectTask: "{{project}} · {{task}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  projects: "项目",
  running: {
    promote_one: "立项与规划进行中 {{count}} 个",
    promote_other: "立项与规划进行中 {{count}} 个",
    develop_one: "步骤开发进行中 {{count}} 个",
    develop_other: "步骤开发进行中 {{count}} 个",
    deploy_one: "部署中 {{count}} 个",
    deploy_other: "部署中 {{count}} 个",
    release_one: "配发布方式进行中 {{count}} 个",
    release_other: "配发布方式进行中 {{count}} 个",
  },
  waiting: {
    promote_one: "立项与规划等你回话 {{count}} 个",
    promote_other: "立项与规划等你回话 {{count}} 个",
    develop_one: "步骤开发等你回话 {{count}} 个",
    develop_other: "步骤开发等你回话 {{count}} 个",
    deploy_one: "部署等你回话 {{count}} 个",
    deploy_other: "部署等你回话 {{count}} 个",
    release_one: "配发布方式等你回话 {{count}} 个",
    release_other: "配发布方式等你回话 {{count}} 个",
    both_one: "{{running}}，等你回话 {{count}} 个",
    both_other: "{{running}}，等你回话 {{count}} 个",
  },
  runs: {
    head: {
      promote: "立项与规划进行中",
      develop: "步骤开发进行中",
      deploy: "部署中",
      release: "配发布方式进行中",
    },
    tab: {
      promote: "立项规划",
      develop: "步骤开发",
      deploy: "部署中",
      release: "发布",
    },
    drawerTitle: "进行中会话",
    singleTitle: "{{head}} · {{count}}",
    open: "打开 ›",
    openA11y: "在看板上打开{{project}}",
    groupA11y: "{{project}}，进行中 {{count}} 个，点了收起或展开",
    groupWaitA11y: "{{project}}，共 {{count}} 个，其中等你回话 {{waiting}} 个，点了收起或展开",
    terminal: "终端运行",
    sessionA11y: "{{title}}，点了跳到会话",
    waitingA11y: "{{title}}，{{status}}，点了跳到会话",
    terminalA11y: "{{title}}，在终端里跑，点了到看板上看",
    pending_one: "待部署 {{count}} 步",
    pending_other: "待部署 {{count}} 步",
    inline: "自动推进顺手部署 · {{pending}}",
    deploying: "部署会话",
    cliDeploy: "命令行部署中",
  },
  settings: {
    general: "通用",
    models: "模型表",
    sync: "计划同步",
    health: "测试健康",
    how: "怎么运转",
  },
  tabs: {
    general: "通用",
    models: "模型表",
    sync: "计划同步",
    health: "测试健康",
    how: "怎么运转",
  },
  needBadge: {
    title: "工作会话",
    label: "所属需求：{{title}}，点了回到这条需求",
    labelStep: "所属需求：{{title}}，点了开步骤「{{step}}」",
    labelDeploy: "待部署清单，点了打开",
    labelProject: "{{project}}的{{title}}，点了打开这个项目",
    withState: "{{state}}。{{what}}",
    tone: {
      danger: "出错",
      warning: "等你处理",
      info: "进行中",
      success: "已落地，可归档",
      muted: "空闲",
    },
  },
  badge: {
    task: {
      interactive: "当面规划",
      organize: "自动整理",
      advance: "自动推进",
      group: "归类立项",
      promote: "立项",
      clarify: "澄清",
      detail: "细化",
      discuss: "讨论",
      triage: "分流",
      digest: "消化",
      review: "复盘",
      sync: "计划同步",
      configure: "部署配置",
      configureRelease: "发布配置",
      health: "测试健康",
      initialCommit: "初始提交",
    },
  },
  header: {
    step: "步骤",
    req: "需求",
    deploy: "待部署",
    project: "项目",
    title: "看板 · {{name}}",
    projectTask: "{{project}} · {{task}}",
  },
};

export default { en, zh };
