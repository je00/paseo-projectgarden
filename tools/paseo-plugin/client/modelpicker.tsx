// 选模型器：上面一个跨家的搜索框，下面一张卡片，卡片底下钉着思考强度栏（选着的模型有两档以上才出，不随列表滚走）。
// 卡片里照 Paseo 原生的选模型器排：宽屏左栏列各家、右栏列正在看的那家的模型（只有一家时单栏）；窄屏一家一个组头的手风琴，
// 一次开一家；搜着时收起分栏或手风琴，换成跨家的统一单列。一家的模型照 Paseo 的旧版标记、人勾的显示模型折成主列表加底下
// 一行「较旧模型 / 全部模型」；用不了的几家折在左栏底（单栏、手风琴折在列表底），点开看原因。点左栏、组头只换看的，不动已选。
// 起会话的确认框（选择模型那一屏）和设置里「模型表」改一格共用这一个；家名、模型名、档名都照 Paseo 给的原样写，一个不藏。
// 收口为独立组件，只用插件 SDK 给的基础件和主题色：等 Paseo SDK 暴露原生的选模型组件，在这里单点替换，两处入口不用动。
// 折法、开始看哪家、搜索这些不碰界面的在 client/picker.ts。
import * as ui from "@getpaseo/plugin/client/ui";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { type ComponentType, Fragment, type ReactNode, type RefObject, useRef, useState } from "react";
import { ActivityIndicator, type ScrollView as NativeScrollView, Pressable, Text, View } from "react-native";
import { effortName, type Offered, type OfferedModel } from "../shared/models";
import { Card } from "./card";
import { useI18n } from "./i18n";
import {
  effortChoices,
  foldOpen,
  initialBrowse,
  type ModelSplit,
  type PickerValue,
  pickerLayout,
  type RailItem,
  railOf,
  searchHits,
  splitOf,
  toggleSection,
  type Unavailable,
  unavailableText,
} from "./picker";
import type { Styles } from "./style";

export type { PickerValue } from "./picker";

type ProviderIconType = ComponentType<{ provider: string; size?: number; color?: string }>;

/**
 * Paseo 0.19 起客户端 SDK 给的提供方图标。类型（0.18.1）里还没有，按运行时取；旧宿主（托管网页端还是 0.18.2 的包）
 * 拿到的是 undefined，只出显示名、不留图标位。
 */
function providerIcon(): ProviderIconType | null {
  const icon = (ui as { ProviderIcon?: unknown }).ProviderIcon;
  return typeof icon === "function" || (typeof icon === "object" && icon !== null) ? (icon as ProviderIconType) : null;
}

function Logo({ provider, styles }: { provider: string; styles: Styles }) {
  const Of = providerIcon();
  return Of ? <Of provider={provider} size={16} color={styles.iconMuted} /> : null;
}

/** 打开时滚到选着的那一行（不在第一屏时看得见选的是哪个）：一家的模型列表量出在哪、选着的那行在列表里哪，都到了滚一次。 */
interface Reveal {
  scroll: RefObject<NativeScrollView | null>;
  /** 选着的那家的模型列表在滚动内容里的位置。 */
  base(y: number): void;
  /** 选着的那行在列表里的位置。 */
  row(y: number): void;
}

function useReveal(): Reveal {
  const scroll = useRef<NativeScrollView>(null);
  const spot = useRef({ base: null as number | null, row: null as number | null, done: false });
  const reveal = () => {
    const s = spot.current;
    if (s.done || s.base === null || s.row === null) return;
    s.done = true;
    if (s.base + s.row > 120) scroll.current?.scrollTo({ y: Math.max(0, s.base + s.row - 48), animated: false });
  };
  return {
    scroll,
    base(y: number) {
      spot.current.base = y;
      reveal();
    },
    row(y: number) {
      spot.current.row = y;
      reveal();
    },
  };
}

