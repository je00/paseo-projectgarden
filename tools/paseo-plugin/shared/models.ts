// 设置里的「模型表」：格子怎么排、一格怎么写、对不上 Paseo 的清单时怎么说，前后端和测试共用。
// 字段照 spec/README.md「模型表命令」（pg models show、set、list-set）。这里只许放纯数据和纯函数。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { type Problem, problem, problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

/** 难度（StepRow.difficulty），由易到难；界面上的名字在词典 common.difficulty。 */
export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
/** 步的类型（StepRow.types）和模型表的行；界面上的名字在词典 common.type。 */
export const TYPE_IDS = ["frontend", "backend", "architecture", "docs", "ops", "review"] as const;

/** 难度画成三格阶梯图标的格数：简单 1、中等 2、困难 3；没登记的是 0（不画）。 */
export function levelOf(difficulty: string | null | undefined): number {
  return difficulty ? (DIFFICULTIES as readonly string[]).indexOf(difficulty) + 1 : 0;
}

/** 「步骤开发」一类一节：id 是类型，一节三个难度。名字由界面按 id、key 出。 */
export const STEP_SECTIONS: { id: string; rows: { key: string; level: number }[] }[] = TYPE_IDS.map((kind) => ({
  id: kind,
  rows: DIFFICULTIES.map((level, i) => ({ key: `${kind}/${level}`, level: i + 1 })),
}));

/** 插件派的非步骤会话查的格：规划、立项与澄清、步骤细化、复盘、上线与配置（种类对到哪一格见 shared/modes.ts cellOf）。 */
export const SESSION_CELLS = ["dispatch", "promote", "detail", "retro", "deploy"] as const;

/** 「规划与运维」平铺的格：五个会话格加兜底。 */
export const SESSION_ROWS = [...SESSION_CELLS, "fallback"] as const;
export type SessionRow = (typeof SESSION_ROWS)[number];

export function isSessionRow(key: string): key is SessionRow {
  return (SESSION_ROWS as readonly string[]).includes(key);
}

/**
 * 没设时跟哪一格（照 pg models show 的继承链，spec/README.md「模型表」）：立项与澄清、步骤细化、复盘跟规划，上线与配置跟兜底。
 * 本机默认表里这四格设过可以恢复跟随上级（pg models set 写 null）。插件里父子关系只写这一处。
 */
export const PARENT_ROW: Readonly<Record<string, "dispatch" | "fallback">> = {
  promote: "dispatch",
  detail: "dispatch",
  retro: "dispatch",
  deploy: "fallback",
};

const rowValueSchema = z.object({
  provider: z.string(),
  model: z.string(),
  effort: z.string().nullable().optional(),
});
export type RowValue = z.infer<typeof rowValueSchema>;

const cellSchema = z.object({
  /** 所查的表里这一格写的；项目覆盖没写是 null。 */
  here: rowValueSchema.nullable(),
  /** 开工时实际用的（没写的跟默认、通配或兜底；名单里没了的按兜底）。 */
  used: rowValueSchema.nullable(),
  /** 写了，但 pg 存的名单里没有这个模型或这一档。 */
  gone: z.boolean(),
  /** 没写的格从哪来：default、wild、fallback。 */
  from: z.string().nullable(),
});
export type Cell = z.infer<typeof cellSchema>;

const offeredModelSchema = z.object({
  id: z.string(),
  /** Paseo 给的显示名。 */
  name: z.string(),
  efforts: z.array(z.string()),
  defaultEffort: z.string().nullable(),
  /** 档的显示名，照 Paseo 的 thinkingOptions[].label 原样留（Paseo 没给的是编号）；命令行取的清单没有。 */
  effortLabels: z.record(z.string(), z.string()).optional(),
  /** Paseo 标的旧版模型（0.19.1 起），只有 true 才写；选模型器照它折进「较旧模型」。旧宿主、命令行取的没有。 */
  legacy: z.boolean().optional(),
});
export type OfferedModel = z.infer<typeof offeredModelSchema>;

