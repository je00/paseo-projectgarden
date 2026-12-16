// 词典：命名空间 step。英文是母版，中文同键（见 mirror.ts）。
// 步骤详情（client/step.tsx、client/stages.tsx）：五格、按阶段分的段、短事实、阻塞清单、提交、验收标准、挂在哪的那句。
import type { Mirror } from "./mirror";

const en = {
  /** 读屏：五格走到哪。 */
  trackAt: "At “{{cell}}”",
  /** 读屏：几段之间的分隔。 */
  sep: ", ",
  /** 栏头。 */
  close: "Close step details",
  /** 已达并行步骤上限那一句右端的链接：打开设置「通用」页、弹这个项目的编辑框。 */
  adjustLimit: "Adjust limit",
  /** 读屏：不归左边时那条面包屑的两级。 */
  crumb: {
    project: "Show project {{name}}",
    req: "Show {{name}} on the left",
  },
  /** 短事实的字段名。 */
  fact: {
    who: "Session",
    model: "Model",
    suggested: "Suggested",
    grade: "Difficulty",
    hardReasons: "Why hard",
    scope: "Scope",
    detailedBy: "Detailed by",
    after: "Depends on",
    dependents: "Needed by",
    commits: "Commits",
    tag: "Deploy tag",
  },
  /** 「进展」按阶段分的段：标题行的时刻、没到的段还差什么、走过的段收着时的摘要。 */
  stage: {
    none: "No record",
    missing: "Missing {{list}}",
    part: { scope: "scope", difficulty: "difficulty", types: "types" },
    notMerged: "Not merged yet",
    notDeployed: "Not deployed yet",
    notReleased: "Not released yet",
    commits_one: "{{count}} commit",
    commits_other: "{{count}} commits",
    dependents_one: "{{count}} later",
    dependents_other: "{{count}} later",
  },
  /** 谁在做。 */
  who: {
    active: "active {{ago}}",
    ended: "Session ended",
    nobody: "Not picked up yet",
    unavailable: "Couldn't read these sessions: {{list}}",
  },
  gradeMissing: "Not set yet",
  scopeNone: "Not set yet",
  /** 阻塞清单里重叠的路径折起来的。 */
  morePaths_one: "{{count}} more",
  morePaths_other: "{{count}} more",
  collapse: "Show less",
  /** 相关提交。 */
  commits: {
    onBranch_one: "{{count}} commit on the branch, not merged yet",
    onBranch_other: "{{count}} commits on the branch, not merged yet",
    none: "None yet",
    planOnly: "All plan edits on main, no code",
    mainOnly: "All on main, none on a branch",
    more_one: "{{count}} more",
    more_other: "{{count}} more",
  },
  /** 两个标签：进展、步骤说明。 */
  tabs: { progress: "Progress", doc: "Description" },
  /** 步骤说明一节都没有。 */
  docEmpty: "This step file has no sections yet.",
  /** 步骤说明最上面那节：步文件开头的简介。 */
  summary: "Summary",
  /** 当前会话区（Paseo 实时）。 */
  live: {
    turn: "this turn {{span}}",
    mode: "Mode: {{mode}}",
    others_one: "{{count}} more related session",
    others_other: "{{count}} more related sessions",
  },
  /** 不是只冲这一步来的事挂在哪（卡片上的一句）。 */
  whose: {
    req: "For the whole requirement “{{title}}”",
    deploy_one: "This project has {{count}} step to deploy{{mine}}; the whole project deploys together",
    deploy_other: "This project has {{count}} steps to deploy{{mine}}; the whole project deploys together",
    deployAny: "This project has merged steps to deploy{{mine}}; the whole project deploys together",
    mine: " (including this one)",
    /** 自动推进接管部署时「已合并」段那行灰字：几步待自动部署、部署时机。 */
    autoDeploy_one: "This project has {{count}} step queued for auto-deploy{{mine}}; auto-advance will deploy {{when}}",
    autoDeploy_other: "This project has {{count}} steps queued for auto-deploy{{mine}}; auto-advance will deploy {{when}}",
    autoDeployAny: "This project has merged steps queued for auto-deploy{{mine}}; auto-advance will deploy {{when}}",
    autoDeployWhen: {
      end: "at the end",
      asap: "as items finish",
    },
    configure: "This project has no deploy method yet; pick one before deploying",
    reply: "This project's deploy session is waiting for you",
  },
  prerequisite: "Needed before this step can start",
  nothingForYou: "Nothing needs you on this step right now.",
  /** 栏头的「删除」和它的确认框（client/step-rm-button.tsx）；加载、原因、事项、附件那些句子跟删需求共用（requirement.rm）。 */
  rm: {
    a11y: "Delete step {{name}}",
    running: "A session for this step or its requirement is running. Delete it after this turn ends.",
    title: "Delete step",
    lead: "Deletes {{name}} and removes it from the plan in one plan commit. To get it back, look in the plan history.",
    blocked: "Can't delete {{name}}:",
    archived: "This step is already completed and archived.",
    started: "This step has started.",
    dependents: "These steps wait on it:",
    nothing: "No linked inbox items or attachments.",
    sessions: "Sessions already open for this step won't be archived automatically.",
    done: "Deleted {{name}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  trackAt: "走到「{{cell}}」",
  sep: "，",
  close: "关掉步骤详情",
  adjustLimit: "调整上限",
  crumb: {
    project: "切到项目「{{name}}」",
    req: "左边切到「{{name}}」",
  },
  fact: {
    who: "谁在做",
    model: "所用模型",
    suggested: "推荐模型",
    grade: "难度与类型",
    hardReasons: "困难原因",
    scope: "动哪些地方",
    detailedBy: "负责细化",
    after: "前置步骤",
    dependents: "后续步骤",
    commits: "相关提交",
    tag: "部署标签",
  },
  stage: {
    none: "无记录",
    missing: "还差{{list}}",
    part: { scope: "范围", difficulty: "难度", types: "类型" },
    notMerged: "还没合并",
    notDeployed: "还没部署",
    notReleased: "还没发布",
    commits_one: "{{count}} 个提交",
    commits_other: "{{count}} 个提交",
    dependents_one: "后续 {{count}} 步",
    dependents_other: "后续 {{count}} 步",
  },
  who: {
    active: "{{ago}}活跃",
    ended: "会话已结束",
    nobody: "还没人领",
    unavailable: "读不到这些会话：{{list}}",
  },
  gradeMissing: "待补充",
  scopeNone: "还没写",
  morePaths_one: "还有 {{count}} 处",
  morePaths_other: "还有 {{count}} 处",
  collapse: "收起",
  commits: {
    onBranch_one: "分支上 {{count}} 次，还没合进主干",
    onBranch_other: "分支上 {{count}} 次，还没合进主干",
    none: "还没有",
    planOnly: "都是主干上改计划的，不是代码",
    mainOnly: "都在主干上，不在分支上",
    more_one: "还有 {{count}} 个",
    more_other: "还有 {{count}} 个",
  },
  tabs: { progress: "进展", doc: "步骤说明" },
  docEmpty: "步文件里还没写小节。",
  summary: "步骤简介",
  live: {
    turn: "本轮已跑 {{span}}",
    mode: "权限模式：{{mode}}",
    others_one: "另有 {{count}} 个相关会话",
    others_other: "另有 {{count}} 个相关会话",
  },
  whose: {
    req: "整条需求「{{title}}」的事",
    deploy_one: "这个项目 {{count}} 步待部署{{mine}}，按项目一起部署",
    deploy_other: "这个项目 {{count}} 步待部署{{mine}}，按项目一起部署",
    deployAny: "这个项目有已合并的步骤待部署{{mine}}，按项目一起部署",
    mine: "（含这一步）",
    autoDeploy_one: "这个项目 {{count}} 步待自动部署{{mine}}，自动推进将{{when}}",
    autoDeploy_other: "这个项目 {{count}} 步待自动部署{{mine}}，自动推进将{{when}}",
    autoDeployAny: "这个项目有已合并的步骤待自动部署{{mine}}，自动推进将{{when}}",
    autoDeployWhen: {
      end: "统一部署",
      asap: "尽快部署",
    },
    configure: "这个项目还没选部署方式，选了才能部署",
    reply: "这个项目的部署会话在等你",
  },
  prerequisite: "领之前要你先办",
  nothingForYou: "这一步现在没有要你做的事。",
  rm: {
    a11y: "删除步骤{{name}}",
    running: "这一步或所属需求的会话正在运行，等这一轮结束再删。",
    title: "删除步骤",
    lead: "删掉{{name}}并从计划里移出，一次计划提交。要找回，去计划的历史里找。",
    blocked: "删不了{{name}}：",
    archived: "这一步已经完成归档。",
    started: "这一步已经开工。",
    dependents: "这些步在等它：",
    nothing: "没有关联的收件箱事项和附件。",
    sessions: "不会自动归档这一步已打开的会话。",
    done: "已删除{{name}}",
  },
};

export default { en, zh };
