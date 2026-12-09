// 已接入项目的先后（手拖排出来的）：存在 Paseo 给插件的主机级设置里，连同一台宿主机的电脑、手机共用一份。
// 桌面左栏、图标条、手机总览直接拖；「待你处理」分段、记想法选项目、设置页各项目列表都照它排（client/adopt.tsx useProjectOrder）。
// 没拖过的、拖过以后新接入的照 Paseo 的登记先后排在后面（client/sections.ts orderProjects）；在界面上取消接入的移出去，再接入算新的、排末尾。
// 看板上暂时没有的项目（某次数据少返回几个）照留在存的先后里，回来还在原处：客户端分不出真被移除还是数据暂缺，只认界面上的取消接入。
// 命令行取消接入的也照留，再接入回到原处；排的时候不在看板上的不占位（sortByProjectOrder、orderProjects）。
// 服务端 registerSettings 登记（index.server.ts），客户端 useSettings 读写；这里不引 react，离线测试直接引。
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const PROJECT_ORDER = defineSettings({
  id: "project-order",
  scope: "host",
  version: 1,
  schema: z.object({ ids: z.array(z.string()).catch([]).default([]) }),
});
export type ProjectOrder = z.infer<(typeof PROJECT_ORDER)["schema"]>;

/** 照 orderedIds 排：在里面的照它的先后在前，不在的照原来的先后接在后面（不改原数组）。 */
export function sortByProjectOrder<T>(items: readonly T[], orderedIds: readonly string[], getId: (item: T) => string): T[] {
  const rank = new Map<string, number>();
  orderedIds.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  const at = (item: T) => rank.get(getId(item)) ?? Number.POSITIVE_INFINITY;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => at(a.item) - at(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * 拖完的整份先后（只有此刻看板上的）并回存的先后：存的里面此刻不在看板上的照留，接在它原来紧跟的那一个后面
 * （前面都不在看板上就放最前）；去重，后出现的同一个 id 不算。
 */
export function mergeProjectOrder(savedIds: readonly string[], shownIds: readonly string[]): string[] {
  const shown = new Set(shownIds);
  const merged = [...new Set(shownIds)];
  let after: string | null = null;
  for (const id of savedIds) {
    if (shown.has(id)) {
      after = id;
      continue;
    }
    if (merged.includes(id)) continue;
    merged.splice(after === null ? 0 : merged.indexOf(after) + 1, 0, id);
    after = id;
  }
  return merged;
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
