// 词典：命名空间 project（client/project.tsx 项目那一栏：栏头、时间轴的段、需求行、按项目算的行、其他）。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 栏头标签「需求 N」。 */
  reqsTab: "Requirements",
  /** 栏头标签「项目数据」：英文只写 Data，最窄栏里三格才放得下（眉标已写着 Project）。 */
  dataTab: "Data",
  reopenAdvance: "Continue advance",
  /** 「需求」页时间轴的段名，从上到下（sections.ts TimelineStage）。 */
  stage: {
    ideas: "Ideas",
    promote: "Promote",
    develop: "Develop",
    deploy: "Deploy",
    release: "Release",
    deliver: "Deliver",
  },
  unavailableAgents: "Couldn't read these sessions: {{names}}. In-progress steps may be inaccurate.",
  /** 运行蓝字「进行中：步名」。 */
  running: "In progress: {{name}}",
  /** 没开工的步有细化会话在跑（单步细化）：运行蓝字「细化中：步名」。 */
  detailing: "Detailing: {{name}}",
  /** 单步细化的会话等批准：警告色字「等你回话：步名」。 */
  waitOne: "Waiting for you: {{name}}",
  /** 底行绿点：会话这一轮做完、你还没看。 */
  finished: "Turn finished: {{name}}",
  /** 底行灰点：会话还挂着、此刻没在跑（看过了，或终端里停着）。 */
  sessionIdle: "Session idle: {{name}}",
  /** 浅成功色字待部署：一步写步名，几步写步数。 */
  deployOne: "To deploy: {{name}} ›",
  deploySteps_one: "{{count}} step to deploy ›",
  deploySteps_other: "{{count}} steps to deploy ›",
  /** 部署段顶上入口卡的第一行：「等你部署：3 步」「部署中：3 步」（status 是这一行的状态）。 */
  deployHead_one: "{{status}}: {{count}} step",
  deployHead_other: "{{status}}: {{count}} steps",
  /** 自动推进接管部署时入口卡第一行（没数到步时只写前半句）和第二行的部署时机（GLOSSARY.md Auto-deploy Queued）。 */
  autoDeployQueued: "Auto-deploy queued",
  autoDeployQueuedCount_one: "Auto-deploy queued: {{count}} step",
  autoDeployQueuedCount_other: "Auto-deploy queued: {{count}} steps",
  autoDeployTiming: {
    end: "Auto-advance will deploy at the end",
    asap: "Auto-advance will deploy as items finish",
  },
  /**
   * 部署段入口卡第二行的前一块（sections.ts deploySource）：有待部署的步留在部署段以外，下方也有整条需求写 more、没有写 all；
   * 只在开发段写 Develop，含立项、落地段写 other stages。后一块是 common.noun.deployList 加「 ›」。
   */
  deployElsewhere: {
    moreDevelop_one: "{{count}} more in Develop",
    moreDevelop_other: "{{count}} more in Develop",
    moreOther_one: "{{count}} more in other stages",
    moreOther_other: "{{count}} more in other stages",
    allDevelop: "All in Develop",
    allOther: "All in other stages",
  },
  /**
   * 「发布」段（client/release-list.ts、stage-cards.tsx、release-list-page.tsx）：入口卡第一行、第二行的受影响目标和「待发布清单 ›」、
   * 需求行右边的状态字、清单页（眉标、空、组头的去处、步名下面的目标）、目标之间的分隔、版本胶囊悬停里还没发的目标。不进「等你处理」。
   */
  release: {
    /** 数和 step(s) 之间是不断行空格：入口卡窄时只在冒号后折行。 */
    head_one: "To release: {{count}}\u00a0step",
    head_other: "To release: {{count}}\u00a0steps",
    targets: "Targets: {{names}}",
    list: "Release list",
    row: "To release",
    eyebrow: "Release",
    empty: "Nothing to release.",
    toReq: "Requirement ›",
    toFixes: "Small fixes ›",
    sep: " · ",
    pending: "to release",
    pillA11y: "Version {{version}}: {{targets}}",
  },
  /** 落地段的行上写哪天完成。 */
  completedOn: "Completed {{day}}",
  /** 落地段最底下的按钮：再列更早完成的一批（最多 20 条）。 */
  earlier: "{{count}} earlier",
  noReqs: "No requirements yet. Once you raise one and a planning session adds it to the plan, it shows up here.",
  /** 需求行灰字「已细化」「已暂停」的悬停气泡：标题、超过 5 步末尾那行。 */
  blockedTip: "Can't dispatch these steps yet",
  blockedMore_one: "{{count}} more step",
  blockedMore_other: "{{count}} more steps",
  /** 需求列表顶上的满槽提示条，分前后两段、只在段间折行：有已暂停的步只卡在上限上时后段用 fullTailResume。 */
  fullHead: "Parallel step limit reached ({{used}}/{{limit}}).",
  fullTail: "No new steps can start for now.",
  fullTailResume: "No steps can start or resume for now.",
};

type En = typeof en;

const zh: Mirror<En> = {
  reqsTab: "需求",
  dataTab: "项目数据",
  reopenAdvance: "继续推进",
  stage: {
    ideas: "想法",
    promote: "立项",
    develop: "开发",
    deploy: "部署",
    release: "发布",
    deliver: "落地",
  },
  unavailableAgents: "读不到这些会话：{{names}}，哪些步骤进行中可能不准。",
  running: "进行中：{{name}}",
  detailing: "细化中：{{name}}",
  waitOne: "等你回话：{{name}}",
  finished: "本轮结束：{{name}}",
  sessionIdle: "会话空闲：{{name}}",
  deployOne: "待部署：{{name}} ›",
  deploySteps_one: "{{count}} 步待部署 ›",
  deploySteps_other: "{{count}} 步待部署 ›",
  deployHead_one: "{{status}}：{{count}} 步",
  deployHead_other: "{{status}}：{{count}} 步",
  autoDeployQueued: "待自动部署",
  autoDeployQueuedCount_one: "待自动部署：{{count}} 步",
  autoDeployQueuedCount_other: "待自动部署：{{count}} 步",
  autoDeployTiming: {
    end: "自动推进将统一部署",
    asap: "自动推进将尽快部署",
  },
  deployElsewhere: {
    moreDevelop_one: "另有 {{count}} 步在开发段",
    moreDevelop_other: "另有 {{count}} 步在开发段",
    moreOther_one: "另有 {{count}} 步在其他段",
    moreOther_other: "另有 {{count}} 步在其他段",
    allDevelop: "均在开发段",
    allOther: "均在其他段",
  },
  release: {
    head_one: "待发布：{{count}} 步",
    head_other: "待发布：{{count}} 步",
    targets: "目标：{{names}}",
    list: "待发布清单",
    row: "待发布",
    eyebrow: "清单",
    empty: "现在没有待发布的步骤。",
    toReq: "需求页 ›",
    toFixes: "零碎修补 ›",
    sep: " · ",
    pending: "待发布",
    pillA11y: "版本 {{version}}：{{targets}}",
  },
  completedOn: "{{day}} 完成",
  earlier: "更早 {{count}} 条",
  noReqs: "还没有需求。你可以在规划会话里提出需求，写入计划后会在这里逐条显示。",
  blockedTip: "这些步骤暂时派不了",
  blockedMore_one: "还有 {{count}} 步",
  blockedMore_other: "还有 {{count}} 步",
  fullHead: "已达并行步骤上限（{{used}}/{{limit}}），",
  fullTail: "暂无法新派开工",
  fullTailResume: "暂无法新派开工或接手",
};

export default { en, zh };
