// 词典：命名空间 attachments。需求、步骤说明里的附件（client/attachment-*.tsx）：汇总卡、正文里的图卡和预览卡、占位条、
// 提问卡的附件区和卡内直览、全屏预览和手机应用里的说明抽屉。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  title: "Attachments",
  /** 汇总卡头右边：需求页「4 项 · 2.1 MB」，步骤页「本步 2 · 需求 4」。 */
  summary: {
    req: "{{count}} items · {{size}}",
    step: "Step {{own}} · Requirement {{req}}",
  },
  groups: {
    own: "This step ({{count}})",
    req: "From the requirement ({{count}})",
    round: "Shared with this round ({{count}})",
    question: "Attached to this question ({{count}})",
  },
  fromReq: "From the requirement",
  show: "Show",
  hide: "Hide",
  /** 来源胶囊：draft:… 是本机草稿（assets/… 的正式附件不画胶囊）。 */
  draft: "Draft",
  mockup: "Mockup",
  draftNote: "Drafts stay on this machine until promoted",
  /** 草稿不在这台机器上（多半是在别的设备上提的问）。 */
  unavailable: "Only visible on the device that made it",
  removed: "Attachment removed: {{label}}",
  notFound: "Attachment not found: {{path}}",
  action: {
    image: "View",
    frame: "Open preview",
    pdf: "Preview",
    text: "Preview",
    fallback: "Details",
  },
  /** 提问卡里点开进 Paseo 内置文件标签：宽屏「新标签打开」，卡内直览的文字另有说法；窄屏是对话上方的文件页。 */
  tab: {
    row: "Open in a tab",
    text: "Read all in a tab",
    full: "View full screen",
  },
  /** 提问卡里的图点开进看图浮窗。 */
  viewFull: "View full size",
  /** 卡内超长图：原地展开整张、收回限高。 */
  expand: "Show full image",
  collapse: "Collapse",
  /** Markdown 预览顶栏的切换：现在是排版就给「源码」，反之亦然。 */
  rendered: "Formatted",
  source: "Source",
  loading: "Loading…",
  failed: "Couldn't load it: {{error}}",
  retry: "Retry",
  close: "Close",
  prev: "Previous",
  next: "Next",
  position: "{{index}} of {{count}}",
  resetZoom: "Reset zoom",
  download: "Download",
  copy: "Copy",
  copyPath: "Copy path",
  copied: "Copied",
  copyFailed: "Couldn't copy",
  truncated: "Showing the first {{size}}.",
  truncatedDownload: "Showing the first {{size}}. Download it for the whole file.",
  frameNote: "Isolated preview, no network access",
  /** 手机应用里点开 SVG、交互小样、PDF：只给说明、「查看预览图」和「复制路径」。 */
  sheet: {
    frame: "Interactive mockups open in the browser or desktop app.",
    pdf: "PDFs open in the browser or desktop app.",
    svg: "SVG images open in the browser or desktop app.",
    gallery: "View preview images",
    upgrade: "Update Paseo to 0.20 or later to view it on your phone.",
  },
  /** 手机应用里超过 1 MB 的图先出文件卡。 */
  large: "{{size}} image, tap to load",
  badge: "{{count}} attachments",
};

type En = typeof en;

const zh: Mirror<En> = {
  title: "附件",
  summary: {
    req: "{{count}} 项 · {{size}}",
    step: "本步 {{own}} · 需求 {{req}}",
  },
  groups: {
    own: "本步附件（{{count}}）",
    req: "所属需求附件（{{count}}）",
    round: "本轮公共附件（{{count}}）",
    question: "本题附件（{{count}}）",
  },
  fromReq: "来自需求",
  show: "展开",
  hide: "收起",
  draft: "草稿",
  mockup: "交互小样",
  draftNote: "草稿仅留本机，拍板后转正同步",
  unavailable: "仅原设备可见",
  removed: "附件已清理：{{label}}",
  notFound: "找不到附件：{{path}}",
  action: {
    image: "查看大图",
    frame: "打开预览",
    pdf: "预览",
    text: "预览内容",
    fallback: "查看",
  },
  tab: {
    row: "新标签打开",
    text: "新标签看全文",
    full: "全屏看",
  },
  viewFull: "查看大图",
  expand: "展开全图",
  collapse: "收起",
  rendered: "排版",
  source: "源码",
  loading: "正在读取…",
  failed: "没能读出来：{{error}}",
  retry: "重试",
  close: "关闭",
  prev: "上一张",
  next: "下一张",
  position: "{{index}} / {{count}}",
  resetZoom: "复位缩放",
  download: "下载",
  copy: "复制",
  copyPath: "复制路径",
  copied: "已复制",
  copyFailed: "没能复制",
  truncated: "只显示前 {{size}}。",
  truncatedDownload: "只显示前 {{size}}，完整内容请下载。",
  frameNote: "隔离预览，不联网",
  sheet: {
    frame: "交互小样请在浏览器或桌面应用里打开。",
    pdf: "PDF 请在浏览器或桌面应用里打开。",
    svg: "SVG 图请在浏览器或桌面应用里打开。",
    gallery: "查看预览图",
    upgrade: "把 Paseo 升到 0.20 及以上，手机上就能直接看。",
  },
  large: "{{size}} 的图，点开再读",
  badge: "{{count}} 个附件",
};

export default { en, zh };
