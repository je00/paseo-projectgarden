// 顶栏搜索框和结果（client/screens.tsx 摆）：桌面「左侧列表」「左侧图标」两态顶栏常显框（SearchBox wide），「顶栏图标」态同一位置
// 一个放大镜（SearchToggle，后面隔一道线是图标排），点了或按「/」原地向右展开框，Esc、空着点外面收回；结果在框下面的浮层里（SearchPopLayer，夹在根节点里），
// 顶上「全部项目 / 仅当前项目」，按项目分组，键盘上下移、回车直达，Esc、点外面收起。手机项目总览顶栏同一个框（PhoneSearchBox），
// 结果铺满顶栏下面（PhoneSearchSheet），排序中框禁用、结果收起。
// 搜的是 client/search-index.ts 缓存的索引，状态在 client/search-store.ts：敲字只重画框和结果，看板几栏不动。
// 点一条：想法切到项目「需求」页、展开「想法」段、那一行滚进视野闪一下；需求开需求栏（需求页）；步开步骤详情（步骤页）；然后收起浮层。
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  type ScrollView as NativeScrollView,
  Text,
  type TextInput as NativeTextInput,
  type TextInputProps,
  View,
} from "react-native";
import { useI18n } from "./i18n";
import type { I18n, Key } from "./i18n";
import { measureIn, useHover, useTip } from "./hover";
import { type Rect, type Size } from "./bubble";
import { ProjectIcon } from "./icon";
import { showTab, timelineFold, unfold } from "./memory";
import { usePhoneSorting } from "./overview";
import { type Board, projectName, useBoardContext } from "./parts";
import { reqTitle } from "./requirement";
import {
  type Mark,
  search,
  SEARCH_LIMIT,
  type SearchEntry,
  type SearchHit,
  type SearchOptions,
  type SearchResult,
  searchExcerpt,
  searchMarks,
  searchTarget,
} from "./search-index";
import { ideaFocus, type SearchState, searchStore, useSearch } from "./search-store";
import { SEARCH, type Styles } from "./style";
import { onPressOutside, onSlashKey, pressWatch } from "./web";
import { stepState } from "./words";

// ---------- 框、浮层、键盘之间共用的几样（同一时刻只有一个框） ----------

/** 框的外层（浮层照它定位，按在它里面不算点外面）。 */
const boxNode = { current: null as View | null };
/** 框里的输入框（按「/」聚焦）。 */
const inputNode = { current: null as NativeTextInput | null };

/** 画着结果的那一处挂上来的：此刻的结果（键盘上下移、回车用）和点了一条怎么办。 */
interface Picker {
  hits(): SearchHit[];
  pick(entry: SearchEntry): void;
}
let picker: Picker | null = null;

/** 结果那一处挂上、卸掉 picker。 */
function usePicker(next: Picker): void {
  const ref = useRef(next);
  ref.current = next;
  useEffect(() => {
    const mine: Picker = { hits: () => ref.current.hits(), pick: (entry) => ref.current.pick(entry) };
    picker = mine;
    return () => {
      if (picker === mine) picker = null;
    };
  }, []);
}

/**
 * 去搜到的那一条（桌面、手机都走看板的 go）：想法先把项目的标签换回「需求」、展开「想法」段、发定位信号再落到项目；
 * 需求、步照 searchTarget。收起浮层、输入框失焦。
 */
export function goToHit(entry: SearchEntry, go: Board["go"]): void {
  searchStore.dismiss();
  inputNode.current?.blur();
  if (entry.kind === "idea") {
    showTab("project", entry.project, "reqs");
    unfold(timelineFold(entry.project, "ideas"));
    ideaFocus.send({ project: entry.project, id: entry.id });
  }
  go(searchTarget(entry));
}

/** 网页端框里的几个键：上下移、回车直达、Esc 收起（展开出来的框连框一起收）。 */
function searchKeys(collapses: boolean): Partial<TextInputProps> {
  const enter = () => {
    searchStore.flush();
    const hits = picker?.hits() ?? [];
    const hit = hits[searchStore.get().active] ?? hits[0];
    if (hit) picker?.pick(hit.entry);
  };
  if (Platform.OS !== "web") return { returnKeyType: "search", onSubmitEditing: enter };
  return {
    onKeyPress: (event) => {
      const key = (event.nativeEvent as { key?: string; isComposing?: boolean }).key;
      if ((event.nativeEvent as { isComposing?: boolean }).isComposing) return;
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        if (!searchStore.get().popped) searchStore.focus();
        else searchStore.move(key === "ArrowDown" ? 1 : -1, picker?.hits().length ?? 0);
      } else if (key === "Enter") {
        event.preventDefault();
        enter();
      } else if (key === "Escape") {
        if (collapses) searchStore.collapse();
        else searchStore.dismiss();
        inputNode.current?.blur();
      }
    },
  };
}

