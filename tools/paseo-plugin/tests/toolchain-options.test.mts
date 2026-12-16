// 工具链引导和设置页「本机工具链」的纯逻辑（client/toolchain-options.ts）：出卡片还是轻提示、卡片上写到哪里、目录和钩子的状态词、
// 仓库 Git 钩子按仓库汇总、清理预案按种类分组和摘要。一份造出来的 pg toolchain status 喂各函数，用例都是表。跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import fixture from "../../../spec/fixtures/toolchain.json" with { type: "json" };
import type { ToolchainInventory } from "../shared/toolchain.ts";
import {
  agentName,
  cardPlan,
  cleanupHeight,
  cleanupOpen,
  cleanupSummary,
  consented,
  coreWord,
  dirView,
  groupCleanup,
  guideView,
  hookActions,
  installDirectories,
  ownHookPaths,
  pgWord,
  repoCounts,
  repoView,
  sectionAction,
  splitDirs,
  tilde,
} from "../client/toolchain-options.ts";

type Dir = ToolchainInventory["skills"][number];
type Repo = ToolchainInventory["hook_repos"][number];
type SkillState = Dir["skills"][number]["state"];
type HookState = Repo["hooks"][number]["state"];

const NAMES = fixture.skills;
function dir(path: string, state: "on" | "off", skills: SkillState[], exists = true): Dir {
  return { path, state, mode: "link", exists, skills: NAMES.map((name, i) => ({ name, path: `${path}/${name}`, state: skills[i] ?? "missing" })) };
}
const HOOKS = ["commit-msg", "pre-commit", "pre-merge-commit", "pre-push"] as const;
/** states 里写 "foreign*" 是豁免的外部钩子；extra.bypassed 是 core.hooksPath 指到别处。 */
function repo(path: string, states: (HookState | "foreign*")[], extra: Partial<Repo> = {}): Repo {
  const hooks = HOOKS.map((name, i) => {
    const state = states[i];
    const base = { name, path: `${path}/.git/hooks/${name}` };
    return state === "foreign*" ? { ...base, state: "foreign" as const, exempt: true } : { ...base, state };
  });
  return { name: path, path, hooks_path: `${path}/.git/hooks`, hooks, ...extra };
}

const AGENTS = dir("/h/.agents/skills", "on", [], false);
const MIXED = dir("/h/.claude/skills", "on", ["external"]);
const OWN = dir("/h/.codex/skills", "on", NAMES.map(() => "external"));
const ABSENT_AGENT = dir("/h/.gemini/skills", "off", [], false);
const OFF = dir("/h/.gemini/config/skills", "off", []);

function inventory(state: ToolchainInventory["state"]): ToolchainInventory {
  const pg = { path: "/h/.local/bin/pg", state: "missing" as const, version: null };
  return {
    state,
    runtime: { path: "/h/.paseo/plugin-data/pg/runtime", manifest: "/r/toolchain.json", pgtool: "/r/pgtool", exists: false },
    relay: { path: "/r/skills", state: "missing", mode: null, target: null },
    pg: { ...pg, entrypoints: [pg, { path: "/h/.local/bin/pg.cmd", state: "external", version: null }] },
    skills: [AGENTS, MIXED, OWN, ABSENT_AGENT, OFF],
    hooks: [],
    hook_repos: [],
    legacy: [],
    data: [],
    errors: [],
  };
}

test("出卡片、轻提示还是派会话提醒：按状态和点没点过「先跳过」（null 是设置还没读到）", () => {
  const rows: [ToolchainInventory["state"] | null, boolean | null, string][] = [
    ["absent", false, "card dispatch"],
    ["absent", true, "hint:absent dispatch"],
    ["absent", null, "dispatch"],
    ["needs-repair", false, "hint:repair"],
    ["needs-repair", true, "hint:repair"],
    ["installed", false, ""],
    ["external", true, ""],
    [null, false, ""],
  ];
  for (const [state, skipped, want] of rows) {
    const view = guideView(state ? inventory(state) : null, skipped);
    const got = [view.card && "card", view.hint && `hint:${view.hint}`, view.dispatchWarn && "dispatch"].filter(Boolean).join(" ");
    assert.equal(got, want, `${state} ${skipped}`);
  }
});

test("「核心工具链」行的状态词、按钮和能不能开关目录，按工具链状态（外部装的算就绪、不给按钮）", () => {
  const rows: [ToolchainInventory["state"], ReturnType<typeof coreWord>, ReturnType<typeof sectionAction>, boolean][] = [
    ["absent", "absent", "install", false],
    ["external", "readyExternal", null, false],
    ["needs-repair", "repair", "repair", true],
    ["installed", "ready", null, true],
  ];
  assert.deepEqual(rows.map(([state]) => [state, coreWord(state), sectionAction(state), consented(state)]), rows);
  assert.deepEqual((["managed", "stale", "external", "missing"] as const).map(pgWord), ["managed", "broken", "external", "missing"]);
});

