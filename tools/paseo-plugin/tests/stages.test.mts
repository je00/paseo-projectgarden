// 步骤页「进展」按阶段分段（需求「进度条与阶段条交互」第 5 条，client/detail.ts stepStages）：走过的收着带摘要，当前的展开，
// 左边竖向时间线的连线绿灰分段（detail.ts stageRail）、节点和段名的颜色（style.ts stageLook，需求「步骤进展改左侧时间线并去顶栏阶段条」），
// 没到的写还差什么；事实行按产生它的阶段归段；时刻没有就写「无记录」、合并部署只有日期的写日期；唯一的派活按钮跟需求页步骤行共用一个判定。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type StepData, stepDataSchema } from "../shared/board.ts";
import { stageGapText, stageRail, stageSummaryText, stageWhenText, type StageStep, stepStages, trackCell, trackIndex } from "../client/detail.ts";
import { contrast } from "../client/sections.ts";
import { stageLook } from "../client/style.ts";
import { derivePalette } from "../client/theme.ts";
import { PASEO_THEMES } from "./fixtures.mts";
import { stepAction, stepStageSpin } from "../client/sections.ts";
import { CJK, EN, ZH } from "./i18n.mts";
import { step as row, stepData } from "./fixtures.mts";

const FIVE = ["needs-details", "ready", "in-progress", "merged", "live"];
const FOUR = ["needs-details", "ready", "in-progress", "live"];
const COMMIT = { sha: "a", ts: 1796100000, subject: "feat: x", repo: "main" };
const LINK = { step: "b", name: "B", req: "r", state: "ready", no_deploy: false, no_release: true };

/** 一步的详情：格子照 cells、到过的格给 at（按 times 的先后），别的字段给最少的。 */
function data(state: string, over: Partial<StepData> = {}, times: (number | null)[] = [], cells = FIVE): StepData {
  return stepData("s", state, { track: cells.map((cell, index) => ({ state: cell, at: times[index] ?? null, tag: null })), ...over });
}

const DETAILED = { scope: ["client/a.ts"], difficulty: "medium" as const, types: ["frontend"] };

function places(step: StageStep, live = false) {
  return stepStages(step, live)!.map((s) => `${s.state}:${s.place}`);
}

describe("分几段、哪段在哪", () => {
  test("track 有几格就几段：之前走过、此刻这格当前、之后没到", () => {
    assert.deepEqual(places(data("in-progress", DETAILED)), [
      "needs-details:passed",
      "ready:passed",
      "in-progress:current",
      "merged:ahead",
      "live:ahead",
    ]);
  });

  test("不部署的步四格；合并了（state 还是 merged）算最后那格「已完成」", () => {
    const step = data("merged", { ...DETAILED, no_deploy: true }, [], FOUR);
    assert.equal(trackIndex(step), 3);
    assert.deepEqual(places(step), ["needs-details:passed", "ready:passed", "in-progress:passed", "live:current"]);
    assert.equal(trackCell(step, 3), "done");
  });

  test("track 空的（候选）、此刻不在格子上：不分段，给 null", () => {
    assert.equal(stepStages(data("candidate", {}, [], [])), null);
    assert.equal(stepStages(data("candidate")), null);
  });

  test("段的节点照栏头色签那套画：领不了的已细化是灰的，停在已合并是青的", () => {
    const blocked = data("ready", { ...DETAILED, blocked: { code: "full" } as StepData["blocked"], action: null });
    assert.equal(stepStages(blocked)![1].cell, "blocked");
    assert.equal(stepStages(data("merged", DETAILED))![3].cell, "merged");
    assert.equal(stepStages(data("in-progress", DETAILED))![0].cell, "passed");
  });
});

