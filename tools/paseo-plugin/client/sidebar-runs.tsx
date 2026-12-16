// 侧栏「项目」行尾的进行中指示和它弹出的会话菜单（需求「侧栏进行中图标悬浮查看与跳转会话」）。
// 行尾：按阶段一个转圈外环包着的精简园艺图标加数（铲子、露滴、嫩芽、五瓣花；照 client/live.ts runningStageItems，读叠过实时会话的那份看板），
// 数的是进行中加等你回话的；有等回话的图标、数变警告橙，只有等回话时外环不转、画静态细环。某类是 0 不画，全空闲时什么都不画。
// 侧栏拉窄、这一行放不下带数的行尾时（client/runs-store.ts showRunCounts，照「项目」行量的宽）只留各类图标、不写数，
// 个数在悬停弹出的菜单头和读屏说明里，「项目」两个字不被挤成竖排。
// 桌面用鼠标时，悬停在图标上在「项目」行正下方弹出该阶段的会话菜单（画进 body 下的浮层，client/web.ts floatLayer，侧栏会裁掉在它里面画的），
// 横滑到相邻图标即时换阶段，移出图标和菜单后收起（client/runs-store.ts createRunsHover）；点图标本身照旧开「项目」页。
// 手机、窄屏点图标开 SDK 的 Modal（宿主的 65%/90% 两档底部抽屉，RunsDrawerHost 挂在 index.client.tsx 的「项目」行旁边），
// 只一个阶段时顶栏写「阶段头 · 条数」，多个时顶栏写「进行中会话」、下面吸顶的阶段标签；行距放宽好点（comfortable）。
// 宽屏没鼠标（平板触屏、原生宽屏）点图标弹贴侧栏的宿主弹层，限高 408，顶上能切阶段。三处各自只有一层滚动，正文是同一份 RunsGroups。
// 菜单按项目分组（照项目先后），组头点了收起、展开（设备级记住，BOARD_LAYOUT.collapsedRunGroups），收起的组里有等回话的组头标警告橙，
// 「打开 ›」开看板的项目页；组里等回话的置顶、警告橙底和状态签。点会话行跳进 Paseo 会话（client/jump.tsx；等回话的子会话等批准直达子会话），
// 终端里跑的点了去看板上的步骤详情或待部署清单。
import type { PluginOpenScreenInput, PluginPopoverProps } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { type ComponentType, type RefObject, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type GestureResponderEvent, Pressable, type StyleProp, Text, useWindowDimensions, View, type ViewStyle } from "react-native";
import type { Layers } from "../shared/board";
import type { GardenIcon } from "../shared/garden-icons";
import { useListedProjects } from "./adopt";
import { placeRunsMenu, RUNS_MENU_MIN_W } from "./bubble";
import { useBoardView } from "./data";
import { isTouch } from "./hover";
import { useI18n } from "./i18n";
import { GardenGlyph, ProjectIconOf } from "./icon";
import { RUN_STAGES, type RunStage, runningStageItems, type StageCounts, type StageItems, type StageTally, stageTallies, type Target } from "./live";
import { useLive } from "./livefeed";
import { useLayout } from "./memory";
import { SpinRing } from "./parts";
import { POPOVER_H } from "./question-store";
import { activeHoverStage, activeStages, createRunsDrawer, createRunsHover, drawerTitle, type HoverTone, type RunGroup, runGroupKey, runGroups, type RunRow, SHELL_PAD, showRunCounts, shownStage, stageHoverTone, tallyLook, toggleRunGroup } from "./runs-store";
import { openSession } from "./jump";
import { SCREENS, targetScreen } from "./screens";
import { makeStyles, type Styles } from "./style";
import { floatLayer, pointerKind, portal } from "./web";

const ICONS: Readonly<Record<RunStage, GardenIcon>> = { promote: "tilling", develop: "watering", deploy: "sprout", release: "blossom" };

/** 各类合计几条（行尾、抽屉、菜单头都照它）。 */
function totalsOf(tallies: Record<RunStage, StageTally>): StageCounts {
  return { promote: tallies.promote.total, develop: tallies.develop.total, deploy: tallies.deploy.total, release: tallies.release.total };
}

/** 桌面悬浮菜单开着哪个阶段、贴着哪（整页一份）。 */
const hover = createRunsHover();

