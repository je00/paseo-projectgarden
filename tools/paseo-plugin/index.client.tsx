import type {
  PluginClientContext,
  PluginComposerPillItemProps,
  PluginSidebarItemProps,
  PluginWorkspaceRowBadgeItemProps,
} from "@getpaseo/plugin/client";
import { SidebarRow, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRef, useState } from "react";
import { type GestureResponderEvent, type LayoutChangeEvent, Pressable, View } from "react-native";
import { ArrivalHost, currentArrivalLang, provideArrivals } from "./client/adopt";
import { provideAttachmentOpener } from "./client/attachment-open";
import { createArrivals, watchProjects } from "./client/arrivals";
import { useBoard, useBoardView } from "./client/data";
import { GENERAL_SETTINGS, GeneralSettings } from "./client/general";
import { HEALTH_SETTINGS, HealthSettings } from "./client/health";
import { startHostTools } from "./client/hosttools";
import { noteHost, pressHere, showHerePill, startHere } from "./client/here";
import { HowSettings } from "./client/how";
import { SidebarDispatchHost } from "./client/dispatch";
import { IdeaButton, IdeaModalHost, IdeaPopover } from "./client/sidebar-ideas";
import { captureStore } from "./client/ideas-store";
import { type I18n, provideTitles, useI18n } from "./client/i18n";
import { showHeaderButtons, startLive, useLive } from "./client/livefeed";
import { JUMP_SCREEN, JumpScreen, provideJump } from "./client/jump";
import { RunsDrawerHost, SidebarRuns } from "./client/sidebar-runs";
import { HOW_SETTINGS, MODELS_SETTINGS, ModelsSettings, provideOpenSettings } from "./client/models";
import { QuestionCard } from "./client/question-card";
import { QuestionDetailHost } from "./client/question-detail";
import { showQuestionPills } from "./client/question-pill";
import { runRpcJob } from "./client/rpc";
import { noteCompact, provideOpenScreen, SCREEN_IDS, SCREENS, screen, targetScreen } from "./client/screens";
import { badgeA11y, badgeLabel, workspaceBadge } from "./client/session-badge";
import { SYNC_SETTINGS, SyncSettings } from "./client/sync";
import { boardPress, projectOfSpot } from "./client/where";
import { gardenSvg } from "./shared/garden-icons";
import { QUESTION_TIMELINE_KIND, questionRoundSchema } from "./shared/questions";
import { adoptRpc, autoAdoptRpc, candidatesRpc } from "./shared/sync";

/**
 * 侧栏顶上的入口「项目」，后面带进行中会话的阶段指示（client/sidebar-runs.tsx，悬停或点了列出会话）和「想法」种子按钮（宽屏弹贴着侧栏的气泡，窄屏弹底部抽屉，
 * 能看、记、改、删、立项，client/sidebar-ideas.tsx）。这一行一直挂着，命令面板「想法」的弹框也能由它画（IdeaModalHost），面板里立项要的派会话确认框
 * 也挂一个全局宿主（client/dispatch.tsx SidebarDispatchHost），提问卡的单题详情弹窗也挂一个宿主（client/question-detail.tsx），
 * 手机、窄屏点进行中图标的底部抽屉也挂在这里（client/sidebar-runs.tsx RunsDrawerHost，挂在行外面，抽屉里点的不冒泡成点「项目」行），
 * Paseo 新项目自动接入后的轻提示也由它弹（client/adopt.tsx ArrivalHost，看板页开着时那边也挂一份，弹过的不再弹）。
 */
