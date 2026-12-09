// 设置页「通用」的服务端（server/settings.ts）：本机时区读写、项目模板语言改托管配置再推。pg、刷新、定位项目都用替身，
// 不起子进程；项目语言那几条在临时目录里放一份 config.json。界面语言怎么变成 PG_LANG 看 envFor。
// 跑法：npm test。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { projectLang } from "../server/i18n/lang.ts";
import { LANGUAGE_PUSH_WHY } from "../server/i18n/session.ts";
import type { PgResult } from "../server/pg.ts";

const { projectCommitMsgSet, projectCommitMsgShow, projectLanguage, timezoneSet, timezoneShow } = await import("../server/settings.ts");
const { envFor } = await import("../server/pg.ts");

type Lang = "en" | "zh" | null | undefined;
interface Call {
  args: string[];
  lang: Lang;
}

/** 记下每次调 pg 的参数和语言，按顺序回给定的结果（不够了回最后一个）。 */
function fakeDeps(results: PgResult[], extra: { system?: string | null } = {}) {
  const calls: Call[] = [];
  let refreshed = 0;
  const deps = {
    pg: async (args: string[], _timeout?: number, lang?: Lang) => {
      calls.push({ args, lang });
      return results[Math.min(calls.length - 1, results.length - 1)]!;
    },
    systemZone: () => (extra.system === undefined ? "Europe/Paris" : extra.system),
    refresh: async () => void refreshed++,
  };
  return { deps, calls, refreshed: () => refreshed };
}

const ok = (stdout = ""): PgResult => ({ code: 0, stdout, stderr: "" });

describe("时区", () => {
  test("读出设置的、生效的和系统的；读不带界面语言", async () => {
    const { deps, calls } = fakeDeps([ok(JSON.stringify({ configured: "Pacific/Auckland", effective: "Pacific/Auckland" }))]);
    assert.deepEqual(await timezoneShow(deps), {
      configured: "Pacific/Auckland",
      effective: "Pacific/Auckland",
      system: "Europe/Paris",
      error: null,
    });
    assert.deepEqual(calls, [{ args: ["timezone", "show", "--json"], lang: undefined }]);
  });

  test("没设过：configured 是 null，系统时区不知道也是 null", async () => {
    const { deps } = fakeDeps([ok(JSON.stringify({ configured: null, effective: "UTC" }))], { system: null });
    assert.deepEqual(await timezoneShow(deps), { configured: null, effective: "UTC", system: null, error: null });
  });

  test("pg 给的认不出：回 pg-bad-output，系统时区照给", async () => {
    const { deps } = fakeDeps([ok("not json")]);
    const out = await timezoneShow(deps);
    assert.equal(out.system, "Europe/Paris");
    assert.equal(out.error?.code, "pg-bad-output");
    assert.deepEqual(out.error?.params, { command: "pg timezone show" });
  });

  test("改：带界面语言调 pg timezone set，成了重算看板", async () => {
    const { deps, calls, refreshed } = fakeDeps([ok()]);
    assert.deepEqual(await timezoneSet(deps, { timezone: "America/New_York", lang: "en" }), { ok: true, error: null });
    assert.deepEqual(calls, [{ args: ["timezone", "set", "America/New_York"], lang: "en" }]);
    assert.equal(refreshed(), 1);
  });

  test("认不得的名字：回 timezone-set-failed 带 pg 的原话，不重算", async () => {
    const { deps, refreshed } = fakeDeps([{ code: 2, stdout: "", stderr: "unknown time zone: Mars/Base" }]);
    const out = await timezoneSet(deps, { timezone: "Mars/Base" });
    assert.equal(out.ok, false);
    assert.equal(out.error?.code, "timezone-set-failed");
    assert.match(out.error?.detail ?? "", /Mars\/Base/);
    assert.equal(refreshed(), 0);
  });
});

