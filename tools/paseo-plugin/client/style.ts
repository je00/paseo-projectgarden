// 样式表：颜色全从 client/theme.ts 取（Paseo 的 11 个主题色和由它派生的语义色板），这里不写颜色字面量（docs/adr/0024）。
// 风格照 Paseo 原生的克制：中性面色为主，主题主色只给主操作和活跃状态，状态提示用「淡底 + 细边 + 状态色字」，
// 只有小数字角标和要点第二下的危险按钮用状态色实底（字色按底色明暗挑）。
import type { PluginTheme } from "@getpaseo/plugin";
import type { TrackCell } from "./detail";
import type { GardenIcon } from "../shared/garden-icons";
import type { RailSpin, StageDot, TimelineStage } from "./sections";
import { contrast, derivePalette, isDark, type Palette, SHADOW, withAlpha } from "./theme";

export type { Palette } from "./theme";

/** 三格图标两档：sm 步骤列表用（比旁边 12 号字矮），md 步骤详情和模型表用。总宽 = 3 柱宽 + 2 柱距。 */
export const LEVEL_SIZE = {
  sm: { bar: 2.5, gap: 1.5, heights: [4.5, 7, 9.5], radius: 0.75 },
  md: { bar: 3, gap: 2, heights: [5, 8, 11], radius: 0.85 },
} as const;

export type LevelSize = keyof typeof LEVEL_SIZE;

/**
 * 项目栏一行的尺寸：screens.tsx 定栏宽、project.tsx 排需求行、样式表的留白都取这里，tests/project-layout 照它算最窄栏排不排得下。
 * 栏多宽都排两行：第一行名字加顶在右上的按钮，第二行左边条和数（或一句说明）、右边状态字；开着步骤详情时栏最窄 minW。
 */
export const PROJECT_ROW = {
  minW: 270,
  /** 栏右边的分隔线、卡片外的留白、卡片的边、行内左右留白。 */
  columnBorder: 1,
  groupsPad: 12,
  cardBorder: 1,
  rowPad: 12,
  /** 名字和按钮之间；第二行条、数、状态字之间。 */
  lineGap: 10,
  metaGap: 8,
  /** 第二行的条固定宽，数紧跟在条后面左齐。 */
  barW: 52,
  /** 按钮的高（字 18 行高加上下留白），名字补顶部留白跟它中线齐平：14 号名字行高 20 补 4，13 号状态标题行高 18 补 5。 */
  buttonH: 28,
  nameLine: 20,
  namePad: 4,
  headLine: 18,
  headPad: 5,
} as const;

/**
 * 桌面左栏（client/overview.tsx）：展开宽 openW、收成小图标条的宽 shutW；展开时卡片外留白 pad、一行左右留白 rowPad。
 * 一个项目一行：小图标 icon、间距 gap；tests/project-layout 照它算 196 宽里进度条、数、活跃底行排不排得下。
 */
export const RAIL = { openW: 196, shutW: 52, pad: 8, rowPad: 10, icon: 17, gap: 7 } as const;

/**
 * 两种小图标条的一个图标（client/overview.tsx RailIcon）：按钮见方 box、圆角 radius、项目图标 icon；右上待你处理角标高 badge、
 * 字号 badgeFont、往外探 badgeAt；右下运行点直径 dot、往外探 dotAt。side 是左侧竖排的，top 是顶栏横排的（紧凑一号）。
 */
export const STRIP_ICON = {
  side: { box: 40, radius: 10, icon: 30, badge: 17, badgeFont: 10, badgeAt: -3, dot: 12, dotAt: 0 },
  top: { box: 34, radius: 9, icon: 24, badge: 16, badgeFont: 9.5, badgeAt: -4, dot: 10, dotAt: -1 },
} as const;

/**
 * 顶栏搜索（client/search.tsx）：框和放大镜按钮高 box；左侧两态常显的框宽 wide、顶栏图标态展开的框理想宽 narrow、
 * 窄屏收缩底线 narrowMin、与右侧图标排按 narrowGrow:1 分空（宽屏夹在 narrow，窄屏不挤掉图标排和「+」）；
 * 结果浮层最宽 popW、最高 popH、圆角 popRadius，离框 gap、离根节点边 edge。
 */
export const SEARCH = { box: 30, wide: 360, narrow: 260, narrowMin: 120, narrowGrow: 2, popW: 500, popH: 490, popRadius: 10, gap: 6, edge: 10 } as const;

/** 左栏展开时一行能用的宽：栏宽去掉栏右边的分隔线、卡片外留白、卡片的边、行内留白。 */
export function railInnerW(): number {
  return RAIL.openW - PROJECT_ROW.columnBorder - 2 * (RAIL.pad + PROJECT_ROW.cardBorder + RAIL.rowPad);
}

/**
 * 栏头（三栏共用 styles.colHead，桌面、手机一样）：左右留白 pad，跟项目栏、需求栏正文卡片的外缘（PROJECT_ROW.groupsPad）齐平。
 * 项目栏标题行（桌面）：图标、项目名、记想法的种子按钮、「规划」按钮，间距 gap；按钮照 miniButton（左右留白 buttonPad、边 buttonBorder），
 * 运行态多一个圆点 dot 和点字间距 dotGap；种子按钮只带图标、宽 bulb，跟「规划」隔 bulbGap（手机上手指按得开，种子按钮的点按范围不往右伸进这道空隙）。
 * 手机栏头没有种子按钮（在右下角悬浮，IDEA_FAB）。tests/project-layout 照它算 270 最窄栏里项目名还剩多宽。
 */
export const PROJECT_HEAD = { pad: 12, icon: 20, gap: 7, buttonPad: 8, buttonBorder: 1, dot: 7, dotGap: 5, bulb: 22, bulbGap: 6 } as const;

/** 记想法的框（client/ideas.tsx IdeaBox）里的「记下」：高 h、左右留白 pad。 */
export const IDEA_SAVE = { h: 26, pad: 11 } as const;

/**
 * 记想法的框外面那层（styles.ideaShell）：边宽 border；「记下」在右端时一行排（左留白 padL、右留白 padR、上下留白 padV、字跟按钮隔 gap，
 * 一行高时整框 38 高、按钮上下居中）；挪到框底时竖着排（上留白 belowTop、下留白 belowBottom、左右 padL、字跟底栏隔 belowGap）。
 * 字那一格只有字：1 到 5 行纯字高（ideas-store.ts IDEA_TEXT_BOX），多了在格里滚，上面隔着留白、下面隔着底栏，碰不到边也碰不到按钮。
 */
export const IDEA_SHELL = { border: 1, padL: 10, padR: 6, padV: 5, gap: 8, belowTop: 8, belowBottom: 6, belowGap: 6 } as const;

/**
 * 手机项目页（三个标签页）右下角记想法的悬浮种子按钮（client/ideas.tsx ProjectIdeaFab）：主题主色实心正圆、边长 size，种子图标 icon，
 * 离右边 right、底边 bottom；外面一圈宽 halo 的主题色柔光环（外层 View，跟着往外让 halo）。
 * 三页滚到底多留 room（齐柔光环顶缘：bottom + size + halo），末行、「取消接入」露在按钮上面。
 */
export const IDEA_FAB = { size: 52, icon: 22, halo: 4, right: 16, bottom: 24, room: 80 } as const;

/** 多行输入框（styles.inboxInput：答复框、补充要求框）的边宽 border、左右留白 padH、上下留白 padV。 */
export const INPUT_BOX = { border: 1, padH: 10, padV: 8 } as const;

/** 栏头种子按钮弹的记想法小框（client/ideas.tsx IdeaPopLayer）最宽多少，项目栏窄就收窄（client/bubble.ts placeIdeaPop）。 */
export const IDEA_POP_W = 360;

/** 侧栏种子按钮弹的「想法」面板（client/sidebar-ideas.tsx）宽屏气泡的宽：容得下列表顶上的按钮和长想法。 */
export const IDEA_PANEL_W = 384;

/**
 * 栏头分段标签（client/parts.tsx Tabs）：外框内衬 inset、格间 gap、格里左右留白 pad；英文格按字宽分时留白收到 fitPad，
 * 270 宽的项目栏里「Requirements N」「Graph」「Data」才放得下（tests/project-layout）。
 */
export const TABS = { inset: 3, gap: 2, pad: 8, fitPad: 5 } as const;

/** 步骤栏「进展」的左侧时间线（client/stages.tsx StageSection）：轨道宽 w，轨道到右边段身的间距宽屏 gap、窄屏 gapCompact。 */
export const STAGE_RAIL = { w: 18, gap: 10, gapCompact: 8 } as const;

/**
 * 两条时间轴（项目栏「需求」页、步骤栏「进展」）共用的节点框高 box，全是偶数整数像素（client/stages.tsx Rail）；步骤栏「进展」的
 * 圆点 dot（静止的和转圈中间的一样大），光晕和转圈外环 halo，外环边宽 ring（跟圆点四边都隔 3）。
 */
export const RAIL_NODE = { box: 12, dot: 8, halo: 16, ring: 1 } as const;

/**
 * 项目栏时间轴的园艺图标节点（shared/garden-icons.ts，没有圆底托）：静息 rest 见方的图标；在跑时 ring 见方的转圈外环（边宽 ringW）
 * 包住 inner 见方的图标。底下都垫一块同大的页面底色圆盖住竖轨，线不穿过图标。
 */
export const GARDEN_NODE = { rest: 22, ring: 28, inner: 19, ringW: 1.7 } as const;

