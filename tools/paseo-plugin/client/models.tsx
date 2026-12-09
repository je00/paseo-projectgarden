// 设置 → 插件 → Project Garden →「模型表」：设置页是居中的一栏。最上面选看哪张表：本机默认，或者某个项目的覆盖（项目自己改过的标「改过」，
// 没改的灰着、照默认，弹框里能撤回）。下面三个分栏，各挂一个有问题的个数：
// 「步骤开发」六类各收成一行摘要（有问题的类自己展开），点开是简单、中等、困难三格；「规划与运维」平铺规划、立项与澄清、
// 步骤细化、复盘、上线与配置和兜底，没设的标跟规划、跟兜底；「默认权限」一家一行，选这一家派出去默认用哪个模式。
// 一格用不了：那一家用不了标警告色「不可用」，模型、档对不上或没设标危险色「有误」；原配置划掉，行下写原因和开工时回退到哪。
// 项目表里跟着本机默认的格，本机默认那格有问题时照样标出（不标「改过」）。格上单独存了权限的标「权限：…」。
// 能选哪几家、各家的模型和档都是 Paseo 给的清单（服务端取，Paseo 里派得了的每一家），这页一打开就让服务端取一份新的交给 pg。
// 权限存进 Paseo 给插件的设置（shared/modes.ts DISPATCH_MODES），不分设备；点一格改在 client/models-editor.tsx。
import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import { Icon, SettingsAction, SettingsCard, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  type Cached,
  dispatchMode,
  type Offered,
  providerLabel,
  rowView,
  type RowView,
  SESSION_ROWS,
  STEP_SECTIONS,
  sameValue,
  usable,
} from "../shared/models";
import { DISPATCH_MODES, NO_MODES } from "../shared/modes";
import type { Problem } from "../shared/problem";
import { bodyScrollable } from "./confirm";
import { useProjectSort } from "./adopt";
import { useBoard, useModelTable } from "./data";
import { Editor, toneOf } from "./models-editor";
import { type Badge, type Editing, editingOf, expanded, type ModeHandle, type ModelsTab, modeTag, type ModeTag, TABS, tabBadges, tabOf } from "./models-view";
import { Level } from "./parts";
import { makeStyles, type Styles } from "./style";
import { useI18n } from "./i18n";
import { clock, unbroken } from "./i18n/format";
import { problemText } from "./problem";
import { Tag } from "./tag";
import { rowLabel, rowProblemText, typeName, valueLabel } from "./texts";

export const MODELS_SETTINGS = "models";
export const HOW_SETTINGS = "how";

const DEFAULT_SCOPE = "";

// 别处（起会话确认框的「去模型表」）打开这一页时，先记下要看哪个项目的表、哪一格，这一页挂上时取走
let openSettings: ((id: string) => void) | null = null;
let pendingScope: string | null = null;
let pendingCell: string | null = null;

export function provideOpenSettings(open: (id: string) => void): void {
  openSettings = open;
}

/**
 * 打开设置里的「模型表」：project 给了就直接看那个项目的表，cell 给了就切到那一格所在的分栏（步骤格顺带展开那一类）。
 * 这个版本的 Paseo 打不开设置时返回 false。
 */
export function openModelTable(project: string | null, cell: string | null = null): boolean {
  if (!openSettings) return false;
  pendingScope = project;
  pendingCell = cell;
  openSettings(MODELS_SETTINGS);
  return true;
}

/** 打开设置里的某个标签；这个版本的 Paseo 打不开设置时返回 false。 */
export function openSettingsTab(id: string): boolean {
  if (!openSettings) return false;
  openSettings(id);
  return true;
}

