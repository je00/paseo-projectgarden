// 多行输入框跟着字长高、到上限在框里滚：想法框里字那一格（client/ideas.tsx IdeaBox，项目栏、种子按钮小框、命令面板共用；零边框、只算字高，另给算法）、
// 收件箱的答复框（client/inbox.tsx）、起会话确认框的「补充要求」框（client/dispatch.tsx）共用；想法原地改（IdeaEdit）零边框、不封顶，另给算法。
// 网页端每次字变了、框变宽变窄了自己量（client/web.ts contentHeight）；手机原生端 onContentSizeChange 报的就是字的高，照它。
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, Platform, type TextInput, type TextInputContentSizeChangeEvent } from "react-native";
import { type InputBounds, inputHeight, settleHeight } from "./inbox-store";
import { contentHeight } from "./web";

/** 量到之前先给多高，量到的字高（含上下内边距）怎么变成框高。 */
export interface BoxFit {
  initial: number;
  fit(content: number): number;
}

/**
 * 框多高，和要挂在 TextInput 上的两个回调。value 是框里此刻的字（受控的那份）。默认从下限起、加回边框夹在上下限之间（inputHeight），
 * own 另给。
 */
export function useBoxHeight(input: RefObject<TextInput | null>, value: string, bounds: InputBounds, own?: BoxFit) {
  const [height, setHeight] = useState(own?.initial ?? bounds.min);
  const width = useRef(0);
  const web = Platform.OS === "web";
  const toHeight = (content: number) => (own ? own.fit(content) : inputHeight(content, bounds));
  const fit = () => {
    const content = web ? contentHeight(input.current) : null;
    if (content !== null) setHeight(toHeight(content));
  };
  // 画上去、还没显示前量：高变了马上重画，看不到一跳。上下限换了也重量。手机原生端量不了：清空了回一行高、照新上下限夹一下
  // （inbox-store.ts settleHeight），其余等 onContentSizeChange
  useLayoutEffect(() => {
    if (web) return fit();
    setHeight((now) => settleHeight(now, value, bounds, toHeight(0)));
  }, [value, bounds.min, bounds.max]);
  return {
    height,
    /** 框宽变了（拖窗口、换宽窄屏、从藏着到露出来）字折的行数跟着变，重量。 */
    onLayout: (event: LayoutChangeEvent) => {
      const now = event.nativeEvent.layout.width;
      if (now === width.current) return;
      width.current = now;
      fit();
    },
    onContentSizeChange: web
      ? undefined
      : (event: TextInputContentSizeChangeEvent) => setHeight(toHeight(event.nativeEvent.contentSize.height)),
  };
}