describe("左侧时间线", () => {
  const rails = (step: StageStep) =>
    stepStages(step)!
      .map((s, i, all) => Object.values(stageRail(s.place, i === 0, i === all.length - 1)).join("/"))
      .join(" ");
  test("连线：进当前段（含）为止绿、往下灰；头段没上截、末段没下截", () => {
    for (const [step, want] of [
      [data("in-progress", DETAILED), "none/passed passed/passed passed/ahead ahead/ahead ahead/none"],
      [data("needs-details"), "none/ahead ahead/ahead ahead/ahead ahead/ahead ahead/none"],
      [data("merged", { ...DETAILED, no_deploy: true }, [], FOUR), "none/passed passed/passed passed/passed passed/none"],
    ] as const)
      assert.equal(rails(step), want);
  });
  test("转圈只在当前段：已登记、已细化、已开工会话在跑蓝转；已合并（要部署）项目在部署、部署会话在跑青转；别的不转", () => {
    // [此刻的格, 会话在跑, 项目在部署, 部署会话在跑, 不部署, 每段转不转]
    const cases: [string, boolean, boolean, boolean, boolean, string][] = [
      ["needs-details", true, false, false, false, "blue - - - -"],
      ["ready", true, false, false, false, "- blue - - -"],
      ["in-progress", true, false, false, false, "- - blue - -"],
      ["in-progress", false, false, false, false, "- - - - -"],
      ["merged", false, true, true, false, "- - - teal -"],
      ["merged", true, false, true, false, "- - - - -"],
      ["merged", false, true, false, false, "- - - - -"],
      ["merged", false, true, true, true, "- - - -"],
      ["live", true, true, true, false, "- - - - -"],
    ];
    for (const [state, running, deploying, deploySpin, noDeploy, want] of cases) {
      const step = data(state, { ...DETAILED, running, deploying, no_deploy: noDeploy }, [], noDeploy ? FOUR : undefined);
      const got = stepStages(step)!.map((stage) => stepStageSpin(stage, step, deploySpin) ?? "-").join(" ");
      assert.equal(got, want, `${state} ${running} ${deploying} ${deploySpin} ${noDeploy}`);
    }
  });
  test("没开工的步：单步细化会话在跑（叠过的 live 是 run，running 不算）时当前段照常蓝转，停着不转", () => {
    const spins = ([state, live]: readonly [string, "run" | "finished" | "wait"], step = { ...data(state, DETAILED), live }) =>
      stepStages(step)!.map((stage) => stepStageSpin(stage, step, false) ?? "-").join(" ");
    const cases = [["needs-details", "run"], ["ready", "run"], ["needs-details", "finished"], ["needs-details", "wait"]] as const;
    assert.deepEqual(cases.map((c) => spins(c)), ["blue - - - -", "- blue - - -", "- - - - -", "- - - - -"]);
  });
  for (const [name, theme] of Object.entries(PASEO_THEMES)) {
    const p = derivePalette(theme);
    test(`${name}：此刻这格带光晕、段名在页面上 ≥ 4.5；已部署满成功色、已合并点用已合并字色（≥ 4.5）；走过、没到的不带光晕、用主题字色`, () => {
      for (const kind of ["current", "blocked", "merged", "done"] as const) {
        const look = stageLook(kind, p, theme);
        assert.ok(look.halo && contrast(look.name, theme.surface0)! >= 4.5, `${kind} 段名 ${look.name}`);
      }
      assert.equal(stageLook("current", p, theme).dot, theme.accent);
      assert.equal(stageLook("done", p, theme).dot, theme.statusSuccess);
      assert.equal(stageLook("merged", p, theme).dot, p.mergedText);
      assert.ok(contrast(p.mergedText, theme.surface0)! >= 4.5, `已合并点 ${p.mergedText}`);
      const plain = (["passed", "ahead"] as const).map((kind) => [stageLook(kind, p, theme).halo, stageLook(kind, p, theme).name]);
      assert.deepEqual(plain, [[null, theme.foreground], [null, theme.foregroundMuted]]);
    });
  }
});

