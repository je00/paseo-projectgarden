// 项目时间轴各段顶上按项目算的入口卡：「发布」段的待发布入口卡（client/project.tsx 时间轴照 release_list 画）。
// 第 1 期只浏览：卡上没有「发版」按钮、不派会话、不进橙色「待你处理」角标，点了开待发布清单（client/release-list-page.tsx）。
import { Pressable, Text, View } from "react-native";
import { useI18n } from "./i18n";
import { useBoardContext } from "./parts";
import { RELEASE, releaseEntry, releaseListIn } from "./release-list";
import { PROJECT_ROW } from "./style";

/**
 * 「发布」段顶上的待发布入口卡：待发布中绿淡底（mergedTint）、中绿竖条，「待发布：N 步」，第二行「目标：cli · web · 待发布清单 ›」；
 * 整张卡能点，开这个项目的待发布清单，选中时换深一档的底、竖条加粗。清单空不画。
 */
export function ReleaseHeadRow({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles, selection, go } = useBoardContext();
  const entry = releaseEntry(i18n, releaseListIn(data.project_details.find((p) => p.id === project)));
  if (!entry) return null;
  const on = selection.project === project && selection.req === RELEASE;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("overview.pair", { a: entry.head, b: entry.sub.join(" ") })}
      accessibilityState={{ selected: on }}
      style={[styles.tlRow, on ? styles.lineOn : { backgroundColor: styles.p.mergedTint }]}
      onPress={() => go({ project, req: RELEASE })}
    >
      <View style={[styles.tlOnBar, { backgroundColor: styles.p.releaseText }, on ? { width: 4 } : null]} />
      <View style={{ gap: 4 }}>
        <Text style={[styles.status, { color: styles.p.releaseText, fontWeight: "600", lineHeight: PROJECT_ROW.headLine }]}>{entry.head}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4 }}>
          {entry.sub.map((part) => (
            <Text key={part} style={[styles.muted, { flexShrink: 1, minWidth: 0 }, on ? { color: styles.mutedOn } : null]}>
              {part}
            </Text>
          ))}
        </View>
      </View>
    </Pressable>
  );
}
