// 侧栏「项目」行尾的种子按钮弹的「想法」面板（宽屏是贴着侧栏的气泡，窄屏是底部抽屉）和命令面板「想法」弹的框：同一个 IdeaPanel，
// 在哪一页都能看、记、改、删、立项、归类立项，不用先进项目页（只有拖动排序留在项目页）。
// 自上而下：顶上一排项目标签（照项目列表手拖的先后，有想法的写条数）和「打开 ›」（进这个项目的项目页）、记想法的框（client/ideas.tsx IdeaBox，
// 草稿是侧栏和命令面板共用的那一份，不分项目，换标签不丢）、列表顶上一条按钮（两条以上「选择」「归类立项」，一条只有「立项」，选择模式里「立项 N」「完成」），
// 再是这个项目全部的想法（不折成 3 条）和项目时间轴「立项」段的需求（待澄清、澄清中、待答、待细化、细化中，拆完步骤进了「开发」段才离开），
// 两组在同一个滚动区里「想法」在上、「立项」在下，各带一行小标题、各一张卡片，空的组不画；只有这一块滚。这几块之外都不滚，整块限高
// （气泡 POPOVER_H，抽屉 drawerHeight，命令面板的框照窗口高）。数据是叠过实时会话的那份（data.ts useBoardView），跟项目页一个样。
// 行、操作行、原地改、删除二次确认、段头按钮都是项目页那一套（client/ideas.tsx），面板给它们一份看板上下文（PanelBoard）和自己的一组
// 状态（ideas-store.ts panelScope）：点开的行、选择模式跟项目页各管各的，换项目标签、面板关掉时收起、退出、恢复。
// 「立项」「立项 N」「归类立项」、点进行中的会话：先收起面板，下一轮再交给全局派发宿主弹派会话确认框（client/dispatch.tsx SidebarDispatchHost）、
// 跳会话（client/jump.tsx openSession），派完留在原页、弹提示。「立项」组的行照项目页的状态和会话子行（PanelPromoteRow）：点标题进项目页
// 这条需求的详情，点会话子行、待答行进会话，没有会话的「等你澄清」带「澄清」按钮，都先收起面板。
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginOpenScreenInput, PluginPopoverProps } from "@getpaseo/plugin/client";
import { Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { type RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  type GestureResponderEvent,
  Pressable,
  type StyleProp,
  Text,
  type TextInput as NativeTextInput,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import type { Layers, Row } from "../shared/board";
import { AiDraftedTag } from "./ai-drafted";
import { useProjectSort } from "./adopt";
import { Card } from "./card";
import { useBoardView, useIdeaCalls } from "./data";
import { dispatchBridge } from "./dispatch";
import { createDispatchStore } from "./dispatch-store";
import { pressedSpot } from "./here";
import { useI18n } from "./i18n";
import {
  addIdea,
  FOCUS_DELAY_MS,
  IdeaBox,
  IdeaRow,
  IdeaScopeContext,
  IdeasHeadButtons,
  useFocusLater,
  useIdeaState,
  usePruneDrafts,
  useSelecting,
  useShownIdeas,
} from "./ideas";
import {
  boardProjectNow,
  captureStore,
  defaultProject,
  draftStore,
  handOff,
  lastIdeaProjectNow,
  panelGroups,
  panelHead,
  panelScope,
  submitDraft,
  tabCount,
} from "./ideas-store";
import { clarifyHolder, groupHeld, ideaHeld, replyTarget, rowDiscussion, sessionLook } from "./live";
import { liveNow, useLive } from "./livefeed";
import { useDraftSettings, useIdeaDraft } from "./memory";
import { openSession } from "./jump";
import { ActionButton, AskLine, type Board, BoardContext, SessionSubLine, useBoardContext } from "./parts";
import { failureText } from "./problem";
import { drawerHeight, POPOVER_H } from "./question-store";
import { targetScreen } from "./screens";
import { requirementRowStatus, stageRows } from "./sections";
import { rowStatus } from "./status";
import { IDEA_PANEL_W, makeStyles, type Styles } from "./style";
import { GardenGlyph } from "./icon";
import { projectOfSpot } from "./where";
import { FIXES } from "./words";

/** 没有派发宿主挂着时按钮订阅的空的一份（侧栏行、看板页都挂着宿主，正常用不到）。 */
const NO_DISPATCH = createDispatchStore();

const noop = () => undefined;

/** 这个项目时间轴「立项」段的行（叠过实时会话：细化中的已挪回立项段），面板「立项」组列的就是它们。 */
function promoteRows(data: Layers, project: string): Row[] {
  return stageRows(data.rows, project).promote.rows;
}

/**
 * 面板里的行要的看板上下文：派会话、跳会话、进项目页的需求详情先收起面板（handOff）再交给全局派发宿主、openSession、openScreen；
 * 收件箱、回话面板里用不到（「立项」组的收件箱事项点整行进需求详情处理）。
 */
function usePanelBoard(
  data: Layers,
  theme: PluginTheme,
  styles: Styles,
  compact: boolean,
  hostId: string,
  project: string,
  close: () => void,
  openScreen: (input: PluginOpenScreenInput) => void,
): Board {
  const i18n = useI18n();
  const run = useSyncExternalStore(dispatchBridge.subscribe, dispatchBridge.run, dispatchBridge.run);
  return useMemo(
    (): Board => ({
      data,
      theme,
      hostId,
      styles,
      compact,
      selection: { project },
      go: ({ project: at = project, req, step }) =>
        handOff(close, () =>
          openScreen(
            targetScreen(
              i18n,
              req && step ? { kind: "step", project: at, req, step } : req ? { kind: "req", project: at, req } : { kind: "project", project: at },
              data,
              compact,
            ),
          ),
        ),
      askInbox: noop,
      askReopen: noop,
      dispatch: (ask) => handOff(close, () => dispatchBridge.run()?.dispatch(ask)),
      prefetch: (...args) => run?.prefetch(...args),
      dispatchStore: run?.store ?? NO_DISPATCH,
      openAgent: (agentId, reply) => handOff(close, () => openSession(reply ? replyTarget(liveNow(), agentId) : agentId, project)),
      reply: noop,
    }),
    [i18n, data, theme, hostId, styles, compact, project, close, openScreen, run],
  );
}

/**
 * 「想法」面板：顶上项目标签、「打开 ›」，记想法的框，下面这个项目的「想法」组和「立项」组（只有这一块滚）。
 * 默认选中照 ideas-store.ts defaultProject：按下时看的会话所在的项目（client/here.ts pressHere）、看板上选中的、上次记想法用的、第一个。
 * 记下一条面板不关、不弹提示，它出在列表最上面、标签上的数跟着加；真没记上提示原因、字放回草稿。
 * 宽屏一打开把光标放进框里；窄屏只在这个项目想法、立项段需求都没有时放（键盘顶上来会挡住列表）。
 * fill：撑满外面给的高（命令面板窄屏的抽屉）；否则限高 maxHeight，内容少时随内容。
 */
export function IdeaPanel({
  theme,
  compact,
  hostId,
  width,
  maxHeight,
  fill = false,
  close,
  openScreen,
}: {
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  width?: number;
  maxHeight?: number;
  fill?: boolean;
  close(): void;
  openScreen(input: PluginOpenScreenInput): void;
}) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, compact), [theme, compact]);
  const data = useBoardView().data?.data;
  const sortProjects = useProjectSort();
  const projects = sortProjects(
    (data?.projects ?? []).filter((p) => !p.error),
    (p) => p.id,
  );
  const [picked, setPicked] = useState(null as string | null);
  usePruneDrafts(data?.projects.map((p) => p.id));
  const chosen =
    picked && projects.some((p) => p.id === picked)
      ? picked
      : defaultProject(projects, {
          workspace: projectOfSpot(projects, pressedSpot()),
          selected: boardProjectNow(),
          last: lastIdeaProjectNow(),
        });
  // 换了项目标签、面板关掉：点开的行收起、退出选择模式、等确认的删除恢复
  useEffect(() => () => panelScope.reset(chosen), [chosen]);
  const box = { padding: 12, gap: 10, width, maxWidth: "100%" as const, maxHeight };
  if (!data || !chosen) {
    return (
      <View style={box}>
        <Text style={styles.small}>{i18n.t("ideas.noProjects")}</Text>
      </View>
    );
  }
  return (
    <PanelBody
      data={data}
      theme={theme}
      styles={styles}
      compact={compact}
      hostId={hostId}
      project={chosen}
      projects={projects}
      style={[box, fill ? { flex: 1, minHeight: 0 } : null]}
      onPick={setPicked}
      close={close}
      openScreen={openScreen}
    />
  );
}

