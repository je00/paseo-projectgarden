// 待开工步为什么领不了：把 pg 给的 blockers 按固定先后分成几段，步骤详情的阻塞清单照它画。只许 import type（测试直接调）。
// 这里只分段，不出字：段名、单句的原因由界面按代号和参数出（client/texts.ts blockerTitle、blockerText）。
import type { Blocker, ScopeItem, StepRef } from "./board";

/** 每步重叠的路径先露这么多处。 */
export const OVERLAP_SHOWN = 3;

/** 段的固定先后；按步列的三段在前，单句的在后，别的代号（细化、需求没澄清这类）排在最后。 */
const ORDER = ["after", "overlap", "unscoped", "bad-scope", "full", "other"] as const;
export type BlockerCode = (typeof ORDER)[number];

/** 按步列（有标头）的三段。 */
const BY_STEP: readonly BlockerCode[] = ["after", "overlap", "unscoped"];

export interface BlockerStep {
  ref: StepRef;
  /** 重叠的范围，别的段是空的。 */
  items: ScopeItem[];
}

export interface BlockerGroup {
  code: BlockerCode;
  /** 按步列的三段有标头（界面按 code 出字）。 */
  titled: boolean;
  steps: BlockerStep[];
  /** 单句的段（范围写法有误、并行上限、别的代号）：一条原因一句，界面按代号和参数出字。 */
  lines: Blocker[];
}

function refOf(b: Blocker): StepRef | null {
  return b.step && b.name ? { step: b.step, name: b.name, req: b.req ?? null } : null;
}

/** 两项范围是不是同一处。 */
export function sameScope(a: ScopeItem, b: ScopeItem): boolean {
  if ("machine" in a || "machine" in b) return "machine" in a && "machine" in b && a.machine === b.machine;
  return a.repo === b.repo && a.path === b.path;
}

/** 两条单句原因说的是不是同一件事（同一段里重复的只留一条）。 */
function sameLine(a: Blocker, b: Blocker): boolean {
  return a.code === b.code && a.used === b.used && a.limit === b.limit && a.step === b.step && a.req === b.req;
}

/** 分段：after → overlap → unscoped → bad-scope → full → 别的，段内照 pg 的先后；同一步只占一块，范围并在一起。 */
export function blockerGroups(blockers: readonly Blocker[]): BlockerGroup[] {
  const groups = new Map<BlockerCode, BlockerGroup>();
  const group = (code: BlockerCode) => {
    let g = groups.get(code);
    if (!g) {
      g = { code, titled: BY_STEP.includes(code), steps: [], lines: [] };
      groups.set(code, g);
    }
    return g;
  };
  for (const b of blockers) {
    const code = b.code as BlockerCode;
    const ref = refOf(b);
    if (BY_STEP.includes(code) && ref) {
      const g = group(code);
      const same = g.steps.find((s) => s.ref.step === ref.step);
      const items = b.scope_items ?? [];
      if (same) same.items.push(...items.filter((i) => !same.items.some((x) => sameScope(x, i))));
      else g.steps.push({ ref, items: [...items] });
    } else {
      // 按步列的段缺了指向（旧版 pg）的，落到最后照代号写
      const g = group(code === "bad-scope" || code === "full" ? code : "other");
      if (!g.lines.some((x) => sameLine(x, b))) g.lines.push(b);
    }
  }
  return ORDER.flatMap((code) => groups.get(code) ?? []);
}

/** 一步的重叠范围露哪几处、还藏着几处（展开了全露）。 */
export function shownItems<T>(items: readonly T[], open: boolean): { shown: T[]; more: number } {
  if (open || items.length <= OVERLAP_SHOWN) return { shown: [...items], more: 0 };
  return { shown: items.slice(0, OVERLAP_SHOWN), more: items.length - OVERLAP_SHOWN };
}
