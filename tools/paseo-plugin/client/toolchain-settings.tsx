// 设置「通用」页最下面的「本机工具链」：一张卡三行摘要，点开看明细。
// 1. 核心工具链：就绪、外部安装、没装、要修；没装、要修时右边一个主按钮。点开是 pg 命令的每个入口、开着或已有技能的代理目录
//    （代理短名加 ~/ 路径，同意安装后能开关），其余收进「其他代理目录」；外部安装时明细里给「补齐未装目录」。
// 2. 仓库 Git 钩子：按仓库数汇总，有缺的给「全部安装」、只过时给「全部更新」；点开按项目分组（其他仓库在最后，走 extras），
//    每组标题的不正常仓库数跟展开后的仓库行一一对应；「全部清理」在展开区底部。
// 3. 卸载前清理：一个「清理或卸载…」入口，确认框在 client/uninstall.tsx。
// 宿主 SettingsCard 给每个直接子元素画上边线：三行用带 key 的数组直接放（条件写在外面，返回 null 的组件也会带线）；
// 展开区里的行宿主不画线，每行自己包一层上边线（styles.hairline），整体缩进一个箭头宽。状态词和按钮出不出在 toolchain-options.ts。
import { Icon, SettingsCard, SettingsRow, SettingsSection, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Problem } from "../shared/problem";
import { sortByProjectOrder } from "../shared/project-order";
import type { ToolchainInventory } from "../shared/toolchain";
import { useListedProjects } from "./adopt";
import { useToolchainDir, useToolchainHooks, useToolchainInstall, useToolchainStatus } from "./data";
import { type I18n, useI18n } from "./i18n";
import { problemText } from "./problem";
import type { Styles } from "./style";
import {
  agentName,
  consented,
  coreWord,
  dirView,
  type DirView,
  hookActions,
  pgWord,
  repoCounts,
  repoView,
  sectionAction,
  splitDirs,
  tilde,
  type Word,
} from "./toolchain-options";
import { WindowsToolchainGuide } from "./toolchain";

import { CleanupModal } from "./uninstall";

type HookRepo = ToolchainInventory["hook_repos"][number];
type SkillDir = ToolchainInventory["skills"][number];

const ROW = { paddingHorizontal: 16, paddingVertical: 11 } as const;
/** 展开区的左缩进：箭头 14 加间距 8，线跟着缩进。 */
const INDENT = 22;
/** 小按钮只有 24 高，点的范围往外放。 */
const HIT = { top: 8, bottom: 8, left: 6, right: 6 } as const;

/** 状态词的颜色：本插件装的成功色，要修的警告色，其余灰。 */
function wordColor(styles: Styles, word: Word | null): string {
  if (word === "managed" || word === "copy") return styles.p.successText;
  if (word === "broken") return styles.p.warningText;
  return styles.muted.color;
}

/** 技能目录那行的说明：关着的一句；三个技能一样的写个数和一个词，不一样的逐个写。 */
function dirHint(i18n: I18n, view: DirView, count: number): string {
  if (view.word === "off") return i18n.t("toolchain.section.offHint", { state: i18n.t("toolchain.state.off") });
  if (view.word === "unused") return i18n.t("toolchain.state.unused");
  if (view.word) return i18n.t("toolchain.section.skillsSame", { count, state: i18n.t(`toolchain.state.${view.word}`) });
  return view.skills
    .map((skill) => i18n.t("toolchain.section.skillState", { name: skill.name, state: i18n.t(`toolchain.state.${skill.word}`) }))
    .join(" · ");
}

/** 出错的一句：服务端回的原因，或调用本身抛的。 */
function failure(i18n: I18n, out: { error: Problem | null } | undefined, thrown: Error | null): string | null {
  return problemText(i18n, out?.error) ?? thrown?.message ?? null;
}

/** 一组仓库的摘要：几个仓库，全正常写「全部正常」，否则各状态几个仓库。 */
function repoSummary(i18n: I18n, repos: readonly HookRepo[]): string {
  const counts = repoCounts(repos);
  const tail = counts.length
    ? counts.map(({ state, count }) => i18n.t(`toolchain.repoState.${state}`, { count }))
    : [i18n.t("toolchain.section.allOk")];
  return [i18n.t("toolchain.section.repos", { count: repos.length }), ...tail].join(" · ");
}

