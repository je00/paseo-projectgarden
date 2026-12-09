// 测试健康的界面：
// - 设置 → 插件 → Project Garden →「测试健康」：一个项目一个总开关，每项指标一行（离界限多远的条、三档「关闭、提醒、拦截」），
//   预算数能改；还没配的项目一个「配置」按钮，起会话照技能配好、停在「提醒」。改成拦截只有这里人点和命令行两条路。
//   不支持的指标灰字写「不支持」和一行原因；切档后等后台按新设置评估时，各行沿用上一份的状态和数（shared/health.ts steady）。
// - 主干缺实测的仓库：设置页和「项目数据」的测试健康行各一个「补测」（MeasureButton），后台补跑，原地显示补测中和失败原因；
// - 「项目数据」的对账提醒里，一个仓库都没配过的项目提示一次（记在设备级设置里，不点不再提示），带「配置」按钮；
// - 代码健康里提醒红了的指标后面带 pg 自动登记的候选步，点了去那一步；
// 读写只走 pg（shared/health.ts），这里不判定。
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import { sessionReservation } from "../shared/board";
import {
  budgetKey,
  budgetOf,
  type CandidateStep,
  type HealthChange,
  type HealthGroupSetting,
  type HealthMetric,
  type Level,
  LEVELS,
  parseSeconds,
  showHint,
  type Steady,
  steady,
  steadyKey,
  type TestGroup,
  testGroups,
  type Tone,
  toneOf,
} from "../shared/health";
import { useProjectSort } from "./adopt";
import { useBoard, useHealthMeasure, useHealthSet, useHealthShow, useMeasureState } from "./data";
import { useHeld } from "./livefeed";
import { type DispatchController, DispatchModals, useDispatchController } from "./dispatch";
import { useLayout } from "./memory";
import { openSettingsTab } from "./models";
import { ActionButton, actionLabel, projectName, useBoardContext } from "./parts";
import { problemText } from "./problem";
import { QuotaSettings } from "./quota";
import { stepHome } from "./sections";
import { type I18n, useI18n } from "./i18n";
import { list, quote } from "./i18n/format";
import { makeStyles, type Styles } from "./style";
import { levelLabel } from "./texts";
import { Tag } from "./tag";
import { busyActionLabel, CANDIDATE_STEPS } from "./words";

export const HEALTH_SETTINGS = "health";

/** 「配置」按钮：起会话配测试健康（走跟别的按钮同一个确认框；字照 common.action.health）。 */
const CONFIGURE = { id: "health" } as const;
/** 确认框头「配置：商城的测试健康」：光写「配置」看不出配什么。 */
const configWhere = (i18n: Pick<I18n, "t">, name: string) => i18n.t("health.where", { name });

// 从「项目数据」打开这一页时先记下看哪个项目，这一页挂上时取走（跟计划同步一个办法）
let pendingProject: string | null = null;

export function openHealthSettings(project: string | null): void {
  pendingProject = project;
  openSettingsTab(HEALTH_SETTINGS);
}

// ---------- 设置页 ----------

