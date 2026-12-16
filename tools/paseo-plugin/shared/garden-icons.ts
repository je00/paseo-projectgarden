// 项目时间轴六段和「记想法」入口的园艺图标（需求「项目更名」定稿小样右列「B. 无背景纯图标」「轻柔双色填充」；
// 发布段的简笔五瓣花是需求「部署与发布两阶段」flower-icons 的 D 款）：
// 24×24 满幅、圆头描边 GARDEN_STROKE，闭合的形状再铺一层同色、透明度 GARDEN_FILL 的淡填充。
// SVG 文本只在这里拼（client/、index.client.tsx 不写小写尖括号，scripts/check 跨端审计）；颜色由调用方从主题色板传进来，
// 这里不写颜色字面量（docs/adr/0024）。画法：<Icon icon={{ svg }} />，Paseo 网页端、原生端都交给 react-native-svg 的 SvgXml。
// 11–16px 的小地方（侧栏行尾、会话行徽标、对话顶栏按钮）用光学精简版（compact）：描边加粗到 GARDEN_COMPACT_STROKE、淡填充
// GARDEN_COMPACT_FILL，去掉小尺寸下粘连的碎线；开发的双露滴改成纯空心（出错的红色下不像血滴），五瓣花的花心改成实心。同一处并排的指南针、扳手也在这里
// 自画（ROLE_TOOLS，Lucide 同款路径、描边 2.0），跟精简园艺图标粗细一致。
// 这里只许放纯数据和纯函数。

/** 种子（想法）、铲子培土（立项）、露滴润土（开发）、灵动嫩芽（部署）、简笔五瓣花（发布）、一树双花（落地；开不开部署、发布都同用）。 */
export const GARDEN_ICONS = ["seed", "tilling", "watering", "sprout", "blossom", "garden"] as const;
export type GardenIcon = (typeof GARDEN_ICONS)[number];

/** 描边宽（24 的画布上）。 */
export const GARDEN_STROKE = 1.9;
/** 淡填充的透明度。 */
export const GARDEN_FILL = 0.18;

/** 精简版描边宽（24 的画布上，11–16px 下约 1–1.4px）。 */
export const GARDEN_COMPACT_STROKE = 2.15;
/** 精简版淡填充的透明度。 */
export const GARDEN_COMPACT_FILL = 0.24;

/** 简笔五瓣花的花瓣（完整版、精简版同一条路径）。 */
const BLOSSOM_PETALS =
  "M9.9 9.2C7.4 1.8 16.6 1.8 14.1 9.2C20.3 4.5 23.1 13.2 15.3 13.1C21.7 17.6 14.3 23.0 12.0 15.5C9.7 23.0 2.3 17.6 8.7 13.1C0.9 13.2 3.7 4.5 9.9 9.2Z";

/** 精简版的路径（需求「侧栏进行中图标悬浮查看与跳转会话」D4 定稿）；种子、一树双花没有小图用处，沿用原稿路径。 */
function compactPaths(name: GardenIcon, fill: string, color: string): string | null {
  switch (name) {
    case "tilling":
      // 保留一道清晰的地面弧线，跟铲尖留出间距
      return (
        `<path d="M16.2 2.4l5.2 5.2"/>` +
        `<path d="M18.8 5.0l-6.4 6.4"/>` +
        `<path ${fill} d="M9.2 8.4l5.8 5.8c-3.2 3.2-6.6 4.4-10.0 4.1-.3-3.4.9-6.8 4.2-9.9Z"/>` +
        `<path d="M2.6 21.2c5.6-1.8 13.2-1.8 18.8 0"/>`
      );
    case "watering":
      // 两滴都是空心（不填色），保留底部土坡弧
      return (
        `<path d="M8.6 2.8C8.6 2.8 4.2 8.2 4.2 11.4a4.4 4.4 0 0 0 8.8 0C13.0 8.2 8.6 2.8 8.6 2.8Z"/>` +
        `<path d="M17.6 5.2C17.6 5.2 15.0 8.6 15.0 10.8a2.6 2.6 0 0 0 5.2 0c0-2.2-2.6-5.6-2.6-5.6Z"/>` +
        `<path d="M3.0 20.6c5.4-2.4 12.6-2.4 18.0 0"/>`
      );
    case "sprout":
      return (
        `<path d="M10.6 21.2c0-4.4.9-7.6 2.2-10.4"/>` +
        `<path ${fill} d="M11.2 15.2C10.5 10.6 7.2 7.8 3.0 8.0c.4 4.4 3.6 7.2 8.2 7.2Z"/>` +
        `<path ${fill} d="M12.2 11.8c0-4.8 3.4-8.0 8.6-7.8-.4 4.6-3.8 7.8-8.6 7.8Z"/>`
      );
    case "blossom":
      // 花心实心（小尺寸下空心圈糊成一团）
      return `<path ${fill} d="${BLOSSOM_PETALS}"/><circle stroke="none" fill="${color}" cx="12" cy="12" r="2.1"/>`;
    default:
      return null;
  }
}

