// 删除需求和步（shared/、server/、client/ 下的 req-rm.ts、step-rm.ts）：pg 的预览照原样读进来；服务端预览不排队、执行排队带
// --cascade 和预览的 rev，理由留空按项目语言给默认句，pg 拒了回原话、照样重取；栏头按钮哪些有、关联会话在跑时禁用、删后落到哪。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { problem } from "../shared/problem.ts";
import { reqRmPreviewSchema } from "../shared/req-rm.ts";
import { stepRmPreviewSchema } from "../shared/step-rm.ts";
import type { PgResult } from "../server/pg.ts";
import { type ReqRmDeps, reqRmHandlers } from "../server/req-rm.ts";
import { stepRmHandlers } from "../server/step-rm.ts";
import { planGuard, removable } from "../client/req-rm.ts";
import { landing, stepGuard, stepRemovable } from "../client/step-rm.ts";
import { CANDIDATE_STEPS, FIXES } from "../client/words.ts";
import { agent, live, paseo, plugin, req, step } from "./fixtures.mts";

const cases = (name: string) =>
  (JSON.parse(readFileSync(new URL(`../../../spec/fixtures/layout/${name}.json`, import.meta.url), "utf8")) as { cases: { why: string; expect: unknown }[] }).cases;
const reqCases = cases("req-rm");
const stepCases = cases("step-rm");
const sample = reqCases[0]!.expect as { rev: string };
const attachments = (stepCases[0]!.expect as { attachments: unknown }).attachments;

test("预览：pg 规范里的每个样例都照原样读进来，附件三段也不丢", () => {
  for (const c of reqCases) assert.deepEqual(reqRmPreviewSchema.parse(c.expect), c.expect, c.why);
  for (const c of stepCases) assert.deepEqual(stepRmPreviewSchema.parse(c.expect), c.expect, c.why);
  assert.deepEqual(reqRmPreviewSchema.parse({ ...sample, attachments }), { ...sample, attachments });
  assert.equal(stepRmPreviewSchema.safeParse(sample).success, false, "需求的预览不当步的认");
});

// 需求和步两套：参数、默认句不同，排队、刷新、报错一样
const KINDS = [
  { kind: "req", handlers: reqRmHandlers, zh: "项目负责人在看板上删除了这条需求", en: "The Owner deleted this requirement on the board" },
  { kind: "step", handlers: stepRmHandlers, zh: "项目负责人在看板上删除了这一步", en: "The Owner deleted this step on the board" },
] as const;

for (const K of KINDS) {
  const call = <T extends object>(o: T) => ({ ...o, [K.kind]: "editor" }) as T & { req: string; step: string };
  describe(`服务端：${K.kind} 的预览和删除调 pg`, () => {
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
      return { handlers: K.handlers(deps), calls, refreshed: () => refreshed };
    }
    const config = ["--config", "/plans/p/config.json"];
    const said = "删除预览变了，重新预览后再删";
    const good = K.kind === "req" ? sample : stepCases[0]!.expect;

    test("预览：只读、不刷新；读得懂回预览，pg 报错或输出认不出回原因", async () => {
      const rows: { name: string; result: PgResult; expect: unknown }[] = [
        { name: "成", result: { code: 0, stdout: JSON.stringify(good), stderr: "" }, expect: { preview: good, error: null } },
        { name: "拒", result: { code: 1, stdout: "", stderr: "没有这一项" }, expect: { preview: null, error: problem("pg-failed", {}, "没有这一项") } },
      ];
      for (const c of rows) {
        const f = fake([c.result]);
        assert.deepEqual(await f.handlers.preview(call({ project: "p", lang: "en" as const })), c.expect, c.name);
        assert.deepEqual(f.calls, [{ args: [K.kind, "rm", "editor", "--preview", "--json", ...config], lang: "en" }], c.name);
        assert.equal(f.refreshed(), 0, c.name);
      }
      const garbled = await fake([{ code: 0, stdout: "{", stderr: "" }]).handlers.preview(call({ project: "p" }));
      assert.deepEqual(garbled.error && { code: garbled.error.code, params: garbled.error.params }, { code: "pg-bad-output", params: { command: `pg ${K.kind} rm --preview` } });
      assert.deepEqual(await fake([], null).handlers.preview(call({ project: "p" })), {
        preview: null,
        error: problem("project-not-local", { project: "p" }),
      });
    });

    test("删除：每次带 --cascade 和预览的 rev；理由留空按项目语言给默认句，填了照填的；办完重取看板", async () => {
      const rows: { language: "zh" | "en"; why: string; reason: string }[] = [
        { language: "zh", why: "", reason: K.zh },
        { language: "en", why: "  \n ", reason: K.en },
        { language: "zh", why: " 不做了 ", reason: "不做了" },
      ];
      for (const c of rows) {
        const f = fake([], c.language);
        assert.deepEqual(await f.handlers.rm(call({ project: "p", rev: "3ef6a7bcb8af", why: c.why, lang: "en" as const })), { ok: true, error: null });
        assert.deepEqual(f.calls, [
          { args: [K.kind, "rm", "editor", "--why", c.reason, "--cascade", "--rev", "3ef6a7bcb8af", ...config], lang: "en" },
        ]);
        assert.equal(f.refreshed(), 1);
      }
    });

    test("删除：pg 拒了（清单变了、已开工）回原话、照样重取；本机没这个项目不调 pg", async () => {
      const refused = fake([{ code: 1, stdout: "", stderr: said }]);
      assert.deepEqual(await refused.handlers.rm(call({ project: "p", rev: "old", why: "" })), {
        ok: false,
        error: problem("pg-failed", {}, said),
      });
      assert.equal(refused.refreshed(), 1);
      const away = fake([], null);
      assert.deepEqual(await away.handlers.rm(call({ project: "p", rev: "old", why: "" })), {
        ok: false,
        error: problem("project-not-local", { project: "p" }),
      });
      assert.deepEqual(away.calls, []);
    });
  });
}

