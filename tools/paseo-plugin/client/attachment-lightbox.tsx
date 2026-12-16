// 提问卡看图（client/attachment-preview.tsx AttachmentScope 给了 lightbox 时，点位图、网页端的 SVG 进这里），不开文件标签：
// 网页端（含桌面应用）是桥接：隐藏的 Markdown 画 `![](地址)`（借 client/parts.tsx PlainMarkdown，替代文字留空，免得文件名里的方括号弄坏语法），
// 点它的图开 Paseo 原生的缩放浮窗（只在这一框里找：卡上的图是同一个地址）；body 下多出来的 aria-modal 节点算开了，它离开页面算关了。
// 开着时拦焦点、吞 Esc 的松开（client/web.ts）：宽弹窗的焦点陷阱和宿主浮窗互抢会冻住整页，宽弹窗在 Esc 松开时关、不能跟着浮窗一起关（探路 12-16）。
// 取图报错、等不到图，或图取到手起 1000 毫秒还没弹出，同一次提交里卸掉桥接、换上自绘的暗底浮窗（不会两层）。
// 自绘浮窗：网页端画进 client/web.ts topLayer（层级 10000，压过宽弹窗）；手机原生端一律用它（Markdown 的图没法由程序点），
// 宿主抽屉里（hosted）用宿主的 Modal，别处是全屏的 RN Modal；iOS 外面包 react-native 自带的 ScrollView 给双指缩放。
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  Image, Modal as NativeModal, Platform, Pressable, SafeAreaView, ScrollView as ZoomView, StatusBar, StyleSheet, Text, useWindowDimensions, View,
} from "react-native";
import type { AttachmentLike } from "../shared/attachments";
import { AttachmentContext, typeAndSize, useAttachmentScope } from "./attachment-cards";
import { usePreview } from "./attachments-store";
import { DIALOG_TOP } from "./dialog";
import { useI18n } from "./i18n";
import { PlainMarkdown } from "./parts";
import { VIEWER } from "./theme";
import { clickImage, guardEscapeUp, guardFocus, inPage, modalNodes, newModal, noDrag, onEscape, portal, topLayer } from "./web";

/** 图取到手起这么久还没弹出原生浮窗，换自绘的。 */
export const OPEN_WITHIN_MS = 1000;
/** 等图、等浮窗弹出时多久看一次；开着时多久看一次关了没有。 */
const POLL_MS = 30;
const WATCH_MS = 50;

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type SetTimeout = typeof setTimeout;
type Timer = ReturnType<SetTimeout>;

/** 看一张图：网页端先桥接，不行换自绘；原生端直接自绘。 */
export function Lightbox({ item, onClose }: { item: AttachmentLike; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const [fallback, setFallback] = useState(!scope.web);
  if (fallback) return <DarkViewer item={item} onClose={onClose} />;
  return <Bridge item={item} onFail={() => setFallback(true)} onClose={onClose} />;
}

function Bridge({ item, onFail, onClose }: { item: AttachmentLike; onFail(): void; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const { data, error } = usePreview(scope.project, item, "url", true);
  const url = data?.value;
  const box = useId();
  const calls = useRef({ onFail, onClose });
  calls.current = { onFail, onClose };
  useEffect(() => {
    if (error) calls.current.onFail();
  }, [error]);
  useEffect(() => {
    if (!url) return;
    const before = modalNodes();
    const deadline = Date.now() + OPEN_WITHIN_MS;
    let clicked = false;
    let opened: unknown = null;
    let seen = 0;
    let done = false;
    const offFocus = guardFocus();
    // 点下去起就当浮窗在开：宿主异步挂上，认出它之前（约 30 毫秒）就按 Esc 关掉的，算看完了，不降级
    const offEscape = guardEscapeUp(() => seen, () => opened || !clicked || finish(calls.current.onClose));
    let timer: Timer | undefined;
    const cleanup = () => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      offFocus();
      offEscape();
    };
    const finish = (next: () => void) => {
      if (done) return;
      cleanup();
      next();
    };
    const tick = () => {
      if (!opened) {
        if (!clicked && clickImage(url, box)) {
          clicked = true;
          seen = Date.now();
        }
        opened = clicked ? newModal(before) : null;
        if (!opened && Date.now() > deadline) return finish(calls.current.onFail);
      }
      if (opened) {
        if (!inPage(opened)) return finish(calls.current.onClose);
        seen = Date.now();
      }
      timer = setTimeout(tick, opened ? WATCH_MS : POLL_MS);
    };
    timer = setTimeout(tick, 0);
    return cleanup;
  }, [url, box]);
  return (
    <View nativeID={box} aria-hidden pointerEvents="none" style={hidden}>
      {url ? <PlainMarkdown>{`![](${url})`}</PlainMarkdown> : null}
    </View>
  );
}

const hidden = { position: "absolute", left: 0, top: 0, width: 1, height: 1, opacity: 0, overflow: "hidden" } as const;

/** 自绘的暗底浮窗：顶栏写名字、类型大小，右上角关闭；点暗底、按 Esc（网页端）、返回键（安卓）都关。 */
function DarkViewer({ item, onClose }: { item: AttachmentLike; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const view = useWindowDimensions();
  useEffect(() => (scope.web ? onEscape(onClose) : undefined), [scope.web, onClose]);
  if (scope.web) {
    const layer = topLayer();
    const body = (
      <AttachmentContext.Provider value={scope}>
        <View ref={noDrag} style={{ position: "absolute", left: 0, top: 0, width: view.width, height: view.height }}>
          <ViewerBody item={item} onClose={onClose} top={scope.compact ? 12 : DIALOG_TOP} />
        </View>
      </AttachmentContext.Provider>
    );
    return layer ? portal(body, layer) : body;
  }
  if (scope.hosted) {
    return (
      <Modal title={item.name} open onOpenChange={(open) => (open ? null : onClose())}>
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <AttachmentContext.Provider value={scope}>
            <View style={{ height: Math.round(view.height * 0.7) }}>
              <ViewerBody item={item} onClose={onClose} top={12} bare />
            </View>
          </AttachmentContext.Provider>
        </Modal.Content>
      </Modal>
    );
  }
  return (
    <NativeModal visible transparent animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]} statusBarTranslucent>
      <SafeAreaView style={{ flex: 1, backgroundColor: VIEWER.scrim, paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0 }}>
        <ViewerBody item={item} onClose={onClose} top={12} />
      </SafeAreaView>
    </NativeModal>
  );
}

