// 服务端回给界面的出错和拒绝：代号加参数，界面按词典出字（client/problem.ts）；pg、Paseo、git 报的原话放 detail 原样带上（docs/adr/0003 第 4 条）。
import { z } from "zod";

export const problemSchema = z.object({
  /** 小写英文加连字符，闭集，词典 problem 命名空间里一个代号一条。 */
  code: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  /** 外部报的原话（pg 的输出、Paseo 的报错）；没有是 null。 */
  detail: z.string().nullable().default(null),
});
export type Problem = z.infer<typeof problemSchema>;

/** 服务端造一条：problem("pg-failed", {}, stderr)。 */
export function problem(code: string, params: Record<string, string | number> = {}, detail: string | null = null): Problem {
  return { code, params, detail };
}