export function ModelPicker({
  offered,
  value,
  styles,
  height,
  compact = false,
  onModel,
  onEffort,
}: {
  offered: Offered[];
  value: PickerValue;
  styles: Styles;
  /** 给了就是这么高（桌面弹框按内容长高时）；没给撑满父级（父级要有高度）。 */
  height?: number;
  /** 窄屏、手机：手风琴，不分栏。 */
  compact?: boolean;
  onModel(provider: string, model: string): void;
  onEffort(effort: string): void;
}) {
  const i18n = useI18n();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const { rail, off, twoPane } = railOf(offered);
  const layout = pickerLayout(compact, query, twoPane);
  // 右栏正在看的那家、手风琴开着的那家：打开时照 initialBrowse；点左栏、组头只换这个，不动已选
  const [browse, setBrowse] = useState(() => initialBrowse(offered, value));
  const [section, setSection] = useState(() => initialBrowse(offered, value));
  // 各家的折叠区人点过的展开收起（按家记着，盖过默认）
  const [folds, setFolds] = useState({} as Record<string, boolean>);
  // 用不了的那几家：一家派得了的都没有时默认展开
  const [showOff, setShowOff] = useState(() => !rail.some((r) => r.state === "ready"));
  const efforts = effortChoices(offered, value);
  const reveal = useReveal();

  const models = (group: Offered) => {
    const split = splitOf(group, value);
    return (
      <ModelList
        group={group}
        value={value}
        split={split}
        open={foldOpen(split, folds, group.provider)}
        styles={styles}
        reveal={reveal}
        onFold={(open) => setFolds({ ...folds, [group.provider]: open })}
        onModel={onModel}
      />
    );
  };
  // 一家的模型（还在认的写一句）。要放在滚动内容的直接子级：选着的那家量出列表在哪，打开时滚到选着的那行
  const body = (item: RailItem) => {
    const group = offered.find((o) => o.provider === item.provider);
    return (
      <View onLayout={item.provider === value.provider ? (e) => reveal.base(e.nativeEvent.layout.y) : undefined}>
        {item.state === "ready" && group ? (
          models(group)
        ) : (
          <Text style={[styles.muted, { paddingHorizontal: 12, paddingVertical: 8 }]}>{i18n.t("picker.pending")}</Text>
        )}
      </View>
    );
  };
  const spinner = (item: RailItem) =>
    item.state === "pending" ? <ActivityIndicator size="small" color={styles.iconMuted} accessibilityLabel={i18n.t("modelpicker.loading")} /> : null;
  const dot = (provider: string) => (value.provider === provider ? <View style={styles.pickerDot} /> : null);
  const none = rail.length ? null : <Text style={[styles.muted, { padding: 16, textAlign: "center" }]}>{i18n.t("modelpicker.none")}</Text>;

  let content;
  if (layout === "search") {
    const hits = searchHits(offered, query);
    content = (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 4 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {hits.map((h) => {
          const on = value.provider === h.provider && value.model === h.model.id;
          return (
            <Pressable
              key={`${h.provider}/${h.model.id}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${h.label} ${h.model.name}`}
              style={({ pressed }) => [styles.pickerRow, on ? styles.pickerRowOn : null, pressed ? styles.pressed : null]}
              onPress={() => onModel(h.provider, h.model.id)}
            >
              <Logo provider={h.provider} styles={styles} />
              <Text numberOfLines={1} style={[styles.pickerRowText, on ? { fontWeight: "600" } : null]}>
                {h.model.name}
              </Text>
              {h.tag ? <Text style={styles.pickerTag}>{i18n.t(h.tag === "all" ? "modelpicker.tagAll" : "modelpicker.tagOlder")}</Text> : null}
              <Text numberOfLines={1} style={styles.pickerFrom}>
                {h.label}
              </Text>
              {on ? <Icon name="Check" size={16} color={styles.accent} /> : null}
            </Pressable>
          );
        })}
        {hits.length ? null : (
          <View style={{ alignItems: "center", gap: 8, padding: 20 }}>
            <Text style={[styles.muted, { textAlign: "center" }]}>{i18n.t("modelpicker.noMatch", { query: query.trim() })}</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setQuery("")}>
              <Text style={styles.link}>{i18n.t("modelpicker.clear")}</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    );
  } else if (layout === "split") {
    const at = browse !== null && offered.some((o) => o.provider === browse) ? browse : initialBrowse(offered, value);
    const item = rail.find((r) => r.provider === at);
    const down = item ? null : off.find((u) => u.provider === at);
    content = (
      <View style={styles.pickerPanes}>
        <Rail
          rail={rail}
          off={off}
          at={at}
          showOff={showOff}
          styles={styles}
          spinner={spinner}
          dot={dot}
          onBrowse={setBrowse}
          onShowOff={setShowOff}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          {item || down ? (
            <View style={styles.pickerHead}>
              <Logo provider={at ?? ""} styles={styles} />
              <Text accessibilityRole="header" numberOfLines={1} style={styles.pickerHeadText}>
                {(item ?? down)?.label}
              </Text>
              {item ? spinner(item) : null}
            </View>
          ) : null}
          <ScrollView
            key={at ?? ""}
            ref={reveal.scroll}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingVertical: 4 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {item ? body(item) : null}
            {down ? (
              <Text selectable style={[styles.small, { paddingHorizontal: 12, paddingVertical: 8 }]}>
                {unavailableText(i18n, down)}
              </Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    );
  } else {
    // 单栏（宽屏只有一家）、手风琴：一个列表整个滚，用不了的折在最底下
    const accordion = layout === "accordion" && rail.length > 1;
    content = (
      <ScrollView
        ref={reveal.scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 6 }}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {accordion
          ? rail.map((item, i) => {
              const open = section === item.provider;
              return (
                <Fragment key={item.provider}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    style={({ pressed }) => [styles.pickerSection, i ? styles.pickerSectionRule : null, pressed ? styles.pressed : null]}
                    onPress={() => setSection(toggleSection(section, item.provider))}
                  >
                    <Logo provider={item.provider} styles={styles} />
                    <Text numberOfLines={1} style={styles.pickerSectionText}>
                      {item.label}
                    </Text>
                    {spinner(item)}
                    {dot(item.provider)}
                    <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} />
                  </Pressable>
                  {open ? body(item) : null}
                </Fragment>
              );
            })
          : rail.map((item) => (
              <Fragment key={item.provider}>
                <View style={[styles.row, { gap: 8, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }]}>
                  <Logo provider={item.provider} styles={styles} />
                  <Text accessibilityRole="header" style={[styles.pickerGroupTitle, { flex: 1, padding: 0 }]}>
                    {item.label}
                  </Text>
                  {spinner(item)}
                </View>
                {body(item)}
              </Fragment>
            ))}
        {none}
        {off.length ? <OffList off={off} open={showOff} styles={styles} scroll={reveal.scroll} onToggle={setShowOff} /> : null}
      </ScrollView>
    );
  }

  return (
    <View style={[{ gap: 10 }, height ? { height } : { flex: 1, minHeight: 0 }]}>
      <View style={[styles.pickerSearch, focused ? styles.pickerSearchOn : null]}>
        <Icon name="Search" size={15} color={styles.iconMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={i18n.t("modelpicker.search")}
          placeholderTextColor={styles.iconMuted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={i18n.t("modelpicker.search")}
          style={styles.pickerInput}
        />
        {query.trim() ? (
          <Pressable accessibilityRole="button" accessibilityLabel={i18n.t("modelpicker.clear")} hitSlop={8} onPress={() => setQuery("")}>
            <Icon name="X" size={15} color={styles.iconMuted} />
          </Pressable>
        ) : null}
      </View>
      <Card styles={styles} style={{ flex: 1, minHeight: 0 }}>
        {content}
        {efforts ? (
          <View style={styles.pickerEfforts}>
            <Text style={styles.small}>{i18n.t("modelpicker.effort")}</Text>
            <View accessibilityRole="radiogroup" style={styles.pickerSeg}>
              {efforts.efforts.map((effort) => {
                const on = value.effort === effort;
                return (
                  <Pressable
                    key={effort}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    style={[styles.pickerSegItem, on ? styles.pickerSegOn : null]}
                    onPress={() => onEffort(effort)}
                  >
                    <Text style={on ? styles.pickerSegOnText : styles.pickerSegText}>{effortName(efforts.model, effort)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </Card>
    </View>
  );
}

/** 一家的模型：主列表，底下一行折叠行（有折起来的才有），展开了接着列折起来的；选着的那行打勾、深一档的底。 */
function ModelList({
  group,
  value,
  split,
  open,
  styles,
  reveal,
  onFold,
  onModel,
}: {
  group: Offered;
  value: PickerValue;
  split: ModelSplit;
  open: boolean;
  styles: Styles;
  reveal: Reveal;
  onFold(open: boolean): void;
  onModel(provider: string, model: string): void;
}) {
  const i18n = useI18n();
  const row = (m: OfferedModel) => {
    const on = value.provider === group.provider && value.model === m.id;
    return (
      <Pressable
        key={m.id}
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        accessibilityLabel={`${group.label} ${m.name}`}
        style={({ pressed }) => [styles.pickerRow, on ? styles.pickerRowOn : null, pressed ? styles.pressed : null]}
        onLayout={on ? (e) => reveal.row(e.nativeEvent.layout.y) : undefined}
        onPress={() => onModel(group.provider, m.id)}
      >
        <Text numberOfLines={1} style={[styles.pickerRowText, on ? { fontWeight: "600" } : null]}>
          {m.name}
        </Text>
        {on ? <Icon name="Check" size={16} color={styles.accent} /> : null}
      </Pressable>
    );
  };
  return (
    <>
      {split.primary.map(row)}
      {split.kind ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={({ pressed }) => [styles.pickerRow, pressed ? styles.pressed : null]}
          onPress={() => onFold(!open)}
        >
          <Text numberOfLines={1} style={styles.pickerFoldText}>
            {i18n.t(split.kind === "all" ? "modelpicker.all" : "modelpicker.older", { count: split.folded.length })}
          </Text>
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} />
        </Pressable>
      ) : null}
      {open ? split.folded.map(row) : null}
    </>
  );
}

/** 宽屏的左栏：派得了的、还在认的几家（正在看的深一档的底，选着的那家标小圆点）；用不了的折在栏底，展开了点一家在右栏看原因。 */
function Rail({
  rail,
  off,
  at,
  showOff,
  styles,
  spinner,
  dot,
  onBrowse,
  onShowOff,
}: {
  rail: RailItem[];
  off: Unavailable[];
  at: string | null;
  showOff: boolean;
  styles: Styles;
  spinner(item: RailItem): ReactNode;
  dot(provider: string): ReactNode;
  onBrowse(provider: string): void;
  onShowOff(open: boolean): void;
}) {
  const i18n = useI18n();
  const scroll = useRef<NativeScrollView>(null);
  const toEnd = useRef(false);
  const item = (provider: string, label: string, extra: ReactNode, muted: boolean) => (
    <Pressable
      key={provider}
      accessibilityRole="button"
      accessibilityState={{ selected: at === provider }}
      style={({ pressed }) => [styles.pickerRailRow, at === provider ? styles.pickerRowOn : null, pressed ? styles.pressed : null]}
      onPress={() => onBrowse(provider)}
    >
      <Logo provider={provider} styles={styles} />
      <Text numberOfLines={1} style={[styles.pickerRailText, muted ? { color: styles.iconMuted } : null]}>
        {label}
      </Text>
      {extra}
    </Pressable>
  );
  return (
    <ScrollView
      ref={scroll}
      style={styles.pickerRail}
      contentContainerStyle={{ flexGrow: 1, paddingVertical: 4 }}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {rail.map((r) =>
        item(
          r.provider,
          r.label,
          <>
            {spinner(r)}
            {dot(r.provider)}
          </>,
          false,
        ),
      )}
      {off.length ? (
        <View style={styles.pickerRailOff}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showOff }}
            style={({ pressed }) => [styles.pickerRailRow, pressed ? styles.pressed : null]}
            onPress={() => {
              onShowOff(!showOff);
              toEnd.current = !showOff;
            }}
          >
            <Text numberOfLines={1} style={[styles.small, { flex: 1 }]}>
              {i18n.t("modelpicker.off", { count: off.length })}
            </Text>
            <Icon name={showOff ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} />
          </Pressable>
          {showOff ? (
            <View onLayout={() => scrollEndOnce(scroll, toEnd)}>{off.map((u) => item(u.provider, u.label, dot(u.provider), true))}</View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

/** 展开的块量好了再滚到底（网页端带动画的滚动会被打断，所以不带动画）；只在刚点开时滚一次。 */
function scrollEndOnce(scroll: RefObject<NativeScrollView | null>, toEnd: { current: boolean }) {
  if (!toEnd.current) return;
  toEnd.current = false;
  scroll.current?.scrollToEnd({ animated: false });
}

/** 单栏、手风琴最底下：「N 个不可用的提供方」一行，点开逐家写名字和原因。 */
function OffList({
  off,
  open,
  styles,
  scroll,
  onToggle,
}: {
  off: Unavailable[];
  open: boolean;
  styles: Styles;
  scroll: RefObject<NativeScrollView | null>;
  onToggle(open: boolean): void;
}) {
  const i18n = useI18n();
  // 展开的在列表最底下：内容长高了再滚过去，看得见各家的原因
  const toEnd = useRef(false);
  return (
    <View style={{ marginTop: 6, borderTopWidth: 1, borderTopColor: styles.rule.backgroundColor, opacity: 0.8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.row, { gap: 6, paddingHorizontal: 12, paddingVertical: 10 }, pressed ? styles.pressed : null]}
        onPress={() => {
          onToggle(!open);
          toEnd.current = !open;
        }}
      >
        <Text style={[styles.small, { flex: 1 }]}>{i18n.t("modelpicker.unavailable", { count: off.length })}</Text>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} />
      </Pressable>
      {open ? (
        <View onLayout={() => scrollEndOnce(scroll, toEnd)}>
          {off.map((o) => (
            <View key={o.provider} style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 1 }}>
              <Text style={[styles.small, { fontWeight: "600" }]}>{o.label}</Text>
              <Text selectable style={styles.small}>
                {unavailableText(i18n, o)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
