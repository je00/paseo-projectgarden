// 派出去用哪个权限模式：各家一条的默认（modes），加上模型表每格按需的覆写（cells）。派会话、确认框、「模型表」页
// 都照这里认，存在 Paseo 给插件的主机级设置里，不进 pg 的模型表（为什么见 docs/adr/0022）。这里只许放纯数据和纯函数。
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { type DispatchKind, isStepKind, type ModelPick, type Models, preset, suggestedPick } from "./board";
import { dispatchMode, type Offered, type OfferedMode, savedModeSchema } from "./models";

/** 一格的覆写：哪一家（跟这一格实际用的不是一家就不认）、模式编号、存时的显示名（模式没了时说得出是哪个）。 */
const cellModeSchema = z.object({ provider: z.string(), id: z.string(), label: z.string() });
export type CellMode = z.infer<typeof cellModeSchema>;

/**
 * 存在 Paseo 给插件的设置里（这台机器上的守护进程一份，各个客户端共用）。modes 是各家的默认模式；cells 按作用域
 * （modeScope：default 本机默认，project:<项目键> 某个项目）和格键存覆写。cells 后加、带默认值，版本号不升：
 * 宿主读到比定义高的版本整份作废，升了以后回退插件，各家的默认模式会读不出来。
 */
export const DISPATCH_MODES = defineSettings({
  id: "dispatch-modes",
  scope: "host",
  version: 1,
  schema: z.object({
    modes: z.record(z.string(), savedModeSchema).default({}),
    cells: z.record(z.string(), z.record(z.string(), cellModeSchema)).default({}),
  }),
});
export type ModeSettings = z.output<(typeof DISPATCH_MODES)["schema"]>;

/** 没存过、还没读到、读不了：都当没设。 */
export const NO_MODES: ModeSettings = { modes: {}, cells: {} };

/** 覆写存在哪个作用域：本机默认表（project 是 null）或某个项目的覆盖表。 */
export function modeScope(project: string | null): string {
  return project === null ? "default" : `project:${project}`;
}

/** 审查子代理那三格不由插件起会话，不读、不写、不展示权限。 */
export function takesMode(row: string): boolean {
  return !row.startsWith("review/");
}

const SESSION_CELL: Record<Exclude<DispatchKind, "start" | "resume" | "reassign">, string> = {
  plan: "dispatch",
  digest: "dispatch",
  discuss: "dispatch",
  triage: "dispatch",
  sync: "dispatch",
  promote: "promote",
  group: "promote",
  clarify: "promote",
  detail: "detail",
  review: "retro",
  deploy: "deploy",
  configure: "deploy",
  "configure-release": "deploy",
  release: "deploy",
  health: "deploy",
  "initial-commit": "deploy",
};

/**
 * 这种派活认模型表哪一格（权限覆写、确认框回写都认它）：做一步的（开工、接手、重派）是步的「主类型/难度」，
 * 步没登记类型或难度是 null；别的照固定的格。重派的模型照旧跟上次会话，只有权限和回写认这一格。
 */
export function cellOf(kind: DispatchKind, step?: { types: readonly string[]; difficulty: string | null } | null): string | null {
  if (!isStepKind(kind)) return SESSION_CELL[kind];
  const type = step?.types[0];
  return type && step?.difficulty ? `${type}/${step.difficulty}` : null;
}

/**
 * 权限认哪几格：本格，加上模型实际取自的那一格（跟规划取模型的加规划，落到兜底的加兜底）。origin 是模型的来历
 * （shared/board.ts Origin），重派这类模型不照表取的给 null。审查格、没有格的是空的（照这一家的默认）。
 */
export function modeChain(cell: string | null, origin: { row: string; fallback: boolean } | null | undefined): string[] {
  if (!cell || !takesMode(cell)) return [];
  const source = origin ? (origin.fallback ? "fallback" : origin.row) : cell;
  return source === cell ? [cell] : [cell, source];
}

/**
 * 服务端自己挑模型时（自动推进的 pg_dispatch，确认框没带模型、权限的请求）这一次用哪个模型、权限认哪几格：做一步的照步的建议，
 * 别的照种类对的会话格（部署与发布没设或对不上时落到兜底），都要思考强度对得上（preset 精确），不然用兜底；重派的权限只认步的格。
 */