/** 网页端整页按「/」：框聚焦（顶栏图标态先展开，展开的框挂上时自己聚焦）。on 是 false（没有项目）不挂。 */
export function useSearchHotkey(on: boolean, top: boolean): void {
  useEffect(() => {
    if (!on) return;
    return onSlashKey(() => {
      if (top && !searchStore.get().expanded) searchStore.expand();
      else inputNode.current?.focus();
    });
  }, [on, top]);
}

/**
 * 搜索框：放大镜、输入框，右端空着是「/」提示键（手机没有）、有字是清空 ×。variant：wide 是左侧两态顶栏常显的，narrow 是顶栏图标态
 * 展开的（挂上就聚焦），phone 是手机总览顶栏的（占满一行，disabled 时排序中、不能打字）。
 */
export function SearchBox({ variant, disabled = false }: { variant: "wide" | "narrow" | "phone"; disabled?: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const text = useSearch((s) => s.text);
  const [focused, setFocused] = useState(false);
  const [clearHover, clearEvents] = useHovering();
  const narrow = variant === "narrow";
  const boxWidth =
    variant === "wide"
      ? { width: SEARCH.wide, flexShrink: 1 }
      : narrow
        ? { flexGrow: SEARCH.narrowGrow, flexShrink: 1, flexBasis: 0, minWidth: SEARCH.narrowMin, maxWidth: SEARCH.narrow }
        : { flex: 1 };
  return (
    <View
      ref={(node) => {
        boxNode.current = node;
      }}
      collapsable={false}
      style={[
        styles.searchBox,
        boxWidth,
        focused ? styles.searchBoxOn : null,
        disabled ? { opacity: 0.5 } : null,
      ]}
    >
      <Icon name="Search" size={14} color={styles.iconMuted} />
      <TextInput
        ref={inputNode as RefObject<NativeTextInput | null>}
        value={text}
        editable={!disabled}
        autoFocus={narrow}
        onChangeText={(next) => searchStore.type(next)}
        onFocus={() => {
          setFocused(true);
          // 排序中点了只读的框不打开结果（不然点「完成」结果就弹出来）
          if (!disabled) searchStore.focus();
        }}
        onBlur={() => setFocused(false)}
        placeholder={i18n.t("search.placeholder")}
        placeholderTextColor={styles.iconMuted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={i18n.t("search.label")}
        style={styles.searchInput}
        {...searchKeys(narrow)}
      />
      {disabled ? null : text ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n.t("search.clear")}
          hitSlop={6}
          {...clearEvents}
          style={({ pressed }) => [styles.searchClear, clearHover ? { backgroundColor: styles.p.pressTint } : null, pressed ? styles.pressed : null]}
          onPress={() => {
            searchStore.clear();
            inputNode.current?.focus();
          }}
        >
          <Icon name="X" size={13} color={styles.iconMuted} />
        </Pressable>
      ) : variant === "phone" ? null : (
        <View style={styles.searchKey}>
          <Text style={styles.searchKeyText}>/</Text>
        </View>
      )}
    </View>
  );
}

/**
 * 顶栏图标态切换器后面：收着是放大镜按钮（悬停说明带「/」），展开是窄框；空着点外面（SearchPopLayer 管）、Esc 收回。
 * 展开、收回时后面的图标排跟着挪，开着的悬停名片全收（不然留在旧横坐标）。
 */
export function SearchToggle() {
  const expanded = useSearch((s) => s.expanded);
  const hover = useHover();
  useEffect(() => hover?.store.hideAll(), [expanded, hover]);
  return expanded ? <SearchBox variant="narrow" /> : <SearchIconButton />;
}