/** 暗底、图、顶栏。bare：在宿主的 Modal 里（宿主自带名字和关闭），不画顶栏。 */
function ViewerBody({ item, onClose, top, bare }: { item: AttachmentLike; onClose(): void; top: number; bare?: boolean }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const { data, error, retry } = usePreview(scope.project, item, "url", scope.web);
  const head = bare ? 0 : top + 56;
  let picture: ReactNode;
  if (error) {
    picture = (
      <Pressable accessibilityRole="button" onPress={retry} style={{ padding: 12 }}>
        <Text style={{ color: VIEWER.ink, fontSize: 13 }}>{`${i18n.t("attachments.failed", { error })} · ${i18n.t("attachments.retry")}`}</Text>
      </Pressable>
    );
  } else if (data) {
    // 图不接点击：点在图四周的暗底上照样关
    const image = (
      <View pointerEvents="none" style={{ flex: 1, alignSelf: "stretch" }}>
        <Image accessibilityIgnoresInvertColors accessibilityLabel={item.name} source={{ uri: data.value }} resizeMode="contain" style={{ flex: 1 }} />
      </View>
    );
    picture =
      Platform.OS === "ios" ? (
        <ZoomView style={{ flex: 1, alignSelf: "stretch" }} contentContainerStyle={{ flexGrow: 1 }} minimumZoomScale={1} maximumZoomScale={4} centerContent bouncesZoom>
          {image}
        </ZoomView>
      ) : (
        image
      );
  } else {
    picture = <Text style={{ color: VIEWER.muted, fontSize: 13 }}>{i18n.t("attachments.loading")}</Text>;
  }
  return (
    <View style={{ flex: 1, backgroundColor: VIEWER.scrim }}>
      <Pressable accessibilityRole="button" accessibilityLabel={i18n.t("attachments.close")} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View pointerEvents="box-none" style={{ flex: 1, marginTop: head || 12, marginHorizontal: 12, marginBottom: 12, alignItems: "center", justifyContent: "center" }}>
        {picture}
      </View>
      {bare ? null : (
        <View style={[bar, { top }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: VIEWER.ink, fontSize: 13, fontWeight: "600" }}>{item.name}</Text>
            <Text numberOfLines={1} style={{ color: VIEWER.muted, fontSize: 12 }}>{typeAndSize(item)}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t("attachments.close")}
            onPress={onClose}
            style={({ pressed }) => [closeButton, pressed ? { backgroundColor: VIEWER.press } : null]}
          >
            <Icon name="X" size={20} color={VIEWER.ink} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const bar = {
  position: "absolute",
  left: 12,
  right: 12,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  paddingLeft: 12,
  paddingRight: 4,
  paddingVertical: 4,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: VIEWER.barBorder,
  backgroundColor: VIEWER.bar,
} as const;

const closeButton = { width: 44, height: 44, borderRadius: 8, alignItems: "center", justifyContent: "center" } as const;
