// Paseo 项目列表是假的；真 pg 只操作临时 HOME 和检出。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { pgEnv } from "./pgenv.mts";

const env = pgEnv("pg-adopt-");
after(() => env.cleanup());
const { discover } = await import("../server/discover.ts");
const { getBoard, refresh } = await import("../server/board.ts");
const { handleAdopt, handleCandidates, onboardingHandlers } = await import("../server/sync.ts");
const { adoptRpc, autoAdoptRpc, candidatesRpc, detachRpc, ignoreRpc, restoreRpc } = await import("../shared/sync.ts");
const { runPgResult } = await import("../server/pg.ts");

function project(projectId: string, projectRootPath: string, projectKey?: string, projectKind = "git", projectDisplayName = projectId) {
  return { projectId, projectRootPath, projectKey, projectKind, projectDisplayName };
}

function paseoList(projects: ReturnType<typeof project>[]): PluginHandlerContext {
  return { paseo: { projects: { list: async () => ({ projects }) } } } as unknown as PluginHandlerContext;
}

function fakeHost(overrides: Partial<Parameters<typeof onboardingHandlers>[0]>) {
  return onboardingHandlers({
    list: async () => [],
    governed: async () => [],
    boardProjects: async () => [],
    realpath: async (path) => path,
    nonEmpty: async () => true,
    hasLauncher: async () => true,
    healthOff: async () => true,
    refresh: async () => {},
    pg: async (args) => { throw new Error(args.join(" ")); },
    ...overrides,
  });
}

test("候选按 Paseo 登记顺序，已接入或忽略按远端键或真实路径匹配", async () => {
  const listed = await discover([
    project("child", "/clone/child", "remote:h/team/sub#subdir:web"),
    project("link", "/code/link", "host:1:link"),
    project("dir", "/tmp/notes", undefined, "directory"),
    project("zeta", "/code/zeta", "remote:h/team/zeta"),
    project("duplicate", "/clone/zeta", "remote:h/team/zeta#subdir:docs"),
    project("beta", "/code/beta"),
  ], [
    { id: "a", keys: ["remote:h/team/a", "remote:h/team/sub"], root: "/code/a", repos: [] },
    { id: "old", keys: ["local:old"], root: "/code/old", repos: [] },
  ], [{ root: "/old/zeta", key: "remote:h/team/zeta" }, { root: "/gone" }], {
    realpath: async (path) => path === "/code/link" ? "/code/old" : path,
    nonEmpty: async (path) => path !== "/tmp/notes",
  });
  assert.deepEqual(listed, {
    projects: [
      { projectId: "dir", name: "dir", root: "/tmp/notes", kind: "non_git", nonEmpty: false, ignored: false },
      { projectId: "zeta", name: "zeta", root: "/code/zeta", kind: "git", nonEmpty: true, ignored: true },
      { projectId: "beta", name: "beta", root: "/code/beta", kind: "git", nonEmpty: true, ignored: false },
    ],
    order: { a: 0, old: 1 },
  });
});

test("接入 RPC 拒收裸路径和非布尔选项，候选返回的类型字段必填", () => {
  assert.deepEqual(adoptRpc.input.parse({ projectId: "p", initGit: true }), { projectId: "p", initGit: true });
  for (const [rpc, input] of [
    [adoptRpc, { projectId: "p", root: "/fake" }], [adoptRpc, { projectId: "p", initGit: "true" }],
    [ignoreRpc, { projectId: "p", root: "/fake" }], [restoreRpc, { projectId: "p" }],
    [detachRpc, { project: "p", purgeData: "true" }], [autoAdoptRpc, { enabled: "on" }],
  ] as const) assert.equal(rpc.input.safeParse(input).success, false, rpc.name);
  assert.equal(candidatesRpc.output.safeParse({ projects: [{ projectId: "p", name: "p", root: "/fake" }], order: {}, ignored: [], error: null }).success, false);
});

