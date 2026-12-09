// 词典：命名空间 confirm（client/confirm.ts：派会话确认框里模型从哪来、为什么一打开就要你选）。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 填的模型从哪来（Source）。row 是格名（后端 · 困难、规划）。 */
  source: {
    table: "Model table: {{row}}",
    tableBare: "Model table",
    tableFollows: "Model table: {{row}} (follows {{parent}})",
    last: "Last session",
    fallback: "Fallback",
    fallbackUnset: "Fallback (“{{row}}” isn't set)",
    edited: "{{source}} (was {{value}})",
  },
  /** 一格为什么派不了（Miss）：said 是谁写的什么，issue 照模型表的说法（shared.models.issue）。 */
  miss: {
    notFound: "Not found in the model table",
    saidTable: "Model table: {{value}}",
    unusable: "{{said}} ({{issue}})",
  },
  /** 该用的为什么用不了（Why）。 */
  why: {
    cellUnset: "Model table “{{row}}” isn't set",
    cellGone: "Model table “{{row}}”: {{value}} ({{issue}})",
    cellGoneBare: "Model table “{{row}}”: {{issue}}",
    lastUnusable: "Last session: {{value}} ({{issue}})",
    lastUnknown: "Couldn't read the last session's model",
  },
  /** 为什么一打开就在「选择模型」那一屏（Reason）。 */
  reason: {
    fallbackFilled: "{{why}}; using the fallback for now",
    fallbackFailed: "{{why}}, and the fallback can't be dispatched either; pick a model",
    fallbackUnset: "{{why}}, and no fallback is set; pick a model",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  source: {
    table: "模型表：{{row}}",
    tableBare: "模型表",
    tableFollows: "模型表：{{row}}（跟{{parent}}）",
    last: "上次会话",
    fallback: "兜底",
    fallbackUnset: "兜底（模型表「{{row}}」没设）",
    edited: "{{source}}（原来是 {{value}}）",
  },
  miss: {
    notFound: "模型表里查不到",
    saidTable: "模型表：{{value}}",
    unusable: "{{said}}（{{issue}}）",
  },
  why: {
    cellUnset: "模型表「{{row}}」没设",
    cellGone: "模型表「{{row}}」：{{value}}（{{issue}}）",
    cellGoneBare: "模型表「{{row}}」：{{issue}}",
    lastUnusable: "上次会话：{{value}}（{{issue}}）",
    lastUnknown: "上一个会话的模型读不到",
  },
  reason: {
    fallbackFilled: "{{why}}，先照兜底填好了",
    fallbackFailed: "{{why}}，兜底那格也派不了，选一个",
    fallbackUnset: "{{why}}，兜底那格没设，选一个",
  },
};

export default { en, zh };
