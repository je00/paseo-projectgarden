// 「清理或卸载」确认框（设置「通用」页「本机工具链」第三行打开）：固定清工具链本体（技能、pg 命令、运行期），两个勾选——
// 「同时清理各仓库 Git 钩子」（默认勾）、「同时删除全部本地计划数据」（默认不勾，勾上确认按钮要点两次）；换勾选就让 pg 重列预案
// （pg uninstall --dry-run，重列时先留着上一份）。「会删除」「会保留」默认各折成一行摘要，点开按种类列完整路径，有查不了的自动展开。
// 正文自己滚、按钮栏钉在底下（窄屏是固定高的抽屉，正文撑满；宽屏宿主滚，正文限高）。确认后才执行，清完写结果：有没清掉的逐条列，
// 全成了提示去 Paseo 插件列表移除本插件；没勾清钩子的写「工具链已清理」。
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import { TOOLCHAIN_GUIDE } from "../shared/toolchain";
import { bodyScrollable } from "./confirm";
import { type CleanupOptions, useToolchainCleanup, useToolchainStatus, useUninstallPlan } from "./data";
import { useI18n } from "./i18n";
import { problemText } from "./problem";
import type { Styles } from "./style";
import {
  cleanupHeight,
  cleanupOpen,
  cleanupSummary,
  type CleanupRow,
  groupCleanup,
  groupOf,
  ownHookPaths,
  type PathLine,
} from "./toolchain-options";

type UseToolchainCleanup = typeof useToolchainCleanup;
type Cleanup = ReturnType<UseToolchainCleanup>;
/** 类型参数用别名：跨平台审计不认小写尖括号。 */
type GroupCleanup = typeof groupCleanup;
type Groups = ReturnType<GroupCleanup>;

export function CleanupModal({
  open,
  styles,
  compact,
  onClose,
}: {
  open: boolean;
  styles: Styles;
  compact: boolean;
  onClose(): void;
}) {
  const i18n = useI18n();
  const cleanup = useToolchainCleanup();
  const guide = useSettings(TOOLCHAIN_GUIDE);
  const close = () => {
    // 清理跑着时不让关，免得看不到结果
    if (cleanup.isPending) return;
    cleanup.reset();
    onClose();
  };
  const run = (options: CleanupOptions) =>
    cleanup.mutate(options, {
      // 清过了，项目页不再弹首次安装卡片，只留轻提示
      onSuccess: () => {
        if (guide.status === "ready" || guide.status === "invalid") void guide.save({ skipped: true }, guide.revision);
      },
    });
  return (
    <Modal title={i18n.t("toolchain.confirm.title")} open={open} onOpenChange={(next) => (next ? null : close())}>
      {open ? (
        <CleanupBody cleanup={cleanup} styles={styles} compact={compact} onRun={run} onClose={close} />
      ) : (
        <Modal.Content>{null}</Modal.Content>
      )}
    </Modal>
  );
}

/**
 * 正文和按钮栏（照 client/inbox.tsx）：宽屏交给宿主滚，正文限高自己滚；窄屏宿主是定高的抽屉，正文撑满自己滚。
 * 两种都是按钮栏在正文下面、带上边线，正文再长按钮也在视野里。
 */
function Frame({ compact, styles, body, buttons }: { compact: boolean; styles: Styles; body: ReactNode; buttons: ReactNode }) {
  const windowHeight = useWindowDimensions().height;
  const bar = (pad: number) => (
    <View
      style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 8, paddingHorizontal: pad, paddingTop: 12, paddingBottom: pad ? 12 : 0, borderTopWidth: 1, borderTopColor: styles.hairline }}
    >
      {buttons}
    </View>
  );
  if (bodyScrollable(Platform.OS, compact))
    return (
      <Modal.Content>
        <ScrollView style={{ maxHeight: cleanupHeight(windowHeight), flexGrow: 0 }} contentContainerStyle={{ gap: 14 }}>
          {body}
        </ScrollView>
        {bar(0)}
      </Modal.Content>
    );
  return (
    <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 24, gap: 14 }}>
        {body}
      </ScrollView>
      {bar(24)}
    </Modal.Content>
  );
}