export function routeOf(
  models: Pick<Models, "steps" | "cells" | "choices" | "origins" | "sessions" | "fallback">,
  kind: DispatchKind,
  step: { step: string; difficulty: string | null; types: string[] } | undefined,
): { model: ModelPick | null; chain: string[] } {
  const cell = cellOf(kind, step);
  const fallback = preset(models.choices, models.fallback);
  const orFallback = (pick: ModelPick | null) => pick ?? (fallback?.exact ? fallback.pick : null);
  if (isStepKind(kind)) {
    const origin = step && kind !== "reassign" ? models.origins[step.step] : null;
    return { model: orFallback(step ? suggestedPick(models, step) : null), chain: modeChain(cell, origin) };
  }
  const session = cell ? models.sessions[cell] : undefined;
  const found = preset(models.choices, session?.pick);
  return { model: orFallback(found?.exact ? found.pick : null), chain: modeChain(cell, session?.origin) };
}

/** 解析出的模式从哪来：cell 本格覆写，parent 模型取自的上级那格的覆写，provider 这一家的默认，auto 都没有用 Auto。 */
export type ModeFrom = "cell" | "parent" | "provider" | "auto";

export interface ResolvedMode {
  /** 派出去用的；null 是 Paseo 没给这一家的模式。 */
  mode: OfferedMode | null;
  from: ModeFrom;
  /** 命中的覆写或这一家的默认在 Paseo 里没了（那一家升级后改了名），退回下一级：存时的显示名；没丢是 null。 */
  gone: string | null;
}

/**
 * 这一家派这一格用哪个模式：链上每格先看项目作用域、再看本机默认，只认存的家跟 group 一样的条目（换了提供方旧条目自己失效）；
 * 都没有用这一家的默认，再没有 Auto（dispatchMode）。命中的覆写这一家现在没有了，退回这一家的默认并标 gone。
 * Paseo 没给模式清单时判不了，照 dispatchMode（就是 Paseo 的默认模式）。
 */
export function cellMode(group: Offered, settings: ModeSettings, project: string | null, chain: readonly string[]): ResolvedMode {
  const saved = settings.modes[group.provider];
  const base = dispatchMode(group, saved);
  const below = (lost: string | null): ResolvedMode => ({
    mode: base.mode,
    from: saved && group.modes.length && !base.gone ? "provider" : "auto",
    gone: lost ?? (base.gone && saved ? saved.label : null),
  });
  const scopes = project === null ? ["default"] : [modeScope(project), "default"];
  for (const [i, row] of chain.entries())
    for (const scope of scopes) {
      const hit = settings.cells[scope]?.[row];
      if (hit?.provider !== group.provider) continue;
      if (!group.modes.length) return below(null);
      const kept = group.modes.find((m) => m.id === hit.id);
      return kept ? { mode: kept, from: i === 0 ? "cell" : "parent", gone: null } : below(hit.label);
    }
  return below(null);
}

/** 这张表这一格自己存的覆写（不看上级、不看本机默认）；存的不是 provider 那一家的不算。 */
export function ownCellMode(settings: ModeSettings, project: string | null, row: string, provider: string | null | undefined): CellMode | null {
  const hit = settings.cells[modeScope(project)]?.[row];
  return hit && hit.provider === provider ? hit : null;
}

/**
 * 改一格在一个作用域的覆写（entry 是 null 清掉），返回整份新的；作用域清空了删掉那个键，不留空对象。
 * 没有变化时原样返回同一份（调用方照引用判要不要存）。
 */
export function withCellMode(settings: ModeSettings, project: string | null, row: string, entry: CellMode | null): ModeSettings {
  const scope = modeScope(project);
  const was = settings.cells[scope]?.[row];
  if (was ? entry && sameEntry(was, entry) : !entry) return settings;
  const { [row]: _dropped, ...rest } = settings.cells[scope] ?? {};
  const kept = entry ? { ...rest, [row]: entry } : rest;
  const { [scope]: _old, ...others } = settings.cells;
  return { modes: settings.modes, cells: Object.keys(kept).length ? { ...others, [scope]: kept } : others };
}

/**
 * 要这张表的这一格派 group 时用 mode：先拿掉这一格在这个作用域的条目再解析一遍（chain 是存完以后这一格的链），
 * 结果就是 mode 的清掉（不存跟上级、跟这一家默认一样的），不是就写上。看本机默认表时不看项目作用域。
 */
export function settleCellMode(
  settings: ModeSettings,
  group: Offered,
  project: string | null,
  chain: readonly string[],
  mode: OfferedMode,
): ModeSettings {
  const row = chain[0];
  if (!row) return settings;
  const cleared = withCellMode(settings, project, row, null);
  if (cellMode(group, cleared, project, chain).mode?.id === mode.id) return cleared;
  return withCellMode(settings, project, row, { provider: group.provider, id: mode.id, label: mode.label });
}

function sameEntry(a: CellMode, b: CellMode): boolean {
  return a.provider === b.provider && a.id === b.id && a.label === b.label;
}
