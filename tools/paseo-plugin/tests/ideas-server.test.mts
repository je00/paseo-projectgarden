// 想法的服务端（server/ideas.ts）：记、改、删、存先后怎么调 pg（字经标准输入、带语言、取回编号），pg 没成回原话、照样重取，
// 存先后停手防抖、各项目各存各的；界面和服务端规整字的规则跟 pg 一样。界面那一半在 ideas.test.mts。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Idea } from "../shared/board.ts";
import { ideaText } from "../shared/ideas.ts";
import { problem } from "../shared/problem.ts";
import { type PgResult } from "../server/pg.ts";
import { addedId, type IdeaDeps, ideaHandlers } from "../server/ideas.ts";

/** 一个等着手动放行的承诺。 */
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const idea = (id: string, text: string, created_at = 0): Idea => ({ id, text, created_at });
const ok: PgResult = { code: 0, stdout: "", stderr: "" };

describe("服务端：记、改、删、存先后调 pg", () => {
  type Call = { args: string[]; input: string; lang?: string };
  function fake(results: PgResult[] = [], config: string | null = "/plans/shop/config.json") {
    const calls: Call[] = [];
    const reordered: [string, readonly string[]][] = [];
    let refreshed = 0;
    const deps: IdeaDeps = {
      config: async () => config,
      run: async (args, input, lang) => {
        calls.push({ args, input, ...(lang ? { lang } : {}) });
        return results.shift() ?? { code: 0, stdout: "", stderr: "" };
      },
      refresh: async () => {
        refreshed += 1;
      },
      reorder: async (project, order) => void reordered.push([project, order]),
      orderDelay: 0,
    };
    return { deps, calls, reordered, refreshed: () => refreshed };
  }
  const config = ["--config", "/plans/shop/config.json"];

  test("记：字照 pg 规整（分行照留）经标准输入交，带语言；回 pg 打的编号；改完重取看板", async () => {
    const { deps, calls, refreshed } = fake([{ code: 0, stdout: "登记想法 i20261202-061547\n", stderr: "" }]);
    const out = await ideaHandlers(deps).add({ project: "shop", text: " --all\r\n  也要 ", lang: "en" });
    assert.deepEqual(out, { ok: true, error: null, id: "i20261202-061547" });
    assert.deepEqual(calls, [{ args: ["idea", "add", ...config], input: "--all\n  也要", lang: "en" }]);
    assert.equal(refreshed(), 1);
  });

  test("记：pg 退 3（推送被拒，本地已提交）回没成和原话，也回标准输出里的编号", async () => {
    const { deps } = fake([{ code: 3, stdout: "登记想法 i20261202-090000\n", stderr: "推送被拒" }]);
    const out = await ideaHandlers(deps).add({ project: "shop", text: "x" });
    assert.deepEqual(out, { ok: false, error: problem("pg-failed", {}, "推送被拒"), id: "i20261202-090000" });
  });

  test("改、删：带编号，改的字经标准输入，删的空着", async () => {
    const { deps, calls } = fake();
    const ideas = ideaHandlers(deps);
    assert.deepEqual(await ideas.edit({ project: "shop", idea: "i1", text: "新的" }), { ok: true, error: null });
    assert.deepEqual(await ideas.rm({ project: "shop", idea: "i1" }), { ok: true, error: null });
    assert.deepEqual(calls, [
      { args: ["idea", "edit", "i1", ...config], input: "新的" },
      { args: ["idea", "rm", "i1", ...config], input: "" },
    ]);
  });

  test("空的不调 pg、不刷新，回「先写想法」", async () => {
    const { deps, calls, refreshed } = fake();
    const ideas = ideaHandlers(deps);
    assert.deepEqual(await ideas.add({ project: "shop", text: " \n " }), { ok: false, error: problem("idea-empty"), id: null });
    assert.deepEqual(await ideas.edit({ project: "shop", idea: "i1", text: "" }), { ok: false, error: problem("idea-empty") });
    assert.deepEqual(calls, []);
    assert.equal(refreshed(), 0);
  });

  test("pg 拒了：回原话、不重试，照样重取；本机没这个项目不调 pg", async () => {
    const said = "找不到想法 i1";
    const { deps, calls, refreshed } = fake([{ code: 2, stdout: "", stderr: said }]);
    const out = await ideaHandlers(deps).rm({ project: "shop", idea: "i1" });
    assert.deepEqual(out, { ok: false, error: problem("pg-failed", {}, said) });
    assert.equal(calls.length, 1);
    assert.equal(refreshed(), 1);

    const away = fake([], null);
    assert.deepEqual(await ideaHandlers(away.deps).add({ project: "far", text: "x" }), {
      ok: false,
      error: problem("project-not-local", { project: "far" }),
      id: null,
    });
    assert.deepEqual(await ideaHandlers(away.deps).order({ project: "far", order: ["a"] }), {
      ok: false,
      error: problem("project-not-local", { project: "far" }),
    });
    assert.deepEqual(away.calls, []);
  });

  test("存先后：连挪几下只调一次 pg idea order（最后那份，一行一个），前面几下回成；各项目各存各的；成了就地改看板缓存、不重取", async () => {
    const { deps, calls, reordered, refreshed } = fake();
    const ideas = ideaHandlers(deps);
    const outs = await Promise.all([
      ideas.order({ project: "shop", order: ["b", "a", "c"], lang: "zh" }),
      ideas.order({ project: "shop", order: ["c", "b", "a"], lang: "zh" }),
      ideas.order({ project: "ops", order: ["x"] }),
    ]);
    assert.deepEqual(outs, Array(3).fill({ ok: true, error: null }));
    assert.deepEqual(calls, [
      { args: ["idea", "order", ...config], input: "c\nb\na\n", lang: "zh" },
      { args: ["idea", "order", ...config], input: "x\n" },
    ]);
    assert.deepEqual([reordered, refreshed()], [[["shop", ["c", "b", "a"]], ["ops", ["x"]]], 0]);
  });

  test("存先后：停手前又记、删的照常先跑，先后后存、不丢（删了的照交，pg 跳过）；pg 没成回原话、整份重取", async () => {
    const { deps, calls, reordered, refreshed } = fake([ok, ok, { code: 3, stdout: "", stderr: "推送被拒" }]);
    const ideas = ideaHandlers(deps);
    const moving = ideas.order({ project: "shop", order: ["b", "a"] });
    await ideas.add({ project: "shop", text: "新的" });
    await ideas.rm({ project: "shop", idea: "a" });
    assert.deepEqual(await moving, { ok: false, error: problem("pg-failed", {}, "推送被拒") });
    assert.deepEqual(
      calls.map((c) => [c.args[1], c.input]),
      [["add", "新的"], ["rm", ""], ["order", "b\na\n"]],
    );
    assert.deepEqual([reordered, refreshed()], [[], 3]);
  });

  test("同一个项目连着记几条、到点存先后：一条跑完再跑下一条；别的项目不等；存先后等存着的那份看板改完才回（界面等回话才收拖完的那一下）", async () => {
    const order: string[] = [];
    const first = gate<PgResult>();
    const reordering = gate<void>();
    const held = gate<void>();
    const deps: IdeaDeps = {
      config: async (project) => `/plans/${project}/config.json`,
      run: async (args, input) => {
        order.push(`start ${input}`);
        const result = input === "一" ? await first.promise : { code: 0, stdout: "", stderr: "" };
        order.push(`end ${input}`);
        return result;
      },
      refresh: async () => {},
      reorder: async () => {
        reordering.open();
        await held.promise;
        order.push("reordered");
      },
      orderDelay: 0,
    };
    const ideas = ideaHandlers(deps);
    const a = ideas.add({ project: "shop", text: "一" });
    const b = ideas.add({ project: "shop", text: "二" });
    const c = ideas.add({ project: "ops", text: "三" });
    const d = ideas.order({ project: "shop", order: ["x"] }).then(() => order.push("replied"));
    await c;
    assert.deepEqual(order, ["start 一", "start 三", "end 三"]);
    first.open({ code: 0, stdout: "", stderr: "" });
    await Promise.all([a, b, reordering.promise]);
    held.open();
    await d;
    assert.deepEqual(order, ["start 一", "start 三", "end 三", "end 一", "start 二", "end 二", "start x\n", "end x\n", "reordered", "replied"]);
  });

  test("编号从 pg 打的那一行里取（中英文都认，同秒的带序号）", () => {
    assert.equal(addedId("登记想法 i20261202-061547"), "i20261202-061547");
    assert.equal(addedId("Recorded idea i20261202-034542-10\n"), "i20261202-034542-10");
    assert.equal(addedId(""), null);
  });

  test("界面和服务端规整字的规则跟 pg 一样：\\r\\n、\\r 换成 \\n，去掉整段首尾空白，中间照留", () => {
    assert.equal(ideaText("  a\r\n\tb\rc  \n"), "a\n\tb\nc");
    assert.equal(ideaText(" \r\n "), "");
  });
});
