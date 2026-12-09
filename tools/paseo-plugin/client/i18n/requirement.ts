// 词典：命名空间 requirement。英文是母版，中文同键（见 mirror.ts）。
// 需求那一栏（client/requirement.tsx）和它的纯逻辑（client/detail.ts）：步行右边的字、需求说明、待上线清单、零碎修补等几张单子。
import type { Mirror } from "./mirror";

const en = {
  /** 一步在行上右边的字（detail.ts stepLook）。 */
  row: {
    completedOn: "Completed {{day}}",
    deployedOn: "Deployed {{day}}",
    mergedNotLive: "Merged, not deployed",
    startedIdle: "Started, no session running",
  },
  /** 读屏：几段之间的分隔。 */
  sep: ", ",
  /** 第二行里可点的步名跳到哪（AfterLine）。 */
  goTo: {
    after: "Go to prerequisite step “{{name}}”",
    detail: "Go to “{{name}}”, which details this step",
    overlap: "Go to overlapping step “{{name}}”",
    group: "Go to “{{name}}”",
  },
  /** 需求还等你澄清：名下还没完成的步。 */
  clarifyExtra_one: "{{count}} unfinished step can't be picked up until you answer.",
  clarifyExtra_other: "{{count}} unfinished steps can't be picked up until you answer.",
  clarifyEmpty: "The requirement doesn't say what needs answering. The planning session will ask you directly.",
  /** 需求说明。 */
  docEmpty: "No description written yet.",
  tabs: { doc: "Description", steps: "Steps" },
  noStepsYet: "No steps yet.",
  gone: "This requirement is no longer in the plan.",
  none: "None.",
  /** 零碎修补、候选、待跟进三张单子的副标题。 */
  sub: {
    nonurgent: "Responses and to-dos waiting for you that aren't blocking any step",
    fixes: "Fixes without a requirement",
    candidates: "Steps registered by sessions, not yet under a requirement",
  },
  nonurgentEmpty: "No follow-ups.",
  /** 点开零碎修补时栏头的眉标（候选、待跟进、待消化照旧写「其他」）。 */
  fixesEyebrow: "List",
  /** 待上线清单。 */
  deploy: {
    eyebrow: "Deploy",
    reqs_one: "{{count}} requirement",
    reqs_other: "{{count}} requirements",
    fixes_one: "{{count}} small fix",
    fixes_other: "{{count}} small fixes",
    empty: "Nothing to deploy.",
    toFixes: "Small fixes ›",
    toReq: "Requirement ›",
  },
  /** 栏头的「删除」和它的确认框（client/req-rm.tsx）。 */
  rm: {
    button: "Delete",
    a11y: "Delete requirement {{name}}",
    running: "A planning session for this requirement is running. Delete it after this turn ends.",
    title: "Delete requirement",
    lead: "Deletes {{name}} and removes it from the plan in one plan commit. To get it back, look in the plan history.",
    loading: "Checking what goes with it…",
    loadFailed: "Couldn't check what goes with it: {{reason}}",
    retry: "Retry",
    blocked: "Can't delete {{name}}:",
    archived: "This requirement is already completed and archived.",
    started: "These steps have started, merged or are done:",
    external: "Steps outside this requirement wait on its steps:",
    externalLine: "{{name}} (waits on {{after}})",
    otherBlocker: "pg refused: {{code}}",
    steps_one: "Also deletes {{count}} unstarted step",
    steps_other: "Also deletes {{count}} unstarted steps",
    inboxDelete_one: "Also deletes {{count}} inbox item linked only here",
    inboxDelete_other: "Also deletes {{count}} inbox items linked only here",
    inboxUnlink_one: "Unlinks {{count}} shared inbox item, which stays",
    inboxUnlink_other: "Unlinks {{count}} shared inbox items, which stay",
    stillLinked: "still linked to {{names}}",
    handled: "handled",
    nothing: "No linked steps or inbox items.",
    sessions: "Planning sessions already open for this requirement won't be archived automatically.",
    reason: "Reason (optional)",
    reasonPlaceholder: "Leave empty to use the default reason",
    cancel: "Cancel",
    confirm: "Delete",
    deleting: "Deleting…",
    done: "Deleted {{name}}",
    failed: "Couldn't delete: {{reason}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  row: {
    completedOn: "{{day}} 完成",
    deployedOn: "{{day}} 上线",
    mergedNotLive: "已合并，没上线",
    startedIdle: "已开工，没有会话在跑",
  },
  sep: "，",
  goTo: {
    after: "去前置步骤「{{name}}」",
    detail: "去负责细化的步骤「{{name}}」",
    overlap: "去范围重叠的已开工步骤「{{name}}」",
    group: "去「{{name}}」",
  },
  clarifyExtra_one: "名下 {{count}} 步还没完成，澄清以后才能接着领。",
  clarifyExtra_other: "名下 {{count}} 步还没完成，澄清以后才能接着领。",
  clarifyEmpty: "需求页里没写要你澄清什么，规划会话会当面问。",
  docEmpty: "需求页里还没写说明。",
  tabs: { doc: "需求说明", steps: "步骤" },
  noStepsYet: "还没拆步骤。",
  gone: "这条需求现在不在计划里了。",
  none: "没有。",
  sub: {
    nonurgent: "等你答复或去办、眼下没挡着哪一步的事",
    fixes: "没挂到需求上的小修小补",
    candidates: "会话登记的、还没挂到需求上的步骤",
  },
  nonurgentEmpty: "没有待跟进的事。",
  fixesEyebrow: "清单",
  deploy: {
    eyebrow: "清单",
    reqs_one: "涉及 {{count}} 个需求",
    reqs_other: "涉及 {{count}} 个需求",
    fixes_one: "零碎修补 {{count}} 步",
    fixes_other: "零碎修补 {{count}} 步",
    empty: "现在没有待上线的步骤。",
    toFixes: "零碎修补 ›",
    toReq: "需求页 ›",
  },
  rm: {
    button: "删除",
    a11y: "删除需求{{name}}",
    running: "这条需求的规划会话正在运行，等这一轮结束再删。",
    title: "删除需求",
    lead: "删掉{{name}}并从计划里移出，一次计划提交。要找回，去计划的历史里找。",
    loading: "正在核对会连带删掉什么…",
    loadFailed: "核对不了会连带删掉什么：{{reason}}",
    retry: "重试",
    blocked: "删不了{{name}}：",
    archived: "这条需求已经完成归档。",
    started: "名下这些步已经开工、合并或完成：",
    external: "需求外的这些步在等名下的步：",
    externalLine: "{{name}}（等 {{after}}）",
    otherBlocker: "pg 拦下了：{{code}}",
    steps_one: "一并删掉没开工的 {{count}} 步",
    steps_other: "一并删掉没开工的 {{count}} 步",
    inboxDelete_one: "一并删掉只挂在这里的 {{count}} 件收件箱事项",
    inboxDelete_other: "一并删掉只挂在这里的 {{count}} 件收件箱事项",
    inboxUnlink_one: "移出关联、保留 {{count}} 件共享的收件箱事项",
    inboxUnlink_other: "移出关联、保留 {{count}} 件共享的收件箱事项",
    stillLinked: "还挂着 {{names}}",
    handled: "已处理",
    nothing: "没有关联的步骤和收件箱事项。",
    sessions: "不会自动归档已打开的规划会话。",
    reason: "删除原因（可不填）",
    reasonPlaceholder: "留空用默认原因",
    cancel: "取消",
    confirm: "删除",
    deleting: "正在删除…",
    done: "已删除{{name}}",
    failed: "删除没成：{{reason}}",
  },
};

export default { en, zh };