function Row({
  label,
  labelWidth,
  level,
  view,
  mode,
  offered,
  cached,
  styles,
  danger,
  onPress,
}: {
  label: string;
  labelWidth: number;
  level: number;
  view: RowView;
  mode: ModeTag | null;
  offered: Offered[];
  cached: Cached;
  styles: Styles;
  danger: string;
  onPress(): void;
}) {
  const i18n = useI18n();
  const muted = styles.muted.color;
  const text = valueLabel(i18n, view.shown, offered, cached);
  const problem = view.problem ? rowProblemText(i18n, view.problem, offered, cached) : null;
  const unavailable = view.problem?.severity === "unavailable";
  const tone = toneOf(view.problem, styles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("models.row.a11y", {
        label,
        value: text,
        own: view.own ? i18n.t("models.row.a11yOwn") : "",
        problem: problem ? i18n.t(unavailable ? "models.row.a11yUnavailable" : "models.row.a11yInvalid", { problem }) : "",
      })}
      onPress={onPress}
      style={{ paddingHorizontal: 16, paddingVertical: 11, gap: 4 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {level ? <Level n={level} p={styles.p} /> : null}
        <Text style={[styles.name, { width: labelWidth }]}>{label}</Text>
        <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {view.own ? <Tag text={i18n.t("models.row.own")} color={styles.p.accentText} /> : null}
          {view.parent ? <Tag text={i18n.t("models.row.followsPlanning")} color={muted} /> : null}
          {view.fallback ? <Tag text={i18n.t("models.row.followsFallback")} color={muted} /> : null}
          {mode ? (
            <Tag
              text={i18n.t(mode.gone ? "models.row.modeGone" : "models.row.mode", { mode: mode.label })}
              color={mode.gone ? styles.p.warningText : mode.own ? styles.p.accentText : muted}
            />
          ) : null}
          {view.problem ? <Tag text={i18n.t(unavailable ? "models.row.unavailable" : "models.row.wrong")} color={tone} /> : null}
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              fontSize: 14,
              color: view.problem ? tone : view.inherited ? muted : styles.text.color,
              textDecorationLine: view.problem && view.shown ? "line-through" : "none",
            }}
          >
            {text}
          </Text>
        </View>
        <Icon name="ChevronRight" size={16} color={muted} />
      </View>
      {problem ? <Text style={{ color: tone, fontSize: 12, lineHeight: 18, textAlign: "right" }}>{problem}</Text> : null}
    </Pressable>
  );
}

/** 数字角标的实心底和上面的字：有误危险色、不可用警告色，字按底色明暗挑。 */
function badgeColor(badge: Badge, styles: Styles): { bg: string; fg: string } {
  return badge.tone === "invalid" ? { bg: styles.p.danger, fg: styles.p.dangerOnSolid } : { bg: styles.p.warning, fg: styles.p.warningOnSolid };
}

