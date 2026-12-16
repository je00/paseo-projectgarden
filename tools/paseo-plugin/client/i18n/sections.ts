// 词典：命名空间 sections（client/sections.ts：项目进度、图标条名片、折叠栏、步骤详情那句「现在」）。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** none：项目进度没有需求时那句（项目栏头、左栏、名片、手机总览）；allDone：需求全办完的项目在图标条名片上那句（projectSummary）。 */
  head: {
    none: "No requirements yet",
    allDone: "All requirements completed",
  },
  /**
   * 项目进度（projectProgressText、projectProgressTip）：主「53/66 reqs」、辅「180 steps」；悬停细账两行的行名、做完、待部署、末尾总数；
   * sep 是读屏把两行连起来的分隔。
   */
  progress: {
    reqs_one: "{{done}}/{{count}} req",
    reqs_other: "{{done}}/{{count}} reqs",
    steps_one: "{{count}} step",
    steps_other: "{{count}} steps",
    reqsLabel: "Requirements",
    stepsLabel: "Steps",
    live: "Deployed {{count}}",
    completed: "Completed {{count}}",
    toDeploy: "To deploy {{count}}",
    released: "Released {{count}}",
    toRelease: "To release {{count}}",
    /** 部署、发布都开的四段条读屏念的（client/parts.tsx progressA11y）。 */
    a11yStages: "{{done}} of {{total}} steps done, {{merged}} to deploy, {{release}} to release",
    reqsTotal: "{{count}} total",
    stepsTotal: "{{count}} total",
    sep: "; ",
  },
  /** 图标条名片上的一句（projectSummary）。 */
  summary: {
    waiting_one: "{{count}} item needs you",
    waiting_other: "{{count}} items need you",
    running_one: "{{count}} step in progress",
    running_other: "{{count}} steps in progress",
    idle: "No steps in progress",
    zeroCommit: "Needs an initial commit",
  },
  /**
   * 需求栏栏头三段条：其余那段的名（rest，不部署的项目 restNoDeploy）、一段念的那句（partText，做完那段后面再接「 · last 11-29」）、
   * 悬浮的动作提示（partHint）、筛着时吸顶那条（filterLine）和它的按钮（clear，退出筛选只此一处）。
   */
  bar: {
    rest: "Not merged",
    restNoDeploy: "Not completed",
    /** 部署、发布都开的四段条中间两段的名。 */
    toDeploy: "To deploy",
    toRelease: "To release",
    text: "{{name}}: {{steps}}",
    hint: {
      filter: "Click to filter",
      clear: "Click again to clear the filter",
      switch: "Click to switch the filter",
    },
    only: "Only {{name}}: {{count}}/{{total}} steps",
    clear: "Show all ×",
    a11yClear: "Clear the filter and show all steps",
  },
  /** 折叠栏上一句（foldSummary）。 */
  fold: {
    requirements_one: "{{count}} requirement",
    requirements_other: "{{count}} requirements",
    /** 落地段里有零碎修补时：需求和零碎修补一起数。 */
    items_one: "{{count}} item",
    items_other: "{{count}} items",
    steps_one: "{{count}} step",
    steps_other: "{{count}} steps",
    last: "{{what}} · last {{day}}",
  },
  /** 步骤详情的一句「现在」（stepNow、mergedNow）：前面带颜色的词另出，这里是后半句。 */
  now: {
    stop: ".",
    whySep: "; ",
    notStarted: "Not started",
    notYet: "Not time to start yet",
    commits_one: "{{count}} commit on the branch",
    commits_other: "{{count}} commits on the branch",
    lastAt: " (last at {{time}})",
    noCommits: "no commits on the branch yet",
    noCommitsPlan_one: "no commits on the branch yet ({{count}} plan commit on main is listed below)",
    noCommitsPlan_other: "no commits on the branch yet ({{count}} plan commits on main are listed below)",
    noCommitsMain_one: "no commits on the branch yet (the {{count}} below was committed straight to main)",
    noCommitsMain_other: "no commits on the branch yet (the {{count}} below were committed straight to main)",
    mergedAt: ": merged into main on {{day}}.",
    deployedAt: ": deployed on {{day}}.",
    /** 要发布的步：到终点写哪天发布（有版本带版本）；已部署、已合并（不用部署）的写还没发布。 */
    releasedAt: ": released on {{day}}.",
    releasedAtVersion: ": released in {{version}} on {{day}}.",
    deployedOnRelease: ": deployed on {{day}}, not released yet.",
    mergedOnRelease: ", merged into main on {{day}}, not released yet.",
    notReleased: ", not released yet.",
    mergedDeploying: ", deploying now.",
    mergedOn: ", merged into main on {{day}}, not deployed yet.",
    mergedNotLive: ", not deployed yet.",
    mergeFailed: ", merge failed",
    busy: ": a session is working on it, {{branch}}, not merged yet{{failed}}.",
    wait: ": the session needs your reply, {{branch}}.",
    cantResume: " Can't resume yet.",
    pausedAt: " ({{time}})",
    pausedWhy: "{{at}}: {{reason}} No session is running, {{branch}}{{failed}}.{{blocked}}",
    paused: "{{at}}: no session is running, {{branch}}{{failed}}.{{blocked}}",
    idle: ": no session is running, {{branch}}{{failed}}.{{blocked}}",
    finished: ": the session finished this turn, {{branch}}, not merged yet{{failed}}.",
    sessionIdle: ": a session is still open but not running, {{branch}}, not merged yet{{failed}}.",
    orphan: ": the original session has ended (archived or exited); the branch and worktree remain and nobody is working on it, {{branch}}{{failed}}.{{blocked}}",
    detailedBy: ". To be detailed by “{{name}}”; once that merges, detail this step if anything is still missing.",
    detailedByMany:
      ". To be detailed by “{{name}}” and others ({{count}} steps); once they merge, detail this step if anything is still missing.",
    detailAfter: ". {{after}}; detail it after that.",
    readyBlocked: ", blocked for now.",
    readyOk: ", ready to start.",
    candidate: ". Registered by a session; not under a requirement yet.",
    why: ". {{why}}.",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  head: {
    none: "还没有需求",
    allDone: "需求都已完成",
  },
  progress: {
    reqs_one: "{{done}}/{{count}} 需求",
    reqs_other: "{{done}}/{{count}} 需求",
    steps_one: "{{count}} 步",
    steps_other: "{{count}} 步",
    reqsLabel: "需求",
    stepsLabel: "步骤",
    live: "已部署 {{count}}",
    completed: "已完成 {{count}}",
    toDeploy: "待部署 {{count}}",
    released: "已发布 {{count}}",
    toRelease: "待发布 {{count}}",
    a11yStages: "做完 {{done}} 步，待部署 {{merged}} 步，待发布 {{release}} 步，共 {{total}} 步",
    reqsTotal: "共 {{count}} 条",
    stepsTotal: "共 {{count}} 步",
    sep: "；",
  },
  summary: {
    waiting_one: "待你处理 {{count}} 件",
    waiting_other: "待你处理 {{count}} 件",
    running_one: "进行中 {{count}} 步",
    running_other: "进行中 {{count}} 步",
    idle: "没有步骤进行中",
    zeroCommit: "待建初始提交",
  },
  bar: {
    rest: "未合并",
    restNoDeploy: "未完成",
    toDeploy: "待部署",
    toRelease: "待发布",
    text: "{{name}} {{steps}}",
    hint: {
      filter: "点击筛选",
      clear: "再点取消筛选",
      switch: "点击切换筛选",
    },
    only: "仅看{{name}} {{count}}/{{total}} 步",
    clear: "显示全部 ×",
    a11yClear: "取消筛选，显示全部步骤",
  },
  fold: {
    requirements_one: "{{count}} 条",
    requirements_other: "{{count}} 条",
    items_one: "{{count}} 条",
    items_other: "{{count}} 条",
    steps_one: "{{count}} 步",
    steps_other: "{{count}} 步",
    last: "{{what}} · 最后 {{day}}",
  },
  now: {
    stop: "。",
    whySep: "；",
    notStarted: "还没开工",
    notYet: "还没到开工的时候",
    commits_one: "分支上提交 {{count}} 次",
    commits_other: "分支上提交 {{count}} 次",
    lastAt: "（最后一次 {{time}}）",
    noCommits: "分支上还没有提交",
    noCommitsPlan_one: "分支上还没有提交（主干上有 {{count}} 个改计划的，列在下面）",
    noCommitsPlan_other: "分支上还没有提交（主干上有 {{count}} 个改计划的，列在下面）",
    noCommitsMain_one: "分支上还没有提交（下面 {{count}} 个是直接提交在主干上的）",
    noCommitsMain_other: "分支上还没有提交（下面 {{count}} 个是直接提交在主干上的）",
    mergedAt: "：{{day}} 合进主干。",
    deployedAt: "：{{day}} 部署。",
    releasedAt: "：{{day}} 发布。",
    releasedAtVersion: "：{{day}} 随 {{version}} 发布。",
    deployedOnRelease: "：{{day}} 部署，还没发布。",
    mergedOnRelease: "，{{day}} 合进主干，还没发布。",
    notReleased: "，还没发布。",
    mergedDeploying: "，正在部署。",
    mergedOn: "，{{day}} 合进主干，还没部署。",
    mergedNotLive: "，还没部署。",
    mergeFailed: "，合并没过",
    busy: "：会话在跑，{{branch}}，还没合并{{failed}}。",
    wait: "：会话在等你回话，{{branch}}。",
    cantResume: "暂时接手不了。",
    pausedAt: "（{{time}}）",
    pausedWhy: "{{at}}：{{reason}}现在没有会话在跑，{{branch}}{{failed}}。{{blocked}}",
    paused: "{{at}}：现在没有会话在跑，{{branch}}{{failed}}。{{blocked}}",
    idle: "：现在没有会话在跑，{{branch}}{{failed}}。{{blocked}}",
    finished: "：会话这一轮做完了，{{branch}}，还没合并{{failed}}。",
    sessionIdle: "：会话还挂着、没在跑，{{branch}}，还没合并{{failed}}。",
    orphan: "：原来的会话已经结束（归档或退出），分支和工作副本还在，没人接着做，{{branch}}{{failed}}。{{blocked}}",
    detailedBy: "。由「{{name}}」细化，它合进主干后还缺细节再细化。",
    detailedByMany: "。由「{{name}}」等 {{count}} 步细化，它们合进主干后还缺细节再细化。",
    detailAfter: "。{{after}}后再细化。",
    readyBlocked: "，暂时领不了。",
    readyOk: "，可以领。",
    candidate: "。会话登记的候选，还没挂到需求上。",
    why: "。{{why}}。",
  },
};

export default { en, zh };
