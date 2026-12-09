// 项目数据的数是什么时候的（pg project-data 的 fetched_at、各组的 latest、head 和 head_at，spec「项目数据」）：新的不占地方，
// 旧了在对应那一块标出停在什么时候。只收数据，测试直接调（tests/fresh.test.mts）。
import type { ProjectData } from "./board";

/** 镜像这么久没取成功，Git 取的数（代码量、每天合并、上线记录）算旧。 */
export const MIRROR_STALE_S = 10 * 60;

/** 主干变了这么久代码健康还没量它，代码健康记录算旧；刚变的这段代码健康可能还在跑，不标。 */
export const HEALTH_STALE_S = 10 * 60;

/** 一块数旧了：停在哪个时刻（Unix 秒）；null 是从没取成过。 */
export interface Stale {
  since: number | null;
}

export interface Freshness {
  /** Git 取的数旧了；新的是 null。 */
  git: Stale | null;
  /** 代码健康记录旧了（有一组就算）：停在旧了的那几组里最早的记录；新的是 null。 */
  health: Stale | null;
}

/**
 * at 是这份数据取到的时刻（毫秒）：按取数那一刻判断，界面隔几分钟才重取，拿现在比会把刚取的数也算旧。
 * - 镜像：fetched_at 是 null（还没建好、还没取成过）或者比取数时早过 10 分钟，算旧。
 * - 代码健康：主干最新的提交（head）不是记录量的那一笔，而且主干那一笔的提交时刻（head_at）早过 10 分钟，算旧（规划 11-29 定的）。
 *   head、head_at 是 null（读不到主干、旧版 pg 没给）不判；还没跑过的代码健康那一行自己写着「还没跑过」，不另标。
 */
export function freshness(data: Pick<ProjectData, "fetched_at" | "health">, at: number): Freshness {
  const now = at / 1000;
  const fetched = data.fetched_at;
  const git = fetched === null ? { since: null } : now - fetched > MIRROR_STALE_S ? { since: fetched } : null;
  let health: Stale | null = null;
  for (const { enabled, latest, head, head_at } of data.health) {
    if (!enabled || !latest || !head || head_at === null || sameCommit(head, latest.commit) || now - head_at <= HEALTH_STALE_S) continue;
    if (health === null || latest.ts < health.since!) health = { since: latest.ts };
  }
  return { git, health };
}

/** 两个提交号是不是同一笔：长短可能不一样，短的是长的开头就算。 */
function sameCommit(a: string, b: string): boolean {
  return a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a));
}
