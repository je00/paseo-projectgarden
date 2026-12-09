// 「AI 拟定」小标记（GLOSSARY.md AI-drafted）：自动立项、自动澄清敲定的需求（Requirement.auto）在项目时间轴的需求行、需求栏栏头带它；
// 勾了自动派的会话（标签 pg.auto，live.ts SessionLook.auto）开着时，「立项中」「澄清中」会话子行和需求栏的规划会话行旁也带它。
// 样子照 client/tag.tsx 的小标记（11 号字、细边），灰色、不收缩，不抢状态字；桌面悬停出一句说明（useTip），手机上长按弹同一句。
// 短按照它所在那一行点（onPress 由那一行传进来），不吞掉整行的点击。不加按钮、不提醒去核对。
import { type GestureResponderEvent, Pressable } from "react-native";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useTip } from "./hover";
import { useI18n } from "./i18n";
import { Tag } from "./tag";

/** 画在哪：需求上说是 AI 拟定、你还没核对；会话旁说这次不用回话。 */
export type AiDraftedOn = "requirement" | "session";

export function AiDraftedTag({
  on,
  tipKey,
  color,
  onPress,
}: {
  on: AiDraftedOn;
  /** 悬浮说明认格子用的键，一处一个。 */
  tipKey: string;
  color: string;
  onPress?(event: GestureResponderEvent): void;
}) {
  const i18n = useI18n();
  const toast = useToast();
  const label = i18n.t("common.aiDrafted.label");
  const line = i18n.t(`common.aiDrafted.${on}`);
  const tip = useTip(tipKey, line);
  return (
    <Pressable
      ref={tip.ref}
      onHoverIn={tip.onHoverIn}
      onHoverOut={tip.onHoverOut}
      accessibilityLabel={`${label}${i18n.t("common.punct.colon")}${line}`}
      onPress={onPress}
      onLongPress={() => toast.show(line, { variant: "info" })}
      style={{ flexShrink: 0 }}
    >
      <Tag text={label} color={color} />
    </Pressable>
  );
}
