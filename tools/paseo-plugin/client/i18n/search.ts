// 词典：命名空间 search（顶栏搜索框和结果浮层，client/search.tsx）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  label: "Search",
  placeholder: "Search ideas, requirements, steps…",
  open: "Search ideas, requirements and steps (/)",
  clear: "Clear",
  scope: {
    all: "All projects ({{count}})",
    current: "This project ({{count}})",
  },
  current: "Current",
  kind: {
    idea: "Idea",
    req: "Requirement",
    step: "Step",
  },
  /** 需求的状态（Requirement.state）。 */
  reqState: {
    "to-clarify": "Needs clarification",
    clarified: "Confirmed",
    "in-development": "In development",
    live: "Deployed",
  },
  home: "In {{name}}",
  empty: "No ideas, requirements or steps match “{{query}}”",
  total_one: "{{count}} match",
  total_other: "{{count}} matches",
  capped_one: "First {{shown}} of {{count}} match. Add words to narrow down",
  capped_other: "First {{shown}} of {{count}} matches. Add words to narrow down",
  keys: "↑ ↓ select · ↵ open · Esc close",
};

type En = typeof en;

const zh: Mirror<En> = {
  label: "搜索",
  placeholder: "搜索想法、需求、步骤…",
  open: "搜索想法、需求、步骤（/）",
  clear: "清空",
  scope: {
    all: "全部项目（{{count}}）",
    current: "仅当前项目（{{count}}）",
  },
  current: "当前项目",
  kind: {
    idea: "想法",
    req: "需求",
    step: "步骤",
  },
  reqState: {
    "to-clarify": "待澄清",
    clarified: "已确认",
    "in-development": "开发中",
    live: "已部署",
  },
  home: "所属：{{name}}",
  empty: "没有找到与「{{query}}」匹配的想法、需求或步骤",
  total_one: "共 {{count}} 条匹配",
  total_other: "共 {{count}} 条匹配",
  capped_one: "只列前 {{shown}} 条（共 {{count}} 条），多加几个词缩小范围",
  capped_other: "只列前 {{shown}} 条（共 {{count}} 条），多加几个词缩小范围",
  keys: "↑ ↓ 选 · ↵ 直达 · Esc 收起",
};

export default { en, zh };