export function HealthSettings({ theme, layout, navigation }: PluginSurfaceProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const controller = useDispatchController(navigation, layout.compact);
  const board = useBoard();
  // 下拉照项目列表的先后（手拖的），没选过的选第一个
  const projects = useProjectSort()(board.data?.data?.projects.filter((p) => !p.error) ?? [], (p) => p.id);
  const [picked, setPicked] = useState(() => {
    const wanted = pendingProject;
    pendingProject = null;
    return wanted;
  });
  const project = projects.find((p) => p.id === picked) ?? projects[0] ?? null;
  const [every, setEvery] = useState(60_000);
  const shown = useHealthShow(project?.id ?? null, every);
  // 切档不闪：在等新评估的组沿用上一份的状态和数，置忙、2 秒重取；等满 60 秒照实显示后 pg 还说 pending，10 秒重取
  const memo = useRef<Steady>({ last: {}, wait: {} });
  const raw = shown.data?.data ?? null;
  const view = useMemo(() => {
    if (!raw) return null;
    const out = steady(raw, memo.current, shown.dataUpdatedAt);
    memo.current = out.memo;
    return out;
  }, [raw, shown.dataUpdatedAt]);
  const waiting = view?.waiting ?? [];
  const pending = raw?.repos.some((r) => r.groups.some((g) => g.pending)) ?? false;
  useEffect(() => setEvery(waiting.length ? 2_000 : pending ? 10_000 : 60_000), [waiting.length, pending]);
  const data = view?.show ?? null;
  const groups = data ? testGroups(data) : [];
  const error = shown.data?.error ? problemText(i18n, shown.data.error) : shown.error ? shown.error.message : null;
  const showRepo = new Set(groups.map((g) => g.repo)).size > 1;
  return (
    <View style={{ gap: 20 }}>
      <QuotaSettings styles={styles} />
      {!projects.length ? (
        <Text style={styles.muted}>{board.isPending ? i18n.t("common.load.loading") : i18n.t("health.noProjects")}</Text>
      ) : (
        <SettingsCard>
          <SettingsSelect
            label={i18n.t("common.noun.project")}
            value={project?.id ?? ""}
            options={projects.map((p) => ({ label: p.name, value: p.id }))}
            onValueChange={setPicked}
          />
        </SettingsCard>
      )}
      {project && shown.isPending ? <Text style={styles.muted}>{i18n.t("health.reading")}</Text> : null}
      {error ? (
        <Text selectable style={styles.warn}>
          {i18n.t("health.readFailed", { error })}
        </Text>
      ) : null}
      {project && data && !groups.length ? (
        <Unset project={project.id} name={project.name} styles={styles} onConfigure={controller.dispatch} />
      ) : null}
      {project
        ? groups.map((t) => (
            <GroupSection
              key={`${t.repo}/${t.group.name}`}
              project={project.id}
              test={t}
              showRepo={showRepo}
              waiting={waiting.includes(steadyKey(data?.project ?? null, t.repo, t.group.name))}
              styles={styles}
            />
          ))
        : null}
      <DispatchModals controller={controller} styles={styles} />
    </View>
  );
}

/** 还没配：一行「配置」，同一件事有会话在做时换成「进行中」，点了去看它。 */
function Unset({
  project,
  name,
  styles,
  onConfigure,
}: {
  project: string;
  name: string;
  styles: Styles;
  onConfigure: DispatchController["dispatch"];
}) {
  const i18n = useI18n();
  // 配测试健康的会话：实时快照里在跑、等回话的占着，停着的再点先问（client/live.ts heldBy）
  const { holder } = useHeld(sessionReservation({ kind: "health", project }));
  return (
    <SettingsSection title={i18n.t("nav.settings.health")}>
      <SettingsCard>
        <SettingsAction
          label={i18n.t("health.unset.label")}
          hint={i18n.t("health.unset.hint", { level: quote(i18n, levelLabel(i18n, "warn")) })}
          actionLabel={holder ? busyActionLabel(i18n, null) : actionLabel(i18n, CONFIGURE.id)}
          disabled={Boolean(holder)}
          onPress={() =>
            onConfigure({
              kind: "health",
              label: actionLabel(i18n, CONFIGURE.id),
              project,
              where: configWhere(i18n, name),
            })
          }
        />
      </SettingsCard>
      {holder ? (
        <Text style={styles.small}>{i18n.t("health.unset.holder", { title: quote(i18n, holder.title ?? holder.agentId) })}</Text>
      ) : null}
    </SettingsSection>
  );
}

/**
 * 一个仓库的测试健康：总开关、各项指标、预算。改哪样当场交给 pg，被拒的原话写在下面。
 * waiting：刚改过、后台还没按新设置评估完，整组不让改。
 */
function GroupSection({
  project,
  test,
  showRepo,
  waiting,
  styles,
}: {
  project: string;
  test: TestGroup;
  showRepo: boolean;
  waiting: boolean;
  styles: Styles;
}) {
  const i18n = useI18n();
  const toast = useToast();
  const set = useHealthSet();
  const { repo, group } = test;
  const [changing, setBusy] = useState(null as string | null);
  const busy = changing ?? (waiting ? "waiting" : null);
  const [error, setError] = useState(null as { at: string; text: string } | null);
  const change = (at: string, what: HealthChange, done: string) => {
    setBusy(at);
    setError(null);
    set.mutate(
      { project, repo, group: group.name, change: what },
      {
        onSuccess: (out) =>
          out.ok
            ? toast.show(done, { variant: "success" })
            : setError({ at, text: problemText(i18n, out.error) ?? i18n.t("health.unknownError") }),
        onError: (caught) => setError({ at, text: caught.message }),
        onSettled: () => setBusy(null),
      },
    );
  };
  const metrics = group.metrics;
  return (
    <SettingsSection title={showRepo ? `${i18n.t("nav.settings.health")} · ${repo}` : i18n.t("nav.settings.health")}>
      <SettingsCard>
        <SettingsSwitch
          label={i18n.t("health.enabled.label")}
          hint={group.enabled ? undefined : i18n.t("health.enabled.offHint")}
          value={group.enabled}
          disabled={busy !== null}
          error={error?.at === "enabled" ? error.text : null}
          onValueChange={(on) => change("enabled", { what: "enabled", on }, on ? i18n.t("health.enabled.turnedOn") : i18n.t("health.enabled.turnedOff"))}
        />
      </SettingsCard>
      <SettingsCard>
        {group.enabled && group.missing.length ? <MeasureRow project={project} repo={repo} missing={group.missing} styles={styles} /> : null}
        {metrics.map((m) => {
          const at = `level:${m.id}:${m.suite ?? ""}`;
          return (
            <MetricRow
              key={at}
              metric={m}
              enabled={group.enabled}
              busy={busy !== null}
              error={error?.at === at ? error.text : null}
              styles={styles}
              onLevel={(level) => change(at, { what: "level", metric: m.id, level }, i18n.t("health.levelSet", { metric: m.title, level: levelLabel(i18n, level) }))}
            />
          );
        })}
      </SettingsCard>
      <Budgets group={group} busy={busy !== null} error={error?.at.startsWith("budget:") ? error : null} onSave={change} />
    </SettingsSection>
  );
}