describe("标题行的时刻", () => {
  test("有 at 的写到秒；没到的段不写时刻", () => {
    const stages = stepStages(data("in-progress", DETAILED, [1796177953, 1796184242, 1796189933]))!;
    assert.deepEqual(stages.map((s) => s.when), [
      { kind: "at", at: 1796177953 },
      { kind: "at", at: 1796184242 },
      { kind: "at", at: 1796189933 },
      null,
      null,
    ]);
    assert.equal(stageWhenText(ZH, stages[2].when!), "12-02 13:38");
  });

  test("走过的、当前的格没有 at 写「无记录」，不拿别的时刻顶", () => {
    const stages = stepStages(data("in-progress", { ...DETAILED, commits: [COMMIT] }))!;
    assert.deepEqual(stages.slice(0, 3).map((s) => s.when), [{ kind: "none" }, { kind: "none" }, { kind: "none" }]);
    assert.equal(stageWhenText(ZH, { kind: "none" }), "无记录");
    assert.equal(stageWhenText(EN, { kind: "none" }), "No record");
  });

  test("已合并、已部署没有 at 但有日期：只写日期", () => {
    const stages = stepStages(data("live", { ...DETAILED, merged_on: "2026-11-12", deployed_on: "2026-11-13" }))!;
    assert.deepEqual(stages[3].when, { kind: "day", day: "2026-11-12" });
    assert.deepEqual(stages[4].when, { kind: "day", day: "2026-11-13" });
    assert.equal(stageWhenText(ZH, stages[4].when!), "11-13");
  });

  test("已部署没有部署日期再看收口日期；不部署的「已完成」看合并日期", () => {
    const live = stepStages(data("live", { ...DETAILED, completed_on: "2026-11-20" }))!;
    assert.deepEqual(live[4].when, { kind: "day", day: "2026-11-20" });
    const done = stepStages(data("live", { ...DETAILED, no_deploy: true, merged_on: "2026-11-18", completed_on: "2026-11-20" }, [], FOUR))!;
    assert.deepEqual(done[3].when, { kind: "day", day: "2026-11-18" });
  });
});

describe("没到的段写还差什么", () => {
  test("待细化：待开工只列缺的几样，已开工还没人领，已合并还没合并，已部署还没部署", () => {
    const stages = stepStages(data("needs-details", { difficulty: "easy" }))!;
    assert.deepEqual(stages.map((s) => s.gap), [
      null,
      { kind: "missing", missing: ["scope", "types"] },
      { kind: "nobody" },
      { kind: "not-merged" },
      { kind: "not-deployed" },
    ]);
    assert.deepEqual(
      stages.slice(1).map((s) => stageGapText(ZH, s.gap!)),
      ["还差范围、类型", "还没人领", "还没合并", "还没部署"],
    );
  });

  test("不部署的步最后一格「已完成」写还没合并", () => {
    const stages = stepStages(data("ready", { ...DETAILED, no_deploy: true }, [], FOUR))!;
    assert.deepEqual(stages[3].gap, { kind: "not-merged" });
  });

  test("英文里没有中文", () => {
    const stages = stepStages(data("needs-details"))!;
    for (const stage of stages.slice(1)) assert.doesNotMatch(stageGapText(EN, stage.gap!), CJK);
    assert.equal(stageGapText(EN, stages[1].gap!), "Missing scope, difficulty, types");
  });
});

describe("事实行归哪一段", () => {
  const facts = (step: StageStep, live = false) =>
    Object.fromEntries(stepStages(step, live)!.map((s) => [s.state, s.facts.join(",")]));

  test("已开工：难度、范围、前置、负责细化归待开工，谁在做、模型、提交归已开工，后续归已合并", () => {
    const step = data("in-progress", {
      ...DETAILED,
      difficulty: "hard",
      hits: [1],
      after: [LINK],
      detailers: [{ ...LINK, step: "probe", state: "live" }],
      dependents: [LINK],
      commits: [COMMIT],
    });
    assert.deepEqual(facts(step), {
      "needs-details": "",
      ready: "grade,hardReasons,scope,after,detailers",
      "in-progress": "who,model,commits",
      merged: "dependents",
      live: "",
    });
  });

  test("还没开工：推荐模型归待开工；没人领的已开工那段没有事实行", () => {
    assert.deepEqual(facts(data("ready", DETAILED)), {
      "needs-details": "",
      ready: "suggested,grade,scope",
      "in-progress": "",
      merged: "",
      live: "",
    });
  });

  test("待细化：缺的已写在还差里，不画「待补充」「还没写」；已经写了的前置步照样列", () => {
    assert.equal(facts(data("needs-details", { difficulty: "easy", after: [LINK] })).ready, "after");
    assert.equal(facts(data("needs-details", { ...DETAILED, scope: [] })).ready, "suggested,grade");
  });

  test("开工前对上的会话（细化会话）放当前那段", () => {
    assert.equal(facts(data("needs-details"), true)["needs-details"], "who,model");
    assert.equal(facts(data("needs-details"), true)["in-progress"], "");
  });

  test("负责细化：有 detailers 读它，旧版 pg 没给读 detailed_by", () => {
    const old = data("needs-details", { detailed_by: [{ step: "x", name: "X", req: "r" }] });
    assert.deepEqual(old.detailers, []);
    assert.equal(facts(old).ready, "detailers");
  });

  test("已部署：部署标签归已部署；不部署的步后续步骤归最后那格", () => {
    const live = data("live", { ...DETAILED, commits: [COMMIT] });
    live.track[4].tag = "deploy/20261125-1020Z";
    assert.equal(facts(live).live, "tag");
    const done = data("live", { ...DETAILED, no_deploy: true, dependents: [LINK] }, [], FOUR);
    assert.equal(facts(done).live, "dependents");
  });
});

