// 词典：命名空间 questions（client/question-card.tsx 时间线提问卡、client/question-form.tsx 题目和底栏、
// client/question-detail.tsx 单题详情和整轮的弹窗、client/question-pill.tsx 输入框上方的胶囊和弹层、
// client/question-summary.tsx 看板上「等你答复」的摘要和待消化的已答摘要、看板上的「待答 N 题」签）。英文是母版，中文同键（见 mirror.ts）。
// 交给会话的答复文本不在这里（按项目语言出，见 shared/i18n/questions.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 胶囊、看板上的签：还剩几题没答（胶囊减去本机草稿已答的，看板照轮次的题数）。 */
  left_one: "{{count}} to answer",
  left_other: "{{count}} to answer",
  /** 胶囊：本机草稿都答了、还没交。 */
  full: "All answered · submit",
  /** 卡头的计数。 */
  progress: "{{answered}} / {{total}} answered",
  fillAll: "Fill recommended",
  dismiss: "Close",
  /** 弹层、抽屉里收起自己（不关这一轮）。 */
  collapse: "Hide",
  recommended: "Recommended",
  addNote: "+ Add a note to this question",
  notePlaceholder: "Note for this question",
  textPlaceholder: "Type your answer (leave blank to skip)",
  overallPlaceholder: "Overall note (optional)",
  submitRecommended: "Submit all recommended",
  toComposer: "Put in message box",
  submit: "Submit answers",
  submitPartial: "Submit answered ({{answered}}/{{total}})",
  /** 一题没答、只写了整轮总备注。 */
  submitNote: "Submit note",
  /** 改待消化的答复（看板「待消化」里点「修改」）：主按钮、卡头标题前缀。 */
  saveEdit: "Save changes",
  savePartial: "Save answered ({{answered}}/{{total}})",
  saveNote: "Save note",
  editTitle: "Edit response · {{title}}",
  /** 看板上的「等你答复」：关窗不交（草稿留着）。 */
  cancel: "Cancel",
  /** 看板摘要卡头：本机草稿动过、还没交。 */
  badgePartial: "{{answered}}/{{total}} answered · submit",
  /** 看板摘要只列前几题，余下的数。 */
  moreQuestions_one: "+ {{count}} more question",
  moreQuestions_other: "+ {{count}} more questions",
  /** 整卡背景说明超过 4 行折起来，原地展开、收起。 */
  showAll: "Show all ▾",
  showLess: "Show less ▴",
  /** 题号签。 */
  number: "Q{{n}}",
  kind: { single: "Single", multi: "Multiple", text: "Open" },
  /** 每题题头右边、打开单题详情弹窗。 */
  detail: "Details",
  /** 卡片上的说明超过 3 行折起来，下面这一行点了开单题详情弹窗。 */
  moreDetail: "View details",
  /** 命令框右上的按钮；读屏名和链接后面的小按钮；复制完的气泡。 */
  copy: "Copy",
  copyCommand: "Copy command",
  copyLink: "Copy link address",
  copied: "Copied",
  copyFailed: "Couldn't copy",
  /** 详情弹窗顶栏：「Q1 / 3 · 单选」。 */
  detailEyebrow: "Q{{n}} / {{total}} · {{kind}}",
  prev: "‹ Previous",
  next: "Next ›",
  position: "{{n}}/{{total}}",
  /** 详情弹窗：关上回卡片，草稿留着。 */
  done: "Done",
  /** 只读的详情弹窗只有这一个按钮；宽弹窗右上角 × 的读屏名。 */
  closeDetail: "Close",
  /** 从整轮宽弹窗点进的单题，顶栏左边回到整轮。 */
  allQuestions: "‹ All questions",
  /** 桌面胶囊弹层底栏：收起弹层、打开整轮宽弹窗。 */
  expandRound: "Open full round",
  /** 不再待答的卡头：已回答、已关闭等。 */
  state: {
    pending: "Waiting for answers",
    answered: "Answered",
    dismissed: "Closed",
    superseded: "Replaced by a newer round",
    resolved: "Answered in the chat",
    closed: "Closed automatically",
  },
  headState: "{{title}} · {{state}}",
  showDetails: "Show details ▾",
  hideDetails: "Hide details ▴",
  /** 已答摘要一行：「题名 → 所选项 · 补充：…」。 */
  arrow: "→",
  /** 几个选项连起来。 */
  join: ", ",
  noChoice: "No option chosen",
  unanswered: "Unanswered",
  notePart: " · Note: {{note}}",
  noteLine: "Note: {{note}}",
  overall: "Overall note: {{note}}",
  /** 交、关、填入输入框的结果。 */
  toast: {
    stale: "This round was already handled",
    invalid: "Answer at least one question or write a note",
    tooLarge: "The answers are too long; shorten the notes",
    unconfirmed: "Answers saved; delivery isn't confirmed yet",
    failed: "Couldn't submit: {{error}}",
    dismissFailed: "Couldn't close: {{error}}",
    noComposer: "This session's message box isn't available",
  },
  loading: "Loading questions…",
  gone: "No questions waiting",
  /** 读屏。 */
  a11y: {
    pill: "Answer “{{title}}”",
    option: "{{label}}, {{state}}",
    selected: "selected",
    notSelected: "not selected",
    detail: "Details of Q{{n}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  left_one: "待答 {{count}} 题",
  left_other: "待答 {{count}} 题",
  full: "已填满 · 待提交",
  progress: "{{answered}} / {{total}} 已答",
  fillAll: "填入全部推荐",
  dismiss: "关闭",
  collapse: "收起",
  recommended: "推荐",
  addNote: "+ 添加本题补充说明",
  notePlaceholder: "本题补充说明",
  textPlaceholder: "写下你的回答（留空表示暂无）",
  overallPlaceholder: "整轮总备注（可选）",
  submitRecommended: "全部按推荐提交",
  toComposer: "填入输入框",
  submit: "提交回答",
  submitPartial: "提交已答 ({{answered}}/{{total}})",
  submitNote: "提交备注",
  saveEdit: "保存修改",
  savePartial: "保存已答 ({{answered}}/{{total}})",
  saveNote: "保存备注",
  editTitle: "修改答复 · {{title}}",
  cancel: "取消",
  badgePartial: "已答 {{answered}}/{{total}} · 待提交",
  moreQuestions_one: "+ 还有 {{count}} 题",
  moreQuestions_other: "+ 还有 {{count}} 题",
  showAll: "展开全文 ▾",
  showLess: "收起 ▴",
  number: "Q{{n}}",
  kind: { single: "单选", multi: "多选", text: "开放" },
  detail: "详情",
  moreDetail: "查看详情",
  copy: "复制",
  copyCommand: "复制命令",
  copyLink: "复制链接地址",
  copied: "已复制",
  copyFailed: "复制失败",
  detailEyebrow: "Q{{n}} / {{total}} · {{kind}}",
  prev: "‹ 上一题",
  next: "下一题 ›",
  position: "{{n}}/{{total}}",
  done: "完成",
  closeDetail: "关闭",
  allQuestions: "‹ 全部题目",
  expandRound: "展开整轮宽窗",
  state: {
    pending: "待回答",
    answered: "已回答",
    dismissed: "已关闭",
    superseded: "已被新一轮替代",
    resolved: "已在对话中答复",
    closed: "已自动收起",
  },
  headState: "{{title}} · {{state}}",
  showDetails: "展开详情 ▾",
  hideDetails: "收起详情 ▴",
  arrow: "→",
  join: "、",
  noChoice: "未选选项",
  unanswered: "暂未作答",
  notePart: " · 补充：{{note}}",
  noteLine: "补充：{{note}}",
  overall: "总备注：{{note}}",
  toast: {
    stale: "这一轮已经处理过了",
    invalid: "至少答一题或写一句备注",
    tooLarge: "答复太长，请把备注写短些",
    unconfirmed: "答复已保存，投递还没确认",
    failed: "没交上：{{error}}",
    dismissFailed: "没关上：{{error}}",
    noComposer: "这个会话的输入框不在",
  },
  loading: "正在取题目…",
  gone: "没有待答的题",
  a11y: {
    pill: "回答「{{title}}」",
    option: "{{label}}，{{state}}",
    selected: "已选",
    notSelected: "未选",
    detail: "Q{{n}} 详情",
  },
};

export default { en, zh };
