import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { resolvePg } from "../server/pg.ts";
import { modelsMaySync } from "../server/models.ts";
import type { PluginBundle } from "../server/plugindir.ts";
import { toolchainHandlers } from "../server/toolchain.ts";
import * as toolchain from "../shared/toolchain.ts";
import type { DispatchKind, PlanMode } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { ENABLE_TOOLS_PATCH, toolBlock, type ToolNeed, toolNeed, toolSwitch } from "../shared/hosttools.ts";
import bundleInfo from "../shared/toolchain-bundle.json" with { type: "json" };

const bundle = { skills: "/checkout/plugins/projectgarden/skills", pgSource: "/checkout/tools/pgtool/src" };
const directory = "/home/user/.agents/skills";
const launcher = "/home/user/.local/bin/pg";

test("插件清单引用包内的 Project Garden PNG 图标", () => {
  const manifest = JSON.parse(readFileSync(new URL("../paseo-plugin.json", import.meta.url), "utf8"));
  const packageInfo = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual([manifest.id, manifest.name, manifest.icon], ["projectgarden", "Project Garden", "assets/icon.png"]);
  assert.equal(bundleInfo.manifestId, manifest.id);
  assert.ok(packageInfo.files.includes("assets/"));
  const icon = readFileSync(new URL(`../${manifest.icon}`, import.meta.url));
  assert.equal(icon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [512, 512]);
});

