// 工具链引导和设置「通用」页「本机工具链」的纯逻辑（界面在 toolchain.tsx、toolchain-settings.tsx、uninstall.tsx）：
// 项目页出卡片还是轻提示、派会话确认框提不提醒；卡片上会写到哪里；核心工具链、技能目录、pg 的状态词；Git 钩子按仓库汇总；
// 清理预案按种类分组、默认折不折。只吃服务端给的 pg toolchain status、pg uninstall 的 JSON；设置页的路径用家目录缩写成 ~/…，
// 代理目录按路径尾段的点目录认出短名（.agents/skills 写 Agents），认不出只写路径；确认框照写完整路径。
import type { ToolchainInventory } from "../shared/toolchain";

type Inventory = ToolchainInventory;
/** 服务端给的路径原样当键（类型参数用别名，跨平台审计不认小写尖括号）。 */
type Path = string;
type SkillDir = Inventory["skills"][number];
type HookRepo = Inventory["hook_repos"][number];
type Hook = HookRepo["hooks"][number];
export type HookState = Hook["state"];
export type ToolchainState = Inventory["state"];

/** 项目页和派会话确认框出什么。 */
export interface GuideView {
  card: boolean;
  hint: "absent" | "repair" | null;
  dispatchWarn: boolean;
}

/**
 * 没装、没点过「先跳过」出卡片；跳过了留轻提示；需要修复不管跳没跳都出轻提示。没装时派会话确认框都提醒（派出的会话要用 pg）。
 * 状态取不到（inventory 为 null）都不出；skipped 为 null 是设置还没读到，先不出卡片和提示，免得一闪。
 */
export function guideView(inventory: Inventory | null, skipped: boolean | null): GuideView {
  const state = inventory?.state;
  return {
    card: state === "absent" && skipped === false,
    hint: state === "needs-repair" ? "repair" : state === "absent" && skipped === true ? "absent" : null,
    dispatchWarn: state === "absent",
  };
}

/** 「核心工具链」那行右边的按钮：没装给「安装」，需要修复给「修复」；装好的、外部装的不给（外部的在明细里补齐）。 */
export function sectionAction(state: ToolchainState): "install" | "repair" | null {
  return state === "needs-repair" ? "repair" : state === "absent" ? "install" : null;
}

/** 「核心工具链」那行的状态词（词典 toolchain.section.core）：外部装的 pg 和技能也算就绪。 */
export type CoreWord = "ready" | "readyExternal" | "absent" | "repair";

export function coreWord(state: ToolchainState): CoreWord {
  return state === "installed" ? "ready" : state === "external" ? "readyExternal" : state === "absent" ? "absent" : "repair";
}

/**
 * 技能目录是哪个代理的：.../skills 往上最近的点目录（只看末尾三段，/ 和 \ 都认），去掉点、首字母大写；
 * 认不出给 null（只写路径）。只认路径，不按家名写死，新代理不用改代码。
 */
export function agentName(path: string): string | null {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (parts.at(-1) !== "skills") return null;
  const dotted = parts.slice(-3, -1).reverse().find((part) => /^\.[^.]/.test(part));
  return dotted ? dotted[1].toUpperCase() + dotted.slice(2) : null;
}

/** 家目录下的路径写成 ~/…（Windows 的 ~\…）；家目录不知道、不在家目录下的照原样。 */
export function tilde(path: string, home: string | undefined): string {
  const base = home?.replace(/[\\/]+$/, "");
  if (!base) return path;
  if (path === base) return "~";
  const next = path[base.length];
  return path.startsWith(base) && (next === "/" || next === "\\") ? `~${path.slice(base.length)}` : path;
}

/** 明细里直接列的技能目录（开着的、里面已有技能的），其余收进「其他代理目录」。 */
export function splitDirs(dirs: readonly SkillDir[]): { shown: SkillDir[]; others: SkillDir[] } {
  const shown = dirs.filter((dir) => dir.state === "on" || dir.skills.some((skill) => skill.state !== "missing"));
  return { shown, others: dirs.filter((dir) => !shown.includes(dir)) };
}

/** 同意过安装（pg 存了清单）：这时才能按目录开关。 */
export function consented(state: ToolchainState): boolean {
  return state === "installed" || state === "needs-repair";
}

/** 首次卡片上会写到哪里：检测到的代理技能目录（各自要写、外部已有不覆盖的技能）、pg 入口、运行期目录。 */
export interface CardPlan {
  dirs: { path: string; writes: string[]; kept: string[] }[];
  pg: { path: string; kept: boolean }[];
  runtime: string;
}

export function cardPlan(inventory: Inventory): CardPlan {
  return {
    dirs: inventory.skills
      .filter((dir) => dir.state === "on")
      .map((dir) => ({
        path: dir.path,
        writes: dir.skills.filter((skill) => skill.state !== "external").map((skill) => skill.name),
        kept: dir.skills.filter((skill) => skill.state === "external").map((skill) => skill.name),
      })),
    pg: inventory.pg.entrypoints.map((entry) => ({ path: entry.path, kept: entry.state === "external" })),
    runtime: inventory.runtime.path,
  };
}

