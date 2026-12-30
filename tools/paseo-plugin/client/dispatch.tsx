// 起会话的按钮点了以后：十一种按钮（开工、接手、重派、澄清、细化、部署、配置、处理同步冲突、配测试健康、消化、复盘）都先弹确认框，不直发。
// 点按钮同步开框（不阻塞界面）：命中缓存直接就绪，无缓存时框内先画骨架并在后台并发拉取模型表（重派顺带拉步详情），
// 关框或切换目标用递增 ticket 作废旧回包；框的开关、加载、改选放在外部 store（client/dispatch-store.ts），不触发整张看板重渲染。
// 框里一张卡片两行：模型（开工、接手照模型表，重派照上次会话，别的照模型表或兜底填好，写明从哪来）和权限（照设置里选的，没选过 Auto）。
// 卡片下面一直有「补充要求」框：写的话接在开场白最后（服务端拼），回车换行，⌘回车或点底下的动作按钮派出。
// 模型的「换」在同一个弹框里切到「选择模型」那一屏（选模型器撑满，「‹ 返回」「完成」回确认页）；模型表对不上、没设时
// 一打开就在那一屏、上面写原因。权限的「换」原地展开。在框里改的只管这一次，不写回模型表和设置（client/confirm.ts）。
// 家名、模型名、思考强度名、权限模式的名字和说明都照 Paseo 给的（服务端随模型一起取来）。
// 派完把读回来对不上的当场报出来；之后隔几秒问插件会话起没起来，刚起就出错的报出来。
// 「回话」不起会话，找到那个会话跳过去。
// 栏头「规划」的框顶上先写将起的会话名，再是三张场景卡片（当面规划、自动整理、自动推进），模型表还在取时也能选（PlanScenes）。
// 「归类立项」的框顶上是两张澄清方式卡片（所有需求一个会话、每条需求一个会话），默认上次选的；点派出时记下这次选的（GROUP_CLARIFY）。
// 派自动推进时按项目记住自动部署开关与时机（PLAN_AUTO_DEPLOY）。
// 立项、归类立项、澄清的框顶上有勾选框「自动立项」（澄清叫「自动澄清」）：每次打开都不勾、不记；归类立项勾上时「澄清方式」收起来。
// 宿主没给这次派发要的看板工具时框里提醒（client/hosttools.tsx）；自动推进、自动整理、归类立项缺了不让派，派出按钮和 ⌘回车都挡。
// 侧栏和命令面板的「想法」面板不在看板页里：派会话交给侧栏行、看板各页、会话页各挂一个的全局派发宿主（SidebarDispatchHost），只有一个看得见的画框。
import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginHostNavigationActions, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, type StyleProp, Text, type TextInput as NativeTextInput, useWindowDimensions, View, type ViewStyle } from "react-native";
import {
  type Action,
  AUTO_DEPLOY_TIMINGS,
  autoAllowed,
  CLARIFY_MODES,
  type ClarifyMode,
  type DispatchKind,
  EXTRA_MAX,
  GROUP_CLARIFY,
  isPlanKind,
  type ModelPick,
  PLAN_AUTO_DEPLOY,
  PLAN_MODES,
  type PlanMode,
  type Models,
  type SessionReservation,
  sessionReservation,
  type StepData,
} from "../shared/board";
import { type Cached, effortName, findOffered, type Offered, pickName, providerLabel } from "../shared/models";
import { DISPATCH_MODES, type ModeSettings, NO_MODES } from "../shared/modes";
import { problem } from "../shared/problem";
import { applyPlan } from "./apply";
import { Card } from "./card";
import {
  autoRequest,
  backToConfirm,
  bodyScrollable,
  byStepTable,
  chooseEffort,
  chooseMode,
  chooseModel,
  clarifyChoice,
  type Confirm,
  type DispatchAsk,
  EXTRA_BOX,
  hardReason,
  modelEdited,
  modeOf,
  modesHeight,
  openConfirm,
  PICKER_CHROME,
  PICKER_REASON_GUESS,
  type PlanChoice,
  type PlanRequest,
  planRequest,
  planShown,
  planTitle,
  reasonOf,
  rememberAutoDeploy,
  request,
  sendsOnKey,
  type ShownPlan,
  showsAutoDeploy,
  sourceText,
  thisTimeOnly,
  toggle,
} from "./confirm";
import {
  BOARD_KEY,
  MODELS_KEY,
  MODELS_STALE_MS,
  STEP_KEY,
  STEP_STALE_MS,
  useDispatchRpc,
  useDispatchWatchRpc,
  useModelsRpc,
  useReplyRpc,
  useStepRpc,
} from "./data";
import { liveNow, waitForAgent } from "./livefeed";
import { advanceAutoDeploy, heldBy, planningBlocker, replyTarget } from "./live";
import { cacheUsable, createDispatchStore, dispatchBusyKey, type DispatchStore, type LoadError, loadErrorText, missingStep } from "./dispatch-store";
import { type Lang, useI18n } from "./i18n";
import { createDispatchBridge } from "./ideas-store";
import { useOnScreen } from "./onscreen";
import { openSession } from "./jump";
import { problemText } from "./problem";
import { ModelPicker } from "./modelpicker";
import { ApplyBox, useApplyToConfig } from "./dispatch-apply";
import { openModelTable } from "./models";
import { pickerHeight } from "./picker";
import { type ReleaseGroup, releaseTargets } from "./release-list";
import type { DeployGroup } from "./sections";
import { makeStyles, type Styles } from "./style";
import { useBoxHeight } from "./textbox";
import { Tag } from "./tag";
import { DispatchToolchainWarn } from "./toolchain";
import { type DispatchTools, DispatchToolsWarn, refreshHostTools, useDispatchTools } from "./hosttools";
import { reasonText, riskText, valueLabel } from "./texts";
import { modelText } from "./words";

export type { DispatchAsk } from "./confirm";
export type { DispatchStore } from "./dispatch-store";

interface StepResult {
  data: StepData | null;
  error: string | null;
}

/** 派出去以后问几次起没起来：插件盯 2 分钟，这边多等一会儿。 */
const FOLLOW_MS = 3 * 60_000;
const FOLLOW_GAP_MS = 4_000;

