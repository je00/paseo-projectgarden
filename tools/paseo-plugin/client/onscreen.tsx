// 画弹框的宿主挂在好几处，弹的时候要挑看得见的那个：窄窗网页端收起的侧栏、切走的标签页里开的弹框画不出来
// （底部抽屉会被 Paseo 当场收掉）。判法在 client/web.ts shownOnScreen。
import { useCallback, useRef } from "react";
import { Platform, View } from "react-native";
import { shownOnScreen } from "./web";

/** marker 是量位置用的空元素（不占版面），摆进宿主里；visible 量它现在看不看得见。 */
export function useOnScreen() {
  const ref = useRef<View>(null);
  const visible = useCallback(() => shownOnScreen(Platform.OS === "web", ref.current), []);
  return { marker: <View ref={ref} style={{ position: "absolute" }} />, visible };
}