/** 一档写给人看的名字：Paseo 给的显示名，没有就写编号。 */
export function effortName(model: { effortLabels?: Record<string, string> } | undefined, effort: string): string {
  return model?.effortLabels?.[effort] || effort;
}

/**
 * 清单里找不到那个模型时（那一家停用了、没了）一档写给人看的名字：pg 缓存里没存档的显示名，借 Paseo 给的别的模型同一档的
 * 名字（同一家的先）；都没有写编号。
 */
function borrowedEffortName(offered: Offered[], provider: string, effort: string): string {
  const groups = [...offered].sort((a, b) => Number(b.provider === provider) - Number(a.provider === provider));
  for (const group of groups) for (const m of group.models) if (m.effortLabels?.[effort]) return m.effortLabels[effort];
  return effort;
}

const offeredModeSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  /**
   * 没人盯时会不会停下来等人点，照 Paseo 给的标记：true 不会（标了 isUnattended，或 colorTier 是
   * moderate、dangerous），false 会（safe 逢事就问、planning 只出计划），null 是 Paseo 没标。
   */
  unattended: z.boolean().nullable(),
});
export type OfferedMode = z.infer<typeof offeredModeSchema>;

export const offeredSchema = z.object({
  /** Paseo 里这一家的名字，起会话、模型表里写的就是它。 */
  provider: z.string(),
  /** Paseo 给的显示名。 */
  label: z.string(),
  models: z.array(offeredModelSchema),
  /** 用不了时写原因（没启用、没装、没登录、清单是空的）；有原因时 models 是空的。 */
  error: problemSchema.nullable(),
  /** Paseo 还在认这一家：判不了对不对，也先不派。 */
  pending: z.boolean(),
  /** Paseo 给这一家的默认权限模式；Paseo 没给是 null。 */
  mode: offeredModeSchema.nullable(),
  /** Paseo 给这一家的权限模式清单，照 Paseo 的顺序；没给是空的。 */
  modes: z.array(offeredModeSchema),
  /**
   * 人在 Paseo 设置里给这一家勾的显示模型（0.19.1 起），照勾的顺序，可能有清单里已经没有的标识；没勾不写。
   * 选模型器照它把没勾的折进「全部模型」，模型一个不删。旧宿主、命令行取的没有。
   */
  shownModels: z.array(z.string()).optional(),
});
export type Offered = z.infer<typeof offeredSchema>;

/** 设置里选过的「派出去用哪个模式」：一家一条，存编号和当时的显示名（模式没了时说得出是哪个）。存法见 shared/modes.ts。 */
export const savedModeSchema = z.object({ id: z.string(), label: z.string() });
export type SavedMode = z.infer<typeof savedModeSchema>;

/**
 * 没选过时派出去用的模式（照 Paseo 给的清单认，不认家名）：先找显示名以 Auto 开头的（不分大小写），
 * 没有再找编号是 auto 的，都没有用 Paseo 给的默认模式。
 */
export function autoMode(group: Offered): OfferedMode | null {
  return (
    group.modes.find((m) => m.label.trim().toLowerCase().startsWith("auto")) ??
    group.modes.find((m) => m.id === "auto") ??
    group.mode
  );
}

/**
 * 派出去真用的模式：选过、Paseo 里还有的用选的；选过的没了（那一家升级后改了名）退回 autoMode，gone 标出来。
 * Paseo 没给模式清单时判不了选的还在不在，用 autoMode（就是 Paseo 的默认模式）。
 */
export function dispatchMode(group: Offered, saved: SavedMode | null | undefined): { mode: OfferedMode | null; gone: boolean } {
  const auto = autoMode(group);
  if (!saved || !group.modes.length) return { mode: auto, gone: false };
  const kept = group.modes.find((m) => m.id === saved.id);
  return kept ? { mode: kept, gone: false } : { mode: auto, gone: true };
}

/**
 * 这一次起会话用的模式：确认框里定的（modeId），得在这一家现在的模式清单里，不在的不派、也不退回别的（选的是什么就派什么，
 * 派不了说清楚）。没定时照设置解析（shared/modes.ts cellMode），不走这里。只管这一次，不写回设置。
 */
