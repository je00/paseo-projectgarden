// 词典：命名空间 ideas（client/ideas.tsx：「想法」段（段头下面记想法的框，点开的行下面的操作行、原地改）、段头的「选择」和选择模式（段头、行上的把手），
// 项目栏头的种子按钮和它弹的小框；client/sidebar-ideas.tsx：侧栏「项目」行的种子按钮和命令面板「想法」弹的面板）。英文是母版，中文同键（见 mirror.ts）。按钮上的「立项」「归类立项」在 common.action.promote、group，
// 进行中的「立项中」「归类立项中」在 common.busy.promote、group。
import type { Mirror } from "./mirror";

const en = {
  /** 输入框里的灰字：说清这里记什么（窄屏抽屉的标题是侧栏项的名字「Projects」，全靠它说清；怎么存由按钮的悬停提示说）。 */
  placeholder: "Add an idea…",
  /** 记想法的框里右下角的按钮，和它的悬停提示（网页端）、读屏提示：怎么按。 */
  hint: "Enter to save · Shift+Enter for a new line",
  save: "Save",
  /** 点开的行下面的操作行：立项（按钮上的字在 common.action.promote，这是读屏名）、修改、删除（点了变成 confirmRemove），
   * 修改中换成保存、取消；原地改时的读屏提示（怎么按）。 */
  promoteLabel: "Promote idea: {{text}}",
  change: "Edit",
  remove: "Delete",
  editSave: "Save",
  cancel: "Cancel",
  editHint: "Enter to save · Shift+Enter for a new line · Esc to cancel",
  /** 项目栏头种子按钮、手机悬浮种子按钮的悬停说明、读屏名，它们弹的框的标题（只记想法）。 */
  capture: "New idea",
  /** 侧栏种子按钮的悬停、读屏名，命令面板那一条和它弹的框的标题（能记也能管的「想法」面板）。 */
  panel: "Ideas",
  /** 面板顶栏右端跳这个项目项目页的图标按钮：悬停提示和读屏名；项目标题按钮、项目列表的行写着数时的读屏名（想法和「立项」组需求的条数之和）。 */
  openLabel: "Open project “{{project}}”",
  tabLabel_one: "{{project}}, {{count}} idea or promotion",
  tabLabel_other: "{{project}}, {{count}} ideas and promotions",
  /** 项目标题按钮的读屏提示（点了开项目列表）；展开时顶栏右端关闭按钮的读屏名。 */
  switchProject: "Switch project",
  closePicker: "Close project list",
  /** 项目列表的搜索框（灰字、读屏名）、清空按钮，搜不到时的一句。 */
  searchProjects: "Search projects",
  clearSearch: "Clear search",
  noProjectMatch: "No projects match “{{query}}”",
  noProjects: "No projects on the board yet",
  edit: "Edit idea: {{text}}",
  /** 「想法」段头右边的「选择」（有想法时才有）；「归类立项」、只有一条想法时「立项」的悬浮提示。 */
  select: "Select",
  groupTip: "Have a session sort the ideas into groups and promote each group to a requirement",
  promoteOneTip: "Promote this idea to a requirement",
  /** 选择模式里「想法」段头右边：勾了几条时的「立项 N」和它的读屏名、完成；「立项」的提示写全，免得读成新建项目。 */
  promotePicked: "Promote {{count}}",
  promotePickedLabel_one: "Promote {{count}} selected idea",
  promotePickedLabel_other: "Promote {{count}} selected ideas",
  promoteTip: "Promote the selected ideas to one requirement",
  finish: "Done",
  /** 选择模式里一行的勾选框（读屏名）。 */
  pick: "Select idea: {{text}}",
  /** 操作行「删除」的读屏名，点了一下变成的红字和它的读屏名；选择模式里一行右侧拖动把手的读屏名。 */
  removeLabel: "Delete idea: {{text}}",
  confirmRemove: "Confirm delete",
  confirmRemoveLabel: "Confirm delete idea: {{text}}",
  drag: "Drag to reorder: {{text}}",
  /** 派会话确认框标题里写挂在哪：几条想法一起立项写头一条加条数，归类立项写一共几条。 */
  whereMany: "“{{text}}” and {{count}} more",
  whereAll_one: "{{count}} idea",
  whereAll_other: "{{count}} ideas",
  /** 刚记、还在写进计划的那一行。 */
  saving: "Saving",
  /** 一条想法超过 4 行：第 4 行末尾「…展开」，展开了「收起」（点开的行在操作行右端）。 */
  expand: "Show more",
  collapse: "Show less",
  /** 想法多了只列最新几条，底下一行展开、收起。 */
  more_one: "{{count}} more idea",
  more_other: "{{count}} more ideas",
  less: "Show fewer",
  /** 项目栏头种子按钮在「依赖图」「项目数据」页弹的小框、手机悬浮种子按钮弹的框记上了：记到了哪个项目。 */
  saved: "Saved to “{{project}}”",
  addFailed: "Couldn't save the idea: {{reason}}",
  editFailed: "Couldn't change the idea: {{reason}}",
  removeFailed: "Couldn't delete the idea: {{reason}}",
  moveFailed: "Couldn't save the order: {{reason}}",
};

type En = typeof en;

const zh: Mirror<En> = {
  placeholder: "记一个想法…",
  hint: "回车记下 · Shift+回车换行",
  save: "记下",
  promoteLabel: "立项想法：{{text}}",
  change: "修改",
  remove: "删除",
  editSave: "保存",
  cancel: "取消",
  editHint: "回车保存 · Shift+回车换行 · Esc 取消",
  capture: "记想法",
  panel: "想法",
  openLabel: "打开项目「{{project}}」",
  tabLabel_one: "{{project}}，想法和立项共 {{count}} 条",
  tabLabel_other: "{{project}}，想法和立项共 {{count}} 条",
  switchProject: "切换项目",
  closePicker: "收起项目列表",
  searchProjects: "搜索项目",
  clearSearch: "清空搜索",
  noProjectMatch: "没有名字含「{{query}}」的项目",
  noProjects: "看板上还没有项目",
  edit: "修改想法：{{text}}",
  select: "选择",
  groupTip: "派会话把想法归类，每类立成一条需求",
  promoteOneTip: "把这条想法立成一条需求",
  promotePicked: "立项 {{count}}",
  promotePickedLabel_one: "立项已选的 {{count}} 条想法",
  promotePickedLabel_other: "立项已选的 {{count}} 条想法",
  promoteTip: "把勾中的几条一起立成一条需求",
  finish: "完成",
  pick: "勾选想法：{{text}}",
  removeLabel: "删除想法：{{text}}",
  confirmRemove: "确认删除",
  confirmRemoveLabel: "确认删除想法：{{text}}",
  drag: "拖动排序：{{text}}",
  whereMany: "「{{text}}」和另外 {{count}} 条",
  whereAll_one: "{{count}} 条想法",
  whereAll_other: "{{count}} 条想法",
  saving: "正在保存",
  expand: "展开",
  collapse: "收起",
  more_one: "还有 {{count}} 条",
  more_other: "还有 {{count}} 条",
  less: "收起",
  saved: "已记到「{{project}}」",
  addFailed: "想法没记上：{{reason}}",
  editFailed: "想法没改成：{{reason}}",
  removeFailed: "想法没删掉：{{reason}}",
  moveFailed: "先后没存上：{{reason}}",
};

export default { en, zh };
