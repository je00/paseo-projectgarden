// 接入项目的界面：
// - 候选列表（接入弹框、一个项目都没接入时的空态卡片共用）：Git 项目在前，普通文件夹带「非 Git」（空态收进「其他普通文件夹」），
//   每行「忽略」「接入」；超过 8 个出筛选框；默认不勾的「同时安装本仓库 Git 钩子」写明只动 .git/hooks/；「已忽略（N）」折叠可恢复；
//   最后一句 Paseo 自己加项目的路径（侧栏「新建工作区」→ 项目列表底部「添加项目」）；
// - 吸底的「+ 接入项目」（桌面展开的左栏、手机总览）和小图标条的「+」（有没忽略的候选带主题主色点）打开接入弹框；
//   已接入项目下面默认折叠的「其他 Paseo 项目」，每行同样「接入」「忽略」；
// - 普通文件夹接入前确认初始化 Git：空目录顺手建空初始提交；非空的不提交，开工前引导整理初始提交；
// - 接好了关弹框、选中新项目（看板数据还没到先写「正在载入」，照服务端回的项目 id），弹轻提示；Git 钩子没装上另弹一条；
// - Paseo 里新加的项目（client/arrivals.ts，入口层认出来）：顶栏下面一条轻提示「立即接入」「忽略」；自动接入的结果弹轻提示；
// - 取消接入确认框（项目栏头、设置「计划同步」）：默认留本机计划；勾「同时彻底删除本机计划数据」变危险色，确认要点两次。
// 已接入项目的先后照 sections.ts orderProjects：手拖的存在主机级设置里（client/project-order.ts 镜像），Paseo 的登记先后从候选接口来，
// 都还没到时用上次排出来存在这台设备上的；取消接入的从手拖的先后里拿掉。
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import type { Layers, OverviewProject } from "../shared/board";
import type { Problem } from "../shared/problem";
import { PROJECT_ORDER, sortByProjectOrder } from "../shared/project-order";
import type { Candidate } from "../shared/sync";
import type { ArrivalState, Arrivals } from "./arrivals";
import { Card, cardStyle } from "./card";
import { BOARD_KEY, CANDIDATES_KEY, useAdopt, useBoard, useCandidates, useDetach, useIgnore, useRestore } from "./data";
import { useTip } from "./hover";
import { type I18n, pgLang, useI18n, useLang } from "./i18n";
import { quote } from "./i18n/format";
import { Scroll, useLayout } from "./memory";
import { FoldGroup, useBoardContext } from "./parts";
import { problemText } from "./problem";
import { orderStore } from "./project-order";
import { orderProjects } from "./sections";
import { RAIL, type Styles } from "./style";

/** 候选超过这么多个才出筛选框。 */
const FILTER_FROM = 8;
/** 刚接入的项目等看板数据最多等这么久，过了照常回落到别的项目。 */
const ARRIVING_MS = 30_000;

// ---------- 几处入口共用的开关 ----------

type Pending = { project: string; name: string };

interface AdoptUi {
  modal: boolean;
  /** 等确认初始化 Git 的普通文件夹，带上弹框里勾没勾钩子。 */
  init: { candidate: Candidate; installHooks: boolean } | null;
  detach: Pending | null;
  /** 刚接入、看板数据里还没有的项目。 */
  arriving: Pending | null;
}

let ui: AdoptUi = { modal: false, init: null, detach: null, arriving: null };
const uiListeners = new Set<() => void>();
let arrivingSeq = 0;

function setUi(patch: Partial<AdoptUi>): void {
  ui = { ...ui, ...patch };
  for (const listener of uiListeners) listener();
}

function subscribeUi(listener: () => void): () => void {
  uiListeners.add(listener);
  return () => uiListeners.delete(listener);
}

function useUi(): AdoptUi {
  return useSyncExternalStore(subscribeUi, () => ui, () => ui);
}

export function openAdopt(): void {
  setUi({ modal: true });
}

export function openDetach(project: string, name: string): void {
  setUi({ detach: { project, name } });
}

/** 刚接入、还在等看板数据的项目（桌面照它留着选中，手机项目页照它写「正在载入」）。 */
export function useArriving(): Pending | null {
  return useUi().arriving;
}

/** 页面标题要用的名字：看板数据里还没有时用接入时回的。 */
export function arrivingName(project: string): string | null {
  return ui.arriving?.project === project ? ui.arriving.name : null;
}

/** 看板数据里有了，不再等。 */
export function settleArriving(project: string): void {
  if (ui.arriving?.project === project) setUi({ arriving: null });
}

