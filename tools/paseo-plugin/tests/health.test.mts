// 测试健康的设置（shared/health.ts、server/health.ts）：放宽的带理由、改成拦截被拒时把 pg 的原话交回、只在没配过时提示一次；
// 改设置起了就回、界面拿编号问结果（守护进程给插件 RPC 只等 30 秒）。
// 最后一条跑真 pg：用一个已配好的 Python 样例项目验证设置页和命令的衔接。
// 跑法：npm test。
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { pgEnv } from "./pgenv.mts";

const env = pgEnv("pg-health-");
after(() => env.cleanup());

const { budgetOf, healthSetArgs, healthSetStateRpc, loosens, parseSeconds, setOutcome, showHint, testGroups, toneOf } = await import("../shared/health.ts");
/** 界面收到的是照合同解析过的状态。 */
const received = (state: unknown) => healthSetStateRpc.output.parse(state);
/** 放宽时记的理由由服务端按项目语言给（server/i18n），这里随便一句。 */
const WHY = "设置页上改的";
const { handleHealthSet, handleHealthSetState, handleHealthShow, makeSetter, setHealth, showHealth } = await import("../server/health.ts");
const { runPgResult } = await import("../server/pg.ts");
const { portfolio } = await import("../server/projects.ts");

type Group = Parameters<typeof loosens>[0];

function group(extra: Partial<Group> = {}): Group {
  return {
    name: "test",
    title: "测试健康",
    standard: "test",
    enabled: true,
    budget: { class: 10, total: { unit: 30 } },
    suites: [{ name: "unit", runner: "unittest" }],
    metrics: [
      { id: "total-time", title: "整套测试时长", level: "warn", stable: true, status: "ok", now: 12, limit: 30, used: 0.4, unit: "CPU 秒", suite: "unit", step: null, reason: null },
      { id: "sleep", title: "没写理由的固定睡眠", level: "block", stable: true, status: "ok", now: 0, limit: 0, used: null, unit: "项", suite: null, step: null, reason: null },
    ],
    missing: [],
    pending: false,
    ...extra,
  };
}

const input = (change: Parameters<typeof healthSetArgs>[0]["change"]) => ({ project: "p1", repo: "main", group: "test", change });

describe("改一样交给 pg 的参数", () => {
  test("降档、关总开关、调大预算是放宽，插件自己带理由；升档、打开、收紧预算不带", () => {
    const g = group();
    assert.deepEqual(healthSetArgs(input({ what: "level", metric: "total-time", level: "block" }), g, WHY), ["health", "set", "test/total-time", "--level", "block"]);
    assert.deepEqual(healthSetArgs(input({ what: "level", metric: "sleep", level: "warn" }), g, WHY), ["health", "set", "test/sleep", "--level", "warn", "--why", WHY]);
    assert.deepEqual(healthSetArgs(input({ what: "level", metric: "total-time", level: "off" }), g, WHY), ["health", "set", "test/total-time", "--level", "off", "--why", WHY]);
    assert.deepEqual(healthSetArgs(input({ what: "enabled", on: false }), g, WHY), ["health", "set", "test", "--enabled", "false", "--why", WHY]);
    assert.deepEqual(healthSetArgs(input({ what: "enabled", on: true }), group({ enabled: false }), WHY), ["health", "set", "test", "--enabled", "true"]);
    assert.deepEqual(healthSetArgs(input({ what: "budget", key: "total.unit", seconds: 40 }), g, WHY), ["health", "set", "test", "--budget", "total.unit=40", "--why", WHY]);
    assert.deepEqual(healthSetArgs(input({ what: "budget", key: "class", seconds: 5 }), g, WHY), ["health", "set", "test", "--budget", "class=5"]);
  });
  test("预算键、秒数不对的不交给 pg", () => {
    assert.deepEqual(healthSetArgs(input({ what: "budget", key: "total.", seconds: 4 }), group(), WHY), {
      code: "budget-key-unknown",
      params: { key: "total." },
      detail: null,
    });
    assert.deepEqual(healthSetArgs(input({ what: "budget", key: "class", seconds: 0 }), group(), WHY), {
      code: "budget-not-positive",
      params: {},
      detail: null,
    });
  });
  test("单个类没写预算时照 pg 报在 class-time 那项的界限", () => {
    const g = group({ budget: {}, metrics: [{ ...group().metrics[0]!, id: "class-time", limit: 10 }] });
    assert.equal(budgetOf(g, "class"), 10);
    assert.equal(budgetOf(g, "total.unit"), null);
  });
  test("输入框的字认成秒数", () => {
    assert.equal(parseSeconds(" 42 "), 42);
    assert.equal(parseSeconds("1.5"), 1.5);
    assert.equal(parseSeconds("0"), null);
    assert.equal(parseSeconds("-3"), null);
    assert.equal(parseSeconds("十"), null);
  });
  test("离界限多远：八成以下绿，八成到界限橙，超了红，没量到灰", () => {
    assert.deepEqual([null, 0.5, 0.8, 1, 1.01].map(toneOf), ["none", "ok", "near", "near", "over"]);
  });
});