/** 放大镜按钮：展开时整个卸掉，悬停说明跟着收（useTip 卸载时 leave），点的那一下也先收。 */
function SearchIconButton() {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const label = i18n.t("search.open");
  const tip = useTip("search:open", label);
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      ref={(node) => {
        tip.ref.current = node;
        boxNode.current = node;
      }}
      collapsable={false}
      onHoverIn={() => {
        setHover(true);
        tip.onHoverIn();
      }}
      onHoverOut={() => {
        setHover(false);
        tip.onHoverOut();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.searchIconButton, hover ? { backgroundColor: styles.p.pressTint } : null, pressed ? styles.pressed : null]}
      onPress={() => {
        tip.onHoverOut();
        searchStore.expand();
      }}
    >
      <Icon name="Search" size={14} color={styles.iconMuted} />
    </Pressable>
  );
}

/** 指针在不在上面（RN 的 Pressable 样式回调不带悬停）。 */
function useHovering(): [boolean, { onHoverIn(): void; onHoverOut(): void }] {
  const [on, setOn] = useState(false);
  return [on, { onHoverIn: () => setOn(true), onHoverOut: () => setOn(false) }];
}

// ---------- 一条结果 ----------

function Marked({ marks, styles }: { marks: Mark[]; styles: Styles }) {
  return (
    <>
      {marks.map((m, i) =>
        m.hit ? (
          <Text key={i} style={styles.searchMark}>
            {m.text}
          </Text>
        ) : (
          m.text
        ),
      )}
    </>
  );
}

const KIND_STYLE = { idea: "searchKindIdea", req: "searchKindReq", step: "searchKindStep" } as const;

/** 状态那几个字：需求照 search.reqState（不上线的项目做完写「已完成」），步照步的五格；想法没有。 */
function stateWord(i18n: Pick<I18n, "t">, entry: SearchEntry, noDeploy: boolean): string | null {
  if (!entry.state) return null;
  if (entry.kind === "step") return stepState(i18n, entry.state);
  if (entry.state === "live" && noDeploy) return stepState(i18n, "done");
  const key = `search.reqState.${entry.state}`;
  return entry.state in { "to-clarify": 1, clarified: 1, "in-development": 1, live: 1 } ? i18n.t(key as Key, {} as never) : entry.state;
}

/**
 * 一条：类型签、标题（命中处高亮）、状态；第二行是正文命中的摘录（只有正文命中时），不然需求写短名、步写归哪条需求。
 * 摘录、高亮只在这里算（只算露出来的这几条）。
 */