function CleanupBody({
  cleanup,
  styles,
  compact,
  onRun,
  onClose,
}: {
  cleanup: Cleanup;
  styles: Styles;
  compact: boolean;
  onRun(options: CleanupOptions): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const [cleanHooks, setCleanHooks] = useState(true);
  const [purge, setPurge] = useState(false);
  const [armed, setArmed] = useState(false);
  const [openRemove, setOpenRemove] = useState(null as boolean | null);
  const [openKeep, setOpenKeep] = useState(null as boolean | null);
  const options = { purgeData: purge, keepHooks: !cleanHooks };
  const finished = cleanup.isSuccess || cleanup.isError;
  const plan = useUninstallPlan(options, !cleanup.isPending && !finished);
  const own = ownHookPaths(useToolchainStatus().data?.data ?? null);
  if (finished) return <Outcome cleanHooks={cleanHooks} cleanup={cleanup} styles={styles} compact={compact} onClose={onClose} />;

  const data = plan.data?.data ?? null;
  const loadError = problemText(i18n, plan.data?.error) ?? plan.error?.message ?? null;
  const removes = data ? groupCleanup([...data.remove, ...data.edit]) : [];
  // 保留的原因：本地数据、不清钩子时本插件装的 Git 钩子由界面写，其余（外部钩子的「外部已有」）照 pg 给的
  const why = (row: CleanupRow) => {
    const group = groupOf(row.kind);
    if (group === "data" && !options.purgeData) return i18n.t("toolchain.confirm.keepData");
    if (options.keepHooks && (group === "legacy" || (group === "hooks" && own.has(row.path)))) return i18n.t("toolchain.confirm.keepHooks");
    return row.reason;
  };
  const keeps = data ? groupCleanup(data.keep, why) : [];
  const errorCount = data?.errors?.length ?? 0;
  const errors = errorCount ? groupCleanup(data?.errors ?? []) : [];
  const ready = data !== null && removes.length > 0 && !plan.isFetching;
  const danger = styles.p.dangerText;
  const press = () => {
    if (options.purgeData && !armed) setArmed(true);
    else onRun(options);
  };
  // 只清工具是主操作；连数据一起删是危险操作：头一下危险色淡底，要点第二下时危险色实底
  const tone = !options.purgeData
    ? { box: styles.buttonPrimary, text: styles.buttonPrimaryText }
    : armed
      ? { box: styles.buttonDangerArmed, text: styles.buttonDangerArmedText }
      : { box: styles.buttonDanger, text: styles.buttonDangerText };
  const label = cleanup.isPending
    ? "toolchain.confirm.running"
    : armed
      ? "toolchain.confirm.runAgain"
      : options.purgeData
        ? "toolchain.confirm.runPurge"
        : "toolchain.confirm.run";
  const removeOpen = cleanupOpen(openRemove, errorCount);
  const keepOpen = cleanupOpen(openKeep, errorCount);
  const body = (
    <>
      <Text style={styles.small}>{i18n.t("toolchain.confirm.fixed")}</Text>
      <Check
        checked={cleanHooks}
        label={i18n.t("toolchain.confirm.cleanHooks")}
        hint={i18n.t("toolchain.confirm.cleanHooksHint")}
        disabled={cleanup.isPending}
        styles={styles}
        onToggle={() => {
          setCleanHooks(!cleanHooks);
          setArmed(false);
        }}
      />
      <Check
        checked={purge}
        danger
        label={i18n.t("toolchain.confirm.purge")}
        hint={i18n.t("toolchain.confirm.purgeHint")}
        disabled={cleanup.isPending}
        styles={styles}
        onToggle={() => {
          setPurge(!purge);
          setArmed(false);
        }}
      />
      {plan.isFetching && !data ? <Text style={styles.muted}>{i18n.t("toolchain.confirm.loading")}</Text> : null}
      {loadError ? (
        <Text selectable style={styles.warn}>
          {i18n.t("toolchain.confirm.loadFailed", { error: loadError })}
        </Text>
      ) : null}
      {data && !removes.length ? <Text style={styles.text}>{i18n.t("toolchain.confirm.nothing")}</Text> : null}
      {removes.length ? (
        <Part title={i18n.t("toolchain.confirm.remove")} groups={removes} open={removeOpen} styles={styles} onToggle={() => setOpenRemove(!removeOpen)} />
      ) : null}
      {errors.length ? <Part title={i18n.t("toolchain.confirm.errors")} groups={errors} open styles={styles} color={danger} /> : null}
      {keeps.length ? (
        <Part title={i18n.t("toolchain.confirm.keep")} groups={keeps} open={keepOpen} styles={styles} onToggle={() => setOpenKeep(!keepOpen)} />
      ) : null}
    </>
  );
  const buttons = (
    <>
      <Pressable accessibilityRole="button" style={styles.ghost} disabled={cleanup.isPending} onPress={onClose}>
        <Text style={styles.ghostText}>{i18n.t("toolchain.confirm.cancel")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLiveRegion="polite"
        accessibilityState={{ disabled: !ready || cleanup.isPending, busy: cleanup.isPending }}
        style={[styles.button, tone.box, !ready || cleanup.isPending ? { opacity: 0.5 } : null]}
        disabled={!ready || cleanup.isPending}
        onPress={press}
      >
        <Text style={[styles.buttonText, tone.text]}>{i18n.t(label)}</Text>
      </Pressable>
    </>
  );
  return <Frame compact={compact} styles={styles} body={body} buttons={buttons} />;
}

/** 一个勾选：方框、标题、说明；danger 勾上时用危险色（删数据）。 */
function Check({
  checked,
  label,
  hint,
  danger,
  disabled,
  styles,
  onToggle,
}: {
  checked: boolean;
  label: string;
  hint: string;
  danger?: boolean;
  disabled: boolean;
  styles: Styles;
  onToggle(): void;
}) {
  const p = styles.p;
  const [on, mark] = danger ? [p.danger, p.dangerOnSolid] : [p.accent, p.accentForeground];
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
    >
      <View style={[styles.check, checked ? { borderColor: on, backgroundColor: on } : null]}>
        {checked ? <Icon name="Check" size={10} color={mark} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.name, checked && danger ? { color: p.dangerText, fontWeight: "600" } : null]}>{label}</Text>
        <Text style={styles.small}>{hint}</Text>
      </View>
    </Pressable>
  );
}

