// 词典：命名空间 shared。shared/ 下几个模块只给结构（代号、数、步的引用），话在这里，由 client/texts.ts 出字。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 等前置步合并、由别的步细化、跟已开工步重叠（shared/after.ts）。几步的写「第 1 步等 N 步」，N 是一共几步。 */
  after: {
    after: "Waiting for “{{name}}” to merge",
    afterMany: "Waiting for “{{name}}” and others ({{count}} steps) to merge",
    detail: "To be detailed by “{{name}}”",
    detailMany: "To be detailed by “{{name}}” and others ({{count}} steps)",
    overlap: "Overlaps with “{{name}}”",
    overlapMany: "Overlaps with “{{name}}” and others ({{count}} steps)",
  },
  /** 领不了的原因（Blocker.code 和参数，代号见 shared/board.ts blockerSchema）。 */
  blocker: {
    /** 列表行右边的状态字，和 StepRow.blocked 那行前面的说法。 */
    blocked: "Can't start",
    blockedReason: "Can't start: {{reason}}",
    /** 步骤详情阻塞清单里按步列的三段的标头。 */
    title: {
      after: "Waiting for these steps to merge",
      overlap: "Scope overlaps with these started steps",
      unscoped: "These started steps have no scope",
    },
    unscopedNote: "No scope written, so overlap can't be checked yet",
    /** 一条原因写全（步骤详情）。 */
    text: {
      after: "Waiting for “{{name}}” to merge",
      "detailed-by": "To be detailed by “{{name}}”",
      overlap: "Overlaps with started step “{{name}}” at {{paths}}",
      overlapNoPaths: "Overlaps with started step “{{name}}”",
      unscoped: "Started step “{{name}}” has no scope",
      "bad-scope": "This step's scope is malformed; run `pg plan check` to see why",
      full: "Parallel limit reached ({{used}}/{{limit}} steps)",
      fullBare: "Parallel limit reached",
      clarify: "Requirement “{{name}}” isn't confirmed yet (use `pg req confirm`)",
      details: "Needs details: missing {{missing}}",
      detailsBare: "Needs details",
      unknown: "Can't start yet ({{code}})",
    },
    /** 一条原因写短（StepRow.blocked，列表第二行）。 */
    short: {
      unscoped: "“{{name}}” has no scope",
      "bad-scope": "Malformed scope",
      full: "Parallel limit reached",
      clarify: "Requirement “{{name}}” needs answers",
      clarifyBare: "Needs answers",
      details: "Not detailed yet",
    },
    /** details 缺的几样（missing）。 */
    missing: { scope: "scope", difficulty: "difficulty", types: "types" },
    /** 范围里的一项：一台机器、整个仓库、别的仓库里的路径。 */
    machine: "machine:{{name}}",
    wholeRepo: "(whole repo)",
    repoPath: "{{repo}} {{path}}",
  },
  /** 模型表（shared/models.ts、shared/board.ts preset）。 */
  models: {
    /** 「规划与运维」的六格（shared/models.ts SESSION_ROWS）；步的格名是类型（common.type）加难度（common.difficulty）。 */
    row: {
      dispatch: "Planning",
      promote: "Promote & clarify",
      detail: "Step detailing",
      retro: "Retrospective",
      deploy: "Deploy & release",
      fallback: "Fallback",
    },
    /** 多类型时标主类型。 */
    primary: "{{type}} (primary)",
    hardReasons: "Why hard: {{reasons}}",
    notSet: "Not set",
    /**
     * 一格为什么用不了（ProviderIssue、ValueIssue，unset 是没设）：不带家名、模型名（主行写了），小写起头接在别的话后面，
     * 单独成句时句首大写（client/texts.ts sentence）。
     */
    issue: {
      disabled: "disabled",
      notReady: "not ready",
      notInPaseo: "not in Paseo",
      error: "error ({{reason}})",
      errorBare: "error",
      noModels: "no models available",
      modelGone: "unknown model",
      noEfforts: "model has no thinking levels",
      effortGone: "unsupported thinking level",
      effortUnset: "thinking level not set",
      listGone: "not in model list",
    },
    /** 一格有问题时开工会怎么办（RowProblem.then）。 */
    then: {
      fallbackCell: "fallback unavailable",
      useFallback: "falls back to {{value}}",
      none: "no fallback available",
    },
    wrong: "{{issue}}; {{then}}",
    /** 项目表里跟着本机默认的格，本机默认那格有问题。 */
    fromDefault: "Local default: {{note}}",
    /** 模型表那格模型对上、思考强度对不上（PresetNote）。 */
    preset: {
      noEfforts: "The model table sets thinking level {{effort}}, but {{model}} has no thinking levels",
      effortGone: "The model table sets thinking level {{effort}}, but {{model}} doesn't have it",
      effortUnset: "The model table sets no thinking level",
    },
    /** 没人盯时会不会停下来等人点（ModeRisk），单独成句。 */
    risk: {
      default: "Uses its own default and may stop to wait for you when unattended",
      stops: "Stops to wait for you when unattended",
      unknown: "Paseo doesn't say whether it needs approval, so it may stop to wait for you when unattended",
    },
    /** 派这一家之前的提醒（modeWarning）。 */
    warningNoMode: "Paseo gave no permission modes for {{provider}}. {{risk}}.",
    warningMode: "{{provider}} dispatches with “{{mode}}”{{said}}. {{risk}}.",
  },
  /** 托管计划仓的同步（shared/sync.ts）。 */
  sync: {
    /** 三档的名字，一样长。 */
    mode: { local: "Local only", origin: "Project repo", custom: "Private remote" },
    /** 三档各一句：说清计划放哪、谁拿得到。 */
    hint: {
      local: "The plan stays on this computer and is never pushed.",
      origin:
        "Pushed to the hidden ref refs/pg/plan in the code repo: kept out of branches, tags and merge requests, but anyone who can read the repo can get it.",
      custom: "Pushed to a separate private repo, for when the code is public but the plan should stay private.",
    },
    visibility: {
      public: "This code repo is public",
      private: "This code repo is private",
      unknown: "Can't tell whether this code repo is public",
    },
    /** 项目页顶上那一条的状态（SyncBanner.kind）。 */
    banner: { conflict: "Sync conflict", pending: "Not synced", failed: "Sync failed" },
    unknownError: "Not changed; reason unknown",
  },
  /** 测试健康的三档（shared/health.ts Level），一样长。 */
  level: { off: "Off", warn: "Warn", block: "Block" },
  /** 项目数据的行数换单位（client/texts.ts SCALES）：英文 K、M、B，中文万、亿（中文用不到第三个）。 */
  figures: { unit1: "{{n}}K", unit2: "{{n}}M", unit3: "{{n}}B" },
};