function markArriving(pending: Pending): void {
  const mine = ++arrivingSeq;
  setTimeout(() => {
    if (mine === arrivingSeq) settleArriving(pending.project);
  }, ARRIVING_MS);
  setUi({ arriving: pending });
}

// ---------- Paseo 新项目（入口层的 arrivals 交进来） ----------

let arrivals: Arrivals | null = null;
let arrivalLang: "en" | "zh" | undefined;
const NO_ARRIVALS: ArrivalState = { banners: [], notices: [], rev: 0 };
const noop = () => () => {};

export function provideArrivals(next: Arrivals | null): void {
  arrivals = next;
}

/** 自动接入调 pg 用的语言：界面挂着时记下的那个。 */
export function currentArrivalLang(): "en" | "zh" | undefined {
  return arrivalLang;
}

function useArrivalState(): ArrivalState {
  return useSyncExternalStore(arrivals?.subscribe ?? noop, () => arrivals?.get() ?? NO_ARRIVALS, () => NO_ARRIVALS);
}

let handledRev = 0;

/**
 * 一直挂着的一个（侧栏「项目」那一行和看板页都挂，谁先拿到谁弹）：Paseo 的项目一变重取候选；自动接入的结果弹轻提示、重取看板。
 * 入口层拿不到 useToast，所以放在这里。
 */
export function ArrivalHost() {
  const i18n = useI18n();
  const toast = useToast();
  const queries = useQueryClient();
  const state = useArrivalState();
  const lang = pgLang(useLang());
  useEffect(() => {
    arrivalLang = lang;
  }, [lang]);
  useEffect(() => {
    if (state.rev !== handledRev) {
      handledRev = state.rev;
      void queries.invalidateQueries({ queryKey: CANDIDATES_KEY });
    }
    if (!state.notices.length || !arrivals) return;
    const notices = arrivals.take();
    for (const notice of notices) {
      const name = quote(i18n, notice.name);
      if (notice.kind === "adopted") toast.show(i18n.t("adopt.arrival.autoAdded", { name }), { variant: "success" });
      else
        toast.error(
          i18n.t("adopt.arrival.autoFailed", { name, reason: notice.reason ?? problemText(i18n, notice.problem) ?? i18n.t("sync.unknownReason") }),
        );
    }
    if (notices.some((notice) => notice.kind === "adopted")) void queries.invalidateQueries({ queryKey: BOARD_KEY });
  }, [state, queries, toast, i18n]);
  return null;
}

// ---------- 已接入项目的先后 ----------

/** 主机级设置里手拖出来的先后（内存镜像在 client/project-order.ts）；还没读到是 null。 */
function useHostOrder(): readonly string[] | null {
  const settings = useSettings(PROJECT_ORDER);
  useEffect(() => orderStore.attach(settings), [settings]);
  return useSyncExternalStore(orderStore.subscribe, orderStore.get, orderStore.get);
}

/** 拖完松手交看板上的整份新先后：立刻照它画，存进主机级设置（看板上暂时没有的照原处留着）。 */
export function saveProjectOrder(ids: readonly string[]): void {
  void orderStore.drag(ids);
}

/**
 * 项目的先后（桌面选中回落、左栏、图标条、手机总览，照它排的各处共用；照 sections.ts orderProjects）：手拖的在前，没拖过的照 Paseo
 * 登记先后；排出来的存一份在这台设备上，下次主机设置、候选还没到时照它。看板数据还没到时是空的。
 * 看板上暂时没有的项目不从存的先后里清（shared/project-order.ts 开头）。
 */