test("普通调用每次检查外部或托管 pg，刷新和清理后的调用用内置源码", async () => {
  let present = true;
  const deps = {
    launcher: async () => present ? launcher : undefined,
    bundle: async () => bundle,
    python: async () => ({ command: "/usr/bin/python3", prefix: [] }),
    git: async () => true,
  };
  const env = { PG_LANG: "zh", PYTHONPATH: "/other/source" };
  assert.deepEqual(await resolvePg(env, false, deps, "darwin"), { command: launcher, prefix: [], env });
  for (const installed of [true, false]) {
    present = installed;
    assert.deepEqual(await resolvePg(env, installed, deps, "darwin"), {
      command: "/usr/bin/python3", prefix: ["-m", "pgtool"],
      env: { ...env, PYTHONPATH: bundle.pgSource, PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" },
    });
  }
});

test("只在有安装同意或已经接入项目时写模型清单", async () => {
  for (const [consent, projects, expected] of [[false, false, false], [true, false, true], [false, true, true]] as const) {
    assert.equal(await modelsMaySync(async () => consent, async () => projects), expected);
  }
});

function fixture({ hasLauncher = true, consent = false, refreshError = "", project = "sample" } = {}) {
  const calls: string[][] = [];
  const result = { removed: [], kept: [], edited: [], failed: [{ path: "/retained", kind: "runtime", reason: "busy" }] };
  const pg = async (args: string[]) => {
    calls.push(args);
    if (args[1] === "refresh" && refreshError) return { code: null, stdout: "", stderr: refreshError, problem: problem(refreshError) };
    if (args[1] === "install") consent = true;
    if (args[0] === "uninstall") {
      if (args.includes("--dry-run")) return { code: 0, stdout: '{"remove":[],"edit":[],"keep":[]}', stderr: "" };
      consent = false;
      return { code: 1, stdout: JSON.stringify(result), stderr: "" };
    }
    const entry = { path: launcher, state: "missing", version: null };
    const data = { state: consent ? "installed" : "absent", runtime: { path: "/runtime", pgtool: "/runtime/pgtool", manifest: "/runtime/toolchain.json", exists: consent },
      relay: { path: "/runtime/skills", state: "missing", mode: null, target: null }, pg: { ...entry, entrypoints: [entry] },
      skills: [{ path: directory, state: "on", mode: "link", exists: false, skills: [] }], hooks: [], hook_repos: [], legacy: [], data: [], errors: [] };
    return { code: 0, stdout: JSON.stringify(data), stderr: "" };
  };
  const deps = { bundle: async (): Promise<PluginBundle | null> => bundle, consented: async () => consent, pg, hasLauncher: async () => hasLauncher,
    waitForPluginList: async () => {},
    config: async (target: string) => target === project ? "/plans/sample/config.json" : null,
    changed: async () => { calls.push(["board refresh"]); }, pauseRefresh: async <T,>(job: () => Promise<T>) => job(), home: () => "/home/user" };
  return { calls, result, deps, handlers: toolchainHandlers(deps) };
}

test("安装同意前启动和查询只读，之后查询会补链", async () => {
  const { calls, handlers } = fixture();
  await handlers.start();
  assert.deepEqual(calls, []);
  const initial = await handlers.status({});
  assert.deepEqual([initial.bundleLocated, initial.data?.state, initial.home], [true, "absent", "/home/user"]);
  assert.equal((await handlers.install({ directories: [directory] })).data?.state, "installed");
  await handlers.start();
  await handlers.status({});
  assert.deepEqual(calls, [
    ["toolchain", "status", "--json"], ["toolchain", "status", "--json"],
    ["toolchain", "install", "--skills", bundle.skills, "--dir", directory, "--json"],
    ...Array.from({ length: 2 }, () => ["toolchain", "refresh", "--skills", bundle.skills, "--json"]),
  ]);
});

test("工具链刷新缺 Python 或 Git 时直接提示，不再查询状态", async () => {
  for (const code of ["python-git-missing", "python-missing", "git-missing"]) {
    const { calls, handlers } = fixture({ consent: true, refreshError: code });
    assert.deepEqual((await handlers.status({})).error, problem(code));
    assert.deepEqual(calls, [["toolchain", "refresh", "--skills", bundle.skills, "--json"]]);
  }
});

test("启动时仅在已同意刷新且路径暂缺时重查一次", async () => {
  const { calls, deps, handlers } = fixture();
  const steps: string[] = [];
  let lookup = 0;
  deps.bundle = async () => {
    steps.push("locate");
    return ++lookup === 1 ? null : bundle;
  };
  deps.waitForPluginList = async () => { steps.push("wait"); };
  await handlers.start();
  assert.deepEqual(steps, []);
  await deps.pg(["toolchain", "install"]);
  await handlers.start();
  assert.deepEqual(steps, ["locate", "wait", "locate"]);
  assert.deepEqual(calls.at(-1), ["toolchain", "refresh", "--skills", bundle.skills, "--json"]);
});

test("目录、钩子和清理操作只传对应的 pg 参数，项目和其他仓库不能同时给，清理报告保留部分失败", async () => {
  const { calls, result, handlers } = fixture();
  await handlers.dir({ directory, enabled: false });
  await handlers.hooks({ project: "sample", enabled: false });
  await handlers.hooks({ enabled: true });
  await handlers.hooks({ extras: true, enabled: true });
  await handlers.hooks({ extras: true, enabled: false });
  assert.equal((await handlers.hooks({ project: "sample", extras: true, enabled: true })).error?.code, "pg-failed");
  assert.deepEqual((await handlers.uninstallPlan({ purgeData: true })).data, { remove: [], keep: [], edit: [] });
  const cleaned = await handlers.uninstall({ purgeData: true, keepHooks: true });
  assert.deepEqual([cleaned.data, cleaned.status.data?.state], [result, "absent"]);
  assert.deepEqual(calls.filter((args) => args[1] !== "status"), [
    ["toolchain", "dir", directory, "off", "--json"],
    ["hooks", "--remove", "--json", "--config", "/plans/sample/config.json"], ["hooks", "--all"],
    ["hooks", "--extras"], ["hooks", "--remove", "--json", "--extras"],
    ["uninstall", "--dry-run", "--json", "--purge-data"],
    ["uninstall", "--yes", "--json", "--purge-data", "--keep-hooks"], ["board refresh"],
  ]);
});

test("钩子按短名对齐项目顺序，装卸优先用项目键，其次短名，旧版才用显示名", async () => {
  const listed = [{ id: "a-b", name: "a & b" }, { id: "old", name: "旧 项目" }, { id: "c-d", name: "c d" }];
  const raw = [{ name: "旧 项目" }, { id: "c-d", name: "c d" }, { id: "a-b", key: "local:ab", name: " a & b " }]
    .map((group) => ({ ...group, path: "/code/" + group.name, worktrees: [], repositories: [] }));
  const groups = toolchain.toolchainInventorySchema.shape.hooks.parse(raw);
  assert.deepEqual(groups, raw);
  const targets = toolchain.sortHookGroups(groups, listed).map(toolchain.hookProject);
  assert.deepEqual(targets, ["local:ab", "旧 项目", "c-d"]);
  for (const project of targets) {
    const { calls, handlers } = fixture({ project });
    for (const enabled of [true, false]) assert.equal((await handlers.hooks({ project, enabled })).error, null);
    assert.deepEqual(calls.filter(([cmd]) => cmd === "hooks"), [
      ["hooks", "--config", "/plans/sample/config.json"], ["hooks", "--remove", "--json", "--config", "/plans/sample/config.json"],
    ]);
  }
});

test("没装稳定的 pg 时仍能浏览和清理，不写会随托管检出消失的 Git 钩子", async () => {
  const { calls, handlers } = fixture({ hasLauncher: false });
  assert.equal((await handlers.hooks({ enabled: true })).error?.code, "pg-not-run");
  await handlers.hooks({ enabled: false });
  assert.deepEqual(calls, [["hooks", "--remove", "--json", "--all"], ["toolchain", "status", "--json"]]);
});

test("看板工具：新旧宿主的总开关、锁住、提供方策略和各种派发要的工具，判不出一律放行", () => {
  const off = { mcp: { enabled: true, injectIntoAgents: false } };
  const locked = { tools: { enabled: true }, mcp: { enabled: false, injectIntoAgents: true } };
  const on = { tools: { enabled: true }, mcp: { enabled: true, injectIntoAgents: true } };
  for (const [config, state] of [[undefined, "unknown"], [{ mcp: {} }, "unknown"], [{ tools: { enabled: "yes" } }, "unknown"], [off, "off"],
    [{ tools: { enabled: false }, mcp: { injectIntoAgents: true } }, "off"], [locked, "locked"], [on, "on"], [{ ...off, ...ENABLE_TOOLS_PATCH }, "on"]] as const) {
    assert.equal(toolSwitch(config), state, JSON.stringify(config));
  }
  const ask = { tools: ["pg_ask", "pg_ask_resolve"], blocks: false };
  const advance = { tools: ["pg_sessions", "pg_dispatch", "pg_deploy", "pg_archive", "pg_finish"], blocks: true };
  const needs: [DispatchKind, PlanMode | undefined, boolean, ToolNeed | null][] = [["plan", "advance", false, advance],
    ["plan", "organize", false, { tools: ["pg_sessions"], blocks: true }], ["group", undefined, true, { tools: ["pg_dispatch"], blocks: true }],
    ["plan", "interactive", false, ask], ["clarify", undefined, true, null], ["promote", undefined, true, null],
    ...(["clarify", "promote", "detail", "digest", "configure"] as const).map((kind) => [kind, undefined, false, ask] as [DispatchKind, undefined, boolean, ToolNeed]),
    ...(["start", "resume", "reassign", "deploy", "sync", "health", "initial-commit", "review", "triage"] as const).map((kind) => [kind, undefined, false, null] as [DispatchKind, undefined, boolean, null])];
  for (const [kind, mode, auto, need] of needs) assert.deepEqual(toolNeed(kind, mode, auto), need, `${kind} ${mode} ${auto}`);
  const policy = (paseoTools: object) => ({ ...on, providers: { claude: { paseoTools } } });
  for (const [config, provider, need, block] of [[off, "claude", ask, "off"], [locked, null, advance, "locked"], [off, "claude", null, null],
    [policy({ enabled: false }), "claude", ask, "provider"], [policy({ disabledTools: ["pg_finish"] }), "claude", advance, "provider"],
    [policy({ disabledTools: ["pg_finish", "mcp__paseo__pg_ask"] }), "claude", ask, null], [policy({ enabled: false }), "codex", advance, null],
    [{ ...policy({ enabled: false }), tools: { enabled: "yes" } }, "claude", advance, null]] as const) {
    assert.equal(toolBlock(config, provider, need), block, `${JSON.stringify(config)} ${provider}`);
  }
});
