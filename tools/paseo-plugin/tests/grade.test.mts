// 步骤的难度与类型（shared/models.ts、shared/board.ts、client/confirm.ts、client/texts.ts）：困难原因的四项规范名、多类型标主、
// 还没开工的步查推荐模型、开工确认框带困难原因、旧版 pg 没给这几个字段时照「没登记」读。家名、模型名都是造的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { layersSchema, type Models, originOf, stepDataSchema, suggestedPick } from "../shared/board.ts";
import { choicesOf, levelOf, type Offered } from "../shared/models.ts";
import { gradeText, reasonText, typesText } from "../client/texts.ts";
import { hitNames } from "../client/words.ts";
import { EN, ZH } from "./i18n.mts";
import { layersInput } from "./fixtures.mts";
import { type DispatchAsk, hardReason, openConfirm, sourceText } from "../client/confirm.ts";

const MODE = { id: "auto", label: "Auto", description: null, unattended: true };
const OFFERED: Offered[] = [
  {
    provider: "zz-alpha",
    label: "Alpha Code",
    pending: false,
    mode: MODE,
    modes: [MODE],
    error: null,
    models: [
      { id: "alpha-big", name: "Alpha Big", efforts: ["low", "high"], defaultEffort: "low" },
      { id: "alpha-mid", name: "Alpha Mid", efforts: ["low", "high"], defaultEffort: "high" },
    ],
  },
];

function table(over: Partial<Models> = {}): Models {
  return {
    steps: {},
    origins: {},
    sessions: {},
    fallback: { provider: "zz-alpha", model: "alpha-mid", effort: "high" },
    cells: {},
    owned: [],
    choices: choicesOf(OFFERED),
    offered: OFFERED,
    error: null,
    ...over,
  };
}

describe("难度与类型怎么写", () => {
  test("四项困难判定项用规范中文名", () => {
    assert.equal(hitNames(ZH, [1, 2, 3, 4]), "方案未定、高风险变更、跨仓库或协议变更、并发与时序");
    assert.equal(reasonText(EN, [1, 3]), "Why hard: Approach undecided, Cross-repo or protocol change");
    assert.equal(reasonText(ZH, [1, 3]), "困难原因：方案未定、跨仓库或协议变更");
    assert.equal(reasonText(ZH, [2, 4]), "困难原因：高风险变更、并发与时序");
  });

  test("全否、没登记不写困难原因", () => {
    assert.equal(reasonText(ZH, []), null);
    assert.equal(reasonText(ZH, null), null);
    assert.equal(reasonText(ZH, undefined), null);
  });

  test("多类型标主，单类型不标", () => {
    assert.equal(typesText(ZH, ["backend"]), "后端");
    assert.equal(typesText(ZH, ["backend", "docs"]), "后端（主）、文档");
    assert.equal(typesText(ZH, ["backend", "docs"], true), "后端");
    assert.equal(typesText(ZH, []), "");
  });

  test("难度加类型一句；列表上只写主类型", () => {
    assert.equal(gradeText(ZH, { difficulty: "hard", types: ["backend", "docs"] }), "困难 · 后端（主）、文档");
    assert.equal(gradeText(ZH, { difficulty: "hard", types: ["backend", "docs"] }, true), "困难 · 后端");
    assert.equal(gradeText(ZH, { difficulty: "medium", types: ["frontend"] }), "中等 · 前端");
    assert.equal(gradeText(ZH, { difficulty: null, types: [] }), "");
  });

  test("三格图标亮几格", () => {
    assert.deepEqual(["easy", "medium", "hard", null].map(levelOf), [1, 2, 3, 0]);
  });
});

describe("还没开工的步的推荐模型", () => {
  const hard = { step: "s1", difficulty: "hard", types: ["backend", "docs"] };

  test("pg next 给了建议的照它", () => {
    const models = table({
      steps: { s1: { provider: "zz-alpha", model: "alpha-big", effort: "high" } },
      cells: { "backend/hard": { provider: "zz-alpha", model: "alpha-mid", effort: "low" } },
    });
    assert.deepEqual(suggestedPick(models, hard), { provider: "zz-alpha", model: "alpha-big", effort: "high" });
  });

  test("等前置步、需求没澄清、候选的步不在 pg next 的队列里：按主类型和难度查模型表", () => {
    const models = table({ cells: { "backend/hard": { provider: "zz-alpha", model: "alpha-mid", effort: "low" } } });
    assert.deepEqual(suggestedPick(models, hard), { provider: "zz-alpha", model: "alpha-mid", effort: "low" });
  });

  test("模型表那一格派不了、档对不上的不写", () => {
    assert.equal(suggestedPick(table({ cells: { "backend/hard": { provider: "zz-alpha", model: "alpha-big", effort: "max" } } }), hard), null);
    assert.equal(suggestedPick(table({ cells: { "backend/hard": { provider: "zz-gone", model: "x", effort: "high" } } }), hard), null);
    assert.equal(suggestedPick(table({ cells: { "backend/hard": null } }), hard), null);
  });

  test("没登记难度或类型的不查", () => {
    const models = table({ cells: { "backend/hard": { provider: "zz-alpha", model: "alpha-mid", effort: "low" } } });
    assert.equal(suggestedPick(models, { step: "s1", difficulty: null, types: ["backend"] }), null);
    assert.equal(suggestedPick(models, { step: "s1", difficulty: "hard", types: [] }), null);
  });

  test("旧版插件服务端没给 cells 也不出错", () => {
    const { cells: _, ...old } = table();
    assert.equal(suggestedPick(old as Models, hard), null);
  });
});