test("自动接入重查开关、项目种类和忽略名单，重复请求只接一次", async () => {
  const root = "/code/a";
  let enabled = false;
  let ignored = false;
  let calls = 0;
  const entry = { key: "local:a", keys: ["local:a"], root, repos: [{ name: "a", path: root }], config: "/plan/config.json" };
  const { adopt } = fakeHost({
    list: async () => [project("p", root), project("dir", "/dir", undefined, "non_git")],
    governed: async () => calls ? [entry] : [],
    boardProjects: async () => calls ? [{ id: "a", name: "a", root, key: entry.key, zero_commit: false }] : [],
    pg: async (args) => {
      let stdout = "";
      if (args[1] === "auto-adopt") stdout = JSON.stringify({ auto_adopt_git: enabled });
      else if (args[1] === "ignored") stdout = JSON.stringify({ ignored_projects: ignored ? [{ root }] : [] });
      else {
        assert.deepEqual(args, ["plan", "init", "--root", root, "--name=p"]);
        calls++;
      }
      return { code: 0, stdout, stderr: "" };
    },
  });
  const auto = (projectId: string) => adopt({ projectId, auto: true, initGit: true, installHooks: true });
  for (const [on, hidden, id] of [[false, false, "p"], [true, true, "p"], [true, false, "dir"], [true, false, "/fake"]] as const) {
    enabled = on;
    ignored = hidden;
    const result = await auto(id);
    assert.ok(result.ok && result.skipped && !result.error, id);
  }
  assert.equal(calls, 0);
  const results = await Promise.all([auto("p"), auto("p")]);
  assert.deepEqual(results.map(({ ok, skipped, project }) => [ok, skipped, project]), [[true, false, "a"], [true, true, "a"]]);
  assert.equal(calls, 1);
});

test("彻底取消接入只接受看板项目 id，并原样返回 pg 留下的工作副本及失败原因", async () => {
  const repo = { root: "/code/a", key: "local:a", config: "/plan/config.json", keys: [], repos: [] };
  const data = {
    edited: [], removed: [],
    kept: [{ path: "/trees/a", kind: "worktree", reason: "The worktree has uncommitted changes." }],
    failed: [{ path: "/cache/a", kind: "cache", reason: "Permission denied." }],
  };
  let calls = 0;
  let refreshes = 0;
  const { detach } = fakeHost({
    governed: async () => [repo],
    boardProjects: async () => [{ id: "a", name: "a", key: repo.key }],
    refresh: async () => { refreshes++; },
    pg: async (args) => {
      assert.deepEqual(args, ["detach", "--json", "--config", repo.config, "--purge-data"]);
      calls++;
      return { code: 1, stdout: JSON.stringify(data), stderr: "" };
    },
  });
  assert.equal((await detach({ project: repo.root, purgeData: true })).error?.code, "project-not-local");
  const removed = await detach({ project: "a", purgeData: true });
  assert.equal(removed.ok, false);
  assert.equal(removed.error?.code, "detach-incomplete");
  assert.deepEqual(removed.data, data);
  assert.equal(calls, 1);
  assert.equal(refreshes, 1);
});

test("真 pg 按真实路径认项目，接入立即可从看板找到，默认没有装钩子", async () => {
  const a = env.repo("alpha");
  const b = env.repo("beta");
  const link = join(env.tmp, "alpha-link");
  symlinkSync(a, link, process.platform === "win32" ? "junction" : "dir");
  const init = await runPgResult(["plan", "init", "--root", a, "--name", "已接入"]);
  assert.equal(init.code, 0, init.stderr);
  const folder = join(env.tmp, "plain");
  mkdirSync(folder);
  writeFileSync(join(folder, ".DS_Store"), "");
  const context = paseoList([project("pa", link), project("pb", b, undefined, "git", "乙项目"), project("pc", folder, undefined, "non_git")]);
  await refresh();
  assert.deepEqual((await handleCandidates({}, context)).projects.map(({ projectId, nonEmpty }) => [projectId, nonEmpty]), [
    ["pb", true], ["pc", false],
  ]);
  const added = await handleAdopt({ projectId: "pb", initGit: true }, context);
  assert.ok(added.ok && added.healthHint && !added.skipped && !added.error);
  assert.equal(added.project, "乙项目");
  assert.equal(existsSync(join(b, ".git", "hooks", "pre-push")), false);
  assert.ok((await getBoard()).data?.projects.some((p) => p.id === added.project));
  assert.ok((await handleAdopt({ projectId: "pb" }, context)).skipped);
  assert.deepEqual((await handleCandidates({}, context)).order, { "已接入": 0, "乙项目": 1 });
});