export function ToolchainSettings({ styles, compact }: { styles: Styles; compact: boolean }) {
  const i18n = useI18n();
  const status = useToolchainStatus(0);
  const [cleanup, setCleanup] = useState(false);
  const out = status.data;
  const inventory = out?.data ?? null;
  const reason = failure(i18n, out, status.error);
  const rows = [
    ...(inventory
      ? [
          <CoreRow key="core" inventory={inventory} home={out?.home} styles={styles} />,
          <HooksRow key="hooks" inventory={inventory} home={out?.home} styles={styles} />,
        ]
      : []),
    <SummaryRow
      key="cleanup"
      title={i18n.t("toolchain.section.preUninstall")}
      status={i18n.t("toolchain.section.preUninstallHint")}
      styles={styles}
      trailing={<MiniButton label={i18n.t("toolchain.section.cleanupOpen")} styles={styles} onPress={() => setCleanup(true)} />}
    />,
  ];
  return (
    <>
      <SettingsSection title={i18n.t("toolchain.section.title")}>
        {status.isPending ? <Text style={styles.muted}>{i18n.t("toolchain.section.reading")}</Text> : null}
        {reason ? (
          <Text selectable style={styles.warn}>
            {i18n.t(
              inventory ? "toolchain.section.refreshFailed"
                : out && !out.bundleLocated ? "toolchain.section.locateFailed" : "toolchain.section.readFailed",
              { reason },
            )}
          </Text>
        ) : null}
        {out?.windowsBin ? <WindowsToolchainGuide path={out.windowsBin} styles={styles} /> : null}
        <SettingsCard>{rows}</SettingsCard>
        {inventory?.errors.map((error) => (
          <Text key={error.path} selectable style={styles.warn}>
            {`${error.path}${i18n.t("common.punct.colon")}${error.reason}`}
          </Text>
        ))}
      </SettingsSection>
      <CleanupModal open={cleanup} styles={styles} compact={compact} onClose={() => setCleanup(false)} />
    </>
  );
}

/**
 * 摘要行：左边箭头（不能展开的放等宽占位，三行标题对齐）、标题、状态，点了展开；右边按钮是兄弟节点，点按钮不展开。
 * 状态不截断，窄屏折行，按钮垂直居中。compact 是展开区里矮一档的行。
 */
function SummaryRow({
  title,
  status,
  statusColor,
  open,
  onToggle,
  trailing,
  compact = false,
  styles,
}: {
  title: string;
  status?: string | null;
  statusColor?: string;
  open?: boolean;
  onToggle?(): void;
  trailing?: ReactNode;
  compact?: boolean;
  styles: Styles;
}) {
  const i18n = useI18n();
  const head = (
    <>
      {onToggle ? (
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.muted.color} />
      ) : (
        <View style={{ width: 14 }} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={compact ? styles.small : styles.name}>{title}</Text>
        {status ? <Text style={[styles.small, statusColor ? { color: statusColor } : null]}>{status}</Text> : null}
      </View>
    </>
  );
  const left = { flex: 1, gap: 8 };
  return (
    <View style={[ROW, compact ? { paddingVertical: 8 } : null, styles.row, { gap: 10 }]}>
      {onToggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open === true }}
          accessibilityLabel={i18n.t("toolchain.section.expand", { name: title })}
          onPress={onToggle}
          style={[styles.row, left]}
        >
          {head}
        </Pressable>
      ) : (
        <View style={[styles.row, left]}>{head}</View>
      )}
      {trailing}
    </View>
  );
}

/** 展开区：整体缩进，每行自己画上边线。children 要带 key。 */
function Nested({ styles, children }: { styles: Styles; children: ReactNode[] }) {
  return (
    <View style={{ marginLeft: INDENT }}>
      {children.map((child, index) => (
        <View key={index} style={{ borderTopWidth: 1, borderTopColor: styles.hairline }}>
          {child}
        </View>
      ))}
    </View>
  );
}

