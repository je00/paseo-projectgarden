// 待发布清单那一栏（需求栏的位置，req 是 release-list.ts RELEASE）：栏头「待发布清单」、几步、受影响的发布目标；
// 正文照待部署清单（client/requirement.tsx DeployList）一条需求一组（零碎修补排最后），组头「需求页 ›」去那条需求，
// 一步一行（步名、下面碰到的发布目标），点了开那一步。栏头右边是「发布」（client/release-button.tsx），跟入口卡上的同一个动作。
import { Pressable, Text, View } from "react-native";
import { Card } from "./card";
import { useI18n } from "./i18n";
import { ColumnHead, OnBar, Pane, useBoardContext } from "./parts";
import { ReleaseButton } from "./release-button";
import { multiRepoList, RELEASE, releaseListIn, releaseTargets, stepTargets } from "./release-list";
import { paneHolds } from "./sections";
import { FIXES } from "./words";

/** 待发布中绿的小圆点（组头、步行前）。 */
function ReleaseDot() {
  const { styles } = useBoardContext();
  return <View style={[styles.dot, { backgroundColor: styles.p.releaseText }]} />;
}

/** 待发布清单一整栏：栏头加分组列表；清单空写一句。 */
export function ReleaseListPane({ project, scrollId }: { project: string; scrollId: string }) {
  const i18n = useI18n();
  const { data, styles, selection, go, compact } = useBoardContext();
  const list = releaseListIn(data.project_details.find((p) => p.id === project));
  const targets = releaseTargets(list);
  const multiRepo = multiRepoList(list);
  const sep = i18n.t("project.release.sep");
  const sub = [
    i18n.t("common.count.steps", { count: list.total }),
    targets.length ? i18n.t("project.release.targets", { names: targets.join(sep) }) : null,
  ]
    .filter(Boolean)
    .join(sep);
  const status = i18n.t("project.release.row");
  const head = (
    <ColumnHead
      eyebrow={i18n.t("project.release.eyebrow")}
      title={compact ? null : i18n.t("project.release.list")}
      right={list.total ? <ReleaseButton project={project} /> : undefined}
      sub={list.total ? <Text style={compact ? styles.muted : styles.small}>{sub}</Text> : undefined}
    />
  );
  return (
    <Pane head={head} scrollId={scrollId}>
      {!list.total ? (
        <Text style={styles.hint}>{i18n.t("project.release.empty")}</Text>
      ) : (
        <View style={styles.groups}>
          {list.groups.map((group) => {
            const title = group.title ?? i18n.t("common.noun.fixes");
            return (
              <View key={group.req} style={styles.groupBlock}>
                <View style={styles.groupHead}>
                  <ReleaseDot />
                  <Text style={[styles.groupTitle, { flexShrink: 1 }]} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={styles.groupCount}>{group.steps.length}</Text>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={i18n.t("requirement.goTo.group", { name: title })}
                    style={{ marginLeft: "auto" }}
                    hitSlop={6}
                    onPress={() => go({ project, req: group.req })}
                  >
                    <Text style={styles.link}>{i18n.t(group.req === FIXES ? "project.release.toFixes" : "project.release.toReq")}</Text>
                  </Pressable>
                </View>
                <Card styles={styles} divided>
                  {group.steps.map((step) => {
                    const on = paneHolds(selection, project, step.step);
                    const where = stepTargets(i18n, step.targets, multiRepo);
                    return (
                      <Pressable
                        key={step.step}
                        accessibilityRole="button"
                        accessibilityLabel={[step.name, status, where].filter(Boolean).join(sep)}
                        accessibilityState={{ selected: on }}
                        style={[styles.cardRow, styles.lineMain, on ? styles.lineOn : null]}
                        onPress={() => go({ project, req: RELEASE, step: step.step })}
                      >
                        <OnBar on={on} />
                        <ReleaseDot />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text style={styles.name}>{step.name}</Text>
                          {where ? <Text style={[styles.small, on ? { color: styles.mutedOn } : null]}>{where}</Text> : null}
                        </View>
                        <Text style={[styles.status, { color: styles.p.releaseText, flexShrink: 0 }]}>{`${status} ›`}</Text>
                      </Pressable>
                    );
                  })}
                </Card>
              </View>
            );
          })}
        </View>
      )}
    </Pane>
  );
}
