// 词典：命名空间 modelpicker（client/modelpicker.tsx：选模型器）。家名、模型名、档名照 Paseo 给的，不进词典。
// 英文是母版（折叠行、角标照 Paseo 原生的英文），中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  search: "Search models or providers",
  clear: "Clear search",
  none: "Paseo has no models available to dispatch",
  noMatch: "No models or providers match “{{query}}”",
  unavailable_one: "{{count}} provider unavailable",
  unavailable_other: "{{count}} providers unavailable",
  /** 桌面左栏底下那一行（栏窄，短写）；单栏、手风琴底下用 unavailable_*。 */
  off_one: "{{count}} unavailable",
  off_other: "{{count}} unavailable",
  /** 一家模型底下折起来的那一行：旧版的、没勾成显示模型的。 */
  older_one: "Older models ({{count}})",
  older_other: "Older models ({{count}})",
  all_one: "All models ({{count}})",
  all_other: "All models ({{count}})",
  /** 跨家搜索命中折起来的模型时带的角标。 */
  tagOlder: "Older",
  tagAll: "All models",
  /** 还在认的那家旁边转圈的无障碍读法。 */
  loading: "Loading",
  effort: "Thinking",
};

type En = typeof en;

const zh: Mirror<En> = {
  search: "搜索模型或提供方",
  clear: "清空搜索",
  none: "Paseo 里没有派得了的模型",
  noMatch: "没有匹配「{{query}}」的模型或提供方",
  unavailable_one: "{{count}} 个不可用的提供方",
  unavailable_other: "{{count}} 个不可用的提供方",
  off_one: "{{count}} 个不可用",
  off_other: "{{count}} 个不可用",
  older_one: "较旧模型 ({{count}})",
  older_other: "较旧模型 ({{count}})",
  all_one: "全部模型 ({{count}})",
  all_other: "全部模型 ({{count}})",
  tagOlder: "旧版",
  tagAll: "全部模型",
  loading: "加载中",
  effort: "思考强度",
};

export default { en, zh };
