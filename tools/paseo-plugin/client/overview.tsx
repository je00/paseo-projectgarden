// 项目列表：已接入的项目平铺在一张卡片里，照手拖的先后固定排、有事也不往前顶，没拖过的照 Paseo 的登记先后（client/adopt.tsx useOrderedProjects）。
// 桌面左栏、图标条用鼠标按住整行直接上下拖（client/drag.tsx DragRow mouse）；手机总览点顶栏右边「排序」进排序模式，按住行右边的把手拖。
// 一行只有小图标、名字、同步记号、待你处理数；读不到、有步在跑、在上线、待建初始提交、有步待上线时名字下面写一句（sections.ts projectRowStatus）。
// 项目进度不在行上，在项目栏头标题下面（parts.tsx ProjectHeadProgress）和图标条的名片里。
// 桌面没有整页的总览，项目栏三种摆法（顶栏最左的切换器选，screens.tsx）：左侧列表是这张卡片、默认折叠的「其他 Paseo 项目」，栏底吸着
// 「+ 接入项目」；左侧小图标条一列图标（悬停右边出名片），栏底吸着「+」；顶栏小图标条一排图标放在顶栏（悬停下方出名片），「+」紧跟在后。
// 手机上是第一页：卡片、「其他 Paseo 项目」、占满宽的「+ 接入项目」。
// 等你的事不另开跨项目的汇总，各项目的数挂在行上、图标上、名片上，点进项目逐件办。
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import type { OverviewProject } from "../shared/board";
import { AdoptButton, AdoptIconButton, OtherProjects, saveProjectOrder, useOrderedProjects } from "./adopt";
import { DragHandle, DragRow, type DragSort, useDragSort } from "./drag";
import { measureIn, RunningNames, useHover } from "./hover";
import { type I18n, useI18n } from "./i18n";
import { ProjectIcon } from "./icon";
import { Scroll, useScroll } from "./memory";
import { Card } from "./card";
import { Badge, deployListOf, OnBar, overviewOf, ProjectActiveLines, ProjectProgressRow, useBoardContext } from "./parts";
import { nowCell, projectSummary, projectRowStatus } from "./sections";
import { SyncMark } from "./sync";
import { RAIL, STRIP_ICON } from "./style";

/** 读不到的项目那行：「读不到：原因」。 */
function unreadable(i18n: Pick<I18n, "t">, error: string): string {
  return `${i18n.t("common.load.unreadable")}${i18n.t("common.punct.colon")}${error}`;
}

/** 项目行名字下面那一句（照 projectRowStatus）；small 是桌面左栏的小一号。 */
function RowStatusLine({ project, small = false }: { project: OverviewProject; small?: boolean }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  // 待上线照 pg 给的整份清单（含零碎修补），跟时间轴、待上线清单一个数
  const toDeploy = deployListOf(data, project.id).total;
  const status = projectRowStatus(project, toDeploy);
  if (!status) return null;
  if (status === "unreadable")
    return (
      <Text numberOfLines={small ? 1 : undefined} style={styles.warn}>
        {unreadable(i18n, project.error ?? "")}
      </Text>
    );
  if (status === "running" || status === "deploying") return <ProjectActiveLines project={project} small={small} single />;
  const [tone, text] =
    status === "zeroCommit"
      ? [styles.p.warning, i18n.t("sections.summary.zeroCommit")]
      : [styles.p.mergedText, i18n.t("overview.toDeploy", { count: toDeploy })];
  return (
    <View style={[styles.row, { gap: 6 }]}>
      <View style={[styles.dot, { backgroundColor: tone }]} />
      <Text numberOfLines={1} style={[styles.status, { flexShrink: 1, color: styles.muted.color }, small ? { fontSize: 12 } : null]}>
        {text}
      </Text>
    </View>
  );
}

// ---------- 桌面左栏：展开态 ----------

/** 左栏展开时的宽、收成小图标条的宽（照 style.ts RAIL）。 */
export const RAIL_OPEN_W = RAIL.openW;
export const RAIL_SHUT_W = RAIL.shutW;

