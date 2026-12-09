// 插件里唯一一套卡片：浅一档的底、细边、圆角（底座在 client/style.ts 的 cardShell）。看板各栏和弹窗的卡片都用这里，
// 不在各分栏另写一套底色、边框、圆角；设置页用 Paseo 自带的 SettingsCard，不归这里。tests/card-infra 守着这条。
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { type StyleProp, Text, View, type ViewProps, type ViewStyle } from "react-native";
import type { Styles } from "./style";

export type CardTone = "neutral" | "warn" | "merged";

export type CardLook = {
  /** 边的颜色：默认中性灰；警告色给要你做的事，浅成功色给要上线的。 */
  tone?: CardTone;
  /** 透明底只留细边，压低分量（「其他」那组）。 */
  quiet?: boolean;
  /** 内容卡片：四周留白 12，上下几样之间留 8。 */
  padded?: boolean;
};

/** 卡片的样式：Pressable 这类不能套 Card 的（折叠栏、图标条的按钮）直接拿它当 style 的头一样。 */
export function cardStyle(styles: Styles, { tone = "neutral", quiet, padded }: CardLook = {}): StyleProp<ViewStyle> {
  return [
    styles.card,
    quiet ? styles.cardQuiet : null,
    tone === "warn" ? styles.cardWarn : tone === "merged" ? styles.cardMerged : null,
    padded ? styles.cardPadded : null,
  ];
}

/**
 * 一张卡片。divided：列表或分段，不留白，空的子项不画，相邻两项之间一道细线（要几样连在一起不隔线，包成一个 Fragment）；
 * padded：内容卡片，四周留白。其他无障碍属性照传给外面那层 View。
 */
export function Card({
  styles,
  tone,
  quiet,
  padded,
  divided,
  style,
  children,
  ...rest
}: CardLook & {
  styles: Styles;
  divided?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
} & Omit<ViewProps, "style" | "children">) {
  return (
    <View {...rest} style={[cardStyle(styles, { tone, quiet, padded }), style]}>
      {divided
        ? Children.toArray(children).map((child, index) => (
            // 按子项自己的 key 套：按位置套的话，顶上插进一行（刚记的想法）、少一行时后面每行都换了位置，整行重挂，
            // 行里的状态（正在原地改）跟着丢
            <Fragment key={isValidElement(child) && child.key !== null ? child.key : index}>
              {index ? <View style={styles.rule} /> : null}
              {child}
            </Fragment>
          ))
        : children}
    </View>
  );
}

/**
 * 卡片里顶上的标题行：标题只占一行不收缩，后面跟计数、状态标记（children），right 靠右；
 * 一行放不下的整样换到下一行，哪样都不压断。标题和下面的内容靠卡片的留白隔开，不画线。
 */
export function CardHead({
  styles,
  title,
  right,
  children,
}: {
  styles: Styles;
  title: string;
  right?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View style={styles.cardHeadRow}>
      <Text numberOfLines={1} style={[styles.blockTitle, { flexShrink: 0 }]}>
        {title}
      </Text>
      {children}
      {right ? <View style={{ marginLeft: "auto", flexShrink: 0 }}>{right}</View> : null}
    </View>
  );
}
