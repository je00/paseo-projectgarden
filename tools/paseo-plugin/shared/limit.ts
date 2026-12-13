// 并行步骤上限：本机默认和按项目单独设的值，前后端和测试共用。
// 字段照 spec/README.md「Parallel step limit」（pg limit show --json、pg limit set）。这里只许放纯数据和纯函数。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

/** 「按项目设置」超过这么多个项目就折叠其余的。 */
export const LIMIT_SHOWN = 6;

const positive = z.number().int().positive();

/** 一个项目：读不了的 pg 只给 id、name、error，别的键补成 null。 */
const limitProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  override: positive.nullable().catch(null),
  effective: positive.nullable().catch(null),
  used: z.number().int().nonnegative().nullable().catch(null),
  error: z.string().nullable().catch(null),
});
export type LimitProject = z.infer<typeof limitProjectSchema>;

/** initial 是 pg 写死的初始值（4），default 是本机默认（没设时等于 initial）。项目照 pg 给的先后。 */
export const limitStatusSchema = z.object({
  initial: positive,
  default: positive,
  projects: z.array(limitProjectSchema),
});
export type LimitStatus = z.infer<typeof limitStatusSchema>;

export const limitShowRpc = defineRpc({
  name: "limit.show",
  input: z.object({}),
  output: z.object({ data: limitStatusSchema.nullable(), error: problemSchema.nullable() }),
});

/** project 是看板的项目 id，null 改本机默认；value 为 null 是恢复（项目跟随本机默认，本机默认回到初始值）。 */
export const limitSetInput = z.object({
  project: z.string().nullable(),
  value: positive.nullable(),
  lang: pgLangSchema.optional(),
});
export type LimitSetInput = z.infer<typeof limitSetInput>;

/** 成了服务端已重算看板，data 是改完重读的；没成 error 带 pg 的原话。 */
export const limitSetRpc = defineRpc({
  name: "limit.set",
  input: limitSetInput,
  output: z.object({ ok: z.boolean(), data: limitStatusSchema.nullable(), error: problemSchema.nullable() }),
});

/** pg limit set 的参数。 */
export function limitSetArgs({ project, value }: Pick<LimitSetInput, "project" | "value">): string[] {
  return ["limit", "set", value === null ? "default" : String(value), ...(project === null ? [] : [`--project=${project}`])];
}

// ---------- 设置页用的纯函数 ----------

/** 输入框里的字认不认：跟 pg 一个口径，去掉首尾空白后只认 [1-9][0-9]*。 */
export type LimitInput = { ok: true; value: number } | { ok: false; issue: "empty" | "invalid" };

export function parseLimit(text: string): LimitInput {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, issue: "empty" };
  if (!/^[1-9][0-9]*$/.test(trimmed)) return { ok: false, issue: "invalid" };
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false, issue: "invalid" };
}

/** 新值比进行中的步数少：照存，界面提示已开工的照常做、新步骤要等降到上限以下。 */
export function lowersBelowUsed(value: number, used: number | null): boolean {
  return used !== null && value < used;
}

/** 单独设过的在前，同组照 pg 给的先后。 */
export function sortLimitProjects<T extends Pick<LimitProject, "override">>(projects: readonly T[]): T[] {
  return [...projects.filter((p) => p.override !== null), ...projects.filter((p) => p.override === null)];
}

/**
 * 排好的项目露几个：超过 LIMIT_SHOWN 个只露前面的，单独设过的超过 LIMIT_SHOWN 个时全露、只折跟着默认的；
 * 展开了、或者要找的项目（满槽入口跳来的）在折叠里时全露。hidden 是折起来几个。
 */
export function foldLimitProjects<T extends Pick<LimitProject, "id" | "override">>(
  sorted: readonly T[],
  open: boolean,
  focus: string | null = null,
): { shown: T[]; hidden: number } {
  const count = Math.max(LIMIT_SHOWN, sorted.filter((p) => p.override !== null).length);
  const all = { shown: [...sorted], hidden: 0 };
  if (open || sorted.length <= count) return all;
  if (focus !== null && sorted.slice(count).some((p) => p.id === focus)) return all;
  return { shown: sorted.slice(0, count), hidden: sorted.length - count };
}
