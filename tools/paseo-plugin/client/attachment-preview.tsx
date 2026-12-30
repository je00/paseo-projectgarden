// 附件的作用域和点开后的预览外壳（顶栏和正文在 client/attachment-pane.tsx）。宿主的 Modal 在桌面上只有约 520 宽，所以平常不用它：
// 桌面网页端是居中的大弹窗（client/dialog.tsx，宽约 90%、最多 1160，高 88%，顶上让开桌面应用的红绿灯）；
// 窄屏和手机是 RN 自带的 Modal 铺满全屏，原生端自己让出状态栏。一定有看得见的关闭按钮（网页端点过帧里之后 Esc 关不掉）。
// 画在宿主弹窗里的（hosted，窄屏的提问卡详情）用宿主的 Modal：RN 的 Modal 叠在宿主弹层里，网页端会一直重画、整页卡死。
// 手机应用里打不开的（PDF；Paseo 0.20 之前还有 SVG、小样）改出宿主的底部抽屉：一句说明、「查看预览图」（同一需求或步名下有位图时）、「复制路径」。
// 提问卡的作用域给了 lightbox：位图（网页端还有 SVG）点开进看图浮窗（client/attachment-lightbox.tsx），同一时间只开一张；
// 别的给了 opener 先试内置文件标签（client/attachment-open.ts），开不了才出这里的预览。
import type { PluginTheme } from "@getpaseo/plugin";
import { Modal } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Modal as NativeModal, Platform, Pressable, SafeAreaView, StatusBar, Text, View } from "react-native";
import {
  type AttachmentLike, formatSize, galleryOf, opensLightbox, parseAttachmentPath, type PathSet, previewKind, previewMode,
} from "../shared/attachments";
import { AttachmentContext, AttachmentIcon, attachmentStyles, type AttachmentScopeValue, useAttachmentScope } from "./attachment-cards";
import { Lightbox } from "./attachment-lightbox";
import { HAS_HTML_FRAME, PreviewPane, useCopy } from "./attachment-pane";
import { WideDialog } from "./dialog";
import { useI18n } from "./i18n";
import type { Styles } from "./style";

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type Opened = boolean;

/**
 * 需求说明、步骤说明、提问卡里包一层：里面的卡片、正文混排从这里知道项目、本页附件，点开的预览也挂在这里。
 * known 不给就只认 list。gone：已知取不到的，图集跳过。opener：先试别的打开方式，回 false 再出预览。
 * lightbox（提问卡）：图片点开进看图浮窗，开着时再点别的图不理。
 */
