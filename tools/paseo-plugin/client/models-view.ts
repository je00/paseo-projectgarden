// 「模型表」页不碰界面的部分（tests/models.test.mts 直接引）：三个分栏、格键在哪个分栏、分栏角标、「步骤开发」一类展开没有、
// 行上的单格权限标签，和编辑弹框里权限那一行（「跟随…」写什么、选了存成什么）。界面在 client/models.tsx、client/models-editor.tsx。
import type { useSettings } from "@getpaseo/plugin/client";
import {
  type Cell,
  dispatchMode,
  findOffered,
  isSessionRow,
  type Offered,
  type RowValue,
  type RowView,
  SESSION_ROWS,
  sameValue,
  STEP_SECTIONS,
  usable,
} from "../shared/models";
import { cellMode, type DISPATCH_MODES, type ModeSettings, ownCellMode, type ResolvedMode, takesMode, withCellMode } from "../shared/modes";
import { effortFor, type PickerValue } from "./picker";

/** 存在 Paseo 设置里的权限（useSettings(DISPATCH_MODES)）：模型表页、编辑弹框、确认框读值和写回都用这一份。 */
type ModeSchema = (typeof DISPATCH_MODES)["schema"];
type UseModeSettings = typeof useSettings<ModeSchema>;
export type ModeHandle = ReturnType<UseModeSettings>;

export const TABS = ["steps", "sessions", "modes"] as const;
export type ModelsTab = (typeof TABS)[number];

/** 格键在哪个分栏：带斜杠的步骤格去「步骤开发」，会话格和兜底去「规划与运维」；没有格、认不得的不跳（null）。 */
export function tabOf(cell: string | null | undefined): ModelsTab | null {
  if (!cell) return null;
  if (isSessionRow(cell)) return "sessions";
  return cell.includes("/") ? "steps" : null;
}

/** 分栏上的角标：有问题的个数；有「有误」的危险色（invalid），只有「不可用」、权限没了的警告色（unavailable）。 */
export interface Badge {
  count: number;
  tone: "invalid" | "unavailable";
}

/** 一组格的角标：rowView 有问题的格数，都好是 null。 */
export function badgeOf(views: readonly RowView[]): Badge | null {
  const bad = views.filter((v) => v.problem);
  if (!bad.length) return null;
  return { count: bad.length, tone: bad.some((v) => v.problem?.severity === "invalid") ? "invalid" : "unavailable" };
}

/** 「默认权限」的角标：选过的默认模式 Paseo 里没了的家数（警告色，派时先退回 Auto）；设置读不了（settings 给 null）算一个危险色的。 */
export function modesBadge(offered: Offered[], settings: ModeSettings | null): Badge | null {
  if (!settings) return { count: 1, tone: "invalid" };
  const gone = usable(offered).filter((g) => {
    const saved = settings.modes[g.provider];
    return saved && g.modes.length && dispatchMode(g, saved).gone;
  }).length;
  return gone ? { count: gone, tone: "unavailable" } : null;
}

/** 三个分栏各自的角标；viewOf 是表上一格怎么画（跟行上同一份）。 */
export function tabBadges(viewOf: (key: string) => RowView, offered: Offered[], settings: ModeSettings | null): Record<ModelsTab, Badge | null> {
  return {
    steps: badgeOf(STEP_SECTIONS.flatMap((s) => s.rows.map((r) => viewOf(r.key)))),
    sessions: badgeOf(SESSION_ROWS.map(viewOf)),
    modes: modesBadge(offered, settings),
  };
}

/** 「步骤开发」一类展开没有：手动点过照点的（只留在页面里），没点过的这一类有问题格就展开。 */
export function expanded(manual: boolean | undefined, views: readonly RowView[]): boolean {
  return manual ?? views.some((v) => v.problem !== null);
}

/**
 * 一格模型的来历在权限链上算哪一格（照 shared/modes.ts modeChain）：跟规划取模型的加规划，落到兜底的加兜底，
 * 别的（自己写的、跟本机默认、通配）只认本格。审查格是空的。
 */
export function rowChain(row: string, cell: Cell | undefined): string[] {
  if (!takesMode(row)) return [];
  const source = cell?.here ? row : cell?.from === "dispatch" ? "dispatch" : cell?.from === "fallback" ? "fallback" : row;
  return source === row ? [row] : [row, source];
}

/** 行上的单格权限标签：这一格（这张表或本机默认表）给它现在用的那一家存了覆写。own 是这张表自己存的；gone 是存的那个 Paseo 里没了。 */
export interface ModeTag {
  label: string;
  own: boolean;
  gone: boolean;
}

