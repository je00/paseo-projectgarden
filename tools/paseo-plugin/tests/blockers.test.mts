// 待开工步领不了的原因清单（shared/blockers.ts）：固定先后分段、同一步并成一块、重叠路径先露 3 处；
// 段名、单句原因按代号出字（client/texts.ts）；协议里步行和步详情的新字段（shared/board.ts）读得进，旧版 pg 缺的照缺读。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { type Blocker, stepDataSchema } from "../shared/board.ts";
import { blockerGroups, shownItems } from "../shared/blockers.ts";
import { blockedReason, blockedShort, blockerShort, blockerText, blockerTitle, scopeItemTexts } from "../client/texts.ts";
import { EN, ZH } from "./i18n.mts";

const layout = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/layers.json", import.meta.url), "utf8"));

const b = (over: Partial<Blocker> & { code: string }): Blocker => ({ scope_items: [], missing: [], ...over });
const at = (...paths: string[]) => paths.map((path) => ({ repo: "proj", path }));

describe("分段", () => {
  test("五类并存按前置、重叠、未写范围、范围写法有误、并行上限排，不管 pg 给的先后", () => {
    const groups = blockerGroups([
      b({ code: "full", used: 4, limit: 4 }),
      b({ code: "bad-scope" }),
      b({ code: "unscoped", step: "u", name: "旧版迁移", req: null }),
      b({ code: "overlap", step: "o", name: "分栏近况", req: "r", scope_items: at("a/", "b.ts") }),
      b({ code: "after", step: "a", name: "去代码称呼", req: "r2" }),
    ]);
    assert.deepEqual(
      groups.map((g) => g.code),
      ["after", "overlap", "unscoped", "bad-scope", "full"],
    );
    assert.deepEqual(
      groups.map((g) => g.titled),
      [true, true, true, false, false],
    );
    assert.deepEqual(
      groups.map((g) => blockerTitle(ZH, g.code)),
      ["需等前置步骤合并", "与以下已开工步骤范围重叠", "以下已开工步骤未填写范围", null, null],
    );
    assert.equal(blockerTitle(EN, "after"), "Waiting for these steps to merge");
    assert.deepEqual(groups[1].steps, [{ ref: { step: "o", name: "分栏近况", req: "r" }, items: at("a/", "b.ts") }]);
    assert.deepEqual(groups[2].steps[0].ref, { step: "u", name: "旧版迁移", req: null });
    assert.deepEqual(groups[3].lines.map((l) => blockerText(ZH, l)), ["这一步的范围写法有误，请运行 `pg plan check` 检查"]);
    assert.deepEqual(groups[4].lines.map((l) => blockerText(ZH, l)), ["已达并行上限（4/4 步）"]);
    assert.deepEqual(groups[4].lines.map((l) => blockerText(EN, l)), ["Parallel limit reached (4/4 steps)"]);
  });

  test("同一步只占一块，路径并起来去重；不同的步各一块、照 pg 的先后", () => {
    const [overlap] = blockerGroups([
      b({ code: "overlap", step: "x", name: "X", req: "r", scope_items: [...at("a", "b"), { machine: "m" }] }),
      b({ code: "overlap", step: "y", name: "Y", req: null, scope_items: at("c") }),
      b({ code: "overlap", step: "x", name: "X", req: "r", scope_items: [...at("b", "d"), { machine: "m" }] }),
    ]);
    assert.deepEqual(
      overlap.steps.map((s) => [s.ref.step, scopeItemTexts(ZH, s.items)]),
      [
        ["x", ["a", "b", "机器:m", "d"]],
        ["y", ["c"]],
      ],
    );
  });

  test("约定样例里 pg 给的阻塞数据照样分段", () => {
    const [guard] = layout.scope_guard;
    const groups = blockerGroups(guard.expect.map((w: Blocker) => ({ ...w, scope_items: w.scope_items ?? [], missing: [] })));
    assert.deepEqual(
      groups.map((g) => g.code),
      ["overlap", "unscoped", "full"],
    );
    assert.equal(groups[0].steps[0].items.length, 5);
    // 跨了仓库的每项带仓库名，机器写「机器:名」
    assert.deepEqual(scopeItemTexts(ZH, groups[0].steps[0].items), [
      "proj pkg/beta.txt",
      "proj pkg/alpha.txt",
      "archive docs/index.txt",
      "机器:测试机",
      "proj pkg/sub",
    ]);
    assert.deepEqual(groups[2].lines.map((l) => blockerText(ZH, l)), ["已达并行上限（2/2 步）"]);
  });

  test("并行上限没给数字、按步的原因缺指向、别的代号，照代号出字排在最后", () => {
    const groups = blockerGroups([
      b({ code: "clarify", req: "r", name: "看板" }),
      b({ code: "weird" }),
      b({ code: "full" }),
    ]);
    assert.deepEqual(
      groups.map((g) => [g.code, g.lines.map((l) => blockerText(ZH, l))]),
      [
        ["full", ["已达并行上限"]],
        ["other", ["需求「看板」还没敲定（用 `pg req confirm`）", "还领不了（weird）"]],
      ],
    );
  });

  test("没有原因不出段", () => {
    assert.deepEqual(blockerGroups([]), []);
  });
});

