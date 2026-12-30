// 提问卡看图（client/attachment-preview.tsx AttachmentScope 给了 lightbox 时，点位图、网页端的 SVG 进这里），不开文件标签：
// 各端都是这个自绘的暗底浮窗。网页端（含桌面应用）画进 client/web.ts topLayer（层级 10000，压过宽弹窗）；手机原生端在
// 宿主抽屉里（hosted）用宿主的 Modal，别处是全屏的 RN Modal。
// 同一组附件（公共附件、某一题的附件各是一组）不止一张时：页码加上一张、下一张，到头停住不循环。
// 缩放：网页端滚轮、双指、按住拖、双击复位（client/web.ts viewerGestures）；iOS 是 react-native 自带 ScrollView 的双指缩放。
// 没放大时手指左右划切图（网页端同上，原生端用 PanResponder）；切图一律回到 1x。
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Image, Modal as NativeModal, PanResponder, Platform, Pressable, SafeAreaView, ScrollView as ZoomView, StatusBar, StyleSheet, Text,
  useWindowDimensions, View,
} from "react-native";
import { type AttachmentLike, FIT, fitSize, lightboxGallery, panZoom, scaleZoom, swipeStep, type Zoom } from "../shared/attachments";
import { AttachmentContext, typeAndSize, useAttachmentScope, useNaturalSize } from "./attachment-cards";
import { usePreview } from "./attachments-store";
import { DIALOG_TOP } from "./dialog";
import { useI18n } from "./i18n";
import { VIEWER } from "./theme";
import { noDrag, onArrows, onEscape, portal, topLayer, viewerGestures } from "./web";

/** 浮窗此刻看的那张、在本组里第几张、缩放，和切图。 */
interface Viewing {
  item: AttachmentLike;
  index: number;
  count: number;
  /** -1 上一张、1 下一张，到头或 0 不动。 */
  step(delta: number): void;
  zoom: Zoom;
  setZoom(next: (zoom: Zoom) => Zoom): void;
}

/** 看一张图，group 是能前后切的那一组（不给只看这一张）。 */
export function Lightbox({ item, group, onClose }: { item: AttachmentLike; group?: readonly AttachmentLike[]; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const [path, setPath] = useState(item.path);
  const [zoom, setZoom] = useState(FIT);
  const current = group?.find((other) => other.path === path) ?? item;
  const { list, index } = lightboxGallery(group ?? [item], current, scope.web, scope.gone);
  const step = (delta: number) => {
    const next = delta ? list[index + delta] : undefined;
    if (!next) return;
    setZoom(FIT);
    setPath(next.path);
  };
  return <DarkViewer viewing={{ item: current, index, count: list.length, step, zoom, setZoom }} onClose={onClose} />;
}

/** 自绘的暗底浮窗：顶栏写名字、类型大小，右上角关闭；点暗底、按 Esc（网页端）、返回键（安卓）都关。 */
function DarkViewer({ viewing, onClose }: { viewing: Viewing; onClose(): void }) {
  const scope = useAttachmentScope()!;
  const view = useWindowDimensions();
  const { step } = viewing;
  useEffect(() => (scope.web ? onEscape(onClose) : undefined), [scope.web, onClose]);
  useEffect(() => (scope.web ? onArrows(step) : undefined), [scope.web, step]);
  if (scope.web) {
    const layer = topLayer();
    const body = (
      <AttachmentContext.Provider value={scope}>
        <View ref={noDrag} style={{ position: "absolute", left: 0, top: 0, width: view.width, height: view.height }}>
          <ViewerBody viewing={viewing} onClose={onClose} top={scope.compact ? 12 : DIALOG_TOP} />
        </View>
      </AttachmentContext.Provider>
    );
    return layer ? portal(body, layer) : body;
  }
  if (scope.hosted) {
    return (
      <Modal title={viewing.item.name} open onOpenChange={(open) => (open ? null : onClose())}>
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <AttachmentContext.Provider value={scope}>
            <View style={{ height: Math.round(view.height * 0.7) }}>
              <ViewerBody viewing={viewing} onClose={onClose} top={12} bare />
            </View>
          </AttachmentContext.Provider>
        </Modal.Content>
      </Modal>
    );
  }
  return (
    <NativeModal visible transparent animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]} statusBarTranslucent>
      <SafeAreaView style={{ flex: 1, backgroundColor: VIEWER.scrim, paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0 }}>
        <ViewerBody viewing={viewing} onClose={onClose} top={12} />
      </SafeAreaView>
    </NativeModal>
  );
}

