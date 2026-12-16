// 起会话的确认框不碰界面的那部分：打开时填哪个模型、写它从哪来、要不要直接进「选择模型」那一屏；模型的「换」切到
// 那一屏、权限的「换」原地展开，一次只开一样；这一次改的模型、权限模式默认只交给这一次，勾了「同时应用到配置」
// 才在派出前写回模型表和设置（写什么见 client/apply.ts）。
// 两行下面是「补充要求」框（字存在 client/dispatch-store.ts，这里只管框多高、哪个键派出）。界面在 client/dispatch.tsx。
// 规划（种类 plan）的框顶上多三个场景单选和自动推进卡里的「合并后自动部署」，框头写将起的会话名；「合并后自动部署」
// 开关和部署时机没在框里点过时，沿用该项目记住的选择（主机级设置 PLAN_AUTO_DEPLOY）。
// 归类立项（种类 group）的框顶上多两选一的澄清方式，没在框里点过时用上次选的（主机级设置 GROUP_CLARIFY）。
// 不引 react、react-native，离线测试直接引（tests/confirm.test.mts）。
import {
  type AutoDeployPreference,
  type AutoDeployTiming,
  autoAllowed,
  type ClarifyMode,
  type DispatchKind,
  type DispatchSubject,
  isStepKind,
  type ModelPick,
  type Models,
  type Origin,
  type PlanMode,
  type PresetNote,
  preset,
  type SessionReservation,
} from "../shared/board";
import { titleFor } from "../shared/i18n/session-titles";
import type { PgLang } from "../shared/settings";
import {
  type Cached,
  findOffered,
  type ModeRisk,
  modeRisk,
  type Offered,
  type OfferedMode,
  problemOf,
  type ProviderIssue,
  providerProblem,
  sameValue,
  type ValueIssue,
} from "../shared/models";
import { cellMode, cellOf, modeChain, type ModeSettings } from "../shared/modes";
import type { I18n } from "./i18n";
import { INPUT_ONE_LINE, type InputBounds } from "./inbox-store";
import { effortFor } from "./picker";
import type { ReleaseGroup } from "./release-list";
import type { DeployGroup } from "./sections";
import { presetNoteText, providerIssueText, reasonText, rowName, valueIssueText, valueLabel } from "./texts";

type T = Pick<I18n, "t">;

/** 点了一个起会话的按钮。where 是按钮挂在哪（步名、需求名、「等你部署」），弹框里写。 */
export interface DispatchAsk extends DispatchSubject {
  label: string;
  where: string;
  /** 行上的需求和步骤带上看板补齐的占位，确认时沿用。 */
  reservation?: SessionReservation;
  /** 同一件事派过、这会儿停着的会话：先问是去看它还是再派一个。 */
  idle?: { title: string; agentId: string } | null;
  /** 部署：本次带部署的步，按需求分组，弹框里列出来。 */
  deploy?: DeployGroup[];
  /** 发布：待发布清单按需求分组（步带受影响的发布目标），弹框里列目标和步；版本号不在这算，由会话跑 pg release status。 */
  release?: ReleaseGroup[];
  /** 开工、接手：这一步中了哪几个困难判定项（StepRow.hits），模型来源下面写「困难原因：…」。 */
  hits?: number[] | null;
  /** 派出去了（服务端回了成）以后要做的：选择模式里立项完退出选择模式。 */
  onDispatched?: () => void;
  /** 规划：出会话名用的项目语言，项目是不是全自动部署（项目详情 deploy_auto，决定画不画「合并后自动部署」）。 */
  planning?: { lang: PgLang; deployAuto: boolean };
  /** 讨论：从答复、办完、修改弹窗带过来的没交的草稿，服务端写进开场白当负责人的初步想法。 */
  draft?: string | null;
  /** 派出去、读回对得上以后直接跳进新会话；没给时讨论跳、别的不跳。 */
  autoOpen?: boolean;
}