function PanelBody({
  data,
  theme,
  styles,
  compact,
  hostId,
  project,
  projects,
  style,
  onPick,
  close,
  openScreen,
}: {
  data: Layers;
  theme: PluginTheme;
  styles: Styles;
  compact: boolean;
  hostId: string;
  project: string;
  projects: { id: string; name: string }[];
  style: StyleProp<ViewStyle>;
  onPick(project: string): void;
  close(): void;
  openScreen(input: PluginOpenScreenInput): void;
}) {
  const i18n = useI18n();
  const board = usePanelBoard(data, theme, styles, compact, hostId, project, close, openScreen);
  const input = useRef<NativeTextInput>(null);
  const name = projects.find((p) => p.id === project)?.name ?? project;
  const openProject = () => handOff(close, () => openScreen(targetScreen(i18n, { kind: "project", project }, data, compact)));
  return (
    <BoardContext.Provider value={board}>
      <IdeaScopeContext.Provider value={panelScope}>
        <View style={style}>
          <View style={styles.ideaPanelTop}>
            <View accessibilityRole="radiogroup" style={styles.ideaPanelTabs}>
              {projects.map((p) => (
                <ProjectTab
                  key={p.id}
                  id={p.id}
                  name={p.name}
                  on={p.id === project}
                  styles={styles}
                  onPress={() => {
                    onPick(p.id);
                    // 选完项目回到框里接着打字，不用再点一下
                    input.current?.focus();
                  }}
                />
              ))}
            </View>
            <OpenLink label={i18n.t("ideas.open")} a11y={i18n.t("ideas.openLabel", { project: name })} styles={styles} onPress={openProject} />
          </View>
          <PanelInput project={project} compact={compact} input={input} />
          <PanelList project={project} />
        </View>
      </IdeaScopeContext.Provider>
    </BoardContext.Provider>
  );
}