function BoardItem({ currentScreen, openScreen, openPopover, theme, layout, host }: PluginSidebarItemProps) {
  // 进行中悬浮菜单贴在这一行下面，量它的位置
  const row = useRef(null as View | null);
  // 侧栏拉窄时行尾只留图标（宿主不给侧栏宽，量这一行）
  const [rowWidth, setRowWidth] = useState(null as number | null);
  const data = useBoard().data?.data;
  const i18n = useI18n();
  noteHost(host.id);
  // 在已接入项目的会话里点：宽屏切到那个项目（恢复它上次看的需求，带新的 at），窄屏直接进它的项目页；已在看板、认不出开列表（client/where.ts）
  const press = () => {
    const project = data ? boardPress(currentScreen, () => projectOfSpot(data.projects, pressHere())) : null;
    openScreen(project && data ? targetScreen(i18n, { kind: "project", project }, data, layout.compact) : { screenId: SCREENS.main });
  };
  return (
    <>
      <View ref={row} onLayout={(event: LayoutChangeEvent) => setRowWidth(Math.round(event.nativeEvent.layout.width))}>
        <SidebarRow
          icon="LayoutList"
          active={!!currentScreen && SCREEN_IDS.includes(currentScreen.screenId)}
          trailing={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <SidebarRuns theme={theme} hostId={host.id} compact={layout.compact} anchor={row} rowWidth={rowWidth} openScreen={openScreen} openPopover={openPopover} />
              <IdeaButton
                theme={theme}
                onPress={() => {
                  pressHere(!!currentScreen);
                  openPopover(IdeaPopover);
                }}
              />
            </View>
          }
          onPress={press}
        />
      </View>
      <IdeaModalHost theme={theme} compact={layout.compact} hostId={host.id} openScreen={openScreen} />
      <SidebarDispatchHost theme={theme} compact={layout.compact} />
      <QuestionDetailHost theme={theme} compact={layout.compact} />
      <RunsDrawerHost theme={theme} hostId={host.id} compact={layout.compact} openScreen={openScreen} />
      <ArrivalHost />
    </>
  );
}

/** 会话页上的弹框宿主（client/here.ts showHerePill）：窄屏、收起侧栏时侧栏那份画不出来，命令面板「想法」和里面的派会话确认框由这里画。 */
function SessionHosts({ theme, layout, host, openScreen }: PluginComposerPillItemProps) {
  return (
    <>
      <IdeaModalHost theme={theme} compact={layout.compact} hostId={host.id} openScreen={openScreen} />
      <SidebarDispatchHost theme={theme} compact={layout.compact} />
    </>
  );
}

/**
 * 有看板会话的工作区（插件派的会话看标签，手动开的看 pg 对上的会话号），侧栏那一行下面一枚官方徽标（client/session-badge.ts）：
 * 图标分五种角色（项目统筹、需求规划、开发步骤、部署、复盘与维护），颜色是官方五档（出错、等你处理、进行中、已落地、空闲），
 * 字写需求标题（零碎修补、候选、待消化）、「待部署清单」或项目级的任务名。点了到最细的那一层：步骤详情、需求页、待部署清单、项目页。
 * 一区几个会话按紧急度挑主会话；读叠过实时会话的那份看板，步的记号跟着主会话。
 */
function NeedBadge({ workspaceId, layout }: PluginWorkspaceRowBadgeItemProps) {
  const view = useBoardView().data?.data;
  const fallback = useBoard().data?.data;
  const data = view ?? fallback;
  const i18n = useI18n();
  noteCompact(layout.compact);
  const look = useLive((live) => {
    if (!data) return null;
    const all = [...live.agents.values()];
    const badge = workspaceBadge(all.filter((a) => a.workspaceId === workspaceId), data, all);
    return badge && { target: badge.target, icon: badge.icon, tone: badge.tone, label: badgeLabel(i18n, badge, data), a11y: badgeA11y(i18n, badge, data) };
  });
  if (!look || !data) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={look.a11y}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        open?.(targetScreen(i18n, look.target, data, layout.compact));
      }}
    >
      <WorkspaceRowBadge icon={look.icon} label={look.label} tone={look.tone} accessibilityLabel={look.a11y} />
    </Pressable>
  );
}

let open: PluginClientContext["openScreen"] | null = null;

