// 从侧栏进行中菜单跳到 Paseo 会话（探路 12-08）：侧栏条目、弹层的 props 都没有 navigation，只有插件屏幕有。
// 插件屏幕每次渲染把它的 navigation 交过来（client/screens.tsx screen()），离开那一页后照样能用；冷启动后没开过插件屏幕时开跳转屏接力：
// 跳转屏挂上就交出 navigation 并跳，地址和后退历史里不留它。宿主 0.19.3 的 paseo:// 什么都不做、分不出跳没跳，不用。
// 判断走哪条路在 client/runs-store.ts createJumper（离线测）。
import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { View } from "react-native";
import { createJumper, RELAY_GIVE_UP_MS, type RelayParams } from "./runs-store";

/** 跳转屏的 id：不进 SCREEN_IDS，开着它时侧栏「项目」行不高亮。 */
export const JUMP_SCREEN = "jump";

let openScreen: ((input: PluginOpenScreenInput) => void) | null = null;
/** 接力不成时开的那一页（项目页）。 */
let home: ((project: string) => PluginOpenScreenInput) | null = null;

const jumper = createJumper((params: RelayParams) => openScreen?.({ screenId: JUMP_SCREEN, params: { ...params } }));

/** 入口登记时给：怎么开屏幕、接力不成开哪页。 */
export function provideJump(open: (input: PluginOpenScreenInput) => void, fallback: (project: string) => PluginOpenScreenInput): void {
  openScreen = open;
  home = fallback;
}

/** 插件屏幕把宿主给的 navigation 交过来（宿主老版本没有时什么都不做）。 */
export function noteNavigation(navigation: PluginScreenProps["navigation"]): void {
  jumper.note(navigation);
}

/** 跳到这个会话：有导航直接跳，没有开跳转屏接力。 */
export function openSession(agentId: string, project: string): void {
  jumper.open(agentId, project);
}

/** 跳转屏：挂上就跳；没有导航、或过了 RELAY_GIVE_UP_MS 还挂着（跳不动），改开那个项目的页。 */
export function JumpScreen(props: PluginScreenProps) {
  noteNavigation(props.navigation);
  const { agent, project, at } = props.params;
  useEffect(() => {
    const fallback = () => {
      const to = project ? home?.(project) : null;
      if (to) openScreen?.(to);
    };
    if (!jumper.relayed({ agent, project, at }) && !props.navigation) {
      fallback();
      return;
    }
    const timer = setTimeout(fallback, RELAY_GIVE_UP_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, project, at]);
  return <View style={{ flex: 1 }} />;
}
