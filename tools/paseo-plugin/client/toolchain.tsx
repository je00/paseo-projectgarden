// 项目页顶上的工具链引导：没装、没跳过时一张首次安装卡片（列清会写到哪里，可勾掉代理目录），跳过了或需要修复时一行轻提示；
// 派会话确认框里没装时的提醒和原地安装（client/dispatch.tsx 挂）。什么时候出什么在 toolchain-options.ts 的 guideView。
// 页顶一行（HintRow）、确认框里的提醒（WarnRow）和小按钮也给看板工具的提示（client/hosttools.tsx）用。
// 「先跳过」存在 host 级设置 TOOLCHAIN_GUIDE（移除插件时 Paseo 连它一起删）；装没装、勾掉的目录由 pg 记。
import { useSettings } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { TOOLCHAIN_GUIDE, type ToolchainInventory } from "../shared/toolchain";
import { Card, CardHead } from "./card";
import { useToolchainInstall, useToolchainStatus } from "./data";
import { GENERAL_SETTINGS } from "./general";
import { type I18n, useI18n } from "./i18n";
import { openSettingsTab } from "./models";
import { problemText } from "./problem";
import type { Styles } from "./style";
import { cardPlan, type CardPlan, guideView, installDirectories } from "./toolchain-options";

type Path = string;

/** 一次安装没成的原因：服务端回的，或调用本身抛的。 */
type UseToolchainInstall = typeof useToolchainInstall;

function installError(i18n: I18n, install: ReturnType<UseToolchainInstall>): string | null {
  const why = problemText(i18n, install.data?.error) ?? install.error?.message ?? null;
  return why ? i18n.t("toolchain.card.failed", { error: why }) : null;
}

/** 装好了提示一句；没成的原因由调用的地方原地写。 */
function useInstall() {
  const i18n = useI18n();
  const toast = useToast();
  const install = useToolchainInstall();
  const run = (directories?: string[]) =>
    install.mutate(directories ? { directories } : {}, {
      onSuccess: (out) => {
        if (!out.error) toast.show(i18n.t("toolchain.card.installed"), { variant: "success" });
      },
    });
  return { install, run, error: installError(i18n, install) };
}

/** 项目页顶栏下面：卡片、轻提示或什么都不出。 */
export function ToolchainGuide({ styles }: { styles: Styles }) {
  const status = useToolchainStatus();
  const guide = useSettings(TOOLCHAIN_GUIDE);
  // 点了「先跳过」先藏起来，不等设置存好（存不上这次也不再出）
  const [skippedNow, setSkippedNow] = useState(false);
  const inventory = status.data?.data ?? null;
  const saved = guide.status === "ready" ? guide.values.skipped : guide.status === "loading" ? null : false;
  const view = guideView(inventory, skippedNow || saved);
  const skip = () => {
    setSkippedNow(true);
    if (guide.status === "ready" || guide.status === "invalid") void guide.save({ skipped: true }, guide.revision);
  };
  if (view.card && inventory) return <FirstCard inventory={inventory} windowsBin={status.data?.windowsBin} styles={styles} onSkip={skip} />;
  if (view.hint) return <ToolchainHint kind={view.hint} styles={styles} />;
  return null;
}

export function WindowsToolchainGuide({ path, styles }: { path: string; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const copy = () => {
    void copyText(path).then(
      () => toast.show(i18n.t("toolchain.windows.copied"), { variant: "success" }),
      () => toast.error(i18n.t("toolchain.windows.copyFailed")),
    );
  };
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.small}>{i18n.t("toolchain.windows.path")}</Text>
      <Text selectable style={styles.pathText}>{path}</Text>
      <View style={{ alignSelf: "flex-start" }}>
        <MiniButton label={i18n.t("toolchain.windows.copy")} busy={false} styles={styles} onPress={copy} />
      </View>
      <Text style={styles.small}>{i18n.t("toolchain.windows.cleanup")}</Text>
    </View>
  );
}