/**
 * 规划框里选的场景和本次点过的自动部署开关、时机。没点过是 null，由 planShown 补上。
 * 跟补充要求一样存在 client/dispatch-store.ts，模型表还在取时也能选，取回来不重置。
 */
export interface PlanChoice {
  mode: PlanMode;
  autoDeploy: boolean | null;
  autoDeployTiming: AutoDeployTiming | null;
}

/** 展示和派发用的有效选择。 */
export interface ShownPlan {
  mode: PlanMode;
  autoDeploy: boolean;
  autoDeployTiming: AutoDeployTiming;
}

export function planChoice(ask: Pick<DispatchAsk, "kind">): PlanChoice | null {
  return ask.kind === "plan" ? { mode: "interactive", autoDeploy: null, autoDeployTiming: null } : null;
}

const defaultDeploy: AutoDeployPreference = { enabled: false, timing: "end" };

export function planShown(choice: PlanChoice, saved: AutoDeployPreference = defaultDeploy): ShownPlan {
  return {
    mode: choice.mode,
    autoDeploy: choice.autoDeploy ?? saved.enabled,
    autoDeployTiming: choice.autoDeployTiming ?? saved.timing,
  };
}

/** 「合并后自动部署」只在选了自动推进、项目全自动部署时画（不部署、没配、手工部署的不画）。 */
export function showsAutoDeploy(ask: DispatchAsk, choice: Pick<PlanChoice, "mode">): boolean {
  return choice.mode === "advance" && ask.planning?.deployAuto === true;
}

/** 框头写的会话名，跟服务端起的同一个函数（where 是项目名）。 */
export function planTitle(ask: DispatchAsk, choice: Pick<PlanChoice, "mode">): string {
  return titleFor(ask.planning?.lang ?? "zh", ask.where, { mode: choice.mode });
}

export interface PlanRequest {
  mode: PlanMode;
  autoDeploy?: true;
  autoDeployTiming?: AutoDeployTiming;
}

/** 交给服务端的场景；「合并后自动部署」画着又勾了才带。不是规划的给 null。 */
export function planRequest(ask: DispatchAsk, choice: ShownPlan | null): PlanRequest | null {
  if (ask.kind !== "plan" || !choice) return null;
  return showsAutoDeploy(ask, choice) && choice.autoDeploy
    ? { mode: choice.mode, autoDeploy: true, autoDeployTiming: choice.autoDeployTiming }
    : { mode: choice.mode };
}

/**
 * 派出去时要记下的各项目「合并后自动部署」（整份交给设置）：只在派自动推进、框里画着这一项、跟记下的不一样时给，
 * 别的（当面规划、自动整理、不是全自动部署的项目）给 null，不改记下的。
 */
export function rememberAutoDeploy(
  ask: DispatchAsk,
  choice: ShownPlan | null,
  saved: Readonly<Record<string, AutoDeployPreference>>,
): Record<string, AutoDeployPreference> | null {
  if (ask.kind !== "plan" || !choice || !showsAutoDeploy(ask, choice)) return null;
  const previous = saved[ask.project] ?? defaultDeploy;
  const preference = { enabled: choice.autoDeploy, timing: choice.autoDeployTiming };
  if (previous.enabled === preference.enabled && previous.timing === preference.timing) return null;
  return { ...saved, [ask.project]: preference };
}

/**
 * 归类立项这次用哪种澄清方式：框里点过的为准，没点过用上次选的（设置还没读到当没选过），第一次是「所有需求一个会话」。
 * 别的种类没有这个选项，给 null。
 */
export function clarifyChoice(ask: Pick<DispatchAsk, "kind">, picked: ClarifyMode | null, saved: ClarifyMode | null): ClarifyMode | null {
  return ask.kind === "group" ? (picked ?? saved ?? "shared") : null;
}

/**
 * 派出请求里跟「自动立项」「自动澄清」勾选框有关的两项：框里画着（立项、归类立项、澄清）又勾了才带 auto；
 * 归类立项勾了自动时「澄清方式」那组收着，不带 clarifyMode（clarify 是 clarifyChoice 给的）。
 */
