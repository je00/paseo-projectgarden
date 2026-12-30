// 附件的卡片：正文里的图卡、紧凑预览卡（汇总区、提问卡的文件行也是它）、需求页汇总的网格瓦片、占位条，和它们共用的作用域
// （哪个项目、本页有哪些附件、点开交给谁）。作用域和全屏预览由 client/attachment-preview.tsx AttachmentScope 提供。
// 卡片用 client/card.tsx 的那一套；颜色只取主题和色板。
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { ActivityIndicator, Image, type LayoutChangeEvent, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import {
  type AttachmentLike, drawsInline, formatSize, imageFrame, isDraftPath, opensLightbox, type PathSet, type PreviewKind, previewKind, previewMode,
  type PreviewMode, typeLabel,
} from "../shared/attachments";
import { usePreview } from "./attachments-store";
import { cardStyle } from "./card";
import { type I18n, useI18n } from "./i18n";
import type { Styles } from "./style";
import { fadeStyle } from "./theme";
import { measureImage } from "./web";

export interface AttachmentScopeValue {
  project: string;
  /** 本页的附件（汇总区画的、灯箱图集照它前后切）。 */
  list: readonly AttachmentLike[];
  /** 正文里的引用按路径先在这里找：本页的加上同一项目别处的。 */
  known: ReadonlyMap<string, AttachmentLike>;
  styles: Styles;
  theme: PluginTheme;
  compact: boolean;
  /** 网页端（含桌面应用、手机浏览器）；不是的就是手机应用（原生端）。 */
  web: boolean;
  /** 手机原生端能直看小样和 SVG（Paseo 0.20+ 有 HtmlFrame）。 */
  frame: boolean;
  s: AttachmentStyles;
  /** 点开预览：灯箱、帧、阅读器，或原生端的说明抽屉。group 是看图浮窗里能前后切的那一组，不给只看这一张。 */
  open(item: AttachmentLike, group?: readonly AttachmentLike[]): void;
  /** 已知取不到的（找不到、草稿不在这台机器上）：图集跳过。 */
  gone?: PathSet;
  /** 画在宿主的弹窗里（窄屏的提问卡详情）：预览用宿主的 Modal。RN 的 Modal 叠在宿主弹层里，网页端会一直重画、整页卡死。 */
  hosted?: boolean;
  /** 正在导出、等着开文件标签的（提问卡）：那一条显示忙态、不能再点。 */
  busy?: PathSet;
  /** 点开进内置文件标签（提问卡，Paseo 0.19+ 且有会话的工作区）：右边的字跟着换。 */
  tab?: boolean;
  /** 提问卡：图片点开进看图浮窗（client/attachment-lightbox.tsx），右边写「查看大图」；别的照 tab。 */
  lightbox?: boolean;
}

export const AttachmentContext = createContext(null as AttachmentScopeValue | null);

/** 有作用域就给（BoardMarkdown 照它决定要不要切段混排），没有是 null。 */
export function useAttachmentScope(): AttachmentScopeValue | null {
  return useContext(AttachmentContext);
}

function useScope(): AttachmentScopeValue {
  const scope = useContext(AttachmentContext);
  if (!scope) throw new Error("AttachmentScope missing");
  return scope;
}

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type MakeAttachmentStyles = typeof attachmentStyles;
export type AttachmentStyles = ReturnType<MakeAttachmentStyles>;

export function attachmentStyles(styles: Styles, theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  const p = styles.p;
  const chip = { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, flexShrink: 0 };
  return StyleSheet.create({
    iconBox: { width: 32, height: 32, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: c.surface2, flexShrink: 0 },
    row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 12, minHeight: 48 },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    titleLine: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    name: { color: c.foreground, fontSize: 14, fontWeight: "500", flexShrink: 1 },
    meta: { color: c.foregroundMuted, fontSize: 12, lineHeight: 17 },
    action: { color: p.accentText, fontSize: 13, fontWeight: "500", flexShrink: 0 },
    typeChip: { ...chip, backgroundColor: c.surface2 },
    typeChipText: { color: p.mutedStrong, fontSize: 11, fontWeight: "600" },
    mockChip: { ...chip, backgroundColor: p.accentTint },
    mockChipText: { color: p.accentText, fontSize: 11, fontWeight: "600" },
    draftChip: { ...chip, backgroundColor: p.warningTint, borderWidth: 1, borderColor: p.warningBorder },
    draftChipText: { color: p.warningText, fontSize: 11, fontWeight: "600" },
    notice: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderWidth: 1, borderStyle: "dashed", borderColor: c.border, borderRadius: 8 },
    noticeText: { flex: 1, color: c.foregroundMuted, fontSize: 13, lineHeight: 19 },
    imageBox: { backgroundColor: c.surface2, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    foot: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, borderTopWidth: 1, borderTopColor: c.border },
    fullRow: { width: "100%", alignItems: "flex-start" },
    fade: { position: "absolute", left: 0, right: 0, bottom: 0, height: FADE_HEIGHT, alignItems: "center", justifyContent: "flex-end", paddingBottom: 10 },
    expandBar: { alignItems: "center", padding: 8, borderTopWidth: 1, borderStyle: "dashed", borderTopColor: c.border },
    expand: {
      flexDirection: "row", alignItems: "center", gap: 5, minHeight: 30, paddingHorizontal: 12, borderRadius: 999,
      backgroundColor: c.surface0, borderWidth: 1, borderColor: c.border,
    },
    expandText: { color: c.foreground, fontSize: 12, fontWeight: "600" },
    footLabel: { color: c.foreground, fontSize: 13, fontWeight: "600" },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    tile: { width: compact ? "48%" : "31.5%", flexGrow: 0 },
    tilePreview: { height: compact ? 84 : 96, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    tileBadge: { position: "absolute", top: 6, left: 6 },
    tileText: { paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
    mono: { color: c.foreground, fontSize: 12, lineHeight: 18, fontFamily: "monospace" },
    muted: { color: c.foregroundMuted, fontSize: 13, lineHeight: 19 },
  });
}

const ICONS: Record<PreviewKind, string> = {
  bitmap: "Image",
  svg: "Image",
  mockup: "AppWindow",
  pdf: "FileText",
  text: "FileCode",
};

export function AttachmentIcon({ path, size = 16, missing }: { path: string; size?: number; missing?: boolean }) {
  const { s, styles } = useScope();
  return (
    <View style={s.iconBox}>
      <Icon name={missing ? "FileX" : ICONS[previewKind(path)]} size={size} color={styles.p.mutedStrong} />
    </View>
  );
}

/** 类型胶囊：小样用主色浅底写「交互小样」，别的写扩展名。 */
export function TypeChip({ path }: { path: string }) {
  const { s } = useScope();
  const i18n = useI18n();
  const mockup = previewKind(path) === "mockup";
  return (
    <View style={mockup ? s.mockChip : s.typeChip}>
      <Text style={mockup ? s.mockChipText : s.typeChipText}>{mockup ? i18n.t("attachments.mockup") : typeLabel(path)}</Text>
    </View>
  );
}

/** 「草稿」胶囊（只在本机的 draft: 附件，警告浅底）；正式附件不画。 */
export function DraftChip({ path }: { path: string }) {
  const { s } = useScope();
  const i18n = useI18n();
  if (!isDraftPath(path)) return null;
  return (
    <View style={s.draftChip}>
      <Text style={s.draftChipText}>{i18n.t("attachments.draft")}</Text>
    </View>
  );
}

export function actionLabel(i18n: I18n, mode: PreviewMode): string {
  return `${i18n.t(`attachments.action.${mode}`)} ›`;
}

/**
 * 右边的「预览 ›」这类：提问卡里进看图浮窗的写「查看大图 ›」，进文件标签的写「新标签打开 ›」，窄屏「全屏看 ›」。
 * shape：提问卡里直览的文字另有说法。
 */
export function openLabel(i18n: I18n, scope: AttachmentScopeValue, item: AttachmentLike, shape: "row" | "image" | "text" = "row"): string {
  if (scope.lightbox && opensLightbox(item.path, scope.web)) return `${i18n.t("attachments.viewFull")} ›`;
  if (scope.tab) return `${i18n.t(scope.compact ? "attachments.tab.full" : `attachments.tab.${shape === "text" ? "text" : "row"}`)} ›`;
  return actionLabel(i18n, shape === "image" ? "image" : previewMode(item.path, scope.web, scope.frame));
}

/** 右边那一格：导出中是转圈，平常是字。 */
export function OpenAction({ item, shape }: { item: AttachmentLike; shape?: "row" | "image" | "text" }) {
  const scope = useScope();
  const i18n = useI18n();
  if (scope.busy?.has(item.path)) return <ActivityIndicator size="small" color={scope.styles.p.accentText} />;
  return <Text style={scope.s.action}>{openLabel(i18n, scope, item, shape)}</Text>;
}

/** 「PNG · 420 KB」。 */
export function typeAndSize(item: AttachmentLike): string {
  return `${typeLabel(item.path)} · ${formatSize(item.size)}`;
}

/**
 * 一行附件：图标、名字加胶囊、下面一行灰字，右边「预览 ›」这类。正文里的紧凑预览卡（boxed，下面一行写路径和大小）、
 * 汇总区和提问卡的文件行都是它；整行能点，手机上至少 44 高。
 */
export function AttachmentRow({ item, title, sub, boxed }: { item: AttachmentLike; title?: string; sub?: string; boxed?: boolean }) {
  const scope = useScope();
  const i18n = useI18n();
  const busy = !!scope.busy?.has(item.path);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title || item.name} ${openLabel(i18n, scope, item)}`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={() => scope.open(item)}
      style={[boxed ? cardStyle(scope.styles) : null, scope.s.row]}
    >
      <AttachmentIcon path={item.path} />
      <View style={scope.s.rowText}>
        <View style={scope.s.titleLine}>
          <Text numberOfLines={1} style={scope.s.name}>{title || item.name}</Text>
          <DraftChip path={item.path} />
          <TypeChip path={item.path} />
        </View>
        <Text numberOfLines={1} style={scope.s.meta}>{sub ?? `${item.path} · ${formatSize(item.size)}`}</Text>
      </View>
      <OpenAction item={item} />
    </Pressable>
  );
}

/** 虚线占位条：已清理的附件、找不到的引用、换了机器的草稿。 */
export function NoticeBar({ icon = "Info", text, detail }: { icon?: string; text: string; detail?: string }) {
  const { s, styles } = useScope();
  return (
    <View style={s.notice}>
      <Icon name={icon} size={16} color={styles.p.mutedStrong} />
      <Text style={s.noticeText}>
        {text}
        {detail ? <Text style={s.mono}>{`  ${detail}`}</Text> : null}
      </Text>
    </View>
  );
}

/** 网格瓦片里的图：填满、裁边（cover）。 */
export function AttachmentImage({ item }: { item: AttachmentLike }) {
  const scope = useScope();
  const { data, error, retry } = usePreview(scope.project, item, "url", scope.web);
  return (
    <View style={[scope.s.imageBox, { flex: 1, alignSelf: "stretch" }]}>
      {error ? <Retry error={error} retry={retry} /> : !data ? <ActivityIndicator color={scope.styles.p.mutedStrong} /> : (
        <Image accessibilityIgnoresInvertColors accessibilityLabel={item.name} source={{ uri: data.value }} resizeMode="cover" style={{ width: "100%", height: "100%" }} />
      )}
    </View>
  );
}

function Retry({ error, retry }: { error: string; retry(): void }) {
  const scope = useScope();
  const i18n = useI18n();
  return (
    <Pressable accessibilityRole="button" onPress={retry} style={{ padding: 12 }}>
      <Text style={scope.s.muted}>{`${i18n.t("attachments.failed", { error })} · ${i18n.t("attachments.retry")}`}</Text>
    </Pressable>
  );
}

type Size = { width: number; height: number };
/** 量不出的照浏览器的默认 300×150。 */
const FALLBACK_SIZE: Size = { width: 300, height: 150 };

/** 按地址量图的原始宽高：网页端 client/web.ts measureImage，原生端 Image.getSize；量到前是 null。 */
export function useNaturalSize(url: string | undefined): Size | null {
  const [size, setSize] = useState(null as (Size & { url: string }) | null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const done = (width: number, height: number) => live && setSize({ url, width, height });
    const fail = () => done(FALLBACK_SIZE.width, FALLBACK_SIZE.height);
    const measuring = measureImage(url);
    if (measuring) measuring.then((got) => done(got.width, got.height), fail);
    else Image.getSize(url, (width, height) => (width > 0 && height > 0 ? done(width, height) : fail()), fail);
    return () => {
      live = false;
    };
  }, [url]);
  return size?.url === url ? size : null;
}

/** 量到图之前占的高。 */
const PENDING_HEIGHT = 160;
const FADE_HEIGHT = 76;

/**
 * 卡内清晰图（提问卡的直览图、正文里的图卡共用）：尺寸照 shared/attachments.ts imageFrame，卡框贴着图；超长的从顶上截到限高，
 * 底缘渐隐加「展开全图」，展开后按钮挪到图下的静态条里写「收起」。图、展开收起、底栏是并列的三个按钮，不互相嵌套；
 * 点图和底栏都是 scope.open，展开收起只原地换高。available：容器量好的可用宽（还没量到给 0，先占整行）。
 */
export function ClearImage({ item, available, label, children }: { item: AttachmentLike; available: number; label: string; children: ReactNode }) {
  const scope = useScope();
  const i18n = useI18n();
  const { data, error, retry } = usePreview(scope.project, item, "url", scope.web);
  const natural = useNaturalSize(data?.value);
  const [expanded, setExpanded] = useState(false);
  const frame = natural && available > 0 ? imageFrame(natural, available, scope.compact, previewKind(item.path) === "svg") : null;
  const clipped = !!frame?.clip && !expanded;
  const s = scope.s;
  let body: ReactNode;
  if (error) body = <View style={[s.imageBox, { height: PENDING_HEIGHT }]}><Retry error={error} retry={retry} /></View>;
  else if (!data || !frame) body = <View style={[s.imageBox, { height: PENDING_HEIGHT }]}><ActivityIndicator color={scope.styles.p.mutedStrong} /></View>;
  else {
    const toggle = (
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={s.expand}>
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={scope.theme.colors.foreground} />
        <Text style={s.expandText}>{i18n.t(expanded ? "attachments.collapse" : "attachments.expand")}</Text>
      </Pressable>
    );
    body = (
      <>
        <View style={{ height: clipped ? frame.clip! : frame.height, overflow: "hidden", alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label || item.name} ${openLabel(i18n, scope, item, "image")}`}
            onPress={() => scope.open(item)}
            style={{ width: frame.width, height: frame.height }}
          >
            <Image accessibilityIgnoresInvertColors source={{ uri: data.value }} resizeMode="contain" style={{ width: frame.width, height: frame.height }} />
          </Pressable>
          {clipped ? (
            <View pointerEvents="box-none" style={[s.fade, fadeStyle(scope.theme.colors.surface1) as ViewStyle]}>
              {toggle}
            </View>
          ) : null}
        </View>
        {frame.clip && expanded ? <View style={s.expandBar}>{toggle}</View> : null}
      </>
    );
  }
  return (
    <View style={frame?.half ? null : s.fullRow}>
      <View style={[cardStyle(scope.styles), { width: frame ? frame.card : "100%" }]}>
        {body}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label || item.name} ${openLabel(i18n, scope, item, "image")}`}
          onPress={() => scope.open(item)}
          style={s.foot}
        >
          {children}
        </Pressable>
      </View>
    </View>
  );
}

/** 量容器的可用宽（一次，变了再报）：卡内清晰图照它排。 */
export function useAvailableWidth(): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, (event) => setWidth(Math.floor(event.nativeEvent.layout.width))];
}

/** 正文里的图卡：清晰图加底栏「替代文字 · 文件名　查看大图 ›」；原生端的大图、SVG 出紧凑预览卡，点了再取。 */
export function ImageCard({ item, label }: { item: AttachmentLike; label: string }) {
  const scope = useScope();
  const i18n = useI18n();
  const [available, measure] = useAvailableWidth();
  if (!drawsInline(item, scope.web)) {
    const large = previewMode(item.path, scope.web, scope.frame) === "image";
    return <AttachmentRow boxed item={item} title={label} sub={large ? i18n.t("attachments.large", { size: formatSize(item.size) }) : undefined} />;
  }
  return (
    <View onLayout={measure}>
      <ClearImage item={item} available={available} label={label}>
        <Text numberOfLines={1} style={{ flex: 1 }}>
          {label ? <Text style={scope.s.footLabel}>{`${label} · `}</Text> : null}
          <Text style={scope.s.meta}>{item.name}</Text>
        </Text>
        <Text style={scope.s.action}>{actionLabel(i18n, "image")}</Text>
      </ClearImage>
    </View>
  );
}

/** 需求页汇总的网格瓦片：上面一块看样子（图直接画，小样画图标加「交互小样」胶囊），下面名字和「PNG · 420 KB」。 */
export function AttachmentTile({ item }: { item: AttachmentLike }) {
  const scope = useScope();
  const i18n = useI18n();
  const mockup = previewKind(item.path) === "mockup";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name} ${actionLabel(i18n, previewMode(item.path, scope.web, scope.frame))}`}
      onPress={() => scope.open(item)}
      style={[cardStyle(scope.styles), scope.s.tile]}
    >
      <View style={scope.s.tilePreview}>
        {drawsInline(item, scope.web) ? (
          <AttachmentImage item={item} />
        ) : (
          <Icon name={ICONS[previewKind(item.path)]} size={28} color={scope.styles.p.mutedStrong} />
        )}
        {mockup ? (
          <View style={scope.s.tileBadge}>
            <TypeChip path={item.path} />
          </View>
        ) : null}
      </View>
      <View style={scope.s.tileText}>
        <Text numberOfLines={1} style={scope.s.name}>{item.name}</Text>
        <Text numberOfLines={1} style={scope.s.meta}>{typeAndSize(item)}</Text>
      </View>
    </Pressable>
  );
}
