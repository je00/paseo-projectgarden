// 待发布清单（不碰界面，离线测试直接引）：「发布」段顶上的入口卡写什么、清单按需求分组读 pg 给的 release_list、
// 受影响的发布目标怎么写、落地行版本胶囊选哪个版本、悬停列哪些目标。不进「等你处理」；派发布会话的按钮在 client/release-button.tsx。
import type { DeployList, ProjectDetail, Release } from "../shared/board";
import type { I18n } from "./i18n";
import { FIXES } from "./words";

type T = Pick<I18n, "t">;

/** 待发布清单在「需求」层的身份（跟 words.ts DEPLOY 一样带冒号，不跟需求短名撞）。 */
export const RELEASE = ":release";

/** 待发布清单的一组：一条需求，或零碎修补（req 是 FIXES，title 是 null，界面写 common.noun.fixes）。 */
export type ReleaseGroup = Omit<DeployList["groups"][number], "req"> & { req: string };

/** 看板读到的待发布清单：pg 给的 release_list，零碎修补那组的 req 是 FIXES。 */
export type ReleaseListView = Omit<DeployList, "groups"> & { groups: ReleaseGroup[] };

/**
 * 一个项目的待发布清单：原样取 pg 算好的 release_list（只收在等发布的步，步上带 targets），零碎修补那组的 req 换成 FIXES。
 * 没有详情给空。pg 不给发布行、不给 waiting，入口卡和清单都只照它画。
 */
export function releaseListIn(detail: Pick<ProjectDetail, "release_list"> | undefined): ReleaseListView {
  if (!detail) return { total: 0, outside: 0, outside_stages: [], groups: [] };
  const list = detail.release_list;
  return { ...list, groups: list.groups.map((g) => ({ ...g, req: g.req ?? FIXES })) };
}

/** 一个发布目标写成什么：只有一个仓库时写目标名，几个仓库时写「仓库/目标」。 */
function targetName(release: Pick<Release, "repo" | "target">, multiRepo: boolean): string {
  return multiRepo ? `${release.repo}/${release.target}` : release.target;
}

/** 清单里碰到的发布目标（去重）：主目标在前，其余照第一次出现的先后；几个仓库时带仓库名。 */
export function releaseTargets(list: Pick<ReleaseListView, "groups">): string[] {
  const all = list.groups.flatMap((g) => g.steps.flatMap((s) => s.targets ?? []));
  const multiRepo = multiRepoList(list);
  const ordered = [...all.filter((r) => r.primary), ...all.filter((r) => !r.primary)];
  return [...new Set(ordered.map((r) => targetName(r, multiRepo)))];
}

/** 一步碰到的发布目标写成一句（清单里步名下面那行）：「cli · web」；pg 没给写 null。 */
export function stepTargets(i18n: T, targets: Pick<Release, "repo" | "target">[] | undefined, multiRepo: boolean): string | null {
  if (!targets?.length) return null;
  return targets.map((r) => targetName(r, multiRepo)).join(i18n.t("project.release.sep"));
}

/** 清单里有没有几个仓库（几个仓库时目标名带仓库名）。 */
export function multiRepoList(list: Pick<ReleaseListView, "groups">): boolean {
  return new Set(list.groups.flatMap((g) => g.steps.flatMap((s) => (s.targets ?? []).map((r) => r.repo)))).size > 1;
}

/**
 * 「发布」段顶上入口卡的两行：「待发布：N 步」，第二行受影响的目标（「目标：cli · web」，没有不写）加「待发布清单 ›」。
 * 清单空（release_list.total 是 0）给 null，不画卡。
 */
export function releaseEntry(i18n: T, list: ReleaseListView): { head: string; sub: string[] } | null {
  if (list.total <= 0) return null;
  const targets = releaseTargets(list);
  return {
    head: i18n.t("project.release.head", { count: list.total }),
    sub: [
      ...(targets.length ? [`${i18n.t("project.release.targets", { names: targets.join(i18n.t("project.release.sep")) })} ·`] : []),
      `${i18n.t("project.release.list")} ›`,
    ],
  };
}

/** 版本胶囊上写哪个版本：pg 选好的 version（主目标优先）；没给时照 releases 取主目标的，再取头一个发了的；都没有是 null（不画）。 */
export function pillVersion(version: string | null | undefined, releases: Pick<Release, "primary" | "version">[]): string | null {
  return version ?? releases.find((r) => r.primary && r.version)?.version ?? releases.find((r) => r.version)?.version ?? null;
}

/** 胶囊悬停那句：一个目标一段「web v1.2」，还没发的写「待发布」；几个仓库时带仓库名。 */
export function pillTip(i18n: T, releases: Release[]): string {
  const multiRepo = new Set(releases.map((r) => r.repo)).size > 1;
  return releases
    .map((r) => `${targetName(r, multiRepo)} ${r.version ?? i18n.t("project.release.pending")}`)
    .join(i18n.t("project.release.sep"));
}
