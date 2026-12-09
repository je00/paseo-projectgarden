// 词典：命名空间 models（client/models.tsx：设置里的「模型表」页）。节名、行名、格子的值在 shared.models（client/texts.ts）；
// 家名、模型名、档名、权限模式的名字和说明照 Paseo 给的，不进词典。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 上面选看哪张表。 */
  scope: {
    label: "Table",
    localDefault: "Local default",
    defaultNote: "Every project starts steps with this table; a project can override single cells.",
    projectNote_one: "{{project}}: {{count}} cell overridden; the rest follow the local default.",
    projectNote_other: "{{project}}: {{count}} cells overridden; the rest follow the local default.",
  },
  /** 「看哪张表」下面的三个分栏，角标的读屏名。 */
  tab: {
    steps: "Steps",
    sessions: "Planning & ops",
    modes: "Default modes",
    a11yBadge_one: "{{label}}, {{count}} issue",
    a11yBadge_other: "{{label}}, {{count}} issues",
  },
  /** 「步骤开发」一类收起时的摘要行：读屏名。 */
  section: {
    a11yCollapsed: "{{type}}: {{summary}}. Tap to show the three cells",
    a11yExpanded: "{{type}}. Tap to hide",
  },
  loading: "Getting the model list from Paseo…",
  unreadable: "Couldn't read the model table: {{error}}",
  /** 一行（一格）。 */
  row: {
    a11y: "{{label}}: {{value}}{{own}}{{problem}}. Tap to change",
    a11yOwn: ", overridden for this project",
    a11yInvalid: ", invalid ({{problem}})",
    a11yUnavailable: ", unavailable ({{problem}})",
    own: "Overridden",
    wrong: "Invalid",
    unavailable: "Unavailable",
    /** 没设、跟上级取模型的格。 */
    followsPlanning: "Follows planning",
    followsFallback: "Follows fallback",
    /** 这一格存了权限覆写；存的那个 Paseo 里没了。 */
    mode: "Mode: {{mode}}",
    modeGone: "Mode gone: {{mode}}",
  },
  /** 点一行弹出来改。 */
  editor: {
    /** 这一格自己写的有问题、跟着的本机默认那格有问题（problem 照模型表行下那句）。 */
    current: "Current {{value}}: {{problem}}",
    defaultProblem: "Local default {{value}}: {{problem}}",
    localDefault: "Local default: {{value}}",
    revert: "Revert",
    followsDefault: "Follows default",
    /** 本机默认表里跟上级的格，自己写了：说明、恢复按钮、恢复以后的提示。 */
    custom: {
      dispatch: "Customized; unset, it follows planning",
      fallback: "Customized; unset, it follows fallback",
    },
    restore: {
      dispatch: "Follow planning",
      fallback: "Follow fallback",
    },
    restored: {
      dispatch: "{{where}} follows planning again",
      fallback: "{{where}} follows fallback again",
    },
    /** 权限那一行：「跟随…」写跟的是谁和解析出来的模式。 */
    mode: {
      label: "Permission mode",
      follow: "Follow ({{mode}})",
      fromProvider: "Not set here; follows the provider's default",
      fromDefault: "Not set here; follows this cell in the local default table",
      fromRow: "Not set here; follows {{row}}",
      hintJoin: ". ",
      none: "none",
      lost: "“{{mode}}” is no longer available; saving switches this cell back to following",
    },
    modeSaved: "Saved: {{where}} mode → {{mode}}",
    modeNotSaved: "The permission mode wasn't saved; open the cell and save again",
    cancel: "Cancel",
    save: "Save",
    notSaved: "Couldn't save: {{error}}",
    saved: "Saved: {{where}} → {{value}}",
    reverted: "Reverted: {{where}} follows the local default",
    unknownReason: "unknown reason",
  },
  /** 「派出去用哪个模式」那一节。 */
  modes: {
    title: "Each provider's default; cells without their own mode use it",
    none: "Paseo gave no permission modes for any provider",
    reading: "Loading…",
    unreadable: "Couldn't read the saved choices; dispatching with Auto",
    reset: "Clear and choose again",
    notSaved: "Not saved; choose again",
    gone: "“{{mode}}” is no longer available; using this one for now",
    stops: "Stops to wait for you when unattended",
  },
  /** 页底一行：清单从哪来、什么时候交给 pg、每家几个。 */
  list: {
    source: "Models from Paseo",
    synced: "Models from Paseo, synced to pg at {{time}}",
    count_one: "{{provider}}: {{count}} model",
    count_other: "{{provider}}: {{count}} models",
    off_one: "{{count}} more provider unavailable",
    off_other: "{{count}} more providers unavailable",
    syncFailed: "Couldn't sync to pg: {{error}}",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  scope: {
    label: "看哪张表",
    localDefault: "本机默认",
    defaultNote: "所有项目照这张表开工；项目可以单独改几格。",
    projectNote_one: "{{project}}：改过 {{count}} 格，其余照本机默认。",
    projectNote_other: "{{project}}：改过 {{count}} 格，其余照本机默认。",
  },
  tab: {
    steps: "步骤开发",
    sessions: "规划与运维",
    modes: "默认权限",
    a11yBadge_one: "{{label}}，{{count}} 处有问题",
    a11yBadge_other: "{{label}}，{{count}} 处有问题",
  },
  section: {
    a11yCollapsed: "{{type}}：{{summary}}，点了展开三格",
    a11yExpanded: "{{type}}，点了收起",
  },
  loading: "正在从 Paseo 取模型清单……",
  unreadable: "没读到模型表：{{error}}",
  row: {
    a11y: "{{label}}：{{value}}{{own}}{{problem}}，点了改",
    a11yOwn: "，这个项目改过",
    a11yInvalid: "，有误（{{problem}}）",
    a11yUnavailable: "，不可用（{{problem}}）",
    own: "改过",
    wrong: "有误",
    unavailable: "不可用",
    followsPlanning: "跟规划",
    followsFallback: "跟兜底",
    mode: "权限：{{mode}}",
    modeGone: "权限没了：{{mode}}",
  },
  editor: {
    current: "当前 {{value}}：{{problem}}",
    defaultProblem: "本机默认 {{value}}：{{problem}}",
    localDefault: "本机默认：{{value}}",
    revert: "撤回",
    followsDefault: "跟着默认",
    custom: {
      dispatch: "已自定义；不设时跟规划",
      fallback: "已自定义；不设时跟兜底",
    },
    restore: {
      dispatch: "恢复跟随规划",
      fallback: "恢复跟随兜底",
    },
    restored: {
      dispatch: "{{where}} 恢复跟随规划了",
      fallback: "{{where}} 恢复跟随兜底了",
    },
    mode: {
      label: "权限",
      follow: "跟随（{{mode}}）",
      fromProvider: "没单独设，跟这一家的默认权限",
      fromDefault: "没单独设，跟本机默认表这一格",
      fromRow: "没单独设，跟「{{row}}」那一格",
      hintJoin: "；",
      none: "无",
      lost: "选过的「{{mode}}」没了，存一下这一格就改回跟随",
    },
    modeSaved: "改好了：{{where}} 权限 → {{mode}}",
    modeNotSaved: "权限没存上，点开这一格再存一次",
    cancel: "取消",
    save: "保存",
    notSaved: "没改成：{{error}}",
    saved: "改好了：{{where}} → {{value}}",
    reverted: "撤回了：{{where}} 照本机默认",
    unknownReason: "原因不明",
  },
  modes: {
    title: "各家的默认：没单独改过权限的格派出去用这个",
    none: "Paseo 没给哪一家的权限模式",
    reading: "正在读……",
    unreadable: "读不了存的，派出去照 Auto",
    reset: "清掉重选",
    notSaved: "没存成，再选一次",
    gone: "选过的「{{mode}}」没了，先用这个",
    stops: "没人盯会停下来",
  },
  list: {
    source: "能选的模型来自 Paseo",
    synced: "能选的模型来自 Paseo，{{time}} 同步给 pg",
    count_one: "{{provider}} {{count}} 个",
    count_other: "{{provider}} {{count}} 个",
    off_one: "另 {{count}} 家用不了",
    off_other: "另 {{count}} 家用不了",
    syncFailed: "没同步给 pg：{{error}}",
  },
};

export default { en, zh };
