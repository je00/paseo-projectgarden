// 进度条的口径（client/sections.ts）：等部署的三段怎么数、项目进度按需求计数（栏头、左栏、名片、手机总览一个口径）和悬停细账、条的各段。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Requirement, StepRow } from "../shared/board.ts";
import { barParts, deployProgress, projectProgress, projectProgressText, projectProgressTip } from "../client/sections.ts";
import { EN, ZH } from "./i18n.mts";
import { step, req } from "./fixtures.mts";

describe("等部署：进度条三段", () => {
  test("做完的、已合并等部署的、总数；不部署的合并算做完不算等部署", () => {
    const steps = [
      step("a", "live"),
      step("b", "merged"),
      step("c", "merged"),
      step("d", "merged", { no_deploy: true }),
      step("e", "ready"),
    ];
    assert.deepEqual(deployProgress(steps), { done: 2, merged: 2, release: 0, total: 5 });
  });
  test("给了 pg 算好的做完数和总数就照它", () => {
    assert.deepEqual(deployProgress([step("b", "merged")], { done: 3, total: 9 }), { done: 3, merged: 1, release: 0, total: 9 });
  });
});

describe("项目进度：按需求计数", () => {
  type Progress = ReturnType<typeof projectProgress>;
  const with_ = (id: string, state: string, steps: StepRow[], done = 0): Requirement => ({ ...req(id, steps), state, progress: { total: steps.length, done } });
  // 已部署 1 条；a 全合并、b 已部署加已合并都算待部署；c 0 步、d 有没合并的步算其余
  const reqs = [
    with_("old", "live", [step("o1", "live"), step("o2", "live")], 2),
    with_("a", "open", [step("a1", "merged"), step("a2", "merged")]),
    with_("b", "open", [step("b1", "live"), step("b2", "merged")], 1),
    with_("c", "open", []),
    with_("d", "open", [step("d1", "merged"), step("d2", "ready")]),
  ];
  const deploy = projectProgress({ no_deploy: false, requirements: reqs });
  const noDeploy = projectProgress({ no_deploy: true, requirements: reqs });
  const zeroSteps = projectProgress({ no_deploy: false, requirements: [req("a", [])] });

  test("需求三段、步三段：含已部署的需求，不部署的项目没有青段", () => {
    const table: [Progress, Progress][] = [
      [deploy, { kind: "reqs", reqs: { done: 1, merged: 2, release: 0, total: 5 }, steps: { done: 3, merged: 4, release: 0, total: 8 }, noDeploy: false, noRelease: true }],
      [noDeploy, { kind: "reqs", reqs: { done: 1, merged: 0, release: 0, total: 5 }, steps: { done: 3, merged: 0, release: 0, total: 8 }, noDeploy: true, noRelease: true }],
      [projectProgress({ no_deploy: false, requirements: [with_("x", "live", [], 0), with_("y", "live", [step("y1", "live")], 1)] }),
        { kind: "reqs", reqs: { done: 2, merged: 0, release: 0, total: 2 }, steps: { done: 1, merged: 0, release: 0, total: 1 }, noDeploy: false, noRelease: true }],
      [projectProgress({ no_deploy: false, requirements: [req("a", []), req("b", [])] }),
        { kind: "reqs", reqs: { done: 0, merged: 0, release: 0, total: 2 }, steps: { done: 0, merged: 0, release: 0, total: 0 }, noDeploy: false, noRelease: true }],
      [projectProgress(undefined), { kind: "none" }],
      [projectProgress({ no_deploy: false, requirements: [] }), { kind: "none" }],
    ];
    for (const [got, want] of table) assert.deepEqual(got, want);
  });

  test("主文案、辅文案：0 步不写步数，0 需求写还没有需求；英文单复数", () => {
    const text = (i18n: typeof ZH, progress: Progress) => [projectProgressText(i18n, progress).main, projectProgressText(i18n, progress).sub];
    assert.deepEqual(text(ZH, deploy), ["1/5 需求", "8 步"]);
    assert.deepEqual(text(EN, deploy), ["1/5 reqs", "8 steps"]);
    assert.deepEqual(text(ZH, zeroSteps), ["0/1 需求", null]);
    assert.deepEqual(text(EN, zeroSteps), ["0/1 req", null]);
    assert.deepEqual(text(ZH, { kind: "none" }), ["还没有需求", null]);
    assert.deepEqual(text(EN, { kind: "none" }), ["No requirements yet", null]);
  });

  test("悬停细账两行：不部署的写已完成、不列待部署；0 步写还没拆步骤；读屏念两行", () => {
    const lines = (i18n: typeof ZH, progress: Progress) =>
      progress.kind === "reqs" ? projectProgressTip(i18n, progress).map((l) => [l.label, ...l.parts.map((p) => `${p.kind}:${p.text}`), l.total].join("|")) : [];
    assert.deepEqual(lines(ZH, deploy), ["需求|done:已部署 1|merged:待部署 2|共 5 条", "步骤|done:已部署 3|merged:待部署 4|共 8 步"]);
    assert.deepEqual(lines(ZH, noDeploy), ["需求|done:已完成 1|共 5 条", "步骤|done:已完成 3|共 8 步"]);
    assert.deepEqual(lines(EN, deploy), ["Requirements|done:Deployed 1|merged:To deploy 2|5 total", "Steps|done:Deployed 3|merged:To deploy 4|8 total"]);
    assert.deepEqual(lines(ZH, zeroSteps), ["需求|done:已部署 0|merged:待部署 0|共 1 条", "步骤|还没拆步骤"]);
    assert.equal(projectProgressText(ZH, noDeploy).a11y, "需求 已完成 1 共 5 条；步骤 已完成 3 共 8 步");
  });

  test("条的各段 0 步不出、超出截到总数", () => {
    const kinds = (done: number, merged: number, total: number) => barParts(done, merged, total).map((p) => `${p.kind}:${p.count}`);
    assert.deepEqual(kinds(1, 2, 4), ["done:1", "merged:2", "rest:1"]);
    assert.deepEqual(kinds(0, 0, 3), ["rest:3"]);
    assert.deepEqual(kinds(5, 2, 4), ["done:4"]);
    assert.deepEqual(barParts(0, 0, 0), []);
    assert.equal(barParts(1, 2, 4).reduce((sum, p) => sum + p.share, 0), 1);
  });
});
