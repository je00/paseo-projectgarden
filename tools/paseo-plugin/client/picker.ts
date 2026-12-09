// 选模型器（client/modelpicker.tsx）不碰界面的那部分：一家的模型怎么折、桌面分栏还是单栏、手风琴开哪家、跨家搜索、
// 哪几家列成用不了、换模型时档怎么跟、列表给多高。折叠、开始看哪家、手风琴照 Paseo 原生（0.19.1）的规则。
// 家名、模型名、档名都照 Paseo 给的原样，Paseo 列的模型一个不藏（折起来的点开、搜得到）。
// 不引 react、react-native，离线测试直接引（tests/picker.test.mts）。
import { findOffered, type Offered, type OfferedModel, usable } from "../shared/models";
import type { Problem } from "../shared/problem";
import type { I18n } from "./i18n";
import { providerIssueText, sentence } from "./texts";

export interface PickerValue {
  provider: string | null;
  model: string | null;
  effort: string | null;
}

/** 折叠行是哪一种：all 是没勾的（「全部模型」），older 是旧版（「较旧模型」）；null 不折。 */
export type FoldKind = "all" | "older" | null;

/** 一家的模型拆成主列表和折起来的；open 是默认展不展开。 */
export interface ModelSplit {
  primary: OfferedModel[];
  folded: OfferedModel[];
  kind: FoldKind;
  open: boolean;
}

/**
 * 一家的模型怎么折（照 Paseo 原生 partitionProviderModels）：勾的显示模型至少命中一个，主列表就是命中的（照勾的顺序），
 * 其余折进「全部模型」；不然既有新的又有旧版的，旧版折进「较旧模型」；不然不折。折起来的是空的就没有折叠行。
 * selected 是这一家里选着的模型（不是已选的那家传 null）：它在折叠区里时默认展开。
 */
export function splitModels(models: OfferedModel[], shownModels: string[] | undefined, selected: string | null): ModelSplit {
  const byId = new Map(models.map((m) => [m.id, m]));
  const shown = [...new Set(shownModels ?? [])].flatMap((id) => byId.get(id) ?? []);
  let primary = models;
  let kind: FoldKind = null;
  if (shown.length) {
    primary = shown;
    kind = "all";
  } else if (models.some((m) => m.legacy) && models.some((m) => !m.legacy)) {
    primary = models.filter((m) => !m.legacy);
    kind = "older";
  }
  const keep = new Set(primary);
  const folded = models.filter((m) => !keep.has(m));
  if (!folded.length) return { primary: models, folded, kind: null, open: false };
  return { primary, folded, kind, open: selected !== null && folded.some((m) => m.id === selected) };
}

/** 折叠区展不展开：人点过的照点的（按家记着），没点过照默认（splitModels 的 open）。 */
export function foldOpen(split: ModelSplit, overrides: Record<string, boolean>, provider: string): boolean {
  return overrides[provider] ?? split.open;
}

/** 一家的模型拆好（选着的模型只对已选的那家算）。 */
export function splitOf(group: Offered, value: PickerValue): ModelSplit {
  return splitModels(group.models, group.shownModels, group.provider === value.provider ? value.model : null);
}

/** 左栏（手风琴）里的一家：派得了的（ready）或 Paseo 还在认的（pending），认完了留在原位。 */
export interface RailItem {
  provider: string;
  label: string;
  state: "ready" | "pending";
}

/**
 * 左栏列哪几家、底下折起来的是哪几家：派得了的加还在认的照 Paseo 的顺序进左栏，其余（报错、没启用、清单空的）折到底下；
 * 左栏满两家才分栏（Paseo 原生多于一家就分栏、报错的排在栏尾，这里照需求把用不了的折起来）。
 */
export function railOf(offered: Offered[]): { rail: RailItem[]; off: Unavailable[]; twoPane: boolean } {
  const ready = new Set(usable(offered).map((o) => o.provider));
  const rail = offered.flatMap((o): RailItem[] =>
    ready.has(o.provider) || o.pending ? [{ provider: o.provider, label: o.label, state: ready.has(o.provider) ? "ready" : "pending" }] : [],
  );
  return { rail, off: unavailable(offered), twoPane: rail.length >= 2 };
}

/** 选模型器这会儿怎么排：搜着是跨家的统一单列；不搜时窄屏手风琴，宽屏满两家左右分栏，不然单栏。 */
export function pickerLayout(compact: boolean, query: string, twoPane: boolean): "search" | "accordion" | "split" | "single" {
  if (query.trim()) return "search";
  if (compact) return "accordion";
  return twoPane ? "split" : "single";
}

/**
 * 打开时右栏看哪家、手风琴开哪家：已选的那家在左栏就是它，不然第一家派得了的，再不然左栏第一家；
 * 左栏是空的看用不了的第一家（右栏写原因）；一家都没有是 null。
 */
export function initialBrowse(offered: Offered[], value: PickerValue): string | null {
  const { rail, off } = railOf(offered);
  return (
    rail.find((r) => r.provider === value.provider)?.provider ??
    rail.find((r) => r.state === "ready")?.provider ??
    rail[0]?.provider ??
    off[0]?.provider ??
    null
  );
}