/** 单个按钮只订阅自己那一件的 busy 状态，别的事正在派时不重绘别的按钮和看板。 */
export function useDispatchBusy(store: DispatchStore, reservation: SessionReservation | null): boolean {
  const key = reservation ? dispatchBusyKey(reservation) : null;
  const subscribe = useCallback(
    (listener: () => void) => (key === null ? () => {} : store.subscribeBusy(listener)),
    [store, key],
  );
  const snapshot = useCallback(() => (key === null ? false : store.isBusy(key)), [store, key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * 部署弹框里「本次待部署」、发布弹框里「本次待发布」加受影响的发布目标：按需求分组列步名，多了在框里滚。
 * 发布的圆点用发布色，跟待发布清单一样。
 */
function StepGroups({ groups, release = false, styles }: { groups: (DeployGroup | ReleaseGroup)[]; release?: boolean; styles: Styles }) {
  const i18n = useI18n();
  const total = groups.reduce((n, g) => n + g.steps.length, 0);
  const targets = release ? releaseTargets({ groups }) : [];
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.small}>{i18n.t(release ? "dispatch.releaseCount" : "dispatch.deployCount", { count: total })}</Text>
      {targets.length ? (
        <Text style={styles.small}>{i18n.t("project.release.targets", { names: targets.join(i18n.t("project.release.sep")) })}</Text>
      ) : null}
      <ScrollView
        style={{ maxHeight: 128, borderWidth: 1, borderColor: styles.rule.backgroundColor, borderRadius: 6 }}
        contentContainerStyle={{ paddingVertical: 6, paddingHorizontal: 10, gap: 6 }}
        nestedScrollEnabled
      >
        {groups.map((group) => (
          <View key={group.req} style={{ gap: 2 }}>
            <Text style={[styles.small, { fontWeight: "600" }]}>{group.title ?? i18n.t("common.noun.fixes")}</Text>
            {group.steps.map((step) => (
              <View key={step.step} style={[styles.row, { gap: 6 }]}>
                <View style={[styles.dot, { backgroundColor: release ? styles.p.releaseText : styles.p.mergedText }]} />
                <Text style={[styles.name, { fontSize: 13 }]}>{step.name}</Text>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** 讨论弹框里带过去的草稿：一句说明，原文露头几行（全文照样带进开场白）。 */
function DraftNote({ draft, styles }: { draft: string; styles: Styles }) {
  const i18n = useI18n();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.small}>{i18n.t("dispatch.draft")}</Text>
      <View style={{ borderWidth: 1, borderColor: styles.rule.backgroundColor, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 10 }}>
        <Text numberOfLines={4} style={[styles.name, { fontSize: 13 }]}>
          {draft}
        </Text>
      </View>
    </View>
  );
}

/** 弹框正文顶上跟着这次派的东西：部署、发布列本次带的步（发布加目标），讨论写带过去的草稿。 */
function AskExtras({ ask, styles }: { ask: DispatchAsk; styles: Styles }) {
  if (ask.kind === "deploy" && ask.deploy?.length) return <StepGroups groups={ask.deploy} styles={styles} />;
  if (ask.kind === "release" && ask.release?.length) return <StepGroups groups={ask.release} release styles={styles} />;
  if (ask.kind === "discuss" && ask.draft) return <DraftNote draft={ask.draft} styles={styles} />;
  return null;
}

/** 卡片左边「模型」「权限」那一栏多宽：中文两个字，英文（Model、Mode）宽一些。下面小字跟它对齐。 */
function labelWidth(lang: Lang): number {
  return lang === "zh-CN" ? 28 : 44;
}

/** 关上的弹框淡出时还画上一次的内容（宿主淡出要一会儿，内容先没了会闪白）。 */
export function useLast<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value !== null) last.current = value;
  return last.current;
}

/** 卡片里的一行：左边「模型」「权限」，中间写现在用的和「仅本次」，右边「换」或「收起」；下面一两行小字。 */
function SheetRow({
  title,
  text,
  edited,
  open,
  styles,
  onToggle,
  children,
}: {
  title: string;
  text: string;
  edited: boolean;
  /** null：这一行不让换（Paseo 没给可选的）。 */
  open: boolean | null;
  styles: Styles;
  onToggle(): void;
  children?: ReactNode;
}) {
  const i18n = useI18n();
  const width = labelWidth(i18n.lang);
  return (
    <View style={styles.sheetRow}>
      <View style={[styles.row, { gap: 10 }]}>
        <Text style={[styles.small, { width }]}>{title}</Text>
        <View style={[styles.row, { flex: 1, flexWrap: "wrap", gap: 6 }]}>
          <Text selectable style={[styles.name, { fontSize: 14, flexShrink: 1 }]}>
            {text}
          </Text>
          {edited ? <Tag text={i18n.t("dispatch.thisTimeOnly")} color={styles.p.accentText} /> : null}
        </View>
        {open === null ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t(open ? "dispatch.collapseLabel" : "dispatch.changeLabel", { row: title })}
            hitSlop={8}
            onPress={onToggle}
          >
            <Text style={styles.link}>{i18n.t(open ? "dispatch.collapse" : "dispatch.change")}</Text>
          </Pressable>
        )}
      </View>
      {children ? <View style={{ paddingLeft: width + 10, gap: 2 }}>{children}</View> : null}
    </View>
  );
}

/** 未命中缓存时立刻弹框里的占位：沿用两行摘要卡片，数据回到后原地替换、不跳高。 */
function LoadingBody({ ask, styles }: { ask: DispatchAsk; styles: Styles }) {
  const i18n = useI18n();
  const note = i18n.t(ask.kind === "reassign" ? "dispatch.loading.reassign" : "dispatch.loading.table");
  const width = labelWidth(i18n.lang);
  const reason = byStepTable(ask.kind) ? reasonText(i18n, ask.hits) : null;
  const bar = (width: "58%" | "40%") => (
    <View style={{ flex: 1, height: 18, justifyContent: "center" }}>
      <View style={{ width, height: 12, borderRadius: 4, backgroundColor: styles.p.gray }} />
    </View>
  );
  return (
    <>
      <AskExtras ask={ask} styles={styles} />
      <Card styles={styles} divided accessible accessibilityRole="progressbar" accessibilityLabel={note}>
        <View style={styles.sheetRow}>
          <View style={[styles.row, { gap: 10 }]}>
            <Text style={[styles.small, { width }]}>{i18n.t("dispatch.row.model")}</Text>
            {bar("58%")}
          </View>
          <View style={{ paddingLeft: width + 10, gap: 2 }}>
            <Text style={styles.small}>{note}</Text>
            {reason ? <Text style={styles.small}>{reason}</Text> : null}
          </View>
        </View>
        <View style={styles.sheetRow}>
          <View style={[styles.row, { gap: 10 }]}>
            <Text style={[styles.small, { width }]}>{i18n.t("dispatch.row.mode")}</Text>
            {bar("40%")}
          </View>
        </View>
      </Card>
    </>
  );
}

/** 拉取模型表失败时在框内报错，可直接点右下角「重试」。 */
function ErrorBody({ ask, error, styles }: { ask: DispatchAsk; error: LoadError; styles: Styles }) {
  const i18n = useI18n();
  return (
    <>
      <AskExtras ask={ask} styles={styles} />
      <Card styles={styles} padded style={{ gap: 6 }}>
        <Text selectable style={[styles.warn, { fontSize: 13, lineHeight: 19 }]}>
          {i18n.t("dispatch.loadFailed", { error: loadErrorText(i18n, error) })}
        </Text>
        <Text style={styles.small}>{i18n.t("dispatch.loadFailedHint")}</Text>
      </Card>
    </>
  );
}

/** 一组单选的场景卡片（规划的三个场景、归类立项的两种澄清方式）：卡片写名字、可选小签和一句说明，选中的卡里可再接一块。 */
function SceneChoice<K extends string>({
  title,
  options,
  value,
  styles,
  onChange,
}: {
  title: string;
  options: readonly { key: K; name: string; badge?: string; desc: string; more?: ReactNode }[];
  value: K;
  styles: Styles;
  onChange(next: K): void;
}) {
  const onText = { color: styles.p.accentText };
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={title} style={{ gap: 7 }}>
      <Text style={[styles.small, { fontWeight: "600" }]}>{title}</Text>
      {options.map(({ key, name, badge, desc, more }) => {
        const on = key === value;
        return (
          <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            style={[styles.scene, on ? styles.sceneOn : null]}
            onPress={() => onChange(key)}
          >
            <View style={[styles.row, { gap: 8 }]}>
              <View style={[styles.radio, on ? { borderColor: styles.p.accent } : null]}>
                {on ? <View style={[styles.dot, { backgroundColor: styles.p.accent }]} /> : null}
              </View>
              <Text style={[styles.sceneName, on ? onText : null]}>{name}</Text>
              {badge ? <Text style={[styles.sceneBadge, on ? styles.sceneBadgeOn : null]}>{badge}</Text> : null}
            </View>
            <Text style={styles.sceneDesc}>{desc}</Text>
            {on ? more : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** 勾选框一行：方框、粗体名字、下面一行小字。嵌在场景卡片里时点它不连带点卡片。 */
function CheckOption({ label, hint, on, style, styles, onToggle }: {
  label: string;
  hint: string;
  on: boolean;
  style: StyleProp<ViewStyle>;
  styles: Styles;
  onToggle(): void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      style={style}
      onPress={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <View style={[styles.check, on ? styles.checkOn : null]}>
        {on ? <Icon name="Check" size={10} color={styles.p.accentForeground} /> : null}
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.name, { fontSize: 12.5, lineHeight: 17, fontWeight: "600" }]}>{label}</Text>
        <Text style={[styles.small, { fontSize: 11.5, lineHeight: 16 }]}>{hint}</Text>
      </View>
    </Pressable>
  );
}

/**
 * 规划框顶上：「会话名」跟着选的场景变；三张单选的场景卡片，选了自动推进、项目全自动部署时卡里展开「合并后自动部署」
 * （choice 是补上记下的值以后画的；onChange 只交框里点了的那一项，没点的照旧跟着记下的）。
 */
function PlanScenes({
  ask,
  choice,
  styles,
  onChange,
}: {
  ask: DispatchAsk;
  choice: ShownPlan;
  styles: Styles;
  onChange(patch: Partial<PlanChoice>): void;
}) {
  const i18n = useI18n();
  const autoDeploy = showsAutoDeploy(ask, choice) ? (
    <>
      <CheckOption
        label={i18n.t("dispatch.plan.autoDeploy")}
        hint={i18n.t("dispatch.plan.autoDeployHint")}
        on={choice.autoDeploy}
        style={styles.sceneOpt}
        styles={styles}
        onToggle={() => onChange({ autoDeploy: !choice.autoDeploy })}
      />
      {choice.autoDeploy ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={i18n.t("dispatch.plan.deployTiming")} style={styles.deployTimings}>
          {AUTO_DEPLOY_TIMINGS.map((timing) => {
            const on = choice.autoDeployTiming === timing;
            return (
              <Pressable
                key={timing}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={styles.deployTiming}
                onPress={(event) => {
                  event.stopPropagation();
                  onChange({ autoDeployTiming: timing });
                }}
              >
                <View style={[styles.radio, on ? { borderColor: styles.p.accent } : null]}>
                  {on ? <View style={[styles.dot, { backgroundColor: styles.p.accent }]} /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.name, on ? { color: styles.p.accentText } : null]}>{i18n.t(`dispatch.plan.timing.${timing}.name`)}</Text>
                  <Text style={styles.small}>{i18n.t(`dispatch.plan.timing.${timing}.desc`)}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </>
  ) : null;
  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.row, { flexWrap: "wrap", gap: 6 }]}>
        <Text style={styles.small}>{i18n.t("dispatch.plan.session")}</Text>
        <Text selectable style={styles.sessionTag}>{planTitle(ask, choice)}</Text>
      </View>
      <SceneChoice
        title={i18n.t("dispatch.plan.scenes")}
        options={PLAN_MODES.map((mode: PlanMode) => ({
          key: mode,
          name: i18n.t(`dispatch.plan.${mode}.name`),
          badge: i18n.t(`dispatch.plan.${mode}.badge`),
          desc: i18n.t(`dispatch.plan.${mode}.desc`),
          more: autoDeploy,
        }))}
        value={choice.mode}
        styles={styles}
        onChange={(mode) => onChange({ mode })}
      />
    </View>
  );
}

/**
 * 为什么一打开就在「选择模型」那一屏，那句话分轻重上色：兜底也填不出、要你选的危险色；照兜底填好了的警告色；
 * 模型照用、只是思考强度换了的灰色。
 */
function reasonStyle(c: Pick<Confirm, "reason">, styles: Styles) {
  const color = c.reason?.code === "fallback-failed" ? styles.p.dangerText : c.reason?.code === "fallback-filled" ? styles.p.warningText : styles.muted.color;
  return { color, fontSize: 13, lineHeight: 19 };
}

/** 确认框的正文：原因、拿不到看板工具的提醒、部署清单、一张卡片（模型、权限两行，权限列表展开时接在那一行下面）。 */
function ConfirmBody({
  c,
  table,
  saved,
  tools,
  styles,
  update,
}: {
  c: Confirm;
  table: Models;
  saved: ModeSettings;
  tools: DispatchTools | null;
  styles: Styles;
  update(next: (c: Confirm) => Confirm): void;
}) {
  const i18n = useI18n();
  const offered = table.offered;
  const view = modeOf(c, offered, saved);
  // 权限模式列表只占这么高，多的在里面滚
  const modesMax = modesHeight(useWindowDimensions().height);
  const warning = { color: styles.p.warningText, fontSize: 13, lineHeight: 19 };
  const source = sourceText(i18n, c, offered, table.cached);
  const hard = hardReason(i18n, c);
  return (
    <>
      {c.reason ? <Text style={reasonStyle(c, styles)}>{reasonOf(i18n, c, offered, table.cached)}</Text> : null}
      <DispatchToolchainWarn styles={styles} />
      {tools ? (
        <DispatchToolsWarn tools={tools} provider={c.pick ? providerLabel(offered, c.pick.provider, table.cached) : ""} styles={styles} />
      ) : null}
      <AskExtras ask={c.ask} styles={styles} />
      <Card styles={styles} divided>
        <SheetRow
          title={i18n.t("dispatch.row.model")}
          text={c.pick ? valueLabel(i18n, c.pick, offered, table.cached) : i18n.t("dispatch.notChosen")}
          edited={thisTimeOnly(c, view, modelEdited(c))}
          open={false}
          styles={styles}
          onToggle={() => update((x) => toggle(x, "model"))}
        >
          {source ? <Text style={styles.small}>{source}</Text> : null}
          {hard ? <Text style={styles.small}>{hard}</Text> : null}
        </SheetRow>
        {/* 权限那行和展开的模式列表连在一起，中间不隔线 */}
        <>
          <SheetRow
            title={i18n.t("dispatch.row.mode")}
            text={view.mode?.label ?? i18n.t(c.pick ? "dispatch.noModes" : "dispatch.pickModelFirst")}
            edited={thisTimeOnly(c, view, view.edited)}
            open={view.modes.length ? c.open === "mode" : null}
            styles={styles}
            onToggle={() => update((x) => toggle(x, "mode"))}
          >
            {view.mode?.description ? <Text style={styles.small}>{view.mode.description}</Text> : null}
            {c.pick && view.warning ? <Text style={warning}>{riskText(i18n, view.warning)}</Text> : null}
          </SheetRow>
          {c.open === "mode" && view.modes.length ? (
            <ScrollView
              style={{ maxHeight: modesMax }}
              contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 6 }}
              nestedScrollEnabled
            >
              {view.modes.map((m) => {
                const on = m.id === view.mode?.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    style={[styles.pick, on ? styles.pickOn : null, { gap: 2 }]}
                    onPress={() => update((x) => chooseMode(x, m.id))}
                  >
                    <Text style={on ? styles.pickOnText : styles.pickText}>{m.label}</Text>
                    {m.description ? <Text style={styles.small}>{m.description}</Text> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
        </>
      </Card>
      <ApplyBox c={c} table={table} settings={saved} styles={styles} update={update} />
    </>
  );
}

/**
 * 「补充要求」框：一直显示，空着就是没有补充要求；字多折行、框跟着长高（到顶在框里滚）。回车换行，⌘回车派出（onSend，
 * 模型还没取到时不派）。字截在 EXTRA_MAX，写满了下面提一句。
 */
function ExtraBox({ value, styles, onChange, onSend }: { value: string; styles: Styles; onChange(text: string): void; onSend(): void }) {
  const i18n = useI18n();
  const input = useRef<NativeTextInput>(null);
  const box = useBoxHeight(input, value, EXTRA_BOX);
  const [focused, setFocused] = useState(false);
  const label = i18n.t("dispatch.extra.placeholder");
  return (
    <View style={{ gap: 4 }}>
      <TextInput
        ref={input}
        multiline
        value={value}
        maxLength={EXTRA_MAX}
        onChangeText={onChange}
        onContentSizeChange={box.onContentSizeChange}
        onLayout={box.onLayout}
        onKeyPress={(event) => {
          if (!sendsOnKey(event.nativeEvent as { key: string; metaKey?: boolean; ctrlKey?: boolean })) return;
          event.preventDefault();
          onSend();
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={label}
        placeholderTextColor={styles.iconMuted}
        accessibilityLabel={label}
        style={[styles.inboxInput, { height: box.height }, focused ? styles.inboxInputOn : null]}
      />
      {value.length >= EXTRA_MAX ? <Text style={styles.small}>{i18n.t("dispatch.extra.full", { max: EXTRA_MAX })}</Text> : null}
    </View>
  );
}

/**
 * 「选择模型」那一屏：顶上「‹ 返回」和标题，为什么一打开就在这一屏（有的话），下面选模型器。桌面弹框按内容长高，
 * 照窗口高（windowHeight）减掉别的几行给选模型器定个高，原因那句折行照量出来的扣；手机抽屉里撑满（不给 windowHeight，外面包一层 flex: 1）。
 */
function PickerBody({
  c,
  offered,
  cached,
  styles,
  windowHeight,
  compact,
  update,
}: {
  c: Confirm;
  offered: Offered[];
  /** pg 缓存的显示名：原因里写的那一家用不了时照它出名字。 */
  cached: Cached | undefined;
  styles: Styles;
  windowHeight?: number;
  /** 窄屏、手机：选模型器排成手风琴，不分栏。 */
  compact: boolean;
  update(next: (c: Confirm) => Confirm): void;
}) {
  const i18n = useI18n();
  const [reasonHeight, setReasonHeight] = useState(0);
  const reserved = PICKER_CHROME + (c.reason ? (reasonHeight || PICKER_REASON_GUESS) + 16 : 0);
  return (
    <>
      <View style={[styles.row, { gap: 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n.t("dispatch.picker.backLabel")}
          hitSlop={8}
          style={[styles.row, { gap: 2, width: 64 }]}
          onPress={() => update(backToConfirm)}
        >
          <Icon name="ChevronLeft" size={16} color={styles.link.color} />
          <Text style={styles.link}>{i18n.t("dispatch.picker.back")}</Text>
        </Pressable>
        <Text accessibilityRole="header" style={[styles.nameStrong, { flex: 1, textAlign: "center" }]}>
          {i18n.t("dispatch.picker.title")}
        </Text>
        <View style={{ width: 64 }} />
      </View>
      {c.reason ? (
        <Text style={reasonStyle(c, styles)} onLayout={(e) => setReasonHeight(Math.round(e.nativeEvent.layout.height))}>
          {reasonOf(i18n, c, offered, cached)}
        </Text>
      ) : null}
      <ModelPicker
        offered={offered}
        value={{ provider: c.pick?.provider ?? null, model: c.pick?.model ?? null, effort: c.pick?.effort ?? null }}
        styles={styles}
        height={windowHeight === undefined ? undefined : pickerHeight(windowHeight, reserved)}
        compact={compact}
        onModel={(provider, model) => update((x) => chooseModel(x, offered, provider, model))}
        onEffort={(effort) => update((x) => chooseEffort(x, effort))}
      />
    </>
  );
}

/**
 * 起会话的控制器：自身不持 React state、不订阅 store，挂在主看板顶层也不会因开关弹框、选模型或单个按钮 busy 触发看板重渲染。
 * 弹框 UI 由兄弟节点 `<DispatchModals>` 单独订阅 `controller.store` 绘制。
 */
export function useDispatchController(
  navigation: PluginHostNavigationActions | undefined,
  compact: boolean,
) {
  const i18n = useI18n();
  const toast = useToast();
  const queries = useQueryClient();
  const send = useDispatchRpc();
  const getModels = useModelsRpc();
  const getStep = useStepRpc();
  const getReply = useReplyRpc();
  const getWatch = useDispatchWatchRpc();
  const store = useMemo(() => createDispatchStore(), []);
  useEffect(() => () => store.dispose(), [store]);

  const latest = useRef({ i18n, navigation, compact, toast, queries, send, getModels, getStep, getReply, getWatch });
  latest.current = { i18n, navigation, compact, toast, queries, send, getModels, getStep, getReply, getWatch };

  const openAgent = useCallback((agentId: string, reply = false) => {
    const { navigation: nav, toast: t, i18n: tr } = latest.current;
    if (!nav) {
      t.error(tr.t("dispatch.noNavigation"));
      return;
    }
    nav.openAgent({ agentId: reply ? replyTarget(liveNow(), agentId) : agentId });
  }, []);

  /** 派出去了：隔几秒问一次起没起来，刚起就出错的报出来（按钮不用等它，会话在跑时按钮本来就是「在跑」）。出错了回 failed。 */
  const follow = useCallback(async (agentId: string, title: string): Promise<"ok" | "failed"> => {
    const until = Date.now() + FOLLOW_MS;
    while (Date.now() < until) {
      await new Promise((resolve) => setTimeout(() => resolve(null), FOLLOW_GAP_MS));
      const { getWatch: watchRpc, toast: t, queries: q, i18n: tr } = latest.current;
      const out = await watchRpc({ agentId }).catch(() => null);
      if (!out || out.state === "watching") continue;
      if (out.state === "failed") {
        // 人可能已经走开了：多留一会儿
        const error = problemText(tr, out.error) ?? tr.t("dispatch.unknownReason");
        t.show(tr.t("dispatch.failedTitled", { title, error }), { variant: "error", durationMs: 20_000 });
        void q.invalidateQueries({ queryKey: BOARD_KEY });
        void q.invalidateQueries({ queryKey: STEP_KEY });
        return "failed";
      }
      return "ok";
    }
    return "ok";
  }, []);

  /** 后台拉模型表（重派并发拉步详情），回到后按 ticket 核对再填进确认框。 */
  const load = useCallback(
    async (ticket: number, ask: DispatchAsk, force = false) => {
      const { queries: q, getModels: fetchModels, getStep: fetchStep } = latest.current;
      const modelsStale = force ? 0 : MODELS_STALE_MS;
      const stepStale = force ? 0 : STEP_STALE_MS;
      const tablePromise = q.fetchQuery({
        queryKey: [...MODELS_KEY, ask.project],
        queryFn: () => fetchModels({ project: ask.project }),
        staleTime: modelsStale,
      });
      const stepPromise =
        ask.kind === "reassign" && ask.step
          ? q
              .fetchQuery({
                queryKey: [...STEP_KEY, ask.project, ask.step],
                queryFn: () => fetchStep({ project: ask.project, step: ask.step! }),
                staleTime: stepStale,
              })
              .catch(() => null)
          : Promise.resolve(null);
      try {
        const [table, step] = await Promise.all([tablePromise, stepPromise]);
        if (table.error || !table.choices.length) {
          store.failLoad(ticket, table.error ? { kind: "problem", problem: table.error } : { kind: "empty" });
          return;
        }
        const s = step?.data?.session;
        const last: ModelPick | null = s?.provider && s.model ? { provider: s.provider, model: s.model, effort: s.effort } : null;
        store.resolve(ticket, table, last);
      } catch (caught) {
        store.failLoad(ticket, { kind: "thrown", message: caught instanceof Error ? caught.message : String(caught) });
      }
    },
    [store],
  );

  const fire = useCallback(
    async (
      ask: DispatchAsk,
      chosen: {
        model: ModelPick;
        modeId?: string;
        extra?: string;
        plan?: PlanRequest | null;
        clarifyMode?: ClarifyMode;
        auto?: true;
      },
      offered: Offered[],
    ) => {
      const key = dispatchBusyKey(ask.reservation ?? sessionReservation(ask));
      if (!store.hold(key)) return;
      const { model, modeId } = chosen;
      const extra = chosen.extra?.trim() ? chosen.extra : "";
      try {
        const { send: dispatchRpc, toast: t, queries: q, i18n: tr } = latest.current;
        const out = await dispatchRpc({
          kind: ask.kind,
          project: ask.project,
          req: ask.req ?? null,
          step: ask.step ?? null,
          ...(ask.ideas?.length ? { ideas: [...ask.ideas] } : {}),
          ...(ask.candidate ? { candidate: ask.candidate } : {}),
          ...(ask.inbox ? { inbox: ask.inbox } : {}),
          ...(ask.draft ? { draft: ask.draft } : {}),
          ...(chosen.clarifyMode ? { clarifyMode: chosen.clarifyMode } : {}),
          ...(chosen.auto ? { auto: true as const } : {}),
          model,
          ...(modeId ? { modeId } : {}),
          ...(extra ? { extra } : {}),
          ...(chosen.plan ?? {}),
        });
        if (!out.ok) {
          t.error(tr.t("dispatch.failed", { error: problemText(tr, out.error) ?? tr.t("dispatch.unknownReason") }));
          // 多半是别处已经派了、或者这件事变了：重取，按钮换成眼下的样子（会话占着的由实时快照换）
          void q.invalidateQueries({ queryKey: BOARD_KEY });
          return;
        }
        // 派出去了：补充要求清掉（刚起就出错的，follow 报完放回去，再点还在）
        store.dropExtra(ask);
        ask.onDispatched?.();
        // 等实时快照里出现这个会话再放开按钮（最多 5 秒）：放早了按钮会亮一下又变成「在跑」
        if (out.agentId) await waitForAgent(out.agentId);
        void q.invalidateQueries({ queryKey: BOARD_KEY });
        void q.invalidateQueries({ queryKey: STEP_KEY });
        if (out.mismatch?.length) store.openResult({ title: out.title ?? ask.where, agentId: out.agentId, mismatch: out.mismatch });
        else {
          const effort = model.effort ? effortName(findOffered(offered, model), model.effort) : undefined;
          const title = out.title ?? ask.where;
          t.show(tr.t("dispatch.dispatched", { title, model: modelText(model, pickName(offered, model), effort) }), { variant: "success" });
          // 讨论是当面聊的：读回对得上就直接跳进去（对不上的留着提示框，框里有「前往会话」）
          if (out.agentId && (ask.autoOpen ?? ask.kind === "discuss")) openAgent(out.agentId);
        }
        if (out.agentId)
          void follow(out.agentId, out.title ?? ask.where).then((state) => (state === "failed" ? store.restoreExtra(ask, extra) : null));
      } catch (caught) {
        const { toast: t, i18n: tr } = latest.current;
        t.error(tr.t("dispatch.failed", { error: caught instanceof Error ? caught.message : String(caught) }));
      } finally {
        store.release(key);
      }
    },
    [store, follow, openAgent],
  );

  /**
   * 点了起会话的按钮：同步开框（自动推进接管部署时先提醒、有停着会话先问；命中缓存立刻 ready；无缓存先画骨架并在后台拉）。
   * again：问过停着的会话、点了再派一个；forceDeploy：提醒框里点了「直接部署」（还照常查占着的、停着的部署会话）。
   */
  const dispatch = useCallback(
    (ask: DispatchAsk, { again = false, forceDeploy = false }: { again?: boolean; forceDeploy?: boolean } = {}) => {
      const reservation = ask.reservation ?? sessionReservation(ask);
      if (store.isBusy(dispatchBusyKey(reservation))) return;
      const { queries: q, compact: isCompact, toast: t, i18n: tr } = latest.current;
      const snapshot = liveNow();
      const { holder, idle } = heldBy(snapshot, reservation);
      // 这件事已经在讨论（含停着的）：不再派第二个，直接回到那个会话（弹窗底栏的「讨论」走这里，草稿留在看板上）
      const talking = ask.kind === "discuss" ? (holder ?? idle) : null;
      if (talking && !planningBlocker(snapshot, reservation)) {
        openAgent(talking.agentId, true);
        return;
      }
      const blocked = planningBlocker(snapshot, reservation) ?? (holder
        ? problem(isPlanKind(ask.kind) ? "planning-session-running" : "session-running", { title: holder.title ?? holder.agentId })
        : null);
      if (blocked) {
        t.error(problemText(tr, blocked) ?? tr.t("dispatch.unknownReason"));
        return;
      }
      const advance = ask.kind === "deploy" && !forceDeploy ? advanceAutoDeploy(snapshot, ask.project) : null;
      if (advance) {
        store.openAdvanceDeploy(ask, advance);
        return;
      }
      if (idle && !again) {
        store.openAsking({ ...ask, idle: { title: idle.title ?? idle.agentId, agentId: idle.agentId } });
        return;
      }
      const scrollable = bodyScrollable(Platform.OS, isCompact);
      const modelsKey = [...MODELS_KEY, ask.project];
      const cachedTable = q.getQueryData(modelsKey) as Models | undefined;
      const modelsState = q.getQueryState(modelsKey);
      const usableTable = cacheUsable(cachedTable) ? cachedTable : null;
      const stepMissing = usableTable !== null && missingStep(ask, usableTable);
      const modelsFresh =
        usableTable !== null &&
        !modelsState?.isInvalidated &&
        Date.now() - (modelsState?.dataUpdatedAt ?? 0) < MODELS_STALE_MS &&
        !stepMissing;

      const needsStep = ask.kind === "reassign" && Boolean(ask.step);
      let cachedStep: StepResult | undefined;
      let hasStep = !needsStep;
      let stepFresh = !needsStep;
      if (needsStep && ask.step) {
        const stepKey = [...STEP_KEY, ask.project, ask.step];
        cachedStep = q.getQueryData(stepKey) as StepResult | undefined;
        const stepState = q.getQueryState(stepKey);
        hasStep = cachedStep !== undefined && !cachedStep.error;
        stepFresh =
          hasStep &&
          !stepState?.isInvalidated &&
          Date.now() - (stepState?.dataUpdatedAt ?? 0) < STEP_STALE_MS;
      }

      if (usableTable && !stepMissing && hasStep) {
        const s = cachedStep?.data?.session;
        const last: ModelPick | null = s?.provider && s.model ? { provider: s.provider, model: s.model, effort: s.effort } : null;
        const c = openConfirm(ask, usableTable, { last, scrollable });
        const stale = !modelsFresh || !stepFresh;
        const ticket = store.openReady(ask, c, usableTable, stale);
        if (stale) void load(ticket, ask, false);
        return;
      }

      const ticket = store.openLoading(ask, scrollable);
      // 缓存缺这一步、或上一次取模型失败留在缓存里时强制重取，不吃旧缓存
      const force = stepMissing || Boolean(cachedTable && !usableTable) || Boolean(needsStep && cachedStep && !hasStep);
      void load(ticket, ask, force);
    },
    [store, load, openAgent],
  );

  /** 框内点「重试」：切回骨架并强制重取。 */
  const retry = useCallback(() => {
    const next = store.retryConfirm();
    if (next) void load(next.ticket, next.ask, true);
  }, [store, load]);

  /** 悬停/聚焦/按下的意图预热：提前拉该项目模型表（重派一并预热步详情）。 */
  const prefetch = useCallback((project: string, kind: DispatchKind, step?: string | null) => {
    const { queries: q, getModels: fetchModels, getStep: fetchStep } = latest.current;
    void q.prefetchQuery({
      queryKey: [...MODELS_KEY, project],
      queryFn: () => fetchModels({ project }),
      staleTime: MODELS_STALE_MS,
    });
    if (kind === "reassign" && step) {
      void q.prefetchQuery({
        queryKey: [...STEP_KEY, project, step],
        queryFn: () => fetchStep({ project, step }),
        staleTime: STEP_STALE_MS,
      });
    }
  }, []);

  const reply = useCallback(
    async (action: Action) => {
      const { getReply: replyRpc, toast: t, i18n: tr } = latest.current;
      const name = action.session || null;
      const cantOpen = (error: string) =>
        name ? tr.t("dispatch.reply.failedNamed", { name, error }) : tr.t("dispatch.reply.failed", { error });
      if (!action.session_id) {
        t.error(name ? tr.t("dispatch.reply.noIdNamed", { name }) : tr.t("dispatch.reply.noId"));
        return;
      }
      const live = liveNow();
      const main = action.session_parent_id ?? action.session_id;
      if (live.agents.has(main) || action.session_parent_id) {
        openAgent(main, true);
        return;
      }
      try {
        const out = await replyRpc({ sessionId: action.session_id });
        if (out.agentId) openAgent(out.agentId, true);
        else t.error(cantOpen(problemText(tr, out.error) ?? tr.t("dispatch.unknownReason")));
      } catch (caught) {
        t.error(cantOpen(caught instanceof Error ? caught.message : String(caught)));
      }
    },
    [openAgent],
  );

  return useMemo(
    () => ({ store, dispatch, prefetch, retry, fire, reply, openAgent, compact }),
    [store, dispatch, prefetch, retry, fire, reply, openAgent, compact],
  );
}

type UseDispatchController = typeof useDispatchController;
export type DispatchController = ReturnType<UseDispatchController>;

/** 起会话相关的三个弹框：单独订阅 store，开关、加载和框内操作都不触发主看板重渲染。 */
export function DispatchModals({ controller, styles }: { controller: DispatchController; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const { store } = controller;
  const snap = useSyncExternalStore(store.subscribeModal, store.modalSnapshot, store.modalSnapshot);
  // 设置里存的权限（各家默认、模型表每格的覆写）：还没读到时当都没设（照 Auto 写），派的时候服务端再读一次
  const modeSettings = useSettings(DISPATCH_MODES);
  const savedModes = modeSettings.status === "ready" ? modeSettings.values : NO_MODES;
  const applyToConfig = useApplyToConfig(modeSettings);
  // 归类立项上次选的澄清方式：还没读到时当没选过（所有需求一个会话）
  const clarifySettings = useSettings(GROUP_CLARIFY);
  const savedClarify = clarifySettings.status === "ready" ? clarifySettings.values.mode : null;
  // 主机记住各项目的自动部署开关与时机
  const deploySettings = useSettings(PLAN_AUTO_DEPLOY);
  const savedDeploy = deploySettings.status === "ready" ? deploySettings.values.projects : null;
  const windowHeight = useWindowDimensions().height;
  const shownAsking = useLast(snap.asking);
  const shownAdvance = useLast(snap.advanceDeploy);
  const shownResult = useLast(snap.result);

  const confirm = snap.confirm;
  const ready = confirm?.phase.status === "ready" ? confirm.phase : null;
  const c = ready?.c;
  const scrollable = confirm?.scrollable ?? bodyScrollable(Platform.OS, controller.compact);
  const picking = c?.open === "model";
  const chosen = ready ? request(ready.c, ready.table.offered, savedModes) : null;
  const clarify = confirm ? clarifyChoice(confirm.ask, confirm.clarify, savedClarify) : null;
  const plan = confirm?.plan ? planShown(confirm.plan, savedDeploy?.[confirm.ask.project]) : null;
  // 宿主没给这次派发要的看板工具：提醒；缺了就不能按规程跑的（自动推进、自动整理、归类立项）不让派。框里改场景、勾自动、换家即时跟着变
  const tools = useDispatchTools(confirm?.ask.kind ?? null, plan?.mode, confirm?.auto === true, c?.pick?.provider);
  const toolsBlocked = tools?.need.blocks === true;
  // 宿主不推配置变化时，每次打开确认框读一次
  useEffect(() => {
    if (snap.confirmOpen) refreshHostTools();
  }, [snap.confirmOpen]);

  const update = (next: (cur: Confirm) => Confirm) => store.updateConfirm(next);
  const close = () => store.closeConfirm();
  const saving = ready?.saving === true;
  const go = async () => {
    if (!confirm || !ready || !chosen || !snap.confirmOpen || saving || toolsBlocked) return;
    // 勾了「同时应用到配置」：先写模型表那一格和权限设置，没成留在框里（报错在 useApplyToConfig），成了才关框派出
    const write = applyPlan(ready.c, ready.table.offered, savedModes);
    if (write) {
      const ticket = confirm.ticket;
      store.setSaving(true);
      const ok = await applyToConfig(write);
      if (!store.stillOpen(ticket)) return;
      store.setSaving(false);
      if (!ok) return;
    }
    store.closeConfirm();
    const sent = autoRequest(ready.c.ask, confirm.auto, clarify);
    // 这次选的澄清方式记成下次的默认（各设备一样）；没记上不拦派发，下次照旧默认。勾了自动时那组收着，不记
    if (sent.clarifyMode && clarifySettings.status === "ready" && sent.clarifyMode !== savedClarify)
      void clarifySettings.save({ mode: sent.clarifyMode }, clarifySettings.revision);
    // 派自动推进时也记下这个项目的自动部署选择
    const projects = savedDeploy && rememberAutoDeploy(ready.c.ask, plan, savedDeploy);
    if (projects && deploySettings.status === "ready") void deploySettings.save({ projects }, deploySettings.revision);
    void controller.fire(
      ready.c.ask,
      { ...chosen, extra: confirm.extra, plan: planRequest(ready.c.ask, plan), ...sent },
      ready.table.offered,
    );
  };

  const footStyle = [
    { flexDirection: "row" as const, justifyContent: "flex-end" as const, alignItems: "center" as const, gap: 8 },
    scrollable
      ? { paddingTop: 4 }
      : { paddingHorizontal: 24, paddingVertical: 12, borderTopWidth: 1, borderTopColor: styles.rule.backgroundColor },
  ];

  const footer = picking ? (
    // 「选择模型」那一屏：左边写选着的（改过的标「仅本次」），右边「完成」回确认页
    <View style={footStyle}>
      <View style={[styles.row, { flex: 1, flexWrap: "wrap", gap: 6 }]}>
        <Text numberOfLines={2} style={[styles.name, { fontSize: 13 }]}>
          {c?.pick && ready ? valueLabel(i18n, c.pick, ready.table.offered, ready.table.cached) : i18n.t("dispatch.notChosen")}
        </Text>
        {c && ready && thisTimeOnly(c, modeOf(c, ready.table.offered, savedModes), modelEdited(c)) ? (
          <Tag text={i18n.t("dispatch.thisTimeOnly")} color={styles.p.accentText} />
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        style={[styles.button, styles.buttonPrimary, !c?.pick ? { opacity: 0.5 } : null]}
        disabled={!c?.pick}
        onPress={() => update(backToConfirm)}
      >
        <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("dispatch.picker.done")}</Text>
      </Pressable>
    </View>
  ) : (
    <View style={footStyle}>
      <Pressable
        accessibilityRole="link"
        style={{ marginRight: "auto", paddingVertical: 6 }}
        onPress={() => {
          if (!confirm) return;
          close();
          // 跳到这次派活对应的那一格所在的分栏
          const cell = confirm.phase.status === "ready" ? confirm.phase.c.cell : null;
          if (!openModelTable(confirm.ask.project, cell)) toast.error(i18n.t("dispatch.noSettings"));
        }}
      >
        <Text style={styles.link}>{i18n.t("dispatch.toModelTable")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" style={styles.ghost} onPress={close}>
        <Text style={styles.ghostText}>{i18n.t("dispatch.cancel")}</Text>
      </Pressable>
      {confirm?.phase.status === "error" ? (
        <Pressable
          accessibilityRole="button"
          style={[styles.button, styles.buttonPrimary]}
          onPress={controller.retry}
        >
          <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("common.load.retry")}</Text>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          style={[
            styles.button,
            styles.buttonPrimary,
            !chosen || saving || toolsBlocked ? { opacity: 0.5 } : null,
          ]}
          disabled={!chosen || saving || toolsBlocked}
          onPress={() => void go()}
        >
          <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{confirm?.ask.label}</Text>
        </Pressable>
      )}
    </View>
  );

  let body: ReactNode = null;
  if (confirm) {
    if (confirm.phase.status === "loading") {
      body = <LoadingBody ask={confirm.ask} styles={styles} />;
    } else if (confirm.phase.status === "error") {
      body = <ErrorBody ask={confirm.ask} error={confirm.phase.error} styles={styles} />;
    } else if (picking) {
      body = (
        <PickerBody
          c={confirm.phase.c}
          offered={confirm.phase.table.offered}
          cached={confirm.phase.table.cached}
          styles={styles}
          windowHeight={scrollable ? windowHeight : undefined}
          compact={controller.compact}
          update={update}
        />
      );
    } else {
      body = <ConfirmBody c={confirm.phase.c} table={confirm.phase.table} saved={savedModes} tools={tools} styles={styles} update={update} />;
    }
    // 场景卡片在正文前、补充要求框跟在正文后面，位置都不变：模型取回来正文从骨架换成卡片时框不重建，选的场景、写到一半的字和焦点都在
    if (!picking)
      body = (
        <>
          {plan ? <PlanScenes ask={confirm.ask} choice={plan} styles={styles} onChange={(patch) => store.setPlan(patch)} /> : null}
          {autoAllowed(confirm.ask.kind) ? (
            <CheckOption
              label={i18n.t(confirm.ask.kind === "clarify" ? "dispatch.auto.clarify" : "dispatch.auto.promote")}
              hint={i18n.t("dispatch.auto.hint")}
              on={confirm.auto}
              style={styles.autoOpt}
              styles={styles}
              onToggle={() => store.setAuto(!confirm.auto)}
            />
          ) : null}
          {clarify && !confirm.auto ? (
            <SceneChoice
              title={i18n.t("dispatch.clarify.title")}
              options={CLARIFY_MODES.map((mode) => ({
                key: mode,
                name: i18n.t(`dispatch.clarify.${mode}.name`),
                desc: i18n.t(`dispatch.clarify.${mode}.desc`),
              }))}
              value={clarify}
              styles={styles}
              onChange={(mode) => store.setClarify(mode)}
            />
          ) : null}
          {body}
          <ExtraBox value={confirm.extra} styles={styles} onChange={(text) => store.setExtra(text)} onSend={() => void go()} />
        </>
      );
  }

  return (
    <>
      <Modal
        title={confirm ? i18n.t("dispatch.title", { action: confirm.ask.label, where: confirm.ask.where }) : ""}
        open={snap.confirmOpen}
        onOpenChange={(next) => (next ? null : close())}
      >
        {/* 桌面交给宿主滚、按内容长高，按钮行跟在正文后面；手机宿主给的是固定高的抽屉，正文自己滚、按钮钉在最底下。
            始终是同一个 Modal.Content，scrollable 按平台定、开着不变。「选择模型」那一屏在手机上不套滚动：选模型器撑满、自己滚 */}
        <Modal.Content scrollable={scrollable} contentContainerStyle={scrollable ? undefined : { padding: 0, gap: 0 }}>
          {scrollable ? (
            body
          ) : picking ? (
            <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 12, gap: 12 }}>{body}</View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24, gap: 16 }}>
              {body}
            </ScrollView>
          )}
          {footer}
        </Modal.Content>
      </Modal>
      <Modal
        title={shownAsking ? i18n.t("dispatch.title", { action: shownAsking.label, where: shownAsking.where }) : ""}
        open={snap.asking !== null}
        onOpenChange={(next) => (next ? null : store.closeAsking())}
      >
        <Modal.Content>
          <Text selectable style={styles.text}>
            {i18n.t("dispatch.idle.text", { title: shownAsking?.idle?.title ?? "" })}
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              style={styles.ghost}
              onPress={() => {
                const ask = snap.asking;
                store.closeAsking();
                // 走到问停着的会话，自动推进的提醒已经过了
                if (ask) controller.dispatch(ask, { again: true, forceDeploy: true });
              }}
            >
              <Text style={styles.ghostText}>{i18n.t("dispatch.idle.another")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[styles.button, styles.buttonWarn]}
              onPress={() => {
                const id = snap.asking?.idle?.agentId;
                store.closeAsking();
                if (id) controller.openAgent(id);
              }}
            >
              <Text style={[styles.buttonText, styles.buttonWarnText]}>{i18n.t("dispatch.idle.open")}</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
      <Modal
        title={shownAdvance ? i18n.t("dispatch.title", { action: shownAdvance.ask.label, where: shownAdvance.ask.where }) : ""}
        open={snap.advanceDeploy !== null}
        onOpenChange={(next) => (next ? null : store.closeAdvanceDeploy())}
      >
        <Modal.Content>
          <Text selectable style={styles.text}>
            {shownAdvance
              ? i18n.t(`dispatch.advanceDeploy.${shownAdvance.advance.timing}`, { title: shownAdvance.advance.title ?? shownAdvance.advance.agentId })
              : ""}
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              style={styles.ghost}
              onPress={() => {
                const ask = snap.advanceDeploy?.ask;
                store.closeAdvanceDeploy();
                if (ask) controller.dispatch(ask, { forceDeploy: true });
              }}
            >
              <Text style={styles.ghostText}>{i18n.t("dispatch.advanceDeploy.now")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[styles.button, styles.buttonPrimary]}
              onPress={() => {
                const id = snap.advanceDeploy?.advance.agentId;
                store.closeAdvanceDeploy();
                if (id) controller.openAgent(id);
              }}
            >
              <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("dispatch.advanceDeploy.open")}</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
      <Modal
        title={i18n.t("dispatch.mismatch.title")}
        open={snap.result !== null}
        onOpenChange={(next) => (next ? null : store.closeResult())}
      >
        <Modal.Content>
          <Text selectable style={styles.text}>
            {i18n.t("dispatch.mismatch.text", { title: shownResult?.title ?? "" })}
          </Text>
          {(shownResult?.mismatch ?? []).map((p, i) => (
            <Text key={`${p.code}-${i}`} selectable style={styles.text}>
              {problemText(i18n, p)}
            </Text>
          ))}
          <Text style={styles.muted}>{i18n.t("dispatch.mismatch.hint")}</Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => store.closeResult()}>
              <Text style={styles.ghostText}>{i18n.t("dispatch.mismatch.ok")}</Text>
            </Pressable>
            {shownResult?.agentId ? (
              <Pressable
                accessibilityRole="button"
                style={[styles.button, styles.buttonWarn]}
                onPress={() => {
                  const id = snap.result?.agentId;
                  store.closeResult();
                  if (id) controller.openAgent(id);
                }}
              >
                <Text style={[styles.buttonText, styles.buttonWarnText]}>{i18n.t("dispatch.mismatch.open")}</Text>
              </Pressable>
            ) : null}
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}

/** 侧栏和命令面板的「想法」面板派会话交给的那个宿主（client/ideas-store.ts createDispatchBridge）。 */
export const dispatchBridge = createDispatchBridge<DispatchController>();

let bridgeHosts = 0;

/**
 * 全局派发宿主：侧栏「项目」行、看板各页和会话页各挂一个，只有一个画派会话的三个弹框、接派发（dispatchBridge.owner，派之前挑看得见的），
 * 不管侧栏开没开、在不在看板页都只有一份。「想法」面板（client/sidebar-ideas.tsx）拿不到看板的控制器，派会话交给它。
 * 没有宿主给的导航（侧栏行）时，闲置会话提示、读回对不上提示里的「打开会话」走 client/jump.tsx openSession（冷启动也能经跳转屏接力），
 * 接力不成开上回派的那个项目的页。
 */
export function SidebarDispatchHost({
  theme,
  compact,
  navigation,
}: {
  theme: PluginTheme;
  compact: boolean;
  navigation?: PluginHostNavigationActions;
}) {
  const styles = useMemo(() => makeStyles(theme, compact), [theme, compact]);
  const id = useMemo(() => `dispatch-host-${++bridgeHosts}`, []);
  const project = useRef("");
  const jump = useMemo(
    (): PluginHostNavigationActions => ({
      openAgent: ({ agentId }) => openSession(agentId, project.current),
      openWorkspace: () => undefined,
    }),
    [],
  );
  const controller = useDispatchController(navigation ?? jump, compact);
  const run = useMemo(
    (): DispatchController => ({
      ...controller,
      dispatch: (ask, options) => {
        project.current = ask.project;
        controller.dispatch(ask, options);
      },
    }),
    [controller],
  );
  const { marker, visible } = useOnScreen();
  useEffect(() => dispatchBridge.host(id, run, visible), [id, run, visible]);
  const owner = useSyncExternalStore(dispatchBridge.subscribe, dispatchBridge.owner, dispatchBridge.owner);
  return (
    <>
      {marker}
      {owner === id ? <DispatchModals controller={controller} styles={styles} /> : null}
    </>
  );
}