describe("没开时提示一次", () => {
  test("只在一个仓库都没配过时提示，提示过的项目不再提示", () => {
    assert.equal(showHint("unset", [], "p1"), true);
    assert.equal(showHint("unset", ["p1"], "p1"), false);
    assert.equal(showHint("off", [], "p1"), false);
    assert.equal(showHint("on", [], "p1"), false);
  });
});

describe("服务端改设置", () => {
  const shown = { project: "k1", repos: [{ repo: "main", configured: true, groups: [group()] }] };
  const saved = { code: 0, stdout: "", stderr: "" };
  function deps(result = saved, state = shown) {
    const calls: string[][] = [];
    let changed = 0;
    return {
      calls,
      changes: () => changed,
      deps: {
        project: async (id: string) => (id === "p1" ? { key: "k1", language: "en" } as never : null),
        async pg(args: string[], _timeout?: number, lang?: string) {
          calls.push(lang ? [...args, `PG_LANG=${lang}`] : args);
          return args[1] === "show" ? { code: 0, stdout: JSON.stringify(state), stderr: "" } : result;
        },
        async changed() {
          changed += 1;
        },
      },
    };
  }
  test("没配过的仓库读得出，测试健康组为空", async () => {
    const d = deps(saved, { project: "k1", repos: [{ repo: "main", configured: false, groups: [] }] });
    const out = await showHealth(d.deps, "p1");
    assert.equal(out.error, null);
    assert.deepEqual(testGroups(out.data!), []);
  });
  test("读设置按界面语言调 pg（指标名、不支持的原因跟界面走），不按项目语言", async () => {
    const d = deps();
    await showHealth(d.deps, "p1", "zh");
    assert.deepEqual(d.calls, [["health", "show", "--json", "--project", "k1", "PG_LANG=zh"]]);
  });
  test("带上项目键和仓库，改上了重取看板和项目数据", async () => {
    const d = deps({ code: 0, stdout: "已保存", stderr: "" });
    assert.deepEqual(await setHealth(d.deps, input({ what: "level", metric: "total-time", level: "block" })), { ok: true, error: null });
    assert.deepEqual(d.calls.at(-1), ["health", "set", "test/total-time", "--level", "block", "--project", "k1", "--repo", "main"]);
    assert.equal(d.changes(), 1);
  });
  test("改成拦截被拒：原因和红的那几处原样交回，不重取", async () => {
    const d = deps({ code: 1, stdout: "red: test/sleep 0 → 1：tests/a.py:8\n", stderr: "pg health set：主干有红项，拟生效的档位或预算未保存\n" });
    const out = await setHealth(d.deps, input({ what: "level", metric: "total-time", level: "block" }));
    assert.equal(out.ok, false);
    assert.deepEqual(out.error, {
      code: "pg-failed",
      params: {},
      detail: "pg health set：主干有红项，拟生效的档位或预算未保存\nred: test/sleep 0 → 1：tests/a.py:8",
    });
    assert.equal(d.changes(), 0);
  });
  test("降档或关掉不用填理由：插件照项目语言带理由，界面语言交给 pg", async () => {
    const d = deps();
    const why = ["--why", "Changed on the settings page", "--project", "k1", "--repo", "main", "PG_LANG=zh"];
    assert.deepEqual(await setHealth(d.deps, { ...input({ what: "level", metric: "sleep", level: "off" }), lang: "zh" }), { ok: true, error: null });
    assert.deepEqual(d.calls.at(-1), ["health", "set", "test/sleep", "--level", "off", ...why]);
    assert.deepEqual(await setHealth(d.deps, { ...input({ what: "enabled", on: false }), lang: "zh" }), { ok: true, error: null });
    assert.deepEqual(d.calls.at(-1), ["health", "set", "test", "--enabled", "false", ...why]);
    assert.equal(d.changes(), 2);
  });
  test("项目、组不在了不改", async () => {
    const d = deps({ code: 0, stdout: "", stderr: "" });
    assert.deepEqual((await setHealth(d.deps, { ...input({ what: "enabled", on: true }), project: "nope" })).error, {
      code: "project-not-local",
      params: { project: "nope" },
      detail: null,
    });
    assert.deepEqual((await setHealth(d.deps, { ...input({ what: "enabled", on: true }), group: "arch" })).error, {
      code: "health-group-gone",
      params: { repo: "main", group: "arch" },
      detail: null,
    });
    assert.equal(d.calls.filter((c) => c[1] === "set").length, 0);
  });

  /** pg health set 挂住，测试里一个个放；读设置照常回。 */
  function held(state = shown) {
    const d = deps(saved, state);
    const finishes: ((result: typeof saved) => void)[] = [];
    const s = makeSetter({
      ...d.deps,
      pg: (args, timeout, lang) => (args[1] === "set" ? new Promise((finish) => finishes.push(finish)) : d.deps.pg(args, timeout, lang)),
    });
    return { d, s, finishes, state: () => received(s.state({ project: "p1", repo: "main", group: "test" })) };
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const block = input({ what: "level", metric: "total-time", level: "block" });

  test("起了就回编号；pg 回来前在改，再点不起第二个；没成带 pg 原话，再改成了才重取", async () => {
    const h = held();
    const first = await h.s.start(block);
    await settle();
    assert.deepEqual([first.error, h.state(), setOutcome(first.id!, h.state())], [null, { id: first.id, state: "running", error: null }, null]);
    assert.deepEqual(await h.s.start(input({ what: "enabled", on: false })), { id: null, error: { code: "health-set-busy", params: {}, detail: null } });
    assert.equal(h.finishes.length, 1);
    h.finishes[0]!({ code: 1, stdout: "", stderr: "主干有红项\n" });
    await settle();
    assert.deepEqual(setOutcome(first.id!, h.state()), { ok: false, error: { code: "pg-failed", params: {}, detail: "主干有红项" } });
    const second = await h.s.start(block);
    await settle();
    h.finishes[1]!(saved);
    await settle();
    assert.ok(second.id! > first.id!);
    assert.deepEqual([setOutcome(second.id!, h.state()), h.d.changes()], [{ ok: true, error: null }, 1]);
  });
  test("同一个项目的改动排队：前一个 pg 回来才起后一个", async () => {
    const h = held({ project: "k1", repos: ["main", "ops"].map((repo) => ({ repo, configured: true, groups: [group()] })) });
    await h.s.start(block);
    await h.s.start({ ...block, repo: "ops" });
    await settle();
    assert.equal(h.finishes.length, 1);
    h.finishes[0]!(saved);
    await settle();
    assert.equal(h.finishes.length, 2);
  });
  test("编号对不上（插件重启过、别处又改了这一组）算没等到结果", () => {
    for (const state of [null, { id: 6, state: "done" as const, error: null }]) assert.equal(setOutcome(5, state)?.error?.code, "health-set-lost");
  });
});

test("真 pg：设置页读得出提醒档和预算，改成拦截被拒时显示主干上红的那处", async () => {
  const root = env.repo("sample");
  // 填入技能 projectgarden-rules 的代码健康参考页「配测试健康」产出的配置。
  // 探测、三次采样和起基线由 pgtool 的 test_health_standard.py 实测。
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "src", "calc.py"), "def add(a, b):\n    return a + b\n");
  writeFileSync(
    join(root, "tests", "test_calc.py"),
    "import time\nimport unittest\n\nclass T(unittest.TestCase):\n    def test_sleep(self):\n        time.sleep(0)\n",
  );
  const definition = { groups: [{
    name: "test",
    standard: "test",
    baseline: "test-baseline.json",
    metrics: [],
    suites: [{ name: "unit", runner: "unittest", run: "python3 -m unittest discover -s tests", tests: ["tests/**/*.py"], code: ["src/**/*.py"] }],
  }] };
  writeFileSync(join(root, ".health.json"), JSON.stringify(definition));
  writeFileSync(join(root, "test-baseline.json"), JSON.stringify({ sleep: 0 }));
  env.git(root, "add", "-A");
  env.git(root, "commit", "-q", "--no-verify", "-m", "test: 登记测试健康样例");

  const init = await runPgResult(["plan", "init", "--root", root, "--name", "样例"]);
  assert.equal(init.code, 0, init.stderr);
  const [{ key: project, config, repos: [{ name: repo }] }] = await portfolio();
  const policy = JSON.parse(readFileSync(config, "utf8"));
  policy.repos[0].health = { test: { enabled: true, levels: { sleep: "warn" }, budget: { total: { unit: 30 } } } };
  writeFileSync(config, JSON.stringify(policy));
  // 和 pgtool 的 tests/harness.py 一样，将临时计划样例装到已验证引用。
  const plan = dirname(config);
  env.git(plan, "add", "config.json");
  env.git(plan, "commit", "-qm", "docs(plan): 写测试样例");
  env.git(plan, "update-ref", "refs/pg/validated", "HEAD");

  // 主干上有一处没写理由的睡眠：点成拦截被拒，红的那处原样给界面
  // 界面每次都带上界面语言；这里用中文，pg 的原话照中文出
  const where = { project, repo, group: "test" };
  const { id } = await handleHealthSet({ ...where, change: { what: "level", metric: "sleep", level: "block" }, lang: "zh" });
  let refused = setOutcome(id!, received(handleHealthSetState(where)));
  for (; !refused; refused = setOutcome(id!, received(handleHealthSetState(where)))) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(refused.ok, false);
  assert.equal(refused.error?.code, "pg-failed");
  assert.match(refused.error?.detail ?? "", /未保存/);
  assert.match(refused.error?.detail ?? "", /red: test\/sleep/);
  const out = await handleHealthShow({ project });
  assert.equal(out.error, null);
  const groups = testGroups(out.data!);
  assert.equal(groups.length, 1);
  const configured = groups[0]!.group;
  assert.equal(configured.enabled, true);
  assert.equal(configured.metrics.find((m) => m.id === "sleep")?.level, "warn");
  assert.equal(budgetOf(configured, "total.unit"), 30);
});