/** 一项指标：状态点、名字（按套分的带套名）、数法不稳的标「不稳」；右边三档；下面一根离界限多远的条，不支持的换成一行原因。 */
function MetricRow({
  metric,
  enabled,
  busy,
  error,
  styles,
  onLevel,
}: {
  metric: HealthMetric;
  enabled: boolean;
  busy: boolean;
  error: string | null;
  styles: Styles;
  onLevel(level: Level): void;
}) {
  const i18n = useI18n();
  const live = enabled && metric.level !== "off";
  const unsupported = live && metric.status === "unsupported";
  const tone = live ? toneOf(metric.used) : "none";
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, rowGap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexGrow: 1, flexShrink: 1, minWidth: 150 }}>
          <StatusDot status={live ? metric.status : "off"} styles={styles} />
          <Text numberOfLines={1} style={[styles.name, live && !unsupported ? null : { color: styles.muted.color }]}>
            {metric.title}
          </Text>
          {metric.suite ? <Text style={styles.num}>{metric.suite}</Text> : null}
          {unsupported ? <Text style={styles.small}>{i18n.t("health.status.unsupported")}</Text> : null}
          {metric.stable === false ? <Tag text={i18n.t("health.unstable")} color={styles.muted.color} /> : null}
        </View>
        <LevelSwitch value={metric.level} busy={busy} styles={styles} onChange={onLevel} />
      </View>
      {live && !unsupported && metric.used !== null ? <Meter used={metric.used} tone={tone} metric={metric} styles={styles} /> : null}
      {unsupported && metric.reason ? (
        <Text selectable style={[styles.small, { paddingLeft: 16 }]}>
          {metric.reason}
        </Text>
      ) : null}
      {error ? (
        <Text selectable style={styles.warn}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** 过了成功色、提醒警告色、拦下危险色、没量到空心灰、不支持和关着灰。 */
function StatusDot({ status, styles }: { status: string; styles: Styles }) {
  const i18n = useI18n();
  const color =
    status === "ok" ? styles.p.success : status === "warn" ? styles.p.warning : status === "red" ? styles.p.danger : styles.p.gray;
  const hollow = status === "unmeasured";
  return (
    <View
      accessibilityLabel={isDotStatus(status) ? i18n.t(`health.status.${status}`) : status}
      style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hollow ? "transparent" : color, borderWidth: hollow ? 1.5 : 0, borderColor: styles.muted.color }}
    />
  );
}

/** 状态点认得的几种（读屏的字在词典 health.status）。 */
const DOT_STATUSES = ["ok", "warn", "red", "unmeasured", "unsupported", "off"] as const;
function isDotStatus(status: string): status is (typeof DOT_STATUSES)[number] {
  return (DOT_STATUSES as readonly string[]).includes(status);
}

/** 设置页指标卡片最上面一行：哪几套没量到、「补测」，没成的原因写在下面。 */
function MeasureRow({ project, repo, missing, styles }: { project: string; repo: string; missing: string[]; styles: Styles }) {
  const i18n = useI18n();
  const measure = useMeasure(project, repo);
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <StatusDot status="unmeasured" styles={styles} />
        <Text style={[styles.name, { flex: 1, minWidth: 120 }]}>{i18n.t("health.measure.missing", { suites: list(i18n, missing) })}</Text>
        <MeasureButton measure={measure} styles={styles} />
      </View>
      {measure.error ? <MeasureError text={measure.error} styles={styles} /> : null}
    </View>
  );
}