test("首次卡片列检测到的目录（外部已有的技能不覆盖）、pg 入口、运行期目录；勾掉目录才传目录，全勾掉装不了", () => {
  const plan = cardPlan(inventory("absent"));
  assert.deepEqual(plan.dirs, [
    { path: AGENTS.path, writes: NAMES, kept: [] },
    { path: MIXED.path, writes: NAMES.slice(1), kept: ["projectgarden-rules"] },
    { path: OWN.path, writes: [], kept: NAMES },
  ]);
  assert.deepEqual(plan.pg, [{ path: "/h/.local/bin/pg", kept: false }, { path: "/h/.local/bin/pg.cmd", kept: true }]);
  assert.equal(plan.runtime, "/h/.paseo/plugin-data/pg/runtime");
  const rows: [string[], string[] | null | undefined][] = [
    [[], undefined],
    [["/elsewhere"], undefined],
    [[MIXED.path], [AGENTS.path, OWN.path]],
    [plan.dirs.map((d) => d.path), null],
  ];
  for (const [unchecked, want] of rows) assert.deepEqual(installDirectories(plan, new Set(unchecked)), want, unchecked.join());
});

test("技能目录那行：一样的写一个词、不一样逐个写，关着的目录在写手动关闭、没建过写未启用；外部已有的和同意前都没有开关", () => {
  const rows: [Dir, boolean, string | null, string, boolean][] = [
    [AGENTS, true, "missing", "", true],
    [MIXED, true, null, ["projectgarden-rules external", ...NAMES.slice(1).map((name) => `${name} missing`)].join(), true],
    [OWN, true, "external", "", false],
    [OFF, true, "off", "", true],
    [ABSENT_AGENT, true, "unused", "", true],
    [dir("/x", "on", ["managed", "managed-copy", "broken", "external", "managed", "missing"]), false, null,
      "projectgarden-rules managed,dev-workflow copy,commit-style broken,write-docs external,pg-grill managed,pg-domain-modeling missing", false],
  ];
  for (const [entry, canToggle, word, skills, toggle] of rows) {
    const view = dirView(entry, canToggle);
    assert.deepEqual(
      [view.word, view.skills.map((s) => `${s.name} ${s.word}`).join(), view.toggle],
      [word, skills, toggle],
      entry.path,
    );
  }
});

test("技能目录：按路径尾段认代理（/ 和 \\ 都认），家目录写成 ~，开着的或已有技能的直接列、其余收起", () => {
  const names: [string, string | null][] = [
    ["/h/.claude/skills", "Claude"],
    ["/h/.agents/skills/", "Agents"],
    ["C:\\Users\\u\\.codex\\skills", "Codex"],
    ["/h/.gemini/config/skills", "Gemini"],
    ["/h/.gemini/skills", "Gemini"],
    ["/h/skills", null],
  ];
  assert.deepEqual(names.map(([path]) => [path, agentName(path)]), names);
  const tildes: [string, string | undefined, string][] = [
    ["/h/.claude/skills", "/h", "~/.claude/skills"],
    ["/h", "/h/", "~"],
    ["/home/other", "/h", "/home/other"],
    ["/hx/a", "/h", "/hx/a"],
    ["C:\\Users\\u\\.agents", "C:\\Users\\u", "~\\.agents"],
    ["/h/a", undefined, "/h/a"],
  ];
  assert.deepEqual(tildes.map(([path, home]) => [path, home, tilde(path, home)]), tildes);
  const { shown, others } = splitDirs(inventory("installed").skills);
  assert.deepEqual([shown.map((d) => d.path), others.map((d) => d.path)], [
    [AGENTS.path, MIXED.path, OWN.path],
    [ABSENT_AGENT.path, OFF.path],
  ]);
});

test("Git 钩子按仓库算：取最要紧的状态、只数不正常的，豁免的外部钩子算正常；按钮按钩子给，灰字说原因", () => {
  const fine = repo("/a", ["ok", "ok", "ok", "ok"]);
  const old = repo("/b", ["outdated", "missing", "foreign", "ok"]);
  const gone = repo("/c", ["no-repo", "no-repo", "no-repo", "no-repo"]);
  const lfs = repo("/d", ["ok", "ok", "ok", "foreign*"]);
  const husky = repo("/e", ["ok", "ok", "ok", "ok"], { bypassed: true, hooks_path: "/e/.husky" });
  const stale = repo("/f", ["ok", "outdated", "ok", "ok"]);
  const odd = repo("/g", ["unreadable", "ok", "ok", "ok"]);
  const rows: [Repo[], string, ReturnType<typeof hookActions>][] = [
    [[fine, lfs], "", { apply: null, remove: true }],
    [[fine, old], "missing 1", { apply: "install", remove: true }],
    [[stale, husky], "bypassed 1,outdated 1", { apply: "update", remove: true }],
    [[gone, odd], "unreadable 1,no-repo 1", { apply: null, remove: true }],
    [[gone], "no-repo 1", { apply: null, remove: false }],
    [[], "", { apply: null, remove: false }],
  ];
  for (const [repos, counts, actions] of rows) {
    assert.equal(repoCounts(repos).map((c) => `${c.state} ${c.count}`).join(), counts);
    assert.deepEqual(hookActions(repos), actions, counts);
  }
  const views: [Repo, string, string | null, string, string][] = [
    [fine, "ok", "ok", "", ""],
    [lfs, "ok", "ok", "", "exempt"],
    [husky, "bypassed", "ok", "", "bypassed"],
    [gone, "no-repo", "no-repo", "", "no-repo"],
    [old, "missing", null, "commit-msg outdated,pre-commit missing,pre-merge-commit foreign,pre-push ok", "foreign"],
    [odd, "unreadable", null, "commit-msg unreadable,pre-commit ok,pre-merge-commit ok,pre-push ok", "unreadable"],
  ];
  for (const [r, state, same, hooks, notes] of views) {
    const view = repoView(r);
    assert.deepEqual(
      [view.state, view.same, view.hooks.map((h) => `${h.name} ${h.state}`).join(), view.notes.join()],
      [state, same, hooks, notes],
      r.path,
    );
  }
});