describe("走过的段收着时的摘要", () => {
  test("待开工是难度加类型，已开工是提交数，已合并是后续几步；待细化没有", () => {
    const step = data("live", { ...DETAILED, commits: [COMMIT, { ...COMMIT, sha: "b" }, { ...COMMIT, sha: "c" }], dependents: [LINK, { ...LINK, step: "c" }] });
    const stages = stepStages(step)!;
    assert.deepEqual(stages.map((s) => s.summary), [
      null,
      { kind: "grade" },
      { kind: "commits", count: 3 },
      { kind: "dependents", count: 2 },
      null,
    ]);
    assert.equal(stageSummaryText(ZH, stages[2].summary!), "3 个提交");
    assert.equal(stageSummaryText(ZH, stages[3].summary!), "后续 2 步");
    assert.equal(stageSummaryText(EN, stages[2].summary!), "3 commits");
    assert.equal(stageSummaryText(EN, stages[3].summary!), "2 later");
  });

  test("提交只在分支上（列表空）的照分支上的数；没提交、没难度的老步骤没有摘要", () => {
    const branch = stepStages(data("merged", { ...DETAILED, branch_commits: { count: 4, last_at: null } }))!;
    assert.deepEqual(branch[2].summary, { kind: "commits", count: 4 });
    const old = stepStages(data("live"))!;
    assert.deepEqual(old.map((s) => s.summary), [null, null, null, null, null]);
    assert.deepEqual(old.map((s) => s.facts.length), [0, 0, 3, 0, 0]);
  });
});

describe("当前段唯一的派活按钮（需求页步骤行同一套）：照 pg 给这一步的动作", () => {
  test("开工、接手、细化照给；pg 没给（受阻、有会话、在澄清、已合并）、给的不是这三种都不给", () => {
    for (const action of [
      { id: "start", step: "s", mode: "take" },
      { id: "resume", step: "s", resume_kind: "orphan" as const },
      { id: "detail", step: "s" },
    ])
      assert.deepEqual(stepAction(row("s", "ready", { action })), action);
    assert.equal(stepAction(row("s", "ready", { action: null })), null);
    assert.equal(stepAction(row("s", "merged")), null);
    assert.equal(stepAction(row("s", "in-progress", { action: { id: "reply", step: "s" } })), null);
  });
});

describe("旧版 pg", () => {
  test("track 只有 state、没有 detailers：at、tag 当 null，detailers 当空", () => {
    const old = data("in-progress");
    const raw = { ...old, track: FIVE.map((state) => ({ state })) } as Record<string, unknown>;
    delete raw.detailers;
    const parsed = stepDataSchema.parse(raw);
    assert.deepEqual(parsed.track[4], { state: "live", at: null, tag: null });
    assert.deepEqual(parsed.detailers, []);
    assert.deepEqual(
      stepStages(parsed)!.slice(0, 3).map((s) => s.when),
      [{ kind: "none" }, { kind: "none" }, { kind: "none" }],
    );
  });
});
