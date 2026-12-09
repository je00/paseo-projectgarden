// 桌面宽屏的居中宽弹窗壳：提问卡的单题详情和整轮（client/question-detail.tsx），需求、步骤附件的预览（client/attachment-preview.tsx）。
// RN 自带的 Modal（透明底、淡入）：点遮罩关；网页端按 Esc 走 onRequestClose（焦点在交互小样、PDF 的帧里时按键被帧吃掉，靠关闭按钮和遮罩）。
// 顶上留 48 让开桌面应用左上角的红绿灯（约 y 14–38）；卡片宽约占窗口 90%、不超过 maxWidth，高是窗口高 × heightRatio、不超出上下留白。
// fitHeight（提问卡）：那个高只是上限，卡片跟着内容高；里面的内容用 flexShrink 收进上限、自己滚。不给是定高（附件预览撑满）。
// 遮罩必须是能聚焦的 Pressable：桌面应用给带 tabindex 的元素标了不可拖拽，窗口顶上那条拖拽区（约 72 高）里的点击才进得了页面；
// 换成不能聚焦的 View，点那里就成了拖窗口（探路 12-07）。
// 只在常驻的宿主里画，别画进宿主弹层的内容里：RN 的 Modal 叠在宿主弹层里，网页端会一直重画、整页卡死；从弹层里开要先 close() 弹层。
// 颜色只取主题：卡片 surface0 底、border 细边（不用 surface1，那是插件卡片的底，client/card.tsx），遮罩是投影色加透明度。
import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { SHADOW, withAlpha } from "./theme";

/** 顶上留白：卡片顶边不高于这里。 */
export const DIALOG_TOP = 48;
const SIDE = 24;
const BOTTOM = 24;
const WIDTH_RATIO = 0.9;

export function WideDialog({
  theme,
  maxWidth,
  heightRatio,
  fitHeight = false,
  label,
  onClose,
  children,
}: {
  theme: PluginTheme;
  maxWidth: number;
  heightRatio: number;
  /** 高跟着内容、heightRatio 的高只当上限。 */
  fitHeight?: boolean;
  /** 遮罩的读屏名（「关闭」）。 */
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  const view = useWindowDimensions();
  const width = Math.min(maxWidth, Math.round(view.width * WIDTH_RATIO), view.width - 2 * SIDE);
  const height = Math.min(Math.round(view.height * heightRatio), view.height - DIALOG_TOP - BOTTOM);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingTop: DIALOG_TOP, paddingBottom: BOTTOM }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(SHADOW.color, 0.45) }]}
        />
        <View
          style={{
            width,
            ...(fitHeight ? { maxHeight: height } : { height }),
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 12,
            overflow: "hidden",
            boxShadow: SHADOW.lift,
          }}
        >
          {children}
        </View>
      </View>
    </Modal>
  );
}
