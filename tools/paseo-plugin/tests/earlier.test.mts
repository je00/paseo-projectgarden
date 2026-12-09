// 项目栏「落地」段和需求栏（client/sections.ts）：最后完成那天怎么算，「更早」里完成的需求怎么逐批列。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EARLIER_BATCH, earlierCompleted, earlierShown, lastDone } from "../client/sections.ts";
import { FIXES } from "../client/words.ts";
import { step, req, row, full } from "./fixtures.mts";

describe("最后完成那天", () => {
  test("最后完成那天只看做完的步（不上线的合并也算做完）", () => {
    const steps = [
      step("a", "live", { completed_on: "2026-11-20" }),
      step("b", "merged", { completed_on: "2026-11-30" }),
      step("c", "merged", { no_deploy: true, completed_on: "2026-11-25" }),
      step("d", "live"),
    ];
    assert.equal(lastDone(steps), "2026-11-25");
    assert.equal(lastDone([step("x", "ready")]), null);
  });
});

describe("落地段：更早完成的需求逐批列", () => {
  const done = (id: string, on: string | null) => ({
    ...req(id, [step(`${id}1`, "live", { completed_on: on })]),
    state: "live",
  });
  test("近 7 天那组以外完成的需求，按完成日期从近到远，没日期的最后；没做完的不算", () => {
    const d = full({
      requirements: [done("old", "2026-10-01"), done("recent", "2026-11-30"), done("mid", "2026-11-10"), done("nodate", null), req("open", [])],
    });
    const list = earlierCompleted(d, [row("recent", "deliver")]);
    assert.deepEqual(list.map((r) => [r.req, r.completed]), [["mid", "2026-11-10"], ["old", "2026-10-01"], ["nodate", null]]);
    assert.equal(list[0]!.title, "需求mid");
    // 零碎修补全做完、pg 没给那行（withFixes）时也算一条，按名下最后完成的步排；pg 给了行或一步都没有时不重复列
    const fixes = { count: 2, steps: [step("f1", "live", { req: null, completed_on: "2026-10-20" }), step("f2", "live", { req: null, completed_on: "2026-09-01" })] };
    const order = (withFixes: boolean, f = fixes) => earlierCompleted({ ...d, fixes: f }, [row("recent", "deliver")], withFixes).map((r) => r.req);
    assert.deepEqual(order(true), ["mid", FIXES, "old", "nodate"]);
    assert.deepEqual([order(false), order(true, { count: 0, steps: [] })], [["mid", "old", "nodate"], ["mid", "old", "nodate"]]);
  });
  test("默认不列，按钮写下一批（最多 20 条）；点到头按钮消失", () => {
    assert.equal(EARLIER_BATCH, 20);
    assert.deepEqual(earlierShown(45, 0), { shown: 0, next: 20 });
    assert.deepEqual(earlierShown(45, 20), { shown: 20, next: 20 });
    assert.deepEqual(earlierShown(45, 40), { shown: 40, next: 5 });
    assert.deepEqual(earlierShown(45, 45), { shown: 45, next: 0 });
    assert.deepEqual(earlierShown(0, 0), { shown: 0, next: 0 });
  });
  test("选中的那条在更早里：至少列到它", () => {
    assert.deepEqual(earlierShown(45, 0, 24), { shown: 25, next: 20 });
    assert.deepEqual(earlierShown(45, 20, 3), { shown: 20, next: 20 });
  });
});
