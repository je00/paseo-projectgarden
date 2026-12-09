// Paseo 里有哪几家、各家的显示名、模型、档（连同档的显示名）、权限模式：都从 Paseo 的快照取，插件不列名字，
// Paseo 里多装一家，模型表和开工弹框就多一家。设置里的「模型表」和起会话都用这一份。
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Offered, OfferedMode, OfferedModel } from "../shared/models";
import { type Problem, problem } from "../shared/problem";

type Paseo = PluginHandlerContext["paseo"];
export type Snapshot = Awaited<ReturnType<Paseo["providers"]["snapshot"]>>;
type Entry = Snapshot["entries"][number];
type Mode = NonNullable<Entry["modes"]>[number];

/**
 * 这个模式没人盯时会不会停下来等人点，照 Paseo 给的标记：isUnattended（Paseo 0.18.1 的类型里还没有，
 * 有的 provider 已经发了）、colorTier。moderate、dangerous 不会停，safe、planning 会，没标的判不了。
 */
export function unattendedOf(mode: Mode): boolean | null {
  if ((mode as { isUnattended?: unknown }).isUnattended === true) return true;
  if (mode.colorTier === "moderate" || mode.colorTier === "dangerous") return true;
  if (mode.colorTier === "safe" || mode.colorTier === "planning") return false;
  return null;
}

/** Paseo 给的模式清单换成页面要的样子（快照里的、listModes 取的都是这个样子）。 */
export function offeredModes(modes: readonly Mode[] | null | undefined): OfferedMode[] {
  return (modes ?? []).map((m) => ({ id: m.id, label: m.label, description: m.description ?? null, unattended: unattendedOf(m) }));
}

function modeOf(defaultModeId: string | null | undefined, modes: OfferedMode[]): OfferedMode | null {
  if (!defaultModeId) return null;
  // 只给了默认模式的名字、没给模式列表：照名字派，要不要人点判不了
  return modes.find((m) => m.id === defaultModeId) ?? { id: defaultModeId, label: defaultModeId, description: null, unattended: null };
}

/** 档的显示名照 Paseo 给的原样留，没给（空的）记编号。 */
function labelsOf(options: readonly { id: string; label?: string | null }[] | null | undefined): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.id, o.label || o.id]));
}

/** Paseo 0.19.1 起模型带的旧版标记（0.18.1 的类型里还没有）：只认 true，别的不写这个键。 */
function legacyOf(model: object): { legacy?: true } {
  return (model as { legacy?: unknown }).legacy === true ? { legacy: true } : {};
}

/** Paseo 0.19.1 起一家带的显示模型（类型里还没有）：只留字符串，照原样的顺序；滤完是空的（等于没勾）不写这个键。 */
function shownOf(head: object): { shownModels?: string[] } {
  const raw = (head as { shownModels?: unknown }).shownModels;
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  return ids.length ? { shownModels: ids } : {};
}

/**
 * 这一家为什么用不了（代号，界面按词典出字）：Paseo 给了原因的放 detail；没装好没登录、别的状态各一个代号。
 * status 是 Paseo 给的状态（快照的 ready、unavailable，命令行的 available 这类）。
 */
function statusProblem(status: unknown, said: string | null | undefined): Problem {
  if (said) return problem("provider-error", {}, said);
  if (status === "unavailable") return problem("provider-not-ready");
  return problem("provider-status", { status: String(status) });
}

/**
 * 快照里的每一家换成页面要的样子；整份快照（entries 带 models）和压缩的（档另放在 thinkingSets）都认。
 * 旧版标记、显示模型两样都照带（选模型器照它折），交给 pg 的清单（listInput）不带。
 */