interface Measure {
  running: boolean;
  error: string | null;
  start(): void;
}

/**
 * 一个仓库的补测：在跑（刚点、排队、跑着、等刷新）时 running；失败的原因（pg 的原话）在不跑时给，再点清掉。
 * 两处按钮各用一个，状态问的是同一份（data.ts useMeasureState）。
 */
export function useMeasure(project: string, repo: string, enabled = true): Measure {
  const i18n = useI18n();
  const state = useMeasureState(project, enabled).data?.repos[repo];
  const call = useHealthMeasure();
  const running = call.isPending || state?.state === "running";
  const refused = call.data && !call.data.ok ? (problemText(i18n, call.data.error) ?? i18n.t("health.unknownError")) : null;
  const failed = state?.state === "failed" ? (problemText(i18n, state.error) ?? i18n.t("health.unknownError")) : null;
  return { running, error: running ? null : (refused ?? call.error?.message ?? failed), start: () => call.mutate({ project, repo }) };
}

/** 「补测」：跟计划同步的小按钮一个样子；在跑时换成「补测中」、点不了。在能点的行里，不让点到行上。 */
export function MeasureButton({ measure, styles }: { measure: Measure; styles: Styles }) {
  const i18n = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: measure.running, busy: measure.running }}
      disabled={measure.running}
      style={[styles.button, styles.buttonPrimary, measure.running ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        measure.start();
      }}
    >
      <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{measure.running ? i18n.t("health.measure.busy") : i18n.t("health.measure.action")}</Text>
    </Pressable>
  );
}

/** 补测没成的原因：原地一行，长的（测试输出的尾巴）先露 3 行，点了展开。只在有原因时挂上（补测中拿掉），再失败又先露 3 行。 */
export function MeasureError({ text, styles, indent = 0 }: { text: string; styles: Styles; indent?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={{ paddingLeft: indent }}>
      <Text selectable={open} numberOfLines={open ? undefined : 3} style={styles.warn}>
        {text}
      </Text>
    </Pressable>
  );
}

/** 三档：等宽的三格，选中的页面底色、主字色加粗。 */
function LevelSwitch({ value, busy, styles, onChange }: { value: Level; busy: boolean; styles: Styles; onChange(level: Level): void }) {
  const i18n = useI18n();
  return (
    <View style={[styles.seg, { width: 156 }, busy ? { opacity: 0.5 } : null]} accessibilityRole="radiogroup">
      {LEVELS.map((level) => {
        const on = level === value;
        return (
          <Pressable
            key={level}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: busy }}
            disabled={busy || on}
            style={[styles.segItem, { paddingVertical: 4, paddingHorizontal: 0 }, on ? styles.segOn : null]}
            onPress={(event: GestureResponderEvent) => {
              event.stopPropagation();
              onChange(level);
            }}
          >
            <Text style={[on ? styles.segOnText : styles.segText, { fontSize: 13 }]}>{levelLabel(i18n, level)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 离界限多远：一根条，八成处一道刻度；右边写几成和「现在 / 界限」。超了条满、危险色。 */
function Meter({ used, tone, metric, styles }: { used: number; tone: Tone; metric: HealthMetric; styles: Styles }) {
  const { bar, text } = TONE_COLOR(styles)[tone];
  const now = typeof metric.now === "number" ? metric.now : null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16 }}>
      <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: styles.rule.backgroundColor, overflow: "hidden" }}>
        <View style={{ width: `${Math.min(used, 1) * 100}%`, height: 6, borderRadius: 3, backgroundColor: bar }} />
        <View style={{ position: "absolute", left: "80%", top: 0, bottom: 0, width: 1, backgroundColor: styles.muted.color }} />
      </View>
      <Text style={[styles.num, { minWidth: 36, textAlign: "right", color: text, fontWeight: "600" }]}>{Math.round(used * 100)}%</Text>
      {now !== null && metric.limit !== null ? (
        <Text numberOfLines={1} style={[styles.num, { minWidth: 92, textAlign: "right" }]}>
          {short(now)} / {short(metric.limit)} {metric.unit ?? ""}
        </Text>
      ) : null}
    </View>
  );
}

/** 条（bar）用状态色本身，旁边的几成（text）用对比度够的字色。 */
function TONE_COLOR(styles: Styles): Record<Tone, { bar: string; text: string }> {
  const p = styles.p;
  return {
    none: { bar: p.gray, text: styles.muted.color },
    ok: { bar: p.success, text: p.successText },
    near: { bar: p.warning, text: p.warningText },
    over: { bar: p.danger, text: p.dangerText },
  };
}