function MiniButton({
  label,
  busy = false,
  primary = false,
  styles,
  onPress,
}: {
  label: string;
  busy?: boolean;
  primary?: boolean;
  styles: Styles;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      hitSlop={HIT}
      style={[
        styles.miniButton,
        primary ? { backgroundColor: styles.p.accent, borderColor: styles.p.accent } : null,
        primary && busy ? { opacity: 0.5 } : null,
      ]}
      disabled={busy}
      onPress={onPress}
    >
      <Text style={[styles.miniButtonText, primary ? { color: styles.p.accentForeground } : busy ? styles.miniButtonBusy : null]}>{label}</Text>
    </Pressable>
  );
}

/** 「核心工具链」一行；点开是 pg 入口、代理目录、其他代理目录，外部安装时还有「补齐未装目录」。 */
function CoreRow({ inventory, home, styles }: { inventory: ToolchainInventory; home?: string; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const install = useToolchainInstall();
  const dir = useToolchainDir();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const action = sectionAction(inventory.state);
  const word = coreWord(inventory.state);
  const canToggle = consented(inventory.state);
  const busy = install.isPending || dir.isPending;
  const installFailed = failure(i18n, install.data, install.error);
  const dirFailed = failure(i18n, dir.data, dir.error);
  const { shown, others } = splitDirs(inventory.skills);
  const runInstall = (done: "toolchain.section.installed" | "toolchain.section.repaired") =>
    install.mutate(
      {},
      {
        onSuccess: (result) => {
          if (!result.error) toast.show(i18n.t(done), { variant: "success" });
        },
      },
    );
  const status =
    word === "absent"
      ? i18n.t("toolchain.section.absent")
      : word === "repair"
        ? i18n.t("toolchain.section.repairHint")
        : i18n.t(`toolchain.section.${word}`);
  const color = word === "repair" ? styles.p.warningText : word === "absent" ? undefined : styles.p.successText;

  const dirRow = (entry: SkillDir) => {
    const view = dirView(entry, canToggle);
    const agent = agentName(entry.path);
    const path = tilde(entry.path, home);
    const hint = [agent ? path : null, dirHint(i18n, view, entry.skills.length)].filter(Boolean).join(" · ");
    const error =
      dirFailed && dir.variables?.directory === entry.path
        ? i18n.t("toolchain.section.dirFailed", { path: entry.path, error: dirFailed })
        : null;
    return view.toggle ? (
      <SettingsSwitch
        key={entry.path}
        label={agent ?? path}
        hint={hint}
        value={entry.state === "on"}
        disabled={busy}
        error={error}
        onValueChange={(enabled) => dir.mutate({ directory: entry.path, enabled })}
      />
    ) : (
      <SettingsRow key={entry.path} label={agent ?? path} hint={hint} error={error} />
    );
  };

  const details = [
    ...inventory.pg.entrypoints.map((entry) => {
      const pg = pgWord(entry.state);
      const path = tilde(entry.path, home);
      return (
        <SettingsRow
          key={entry.path}
          label={i18n.t("toolchain.section.pg")}
          hint={entry.version ? i18n.t("toolchain.section.version", { path, version: entry.version }) : path}
        >
          <Text style={[styles.small, { color: wordColor(styles, pg) }]}>{i18n.t(`toolchain.state.${pg}`)}</Text>
        </SettingsRow>
      );
    }),
    ...shown.map(dirRow),
    ...(others.length
      ? [
          <View key="others">
            <SummaryRow
              title={i18n.t("toolchain.section.otherDirs", { count: others.length })}
              open={more}
              onToggle={() => setMore(!more)}
              compact
              styles={styles}
            />
            {more ? <Nested styles={styles}>{others.map(dirRow)}</Nested> : null}
          </View>,
        ]
      : []),
    ...(inventory.state === "external"
      ? [
          <SettingsRow key="fill" label={i18n.t("toolchain.section.fillGaps")} hint={i18n.t("toolchain.section.fillGapsHint")}>
            <MiniButton label={i18n.t("toolchain.section.install")} busy={busy} styles={styles} onPress={() => runInstall("toolchain.section.installed")} />
          </SettingsRow>,
        ]
      : []),
  ];

  return (
    <View>
      <SummaryRow
        title={i18n.t("toolchain.section.core")}
        status={status}
        statusColor={color}
        open={open}
        onToggle={() => setOpen(!open)}
        styles={styles}
        trailing={
          action ? (
            <MiniButton
              primary
              label={i18n.t(action === "repair" ? "toolchain.section.repair" : "toolchain.section.install")}
              busy={busy}
              styles={styles}
              onPress={() => runInstall(action === "repair" ? "toolchain.section.repaired" : "toolchain.section.installed")}
            />
          ) : null
        }
      />
      {installFailed ? (
        <Text selectable style={[styles.warn, { paddingLeft: 16 + INDENT, paddingRight: 16, paddingBottom: 11 }]}>
          {i18n.t("toolchain.card.failed", { error: installFailed })}
        </Text>
      ) : null}
      {open ? <Nested styles={styles}>{details}</Nested> : null}
    </View>
  );
}

/** 「仓库 Git 钩子」一行：按仓库汇总，唯一主按钮；点开按项目分组，其他仓库在最后，底部「全部清理」。 */
function HooksRow({ inventory, home, styles }: { inventory: ToolchainInventory; home?: string; styles: Styles }) {
  const i18n = useI18n();
  const toast = useToast();
  const hooks = useToolchainHooks();
  const [open, setOpen] = useState(false);
  // 没有稳定的 pg 入口时服务端不装钩子（会写死随插件升级消失的源码位置）
  const launcher = inventory.pg.state !== "missing";
  const everything = [...inventory.hooks.flatMap((group) => group.repositories), ...inventory.hook_repos];
  const all = hookActions(everything);
  // 项目分组照项目列表的先后（手拖的，pg 给的组名是项目名）；其他仓库照旧在最后
  const names = useListedProjects().map((p) => p.name);
  const groups = sortByProjectOrder(inventory.hooks, names, (group) => group.name);
  const failed = failure(i18n, hooks.data, hooks.error);
  const run = (input: { project?: string; extras?: boolean; enabled: boolean }) =>
    hooks.mutate(input, {
      onSuccess: (result) => {
        if (result.error || !result.data) return;
        const projects = result.data.hooks.filter((group) => !input.extras && (!input.project || group.name === input.project));
        const repos = [...projects.flatMap((group) => group.repositories), ...(input.project ? [] : result.data.hook_repos)];
        const skipped = input.enabled && repos.some((repo) => repo.hooks.some((hook) => hook.state === "unreadable"));
        if (skipped) {
          toast.show(i18n.t("toolchain.section.hooksSkippedUnreadable"), { variant: "warning" });
        } else {
          toast.show(i18n.t(input.enabled ? "toolchain.section.hooksDone" : "toolchain.section.hooksRemoved"), { variant: "success" });
        }
      },
    });
  const apply = launcher ? all.apply : null;
  const title = i18n.t("toolchain.section.hooks");
  if (!everything.length) return <SummaryRow title={title} status={i18n.t("toolchain.section.noRepos")} styles={styles} />;

  const details = [
    <View key="note" style={[ROW, { gap: 4 }]}>
      <Text style={styles.small}>{i18n.t("adopt.hooksNote")}</Text>
      {launcher ? null : <Text style={styles.small}>{i18n.t("toolchain.section.hooksNeedToolchain")}</Text>}
    </View>,
    ...groups.map((group) => (
      <HookGroup
        key={group.path}
        name={group.name}
        repos={group.repositories}
        busy={hooks.isPending}
        canInstall={launcher}
        home={home}
        styles={styles}
        onRun={(enabled) => run({ project: group.name, enabled })}
      />
    )),
    ...(inventory.hook_repos.length
      ? [
          <HookGroup
            key="extras"
            name={i18n.t("toolchain.section.otherRepos")}
            repos={inventory.hook_repos}
            busy={hooks.isPending}
            canInstall={launcher}
            home={home}
            styles={styles}
            onRun={(enabled) => run({ extras: true, enabled })}
          />,
        ]
      : []),
    ...(all.remove
      ? [
          <View key="remove-all" style={[ROW, styles.row, { justifyContent: "flex-end" }]}>
            <Pressable accessibilityRole="button" hitSlop={HIT} disabled={hooks.isPending} onPress={() => run({ enabled: false })}>
              <Text style={[styles.small, hooks.isPending ? { color: styles.muted.color } : styles.linkLine]}>
                {i18n.t("toolchain.section.hooksRemoveAll")}
              </Text>
            </Pressable>
          </View>,
        ]
      : []),
  ];

  return (
    <View>
      <SummaryRow
        title={title}
        status={repoSummary(i18n, everything)}
        statusColor={repoCounts(everything).length ? styles.p.warningText : undefined}
        open={open}
        onToggle={() => setOpen(!open)}
        styles={styles}
        trailing={
          apply ? (
            <MiniButton
              primary
              label={i18n.t(apply === "install" ? "toolchain.section.hooksInstallAll" : "toolchain.section.hooksUpdateAll")}
              busy={hooks.isPending}
              styles={styles}
              onPress={() => run({ enabled: true })}
            />
          ) : null
        }
      />
      {failed ? (
        <Text selectable style={[styles.warn, { paddingLeft: 16 + INDENT, paddingRight: 16, paddingBottom: 11 }]}>
          {i18n.t("toolchain.section.hooksFailed", { error: failed })}
        </Text>
      ) : null}
      {open ? <Nested styles={styles}>{details}</Nested> : null}
    </View>
  );
}

/** 一个项目（或其他仓库）：名字、按仓库的汇总、右边能点的按钮；点开每个仓库一行。 */
function HookGroup({
  name,
  repos,
  busy,
  canInstall,
  home,
  styles,
  onRun,
}: {
  name: string;
  repos: readonly HookRepo[];
  busy: boolean;
  canInstall: boolean;
  home?: string;
  styles: Styles;
  onRun(enabled: boolean): void;
}) {
  const i18n = useI18n();
  const [open, setOpen] = useState(false);
  const actions = hookActions(repos);
  const apply = canInstall ? actions.apply : null;
  return (
    <View>
      <SummaryRow
        title={name}
        status={repoSummary(i18n, repos)}
        statusColor={repoCounts(repos).length ? styles.p.warningText : undefined}
        open={open}
        onToggle={() => setOpen(!open)}
        styles={styles}
        trailing={
          apply || actions.remove ? (
            <View style={[styles.row, { gap: 8 }]}>
              {apply ? (
                <MiniButton
                  label={i18n.t(apply === "install" ? "toolchain.section.hooksInstall" : "toolchain.section.hooksUpdate")}
                  busy={busy}
                  styles={styles}
                  onPress={() => onRun(true)}
                />
              ) : null}
              {actions.remove ? (
                <MiniButton label={i18n.t("toolchain.section.hooksRemove")} busy={busy} styles={styles} onPress={() => onRun(false)} />
              ) : null}
            </View>
          ) : null
        }
      />
      {open ? (
        <View style={{ paddingLeft: 16 + INDENT, paddingRight: 16, paddingBottom: 11, gap: 10 }}>
          {repos.map((repo) => (
            <RepoLine key={repo.path} repo={repo} home={home} styles={styles} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const NOTE_KEY = {
  bypassed: "toolchain.section.bypassedNote",
  unreadable: "toolchain.section.unreadableNote",
  "no-repo": "toolchain.section.noRepoNote",
  foreign: "toolchain.section.foreignNote",
  exempt: "toolchain.section.exemptNote",
} as const;

/**
 * 一个仓库：~/ 路径；钩子状态一样写一个词，不一样逐个写，一个钩子一块、折行不拆开；被绕过的只写「被绕过」（钩子装没装都不会跑），
 * 下面灰字说没有按钮能修的原因和豁免的外部 pre-push。
 */
function RepoLine({ repo, home, styles }: { repo: HookRepo; home?: string; styles: Styles }) {
  const i18n = useI18n();
  const view = repoView(repo);
  const tone = [styles.small, view.state === "ok" ? null : { color: styles.p.warningText }];
  const items =
    view.state === "bypassed"
      ? [i18n.t("toolchain.hook.bypassed")]
      : view.same
        ? [i18n.t(`toolchain.hook.${view.same}`)]
        : view.hooks.map((hook) => `${hook.name} ${i18n.t(`toolchain.hook.${hook.state}`)}`);
  return (
    <View style={{ gap: 1 }}>
      <Text selectable style={styles.pathText}>
        {tilde(repo.path, home)}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12 }}>
        {items.map((item) => (
          <Text key={item} style={tone}>
            {item}
          </Text>
        ))}
      </View>
      {view.notes.map((note) => (
        <Text key={note} style={styles.small}>
          {i18n.t(NOTE_KEY[note], { path: tilde(repo.hooks_path ?? repo.path, home) })}
        </Text>
      ))}
    </View>
  );
}