describe("重叠路径先露 3 处", () => {
  const items = ["a", "b", "c", "d", "e"];
  test("超过 3 处只露前 3 处，记还有几处；展开了全露", () => {
    assert.deepEqual(shownItems(items, false), { shown: ["a", "b", "c"], more: 2 });
    assert.deepEqual(shownItems(items, true), { shown: items, more: 0 });
  });
  test("3 处以内全露", () => {
    assert.deepEqual(shownItems(["a", "b", "c"], false), { shown: ["a", "b", "c"], more: 0 });
  });
});

describe("协议", () => {
  const base = {
    step: "s1",
    name: "某一步",
    req: "r",
    state: "ready",
    mark: null,
    running: false,
    no_deploy: false,
    completed_on: null,
    project: { id: "p", name: "P" },
    kind: "req",
    track: [],
    session: { status: "none", name: null, last_at: null, provider: null, model: null, effort: null },
    unavailable_agents: [],
    scope: [],
    intro: "",
    sections: [],
    commits: [],
    waiting: [],
    inbox_prerequisites: [],
    resolved: [],
    merged_on: null,
    deployed_on: null,
    branch_commits: { count: 0, last_at: null },
  };

  test("新版给的重叠步和结构化阻塞项原样读", () => {
    const ref = { step: "sort-list", name: "清单排序", req: "list-view" };
    const step = stepDataSchema.parse({
      ...base,
      overlapping_steps: [ref],
      blockers: [
        { code: "overlap", ...ref, scope_items: [{ repo: "proj", path: "content/list.txt" }] },
        { code: "full", used: 1, limit: 1 },
      ],
    });
    assert.deepEqual(step.overlapping_steps, [ref]);
    assert.deepEqual(step.blockers[0].scope_items, [{ repo: "proj", path: "content/list.txt" }]);
    assert.equal(blockerText(ZH, step.blockers[0]), "与已开工步骤「清单排序」重叠在 content/list.txt");
    assert.equal(step.blockers[0].req, "list-view");
    assert.equal(step.blockers[1].used, 1);
    assert.equal(step.blockers[1].limit, 1);
  });

  test("旧版 pg 没给重叠步、阻塞项只有原话的，照没有读", () => {
    const step = stepDataSchema.parse({ ...base, blockers: [{ code: "full" }] });
    assert.deepEqual(step.overlapping_steps, []);
    assert.deepEqual(step.blockers[0].scope_items, []);
    assert.equal(step.blockers[0].step, undefined);
    assert.equal(step.blockers[0].used, undefined);
  });
});

describe("列表行上那句（StepRow.blocked）", () => {
  const ref = { step: "o", name: "清单排序", req: "r" };
  test("写短；重叠几步的写「等 N 步」；带「领不了：」的一句给读屏和别的状态", () => {
    const overlap = { blocked: b({ code: "overlap", ...ref }), overlapping_steps: [ref, ref] };
    assert.equal(blockedShort(ZH, overlap), "与「清单排序」等 2 步重叠");
    assert.equal(blockedShort(EN, overlap), "Overlaps with “清单排序” and others (2 steps)");
    assert.equal(blockedReason(ZH, overlap), "领不了：与「清单排序」等 2 步重叠");
    // 英文接在「Can't start:」后面句首改小写
    assert.equal(blockedReason(EN, overlap), "Can't start: overlaps with “清单排序” and others (2 steps)");
    assert.equal(blockedShort(ZH, { blocked: null, overlapping_steps: [] }), null);
  });
  test("需求、细化、并行上限这类按代号；需求没给名的用不带名的说法", () => {
    assert.equal(blockerShort(ZH, b({ code: "clarify", req: "r", name: "看板" })), "需求「看板」还没澄清");
    assert.equal(blockerShort(ZH, b({ code: "clarify", req: null, name: null })), "需求还没澄清");
    assert.equal(blockerShort(EN, b({ code: "clarify", req: "r", name: "Board" })), "Requirement “Board” needs answers");
    assert.equal(blockerShort(EN, b({ code: "details", missing: ["scope"] })), "Not detailed yet");
    assert.equal(blockerText(ZH, b({ code: "details", missing: ["scope", "types"] })), "待细化，缺范围、类型");
  });
});