/** 「看哪张表」下面的三个分栏：一条浅底，选中那格抬成页面底色、主字色加粗；有问题的挂个数角标。 */
function ModelTabs({
  value,
  badges,
  styles,
  onChange,
}: {
  value: ModelsTab;
  badges: Record<ModelsTab, Badge | null> | null;
  styles: Styles;
  onChange(tab: ModelsTab): void;
}) {
  const i18n = useI18n();
  return (
    <View style={styles.seg} accessibilityRole="tablist">
      {TABS.map((tab) => {
        const on = tab === value;
        const badge = badges?.[tab] ?? null;
        const label = i18n.t(`models.tab.${tab}`);
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            aria-selected={on}
            accessibilityLabel={badge ? i18n.t("models.tab.a11yBadge", { label, count: badge.count }) : label}
            style={[styles.segItem, { flexDirection: "row", justifyContent: "center", gap: 6 }, on ? styles.segOn : null]}
            onPress={() => onChange(tab)}
          >
            <Text numberOfLines={1} style={[on ? styles.segOnText : styles.segText, { flexShrink: 1 }]}>
              {label}
            </Text>
            {badge ? (
              <View style={[styles.badge, { minWidth: 18, height: 18, paddingHorizontal: 5, backgroundColor: badgeColor(badge, styles).bg }]}>
                <Text style={[styles.badgeText, { fontSize: 11, color: badgeColor(badge, styles).fg }]}>{badge.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** 「步骤开发」一类收起时的一行：类名，改过几格、有问题几格，三格的模型（一样的只写一次）。 */
function SectionHead({
  type,
  open,
  views,
  offered,
  cached,
  styles,
  onPress,
}: {
  type: string;
  open: boolean;
  views: RowView[];
  offered: Offered[];
  cached: Cached;
  styles: Styles;
  onPress(): void;
}) {
  const i18n = useI18n();
  const muted = styles.muted.color;
  const name = typeName(i18n, type);
  const own = views.filter((v) => v.own).length;
  const bad = views.filter((v) => v.problem);
  const unavailable = bad.length > 0 && bad.every((v) => v.problem?.severity === "unavailable");
  const distinct = views.filter((v, i) => views.findIndex((w) => sameValue(w.shown, v.shown)) === i);
  const summary = distinct.map((v) => valueLabel(i18n, v.shown, offered, cached)).join(" / ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={open ? i18n.t("models.section.a11yExpanded", { type: name }) : i18n.t("models.section.a11yCollapsed", { type: name, summary })}
      onPress={onPress}
      style={{ paddingHorizontal: 16, paddingVertical: 11 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={muted} />
        <Text style={[styles.name, { fontWeight: "600" }]}>{name}</Text>
        <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
          {own ? <Tag text={`${i18n.t("models.row.own")} ${own}`} color={styles.p.accentText} /> : null}
          {bad.length ? (
            <Tag
              text={`${i18n.t(unavailable ? "models.row.unavailable" : "models.row.wrong")} ${bad.length}`}
              color={unavailable ? styles.p.warningText : styles.p.dangerText}
            />
          ) : null}
          {open ? null : (
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, color: muted }}>
              {summary}
            </Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

export function ModelsSettings({ theme, layout }: PluginSurfaceProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const danger = styles.p.dangerText;
  // 从确认框跳来时带着项目和格：看那个项目的表，切到那一格的分栏，步骤格展开那一类
  const [arrival] = useState(() => {
    const wanted = { scope: pendingScope ?? DEFAULT_SCOPE, cell: pendingCell };
    pendingScope = null;
    pendingCell = null;
    return wanted;
  });
  const [scope, setScope] = useState(arrival.scope);
  const [tab, setTab] = useState<ModelsTab>(tabOf(arrival.cell) ?? "steps");
  const [manual, setManual] = useState<Record<string, boolean>>(() =>
    tabOf(arrival.cell) === "steps" && arrival.cell ? { [arrival.cell.split("/")[0] ?? ""]: true } : {},
  );
  const project = scope || null;
  // 项目覆写的下拉照项目列表的先后（手拖的）
  const projects = useProjectSort()(useBoard().data?.data?.projects ?? [], (p) => p.id);
  const table = useModelTable(project);
  const defaults = useModelTable(null, false);
  const settings = useSettings(DISPATCH_MODES);
  const modes = settings.status === "ready" ? settings.values : NO_MODES;
  const [editing, setEditing] = useState(null as Editing | null);

  const data = table.data;
  const offered = data?.offered ?? [];
  const cached = data?.cached ?? {};
  const cells = data?.cells ?? {};
  const defaultCells = defaults.data?.cells;
  // 兜底格照同一张表的；看项目表时没写的格照本机默认那格判
  const viewOf = (key: string) =>
    rowView(key, cells[key], offered, project, { fallback: cells.fallback, base: project ? defaultCells?.[key] : undefined });
  const name = projects.find((p) => p.id === project)?.name ?? project;
  const own = Object.values(cells).filter((c) => c.here).length;
  const options = [
    { label: i18n.t("models.scope.localDefault"), value: DEFAULT_SCOPE },
    ...projects.map((p) => ({ label: p.name, value: p.id })),
    // 从开工弹框跳来、看板还没取到项目列表时，也能选中那个项目
    ...(project && !projects.some((p) => p.id === project) ? [{ label: project, value: project }] : []),
  ];
  const ok = data && !data.error;
  const unreadable = settings.status !== "ready" && settings.status !== "loading";
  const badges = ok ? tabBadges(viewOf, offered, unreadable ? null : modes) : null;
  // 中文行名短，英文的（Medium、Promote & clarify）要宽一些
  const zh = i18n.lang === "zh-CN";

  const open = (row: string) => setEditing(editingOf(row, cells[row], offered, modes, project));
  const row = (key: string, level: number, labelWidth: number) => {
    const view = viewOf(key);
    return (
      <Row
        key={key}
        label={rowLabel(i18n, key)}
        labelWidth={labelWidth}
        level={level}
        view={view}
        mode={modeTag(key, view, offered, modes, project)}
        offered={offered}
        cached={cached}
        styles={styles}
        danger={danger}
        onPress={() => open(key)}
      />
    );
  };

  return (
    <View style={{ gap: 20 }}>
      <View style={{ gap: 8 }}>
        <SettingsCard>
          <SettingsSelect label={i18n.t("models.scope.label")} value={scope} options={options} onValueChange={setScope} />
        </SettingsCard>
        <Text style={styles.muted}>
          {project ? i18n.t("models.scope.projectNote", { project: name ?? project, count: own }) : i18n.t("models.scope.defaultNote")}
        </Text>
      </View>
      <ModelTabs value={tab} badges={badges} styles={styles} onChange={setTab} />
      {table.isPending ? <Text style={styles.muted}>{i18n.t("models.loading")}</Text> : null}
      {data?.error ? <Text style={styles.warn}>{i18n.t("models.unreadable", { error: problemText(i18n, data.error) ?? "" })}</Text> : null}
      {table.error ? <Text style={styles.warn}>{i18n.t("models.unreadable", { error: String(table.error) })}</Text> : null}
      {ok && tab === "steps" ? (
        <SettingsCard>
          {STEP_SECTIONS.flatMap((section) => {
            const views = section.rows.map((r) => viewOf(r.key));
            const shown = expanded(manual[section.id], views);
            return [
              <SectionHead
                key={section.id}
                type={section.id}
                open={shown}
                views={views}
                offered={offered}
                cached={cached}
                styles={styles}
                onPress={() => setManual({ ...manual, [section.id]: !shown })}
              />,
              ...(shown ? section.rows.map((r) => row(r.key, r.level, zh ? 32 : 72)) : []),
            ];
          })}
        </SettingsCard>
      ) : null}
      {ok && tab === "sessions" ? <SettingsCard>{SESSION_ROWS.map((key) => row(key, 0, zh ? 72 : 128))}</SettingsCard> : null}
      {data && tab === "modes" ? <ModeSection offered={offered} settings={settings} styles={styles} /> : null}
      {data ? <ListLine data={data} styles={styles} danger={danger} /> : null}
      <Editor
        editing={editing}
        setEditing={setEditing}
        project={project}
        projectName={project ? name : null}
        offered={offered}
        cached={cached}
        cell={editing ? cells[editing.row] : undefined}
        view={editing ? viewOf(editing.row) : undefined}
        defaultCell={editing ? defaultCells?.[editing.row] : undefined}
        settings={settings}
        styles={styles}
        danger={danger}
        scrollable={bodyScrollable(Platform.OS, layout.compact)}
        compact={layout.compact}
      />
    </View>
  );
}

/**
 * 「默认权限」：Paseo 里派得了、给了模式清单的每一家一行，选项就是 Paseo 给的模式（显示名照 Paseo 的）。
 * 没选过的显示 Auto（autoMode 认的那个）；选过的 Paseo 里没了，显示退回的那个，行上标出来。模型表各格单独存的权限不动。
 */
function ModeSection({ offered, settings, styles }: { offered: Offered[]; settings: ModeHandle; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const groups = usable(offered).filter((g) => g.modes.length);
  const title = i18n.t("models.modes.title");
  if (!groups.length) return <Text style={styles.muted}>{i18n.t("models.modes.none")}</Text>;
  if (settings.status === "loading")
    return (
      <SettingsSection title={title}>
        <Text style={styles.muted}>{i18n.t("models.modes.reading")}</Text>
      </SettingsSection>
    );
  if (settings.status !== "ready")
    return (
      <SettingsSection title={title}>
        <SettingsCard>
          <SettingsAction
            label={i18n.t("models.modes.unreadable")}
            error={settings.error}
            actionLabel={i18n.t("models.modes.reset")}
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  const saved = settings.values.modes;
  const choose = async (provider: string, id: string) => {
    const mode = offered.find((o) => o.provider === provider)?.modes.find((m) => m.id === id);
    if (!mode) return;
    const next = { ...settings.values, modes: { ...saved, [provider]: { id: mode.id, label: mode.label } } };
    const ok = await settings.save(next, settings.revision);
    if (!ok) toast.error(i18n.t("models.modes.notSaved"));
  };
  return (
    <SettingsSection title={title}>
      <SettingsCard>
        {groups.map((g) => {
          const was = saved[g.provider];
          const { mode, gone } = dispatchMode(g, was);
          return (
            <SettingsSelect
              key={g.provider}
              label={g.label}
              value={mode?.id ?? ""}
              options={g.modes.map((m) => ({ label: m.label, value: m.id }))}
              error={gone && was ? i18n.t("models.modes.gone", { mode: was.label }) : null}
              hint={mode?.unattended === false ? i18n.t("models.modes.stops") : undefined}
              disabled={settings.saving}
              onValueChange={(id) => void choose(g.provider, id)}
            />
          );
        })}
      </SettingsCard>
    </SettingsSection>
  );
}

/** 页底一行：清单从哪来、什么时候交给 pg 的、每家几个模型；没交成、没取到的写原因。 */
function ListLine({
  data,
  styles,
  danger,
}: {
  data: { offered: Offered[]; syncedAt: number | null; syncError: Problem | null };
  styles: Styles;
  danger: string;
}) {
  const i18n = useI18n();
  // 派得了的写几个模型；用不了的只写几家（Paseo 里装着没启用、没登录的常有好几家），名字在弹框里看
  const ok = usable(data.offered);
  const off = data.offered.length - ok.length;
  const counts = [
    ...ok.map((o) => i18n.t("models.list.count", { provider: providerLabel(data.offered, o.provider), count: o.models.length })),
    ...(off ? [i18n.t("models.list.off", { count: off })] : []),
  ].join(" · ");
  // 页底留空：下面紧接着是 Paseo 自己的「详情」分区，贴着读起来像同一段
  return (
    <View style={{ gap: 4, marginBottom: 16 }}>
      <Text style={styles.small}>
        {data.syncedAt ? i18n.t("models.list.synced", { time: unbroken(clock(i18n, data.syncedAt / 1000)) }) : i18n.t("models.list.source")}
        {counts ? ` · ${counts}` : ""}
      </Text>
      {data.syncError ? <Text style={{ color: danger, fontSize: 12 }}>{i18n.t("models.list.syncFailed", { error: problemText(i18n, data.syncError) ?? "" })}</Text> : null}
    </View>
  );
}