export function useProjectOrder(overview: Layers["overview"] | undefined): OverviewProject[] {
  const list = useCandidates();
  const layout = useLayout();
  const saved = useHostOrder();
  const order = list.data && !list.data.error ? list.data.order : null;
  const stored = layout.values.order;
  const projects = useMemo(() => (overview ? orderProjects(overview, order, saved, stored) : []), [overview, order, saved, stored]);
  const key = projects.map((p) => p.id).join("\n");
  useEffect(() => {
    if ((!order && !saved) || !overview || layout.loading) return;
    layout.update((now) => (now.order.join("\n") === key ? now : { ...now, order: key ? key.split("\n") : [] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, saved, key, layout.loading]);
  return projects;
}

/** 看板页里的项目先后（照 useProjectOrder）。 */
export function useOrderedProjects(): OverviewProject[] {
  return useProjectOrder(useBoardContext().data.overview);
}

/** 不在看板页里（设置页、记想法的弹框）的项目先后：照同一份看板数据排（照 useProjectOrder）。 */
export function useListedProjects(): OverviewProject[] {
  return useProjectOrder(useBoard().data?.data?.overview);
}

/** 照项目先后排一份清单（设置页的下拉、分组）：getId 取项目 id，排不上的照原样接在后面。 */
export function useProjectSort(): <T>(items: readonly T[], getId: (item: T) => string) => T[] {
  const ids = useListedProjects().map((p) => p.id);
  return (items, getId) => sortByProjectOrder(items, ids, getId);
}

/** 没忽略的候选（Git 的在前，各自照 Paseo 登记先后）。 */
function openCandidates(list: readonly Candidate[]): Candidate[] {
  const shown = list.filter((c) => !c.ignored);
  return [...shown.filter((c) => c.kind === "git"), ...shown.filter((c) => c.kind !== "git")];
}

function useOpenCount(): number {
  return (useCandidates().data?.projects ?? []).filter((c) => !c.ignored).length;
}

// ---------- 接入、忽略 ----------

function failure(i18n: I18n, problem: Problem | null | undefined): string {
  return problemText(i18n, problem) ?? i18n.t("sync.unknownReason");
}

/** 接入、忽略一个候选；普通文件夹先弹初始化 Git 的确认框。要在看板页里用（接好了要选中新项目）。 */
function useAdoptFlow() {
  const i18n = useI18n();
  const toast = useToast();
  const adopt = useAdopt();
  const ignore = useIgnore();
  const { go } = useBoardContext();
  const run = (candidate: Candidate, options: { initGit?: boolean; installHooks: boolean }) =>
    adopt.mutate(
      { projectId: candidate.projectId, ...(options.initGit ? { initGit: true } : null), ...(options.installHooks ? { installHooks: true } : null) },
      {
        onSuccess: (result) => {
          if (!result.ok) return toast.error(i18n.t("adopt.failed", { reason: failure(i18n, result.error) }));
          const name = result.name ?? candidate.name;
          arrivals?.dismiss(candidate.projectId);
          setUi({ modal: false, init: null });
          if (result.project) {
            markArriving({ project: result.project, name });
            go({ project: result.project });
          }
          toast.show(i18n.t("adopt.added", { name: quote(i18n, name) }), { variant: "success" });
          if (result.hookError)
            toast.show(i18n.t("adopt.hookFailed", { name: quote(i18n, name), reason: failure(i18n, result.hookError) }), { variant: "warning" });
        },
        onError: (caught) => toast.error(i18n.t("adopt.failed", { reason: caught.message })),
      },
    );
  const start = (candidate: Candidate, installHooks = false) => {
    if (candidate.kind === "git") run(candidate, { installHooks });
    else setUi({ init: { candidate, installHooks } });
  };
  const skip = (candidate: Candidate) =>
    ignore.mutate(candidate.projectId, {
      onSuccess: (result) => {
        if (!result.ok) return toast.error(i18n.t("adopt.ignoreFailed", { reason: failure(i18n, result.error) }));
        arrivals?.dismiss(candidate.projectId);
        toast.show(i18n.t("adopt.ignored", { name: quote(i18n, candidate.name) }));
      },
      onError: (caught) => toast.error(i18n.t("adopt.ignoreFailed", { reason: caught.message })),
    });
  const busy = adopt.isPending || ignore.isPending;
  return { start, run, skip, busy, adopting: adopt.isPending };
}

// ---------- 小零件 ----------

function SolidButton({
  label,
  onPress,
  styles,
  busy,
}: {
  label: string;
  onPress(): void;
  styles: Styles;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!busy, busy: !!busy }}
      disabled={busy}
      style={[styles.button, styles.buttonPrimary, busy ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        onPress();
      }}
    >
      <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{label}</Text>
    </Pressable>
  );
}

function QuietButton({ label, onPress, styles, busy }: { label: string; onPress(): void; styles: Styles; busy?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      hitSlop={4}
      style={[{ paddingVertical: 5, paddingHorizontal: 6 }, busy ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        onPress();
      }}
    >
      <Text style={[styles.small, { fontSize: 13, color: styles.p.mutedStrong }]}>{label}</Text>
    </Pressable>
  );
}

/** 勾选项：方框、一句、下面一行小字；danger 勾上变危险色。 */
function CheckRow({
  on,
  label,
  note,
  danger,
  disabled,
  styles,
  onPress,
}: {
  on: boolean;
  label: string;
  note: string;
  danger?: boolean;
  disabled?: boolean;
  styles: Styles;
  onPress(): void;
}) {
  const tone = on && danger;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
    >
      <View style={[styles.check, on ? (tone ? { borderColor: styles.p.danger, backgroundColor: styles.p.danger } : styles.checkOn) : null]}>
        {on ? <Icon name="Check" size={10} color={tone ? styles.p.dangerOnSolid : styles.p.accentForeground} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.name, tone ? { color: styles.p.dangerText, fontWeight: "600" } : { fontWeight: "500" }]}>{label}</Text>
        <Text style={[styles.small, { lineHeight: 17 }]}>{note}</Text>
      </View>
    </Pressable>
  );
}

