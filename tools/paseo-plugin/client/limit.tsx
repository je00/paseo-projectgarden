// 设置「通用」页的并行步骤上限（pg limit）：「本机默认」卡里一行，「按项目设置」一行一个项目（单独设过的在前，同组照项目列表的先后，多了折叠），
// 点哪行都弹同一个编辑框。排序、折叠、认输入、降额提示的判断在 shared/limit.ts，页面怎么拼在 general.tsx。
import { Icon, Modal, SettingsCard, SettingsSection, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  foldLimitProjects,
  type LimitProject,
  type LimitStatus,
  lowersBelowUsed,
  parseLimit,
  sortLimitProjects,
} from "../shared/limit";
import { useProjectSort } from "./adopt";
import { useLimitSet } from "./data";
import { useI18n } from "./i18n";
import { list } from "./i18n/format";
import { problemText } from "./problem";
import type { Styles } from "./style";
import { Tag } from "./tag";

/** 编辑框改哪个：project 为 null 是本机默认。 */
export interface LimitEditing {
  project: string | null;
}

const ROW = { paddingHorizontal: 16, paddingVertical: 11 } as const;

/** 「本机默认」卡里那一行：名字、灰字说明，右边现在的值和箭头。 */
export function LocalLimitRow({
  status,
  styles,
  onPress,
}: {
  status: LimitStatus | null;
  styles: Styles;
  onPress(): void;
}) {
  const i18n = useI18n();
  const muted = styles.muted.color;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status ? i18n.t("general.limit.a11yDefault", { limit: status.default }) : i18n.t("general.limit.label")}
      disabled={!status}
      onPress={onPress}
      style={[ROW, { flexDirection: "row", alignItems: "center", gap: 10 }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.name}>{i18n.t("general.limit.label")}</Text>
        <Text style={styles.small}>{i18n.t("general.limit.hint")}</Text>
      </View>
      <Text style={[styles.name, { fontVariant: ["tabular-nums"] }]}>{status ? String(status.default) : "…"}</Text>
      <Icon name="ChevronRight" size={16} color={muted} />
    </Pressable>
  );
}

function ProjectRow({ project, styles, onPress }: { project: LimitProject; styles: Styles; onPress(): void }) {
  const i18n = useI18n();
  const muted = styles.muted.color;
  if (project.error !== null || project.effective === null) {
    // 读不了的：灰着写原因，不能点
    return (
      <View style={[ROW, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
        <Text style={[styles.nameQuiet, { flexShrink: 0, maxWidth: "45%" }]} numberOfLines={1}>
          {project.name}
        </Text>
        <Text style={[styles.small, { flex: 1, textAlign: "right" }]} numberOfLines={2} selectable>
          {project.error ?? i18n.t("general.limit.readFailed")}
        </Text>
      </View>
    );
  }
  const own = project.override !== null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={i18n.t("general.limit.a11y", {
        name: project.name,
        limit: project.effective,
        own: own ? i18n.t("general.limit.a11yOwn") : "",
        used: project.used ?? 0,
      })}
      onPress={onPress}
      style={[ROW, { flexDirection: "row", alignItems: "center", gap: 10 }]}
    >
      <Text style={styles.name} numberOfLines={1}>
        {project.name}
      </Text>
      <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
        {own ? <Tag text={i18n.t("general.limit.custom")} color={styles.p.accentText} /> : null}
        {project.used ? (
          <Text style={[styles.small, { fontVariant: ["tabular-nums"] }]} numberOfLines={1}>
            {i18n.t("general.limit.used", { count: project.used })}
          </Text>
        ) : null}
        <Text style={[styles.name, { color: own ? styles.text.color : muted, fontVariant: ["tabular-nums"] }]} numberOfLines={1}>
          {i18n.t("general.limit.value", { limit: project.effective })}
        </Text>
      </View>
      <Icon name="ChevronRight" size={16} color={muted} />
    </Pressable>
  );
}

/** 「按项目设置」一组：单独设过的在前，多了折叠（满槽入口跳来的项目在折叠里就先展开）。 */
export function ProjectLimits({
  status,
  pending,
  error,
  focus,
  styles,
  onEdit,
}: {
  status: LimitStatus | null;
  pending: boolean;
  error: string | null;
  focus: string | null;
  styles: Styles;
  onEdit(project: string): void;
}) {
  const i18n = useI18n();
  const [open, setOpen] = useState(false);
  // 先照项目列表的先后（手拖的），再把单独设过的挪到前面（组内先后不变）
  const sorted = sortLimitProjects(useProjectSort()(status?.projects ?? [], (p) => p.id));
  const { shown, hidden } = foldLimitProjects(sorted, open, focus);
  const folds = hidden > 0 || (open && foldLimitProjects(sorted, false, focus).hidden > 0);
  if (!pending && !error && !sorted.length) return null;
  return (
    <SettingsSection title={i18n.t("general.projects")}>
      {pending ? <Text style={styles.muted}>{i18n.t("general.limit.reading")}</Text> : null}
      {shown.length ? (
        <SettingsCard>
          {shown.map((project) => (
            <ProjectRow key={project.id} project={project} styles={styles} onPress={() => onEdit(project.id)} />
          ))}
          {folds ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setOpen(!open)}
              style={[ROW, { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }]}
            >
              <Text style={styles.link}>{hidden ? i18n.t("general.limit.more", { count: hidden }) : i18n.t("general.limit.less")}</Text>
              <Icon name={hidden ? "ChevronDown" : "ChevronUp"} size={14} color={styles.p.accentText} />
            </Pressable>
          ) : null}
        </SettingsCard>
      ) : null}
      {error ? (
        <Text selectable style={styles.warn}>
          {error}
        </Text>
      ) : null}
    </SettingsSection>
  );
}