/** 轨道宽 railW 的节点框里一个 size 见方的东西（光晕、转圈、园艺图标）：跟节点框同心，偶数轨宽、偶数尺寸摆出来都是整数坐标。 */
export function nodeSpot(railW: number, size: number) {
  return { position: "absolute" as const, width: size, height: size, left: (railW - size) / 2, top: (RAIL_NODE.box - size) / 2 };
}

/**
 * 项目栏「需求」页的紧凑时间轴（client/project.tsx TimelineSection，用 RailSection 的 tight 那套样式）：正文外层左右 padH、上下 padV、
 * 提示条和时间轴之间 gap；轨道宽 railW（放得下在跑时 28 的转圈外环，GARDEN_NODE.ring），左边 railBleed 伸进正文外层留白
 * （节点中心还在离栏内边 padH + 8 = 20 处，跟 16 宽的轨道时一样），轨道到卡片 railGap；270 最窄栏里一行的第二行要放得下，
 * 所以轨卡间距只留 2，外环跟段名隔开靠段头的左留白 headPadL（卡片在段头下面，跟外环上下错开）。
 * 段头最矮 headMinH、上下留白 headPadY（放得下 24 高的「选择」「归类立项」和 28 的外环）；节点中心对齐段头中线：上截 railTop + 节点框一半 6 = headMinH / 2。
 * 节点照 GARDEN_NODE；段身上下 bodyPadTop、bodyPadBottom，段末 contentPadBottom（末段 0）。
 * 卡片里一行左右留白 rowPad、选中竖条离行左边 onBarLeft（需求行、想法行一样；行内上下留白照旧）。
 */
export const PROJECT_TIMELINE = {
  padH: 12,
  padV: 8,
  gap: 10,
  railW: 28,
  railBleed: 6,
  railGap: 2,
  headMinH: 32,
  headPadY: 2,
  headPadL: 4,
  railTop: 10,
  bodyPadTop: 2,
  bodyPadBottom: 8,
  contentPadBottom: 2,
  rowPad: 10,
  onBarLeft: 3,
} as const;

/**
 * 想法选择模式一行（client/ideas.tsx IdeaRow）：字跟平时一样排，勾选框、把手都不占字的宽。勾选框 check 见方，画在卡片外左边的
 * 轨道列上、中线对着字的第一行；把手看得见的 ≡ 在行右边的留白（PROJECT_ROW.rowPad）里，按得到的范围宽 hitW、
 * 高 hitH，往左盖住字末尾一小段（看不见）。行上下留白 rowPadV、字那块上下留白 textPadV、字行高 line。
 */
export const IDEA_PICK = { check: 16, hitW: 32, hitH: 39, rowPadV: 7, textPadV: 2, line: 21 } as const;

/**
 * 想法原地改的框（styles.ideaEditBox）：边宽 border、上下内边距 padV、左右内边距 padH；字跟下面操作行隔 actsGap（点开时、修改中一样），
 * 框往四周的留白外扩、底边落进这道空隙，进出修改字和操作行都不挪（tests/project-layout）。
 */
export const IDEA_EDIT = { border: 1, padV: 3, padH: 6, actsGap: 7 } as const;

/**
 * 选择模式一行按得到的那块从卡片边以内往左伸多宽：伸到勾选框左边（勾选框中线对上轨道中线），勾选框落在这一行自己的框里。
 * 画在框外的原生端点不到（12-05 iPhone 上点勾选框勾不上：iOS 不把伸出父视图的点按交给它），所以想法列表、拖动的那层、
 * 按得到的那块都从勾选框左边起，卡片和行底另画一层，字照旧从卡片边以内排（styles.ideaList、ideaReach）。
 */
export function ideaReach(): number {
  const t = PROJECT_TIMELINE;
  return t.railW + t.railGap + PROJECT_ROW.cardBorder - (t.railW / 2 - IDEA_PICK.check / 2);
}

/** 框宽 boxW（外层含边）时，「记下」在右端那种排法下字一行能用多宽：去掉两边的边、左右留白、字跟按钮的间距和按钮宽 saveW（styles.ideaShellRow）。 */
export function ideaTextRoom(boxW: number, saveW: number): number {
  const s = IDEA_SHELL;
  return boxW - 2 * s.border - s.padL - s.padR - s.gap - saveW;
}

/** 「规划」按钮多宽：字宽加左右留白和边，运行态再加圆点。 */
export function planButtonW(textW: number, busy: boolean): number {
  const h = PROJECT_HEAD;
  return textW + 2 * (h.buttonPad + h.buttonBorder) + (busy ? h.dot + h.dotGap : 0);
}

/** 栏宽 columnW、标题行右边占 rightW 时项目名还剩多宽（桌面栏头）。 */
export function headNameW(columnW: number, rightW: number): number {
  const h = PROJECT_HEAD;
  return columnW - PROJECT_ROW.columnBorder - 2 * h.pad - h.icon - 2 * h.gap - rightW;
}

/** 卡片外那层（styles.groups）宽 outerW 时卡片里能用的宽：去掉外边距、卡片的边、卡片里左右留白（列表行、内容卡片一样宽）。 */
export function cardInnerW(outerW: number): number {
  const r = PROJECT_ROW;
  return outerW - 2 * (r.groupsPad + r.cardBorder + r.rowPad);
}

/** 栏宽 columnW 时没有轨道的内容卡片（「项目数据」）里一行能用的宽。 */
export function rowInnerW(columnW: number): number {
  return cardInnerW(columnW - PROJECT_ROW.columnBorder);
}

/** 栏宽 columnW 时项目栏时间轴轨道右边（段头、卡片外缘）有多宽：去掉栏边、正文外层留白、轨道没伸进留白的那段和轨卡间距。 */
export function timelineContentW(columnW: number): number {
  const t = PROJECT_TIMELINE;
  return columnW - PROJECT_ROW.columnBorder - 2 * t.padH - (t.railW - t.railBleed) - t.railGap;
}

/** 栏宽 columnW 时项目栏时间轴卡片里一行能用的宽：轨道右边再去掉卡片的边、行内留白。 */
export function timelineRowW(columnW: number): number {
  return timelineContentW(columnW) - 2 * (PROJECT_ROW.cardBorder + PROJECT_TIMELINE.rowPad);
}

/** 栏宽 columnW 时项目栏「需求」页顶上那排胶囊一行能用的宽（左右留白跟时间轴正文一样）。 */
export function otherBarW(columnW: number): number {
  return columnW - PROJECT_ROW.columnBorder - 2 * PROJECT_TIMELINE.padH;
}

/** 三根柱各涂什么：亮的按难度（简单、中等两档中性灰，困难主字色），没亮的空柱色。n 是亮几格。 */
export function levelBars(n: number, p: Palette): string[] {
  const lit = n >= 3 ? p.levelHard : n === 2 ? p.levelMid : p.levelEasy;
  return [1, 2, 3].map((i) => (i <= n ? lit : p.levelDim));
}

/**
 * 选中行（surface2 底）上的次要字：主题的灰字在上面不到 4.5 就换深一档的灰（mutedStrong），仍比步名轻；
 * 它也不到 4.5 才用主字色。
 */
export function mutedOn(c: Pick<PluginTheme["colors"], "foreground" | "foregroundMuted" | "surface0" | "surface2">, p: Palette): string {
  const enough = (color: string) => (contrast(color, c.surface2, c.surface0) ?? 21) >= 4.5;
  if (enough(c.foregroundMuted)) return c.foregroundMuted;
  return enough(p.mutedStrong) ? p.mutedStrong : c.foreground;
}

/**
 * 时间线节点和段名的颜色：走过的实心成功色点、段名正文色；当前的主题主色点淡光晕、主色字；领不了的灰点淡灰光晕、深灰字；
 * 停在已合并的浅一档成功色点淡光晕、成功色字；走完了的满成功色点淡光晕、成功色字；没到的空心淡灰圈、灰字。
 */
export function stageLook(
  kind: TrackCell,
  p: Palette,
  c: { foreground: string; foregroundMuted: string },
): { dot: string; halo: string | null; name: string; weight: "500" | "600" | "700" } {
  switch (kind) {
    case "passed":
      return { dot: p.success, halo: null, name: c.foreground, weight: "600" };
    case "ahead":
      return { dot: "transparent", halo: null, name: c.foregroundMuted, weight: "500" };
    case "done":
      return { dot: p.success, halo: p.successHalo, name: p.successText, weight: "700" };
    case "blocked":
      return { dot: p.blockedLine, halo: p.blockedTint, name: p.blockedText, weight: "700" };
    case "merged":
      return { dot: p.mergedText, halo: p.mergedHalo, name: p.mergedText, weight: "700" };
    default:
      return { dot: p.accent, halo: p.accentHalo, name: p.accentText, weight: "700" };
  }
}

/**
 * 步骤栏「进展」竖轨上的节点：实心点（halo 给了外面叠一圈半透明光晕），hollow 是空心淡灰圈；
 * spin 给了画转圈（会话工作中）：中间的圆点跟静止的同色等大，外环跟光晕等大同心。尺寸都照 style.ts RAIL_NODE。
 */
export interface RailNode {
  dot: string;
  halo: string | null;
  hollow?: boolean;
  spin?: RailSpin;
}

/** 项目栏时间轴竖轨上的节点：园艺图标 garden 涂 color，spin 给了亮出转圈外环（尺寸照 GARDEN_NODE）。 */
export interface GardenNode {
  garden: GardenIcon;
  color: string;
  spin: RailSpin;
}