export function offeredFromSnapshot(snapshot: Snapshot): Offered[] {
  const compact = snapshot.compactSnapshot;
  const ids = [...new Set([...snapshot.entries.map((e) => e.provider), ...(compact?.entries ?? []).map((e) => e.provider)])];
  return ids.map((provider): Offered => {
    const entry = snapshot.entries.find((e) => e.provider === provider);
    const small = compact?.entries.find((e) => e.provider === provider);
    const head = (entry ?? small)!;
    const modes = offeredModes(head.modes);
    const base = {
      provider,
      label: entry?.label ?? small?.label ?? provider,
      models: [] as OfferedModel[],
      pending: false,
      mode: modeOf(head.defaultModeId, modes),
      modes,
    };
    if (head.enabled === false) return { ...base, error: problem("provider-disabled") };
    if (head.status === "loading") return { ...base, pending: true, error: problem("provider-loading") };
    if (head.status !== "ready") return { ...base, error: statusProblem(head.status, head.error) };
    let models: OfferedModel[] = [];
    if (entry?.models?.length) {
      models = entry.models
        .filter((m) => m.isSelectable !== false)
        .map((m) => ({
          id: m.id,
          name: m.label,
          efforts: (m.thinkingOptions ?? []).map((o) => o.id),
          defaultEffort: m.defaultThinkingOptionId ?? m.thinkingOptions?.find((o) => o.isDefault)?.id ?? null,
          effortLabels: labelsOf(m.thinkingOptions),
          ...legacyOf(m),
        }));
    } else if (small?.models?.length && compact) {
      models = small.models
        .filter((m) => m.isSelectable !== false)
        .map((m) => {
          const set = m.thinkingSet === undefined ? undefined : compact.thinkingSets[m.thinkingSet];
          return {
            id: m.id,
            name: m.label,
            efforts: (set?.options ?? []).map((o) => o.id),
            defaultEffort: m.defaultThinkingOptionId ?? set?.defaultOptionId ?? null,
            effortLabels: labelsOf(set?.options),
            ...legacyOf(m),
          };
        });
    }
    return { ...base, models, error: models.length ? null : problem("provider-no-models"), ...shownOf(head) };
  });
}

/** 立刻读 Paseo 各家当前快照（不等其他还在 loading 的提供方，还在认的标 pending）。 */
export async function readOffered(paseo: Paseo): Promise<Offered[]> {
  return offeredFromSnapshot(await paseo.providers.snapshot());
}

/** `paseo provider ls --json` 的一行（命令行给人看的写法：enabled 是 Enabled、Disabled，status 是 available 这类）。 */
export interface CliProvider {
  provider?: unknown;
  label?: unknown;
  status?: unknown;
  enabled?: unknown;
  defaultMode?: unknown;
}

/** `paseo provider models <家> --json` 的一行。 */
export interface CliModel {
  id?: unknown;
  model?: unknown;
  thinkingOptionIds?: unknown;
  defaultThinkingOptionId?: unknown;
  isSelectable?: unknown;
}

/** 命令行列的一家：用不了的写原因，派得了的 models 留空等逐家取。命令行不给模式详情，mode 只有名字，modes 空着。 */
export function offeredFromCli(row: CliProvider): Offered | null {
  if (typeof row.provider !== "string" || !row.provider) return null;
  const provider = row.provider;
  const base = {
    provider,
    label: typeof row.label === "string" && row.label ? row.label : provider,
    models: [],
    pending: false,
    mode: modeOf(typeof row.defaultMode === "string" ? row.defaultMode : null, []),
    modes: [],
  };
  if (row.enabled === false || row.enabled === "Disabled") return { ...base, error: problem("provider-disabled") };
  if (row.status === "loading") return { ...base, pending: true, error: problem("provider-loading") };
  if (row.status !== "available" && row.status !== "ready") return { ...base, error: statusProblem(row.status, null) };
  return { ...base, error: null };
}

export function modelsFromCli(rows: unknown): OfferedModel[] {
  return (Array.isArray(rows) ? (rows as CliModel[]) : [])
    .filter((m) => typeof m.id === "string" && m.isSelectable !== false)
    .map((m): OfferedModel => {
      const efforts = Array.isArray(m.thinkingOptionIds) ? m.thinkingOptionIds.filter((x): x is string => typeof x === "string") : [];
      return {
        id: m.id as string,
        name: typeof m.model === "string" && m.model ? m.model : (m.id as string),
        efforts,
        defaultEffort: typeof m.defaultThinkingOptionId === "string" ? m.defaultThinkingOptionId : null,
      };
    });
}