function FirstCard({ inventory, windowsBin, styles, onSkip }:
  { inventory: ToolchainInventory; windowsBin?: string | null; styles: Styles; onSkip(): void }) {
  const i18n = useI18n();
  const { install, run, error } = useInstall();
  const plan = useMemo(() => cardPlan(inventory), [inventory]);
  const [open, setOpen] = useState(false);
  const [unchecked, setUnchecked] = useState(() => new Set() as Set<Path>);
  const directories = installDirectories(plan, unchecked);
  const flip = (path: Path) =>
    setUnchecked((now) => {
      const next = new Set(now);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const busy = install.isPending;
  return (
    <View style={{ paddingHorizontal: styles.pad, paddingTop: 12 }}>
      <Card styles={styles} padded style={{ maxWidth: 760, gap: 10 }}>
        <CardHead styles={styles} title={i18n.t("toolchain.card.title")} />
        <Text style={styles.text}>{i18n.t("toolchain.card.body")}</Text>
        {windowsBin ? <WindowsToolchainGuide path={windowsBin} styles={styles} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={[styles.row, { gap: 4, alignSelf: "flex-start" }]}
        >
          <Text style={[styles.link, { fontSize: 13 }]}>{i18n.t("toolchain.card.details")}</Text>
          <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={styles.p.accentText} />
        </Pressable>
        {open ? <Targets plan={plan} unchecked={unchecked} styles={styles} onFlip={flip} /> : null}
        {directories === null ? <Text style={styles.warn}>{i18n.t("toolchain.card.noneSelected")}</Text> : null}
        {error ? (
          <Text selectable style={styles.warn}>
            {error}
          </Text>
        ) : null}
        <View style={[styles.row, { justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }]}>
          <Pressable accessibilityRole="button" style={styles.ghost} disabled={busy} onPress={onSkip}>
            <Text style={styles.ghostText}>{i18n.t("toolchain.card.skip")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[styles.button, styles.buttonPrimary, busy || directories === null ? { opacity: 0.5 } : null]}
            disabled={busy || directories === null}
            onPress={() => run(directories ?? undefined)}
          >
            <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t(busy ? "toolchain.card.installing" : "toolchain.card.install")}</Text>
          </Pressable>
        </View>
      </Card>
    </View>
  );
}

function Group({ title, styles, children }: { title: string; styles: Styles; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.small, { fontWeight: "600" }]}>{title}</Text>
      {children}
    </View>
  );
}