/** 手机抽屉开没开、停在哪个阶段（整页一份）；宽屏触屏弹层也从这里读阶段。 */
const runsDrawer = createRunsDrawer();

/** 规划和开发是运行蓝，部署是清晰成功绿，发布是待发布的中绿（跟时间轴一样）。 */
function stageColors(styles: Styles, stage: RunStage) {
  const p = styles.p;
  if (stage === "release") return { ring: p.releaseText, text: p.releaseText };
  return stage === "deploy" ? { ring: p.mergedText, text: p.mergedText } : { ring: p.info, text: p.infoText };
}

/** 行尾一类、抽屉标签照 runs-store.ts tallyLook 换成颜色：stage 是阶段色（环用环色、数用字色），warning 是警告橙。 */
function lookColors(styles: Styles, stage: RunStage, tally: StageTally) {
  const p = styles.p;
  const color = stageColors(styles, stage);
  const look = tallyLook(tally);
  const pick = (tone: typeof look.ring, warning: string, own: string) => (tone === "warning" ? warning : own);
  return {
    ring: pick(look.ring, p.warning, color.ring),
    glyph: pick(look.glyph, p.warning, color.ring),
    text: pick(look.text, p.warningText, color.text),
    spinning: look.spinning,
  };
}

/** 悬浮高亮的淡底和细边（runs-store.ts stageHoverTone 的色调），都从随主题派生的色板取。 */
function hoverColors(styles: Styles, tone: HoverTone) {
  const p = styles.p;
  if (tone === "warning") return { backgroundColor: p.warningTint, borderColor: p.warningBorder };
  if (tone === "merged") return { backgroundColor: p.successTint, borderColor: p.mergedBorder };
  return { backgroundColor: p.infoTintHover, borderColor: p.infoBorder };
}

/** 图标连数一组的外壳：常态就留着高、内距和边宽（透明），亮起只换颜色，不挪位。高跟旁边的记想法按钮一样；左右内距照 SHELL_PAD，只留图标时收窄。 */
const SHELL = { flexDirection: "row", alignItems: "center", gap: 3, height: 22, borderRadius: 6, borderWidth: 1 } as const;
const UNLIT = { backgroundColor: "transparent", borderColor: "transparent" } as const;

/** 此刻能不能悬停开菜单：不是窄屏、建得出浮层（有 document）、最近一下是鼠标。 */
function canFloat(compact: boolean): boolean {
  return !compact && floatLayer() !== null && pointerKind() === "mouse";
}

function useItems(): { items: StageItems; data: Layers | undefined } {
  const data = useBoardView().data?.data ?? undefined;
  const items = useLive((live) => runningStageItems(live, data));
  return { items, data };
}

interface SidebarRunsProps {
  theme: PluginTheme;
  hostId: string;
  compact: boolean;
  /** 包着「项目」行的那一块：菜单贴在它下面。 */
  anchor: RefObject<View | null>;
  /** 「项目」这一行的宽（onLayout 量的），还没量到是 null：放不下带数的行尾时只留图标。 */
  rowWidth: number | null;
  openScreen(input: PluginOpenScreenInput): void;
  openPopover(Content: ComponentType<PluginPopoverProps>): void;
}