/** 时间轴各段画哪个园艺图标：想法种子、立项铲子培土、开发露滴润土、部署嫩芽、发布简笔五瓣花、落地一树双花（开不开部署、发布都是）。 */
export function stageGarden(stage: TimelineStage): GardenIcon {
  if (stage === "ideas") return "seed";
  if (stage === "promote") return "tilling";
  if (stage === "develop") return "watering";
  if (stage === "deploy") return "sprout";
  if (stage === "release") return "blossom";
  return "garden";
}

/**
 * 段头画成竖轨上的什么节点（园艺图标照 stageGarden）：空段柔化灰（stageMuted，比 dotMuted 淡一档），「想法」段有想法主题主色，等你的警告橙，开发中主题主色，
 * 青点按段取三阶绿：部署段待部署浅绿（deployText）、发布段待发布中绿（releaseText），都对页面 ≥ 4.5；落地满成功绿。
 * spin 给了亮出转圈外环（sections.ts stageSpin）：蓝转时图标也换运行蓝，橙图转时留橙、外环运行蓝。
 */
export function stageNode(stage: TimelineStage, dot: StageDot, spin: RailSpin, p: Palette): GardenNode {
  const garden = stageGarden(stage);
  if (dot === "hollow") return { garden, color: p.stageMuted, spin: null };
  if (stage === "ideas") return { garden, color: p.accent, spin: null };
  if (dot === "orange") return { garden, color: p.warning, spin };
  if (dot === "blue") return { garden, color: spin ? p.info : p.accent, spin };
  if (dot === "teal") return { garden, color: stage === "release" ? p.releaseText : p.deployText, spin };
  return { garden, color: p.success, spin: null };
}

/**
 * 需求栏栏头进度条筛着某一段时的配色：吸顶提示条左边竖条和圆点（accent，跟条上那段同色）、淡底（tint）、字（text）；
 * 条上筛着那段外圈的描边（ring）跟字同色，在页面上也 ≥ 4.5。只开一个阶段的三段条用 merged；部署、发布都开的四段条用
 * deploy（待部署浅绿）、release（待发布中绿），已落地用 done。
 */
export function filterTone(
  p: Palette,
  kind: "done" | "merged" | "deploy" | "release" | "rest",
): { accent: string; tint: string; text: string; ring: string } {
  if (kind === "done") return { accent: p.success, tint: p.successTint, text: p.successText, ring: p.successText };
  if (kind === "merged") return { accent: p.mergedText, tint: p.mergedTint, text: p.mergedText, ring: p.mergedText };
  if (kind === "deploy") return { accent: p.deployText, tint: p.deployTint, text: p.deployText, ring: p.deployText };
  if (kind === "release") return { accent: p.releaseText, tint: p.mergedTint, text: p.releaseText, ring: p.releaseText };
  return { accent: p.accent, tint: p.accentTint, text: p.accentText, ring: p.accentText };
}

export function isDarkTheme(theme: PluginTheme): boolean {
  return isDark(theme.colors.surface0);
}

/** 这套主题的语义色板（client/theme.ts derivePalette）。 */
export function palette(theme: PluginTheme): Palette {
  return derivePalette(theme.colors);
}

