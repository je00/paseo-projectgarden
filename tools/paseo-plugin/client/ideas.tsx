// 想法的入口：项目栏「需求」页时间轴「想法」段里的框（段头下面、列表正上方，段折着、没有想法也在），项目栏头「规划」左边的种子按钮
// （「需求」页翻回段里的框、聚焦；「依赖图」「项目数据」页就地弹小框，宽屏是插件自己画的浮层、窄屏从底下弹，直接记到这个项目），
// 侧栏「项目」行尾的种子按钮弹的小框，命令面板「记想法」弹的框。几处的输入框是同一个（IdeaBox）：能分行、跟着长高，回车记下，
// 「记下」在框里：字短时在右端，字长到碰到它或换了行挪到最下面单独一行，字用满框宽。框里没记下的字是想法草稿，存在这台设备上
// （段里的框和栏头小框按项目共用一份，侧栏种子按钮和命令面板共用一份不分项目；ideas-store.ts createDraftStore）。
// 记、改、删、挪先画在界面上，等写完、看板重取回来再收（client/ideas-store.ts）；pg 没成以重取的数据为准，真没写进去才撤回、
// 提示原因。想法照原样分行，最多露 4 行，多了末尾「展开」；想法多了只列最上面 3 条。平时点一行把它点开（一个项目同时只开一行）：
// 字全部露出，下面一行「立项 · 修改 · 删除」；「立项」主色字，派法跟段头的「立项」一样（先弹确认框）；点「修改」字原地变成可改、
// 操作行换成「保存 · 取消」，删除点两下：「删除」原地变危险色字「确认删除」，再点才删。在项目栏的框记下一条，拿到编号后它自动点开
// （原先开着的收起；选择模式里不点开），新想法立项只要「立项」「确认」两下；栏头小框记的也一样，段折着先展开。
// 「想法」段头右边两个小按钮：「选择」进选择模式（点开的行收起；勾选框画在行左边的时间轴轨道上、拖动把手 ≡ 在行右边的留白里，
// 每行的字不挪、不变窄；段头这两个按钮换成「已选 N 条」
// 「立项」「完成」；段里的框照常能记），「归类立项」派一个规划会话（种类 group）先给分组、同意后每组立一条需求；它在跑、
// 等回话时按钮写「归类立项中」，点了进去，想法不锁。拖把手调先后（client/drag.tsx）。
// 只有一条想法时「归类立项」的位置是「立项」，直接立这一条（跟选择模式里勾一条点「立项」一样）。
// 勾几条点「立项」起一个规划会话（种类 promote，标签 pg.idea 是几条的编号）：这几条字下面一行「立项中：会话名」（点了进那个会话）、勾不上、改不了，
// 立成需求后一起从数据里消失，新需求进时间轴「立项」段等你澄清。
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginPopoverProps } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type GestureResponderEvent,
  Platform,
  Pressable,
  Text,
  type TextInput as NativeTextInput,
  StyleSheet,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { groupIdeas, type Idea, sessionReservation } from "../shared/board";
import { IDEA_MAX, ideaText } from "../shared/ideas";
import { problem } from "../shared/problem";
import { Card } from "./card";
import { useProjectSort } from "./adopt";
import { useBoard, useIdeaCalls } from "./data";
import { useDispatchBusy } from "./dispatch";
import { DragHandle, DragRow, type DragSort, useDragSort } from "./drag";
import { placeIdeaPop, type Rect, type Size } from "./bubble";
import { measureIn, useHover, useTip } from "./hover";
import { GardenGlyph } from "./icon";
import { pressedSpot } from "./here";
import { useI18n } from "./i18n";
import {
  boardProjectNow,
  boxCall,
  captureStore,
  createPopStore,
  defaultProject,
  type DraftKey,
  draftStore,
  editSession,
  headAction,
  IDEA_TEXT_BOX,
  ideaActs,
  type IdeaCalls,
  ideaClamp,
  type IdeaKey,
  ideaLong,
  ideaStore,
  ideaTextHeight,
  lastIdeaProjectNow,
  noteIdeaProject,
  NOT_SELECTING,
  openAdded,
  openIdea,
  removeArm,
  savePlace,
  savesOnKey,
  type SavePlace,
  type Selecting,
  selectStore,
  type ShownIdea,
  shownIdeas,
  slot,
  startSelecting,
  submitDraft,
  typingStore,
} from "./ideas-store";
import { timelineFold, unfold, useDraftSettings, useIdeaDraft, useOpen, useScroll } from "./memory";
import { useIdeaFlash, useIdeaFocusIn } from "./search-store";
import { groupHeld, type Holder, ideaHeld, livePromotions, planningBlocker, type SessionLook, sessionLook } from "./live";
import { liveNow, useLive } from "./livefeed";
import { actionLabel, BoardContext, projectName, SessionSubLine, useBoardContext } from "./parts";
import { failureText, problemText, type WriteFailure } from "./problem";
import {
  IDEA_FAB,
  IDEA_POP_W,
  IDEA_SAVE,
  ideaTextRoom,
  makeStyles,
  PROJECT_HEAD,
  PROJECT_TIMELINE,
  type Styles,
} from "./style";
import { useBoxHeight } from "./textbox";
import { caretToEnd, focusStill, onPressOutside, pressWatch } from "./web";
import { busyActionLabel } from "./words";
import { projectOfSpot } from "./where";

/** 分区里先列几条（最新的在上）。 */
const SHOWN = 3;
/** 侧栏小框、窄屏底下弹的框弹出来时宿主连收几次键盘（马上、下一帧、150 毫秒后），过了这么久再聚焦输入框（探路实测）。 */
const FOCUS_DELAY_MS = 220;
/** 弹框标题里想法写多长。 */
const WHERE_MAX = 40;

const NO_IDEAS: readonly Idea[] = [];

function useIdeaState() {
  return useSyncExternalStore(ideaStore.subscribe, ideaStore.get, ideaStore.get);
}

/** 这条想法的立项会话（标签 pg.idea 拆开有它）在跑、等回话：有就是它（编号、完整标题、此刻的状态），没有是 null。 */
function useIdeaHolder(project: string, idea: string | null): SessionLook | null {
  return useLive((live) => (idea ? sessionLook(live, ideaHeld(live, project, [idea]).holder?.agentId) : null));
}

/** 这个项目点开着哪一行（编号），没有是 null。 */
function useOpenIdea(project: string): string | null {
  const get = () => openIdea.of(project);
  return useSyncExternalStore(openIdea.subscribe, get, get);
}

/** 这个项目的选择模式（开没开、勾了哪几条）。 */
export function useSelecting(project: string): Selecting {
  const all = useSyncExternalStore(selectStore.subscribe, selectStore.get, selectStore.get);
  return all.get(project) ?? NOT_SELECTING;
}

/** 确认框标题里一条想法写多长：并成一行，长了截断。 */
function whereOf(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > WHERE_MAX ? `${line.slice(0, WHERE_MAX)}…` : line;
}

// ---------- 项目栏的输入框和「想法」段 ----------

/** 时间轴「想法」段列的想法（最新的在上，刚记还没写完的也在）：段头的条数、段里的行都照它。 */
export function useShownIdeas(project: string): ShownIdea[] {
  const { data } = useBoardContext();
  const state = useIdeaState();
  const items = data.project_details.find((p) => p.id === project)?.ideas.items ?? NO_IDEAS;
  return shownIdeas(items, state, project);
}

/**
 * 「想法」段里的一张卡片：一条想法一行（照原样分行），多了底下一行展开、收起；选择模式里全部列出、每行带勾选框和把手，
 * 拖把手松手就照新先后画、交给服务端存（没存上提示原因）。选择模式的列表往左伸到勾选框左边（勾选框在轨道列上），卡片画在
 * 行后面一层，原生端点勾选框才点得到（style.ts ideaReach）；首末两行自己带圆角。没有想法不画（段是空段）。
 */