describe("项目语言", () => {
  const tmp = mkdtempSync(join(tmpdir(), "pg-settings-"));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  let n = 0;
  /** 一份托管计划仓工作区：只有 config.json。 */
  const plan = (config: Record<string, unknown>) => {
    const dir = join(tmp, `plan-${++n}`);
    const path = join(dir, "config.json");
    mkdirSync(dir);
    writeFileSync(path, `${JSON.stringify(config)}\n`);
    return { plan: dir, config: path };
  };
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

  test("改 config.json 的 language、别的键原样，只推这一个文件，理由照新语言写，推上了重算", async () => {
    const where = plan({ name: "甲", language: "zh" });
    const { deps, calls, refreshed } = fakeDeps([ok()]);
    const out = await projectLanguage({ ...deps, locate: async () => where }, { project: "甲", language: "en", lang: "zh" });
    assert.deepEqual(out, { ok: true, error: null });
    assert.deepEqual(read(where.config), { name: "甲", language: "en" });
    assert.deepEqual(calls, [
      { args: ["plan", "push", "config.json", "--config", where.config, "--why", "Project language changed in settings"], lang: "zh" },
    ]);
    assert.equal(refreshed(), 1);
  });

  test("已经是这个语言：不写不推", async () => {
    const where = plan({ name: "甲", language: "en" });
    const { deps, calls, refreshed } = fakeDeps([ok()]);
    assert.deepEqual(await projectLanguage({ ...deps, locate: async () => where }, { project: "甲", language: "en" }), {
      ok: true,
      error: null,
    });
    assert.deepEqual(calls, []);
    assert.equal(refreshed(), 0);
  });

  test("推不上：回 language-set-failed 带 pg 的原话，不重算", async () => {
    const where = plan({ name: "x", language: "en" });
    const { deps, refreshed } = fakeDeps([{ code: 3, stdout: "", stderr: "远端拒收" }]);
    const out = await projectLanguage({ ...deps, locate: async () => where }, { project: "x", language: "zh" });
    assert.deepEqual(out, { ok: false, error: { code: "language-set-failed", params: {}, detail: "远端拒收" } });
    assert.equal(refreshed(), 0);
  });

  test("不在本机：回 project-not-local；配置读不了：回 language-set-failed", async () => {
    const { deps, calls } = fakeDeps([ok()]);
    assert.deepEqual(await projectLanguage({ ...deps, locate: async () => null }, { project: "乙", language: "en" }), {
      ok: false,
      error: { code: "project-not-local", params: { project: "乙" }, detail: null },
    });
    const gone = { plan: join(tmp, "nowhere"), config: join(tmp, "nowhere", "config.json") };
    const out = await projectLanguage({ ...deps, locate: async () => gone }, { project: "丙", language: "en" });
    assert.equal(out.error?.code, "language-set-failed");
    assert.deepEqual(calls, []);
  });
});

test("界面语言交给 pg：给了语言才设 PG_LANG，后台、读的照进程原来的环境", () => {
  assert.equal(envFor("en").PG_LANG, "en");
  assert.equal(envFor("zh").PG_LANG, "zh");
  assert.equal(envFor(null), process.env);
  assert.equal(envFor(undefined), process.env);
});