for (const [name, id] of [["folder", "folder"], [" --Demo & Co ", "Demo-Co"], ["-甲 乙", "甲-乙"]]) {
  test(`接入「${name}」原样传名，用新计划装钩子，刷新后返回看板短名`, async () => {
    const root = join(env.tmp, id);
    mkdirSync(root);
    const repo = { root, key: "local:plain", keys: [], repos: [{ path: root }], config: "/plan/config.json" };
    const calls: (string[] | string)[] = [];
    let initialized = false;
    let refreshed = false;
    const handlers = fakeHost({
      list: async () => [project("folder", root, undefined, "non_git", name)],
      realpath: async (path) => realpathSync(path),
      governed: async () => initialized ? [repo] : [],
      boardProjects: async () => refreshed ? [{ id, name: name.trim(), root, key: repo.key, zero_commit: true }] : [],
      refresh: async () => { calls.push("refresh"); refreshed = true; },
      pg: async (args) => {
        calls.push(args);
        if (args[1] === "init") initialized = true;
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    for (const [projectId, initGit, code] of [["folder", false, "adopt-init-required"], [env.tmp, true, "adopt-gone"]] as const) {
      assert.equal((await handlers.adopt({ projectId, initGit })).error?.code, code);
    }
    assert.deepEqual(calls, []);
    const added = await handlers.adopt({ projectId: "folder", initGit: true, installHooks: true });
    assert.ok(added.ok && !added.hookError && !added.healthHint);
    assert.deepEqual([added.project, added.name], [id, name.trim()]);
    assert.deepEqual(calls, [
      ["plan", "init", "--root", root, `--name=${name}`, "--init-git"],
      ["hooks", "--config", repo.config],
      "refresh",
    ]);
  });
}

test("通过 pg 忽略项目、恢复忽略记录、读写自动接入开关", async () => {
  const root = "/code/a";
  let ignored = false;
  let enabled = false;
  const handlers = fakeHost({
    list: async () => [project("a", root)],
    pg: async (args) => {
      let stdout = "";
      switch (args[1]) {
        case "ignore":
        case "restore":
          assert.deepEqual(args, ["plan", args[1], root]);
          ignored = args[1] === "ignore";
          break;
        case "ignored":
          stdout = JSON.stringify({ ignored_projects: ignored ? [{ root }] : [] });
          break;
        case "auto-adopt":
          if (args[2] !== "--json") enabled = args[2] === "on";
          stdout = JSON.stringify({ auto_adopt_git: enabled });
          break;
        default:
          throw new Error(args.join(" "));
      }
      return { code: 0, stdout, stderr: "" };
    },
  });
  assert.equal((await handlers.ignore({ projectId: "/fake" })).error?.code, "adopt-gone");
  assert.equal((await handlers.restore({ root })).error?.code, "ignored-project-missing");
  assert.ok((await handlers.ignore({ projectId: "a" })).ok);
  assert.deepEqual((await handlers.candidates()).ignored, [{ root }]);
  assert.ok((await handlers.restore({ root })).ok);
  assert.deepEqual((await handlers.candidates()).ignored, []);
  assert.deepEqual(await handlers.autoAdopt({}), { enabled: false, error: null });
  assert.deepEqual(await handlers.autoAdopt({ enabled: true }), { enabled: true, error: null });
  assert.deepEqual(await handlers.autoAdopt({}), { enabled: true, error: null });
});