/** 行尾的阶段图标，加桌面的悬浮菜单。 */
export function SidebarRuns({ theme, hostId, compact, anchor, rowWidth, openScreen, openPopover }: SidebarRunsProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, compact), [theme, compact]);
  const { items, data } = useItems();
  const tallies = stageTallies(items);
  const counts = totalsOf(tallies);
  // 悬浮菜单开着哪个阶段，那个图标就亮着（移进菜单也亮、横滑跟着换、收起熄灭）
  const hovered = useSyncExternalStore(hover.subscribe, hover.get, hover.get).stage;
  const lit = activeHoverStage(hovered, compact, counts);
  // 拖动把手那样，先挂上「最近一下是鼠标还是手指」的监听
  useEffect(() => void pointerKind(), []);
  // 缩成窄屏时收掉桌面菜单，不留高亮
  useEffect(() => {
    if (compact) hover.close();
  }, [compact]);
  const stages = activeStages(counts);
  const numbers = showRunCounts(rowWidth, stages.map((stage) => counts[stage]), i18n.lang);
  return (
    <>
      {stages.length > 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          {stages.map((stage) => {
            const tally = tallies[stage];
            const look = lookColors(styles, stage, tally);
            const running = i18n.t(`nav.running.${stage}`, { count: tally.running });
            const label = tally.waiting === 0 ? running : tally.running === 0
              ? i18n.t(`nav.waiting.${stage}`, { count: tally.waiting })
              : i18n.t("nav.waiting.both", { running, count: tally.waiting });
            return (
              <Pressable
                key={stage}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPointerEnter={(event: { nativeEvent: { pointerType?: string } }) => {
                  if (isTouch(event) || !canFloat(compact)) return;
                  anchor.current?.measureInWindow((x, y, width, height) => hover.enterIcon(stage, { x, y, width, height }));
                }}
                onPointerLeave={() => hover.leaveIcon(stage)}
                onPress={(event: GestureResponderEvent) => {
                  event.stopPropagation();
                  if (canFloat(compact)) {
                    openScreen({ screenId: SCREENS.main });
                    return;
                  }
                  if (compact) {
                    runsDrawer.open(stage);
                    return;
                  }
                  runsDrawer.select(stage);
                  openPopover(RunsPopover);
                }}
                style={[SHELL, { paddingHorizontal: numbers ? SHELL_PAD.counts : SHELL_PAD.icons }, stage === lit ? hoverColors(styles, stageHoverTone(stage, tally.waiting > 0)) : UNLIT]}
              >
                <SpinRing color={look.ring} size={18} ring={18} ringW={1.5} spinning={look.spinning}>
                  <GardenGlyph icon={ICONS[stage]} size={11} color={look.glyph} compact />
                </SpinRing>
                {numbers ? <Text style={{ color: look.text, fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{tally.total}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {data && !compact ? (
        <FloatMenu styles={styles} hostId={hostId} items={items} data={data} openScreen={openScreen} />
      ) : null}
    </>
  );
}

/** 桌面悬浮菜单：贴在「项目」行正下方，左右对齐行选中卡片、侧栏窄时保持最小宽往右探出（placeRunsMenu）。该阶段归零自己收起。 */
function FloatMenu({
  styles,
  hostId,
  items,
  data,
  openScreen,
}: {
  styles: Styles;
  hostId: string;
  items: StageItems;
  data: Layers;
  openScreen(input: PluginOpenScreenInput): void;
}) {
  const state = useSyncExternalStore(hover.subscribe, hover.get, hover.get);
  const view = useWindowDimensions();
  const stage = state.stage;
  const empty = !!stage && items[stage].length === 0;
  useEffect(() => {
    if (empty) hover.close();
  }, [empty]);
  const node = floatLayer();
  if (!stage || !state.anchor || !node || empty) return null;
  const { left, top, width, maxHeight } = placeRunsMenu(state.anchor, view);
  const menu = (
    <View
      onPointerEnter={hover.enterMenu}
      onPointerLeave={hover.leaveMenu}
      style={[styles.float, { left, top, width, maxHeight, overflow: "hidden" }]}
    >
      <MenuHead styles={styles} stage={stage} count={items[stage].length} />
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 4 }}>
        <RunsGroups
          styles={styles}
          stage={stage}
          items={items}
          data={data}
          hostId={hostId}
          compact={false}
          go={(to) => {
            hover.close();
            to(openScreen);
          }}
        />
      </ScrollView>
    </View>
  );
  return portal(menu, node);
}

/** 菜单头：阶段图标、「步骤开发进行中」、条数。 */
function MenuHead({ styles, stage, count }: { styles: Styles; stage: RunStage; count: number }) {
  const i18n = useI18n();
  const color = stageColors(styles, stage);
  return (
    <View style={[styles.row, { gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: styles.hairline }]}>
      <GardenGlyph icon={ICONS[stage]} size={13} color={color.ring} compact />
      <Text style={{ flex: 1, color: color.text, fontSize: 13, fontWeight: "600" }} numberOfLines={1}>
        {i18n.t(`nav.runs.head.${stage}`)}
      </Text>
      <Text style={{ color: styles.p.mutedStrong, fontSize: 12, fontVariant: ["tabular-nums"] }}>{count}</Text>
    </View>
  );
}

/** 宽屏没鼠标（平板触屏、原生宽屏）的贴侧栏弹层：限高 408（跟提问卡弹层一样），顶上切阶段（多于 1 个阶段时），下面同一份菜单自己滚；全归零了自己关。 */
function RunsPopover({ theme, host, layout, close, openScreen }: PluginPopoverProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const { items, data } = useItems();
  const wanted = useSyncExternalStore(runsDrawer.subscribe, runsDrawer.get, runsDrawer.get).stage;
  const tallies = stageTallies(items);
  const counts = totalsOf(tallies);
  const stage = shownStage(wanted, counts);
  useEffect(() => {
    if (data && !stage) close();
  }, [data, stage, close]);
  if (!stage || !data) return null;
  return (
    <View style={{ minWidth: layout.compact ? undefined : RUNS_MENU_MIN_W, maxHeight: POPOVER_H }}>
      {activeStages(counts).length > 1 ? (
        <StageTabs styles={styles} theme={theme} stage={stage} tallies={tallies} style={{ paddingHorizontal: 12, paddingBottom: 8 }} />
      ) : (
        <MenuHead styles={styles} stage={stage} count={counts[stage]} />
      )}
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 4 }}>
        <RunsGroups
          styles={styles}
          stage={stage}
          items={items}
          data={data}
          hostId={host.id}
          compact={layout.compact}
          go={(to) => {
            close();
            to(openScreen);
          }}
        />
      </ScrollView>
    </View>
  );
}

interface RunsDrawerHostProps {
  theme: PluginTheme;
  hostId: string;
  compact: boolean;
  openScreen(input: PluginOpenScreenInput): void;
}

/**
 * 手机、窄屏的进行中抽屉：SDK 的 Modal（宿主给 65%/90% 两档），挂在「项目」行旁边（不挂在行里，抽屉里点的不冒泡成点「项目」行）。
 * 正文不用 Modal 的滚动：根节点撑满，顶上吸顶的阶段标签（多于 1 个阶段时），下面唯一一层 ScrollView。切回宽屏、全归零了自己关。
 */
export function RunsDrawerHost({ theme, hostId, compact, openScreen }: RunsDrawerHostProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, true), [theme]);
  const { items, data } = useItems();
  const state = useSyncExternalStore(runsDrawer.subscribe, runsDrawer.get, runsDrawer.get);
  const tallies = stageTallies(items);
  const counts = totalsOf(tallies);
  const stage = shownStage(state.stage, counts);
  const gone = !compact || (!!data && !stage);
  useEffect(() => {
    if (state.open && gone) runsDrawer.close();
  }, [state.open, gone]);
  if (!compact) return null;
  return (
    <Modal title={stage ? drawerTitle(i18n, stage, counts) : ""} open={state.open && !!stage && !!data} onOpenChange={(open) => (open ? null : runsDrawer.close())}>
      <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
        {stage && data ? (
          <View style={{ flex: 1, minHeight: 0 }}>
            {activeStages(counts).length > 1 ? (
              <StageTabs styles={styles} theme={theme} stage={stage} tallies={tallies} comfortable style={{ paddingHorizontal: 16, paddingVertical: 8 }} />
            ) : null}
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 8 }}>
              <RunsGroups
                styles={styles}
                stage={stage}
                items={items}
                data={data}
                hostId={hostId}
                compact
                comfortable
                go={(to) => {
                  runsDrawer.close();
                  to(openScreen);
                }}
              />
            </ScrollView>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

/** 切阶段的标签：每个阶段的图标、名字、条数，点了即时换。 */
function StageTabs({
  styles,
  theme,
  stage,
  tallies,
  comfortable = false,
  style,
}: {
  styles: Styles;
  theme: PluginTheme;
  stage: RunStage;
  tallies: Readonly<Record<RunStage, StageTally>>;
  comfortable?: boolean;
  style: StyleProp<ViewStyle>;
}) {
  const i18n = useI18n();
  const counts = totalsOf(tallies);
  return (
    <View style={[styles.row, { gap: 6, borderBottomWidth: 1, borderBottomColor: styles.hairline }, style]}>
      {activeStages(counts).map((s) => {
        const on = s === stage;
        const look = lookColors(styles, s, tallies[s]);
        return (
          <Pressable
            key={s}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            aria-selected={on}
            onPress={() => runsDrawer.select(s)}
            style={[
              styles.row,
              { flex: 1, justifyContent: "center", gap: 5, paddingVertical: comfortable ? 9 : 7, minHeight: comfortable ? 40 : undefined, borderRadius: 7, borderWidth: 1 },
              on ? { backgroundColor: theme.colors.surface0, borderColor: styles.hairline } : { borderColor: "transparent" },
            ]}
          >
            <GardenGlyph icon={ICONS[s]} size={comfortable ? 14 : 12} color={look.glyph} compact />
            <Text style={{ color: on ? theme.colors.foreground : styles.p.mutedStrong, fontSize: comfortable ? 14 : 13, fontWeight: on ? "600" : "400" }} numberOfLines={1}>
              {`${i18n.t(`nav.runs.tab.${s}`)} ${counts[s]}`}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 点了以后去哪：拿到开屏幕的函数再开（会话直接跳，用不着它）。 */
type Go = (to: (open: (input: PluginOpenScreenInput) => void) => void) => void;

/** 菜单正文：照项目先后分组，组头收起、展开，组里一行一条进行中。不带滚动，由外面的菜单、弹层、抽屉各自包一层。comfortable 是手机抽屉的宽行距。 */
function RunsGroups({
  styles,
  stage,
  items,
  data,
  hostId,
  compact,
  comfortable = false,
  go,
}: {
  styles: Styles;
  stage: RunStage;
  items: StageItems;
  data: Layers;
  hostId: string;
  compact: boolean;
  comfortable?: boolean;
  go: Go;
}) {
  const i18n = useI18n();
  const order = useListedProjects().map((p) => p.id);
  const layout = useLayout();
  const groups = runGroups(i18n, stage, items, data, order);
  const collapsed = layout.values.collapsedRunGroups;
  const onBoard = data.projects.map((p) => p.id);
  const toBoard = (target: Target) => go((open) => open(targetScreen(i18n, target, data, compact)));
  return (
    <>
      {groups.map((group) => {
        const key = runGroupKey(stage, group.project);
        const shut = collapsed.includes(key);
        return (
          <View key={group.project}>
            <GroupHead
              styles={styles}
              group={group}
              shut={shut}
              hostId={hostId}
              data={data}
              comfortable={comfortable}
              onToggle={() => layout.update((now) => ({ ...now, collapsedRunGroups: toggleRunGroup(now.collapsedRunGroups, key, onBoard) }))}
              onOpen={() => toBoard({ kind: "project", project: group.project })}
            />
            {shut
              ? null
              : group.rows.map((row) => (
                  <RunLine
                    key={row.key}
                    styles={styles}
                    stage={stage}
                    row={row}
                    comfortable={comfortable}
                    onPress={() => {
                      const agentId = row.jumpAgentId;
                      if (agentId) go(() => openSession(agentId, group.project));
                      else toBoard(row.target);
                    }}
                  />
                ))}
          </View>
        );
      })}
    </>
  );
}

/** 组头：折叠箭头、项目小图标、项目名，收起时写条数，右边「打开 ›」。整行点了收起、展开。手机抽屉里行高 44 起、「打开 ›」点按区占满行高。 */
function GroupHead({
  styles,
  group,
  shut,
  hostId,
  data,
  comfortable,
  onToggle,
  onOpen,
}: {
  styles: Styles;
  group: RunGroup;
  shut: boolean;
  hostId: string;
  data: Layers;
  comfortable: boolean;
  onToggle(): void;
  onOpen(): void;
}) {
  const i18n = useI18n();
  const muted = styles.p.mutedStrong;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !shut }}
      accessibilityLabel={i18n.t(group.waiting ? "nav.runs.groupWaitA11y" : "nav.runs.groupA11y", { project: group.name, count: group.rows.length, waiting: group.waiting })}
      onPress={onToggle}
      style={[styles.row, comfortable ? { gap: 8, minHeight: 44, paddingLeft: 16, paddingRight: 8 } : { gap: 6, paddingLeft: 8, paddingRight: 6, paddingVertical: 5 }]}
    >
      <Icon name={shut ? "ChevronRight" : "ChevronDown"} size={comfortable ? 15 : 13} color={muted} />
      <ProjectIconOf project={group.project} size={comfortable ? 16 : 14} data={data} hostId={hostId} />
      <Text style={{ flexShrink: 1, color: styles.p.mutedStrong, fontSize: comfortable ? 13 : 12, fontWeight: "600" }} numberOfLines={1}>
        {group.name}
      </Text>
      {shut && group.waiting ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: styles.p.warning }} /> : null}
      {shut ? (
        <Text style={{ color: group.waiting ? styles.p.warningText : muted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{group.rows.length}</Text>
      ) : null}
      <View style={{ flex: 1 }} />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={i18n.t("nav.runs.openA11y", { project: group.name })}
        hitSlop={6}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          onOpen();
        }}
        style={comfortable ? { alignSelf: "stretch", justifyContent: "center", paddingHorizontal: 10 } : { paddingHorizontal: 4, paddingVertical: 2 }}
      >
        <Text style={{ color: muted, fontSize: comfortable ? 13 : 12 }}>{i18n.t("nav.runs.open")}</Text>
      </Pressable>
    </Pressable>
  );
}

/**
 * 一条进行中：阶段小图标，两行（标题；终端运行签、类型签、上下文），右边「›」。等回话的一条：图标位是警告橙圆点、淡警告橙底，
 * 第二行头上是警告橙状态签（提问卡「待答 N 题」，等批准「等你回话」）。
 */
function RunLine({ styles, stage, row, comfortable, onPress }: { styles: Styles; stage: RunStage; row: RunRow; comfortable: boolean; onPress(): void }) {
  const i18n = useI18n();
  const [hovered, setHovered] = useState(false);
  const p = styles.p;
  const muted = p.mutedStrong;
  const status = row.waiting ? (row.askCount !== null ? i18n.t("questions.left", { count: row.askCount }) : i18n.t("common.waiting.reply")) : null;
  const tag = (text: string) => (
    <Text style={{ flexShrink: 0, color: muted, fontSize: comfortable ? 11 : 10, paddingHorizontal: 4, borderRadius: 3, backgroundColor: styles.p.pressTint }} numberOfLines={1}>
      {text}
    </Text>
  );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={status
        ? i18n.t("nav.runs.waitingA11y", { title: row.title, status })
        : i18n.t(row.terminal ? "nav.runs.terminalA11y" : "nav.runs.sessionA11y", { title: row.title })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.row,
        comfortable
          ? { alignItems: "flex-start", gap: 9, minHeight: 52, marginHorizontal: 8, paddingLeft: 12, paddingRight: 10, paddingVertical: 9, borderRadius: 8 }
          : { alignItems: "flex-start", gap: 7, marginHorizontal: 4, paddingLeft: 10, paddingRight: 6, paddingVertical: 5, borderRadius: 6 },
        row.waiting ? { backgroundColor: hovered ? p.warningBorder : p.warningTint } : hovered ? { backgroundColor: p.pressTint } : null,
      ]}
    >
      <View style={{ width: 13, height: comfortable ? 20 : 17, alignItems: "center", justifyContent: "center" }}>
        {row.waiting ? (
          <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: p.warning }} />
        ) : (
          <GardenGlyph icon={ICONS[stage]} size={13} color={stageColors(styles, stage).ring} compact />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: comfortable ? 3 : 1 }}>
        <Text style={{ color: styles.topText.color, fontSize: comfortable ? 14 : 13, fontWeight: "600" }} numberOfLines={1}>
          {row.title}
        </Text>
        {status || row.terminal || row.tag || row.sub ? (
          <View style={[styles.row, { gap: 5, minWidth: 0 }]}>
            {status ? (
              <Text style={{ flexShrink: 0, color: p.warningText, fontSize: comfortable ? 11 : 10, fontWeight: "600" }} numberOfLines={1}>
                {status}
              </Text>
            ) : null}
            {row.terminal ? tag(i18n.t("nav.runs.terminal")) : null}
            {row.tag ? tag(row.tag) : null}
            {row.sub ? (
              <Text style={{ flexShrink: 1, color: muted, fontSize: comfortable ? 12 : 11 }} numberOfLines={1}>
                {row.sub}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      <Text style={{ color: muted, fontSize: comfortable ? 15 : 13, paddingTop: comfortable ? 2 : 1 }}>›</Text>
    </Pressable>
  );
}