export default function contribute(client: PluginClientContext) {
  open = client.openScreen;
  provideOpenScreen(client.openScreen);
  // 侧栏进行中菜单跳会话：没缓存到导航时开跳转屏接力，接力不成开项目页（client/jump.tsx）
  provideJump(client.openScreen, (project) => ({ screenId: SCREENS.main, params: { project, at: String(Date.now()) } }));
  provideOpenSettings(client.openSettings);
  // 提问卡附件开内置文件标签（Paseo 0.19+ 才有 workspaceLayout）
  provideAttachmentOpener(client);
  // 本机会话的实时快照和顶栏按钮要的看板数据（client/livefeed.ts）
  const stopLive = startLive(client);
  // 此刻看的会话在哪个项目：工作区的项目根、原生端报位置的胶囊（client/here.ts）
  const stopHere = startHere(client);
  // 宿主「启用工具」开没开、各家工具策略（client/hosttools.tsx）：项目页顶上和派会话确认框照它提示
  const stopHostTools = startHostTools(client);
  // Paseo 里新加的项目：认出来后弹轻提示，开了自动接入的 Git 项目直接接（client/arrivals.ts）
  const arrivals = createArrivals({
    candidates: () => runRpcJob(client, candidatesRpc, {}),
    autoAdopt: async () => (await runRpcJob(client, autoAdoptRpc, {})).enabled,
    adopt: (projectId) => runRpcJob(client, adoptRpc, { projectId, auto: true, lang: currentArrivalLang() }),
  });
  provideArrivals(arrivals);
  // 时间线里的提问卡（服务端 pg_ask 写的插件条目，client/question-card.tsx）
  const stopCards = client.addTimelineRenderer({ kind: QUESTION_TIMELINE_KIND, version: 1, schema: questionRoundSchema, Component: QuestionCard });
  const stopProjects = watchProjects(client.paseo.projects, (project) => void arrivals.arrive(project), arrivals.changed);
  // 组件只造一次：语言设置一变，带标题的登记全部撤掉重登，组件引用不变，开着的屏幕不重挂
  const main = screen();
  const layers = [SCREENS.project, SCREENS.need, SCREENS.step].map((id) => ({ id, Component: screen() }));
  const stopTitles = provideTitles((messages) => {
    // 入口里没有 useI18n：按这一份词典、宿主此刻的语言出字
    const i18n = { t: ((key: string, options?: object) => client.i18n.t(messages, key as never, options as never)) as I18n["t"] };
    const cleanups = [
      client.addScreen({ id: SCREENS.main, title: messages.message("nav.projects"), Component: main }),
      ...layers.map(({ id, Component }) =>
        client.addScreen({ id, title: (params) => params.title ?? messages.message("nav.projects"), Component }),
      ),
      client.addScreen({ id: JUMP_SCREEN, title: messages.message("nav.projects"), Component: JumpScreen }),
      client.addSidebarHeaderItem({ id: "board", title: messages.message("nav.projects"), Component: BoardItem }),
      // 命令面板「想法」：拿不到小框，翻开关由看得见的宿主画弹框；一个看得见的都没有（侧栏收起又不在会话页）就开看板页，那一页挂上就弹
      client.addCommandCenterItem({
        id: "idea",
        title: messages.message("ideas.panel"),
        // 种子图标（shared/garden-icons.ts），颜色跟着命令面板给的走
        icon: { svg: gardenSvg("seed", "currentColor") },
        context: "global",
        onSelect: (ctx) => {
          pressHere();
          captureStore.open();
          if (captureStore.get().owner === null) ctx.openScreen({ screenId: SCREENS.main });
        },
      }),
      // 设置 → 插件 → Project Garden：五个标签
      client.addSettingsScreen({
        id: GENERAL_SETTINGS,
        title: messages.message("nav.tabs.general"),
        icon: "SlidersHorizontal",
        Component: GeneralSettings,
      }),
      client.addSettingsScreen({
        id: MODELS_SETTINGS,
        title: messages.message("nav.tabs.models"),
        icon: "Table2",
        Component: ModelsSettings,
      }),
      client.addSettingsScreen({
        id: SYNC_SETTINGS,
        title: messages.message("nav.tabs.sync"),
        icon: "RefreshCw",
        Component: SyncSettings,
      }),
      client.addSettingsScreen({
        id: HEALTH_SETTINGS,
        title: messages.message("nav.tabs.health"),
        icon: "Gauge",
        Component: HealthSettings,
      }),
      client.addSettingsScreen({
        id: HOW_SETTINGS,
        title: messages.message("nav.tabs.how"),
        icon: "Workflow",
        Component: HowSettings,
      }),
      client.addWorkspaceRowBadgeItem({
        id: "need",
        title: messages.message("nav.needBadge.title"),
        icon: "LayoutList",
        Component: NeedBadge,
      }),
      // 对话顶栏：有看板会话的工作区一个按钮，收起侧栏、手机上也能一下到看板
      showHeaderButtons(client, i18n, (target, data) => client.openScreen(targetScreen(i18n, target, data))),
      // 输入框上方的「待答 N 题」胶囊，点了弹层或抽屉答题（client/question-pill.tsx）
      showQuestionPills(client, i18n),
      // 会话页上不画东西的胶囊（Paseo 0.20+ 才有）：原生手机端报此刻在哪个会话，弹框的宿主挂在里面
      showHerePill(messages.message("nav.projects"), SessionHosts),
    ];
    return () => {
      for (const cleanup of cleanups.reverse()) cleanup();
    };
  });
  return () => {
    stopTitles();
    stopCards();
    stopProjects();
    provideArrivals(null);
    stopHere();
    stopLive();
    stopHostTools();
  };
}