type En = typeof en;

const zh: Mirror<En> = {
  after: {
    after: "等「{{name}}」合并",
    afterMany: "等「{{name}}」等 {{count}} 步合并",
    detail: "由「{{name}}」细化",
    detailMany: "由「{{name}}」等 {{count}} 步细化",
    overlap: "与「{{name}}」重叠",
    overlapMany: "与「{{name}}」等 {{count}} 步重叠",
  },
  blocker: {
    blocked: "领不了",
    blockedReason: "领不了：{{reason}}",
    title: {
      after: "需等前置步骤合并",
      overlap: "与以下已开工步骤范围重叠",
      unscoped: "以下已开工步骤未填写范围",
    },
    unscopedNote: "未写改动范围，暂无法判断是否重叠",
    text: {
      after: "等「{{name}}」合并",
      "detailed-by": "由「{{name}}」细化",
      overlap: "与已开工步骤「{{name}}」重叠在 {{paths}}",
      overlapNoPaths: "与已开工步骤「{{name}}」重叠",
      unscoped: "已开工步骤「{{name}}」未填写范围",
      "bad-scope": "这一步的范围写法有误，请运行 `pg plan check` 检查",
      full: "已达并行上限（{{used}}/{{limit}} 步）",
      fullBare: "已达并行上限",
      clarify: "需求「{{name}}」还没敲定（用 `pg req confirm`）",
      details: "待细化，缺{{missing}}",
      detailsBare: "待细化",
      unknown: "还领不了（{{code}}）",
    },
    short: {
      unscoped: "「{{name}}」未填写范围",
      "bad-scope": "范围写法有误",
      full: "已达并行上限",
      clarify: "需求「{{name}}」还没澄清",
      clarifyBare: "需求还没澄清",
      details: "还没细化",
    },
    missing: { scope: "范围", difficulty: "难度", types: "类型" },
    machine: "机器:{{name}}",
    wholeRepo: "（整个仓库）",
    repoPath: "{{repo}} {{path}}",
  },
  models: {
    row: {
      dispatch: "规划",
      promote: "立项与澄清",
      detail: "步骤细化",
      retro: "复盘",
      deploy: "部署与发布",
      fallback: "兜底",
    },
    primary: "{{type}}（主）",
    hardReasons: "困难原因：{{reasons}}",
    notSet: "没设",
    issue: {
      disabled: "未启用",
      notReady: "未就绪",
      notInPaseo: "不在 Paseo 中",
      error: "异常（{{reason}}）",
      errorBare: "异常",
      noModels: "无可用模型",
      modelGone: "无此模型",
      noEfforts: "该模型无思考强度选项",
      effortGone: "不支持该思考强度",
      effortUnset: "未选思考强度",
      listGone: "已不在可用名单中",
    },
    then: {
      fallbackCell: "无法兜底",
      useFallback: "回退至 {{value}}",
      none: "无可用兜底",
    },
    wrong: "{{issue}}，{{then}}",
    fromDefault: "本机默认：{{note}}",
    preset: {
      noEfforts: "模型表写的思考强度 {{effort}}，{{model}} 没有思考强度可选",
      effortGone: "模型表写的思考强度 {{effort}}，{{model}} 没有这一档",
      effortUnset: "模型表没写思考强度",
    },
    risk: {
      default: "派出去照它自己的默认，没人盯时可能停下来等你点",
      stops: "没人盯时会停下来等你点",
      unknown: "Paseo 没标它要不要人点，没人盯时可能停下来等你点",
    },
    warningNoMode: "Paseo 没给 {{provider}} 的权限模式，{{risk}}。",
    warningMode: "{{provider}} 派出去用「{{mode}}」{{said}}，{{risk}}。",
  },
  sync: {
    mode: { local: "仅存本机", origin: "项目仓库", custom: "私有远端" },
    hint: {
      local: "计划只在这台电脑上，不推到任何远端。",
      origin: "推到代码仓库的隐藏引用 refs/pg/plan：不进分支、标签和合并请求，能读这个仓库的人都拿得到。",
      custom: "推到另填的私有仓库：代码公开、计划保密时用。",
    },
    visibility: {
      public: "这个代码仓库是公开的",
      private: "这个代码仓库是私有的",
      unknown: "看不出这个代码仓库是不是公开的",
    },
    banner: { conflict: "同步冲突", pending: "待同步", failed: "同步失败" },
    unknownError: "没改上，原因不明",
  },
  level: { off: "关闭", warn: "提醒", block: "拦截" },
  figures: { unit1: "{{n}} 万", unit2: "{{n}} 亿", unit3: "{{n}} 亿" },
};

export default { en, zh };