/** 左栏一个项目：小图标、名字、同步记号、待你处理数；有事时名字下面一句（RowStatusLine）。 */
function ListRow({ project }: { project: OverviewProject }) {
  const { styles, go, selection } = useBoardContext();
  const on = selection.project === project.id;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={project.name}
      accessibilityState={{ selected: on }}
      style={[styles.cardRow, { paddingVertical: 9, paddingHorizontal: RAIL.rowPad, gap: 5 }, on ? styles.lineOn : null]}
      onPress={() => go({ project: project.id })}
    >
      <OnBar on={on} />
      <View style={[styles.row, { gap: RAIL.gap, minHeight: 20 }]}>
        <ProjectIcon project={project.id} size={RAIL.icon} />
        <Text numberOfLines={1} style={[styles.name, { flex: 1, fontSize: 13.5, fontWeight: on ? "600" : "400" }]}>
          {project.name}
        </Text>
        <SyncMark project={project.id} />
        <Badge count={project.waiting_count ?? 0} />
      </View>
      <RowStatusLine project={project} small />
    </Pressable>
  );
}

/** 拎起来的那行自己的上边线藏起来（留着高度，不让行高变）。 */
const HIDDEN = { opacity: 0 };

/**
 * 拖动中的一行：拎起来时垫在后面的底和影子、自己的上边线（Card 的分隔线不跟着拖动的行走，每行自己画；第一行不画）。
 * mouse：整行直接用鼠标拖（桌面左栏）。
 */
function SortRow({ sort, id, index, mouse = false, children }: { sort: DragSort; id: string; index: number; mouse?: boolean; children: ReactNode }) {
  const { styles } = useBoardContext();
  const lifted = sort.active === id;
  return (
    <DragRow sort={sort} id={id} mouse={mouse}>
      {lifted ? <View style={[styles.dragFill, styles.dragLifted]} /> : null}
      {index ? <View style={[styles.rule, lifted ? HIDDEN : null]} /> : null}
      {children}
    </DragRow>
  );
}

/**
 * 桌面左栏展开态（会滚的那一块）：已接入的项目一张卡片（鼠标按住一行直接上下拖，别的行让位，拖到边上自己滚；轻点照常切项目；
 * 只有一个项目时不拖），下面默认折叠的「其他 Paseo 项目」（不能拖）；栏底的「+ 接入项目」由分栏那层吸底。
 */
export function ProjectList() {
  const { styles } = useBoardContext();
  const projects = useOrderedProjects();
  const sort = useDragSort(
    projects.map((p) => p.id),
    saveProjectOrder,
  );
  return (
    <View style={[styles.groups, { padding: RAIL.pad, gap: 12 }]}>
      <Card styles={styles}>
        {projects.map((project, index) => (
          <SortRow key={project.id} sort={sort} id={project.id} index={index} mouse>
            <ListRow project={project} />
          </SortRow>
        ))}
      </Card>
      <OtherProjects narrow />
    </View>
  );
}

// ---------- 桌面：两种小图标条 ----------

/** 两种图标条：side 左侧竖排（图标右边出名片），top 顶栏横排（图标下方出名片）。 */
type StripKind = keyof typeof STRIP_ICON;

/**
 * 图标条上的一个项目（尺寸照 style.ts STRIP_ICON）：选中加浅底框，左侧图标条左边一道主题主色竖条、顶栏图标条底边一道主题主色横条；
 * 右上待你处理数（警告色实底角标），右下进行中运行蓝点或上线中浅成功色点。悬停出名片，一按下就收（按住动几像素、还没拎起来时名片不挂着）。
 * 顶栏图标条选中的项目在视野外时滚进来（换了选中、刚打开都算）。
 */
