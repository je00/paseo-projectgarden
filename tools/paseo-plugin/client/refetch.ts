// 重取看板、等各屏拿到再回：界面上先画出来的那一下（想法的记、改、删、挪，候选的修补、删除）等它回来才收（client/data.ts
// useIdeaCalls、useTriageCalls 的 refresh）。
import { notifyManager, type QueryClient, type QueryKey } from "@tanstack/react-query";

/** 回来时不带值（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type Done = void;

/**
 * 作废重取 queryKey 这一份，等取回来、而且订阅它的各屏（useQuery）都拿到了再回。TanStack 把新数据交给订阅者排在下一轮
 * （notifyManager，默认 setTimeout 0），invalidateQueries 回来时各屏手上还是旧的：这时收掉界面上那一下，画面先闪回旧的、
 * 下一轮才变成新的（12-05 iPhone 上拖完先后、点「完成」过一会儿闪回拖动前的先后）。在同一个队列末尾再排一轮，轮到它时
 * 各屏已经拿到新数据，React 也照它画过了。
 */
export async function refetchShown(queries: QueryClient, queryKey: QueryKey): Promise<Done> {
  await queries.invalidateQueries({ queryKey });
  await new Promise<Done>((resolve) => notifyManager.schedule(resolve));
}
