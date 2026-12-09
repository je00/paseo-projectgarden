// 等前置步、由别的步细化、跟已开工步重叠（shared/after.ts 给结构，client/texts.ts 出字）：拆三段给界面只截中间的步名。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { afterParts, detailedParts, detailGuardParts, overlapParts } from "../shared/after.ts";
import { afterSentence, afterSplit } from "../client/texts.ts";
import { EN, ZH } from "./i18n.mts";

const a = { step: "a", name: "探路：怎么做", req: "r" };
const b = { step: "b", name: "修个错", req: null };

describe("由别的步细化", () => {
  test("一步、几步", () => {
    assert.deepEqual(detailedParts([a]), { role: "detail", first: a, count: 1 });
    assert.deepEqual(afterSplit(ZH, detailedParts([a])!), { head: "由「", name: "探路：怎么做", tail: "」细化" });
    assert.equal(afterSentence(ZH, detailedParts([a, b])), "由「探路：怎么做」等 2 步细化");
    assert.equal(afterSentence(EN, detailedParts([a, b])), "To be detailed by “探路：怎么做” and others (2 steps)");
    assert.equal(detailedParts([]), null);
  });
  test("待细化受阻：先认负责细化的步，再认前置步，都没有可以细化", () => {
    assert.equal(afterSentence(ZH, detailGuardParts({ detailed_by: [a], waiting_after: [b] })), "由「探路：怎么做」细化");
    assert.equal(afterSentence(ZH, detailGuardParts({ detailed_by: [], waiting_after: [b, a] })), "等「修个错」等 2 步合并");
    assert.equal(detailGuardParts({ detailed_by: [], waiting_after: [] }), null);
  });
  test("等前置步的照旧", () => {
    assert.equal(afterParts([b])?.role, "after");
    assert.equal(afterSentence(ZH, afterParts([b])), "等「修个错」合并");
    assert.equal(afterSentence(EN, afterParts([b])), "Waiting for “修个错” to merge");
    assert.equal(afterSentence(ZH, null), null);
  });
});

describe("跟已开工步重叠", () => {
  test("一步「与「名」重叠」，几步「与「名」等 N 步重叠」，没有返回 null", () => {
    assert.deepEqual(afterSplit(ZH, overlapParts([a])!), { head: "与「", name: "探路：怎么做", tail: "」重叠" });
    assert.deepEqual(afterSplit(EN, overlapParts([a])!), { head: "Overlaps with “", name: "探路：怎么做", tail: "”" });
    assert.equal(afterSentence(ZH, overlapParts([b, a])), "与「修个错」等 2 步重叠");
    assert.equal(overlapParts([]), null);
  });
});