/** 各图标的路径；fill 是带淡填充的形状上那段属性，其余线条不填。 */
function paths(name: GardenIcon, fill: string, color: string): string {
  switch (name) {
    case "seed":
      return (
        `<path ${fill} d="M20.2 3.8C13.0 3.0 5.2 7.0 3.8 14.0c-1.1 4.2 2.2 7.3 6.2 6.2 7.0-1.4 11.0-9.2 10.2-16.4Z"/>` +
        `<path fill="none" d="M9.0 15.8c3.0-1.0 5.4-3.4 6.6-6.4"/>`
      );
    case "tilling":
      return (
        `<path fill="none" d="M16.5 2.5l5 5"/>` +
        `<path fill="none" d="M19 5l-7 7"/>` +
        `<path ${fill} d="M9 9l6 6c-3.4 3.4-7 4.8-10.5 4.5C4.2 16 5.6 12.4 9 9Z"/>` +
        `<path fill="none" d="M2.5 21c3.8-1.4 8.6-1.4 12.4 0M15.2 21c2.2-1.1 4.4-1.1 6.3 0"/>`
      );
    case "watering":
      // 高低两滴水、落水点、土坡弧，不画水壶
      return (
        `<path ${fill} d="M9.0 2.5C9.0 2.5 4.6 8.1 4.6 11.5a4.4 4.4 0 0 0 8.8 0C13.4 8.1 9.0 2.5 9.0 2.5Z"/>` +
        `<path fill="none" d="M7.6 12.3c.2.9.8 1.6 1.6 1.8"/>` +
        `<path ${fill} d="M17.2 5.2C17.2 5.2 14.6 8.8 14.6 11.0a2.6 2.6 0 0 0 5.2 0c0-2.2-2.6-5.8-2.6-5.8Z"/>` +
        `<path fill="none" d="M15.4 15.8v1.2"/>` +
        `<path fill="none" d="M3.4 21.0c5.0-2.4 12.2-2.4 17.2 0"/>`
      );
    case "sprout":
      return (
        `<path fill="none" d="M10.2 20.4c0-4 1-7 2.6-9.8"/>` +
        `<path ${fill} d="M11.2 14.6C10.6 10.6 7.6 8.2 4.2 8.4c.4 3.8 3.2 6.2 7.0 6.2Z"/>` +
        `<path ${fill} d="M12.4 11.4c0-4.2 3.0-6.8 7.2-6.6-.4 4.0-3.4 6.6-7.2 6.6Z"/>`
      );
    case "blossom":
      // 五瓣花，空心花心
      return `<path ${fill} d="${BLOSSOM_PETALS}"/><circle fill="none" cx="12" cy="12" r="2.2"/>`;
    case "garden":
      // 居中偏左一棵树，右边五瓣花（花心实心，同色），左边小花苞，平地线
      return (
        `<path ${fill} d="M9.6 2.2C5.8 2.2 4.1 5.6 4.8 9.4c.7 3.0 2.7 3.9 4.8 3.7 2.1.2 4.1-.7 4.8-3.7C15.1 5.6 13.4 2.2 9.6 2.2Z"/>` +
        `<path fill="none" d="M9.6 21.4V9.0M9.6 12.0L7.6 10.3"/>` +
        `<path ${fill} d="M18.1 10.1C19.3 7.7 22.0 9.7 20.1 11.6C22.7 11.9 21.7 15.2 19.3 13.9C19.8 16.5 16.4 16.5 16.9 13.9C14.5 15.2 13.5 11.9 16.1 11.6C14.2 9.7 16.9 7.7 18.1 10.1Z"/>` +
        `<circle stroke="none" fill="${color}" cx="18.1" cy="12.2" r="0.95"/>` +
        `<path fill="none" d="M18.1 16.0v5.4"/>` +
        `<path ${fill} d="M2.4 14.8c0 2.3.9 3.6 2.1 3.6s2.1-1.3 2.1-3.6c-.8.4-1.4 1.0-2.1 1.4-.7-.4-1.3-1.0-2.1-1.4Z"/>` +
        `<path fill="none" d="M4.5 18.4v3.0"/>` +
        `<path fill="none" d="M2.2 21.4h19.6"/>`
      );
  }
}

function frame(color: string, stroke: number, inner: string): string {
  return (
    `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${stroke}" ` +
    `stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
  );
}

/**
 * 一个园艺图标的 SVG 文本：描边和淡填充都是 color（主题色板里的色；命令面板、徽标、顶栏这种由宿主定色的地方传 "currentColor"，
 * 跟着宿主给的颜色走）。compact 是 11–16px 用的精简版；项目时间轴（22px）、命令面板用原稿。
 */
export function gardenSvg(name: GardenIcon, color: string, { compact = false }: { compact?: boolean } = {}): string {
  if (compact) {
    const inner = compactPaths(name, `fill="${color}" fill-opacity="${GARDEN_COMPACT_FILL}"`, color);
    if (inner) return frame(color, GARDEN_COMPACT_STROKE, inner);
  }
  return frame(color, GARDEN_STROKE, paths(name, `fill="${color}" fill-opacity="${GARDEN_FILL}"`, color));
}

/** 跟精简园艺图标并排的两枚角色图标：指南针（项目统筹）、扳手（复盘与维护）。 */
export const ROLE_TOOLS = ["compass", "wrench"] as const;
export type RoleTool = (typeof ROLE_TOOLS)[number];

/** 角色图标的描边宽：Lucide 原样 1.5 画在 12px 上比精简园艺图标细一档，加到 2.0。 */
export const ROLE_TOOL_STROKE = 2;

/** 指南针、扳手的 SVG 文本（Lucide 同款路径），颜色同 gardenSvg。 */
export function roleToolSvg(name: RoleTool, color: string): string {
  const inner =
    name === "compass"
      ? `<circle cx="12" cy="12" r="10"/><path d="M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36Z"/>`
      : `<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>`;
  return frame(color, ROLE_TOOL_STROKE, inner);
}
