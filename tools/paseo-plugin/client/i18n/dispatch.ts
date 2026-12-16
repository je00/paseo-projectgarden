// 词典：命名空间 dispatch（client/dispatch.tsx：派会话的确认框、问停着的会话、读回对不上，和派出去前后的提示）。
// 英文是母版，中文同键（见 mirror.ts）。按钮上的动作名（开工、部署…）在 common.action，由调用方放进 DispatchAsk.label。
import type { Mirror } from "./mirror";

const en = {
  /** 弹框标题：动作加挂在哪（步名、需求名）。 */
  title: "{{action}}: {{where}}",
  /** 部署弹框里「本次待部署」。 */
  deployCount_one: "{{count}} step to deploy",
  deployCount_other: "{{count}} steps to deploy",
  /** 发布弹框里：待发布清单的步数（下面一行写受影响的发布目标）。 */
  releaseCount_one: "{{count}} step to release",
  releaseCount_other: "{{count}} steps to release",
  /** 讨论弹框里：从答复、办完、修改弹窗带过来的没交的草稿。 */
  draft: "Your unsent draft goes into the session as first thoughts",
  /** 卡片的两行。 */
  row: {
    model: "Model",
    mode: "Mode",
  },
  /** 规划确认框顶上：会话名、三个场景（名字、小签、一句说明），自动推进卡里「合并后自动部署」。 */
  plan: {
    session: "Session",
    scenes: "Planning mode",
    interactive: { name: "Interactive", badge: "Guided", desc: "Review current status and wait for your direction" },
    organize: { name: "Auto-organize", badge: "Hands-off", desc: "Digest resolved items, split steps, and triage candidates now" },
    advance: { name: "Auto-advance", badge: "Hands-off", desc: "Prepare the queue and dispatch ready steps up to the limit" },
    autoDeploy: "Deploy automatically after merging",
    autoDeployHint: "Off by default. Your choice and deployment timing are saved for this project.",
    deployTiming: "Deployment timing",
    timing: {
      end: { name: "Deploy at the end", desc: "Deploy once after everything in this run settles" },
      asap: { name: "Deploy as items finish", desc: "Deploy each time a requirement or small fix is fully merged" },
    },
  },
  /** 归类立项确认框顶上：两种澄清方式（名字、一句说明）。 */
  clarify: {
    title: "Clarification",
    shared: { name: "One session for all", desc: "After creating the requirements, ask about each one here" },
    "per-requirement": { name: "One session per requirement", desc: "After creating the requirements, open a session for each one you pick" },
  },
  /** 立项、归类立项、澄清的框顶上的勾选框：立项叫 promote，澄清叫 clarify，下面一行小字 hint。 */
  auto: {
    promote: "Auto-promote",
    clarify: "Auto-clarify",
    hint: "No questions: AI picks the options, writes the requirement and splits it into steps",
  },
  /** 在框里改过、只管这一次。 */
  thisTimeOnly: "This time only",
  change: "Change",
  collapse: "Hide",
  changeLabel: "Change {{row}}",
  collapseLabel: "Hide {{row}}",
  notChosen: "Not chosen",
  noModes: "Paseo gave no permission modes",
  pickModelFirst: "Choose a model first",
  /** 框里先画骨架时。 */
  loading: {
    reassign: "Loading the last session and the model table…",
    table: "Loading the model table…",
  },
  loadFailed: "Couldn't load the model table: {{error}}",
  loadFailedHint: "Click Retry, or check your settings in the model table.",
  /** 「选择模型」那一屏。 */
  picker: {
    back: "Back",
    backLabel: "Back to confirmation",
    title: "Choose a model",
    done: "Done",
  },
  /** 卡片下面的「补充要求」框：提示字（也是读屏名），写满了下面那句。 */
  extra: {
    placeholder: "Extra instructions for this session (optional)",
    full: "Up to {{max}} characters; anything past that wasn't kept",
  },
  /** 卡片下面「同时应用到配置」：勾、两个去处、选本机默认而项目还用自己的那句，派出前写配置没成的报错。 */
  apply: {
    label: "Also apply this model and mode to the matching model table cell",
    default: "Local default",
    project: "This project only",
    keepsProject: "This project overrides this cell itself, so it will keep using its own setting",
    modelNotSaved: "Couldn't save to the model table: {{error}}",
    modesNotSaved: "Couldn't save the permission mode; nothing was dispatched",
    modesNotSavedModelSaved: "The model was saved, but the permission mode wasn't; nothing was dispatched",
  },
  toModelTable: "Model table ›",
  cancel: "Cancel",
  noSettings: "This version of Paseo can't open settings from a plugin; go to Settings → Plugins",
  noNavigation: "This version of Paseo can't open sessions from a plugin; open it from the sidebar",
  unknownReason: "unknown reason",
  /** 派出去以后。 */
  failed: "Couldn't dispatch: {{error}}",
  failedTitled: "Couldn't dispatch “{{title}}”: {{error}}",
  dispatched: "Dispatched “{{title}}” with {{model}}",
  /** 已有停着的会话：去看它还是再派一个。 */
  idle: {
    text: "Session “{{title}}” already exists and is idle. Open it, or dispatch another?",
    another: "Dispatch another",
    open: "Open session",
  },
  /** 自动推进接管部署时点了「手动部署」先弹的提醒：会话名、部署时机；「前往会话」是主按钮。 */
  advanceDeploy: {
    end: "Auto-advance session “{{title}}” will deploy everything together at the end. Open it, or deploy now?",
    asap: "Auto-advance session “{{title}}” will deploy each item as it finishes. Open it, or deploy now?",
    now: "Deploy now",
    open: "Open session",
  },
  /** 派出去了、读回来的设置跟设的对不上（一处一行）。 */
  mismatch: {
    title: "Settings don't match",
    text: "Session “{{title}}” started, but these settings read back differently:",
    hint: "Fix them in the session, or archive it and dispatch again.",
    ok: "Got it",
    open: "Open session",
  },
  /** 「回话」跳到会话。 */
  reply: {
    noId: "pg didn't give a session ID; find the session in the sidebar",
    noIdNamed: "pg didn't give a session ID for “{{name}}”; find it in the sidebar",
    failed: "Couldn't open the session: {{error}}",
    failedNamed: "Couldn't open session “{{name}}”: {{error}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  title: "{{action}}：{{where}}",
  deployCount_one: "本次待部署 {{count}} 步",
  deployCount_other: "本次待部署 {{count}} 步",
  releaseCount_one: "本次待发布 {{count}} 步",
  releaseCount_other: "本次待发布 {{count}} 步",
  draft: "没交的草稿会带进会话，当作你的初步想法",
  row: {
    model: "模型",
    mode: "权限",
  },
  plan: {
    session: "会话名",
    scenes: "规划场景",
    interactive: { name: "当面规划", badge: "互动", desc: "摸底汇报现状，等你指示再调计划或提需求" },
    organize: { name: "自动整理", badge: "无人值守", desc: "不等你，立即消化、补拆步骤、分流候选" },
    advance: { name: "自动推进", badge: "无人值守", desc: "不等你，立即理顺队列并按上限自动派步开工" },
    autoDeploy: "合并后自动部署",
    autoDeployHint: "首次不勾选，之后按项目记住开关和部署时机",
    deployTiming: "部署时机",
    timing: {
      end: { name: "统一部署", desc: "本轮全部落定后统一部署一次" },
      asap: { name: "尽快部署", desc: "每合完一条需求或零碎修补即部署" },
    },
  },
  clarify: {
    title: "澄清方式",
    shared: { name: "所有需求一个会话", desc: "建完需求，接着在这个会话里逐条问" },
    "per-requirement": { name: "每条需求一个会话", desc: "建完需求，你挑哪条就给哪条各开一个会话问" },
  },
  auto: {
    promote: "自动立项",
    clarify: "自动澄清",
    hint: "不追问，AI 自己定选项、写需求、拆步",
  },
  thisTimeOnly: "仅本次",
  change: "换",
  collapse: "收起",
  changeLabel: "换{{row}}",
  collapseLabel: "收起{{row}}",
  notChosen: "还没选",
  noModes: "Paseo 没给权限模式",
  pickModelFirst: "选了模型再看",
  loading: {
    reassign: "正在读取上次会话和模型表…",
    table: "正在读取模型表…",
  },
  loadFailed: "没取到模型表：{{error}}",
  loadFailedHint: "点「重试」再取一次，或去模型表检查设置。",
  picker: {
    back: "返回",
    backLabel: "返回确认页",
    title: "选择模型",
    done: "完成",
  },
  extra: {
    placeholder: "补充要求（选填）：写给这次派出去的会话",
    full: "最多 {{max}} 字，多出的没收进来",
  },
  apply: {
    label: "同时应用当前模型与权限到对应配置",
    default: "本机默认",
    project: "仅当前项目",
    keepsProject: "这个项目自己改过这一格，往后照旧用项目自己的",
    modelNotSaved: "没存进模型表：{{error}}",
    modesNotSaved: "权限没存上，这次没派",
    modesNotSavedModelSaved: "模型存上了，权限没存上，这次没派",
  },
  toModelTable: "去模型表 ›",
  cancel: "取消",
  noSettings: "这个版本的 Paseo 不能从插件打开设置，到设置 → 插件 → Project Garden 里找",
  noNavigation: "这个版本的 Paseo 不能从插件跳到会话，到侧栏里点开它",
  unknownReason: "原因不明",
  failed: "没派出去：{{error}}",
  failedTitled: "「{{title}}」没派出去：{{error}}",
  dispatched: "派出去了：「{{title}}」，{{model}}",
  idle: {
    text: "已经有会话「{{title}}」，这会儿没在做事。去看它，还是再派一个？",
    another: "再派一个",
    open: "去看它",
  },
  advanceDeploy: {
    end: "自动推进会话「{{title}}」会在收尾时统一部署。前往会话，还是直接部署？",
    asap: "自动推进会话「{{title}}」会在每项做完后尽快部署。前往会话，还是直接部署？",
    now: "直接部署",
    open: "前往会话",
  },
  mismatch: {
    title: "读回来对不上",
    text: "会话「{{title}}」起了，但这几处读回来对不上：",
    hint: "到会话里改过来，或者归档了重派。",
    ok: "知道了",
    open: "去看会话",
  },
  reply: {
    noId: "pg 没给这个会话的会话号，到侧栏里找它",
    noIdNamed: "pg 没给这个会话「{{name}}」的会话号，到侧栏里找它",
    failed: "跳不到会话：{{error}}",
    failedNamed: "跳不到会话「{{name}}」：{{error}}",
  },
};

export default { en, zh };
