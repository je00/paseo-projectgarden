// 会话刚起就出错（那一家没登录、额度用完这类）：建好后盯一小段时间，这段时间里出错的算没派出去，
// 归档刚建的工作区（这一步回到待开工），把错报给点按钮的人。Codex 没登录时重连 5 次、约 34 秒才报错（测试实例上量的），
// 所以不能让按钮干等：起会话的调用读回设置就返回，剩下的在后台盯，界面隔几秒来问一次结果。
// 只收注入的函数，测试直接调（tests/startwatch.test.mts）；所以这里只许 import type 和 shared/problem。
// 没起来的原因回代号（shared/problem.ts）：代号说清工作区收拾成什么样，会话报的错原样放 detail。
import { type Problem, problem } from "../shared/problem";
import type { LeftBranch } from "./worktree";

/** 建好后盯这么久；过了还没出错，或者第一轮已经做完停下了，就算起来了。 */
export const START_WATCH_MS = 2 * 60_000;
export const START_WATCH_GAP_MS = 3_000;

export interface Seen {
  /** Paseo 的会话状态：initializing、running、idle、error、closed。 */
  status: string | null;
  lastError: string | null;
  archived: boolean;
}

export interface WatchDeps {
  /** 读一次会话现在的样子；读不到是 null（守护进程卡了，下一次再读）。 */
  look(): Promise<Seen | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
  /**
   * Paseo 这一趟开的工作副本里干不干净（没有没提交的改动）；不是 Paseo 开的副本（绑项目根、绑别处已有的副本）给 null。
   * 归档 Paseo 开的工作区会删副本，有改动的不归档。
   */
  clean(): Promise<boolean | null>;
  /** 归档这一趟建的工作区（里面的会话跟着归档）；失败抛错。 */
  archive(): Promise<void>;
  /** 归档后删这一趟新分出来的分支（worktree.ts 的 dropMadeBranch）；没分新分支、删了返回 null，没删返回留下的分支。 */
  dropBranch(): Promise<LeftBranch | null>;
}

export interface WatchInput {
  /** 工作区是这一趟新建的：出错了归档它；接着用的旧工作区不动。 */
  created: boolean;
  /** 开工一步：工作区归档、分支删了，这一步回到待开工（接手的步原来就在进行中，不说）。 */
  step: boolean;
  /** 从会话建好算起已经过了多久（读回设置那几秒）。 */
  elapsed?: number;
}

export type Outcome = { state: "ok" } | { state: "failed"; error: Problem };

/** 出错了或者关了：算没起来。 */
export function startFailed(seen: Seen | null): seen is Seen & { status: "error" | "closed" } {
  return seen?.status === "error" || seen?.status === "closed";
}

/** 盯到出错、第一轮做完、或者时间到。出错的按能不能归档给代号。 */
export async function watchStart(deps: WatchDeps, input: WatchInput, windowMs = START_WATCH_MS, gapMs = START_WATCH_GAP_MS): Promise<Outcome> {
  const until = deps.now() + windowMs - (input.elapsed ?? 0);
  for (;;) {
    const seen = await deps.look().catch(() => null);
    if (seen?.archived) return { state: "ok" };
    if (startFailed(seen)) return { state: "failed", error: await failed(deps, input, seen) };
    // 第一轮做完停下了（idle）：起来了；还在起、在跑：接着盯
    if (seen?.status === "idle" || deps.now() >= until) return { state: "ok" };
    await deps.sleep(gapMs);
  }
}

/**
 * 出错了：能归档就归档刚建的工作区，代号说清这一步现在怎样（start-failed-*）。detail 是会话报的错（关掉的没有），
 * 归档也没成的再接一行归档的报错。
 */
export async function failed(deps: WatchDeps, input: WatchInput, seen: Seen): Promise<Problem> {
  const said = seen.status === "closed" ? null : seen.lastError;
  if (!input.created) return problem("start-failed-kept", {}, said);
  const clean = await deps.clean().catch(() => false);
  if (clean === false) return problem("start-failed-dirty", {}, said);
  try {
    await deps.archive();
  } catch (caught) {
    const why = caught instanceof Error ? caught.message : String(caught);
    return problem("start-failed-unarchived", {}, said ? `${said}\n${why}` : why);
  }
  const left = await deps.dropBranch().catch((): LeftBranch => ({ branch: "?", why: "failed" }));
  if (left) return problem("start-failed-branch-left", { branch: left.branch }, said);
  return problem(input.step ? "start-failed-ready" : "start-failed-archived", {}, said);
}
