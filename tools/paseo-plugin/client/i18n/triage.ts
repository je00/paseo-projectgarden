// 词典：命名空间 triage（client/triage.tsx：候选页的「待决策」「待分流」两组，「待决策」每条的「立项」「修补」「删除」）。
// 英文是母版，中文同键（见 mirror.ts）。栏头的「分流」、进行中的「分流中」在 common.action.triage、common.busy.triage，
// 只剩待决策时的「重新分流」在这里；「立项」在 common.action.promote，跟想法区同一个词。
import type { Mirror } from "./mirror";

const en = {
  /** 两组的组名，「其他」分区候选那一行也照它写条数。 */
  needsTriage: "Needs triage",
  needsDecision: "Needs decision",
  /** 「其他」分区候选那一行：两组各几条。 */
  counts: "Needs triage {{triage}} · Needs decision {{decision}}",
  /** 栏头按钮：没有待分流、只剩待决策时（确认框标题也用它）。 */
  retriage: "Re-triage",
  /** 「待决策」每条第二行开头：会话建议哪个，后面接冒号和理由（delete 是旧规则下记的，照样画）。 */
  suggest: {
    promote: "Suggest promoting",
    fix: "Suggest fixing",
    delete: "Suggest deleting",
  },
  fix: "Fix",
  delete: "Delete",
  /** 三个按钮的悬浮提示：写全做什么。 */
  tip: {
    promote: "Promote to requirement",
    fix: "Move into small fixes",
    delete: "Delete this candidate",
  },
  a11y: {
    promote: "Promote to requirement: {{name}}",
    fix: "Move into small fixes: {{name}}",
    delete: "Delete candidate: {{name}}",
  },
  fixFailed: "Couldn't move the candidate into small fixes: {{reason}}",
  deleteFailed: "Couldn't delete the candidate: {{reason}}",
};

type En = typeof en;

const zh: Mirror<En> = {
  needsTriage: "待分流",
  needsDecision: "待决策",
  counts: "待分流 {{triage}} · 待决策 {{decision}}",
  retriage: "重新分流",
  suggest: {
    promote: "建议立项",
    fix: "建议修补",
    delete: "建议删除",
  },
  fix: "修补",
  delete: "删除",
  tip: {
    promote: "立为需求",
    fix: "排进零碎修补",
    delete: "删除这条候选",
  },
  a11y: {
    promote: "立为需求：{{name}}",
    fix: "排进零碎修补：{{name}}",
    delete: "删除候选：{{name}}",
  },
  fixFailed: "没排进零碎修补：{{reason}}",
  deleteFailed: "候选没删掉：{{reason}}",
};

export default { en, zh };