export function autoRequest(ask: Pick<DispatchAsk, "kind">, auto: boolean, clarify: ClarifyMode | null): { auto?: true; clarifyMode?: ClarifyMode } {
  const on = auto && autoAllowed(ask.kind);
  return { ...(on ? { auto: true as const } : {}), ...(clarify && !on ? { clarifyMode: clarify } : {}) };
}

/** model 是「选择模型」那一屏（整个弹框换成选模型器），mode 是权限那一行下面原地展开的列表。 */
export type Section = "model" | "mode";

/**
 * 填的模型从哪来（界面写「模型表：后端 · 困难」「模型表：立项与澄清（跟规划）」「上次会话」「兜底」，sourceText）：table 是模型表那一格
 * （row 是模型取自的格键，没有来历是 null；cell 是这次派活的格，跟 row 不一样是跟着上级），last 是上一个会话，fallback 是兜底那格
 * （unset 是因为哪一格没设才用兜底，null 是本来就用兜底）。
 */
export type Source =
  | { code: "table"; row: string | null; cell?: string | null }
  | { code: "last" }
  | { code: "fallback"; unset: string | null };

/**
 * 模型表那一格为什么一点派不了（missNote）：not-found 是没查到，preset 是模型对上、思考强度对不上，unusable 是派不了
 * （value 是写的什么；issue 是那一家 Paseo 里没有、用不了，null 是清单里没有这个模型）。
 */
export type Miss =
  | { code: "not-found" }
  | { code: "preset"; note: PresetNote }
  | { code: "unusable"; value: ModelPick; issue: ProviderIssue | null };

/**
 * 该用的为什么用不了：miss 照 missNote；cell-unset 模型表那格没设；cell-gone 那格写的 pg 的名单里没了（written 写的什么，
 * issue 哪里对不上，null 是只知道名单里没了）；last-unusable 上一个会话的模型现在派不了（value 是它，issue 是那一家的原因，
 * null 是清单里没有它）；last-unknown 上一个会话的模型读不到。
 */
export type Why =
  | { code: "miss"; miss: Miss }
  | { code: "cell-unset"; row: string }
  | { code: "cell-gone"; row: string; written: ModelPick | null; issue: ValueIssue | null }
  | { code: "last-unusable"; value: ModelPick; issue: ProviderIssue | null }
  | { code: "last-unknown" };

/**
 * 为什么一打开就在「选择模型」那一屏（reasonOf 出字）：preset 是模型对上、思考强度对不上；fallback-filled 该用的用不了、先照兜底填好了；
 * fallback-failed 兜底也填不出（fallbackSet 兜底那格写了也派不了，假是没设）。
 */
export type Reason =
  | { code: "preset"; note: PresetNote }
  | { code: "fallback-filled"; why: Why }
  | { code: "fallback-failed"; why: Why; fallbackSet: boolean };

/** 「同时应用到配置」写到哪：本机默认表，或只写这个项目的覆盖表。 */
export type ApplyScope = "default" | "project";

export interface Confirm {
  ask: DispatchAsk;
  /** 这次派出去用的模型；null 是连兜底都填不出，要你选。 */
  pick: ModelPick | null;
  /** 打开时填的：跟它不一样就标「仅本次」。 */
  preset: ModelPick | null;
  /** 填的模型从哪来（sourceText 出字）。 */
  source: Source | null;
  /** 为什么一打开就在「选择模型」那一屏（查到的对不上、没查到；reasonOf 出字）；查到就用的是 null。 */
  reason: Reason | null;
  /** 这一次单独选的权限模式；null 是没换，照设置解析（modeOf）。 */
  mode: string | null;
  /** 这次派活对应的模型表格（shared/modes.ts cellOf，权限覆写和回写认它）；null 是没有（重派的步没登记类型或难度）。 */
  cell: string | null;
  /** 权限认哪几格（shared/modes.ts modeChain）。 */
  chain: string[];
  /** 「同时应用到配置」：没勾是 null，勾了是写到哪（勾上默认本机默认）。改动撤回了框里不画，也不写（applies）。 */
  apply: ApplyScope | null;
  /** 开着的是哪一样，一次只开一样；null 是确认页、两行都收着。 */
  open: Section | null;
  /** 正文交给宿主滚（桌面，按内容长高），还是自己滚、按钮钉底（手机）。打开时定，开着不变。 */
  scrollable: boolean;
}

