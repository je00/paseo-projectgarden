// 附件预览的顶栏加正文：看板需求、步骤说明的居中大窗和手机全屏，提问卡开不了文件标签时的独立预览，都用这一份
// （外壳和作用域在 client/attachment-preview.tsx）。顶栏是图标、名字、类型大小，图集前后、排版和源码、复制、下载、关闭。
// 位图：原图按比例放进整块；iOS 外面包一层 react-native 自带的 ScrollView 给双指缩放（SDK 的那个外面有宿主的拖动手势层，会抢）。
// 交互小样：网页端和桌面应用进 client/web.ts 的沙盒帧（服务端注入策略）；手机原生端在 Paseo 0.20+ 用 SDK 的 HtmlFrame 装原文
// （不传 csp，用它默认的零外网策略）。SVG：网页端是图片；手机原生端 0.20+ 套一层底色跟主题的外壳进 HtmlFrame。
// PDF：网页端 DocumentFrame。文字：等宽、能选；Markdown 默认排版（client/parts.tsx PlainMarkdown），顶栏切「排版 / 源码」。
import { copyText, DocumentFrame, HtmlFrame, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, ScrollView as ZoomView, Text, View } from "react-native";
import {
  type AttachmentLike, formatSize, galleryOf, isDraftPath, isMarkdown, previewKind, previewMode, svgShell, TEXT_LIMIT,
} from "../shared/attachments";
import { AttachmentIcon, typeAndSize, useAttachmentScope } from "./attachment-cards";
import { useAttachmentLoader, usePreview } from "./attachments-store";
import { useI18n } from "./i18n";
import { PlainMarkdown } from "./parts";
import { FRAME_PAPER } from "./theme";
import { download, sandboxFrame } from "./web";

/** 宿主有没有 HtmlFrame（Paseo 0.20 起有；旧版具名导入是 undefined）：手机原生端拿它当能不能直看小样和 SVG 的记号。 */
export const HAS_HTML_FRAME = (HtmlFrame as unknown) !== undefined;

export function HeadButton({ icon, label, onPress, disabled }: { icon: string; label: string; onPress(): void; disabled?: boolean }) {
  const scope = useAttachmentScope()!;
  const color = disabled ? scope.theme.colors.foregroundMuted : scope.theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 6, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
        pressed ? { backgroundColor: scope.styles.p.pressTint } : null,
      ]}
    >
      <Icon name={icon} size={18} color={color} />
      {scope.compact ? null : <Text style={{ color, fontSize: 13 }}>{label}</Text>}
    </Pressable>
  );
}

export function useCopy() {
  const toast = useToast();
  const i18n = useI18n();
  return (text: string) =>
    copyText(text).then(
      () => toast.show(i18n.t("attachments.copied"), { variant: "success" }),
      () => toast.error(i18n.t("attachments.copyFailed")),
    );
}

/** 顶栏加正文。bare：画在宿主的 Modal 里（宿主自带名字和关闭），顶栏只写类型大小和按钮。 */
export function PreviewPane({ item, onShow, onClose, bare }: { item: AttachmentLike; onShow(item: AttachmentLike): void; onClose(): void; bare?: boolean }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const toast = useToast();
  const copy = useCopy();
  const load = useAttachmentLoader(scope.project, scope.web);
  const [source, setSource] = useState(false);
  const mode = previewMode(item.path, scope.web, scope.frame);
  // 取不到的（找不到、草稿不在这台机器上）不进图集
  const pool = scope.list.filter((other) => other.path === item.path || !scope.gone?.has(other.path));
  const gallery = mode === "image" ? galleryOf(pool.some((other) => other.path === item.path) ? pool : [item], scope.web) : [];
  const index = gallery.findIndex((other) => other.path === item.path);
  const markdown = mode === "text" && isMarkdown(item.path);
  const text = usePreview(scope.project, mode === "text" ? item : null, "plain", scope.web);
  const c = scope.theme.colors;
  const save = () =>
    load(item, "url").then(
      (loaded) => download(loaded.value, item.name),
      (caught: unknown) => toast.error(i18n.t("attachments.failed", { error: caught instanceof Error ? caught.message : String(caught) })),
    );
  const meta = isDraftPath(item.path) ? `${typeAndSize(item)} · ${i18n.t("attachments.draft")}` : typeAndSize(item);
  const bar = { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.border } as const;
  const tools = (
    <>
      {gallery.length > 1 ? (
        <>
          <HeadButton icon="ChevronLeft" label={i18n.t("attachments.prev")} disabled={index <= 0} onPress={() => onShow(gallery[index - 1]!)} />
          <Text style={scope.s.meta}>{i18n.t("attachments.position", { index: index + 1, count: gallery.length })}</Text>
          <HeadButton
            icon="ChevronRight"
            label={i18n.t("attachments.next")}
            disabled={index >= gallery.length - 1}
            onPress={() => onShow(gallery[index + 1]!)}
          />
        </>
      ) : null}
      {markdown ? (
        <HeadButton
          icon={source ? "BookOpen" : "Code"}
          label={i18n.t(source ? "attachments.rendered" : "attachments.source")}
          onPress={() => setSource(!source)}
        />
      ) : null}
      {text.data ? <HeadButton icon="Copy" label={i18n.t("attachments.copy")} onPress={() => void copy(text.data!.value)} /> : null}
      {scope.web ? <HeadButton icon="Download" label={i18n.t("attachments.download")} onPress={() => void save()} /> : null}
    </>
  );
  const head = bare ? (
    <View style={bar}>
      <Text numberOfLines={1} style={[scope.s.meta, { flex: 1 }]}>{meta}</Text>
      {tools}
    </View>
  ) : (
    <View style={bar}>
      <AttachmentIcon path={item.path} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={scope.s.name}>{item.name}</Text>
        <Text numberOfLines={1} style={scope.s.meta}>{meta}</Text>
      </View>
      {tools}
      <HeadButton icon="X" label={i18n.t("attachments.close")} onPress={onClose} />
    </View>
  );
  return (
    <>
      {head}
      <View style={{ flex: 1 }}>
        {mode === "text" ? (
          <TextBody state={text} markdown={markdown && !source} />
        ) : mode === "fallback" ? null : (
          <MediaBody key={item.path} item={item} mode={mode} />
        )}
      </View>
    </>
  );
}

