// 删除需求（shared/req-rm.ts、server/req-rm.ts、client/req-rm.ts）：pg 的预览照原样读进来；服务端预览不排队、执行排队带 --cascade
// 和预览的 rev，理由留空按项目语言给默认句，pg 拒了回原话、照样重取；栏头按钮哪些需求有、关联会话在跑时禁用。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { problem } from "../shared/problem.ts";
import { reqRmPreviewSchema } from "../shared/req-rm.ts";
import type { PgResult } from "../server/pg.ts";
import { type ReqRmDeps, reqRmHandlers } from "../server/req-rm.ts";
import { planGuard, removable } from "../client/req-rm.ts";
import { agent, live, paseo, plugin, req, step } from "./fixtures.mts";

const fixture = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/req-rm.json", import.meta.url), "utf8")) as {
  cases: { why: string; expect: unknown }[];
};
const sample = fixture.cases[0]!.expect as { rev: string };

test("预览：pg 规范里的每个样例都照原样读进来", () => {
  for (const c of fixture.cases) assert.deepEqual(reqRmPreviewSchema.parse(c.expect), c.expect, c.why);
});

describe("服务端：预览和删除调 pg", () => {
  type Call = { args: string[]; lang?: string };
  function fake(results: PgResult[] = [], language: "zh" | "en" | null = "zh") {
    const calls: Call[] = [];
    let refreshed = 0;
    const deps: ReqRmDeps = {
      project: async () => (language ? { config: "/plans/p/config.json", language } : null),
      run: async (args, _input, lang) => {
        calls.push({ args, ...(lang ? { lang } : {}) });
        return results.shift() ?? { code: 0, stdout: "", stderr: "" };
      },
      refresh: async () => {
        refreshed += 1;
      },
    };
    return { handlers: reqRmHandlers(deps), calls, refreshed: () => refreshed };
  }
  const config = ["--config", "/plans/p/config.json"];
  const said = "删除预览变了，重新预览后再删";

  test("预览：只读、不刷新；读得懂回预览，pg 报错或输出认不出回原因", async () => {
    const cases: { name: string; result: PgResult; expect: unknown }[] = [
      { name: "成", result: { code: 0, stdout: JSON.stringify(sample), stderr: "" }, expect: { preview: sample, error: null } },
      { name: "拒", result: { code: 1, stdout: "", stderr: "没有这条需求" }, expect: { preview: null, error: problem("pg-failed", {}, "没有这条需求") } },
    ];
    for (const c of cases) {
      const f = fake([c.result]);
      assert.deepEqual(await f.handlers.preview({ project: "p", req: "editor", lang: "en" }), c.expect, c.name);
      assert.deepEqual(f.calls, [{ args: ["req", "rm", "editor", "--preview", "--json", ...config], lang: "en" }], c.name);
      assert.equal(f.refreshed(), 0, c.name);
    }
    const garbled = await fake([{ code: 0, stdout: "{", stderr: "" }]).handlers.preview({ project: "p", req: "editor" });
    assert.equal(garbled.error?.code, "pg-bad-output");
    assert.deepEqual(await fake([], null).handlers.preview({ project: "p", req: "editor" }), {
      preview: null,
      error: problem("project-not-local", { project: "p" }),
    });
  });

  test("删除：每次带 --cascade 和预览的 rev；理由留空按项目语言给默认句，填了照填的；办完重取看板", async () => {
    const cases: { language: "zh" | "en"; why: string; reason: string }[] = [
      { language: "zh", why: "", reason: "项目负责人在看板上删除了这条需求" },
      { language: "en", why: "  \n ", reason: "The Owner deleted this requirement on the board" },
      { language: "zh", why: " 不做了 ", reason: "不做了" },
    ];
    for (const c of cases) {
      const f = fake([], c.language);
      assert.deepEqual(await f.handlers.rm({ project: "p", req: "editor", rev: "3ef6a7bcb8af", why: c.why, lang: "en" }), { ok: true, error: null });
      assert.deepEqual(f.calls, [
        { args: ["req", "rm", "editor", "--why", c.reason, "--cascade", "--rev", "3ef6a7bcb8af", ...config], lang: "en" },
      ]);
      assert.equal(f.refreshed(), 1);
    }
  });

  test("删除：pg 拒了（清单变了、已开工）回原话、照样重取；本机没这个项目不调 pg", async () => {
    const refused = fake([{ code: 1, stdout: "", stderr: said }]);
    assert.deepEqual(await refused.handlers.rm({ project: "p", req: "editor", rev: "old", why: "" }), {
      ok: false,
      error: problem("pg-failed", {}, said),
    });
    assert.equal(refused.refreshed(), 1);
    const away = fake([], null);
    assert.deepEqual(await away.handlers.rm({ project: "p", req: "editor", rev: "old", why: "" }), {
      ok: false,
      error: problem("project-not-local", { project: "p" }),
    });
    assert.deepEqual(away.calls, []);
  });

  test("同一个项目连点两次：第二次等第一次跑完才调 pg", async () => {
    let open!: () => void;
    const first = new Promise<void>((resolve) => (open = resolve));
    const order: string[] = [];
    const deps: ReqRmDeps = {
      project: async () => ({ config: "/c", language: "zh" }),
      run: async (args) => {
        order.push(`start ${args[2]}`);
        if (args[2] === "a") await first;
        order.push(`end ${args[2]}`);
        return { code: 0, stdout: "", stderr: "" };
      },
      refresh: async () => undefined,
    };
    const handlers = reqRmHandlers(deps);
    const a = handlers.rm({ project: "q", req: "a", rev: "r", why: "" });
    const b = handlers.rm({ project: "q", req: "b", rev: "r", why: "" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(order, ["start a"]);
    open();
    await Promise.all([a, b]);
    assert.deepEqual(order, ["start a", "end a", "start b", "end b"]);
  });
});

describe("界面：栏头的「删除」", () => {
  test("只给没开工的需求：待澄清、已敲定，且名下没有开工、合并、上线的步", () => {
    const cases: [string, string, string[], boolean][] = [
      ["待澄清、没步", "to-clarify", [], true],
      ["已敲定、步都没开工", "clarified", ["ready", "needs-details"], true],
      ["待澄清但名下有步开工了", "to-clarify", ["ready", "in-progress"], false],
      ["待澄清但名下有步合并了", "to-clarify", ["merged"], false],
      ["开发中", "in-development", ["in-progress"], false],
      ["已上线", "live", ["live"], false],
    ];
    for (const [name, state, steps, expect] of cases) {
      const r = { ...req("r", steps.map((s, i) => step(`s${i}`, s, { req: "r" }))), state };
      assert.equal(removable(r), expect, name);
    }
  });

  test("关联的规划会话：在跑禁用；空闲、等你、出错照样能删并提示不自动归档；已关闭、没有的不提", () => {
    const r = { ...req("r", []), state: "clarified" };
    const labels = plugin("p", "detail", { "pg.req": "r" });
    const cases: [string, ReturnType<typeof live>, ReturnType<typeof planGuard>][] = [
      ["没有会话", live(), "none"],
      ["快照还没到", { ready: false, agents: new Map() }, "none"],
      ["别的需求的会话在跑", live(agent("x", { status: "running", labels: plugin("p", "detail", { "pg.req": "other" }) })), "none"],
      ["细化会话在跑", live(agent("a", { status: "running", labels })), "run"],
      ["细化会话空闲", live(agent("a", { labels })), "open"],
      ["细化会话等你回话", live(agent("a", { status: "running", pending: 1, labels })), "open"],
      ["细化会话出错", live(agent("a", { status: "error", labels })), "open"],
      ["细化会话已关闭", live(agent("a", { status: "closed", labels })), "none"],
      ["pg 记下写过它的手动会话在跑", live(agent("m", { status: "running" })), "run"],
    ];
    const recorded = { ...r, sessions: [paseo("m")] };
    for (const [name, snapshot, expect] of cases) {
      assert.equal(planGuard(snapshot, "p", name.startsWith("pg 记下") ? recorded : r), expect, name);
    }
  });
});