/** 卡片上勾掉了几个目录时传给安装的目录：没勾掉给 undefined（照 pg 的默认装检测到的全部），全勾掉给 null（装不了）。 */
export function installDirectories(plan: CardPlan, unchecked: ReadonlySet<Path>): string[] | null | undefined {
  if (!plan.dirs.some((dir) => unchecked.has(dir.path))) return undefined;
  const picked = plan.dirs.filter((dir) => !unchecked.has(dir.path)).map((dir) => dir.path);
  return picked.length ? picked : null;
}

/** 技能、pg 入口的状态词（词典 toolchain.state）。 */
export type Word = "managed" | "copy" | "external" | "missing" | "off" | "unused" | "broken";

const SKILL_WORD = { managed: "managed", "managed-copy": "copy", broken: "broken", external: "external", missing: "missing" } as const;
const PG_WORD = { managed: "managed", stale: "broken", external: "external", missing: "missing" } as const;

export function pgWord(state: Inventory["pg"]["state"]): Word {
  return PG_WORD[state];
}

/**
 * 设置页一个技能目录那行：三个技能状态一样写一个词，不一样逐个写。关着的：目录在写「手动关闭」，
 * 从没建过（这台机器没那个代理，或首次安装时勾掉了）写「未启用」，pg 分不出这两种，都留开关好再打开。
 * 都是外部已有的没有开关（关了也不删外部的）；没同意安装前都没有开关。
 */
export interface DirView {
  word: Word | null;
  skills: { name: string; word: Word }[];
  toggle: boolean;
}

export function dirView(dir: SkillDir, canToggle: boolean): DirView {
  if (dir.state === "off") return { word: dir.exists ? "off" : "unused", skills: [], toggle: canToggle };
  const skills = dir.skills.map((skill) => ({ name: skill.name, word: SKILL_WORD[skill.state] as Word }));
  const words = new Set(skills.map((skill) => skill.word));
  const same = words.size === 1 ? skills[0].word : null;
  return { word: same, skills: same ? [] : skills, toggle: canToggle && same !== "external" };
}


// ---------- 仓库 Git 钩子 ----------

/** 一个仓库一个状态（词典 toolchain.repoState），按这个先后取最要紧的；也是计数的先后。 */
export type RepoState = "unreadable" | "bypassed" | "missing" | "outdated" | "foreign" | "no-repo" | "ok";
const REPO_ORDER: readonly RepoState[] = ["unreadable", "bypassed", "missing", "outdated", "foreign", "no-repo", "ok"];

/** 豁免的外部 pre-push（没写 check、没配 review_paths 的仓库，pg 标 exempt）算正常。 */
function effective(hook: Hook): HookState {
  return hook.exempt && hook.state === "foreign" ? "ok" : hook.state;
}

export function repoState(repo: HookRepo): RepoState {
  const states = new Set(repo.hooks.map(effective));
  return REPO_ORDER.find((state) => (state === "bypassed" ? repo.bypassed === true : states.has(state as HookState))) ?? "ok";
}

/** 按仓库数汇总，只列不正常的（先后照 REPO_ORDER）；全正常给空。跟展开后各状态的仓库行一一对应。 */
export function repoCounts(repos: readonly HookRepo[]): { state: Exclude<RepoState, "ok">; count: number }[] {
  const all = repos.map(repoState);
  return REPO_ORDER.filter((state): state is Exclude<RepoState, "ok"> => state !== "ok")
    .map((state) => ({ state, count: all.filter((s) => s === state).length }))
    .filter((c) => c.count);
}

/**
 * 一组仓库（一个项目、其他仓库、全部）右边的按钮，按钩子算：有没装的给「安装」，否则有过时的给「更新」，都没有不给；
 * 有本插件的钩子（正常、过时）才给「清理」。被绕过、别的工具的、读不了、仓库不在的没有按钮能修，展开时说原因。
 */
export function hookActions(repos: readonly HookRepo[]): { apply: "install" | "update" | null; remove: boolean } {
  const states = new Set(repos.flatMap((repo) => repo.hooks.map((hook) => hook.state)));
  return {
    apply: states.has("missing") ? "install" : states.has("outdated") ? "update" : null,
    remove: states.has("ok") || states.has("outdated"),
  };
}

/** 展开仓库时的灰字（词典 toolchain.section.*Note）：没有按钮能修的原因，豁免的外部 pre-push。 */
export type RepoNote = "bypassed" | "unreadable" | "no-repo" | "foreign" | "exempt";

/** 一个仓库展开那行：仓库状态；各钩子状态一样写一个词，不一样逐个写（豁免的算正常）；要说的几句灰字。 */
export interface RepoView {
  state: RepoState;
  same: HookState | null;
  hooks: { name: string; state: HookState }[];
  notes: RepoNote[];
}

