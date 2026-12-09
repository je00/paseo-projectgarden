// 项目小图标：跟 Paseo 会话栏同一个。图标由服务端照 Paseo 的规则读（server/icons.ts），这里是协议和画法（前后端、测试共用）。
// 口径照步「分栏近况、图标条与三段进度条」探路结论 1：首字色块的底色、首字、圆角，哪类图在哪个平台怎么画。
// 这里只许放纯数据和纯函数。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Paseo 首字色块的十种底色，按视图键的散列取；首字是白字（ICON_LETTER_COLOR）。插件配色只用主题色，这里是两处例外之一
 * （docs/adr/0024）：Paseo 还没把项目头像组件或色板开放给插件，只好照它侧栏的规则复刻一份，等 SDK 给了原生项目图标就删。
 */
export const ICON_COLORS = [
  "#7a6aa8", // violet
  "#3d7ea6", // sky
  "#388068", // emerald
  "#a4673a", // orange
  "#b05c80", // pink
  "#6a70b8", // indigo
  "#368080", // teal
  "#b06260", // red
  "#8f7838", // amber
  "#5179b0", // blue
] as const;

/** 首字色块上的首字颜色（跟 Paseo 侧栏一样是白字），跟 ICON_COLORS 一起等 SDK 给了原生项目图标后删。 */
export const ICON_LETTER_COLOR = "#ffffff";

/** 视图键的底色：t = 31t + 字符码（无符号 32 位），取 t % 10。 */
export function iconColor(key: string): string {
  let t = 0;
  for (const ch of key) t = (31 * t + ch.charCodeAt(0)) >>> 0;
  return ICON_COLORS[t % ICON_COLORS.length]!;
}

/** 首字：名字按「/」取最后一段的第一个字，转大写；空的画「?」。 */
export function iconLetter(name: string): string {
  const last = name.split("/").pop()?.trim() ?? "";
  const first = [...last][0];
  return first ? first.toUpperCase() : "?";
}

/** 视图键：项目键在这台主机的项目里唯一就用它，不然用「[主机 id, 项目 id]」。 */
export function viewKey(colorKey: string | null, hostId: string, projectId: string): string {
  return colorKey ?? JSON.stringify([hostId, projectId]);
}

/** 圆角：size 的四分之一，取整。 */
export function iconRadius(size: number): number {
  return Math.round(size * 0.25);
}

/** 首字字号：Paseo 侧栏 16 的图标用 10，同比例。 */
export function letterSize(size: number): number {
  return Math.round(size * 0.6);
}

export type IconDrawing = "image" | "svg" | "letter";

/**
 * 一张图怎么画：网页端一律图片；原生端 SVG 走 SDK 的 Icon（带 style 等过不了 findSvgIconProblem 的退色块），
 * ICO 容器退色块（原生解不了，Paseo 自己也这样），其余图片。没有图（mime 为 null）画色块。
 */
export function iconDrawing(mime: string | null, svgOk: boolean, platform: string): IconDrawing {
  if (!mime) return "letter";
  if (platform === "web") return "image";
  if (mime === "image/svg+xml") return svgOk ? "svg" : "letter";
  if (mime === "image/x-icon") return "letter";
  return "image";
}

/** 清单里的一项：一个已接入的项目的图标指纹和画法，不带字节。 */
export const iconEntrySchema = z.object({
  /** 已接入的项目的 id（看板数据里的项目 id）。 */
  project: z.string(),
  /** Paseo 给的图标指纹（projectIconRevision）；没对上 Paseo 项目是 null。 */
  revision: z.string().nullable(),
  /** 有能用的图时它的类型；null 画首字色块。 */
  mime: z.string().nullable(),
  /** SVG 原生端画不画得出（过了 findSvgIconProblem）。 */
  svgOk: z.boolean(),
  /** 取色用的项目键（在这台主机唯一时给），null 时用 [主机 id, projectId]。 */
  colorKey: z.string().nullable(),
  /** Paseo 的项目 id；没对上是 null，这时 colorKey 一定有。 */
  projectId: z.string().nullable(),
  /** 首字从哪个名字取。 */
  name: z.string(),
});
export type IconEntry = z.infer<typeof iconEntrySchema>;

export const iconListRpc = defineRpc({
  name: "icons.list",
  input: z.object({}),
  output: z.object({ icons: z.array(iconEntrySchema) }),
});

/** 一个项目的图：按「项目 + 指纹」取，指纹变了自然重取。svg 是解好的 SVG 文本（原生端画 SVG 用）。 */
export const iconBytesRpc = defineRpc({
  name: "icons.bytes",
  input: z.object({ project: z.string(), revision: z.string() }),
  output: z
    .object({ mime: z.string(), base64: z.string(), svg: z.string().nullable() })
    .nullable(),
});
