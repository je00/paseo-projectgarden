import assert from "node:assert/strict";
import { isAbsolute, join, resolve } from "node:path";
import { test } from "node:test";
import fixture from "../../../spec/fixtures/toolchain.json" with { type: "json" };
import { createBundleLookup, locateBundle, type PluginBundle } from "../server/plugindir.ts";

const root = resolve("sample checkout");
const directory = join(root, "tools", "paseo-plugin");
const bundled = { pgSource: join(directory, "bundled"), skills: join(directory, "bundled", "skills") };
const source = { pgSource: join(root, "tools", "pgtool", "src"), skills: join(root, "plugins", "projectgarden", "skills") };
const skills = fixture.skills;

function files({ pgSource, skills: skillDir }: PluginBundle) {
  return [join(pgSource, "pgtool", "__init__.py"), ...skills.map((skill) => join(skillDir, skill, "SKILL.md"))];
}

function listing(path: string, kind: string, status = "running", id = "local-alias") {
  return { id, path, status, installation: { identity: { kind } } };
}

test("包内路径优先，只有目录安装能回退到完整的源码工具链", async () => {
  const cases = [
    { kind: "npm", present: files(bundled), expected: bundled },
    { kind: "directory", present: [...files(bundled), ...files(source)], expected: bundled },
    { kind: "directory", present: [...files(bundled).slice(0, -1), ...files(source)], expected: source },
    { kind: "directory", present: files(source).slice(0, -1), expected: null },
    { kind: "git", present: files(source), expected: null },
    { kind: "npm", present: [...files(bundled).slice(0, -1), ...files(source)], expected: null },
  ];
  for (const { kind, present, expected } of cases) {
    const paths: string[] = [];
    const cli = join(root, "paseo");
    const attempt = locateBundle({ PASEO_CLI: cli }, {
      command: async (env) => env.PASEO_CLI,
      list: async (command, args) => {
        assert.deepEqual([command, ...args], [cli, "plugin", "ls", "--json"]);
        return JSON.stringify([listing(directory, kind)]);
      },
      readFile: async (path) => {
        assert.equal(path, join(directory, "paseo-plugin.json"));
        return '{"id":"projectgarden"}';
      },
      isFile: async (path) => { paths.push(path); return present.includes(path); },
    });
    if (expected) {
      assert.deepEqual(await attempt, expected);
      for (const file of files(expected)) assert.ok(paths.includes(file), file);
    } else await assert.rejects(attempt, /toolchain/i);
    if (kind !== "directory" || expected === bundled) {
      assert.ok(paths.every((path) => files(bundled).includes(path)), kind);
    }
  }
});

test("按清单身份匹配自定义运行 ID，跳过坏目录，优先第一条可用的运行项", async (t) => {
  const manifestLog = t.mock.method(console, "warn", () => {});
  const stale = join(root, "stale");
  const wrong = join(root, "other");
  const stopped = join(root, "stopped");
  const first = join(root, "running-first");
  const second = join(root, "running-second");
  const manifestPaths: string[] = [];
  const actual = await locateBundle({}, {
    command: async () => "paseo",
    list: async (command) => {
      assert.equal(command, "paseo");
      return JSON.stringify([listing("relative", "npm"), listing(stale, "npm"), listing(wrong, "npm", "running", "projectgarden"),
        listing(stopped, "npm", "stopped"), listing(first, "npm"), listing(second, "npm")]);
    },
    readFile: async (path) => {
      manifestPaths.push(path);
      if (path === join(stale, "paseo-plugin.json")) throw new Error("Removed installation");
      return path === join(wrong, "paseo-plugin.json") ? '{"id":"other"}' : '{"id":"projectgarden"}';
    },
    isFile: async (path) => {
      assert.ok(!path.startsWith(wrong));
      return true;
    },
  });
  assert.ok(manifestPaths.every(isAbsolute));
  assert.deepEqual(actual, { pgSource: join(first, "bundled"), skills: join(first, "bundled", "skills") });
  assert.equal(manifestLog.mock.callCount(), 1);
});

test("并发定位共用查询，失败后重查，成功后缓存", async (t) => {
  t.mock.method(console, "error", () => {});
  let attempts = 0;
  const lookup = createBundleLookup(async () => {
    if (++attempts === 1) throw new Error("Old installation was removed");
    return bundled;
  });
  assert.deepEqual(await Promise.all([lookup(), lookup()]), [null, null]);
  assert.deepEqual(await Promise.all([lookup(), lookup()]), [bundled, bundled]);
  assert.equal(await lookup(), bundled);
  assert.equal(attempts, 2);
});
