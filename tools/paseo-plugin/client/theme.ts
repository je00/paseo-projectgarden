// 插件的主题色契约（docs/adr/0024）：界面所有颜色都从 Paseo 传进来的 11 个主题色直接取或按规则派生，不另起色相。
// 本文件不依赖 @getpaseo/plugin：将来脱离 Paseo 单独跑，只要声明一份同构的 ThemeColors 就能驱动整个界面。
// 例外只有两处，各在自己的文件里收口：项目首字头像 10 色（shared/icons.ts）、多条折线的数据色板（shared/figures.ts）。
// 本文件之外不写颜色字面量（tests/card-infra 的颜色卫生检查拦），阴影这类跟主题无关的固定值也放这里。

/** 跟 Paseo PluginTheme["colors"] 一一对应的 11 个色位。 */
export interface ThemeColors {
  surface0: string;
  surface1: string;
  surface2: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
  /**
   * 运行态蓝（docs/adr/0024）：Paseo 本体有、PluginTheme["colors"] 还没给的两个色位。给了就用（statusDotRunning 优先），
   * 没给照明暗用 PASEO_RUNNING 兜底。
   */
  statusInfo?: string;
  statusDotRunning?: string;
}

/**
 * Paseo 原生侧栏「会话在跑」那个蓝（statusDotRunning，浅色主题、深色主题各一个）：PluginTheme 暴露这个色位以前在这里镜像一份，
 * 只给「此刻有会话在跑」的元素用（主按钮、选中、静止的待开工照旧 accent）。等 Paseo SDK 暴露后删掉这份兜底。
 */
export const PASEO_RUNNING = { light: "#268ae0", dark: "#5caaf6" } as const;

type Rgb = [number, number, number];

