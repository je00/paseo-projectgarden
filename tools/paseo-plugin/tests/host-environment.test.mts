import assert from "node:assert/strict";
import { test } from "node:test";
import { problemText } from "../client/problem.ts";
import { findPaseoCli } from "../server/paseo-cli.ts";
import { findPgLauncher, findPython, hasGit } from "../server/pg-launcher.ts";
import { pgError, pgFailure, pgProblem, resolvePg, resultProblem } from "../server/pg.ts";
import { agentPgEnv } from "../server/toolchain.ts";
import { EN, ZH } from "./i18n.mts";

const bin = String.raw`C:\Users\Example User\.local\bin`;
const cmd = bin + String.raw`\pg.cmd`;
const shellPg = bin + String.raw`\pg`;

test("Windows 跳过商店别名和旧 Python，再试 py -3", async () => {
  const store = String.raw`C:\Users\Example\AppData\Local\Microsoft\WindowsApps`;
  const old = String.raw`C:\Python38`;
  const current = String.raw`C:\Python313`;
  const env = { Path: `"${store}";${old};${current}` };
  const calls: Array<[string, string | undefined]> = [];
  const probe = async (command: string, args: string[]) => {
    calls.push([command, args[0]]);
    if (command.endsWith("py.exe")) return "3.13\r\n";
    if (command.startsWith(old)) return "3.8";
    throw new Error("Broken executable");
  };
  const exists = async (command: string) => !command.endsWith(String.raw`Python38\py.exe`);
  assert.deepEqual(await findPython(env, "win32", exists, probe), { command: current + "\\py.exe", prefix: ["-3"] });
  assert.deepEqual(calls, [[old + "\\python.exe", "-I"], [current + "\\python.exe", "-I"], [current + "\\py.exe", "-3"]]);
  assert.equal(await findPython({ Path: store }, "win32", exists, probe), undefined);
  assert.deepEqual(await findPython({ PATH: "/usr/bin" }, "linux", exists, async () => "3.9"), {
    command: "/usr/bin/python3", prefix: [],
  });
});