export function IdeasList({ project, ideas }: { project: string; ideas: ShownIdea[] }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const calls = useIdeaCalls();
  const toast = useToast();
  const selecting = useSelecting(project);
  const [open, setOpen] = useOpen(`ideas:${project}`);
  const order = ideas.flatMap((i) => (i.id ? [i.id] : []));
  const sort = useDragSort(order, (next) =>
    void ideaStore.move(calls, project, next).then((failure) => {
      if (failure) toast.error(i18n.t("ideas.moveFailed", { reason: failureText(i18n, failure) }));
    }),
  );
  const more = selecting.on ? 0 : ideas.length - SHOWN;
  const listed = open || more <= 0 ? ideas : ideas.slice(0, SHOWN);
  // 搜到的想法要定位过来、却在只露 3 条的后面：先列全部
  const focusing = useIdeaFocusIn(project);
  const hidden = !!focusing && !open && more > 0 && ideas.findIndex((i) => i.id === focusing) >= SHOWN;
  useEffect(() => {
    if (hidden) setOpen(true);
  }, [hidden]);
  if (!ideas.length) return null;
  if (selecting.on) {
    // 分隔线、拎起来的底画在每行自己身上：Card 的线不跟着拖动的行走
    return (
      <View style={styles.ideaList}>
        <Card styles={styles} style={styles.ideaListCard} />
        {ideas.map((idea, index) => {
          const row = (
            <IdeaRow
              project={project}
              idea={idea}
              selecting
              checked={!!idea.id && selecting.picked.includes(idea.id)}
              sort={sort}
              edge={[index === 0 ? styles.ideaRowTop : null, index === ideas.length - 1 ? styles.ideaRowBottom : null]}
            />
          );
          const rule = index ? <View style={[styles.rule, styles.ideaRule]} /> : null;
          return idea.id ? (
            <DragRow key={idea.key} sort={sort} id={idea.id}>
              {sort.active === idea.id ? <View style={[styles.ideaLift, styles.dragLifted]} /> : null}
              {rule}
              {row}
            </DragRow>
          ) : (
            <View key={idea.key}>
              {rule}
              {row}
            </View>
          );
        })}
      </View>
    );
  }
  return (
    <Card styles={styles} divided>
      {listed.map((idea) => (
        <IdeaRow
          key={idea.key}
          project={project}
          idea={idea}
          selecting={false}
          checked={false}
        />
      ))}
      {more > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={({ pressed }) => [styles.tlRow, pressed ? styles.pressed : null]}
          onPress={() => setOpen(!open)}
        >
          <Text style={[styles.status, styles.linkLine]}>
            {open ? i18n.t("ideas.less") : i18n.t("ideas.more", { count: more })}
          </Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

/** 两套按键只挂一套，免得交两次：网页端回车交（onSubmit）、Shift+回车换行，输入法选字时的回车不算（savesOnKey），Esc 叫 onEscape；
 * 手机端回车就是交（submitBehavior），分行只能粘贴。 */
function ideaKeys(onSubmit: () => void, onEscape?: () => void): Partial<TextInputProps> {
  return Platform.OS === "web"
    ? {
        onKeyPress: (event) => {
          const key = event.nativeEvent as IdeaKey;
          if (key.key === "Escape") return onEscape?.();
          if (!savesOnKey(key)) return;
          event.preventDefault();
          onSubmit();
        },
      }
    : { submitBehavior: "submit", onSubmitEditing: onSubmit, returnKeyType: "done" };
}

/** 网页端估的「记下」宽（量到之前先照它算字那一格的宽）：两个 12.5 号字加左右留白。 */
const SAVE_W_GUESS = 2 * 12.5 + 2 * IDEA_SAVE.pad;

/** 网页端外层留白点了也是往框里写字：指针跟字那一格一样是文字光标，不是手形。 */
// RN 的样式类型只认 auto、pointer 两种指针，网页端（react-native-web）照样认 text
const TEXT_CURSOR = Platform.OS === "web" ? ({ cursor: "text" } as unknown as ViewStyle) : null;

/** 字那一格多高：只算字，1 到 5 行（ideas-store.ts ideaTextHeight），「记下」挪不挪都一样。 */
const IDEA_TEXT_FIT = { initial: IDEA_TEXT_BOX.min, fit: ideaTextHeight };

/** 框聚焦、失焦时告诉手机项目页右下角的悬浮种子按钮（ideas-store.ts typingStore）：聚焦着它藏起来，免得键盘顶上来挡住光标。 */
interface Typing {
  focus(): void;
  blur(): void;
}

function useTyping(): Typing {
  const [key] = useState(() => ({}));
  useEffect(() => () => typingStore.blur(key), [key]);
  return useMemo(() => ({ focus: () => typingStore.focus(key), blur: () => typingStore.blur(key) }), [key]);
}

/**
 * 记想法的框，「想法」段、栏头小框、侧栏种子按钮、命令面板的框共用。外面一层（styles.ideaShell）画边、圆角、页面底色和四周留白，
 * 聚焦描主题色的边，点留白、点底栏空着的地方也把光标放进去；里面字那一格零边框、透明底，只放字：字多折行、跟着长高，到 5 行在格里滚
 * （ideas-store.ts IDEA_TEXT_BOX），上面隔着留白、下面隔着按钮，滚动的字碰不到边、也不会被「记下」盖住。
 * 「记下」不叠在字上：字短时跟字一行排在右端（整框 38 高、按钮上下居中）；字长到碰到它或换了行，整框竖着排、按钮挪到框底单独一栏靠右
 * （styles.ideaFoot），字用满框宽；删短到在右端还能空出约两个字宽再挪回（ideas-store.ts savePlace）。两种排法字那一格都是外面那层的
 * 第一个孩子、只换外面那层的方向，挪来挪去框不重挂、不丢焦点、不打断输入法。量字排成一行多宽用一份看不见的同字号字（styles.ideaMeasure），
 * 网页端、手机上一样量。没字（只有空白也算）时按钮灰着点不了；点了交、焦点留在框里接着记。聚焦、失焦都不改变框的高，下面的东西不跳。
 * 按键说明在按钮的悬停提示里（网页端）。onEscape：网页端在框里按 Esc 做什么（栏头小框关掉）。typing：聚焦、失焦要告诉谁（「想法」段的框
 * 告诉手机的悬浮种子按钮）。
 */
function IdeaBox({
  value,
  onChangeText,
  onSubmit,
  onEscape,
  styles,
  label,
  placeholder,
  hint,
  save,
  input,
  typing,
}: {
  value: string;
  onChangeText(text: string): void;
  onSubmit(): void;
  onEscape?: () => void;
  styles: Styles;
  /** 读屏念的名字。 */
  label: string;
  placeholder: string;
  /** 按钮的悬停提示（怎么按）、按钮上的字。 */
  hint: string;
  save: string;
  input?: RefObject<NativeTextInput | null>;
  typing?: Typing;
}) {
  const own = useRef<NativeTextInput>(null);
  const ref = input ?? own;
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [saveW, setSaveW] = useState(SAVE_W_GUESS);
  const [boxW, setBoxW] = useState(0);
  const [textW, setTextW] = useState(null as number | null);
  const [was, setWas] = useState("right" as SavePlace);
  const place = savePlace({
    filled: value !== "",
    newline: value.includes("\n"),
    width: textW,
    room: ideaTextRoom(boxW, saveW),
    now: was,
  });
  if (place !== was) setWas(place);
  const below = place === "below";
  const box = useBoxHeight(ref, value, IDEA_TEXT_BOX, IDEA_TEXT_FIT);
  const ready = ideaText(value) !== "";
  return (
    <Pressable
      accessible={false}
      focusable={false}
      onPress={() => ref.current?.focus()}
      onLayout={(event) => {
        const width = event.nativeEvent.layout.width;
        setBoxW((old) => (old === width ? old : width));
      }}
      style={[styles.ideaShell, below ? styles.ideaShellBelow : styles.ideaShellRow, focused ? styles.ideaShellOn : null, TEXT_CURSOR]}
    >
      <TextInput
        ref={ref}
        multiline
        value={value}
        onChangeText={onChangeText}
        onContentSizeChange={box.onContentSizeChange}
        onLayout={box.onLayout}
        onFocus={() => {
          setFocused(true);
          typing?.focus();
        }}
        onBlur={() => {
          setFocused(false);
          typing?.blur();
        }}
        {...ideaKeys(onSubmit, onEscape)}
        maxLength={IDEA_MAX}
        placeholder={placeholder}
        placeholderTextColor={styles.iconMuted}
        accessibilityLabel={label}
        style={[styles.ideaInput, below ? { height: box.height } : { flex: 1, minWidth: 0, height: box.height }]}
      />
      {/* 量字排成一行多宽：零大小、裁掉的一块里放一块很宽的，字照自己的宽排，跟框里同字号 */}
      <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={styles.ideaMeasure}>
        <View style={styles.ideaMeasureRow}>
          <Text
            onLayout={(event) => {
              const width = Math.ceil(event.nativeEvent.layout.width);
              setTextW((old) => (old === width ? old : width));
            }}
            style={{ fontSize: styles.ideaInput.fontSize, lineHeight: styles.ideaInput.lineHeight }}
          >
            {value}
          </Text>
        </View>
      </View>
      <View style={styles.ideaFoot}>
        {/* 外面这层只管悬停：灰着的按钮（disabled）自己收不到悬停，按键说明也要出 */}
        <Pressable
          focusable={false}
          accessible={false}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          onLayout={(event) => {
            const width = Math.ceil(event.nativeEvent.layout.width);
            setSaveW((was) => (was === width ? was : width));
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={save}
            accessibilityHint={hint}
            accessibilityState={{ disabled: !ready }}
            disabled={!ready}
            onPress={() => {
              setHovered(false);
              onSubmit();
              ref.current?.focus();
            }}
            style={({ pressed }) => [
              styles.ideaSave,
              !ready ? styles.ideaSaveOff : pressed ? { opacity: 0.75 } : hovered ? { opacity: 0.88 } : null,
            ]}
          >
            <Text numberOfLines={1} style={[styles.ideaSaveText, ready ? null : styles.ideaSaveTextOff]}>
              {save}
            </Text>
          </Pressable>
        </Pressable>
      </View>
      {hovered && Platform.OS === "web" ? (
        <View pointerEvents="none" style={[styles.float, styles.ideaTip]}>
          <Text style={styles.ideaTipText}>{hint}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * 记一条（ideaStore.add）。saved 是记上了要做的（弹「已记到…」）：pg 一成就叫，不等看板重取（要多 1 到 2 秒）；pg 没成、
 * 重取回来却已记上（推送被拒）的收尾时叫。opens（项目栏的框）：记上了、看板重取回来后把这一条点开（ideas-store.ts openAdded）。
 */
function addIdea(
  calls: IdeaCalls,
  project: string,
  body: string,
  { saved, opens = false }: { saved?: () => void; opens?: boolean } = {},
): Promise<WriteFailure | null> {
  noteIdeaProject(project);
  let told = false;
  let id: string | null = null;
  const watching: IdeaCalls = {
    ...calls,
    add: async (input) => {
      const out = await calls.add(input);
      id = out.id;
      if (out.ok && saved) {
        told = true;
        saved();
      }
      return out;
    },
  };
  return ideaStore.add(watching, project, body).then((failure) => {
    if (!failure) {
      if (saved && !told) saved();
      if (opens) openAdded(project, id);
    }
    return failure;
  });
}

/** 看板上的项目都交给草稿：已经没有的项目的草稿清掉。 */
function usePruneDrafts(ids: readonly string[] | undefined) {
  const joined = ids?.join("\n") ?? null;
  useEffect(() => {
    if (joined !== null) draftStore.prune(joined ? joined.split("\n") : []);
  }, [joined]);
}

/** 栏头种子按钮翻回「想法」段的框时框上面再留多高：段头一行（最矮的）加段身上留白，再空一点，段头跟着露出来。 */
const HEAD_ABOVE = PROJECT_TIMELINE.headMinH + PROJECT_TIMELINE.bodyPadTop + 8;

/** 弹出来过 delay 毫秒把光标放进框里、挪到末尾（带着草稿弹出来的接着写）。 */
function useFocusLater(input: RefObject<NativeTextInput | null>, draft: DraftKey, delay: number) {
  useEffect(() => {
    const timer = setTimeout(() => {
      const node = input.current;
      node?.focus();
      if (!caretToEnd(node)) {
        const end = draftStore.get(draft).length;
        node?.setSelection(end, end);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [input, draft, delay]);
}

/**
 * 记想法的框（「需求」页时间轴「想法」段里，段头下面、列表正上方；段折着、没有想法、选择模式里都在）：字是这个项目的想法草稿
 * （跟栏头种子按钮的小框共用；换项目换成那个项目自己的，换标签页、离开页面、刷新都还在）。记一条，框里的字清掉、焦点留着接着记，
 * 不弹提示：新的一条出在框正下面、自动点开（选择模式里不点开），段折着先展开；真没记上把字放回去（框里又写了新的就不动）、提示原因。
 * 栏头种子按钮叫它（boxCall）：翻回来让框露出（连段头一起），光标放进框里。
 */
export function IdeaInput({ project }: { project: string }) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const calls = useIdeaCalls();
  const toast = useToast();
  const scroll = useScroll();
  const [text, setText] = useIdeaDraft(project);
  const wrap = useRef(null as View | null);
  const input = useRef<NativeTextInput>(null);
  const typing = useTyping();
  usePruneDrafts(data.projects.map((p) => p.id));
  useEffect(
    () =>
      boxCall.listen((called) => {
        if (called !== project) return;
        focusStill(input.current);
        scroll?.reveal(wrap.current, HEAD_ABOVE);
      }),
    [project, scroll],
  );
  const submit = () => {
    const adding = submitDraft(draftStore, project, (body) => addIdea(calls, project, body, { opens: true }));
    if (!adding) return;
    unfold(timelineFold(project, "ideas"));
    void adding.then((failure) => {
      if (failure) toast.error(i18n.t("ideas.addFailed", { reason: failureText(i18n, failure) }));
    });
  };
  return (
    <View ref={wrap} collapsable={false}>
      <IdeaBox
        input={input}
        typing={typing}
        value={text}
        onChangeText={setText}
        onSubmit={submit}
        styles={styles}
        label={i18n.t("ideas.placeholder")}
        placeholder={i18n.t("ideas.placeholder")}
        hint={i18n.t("ideas.hint")}
        save={i18n.t("ideas.save")}
      />
    </View>
  );
}

/**
 * 栏头种子按钮弹的小框里的东西（宽屏的浮层、窄屏底下弹的框共用）：只有记想法的框，不写项目名、不选项目，记到这个项目。字是这个项目的
 * 想法草稿（跟「想法」段里的框共用），弹出来过 delay 毫秒聚焦、光标放到末尾。记下：框关掉（onDone），写进计划了弹「已记到『项目名』」，
 * 标签页不换；回到「需求」页这一条在最上面、点开着（段折着先展开）。真没记上提示原因、字放回草稿。网页端在框里按 Esc 也关。
 */
function IdeaPopBox({ project, delay, onDone }: { project: string; delay: number; onDone(): void }) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const calls = useIdeaCalls();
  const toast = useToast();
  const [text, setText] = useIdeaDraft(project);
  const input = useRef<NativeTextInput>(null);
  useFocusLater(input, project, delay);
  const submit = () => {
    const name = projectName(data, project);
    const saved = () => toast.show(i18n.t("ideas.saved", { project: name }), { variant: "success" });
    const adding = submitDraft(draftStore, project, (body) => addIdea(calls, project, body, { saved, opens: true }));
    if (!adding) return;
    unfold(timelineFold(project, "ideas"));
    onDone();
    void adding.then((failure) => {
      if (failure) toast.error(i18n.t("ideas.addFailed", { reason: failureText(i18n, failure) }));
    });
  };
  const placeholder = i18n.t("ideas.placeholder");
  return (
    <IdeaBox
      input={input}
      value={text}
      onChangeText={setText}
      onSubmit={submit}
      onEscape={onDone}
      styles={styles}
      label={placeholder}
      placeholder={placeholder}
      hint={i18n.t("ideas.hint")}
      save={i18n.t("ideas.save")}
    />
  );
}

/** 栏头小框开着哪个项目的（宽屏浮层，IdeaPopLayer 画）：measure 量种子按钮加「规划」那一块和项目栏头，owns 是种子按钮（按在它上面不算点外面）。 */
interface IdeaPop {
  project: string;
  measure(done: (anchor: Rect, column: Rect) => void): void;
  owns: RefObject<View | null>;
}

export const ideaPop = createPopStore<IdeaPop>();

/**
 * 底下弹的记想法的框（SDK 的 Modal，画在看板外面，框里把看板上下文再提供一次）：手机项目页的悬浮种子按钮、宽屏没有悬浮层可画时的栏头种子按钮共用。
 * 记到这个项目、跟「想法」段的框共用草稿（IdeaPopBox）；记下了关。
 */
function IdeaSheet({ project, open, onClose }: { project: string; open: boolean; onClose(): void }) {
  const i18n = useI18n();
  const board = useBoardContext();
  return (
    <Modal title={i18n.t("ideas.capture")} open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <Modal.Content contentContainerStyle={{ padding: 12, gap: 0 }}>
        {open ? (
          <BoardContext.Provider value={board}>
            <IdeaPopBox project={project} delay={FOCUS_DELAY_MS} onDone={onClose} />
          </BoardContext.Provider>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

/**
 * 手机项目页（「需求」「依赖图」「项目数据」三页一样）右下角常驻的圆种子按钮（主题主色实心、反色图标、投影，外圈主题色柔光环；照 style.ts IDEA_FAB）：
 * 点了从底下弹记想法的框（IdeaSheet），记到这个项目，跟「想法」段的框共用草稿；记下了框关掉、提示「已记到『项目名』」，「想法」段展开、
 * 新那条点开，标签页和滚到的地方都不动。「需求」页的框、原地改的框聚焦着时藏起来（键盘顶上来会挡住光标），失焦了回来。换了项目框关掉。
 * 三页滚到底多留 IDEA_FAB.room，末行露在它上面（client/project.tsx ProjectPane）。
 */
export function ProjectIdeaFab({ project }: { project: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [sheet, setSheet] = useState(false);
  const typing = useSyncExternalStore(typingStore.subscribe, typingStore.get, typingStore.get);
  useEffect(() => setSheet(false), [project]);
  return (
    <>
      {typing ? null : (
        <View style={styles.ideaFabHalo}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t("ideas.capture")}
            onPress={() => setSheet(true)}
            hitSlop={IDEA_FAB.halo}
            style={({ pressed }) => [styles.ideaFab, pressed ? styles.ideaFabPressed : null]}
          >
            <GardenGlyph icon="seed" size={IDEA_FAB.icon} color={styles.p.accentForeground} />
          </Pressable>
        </View>
      )}
      <IdeaSheet project={project} open={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

/**
 * 桌面项目栏头「规划」左边的种子按钮（只有图标，悬停说「记想法」；跟「规划」隔开，点按范围不往右伸进空隙）：「需求」页点了翻回「想法」段里的框、
 * 光标放进去（boxCall）；「依赖图」「项目数据」页就地弹小框，贴在栏头下面的浮层（IdeaPopLayer 画，开着时种子按钮主题主色淡底），没有悬浮层可画时
 * 从底下弹（IdeaSheet）；再点一下关。换标签页、换项目、种子按钮没了，小框关掉，没记下的字留在草稿里。手机栏头没有它（ProjectIdeaFab）。
 * anchor 是种子按钮和「规划」那一块，column 是项目栏头，都量相对根节点的位置。
 */
export function HeadIdeaButton({
  project,
  tab,
  anchor,
  column,
}: {
  project: string;
  tab: string;
  anchor: RefObject<View | null>;
  column: RefObject<View | null>;
}) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const hover = useHover();
  const label = i18n.t("ideas.capture");
  const tip = useTip(`idea-capture:${project}`, label);
  const [hovered, setHovered] = useState(false);
  const [sheet, setSheet] = useState(false);
  const popped = useSyncExternalStore(ideaPop.subscribe, () => ideaPop.get()?.project === project);
  useEffect(() => {
    setSheet(false);
    return () => ideaPop.closeIf(project);
  }, [project, tab]);
  const press = () => {
    tip.onHoverOut();
    if (tab === "reqs") return boxCall.call(project);
    if (!hover) return setSheet(true);
    const root = hover.root;
    ideaPop.toggle({
      project,
      owns: tip.ref,
      measure: (done) =>
        measureIn(anchor.current, root.current, (at) => measureIn(column.current, root.current, (box) => done(at, box))),
    });
  };
  const on = popped || sheet;
  return (
    <>
      <Pressable
        ref={tip.ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={{ top: 4, bottom: 4, left: 4, right: 0 }}
        onHoverIn={() => {
          setHovered(true);
          tip.onHoverIn();
        }}
        onHoverOut={() => {
          setHovered(false);
          tip.onHoverOut();
        }}
        onPress={press}
        style={({ pressed }) => [
          styles.headBulb,
          on
            ? pressed
              ? styles.ghostIconOnPressed
              : hovered
                ? styles.ghostIconOnHover
                : styles.ghostIconOn
            : pressed
              ? styles.ghostIconPressed
              : hovered
                ? styles.ghostIconHover
                : null,
        ]}
      >
        <GardenGlyph
          icon="seed"
          size={15}
          color={on ? styles.p.accentText : hovered ? theme.colors.foreground : theme.colors.foregroundMuted}
        />
      </Pressable>
      <IdeaSheet project={project} open={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

/**
 * 宽屏上栏头种子按钮弹的小框（根节点里、悬浮层前面画）：贴在栏头那一行下面，右端对齐「规划」右端，最宽 IDEA_POP_W，不出项目栏
 * （client/bubble.ts placeIdeaPop）；根节点、项目栏变了宽重新量。网页端按在小框和种子按钮外面就关；手机原生端（平板）垫一层透明的底，按了关。
 */
export function IdeaPopLayer({ rootSize }: { rootSize: Size }) {
  const { styles } = useBoardContext();
  const pop = useSyncExternalStore(ideaPop.subscribe, ideaPop.get, ideaPop.get);
  const box = useRef(null as View | null);
  const [at, setAt] = useState(null as { project: string; left: number; top: number; width: number } | null);
  useEffect(() => {
    if (!pop) {
      setAt(null);
      return;
    }
    let live = true;
    pop.measure((anchor, column) => {
      if (live) setAt({ project: pop.project, ...placeIdeaPop(anchor, column, IDEA_POP_W, PROJECT_HEAD.pad) });
    });
    return () => {
      live = false;
    };
  }, [pop, rootSize.width, rootSize.height]);
  const shown = pop && at?.project === pop.project ? at : null;
  const open = !!shown;
  useEffect(() => (open && pop ? onPressOutside([box.current, pop.owns.current], ideaPop.close) : undefined), [open, pop]);
  if (!pop || !shown) return null;
  return (
    <>
      {Platform.OS === "web" ? null : (
        <Pressable accessible={false} onPress={ideaPop.close} style={[StyleSheet.absoluteFill, { zIndex: styles.ideaPop.zIndex }]} />
      )}
      <View
        ref={box}
        collapsable={false}
        style={[styles.float, styles.ideaPop, { left: shown.left, top: shown.top, width: shown.width }]}
      >
        <IdeaPopBox key={pop.project} project={pop.project} delay={0} onDone={ideaPop.close} />
      </View>
    </>
  );
}

/**
 * 一条想法。平时只有字，点字把这一行点开（ideas-store.ts openIdea，一个项目同时只开一行，点别的行这一行收起）：字全部露出，
 * 下面一行操作「立项 · 修改 · 删除」，超过 4 行的右端「收起」；再点字收起。点「修改」字原地变成可改（IdeaEdit）。刚记还没写完的那条
 * 灰着、右边写「正在保存」，点不开；正在立项的那条字下面一行会话子行「立项中：会话名」（parts.tsx SessionSubLine，点了跳到那个会话），
 * 只为露全文才点得开（ideas-store.ts ideaActs）。
 * 点不开的长想法、选择模式里的行在原处展开、收起。选择模式里整行点了勾上、取消，跟平时一样排（字不挪、不变窄）：勾选框画在
 * 行左边的时间轴轨道上（style.ts IDEA_PICK），按得到的那块往左伸到它（ideaReach），点勾选框、点字一样；把手叠在行右上角，
 * 按在它上面只点不拖也算点了这一行。勾选的那块不包着把手（网页端拖完松手不勾）。edge 是贴着卡片上下边时的圆角。
 */
function IdeaRow({
  project,
  idea,
  selecting,
  checked,
  sort,
  edge,
}: {
  project: string;
  idea: ShownIdea;
  selecting: boolean;
  checked: boolean;
  sort?: DragSort;
  edge?: (ViewStyle | null)[];
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [full, setFull] = useState(null as number | null);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const id = idea.id;
  const holder = useIdeaHolder(project, id);
  const scroll = useScroll();
  const row = useRef(null as View | null);
  // 顶栏搜到这一条跳过来（client/search-store.ts ideaFocus）：滚进视野、闪一下底色；选择模式里不接
  const flash = useIdeaFlash(project, selecting ? null : id, () => scroll?.reveal(row.current, 40));
  const openId = useOpenIdea(project);
  const acts = ideaActs({ id, held: !!holder, long: ideaLong(full, styles.text.lineHeight) });
  // 点不开的、选择模式里的：长想法在原处展开、收起
  const local = selecting || !acts.opens;
  const open = local ? expanded : openId === id;
  // 收起了（点了别的行、进了选择模式、立项开始了）就不再是修改中
  if (editing && (local || !open)) setEditing(false);
  const saving = !id ? <Text style={[styles.small, { lineHeight: 25 }]}>{i18n.t("ideas.saving")}</Text> : null;
  const sub = holder ? <SessionSubLine kind="promote" session={holder} /> : null;
  if (selecting) {
    const locked = !id || !!holder;
    const on = checked && !locked;
    const toggle = () => {
      if (id) selectStore.toggle(project, id);
    };
    const box = (
      <View style={[styles.ideaCheckBox, on ? styles.ideaCheckOn : null, locked ? { opacity: 0.4 } : null]}>
        {on ? <Icon name="Check" size={11} color={styles.p.accentForeground} /> : null}
      </View>
    );
    const words = <IdeaWords idea={idea} full={full} onFull={setFull} open={expanded} onOpen={setExpanded} lessBelow on={on} />;
    // 勾选框在这一行伸进轨道列的那截里（styles.ideaReach），不在框外：原生端点勾选框才点得到
    return (
      <View>
        {locked ? (
          // 锁着的行不套 disabled 的 Pressable：灰掉的勾选框只是画出来的，底下的会话子行网页端、手机上都点得进
          <View style={styles.ideaReach}>
            <View
              accessible
              accessibilityRole="checkbox"
              accessibilityLabel={i18n.t("ideas.pick", { text: idea.text })}
              accessibilityState={{ checked: false, disabled: true }}
              style={styles.ideaCheck}
            >
              {box}
            </View>
            <View style={[styles.ideaRow, edge]}>
              <View style={styles.ideaBody}>
                {words}
                {sub}
              </View>
              {saving}
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={i18n.t("ideas.pick", { text: idea.text })}
            accessibilityState={{ checked: on }}
            aria-checked={on}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onPress={toggle}
            style={styles.ideaReach}
          >
            <View style={styles.ideaCheck}>{box}</View>
            <View style={[styles.ideaRow, edge, on ? styles.ideaRowOn : hovered ? styles.outlineHover : null]}>
              <View style={styles.ideaBody}>{words}</View>
            </View>
          </Pressable>
        )}
        {id && !locked && sort ? (
          <DragHandle
            sort={sort}
            id={id}
            label={i18n.t("ideas.drag", { text: idea.text })}
            color={styles.iconMuted}
            style={styles.ideaTool}
            iconStyle={styles.ideaGrip}
            onTap={toggle}
          />
        ) : null}
      </View>
    );
  }
  const setOpen = (next: boolean) => {
    if (id) (next ? openIdea.open : openIdea.closeIf)(project, id);
  };
  return (
    <View ref={row} collapsable={false} style={[styles.ideaRow, flash ? styles.ideaFlash : null]}>
      <View style={styles.ideaBody}>
        {editing && id ? (
          <IdeaEdit project={project} id={id} was={idea.text} height={full} onClose={() => setEditing(false)} />
        ) : (
          <IdeaWords
            idea={idea}
            full={full}
            onFull={setFull}
            open={open}
            onOpen={local ? setExpanded : setOpen}
            onPress={local ? undefined : () => setOpen(!open)}
            lessBelow={local}
          />
        )}
        {sub}
        {open && !local && !editing && (acts.edits || acts.collapse) ? (
          <ActRow onCollapse={acts.collapse ? () => setOpen(false) : undefined}>
            {acts.edits && id
              ? [
                  <PromoteAct key="promote" project={project} idea={idea} id={id} />,
                  <ActButton
                    key="change"
                    label={i18n.t("ideas.change")}
                    a11y={i18n.t("ideas.edit", { text: idea.text })}
                    onPress={() => setEditing(true)}
                  />,
                  <RemoveAct key="remove" project={project} id={id} text={idea.text} />,
                ]
              : []}
          </ActRow>
        ) : null}
      </View>
      {saving}
    </View>
  );
}

/**
 * 点开的行字下面的操作行：几个小号按钮，中间一个点；onCollapse 有就在右端放「收起」。放不下折行，不截字。跟字隔 7（style.ts IDEA_EDIT.actsGap）；
 * 修改中（flush）这道空隙由外扩的输入框的内边距、边和下外边距占满，操作行不再往下挪。
 */
function ActRow({ children, onCollapse, flush = false }: { children: ReactNode[]; onCollapse?: () => void; flush?: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <View style={[styles.ideaActs, flush ? styles.ideaActsFlush : null]}>
      {children.flatMap((child, index) =>
        index
          ? [
              <Text key={`dot-${index}`} accessible={false} importantForAccessibility="no" style={styles.ideaActText}>
                ·
              </Text>,
              child,
            ]
          : [child],
      )}
      {onCollapse ? <ActButton label={i18n.t("ideas.collapse")} tone="link" onPress={onCollapse} style={styles.ideaActLess} /> : null}
    </View>
  );
}

/** 操作行里的一个按钮：灰字，main 是「保存」（深色加粗），link 是「立项」「收起」（主色字），danger 是「确认删除」（危险色字加粗）；disabled 灰掉点不了。 */
function ActButton({
  label,
  a11y,
  tone,
  style,
  node,
  live,
  disabled = false,
  onPress,
}: {
  label: string;
  a11y?: string;
  tone?: "main" | "link" | "danger";
  style?: ViewStyle;
  node?: RefObject<View | null>;
  /** 字会原地变（「删除」变「确认删除」），读屏跟着念。 */
  live?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const { styles, theme } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const color =
    tone === "main"
      ? styles.ideaActMain
      : tone === "link"
        ? { color: styles.p.accentText }
        : tone === "danger"
          ? styles.ideaConfirmText
          : hovered
            ? { color: theme.colors.foreground }
            : null;
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityLiveRegion={live ? "polite" : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: 4, bottom: 4 }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.ideaAct,
        style,
        disabled ? { opacity: 0.4 } : pressed ? styles.ghostIconPressed : hovered ? styles.ghostIconHover : null,
      ]}
    >
      <Text style={[styles.ideaActText, color]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 操作行最前面的「立项」（主色字）：立这一条，派法跟段头的「立项」一样（usePromote，先弹确认框）；派出去还没开出会话时灰着点不了。
 * 正在立项、还在保存的没有这一项（ideas-store.ts ideaActs）。
 */
function PromoteAct({ project, idea, id }: { project: string; idea: ShownIdea; id: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const promote = usePromote(project, [idea]);
  const pending = useDispatchBusy(board.dispatchStore, sessionReservation({ kind: "promote", project, ideas: [id] }));
  return (
    <ActButton
      label={actionLabel(i18n, "promote")}
      a11y={i18n.t("ideas.promoteLabel", { text: idea.text })}
      tone="link"
      disabled={pending}
      onPress={() => promote([id])}
    />
  );
}

/**
 * 操作行的「删除」：点了原地换成危险色字「确认删除」（想法的字不动），再点才删（先画在界面上，没删掉回到原处、提示原因）。
 * 点别处、这一行收起、过 4 秒恢复成「删除」（ideas-store.ts removeArm）。
 */
function RemoveAct({ project, id, text }: { project: string; id: string; text: string }) {
  const i18n = useI18n();
  const calls = useIdeaCalls();
  const toast = useToast();
  const armed = useSyncExternalStore(removeArm.subscribe, removeArm.get, removeArm.get) === slot(project, id);
  const node = useRef(null as View | null);
  useEffect(() => {
    if (!armed) return;
    const off = onPressOutside(node.current, removeArm.clear);
    return () => {
      off();
      // 行收起了、删掉了时别留着等确认
      removeArm.clearIf(project, id);
    };
  }, [armed, project, id]);
  const remove = () => {
    removeArm.clear();
    openIdea.closeIf(project, id);
    void ideaStore.remove(calls, project, id).then((failure) => {
      if (failure) toast.error(i18n.t("ideas.removeFailed", { reason: failureText(i18n, failure) }));
    });
  };
  return (
    <ActButton
      node={node}
      live
      label={i18n.t(armed ? "ideas.confirmRemove" : "ideas.remove")}
      a11y={i18n.t(armed ? "ideas.confirmRemoveLabel" : "ideas.removeLabel", { text })}
      tone={armed ? "danger" : undefined}
      onPress={() => (armed ? remove() : removeArm.arm(project, id))}
    />
  );
}

/**
 * 一条想法的字：照原样分行。最多露 4 行（ideas-store.ts ideaClamp，按全文量出来的高算），多了第 4 行右端盖一块「…展开」，
 * open 时画全。onPress 是点字做什么（平时点开、收起这一行；选择模式、点不开的没有）。lessBelow（在原处展开的）画全时底下一行
 * 「收起」；点开的行「收起」在操作行里。点「…展开」「收起」不算点了整行（不勾）。只露 4 行靠外面一层限高裁掉；全文的高（onFull）
 * 量另一份看不见、不受限高的字。on 是这行勾上了（盖的那块跟着垫主色淡底）。
 */
function IdeaWords({
  idea,
  full,
  onFull,
  open,
  onOpen,
  onPress,
  lessBelow,
  on,
}: {
  idea: ShownIdea;
  full: number | null;
  onFull(height: number): void;
  open: boolean;
  onOpen(open: boolean): void;
  onPress?: () => void;
  lessBelow: boolean;
  on?: boolean;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const line = styles.text.lineHeight;
  const clamp = ideaClamp(full, line, open);
  const hover = hovered && onPress ? styles.outlineHover : null;
  const words = (
    <View style={clamp.lines ? { maxHeight: clamp.lines * line, overflow: "hidden" } : null}>
      <Text style={[styles.text, { flexShrink: 0 }, idea.pending ? { color: styles.iconMuted } : null]}>{idea.text}</Text>
      {/* 量全文高的一份：看不见、不占地方、不受限高（安卓量限高里的字只给到限高，认不出超过 4 行） */}
      <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={styles.ideaGhost}>
        <Text onLayout={(event) => onFull(event.nativeEvent.layout.height)} style={styles.text}>
          {idea.text}
        </Text>
      </View>
    </View>
  );
  const toggle = (next: boolean) => (event: GestureResponderEvent) => {
    event.stopPropagation();
    onOpen(next);
  };
  return (
    <>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={idea.text}
          accessibilityState={{ expanded: open }}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          onPress={onPress}
          style={[styles.ideaText, hover]}
        >
          {words}
        </Pressable>
      ) : (
        <View style={styles.ideaText}>{words}</View>
      )}
      {clamp.toggle === "expand" ? (
        <Pressable accessibilityRole="button" onPress={toggle(true)} style={[styles.ideaMore, hover]}>
          <View style={on ? styles.ideaMoreOn : null}>
            <Text style={styles.text}>
              {"… "}
              <Text style={styles.linkLine}>{i18n.t("ideas.expand")}</Text>
            </Text>
          </View>
        </Pressable>
      ) : null}
      {clamp.toggle === "collapse" && lessBelow ? (
        <Pressable accessibilityRole="button" onPress={toggle(false)} style={styles.ideaLess}>
          <Text style={[styles.text, styles.linkLine]}>{i18n.t("ideas.collapse")}</Text>
        </Pressable>
      ) : null}
    </>
  );
}

/**
 * 原地改：字在原地变成可改（ideaEdit 跟显示时同字号、同行高、零内边距、零边框，从显示时量到的全文高 height 起、跟着字长高，
 * 不封顶），外面套一个往行四周留白外扩的输入框（styles.ideaEditBox：页面底色、主题色细边），字的位置、宽、折行不动，光标放到末尾；
 * 下面操作行「保存 · 取消」，字、操作行的位置和整行高跟点开时一样。回车、「保存」、点到别处存，Esc、「取消」
 * 不存：失焦等这一下按完再定（ideas-store.ts editSession），没改动、删空了不存（ideaStore.edit）。存完回到点开的样子。
 * 这一块没了（点了别的行、收起、换走）也算点到别处，存；拿掉之前先失焦（安卓上焦点还在框上就拿掉会跳到别的输入框）。
 * 聚焦着时手机的悬浮种子按钮藏起来（useTyping）。
 */
function IdeaEdit({
  project,
  id,
  was,
  height,
  onClose,
}: {
  project: string;
  id: string;
  was: string;
  height: number | null;
  onClose(): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const calls = useIdeaCalls();
  const toast = useToast();
  const [text, setText] = useState(was);
  const input = useRef<NativeTextInput>(null);
  const line = styles.text.lineHeight;
  const typing = useTyping();
  const box = useBoxHeight(input, text, { min: line, max: Infinity }, { initial: height ?? line, fit: (content) => Math.max(line, Math.ceil(content)) });
  const latest = useRef({ onClose, save: () => {} });
  latest.current = {
    onClose,
    save: () =>
      void ideaStore.edit(calls, project, id, text, was).then((failure) => {
        if (failure) toast.error(i18n.t("ideas.editFailed", { reason: failureText(i18n, failure) }));
      }),
  };
  const [session] = useState(() =>
    editSession({
      // 先失焦再拿掉框：焦点还在框上就拿掉，安卓把焦点交给别的输入框（栏头记想法的框）、键盘不收
      close: () => {
        input.current?.blur();
        latest.current.onClose();
      },
      save: () => latest.current.save(),
      afterPress: (fn) => pressWatch().afterPress(fn),
    }),
  );
  useEffect(() => {
    // 赶在让它失焦的那一下按下之前挂上
    pressWatch();
    const timer = setTimeout(() => {
      const node = input.current;
      node?.focus();
      if (!caretToEnd(node)) node?.setSelection(was.length, was.length);
    }, 0);
    return () => {
      clearTimeout(timer);
      session.submit();
    };
  }, []);
  // 这一行要收起了（点了别的行、进了选择模式）：趁框还在先失焦。等到拿掉框的那一次提交里再失焦就晚了，安卓把焦点交给栏头记想法的框、键盘不收
  useEffect(
    () =>
      openIdea.subscribe(() => {
        if (openIdea.of(project) !== id) input.current?.blur();
      }),
    [project, id],
  );
  return (
    <>
      <View style={styles.ideaEditBox}>
        <TextInput
          ref={input}
          multiline
          value={text}
          onChangeText={setText}
          onContentSizeChange={box.onContentSizeChange}
          onLayout={box.onLayout}
          onFocus={typing.focus}
          onBlur={() => {
            typing.blur();
            session.blur();
          }}
          {...ideaKeys(session.submit, session.cancel)}
          maxLength={IDEA_MAX}
          accessibilityLabel={i18n.t("ideas.edit", { text: was })}
          accessibilityHint={i18n.t("ideas.editHint")}
          style={[styles.ideaEdit, { height: box.height }]}
        />
      </View>
      <ActRow flush>
        {[
          <ActButton key="save" tone="main" label={i18n.t("ideas.editSave")} onPress={session.submit} />,
          <ActButton key="cancel" label={i18n.t("ideas.cancel")} onPress={session.cancel} />,
        ]}
      </ActRow>
    </>
  );
}

// ---------- 段头的「选择」「归类立项」和选择模式的「立项 N」「完成」 ----------

/**
 * 「想法」段头右边：「选择」（有拿到编号的想法时），右边一格照 ideas-store.ts headAction：「归类立项」（两条以上时；它的会话
 * 在跑、等回话时换成「归类立项中」，点了进去，想法没了也留着），只有一条时是「立项」（直接立这一条，它在立项时不画）。
 * 选择模式里换成 SelectHead。平时段头放不下时按钮折行、靠右（styles.ideasHead），不截字。
 */
export function IdeasHeadButtons({ project, ideas }: { project: string; ideas: ShownIdea[] }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const selecting = useSelecting(project);
  const holder = useLive((live) => groupHeld(live, project).holder);
  const ids = ideas.flatMap((i) => (i.id ? [i.id] : []));
  const oneHeld = useLive((live) => ids.length === 1 && ideaHeld(live, project, ids).holder !== null);
  if (selecting.on) return <SelectHead project={project} ideas={ideas} picked={selecting.picked} />;
  const action = headAction(ids.length, holder !== null, oneHeld);
  return (
    <View style={styles.ideasHead}>
      {ids.length ? <MiniButton label={i18n.t("ideas.select")} onPress={() => startSelecting(project)} /> : null}
      {action === "promote" ? (
        <PromoteOneButton project={project} ideas={ideas} id={ids[0]} />
      ) : action ? (
        <GroupButton project={project} ideas={ideas} holder={holder} />
      ) : null}
    </View>
  );
}

/**
 * 派立项会话（种类 promote，带勾中几条的编号，确认框里可写补充要求）。
 * 选择模式的「立项」、只有一条想法时段头的「立项」和点开的行操作行里的「立项」共用；onDispatched 是派出去以后做的。
 */
function usePromote(project: string, ideas: ShownIdea[]) {
  const i18n = useI18n();
  const board = useBoardContext();
  return (picked: string[], onDispatched?: () => void) => {
    const first = whereOf(ideas.find((i) => i.id && picked.includes(i.id))?.text ?? "");
    board.dispatch({
      kind: "promote",
      label: actionLabel(i18n, "promote"),
      project,
      ideas: picked,
      where: picked.length > 1 ? i18n.t("ideas.whereMany", { text: first, count: picked.length - 1 }) : first,
      onDispatched,
    });
  };
}

/** 只有一条拿到编号的想法时段头的「立项」：直接立这一条，派法跟选择模式里的「立项」一样。 */
function PromoteOneButton({ project, ideas, id }: { project: string; ideas: ShownIdea[]; id: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const promote = usePromote(project, ideas);
  const pending = useDispatchBusy(board.dispatchStore, sessionReservation({ kind: "promote", project, ideas: [id] }));
  return (
    <MiniButton
      label={actionLabel(i18n, "promote")}
      tip={{ key: `idea-promote-one:${project}`, line: i18n.t("ideas.promoteOneTip") }}
      disabled={pending}
      onPress={() => promote([id])}
    />
  );
}

/** 「归类立项」：至少有两条空闲想法才派。会话先给分组，经确认再每组立一条需求。 */
function GroupButton({ project, ideas, holder }: { project: string; ideas: ShownIdea[]; holder: Holder | null }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const toast = useToast();
  const reservation = sessionReservation({ kind: "group", project });
  const pending = useDispatchBusy(board.dispatchStore, holder ? null : reservation);
  if (holder) {
    return (
      <MiniButton
        busy
        label={busyActionLabel(i18n, "group")}
        a11y={i18n.t("parts.button.holder", { title: holder.title ?? "" })}
        onPress={() => board.openAgent(holder.agentId)}
      />
    );
  }
  const label = actionLabel(i18n, "group");
  return (
    <MiniButton
      label={label}
      tip={{ key: `idea-group:${project}`, line: i18n.t("ideas.groupTip") }}
      disabled={pending}
      onPress={() => {
        const snapshot = liveNow();
        const free = groupIdeas(ideas, project, livePromotions(snapshot));
        if (typeof free === "string") {
          const blocked = planningBlocker(snapshot, reservation) ?? problem(free);
          toast.error(problemText(i18n, blocked) ?? "");
          return;
        }
        board.dispatch({
          kind: "group",
          label,
          project,
          where: i18n.t("ideas.whereAll", { count: free.length }),
        });
      }}
    />
  );
}

/**
 * 选择模式里「想法」段头右边：「立项」、完成。已选几条并进按钮（「立项 N」，没勾时只写「立项」、置灰），算数的只有此刻画着、
 * 拿到编号、没在立项的那几条；派出去后退出选择模式，「完成」退出。这一块不折行（styles.selectHead），段头一直一行、条目不跳。
 */
function SelectHead({ project, ideas, picked: chosen }: { project: string; ideas: ShownIdea[]; picked: readonly string[] }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const order = ideas.flatMap((i) => (i.id ? [i.id] : []));
  const held = useLive((live) => order.filter((id) => ideaHeld(live, project, [id]).holder));
  const picked = chosen.filter((id) => order.includes(id) && !held.includes(id));
  const pending = useDispatchBusy(board.dispatchStore, picked.length ? sessionReservation({ kind: "promote", project, ideas: picked }) : null);
  const dispatchPromote = usePromote(project, ideas);
  return (
    <View style={styles.selectHead}>
      <MiniButton
        label={picked.length ? i18n.t("ideas.promotePicked", { count: picked.length }) : actionLabel(i18n, "promote")}
        a11y={picked.length ? i18n.t("ideas.promotePickedLabel", { count: picked.length }) : undefined}
        tip={{ key: `idea-promote:${project}`, line: i18n.t("ideas.promoteTip") }}
        disabled={!picked.length || pending}
        onPress={() => dispatchPromote(picked, () => selectStore.finish(project))}
      />
      <BarText label={i18n.t("ideas.finish")} onPress={() => selectStore.finish(project)} />
    </View>
  );
}

type Tip = { key: string; line: string };

/** 悬浮说明：有 tip 才出。 */
function useMaybeTip(tip: Tip | undefined) {
  const it = useTip(tip?.key ?? "", tip?.line ?? "");
  return tip ? it : { ref: it.ref, onHoverIn: () => {}, onHoverOut: () => {} };
}

/** 24 高的描边小按钮：段头的「选择」「归类立项」「立项」；busy 是「归类立项中」（灰字，点了进会话）。 */
function MiniButton({
  label,
  a11y,
  tip,
  busy,
  disabled = false,
  onPress,
}: {
  label: string;
  a11y?: string;
  tip?: Tip;
  busy?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const { styles } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const hint = useMaybeTip(tip);
  return (
    <Pressable
      ref={hint.ref}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onHoverIn={() => {
        setHovered(true);
        hint.onHoverIn();
      }}
      onHoverOut={() => {
        setHovered(false);
        hint.onHoverOut();
      }}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        hint.onHoverOut();
        onPress();
      }}
      style={({ pressed }) => [
        styles.miniButton,
        pressed && !disabled ? styles.pressed : hovered && !disabled ? styles.outlineHover : null,
        disabled ? { opacity: 0.4 } : null,
      ]}
    >
      <Text numberOfLines={1} style={[styles.miniButtonText, busy ? styles.miniButtonBusy : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 选择模式里段头的「完成」：主色字加粗的文字按钮。 */
function BarText({ label, onPress }: { label: string; onPress(): void }) {
  const { styles } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [styles.barText, pressed ? styles.ghostIconPressed : hovered ? styles.ghostIconOnHover : null]}
    >
      <Text numberOfLines={1} style={styles.barTextLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

// ---------- 侧栏的种子按钮和命令面板：记到哪个项目自己挑 ----------

/**
 * 输入框（IdeaBox，跟「想法」段里的一样）加一排项目签，记到选中的项目、框关掉；写进计划了提示「已记到…」，真没记上提示原因、
 * 字放回草稿。框里的字是种子按钮和命令面板共用的那份想法草稿（不分项目）：关掉再开、换了入口都还在，记下了才清。
 * 默认选中照 ideas-store.ts defaultProject：按下时看的会话所在的项目（client/here.ts pressHere）、看板上选中的、上次记想法用的、第一个。
 * 宽屏气泡一打开会挂两次，挂上时只排一个聚焦，不做别的。
 */
export function IdeaCapture({
  theme,
  compact,
  width,
  onDone,
}: {
  theme: PluginTheme;
  compact: boolean;
  /** 宽屏气泡宽高随内容，给个宽度；弹框、抽屉里撑满。 */
  width?: number;
  onDone(): void;
}) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, compact), [theme, compact]);
  const data = useBoard().data?.data;
  const calls = useIdeaCalls();
  const toast = useToast();
  const sortProjects = useProjectSort();
  // 选项目照项目列表的先后（手拖的）
  const projects = sortProjects(
    (data?.projects ?? []).filter((p) => !p.error),
    (p) => p.id,
  );
  const [picked, setPicked] = useState(null as string | null);
  const [text, setText] = useIdeaDraft(null);
  usePruneDrafts(data?.projects.map((p) => p.id));
  const input = useRef<NativeTextInput>(null);
  useFocusLater(input, null, FOCUS_DELAY_MS);
  const chosen =
    picked && projects.some((p) => p.id === picked)
      ? picked
      : defaultProject(projects, {
          workspace: projectOfSpot(projects, pressedSpot()),
          selected: boardProjectNow(),
          last: lastIdeaProjectNow(),
        });
  const placeholder = i18n.t("ideas.placeholder");
  const submit = () => {
    if (!chosen || !ideaText(text)) return;
    const name = projects.find((p) => p.id === chosen)?.name ?? chosen;
    const saved = () => toast.show(i18n.t("ideas.saved", { project: name }), { variant: "success" });
    const adding = submitDraft(draftStore, null, (body) => addIdea(calls, chosen, body, { saved }));
    onDone();
    void adding?.then((failure) => {
      if (failure) toast.error(i18n.t("ideas.addFailed", { reason: failureText(i18n, failure) }));
    });
  };
  return (
    <View style={{ padding: 12, gap: 10, width, maxWidth: "100%" }}>
      <IdeaBox
        input={input}
        value={text}
        onChangeText={setText}
        onSubmit={submit}
        styles={styles}
        label={placeholder}
        placeholder={placeholder}
        hint={i18n.t("ideas.hint")}
        save={i18n.t("ideas.save")}
      />
      {projects.length ? (
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Text style={styles.small}>{i18n.t("ideas.to")}</Text>
          {projects.map((p) => (
            <ProjectPill
              key={p.id}
              name={p.name}
              on={p.id === chosen}
              styles={styles}
              onPress={() => {
                setPicked(p.id);
                // 选完项目回到框里接着打字，不用再点一下
                input.current?.focus();
              }}
            />
          ))}
        </View>
      ) : (
        <Text style={styles.small}>{i18n.t("ideas.noProjects")}</Text>
      )}
    </View>
  );
}

function ProjectPill({ name, on, styles, onPress }: { name: string; on: boolean; styles: Styles; onPress(): void }) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={name}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={[styles.pill, on ? styles.pillOn : hovered ? styles.outlineHover : null]}
    >
      <Text numberOfLines={1} style={on ? styles.pillOnText : styles.pillText}>
        {name}
      </Text>
    </Pressable>
  );
}

/** 侧栏种子按钮弹的气泡（宽屏贴着侧栏，窄屏是底部抽屉）。 */
export function IdeaPopover({ theme, close, layout }: PluginPopoverProps) {
  return <IdeaCapture theme={theme} compact={layout.compact} width={layout.compact ? undefined : 360} onDone={close} />;
}

/** 侧栏「项目」行尾的种子按钮（记想法）：22 见方，窄屏的抽屉里行高 44，按区上下撑满。 */
export function IdeaButton({ theme, onPress }: { theme: PluginTheme; onPress(): void }) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, false), [theme]);
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("ideas.capture")}
      hitSlop={{ top: 11, bottom: 11, left: 6, right: 8 }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [
        { width: 22, height: 22, borderRadius: 5, alignItems: "center", justifyContent: "center" },
        pressed ? styles.ghostIconPressed : hovered ? styles.ghostIconHover : null,
      ]}
    >
      <GardenGlyph icon="seed" size={15} color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted} />
    </Pressable>
  );
}

let hosts = 0;

/**
 * 命令面板「记想法」弹的框：侧栏「项目」那一行和看板各页各挂一个，只有排在最前的那个画（captureStore.owner）。
 * 命令面板拿不到宿主的小框（openPopover），所以用 SDK 的 Modal；正文不另设定高，宽屏的框随内容长高（窄屏宿主给定高的抽屉）。
 * 它一直挂着，顺带把草稿设置交给 draftStore（memory.tsx useDraftSettings）：框都关了也拿得到新的 revision 存草稿。
 */
export function IdeaModalHost({ theme, compact }: { theme: PluginTheme; compact: boolean }) {
  const i18n = useI18n();
  useDraftSettings();
  const id = useMemo(() => `host-${++hosts}`, []);
  const capture = useSyncExternalStore(captureStore.subscribe, captureStore.get, captureStore.get);
  useEffect(() => captureStore.host(id), [id]);
  if (capture.owner !== id) return null;
  return (
    <Modal title={i18n.t("ideas.capture")} open={capture.open} onOpenChange={(open) => (open ? null : captureStore.close())}>
      <Modal.Content contentContainerStyle={{ padding: 12, gap: 0 }}>
        {capture.open ? <IdeaCapture key={capture.seq} theme={theme} compact={compact} onDone={captureStore.close} /> : null}
      </Modal.Content>
    </Modal>
  );
}