/** 面板里记想法的框：记到选中的项目，草稿是侧栏和命令面板共用的那一份（不分项目）。宽屏挂上就聚焦，窄屏只在列表区两组都空时。 */
function PanelInput({ project, compact, input }: { project: string; compact: boolean; input: RefObject<NativeTextInput | null> }) {
  const i18n = useI18n();
  const { styles, data } = useBoardContext();
  const calls = useIdeaCalls();
  const toast = useToast();
  const [text, setText] = useIdeaDraft(null);
  const focus = panelGroups(useShownIdeas(project).length, promoteRows(data, project).length, false, compact).focus;
  const [delay] = useState(() => (focus ? FOCUS_DELAY_MS : null));
  useFocusLater(input, null, delay);
  const submit = () => {
    const adding = submitDraft(draftStore, null, (body) => addIdea(calls, project, body));
    void adding?.then((failure) => {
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
      styles={styles}
      label={placeholder}
      placeholder={placeholder}
      hint={i18n.t("ideas.hint")}
      save={i18n.t("ideas.save")}
    />
  );
}

/**
 * 列表区：同一个滚动区里「想法」组在上、「立项」组在下（ideas-store.ts panelGroups，空的组不画），各一行小标题、各一张卡片、一行一条。
 * 「想法」组小标题那行右边是段头按钮（ideas-store.ts panelHead，没有可按的就只有小标题）；选择模式只管这一组，勾选框画在行里左边、
 * 没有拖动把手（IdeaRow 照 panelScope.inline）。两组都空什么都不画。
 */
function PanelList({ project }: { project: string }) {
  const i18n = useI18n();
  const { styles, data, compact } = useBoardContext();
  const ideas = useShownIdeas(project);
  const selecting = useSelecting(project);
  const ids = ideas.flatMap((i) => (i.id ? [i.id] : []));
  const grouping = useLive((live) => groupHeld(live, project).holder !== null);
  const oneHeld = useLive((live) => ids.length === 1 && ideaHeld(live, project, ids).holder !== null);
  const head = panelHead(ids.length, grouping, oneHeld);
  const showHead = selecting.on || head.select || head.action !== null;
  const rows = promoteRows(data, project);
  const groups = panelGroups(ideas.length, rows.length, grouping, compact);
  if (!groups.ideas && !groups.promote) return null;
  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.ideaPanelGroups}>
      {groups.ideas ? (
        <View style={styles.ideaPanelGroup}>
          <View style={styles.ideaPanelHead}>
            <GroupTitle text={i18n.t("project.stage.ideas")} styles={styles} />
            {showHead ? <IdeasHeadButtons project={project} ideas={ideas} /> : null}
          </View>
          {ideas.length ? (
            <Card styles={styles} divided>
              {ideas.map((idea, index) => (
                <IdeaRow
                  key={idea.key}
                  project={project}
                  idea={idea}
                  selecting={selecting.on}
                  checked={!!idea.id && selecting.picked.includes(idea.id)}
                  edge={[index === 0 ? styles.ideaRowTop : null, index === ideas.length - 1 ? styles.ideaRowBottom : null, styles.ideaInlineRow]}
                />
              ))}
            </Card>
          ) : null}
        </View>
      ) : null}
      {groups.promote ? (
        <View style={styles.ideaPanelGroup}>
          <View style={styles.ideaPanelHead}>
            <GroupTitle text={i18n.t("project.stage.promote")} styles={styles} />
          </View>
          <Card styles={styles} divided>
            {rows.map((row, index) => (
              <PanelPromoteRow
                key={row.req ?? FIXES}
                row={row}
                edge={[index === 0 ? styles.ideaRowTop : null, index === rows.length - 1 ? styles.ideaRowBottom : null]}
              />
            ))}
          </Card>
        </View>
      ) : null}
    </ScrollView>
  );
}