function NonGitTag({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  return (
    <View style={[styles.chip, { flexShrink: 0 }]}>
      <Text style={[styles.small, { fontSize: 11 }]}>{i18n.t("adopt.nonGit")}</Text>
    </View>
  );
}

/** 一个候选：名字（普通文件夹带「非 Git」）、路径；右边「忽略」「接入」。narrow（桌面左栏）不写路径，按钮另起一行。 */
function CandidateRow({
  candidate,
  narrow,
  busy,
  onAdopt,
  onIgnore,
}: {
  candidate: Candidate;
  narrow?: boolean;
  busy: boolean;
  onAdopt(): void;
  onIgnore(): void;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const name = (
    <View style={[styles.row, { gap: 6, minWidth: 0, flexShrink: 1 }]}>
      <Text numberOfLines={1} style={[styles.name, { fontWeight: "500" }]}>
        {candidate.name}
      </Text>
      {candidate.kind === "git" ? null : <NonGitTag styles={styles} />}
    </View>
  );
  const buttons = (
    <View style={[styles.row, { gap: 6, flexShrink: 0 }]}>
      <QuietButton label={i18n.t("adopt.ignore")} busy={busy} styles={styles} onPress={onIgnore} />
      <SolidButton label={i18n.t("adopt.add")} busy={busy} styles={styles} onPress={onAdopt} />
    </View>
  );
  if (narrow)
    return (
      <View style={[styles.cardRow, { paddingHorizontal: RAIL.rowPad, gap: 4 }]}>
        {name}
        <View style={{ alignItems: "flex-end" }}>{buttons}</View>
      </View>
    );
  return (
    <View style={[styles.cardRow, styles.row, { gap: 10 }]}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {name}
        <Text numberOfLines={1} style={styles.small}>
          {candidate.root}
        </Text>
      </View>
      {buttons}
    </View>
  );
}

// ---------- 候选列表（接入弹框、空态卡片） ----------

/** 「已忽略（N）」：默认收着，展开逐个「恢复」。被忽略的目录可能已经不在 Paseo 里，名字取不到时写目录名。 */
function IgnoredFold({ roots, candidates }: { roots: readonly { root: string }[]; candidates: readonly Candidate[] }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const toast = useToast();
  const restore = useRestore();
  const [open, setOpen] = useState(false);
  if (!roots.length) return null;
  const nameOf = (root: string) => candidates.find((c) => c.root === root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  const back = (root: string) =>
    restore.mutate(root, {
      onSuccess: (result) =>
        result.ok
          ? toast.show(i18n.t("adopt.restored", { name: quote(i18n, nameOf(root)) }), { variant: "success" })
          : toast.error(i18n.t("adopt.restoreFailed", { reason: failure(i18n, result.error) })),
      onError: (caught) => toast.error(i18n.t("adopt.restoreFailed", { reason: caught.message })),
    });
  return (
    <Card styles={styles} divided>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.cardRow, styles.row, pressed ? styles.pressed : null]}
      >
        <Text style={[styles.muted, { flex: 1, fontWeight: "500" }]}>{i18n.t("adopt.ignoredTitle", { count: roots.length })}</Text>
        <Text style={styles.small}>{i18n.t(open ? "parts.group.collapse" : "parts.group.expand")}</Text>
      </Pressable>
      {open
        ? roots.map(({ root }) => (
            <View key={root} style={[styles.cardRow, styles.row, { gap: 10 }]}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={styles.name}>
                  {nameOf(root)}
                </Text>
                <Text numberOfLines={1} style={styles.small}>
                  {root}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={restore.isPending}
                style={[styles.outline, restore.isPending ? { opacity: 0.5 } : null]}
                onPress={() => back(root)}
              >
                <Text style={styles.outlineText}>{i18n.t("adopt.restore")}</Text>
              </Pressable>
            </View>
          ))
        : null}
    </Card>
  );
}

/** 候选列表：empty 是空态卡片的排法（卡片头、普通文件夹收进「其他普通文件夹」），不然是弹框里的。 */
function CandidatePicker({ empty = false }: { empty?: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const list = useCandidates(true);
  const flow = useAdoptFlow();
  const [hooks, setHooks] = useState(false);
  const [query, setQuery] = useState("");
  const [plainOpen, setPlainOpen] = useState(false);
  const all = list.data?.projects ?? [];
  const open = openCandidates(all);
  const words = query.trim().toLowerCase();
  const shown = words ? open.filter((c) => `${c.name}\n${c.root}`.toLowerCase().includes(words)) : open;
  const git = shown.filter((c) => c.kind === "git");
  const plain = shown.filter((c) => c.kind !== "git");
  const error = problemText(i18n, list.data?.error) ?? list.error?.message ?? null;
  const row = (candidate: Candidate) => (
    <CandidateRow
      key={candidate.projectId}
      candidate={candidate}
      busy={flow.busy}
      onAdopt={() => flow.start(candidate, hooks)}
      onIgnore={() => flow.skip(candidate)}
    />
  );
  const filter =
    open.length > FILTER_FROM ? (
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={i18n.t("adopt.filter")}
        placeholderTextColor={styles.small.color}
        accessibilityLabel={i18n.t("adopt.filter")}
        style={styles.inboxInput}
      />
    ) : null;
  const status = list.isPending ? (
    <Text style={styles.muted}>{i18n.t("common.load.loading")}</Text>
  ) : error ? (
    <Text selectable style={styles.warn}>
      {i18n.t("common.load.failed")}
      {i18n.t("common.punct.colon")}
      {error}
    </Text>
  ) : !open.length ? (
    <Text style={styles.muted}>{i18n.t(empty ? "adopt.empty.none" : "adopt.allAdded")}</Text>
  ) : words && !shown.length ? (
    <Text style={styles.muted}>{i18n.t("adopt.noMatch")}</Text>
  ) : null;
  const hookRow = (
    <CheckRow on={hooks} label={i18n.t("adopt.hooks")} note={i18n.t("adopt.hooksNote")} styles={styles} onPress={() => setHooks(!hooks)} />
  );
  const ignored = <IgnoredFold roots={list.data?.ignored ?? []} candidates={all} />;
  const guide = <Text style={[styles.small, { lineHeight: 18 }, empty ? { textAlign: "center" } : null]}>{i18n.t("adopt.guide")}</Text>;
  if (!empty)
    return (
      <>
        <Text style={styles.muted}>{i18n.t("adopt.intro")}</Text>
        {filter}
        {status}
        {shown.length ? (
          <Card styles={styles} divided>
            {[...git, ...plain].map(row)}
          </Card>
        ) : null}
        {open.length ? (
          <Card styles={styles} padded>
            {hookRow}
          </Card>
        ) : null}
        {ignored}
        {guide}
      </>
    );
  const plainShown = plainOpen || !!words || !git.length;
  return (
    <>
      <Card styles={styles} divided>
        <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 4 }}>
          <Text style={[styles.nameStrong, { fontSize: 17 }]}>{i18n.t("adopt.empty.title")}</Text>
          <Text style={styles.muted}>{i18n.t("adopt.empty.intro")}</Text>
        </View>
        {filter ? <View style={styles.cardRow}>{filter}</View> : null}
        {status ? <View style={styles.cardRow}>{status}</View> : null}
        {git.map(row)}
        {plain.length && git.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: plainShown }}
            onPress={() => setPlainOpen(!plainOpen)}
            style={({ pressed }) => [styles.cardRow, styles.row, { backgroundColor: styles.lineOn.backgroundColor }, pressed ? styles.pressed : null]}
          >
            <Text style={[styles.muted, { flex: 1, fontWeight: "500" }]}>{i18n.t("adopt.plainFolders", { count: plain.length })}</Text>
            <Text style={styles.small}>{i18n.t(plainShown ? "parts.group.collapse" : "parts.group.expand")}</Text>
          </Pressable>
        ) : null}
        {plainShown ? plain.map(row) : null}
        {open.length ? <View style={[styles.cardRow, { paddingVertical: 12 }]}>{hookRow}</View> : null}
      </Card>
      {ignored}
      {guide}
    </>
  );
}

