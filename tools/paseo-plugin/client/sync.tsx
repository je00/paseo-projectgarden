// 计划同步的界面（接入项目在 client/adopt.tsx）：
// - 项目页最上面一组「计划同步」：同步冲突（冲突文件、重试、派会话处理）、待同步（立即同步）、同步失败（原话、去设置），
//   仅存本机和同步正常的不画（shared/sync.ts 的 syncBanner）；
// - 设置 → 插件 → Project Garden →「计划同步」：「本机默认」一组是确认的私有仓默认开启同步，「按项目设置」一组选项目、定它的计划放哪
//   （三档、可见性提示、私有远端的地址），最后一项「取消接入这个项目」（确认框照 client/adopt.tsx DetachModal）。
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import {
  confirmOrigin,
  PLAN_REF,
  pickSync,
  type PlanSync,
  saveCustom,
  SYNC_MODES,
  type SyncMode,
  type SyncOutcome,
  type SyncBanner,
  syncBanner,
} from "../shared/sync";
import type { Layers } from "../shared/board";
import { DetachModal, useProjectSort } from "./adopt";
import { useBoard, useProjectLanguage, useSyncDefault, useSyncPush, useSyncSetRpc } from "./data";
import { openSettingsTab } from "./models";
import { ActionButton, Group, useBoardContext } from "./parts";
import { makeStyles, type Styles } from "./style";
import { type I18n, useI18n } from "./i18n";
import { clock } from "./i18n/format";
import { TEMPLATE_LANG_NATIVE } from "./i18n/native";
import { problemText } from "./problem";
import { bannerStatus, syncHint, syncLabel, visibilityText } from "./texts";

export const SYNC_SETTINGS = "sync";

// 项目页的「设置」打开这一页时先记下看哪个项目，这一页挂上时取走（跟模型表一个办法）
let pendingProject: string | null = null;

export function openSyncSettings(project: string | null): void {
  pendingProject = project;
  openSettingsTab(SYNC_SETTINGS);
}

// ---------- 项目页上的一组、总览行上的标记 ----------

/** 这个项目的计划同步出了什么事，没事是 null。 */
export function bannerOf(data: Layers, project: string): SyncBanner {
  return syncBanner(data.projects.find((p) => p.id === project)?.plan_sync);
}

/** 总览一行名字旁边：同步冲突、待同步、同步失败，没事不画。 */
export function SyncMark({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const banner = bannerOf(data, project);
  if (!banner) return null;
  const tone = banner.kind === "pending" ? styles.p.accentText : styles.p.warningText;
  return <Text style={[styles.small, { color: tone, fontWeight: "600" }]}>{bannerStatus(i18n, banner.kind)}</Text>;
}

/** 文件名一个一块，排不下折行。 */
function Files({ files, styles }: { files: string[]; styles: Styles }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {files.map((file) => (
        <View key={file} style={[styles.chip, { maxWidth: "100%" }]}>
          <Text selectable style={styles.chipText}>
            {file}
          </Text>
        </View>
      ))}
    </View>
  );
}

function SmallButton({
  label,
  busy,
  onPress,
  styles,
  quiet,
}: {
  label: string;
  busy?: boolean;
  onPress(): void;
  styles: Styles;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!busy, busy: !!busy }}
      disabled={busy}
      style={[quiet ? [styles.ghost, { paddingVertical: 5 }] : [styles.button, styles.buttonPrimary], busy ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        onPress();
      }}
    >
      <Text style={quiet ? styles.ghostText : [styles.buttonText, styles.buttonPrimaryText]}>{label}</Text>
    </Pressable>
  );
}

