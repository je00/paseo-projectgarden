// 待开工、已暂停按此刻派不派得出去分蓝灰（client/sections.ts，需求「待开工按可派色区分」）：可开工、可接手、受阻的判定，
// 需求页顶上那张卡里的先后，项目页需求行第二行右边的六级状态字，受阻悬停气泡列哪些步，满槽提示条出不出。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Requirement, Row, StepRow } from "../shared/board.ts";
import {
  blockedTooltipItems,
  isBlockedOnlyByFull,
  isBlockedPaused,
  isResumablePaused,
  isStartableReady,
  projectFullBanner,
  requirementRowStatus,
  stepSections,
} from "../client/sections.ts";
import { workStatus } from "../client/overlay.ts";
import { EN, ZH } from "./i18n.mts";
import { step, row, full } from "./fixtures.mts";

describe("待开工、已暂停按此刻能不能派分蓝灰", () => {
  const ref = { step: "x", name: "前置", req: null };
  const fullBlock = { code: "full", used: 2, limit: 2, scope_items: [], missing: [] };
  const afterBlock = { code: "after", step: "x", name: "前置", req: null, scope_items: [], missing: [] };
  const ok = step("ok", "ready");
  const readyAfter = step("ba", "ready", { waiting_after: [ref], blocked: afterBlock, blocker_codes: ["after", "full"] });
  const readyFull = step("bf", "ready", { blocked: fullBlock, blocker_codes: ["full"] });
  const resumable = step("pr", "in-progress", { mark: "paused" });
  const pausedFull = step("pf", "in-progress", { mark: "paused", blocked: fullBlock, blocker_codes: ["full"] });
  const pausedAfter = step("pa", "in-progress", { mark: "paused", waiting_after: [ref], blocked: afterBlock, blocker_codes: ["after"] });

  test("可开工：待开工且前置、重叠、原因、代号全空", () => {
    assert.equal(isStartableReady(ok), true);
    assert.equal(isStartableReady(readyAfter), false);
    assert.equal(isStartableReady(readyFull), false);
    assert.equal(isStartableReady(step("o", "ready", { overlapping_steps: [ref] })), false);
    assert.equal(isStartableReady(step("c", "ready", { blocker_codes: ["unscoped"] })), false);
    assert.equal(isStartableReady(step("n", "needs-details")), false);
  });
  test("已暂停：没会话在跑、没被挡住的可接手，被挡住的算受阻", () => {
    assert.equal(isResumablePaused(resumable), true);
    assert.equal(isResumablePaused(step("r", "in-progress", { mark: "paused", running: true })), false);
    assert.equal(isResumablePaused(pausedFull), false);
    assert.equal(isResumablePaused(step("i", "in-progress")), false);
    assert.equal(isBlockedPaused(pausedFull), true);
    assert.equal(isBlockedPaused(pausedAfter), true);
    assert.equal(isBlockedPaused(resumable), false);
    assert.equal(isBlockedPaused(step("r", "in-progress", { mark: "paused", running: true, blocker_codes: ["full"] })), false);
  });
  test("单纯卡在并行上限：代号只有 full；旧版 pg 没给代号不算", () => {
    assert.equal(isBlockedOnlyByFull(readyFull), true);
    assert.equal(isBlockedOnlyByFull(pausedFull), true);
    assert.equal(isBlockedOnlyByFull(readyAfter), false);
    assert.equal(isBlockedOnlyByFull(step("old", "ready", { blocked: fullBlock })), false);
    assert.equal(isBlockedOnlyByFull(step("r", "in-progress", { mark: "paused", running: true, blocker_codes: ["full"] })), false);
  });
  test("需求页顶上那张卡：可开工的排在受阻的已细化前面，可接手的排在受阻的已暂停前面；能派的步行尾自带「开工」「接手」", () => {
    const order = (steps: StepRow[]) => stepSections(steps).open.map((s) => s.step);
    assert.deepEqual(order([readyFull, ok, readyAfter]), ["ok", "bf", "ba"]);
    assert.deepEqual(order([pausedFull, resumable]), ["pr", "pf"]);
  });

  // 行状态照 pg 的 work_status（这里用叠加层同一套 workStatus 算），状态字只看行上的代号和动作
  // where 是行所在的段，"waiting" 是段里等你处理的行（状态字照 pg）
  type Where = Row["stage"] | "waiting";
  const look = (where: Where, steps: StepRow[], kind: Row["kind"] = "requirement") => {
    const status = where === "waiting" ? { status_code: "waiting" } : workStatus(steps, kind === "fix" ? null : "q");
    const { code, tone, hover } = requirementRowStatus(row("q", where === "waiting" ? "develop" : where, { kind, ...status }));
    return [code, tone, hover];
  };
  const busy = step("run", "in-progress", { mark: "developing", running: true });
  const idle = step("si", "in-progress", { mark: "session-idle" });
  // [为什么, 段, 步, 行的种类, 期望的状态字、颜色、能不能悬停]
  const cases: [string, Where, StepRow[], Row["kind"], unknown[]][] = [
    ["1 有可接手的：蓝字「待接手」，压过待开工，有步在跑也亮", "develop", [resumable, ok, busy], "requirement", ["ready-to-resume", "blue", false]],
    ["2 有可开工的：蓝字「待开工」，有步在跑也亮", "develop", [pausedFull, ok, busy], "requirement", ["ready", "blue", false]],
    ["2 未开始的需求有可开工的：蓝字「待开工」", "develop", [readyFull, ok], "requirement", ["ready", "blue", false]],
    ["3 都派不了、有步在跑：留空（底行写了是哪一步）", "develop", [pausedFull, readyFull, busy], "requirement", [null, "gray", false]],
    ["3 都派不了、有步会话空闲：留空", "develop", [pausedFull, idle], "requirement", [null, "gray", false]],
    ["4 有受阻的已暂停：灰字「已暂停」，可悬停", "develop", [pausedAfter, readyAfter], "requirement", ["paused", "gray", true]],
    ["5 只有受阻的已细化步：灰字「已细化」，可悬停", "develop", [readyAfter], "requirement", ["detailed", "gray", true]],
    ["5 已合并加受阻的已细化步：灰字「已细化」", "develop", [step("m", "merged"), readyFull], "requirement", ["detailed", "gray", true]],
    ["6 别的照 pg 给的状态：已合并青", "develop", [step("m", "merged")], "requirement", ["merged", "teal", false]],
    ["6 别的照 pg 给的状态：待细化灰", "develop", [step("d", "needs-details")], "requirement", ["needs-details", "gray", false]],
    ["零碎修补行同样推导：可开工蓝", "develop", [readyAfter, ok], "fix", ["ready", "blue", false]],
    ["零碎修补行同样推导：全受阻灰字「已细化」", "develop", [readyAfter], "fix", ["detailed", "gray", true]],
    ["等你处理的行照 pg", "waiting", [ok], "requirement", ["waiting", "gray", false]],
  ];
  for (const [why, where, steps, kind, expect] of cases) test(why, () => assert.deepEqual(look(where, steps, kind), expect));

  test("悬停气泡：先已暂停后待开工，每步写简短原因，可派的不列", () => {
    const tip = blockedTooltipItems(ZH, [readyAfter, pausedFull, ok, readyFull, pausedAfter, resumable]);
    assert.deepEqual(
      tip.items.map((i) => [i.step, i.paused, i.reason]),
      [
        ["pf", true, "已达并行上限"],
        ["pa", true, "等「前置」合并"],
        ["ba", false, "等「前置」合并"],
        ["bf", false, "已达并行上限"],
      ],
    );
    assert.equal(tip.more, 0);
    const en = blockedTooltipItems(EN, [readyFull]);
    assert.equal(en.items[0]?.reason, "Parallel limit reached");
  });
  test("悬停气泡：超过 5 步只列前 5 步，余下给条数", () => {
    const many = Array.from({ length: 7 }, (_, i) => step(`s${i}`, "ready", { waiting_after: [ref], blocker_codes: ["after"] }));
    const tip = blockedTooltipItems(ZH, many);
    assert.deepEqual(tip.items.map((i) => i.step), ["s0", "s1", "s2", "s3", "s4"]);
    assert.equal(tip.more, 2);
  });

  const reqOf = (state: string, steps: StepRow[]): Requirement => ({
    req: `r-${state}`,
    title: state,
    state,
    progress: { total: steps.length, done: 0 },
    sections: [],
    steps,
    resolved: [],
    from_idea: [],
    sessions: [],
    auto: false,
  });
  test("满槽提示条：满了且有步单纯卡在上限才出，写占用、上限和几步", () => {
    const d = full({ seats: { used: 2, limit: 2 }, requirements: [reqOf("in-progress", [readyFull, readyAfter])], fixes: { count: 1, steps: [pausedFull] } });
    assert.deepEqual(projectFullBanner(d), { used: 2, limit: 2, count: 2, resume: true });
    const ready = full({ seats: { used: 3, limit: 2 }, requirements: [reqOf("in-progress", [readyFull])] });
    assert.deepEqual(projectFullBanner(ready), { used: 3, limit: 2, count: 1, resume: false });
  });
  test("满槽提示条：没满、全卡在前置或范围、旧版 pg 没给占用、已完成的需求都不出", () => {
    assert.equal(projectFullBanner(full({ seats: { used: 1, limit: 2 }, requirements: [reqOf("in-progress", [readyFull])] })), null);
    assert.equal(projectFullBanner(full({ seats: { used: 2, limit: 2 }, requirements: [reqOf("in-progress", [readyAfter, pausedAfter])] })), null);
    assert.equal(projectFullBanner(full({ requirements: [reqOf("in-progress", [readyFull])] })), null);
    assert.equal(projectFullBanner(full({ seats: { used: 2, limit: 2 }, requirements: [reqOf("live", [readyFull])] })), null);
  });
});