test("Windows 识别两种 pg 入口，Node 用 cmd 或内置模块", async () => {
  assert.equal(await findPgLauncher("win32", bin, async () => true), cmd);
  assert.equal(await findPgLauncher("win32", bin, async (file) => file === shellPg), shellPg);
  const py = String.raw`C:\Windows\py.exe`;
  const env = {};
  const deps = {
    launcher: async () => cmd, python: async () => ({ command: py, prefix: ["-3"] }), git: async () => true,
    bundle: async () => ({ pgSource: "bundled", skills: "skills" }),
  };
  assert.deepEqual(await resolvePg(env, false, deps, "win32"), { command: cmd, prefix: [], env });
  assert.deepEqual(await resolvePg(env, false, { ...deps, launcher: async () => shellPg }, "win32"), {
    command: py, prefix: ["-3", "-m", "pgtool"], env: { PYTHONPATH: "bundled", PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" },
  });
});

test("Paseo CLI 按覆盖变量、PATH 和平台安装目录查找", async () => {
  const app = String.raw`C:\Local\Programs\Paseo\resources\bin\paseo.exe`;
  const shim = String.raw`C:\npm\paseo.cmd`;
  const overrides = { PASEO_BIN: "paseo", PASEO_CLI: app, Path: String.raw`C:\npm`, LOCALAPPDATA: String.raw`C:\Local` };
  for (const [env, present, expected] of [
    [overrides, [app, shim], shim],
    [overrides, [app], app],
    [{ LOCALAPPDATA: overrides.LOCALAPPDATA }, [app], app],
    [{ Path: ".;relative" }, ["paseo.cmd"], undefined],
  ] as const) {
    assert.equal(await findPaseoCli(env, "win32", String.raw`C:\User`, async (path) => present.some((file) => file === path)), expected);
  }
  for (const [platform, app] of [
    ["darwin", "/Applications/Paseo.app/Contents/Resources/bin/paseo"], ["linux", "/opt/Paseo/resources/bin/paseo"],
  ] as const) assert.equal(await findPaseoCli({}, platform, "/home/test", async (path) => path === app), app);
});

test("打开代理时仅给已装托管 pg 的 Windows 会话补 PATH", async () => {
  const inherited = { Path: String.raw`C:\Windows` };
  const yes = async () => true;
  assert.deepEqual(await agentPgEnv({ TERM: "xterm" }, inherited, "win32", bin, yes), {
    TERM: "xterm", Path: `${inherited.Path};${bin}`,
  });
  const env = { PATH: String.raw`C:\custom` };
  assert.deepEqual(await agentPgEnv(env, inherited, "win32", bin, yes), { PATH: `${env.PATH};${bin}` });
  assert.equal(await agentPgEnv({ Path: '"c:/users/example user/.local/bin/"' }, inherited, "win32", bin, yes), undefined);
  assert.deepEqual(await agentPgEnv({ Path: bin }, { PATH: inherited.Path }, "win32", bin, yes), { PATH: bin });
  assert.equal(await agentPgEnv(env, inherited, "win32", bin, async () => false), undefined);
  assert.equal(await agentPgEnv(env, inherited, "darwin", bin, yes), undefined);
  assert.deepEqual(env, { PATH: String.raw`C:\custom` });
});

test("查全 Python 和 Git，按缺失项给出双语安装指引", async (t) => {
  const base = { launcher: async () => undefined, bundle: async () => null };
  for (const [python, gitOk, code, en, zh] of [
    [undefined, false, "python-git-missing", /Install Python 3\.9 or later and Git.*PATH.*restart Paseo/, /安装 Python 3\.9 或更高版本和 Git.*PATH.*重启 Paseo/],
    [undefined, true, "python-missing", /Install Python 3\.9 or later on/, /安装 Python 3\.9 或更高版本，/],
    [{ command: "python3", prefix: [] as string[] }, false, "git-missing", /Install Git/, /安装 Git/],
  ] as const) {
    const git = t.mock.fn(async () => hasGit({ PATH: "/usr/bin" }, "linux", async () => gitOk, async () => "git version 2.40"));
    await assert.rejects(resolvePg({}, true, { ...base, python: async () => python, git }), (error) => {
      const problem = pgProblem(error);
      const fromResult = resultProblem({ code: null, stdout: "", stderr: "ENOENT", problem });
      assert.deepEqual(fromResult, { code, params: {}, detail: null });
      assert.match(problemText(EN, fromResult)!, en);
      assert.match(problemText(ZH, fromResult)!, zh);
      return true;
    });
    assert.equal(git.mock.callCount(), 1);
  }
  assert.match(EN.t("toolchain.windows.path"), /external terminal.*user Path/);
  assert.match(ZH.t("toolchain.windows.path"), /外部终端.*用户 Path/);
  assert.match(EN.t("toolchain.windows.cleanup"), /copies.*Pre-uninstall cleanup/);
  assert.match(ZH.t("toolchain.windows.cleanup"), /副本.*卸载前清理/);
});

test("pg 到点被停说成超时，自己出错和输出超限照旧报原话", () => {
  const failed = (extra: object) => pgFailure(Object.assign(new Error("Command failed: pg groups"), { killed: false, code: 1, stderr: "" }, extra), 120_000);
  const late = failed({ killed: true, code: null, signal: "SIGTERM" });
  assert.deepEqual(pgProblem(late), { code: "pg-timeout", params: { seconds: 120 }, detail: null });
  assert.equal(problemText(ZH, pgProblem(late)), "pg 跑了 120 秒没完");
  assert.equal(problemText(EN, pgProblem(late)), "pg timed out after 120 seconds");
  assert.equal(pgError(late), "pg timed out after 120 seconds");
  assert.deepEqual(pgProblem(failed({ stderr: "first\nplan is broken\n" })), { code: "pg-failed", params: {}, detail: "plan is broken" });
  const flooded = Object.assign(new RangeError("stdout maxBuffer length exceeded"), { killed: true, code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", stderr: "" });
  assert.equal(pgFailure(flooded, 120_000), flooded);
});
