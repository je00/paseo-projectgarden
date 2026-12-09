// 想法的四个写操作：记、改、删、存先后（shared/ideas.ts 那四个 RPC）。字经标准输入交给 pg idea add|edit（以「--」开头的也不会被当成参数），
// 带项目的托管配置；只写计划仓，不起会话。立项、归类立项走起会话那条路（server/dispatch.ts）。
// 同一个项目的写操作排队一条一条跑（server/queue.ts，跟候选的修补、删除共用）。调 pg、找配置、刷新都从 deps 进来，测试换成假的。
// 记、改、删一次一个提交，写完重取看板；存先后每个项目等停手 2 秒（ORDER_DELAY_MS）只交最后一份，一个提交，写成了不重取看板，
// 只把服务端存着的那份照同样的排法改过来（server/board.ts reorderIdeas）。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { type ideaAddRpc, type ideaEditRpc, type ideaOrderRpc, type ideaRmRpc, ideaText } from "../shared/ideas";
import { problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { configOf, notLocal, refreshAfterChange, reorderIdeas } from "./board";
import { type InboxDeps } from "./inbox";
import { resultProblem, runPgResult } from "./pg";
import { planWrites } from "./queue";

/** 停手多久再存先后。 */
export const ORDER_DELAY_MS = 2_000;

/**
 * 跟收件箱的写操作要的一样（找配置、跑一条带标准输入的 pg、改完重取看板），再加存先后用的：写成以后改服务端存着的那份看板
 * （reorder），停手多久再存（orderDelay，测试给短的）。
 */
export type IdeaDeps = InboxDeps & {
  reorder(project: string, order: readonly string[]): Promise<void>;
  orderDelay: number;
};

export const ideaDeps: IdeaDeps = {
  config: configOf,
  run: (args, input, lang) => runPgResult(args, undefined, lang, input),
  refresh: refreshAfterChange,
  reorder: reorderIdeas,
  orderDelay: ORDER_DELAY_MS,
};

type AddOutput = RpcOutput<typeof ideaAddRpc>;
type WriteOutput = RpcOutput<typeof ideaEditRpc>;

/** 一个项目等着存的那份先后：最后交来的顺序、语言、计时器，和那一次调用等的回话。 */
interface PendingOrder {
  order: string[];
  lang?: PgLang;
  timer: ReturnType<typeof setTimeout>;
  reply(out: WriteOutput): void;
}

/** pg idea add 打的那一行里的编号（「登记想法 i20261202-061547」「Recorded idea …」）。 */
export function addedId(stdout: string): string | null {
  return /\bi\d{8}-\d{6}(?:-\d+)?\b/.exec(stdout)?.[0] ?? null;
}

/**
 * 四个 RPC 的处理函数。字先在这里照 pg 规整、空的拒（pg 也会拒）；pg 退出码不是 0（想法刚被别处删了、立项了，推送被拒）
 * 回 ok: false、原话放 detail，不重试；记、改、删成没成都重取看板，界面以重取的数据为准（client/ideas-store.ts settleIdeaWrite）。
 * 记想法没成也回标准输出里的编号：推送被拒时 pg 退 3，本地提交已经装好，界面靠它对上那一条。
 * 存先后：同一个项目 orderDelay 内又交来的顶掉前一份（前一次调用马上回成了），停手后排进同一条写队列跑一次 pg idea order；
 * 写成了只改存着的看板（reorder），没成（推送被拒时本地可能已经写了）重取一趟，界面以数据为准。页面关了照样存。
 */
export function ideaHandlers(deps: IdeaDeps) {
  const queue = planWrites;
  const orders = new Map<string, PendingOrder>();
  const saveOrder = async (project: string) => {
    const due = orders.get(project);
    if (!due) return;
    orders.delete(project);
    const config = await deps.config(project);
    if (!config) return due.reply({ ok: false, error: notLocal(project) });
    const body = due.order.map((id) => `${id}\n`).join("");
    const result = await queue(project, () => deps.run(["idea", "order", "--config", config], body, due.lang));
    if (result.code === 0) await deps.reorder(project, due.order);
    else await deps.refresh();
    due.reply(result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) });
  };
  const write = async (project: string, args: string[], input: string, lang?: PgLang) => {
    const config = await deps.config(project);
    if (!config) return { ok: false as const, error: notLocal(project), stdout: "" };
    const result = await queue(project, () => deps.run(["idea", ...args, "--config", config], input, lang));
    await deps.refresh();
    return result.code === 0
      ? { ok: true as const, error: null, stdout: result.stdout }
      : { ok: false as const, error: resultProblem(result), stdout: result.stdout };
  };
  return {
    async add({ project, text, lang }: RpcInput<typeof ideaAddRpc>): Promise<AddOutput> {
      const body = ideaText(text);
      if (!body) return { ok: false, error: problem("idea-empty"), id: null };
      const out = await write(project, ["add"], body, lang);
      return { ok: out.ok, error: out.error, id: addedId(out.stdout) };
    },
    async edit({ project, idea, text, lang }: RpcInput<typeof ideaEditRpc>): Promise<WriteOutput> {
      const body = ideaText(text);
      if (!body) return { ok: false, error: problem("idea-empty") };
      const { ok, error } = await write(project, ["edit", idea], body, lang);
      return { ok, error };
    },
    async rm({ project, idea, lang }: RpcInput<typeof ideaRmRpc>): Promise<WriteOutput> {
      const { ok, error } = await write(project, ["rm", idea], "", lang);
      return { ok, error };
    },
    order({ project, order, lang }: RpcInput<typeof ideaOrderRpc>): Promise<WriteOutput> {
      const was = orders.get(project);
      if (was) {
        clearTimeout(was.timer);
        was.reply({ ok: true, error: null });
      }
      return new Promise((reply) => {
        const timer = setTimeout(() => {
          void saveOrder(project).catch((caught: unknown) =>
            reply({ ok: false, error: problem("idea-write-failed", {}, caught instanceof Error ? caught.message : String(caught)) }),
          );
        }, deps.orderDelay);
        orders.set(project, { order: [...order], ...(lang ? { lang } : {}), timer, reply });
      });
    },
  };
}
