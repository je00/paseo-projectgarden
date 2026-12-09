// 词典：命名空间 adopt。接入项目（client/adopt.tsx）：吸底的「接入项目」、接入弹框、空态卡片、「其他 Paseo 项目」、
// Paseo 新项目的轻提示、初始化 Git 确认、待建初始提交的引导条、取消接入确认框、自动接入开关。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  title: "Add project",
  /** 吸底的按钮（读屏带上还没接入的个数）。 */
  button: "Add project",
  buttonA11y_one: "Add project, {{count}} Paseo project not added yet",
  buttonA11y_other: "Add project, {{count}} Paseo projects not added yet",
  intro: "Adding a project only creates a separate plan on this computer and leaves the code folder alone. Plain folders ask you to confirm initializing Git first.",
  /** 一个项目都没接入时主区的卡片。 */
  empty: {
    top: "No projects added yet",
    title: "Add a project from Paseo",
    intro: "Adding a project only creates a separate plan on this computer. Nothing new is written into the code folder.",
    none: "Paseo has no projects to add yet.",
  },
  filter: "Filter Paseo projects by name or path…",
  noMatch: "No project matches.",
  nonGit: "Not Git",
  plainFolders_one: "Other plain folders ({{count}})",
  plainFolders_other: "Other plain folders ({{count}})",
  add: "Add",
  ignore: "Ignore",
  restore: "Restore",
  ignoredTitle_one: "Ignored ({{count}})",
  ignoredTitle_other: "Ignored ({{count}})",
  allAdded: "Every Paseo project is added.",
  hooks: "Also install this repository's Git hooks (optional)",
  hooksNote:
    "Writes only to .git/hooks/. It doesn't change files in your working tree or overwrite hooks from other tools, and it's removed automatically when you detach the project or uninstall the plugin.",
  guide:
    "To create a project or open another folder, click “New workspace” in the Paseo sidebar, click the project name to open the list, then choose “Add project” at the bottom. It shows up here as soon as it's added.",
  added: "Added {{name}}",
  failed: "Couldn't add: {{reason}}",
  hookFailed: "{{name}} was added, but the Git hooks weren't installed: {{reason}}",
  ignored: "Ignored {{name}}. You can restore it under Add project.",
  ignoreFailed: "Couldn't ignore it: {{reason}}",
  restored: "Restored {{name}}",
  restoreFailed: "Couldn't restore it: {{reason}}",
  loadingProject: "Loading the project you just added…",
  /** 已接入项目下面默认折叠的一组。 */
  other: {
    title: "Other Paseo projects",
    summary_one: "{{count}} not added",
    summary_other: "{{count}} not added",
  },
  /** 在 Paseo 里新加了项目：顶栏下面的轻提示条，自动接入后的轻提示。 */
  arrival: {
    found: "New Paseo project {{name}}",
    add: "Add now",
    ignore: "Ignore",
    autoAdded: "Added new Paseo project {{name}} automatically",
    autoFailed: "Couldn't add new Paseo project {{name}} automatically: {{reason}}",
  },
  /** 接入普通文件夹前的确认。 */
  init: {
    title: "Initialize Git and add {{name}}",
    whyLabel: "Why Git?",
    why: "Project Garden keeps each step's changes apart on Git branches. Confirming runs git init -b main in {{root}}.",
    promiseLabel: "Safety promise:",
    promise: "Only a local .git folder is created. Your existing files are never changed, deleted or uploaded.",
    emptyTitle: "Empty folder: set up in one go",
    emptyBody: "An empty initial commit is made as well, so you can raise requirements and start right after adding it.",
    filesTitle: "This folder already has files",
    filesBody:
      "Existing files aren't committed automatically, so keys or large files don't end up in history. You can capture ideas and raise requirements right away; before the first step starts you'll be guided to check .gitignore and make the initial commit.",
    confirm: "Initialize Git and add",
    cancel: "Cancel",
  },
  /** 零提交项目：项目页顶上的引导条。 */
  zero: {
    title: "Initial commit needed",
    body: "This repository has no commits yet. Check .gitignore and make the initial commit before starting a step; you can capture ideas and raise requirements meanwhile.",
  },
  /** 取消接入（项目栏头右上、设置「计划同步」按项目设置）。 */
  detach: {
    link: "Detach…",
    title: "Detach {{name}}",
    body: "Removes the Git hooks this plugin installed in the repository's .git/hooks/ (hooks from other tools stay), takes the project off this computer's project list and adds it to Ignored.",
    safe: "The code repository and the project in Paseo aren't touched. The local plan is kept by default, and adding the same folder again picks it up.",
    purge: "Also delete this project's local plan data",
    purgeHint: "Deletes requirement pages, step records and idea history. This can't be undone, but the code repository is never touched.",
    confirm: "Detach",
    confirmPurge: "Detach and delete data",
    again: "Click again to delete the data",
    running: "Detaching…",
    cancel: "Cancel",
    close: "Close",
    done: "Detached {{name}}",
    failed: "Couldn't detach: {{reason}}",
    kept: "Left in place:",
    notRemoved: "Couldn't remove:",
    settingsLabel: "Detach this project",
    settingsHint: "Removes this plugin's Git hooks and takes the project off this computer's list. The code repository and Paseo stay as they are.",
  },
  /** 设置「常规」页的开关。 */
  auto: {
    label: "Add new Git projects from Paseo automatically",
    hint: "Only Git projects added to Paseo after you turn this on, and not ignored, are added. Older folders and plain folders are left alone.",
    failed: "Couldn't change it: {{reason}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  title: "接入项目",
  button: "接入项目",
  buttonA11y_one: "接入项目，Paseo 里还有 {{count}} 个没接入",
  buttonA11y_other: "接入项目，Paseo 里还有 {{count}} 个没接入",
  intro: "接入只在本机建立独立计划仓，不改代码工作区；普通文件夹接入前会请你确认初始化 Git。",
  empty: {
    top: "还没有已接入的项目",
    title: "接入 Paseo 中的项目",
    intro: "接入只在本机建立独立计划仓，不往代码工作区新增任何文件。",
    none: "Paseo 里还没有可以接入的项目。",
  },
  filter: "按名称或路径筛选 Paseo 项目…",
  noMatch: "没有对得上的项目。",
  nonGit: "非 Git",
  plainFolders_one: "其他普通文件夹（{{count}}）",
  plainFolders_other: "其他普通文件夹（{{count}}）",
  add: "接入",
  ignore: "忽略",
  restore: "恢复",
  ignoredTitle_one: "已忽略（{{count}}）",
  ignoredTitle_other: "已忽略（{{count}}）",
  allAdded: "Paseo 里的项目都接入了。",
  hooks: "同时安装本仓库 Git 钩子（可选）",
  hooksNote: "仅写入 .git/hooks/，不改工作区文件、不覆盖外部钩子；取消接入项目或卸载插件时会自动移除。",
  /** 照抄 Paseo 中文界面的字（项目列表底部那项 Paseo 自己译作「添加 project」，12-04 在测试实例上核过）。 */
  guide: "想新建项目或打开其他本地文件夹？在 Paseo 侧栏点「新建工作区」，点项目名展开列表，在底部选「添加 project」，添加后会立刻显示在这里。",
  added: "接入了{{name}}",
  failed: "没接上：{{reason}}",
  hookFailed: "{{name}}已接入，Git 钩子没装上：{{reason}}",
  ignored: "已忽略{{name}}，可在「接入项目」里恢复。",
  ignoreFailed: "没忽略成：{{reason}}",
  restored: "恢复了{{name}}",
  restoreFailed: "没恢复成：{{reason}}",
  loadingProject: "正在载入刚接入的项目…",
  other: {
    title: "其他 Paseo 项目",
    summary_one: "{{count}} 个未接入",
    summary_other: "{{count}} 个未接入",
  },
  arrival: {
    found: "发现 Paseo 新项目{{name}}",
    add: "立即接入",
    ignore: "忽略",
    autoAdded: "已自动接入 Paseo 新项目{{name}}",
    autoFailed: "没能自动接入 Paseo 新项目{{name}}：{{reason}}",
  },
  init: {
    title: "初始化 Git 并接入{{name}}",
    whyLabel: "为什么需要 Git？",
    why: "Project Garden 用 Git 分支隔离每一步改动。确认后将为目录 {{root}} 执行 git init -b main。",
    promiseLabel: "安全承诺：",
    promise: "仅创建本地 .git 目录，绝不改动、不删除也不上传你的任何已有文件。",
    emptyTitle: "空目录将自动完成初始化",
    emptyBody: "将顺手创建一条空初始提交，接入完成即可直接提需求并开工。",
    filesTitle: "检测到目录内已有文件",
    filesBody: "不会自动提交现有文件，避免误把密钥或大文件写进历史。接入后可立即记想法与提需求；首次开工前会引导你先核对 .gitignore 完成初始基线提交。",
    confirm: "初始化 Git 并接入",
    cancel: "取消",
  },
  zero: {
    title: "待建初始提交",
    body: "这个仓库还没有提交。开工前先核对 .gitignore 并完成初始基线提交；在此之前可以照常记想法、提需求。",
  },
  detach: {
    link: "取消接入…",
    title: "取消接入{{name}}",
    body: "将自动移除本插件在该仓库 .git/hooks/ 中安装的钩子（保留其他工具的钩子），并把该项目移出本机项目管理列表、记入「已忽略」。",
    safe: "代码仓库本身与 Paseo 中的项目完全不受影响。默认保留本机计划记录，日后重新接入同目录可原地恢复。",
    purge: "同时彻底删除本机计划数据",
    purgeHint: "删除需求页、步骤记录与想法历史（不可恢复，但绝不动代码仓库）。",
    confirm: "确认取消接入",
    confirmPurge: "取消接入并删除数据",
    again: "再点一次，确认删除数据",
    running: "正在取消接入…",
    cancel: "取消",
    close: "关闭",
    done: "已取消接入{{name}}",
    failed: "没取消接入：{{reason}}",
    kept: "留下了：",
    notRemoved: "没删掉：",
    settingsLabel: "取消接入这个项目",
    settingsHint: "移除本插件装的 Git 钩子，把项目移出本机列表；代码仓库和 Paseo 都不动。",
  },
  auto: {
    label: "自动接入 Paseo 新增的 Git 项目",
    hint: "开启后，只把之后在 Paseo 新加、没忽略的 Git 项目自动接入；不回溯旧目录，也不碰普通文件夹。",
    failed: "没改上：{{reason}}",
  },
};

export default { en, zh };