function Waiting({ error, retry }: { error?: string; retry(): void }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>
      {error ? (
        <>
          <Text style={scope.s.muted}>{i18n.t("attachments.failed", { error })}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={scope.styles.ghost}>
            <Text style={scope.styles.ghostText}>{i18n.t("attachments.retry")}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <ActivityIndicator color={scope.styles.p.mutedStrong} />
          <Text style={scope.s.muted}>{i18n.t("attachments.loading")}</Text>
        </>
      )}
    </View>
  );
}

/** 图、交互小样、PDF。手机原生端的小样和 SVG 走 NativeFrame。 */
function MediaBody({ item, mode }: { item: AttachmentLike; mode: "image" | "frame" | "pdf" }) {
  const scope = useAttachmentScope()!;
  if (mode === "frame" && !scope.web) return <NativeFrame item={item} />;
  return <WebMedia item={item} mode={mode} />;
}

function WebMedia({ item, mode }: { item: AttachmentLike; mode: "image" | "frame" | "pdf" }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const { data, error, retry } = usePreview(scope.project, item, mode === "frame" ? "frame" : "url", scope.web);
  if (!data) return <Waiting error={error} retry={retry} />;
  if (mode === "image") {
    const image = (
      <Image
        accessibilityIgnoresInvertColors
        accessibilityLabel={item.name}
        source={{ uri: data.value }}
        resizeMode="contain"
        style={{ flex: 1, margin: 12 }}
      />
    );
    if (Platform.OS !== "ios") return image;
    return (
      <ZoomView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1 }}
        minimumZoomScale={1}
        maximumZoomScale={4}
        centerContent
        bouncesZoom
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
      >
        {image}
      </ZoomView>
    );
  }
  if (mode === "pdf") return <DocumentFrame url={data.value} />;
  return (
    <View style={{ flex: 1 }}>
      <Text style={[scope.s.meta, { paddingHorizontal: 12, paddingVertical: 6 }]}>{i18n.t("attachments.frameNote")}</Text>
      <View style={{ flex: 1 }}>{sandboxFrame(data.value, item.name, FRAME_PAPER)}</View>
    </View>
  );
}

/**
 * 手机原生端（Paseo 0.20+）的小样和 SVG：HtmlFrame 装原文。只有加载失败、被当成跳转换成空白时才出「重试」；
 * 小样自己脚本报错（比如用了被禁的存储）页面照样在，不打断。
 */
function NativeFrame({ item }: { item: AttachmentLike }) {
  const scope = useAttachmentScope()!;
  const { data, error, retry } = usePreview(scope.project, item, "raw", false);
  const [broken, setBroken] = useState(null as string | null);
  const [attempt, setAttempt] = useState(0);
  if (!data) return <Waiting error={error} retry={retry} />;
  if (broken) {
    return (
      <Waiting
        error={broken}
        retry={() => {
          setBroken(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  const html = previewKind(item.path) === "svg" ? svgShell(data.value, scope.theme.colors.surface0) : data.value;
  return (
    <HtmlFrame
      key={attempt}
      html={html}
      fill
      onError={(event) => {
        if (event.type === "load" || event.type === "navigation") setBroken(event.message);
      }}
    />
  );
}

/** 文字：等宽、能选；Markdown 排版时用 PlainMarkdown。截断时写明（网页端还说可以下载）。 */
// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type UsePreview = typeof usePreview;
type PreviewState = ReturnType<UsePreview>;

function TextBody({ state, markdown }: { state: PreviewState; markdown: boolean }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  if (!state.data) return <Waiting error={state.error} retry={state.retry} />;
  const size = formatSize(TEXT_LIMIT);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
      {state.data.truncated ? (
        <Text style={scope.s.muted}>{i18n.t(scope.web ? "attachments.truncatedDownload" : "attachments.truncated", { size })}</Text>
      ) : null}
      {markdown ? <PlainMarkdown>{state.data.value}</PlainMarkdown> : <Text selectable style={scope.s.mono}>{state.data.value}</Text>}
    </ScrollView>
  );
}
