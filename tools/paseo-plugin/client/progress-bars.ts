// 进度条怎么分段（不碰界面，离线测试直接引）：需求行、项目栏头、需求栏栏头的条。
// 只开一个阶段（部署或发布）的项目三段：做完（success）、等那一段（mergedBar）、其余（灰）；
// 两个都开四段：已落地（success）、待发布（releaseBar）、待部署（deployBar）、其余（灰），段间 1px 分隔；都不开两段。
import type { StepRow } from "../shared/board";
import type { Palette } from "./theme";
import { type Delivery, isDone, isMerged } from "./stage-plan";

/** 条上一段：做完、等唯一那段（merged）、待发布（release）、待部署（deploy）、其余。 */
export type BarKind = "done" | "merged" | "release" | "deploy" | "rest";

/** 进度条的一段。 */
export interface BarPart {
  kind: BarKind;
  count: number;
  /** 占整条的比例，各段加起来是 1。 */
  share: number;
}

/** 项目的开关：旧调用给 boolean（不部署），新调用给项目详情（no_deploy、no_release）。 */
export type BarMode = boolean | Delivery;

/** 按项目开关归一：boolean 当「不部署、不发布」照旧。 */
export function barDelivery(mode: BarMode): Delivery {
  return typeof mode === "boolean" ? { no_deploy: mode, no_release: true } : mode;
}

/** 部署、发布都开（四段条）。 */
export function bothStages(mode: BarMode): boolean {
  const d = barDelivery(mode);
  return !d.no_deploy && !d.no_release;
}

/** 部署、发布都不开（两段条：合并就算做完）。 */
export function noStages(mode: BarMode): boolean {
  const d = barDelivery(mode);
  return d.no_deploy && d.no_release;
}

type Waits = Pick<StepRow, "state" | "no_deploy" | "no_release">;

/** 合进了主干、项目要部署、还没部署的步（sections.ts awaitsDeploy 同一句，这里不含已部署）。 */
function waitsDeploy(step: Waits): boolean {
  return step.state === "merged" && !step.no_deploy;
}

/** 合进了主干（或已部署）、没在等部署、还没到终点的步：在等发布。 */
export function awaitsRelease(step: Waits): boolean {
  return !isDone(step) && isMerged(step) && !waitsDeploy(step);
}

/**
 * 一步落在条的哪段：做完（都不开的项目合并就算）；等部署、等发布在四段条上分开，三段条上并成 merged；其余。
 */
export function stepPart(step: Waits, mode: BarMode): BarKind {
  if (isDone(step) || (noStages(mode) && step.state === "merged")) return "done";
  const both = bothStages(mode);
  if (waitsDeploy(step)) return both ? "deploy" : "merged";
  if (awaitsRelease(step)) return both ? "release" : "merged";
  return "rest";
}

/** 各段的步数（照 stepPart）。 */
export interface Tally {
  done: number;
  /** 等部署的步（三段条上跟 release 并成一段）。 */
  merged: number;
  /** 等发布的步。 */
  release: number;
  total: number;
}

/**
 * 条从左到右的各段，0 步的段不出，超过总数的截到总数：release 没给是三段（做完、merged、其余），
 * 给了是四段（做完、待发布、待部署 = merged、其余）。
 */
export function barParts(done: number, merged: number, total: number, release?: number): BarPart[] {
  if (total <= 0) return [];
  const counts: [BarKind, number][] =
    release === undefined ? [["done", done], ["merged", merged]] : [["done", done], ["release", release], ["deploy", merged]];
  let left = total;
  const parts: BarPart[] = [];
  for (const [kind, raw] of counts) {
    const count = Math.max(0, Math.min(left, raw));
    left -= count;
    parts.push({ kind, count, share: count / total });
  }
  parts.push({ kind: "rest", count: left, share: left / total });
  return parts.filter((part) => part.count > 0);
}

/**
 * 画条要的数（parts.tsx ProgressBar 的 done、merged、total、release）：四段条 merged 只算待部署、另给 release；
 * 三段条把待部署、待发布并成 merged；都不开的没有中间段。
 */
export function barCounts(tally: Tally, mode: BarMode): { done: number; merged: number; total: number; release?: number } {
  if (bothStages(mode)) return { done: tally.done, merged: tally.merged, total: tally.total, release: tally.release };
  return { done: tally.done, merged: noStages(mode) ? 0 : tally.merged + tally.release, total: tally.total };
}

/** 照项目开关把一组计数画成条（照 barCounts、barParts）。 */
export function tallyParts(tally: Tally, mode: BarMode): BarPart[] {
  const c = barCounts(tally, mode);
  return barParts(c.done, c.merged, c.total, c.release);
}

/** 需求栏栏头条的各段：按步数，跟筛出来的步一一对得上。 */
export function stepBarParts(steps: Waits[], mode: BarMode): BarPart[] {
  const count = (kind: BarKind) => steps.filter((s) => stepPart(s, mode) === kind).length;
  if (bothStages(mode)) return barParts(count("done"), count("deploy"), steps.length, count("release"));
  return barParts(count("done"), count("merged"), steps.length);
}

/** 条上一段的填充色：做完满成功绿，三段条中间 mergedBar，四段条待发布 releaseBar、待部署 deployBar，其余灰。 */
export function barColor(p: Pick<Palette, "success" | "mergedBar" | "releaseBar" | "deployBar" | "gray">, kind: BarKind): string {
  if (kind === "done") return p.success;
  if (kind === "merged") return p.mergedBar;
  if (kind === "release") return p.releaseBar;
  if (kind === "deploy") return p.deployBar;
  return p.gray;
}

/** 这一段左边要不要画 1px 分隔：前面还有段、自己不是灰的其余段（三段条只在做完和 merged 之间，四段条每两段之间）。 */
export function barGap(parts: Pick<BarPart, "kind">[], index: number): boolean {
  return index > 0 && parts[index].kind !== "rest";
}
