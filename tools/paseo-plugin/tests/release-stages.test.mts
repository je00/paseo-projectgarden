// 部署、发布两个可选阶段的组合（client/stage-plan.ts）：跟 pgtool 同一份样例 spec/fixtures/layout/release-stages.json，
// 每种组合的格数、终点名、做完没有；项目时间轴 4 / 5 / 6 段。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { isDone, stepCells, stepEnd, timelineStages } from "../client/stage-plan.ts";
import { releaseLines, stageGapText, stepLook, stepStages } from "../client/detail.ts";
import { overlayStep } from "../client/overlay.ts";
import { removable } from "../client/req-rm.ts";
import { stepState } from "../client/words.ts";
import { merged } from "../server/autodeploy.ts";
import { EN } from "./i18n.mts";
import { step, stepData } from "./fixtures.mts";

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

describe("已部署算已合并之后", () => {
  const both = { no_deploy: false, no_release: false };
  test("自动推进、实时叠加、删需求、需求页步行都把已部署当合并过", () => {
    const deployed = step("s", "deployed", both);
    assert.equal(merged(deployed), true);
    assert.equal(overlayStep(deployed, { state: "run", agent: "a", gone: 0 }), deployed);
    assert.equal(removable({ state: "clarified", steps: [deployed] }), false);
    const looks: [string, object, string, string][] = [
      ["deployed", {}, "merged", "Deployed"],
      ["merged", { no_deploy: true }, "merged", "Merged, not released"],
      ["merged", {}, "merged", "Merged, not deployed"],
      ["live", { completed_on: "2026-12-01" }, "done", "Released Dec 1"],
    ];
    for (const [state, over, square, text] of looks) {
      const look = stepLook(EN, step("s", state, { ...both, ...over }), []);
      assert.deepEqual([look.square, look.text], [square, text], `${state} ${JSON.stringify(over)}`);
    }
  });

  test("六格轨：跳过部署直接发布的「已部署」画成已过、不写时间；没到的终点写还没发布", () => {
    const track = stepCells(both).map((state, i) => ({ state, at: i === 4 ? null : 1796100000 + i, tag: null }));
    const skipped = stepStages(stepData("s", "live", { ...both, track }))!;
    assert.deepEqual(skipped.slice(3).map((s) => [s.state, s.place, s.when?.kind ?? null]), [
      ["merged", "passed", "at"], ["deployed", "passed", null], ["live", "current", "at"],
    ]);
    const waiting = stepStages(stepData("s", "deployed", { ...both, track, deployed_on: "2026-12-01" }))!;
    assert.deepEqual(waiting.slice(4).map((s) => [s.place, s.cell]), [["current", "merged"], ["ahead", "ahead"]]);
    assert.equal(stageGapText(EN, waiting[5]!.gap!), "Not released yet");
  });

  test("需求详情的版本：全部目标照先后，未发写 null，主版本标在主目标上", () => {
    const r = (target: string, version: string | null, primary = false) => ({ repo: "app", target, primary, tag: null, version, at: null });
    assert.deepEqual(releaseLines({ releases: [r("cli", "v2"), r("web", "v2", true), r("docs", null)], version: "v2" }), [
      { name: "app/cli", version: "v2", main: false },
      { name: "app/web", version: "v2", main: true },
      { name: "app/docs", version: null, main: false },
    ]);
    assert.deepEqual(releaseLines({ releases: [r("cli", "v1"), r("web", null, true)], version: "v1" }).map((l) => l.main), [true, false]);
    assert.deepEqual(releaseLines({}), []);
  });
});