test("同一个项目连点两次（删需求接着删步）：第二次等第一次跑完才调 pg", async () => {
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
  const a = reqRmHandlers(deps).rm({ project: "q", req: "a", rev: "r", why: "" });
  const b = stepRmHandlers(deps).rm({ project: "q", step: "b", rev: "r", why: "" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ["start a"]);
  open();
  await Promise.all([a, b]);
  assert.deepEqual(order, ["start a", "end a", "start b", "end b"]);
});

describe("界面：栏头的「删除」", () => {
  test("只给没开工的需求：待澄清、已敲定，且名下没有开工、合并、部署的步", () => {
    const cases: [string, string, string[], boolean][] = [
      ["待澄清、没步", "to-clarify", [], true],
      ["已敲定、步都没开工", "clarified", ["ready", "needs-details"], true],
      ["待澄清但名下有步开工了", "to-clarify", ["ready", "in-progress"], false],
      ["待澄清但名下有步合并了", "to-clarify", ["merged"], false],
      ["开发中", "in-development", ["in-progress"], false],
      ["已部署", "live", ["live"], false],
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
    // 名下步的会话也算：细化某一步的会话（带 pg.step）在跑就禁用；pg 把同一个会话记在需求和步上，只算一次
    const own = { ...r, steps: [step("s1", "needs-details", { req: "r", sessions: [paseo("m")] })], sessions: [paseo("m")] };
    assert.equal(planGuard(live(agent("d", { status: "running", labels: plugin("p", "detail", { "pg.req": "r", "pg.step": "s1" }) })), "p", own), "run");
    assert.equal(planGuard(live(agent("m")), "p", own), "open");
  });
});

describe("界面：步骤栏头的「删除」", () => {
  test("只给没开工的步：待细化、待开工、候选（待分流、待决策）；开工、暂停、合并、部署的不给", () => {
    const rows: [string, string | null, boolean][] = [
      ["needs-details", null, true],
      ["ready", null, true],
      ["candidate", null, true],
      ["in-progress", null, false],
      ["in-progress", "paused", false],
      ["merged", null, false],
      ["live", null, false],
    ];
    for (const [state, mark, expect] of rows) assert.equal(stepRemovable(step("s", state, { mark })), expect, `${state} ${mark}`);
  });

  test("会话护栏：自己的会话、候选立项会话、所属需求的规划会话在跑都禁用；兄弟步在跑不拦，需求的规划会话空闲不算已开", () => {
    const own = (status: string, pending = 0) => agent("a", { status, pending, labels: plugin("p", "start", { "pg.step": "s1" }) });
    const sibling = agent("b", { status: "running", labels: plugin("p", "start", { "pg.step": "s2" }) });
    const promote = (status: string) => agent("c", { status, labels: plugin("p", "promote", { "pg.candidate": "s1" }) });
    const planner = (status: string) => agent("d", { status, labels: plugin("p", "detail", { "pg.req": "r" }) });
    const parent = { ...req("r", []), state: "clarified" };
    const rows: [string, ReturnType<typeof live>, typeof parent | null, ReturnType<typeof stepGuard>][] = [
      ["没有会话", live(), parent, "none"],
      ["自己的会话在跑", live(own("running")), parent, "run"],
      ["自己的会话空闲", live(own("idle")), parent, "open"],
      ["自己的会话等你回话", live(own("running", 1)), parent, "open"],
      ["候选立项会话在跑", live(promote("running")), null, "run"],
      ["候选立项会话空闲", live(promote("idle")), null, "open"],
      ["所属需求的规划会话在跑", live(planner("running")), parent, "run"],
      ["所属需求的规划会话空闲", live(planner("idle")), parent, "none"],
      ["兄弟步的会话在跑", live(sibling), parent, "none"],
      ["pg 记下的手动会话在跑", live(agent("m", { status: "running" })), null, "run"],
    ];
    for (const [name, snapshot, home, expect] of rows) {
      const s1 = step("s1", "ready", { sessions: name.startsWith("pg 记下") ? [paseo("m")] : [] });
      assert.equal(stepGuard(snapshot, "p", s1, home), expect, name);
    }
  });

  test("删成后落到哪：桌面不跳（栏自己顺延或收起），手机回删前记下的上级页，没有归属回项目页", () => {
    const rows: [boolean, string | null, ReturnType<typeof landing>][] = [
      [false, "r", null],
      [true, "r", { project: "p", req: "r" }],
      [true, FIXES, { project: "p", req: FIXES }],
      [true, CANDIDATE_STEPS, { project: "p", req: CANDIDATE_STEPS }],
      [true, null, { project: "p" }],
    ];
    for (const [compact, home, expect] of rows) assert.deepEqual(landing(compact, "p", home), expect, `${compact} ${home}`);
  });
});