/** 手风琴点一家的组头：开着的再点收起（可以全收着），不然换成开这一家（一次只开一家）。 */
export function toggleSection(open: string | null, provider: string): string | null {
  return open === provider ? null : provider;
}

/** 跨家搜索的一条结果：哪一家、家的显示名、模型；命中的在折叠区时带角标（tag）。 */
export interface SearchHit {
  provider: string;
  label: string;
  model: OfferedModel;
  tag: FoldKind;
}

/**
 * 跨家搜索：词按空白拆开，每个词都得在「家的显示名、家名、模型显示名、模型标识」里出现（不分大小写），所以「claude opus」
 * 「opus 5」都搜得到。只搜派得了的几家，主列表和折叠区都搜；照 Paseo 的家的顺序，一家里主列表命中的在前、折叠区的在后。
 */
export function searchHits(offered: Offered[], query: string): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return usable(offered).flatMap((group) => {
    const head = `${group.label} ${group.provider}`.toLowerCase();
    const split = splitModels(group.models, group.shownModels, null);
    const hit = (m: OfferedModel) => words.every((w) => `${head} ${m.name} ${m.id}`.toLowerCase().includes(w));
    const row = (tag: FoldKind) => (model: OfferedModel) => ({ provider: group.provider, label: group.label, model, tag });
    return [...split.primary.filter(hit).map(row(null)), ...split.folded.filter(hit).map(row(split.kind))];
  });
}

/** 用不了的一家：名字和原因（Paseo 给的 error；没给的看 pending：还在认，不然是清单空的），原因用 unavailableText 出字。 */
export interface Unavailable {
  provider: string;
  label: string;
  error: Problem | null;
  pending: boolean;
}

/** 底下折起来的那几家：Paseo 里有、这会儿派不了的（没启用、没登录、清单是空的）；还在认的不算，它在左栏（组头）带个转圈。 */
export function unavailable(offered: Offered[]): Unavailable[] {
  const ok = new Set(usable(offered).map((o) => o.provider));
  return offered
    .filter((o) => !ok.has(o.provider) && !o.pending)
    .map((o) => ({ provider: o.provider, label: o.label, error: o.error, pending: o.pending }));
}

/** 用不了的一家为什么用不了，跟模型表行下那句同一套说法（未启用、未就绪、无可用模型、异常（原因））；还在认的写还在认。 */
export function unavailableText(i18n: Pick<I18n, "t">, u: Unavailable): string {
  if (u.error) return sentence(providerIssueText(i18n, { code: "provider-down", provider: u.provider, label: u.label, error: u.error }));
  return u.pending ? i18n.t("picker.pending") : sentence(i18n.t("shared.models.issue.noModels"));
}

/** 换到这个模型时用哪一档：原来那档它也有就留着，没有用它的默认档；没有档的模型是 null。 */
export function effortFor(model: OfferedModel | undefined, effort: string | null | undefined): string | null {
  if (!model?.efforts.length) return null;
  return effort && model.efforts.includes(effort) ? effort : (model.defaultEffort ?? null);
}

/** 点了一个模型：家和模型照点的，档照 effortFor。 */
export function chooseIn(offered: Offered[], value: PickerValue, provider: string, model: string): PickerValue {
  return { provider, model, effort: effortFor(findOffered(offered, { provider, model }), value.effort) };
}

/** 底下的思考强度栏：选着的模型有两档以上才出；一档或没有档的不出（没得选）。 */
export function effortChoices(offered: Offered[], value: PickerValue): { model: OfferedModel; efforts: string[] } | null {
  if (!value.provider || !value.model) return null;
  const model = findOffered(offered, { provider: value.provider, model: value.model });
  return model && model.efforts.length > 1 ? { model, efforts: model.efforts } : null;
}

/**
 * 选模型器给多高（桌面弹框按内容长高时用；手机抽屉里撑满）：宿主把弹框限在（窗口高 − 遮罩上下各留的 24）的 85%，
 * 减掉弹框的标题、留白和上下别的几行（reserved），列表在里面滚、思考强度栏钉在底下；最矮 220（搜索框加三四行），最高 560。
 */
export function pickerHeight(windowHeight: number, reserved: number): number {
  return Math.max(220, Math.min(560, Math.round((windowHeight - 48) * 0.85) - reserved));
}

/**
 * 手机、窄屏固定高的抽屉里，正文包在滚动区时选模型器给多高：滚动区可视高减掉上下几行（rows，没有的行给 0）和行间距，
 * 最矮 min；没量出可视高（0）先给 min。放得下就跟撑满一样，放不下正文滚、选模型器自己的列表照旧在里面滚。
 */
export function fitPickerHeight(viewport: number, rows: readonly number[], gap: number, min: number): number {
  if (viewport <= 0) return min;
  const shown = rows.filter((h) => h > 0);
  return Math.max(min, Math.floor(viewport - shown.reduce((sum, h) => sum + h + gap, 0)));
}
