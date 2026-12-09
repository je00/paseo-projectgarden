// 词典：命名空间 overview（client/overview.tsx 项目栏、两种图标条、手机总览；client/screens.tsx 页面框架、项目栏三态切换器）。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 项目行名字下面的一句（有事才写）：合并了没上线的步。 */
  toDeploy_one: "{{count}} step to deploy",
  toDeploy_other: "{{count}} steps to deploy",
  /** 名字和一句状态并在一起（读屏）。 */
  pair: "{{a}}, {{b}}",
  /** 按项目算的「等你回话」：上线会话停着。 */
  deploySession: "Deploy session",
  /** 手机总览顶栏右边：进出排序模式（两个以上项目才有）。 */
  sort: {
    start: "Reorder",
    done: "Done",
    /** 排序模式里每行右边的把手（读屏）。 */
    handle: "Drag to reorder: {{name}}",
  },
  /** 页面框架（screens.tsx）。 */
  screens: {
    staleData: "Couldn't refresh ({{error}}). Showing the last data below.",
    loadFailed: "Couldn't load project data: {{error}}",
    loading: "Loading project data…",
    /** 顶栏最左的三态切换器（读屏、悬停说明）：项目栏摆成哪种。 */
    railMode: {
      open: "Project list on the left",
      rail: "Project icons on the left",
      top: "Project icons in the top bar",
    },
    pickReq: "Click a requirement to open its steps on the right; its first step opens in details at the far right.",
    noReqs: "This project has no requirements yet. Once you raise one and a planning session adds it to the plan, it shows up here.",
    projectGone: "This project is no longer in this machine's project list.",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  toDeploy_one: "待上线 {{count}} 步",
  toDeploy_other: "待上线 {{count}} 步",
  pair: "{{a}}，{{b}}",
  deploySession: "上线会话",
  sort: {
    start: "排序",
    done: "完成",
    handle: "拖动排序：{{name}}",
  },
  screens: {
    staleData: "这次没取到新数据（{{error}}），下面是上次的。",
    loadFailed: "没取到项目的数据：{{error}}",
    loading: "正在取项目的数据…",
    railMode: {
      open: "左侧项目列表",
      rail: "左侧小图标条",
      top: "顶栏小图标条",
    },
    pickReq: "点一条需求，它名下的步骤在右边展开，首个步骤的详情开在最右边。",
    noReqs: "这个项目还没有需求。你可以在规划会话里提出需求，写入计划后会在这里逐条显示。",
    projectGone: "本机项目列表里没有这个项目了。",
  },
};

export default { en, zh };