describe("project commit message checks", () => {
  const tmp = mkdtempSync(join(tmpdir(), "pg-commit-settings-"));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  let n = 0;

  function fixture(config: object, results = [ok(), ok(), ok("[]")], launcher = true) {
    const dir = join(tmp, String(++n));
    mkdirSync(dir);
    const path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify(config));
    const where = { key: "demo", name: "Demo", plan: dir, config: path };
    const { deps, calls, refreshed } = fakeDeps(results);
    return {
      deps: {
        ...deps,
        locate: async () => where,
        list: async () => [where],
        readSaved: async () => JSON.stringify(config),
        hasLauncher: async () => launcher,
      },
      calls, refreshed, path,
      read: () => JSON.parse(readFileSync(path, "utf8")),
    };
  }

  test("reads the committed default and detects repository overrides, including off", async () => {
    const { deps, path } = fixture({ repos: [{ name: "web", commit_msg: "off" }, { name: "api" }] });
    writeFileSync(path, JSON.stringify({ commit_msg: "block" }));
    assert.deepEqual(await projectCommitMsgShow(deps), {
      projects: [{ project: "demo", name: "Demo", mode: "warn", hasOverrides: true, error: null }],
      error: null,
    });
  });

  test("pushes only config.json, preserves overrides, and checks hooks across the project", async () => {
    const config = { language: "zh", repos: [{ name: "web", commit_msg: "off" }, { name: "api" }] };
    const { deps, calls, refreshed, read, path } = fixture(config);
    const output = await projectCommitMsgSet(deps, { project: "demo", mode: "block", lang: "en" });
    assert.deepEqual(output, { ok: true, error: null });
    assert.deepEqual(read(), { ...config, commit_msg: "block" });
    assert.deepEqual(calls, [
      { args: ["plan", "push", "config.json", "--config", path], lang: "en" },
      { args: ["hooks", "--config", path], lang: "en" },
      { args: ["hooks", "--check", "--json", "--config", path], lang: "en" },
    ]);
    assert.equal(refreshed(), 1);
  });

  test("refreshes hooks again when retrying a saved mode and surfaces foreign hooks", async () => {
    const problems = '[{"where":"api","kind":"commit-msg","state":"foreign"}]';
    const { deps, calls, refreshed } = fixture({ commit_msg: "block" }, [ok(), ok(), { code: 1, stdout: problems, stderr: "" }]);
    const output = await projectCommitMsgSet(deps, { project: "demo", mode: "block" });
    assert.equal(output.error?.code, "commit-msg-hooks-failed");
    assert.match(output.error?.detail ?? "", /api/);
    assert.equal(calls.length, 3);
    assert.equal(refreshed(), 1);
  });

  test("reports a failed plan push and lets the same selection retry", async () => {
    const { deps, calls } = fixture({}, [{ code: 2, stdout: "", stderr: "Push failed" }]);
    for (let i = 0; i < 2; i++) {
      const output = await projectCommitMsgSet(deps, { project: "demo", mode: "off" });
      assert.equal(output.error?.code, "commit-msg-set-failed");
      assert.equal(output.error?.detail, "Push failed");
    }
    assert.deepEqual(calls.map(({ args }) => args[0]), ["plan", "plan"]);
  });

  test("applies a locally committed setting while reporting a sync failure", async () => {
    const { deps, calls, refreshed, read } = fixture({}, [
      { code: 3, stdout: "", stderr: "Saved locally and pending sync" }, ok(), ok("[]"),
    ]);
    deps.readSaved = async () => JSON.stringify(read());
    const output = await projectCommitMsgSet(deps, { project: "demo", mode: "warn" });
    assert.equal(output.error?.code, "commit-msg-sync-failed");
    assert.equal(output.error?.detail, "Saved locally and pending sync");
    assert.deepEqual(calls.map(({ args }) => args[0]), ["plan", "hooks", "hooks"]);
    assert.equal(refreshed(), 1);
  });

  test("does not write config when the durable hook launcher is missing", async () => {
    const { deps, calls, read } = fixture({}, [], false);
    const output = await projectCommitMsgSet(deps, { project: "demo", mode: "block" });
    assert.equal(output.error?.code, "adopt-hooks-needs-toolchain");
    assert.deepEqual(calls, []);
    assert.deepEqual(read(), {});
  });
});

test("project messages default to English and honor explicit Chinese", () => {
  for (const language of [undefined, null, "en", "unknown"]) {
    assert.equal(projectLang(language), "en");
  }
  assert.equal(projectLang("zh"), "zh");
  assert.match(LANGUAGE_PUSH_WHY[projectLang("zh")], /\p{Script=Han}/u);
});