/** 展开的明细：每个代理技能目录一行带勾选（技能全由外部安装的不能勾），pg 入口，运行期目录。 */
function Targets({
  plan,
  unchecked,
  styles,
  onFlip,
}: {
  plan: CardPlan;
  unchecked: ReadonlySet<Path>;
  styles: Styles;
  onFlip(path: Path): void;
}) {
  const i18n = useI18n();
  return (
    <View style={{ gap: 12 }}>
      <Group title={i18n.t("toolchain.card.skills")} styles={styles}>
        {plan.dirs.map((dir) => {
          const can = dir.writes.length > 0;
          const on = can && !unchecked.has(dir.path);
          return (
            <Pressable
              key={dir.path}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: !can }}
              accessibilityLabel={dir.path}
              disabled={!can}
              onPress={() => onFlip(dir.path)}
              style={[styles.row, { alignItems: "flex-start", gap: 8 }]}
            >
              <View style={[styles.check, on ? styles.checkOn : null, can ? null : { opacity: 0.4 }]}>
                {on ? <Icon name="Check" size={10} color={styles.p.accentForeground} /> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text selectable style={styles.pathText}>
                  {dir.path}
                </Text>
                {dir.writes.length ? <Text style={styles.small}>{dir.writes.join(" · ")}</Text> : null}
                {dir.kept.length ? (
                  <Text style={styles.small}>{i18n.t("toolchain.card.kept", { names: dir.kept.join(" · ") })}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </Group>
      <Group title={i18n.t("toolchain.card.pg")} styles={styles}>
        {plan.pg.map((entry) => (
          <View key={entry.path} style={{ gap: 2 }}>
            <Text selectable style={styles.pathText}>
              {entry.path}
            </Text>
            {entry.kept ? <Text style={styles.small}>{i18n.t("toolchain.card.keptPath")}</Text> : null}
          </View>
        ))}
      </Group>
      <Group title={i18n.t("toolchain.card.runtime")} styles={styles}>
        <Text selectable style={styles.pathText}>
          {plan.runtime}
        </Text>
      </Group>
    </View>
  );
}

/** 页顶一行：圆点、一句、几个动作（children），一句下面可接一行小字（note）和报错。工具链引导和看板工具的提示（client/hosttools.tsx）共用。 */
export function HintRow({
  dot,
  text,
  note,
  error,
  styles,
  children,
}: {
  dot: string;
  text: string;
  note?: string;
  error: string | null;
  styles: Styles;
  children?: ReactNode;
}) {
  return (
    <View
      style={{
        paddingHorizontal: styles.pad,
        paddingVertical: 6,
        gap: 2,
        borderBottomWidth: 1,
        borderBottomColor: styles.rule.backgroundColor,
      }}
    >
      <View style={[styles.row, { gap: 10, flexWrap: "wrap" }]}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} />
        <Text style={[styles.text, { flex: 1, fontSize: 13, lineHeight: 20 }]}>{text}</Text>
        {children}
      </View>
      {note ? (
        <Text selectable style={[styles.small, { paddingLeft: 16 }]}>
          {note}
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

/** 页顶和确认框里的小按钮：进行中换字、不能再点。 */
export function MiniButton({ label, busy, styles, onPress }: { label: string; busy: boolean; styles: Styles; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" style={styles.miniButton} disabled={busy} onPress={onPress}>
      <Text style={[styles.miniButtonText, busy ? styles.miniButtonBusy : null]}>{label}</Text>
    </Pressable>
  );
}

/** 确认框原因行下面的提醒：警告色一句、几个动作，下面可接一行小字和报错。 */
export function WarnRow({ text, note, error, styles, children }: { text: string; note?: string; error: string | null; styles: Styles; children?: ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.row, { gap: 10, flexWrap: "wrap" }]}>
        <Text style={{ color: styles.p.warningText, fontSize: 13, lineHeight: 19, flex: 1, minWidth: 200 }}>{text}</Text>
        {children}
      </View>
      {note ? (
        <Text selectable style={styles.small}>
          {note}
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

/** 工具链那一行：没装给「安装」「去设置」，需要修复只给「去设置」（那里看得到哪坏了）。 */
function ToolchainHint({ kind, styles }: { kind: "absent" | "repair"; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const { install, run, error } = useInstall();
  return (
    <HintRow
      dot={kind === "absent" ? styles.p.accent : styles.p.warning}
      text={i18n.t(kind === "absent" ? "toolchain.hint.absent" : "toolchain.hint.repair")}
      error={error}
      styles={styles}
    >
      {kind === "absent" ? (
        <MiniButton
          label={i18n.t(install.isPending ? "toolchain.card.installing" : "toolchain.hint.install")}
          busy={install.isPending}
          styles={styles}
          onPress={() => run()}
        />
      ) : null}
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          if (!openSettingsTab(GENERAL_SETTINGS)) toast.error(i18n.t("toolchain.hint.noSettings"));
        }}
      >
        <Text style={[styles.link, { fontSize: 13 }]}>{i18n.t("toolchain.hint.open")}</Text>
      </Pressable>
    </HintRow>
  );
}

/** 派会话确认框原因行下面：没装时提醒一句，给原地安装的按钮；只提醒，不拦派出。 */
export function DispatchToolchainWarn({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  const status = useToolchainStatus();
  const { install, run, error } = useInstall();
  if (!guideView(status.data?.data ?? null, null).dispatchWarn) return null;
  return (
    <WarnRow text={i18n.t("toolchain.dispatch.warn")} error={error} styles={styles}>
      <MiniButton
        label={i18n.t(install.isPending ? "toolchain.card.installing" : "toolchain.dispatch.install")}
        busy={install.isPending}
        styles={styles}
        onPress={() => run()}
      />
    </WarnRow>
  );
}
