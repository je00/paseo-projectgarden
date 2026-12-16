// 部署、发布两个可选阶段的组合（client/stage-plan.ts）：跟 pgtool 同一份样例 spec/fixtures/layout/release-stages.json，
// 每种组合的格数、终点名、做完没有；项目时间轴 4 / 5 / 6 段。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { isDone, stepCells, stepEnd, timelineStages } from "../client/stage-plan.ts";
import { stepState } from "../client/words.ts";
import { EN } from "./i18n.mts";

const spec = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/release-stages.json", import.meta.url), "utf8")) as {
  cases: { deploy: boolean; hit: string[]; state: string; end: string; cells: number }[];
};

describe("两阶段组合跟 pg 一致", () => {
  for (const c of spec.cases) {
    const step = { no_deploy: !c.deploy, no_release: c.hit.length === 0, state: c.state };
    test(`${c.deploy ? "部署" : "不部署"}、命中 ${c.hit.join("+") || "无"}、${c.state}`, () => {
      assert.equal(stepCells(step).length, c.cells);
      assert.equal(stepState(EN, stepEnd(step)), c.end);
      assert.equal(isDone(step), c.state === "live");
    });
  }

  test("旧版 pg 的不部署步合并就算做完；要发布的合并后还没做完", () => {
    assert.equal(isDone({ state: "merged", no_deploy: true, no_release: true }), true);
    assert.equal(isDone({ state: "merged", no_deploy: true, no_release: false }), false);
    assert.equal(isDone({ state: "deployed", no_deploy: false, no_release: false }), false);
  });

  test("时间轴按项目开关 4 / 5 / 6 段", () => {
    const cases: [boolean, boolean, string[]][] = [
      [true, true, ["ideas", "promote", "develop", "deliver"]],
      [false, true, ["ideas", "promote", "develop", "deploy", "deliver"]],
      [true, false, ["ideas", "promote", "develop", "release", "deliver"]],
      [false, false, ["ideas", "promote", "develop", "deploy", "release", "deliver"]],
    ];
    for (const [no_deploy, no_release, stages] of cases) assert.deepEqual(timelineStages({ no_deploy, no_release }), stages);
    assert.deepEqual(timelineStages(null), ["ideas", "promote", "develop", "deploy", "deliver"]);
  });
});