/** 组的小标题：灰字、一行，行高跟段头按钮一样（有没有按钮这一行都一样高）。 */
function GroupTitle({ text, styles }: { text: string; styles: Styles }) {
  return (
    <Text accessibilityRole="header" numberOfLines={1} style={styles.ideaPanelGroupTitle}>
      {text}
    </Text>
  );
}

/**
 * 「立项」组的一行，状态和子行照项目页时间轴那一行（client/project.tsx RowView），不画选中竖条：第一行标题（没会话的「等你澄清」右边
 * 带「澄清」按钮），第二行状态字（澄清中、等你澄清、待细化、细化中…）和「AI 拟定」，停在提问卡上的整行换成「待答 N 题 + 会话名」；
 * 下面是占着澄清、在细化的会话子行和收件箱事项的讨论子行。点整行（标题）进项目页这条需求的详情，别的收件箱事项也到那里处理。
 */
function PanelPromoteRow({ row, edge }: { row: Row; edge: (ViewStyle | null)[] }) {
  const i18n = useI18n();
  const { data, styles, go } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const key = row.kind === "fix" ? FIXES : row.req;
  const title = row.kind === "fix" ? i18n.t("common.noun.fixes") : (row.title ?? row.req ?? "");
  const req = row.kind === "requirement" ? data.project_details.find((p) => p.id === row.project)?.requirements.find((r) => r.req === row.req) : undefined;
  const look = requirementRowStatus(row);
  const waiting = row.status_code === "waiting";
  const subKind = look.code === "detailing" ? "detail" : "clarify";
  const sub = useLive((snapshot) =>
    row.ask
      ? null
      : sessionLook(snapshot, subKind === "detail" ? row.session_id : req?.state === "to-clarify" ? clarifyHolder(snapshot, row.project, req)?.agentId : null),
  );
  const inboxes = [
    ...row.waiting.flatMap((w) => (w.action?.inbox ? [w.action.inbox] : [])),
    ...(row.nonurgent_items ?? []).map((item) => item.id),
    ...(req?.resolved ?? []),
  ];
  const talk = useLive((snapshot) => rowDiscussion(snapshot, row.project, inboxes));
  const button = waiting && row.action?.id === "clarify" && !sub ? <ActionButton action={row.action} project={row.project} where={title} /> : null;
  const status = button || sub || look.code === null ? "" : rowStatus(i18n, { ...row, status_code: look.code });
  const tone = waiting
    ? { color: styles.p.warningText, fontWeight: "600" as const }
    : look.tone === "blue"
      ? { color: styles.p.accentText, fontWeight: "500" as const }
      : { color: styles.muted.color, fontWeight: "400" as const };
  const open = () => go({ project: row.project, req: key });
  const drafted = req?.auto ? <AiDraftedTag on="requirement" tipKey={`ai-drafted:${row.project}:${key}`} color={styles.muted.color} onPress={open} /> : null;
  const second = row.ask ? (
    <AskLine ask={row.ask} />
  ) : status || drafted ? (
    <View style={[styles.row, { gap: 8, minWidth: 0 }]}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>{drafted}</View>
      {status ? (
        <Text numberOfLines={1} style={[styles.small, { flexShrink: 0 }, tone]}>
          {status}
        </Text>
      ) : null}
    </View>
  ) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status ? i18n.t("overview.pair", { a: title, b: status }) : title}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={open}
      style={({ pressed }) => [styles.tlRow, edge, pressed ? styles.pressed : hovered ? styles.outlineHover : null]}
    >
      <View style={styles.ideaPromoteLine}>
        <Text style={[styles.name, { flex: 1, minWidth: 0 }]}>{title}</Text>
        {button}
      </View>
      {second}
      {sub ? <SessionSubLine kind={subKind} session={sub} /> : null}
      {talk ? (
        talk.ask ? (
          <AskLine ask={{ agent: talk.look.id, count: talk.ask, session: talk.look.title }} />
        ) : (
          <SessionSubLine kind="discuss" session={talk.look} />
        )
      ) : null}
    </Pressable>
  );
}

