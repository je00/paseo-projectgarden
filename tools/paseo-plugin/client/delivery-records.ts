// 项目数据页的两块交付记录（client/projectdata.tsx）：部署记录照项目开没开部署，发布记录块常驻（放「配发布方式」入口），
// 开了发布才列按版本汇总的记录。不引 react、react-native，离线测试直接引。
import type { ProjectData } from "../shared/board";

export type ReleaseRecord = ProjectData["releases"][number];

/** 两块各画什么：deploys 是画不画部署记录；releases 是发布记录要列的条目，项目不发布是 null（块照画，只留入口和一句说明）。 */
export interface DeliveryRecords {
  deploys: boolean;
  releases: readonly ReleaseRecord[] | null;
}

export function deliveryRecords(data: Pick<ProjectData, "no_deploy" | "no_release" | "releases">): DeliveryRecords {
  return { deploys: !data.no_deploy, releases: data.no_release ? null : data.releases };
}

/** 一条发布记录的胶囊：目标名加版本（同一版本号出在几个目标上时分得开）；仓库和目标同名（整仓一个目标时常见）只写版本。 */
export function releaseChip(record: Pick<ReleaseRecord, "repo" | "target" | "version" | "tag">): string {
  const version = record.version ?? record.tag ?? "";
  return record.repo === record.target ? version : `${record.target} ${version}`;
}
