// 部署、发布两个可选阶段怎么组合：项目时间轴几段、一步走几格、最后一格叫什么、什么时候算做完。
// 跟 pg 同一套（words.py step_cells、groups.py BOARD_STAGES）；四种组合见 spec/fixtures/layout/release-stages.json。
import type { ProjectDetail, RowStage, StepRow } from "../shared/board";
import { ROW_STAGES } from "../shared/board";

/** 一步的交付开关：旧版 pg 没给 no_release，schema 补成 true（不发布）。 */
export type Delivery = Pick<StepRow, "no_deploy" | "no_release">;
export type DeliveryState = Delivery & Pick<StepRow, "state">;

/** 一步最多走的六格，跟 pg 详情里 track 的排法一样。 */
export const STEP_CELLS = ["needs-details", "ready", "in-progress", "merged", "deployed", "live"] as const;

/** 这一步走哪几格：都不做 4 格（没有「已合并」「已部署」），只开一个 5 格，都开 6 格。 */
export function stepCells(step: Delivery): string[] {
  const both = step.no_deploy && step.no_release;
  const either = step.no_deploy || step.no_release;
  return STEP_CELLS.filter((cell) => !(both && cell === "merged") && !(either && cell === "deployed"));
}

/** 最后一格（state 是 live）的名字：要发布的叫「已发布」，只部署的叫「已部署」，都不做的叫「已完成」。 */
export type StepEnd = "released" | "live" | "done";

export function stepEnd(step: Delivery): StepEnd {
  if (!step.no_release) return "released";
  return step.no_deploy ? "done" : "live";
}

/** 走到终点：live，或都不做的步已合并（旧版 pg 合并后不给 live）。 */
export function isDone(step: DeliveryState): boolean {
  return step.state === "live" || (step.state === "merged" && step.no_deploy && step.no_release);
}

/** 已合进主干（含已部署、已到终点）：算进度、排序、不再显示进行中用。 */
export function isMerged(step: Pick<StepRow, "state">): boolean {
  return step.state === "merged" || step.state === "deployed" || step.state === "live";
}

/** 一格在界面上叫什么（words.ts stepState 的键）：最后一格换成 stepEnd，别的照 state。 */
export function cellKey(state: string, step: Delivery): string {
  return state === "live" ? stepEnd(step) : state;
}

/** 一步此刻的名字用哪个键：到终点的写终点名，别的照 state。 */
export function stateKey(step: DeliveryState): string {
  return isDone(step) ? stepEnd(step) : step.state;
}

/** 项目时间轴的段（想法段不是行，界面另加）：按项目开关去掉不做的「部署」「发布」，4 / 5 / 6 段。 */
export type TimelineStage = "ideas" | RowStage;

export function timelineStages(project: Pick<ProjectDetail, "no_deploy" | "no_release"> | null | undefined): TimelineStage[] {
  const noDeploy = project?.no_deploy ?? false;
  const noRelease = project?.no_release ?? true;
  return [
    "ideas",
    ...ROW_STAGES.filter((stage) => !(noDeploy && stage === "deploy") && !(noRelease && stage === "release")),
  ];
}