/** 顶上一个项目标签：选中的主色实心；写面板里列的条数（叠过还没写完的记、删的想法加立项段需求，ideas-store.ts tabCount），0 条不写。 */
function ProjectTab({ id, name, on, styles, onPress }: { id: string; name: string; on: boolean; styles: Styles; onPress(): void }) {
  const i18n = useI18n();
  const { data } = useBoardContext();
  const state = useIdeaState();
  const items = data.project_details.find((p) => p.id === id)?.ideas.items ?? [];
  const count = tabCount(items, state, id, promoteRows(data, id).length);
  const [hovered, setHovered] = useState(false);
  const text = on ? styles.pillOnText : styles.pillText;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={count === null ? name : i18n.t("ideas.tabLabel", { project: name, count })}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={[styles.pill, styles.ideaTab, on ? styles.pillOn : hovered ? styles.outlineHover : null]}
    >
      <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
        {name}
      </Text>
      {count === null ? null : <Text style={[text, styles.ideaTabCount, on ? null : styles.ideaTabCountOff]}>{count}</Text>}
    </Pressable>
  );
}

/** 顶栏右端「打开 ›」：主色字，进这个项目的项目页（先收起面板）。 */
function OpenLink({ label, a11y, styles, onPress }: { label: string; a11y: string; styles: Styles; onPress(): void }) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={a11y}
      hitSlop={{ top: 4, bottom: 4 }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      style={({ pressed }) => [styles.barText, pressed ? styles.ghostIconPressed : hovered ? styles.ghostIconOnHover : null]}
    >
      <Text numberOfLines={1} style={styles.barTextLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 侧栏种子按钮弹的气泡：宽屏限高 POPOVER_H（宿主两层内边距在外面），窄屏的底部抽屉限高 drawerHeight。 */
export function IdeaPopover({ theme, host, close, layout, openScreen }: PluginPopoverProps) {
  const height = useWindowDimensions().height;
  return (
    <IdeaPanel
      theme={theme}
      compact={layout.compact}
      hostId={host.id}
      width={layout.compact ? undefined : IDEA_PANEL_W}
      maxHeight={layout.compact ? drawerHeight(height) : POPOVER_H}
      close={close}
      openScreen={openScreen}
    />
  );
}

/** 侧栏「项目」行尾的种子按钮（「想法」）：22 见方，窄屏的抽屉里行高 44，按区上下撑满。 */
export function IdeaButton({ theme, onPress }: { theme: PluginTheme; onPress(): void }) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, false), [theme]);
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("ideas.panel")}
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