describe("开工确认框的困难原因", () => {
  const ask = (over: Partial<DispatchAsk> = {}): DispatchAsk => ({
    kind: "start",
    label: "开工",
    project: "p",
    step: "s1",
    where: "某一步",
    ...over,
  });

  test("模型表对上：来源一行、困难原因单起一行", () => {
    const models = table({
      steps: { s1: { provider: "zz-alpha", model: "alpha-big", effort: "high" } },
      origins: { s1: originOf("backend/hard", undefined, undefined) },
    });
    const c = openConfirm(ask({ hits: [1, 3] }), models, { scrollable: true });
    assert.equal(sourceText(ZH, c, OFFERED), "模型表：后端 · 困难");
    assert.equal(hardReason(ZH, c), "困难原因：方案未定、跨仓库或协议变更");
  });

  test("回退兜底：来源自带括号，困难原因另起一行，不套括号", () => {
    const models = table({
      steps: { s1: { provider: "zz-alpha", model: "alpha-mid", effort: "high" } },
      origins: {
        s1: originOf("backend/hard", { here: null, used: null, gone: false, from: "fallback" }, undefined),
      },
    });
    const c = openConfirm(ask({ hits: [2] }), models, { scrollable: true });
    assert.equal(sourceText(ZH, c, OFFERED), "兜底（模型表「后端 · 困难」没设）");
    assert.equal(hardReason(ZH, c), "困难原因：高风险变更");
  });

  test("全否、没带、不是开工的不写", () => {
    const models = table();
    assert.equal(hardReason(ZH, openConfirm(ask({ hits: [] }), models, { scrollable: true })), null);
    assert.equal(hardReason(ZH, openConfirm(ask(), models, { scrollable: true })), null);
    assert.equal(hardReason(ZH, openConfirm(ask({ kind: "detail", hits: [1] }), models, { scrollable: true })), null);
  });
});

describe("旧版 pg 没给难度类型", () => {
  test("步的详情照没登记读", () => {
    const old = {
      step: "s1",
      name: "某一步",
      req: null,
      state: "ready",
      mark: null,
      running: false,
      no_deploy: false,
      completed_on: null,
      blocked_reason: null,
      resolved: [],
      project: { id: "p", name: "P" },
      kind: "fix",
      track: [],
      session: { status: "none", name: null, last_at: null, provider: null, model: null, effort: null },
      unavailable_agents: [],
      scope: [],
      intro: "",
      sections: [],
      blockers: [],
      commits: [],
      waiting: [],
      inbox_prerequisites: [],
      merged_on: null,
      deployed_on: null,
      branch_commits: { count: 0, last_at: null },
    };
    const step = stepDataSchema.parse(old);
    assert.equal(step.difficulty, null);
    assert.deepEqual(step.types, []);
    assert.equal(step.hits, null);
    assert.equal(gradeText(ZH, step), "");
  });

  test("新版给了的原样读；认不得的难度拒收", () => {
    const row = {
      step: "s1",
      name: "某一步",
      req: "r",
      state: "ready",
      mark: null,
      running: false,
      no_deploy: false,
      completed_on: null,
      blocked_reason: null,
      resolved: [],
    };
    const layers = (extra: object) => layersInput({ fixes: { count: 1, steps: [{ ...row, ...extra }] } });
    const parsed = layersSchema.parse(layers({ difficulty: "hard", types: ["backend", "docs"], hits: [1] }));
    const step = parsed.project_details[0]!.fixes.steps[0]!;
    assert.equal(step.difficulty, "hard");
    assert.deepEqual(step.types, ["backend", "docs"]);
    assert.deepEqual(step.hits, [1]);
    assert.equal(layersSchema.safeParse(layers({ difficulty: "extreme" })).success, false);
  });
});
