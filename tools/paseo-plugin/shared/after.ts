// 等前置步合并、由别的步细化、跟已开工步重叠：需求层的步行、步详情、起会话前的判断都用它。只许 import type（测试直接调）。
// 这里只给结构（哪种、第 1 步、一共几步），话由界面按语言出（client/texts.ts afterSplit、afterSentence）。
import type { StepRef } from "./board";

export interface AfterParts {
  /** 指向的那一步是什么：after 前置步，detail 负责细化它的步，overlap 范围跟它重叠的已开工步。 */
  role: "after" | "detail" | "overlap";
  /** 只写第 1 步：界面只截它的名，前后两段整段露着。 */
  first: StepRef;
  /** 一共几步（含第 1 步）。 */
  count: number;
}

function partsOf(role: AfterParts["role"], refs: readonly StepRef[]): AfterParts | null {
  const first = refs[0];
  return first ? { role, first, count: refs.length } : null;
}

/** 还没合的前置步：「等「名」合并」，几步「等「名」等 N 步合并」（N 是一共几步）。没有要等的返回 null。 */
export function afterParts(waiting: readonly StepRef[]): AfterParts | null {
  return partsOf("after", waiting);
}

/** 负责细化的步：「由「名」细化」，几步「由「名」等 N 步细化」。 */
export function detailedParts(owners: readonly StepRef[]): AfterParts | null {
  return partsOf("detail", owners);
}

/** 挡着它的已开工步：「与「名」重叠」，几步「与「名」等 N 步重叠」。 */
export function overlapParts(overlapping: readonly StepRef[]): AfterParts | null {
  return partsOf("overlap", overlapping);
}

/** 待细化的步为什么现在不该细化：先看谁负责细化，再看前置步；都没有返回 null（可以细化）。 */
export function detailGuardParts(step: {
  detailed_by: readonly StepRef[];
  waiting_after: readonly StepRef[];
}): AfterParts | null {
  return detailedParts(step.detailed_by) ?? afterParts(step.waiting_after);
}