function HitRow({
  hit,
  terms,
  on,
  onPick,
  onPoint,
  onLayout,
}: {
  hit: SearchHit;
  terms: string[];
  on: boolean;
  onPick(): void;
  onPoint?(): void;
  onLayout?(event: LayoutChangeEvent): void;
}) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const { entry } = hit;
  const noDeploy = !!data.project_details.find((p) => p.id === entry.project)?.no_deploy;
  const state = stateWord(i18n, entry, noDeploy);
  const excerpt = hit.inHead ? null : searchExcerpt(entry.body, terms);
  let sub: ReactNode = null;
  if (excerpt) sub = <Marked marks={searchMarks(excerpt, terms)} styles={styles} />;
  else if (entry.kind === "req" && entry.slug) sub = <Marked marks={searchMarks(entry.slug, terms)} styles={styles} />;
  else if (entry.kind === "step" && entry.home) sub = i18n.t("search.home", { name: reqTitle(i18n, entry.project, entry.home, data) });
  return (
    <Pressable
      accessibilityRole="button"
      onLayout={onLayout}
      onHoverIn={onPoint}
      onPress={onPick}
      style={({ pressed }) => [styles.searchRow, on ? styles.searchRowOn : null, pressed ? styles.pressed : null]}
    >
      <View style={styles.searchLine}>
        <Text style={[styles.searchKind, styles[KIND_STYLE[entry.kind]]]}>{i18n.t(`search.kind.${entry.kind}`)}</Text>
        <Text numberOfLines={1} style={styles.searchTitle}>
          <Marked marks={searchMarks(entry.title || entry.slug || entry.id, terms)} styles={styles} />
        </Text>
        {state ? <Text style={styles.searchState}>{state}</Text> : null}
      </View>
      {sub ? (
        <Text numberOfLines={1} style={styles.searchSub}>
          {sub}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 底下一行：命中几条（只列了前 limit 条时说一声）。 */
function totalText(i18n: Pick<I18n, "t">, total: number, shown: number): string {
  return total > shown ? i18n.t("search.capped", { count: total, shown }) : i18n.t("search.total", { count: total });
}

/**
 * 分组的结果列表（桌面浮层、手机铺满的那块共用）：组头是项目图标和名字（当前项目带签），下面一条条；active 是键盘停着的那行。
 * rows 收每行量到的位置（桌面键盘移动时滚进视野）。
 */
function HitList({
  result,
  active,
  onPick,
  onPoint,
  rows,
}: {
  result: SearchResult;
  active: number | null;
  onPick(entry: SearchEntry): void;
  onPoint?(index: number): void;
  rows?: Map<number, { y: number; h: number }>;
}) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  let index = 0;
  return (
    <>
      {result.groups.flatMap((group) => [
        <View key={`g:${group.project}`} style={styles.searchGroup}>
          <ProjectIcon project={group.project} size={15} />
          <Text numberOfLines={1} style={styles.searchGroupName}>
            {projectName(data, group.project)}
          </Text>
          {group.current ? <Text style={styles.searchCurrent}>{i18n.t("search.current")}</Text> : null}
        </View>,
        ...group.hits.map((hit) => {
          const at = index++;
          return (
            <HitRow
              key={`${hit.entry.kind}:${hit.entry.project}:${hit.entry.id}`}
              hit={hit}
              terms={result.terms}
              on={active === at}
              onPick={() => onPick(hit.entry)}
              onPoint={onPoint ? () => onPoint(at) : undefined}
              onLayout={
                rows
                  ? (event) => {
                      const { y, height } = event.nativeEvent.layout;
                      rows.set(at, { y, h: height });
                    }
                  : undefined
              }
            />
          );
        }),
      ])}
    </>
  );
}

/** 搜索要的那几样状态（浮层、铺满的那块都只看这几样）。 */
function useShown(): Pick<SearchState, "query" | "popped" | "scope" | "active"> {
  const query = useSearch((s) => s.query);
  const popped = useSearch((s) => s.popped);
  const scope = useSearch((s) => s.scope);
  const active = useSearch((s) => s.active);
  return { query, popped, scope, active };
}

// ---------- 桌面浮层 ----------

/** 作用域的一个按钮：选中的主色淡底、主色字。 */
function ScopeButton({ label, on, onPress }: { label: string; on: boolean; onPress(): void }) {
  const { styles } = useBoardContext();
  const [hover, events] = useHovering();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={() => {
        onPress();
        // 点了按钮焦点回到框里，接着能上下键、回车
        inputNode.current?.focus();
      }}
      {...events}
      style={[styles.searchScope, on ? styles.searchScopeOn : hover ? { backgroundColor: styles.p.pressTint } : null]}
    >
      <Text style={[styles.searchScopeText, on ? styles.searchScopeTextOn : null]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 桌面结果浮层（根节点里最后几层之一）：锚在框下面，夹在根节点里；顶上作用域两个按钮（带各自命中数），中间分组的结果，底下命中数和键位。
 * 键盘移到的那行滚进视野，指针移到哪行停哪行；点了直达（onPick），按在框和浮层外面收起。current 是左边选中的项目，order 是项目栏的先后。
 */
export function SearchPopLayer({
  rootSize,
  root,
  current,
  order,
}: {
  rootSize: Size;
  root: RefObject<View | null>;
  current: string | null;
  order: readonly string[];
}) {
  const i18n = useI18n();
  const { styles, data, go } = useBoardContext();
  const { query, popped, scope, active } = useShown();
  const expanded = useSearch((s) => s.expanded);
  const [anchor, setAnchor] = useState(null as Rect | null);
  const pop = useRef(null as View | null);
  const list = useRef(null as NativeScrollView | null);
  const rows = useRef(new Map<number, { y: number; h: number }>()).current;
  const view = useRef({ offset: 0, height: 0 });
  const options: SearchOptions = { scope, current, order };
  const shown = popped && !!query.trim();
  const result = shown ? search(data, query, options) : null;
  usePicker({
    hits: () => search(data, searchStore.get().query, options).hits,
    pick: (entry) => goToHit(entry, go),
  });
  // 打开、框换了地方（展开、收起、根节点变了大小）时量框
  useEffect(() => {
    if (!shown) return;
    measureIn(boxNode.current, root.current, setAnchor);
  }, [shown, expanded, rootSize.width, rootSize.height]);
  // 按在框和浮层外面收起（顶栏图标态空着的框一起收）。框收回后面的图标排会左挪，得等这一下按完、点击派完再收，
  // 不然按在项目图标上的点选、拖动落到挪过来的另一个图标上；pressWatch 先挂上，按下时它才赶在这里之前记下「按着」
  useEffect(() => {
    if (!shown && !expanded) return;
    const watch = pressWatch();
    return onPressOutside([boxNode.current, pop.current], () => {
      const now = searchStore.get();
      if (now.expanded && !now.text.trim()) watch.afterPress(() => searchStore.dismiss());
      else searchStore.dismiss();
    });
  }, [shown, expanded, anchor]);
  // 键盘移到的行滚进视野
  useEffect(() => {
    const row = rows.get(active);
    const { offset, height } = view.current;
    if (!row || !height) return;
    if (row.y < offset) list.current?.scrollTo({ y: Math.max(0, row.y - 4), animated: false });
    else if (row.y + row.h > offset + height) list.current?.scrollTo({ y: row.y + row.h - height + 4, animated: false });
  }, [active]);
  if (!result || !anchor) return null;
  const width = Math.min(SEARCH.popW, rootSize.width - 2 * SEARCH.edge);
  const left = Math.max(SEARCH.edge, Math.min(rootSize.width - width - SEARCH.edge, anchor.x));
  const top = anchor.y + anchor.height + SEARCH.gap;
  const maxHeight = Math.max(120, Math.min(SEARCH.popH, rootSize.height - top - SEARCH.edge));
  const scopes = (["all", "current"] as const).filter((s) => s === "all" || current);
  return (
    <View ref={pop} collapsable={false} style={[styles.searchPop, { left, top, width, maxHeight }]}>
      <View style={[styles.searchBar, styles.searchBarTop]}>
        {scopes.map((s) => (
          <ScopeButton key={s} label={i18n.t(`search.scope.${s}`, { count: result.counts[s] })} on={s === scope} onPress={() => searchStore.scope(s)} />
        ))}
      </View>
      <ScrollView
        ref={list}
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ paddingVertical: 4 }}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        onLayout={(event: LayoutChangeEvent) => (view.current.height = event.nativeEvent.layout.height)}
        onScroll={(event: { nativeEvent: { contentOffset: { y: number } } }) => (view.current.offset = event.nativeEvent.contentOffset.y)}
      >
        {result.hits.length ? (
          <HitList
            result={result}
            active={active}
            rows={rows}
            onPick={(entry) => goToHit(entry, go)}
            onPoint={(at) => searchStore.point(at)}
          />
        ) : (
          <Text style={styles.searchEmpty}>{i18n.t("search.empty", { query: query.trim() })}</Text>
        )}
      </ScrollView>
      <View style={[styles.searchBar, styles.searchBarFoot]}>
        <Text style={styles.searchFoot}>{totalText(i18n, result.total, result.hits.length)}</Text>
        <Text style={styles.searchFoot}>{i18n.t("search.keys")}</Text>
      </View>
    </View>
  );
}

// ---------- 手机总览 ----------

/** 手机总览顶栏的框：排序中禁用、收起结果。 */
export function PhoneSearchBox() {
  const sorting = usePhoneSorting();
  useEffect(() => {
    if (sorting) {
      searchStore.dismiss();
      inputNode.current?.blur();
    }
  }, [sorting]);
  return <SearchBox variant="phone" disabled={sorting} />;
}

/** 手机总览：有字时结果铺满顶栏下面（放在顶栏下面那块里，绝对定位盖住）；没有当前项目，搜全部，照项目顺序分组。 */
export function PhoneSearchSheet({ order }: { order: readonly string[] }) {
  const i18n = useI18n();
  const { styles, data, go } = useBoardContext();
  const { query, popped } = useShown();
  const sorting = usePhoneSorting();
  const options: SearchOptions = { order, limit: SEARCH_LIMIT };
  usePicker({
    hits: () => search(data, searchStore.get().query, options).hits,
    pick: (entry) => goToHit(entry, go),
  });
  if (!popped || sorting || !query.trim()) return null;
  const result = search(data, query, options);
  return (
    <View style={styles.searchSheet}>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 16 }}>
        {result.hits.length ? (
          <HitList result={result} active={null} onPick={(entry) => goToHit(entry, go)} />
        ) : (
          <Text style={styles.searchEmpty}>{i18n.t("search.empty", { query: query.trim() })}</Text>
        )}
        {result.hits.length ? (
          <Text style={[styles.searchFoot, { paddingHorizontal: 12, paddingTop: 8 }]}>{totalText(i18n, result.total, result.hits.length)}</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