/** 数写短：整数原样，小数留两位以内。 */
function short(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** 时长上限：每套整趟一格、单个类一格（CPU 秒）；改了哪格那格下面出「保存」。 */
function Budgets({
  group,
  busy,
  error,
  onSave,
}: {
  group: HealthGroupSetting;
  busy: boolean;
  error: { at: string; text: string } | null;
  onSave(at: string, change: HealthChange, done: string): void;
}) {
  const i18n = useI18n();
  const rows = [
    ...group.suites.map((s) => ({ key: budgetKey(s.name), label: i18n.t("health.budget.suite", { suite: s.name }) })),
    { key: budgetKey(null), label: i18n.t("health.budget.class") },
  ];
  return (
    <SettingsCard>
      {rows.map((row) => (
        <BudgetRow
          key={`${row.key}:${budgetOf(group, row.key) ?? ""}`}
          label={row.label}
          value={budgetOf(group, row.key)}
          busy={busy}
          error={error?.at === `budget:${row.key}` ? error.text : null}
          onSave={(seconds) => onSave(`budget:${row.key}`, { what: "budget", key: row.key, seconds }, i18n.t("health.budget.saved", { label: row.label, seconds }))}
        />
      ))}
    </SettingsCard>
  );
}

function BudgetRow({
  label,
  value,
  busy,
  error,
  onSave,
}: {
  label: string;
  value: number | null;
  busy: boolean;
  error: string | null;
  onSave(seconds: number): void;
}) {
  const i18n = useI18n();
  const start = value === null ? "" : String(value);
  const [text, setText] = useState(start);
  const seconds = parseSeconds(text);
  const edited = text.trim() !== start;
  return (
    <View>
      <SettingsInput
        label={label}
        hint={i18n.t("health.budget.unit")}
        initialValue={start}
        placeholder={i18n.t("health.budget.unset")}
        error={edited && seconds === null ? i18n.t("health.budget.invalid") : error}
        onChangeText={setText}
      />
      {edited && seconds !== null ? (
        <SettingsAction
          label={i18n.t("health.budget.change", { from: start || i18n.t("health.budget.unset"), to: seconds })}
          actionLabel={i18n.t("health.budget.save")}
          disabled={busy}
          onPress={() => onSave(seconds)}
        />
      ) : null}
    </View>
  );
}

// ---------- 项目数据里的提示 ----------

/**
 * 对账提醒里那一条：一个仓库都没配过（test_health 是 unset）、这台设备上没提示过的项目出一次。
 * 一出就记下（不点不再提示）；这一次打开期间留着，不会看着看着没了。
 */
export function useHealthHint(project: string, testHealth: string | undefined): boolean {
  const layout = useLayout();
  const [shown] = useState(() => !layout.loading && showHint(testHealth, layout.values.hinted, project));
  useEffect(() => {
    if (shown) layout.update((now) => (now.hinted.includes(project) ? now : { ...now, hinted: [...now.hinted, project] }));
    // 只在第一次出的时候记
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, project]);
  return shown;
}

/** 提示那一行：主题主色点、一句、「配置」按钮（同一件事有会话在做时按钮自己换成「进行中」）。 */
export function HealthHintRow({ project, first }: { project: string; first: boolean }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  return (
    <View style={[styles.row, { gap: 10, paddingVertical: 7, borderTopWidth: first ? 0 : 1, borderTopColor: styles.rule.backgroundColor }]}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: styles.p.accent }} />
      <Text style={[styles.text, { flex: 1, fontSize: 13, lineHeight: 20 }]}>{i18n.t("health.off")}</Text>
      <ActionButton action={CONFIGURE} project={project} where={configWhere(i18n, projectName(board.data, project))} />
    </View>
  );
}

/** 提醒红了的指标后面：pg 自动登记的候选步，点了去那一步。 */
export function CandidateLink({ project, step }: { project: string; step: CandidateStep }) {
  const i18n = useI18n();
  const { styles, data, go } = useBoardContext();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={i18n.t("health.candidate", { title: quote(i18n, step.title) })}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        go({ project, req: stepHome(data, project, step.name) ?? CANDIDATE_STEPS, step: step.name });
      }}
      style={[styles.chip, { flexShrink: 1, maxWidth: 180 }]}
    >
      <Text numberOfLines={1} style={[styles.small, { color: styles.p.accentText }]}>
        {step.title} ›
      </Text>
    </Pressable>
  );
}