export function chosenMode(group: Offered, modeId: string): { mode: OfferedMode } | Problem {
  // 派不了的回出错代号（词典 problem 命名空间）：mode-unverifiable 没给清单核不了，mode-gone 这一家没有这个模式了
  if (!group.modes.length) return problem("mode-unverifiable", { provider: group.label, mode: modeId });
  const mode = group.modes.find((m) => m.id === modeId);
  return mode ? { mode } : problem("mode-gone", { provider: group.label, mode: modeId });
}

/**
 * pg 缓存的显示名（pg models show 的 model_list）：一家的显示名、各模型编号对应的显示名。Paseo 里用不了、已经删掉的家
 * pg 也留着，Paseo 的实时清单里没有时拿它出名字（valueText）。
 */
export const cachedSchema = z.record(z.string(), z.object({ label: z.string().optional(), models: z.record(z.string(), z.string()) }));
export type Cached = z.infer<typeof cachedSchema>;

/** 从 pg models show 的 model_list 取出显示名；认不得的条目跳过。 */
export function cachedNames(modelList: unknown): Cached {
  const out: Cached = {};
  if (!modelList || typeof modelList !== "object" || Array.isArray(modelList)) return out;
  for (const [provider, entry] of Object.entries(modelList as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const { label, models } = entry as { label?: unknown; models?: unknown };
    const names: Record<string, string> = {};
    for (const m of Array.isArray(models) ? (models as { id?: unknown; name?: unknown }[]) : [])
      if (typeof m?.id === "string" && typeof m.name === "string" && m.name) names[m.id] = m.name;
    out[provider] = { ...(typeof label === "string" && label ? { label } : {}), models: names };
  }
  return out;
}

/** 打开「模型表」、换一张表时取。sync：先从 Paseo 取一次新的清单交给 pg（打开时）。 */
export const modelTableRpc = defineRpc({
  name: "models.table",
  input: z.object({ project: z.string().nullable(), sync: z.boolean() }),
  output: z.object({
    project: z.string().nullable(),
    cells: z.record(z.string(), cellSchema),
    offered: z.array(offeredSchema),
    cached: cachedSchema.default({}),
    /** 最近一次把清单交给 pg 的时间（毫秒）和没交成的原因。 */
    syncedAt: z.number().nullable(),
    syncError: problemSchema.nullable(),
    error: problemSchema.nullable(),
  }),
});

/** 改一格（value 是新的设置）或撤回项目覆盖的一格（value 是 null）。 */
export const modelSetRpc = defineRpc({
  name: "models.set",
  input: z.object({ project: z.string().nullable(), row: z.string(), value: rowValueSchema.nullable(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});

/** 派得了的：Paseo 里启用、可用、给出了模型的几家。 */
export function usable(offered: Offered[]): Offered[] {
  return offered.filter((o) => !o.error && !o.pending && o.models.length > 0);
}

/** 一家的显示名：Paseo 实时给的，没有照 pg 缓存的，再没有写家名。 */
export function providerLabel(offered: Offered[], provider: string, cached: Cached = {}): string {
  return offered.find((o) => o.provider === provider)?.label ?? cached[provider]?.label ?? provider;
}

/**
 * 一家为什么派不了：provider-missing 是 Paseo 里没有这一家（provider 是家名），provider-down 是这一家用不了
 * （label 是显示名，error 是 Paseo 那边的原因）。界面照它出字（client/texts.ts providerIssueText）。
 */
export type ProviderIssue =
  | { code: "provider-missing"; provider: string }
  | { code: "provider-down"; provider: string; label: string; error: Problem };

/** 一家为什么派不了；派得了返回 null。offered 是空的（没取到 Paseo 的清单）也返回 null：判不了。 */
export function providerProblem(offered: Offered[], provider: string): ProviderIssue | null {
  if (!offered.length) return null;
  const group = offered.find((o) => o.provider === provider);
  if (!group) return { code: "provider-missing", provider };
  if (group.pending) return null;
  if (group.error) return { code: "provider-down", provider, label: group.label, error: group.error };
  return null;
}

/**
 * 没人盯时会不会停下来等人点：default 是 Paseo 没给这一家的模式（照它自己的默认，可能停），stops 是会停，
 * unknown 是 Paseo 没标（可能停）；不会停的是 null。
 */
export type ModeRisk = "default" | "stops" | "unknown";

/**
 * 派这一家之前要说清的：派出去真用的模式（dispatchMode）没人盯时会停下来等人点，或者 Paseo 没标、没给模式。
 * 不会停的返回 null。界面照它出字（client/texts.ts modeWarningText）。
 */
export function modeWarning(
  group: Offered | undefined,
  saved?: SavedMode | null,
): { label: string; mode: OfferedMode | null; risk: ModeRisk } | null {
  if (!group) return null;
  const { mode } = dispatchMode(group, saved);
  const risk = modeRisk(mode);
  return risk ? { label: group.label, mode, risk } : null;
}

/**
 * 照这一个模式说没人盯时会不会停下来等人点（确认框权限行下面那句，模式名和 Paseo 的说明行上已经写了）；
 * 不会停的返回 null。mode 是 null 是 Paseo 没给这一家的模式。
 */
export function modeRisk(mode: OfferedMode | null): ModeRisk | null {
  if (!mode) return "default";
  if (mode.unattended === true) return null;
  return mode.unattended === false ? "stops" : "unknown";
}

export function findOffered(offered: Offered[], value: RowValue | null | undefined): OfferedModel | undefined {
  if (!value) return undefined;
  return offered.find((o) => o.provider === value.provider)?.models.find((m) => m.id === value.model);
}

/**
 * 开工那行、派出去的提示里写的模型名：Paseo 给的显示名；别的能用的家也有同名的模型（另装的一家常带着
 * 别家的模型），前面加上这一家的显示名。清单里没有返回 undefined。
 */
export function pickName(offered: Offered[], pick: RowValue): string | undefined {
  const name = findOffered(offered, pick)?.name;
  if (!name) return undefined;
  const twin = usable(offered).some((o) => o.provider !== pick.provider && o.models.some((m) => m.name === name));
  return twin ? `${providerLabel(offered, pick.provider)} · ${name}` : name;
}

/**
 * 一格写成一句：「Claude · Opus 5.5 · high」。名字依次照 Paseo 的实时清单、pg 缓存的显示名（那家用不了、Paseo 里没了时），
 * 都没有照写的编号；没设的是 null（界面写「没设」）。
 */
export function valueText(value: RowValue | null | undefined, offered: Offered[], cached: Cached = {}): string | null {
  if (!value) return null;
  const model = findOffered(offered, value);
  const name = model?.name ?? cached[value.provider]?.models[value.model] ?? value.model;
  const effort = value.effort ? (model ? effortName(model, value.effort) : borrowedEffortName(offered, value.provider, value.effort)) : null;
  return [providerLabel(offered, value.provider, cached), name, effort]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 一格写的设置跟 Paseo 现在给的清单哪里对不上：这一家没有、用不了（ProviderIssue），清单里没有这个模型（model-gone，model 是写的编号），
 * 这个模型没有档可选却写了档（no-efforts）、没有写的那一档（effort-gone）、有档却没写（effort-unset）；后三样 model 是显示名。
 */
export type ValueIssue =
  | ProviderIssue
  | { code: "model-gone"; model: string }
  | { code: "no-efforts"; model: string; effort: string }
  | { code: "effort-gone"; model: string; effort: string }
  | { code: "effort-unset"; model: string };

/** 对得上、或者判不了（没取到清单、那家还在认）返回 null。界面照它出字（client/texts.ts valueIssueText）。 */
export function problemOf(value: RowValue | null | undefined, offered: Offered[]): ValueIssue | null {
  if (!value) return null;
  const off = providerProblem(offered, value.provider);
  if (off) return off;
  const group = offered.find((o) => o.provider === value.provider);
  if (!group || group.pending || !group.models.length) return null;
  const model = group.models.find((m) => m.id === value.model);
  if (!model) return { code: "model-gone", model: value.model };
  if (value.effort && !model.efforts.length) return { code: "no-efforts", model: model.name, effort: value.effort };
  if (value.effort && !model.efforts.includes(value.effort)) return { code: "effort-gone", model: model.name, effort: value.effort };
  if (!value.effort && model.efforts.length) return { code: "effort-unset", model: model.name };
  return null;
}

/** 标哪种：unavailable 是那一家用不了（橙色「不可用」），invalid 是模型、档对不上或没设（红色「有误」）。 */
export type Severity = "unavailable" | "invalid";

/** 一格有问题时开工会怎么办：fallback-cell 本格就是兜底（无法兜底），use-fallback 回退到兜底的 value，none 无可用兜底。 */
export type RowThen = { code: "fallback-cell" } | { code: "use-fallback"; value: RowValue } | { code: "none" };

/**
 * 一格标「不可用」「有误」的原因：wrong 是写了但用不了（issue 是哪里对不上，null 是 pg 存的模型名单里没有它了），then 是开工时会怎么办；
 * fromDefault 是项目表里没写、跟着的本机默认那格有问题。unset 是没设又没有兜底。
 */
export type RowProblem =
  | { code: "wrong"; severity: Severity; fromDefault: boolean; issue: ValueIssue | null; then: RowThen }
  | { code: "unset"; severity: "invalid"; fromDefault: false };

export interface RowView {
  /** 行上写的设置：写了的照写的，没写的照实际会用的；跟着的本机默认那格有问题时照本机默认写的。 */
  shown: RowValue | null;
  /** 不是这张表自己写的（跟默认、跟兜底）：灰着。 */
  inherited: boolean;
  /** 标「改过」：在看项目覆盖，这一格是项目自己写的。 */
  own: boolean;
  /** 标「跟兜底」：没写，开工时用兜底那格。 */
  fallback: boolean;
  /** 标「跟规划」：没写，跟规划那格（立项与澄清、步骤细化、复盘）。 */
  parent: boolean;
  /** 标「不可用」或「有误」：原因加上开工时会怎么办。 */
  problem: RowProblem | null;
}

/** 判一格要的另外两格：fallback 是同一张表的兜底格，base 是本机默认表的同一格（看项目表时用，看本机默认表时不看）。 */
export interface RowContext {
  fallback: Cell | undefined;
  base: Cell | undefined;
}

/** 那一家用不了、Paseo 里没有是「不可用」，别的（模型、档对不上，pg 说没了而实时清单判不了）是「有误」。 */
export function severityOf(issue: ValueIssue | null): Severity {
  return issue?.code === "provider-down" || issue?.code === "provider-missing" ? "unavailable" : "invalid";
}

/**
 * 开工时真能回退到的兜底：兜底格实际用的，再拿实时清单核一遍（pg 还没同步、同步没成时它还是写的那个）。
 * 跟 pg 一样，档没写不算用不了。用不了、没设是 null。
 */
function liveFallback(fallback: Cell | undefined, offered: Offered[]): RowValue | null {
  const used = fallback?.used;
  if (!used) return null;
  const issue = problemOf(used, offered);
  return issue && issue.code !== "effort-unset" ? null : used;
}

/** 一格怎么画。project：在看项目覆盖（null 是本机默认表）；context 两格都要给（没给的兜底格会说成无可用兜底）。 */
export function rowView(key: string, cell: Cell | undefined, offered: Offered[], project: string | null, context: RowContext): RowView {
  if (!cell) return { shown: null, inherited: true, own: false, fallback: false, parent: false, problem: null };
  const { here, used } = cell;
  // 项目表里没写的格跟着本机默认：照本机默认那格写的判（pg 这时只给回退后的，原配置从本机默认表取）
  const fromDefault = !here && project !== null;
  const written = here ?? (fromDefault ? (context.base?.here ?? null) : null);
  const gone = here ? cell.gone : Boolean(fromDefault && context.base?.gone);
  // 还在认的家判不了，不标
  const loading = written && offered.some((o) => o.provider === written.provider && o.pending);
  if (written && !loading) {
    const issue = problemOf(written, offered);
    if (issue || gone) {
      const fb = key === "fallback" ? null : liveFallback(context.fallback, offered);
      const then: RowThen = key === "fallback" ? { code: "fallback-cell" } : fb ? { code: "use-fallback", value: fb } : { code: "none" };
      const problem: RowProblem = { code: "wrong", severity: severityOf(issue), fromDefault, issue, then };
      return { shown: written, inherited: fromDefault, own: !fromDefault && project !== null, fallback: false, parent: false, problem };
    }
  }
  if (here) return { shown: here, inherited: false, own: project !== null, fallback: false, parent: false, problem: null };
  return {
    shown: used,
    inherited: true,
    own: false,
    // 兜底那一格自己没写是跟默认表的兜底，不算「用兜底」；兜底也派不了的（used 是 null）不标
    fallback: cell.from === "fallback" && key !== "fallback" && used !== null,
    parent: cell.from === "dispatch" && used !== null,
    // 跟上级的格没设、上级也落空：只在上级那格报，这里不再报一遍
    problem: used || key in PARENT_ROW ? null : { code: "unset", severity: "invalid", fromDefault: false },
  };
}

export function sameValue(a: RowValue | null | undefined, b: RowValue | null | undefined): boolean {
  if (!a || !b) return a === b;
  return a.provider === b.provider && a.model === b.model && (a.effort ?? null) === (b.effort ?? null);
}

/** 交给 pg models list-set 的一家：照 `paseo provider models <家> --json` 的字段。 */
export interface ListModel {
  id: string;
  model: string;
  thinkingOptionIds: string[];
  defaultThinkingOptionId: string | null;
}

/** 交给 pg models list-set 的一家：Paseo 给的显示名和模型。 */
export interface ListGroup {
  label?: string;
  models: ListModel[];
}

/** 交给 pg 的一家：能用的交模型，用不了的标不可用（pg 留着缓存的模型和显示名），还在认的交 null（pg 照旧）。 */
export type ListEntry = ListGroup | { label?: string; available: false } | null;

/**
 * 交 Paseo 的整份快照（pg models list-set --snapshot，快照里没有的家 pg 标成不可用）：每一家都交一项，见 ListEntry；
 * 没启用、没登录、报错、没给出模型的都算用不了。显示名跟家名一样的多半是 Paseo 没给、我们拿家名垫的，不交，pg 沿用上次同步的。
 */
export function listInput(offered: Offered[]): Record<string, ListEntry> {
  const out: Record<string, ListEntry> = {};
  for (const group of offered) {
    const label = group.label && group.label !== group.provider ? { label: group.label } : {};
    if (group.pending) out[group.provider] = null;
    else if (group.error || !group.models.length) out[group.provider] = { ...label, available: false };
    else
      out[group.provider] = {
        ...label,
        models: group.models.map((m) => ({
          id: m.id,
          model: m.name,
          thinkingOptionIds: m.efforts,
          defaultThinkingOptionId: m.defaultEffort && m.efforts.includes(m.defaultEffort) ? m.defaultEffort : null,
        })),
      };
  }
  return out;
}

/**
 * 这一份快照不交给 pg 的原因：Paseo 一家都没给（models-none-offered），各家都还在认（models-all-loading，交了 pg 会把
 * 缓存里的家全标成不可用）。各家都用不了照样要交；该交的返回 null。
 */
export function listSkip(offered: Offered[]): Problem | null {
  if (!offered.length) return problem("models-none-offered");
  return offered.every((o) => o.pending) ? problem("models-all-loading") : null;
}

/** 开工弹框能选的：派得了的每一家的每个模型，带档的显示名。 */
export function choicesOf(
  offered: Offered[],
): { provider: string; id: string; name: string; efforts: string[]; effortLabels?: Record<string, string> }[] {
  return usable(offered).flatMap((group) =>
    group.models.map((m) => ({
      provider: group.provider,
      id: m.id,
      name: m.name,
      efforts: m.efforts,
      ...(m.effortLabels ? { effortLabels: m.effortLabels } : {}),
    })),
  );
}