export function modeTag(row: string, view: RowView, offered: Offered[], settings: ModeSettings, project: string | null): ModeTag | null {
  const provider = view.shown?.provider;
  if (!provider || !takesMode(row)) return null;
  const own = ownCellMode(settings, project, row, provider);
  const entry = own ?? (project === null ? null : ownCellMode(settings, null, row, provider));
  const group = offered.find((o) => o.provider === provider);
  if (!entry || !group?.modes.length) return null;
  return { label: entry.label, own: own !== null, gone: cellMode(group, settings, project, [row]).from !== "cell" };
}

/**
 * 编辑弹框里权限那一行：provider 是弹框里选着的家，chain 是存完以后这一格的链。follow 是选「跟随…」时会用的（拿掉这张表这一格的覆写再解析），
 * current 是打开时这张表这一格存的、还在的模式 id（没存、存的是别家、Paseo 里没了都是 null），lost 是存了但没了的显示名。
 */
export interface ModeChoice {
  follow: ResolvedMode;
  /** 跟随的来源格：from 是 parent 时是模型取自的那一格。 */
  source: string | null;
  current: string | null;
  lost: string | null;
}

export function modeChoice(settings: ModeSettings, group: Offered, project: string | null, row: string, chain: readonly string[]): ModeChoice | null {
  if (!takesMode(row) || !group.modes.length) return null;
  const follow = cellMode(group, withCellMode(settings, project, row, null), project, chain);
  const own = ownCellMode(settings, project, row, group.provider);
  const kept = own && group.modes.some((m) => m.id === own.id);
  return {
    follow,
    source: follow.from === "parent" ? (chain[1] ?? null) : null,
    current: kept ? own.id : null,
    lost: own && !kept ? own.label : null,
  };
}

/** 弹框存权限：选了模式写这张表这一格的覆写，选「跟随」（null）清掉；跟原来一样返回同一份（照引用判要不要存）。 */
export function savedMode(settings: ModeSettings, group: Offered | undefined, project: string | null, row: string, id: string | null): ModeSettings {
  if (id === null) return withCellMode(settings, project, row, null);
  const mode = group?.modes.find((m) => m.id === id);
  return group && mode ? withCellMode(settings, project, row, { provider: group.provider, id: mode.id, label: mode.label }) : settings;
}

/** 编辑弹框正在改的一格。 */
export interface Editing {
  row: string;
  /** 打开时这张表这一格写的（没写是 null）。 */
  here: RowValue | null;
  /** 打开时填进选模型器的：写了的照写的（档对不上换成这个模型的默认档），没写的照实际会用的；那家派不了的什么都不选。 */
  opened: PickerValue;
  /** 弹框里正选着的。 */
  value: PickerValue;
  /** 权限：选着的模式 id，null 是「跟随…」；opened 那份是打开时的。 */
  mode: string | null;
  openedMode: string | null;
}

const EMPTY: PickerValue = { provider: null, model: null, effort: null };

export function editingOf(row: string, cell: Cell | undefined, offered: Offered[], settings: ModeSettings, project: string | null): Editing {
  const here = cell?.here ?? null;
  const start = here ?? cell?.used ?? null;
  const fine = start && usable(offered).some((o) => o.provider === start.provider);
  const model = start && fine ? findOffered(offered, start) : undefined;
  const opened: PickerValue = start && fine ? { provider: start.provider, model: start.model, effort: model ? effortFor(model, start.effort) : null } : EMPTY;
  const group = offered.find((o) => o.provider === opened.provider);
  const mode = group ? (modeChoice(settings, group, project, row, rowChain(row, cell))?.current ?? null) : null;
  return { row, here, opened, value: opened, mode, openedMode: mode };
}

/** 选好的模型（家、模型、该选档的选了档）；没选完是 null。 */
export function completeValue(offered: Offered[], value: PickerValue): RowValue | null {
  const model = value.provider && value.model ? findOffered(offered, { provider: value.provider, model: value.model, effort: null }) : undefined;
  if (!value.provider || !value.model || !model || (model.efforts.length && !value.effort)) return null;
  return { provider: value.provider, model: value.model, effort: model.efforts.length ? value.effort : null };
}

/**
 * 存的时候写不写模型格：这张表写了的，跟写的不一样才写；没写的（跟默认、跟规划、跟兜底），跟打开时填的不一样才写，
 * 只改权限不把继承来的模型钉成自己的。
 */
export function modelChanged(editing: Editing, complete: RowValue | null): boolean {
  if (!complete) return false;
  if (editing.here) return !sameValue(complete, editing.here);
  const opened = editing.opened;
  return !(opened.provider === complete.provider && opened.model === complete.model && (opened.effort ?? null) === (complete.effort ?? null));
}