function RailIcon({ project, dragging, kind }: { project: OverviewProject; dragging: boolean; kind: StripKind }) {
  const i18n = useI18n();
  const { styles, go, selection } = useBoardContext();
  const hover = useHover();
  const scroll = useScroll();
  const ref = useRef(null as View | null);
  const on = selection.project === project.id;
  const look = STRIP_ICON[kind];
  const top = kind === "top";
  useEffect(() => {
    if (on && top) scroll?.reveal(ref.current, 4);
  }, [on, top, scroll]);
  const cell = nowCell(project);
  const dot = cell === "deep" || cell === "light" ? styles.p.info : cell === "deploying" ? styles.p.mergedText : null;
  const waiting = project.waiting_count ?? 0;
  const ring = styles.root.backgroundColor;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={i18n.t("overview.pair", { a: project.name, b: projectSummary(i18n, project) })}
      accessibilityState={{ selected: on }}
      onPress={() => go({ project: project.id })}
      onPressIn={() => hover?.store.hideAll()}
      onHoverIn={() =>
        // 拖着图标时不出名片
        dragging
          ? null
          : measureIn(ref.current, hover?.root.current ?? null, (anchor) =>
              hover?.store.openCard({ project: project.id, anchor, side: top ? "below" : "right" }),
            )
      }
      onHoverOut={() => hover?.store.closeCardSoon()}
      style={({ pressed }) => [
        {
          width: look.box,
          height: look.box,
          borderRadius: look.radius,
          borderWidth: 1,
          borderColor: "transparent",
          alignItems: "center",
          justifyContent: "center",
        },
        on ? { backgroundColor: styles.lineOn.backgroundColor, borderColor: styles.hairline } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      {on ? (
        <View
          style={[
            { position: "absolute", borderRadius: 2, backgroundColor: styles.p.accent },
            top ? { left: 7, right: 7, bottom: -6, height: 2.5 } : { left: -6, top: 9, bottom: 9, width: 3 },
          ]}
        />
      ) : null}
      <ProjectIcon project={project.id} size={look.icon} />
      {waiting ? (
        <View
          style={{
            position: "absolute",
            top: look.badgeAt,
            right: look.badgeAt,
            minWidth: look.badge,
            height: look.badge,
            paddingHorizontal: 4,
            borderRadius: 9,
            borderWidth: 2,
            borderColor: ring,
            backgroundColor: styles.p.warning,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: styles.p.warningOnSolid, fontSize: look.badgeFont, fontWeight: "700", lineHeight: look.badge - 4, fontVariant: ["tabular-nums"] }}>
            {waiting}
          </Text>
        </View>
      ) : null}
      {dot ? (
        <View
          style={{
            position: "absolute",
            right: look.dotAt,
            bottom: look.dotAt,
            width: look.dot,
            height: look.dot,
            borderRadius: look.dot / 2,
            borderWidth: 2,
            borderColor: ring,
            backgroundColor: dot,
          }}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * 图标条里的图标（要在 Scroll 里面，拖到边上才滚得动）：鼠标按住直接拖（左侧上下、顶栏左右），拎起来就收起悬停名片、拖着不出；
 * 轻点照常切项目。每项两头各留一半间距（不用 gap）：让位的步距（拖动那项连留白的长）跟图标的步距一样。
 */
function StripIcons({ kind }: { kind: StripKind }) {
  const projects = useOrderedProjects();
  const hover = useHover();
  const top = kind === "top";
  const sort = useDragSort(
    projects.map((p) => p.id),
    saveProjectOrder,
    () => hover?.store.hideAll(),
    top ? "x" : "y",
  );
  return (
    <View style={top ? { flexDirection: "row", alignItems: "center", paddingVertical: 6, paddingHorizontal: 2 } : { flexGrow: 1, alignItems: "center", paddingVertical: 7 }}>
      {projects.map((project) => (
        <DragRow key={project.id} sort={sort} id={project.id} mouse style={top ? { paddingHorizontal: 2 } : { paddingVertical: 3 }}>
          <RailIcon project={project} dragging={sort.active !== null} kind={kind} />
        </DragRow>
      ))}
    </View>
  );
}

/** 左侧小图标条：已接入的项目一个个图标照列表的先后排，栏底吸着「+」（有没接入的 Paseo 项目时带主色点）。 */
export function IconStrip({ onScroll }: { onScroll?: () => void }) {
  return (
    <>
      <Scroll id="strip" onScroll={onScroll}>
        <StripIcons kind="side" />
      </Scroll>
      <AdoptIconButton />
    </>
  );
}

/**
 * 顶栏小图标条：一排图标照列表的先后横着排，放不下左右滚（滚动条藏起来），「+」紧跟在后：滚动区只按内容宽、放不下才缩，
 * 项目少时「+」贴着末项，溢出时「+」停在右端一直看得见。
 */
export function TopIconStrip({ onScroll }: { onScroll?: () => void }) {
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Scroll id="top-strip" horizontal onScroll={onScroll} style={{ flexGrow: 0, flexShrink: 1 }}>
        <StripIcons kind="top" />
      </Scroll>
      <AdoptIconButton inline />
    </View>
  );
}

/** 图标条悬停出的名片：项目名和同步记号、三段需求条和「53/66 需求 · 180 步」、一句状态、正在跑的步。 */
export function RailCard({ project: id }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const project = overviewOf(data, id);
  if (!project) return null;
  return (
    <>
      <View style={[styles.row, { gap: 6 }]}>
        <ProjectIcon project={id} size={17} />
        <Text numberOfLines={1} style={[styles.name, { fontSize: 13, fontWeight: "600", flexShrink: 1 }]}>
          {project.name}
        </Text>
        <SyncMark project={id} />
      </View>
      {project.error ? null : <ProjectProgressRow project={id} />}
      <Text style={[styles.small, { fontSize: 11.5 }]}>{projectSummary(i18n, project)}</Text>
      {project.running_steps?.length ? <RunningNames names={project.running_steps.map((s) => s.name)} styles={styles} /> : null}
    </>
  );
}

// ---------- 手机：项目列表 ----------

/** 手机总览一个项目：名字、同步记号、待你处理数；有事时下面一句。排序中（sort）点不进去，右边是拖动把手。 */
function PhoneRow({ project, sort }: { project: OverviewProject; sort?: DragSort }) {
  const i18n = useI18n();
  const { styles, go } = useBoardContext();
  const body = (
    <>
      <View style={styles.lineMain}>
        <ProjectIcon project={project.id} size={RAIL.icon} />
        <Text style={[styles.nameStrong, { flex: 1 }]}>{project.name}</Text>
        <SyncMark project={project.id} />
        <Badge count={project.waiting_count ?? 0} />
        {sort ? (
          <DragHandle
            sort={sort}
            id={project.id}
            label={i18n.t("overview.sort.handle", { name: project.name })}
            color={styles.iconMuted}
            style={styles.sortHandle}
          />
        ) : null}
      </View>
      <RowStatusLine project={project} />
    </>
  );
  if (sort) return <View style={[styles.cardRow, { gap: 6 }]}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={project.name}
      style={[styles.cardRow, { gap: 6 }]}
      onPress={() => go({ project: project.id })}
    >
      {body}
    </Pressable>
  );
}

// 手机总览的排序模式：顶栏右边「排序」进、「完成」出（screens.tsx 摆在顶栏）；离开总览自己退出。
let phoneSorting = false;
const sortingListeners = new Set<() => void>();

function setPhoneSorting(on: boolean): void {
  if (phoneSorting === on) return;
  phoneSorting = on;
  for (const listener of [...sortingListeners]) listener();
}

function subscribeSorting(listener: () => void): () => void {
  sortingListeners.add(listener);
  return () => sortingListeners.delete(listener);
}

/** 手机总览在不在排序模式（桌面一直不在）。 */
export function usePhoneSorting(): boolean {
  return useSyncExternalStore(subscribeSorting, () => phoneSorting, () => phoneSorting);
}

/** 手机总览顶栏右边的「排序」「完成」：已接入两个以上项目才有；排序中少到不足两个自己退出。 */
export function PhoneSortButton({ count }: { count: number }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const sorting = usePhoneSorting();
  const few = count < 2;
  useEffect(() => {
    if (few) setPhoneSorting(false);
  }, [few]);
  if (few) return null;
  return (
    <Pressable accessibilityRole="button" hitSlop={8} style={{ marginLeft: "auto" }} onPress={() => setPhoneSorting(!sorting)}>
      <Text style={[styles.link, sorting ? { fontWeight: "600" } : null]}>{i18n.t(sorting ? "overview.sort.done" : "overview.sort.start")}</Text>
    </Pressable>
  );
}

/** 排序中的项目卡片：按住行右边的把手拖（手指按住一会儿才拎起来、按下就锁住列表滚动，拖到边上自己滚），松手就存。 */
function SortingCard({ projects }: { projects: OverviewProject[] }) {
  const { styles } = useBoardContext();
  const sort = useDragSort(
    projects.map((p) => p.id),
    saveProjectOrder,
  );
  return (
    <Card styles={styles}>
      {projects.map((project, index) => (
        <SortRow key={project.id} sort={sort} id={project.id} index={index}>
          <PhoneRow project={project} sort={sort} />
        </SortRow>
      ))}
    </Card>
  );
}

/** 手机第一页：已接入的项目一张卡片（排序中换成能拖的那张）、默认折叠的「其他 Paseo 项目」、占满宽的「+ 接入项目」，后两样不能拖。 */
export function OverviewPhone() {
  const { styles } = useBoardContext();
  const projects = useOrderedProjects();
  const sorting = usePhoneSorting();
  useEffect(() => () => setPhoneSorting(false), []);
  return (
    <View style={styles.groups}>
      {sorting ? (
        <SortingCard projects={projects} />
      ) : (
        <Card styles={styles} divided>
          {projects.map((project) => (
            <PhoneRow key={project.id} project={project} />
          ))}
        </Card>
      )}
      <OtherProjects />
      <AdoptButton phone />
    </View>
  );
}
