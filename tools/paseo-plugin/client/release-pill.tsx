// 版本胶囊：「落地」段需求行（client/project.tsx）上那个「v0.2.0」，需求详情也能用。版本优先主目标（pg 已在 version 里选好），
// 没给照 releases 取（client/release-list.ts pillVersion）；桌面指针停上来列出全部发布目标和各自的版本（client/hover.tsx usePointerTip），触屏不弹。
// 配色走成功色系（ADR 0024：successTint 底、successBorder 边、successText 字），不写字面量。
import { Text, View } from "react-native";
import type { Release } from "../shared/board";
import { usePointerTip } from "./hover";
import { useI18n } from "./i18n";
import { useBoardContext } from "./parts";
import { pillTip, pillVersion } from "./release-list";

/** 版本胶囊：没有版本不画；tipKey 区分同一页上几个胶囊的悬停（没给按版本和目标拼）。 */
export function ReleasePill({ version, releases, tipKey }: { version: string | null; releases: Release[]; tipKey?: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const shown = pillVersion(version, releases);
  const tip = releases.length ? pillTip(i18n, releases) : null;
  const key = tipKey ?? `pill:${shown}:${releases.map((r) => `${r.repo}/${r.target}`).join(",")}`;
  const hover = usePointerTip(key, () => (tip ? { line: tip, color: styles.p.success } : null));
  if (!shown) return null;
  return (
    <View
      ref={hover.ref}
      collapsable={false}
      {...hover.events}
      accessible
      accessibilityLabel={tip ? i18n.t("project.release.pillA11y", { version: shown, targets: tip }) : shown}
      style={{
        flexShrink: 0,
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: styles.p.successBorder,
        backgroundColor: styles.p.successTint,
      }}
    >
      <Text numberOfLines={1} style={{ color: styles.p.successText, fontSize: 11, lineHeight: 15, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {shown}
      </Text>
    </View>
  );
}