/** 原生端的手指左右划：单指、没放大、明显是横着的才从点按手里接过来。 */
function useSwipe(viewing: Viewing) {
  const latest = useRef(viewing);
  latest.current = viewing;
  const pinched = useRef(false);
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (_, gesture) => {
        pinched.current = gesture.numberActiveTouches > 1;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) => {
        const { count, zoom } = latest.current;
        return count > 1 && zoom.scale === 1 && !pinched.current && numberActiveTouches === 1 && Math.abs(dx) > 12 && Math.abs(dx) > 1.5 * Math.abs(dy);
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, { dx, dy }) => latest.current.step(swipeStep(dx, dy)),
    }),
  );
  return responder.panHandlers;
}

/** 网页端：图按放进画面的大小摆在中间，缩放、平移照 viewing.zoom；手势挂在整层上。 */
function useGestures(viewing: Viewing, natural: { width: number; height: number } | null) {
  const scope = useAttachmentScope()!;
  const root = useRef(null as View | null);
  const stage = useRef(null as View | null);
  const latest = useRef({ viewing, natural });
  latest.current = { viewing, natural };
  useEffect(() => {
    if (!scope.web) return;
    return viewerGestures(root.current, stage.current, {
      zoom: (factor, at, box) => {
        const { natural, viewing } = latest.current;
        if (natural) viewing.setZoom((zoom) => scaleZoom(zoom, factor, at, fitSize(natural, box), box));
      },
      pan: (dx, dy, box) => {
        const { natural, viewing } = latest.current;
        if (natural) viewing.setZoom((zoom) => panZoom(zoom, dx, dy, fitSize(natural, box), box));
      },
      swipe: (dx, dy) => {
        const { viewing } = latest.current;
        if (viewing.zoom.scale === 1) viewing.step(swipeStep(dx, dy));
      },
      reset: () => latest.current.viewing.setZoom(() => FIT),
    });
  }, [scope.web]);
  return { root, stage };
}