/**
 * 「会删除」「会保留」「查不了」一段。能折的（给了 onToggle）：标题后面写几项，收着时下面一行各组几项，点标题展开各组的完整路径；
 * 「查不了」不折，一直列着。
 */
function Part({
  title,
  groups,
  open,
  styles,
  color,
  onToggle,
}: {
  title: string;
  groups: Groups;
  open: boolean;
  styles: Styles;
  color?: string;
  onToggle?(): void;
}) {
  const i18n = useI18n();
  const summary = cleanupSummary(groups);
  const heading = (
    <View style={[styles.row, { gap: 6 }]}>
      {onToggle ? <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.muted.color} /> : null}
      <Text style={[styles.name, { fontWeight: "600" }, color ? { color } : null]}>
        {`${title}${i18n.t("common.punct.paren", { text: i18n.t("toolchain.confirm.summary", { count: summary.count }) })}`}
      </Text>
    </View>
  );
  return (
    <View style={{ gap: 8 }}>
      {onToggle ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle} style={{ gap: 2 }}>
          {heading}
          {open ? null : (
            <Text style={[styles.small, { paddingLeft: 20 }]}>
              {summary.groups
                .map((entry) => `${i18n.t(`toolchain.confirm.group.${entry.group}`)} ${entry.count}`)
                .join(" · ")}
            </Text>
          )}
        </Pressable>
      ) : (
        heading
      )}
      {open
        ? groups.map((entry) => (
            <Group key={entry.group} title={i18n.t(`toolchain.confirm.group.${entry.group}`)} count={entry.count} lines={entry.lines} styles={styles} />
          ))
        : null}
    </View>
  );
}

/** 一组：组名（条数），下面一行一个目录；同目录的几项并在一行，原因都一样时只在组名下写一次。 */
function Group({ title, count, lines, styles }: { title: string; count: number; lines: PathLine[]; styles: Styles }) {
  const i18n = useI18n();
  const common = lines.every((line) => line.reason === lines[0].reason) ? lines[0].reason : undefined;
  return (
    <View style={{ gap: 4, paddingLeft: 10 }}>
      <Text style={[styles.small, { fontWeight: "600" }]}>
        {`${title}${i18n.t("common.punct.paren", { text: String(count) })}`}
      </Text>
      {common ? <Text style={styles.small}>{common}</Text> : null}
      {lines.map((line, index) => (
        <View key={`${line.dir}-${index}`} style={{ gap: 1 }}>
          <Text selectable style={styles.pathText}>
            {line.dir}
          </Text>
          {line.names.length ? (
            <Text selectable style={[styles.pathText, { paddingLeft: 12 }]}>
              {line.names.join(" · ")}
            </Text>
          ) : null}
          {line.reason && !common ? <Text style={styles.small}>{line.reason}</Text> : null}
        </View>
      ))}
    </View>
  );
}

/** 清完：调用本身失败写原因；有没清掉的逐条列；全成了写去 Paseo 移除插件（没勾清钩子写「工具链已清理」）。 */
function Outcome({
  cleanHooks,
  cleanup,
  styles,
  compact,
  onClose,
}: {
  cleanHooks: boolean;
  cleanup: Cleanup;
  styles: Styles;
  compact: boolean;
  onClose(): void;
}) {
  const i18n = useI18n();
  const out = cleanup.data;
  const thrown = cleanup.error?.message ?? (out && !out.data ? (problemText(i18n, out.error) ?? null) : null);
  const failed = out?.data?.failed ?? [];
  const body = thrown ? (
    <Text selectable style={styles.warn}>
      {i18n.t("toolchain.confirm.runFailed", { error: thrown })}
    </Text>
  ) : failed.length ? (
    <>
      <Text style={[styles.text, { color: styles.p.dangerText }]}>{i18n.t("toolchain.confirm.failed", { count: failed.length })}</Text>
      {groupCleanup(failed).map((entry) => (
        <Group key={entry.group} title={i18n.t(`toolchain.confirm.group.${entry.group}`)} count={entry.count} lines={entry.lines} styles={styles} />
      ))}
    </>
  ) : (
    <Text style={styles.text}>{i18n.t(cleanHooks ? "toolchain.confirm.done" : "toolchain.confirm.doneToolchain")}</Text>
  );
  const buttons = (
    <Pressable accessibilityRole="button" style={styles.ghost} onPress={onClose}>
      <Text style={styles.ghostText}>{i18n.t("toolchain.confirm.close")}</Text>
    </Pressable>
  );
  return <Frame compact={compact} styles={styles} body={body} buttons={buttons} />;
}