test("清理框：摘要行数总数和各组，查不了的自动展开、人点过照人点的，宽屏正文限高", () => {
  const groups = groupCleanup([
    { path: "/h/.claude/skills/dev-workflow", kind: "skill" },
    { path: "/h/.claude/skills/commit-style", kind: "skill" },
    { path: "/h/.local/bin/pg", kind: "pg" },
  ]);
  assert.deepEqual(cleanupSummary(groups), { count: 3, groups: [{ group: "skills", count: 2 }, { group: "pg", count: 1 }] });
  const opens: [boolean | null, number, boolean][] = [
    [null, 0, false],
    [null, 2, true],
    [false, 2, false],
    [true, 0, true],
  ];
  assert.deepEqual(opens.map(([chosen, errors]) => [chosen, errors, cleanupOpen(chosen, errors)]), opens);
  assert.deepEqual([400, 900, 1200].map(cleanupHeight), [160, 538, 793]);
});

test("清理预案：按组排好，同目录同原因的并一行，认不得的种类归「其他」，原因可由界面换", () => {
  const rows = [
    { path: "/r/.git/hooks/pre-push", kind: "git-hook" },
    { path: "/h/.claude/skills/dev-workflow", kind: "skill" },
    { path: "/r/.git/hooks/commit-msg", kind: "git-hook" },
    { path: "/h/.claude/skills/commit-style", kind: "skill", reason: "External file" },
    { path: "/h/.paseo/plugin-data/pg", kind: "plugin-data", reason: "Kept without --purge-data" },
    { path: "/h/.local/bin/pg", kind: "pg" },
    { path: "/h/.paseo/plugin-data/pg/runtime", kind: "runtime" },
    { path: "C:\\Users\\u\\.agents\\skills\\commit-style", kind: "skill" },
    { path: "C:\\Users\\u\\.agents\\skills\\dev-workflow", kind: "skill" },
    { path: "/p/.claude/settings.json", kind: "legacy-hook" },
    { path: "/somewhere", kind: "repository", reason: "busy" },
  ];
  const lines = (reason?: (row: (typeof rows)[number]) => string | undefined) =>
    groupCleanup(rows, reason).map(({ group, count, lines: ls }) =>
      `${group} ${count}: ${ls.map((l) => [l.dir, ...l.names].join(" ") + (l.reason ? ` (${l.reason})` : "")).join(" | ")}`);
  assert.deepEqual(lines(), [
    "skills 4: /h/.claude/skills/dev-workflow | /h/.claude/skills/commit-style (External file) | C:\\Users\\u\\.agents\\skills\\ commit-style dev-workflow",
    "pg 2: /h/.local/bin/pg | /h/.paseo/plugin-data/pg/runtime",
    "hooks 2: /r/.git/hooks/ pre-push commit-msg",
    "legacy 1: /p/.claude/settings.json",
    "data 1: /h/.paseo/plugin-data/pg (Kept without --purge-data)",
    "other 1: /somewhere (busy)",
  ]);
  assert.equal(lines((row) => (row.kind === "plugin-data" ? "Local data" : undefined))[4], "data 1: /h/.paseo/plugin-data/pg (Local data)");
  assert.equal(lines(() => undefined)[0], "skills 4: /h/.claude/skills/ dev-workflow commit-style | C:\\Users\\u\\.agents\\skills\\ commit-style dev-workflow");
});

test("清理框不清钩子时：只有本插件装的钩子（ok、outdated，项目和其他仓库都算）由界面改写原因，外部的、没装的不算；状态没取到是空", () => {
  const inv = {
    ...inventory("installed"),
    hooks: [{ name: "p", path: "/p", worktrees: [], repositories: [repo("/a", ["ok", "outdated", "missing", "foreign*"])] }],
    hook_repos: [repo("/b", ["foreign", "ok", "unreadable", "no-repo"])],
  };
  assert.deepEqual([...ownHookPaths(inv)].sort(), [
    "/a/.git/hooks/commit-msg",
    "/a/.git/hooks/pre-commit",
    "/b/.git/hooks/pre-commit",
  ]);
  assert.equal(ownHookPaths(null).size, 0);
});