export function repoView(repo: HookRepo): RepoView {
  const hooks = repo.hooks.map((hook) => ({ name: hook.name, state: effective(hook) }));
  const states = new Set(hooks.map((hook) => hook.state));
  const same = states.size === 1 ? hooks[0].state : null;
  const exempt = repo.hooks.some((hook) => hook.exempt === true && hook.state === "foreign");
  const notes = (["bypassed", "unreadable", "no-repo", "foreign", "exempt"] as const).filter((note) =>
    note === "bypassed" ? repo.bypassed === true : note === "exempt" ? exempt : states.has(note),
  );
  return { state: repoState(repo), same, hooks: same ? [] : hooks, notes };
}

// ---------- 卸载前清理的预案和结果 ----------

export interface CleanupRow {
  path: string;
  kind: string;
  reason?: string;
}

/** 确认框里的分组（词典 toolchain.confirm.group）：pg 的种类归到哪一组，认不得的放「其他」。 */
export type CleanupGroup = "skills" | "pg" | "hooks" | "legacy" | "dirs" | "data" | "other";

const GROUP_OF: Readonly<Record<string, CleanupGroup>> = {
  skill: "skills",
  pg: "pg",
  runtime: "pg",
  "git-hook": "hooks",
  "legacy-hook": "legacy",
  directory: "dirs",
  "plugin-data": "data",
  worktrees: "data",
  worktree: "data",
};
const GROUP_ORDER: readonly CleanupGroup[] = ["skills", "pg", "hooks", "legacy", "dirs", "data", "other"];

/** pg 的种类归哪一组。界面据此改写保留的原因（本地数据、不清钩子时的 Git 钩子），不照 pg 命令行的说法写参数名。 */
export function groupOf(kind: string): CleanupGroup {
  return GROUP_OF[kind] ?? "other";
}

/** 一行：同一目录下、原因一样的几项并成「目录/ 名字 · 名字」；只有一项的 names 为空，dir 就是整条路径。 */
export interface PathLine {
  dir: string;
  names: string[];
  reason?: string;
}

function split(path: string): [string, string] {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 && cut < path.length - 1 ? [path.slice(0, cut + 1), path.slice(cut + 1)] : [path, ""];
}

/** 本插件装的 Git 钩子（ok、outdated）的路径：不清钩子时只有这些的保留原因由界面改写，外部钩子照 pg 写。 */
export function ownHookPaths(inventory: ToolchainInventory | null) {
  const repos = inventory ? [...inventory.hook_repos, ...inventory.hooks.flatMap((entry) => entry.repositories)] : [];
  return new Set(
    repos.flatMap((repo) => repo.hooks.filter((hook) => hook.path && (hook.state === "ok" || hook.state === "outdated")).map((hook) => hook.path as string)),
  );
}

/** 按组排好，组里按目录合并，先出现的在前。reason 给了就换掉各行的原因。 */
export function groupCleanup(
  rows: readonly CleanupRow[],
  reason: (row: CleanupRow) => string | undefined = (row) => row.reason,
): { group: CleanupGroup; count: number; lines: PathLine[] }[] {
  return GROUP_ORDER.map((group) => {
    const mine = rows.filter((row) => groupOf(row.kind) === group);
    const merged = new Map<Path, { dir: string; paths: string[]; reason?: string }>();
    for (const row of mine) {
      const why = reason(row);
      const [dir] = split(row.path);
      const key = `${dir}\u0000${why ?? ""}`;
      const line = merged.get(key) ?? { dir, paths: [], reason: why };
      line.paths.push(row.path);
      merged.set(key, line);
    }
    const lines = [...merged.values()].map(({ dir, paths, reason: why }) => ({
      ...(paths.length > 1 ? { dir, names: paths.map((path) => split(path)[1]) } : { dir: paths[0], names: [] }),
      ...(why ? { reason: why } : {}),
    }));
    return { group, count: mine.length, lines };
  }).filter((entry) => entry.count);
}

/**
 * 宽屏「清理或卸载」框里正文最多多高：宿主把弹框限在（窗口高 − 遮罩上下各留的 24）的 85%（同 picker.ts pickerHeight），
 * 减掉标题、留白和按钮栏，按钮栏才完整露在框里；窗口矮就压矮（多的在里面滚），最矮 160。正文短时不留白（只是上限）。
 */
export function cleanupHeight(windowHeight: number): number {
  return Math.max(160, Math.round((windowHeight - 48) * 0.85) - 186);
}

/** 「会删除」「会保留」默认折成一行摘要：有查不了的（errors）自动展开，人点过就照人点的。 */
export function cleanupOpen(chosen: boolean | null, errors: number): boolean {
  return chosen ?? errors > 0;
}

/** 摘要行：一共几项，各组几项（先后照分组）。 */
export function cleanupSummary(groups: readonly { group: CleanupGroup; count: number }[]): {
  count: number;
  groups: { group: CleanupGroup; count: number }[];
} {
  return { count: groups.reduce((sum, entry) => sum + entry.count, 0), groups: groups.map(({ group, count }) => ({ group, count })) };
}
