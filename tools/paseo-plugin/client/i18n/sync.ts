// 词典：命名空间 sync。计划同步和接入项目（client/sync.tsx）：项目页顶上那一组、接入项目的弹框、设置「计划同步」页。
// 三档名字、可见性、横条状态在 shared.sync（client/texts.ts）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  unknownReason: "unknown reason",
  /** 项目页最上面那一组。 */
  group: {
    conflict_one: "{{count}} file changed on both sides",
    conflict_other: "{{count}} files changed on both sides",
    pending_one: "{{count}} local commit not pushed yet",
    pending_other: "{{count}} local commits not pushed yet",
    failed: "The last push failed",
    synced: "Synced",
    syncFailed: "Couldn't sync: {{reason}}",
    settings: "Settings",
    retry: "Retry",
    sync: "Sync",
  },
  /** 设置「计划同步」页。 */
  settings: {
    all: "This computer",
    privateDefault: "Sync private repos by default",
    privateDefaultHint: "When a newly added project's code repo is confirmed private, its plan is pushed to a hidden ref in that repo automatically.",
    changeFailed: "Couldn't change it: {{reason}}",
    readFailed: "Couldn't read it: {{reason}}",
    one: "Per project",
    empty: "No projects added yet (older projects that keep their plan in the code repo don't need this).",
    where: "Plan location",
    url: "URL",
    urlPlaceholder: "Private repo, ssh:// or https://",
    ref: "Ref",
    refHint: "Defaults to {{ref}}",
    saveCustom: "Save as private remote",
    save: "Save",
    moved: "Plan location set to {{mode}}",
    saved: "Saved",
    lastError: "Last sync failed: {{error}}",
    /** 现在的同步目标一行（几段用 · 隔开）。 */
    now: "Current: {{where}}",
    pending_one: "{{count}} commit not synced",
    pending_other: "{{count}} commits not synced",
    syncedAt: "Last synced {{time}}",
    /** 项目模板语言（托管配置的 language）：两项写自称（i18n/native.ts）。 */
    language: "Project language",
    languageHint: "Language for requirement pages, inbox items and session openers written for this project.",
    languageUnset: "Not set yet. Language for requirement pages, inbox items and session openers written for this project.",
  },
  /** 代码仓库公开或看不出时，开项目仓库同步前问的那一句。 */
  visibility: {
    title: "Push to the project repo?",
    sentence: "{{text}}.",
    body: "The plan goes to the hidden ref {{ref}}, outside branches and merge requests, but anyone can still git fetch it from a public repo. To keep the plan private, use a private remote.",
    cancel: "Cancel",
    useCustom: "Use a private remote",
    confirm: "Push anyway",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  unknownReason: "原因不明",
  group: {
    conflict_one: "{{count}} 个文件两边都改了",
    conflict_other: "{{count}} 个文件两边都改了",
    pending_one: "本机 {{count}} 个提交还没推上去",
    pending_other: "本机 {{count}} 个提交还没推上去",
    failed: "上次推送没成",
    synced: "同步好了",
    syncFailed: "没同步上：{{reason}}",
    settings: "设置",
    retry: "重试",
    sync: "同步",
  },
  settings: {
    all: "本机默认",
    privateDefault: "确认的私有仓默认开启同步",
    privateDefaultHint: "新接入的项目，代码仓库确认是私有的，计划自动推到它的隐藏引用。",
    changeFailed: "没改上：{{reason}}",
    readFailed: "没读到：{{reason}}",
    one: "按项目设置",
    empty: "还没有接入的项目（计划还在代码仓里的老项目不用设）。",
    where: "计划放哪",
    url: "地址",
    urlPlaceholder: "ssh:// 或 https:// 的私有仓库",
    ref: "引用",
    refHint: "不填用 {{ref}}",
    saveCustom: "存成私有远端",
    save: "保存",
    moved: "计划改成{{mode}}",
    saved: "存好了",
    lastError: "上次同步：{{error}}",
    now: "现在：{{where}}",
    pending_one: "待同步 {{count}} 个提交",
    pending_other: "待同步 {{count}} 个提交",
    syncedAt: "{{time}} 同步过",
    language: "模板语言",
    languageHint: "这个项目新写的需求页、收件箱事项和派出去的会话开场白用这个语言。",
    languageUnset: "还没设。这个项目新写的需求页、收件箱事项和派出去的会话开场白用这个语言。",
  },
  visibility: {
    title: "推到项目仓库？",
    sentence: "{{text}}。",
    body: "计划推到隐藏引用 {{ref}}，不进分支和合并请求；但公开仓库的隐藏引用外人仍可 git fetch 拉到。计划要保密就改用私有远端。",
    cancel: "取消",
    useCustom: "改用私有远端",
    confirm: "仍然开启",
  },
};

export default { en, zh };