export function makeStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  const p = palette(theme);
  // 顶条、正文等的留白（栏头另照 PROJECT_HEAD.pad）
  const pad = compact ? 14 : 16;
  const H = PROJECT_HEAD;
  const T = PROJECT_TIMELINE;
  const N = RAIL_NODE;
  // 卡片的底座，全插件只这一份：浅一档的底、细边、圆角。卡片（client/card.tsx）和悬浮的气泡都从它出
  const cardShell = {
    backgroundColor: c.surface1,
    borderWidth: PROJECT_ROW.cardBorder,
    borderColor: c.border,
    borderRadius: 8,
  };
  // 卡片里贴着上下边的行垫底色时的圆角（卡片的圆角减去边）
  const innerRadius = cardShell.borderRadius - PROJECT_ROW.cardBorder;
  return {
    p,
    pad,
    root: { flex: 1, backgroundColor: c.surface0 },
    fill: { flex: 1 },
    row: { flexDirection: "row" as const, alignItems: "center" as const },
    // 顶上一条：待你处理 N 件、路径
    top: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      flexWrap: "wrap" as const,
      gap: 12,
      paddingHorizontal: pad,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    topText: { color: c.foreground, fontSize: 14 },
    // 能点的字：主色之外加下划线（灰阶主题主色近白，跟正文分不开）；不能点的字别用它
    link: { color: p.accentText, fontSize: 14, textDecorationLine: "underline" as const },
    /** 别的字号、字重的能点主色字（展开、收起、跳转）：跟 link 一样加下划线。 */
    linkLine: { color: p.accentText, textDecorationLine: "underline" as const },
    crumbs: { fontSize: 14, lineHeight: 21 },
    crumbSep: { color: c.foregroundMuted, fontSize: 14 },
    // 栏
    column: { borderRightWidth: PROJECT_ROW.columnBorder, borderRightColor: c.border, backgroundColor: c.surface0 },
    /** 细线的颜色（分隔线、浮层的边）。 */
    hairline: c.border,
    // 悬浮的气泡、名片：浅一档的底、细边、圆角、投影，叠在根节点上
    float: {
      ...cardShell,
      position: "absolute" as const,
      shadowColor: SHADOW.color,
      shadowOpacity: 0.25,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
    },
    colHead: { paddingHorizontal: H.pad, paddingTop: 14, paddingBottom: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: c.border },
    colTitleRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: H.gap, minHeight: 24 },
    // 项目栏眉标行左端「项目 · 28/40」：放不下时进度那句截断，「计划同步」不让
    eyebrowLead: { flex: 1, minWidth: 0, flexDirection: "row" as const, alignItems: "center" as const, gap: 5 },
    eyebrowSep: { color: p.dotMuted, fontSize: 11, lineHeight: 16 },
    // 项目级规划在做时栏头的按钮：主题主色淡底、细边、主色字，前面一个带光晕的主色点（光晕不占宽，按钮宽照 planButtonW）
    planBusy: { flexDirection: "row" as const, alignItems: "center" as const, gap: H.dotGap, borderColor: p.infoBorder, backgroundColor: p.infoTint },
    planBusyText: { color: p.infoText },
    planHalo: { width: H.dot + 6, height: H.dot + 6, borderRadius: 7, margin: -3, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: p.infoHalo },
    planDot: { width: H.dot, height: H.dot, borderRadius: H.dot / 2, backgroundColor: p.info },
    // 栏头的一行汇总
    colSub: { minHeight: 18, flexDirection: "row" as const, alignItems: "center" as const },
    // 标题行最右端常驻的进度（「28/40」或一句提示）：提示长了让标题，最多占半行
    colCount: { flexShrink: 1, maxWidth: "50%" as const, alignItems: "flex-end" as const },
    // 需求栏筛着时标签下吸顶的一条（requirement.tsx FilterStrip）：左边粗竖条和淡底照 filterTone，跟栏头一起不滚
    filterStrip: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      paddingVertical: 8,
      paddingRight: PROJECT_ROW.groupsPad,
      paddingLeft: PROJECT_ROW.groupsPad - 3.5,
      borderLeftWidth: 3.5,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    filterLabel: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: "700" as const, fontVariant: ["tabular-nums" as const] },
    // 「显示全部 ×」：页面底色的实体小按钮
    filterClear: {
      paddingVertical: 3,
      paddingHorizontal: 9,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface0,
      flexShrink: 0,
    },
    filterClearText: { color: c.foreground, fontSize: 12, lineHeight: 16, fontWeight: "600" as const },
    colTitle: { color: c.foreground, fontSize: 18, fontWeight: "600" as const, flexShrink: 1 },
    // 桌面步骤栏（ColumnHead inspector）的标题：比左两栏 colTitle 小一档，比栏里的折叠标题 foldHeading 大一档
    inspectorTitle: { fontSize: 17 },
    // 栏头最上一行的层级眉标（项目、需求、步骤）：静默灰字，三栏对齐
    eyebrow: { color: c.foregroundMuted, fontSize: 12, lineHeight: 16 },
    // 步骤那一栏的栏头：浅一档的底，看得出是右边附属的检查器
    inspectorBg: c.surface1,
    // 栏头的分段标签（需求 | 项目数据、需求说明 | 步骤）：一条浅底，等宽的格，选中那格页面底色、主字色加粗
    seg: { flexDirection: "row" as const, gap: TABS.gap, padding: TABS.inset, borderRadius: 8, backgroundColor: c.surface2 },
    segItem: { flex: 1, alignItems: "center" as const, paddingVertical: 6, paddingHorizontal: TABS.pad, borderRadius: 6 },
    segOn: { backgroundColor: c.surface0 },
    segText: { color: c.foregroundMuted, fontSize: 14 },
    segOnText: { color: c.foreground, fontSize: 14, fontWeight: "600" as const },
    // 说明标签旁的附件数：主色浅底、主色字的小胶囊（嵌在标签字里，网页端带圆角）
    tabBadge: { color: p.accentText, backgroundColor: p.accentTint, fontSize: 12, fontWeight: "600" as const, borderRadius: 999, fontVariant: ["tabular-nums" as const] },
    // 眉标那一行右端放小图标按钮时：行高还是眉标的 16，按钮上下各探出去 5，不撑高、三栏照样对齐
    eyebrowRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, height: 16 },
    eyebrowRight: { flexDirection: "row" as const, alignItems: "center" as const, gap: 2, marginVertical: -5, flexShrink: 0 },
    // 步骤栏头的关闭、想法框的图标按钮，照 Paseo 栏头的幽灵图标按钮：26 见方、圆角 6，平时透明底；悬停 surface2 底，按下再深一档。
    // 选中了主题主色淡底（图标主色），悬停、按下深一档、两档（client/ideas.tsx）
    ghostIcon: { width: 26, height: 26, borderRadius: 6, alignItems: "center" as const, justifyContent: "center" as const },
    ghostIconHover: { backgroundColor: c.surface2 },
    ghostIconPressed: { backgroundColor: p.pressTint },
    ghostIconOn: { backgroundColor: p.accentTint },
    ghostIconOnHover: { backgroundColor: p.accentTintHover },
    ghostIconOnPressed: { backgroundColor: p.accentTintPress },
    // 最右栏不归左边时栏头里的面包屑：主题主色淡底、左边一道主色竖条，项目名、需求名是主色字链接，长名字折行
    crumbBar: {
      flexDirection: "row" as const,
      alignItems: "flex-start" as const,
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderLeftWidth: 3,
      borderLeftColor: p.accent,
      borderRadius: 4,
      backgroundColor: p.accentTint,
    },
    crumbBarText: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18 },
    crumbBarLink: { color: p.accentText, fontSize: 13, textDecorationLine: "underline" as const },
    hint: { color: c.foregroundMuted, fontSize: 13, lineHeight: 20, padding: 28 },
    // 组：卡片外上方一行组标题（小圆点、名字、数），下面一张圆角浅底卡片；组间留白 16。
    // 组标题、卡片里的字、折叠栏的字左缘对齐（都离卡片外缘 12）
    groups: { flexGrow: 1, padding: PROJECT_ROW.groupsPad, gap: 16 },
    // 项目栏「需求」页正文（提示条、时间轴）：比 groups 上下、条间紧，左右一样宽
    timeline: { flexGrow: 1, paddingHorizontal: T.padH, paddingVertical: T.padV, gap: T.gap },
    groupBlock: { gap: 6 },
    groupHead: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 7,
      paddingHorizontal: 12,
    },
    groupTitle: { color: c.foregroundMuted, fontSize: 13, fontWeight: "600" as const },
    groupCount: { color: c.foregroundMuted, fontSize: 13, fontVariant: ["tabular-nums" as const] },
    groupToggle: { marginLeft: "auto" as const, color: c.foregroundMuted, fontSize: 13 },
    // 组头、折叠栏右边那一段：链接和「展开 ›」「收起 ⌄」
    groupRight: { marginLeft: "auto" as const, flexDirection: "row" as const, alignItems: "center" as const, gap: 12, flexShrink: 0 },
    dot: { width: 7, height: 7, borderRadius: 4 },
    // 卡片（client/card.tsx）：底座加变体。透明底只留细边；警告色细边给要你做的事，浅成功色细边给要部署的；内容卡片四周留白跟列表行左右一样宽
    card: { ...cardShell, overflow: "hidden" as const },
    cardQuiet: { backgroundColor: "transparent" },
    cardWarn: { borderColor: p.warningBorder },
    cardMerged: { borderColor: p.mergedBorder },
    cardPadded: { padding: PROJECT_ROW.rowPad, gap: 8 },
    // 卡片里顶上的标题行（CardHead）：放不下整样换行
    cardHeadRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      flexWrap: "wrap" as const,
      columnGap: 8,
      rowGap: 6,
    },
    cardRow: { paddingVertical: 10, paddingHorizontal: PROJECT_ROW.rowPad, gap: 5 },
    // 项目栏时间轴卡片里的一行：左右收到 PROJECT_TIMELINE.rowPad，上下、行内间距跟 cardRow 一样
    tlRow: { paddingVertical: 10, paddingHorizontal: T.rowPad, gap: 5 },
    // 卡片里一行的选中：深一档的底，加一根缩在行里的圆角小竖条（不贴卡片边，圆角裁不到）
    onBar: {
      position: "absolute" as const,
      left: 4,
      top: 6,
      bottom: 6,
      width: 3,
      borderRadius: 2,
      backgroundColor: p.accent,
    },
    // 需求行底下的子行（进行中、本轮结束、会话空闲、待部署，client/project.tsx SubLine）：14 × 18 的图标槽，转圈、圆点在里面居中，
    // 字 13 号 18 行高，图标对着第一行字的中线
    subSlot: { width: 14, height: PROJECT_ROW.headLine, alignItems: "center" as const, justifyContent: "center" as const, flexShrink: 0 },
    tlOnBar: { position: "absolute" as const, left: T.onBarLeft, top: 6, bottom: 6, width: 3, borderRadius: 2, backgroundColor: p.accent },
    // 项目栏「需求」页正文最顶上的一排胶囊（client/project.tsx OtherBar）：非零的「候选」「待跟进」「待消化」，随正文滚，放不下折行；
    // 左右外缘跟时间轴（styles.timeline）一样。一项是全圆角胶囊：中性的浅底细边、灰字黑数；要你本人看的（「候选」有待决策、「待跟进」）
    // 主题主色淡底细边、字前 6 见方的主色点、主色数；右边开着那项深一档淡底、实主色边、主色字加粗。手机高一点、宽一点，好点
    otherBar: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: compact ? 7 : 4,
      paddingVertical: 2,
    },
    otherItem: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: compact ? 5 : 4,
      height: compact ? 30 : 28,
      paddingHorizontal: compact ? 10 : 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface1,
      flexShrink: 0,
    },
    otherItemAttn: { backgroundColor: p.accentTint, borderColor: p.accentBorder },
    otherItemAttnHover: { backgroundColor: p.accentTintHover },
    otherItemOn: { backgroundColor: p.accentTintHover, borderColor: p.accent },
    otherText: { color: p.mutedStrong, fontSize: compact ? 13 : 12.5, lineHeight: 18 },
    otherCount: { color: c.foreground, fontSize: compact ? 13 : 12.5, lineHeight: 18, fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
    otherTextAttn: { color: c.foreground, fontWeight: "500" as const },
    otherCountAttn: { color: p.accentText, fontWeight: "700" as const },
    otherTextOn: { color: p.accentText, fontWeight: "600" as const },
    otherCountOn: { color: p.accentText, fontWeight: "700" as const },
    otherDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: p.accent },
    // 沉底的已完成折成的一条：卡片底座（cardStyle）加这些留白
    foldBar: { gap: 4, paddingVertical: 10, paddingHorizontal: 12 },
    foldLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: 7 },
    foldTitle: { color: c.foregroundMuted, fontSize: 13, fontWeight: "600" as const, flexShrink: 0 },
    foldMeta: { color: c.foregroundMuted, fontSize: 13, fontVariant: ["tabular-nums" as const], flexShrink: 1 },
    pressed: { opacity: 0.7 },
    line: {
      paddingVertical: 10,
      paddingHorizontal: pad,
      borderTopWidth: 1,
      borderTopColor: c.border,
      gap: 4,
    },
    lineOn: { backgroundColor: c.surface2 },
    /** 选中行上的次要字。 */
    mutedOn: mutedOn(c, p),
    // 需求栏、总览里的一行：至少按钮那么高，有按钮没按钮的行一样高
    lineMain: { flexDirection: "row" as const, alignItems: "center" as const, gap: PROJECT_ROW.lineGap, minHeight: 30 },
    // 需求层的一步：第一行方块、步名、右边图标加状态字或按钮；第二行缩到步名下面（方块 10 + 间距 9）
    stepHead: { flexDirection: "row" as const, alignItems: "center" as const, gap: 9, minHeight: 22 },
    stepRight: { flexDirection: "row" as const, alignItems: "center" as const, gap: 7, flexShrink: 0, maxWidth: "60%" as const },
    // 状态字留稳定的右对齐槽宽（三个字），整栏的图标竖着成一列
    stepStatus: { fontSize: 12, minWidth: 36, flexShrink: 1, textAlign: "right" as const },
    stepBelow: { marginLeft: 19 },
    name: { color: c.foreground, fontSize: 14, flexShrink: 1 },
    nameStrong: { color: c.foreground, fontSize: 15, fontWeight: "600" as const, flexShrink: 1 },
    nameQuiet: { color: c.foregroundMuted, fontSize: 14, flexShrink: 1 },
    small: { color: c.foregroundMuted, fontSize: 12 },
    status: { fontSize: 13 },
    num: { color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums" as const] },
    /** 项目进度的主数「53/66 需求」：比旁边的灰字清楚一档（栏头眉标、项目行）。 */
    headNum: { color: c.foreground, fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums" as const] },
    muted: { color: c.foregroundMuted, fontSize: 13, lineHeight: 19 },
    text: { color: c.foreground, fontSize: 14, lineHeight: 21 },
    warn: { color: p.dangerText, fontSize: 12 },
    // 小件
    badge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 6,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: p.warning,
    },
    badgeText: { color: p.warningOnSolid, fontSize: 12, fontWeight: "700" as const, fontVariant: ["tabular-nums" as const] },
    // 按钮：形状（button、buttonText）加一种配色。主操作（开工、接手、部署、保存、提交）填主题主色配主题前景色；
    // 待你处理的事（回话、澄清、重派）警告色淡底细边警告色字；危险操作平时危险色淡底细边，要点第二下时危险色实底。
    // 都带 1 的边，上下留白 4，按钮高 PROJECT_ROW.buttonH
    button: { paddingVertical: 4, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, flexShrink: 0 },
    buttonPrimary: { backgroundColor: p.accent, borderColor: p.accent },
    buttonPrimaryText: { color: p.accentForeground },
    buttonWarn: { backgroundColor: p.warningTint, borderColor: p.warningBorder },
    buttonWarnText: { color: p.warningText },
    // 次要的（收件箱事项旁的「讨论」）：底色细边、正文色字，不跟旁边要你做的事抢眼
    buttonPlain: { backgroundColor: c.surface0, borderColor: c.border },
    buttonPlainText: { color: c.foreground },
    buttonDanger: { backgroundColor: p.dangerTint, borderColor: p.dangerBorder },
    buttonDangerText: { color: p.dangerText },
    buttonDangerArmed: { backgroundColor: p.danger, borderColor: p.danger },
    buttonDangerArmedText: { color: p.dangerOnSolid },
    // 字定 18 行高：按钮、「进行中」框都是 PROJECT_ROW.buttonH 高，项目栏的名字才对得齐中线
    buttonText: { fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
    // 同一件事已经有会话：按钮换成这个，点了跳到那个会话
    // 「重派中」比两个字的按钮宽，左右留窄些；有边框所以上下留白 4，跟 button 一样高
    busy: { paddingVertical: 4, paddingHorizontal: 6, borderRadius: 6, borderWidth: 1, borderColor: c.border, flexShrink: 0 },
    busyText: { color: c.foregroundMuted, fontSize: 13, lineHeight: 18 },
    // 会话在跑、点了进它的小按钮（步骤列表单步细化的「细化中」）：运行蓝淡底细边
    busyRun: { borderColor: p.infoBorder, backgroundColor: p.infoTint },
    busyRunText: { color: p.infoText },
    // 确认框里选权限模式
    pick: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border },
    pickOn: { borderColor: p.accent, backgroundColor: c.surface2 },
    pickText: { color: c.foreground, fontSize: 13 },
    pickOnText: { color: c.foreground, fontSize: 13, fontWeight: "600" as const },
    // 选模型器（client/modelpicker.tsx）：搜索框、一张卡片（宽屏左右分栏、窄屏手风琴、搜着是跨家单列）、卡片底下钉着的
    // 思考强度栏；颜色全取主题
    accent: c.accent,
    iconMuted: c.foregroundMuted,
    pickerSearch: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      height: 36,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface0,
    },
    // 聚焦时整个搜索框描主题色的边，里面的输入框不另画一圈（网页端默认会画）
    pickerSearchOn: { borderColor: c.accent },
    pickerInput: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 14, paddingVertical: 0, outlineWidth: 0 },
    // 答复、备注的多行输入框（client/inbox.tsx）：聚焦描主题色的边，必填没过描红；网页端不另画一圈
    inboxInput: {
      borderWidth: INPUT_BOX.border,
      borderColor: c.border,
      borderRadius: 8,
      paddingHorizontal: INPUT_BOX.padH,
      paddingVertical: INPUT_BOX.padV,
      color: c.foreground,
      backgroundColor: c.surface0,
      fontSize: 14,
      lineHeight: 20,
      textAlignVertical: "top" as const,
      outlineWidth: 0,
    },
    inboxInputOn: { borderColor: c.accent },
    inboxInputMissing: { borderColor: c.statusDanger },
    pickerGroupTitle: { color: c.foregroundMuted, fontSize: 12, fontWeight: "600" as const, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 },
    pickerRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 10,
      minHeight: 36,
      paddingHorizontal: 8,
      marginHorizontal: 4,
      borderRadius: 6,
    },
    pickerRowOn: { backgroundColor: c.surface2 },
    pickerRowText: { flex: 1, color: c.foreground, fontSize: 14 },
    // 一家模型底下折起来的那一行（「较旧模型 (N)」「全部模型 (N)」），点了展开收起
    pickerFoldText: { flex: 1, color: c.foregroundMuted, fontSize: 13 },
    // 宽屏左右分栏：左栏固定 160（弹框正文内宽 470，照原生 192:560 的比例），列派得了的、还在认的几家，选着的那家标小圆点；
    // 用不了的折在栏底（提供方少时贴底、多了跟着栏滚）；右栏顶行是正在看的那家
    pickerPanes: { flex: 1, minHeight: 0, flexDirection: "row" as const },
    pickerRail: { width: 160, flexGrow: 0, borderRightWidth: 1, borderRightColor: c.border },
    pickerRailRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      minHeight: 36,
      paddingHorizontal: 8,
      marginHorizontal: 4,
      borderRadius: 6,
    },
    pickerRailText: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 13 },
    pickerRailOff: { marginTop: "auto" as const, paddingTop: 4, borderTopWidth: 1, borderTopColor: c.border },
    pickerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent },
    pickerHead: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      minHeight: 36,
      paddingHorizontal: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    pickerHeadText: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, fontWeight: "600" as const },
    // 窄屏手风琴：一家一个组头（点了开这家、收起上一家），家与家之间一条细线
    pickerSection: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, minHeight: 40, paddingHorizontal: 12 },
    pickerSectionRule: { borderTopWidth: 1, borderTopColor: c.border },
    pickerSectionText: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 14, fontWeight: "600" as const },
    // 跨家搜索一行的右边：命中折起来的模型带的角标、家的显示名
    pickerTag: {
      color: c.foregroundMuted,
      backgroundColor: c.surface2,
      fontSize: 11,
      lineHeight: 16,
      paddingHorizontal: 6,
      borderRadius: 4,
      overflow: "hidden" as const,
    },
    pickerFrom: { flexShrink: 1, maxWidth: "40%" as const, color: c.foregroundMuted, fontSize: 12 },
    pickerEfforts: { gap: 6, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10, borderTopWidth: 1, borderTopColor: c.border },
    pickerSeg: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 2, padding: 3, borderRadius: 8, backgroundColor: c.surface2 },
    pickerSegItem: { flexGrow: 1, alignItems: "center" as const, paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6 },
    pickerSegOn: { backgroundColor: c.surface0 },
    pickerSegText: { color: c.foregroundMuted, fontSize: 13 },
    pickerSegOnText: { color: c.foreground, fontSize: 13, fontWeight: "600" as const },
    // 确认框的摘要卡片里的一行（模型、权限）
    sheetRow: { paddingVertical: 10, paddingHorizontal: 12, gap: 4 },
    // 规划确认框顶上：「会话名」那一行的灰底名签；三张单选的场景卡片（选中主色边、主色淡底），右边小签；自动推进卡里虚线隔开的勾选项
    sessionTag: { backgroundColor: c.surface2, color: p.mutedStrong, fontSize: 12, lineHeight: 18, paddingHorizontal: 7, borderRadius: 4, fontWeight: "500" as const },
    scene: { ...cardShell, paddingVertical: 9, paddingHorizontal: 11, gap: 3 },
    sceneOn: { borderColor: p.accent, backgroundColor: p.accentTint },
    sceneName: { flex: 1, color: c.foreground, fontSize: 13.5, fontWeight: "600" as const },
    sceneBadge: { color: p.mutedStrong, backgroundColor: c.surface2, fontSize: 11, lineHeight: 16, paddingHorizontal: 6, borderRadius: 4, fontWeight: "500" as const },
    sceneBadgeOn: { color: p.accentText, backgroundColor: p.accentTintHover },
    sceneDesc: { paddingLeft: 23, color: c.foregroundMuted, fontSize: 12, lineHeight: 17 },
    radio: { width: 15, height: 15, borderRadius: 8, borderWidth: 1.5, borderColor: p.dotMuted, alignItems: "center" as const, justifyContent: "center" as const },
    sceneOpt: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 8, marginTop: 6, marginLeft: 23, paddingTop: 7, borderTopWidth: 1, borderStyle: "dashed" as const, borderTopColor: p.accentBorder },
    deployTimings: { marginLeft: 23, paddingLeft: 24, paddingTop: 2 },
    deployTiming: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 8, paddingVertical: 4 },
    autoOpt: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 8 },
    check: { width: 15, height: 15, marginTop: 1, borderRadius: 4, borderWidth: 1.5, borderColor: p.dotMuted, backgroundColor: c.surface0, alignItems: "center" as const, justifyContent: "center" as const },
    checkOn: { borderColor: p.accent, backgroundColor: p.accent },
    ghost: { paddingVertical: 6, paddingHorizontal: 14, borderRadius: 6, backgroundColor: c.surface2 },
    ghostText: { color: c.foreground, fontSize: 13 },
    // 想法（client/ideas.tsx）：记想法的框外面一层（ideaShell，照 IDEA_SHELL）画边、圆角、页面底色和留白，聚焦描主题色的边；里面的字那格
    // （ideaInput）零边框、零内边距、透明底。「记下」不叠在字上：字短时跟字一行排在右端（ideaShellRow），字长了或换了行整框竖着排、
    // 按钮在框底单独一栏靠右（ideaShellBelow、ideaFoot）。量字排成一行多宽用一份看不见的同字号字（ideaMeasure：零大小、裁掉，
    // 里面一块很宽的，字照自己的宽排）。悬停在按钮下面出一句按键说明（ideaTip，盖在下面的东西上面）。按钮填主题色、没字时灰底灰字。
    // 桌面栏头种子按钮（headBulb，只带图标，宽 PROJECT_HEAD.bulb、跟「规划」一样高，开着小框时主题主色淡底）和「规划」并成一块（headRight）；
    // 种子按钮弹的小框（ideaPop）照悬浮层的样子（float：主题的底、细边、圆角、投影），盖在悬浮说明下面。手机项目页右下角的悬浮种子按钮
    // 照 IDEA_FAB 两层：外层 ideaFabHalo 定位、画主题色柔光环（accentHalo）；里面 ideaFab 是主题主色实心正圆、自带投影（不叠 float，
    // 免得带上卡片底和灰边；原生端没有 background-clip，半透明边会透出主色，所以光环单独一层），按住半透明、不变灰。
    // 一条想法照原样分行，点了点开；最多露 4 行，多了第 4 行右端盖一块「…展开」（底色跟卡片、悬停的底一样）。
    // 「立项」是描边的次要按钮，不用警告色（只给待你处理），跟 button、「进行中」框一样高；侧栏小框里一排项目签，选中的填主题色
    ideaShell: {
      zIndex: 1,
      borderWidth: IDEA_SHELL.border,
      borderColor: c.border,
      borderRadius: 8,
      backgroundColor: c.surface0,
      paddingHorizontal: IDEA_SHELL.padL,
    },
    ideaShellOn: { borderColor: c.accent },
    ideaShellRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      paddingRight: IDEA_SHELL.padR,
      paddingVertical: IDEA_SHELL.padV,
      gap: IDEA_SHELL.gap,
      minHeight: 2 * (IDEA_SHELL.border + IDEA_SHELL.padV) + IDEA_SAVE.h,
    },
    ideaShellBelow: {
      flexDirection: "column" as const,
      paddingTop: IDEA_SHELL.belowTop,
      paddingBottom: IDEA_SHELL.belowBottom,
      gap: IDEA_SHELL.belowGap,
    },
    ideaInput: {
      color: c.foreground,
      fontSize: 14,
      lineHeight: 20,
      padding: 0,
      margin: 0,
      borderWidth: 0,
      backgroundColor: "transparent",
      textAlignVertical: "top" as const,
      outlineWidth: 0,
    },
    ideaFoot: { flexDirection: "row" as const, justifyContent: "flex-end" as const },
    ideaFabHalo: {
      position: "absolute" as const,
      right: IDEA_FAB.right - IDEA_FAB.halo,
      bottom: IDEA_FAB.bottom - IDEA_FAB.halo,
      width: IDEA_FAB.size + 2 * IDEA_FAB.halo,
      height: IDEA_FAB.size + 2 * IDEA_FAB.halo,
      borderRadius: 999,
      backgroundColor: p.accentHalo,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      zIndex: 5,
    },
    ideaFab: {
      width: IDEA_FAB.size,
      height: IDEA_FAB.size,
      borderRadius: 999,
      backgroundColor: p.accent,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      shadowColor: SHADOW.color,
      shadowOpacity: 0.34,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 5 },
      elevation: 6,
    },
    ideaFabPressed: { opacity: 0.78 },
    ideaMeasure: { position: "absolute" as const, left: 0, top: 0, width: 0, height: 0, overflow: "hidden" as const, opacity: 0 },
    ideaMeasureRow: { width: 4000, alignItems: "flex-start" as const },
    headRight: { flexDirection: "row" as const, alignItems: "center" as const, gap: H.bulbGap, flexShrink: 0 },
    headBulb: { width: H.bulb, height: 24, borderRadius: 6, alignItems: "center" as const, justifyContent: "center" as const },
    ideaPop: { padding: 12, zIndex: 65 },
    ideaTip: { top: "100%" as const, right: 0, marginTop: 4, maxWidth: "100%" as const, paddingVertical: 6, paddingHorizontal: 10, zIndex: 70 },
    ideaTipText: { color: c.foreground, fontSize: 12, lineHeight: 17, fontWeight: "600" as const },
    ideaSave: {
      height: IDEA_SAVE.h,
      paddingHorizontal: IDEA_SAVE.pad,
      borderRadius: 6,
      justifyContent: "center" as const,
      backgroundColor: c.accent,
      flexShrink: 0,
    },
    ideaSaveOff: { backgroundColor: c.surface2 },
    ideaSaveText: { color: c.accentForeground, fontSize: 12.5, lineHeight: 17, fontWeight: "600" as const },
    ideaSaveTextOff: { color: c.foregroundMuted },
    ideaRow: {
      flexDirection: "row" as const,
      alignItems: "flex-start" as const,
      gap: 8,
      paddingVertical: IDEA_PICK.rowPadV,
      paddingHorizontal: T.rowPad,
    },
    ideaBody: { flex: 1, minWidth: 0 },
    ideaText: { borderRadius: 4, paddingVertical: IDEA_PICK.textPadV },
    ideaGhost: { position: "absolute" as const, top: 0, left: 0, right: 0, opacity: 0 },
    // 原地改：字号、行高跟 text 一样，零内边距、零边框，在显示时字的位置上；外面套一个往四周留白外扩的输入框（ideaEditBox：页面底色、
    // 主题色细边、内边距），外扩的量正好抵掉边和内边距，字的左右、上边、宽、折行一点不动；框底落进字跟操作行之间预留的 7（点开时
    // ideaActs 的 marginTop 加字那块的下留白），修改中操作行不再加（ideaActsFlush），进出修改整行一样高
    ideaEdit: {
      color: c.foreground,
      fontSize: 14,
      lineHeight: 21,
      padding: 0,
      margin: 0,
      borderWidth: 0,
      backgroundColor: "transparent",
      textAlignVertical: "top" as const,
      outlineWidth: 0,
    },
    ideaEditBox: {
      backgroundColor: c.surface0,
      borderWidth: IDEA_EDIT.border,
      borderColor: c.accent,
      borderRadius: 6,
      paddingVertical: IDEA_EDIT.padV,
      paddingHorizontal: IDEA_EDIT.padH,
      marginHorizontal: -(IDEA_EDIT.border + IDEA_EDIT.padH),
      marginTop: IDEA_PICK.textPadV - IDEA_EDIT.border - IDEA_EDIT.padV,
      marginBottom: IDEA_EDIT.actsGap - IDEA_EDIT.border - IDEA_EDIT.padV,
    },
    // 点开的行字下面的操作行：小号灰字按钮（「修改」「删除」，修改中「保存」「取消」）中间一个点，左右让出按钮的内边距，
    // 第一个字跟想法的字对齐；超过 4 行的右端主色字「收起」。放不下折行，不截字
    ideaActs: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      marginHorizontal: -6,
      marginTop: IDEA_EDIT.actsGap - IDEA_PICK.textPadV,
    },
    ideaActsFlush: { marginTop: 0 },
    ideaAct: { height: 24, paddingHorizontal: 6, borderRadius: 6, justifyContent: "center" as const, flexShrink: 0 },
    ideaActText: { color: c.foregroundMuted, fontSize: 12.5, lineHeight: 17 },
    ideaActMain: { color: c.foreground, fontWeight: "600" as const },
    ideaActLess: { marginLeft: "auto" as const },
    ideaMore: { position: "absolute" as const, right: 0, bottom: 2, paddingLeft: 4, backgroundColor: c.surface1 },
    ideaLess: { alignSelf: "flex-start" as const, paddingVertical: 2 },
    outline: { paddingVertical: 4, paddingHorizontal: 11, borderRadius: 6, borderWidth: 1, borderColor: c.border, flexShrink: 0 },
    outlineHover: { backgroundColor: c.surface2 },
    outlineText: { color: c.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
    // 「想法」段头的「选择」「归类立项」、选择模式里的「立项」：24 高的描边小按钮（项目栏段头最矮 PROJECT_TIMELINE.headMinH 放得下）；进行中的灰字
    miniButton: {
      height: 24,
      paddingHorizontal: H.buttonPad,
      borderRadius: 6,
      borderWidth: H.buttonBorder,
      borderColor: c.border,
      backgroundColor: c.surface0,
      justifyContent: "center" as const,
      flexShrink: 0,
    },
    miniButtonText: { color: c.foreground, fontSize: 12.5, lineHeight: 17, fontWeight: "600" as const },
    miniButtonBusy: { color: c.foregroundMuted, fontWeight: "500" as const },
    // 「想法」段头右边平时的按钮组：「选择」「归类立项」（或「立项」）。
    // 段头放不下时这一块折行、靠右，不截字（英文最窄栏里进行中的「Grouping」、单条的「Promote」跟「Select」并排放不下）
    ideasHead: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      justifyContent: "flex-end" as const,
      alignItems: "center" as const,
      gap: 6,
      flexShrink: 1,
      minWidth: 0,
    },
    // 选择模式里的按钮组：「立项 N」（已选几条并进按钮）、「完成」（主色字加粗）；最窄栏中英文两位数都放得下，不折行、不缩，段头一直一行
    selectHead: { flexDirection: "row" as const, flexWrap: "nowrap" as const, alignItems: "center" as const, gap: 6, flexShrink: 0 },
    barText: { height: 24, paddingHorizontal: 5, borderRadius: 6, justifyContent: "center" as const, flexShrink: 0 },
    barTextLabel: { color: p.accentText, fontSize: 12.5, lineHeight: 17, fontWeight: "600" as const },
    // 选择模式（IDEA_PICK）：想法列表往左伸到勾选框左边（ideaList，伸进时间轴的轨道列），卡片画在行后面一层（ideaListCard，
    // 位置、样子跟平时那张一样）；每行、拖动的那层、按得到的那块都从勾选框左边起，ideaReach 让出伸出去的那截，字照旧从卡片边
    // 以内排。贴着卡片上下边的行自己带圆角（ideaRowTop、ideaRowBottom），主色淡底、悬停的灰底不漏到圆角外。拖动把手叠在行右上角：
    // 按得到的一块 hitW × hitH（跟一行高的字居中），看得见的 ≡ 在右边留白那一格里居中（ideaGrip，图标比格子宽，露出来的点只有
    // 图标的三分之一宽）。每行自己画上边线（ideaRule，Card 的分隔线不跟着拖动的行走）；拎起来的那行垫深一档的底、带影子（ideaLift）
    ideaList: {
      marginLeft: PROJECT_ROW.cardBorder - ideaReach(),
      paddingVertical: PROJECT_ROW.cardBorder,
      paddingRight: PROJECT_ROW.cardBorder,
    },
    ideaListCard: { position: "absolute" as const, top: 0, bottom: 0, right: 0, left: ideaReach() - PROJECT_ROW.cardBorder },
    ideaReach: { paddingLeft: ideaReach() },
    ideaLift: { position: "absolute" as const, top: 0, bottom: 0, right: 0, left: ideaReach() },
    ideaRowTop: { borderTopLeftRadius: innerRadius, borderTopRightRadius: innerRadius },
    ideaRowBottom: { borderBottomLeftRadius: innerRadius, borderBottomRightRadius: innerRadius },
    ideaTool: {
      position: "absolute" as const,
      top: 0,
      right: 0,
      width: IDEA_PICK.hitW,
      height: IDEA_PICK.hitH,
      alignItems: "flex-end" as const,
      justifyContent: "center" as const,
    },
    ideaGrip: { width: T.rowPad, alignItems: "center" as const },
    ideaConfirmText: { color: p.dangerText, fontSize: 12.5, lineHeight: 17, fontWeight: "600" as const },
    ideaRule: { marginLeft: ideaReach() },
    dragLifted: { backgroundColor: c.surface2, borderRadius: 6, boxShadow: SHADOW.lift },
    // 项目列表（桌面左栏、手机总览排序中）拎起来的那行垫在行后面的一层；手机排序中每行右边的把手（按得到的一块比 ≡ 大一圈）
    dragFill: { position: "absolute" as const, top: 0, bottom: 0, left: 0, right: 0 },
    sortHandle: { marginVertical: -8, marginRight: -8, paddingVertical: 8, paddingHorizontal: 8, alignItems: "center" as const, justifyContent: "center" as const },
    // 选择模式一行的勾选框：在这一行伸进轨道列的那截最左边（ideaReach），盖住竖线那一小段（垫栏的底色），跟字的第一行居中；
    // 勾上填实心主题主色、主色前景色的勾，整行主色淡底（「…展开」那块跟着垫）
    ideaCheck: {
      position: "absolute" as const,
      left: 0,
      top: IDEA_PICK.rowPadV + IDEA_PICK.textPadV + (IDEA_PICK.line - IDEA_PICK.check) / 2,
      width: IDEA_PICK.check,
      height: IDEA_PICK.check,
      borderRadius: 4,
      backgroundColor: c.surface0,
    },
    // 框本身（灰着的只淡框，垫的底色不淡，竖线不透出来）
    ideaCheckBox: {
      flex: 1,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: p.dotMuted,
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    ideaCheckOn: { borderColor: p.accent, backgroundColor: p.accent },
    ideaRowOn: { backgroundColor: p.accentTint },
    ideaMoreOn: { backgroundColor: p.accentTint, marginLeft: -4, paddingLeft: 4 },
    // 「想法」面板（client/sidebar-ideas.tsx）：顶栏固定一行（ideaPanelTop）：左边无框的项目标题按钮（ideaTrigger：小图标、名字一行截断、
    // 灰底等宽的条数胶囊 ideaCount、下拉箭头；悬停浅底，展开主色淡底、字和胶囊换主色字、胶囊底换回底色），右边 28 见方的图标按钮（ideaTopIcon，
    // 跳项目页 / 关项目列表，悬停浅底，桌面悬停在它下面出一句提示 ideaTopTip）。点开项目标题，下面换成项目列表（ideaPicker：搜索框照选模型器的
    // pickerSearch，一张卡片里单层滚的项目行 ideaPickerRow，选着的主色淡底、名字和数主色字、右边勾，键盘高亮浅底，选着又高亮深一档；搜不到居中灰字）。
    // 「想法」组小标题那行右边是段头按钮。选择模式没有轨道：按得到的那块不往左伸（ideaInlineReach），行左留白加宽到放得下勾选框和 8 的间隔（ideaInlineRow，
    // 勾上的主色淡底铺满整行），勾选框叠在这截留白上（ideaInlineCheck，压在行的底色上面）
    // 顶栏压在下面几块上面（网页端每块 View 自成一层，不抬高的话悬停提示被记想法的框盖住）
    ideaPanelTop: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: 6, minHeight: 30, zIndex: 2 },
    ideaTrigger: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 7,
      flexShrink: 1,
      minWidth: 0,
      height: 30,
      paddingLeft: 4,
      paddingRight: 8,
      borderRadius: 7,
    },
    ideaTriggerOn: { backgroundColor: p.accentTint },
    ideaTriggerName: { flexShrink: 1, minWidth: 0, color: c.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
    ideaCount: {
      flexShrink: 0,
      minWidth: 18,
      height: 18,
      paddingHorizontal: 6,
      borderRadius: 999,
      overflow: "hidden" as const,
      textAlign: "center" as const,
      color: c.foregroundMuted,
      backgroundColor: c.surface2,
      fontSize: 11.5,
      lineHeight: 18,
      fontVariant: ["tabular-nums" as const],
    },
    ideaCountOn: { color: p.accentText, backgroundColor: c.surface0 },
    ideaTopIcon: { width: 28, height: 28, borderRadius: 7, alignItems: "center" as const, justifyContent: "center" as const, flexShrink: 0 },
    ideaTopTip: { top: "100%" as const, right: 0, marginTop: 4, maxWidth: "100%" as const, paddingVertical: 6, paddingHorizontal: 10, zIndex: 70 },
    ideaPicker: { flexShrink: 1, minHeight: 0, gap: 8 },
    ideaPickerList: { flexShrink: 1, minHeight: 0 },
    ideaPickerRows: { padding: 4 },
    ideaPickerRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      minHeight: compact ? 40 : 34,
      paddingHorizontal: 8,
      borderRadius: 7,
    },
    ideaPickerRowName: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, lineHeight: 18 },
    ideaPickerRowNum: { flexShrink: 0, color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums" as const] },
    ideaPickerEmpty: { paddingVertical: 20, paddingHorizontal: 12, textAlign: "center" as const, color: c.foregroundMuted, fontSize: 12.5 },
    // 列表区两组（「想法」「立项」）在一个滚动区里上下排：组间 ideaPanelGroups 的间隔，组内小标题行和卡片 ideaPanelGroup；小标题灰字，
    // 行高跟段头按钮（barText）一样，右边有没有按钮这一行都一样高；「立项」行第一行标题右边放「澄清」按钮（ideaPromoteLine）
    ideaPanelGroups: { gap: 12 },
    ideaPanelGroup: { gap: 4 },
    ideaPanelHead: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 8 },
    ideaPanelGroupTitle: { flexShrink: 1, color: c.foregroundMuted, fontSize: 12, lineHeight: 24, fontWeight: "600" as const },
    ideaPromoteLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    ideaInlineReach: { paddingLeft: 0 },
    ideaInlineRow: { paddingLeft: T.rowPad + IDEA_PICK.check + 8 },
    ideaInlineCheck: { left: T.rowPad, zIndex: 1 },
    // 等宽路径标签：长路径在标签里折行，不顶出栏外
    chip: { maxWidth: "100%" as const, paddingVertical: 2, paddingHorizontal: 6, borderRadius: 4, backgroundColor: c.surface2 },
    chipText: { color: c.foreground, fontSize: 12, fontFamily: "monospace" },
    // 服务端给的路径（工具链、卸载前清理）：原样、等宽
    pathText: { color: c.foreground, fontSize: 12, lineHeight: 17, fontFamily: "monospace" },
    // 要你做的事、待消化那种卡片的头一行
    // 窄了右边的按钮整组挪到下一行、靠右，不挤断字
    cardHead: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const, columnGap: 10, rowGap: 6 },
    cardTitle: { color: p.warningText, fontSize: 14, fontWeight: "700" as const, flexShrink: 1 },
    // 卡头类型后面的登记日期
    cardMeta: { color: c.foregroundMuted, fontWeight: "400" as const },
    cardActions: { flexDirection: "row" as const, gap: 8, marginLeft: "auto" as const, flexShrink: 0 },
    // 待消化卡片的头一个词（「已答复」「已办完」）：不伸缩，后面的需求名、时刻占剩下的（flex 0 在网页端按最窄排，中文一字一行）；
    // 用成功色：暖棕主题的主色跟警告色同色相，跟旁边「等你答复」分不开
    resolvedTitle: { color: p.successText, fontSize: 14, fontWeight: "700" as const },
    // 步骤详情里领不了的原因清单：中性卡片（警告色只给要你做的事），一类一段
    blockerPart: { paddingVertical: 10, paddingHorizontal: 12, gap: 6 },
    blockerTitle: { color: c.foregroundMuted, fontSize: 12, fontWeight: "600" as const },
    // 详情
    body: { padding: compact ? pad : 18, gap: 16 },
    blockTitle: { color: c.foreground, fontSize: 14, fontWeight: "600" as const },
    // 说明页折叠小节的标题（client/parts.tsx Fold）：比 Paseo Markdown 正文（桌面和窄屏网页 15、手机 App 16）大、加粗
    foldHeading: {
      color: c.foreground,
      fontSize: compact ? 17 : 16,
      lineHeight: compact ? 24 : 22,
      fontWeight: "700" as const,
    },
    fact: { flexDirection: "row" as const, gap: 12 },
    // 左列字段名跟右列首行一样高（21），两边首行平齐
    factKey: { color: c.foregroundMuted, fontSize: 13, lineHeight: 21, width: 74 },
    factValue: { flex: 1, minWidth: 0, gap: 4 },
    // 「谁在做」「难度与类型」那组跟「动哪些地方」之间一道极淡的线
    factsSep: { height: 1, backgroundColor: c.surface2 },
    // 档位签（max、medium）：浅底小圆角，字比正文小、深灰
    effortTag: { height: 19, justifyContent: "center" as const, paddingHorizontal: 6, borderRadius: 4, backgroundColor: c.surface2 },
    effortTagText: { color: p.mutedStrong, fontSize: 11.5, fontWeight: "500" as const },
    // 难度签：图标加「困难」，困难中性略深的描边、主字色，简单、中等中性底边
    diffPill: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 5,
      height: 21,
      paddingHorizontal: 7,
      borderRadius: 5,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface2,
    },
    diffPillHard: { borderColor: p.hardLine, backgroundColor: p.hardTint },
    diffPillHardText: { color: p.hardText, fontWeight: "600" as const },
    diffPillText: { color: c.foreground, fontSize: 12.5, fontWeight: "500" as const },
    rule: { height: 1, backgroundColor: c.border },
    fold: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      paddingVertical: 11,
      borderTopWidth: 1,
      borderTopColor: c.border,
      gap: 8,
    },
    // 栏头标题行右端（手机在标签条右端）此刻这格的色签（client/stages.tsx StageBadge）：按字宽、小一号
    stageTag: {
      height: 22,
      minWidth: 50,
      paddingHorizontal: 6,
      borderRadius: 5,
      borderWidth: 1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    // 「进展」左侧时间线（client/stages.tsx StageSection）：每段左边 18 宽的轨（上截线、节点、下截线），右边段头和内容；段间不画横线。
    // 节点中心对齐段头一行的中线：上截 13 + 节点框一半 6 = 19 = 段头（最矮 38）的一半
    stages: { paddingHorizontal: compact ? pad : 18, paddingTop: 10, paddingBottom: 18 },
    stageItem: { flexDirection: "row" as const, alignItems: "stretch" as const, gap: compact ? STAGE_RAIL.gapCompact : STAGE_RAIL.gap },
    stageRail: { width: STAGE_RAIL.w, alignItems: "center" as const },
    stageRailTop: { width: 2, height: 13 },
    stageRailBottom: { width: 2, flex: 1, minHeight: 10 },
    stageNodeBox: { width: STAGE_RAIL.w, height: N.box, alignItems: "center" as const, justifyContent: "center" as const, zIndex: 2 },
    // 节点位里垫的半截连线（上半接上截、下半接下截），压在节点底下
    stageRailThrough: { position: "absolute" as const, left: 8, width: 2, height: 6 },
    // 节点外圈光晕、转圈外环：比圆点每边大 4，叠在连线上
    stageHalo: { ...nodeSpot(STAGE_RAIL.w, N.halo), borderRadius: N.halo / 2 },
    stageContent: { flex: 1, minWidth: 0, paddingBottom: 6 },
    stageHead: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, minHeight: 38, paddingVertical: 5 },
    stageName: { fontSize: 14, lineHeight: 20, flexShrink: 0 },
    // 段头（stageHead、tlHead 共用，RailSection）右端一组：摘要、按钮、折叠箭头，marginLeft auto 推到右边，间距跟段头一样；能缩（按钮组折行、摘要截字）
    headEnd: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      marginLeft: "auto" as const,
      flexShrink: 1,
      minWidth: 0,
    },
    stageWhen: { color: c.foreground, fontSize: 13, fontVariant: ["tabular-nums" as const] },
    stageBody: { gap: 12, paddingTop: 4, paddingBottom: 14 },
    // 项目栏的紧凑时间轴（RailSection tight，尺寸照 PROJECT_TIMELINE）：节点中心 = 上截 railTop + 节点框一半 6 = 段头最矮的一半
    tlItem: { flexDirection: "row" as const, alignItems: "stretch" as const, gap: T.railGap, marginLeft: -T.railBleed },
    tlRail: { width: T.railW, alignItems: "center" as const },
    tlRailTop: { width: 2, height: T.railTop },
    tlNodeBox: { width: T.railW, height: N.box, alignItems: "center" as const, justifyContent: "center" as const, zIndex: 2 },
    tlContent: { flex: 1, minWidth: 0, paddingBottom: T.contentPadBottom },
    tlHead: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, minHeight: T.headMinH, paddingVertical: T.headPadY, paddingLeft: T.headPadL },
    tlBody: { gap: 12, paddingTop: T.bodyPadTop, paddingBottom: T.bodyPadBottom },
    // ---- 顶栏搜索（client/search.tsx，尺寸照 SEARCH） ----
    // 圆角框：浅一档的底、细边；聚焦时页面底色、边深一档
    searchBox: {
      height: SEARCH.box,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface1,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 6,
      paddingHorizontal: 9,
      minWidth: 0,
    },
    searchBoxOn: { borderColor: c.foregroundMuted, backgroundColor: c.surface0 },
    searchInput: { flex: 1, minWidth: 0, height: "100%" as const, color: c.foreground, fontSize: 13, paddingVertical: 0, outlineWidth: 0 },
    // 框右端：空着时「/」提示键，有字时清空 ×
    searchKey: {
      minWidth: 16,
      paddingHorizontal: 4,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface0,
      alignItems: "center" as const,
    },
    searchKeyText: { color: c.foregroundMuted, fontSize: 10.5, lineHeight: 14 },
    searchClear: { width: 18, height: 18, borderRadius: 4, alignItems: "center" as const, justifyContent: "center" as const },
    // 顶栏图标态切换器后面的放大镜
    searchIconButton: {
      width: SEARCH.box,
      height: SEARCH.box,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      flexShrink: 0,
    },
    // 结果浮层：页面底色、细边、投影，顶上作用域一条、底下提示一条浅一档
    searchPop: {
      position: "absolute" as const,
      backgroundColor: c.surface0,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: SEARCH.popRadius,
      overflow: "hidden" as const,
      shadowColor: SHADOW.color,
      shadowOpacity: 0.25,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
    },
    searchBar: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      flexWrap: "wrap" as const,
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 7,
      backgroundColor: c.surface1,
    },
    searchBarTop: { borderBottomWidth: 1, borderBottomColor: c.border },
    searchBarFoot: { borderTopWidth: 1, borderTopColor: c.border, justifyContent: "space-between" as const, gap: 8 },
    searchScope: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 5, borderWidth: 1, borderColor: "transparent" },
    searchScopeOn: { backgroundColor: p.accentTint, borderColor: p.accentBorder },
    searchScopeText: { color: p.mutedStrong, fontSize: 12 },
    searchScopeTextOn: { color: p.accentText, fontWeight: "600" as const },
    searchFoot: { color: c.foregroundMuted, fontSize: 11, lineHeight: 15, flexShrink: 1 },
    searchGroup: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, paddingHorizontal: 12, paddingTop: 7, paddingBottom: 3 },
    searchGroupName: { color: c.foregroundMuted, fontSize: 11.5, fontWeight: "600" as const, flexShrink: 1 },
    searchCurrent: { color: p.accentText, backgroundColor: p.accentTint, fontSize: 10.5, fontWeight: "600" as const, paddingHorizontal: 5, borderRadius: 4, overflow: "hidden" as const },
    // 一条结果：左边一道竖条，停着、悬停时浅底加主色竖条
    searchRow: { paddingHorizontal: 12, paddingVertical: 6, gap: 2, borderLeftWidth: 2.5, borderLeftColor: "transparent" },
    searchRowOn: { backgroundColor: c.surface2, borderLeftColor: p.accent },
    searchLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, minWidth: 0 },
    searchKind: { fontSize: 10.5, lineHeight: 15, fontWeight: "600" as const, paddingHorizontal: 5, borderRadius: 4, borderWidth: 1, overflow: "hidden" as const },
    searchKindIdea: { color: p.accentText, backgroundColor: p.accentTint, borderColor: "transparent" },
    searchKindReq: { color: p.infoText, backgroundColor: p.infoTint, borderColor: "transparent" },
    searchKindStep: { color: p.mutedStrong, backgroundColor: c.surface2, borderColor: c.border },
    searchTitle: { flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, lineHeight: 18, fontWeight: "500" as const },
    searchState: { color: p.mutedStrong, fontSize: 11, flexShrink: 0 },
    searchSub: { color: c.foregroundMuted, fontSize: 11.5, lineHeight: 16 },
    // 命中的词：警告色半透明底（跟浏览器的查找高亮一个意思；淡底 warningTint 只有 0.08，字里看不出来）
    searchMark: { backgroundColor: withAlpha(c.statusWarning, 0.34), color: c.foreground },
    searchEmpty: { color: c.foregroundMuted, fontSize: 13, textAlign: "center" as const, paddingVertical: 28, paddingHorizontal: 16 },
    // 手机总览：结果铺满顶栏下面
    searchSheet: { position: "absolute" as const, top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.surface0 },
    // 搜到的想法定位过去时闪的底
    ideaFlash: { backgroundColor: p.accentTintHover },
  };
}

type MakeStyles = typeof makeStyles;
export type Styles = ReturnType<MakeStyles>;
