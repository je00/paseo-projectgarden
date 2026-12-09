// 确认框里勾了「同时应用到配置」，派出前写什么（不碰界面，tests/confirm.test.mts 直接引）：模型改了写这一格；权限照
// 「存完以后解析出来就是框里显示的」写上或清掉这一格的覆写，跟上级、跟这一家默认一样的不存；只改了权限不写模型格，
// 继承来的模型照旧继承。界面和先后顺序在 client/dispatch-apply.tsx。
import type { ModelPick, Models } from "../shared/board";
import type { Offered } from "../shared/models";
import { type ModeSettings, ownCellMode, settleCellMode, takesMode } from "../shared/modes";
import { applies, type Confirm, modelEdited, modeOf } from "./confirm";

export interface ApplyPlan {
  /** 写哪张表：null 是本机默认表，否则是项目键（models.set 的 project）。 */
  project: string | null;
  row: string;
  /** 模型改了才写；null 是不写模型格。 */
  model: ModelPick | null;
  /** 存完的整份权限设置；不用改是 null。 */
  modes: ModeSettings | null;
}

/** 勾了、这次也画着勾（applies）时要写的；没勾、没东西可写返回 null。 */
export function applyPlan(c: Confirm, offered: Offered[], settings: ModeSettings): ApplyPlan | null {
  const view = modeOf(c, offered, settings);
  if (!c.apply || !c.cell || !c.pick || !applies(c, view)) return null;
  const project = c.apply === "project" ? c.ask.project : null;
  const model = modelEdited(c) ? c.pick : null;
  const group = offered.find((o) => o.provider === c.pick!.provider);
  // 存完以后这一格的链：模型写进这一格，权限就只认这一格
  const chain = model ? [c.cell] : c.chain;
  const next = group && view.mode && takesMode(c.cell) ? settleCellMode(settings, group, project, chain, view.mode) : settings;
  return { project, row: c.cell, model, modes: next === settings ? null : next };
}

/**
 * 选了写本机默认，这个项目却还是用自己的（框下面温和提一句）：改了模型而项目覆盖表自己写了这一格，或项目自己给这一格存了这一家的权限覆写。
 */
export function applyKeepsProject(c: Confirm, table: Pick<Models, "owned">, settings: ModeSettings): boolean {
  if (c.apply !== "default" || !c.cell || !c.pick) return false;
  return (modelEdited(c) && table.owned.includes(c.cell)) || ownCellMode(settings, c.ask.project, c.cell, c.pick.provider) !== null;
}