/** 一个项目都没接入：主区居中一张限宽卡片。 */
export function EmptyAdopt() {
  return (
    <Scroll id="adopt-empty">
      <View style={{ alignItems: "center", paddingHorizontal: 16, paddingVertical: 28 }}>
        <View style={{ width: "100%", maxWidth: 520, gap: 14 }}>
          <CandidatePicker empty />
        </View>
      </View>
    </Scroll>
  );
}

// ---------- 入口 ----------

/** 吸底的「+ 接入项目」（桌面展开的左栏贴栏底；手机总览放在列表最后、占满宽）。 */
export function AdoptButton({ phone = false }: { phone?: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const count = useOpenCount();
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? i18n.t("adopt.buttonA11y", { count }) : i18n.t("adopt.button")}
      onPress={openAdopt}
      style={({ pressed }) => [
        cardStyle(styles),
        { minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 10 },
        pressed ? styles.pressed : null,
      ]}
    >
      <Icon name="Plus" size={14} color={styles.text.color} />
      <Text numberOfLines={1} style={[styles.name, { fontWeight: "600", flexShrink: 1 }]}>
        {i18n.t("adopt.button")}
      </Text>
      {count ? (
        <View style={{ minWidth: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: styles.p.accentTint, alignItems: "center" }}>
          <Text style={{ color: styles.p.accentText, fontSize: 11.5, lineHeight: 17, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
  if (phone) return button;
  return <View style={{ padding: RAIL.pad, borderTopWidth: 1, borderTopColor: styles.hairline }}>{button}</View>;
}

/** 小图标条的「+」：左侧图标条贴栏底，顶栏图标条（inline）紧跟在图标排后面；有没忽略的候选时右上一个主题主色点；悬停写「接入项目」。 */
export function AdoptIconButton({ inline = false }: { inline?: boolean }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const count = useOpenCount();
  const tip = useTip(inline ? "adopt:top" : "adopt:strip", i18n.t("adopt.button"));
  return (
    <View
      style={
        inline
          ? { flexShrink: 0, paddingVertical: 6 }
          : { alignItems: "center", paddingVertical: 8, borderTopWidth: 1, borderTopColor: styles.hairline }
      }
    >
      <Pressable
        ref={tip.ref}
        collapsable={false}
        onHoverIn={tip.onHoverIn}
        onHoverOut={tip.onHoverOut}
        accessibilityRole="button"
        accessibilityLabel={count ? i18n.t("adopt.buttonA11y", { count }) : i18n.t("adopt.button")}
        onPress={openAdopt}
        style={({ pressed }) => [
          cardStyle(styles),
          { width: 34, height: 34, alignItems: "center", justifyContent: "center", overflow: "visible" },
          pressed ? styles.pressed : null,
        ]}
      >
        <Icon name="Plus" size={16} color={styles.text.color} />
        {count ? (
          <View
            style={{
              position: "absolute",
              top: -3,
              right: -3,
              width: 10,
              height: 10,
              borderRadius: 5,
              borderWidth: 2,
              borderColor: styles.root.backgroundColor,
              backgroundColor: styles.p.accent,
            }}
          />
        ) : null}
      </Pressable>
    </View>
  );
}

/** 已接入项目下面默认折叠的「其他 Paseo 项目」：没忽略的候选，每行「接入」「忽略」。narrow 是桌面左栏。 */
export function OtherProjects({ narrow = false }: { narrow?: boolean }) {
  const i18n = useI18n();
  const list = useCandidates();
  const flow = useAdoptFlow();
  const open = openCandidates(list.data?.projects ?? []);
  return (
    <FoldGroup
      memoKey={narrow ? "other:rail" : "other:phone"}
      title={i18n.t("adopt.other.title")}
      dot="gray"
      count={open.length}
      summary={narrow ? String(open.length) : i18n.t("adopt.other.summary", { count: open.length })}
      auto={false}
      narrow={narrow}
    >
      {open.map((candidate) => (
        <CandidateRow
          key={candidate.projectId}
          candidate={candidate}
          narrow={narrow}
          busy={flow.busy}
          onAdopt={() => flow.start(candidate)}
          onIgnore={() => flow.skip(candidate)}
        />
      ))}
    </FoldGroup>
  );
}

/** 顶栏下面：Paseo 里新加、还没接入也没忽略的项目，一个一条。 */
export function ArrivalBanner() {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const state = useArrivalState();
  const list = useCandidates();
  const flow = useAdoptFlow();
  if (!state.banners.length || !list.data) return null;
  const live = new Map(list.data.projects.filter((c) => !c.ignored).map((c) => [c.projectId, c]));
  const shown = state.banners.flatMap((b) => live.get(b.projectId) ?? []);
  return (
    <>
      {shown.map((candidate) => (
        <View
          key={candidate.projectId}
          accessibilityRole="alert"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 10,
            paddingVertical: 8,
            paddingHorizontal: 14,
            backgroundColor: styles.p.accentTint,
            borderLeftWidth: 3,
            borderLeftColor: styles.p.accent,
            borderBottomWidth: 1,
            borderBottomColor: styles.hairline,
          }}
        >
          <View style={[styles.dot, { backgroundColor: styles.p.accent }]} />
          <Text style={[styles.text, { flexShrink: 1 }]}>{i18n.t("adopt.arrival.found", { name: quote(i18n, candidate.name) })}</Text>
          <Text numberOfLines={1} style={[styles.small, { flexShrink: 1, minWidth: 0 }]}>
            {candidate.root}
          </Text>
          <View style={{ flexGrow: 1 }} />
          <SolidButton label={i18n.t("adopt.arrival.add")} busy={flow.busy} styles={styles} onPress={() => flow.start(candidate)} />
          <QuietButton label={i18n.t("adopt.arrival.ignore")} busy={flow.busy} styles={styles} onPress={() => flow.skip(candidate)} />
        </View>
      ))}
    </>
  );
}

// ---------- 弹框 ----------

/** 普通文件夹接入前：为什么要 Git、安全承诺，空目录和有文件的各说一句。 */
function InitGitConfirm() {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const { init } = useUi();
  const flow = useAdoptFlow();
  // 关的时候框还在往下收，照上一次的写
  const last = useRef(init);
  if (init) last.current = init;
  const shown = last.current;
  if (!shown) return null;
  const { candidate, installHooks } = shown;
  const nonEmpty = candidate.nonEmpty;
  const tone = nonEmpty ? styles.p.warning : styles.p.accent;
  const bold = { fontWeight: "600" as const };
  return (
    <Modal
      title={i18n.t("adopt.init.title", { name: quote(i18n, candidate.name) })}
      open={!!init}
      onOpenChange={(next) => (next || flow.adopting ? null : setUi({ init: null }))}
    >
      <Modal.Content>
        <Card styles={styles} padded>
          <Text style={styles.text}>
            <Text style={bold}>{i18n.t("adopt.init.whyLabel")}</Text> {i18n.t("adopt.init.why", { root: candidate.root })}
          </Text>
          <Text style={styles.text}>
            <Text style={bold}>{i18n.t("adopt.init.promiseLabel")}</Text>
            {i18n.t("adopt.init.promise")}
          </Text>
        </Card>
        <View
          style={{
            gap: 4,
            paddingVertical: 12,
            paddingHorizontal: 14,
            borderRadius: 8,
            borderLeftWidth: 3,
            borderLeftColor: tone,
            backgroundColor: nonEmpty ? styles.p.warningTint : styles.p.accentTint,
          }}
        >
          <Text style={[styles.name, bold]}>{i18n.t(nonEmpty ? "adopt.init.filesTitle" : "adopt.init.emptyTitle")}</Text>
          <Text style={styles.muted}>{i18n.t(nonEmpty ? "adopt.init.filesBody" : "adopt.init.emptyBody")}</Text>
        </View>
        <View style={[styles.row, { justifyContent: "flex-end", gap: 8 }]}>
          <Pressable accessibilityRole="button" disabled={flow.adopting} style={styles.ghost} onPress={() => setUi({ init: null })}>
            <Text style={styles.ghostText}>{i18n.t("adopt.init.cancel")}</Text>
          </Pressable>
          <SolidButton
            label={i18n.t("adopt.init.confirm")}
            busy={flow.adopting}
            styles={styles}
            onPress={() => flow.run(candidate, { initGit: true, installHooks })}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

function AdoptModal() {
  const i18n = useI18n();
  const { modal } = useUi();
  return (
    <Modal title={i18n.t("adopt.title")} open={modal} onOpenChange={(next) => (next ? null : setUi({ modal: false }))}>
      <Modal.Content>{modal ? <CandidatePicker /> : null}</Modal.Content>
    </Modal>
  );
}

/** 看板页挂一个：接入弹框、初始化 Git 确认、取消接入确认。 */
export function AdoptHost() {
  const { styles } = useBoardContext();
  const { detach } = useUi();
  return (
    <>
      <AdoptModal />
      <InitGitConfirm />
      <DetachModal pending={detach} styles={styles} onClose={() => setUi({ detach: null })} />
    </>
  );
}

// ---------- 取消接入 ----------

/** 项目栏头右上的「取消接入…」。 */
export function DetachLink({ project, name }: { project: string; name: string }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  return (
    <Pressable accessibilityRole="button" hitSlop={4} onPress={() => openDetach(project, name)}>
      <Text style={[styles.small, { lineHeight: 16 }]}>{i18n.t("adopt.detach.link")}</Text>
    </Pressable>
  );
}

function PathList({ title, rows, styles }: { title: string; rows: { path: string; reason?: string }[]; styles: Styles }) {
  if (!rows.length) return null;
  return (
    <View style={{ gap: 4 }}>
      <Text style={[styles.name, { fontWeight: "600" }]}>{title}</Text>
      {rows.map((row) => (
        <View key={row.path} style={{ gap: 1 }}>
          <Text selectable style={styles.pathText}>
            {row.path}
          </Text>
          {row.reason ? <Text style={styles.small}>{row.reason}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/**
 * 取消接入确认框：移除本插件装的钩子、移出本机列表、记进「已忽略」；默认留本机计划。勾上删数据变危险色，确认要点两次。
 * 有留下没动、没删掉的逐条列出来，等人点「关闭」；都办好了直接关、弹轻提示。设置页自己开（不在看板页里），所以 styles 由外面给。
 */
export function DetachModal({ pending, styles, onClose }: { pending: Pending | null; styles: Styles; onClose(): void }) {
  const i18n = useI18n();
  const toast = useToast();
  const detach = useDetach();
  const [purge, setPurge] = useState(false);
  const [armed, setArmed] = useState(false);
  const last = useRef(pending);
  if (pending) last.current = pending;
  const shown = last.current;
  const outcome = detach.data?.ok ? detach.data.data : null;
  const leftovers = outcome && (outcome.kept.length || outcome.failed.length) ? outcome : null;
  useEffect(() => {
    if (pending) return;
    setPurge(false);
    setArmed(false);
    detach.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  if (!shown) return null;
  const close = () => (detach.isPending ? null : onClose());
  const run = () => {
    if (purge && !armed) return setArmed(true);
    detach.mutate(
      { project: shown.project, purgeData: purge },
      {
        onSuccess: (result) => {
          if (!result.ok) return toast.error(i18n.t("adopt.detach.failed", { reason: failure(i18n, result.error) }));
          // 从手拖的先后里拿掉：日后再接入算新项目、排末尾
          void orderStore.remove(shown.project);
          toast.show(i18n.t("adopt.detach.done", { name: quote(i18n, shown.name) }), { variant: "success" });
          const data = result.data;
          if (!data || (!data.kept.length && !data.failed.length)) onClose();
        },
        onError: (caught) => toast.error(i18n.t("adopt.detach.failed", { reason: caught.message })),
      },
    );
  };
  // 只取消接入是主操作；连数据一起删是危险操作：头一下危险色淡底，要点第二下时危险色实底
  const tone = !purge
    ? { box: styles.buttonPrimary, text: styles.buttonPrimaryText }
    : armed
      ? { box: styles.buttonDangerArmed, text: styles.buttonDangerArmedText }
      : { box: styles.buttonDanger, text: styles.buttonDangerText };
  const label = detach.isPending
    ? "adopt.detach.running"
    : armed
      ? "adopt.detach.again"
      : purge
        ? "adopt.detach.confirmPurge"
        : "adopt.detach.confirm";
  let body: ReactNode;
  if (leftovers)
    body = (
      <>
        <PathList title={i18n.t("adopt.detach.kept")} rows={leftovers.kept} styles={styles} />
        <PathList title={i18n.t("adopt.detach.notRemoved")} rows={leftovers.failed} styles={styles} />
        <View style={[styles.row, { justifyContent: "flex-end" }]}>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={onClose}>
            <Text style={styles.ghostText}>{i18n.t("adopt.detach.close")}</Text>
          </Pressable>
        </View>
      </>
    );
  else
    body = (
      <>
        <Card styles={styles} padded>
          <Text style={styles.text}>{i18n.t("adopt.detach.body")}</Text>
          <Text style={[styles.text, { fontWeight: "600" }]}>{i18n.t("adopt.detach.safe")}</Text>
        </Card>
        <View
          style={{
            paddingVertical: 12,
            paddingHorizontal: 14,
            borderRadius: 8,
            borderLeftWidth: 3,
            borderLeftColor: purge ? styles.p.danger : styles.hairline,
            backgroundColor: purge ? styles.p.dangerTint : undefined,
          }}
        >
          <CheckRow
            on={purge}
            label={i18n.t("adopt.detach.purge")}
            note={i18n.t("adopt.detach.purgeHint")}
            danger
            disabled={detach.isPending}
            styles={styles}
            onPress={() => {
              setPurge(!purge);
              setArmed(false);
            }}
          />
        </View>
        <View style={[styles.row, { justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }]}>
          <Pressable accessibilityRole="button" style={styles.ghost} disabled={detach.isPending} onPress={close}>
            <Text style={styles.ghostText}>{i18n.t("adopt.detach.cancel")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            disabled={detach.isPending}
            style={[styles.button, tone.box, detach.isPending ? { opacity: 0.5 } : null]}
            onPress={run}
          >
            <Text style={[styles.buttonText, tone.text]}>{i18n.t(label)}</Text>
          </Pressable>
        </View>
      </>
    );
  return (
    <Modal title={i18n.t("adopt.detach.title", { name: quote(i18n, shown.name) })} open={!!pending} onOpenChange={(next) => (next ? null : close())}>
      <Modal.Content>{body}</Modal.Content>
    </Modal>
  );
}