/** 开工、接手照这一步的主类型和难度查模型表（重派照上一个会话）。 */
export function byStepTable(kind: DispatchKind): boolean {
  return kind === "start" || kind === "resume";
}

/**
 * 桌面（网页、不窄）交给宿主滚：宿主不滚时把弹框钉成 85% 高，收着也是个大空框；手机、窄屏宿主给的是固定高的
 * 底部抽屉，正文自己滚，按钮钉在最底下。os 是 react-native 的 Platform.OS。
 */
export function bodyScrollable(os: string, compact: boolean): boolean {
  return os === "web" && !compact;
}

/**
 * 权限模式列表最多多高：桌面宿主把弹框限在窗口的 85%，展开时底下的按钮还要在视野里，窗口矮就压矮（多的在里面滚）；
 * 最高 220，最矮 88。
 */
export function modesHeight(windowHeight: number): number {
  return Math.max(88, Math.min(220, Math.round(windowHeight * 0.85) - 320));
}

/** 「补充要求」框从一行起，字多折行跟着长高，长到约六行再在框里滚。 */
export const EXTRA_BOX: InputBounds = { min: INPUT_ONE_LINE, max: 140 };

/** 「补充要求」框里按的键：回车是换行，⌘回车（Windows、Linux 上 Ctrl 回车）派出。nativeEvent 是网页端带修饰键的那份。 */
export function sendsOnKey(key: { key: string; metaKey?: boolean; ctrlKey?: boolean }): boolean {
  return key.key === "Enter" && Boolean(key.metaKey || key.ctrlKey);
}

/**
 * 「选择模型」那一屏在桌面上（弹框按内容长高）除了选模型器和原因那句还占的：标题、顶上「‹ 返回」一行、按钮行和留白
 * （1440×900 实测 196，留一点余量）。原因照量出来的高另扣（会折行）；还没量出来先照两行估（PICKER_REASON_GUESS）。
 */
export const PICKER_CHROME = 204;
export const PICKER_REASON_GUESS = 38;

/** 模型表那一格（或上一个会话的模型）为什么一点派不了：那一家 Paseo 里没有、用不了，没有这个模型，或者思考强度对不上。 */
export function missNote(table: Models, pick: ModelPick | null | undefined): Miss {
  if (!pick) return { code: "not-found" };
  const found = preset(table.choices, pick);
  if (found?.note) return { code: "preset", note: found.note };
  return { code: "unusable", value: pick, issue: providerProblem(table.offered, pick.provider) };
}

/** 思考强度空着、这个模型有默认档的：填上默认档（看得见派出去用哪一档）。 */
function withEffort(offered: Offered[], pick: ModelPick): ModelPick {
  if (pick.effort) return pick;
  const model = findOffered(offered, pick);
  return model?.efforts.length && model.defaultEffort ? { ...pick, effort: model.defaultEffort } : pick;
}

interface Filled {
  pick: ModelPick | null;
  source: Source | null;
  reason: Reason | null;
}

/** 照一个来源填：对得上就用、停在确认页；模型对上、档没对上的照模型填、写原因；模型都对不上的返回 null。 */
function fill(table: Models, pick: ModelPick | null | undefined, source: Source): Filled | null {
  const known = preset(table.choices, pick);
  if (!known) return null;
  return {
    pick: withEffort(table.offered, known.pick),
    source,
    reason: known.exact || !known.note ? null : { code: "preset", note: known.note },
  };
}

const FALLBACK: Source = { code: "fallback", unset: null };