/** 命令面板宽屏的框里面板最高占窗口高的多少（框自己的标题、留白在外面）。 */
const MODAL_HEIGHT_RATIO = 0.7;

/**
 * 宿主宽屏弹框正文最多能给的高（Paseo AdaptiveModalSheet 桌面版）：卡片限高是覆盖层的 85%，覆盖层上下各留 24；
 * 卡片里扣掉标题栏（最矮 64 加 1 的分隔线）和上下边框各 1。窗口矮时它比 MODAL_HEIGHT_RATIO 那个高小，面板照它限，免得框外层也滚。
 */
export function modalPanelMaxHeight(windowHeight: number): number {
  const hostBody = Math.floor(0.85 * (windowHeight - 2 * 24)) - 65 - 2;
  return Math.max(0, Math.min(Math.round(windowHeight * MODAL_HEIGHT_RATIO), hostBody));
}

/**
 * 命令面板「想法」弹的框：侧栏「项目」那一行和看板各页各挂一个，只有排在最前的那个画（captureStore.owner）。
 * 命令面板拿不到宿主的小框（openPopover），所以用 SDK 的 Modal，面板里只有列表那一层滚：窄屏宿主给定高的抽屉，正文不用 Modal 的滚动
 * （scrollable={false}）、面板撑满；宽屏正文要是也定高（scrollable={false} 时宿主把框定成 85% 高），想法少时框底空一大片，
 * 所以照常随内容长高，面板自己限高（modalPanelMaxHeight，不超过宿主正文能给的高），Modal 的那层滚动用不上、不出滚动条。
 * 它一直挂着，顺带把草稿设置交给 draftStore（memory.tsx useDraftSettings）：框都关了也拿得到新的 revision 存草稿。
 */
export function IdeaModalHost({
  theme,
  compact,
  hostId,
  openScreen,
}: {
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  openScreen(input: PluginOpenScreenInput): void;
}) {
  const i18n = useI18n();
  useDraftSettings();
  const height = useWindowDimensions().height;
  const id = useMemo(() => `host-${++hosts}`, []);
  const capture = useSyncExternalStore(captureStore.subscribe, captureStore.get, captureStore.get);
  useEffect(() => captureStore.host(id), [id]);
  if (capture.owner !== id) return null;
  return (
    <Modal title={i18n.t("ideas.panel")} open={capture.open} onOpenChange={(open) => (open ? null : captureStore.close())}>
      <Modal.Content scrollable={!compact} contentContainerStyle={{ padding: 0, gap: 0 }}>
        {capture.open ? (
          <IdeaPanel
            key={capture.seq}
            theme={theme}
            compact={compact}
            hostId={hostId}
            fill={compact}
            maxHeight={compact ? undefined : modalPanelMaxHeight(height)}
            close={captureStore.close}
            openScreen={openScreen}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
