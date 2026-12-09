// 想法的四个写操作（记、改、删、存先后）：界面和服务端之间的约定。只写计划仓（pg idea add|edit|rm|order），不起会话；
// 立项、归类立项走起会话那条路（shared/board.ts 的 promote、group）。想法本身在四层数据的 project_details[].ideas 里。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { byRecord, type Idea, ideaId } from "./board";
import { problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

/** 一条想法最多这么多字（pg 照去掉首尾空白后的字数拒，spec「idea-text」）。 */
export const IDEA_MAX = 500;

/**
 * 交给 pg 的字，跟 pg 规整的一样（spec「idea-text」）：\r\n、\r 换成 \n，去掉整段首尾的空白，中间的换行和空白照留。
 * 空的返回空串（界面不交、服务端也拒）。
 */
export function ideaText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

const writeOutput = z.object({ ok: z.boolean(), error: problemSchema.nullable() });

/** 「记想法」：记到哪个项目、一段话；回 pg 打出的编号（没成也回：推送被拒时本地已经记下了）。 */
export const ideaAddRpc = defineRpc({
  name: "board.idea-add",
  input: z.object({ project: z.string(), text: z.string(), lang: pgLangSchema.optional() }),
  output: writeOutput.extend({ id: ideaId.nullable() }),
});

/** 改一条想法的字（立项之前）。 */
export const ideaEditRpc = defineRpc({
  name: "board.idea-edit",
  input: z.object({ project: z.string(), idea: ideaId, text: z.string(), lang: pgLangSchema.optional() }),
  output: writeOutput,
});

/** 删一条想法：直接删，不确认；删掉的在计划仓的历史里找得回。 */
export const ideaRmRpc = defineRpc({
  name: "board.idea-rm",
  input: z.object({ project: z.string(), idea: ideaId, lang: pgLangSchema.optional() }),
  output: writeOutput,
});

/**
 * 存想法的先后：整份编号顺序（界面上此刻的先后，只含已经拿到编号的）。服务端每个项目等停手 2 秒再一次交给 pg idea order
 * （server/ideas.ts），这期间又交了的只留最后一份；回的是那一次写成没成，被后来的顶掉的马上回成了（界面只认最后一份）。
 */
export const ideaOrderRpc = defineRpc({
  name: "board.idea-order",
  input: z.object({ project: z.string(), order: z.array(ideaId), lang: pgLangSchema.optional() }),
  output: writeOutput,
});

/**
 * 照一份编号顺序排想法，跟 pg 的排法一样（spec「Plan Layout」的 Idea order）：顺序里列到的照顺序；没列到的（顺序之后新记的）
 * 排在最上面，新记的在前；顺序里有、想法里没有的（删了、立项了）不管。不改原数组。
 */
export function orderIdeas<I extends Pick<Idea, "id" | "created_at">>(items: readonly I[], order: readonly string[]): I[] {
  const at = new Map<string, number>();
  order.forEach((id, index) => (at.has(id) ? null : at.set(id, index)));
  const fresh = byRecord(items.filter((item) => !at.has(item.id))).reverse();
  const listed = items.filter((item) => at.has(item.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...fresh, ...listed];
}