/** 该用的对不上：照兜底填，原因写在前面；兜底也填不出就空着让你选。 */
function fallback(table: Models, why: Why): Filled {
  const filled = fill(table, table.fallback, FALLBACK);
  if (!filled) return { pick: null, source: null, reason: { code: "fallback-failed", why, fallbackSet: Boolean(table.fallback) } };
  return { ...filled, reason: { code: "fallback-filled", why } };
}

/**
 * pg 给的已经是兜底那格（那一格没写，或者写的 pg 的名单里没有了）：照兜底填。没写是平常事，停在确认页，来源写明；
 * 写了没了是模型表出了错，直接进「选择模型」那一屏，写原因（跟设置里「模型表」那一格标的「有误」一个说法）。
 */
function fromFallback(table: Models, origin: Origin): Filled {
  if (!origin.gone)
    return (
      fill(table, table.fallback, { code: "fallback", unset: origin.row }) ??
      fallback(table, { code: "cell-unset", row: origin.row })
    );
  const written = origin.written;
  return fallback(table, {
    code: "cell-gone",
    row: origin.row,
    written,
    issue: written ? problemOf(written, table.offered) : null,
  });
}

/**
 * 点了按钮先打开确认框。开工、接手照模型表给这一步的建议，别的会话照种类对的那一格（规划、立项与澄清、步骤细化、复盘、部署与发布，
 * 没设的跟上级），重派照上一个会话（last）。查到就用的停在确认页；对不上的直接进「选择模型」那一屏、写原因。
 */
export function openConfirm(
  ask: DispatchAsk,
  table: Models,
  { last, scrollable }: { last?: ModelPick | null; scrollable: boolean },
): Confirm {
  let filled: Filled;
  const stepOrigin = ask.step ? table.origins[ask.step] : undefined;
  const cell = isStepKind(ask.kind) ? (stepOrigin?.row ?? null) : cellOf(ask.kind);
  const session = isStepKind(ask.kind) || !cell ? undefined : table.sessions[cell];
  const origin = byStepTable(ask.kind) ? stepOrigin : session?.origin;
  if (ask.kind !== "reassign") {
    const row = byStepTable(ask.kind) ? (ask.step ? table.steps[ask.step] : null) : (session?.pick ?? null);
    filled = origin?.fallback
      ? fromFallback(table, origin)
      : (fill(table, row, { code: "table", row: origin ? origin.row : null, cell }) ??
        fallback(table, { code: "miss", miss: missNote(table, row) }));
  } else {
    filled =
      fill(table, last, { code: "last" }) ??
      fallback(
        table,
        last?.provider && last.model
          ? { code: "last-unusable", value: last, issue: providerProblem(table.offered, last.provider) }
          : { code: "last-unknown" },
      );
  }
  return {
    ask,
    pick: filled.pick,
    preset: filled.pick,
    source: filled.source,
    reason: filled.reason,
    mode: null,
    cell,
    chain: modeChain(cell, ask.kind === "reassign" ? null : origin),
    apply: null,
    open: filled.reason || !filled.pick ? "model" : null,
    scrollable,
  };
}

/** 点「换」「收起」：一次只开一样（开着权限列表时点模型的「换」，列表收起、切到「选择模型」）。 */
export function toggle(c: Confirm, section: Section): Confirm {
  return { ...c, open: c.open === section ? null : section };
}

/** 「选择模型」那一屏点「‹ 返回」「完成」：回确认页，选了的留着（跟打开时填的不一样就标「仅本次」）。 */
export function backToConfirm(c: Confirm): Confirm {
  return { ...c, open: null };
}

/**
 * 点了一个具体模型：原来的档新模型也有就留着，没有用新模型的默认档（没有档的空着）。换了家，这次选的权限丢掉，
 * 回到新那一家的预设（设置里选的，没选过 Auto）。选了就不再提一打开时的原因（reason），原来填的由来源那行写。
 */
export function chooseModel(c: Confirm, offered: Offered[], provider: string, model: string): Confirm {
  const effort = effortFor(findOffered(offered, { provider, model }), c.pick?.effort);
  const switched = c.pick?.provider !== provider;
  return { ...c, pick: { provider, model, effort }, mode: switched ? null : c.mode, reason: null };
}