/** 暗底、图、顶栏、切图栏。bare：在宿主的 Modal 里（宿主自带名字和关闭），不画顶栏。 */
function ViewerBody({ viewing, onClose, top, bare }: { viewing: Viewing; onClose(): void; top: number; bare?: boolean }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const { item, index, count, step, zoom, setZoom } = viewing;
  const { data, error, retry } = usePreview(scope.project, item, "url", scope.web);
  const natural = useNaturalSize(scope.web ? data?.value : undefined);
  const [room, setRoom] = useState(null as { width: number; height: number } | null);
  const { root, stage } = useGestures(viewing, natural);
  const swipe = useSwipe(viewing);
  const head = bare ? 0 : top + 56;
  let picture: ReactNode;
  if (error) {
    picture = (
      <Pressable accessibilityRole="button" onPress={retry} style={{ padding: 12 }}>
        <Text style={{ color: VIEWER.ink, fontSize: 13 }}>{`${i18n.t("attachments.failed", { error })} · ${i18n.t("attachments.retry")}`}</Text>
      </Pressable>
    );
  } else if (data && scope.web && natural && room) {
    // 网页端图自己接点击（点图不关，好让人拖和双击），四周的暗底照样关
    const size = fitSize(natural, room);
    picture = (
      <View style={[size, { transform: [{ translateX: zoom.x }, { translateY: zoom.y }, { scale: zoom.scale }] }]}>
        <Image accessibilityIgnoresInvertColors accessibilityLabel={item.name} source={{ uri: data.value }} resizeMode="contain" style={size} />
      </View>
    );
  } else if (data && !scope.web) {
    // 图不接点击：点在图四周的暗底上照样关
    const image = (
      <View pointerEvents="none" style={{ flex: 1, alignSelf: "stretch" }}>
        <Image accessibilityIgnoresInvertColors accessibilityLabel={item.name} source={{ uri: data.value }} resizeMode="contain" style={{ flex: 1 }} />
      </View>
    );
    picture =
      Platform.OS === "ios" ? (
        // 1x 时不让它滚，横着划留给切图；放大后拖动归它
        <ZoomView
          key={item.path}
          style={{ flex: 1, alignSelf: "stretch" }}
          contentContainerStyle={{ flexGrow: 1 }}
          minimumZoomScale={1}
          maximumZoomScale={4}
          centerContent
          bouncesZoom
          scrollEnabled={zoom.scale > 1}
          scrollEventThrottle={16}
          onScroll={(event) => {
            const scale = event.nativeEvent.zoomScale > 1.01 ? event.nativeEvent.zoomScale : 1;
            setZoom((old) => (old.scale > 1 === scale > 1 ? old : { ...FIT, scale }));
          }}
        >
          {image}
        </ZoomView>
      ) : (
        image
      );
  } else {
    picture = <Text style={{ color: VIEWER.muted, fontSize: 13 }}>{i18n.t("attachments.loading")}</Text>;
  }
  return (
    <View ref={root} {...(scope.web ? {} : swipe)} style={{ flex: 1, backgroundColor: VIEWER.scrim }}>
      <Pressable accessibilityRole="button" accessibilityLabel={i18n.t("attachments.close")} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View
        ref={stage}
        onLayout={(event) => setRoom({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
        pointerEvents="box-none"
        style={{ flex: 1, marginTop: head || 12, marginHorizontal: 12, marginBottom: count > 1 ? 72 : 12, alignItems: "center", justifyContent: "center" }}
      >
        {picture}
      </View>
      {bare ? null : (
        <View style={[bar, { position: "absolute", left: 12, right: 12, top }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: VIEWER.ink, fontSize: 13, fontWeight: "600" }}>{item.name}</Text>
            <Text numberOfLines={1} style={{ color: VIEWER.muted, fontSize: 12 }}>{typeAndSize(item)}</Text>
          </View>
          {scope.web && zoom.scale > 1 ? (
            <Pressable accessibilityRole="button" onPress={() => setZoom(() => FIT)} style={({ pressed }) => [textButton, pressed ? pressedStyle : null]}>
              <Text style={label}>{i18n.t("attachments.resetZoom")}</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t("attachments.close")}
            onPress={onClose}
            style={({ pressed }) => [closeButton, pressed ? pressedStyle : null]}
          >
            <Icon name="X" size={20} color={VIEWER.ink} />
          </Pressable>
        </View>
      )}
      {count > 1 ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 12, right: 12, bottom: 12, alignItems: "center" }}>
          <View style={[bar, { paddingLeft: 4 }]}>
            <Turn icon="ChevronLeft" text={i18n.t("attachments.prev")} disabled={index === 0} onPress={() => step(-1)} />
            <Text style={[label, { minWidth: 56, textAlign: "center" }]}>{i18n.t("attachments.position", { index: index + 1, count })}</Text>
            <Turn icon="ChevronRight" text={i18n.t("attachments.next")} disabled={index === count - 1} onPress={() => step(1)} after />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** 切图栏的一个按钮；after：图标排在字后面。禁用时点击落在栏上，不会穿到暗底把浮窗关掉。 */
function Turn({ icon, text, disabled, onPress, after }: { icon: string; text: string; disabled: boolean; onPress(): void; after?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [textButton, after ? { flexDirection: "row-reverse" } : null, pressed ? pressedStyle : null, disabled ? { opacity: 0.35 } : null]}
    >
      <Icon name={icon} size={18} color={VIEWER.ink} />
      <Text style={label}>{text}</Text>
    </Pressable>
  );
}

const bar = {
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
const textButton = { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, paddingHorizontal: 10, borderRadius: 8 } as const;
const pressedStyle = { backgroundColor: VIEWER.press } as const;
const label = { color: VIEWER.ink, fontSize: 13 } as const;
