// 词典：命名空间 inbox（client/inbox.tsx：答复弹窗、办完确认框、修改、撤回，待消化的卡片和列表）。
// 英文是母版，中文同键（见 mirror.ts）。弹窗标题、按钮上的「答复」「办完」用 common.action 的。
import type { Mirror } from "./mirror";

const en = {
  /** 修改待消化的事时弹窗的标题（答复、备注两种）。 */
  editNote: "Edit note",
  notePlaceholder: "Note (optional)",
  /** 答复必填：空着点「答复」时输入框下面那一行。 */
  cancel: "Cancel",
  /** 修改弹窗的主按钮。 */
  save: "Save",
  edit: "Edit",
  reopen: "Reopen",
  /** 撤回的小确认框（标题用 reopen）：撤下来的答复、备注留作草稿；办完没写备注的用 reopenBare。 */
  reopenAsk: "Reopening puts this item back to Needs response. Your response comes out of the plan; your choices and notes stay as a draft.",
  reopenTodo: "Reopening puts this item back to Your to-do. Your note comes out of the plan and stays as a draft.",
  reopenBare: "Reopening puts this item back to Your to-do.",
  /** 待消化卡片的头一行。 */
  responded: "Responded",
  done: "Done",
  noNote: "No note",
  /** 需求页、步骤详情里折着的卡片左下：展开看事项和答复的全文、再收起。 */
  unfold: "Show all",
  fold: "Show less",
  /** 卡片上答复、备注那一段的小标题。 */
  note: "Your note",
  /** 提交以后。 */
  respondedToast: "Response saved. You can still edit or reopen it in To digest.",
  doneToast: "Marked done. You can still edit or reopen it in To digest.",
  savedToast: "Saved",
  reopenedToast: "Reopened. It's waiting for you again.",
  /** 撤回等你答复：原来的勾选、补充说明和总备注放回提问卡草稿。 */
  reopenedAskToast: "Reopened. Your previous answers are kept as a draft.",
  /** 提交被拒、重取的看板上这件事已经不在等你了（别处处理了、撤回了、消化了）。 */
  gone: "This item changed elsewhere and is no longer waiting here. Your draft is kept.",
  failed: "Couldn't save: {{reason}}",
  unknownReason: "unknown reason",
  /** 项目栏「需求」页顶上「待消化」悬停出的细分，两种只有一种时只写那一种。 */
  countAsk_one: "{{count}} responded",
  countAsk_other: "{{count}} responded",
  countTodo_one: "{{count}} done",
  countTodo_other: "{{count}} done",
  /** 待跟进页栏头、项目栏「需求」页顶上「待跟进」悬停出的细分，两种只有一种时只写那一种。 */
  pendingAsk_one: "Needs response {{count}}",
  pendingAsk_other: "Needs response {{count}}",
  pendingTodo_one: "Your to-do {{count}}",
  pendingTodo_other: "Your to-do {{count}}",
  /** 待消化页。 */
  empty: "Nothing to digest.",
  /** 读屏：卡片上两个按钮说的是哪件事。 */
  a11yEdit: "Edit: {{what}}",
  a11yReopen: "Reopen: {{what}}",
};

type En = typeof en;

const zh: Mirror<En> = {
  editNote: "修改备注",
  notePlaceholder: "备注（可不写）",
  cancel: "取消",
  save: "保存",
  edit: "修改",
  reopen: "撤回",
  reopenAsk: "撤回后这件事回到「等你答复」，答复从计划里撤下，原来的勾选和备注留作草稿。",
  reopenTodo: "撤回后这件事回到「等你去办」，备注从计划里撤下，留作草稿。",
  reopenBare: "撤回后这件事回到「等你去办」。",
  responded: "已答复",
  done: "已办完",
  noNote: "没写备注",
  unfold: "展开全文",
  fold: "收起",
  note: "你的备注",
  respondedToast: "答复记下了，消化前可在「待消化」修改或撤回",
  doneToast: "标了办完，消化前可在「待消化」修改或撤回",
  savedToast: "改好了",
  reopenedToast: "撤回了，又在等你处理",
  reopenedAskToast: "撤回了，原来的作答已保留为草稿",
  gone: "这件事在别处变过，已经不在这里等你了，草稿留着",
  failed: "没记上：{{reason}}",
  unknownReason: "原因不明",
  countAsk_one: "已答复 {{count}}",
  countAsk_other: "已答复 {{count}}",
  countTodo_one: "已办完 {{count}}",
  countTodo_other: "已办完 {{count}}",
  pendingAsk_one: "等你答复 {{count}}",
  pendingAsk_other: "等你答复 {{count}}",
  pendingTodo_one: "等你去办 {{count}}",
  pendingTodo_other: "等你去办 {{count}}",
  empty: "没有待消化的事。",
  a11yEdit: "修改：{{what}}",
  a11yReopen: "撤回：{{what}}",
};

export default { en, zh };