export function chooseEffort(c: Confirm, effort: string): Confirm {
  return c.pick ? { ...c, pick: { ...c.pick, effort } } : c;
}

export function chooseMode(c: Confirm, id: string): Confirm {
  return { ...c, mode: id };
}

/** 填的模型从哪来，写成一句：「模型表：后端 · 困难」「模型表」「上次会话」「兜底」「兜底（模型表「后端 · 困难」没设）」。 */
export function sourceName(i18n: T, source: Source): string {
  if (source.code === "last") return i18n.t("confirm.source.last");
  if (source.code === "fallback")
    return source.unset
      ? i18n.t("confirm.source.fallbackUnset", { row: rowName(i18n, source.unset) })
      : i18n.t("confirm.source.fallback");
  if (!source.row) return i18n.t("confirm.source.tableBare");
  return source.cell && source.cell !== source.row
    ? i18n.t("confirm.source.tableFollows", { row: rowName(i18n, source.cell), parent: rowName(i18n, source.row) })
    : i18n.t("confirm.source.table", { row: rowName(i18n, source.row) });
}

/** 模型行下面那行小字：从哪来；换过了写原来填的是什么（想换回去对得上）。cached 是 pg 缓存的显示名（valueText）。 */
export function sourceText(i18n: T, c: Confirm, offered: Offered[], cached: Cached = {}): string | null {
  if (!c.source) return null;
  const source = sourceName(i18n, c.source);
  return modelEdited(c) && c.preset
    ? i18n.t("confirm.source.edited", { source, value: valueLabel(i18n, c.preset, offered, cached) })
    : source;
}

/** 派不了的那一家为什么派不了；null 是清单里没有这个模型。跟模型表行下一个说法。 */
function unusableText(i18n: T, issue: ProviderIssue | null): string {
  return issue ? providerIssueText(i18n, issue) : i18n.t("shared.models.issue.modelGone");
}

/** 一格为什么派不了（missNote），写成一句：「模型表：Claude · Opus 5.5 · high（未启用）」。 */
export function missText(i18n: T, miss: Miss, offered: Offered[], cached: Cached = {}): string {
  if (miss.code === "not-found") return i18n.t("confirm.miss.notFound");
  if (miss.code === "preset") return presetNoteText(i18n, miss.note);
  const said = i18n.t("confirm.miss.saidTable", { value: valueLabel(i18n, miss.value, offered, cached) });
  return i18n.t("confirm.miss.unusable", { said, issue: unusableText(i18n, miss.issue) });
}

/** 该用的为什么用不了，写成一句。 */
export function whyText(i18n: T, why: Why, offered: Offered[], cached: Cached = {}): string {
  switch (why.code) {
    case "miss":
      return missText(i18n, why.miss, offered, cached);
    case "cell-unset":
      return i18n.t("confirm.why.cellUnset", { row: rowName(i18n, why.row) });
    case "cell-gone":
      return why.written
        ? i18n.t("confirm.why.cellGone", {
            row: rowName(i18n, why.row),
            value: valueLabel(i18n, why.written, offered, cached),
            issue: valueIssueText(i18n, why.issue),
          })
        : i18n.t("confirm.why.cellGoneBare", { row: rowName(i18n, why.row), issue: valueIssueText(i18n, null) });
    case "last-unusable":
      return i18n.t("confirm.why.lastUnusable", {
        value: valueLabel(i18n, why.value, offered, cached),
        issue: unusableText(i18n, why.issue),
      });
    case "last-unknown":
      return i18n.t("confirm.why.lastUnknown");
  }
}

