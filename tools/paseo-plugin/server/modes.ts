// 设置里存的权限模式（各家的默认和模型表每格的覆写）：存在 Paseo 给插件的设置文档里（shared/modes.ts 的 DISPATCH_MODES），
// index.server.ts 登记，起会话时读。服务端只读不写：写只有界面端 useSettings().save 一条路。
import type { PluginSettings } from "@getpaseo/plugin/server";
import { type DISPATCH_MODES, type ModeSettings, NO_MODES } from "../shared/modes";

let settings: PluginSettings<(typeof DISPATCH_MODES)["schema"]> | null = null;

export function provideModeSettings(handle: PluginSettings<(typeof DISPATCH_MODES)["schema"]>): void {
  settings = handle;
}

/** 读不了（存坏了）当都没设，照各家的 Auto 派，原因写进插件日志。 */
export async function savedModes(): Promise<ModeSettings> {
  if (!settings) return NO_MODES;
  const state = await settings.read();
  if (state.status === "ready") return state.values;
  console.error(`[dispatch] saved dispatch modes are unreadable (${state.error}); using Auto this time`);
  return NO_MODES;
}