/** 项目页最上面：计划同步有事才画。 */
export function SyncGroup({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const toast = useToast();
  const push = useSyncPush();
  const banner = bannerOf(data, project);
  if (!banner) return null;
  const conflict = banner.kind === "conflict";
  const tone = banner.kind === "pending" ? styles.p.accentText : styles.p.warningText;
  const title = i18n.t("nav.settings.sync");
  const summary =
    banner.kind === "conflict"
      ? i18n.t("sync.group.conflict", { count: banner.files.length })
      : banner.kind === "pending"
        ? i18n.t("sync.group.pending", { count: banner.count })
        : i18n.t("sync.group.failed");
  const failed = (reason: string) => toast.error(i18n.t("sync.group.syncFailed", { reason }));
  const run = () =>
    push.mutate(project, {
      onSuccess: (result) =>
        result.ok
          ? toast.show(i18n.t("sync.group.synced"), { variant: "success" })
          : failed(problemText(i18n, result.error) ?? i18n.t("sync.unknownReason")),
      onError: (error) => failed(error.message),
    });
  const buttons = (
    <View style={{ flexDirection: "row", gap: 8 }}>
      {banner.kind === "failed" ? (
        <SmallButton label={i18n.t("sync.group.settings")} quiet styles={styles} onPress={() => openSyncSettings(project)} />
      ) : (
        <SmallButton
          label={i18n.t(conflict ? "sync.group.retry" : "sync.group.sync")}
          busy={push.isPending}
          styles={styles}
          quiet={conflict}
          onPress={run}
        />
      )}
      {conflict ? <ActionButton action={{ id: "sync" }} project={project} where={title} /> : null}
    </View>
  );
  return (
    <Group title={title} dot={banner.kind === "pending" ? "blue" : "orange"}>
      <View style={[styles.cardRow, { gap: 8 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={[styles.status, { color: tone, fontWeight: "600" }]}>{bannerStatus(i18n, banner.kind)}</Text>
          <Text style={[styles.muted, { flex: 1, minWidth: 120 }]}>{summary}</Text>
          {buttons}
        </View>
        {conflict && banner.files.length ? <Files files={banner.files} styles={styles} /> : null}
        {banner.error ? (
          <Text selectable numberOfLines={6} style={styles.small}>
            {banner.error}
          </Text>
        ) : null}
      </View>
    </Group>
  );
}

// ---------- 设置页 ----------

/** 现在的同步目标写一行：哪一档（私有远端带地址和引用）、可见性、待同步、上次同步。 */
function stateLine(i18n: I18n, sync: PlanSync): string {
  const where =
    sync.mode === "custom"
      ? `${syncLabel(i18n, "custom")} ${sync.url ?? ""}${sync.ref && sync.ref !== PLAN_REF ? ` ${sync.ref}` : ""}`
      : syncLabel(i18n, sync.mode);
  return [
    i18n.t("sync.settings.now", { where }),
    sync.mode === "origin" ? visibilityText(i18n, sync.visibility) : null,
    sync.conflict
      ? bannerStatus(i18n, "conflict")
      : sync.pending_commits
        ? i18n.t("sync.settings.pending", { count: sync.pending_commits })
        : null,
    sync.last_synced_at ? i18n.t("sync.settings.syncedAt", { time: clock(i18n, sync.last_synced_at) }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

interface Draft {
  url: string;
  ref: string;
}

function GlobalSection({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const { read, write } = useSyncDefault();
  const on = read.data?.on ?? false;
  const error = problemText(i18n, write.data?.error ?? read.data?.error);
  return (
    <SettingsSection title={i18n.t("sync.settings.all")}>
      <SettingsCard>
        <SettingsSwitch
          label={i18n.t("sync.settings.privateDefault")}
          hint={i18n.t("sync.settings.privateDefaultHint")}
          value={on}
          disabled={read.isPending || write.isPending}
          error={error}
          onValueChange={(next) =>
            write.mutate(next, {
              onError: (caught) => toast.error(i18n.t("sync.settings.changeFailed", { reason: caught.message })),
            })
          }
        />
      </SettingsCard>
      {read.error ? (
        <Text style={styles.warn}>{i18n.t("sync.settings.readFailed", { reason: read.error.message })}</Text>
      ) : null}
    </SettingsSection>
  );
}

export function SyncSettings({ theme, layout }: PluginSurfaceProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const toast = useToast();
  const set = useSyncSetRpc();
  const board = useBoard();
  // 下拉照项目列表的先后（手拖的）
  const managed = useProjectSort()(
    (board.data?.data?.projects ?? []).filter((p) => p.plan_sync),
    (p) => p.id,
  );
  const [picked, setPicked] = useState(() => {
    const wanted = pendingProject;
    pendingProject = null;
    return wanted;
  });
  const project = managed.find((p) => p.id === picked) ?? managed[0];
  const sync = project?.plan_sync ?? null;
  const [draft, setDraft] = useState(null as Draft | null);
  const [ask, setAsk] = useState(null as string | null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null as string | null);
  const [detaching, setDetaching] = useState(null as { project: string; name: string } | null);

  const settle = async (work: Promise<SyncOutcome>, done?: string) => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await work;
      if (outcome.kind === "ask") setAsk(outcome.visibility);
      else if (outcome.kind === "error") setError(problemText(i18n, outcome.error) ?? i18n.t("shared.sync.unknownError"));
      else if (outcome.kind === "done") {
        setDraft(null);
        await board.refetch();
        if (done) toast.show(done, { variant: "success" });
      }
      return outcome;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const choose = (mode: SyncMode) => {
    if (!project || !sync) return;
    setError(null);
    if (mode === "custom") {
      setDraft({ url: sync.url ?? "", ref: sync.mode === "custom" && sync.ref !== PLAN_REF ? (sync.ref ?? "") : "" });
      return;
    }
    setDraft(null);
    if (mode === sync.mode) return;
    void settle(pickSync(set, project.id, mode), i18n.t("sync.settings.moved", { mode: syncLabel(i18n, mode) }));
  };

  const shown: SyncMode = draft ? "custom" : (sync?.mode ?? "local");
  return (
    <View>
      <GlobalSection styles={styles} />
      <SettingsSection title={i18n.t("sync.settings.one")}>
        {!managed.length ? (
          <Text style={styles.muted}>
            {board.isPending ? i18n.t("common.load.loading") : i18n.t("sync.settings.empty")}
          </Text>
        ) : (
          <SettingsCard>
            <SettingsSelect
              label={i18n.t("common.noun.project")}
              value={project?.id ?? ""}
              options={managed.map((p) => ({ label: p.name, value: p.id }))}
              onValueChange={(id) => {
                setPicked(id);
                setDraft(null);
                setError(null);
              }}
            />
            <SettingsSelect
              label={i18n.t("sync.settings.where")}
              value={shown}
              options={SYNC_MODES.map((m) => ({ label: syncLabel(i18n, m), value: m }))}
              hint={syncHint(i18n, shown)}
              disabled={busy}
              onValueChange={choose}
            />
            {draft ? (
              <View key={project?.id}>
                <SettingsInput
                  label={i18n.t("sync.settings.url")}
                  initialValue={draft.url}
                  placeholder={i18n.t("sync.settings.urlPlaceholder")}
                  onChangeText={(url) => setDraft((d) => (d ? { ...d, url } : d))}
                />
                <SettingsInput
                  label={i18n.t("sync.settings.ref")}
                  hint={i18n.t("sync.settings.refHint", { ref: PLAN_REF })}
                  initialValue={draft.ref}
                  placeholder={PLAN_REF}
                  onChangeText={(ref) => setDraft((d) => (d ? { ...d, ref } : d))}
                />
                <SettingsAction
                  label={i18n.t("sync.settings.saveCustom")}
                  actionLabel={i18n.t("sync.settings.save")}
                  disabled={busy || !draft.url.trim()}
                  onPress={() =>
                    project && void settle(saveCustom(set, project.id, draft.url.trim(), draft.ref), i18n.t("sync.settings.saved"))
                  }
                />
              </View>
            ) : null}
            {project ? <TemplateLanguage project={project.id} language={project.language ?? null} /> : null}
            {project ? (
              <SettingsAction
                label={i18n.t("adopt.detach.settingsLabel")}
                hint={i18n.t("adopt.detach.settingsHint")}
                actionLabel={i18n.t("adopt.detach.link")}
                disabled={busy}
                onPress={() => setDetaching({ project: project.id, name: project.name })}
              />
            ) : null}
          </SettingsCard>
        )}
        {sync ? <Text style={styles.small}>{stateLine(i18n, sync)}</Text> : null}
        {error ? (
          <Text selectable style={styles.warn}>
            {error}
          </Text>
        ) : sync?.last_error ? (
          <Text selectable style={styles.warn}>
            {i18n.t("sync.settings.lastError", { error: sync.last_error })}
          </Text>
        ) : null}
      </SettingsSection>
      <DetachModal pending={detaching} styles={styles} onClose={() => setDetaching(null)} />
      <VisibilityModal
        visibility={ask}
        busy={busy}
        styles={styles}
        onCancel={() => setAsk(null)}
        onCustom={() => {
          setAsk(null);
          if (sync) setDraft({ url: sync.url ?? "", ref: "" });
        }}
        onConfirm={() => {
          setAsk(null);
          if (project) void settle(confirmOrigin(set, project.id), i18n.t("sync.settings.moved", { mode: syncLabel(i18n, "origin") }));
        }}
      />
    </View>
  );
}

/** 项目模板语言（托管配置的 language）：两项写自称；改了服务端改配置、推上、重算看板。 */
function TemplateLanguage({ project, language }: { project: string; language: "en" | "zh" | null }) {
  const i18n = useI18n();
  const change = useProjectLanguage();
  const [error, setError] = useState(null as string | null);
  // 换了项目，上一个项目的出错不留着
  const [shownFor, setShownFor] = useState(project);
  if (shownFor !== project) {
    setShownFor(project);
    setError(null);
  }
  const options = (["en", "zh"] as const).map((value) => ({ value, label: TEMPLATE_LANG_NATIVE[value] }));
  return (
    <SettingsSelect<"en" | "zh" | "">
      label={i18n.t("sync.settings.language")}
      hint={i18n.t(language ? "sync.settings.languageHint" : "sync.settings.languageUnset")}
      value={change.isPending ? change.variables.language : (language ?? "")}
      options={options}
      disabled={change.isPending}
      error={error}
      onValueChange={(next) => {
        if (!next || next === language) return;
        setError(null);
        change.mutate(
          { project, language: next },
          {
            onSuccess: (result) =>
              result.ok ? null : setError(problemText(i18n, result.error) ?? i18n.t("problem.language-set-failed")),
            onError: (caught) => setError(caught.message),
          },
        );
      }}
    />
  );
}

/** 代码仓库公开或看不出：开项目仓库同步前问一句，取消什么也不改。 */
function VisibilityModal({
  visibility,
  busy,
  styles,
  onCancel,
  onCustom,
  onConfirm,
}: {
  visibility: string | null;
  busy: boolean;
  styles: Styles;
  onCancel(): void;
  onCustom(): void;
  onConfirm(): void;
}) {
  const i18n = useI18n();
  return (
    <Modal title={i18n.t("sync.visibility.title")} open={visibility !== null} onOpenChange={(next) => (next ? null : onCancel())}>
      <Modal.Content>
        <Text style={styles.text}>{i18n.t("sync.visibility.sentence", { text: visibilityText(i18n, visibility) })}</Text>
        <Text style={styles.muted}>{i18n.t("sync.visibility.body", { ref: PLAN_REF })}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={onCancel}>
            <Text style={styles.ghostText}>{i18n.t("sync.visibility.cancel")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={onCustom}>
            <Text style={styles.ghostText}>{i18n.t("sync.visibility.useCustom")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[styles.button, styles.buttonPrimary, busy ? { opacity: 0.5 } : null]}
            disabled={busy}
            onPress={onConfirm}
          >
            <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("sync.visibility.confirm")}</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