/** 为什么一打开就在「选择模型」那一屏，写成一句；查到就用的是 null。 */
export function reasonOf(i18n: T, c: Pick<Confirm, "reason">, offered: Offered[], cached: Cached = {}): string | null {
  const r = c.reason;
  if (!r) return null;
  switch (r.code) {
    case "preset":
      return presetNoteText(i18n, r.note);
    case "fallback-filled":
      return i18n.t("confirm.reason.fallbackFilled", { why: whyText(i18n, r.why, offered, cached) });
    case "fallback-failed":
      return i18n.t(r.fallbackSet ? "confirm.reason.fallbackFailed" : "confirm.reason.fallbackUnset", {
        why: whyText(i18n, r.why, offered, cached),
      });
  }
}

/** 模型来源下面单起一行的「困难原因：…」：开工、接手写（模型照难度查的），这一步没中困难判定项的是 null。 */
export function hardReason(i18n: T, c: Confirm): string | null {
  return byStepTable(c.ask.kind) ? reasonText(i18n, c.ask.hits) : null;
}

/** 模型行标「仅本次」：跟打开时填的不一样。 */
export function modelEdited(c: Confirm): boolean {
  return Boolean(c.pick) && !sameValue(c.pick, c.preset);
}

export interface ModeView {
  /** 派出去用的模式；null 是 Paseo 没给这一家的模式。 */
  mode: OfferedMode | null;
  /** 不换时照设置解析出的（预设）。 */
  preset: OfferedMode | null;
  /** 这一家的全部模式，照 Paseo 的顺序；空的不让换。 */
  modes: OfferedMode[];
  /** 标「仅本次」：这次选的跟预设的不一样。 */
  edited: boolean;
  /** 没人盯会停下来的提醒（modeRisk，界面用 client/texts.ts riskText 出字）；不会停的是 null。 */
  warning: ModeRisk | null;
}

/**
 * 权限那一行：预设照设置解析（这一格的覆写、模型取自的上级那格的覆写、这一家的默认，都没有用 Auto；shared/modes.ts cellMode），
 * 这一次选了的照选的。
 */
export function modeOf(c: Confirm, offered: Offered[], settings: ModeSettings): ModeView {
  const group = c.pick ? offered.find((o) => o.provider === c.pick!.provider) : undefined;
  if (!group) return { mode: null, preset: null, modes: [], edited: false, warning: null };
  const base = cellMode(group, settings, c.ask.project, c.chain).mode;
  const picked = c.mode ? group.modes.find((m) => m.id === c.mode) : undefined;
  const mode = picked ?? base;
  return { mode, preset: base, modes: group.modes, edited: Boolean(picked) && picked!.id !== base?.id, warning: modeRisk(mode) };
}

/** 「同时应用到配置」画不画、写不写：这次派活有对应的格，并且模型或权限改过。 */
export function applies(c: Confirm, view: Pick<ModeView, "edited">): boolean {
  return c.cell !== null && Boolean(c.pick) && (modelEdited(c) || view.edited);
}

/** 改过的那一行标不标「仅本次」：勾了「同时应用」且这次真会写进配置时不标（写进去就不是只这一次了）。 */
export function thisTimeOnly(c: Confirm, view: Pick<ModeView, "edited">, edited: boolean): boolean {
  return edited && !(c.apply !== null && applies(c, view));
}

/** 点那个勾：勾上默认写本机默认，再点取消。 */
export function toggleApply(c: Confirm): Confirm {
  return { ...c, apply: c.apply ? null : "default" };
}

export function chooseApply(c: Confirm, scope: ApplyScope): Confirm {
  return c.apply ? { ...c, apply: scope } : c;
}

/**
 * 交给服务端的：模型照选的；权限模式这一次换了才带，勾了「同时应用到配置」也带（派的就是框里显示的，不等设置写完再解析）；
 * 别的不带，服务端照设置解析。没选模型返回 null。
 */
export function request(c: Confirm, offered: Offered[], settings: ModeSettings): { model: ModelPick; modeId?: string } | null {
  if (!c.pick) return null;
  const view = modeOf(c, offered, settings);
  const pinned = view.edited || (c.apply !== null && applies(c, view));
  return pinned && view.mode ? { model: c.pick, modeId: view.mode.id } : { model: c.pick };
}
