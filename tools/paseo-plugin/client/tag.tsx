// 行上的小标记：「改过」「兜底」「有误」「仅本次」「跟着默认」。设置里的「模型表」和起会话的确认框共用。
// 照 Paseo 的克制风格画成「淡底 + 细边 + 语义色字」：color 是字色，调用方给对比度够的字色（p.accentText、p.dangerText、灰字）。
import { Text, View } from "react-native";
import { withAlpha } from "./theme";

export function Tag({ text, color }: { text: string; color: string }) {
  return (
    <View
      style={{
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: withAlpha(color, 0.4),
        backgroundColor: withAlpha(color, 0.1),
      }}
    >
      <Text style={{ color, fontSize: 11, fontWeight: "600" }}>{text}</Text>
    </View>
  );
}