/** 认 #rgb、#rrggbb、rgb()、rgba()；rgba 的透明度按叠在 under 上算。认不出给 null。 */
export function parseColor(color: string, under?: Rgb): Rgb | null {
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((x) => x + x).join("") : hex[1]!;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  }
  const fn = color.match(/rgba?\(([^)]+)\)/);
  if (!fn) return null;
  const parts = fn[1]!.split(",").map((x) => parseFloat(x));
  const rgb = parts.slice(0, 3) as Rgb;
  const alpha = parts[3];
  if (alpha === undefined || !under) return rgb;
  return rgb.map((v, i) => v * alpha + under[i]! * (1 - alpha)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** 两色的 WCAG 对比度：bg 带透明度时叠在 page 上算，fg 带透明度时叠在 bg 上算；认不出的颜色给 null。 */
export function contrast(fg: string, bg: string, page?: string): number | null {
  const base = page ? parseColor(page) ?? undefined : undefined;
  const b = parseColor(bg, base);
  const f = b ? parseColor(fg, b) : null;
  if (!f || !b) return null;
  const [hi, lo] = [luminance(f), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** 把颜色 a 往 b 混 t（0 到 1）出不透明的十六进制色；认不出的写法原样给 a。 */
export function mix(a: string, b: string, t: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return a;
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** 颜色加透明度；认不出的颜色原样返回。 */
export function withAlpha(color: string, alpha: number): string {
  const rgb = parseColor(color);
  return rgb ? `rgba(${rgb.map(Math.round).join(", ")}, ${alpha})` : color;
}

/** 颜色暗不暗（看底色是深色主题还是浅色主题）；认不出当浅色。 */
export function isDark(color: string): boolean {
  const rgb = parseColor(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/**
 * 叠在 bg（bg 透明时再叠在 page 上）上可读的 color：对比度够 min 原样给；不够就往 ink 二分混色，
 * 混到刚好够 min（沿同一色相提亮或压深）。混到 ink 本身还不够就给 ink。
 */
export function readableOn(color: string, bg: string, page: string, ink: string, min = 4.5): string {
  if ((contrast(color, bg, page) ?? 0) >= min) return color;
  let lo = 0;
  let hi = 1;
  let best = ink;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mix(color, ink, mid);
    if ((contrast(candidate, bg, page) ?? 0) >= min) {
      best = candidate;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

/** 压在状态色实底 bg 上的字：surface0 和 foreground 里对比度高的那个（不写死白字）。 */
export function onSolid(bg: string, c: Pick<ThemeColors, "surface0" | "foreground">): string {
  return (contrast(c.surface0, bg) ?? 0) >= (contrast(c.foreground, bg) ?? 0) ? c.surface0 : c.foreground;
}

/** 跟主题无关的固定值：浮层投影的颜色、拎起来那行的投影（网页端 boxShadow）。 */
export const SHADOW = { color: "#000000", lift: "0 4px 14px rgba(0,0,0,0.28)" } as const;

/** 自绘看图浮窗（client/attachment-lightbox.tsx，宿主原生浮窗开不了时）：跟宿主浮窗一样不随主题的暗底、浅字、半透明顶栏。 */
export const VIEWER = {
  scrim: "rgba(0, 0, 0, 0.92)",
  bar: "rgba(24, 27, 26, 0.86)",
  barBorder: "rgba(255, 255, 255, 0.14)",
  ink: "#fafafa",
  muted: "#a1a5a4",
  press: "rgba(255, 255, 255, 0.14)",
} as const;

/**
 * 卡内超长图底缘的渐隐（高 76，底色 surface1 透明度 0 → 0.92（72% 处）→ 1）：网页端认 backgroundImage，原生端认
 * experimental_backgroundImage，两个都给。多层半透明叠放在深色下有条纹，不用。
 */
export function fadeStyle(base: string): { backgroundImage: string; experimental_backgroundImage: string } {
  const gradient = `linear-gradient(to bottom, ${withAlpha(base, 0)}, ${withAlpha(base, 0.92)} 72%, ${withAlpha(base, 1)})`;
  return { backgroundImage: gradient, experimental_backgroundImage: gradient };
}

/** 交互小样帧的纸色：小样自己没写底色时照浏览器默认的白底看，深色主题下也不透出看板的深底（client/web.ts sandboxFrame）。 */
export const FRAME_PAPER = "#ffffff";

/** 从 11 色（加可选的运行蓝）派生的语义色板：组件只从这里（或 ThemeColors 本身）取色。 */
export interface Palette {
  // ---- 中性 ----
  /** 进度条、柱图没走到的那截，骨架块：比 surface1 深一层的中性灰。 */
  gray: string;
  /** 未开始、其他这类组头的灰点，空心框的描边（单选框、复选框、想法勾选框）。 */
  dotMuted: string;
  /** 项目时间轴空段图标：次要字色向页面底色混柔，比 dotMuted 淡一档、不带色相，让有东西的段跳出来。只给时间轴空段用。 */
  stageMuted: string;
  /** 比主题灰字深一档的次要字：选中行（surface2）上灰字不够 4.5 时用它，档位签、名签的字也用它。 */
  mutedStrong: string;
  /** 领不了的「已细化」、需求没澄清的「已登记」：中性底、明显的灰描边（对页面 ≥ 2）、深灰字，不带色相。 */
  blockedTint: string;
  blockedLine: string;
  blockedText: string;
  /** 三格难度图标：没亮的空柱，简单、中等两档中性灰，困难主字色满格；困难难度签的字、淡底、描边。 */
  levelDim: string;
  levelEasy: string;
  levelMid: string;
  levelHard: string;
  hardText: string;
  hardTint: string;
  hardLine: string;
  /** 小图标按钮按下那一下的底（比悬停的 surface2 再深一档）。 */
  pressTint: string;

  // ---- 主题主色：交互、主按钮、选中、可派、静止的待开工、依赖图高亮链 ----
  /** 实心的点、块、竖条、转圈、主按钮底；上面的字用 accentForeground。 */
  accent: string;
  accentForeground: string;
  /** 主题主色系的字和细线：在 surface0、surface1 和淡底上都 ≥ 4.5。 */
  accentText: string;
  accentBorder: string;
  accentTint: string;
  accentTintHover: string;
  accentTintPress: string;
  accentHalo: string;

  // ---- 运行蓝：此刻有会话在跑（转圈、在跑的字和点、段头转圈），跟 Paseo 侧栏一个蓝 ----
  /** 转圈、在跑的实心点。 */
  info: string;
  /** 在跑的字：在 surface0、surface1、surface2 和淡底上都 ≥ 4.5。 */
  infoText: string;
  infoTint: string;
  /** 运行态小按钮（项目栏头「规划中」）悬停的底。 */
  infoTintHover: string;
  infoBorder: string;
  infoHalo: string;

  // ---- 成功：已部署、走过、健康 ----
  success: string;
  successText: string;
  successTint: string;
  successBorder: string;
  successLine: string;
  successHalo: string;

  // ---- 已合并、等部署：浅一档的成功色 ----
  /** 只给三段进度条中间那段和进度悬停图例：比 success 浅一档，跟满成功色和中性灰都分得开（对页面不到 4.5，单独画会发灰）。 */
  mergedBar: string;
  /** 已合并、等部署的字，以及独立的图形件（时间轴嫩芽、圆点、方块、竖条）：对页面 ≥ 4.5。 */
  mergedText: string;
  mergedTint: string;
  mergedBorder: string;
  mergedHalo: string;

  // ---- 部署、发布都开时的三阶绿：待部署浅绿、待发布中绿、已落地满绿（success、successText） ----
  /** 待部署的字和独立图形件（图标、圆点、竖条）：在页面、卡片、选中行和 deployTint 叠在这三种底上都 ≥ 4.5。 */
  deployText: string;
  /** 待部署的淡底（比 mergedTint 再淡一档）。 */
  deployTint: string;
  /** 只给四段进度条的待部署段：比 releaseBar 浅一档（对页面约 2，单独画发灰，独立图形用 deployText）。 */
  deployBar: string;
  /** 待发布的字和独立图形件：在页面、卡片、选中行和 mergedTint 叠在这三种底上都 ≥ 4.5。 */
  releaseText: string;
  /** 只给四段进度条的待发布段：夹在 deployBar 和 success 之间，相邻两段对比 ≥ 1.45（段间另画 1px 分隔）。 */
  releaseBar: string;

  // ---- 警告：待你处理、异常、同波范围重叠 ----
  warning: string;
  warningText: string;
  warningTint: string;
  warningBorder: string;
  warningHalo: string;
  /** 压在 warning 实底（数字角标）上的字。 */
  warningOnSolid: string;

  // ---- 危险：错误、无效配置、危险操作 ----
  danger: string;
  dangerText: string;
  dangerTint: string;
  dangerBorder: string;
  /** 压在 danger 实底（要点第二下的危险按钮）上的字。 */
  dangerOnSolid: string;
}

/** 11 色派生出整张语义色板。 */
export function derivePalette(c: ThemeColors): Palette {
  const dark = isDark(c.surface0);
  const ink = c.foreground;
  // 淡底上的字：淡底叠在卡片（surface1）和选中行（surface2）上都够，在页面（surface0）上也够
  const textOn = (color: string, tint: string) =>
    readableOn(readableOn(readableOn(color, tint, c.surface1, ink), tint, c.surface2, ink), c.surface0, c.surface0, ink);

  const accentTint = withAlpha(c.accent, dark ? 0.14 : 0.08);
  const accentTintHover = withAlpha(c.accent, dark ? 0.22 : 0.14);
  const accentText = textOn(readableOn(c.accent, accentTintHover, c.surface1, ink), accentTint);

  const info = c.statusDotRunning ?? c.statusInfo ?? (dark ? PASEO_RUNNING.dark : PASEO_RUNNING.light);
  const infoTint = withAlpha(info, dark ? 0.14 : 0.08);
  const infoTintHover = withAlpha(info, dark ? 0.22 : 0.14);
  // 运行蓝的字：悬停淡底、淡底叠在卡片、选中行上和页面上都够，选中行本身（surface2）上也够
  const infoText = readableOn(textOn(readableOn(info, infoTintHover, c.surface1, ink), infoTint), c.surface2, c.surface0, ink);

  const successTint = withAlpha(c.statusSuccess, dark ? 0.16 : 0.11);
  const mergedTint = withAlpha(c.statusSuccess, dark ? 0.1 : 0.07);
  const deployTint = withAlpha(c.statusSuccess, dark ? 0.07 : 0.05);
  const warningTint = withAlpha(c.statusWarning, dark ? 0.13 : 0.08);
  const dangerTint = withAlpha(c.statusDanger, dark ? 0.14 : 0.08);
  const mutedStrong = readableOn(c.foregroundMuted, c.surface2, c.surface0, ink);
  const blockedLine = readableOn(c.border, c.surface0, c.surface0, ink, 2.2);

  return {
    gray: dark ? mix(c.surface2, c.border, 0.4) : mix(c.border, c.surface2, 0.5),
    dotMuted: c.foregroundMuted,
    stageMuted: mix(c.foregroundMuted, c.surface0, dark ? 0.45 : 0.36),
    mutedStrong,
    blockedTint: c.surface2,
    blockedLine,
    blockedText: mutedStrong,
    levelDim: c.border,
    levelEasy: mix(c.foregroundMuted, c.border, 0.32),
    levelMid: c.foregroundMuted,
    levelHard: c.foreground,
    hardText: c.foreground,
    hardTint: c.surface2,
    hardLine: blockedLine,
    pressTint: withAlpha(c.foreground, dark ? 0.12 : 0.08),

    accent: c.accent,
    accentForeground: c.accentForeground,
    accentText,
    accentBorder: withAlpha(accentText, dark ? 0.42 : 0.34),
    accentTint,
    accentTintHover,
    accentTintPress: withAlpha(c.accent, dark ? 0.32 : 0.22),
    accentHalo: withAlpha(c.accent, dark ? 0.28 : 0.18),

    info,
    infoText,
    infoTint,
    infoTintHover,
    infoBorder: withAlpha(infoText, dark ? 0.42 : 0.34),
    infoHalo: withAlpha(info, dark ? 0.28 : 0.18),

    success: c.statusSuccess,
    successText: textOn(c.statusSuccess, successTint),
    successTint,
    successBorder: withAlpha(c.statusSuccess, dark ? 0.55 : 0.45),
    successLine: withAlpha(c.statusSuccess, dark ? 0.45 : 0.5),
    successHalo: withAlpha(c.statusSuccess, dark ? 0.22 : 0.16),

    mergedBar: mix(c.statusSuccess, c.surface1, dark ? 0.48 : 0.46),
    mergedText: textOn(c.statusSuccess, mergedTint),
    mergedTint,
    mergedBorder: withAlpha(c.statusSuccess, dark ? 0.4 : 0.32),
    mergedHalo: withAlpha(c.statusSuccess, dark ? 0.16 : 0.12),

    // 三阶字色往次要字色混（待部署混一半、待发布混四分之一）再托到 4.5；三档彼此很近，区分靠图标和文字
    deployText: textOn(mix(c.statusSuccess, c.foregroundMuted, 0.5), deployTint),
    deployTint,
    deployBar: mix(c.statusSuccess, c.surface1, dark ? 0.66 : 0.56),
    releaseText: textOn(mix(c.statusSuccess, c.foregroundMuted, 0.25), mergedTint),
    releaseBar: mix(c.statusSuccess, c.surface1, dark ? 0.42 : 0.26),

    warning: c.statusWarning,
    warningText: textOn(c.statusWarning, warningTint),
    warningTint,
    warningBorder: withAlpha(c.statusWarning, dark ? 0.45 : 0.36),
    warningHalo: withAlpha(c.statusWarning, dark ? 0.24 : 0.18),
    warningOnSolid: onSolid(c.statusWarning, c),

    danger: c.statusDanger,
    dangerText: textOn(c.statusDanger, dangerTint),
    dangerTint,
    dangerBorder: withAlpha(c.statusDanger, dark ? 0.45 : 0.36),
    dangerOnSolid: onSolid(c.statusDanger, c),
  };
}