export function AttachmentScope({
  project,
  list,
  known,
  gone,
  hosted,
  busy,
  tab,
  lightbox,
  opener,
  styles,
  theme,
  compact,
  children,
}: {
  project: string;
  list: readonly AttachmentLike[];
  known?: ReadonlyMap<string, AttachmentLike>;
  gone?: PathSet;
  hosted?: boolean;
  busy?: PathSet;
  tab?: boolean;
  lightbox?: boolean;
  opener?: (item: AttachmentLike) => Promise<Opened>;
  styles: Styles;
  theme: PluginTheme;
  compact: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(null as AttachmentLike | null);
  const [viewing, setViewing] = useState(null as { item: AttachmentLike; group?: readonly AttachmentLike[] } | null);
  const stopViewing = useCallback(() => setViewing(null), []);
  const web = Platform.OS === "web";
  const frame = !web && HAS_HTML_FRAME;
  const s = useMemo(() => attachmentStyles(styles, theme, compact), [styles, theme, compact]);
  const value = useMemo<AttachmentScopeValue>(
    () => ({
      project,
      list,
      known: known ?? new Map(list.map((item) => [item.path, item])),
      styles,
      theme,
      compact,
      web,
      frame,
      s,
      open: (item, group) => {
        if (lightbox && opensLightbox(item.path, web)) setViewing((open) => open ?? { item, group });
        else if (opener) void opener(item).then((done) => done || setShown(item));
        else setShown(item);
      },
      gone,
      hosted,
      busy,
      tab,
      lightbox,
    }),
    [project, list, known, gone, hosted, busy, tab, lightbox, opener, styles, theme, compact, web, frame, s],
  );
  return (
    <AttachmentContext.Provider value={value}>
      {children}
      {shown ? <PreviewHost item={shown} onShow={setShown} onClose={() => setShown(null)} /> : null}
      {viewing ? <Lightbox item={viewing.item} group={viewing.group} onClose={stopViewing} /> : null}
    </AttachmentContext.Provider>
  );
}

function PreviewHost({ item, onShow, onClose }: { item: AttachmentLike; onShow(item: AttachmentLike): void; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const mode = previewMode(item.path, scope.web, scope.frame);
  if (mode === "fallback") return <FallbackSheet item={item} onShow={onShow} onClose={onClose} />;
  return <FullPreview item={item} onShow={onShow} onClose={onClose} />;
}

/**
 * 宿主的 Modal（宽屏是居中的框，手机上是底部抽屉）。抽屉画在宿主别处，插件自己的上下文跟不过去：图标和内容都再包一层作用域。
 * bounded：正文不让宿主滚，高度宿主定，里面自己撑满。
 */
function ScopedModal({ item, onClose, bounded, children }: { item: AttachmentLike; onClose(): void; bounded?: boolean; children: ReactNode }) {
  const scope = useAttachmentScope()!;
  const keep = (node: ReactNode) => <AttachmentContext.Provider value={scope}>{node}</AttachmentContext.Provider>;
  return (
    <Modal title={item.name} icon={keep(<AttachmentIcon path={item.path} />)} open onOpenChange={(open) => (open ? null : onClose())}>
      <Modal.Content {...(bounded ? { scrollable: false, contentContainerStyle: { padding: 0, gap: 0 } } : {})}>{keep(children)}</Modal.Content>
    </Modal>
  );
}

/** 预览：桌面网页端在居中大弹窗里，在宿主弹窗里（hosted）用宿主的 Modal，别处铺满全屏。 */
function FullPreview({ item, onShow, onClose }: { item: AttachmentLike; onShow(item: AttachmentLike): void; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  if (scope.hosted) {
    return (
      <ScopedModal item={item} onClose={onClose} bounded>
        <PreviewPane item={item} onShow={onShow} onClose={onClose} bare />
      </ScopedModal>
    );
  }
  const pane = <PreviewPane item={item} onShow={onShow} onClose={onClose} />;
  if (scope.web && !scope.compact)
    return (
      <WideDialog theme={scope.theme} maxWidth={1160} heightRatio={0.88} label={i18n.t("attachments.close")} onClose={onClose}>
        {pane}
      </WideDialog>
    );
  return (
    <NativeModal visible transparent={false} animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <SafeAreaView style={{ flex: 1, backgroundColor: scope.theme.colors.surface0, paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0 }}>
        {pane}
      </SafeAreaView>
    </NativeModal>
  );
}

/** 手机应用里点开 PDF（Paseo 0.20 之前还有 SVG、交互小样）：宿主的底部抽屉。 */
function FallbackSheet({ item, onShow, onClose }: { item: AttachmentLike; onShow(item: AttachmentLike): void; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const copy = useCopy();
  const owner = parseAttachmentPath(item.path);
  // 同一个需求或步名下能在手机上显示的位图
  const gallery = galleryOf(scope.list, false).filter((other) => {
    const at = parseAttachmentPath(other.path);
    return !scope.gone?.has(other.path) && at?.ownerKind === owner?.ownerKind && at?.owner === owner?.owner;
  });
  const kind = previewKind(item.path);
  return (
    <ScopedModal item={item} onClose={onClose}>
      <Text style={scope.s.muted}>{i18n.t(kind === "mockup" ? "attachments.sheet.frame" : kind === "pdf" ? "attachments.sheet.pdf" : "attachments.sheet.svg")}</Text>
      {kind === "pdf" ? null : <Text style={scope.s.muted}>{i18n.t("attachments.sheet.upgrade")}</Text>}
      <Text selectable style={scope.s.mono}>{`${item.path} · ${formatSize(item.size)}`}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {gallery.length ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onShow(gallery[0]!)}
            style={[scope.styles.button, scope.styles.buttonPrimary, { minHeight: 44, justifyContent: "center" }]}
          >
            <Text style={[scope.styles.buttonText, scope.styles.buttonPrimaryText]}>{i18n.t("attachments.sheet.gallery")}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => void copy(item.path)} style={[scope.styles.ghost, { minHeight: 44, justifyContent: "center" }]}>
          <Text style={scope.styles.ghostText}>{i18n.t("attachments.copyPath")}</Text>
        </Pressable>
      </View>
    </ScopedModal>
  );
}