/** 两处共用的编辑框：标题是项目名（本机默认写「本机默认并行步骤上限」）。 */
export function LimitEditor({
  editing,
  status,
  styles,
  onClose,
}: {
  editing: LimitEditing | null;
  status: LimitStatus | null;
  styles: Styles;
  onClose(): void;
}) {
  const i18n = useI18n();
  const project = editing?.project ? (status?.projects.find((p) => p.id === editing.project) ?? null) : null;
  const shown = editing !== null && status !== null && (editing.project === null || (project !== null && project.effective !== null));
  const title = !editing ? "" : editing.project === null ? i18n.t("general.limit.editor.localTitle") : (project?.name ?? editing.project);
  return (
    <Modal title={title} open={shown} onOpenChange={(next) => (next ? null : onClose())}>
      <Modal.Content>
        {shown && status ? (
          <EditorBody key={editing.project ?? ""} project={project} status={status} styles={styles} onClose={onClose} />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function EditorBody({
  project,
  status,
  styles,
  onClose,
}: {
  /** null 是本机默认。 */
  project: LimitProject | null;
  status: LimitStatus;
  styles: Styles;
  onClose(): void;
}) {
  const i18n = useI18n();
  const toast = useToast();
  const set = useLimitSet();
  const current = project ? (project.effective ?? status.default) : status.default;
  const [text, setText] = useState(String(current));
  const [touched, setTouched] = useState(false);
  const parsed = parseLimit(text);
  const value = parsed.ok ? parsed.value : null;
  const changed = value !== null && value !== current;
  const issue =
    parsed.ok || !touched
      ? null
      : parsed.issue === "empty"
        ? i18n.t("general.limit.editor.empty")
        : i18n.t("general.limit.editor.invalid");
  // 降额提示：项目比它自己进行中的；本机默认比跟着默认的项目各自进行中的
  const lowerOne = project && value !== null && lowersBelowUsed(value, project.used);
  const lowerNames =
    !project && value !== null
      ? status.projects.filter((p) => p.override === null && p.error === null && lowersBelowUsed(value, p.used)).map((p) => p.name)
      : [];
  const revert = project ? project.override !== null : status.default !== status.initial;

  const write = (next: number | null) => {
    if (set.isPending) return;
    const name = project?.name ?? "";
    set.mutate(
      { project: project?.id ?? null, value: next },
      {
        onSuccess: (out) => {
          if (!out.ok) {
            toast.error(
              i18n.t("general.limit.editor.notSaved", {
                error: problemText(i18n, out.error) ?? i18n.t("general.limit.editor.unknownReason"),
              }),
            );
            return;
          }
          const local = out.data?.default ?? status.default;
          const message = !project
            ? i18n.t("general.limit.editor.savedLocal", { limit: next ?? status.initial })
            : next === null
              ? i18n.t("general.limit.editor.reverted", { name, limit: local })
              : i18n.t("general.limit.editor.saved", { name, limit: next });
          toast.show(message, { variant: "success" });
          onClose();
        },
        onError: (caught) => toast.error(i18n.t("general.limit.editor.notSaved", { error: caught.message })),
      },
    );
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 2 }}>
        <Text style={styles.muted}>
          {project
            ? i18n.t("general.limit.editor.localDefault", { limit: status.default })
            : i18n.t("general.limit.editor.initial", { limit: status.initial })}
        </Text>
        {project ? <Text style={styles.muted}>{i18n.t("general.limit.editor.used", { count: project.used ?? 0 })}</Text> : null}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={styles.name}>{i18n.t("general.limit.editor.inputLabel")}</Text>
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next);
            setTouched(true);
          }}
          onBlur={() => setTouched(true)}
          onSubmitEditing={() => (changed && value !== null ? write(value) : setTouched(true))}
          keyboardType="number-pad"
          inputMode="numeric"
          returnKeyType="done"
          selectTextOnFocus
          autoFocus
          accessibilityLabel={i18n.t("general.limit.editor.inputLabel")}
          placeholderTextColor={styles.iconMuted}
          style={[styles.inboxInput, { maxWidth: 160 }, issue ? styles.inboxInputMissing : null]}
        />
        {issue ? <Text style={styles.warn}>{issue}</Text> : null}
        {lowerOne && project ? (
          <Text style={styles.muted}>{i18n.t("general.limit.editor.lower", { count: project.used ?? 0 })}</Text>
        ) : null}
        {lowerNames.length ? (
          <Text style={styles.muted}>{i18n.t("general.limit.editor.lowerProjects", { names: list(i18n, lowerNames) })}</Text>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        {revert ? (
          <Pressable accessibilityRole="button" style={styles.ghost} disabled={set.isPending} onPress={() => write(null)}>
            <Text style={styles.ghostText}>
              {project
                ? i18n.t("general.limit.editor.revertProject")
                : i18n.t("general.limit.editor.revertLocal", { limit: status.initial })}
            </Text>
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" style={styles.ghost} onPress={onClose}>
          <Text style={styles.ghostText}>{i18n.t("general.limit.editor.cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={[styles.button, styles.buttonPrimary, !changed || set.isPending ? { opacity: 0.4 } : null]}
          disabled={!changed || set.isPending}
          onPress={() => value !== null && write(value)}
        >
          <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("general.limit.editor.save")}</Text>
        </Pressable>
      </View>
    </View>
  );
}
