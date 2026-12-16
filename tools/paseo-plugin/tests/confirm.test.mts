// 起会话的确认框（client/confirm.ts）：打开时填哪个模型、从哪来、要不要直接进「选择模型」那一屏；模型的「换」切到那一屏、
// 权限的「换」原地展开，一次只开一样；换了家权限回到那一家的预设；这一次改的只交给这一次；桌面、手机正文滚不滚；
// 规划框的场景、会话名和「合并后自动部署」。
// 不碰界面，家名都是造的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildModels, type Models, originOf, PLAN_AUTO_DEPLOY } from "../shared/board.ts";
import { choicesOf, type Offered, type OfferedMode } from "../shared/models.ts";
import { applyKeepsProject, applyPlan } from "../client/apply.ts";
import {
  applies,
  autoRequest,
  backToConfirm,
  bodyScrollable,
  chooseEffort,
  chooseMode,
  chooseApply,
  chooseModel,
  clarifyChoice,
  type DispatchAsk,
  hardReason,
  modelEdited,
  modeOf,
  modesHeight,
  openConfirm,
  planChoice,
  planRequest,
  planShown,
  planTitle,
  reasonOf,
  request,
  rememberAutoDeploy,
  type ShownPlan,
  showsAutoDeploy,
  sourceText,
  thisTimeOnly,
  toggle,
  toggleApply,
} from "../client/confirm.ts";
import { type ModeSettings, NO_MODES } from "../shared/modes.ts";
import { problem } from "../shared/problem.ts";
import { EN, ZH } from "./i18n.mts";

const ASK_MODE: OfferedMode = { id: "ask", label: "Ask First", description: "Asks before edits.", unattended: false };
const AUTO: OfferedMode = { id: "auto", label: "Auto", description: "Runs on its own.", unattended: true };
const FREE: OfferedMode = { id: "free", label: "Free Run", description: null, unattended: true };
const FLOW: OfferedMode = { id: "flow", label: "Flow", description: "Keeps going.", unattended: true };

const OFFERED: Offered[] = [
  {
    provider: "zz-alpha",
    label: "Alpha Code",
    pending: false,
    mode: ASK_MODE,
    modes: [ASK_MODE, AUTO, FREE],
    error: null,
    models: [
      { id: "alpha-big", name: "Alpha Big", efforts: ["low", "high", "xhigh"], defaultEffort: "low", effortLabels: { low: "Low", high: "High", xhigh: "Extra High" } },
      { id: "alpha-mid", name: "Alpha Mid", efforts: ["low", "high"], defaultEffort: "high", effortLabels: { low: "Low", high: "High" } },
      { id: "alpha-tiny", name: "Alpha Tiny", efforts: [], defaultEffort: null, effortLabels: {} },
    ],
  },
  {
    provider: "zz-beta",
    label: "Beta Agent With A Very Long Display Name",
    pending: false,
    mode: FLOW,
    modes: [FLOW],
    error: null,
    models: [{ id: "beta-one", name: "Beta One", efforts: ["max", "low"], defaultEffort: "max", effortLabels: { max: "max", low: "low" } }],
  },
  { provider: "zz-bare", label: "Bare", pending: false, mode: null, modes: [], error: null, models: [{ id: "bare-1", name: "Bare 1", efforts: [], defaultEffort: null }] },
];

const big = { provider: "zz-alpha", model: "alpha-big", effort: "xhigh" };
const beta = { provider: "zz-beta", model: "beta-one", effort: "max" };

type Origin = Models["origins"][string];
const PLANNING: Origin = { row: "dispatch", fallback: false, gone: false, written: null };

/** 五个会话格：立项与澄清、步骤细化、复盘没设、跟规划（pick 和来历都是规划的），部署与发布没设、落到兜底。 */
function sessions(pick: Models["fallback"] = big, origin: Origin = PLANNING, deploy: Models["fallback"] = beta): Models["sessions"] {
  const planning = { pick, origin };
  return {
    dispatch: planning,
    promote: planning,
    detail: planning,
    retro: planning,
    deploy: { pick: deploy, origin: { row: "deploy", fallback: true, gone: false, written: null } },
  };
}

function table(over: Partial<Models> = {}): Models {
  return {
    steps: { s1: big },
    origins: { s1: { row: "backend/hard", fallback: false, gone: false, written: null } },
    sessions: sessions(),
    fallback: beta,
    cells: {},
    owned: [],
    choices: choicesOf(OFFERED),
    offered: OFFERED,
    error: null,
    ...over,
  };
}

function ask(kind: DispatchAsk["kind"]): DispatchAsk {
  return { kind, label: "派", project: "p1", step: "s1", req: "r1", where: "某一件事" };
}

const DESK = { scrollable: true };

describe("打开时", () => {
  test("各类按钮查得到都先进确认框（不直发），两行收起；每种认模型表哪一格、模型从哪来", () => {
    const unsetDeploy = "兜底（模型表「部署与发布」没设）";
    const want: Record<DispatchAsk["kind"], [unknown, string, string]> = {
      plan: [big, "dispatch", "模型表：规划"],
      sync: [big, "dispatch", "模型表：规划"],
      digest: [big, "dispatch", "模型表：规划"],
      discuss: [big, "dispatch", "模型表：规划"],
      triage: [big, "dispatch", "模型表：规划"],
      promote: [big, "promote", "模型表：立项与澄清（跟规划）"],
      group: [big, "promote", "模型表：立项与澄清（跟规划）"],
      clarify: [big, "promote", "模型表：立项与澄清（跟规划）"],
      detail: [big, "detail", "模型表：步骤细化（跟规划）"],
      review: [big, "retro", "模型表：复盘（跟规划）"],
      deploy: [beta, "deploy", unsetDeploy],
      configure: [beta, "deploy", unsetDeploy],
      "configure-release": [beta, "deploy", unsetDeploy],
      release: [beta, "deploy", unsetDeploy],
      health: [beta, "deploy", unsetDeploy],
      "initial-commit": [beta, "deploy", unsetDeploy],
      start: [big, "backend/hard", "模型表：后端 · 困难"],
      resume: [big, "backend/hard", "模型表：后端 · 困难"],
      reassign: [beta, "backend/hard", "上次会话"],
    };
    for (const [kind, [pick, cell, source]] of Object.entries(want) as [DispatchAsk["kind"], [unknown, string, string]][]) {
      const c = openConfirm(ask(kind), table(), { ...DESK, last: beta });
      assert.deepEqual(c.pick, pick, kind);
      assert.equal(c.cell, cell, kind);
      assert.equal(sourceText(ZH, c, OFFERED), source, kind);
      assert.equal(c.open, null, `${kind} 查得到就收着`);
      assert.equal(c.reason, null, kind);
      assert.equal(modelEdited(c), false, kind);
    }
  });

  test("模型表那格思考强度对不上：照模型填好、档用这个模型的默认档，自动展开模型块并写明原因", () => {
    const c = openConfirm(ask("start"), table({ steps: { s1: { ...big, effort: "turbo" } } }), DESK);
    assert.deepEqual(c.pick, { ...big, effort: "low" });
    assert.equal(c.open, "model");
    assert.match(reasonOf(ZH, c, OFFERED)!, /思考强度 turbo.*Alpha Big 没有这一档/);
    assert.equal(sourceText(ZH, c, OFFERED), "模型表：后端 · 困难");
    assert.equal(sourceText(EN, c, OFFERED), "Model table: Backend · Hard");
    assert.match(reasonOf(EN, c, OFFERED)!, /thinking level turbo, but Alpha Big doesn't have it/);
    assert.equal(modelEdited(c), false, "打开时填的不算改过");
  });

  test("模型表那格的模型 Paseo 里没了：先照兜底填，展开模型块写原因", () => {
    const c = openConfirm(ask("clarify"), table({ sessions: sessions({ provider: "zz-alpha", model: "alpha-gone", effort: "low" }) }), DESK);
    assert.deepEqual(c.pick, beta);
    assert.equal(sourceText(ZH, c, OFFERED), "兜底");
    assert.equal(c.open, "model");
    assert.match(reasonOf(ZH, c, OFFERED)!, /alpha-gone/);
  });

  test("连兜底都填不出：不预填，直接进「选择模型」那一屏", () => {
    const c = openConfirm(ask("deploy"), table({ fallback: null, sessions: sessions(big, PLANNING, null) }), DESK);
    assert.equal(c.pick, null);
    assert.equal(c.open, "model");
    assert.ok(c.reason);
    assert.equal(request(c, OFFERED, NO_MODES), null, "没选模型派不了");
  });

  test("连兜底都填不出、选了一个模型：那句红字（原因）不再显示，回确认页也没有", () => {
    let c = openConfirm(ask("deploy"), table({ fallback: null, sessions: sessions(big, PLANNING, null) }), DESK);
    assert.equal(c.reason?.code, "fallback-failed");
    c = chooseModel(c, OFFERED, "zz-beta", "beta-one");
    assert.equal(reasonOf(ZH, c, OFFERED), null, "还在选择模型那一屏就不再显示");
    c = backToConfirm(c);
    assert.equal(c.reason, null);
    assert.notEqual(request(c, OFFERED, NO_MODES), null, "选了就能派");
  });

  test("pg 已经换成兜底、因为那格没写：照兜底填，收着，来源写明是兜底", () => {
    const t = table({ steps: { s1: beta }, origins: { s1: { row: "backend/hard", fallback: true, gone: false, written: null } } });
    const c = openConfirm(ask("start"), t, DESK);
    assert.deepEqual(c.pick, beta);
    assert.equal(sourceText(ZH, c, OFFERED), "兜底（模型表「后端 · 困难」没设）");
    assert.equal(c.open, null);
    assert.equal(c.reason, null);
  });

  test("pg 已经换成兜底、因为那格写的名单里没了：照兜底填，展开模型块，写那格写的什么、哪里不对", () => {
    const written = { ...big, effort: "ultra" };
    const t = table({ steps: { s1: beta }, origins: { s1: { row: "backend/hard", fallback: true, gone: true, written } } });
    const c = openConfirm(ask("start"), t, DESK);
    assert.deepEqual(c.pick, beta);
    assert.equal(sourceText(ZH, c, OFFERED), "兜底");
    assert.equal(c.open, "model");
    assert.equal(reasonOf(ZH, c, OFFERED), "模型表「后端 · 困难」：Alpha Code · Alpha Big · ultra（不支持该思考强度），先照兜底填好了");
    const planning = table({
      sessions: sessions(beta, { row: "dispatch", fallback: true, gone: true, written: { provider: "zz-alpha", model: "alpha-gone" } }),
    });
    const p = openConfirm(ask("detail"), planning, DESK);
    assert.equal(p.open, "model");
    assert.equal(reasonOf(ZH, p, OFFERED), "模型表「规划」：Alpha Code · alpha-gone（无此模型），先照兜底填好了");
  });

  test("派不了的原因跟模型表一个说法；用不了、Paseo 里没了的家，名字照 pg 缓存的显示名，档借别的模型同一档的显示名", () => {
    const off: Offered = { provider: "zz-off", label: "Off Co", pending: false, mode: null, modes: [], error: problem("provider-disabled"), models: [] };
    const offered = [...OFFERED, off];
    const cached = { "zz-off": { label: "Off Co", models: { "off-big": "Off Big" } }, "zz-gone": { label: "Gone Co", models: { "gone-1": "Gone One" } } };
    const t = (over: Partial<Models>) => table({ offered, cached, ...over });
    const offBig = { provider: "zz-off", model: "off-big", effort: "high" };
    const gone = { provider: "zz-gone", model: "gone-1" };
    const cases: [string, ReturnType<typeof openConfirm>, string, string][] = [
      ["模型表那格那家没启用", openConfirm(ask("start"), t({ steps: { s1: offBig } }), DESK),
        "模型表：Off Co · Off Big · High（未启用），先照兜底填好了", "Model table: Off Co · Off Big · High (disabled); using the fallback for now"],
      ["Paseo 里没有那一家", openConfirm(ask("start"), t({ steps: { s1: gone } }), DESK),
        "模型表：Gone Co · Gone One（不在 Paseo 中），先照兜底填好了", "Model table: Gone Co · Gone One (not in Paseo); using the fallback for now"],
      ["pg 已回退、写的那家没启用", openConfirm(ask("start"), t({ steps: { s1: beta }, origins: { s1: { row: "backend/hard", fallback: true, gone: true, written: offBig } } }), DESK),
        "模型表「后端 · 困难」：Off Co · Off Big · High（未启用），先照兜底填好了", "Model table “Backend · Hard”: Off Co · Off Big · High (disabled); using the fallback for now"],
      ["pg 已回退、只知道名单里没了", openConfirm(ask("start"), t({ steps: { s1: beta }, origins: { s1: { row: "backend/hard", fallback: true, gone: true, written: null } } }), DESK),
        "模型表「后端 · 困难」：已不在可用名单中，先照兜底填好了", "Model table “Backend · Hard”: not in model list; using the fallback for now"],
      ["部署与发布没设、兜底那家没启用", openConfirm(ask("deploy"), t({ fallback: offBig, sessions: sessions(big, PLANNING, null) }), DESK),
        "模型表「部署与发布」没设，兜底那格也派不了，选一个", "Model table “Deploy & release” isn't set, and the fallback can't be dispatched either; pick a model"],
      ["重派、上次那家 Paseo 里没了", openConfirm(ask("reassign"), t({}), { ...DESK, last: gone }),
        "上次会话：Gone Co · Gone One（不在 Paseo 中），先照兜底填好了", "Last session: Gone Co · Gone One (not in Paseo); using the fallback for now"],
      ["重派、上次的模型清单里没了", openConfirm(ask("reassign"), t({}), { ...DESK, last: { provider: "zz-alpha", model: "alpha-gone" } }),
        "上次会话：Alpha Code · alpha-gone（无此模型），先照兜底填好了", "Last session: Alpha Code · alpha-gone (unknown model); using the fallback for now"],
    ];
    for (const [name, c, zh, en] of cases) {
      assert.equal(reasonOf(ZH, c, offered, cached), zh, name);
      assert.equal(reasonOf(EN, c, offered, cached), en, name);
    }
    // 兜底那家也没启用时 pg 给的 used 是 null：项目没写兜底、本机默认写了的，说兜底派不了，不说没设
    const down = { here: offBig, used: null, gone: true, from: "fallback" };
    const built = buildModels([{ step: "s1", difficulty: "hard", types: ["backend"] }],
      { "backend/hard": down, fallback: { here: null, used: null, gone: false, from: "fallback" } }, { fallback: down }, offered);
    assert.equal(reasonOf(ZH, openConfirm(ask("start"), { ...built, cached, error: null }, DESK), offered, cached),
      "模型表「后端 · 困难」：Off Co · Off Big · High（未启用），兜底那格也派不了，选一个");
  });

  test("接手：跟开工一样照模型表推荐填，不照上次会话；困难原因照写", () => {
    const resume = { ...ask("resume"), hits: [1, 3] };
    const c = openConfirm(resume, table(), { ...DESK, last: beta });
    assert.deepEqual(c.pick, big);
    assert.equal(sourceText(ZH, c, OFFERED), "模型表：后端 · 困难");
    assert.match(hardReason(ZH, c)!, /^困难原因：/);
    assert.equal(hardReason(ZH, openConfirm({ ...ask("reassign"), hits: [1] }, table(), { ...DESK, last: beta })), null);
    const t = table({ steps: { s1: beta }, origins: { s1: { row: "backend/hard", fallback: true, gone: false, written: null } } });
    assert.equal(sourceText(ZH, openConfirm(ask("resume"), t, { ...DESK, last: big }), OFFERED), "兜底（模型表「后端 · 困难」没设）");
  });

  test("重派：上一个会话的模型现在派不了，照兜底填、展开写原因", () => {
    const c = openConfirm(ask("reassign"), table(), { ...DESK, last: { provider: "zz-gone", model: "x" } });
    assert.deepEqual(c.pick, beta);
    assert.equal(c.open, "model");
    assert.match(reasonOf(ZH, c, OFFERED)!, /^上次会话：zz-gone · x（不在 Paseo 中）/);
  });

  test("权限模式没人盯会停：收着不展开，权限行下面出提醒；Paseo 标了不用人点的不提醒", () => {
    const c = openConfirm(ask("start"), table(), DESK);
    assert.equal(c.open, null);
    const view = modeOf(c, OFFERED, { modes: { "zz-alpha": { id: "ask", label: "Ask First" } }, cells: {} });
    assert.equal(view.mode?.label, "Ask First");
    assert.equal(view.mode?.description, "Asks before edits.");
    assert.ok(view.warning);
    assert.equal(modeOf(c, OFFERED, NO_MODES).warning, null, "没选过照 Auto，不会停");
    assert.equal(modeOf(c, OFFERED, NO_MODES).mode?.id, "auto");
  });

  test("这一家 Paseo 没给模式清单：不让换，照实提醒", () => {
    const c = chooseModel(openConfirm(ask("start"), table(), DESK), OFFERED, "zz-bare", "bare-1");
    const view = modeOf(c, OFFERED, NO_MODES);
    assert.equal(view.modes.length, 0);
    assert.equal(view.mode, null);
    assert.ok(view.warning);
  });
});

describe("一格的来历（照 pg models show 的格子）", () => {
  const cell = (over: object) => ({ here: null, used: null, gone: false, from: null, ...over });
  test("项目自己写的、项目没写跟默认表的：写的（默认表那格）没了算没了、用兜底，写出写的什么；默认表也没写的只是用兜底；pg next 说没了（连通配那格也算）照它", () => {
    const fresh = { fallback: false, gone: false, written: null };
    const cases: [string, ReturnType<typeof cell>, ReturnType<typeof cell>, boolean | undefined, object][] = [
      ["backend/hard", cell({ here: big, gone: true, used: beta }), cell({}), undefined, { fallback: true, gone: true, written: big }],
      ["backend/hard", cell({ here: big, used: big }), cell({}), undefined, fresh],
      ["dispatch", cell({ used: beta, from: "fallback" }), cell({ here: big, gone: true, used: beta }), undefined, { fallback: true, gone: true, written: big }],
      ["dispatch", cell({ used: beta, from: "fallback" }), cell({ used: beta, from: "fallback" }), undefined, { fallback: true, gone: false, written: null }],
      ["dispatch", cell({ used: big, from: "default" }), cell({ here: big, used: big }), undefined, fresh],
      ["docs/easy", cell({ used: beta, from: "fallback" }), cell({}), true, { fallback: true, gone: true, written: null }],
    ];
    for (const [row, own, base, gone, want] of cases) assert.deepEqual(originOf(row, own, base, gone), { row, ...want }, row);
  });
});

describe("切屏和展开", () => {
  test("模型的「换」切到「选择模型」、权限的「换」原地展开，一次只开一样；再点收起", () => {
    let c = openConfirm(ask("start"), table(), DESK);
    c = toggle(c, "model");
    assert.equal(c.open, "model");
    c = toggle(c, "mode");
    assert.equal(c.open, "mode");
    c = toggle(c, "model");
    assert.equal(c.open, "model", "开着权限列表时点模型的「换」：列表收起，切到选择模型");
    c = toggle(c, "mode");
    c = toggle(c, "mode");
    assert.equal(c.open, null);
  });

  test("「选择模型」里选了再「返回」「完成」：回确认页，选的留着、标「仅本次」，这次选的权限也留着", () => {
    let c = chooseMode(openConfirm(ask("start"), table(), DESK), "free");
    c = toggle(c, "model");
    c = chooseModel(c, OFFERED, "zz-alpha", "alpha-mid");
    c = backToConfirm(c);
    assert.equal(c.open, null);
    assert.deepEqual(c.pick, { provider: "zz-alpha", model: "alpha-mid", effort: "high" });
    assert.equal(modelEdited(c), true);
    assert.equal(modeOf(c, OFFERED, NO_MODES).mode?.id, "free");
  });

  test("模型表对不上时一打开就在「选择模型」：选好返回，原因不再显示、来源写原来填的", () => {
    let c = openConfirm(ask("start"), table({ steps: { s1: { ...big, effort: "turbo" } } }), DESK);
    assert.equal(c.open, "model");
    c = backToConfirm(chooseModel(c, OFFERED, "zz-beta", "beta-one"));
    assert.equal(c.open, null);
    assert.equal(c.reason, null);
    assert.equal(reasonOf(ZH, c, OFFERED), null);
    assert.equal(modelEdited(c), true);
    assert.match(sourceText(ZH, c, OFFERED)!, /原来是 Alpha Code · Alpha Big · Low/);
  });

  test("点了别家的具体模型：模型跟着换，权限回到新那一家的预设（设置里选的，没选过 Auto）", () => {
    let c = chooseMode(openConfirm(ask("start"), table(), DESK), "free");
    c = chooseModel(c, OFFERED, "zz-beta", "beta-one");
    assert.deepEqual(c.pick, { provider: "zz-beta", model: "beta-one", effort: "max" });
    assert.equal(c.mode, null);
    assert.equal(modeOf(c, OFFERED, NO_MODES).mode?.id, "flow");
    assert.equal(modeOf(c, OFFERED, NO_MODES).edited, false);
    assert.equal(modelEdited(c), true);
    assert.equal(sourceText(ZH, c, OFFERED), "模型表：后端 · 困难（原来是 Alpha Code · Alpha Big · Extra High）");
  });

  test("同一家换模型：这次选的权限留着；原来的档新模型也有就留着，没有用新模型的默认档", () => {
    let c = chooseMode(openConfirm(ask("start"), table({ steps: { s1: { ...big, effort: "high" } } }), DESK), "free");
    c = chooseModel(c, OFFERED, "zz-alpha", "alpha-mid");
    assert.equal(c.pick?.effort, "high");
    assert.equal(modeOf(c, OFFERED, NO_MODES).mode?.id, "free");
    c = chooseModel(c, OFFERED, "zz-alpha", "alpha-tiny");
    assert.equal(c.pick?.effort, null);
    c = chooseModel(c, OFFERED, "zz-alpha", "alpha-big");
    assert.equal(c.pick?.effort, "low", "tiny 没有档，到 big 用 big 的默认档");
    c = chooseEffort(c, "high");
    assert.deepEqual(c.pick, { ...big, effort: "high" });
    assert.equal(modelEdited(c), false, "改回打开时那个就不算改过");
  });
});

describe("只交给这一次", () => {
  test("没改权限：不带 modeId，服务端照设置里的（存的晚到了也照存的）", () => {
    const c = openConfirm(ask("start"), table(), DESK);
    assert.deepEqual(request(c, OFFERED, NO_MODES), { model: big });
    assert.deepEqual(request(c, OFFERED, { modes: { "zz-alpha": { id: "free", label: "Free Run" } }, cells: {} }), { model: big });
  });

  test("改了权限：带上这次选的；选回预设那个就不算改", () => {
    let c = chooseMode(openConfirm(ask("start"), table(), DESK), "ask");
    assert.deepEqual(request(c, OFFERED, NO_MODES), { model: big, modeId: "ask" });
    assert.equal(modeOf(c, OFFERED, NO_MODES).edited, true);
    c = chooseMode(c, "auto");
    assert.equal(modeOf(c, OFFERED, NO_MODES).edited, false);
    assert.deepEqual(request(c, OFFERED, NO_MODES), { model: big });
  });
});

describe("同时应用到配置", () => {
  const alpha = (id: string, label: string) => ({ provider: "zz-alpha", id, label });
  const cells = (scopes: ModeSettings["cells"]): ModeSettings => ({ modes: {}, cells: scopes });

  test("权限预设照这一格解析：本格覆写（项目先于本机默认），跟规划的格认规划的覆写，别家的覆写不算；重派只认步的格", () => {
    const cases: [DispatchAsk["kind"], ModeSettings, string][] = [
      ["start", cells({ default: { "backend/hard": alpha("free", "Free Run") } }), "free"],
      ["start", cells({ default: { "backend/hard": alpha("free", "Free Run") }, "project:p1": { "backend/hard": alpha("ask", "Ask First") } }), "ask"],
      ["start", cells({ default: { "backend/hard": { provider: "zz-beta", id: "flow", label: "Flow" } } }), "auto"],
      ["clarify", cells({ default: { dispatch: alpha("free", "Free Run") } }), "free"],
      ["clarify", cells({ default: { dispatch: alpha("free", "Free Run"), promote: alpha("ask", "Ask First") } }), "ask"],
      ["reassign", cells({ default: { "backend/hard": alpha("free", "Free Run") } }), "free"],
    ];
    for (const [kind, settings, want] of cases) {
      const c = openConfirm(ask(kind), table(), { ...DESK, last: big });
      assert.equal(modeOf(c, OFFERED, settings).preset?.id, want, `${kind} ${JSON.stringify(settings.cells)}`);
    }
  });

  test("改了模型或权限、这次有对应的格才画勾；勾上默认本机默认，可改仅当前项目；勾着派出的请求钉住框里显示的权限", () => {
    const start = openConfirm(ask("start"), table(), DESK);
    assert.equal(applies(start, modeOf(start, OFFERED, NO_MODES)), false, "没改不画");
    const noCell = chooseModel(openConfirm(ask("reassign"), table({ origins: {} }), { ...DESK, last: big }), OFFERED, "zz-beta", "beta-one");
    assert.equal(applies(noCell, modeOf(noCell, OFFERED, NO_MODES)), false, "重派的步没登记类型难度，没有格");
    const edited = chooseModel(start, OFFERED, "zz-alpha", "alpha-mid");
    assert.equal(applies(edited, modeOf(edited, OFFERED, NO_MODES)), true);
    assert.deepEqual(request(edited, OFFERED, NO_MODES), { model: { provider: "zz-alpha", model: "alpha-mid", effort: "high" } });
    const ticked = toggleApply(edited);
    assert.equal(ticked.apply, "default");
    assert.equal(chooseApply(ticked, "project").apply, "project");
    assert.equal(chooseApply(edited, "project").apply, null, "没勾时选不了去处");
    assert.equal(toggleApply(ticked).apply, null);
    assert.deepEqual(request(ticked, OFFERED, NO_MODES), { model: { provider: "zz-alpha", model: "alpha-mid", effort: "high" }, modeId: "auto" });
  });

  test("「仅本次」：改过的行标，勾了「同时应用」就不标（写进配置了）", () => {
    const edited = chooseModel(openConfirm(ask("start"), table(), DESK), OFFERED, "zz-alpha", "alpha-mid");
    const view = modeOf(edited, OFFERED, NO_MODES);
    assert.equal(thisTimeOnly(edited, view, modelEdited(edited)), true);
    assert.equal(thisTimeOnly(toggleApply(edited), view, modelEdited(edited)), false);
    assert.equal(thisTimeOnly(edited, view, false), false, "没改的行本来就不标");
  });

  test("写什么：模型改了才写模型格；权限照「存完解析出来就是显示的」写上或清掉，跟上级、跟这一家默认一样的不存；去处决定作用域", () => {
    const own = cells({ default: { "backend/hard": alpha("free", "Free Run") } });
    const start = openConfirm(ask("start"), table(), DESK);
    const tick = (c: typeof start, scope: "default" | "project" = "default") => chooseApply(toggleApply(c), scope);
    const mid = { provider: "zz-alpha", model: "alpha-mid", effort: "high" };
    const cases: [string, typeof start, ModeSettings, object | null][] = [
      ["只改权限、本机默认", tick(chooseMode(start, "ask")), NO_MODES,
        { project: null, row: "backend/hard", model: null, modes: cells({ default: { "backend/hard": alpha("ask", "Ask First") } }) }],
      ["只改权限、仅当前项目", tick(chooseMode(start, "ask"), "project"), NO_MODES,
        { project: "p1", row: "backend/hard", model: null, modes: cells({ "project:p1": { "backend/hard": alpha("ask", "Ask First") } }) }],
      ["改回这一家的默认：清掉这一格的覆写", tick(chooseMode(start, "auto")), own, { project: null, row: "backend/hard", model: null, modes: NO_MODES }],
      ["只改模型、权限解析不变：不动设置", tick(chooseModel(start, OFFERED, "zz-alpha", "alpha-mid")), NO_MODES,
        { project: null, row: "backend/hard", model: mid, modes: null }],
      ["换了家：写模型，顺带清掉旧那家的覆写", tick(chooseModel(start, OFFERED, "zz-beta", "beta-one")), own,
        { project: null, row: "backend/hard", model: beta, modes: NO_MODES }],
      ["跟规划的格只改权限：写这一格的覆写，模型照旧跟规划", tick(chooseMode(openConfirm(ask("clarify"), table(), DESK), "ask")), NO_MODES,
        { project: null, row: "promote", model: null, modes: cells({ default: { promote: alpha("ask", "Ask First") } }) }],
      ["没勾不写", chooseMode(start, "ask"), NO_MODES, null],
    ];
    for (const [name, c, settings, want] of cases) assert.deepEqual(applyPlan(c, OFFERED, settings), want, name);
  });

  test("选本机默认、项目还用自己的：项目表自己写了这一格且改了模型，或项目给这一格存了这一家的权限，提一句", () => {
    const start = openConfirm(ask("start"), table(), DESK);
    const tick = (c: typeof start) => toggleApply(c);
    const projectMode = cells({ "project:p1": { "backend/hard": alpha("free", "Free Run") } });
    const mid = chooseModel(start, OFFERED, "zz-alpha", "alpha-mid");
    const cases: [string, typeof start, string[], ModeSettings, boolean][] = [
      ["改了模型、项目表写了这一格", tick(mid), ["backend/hard"], NO_MODES, true],
      ["改了模型、项目表没写", tick(mid), ["fallback"], NO_MODES, false],
      ["只改权限、项目表写了模型格：权限还是写到本机默认后照本机默认", tick(chooseMode(start, "ask")), ["backend/hard"], NO_MODES, false],
      ["项目存了这一格的权限", tick(chooseMode(start, "ask")), [], projectMode, true],
      ["选的是仅当前项目", chooseApply(tick(mid), "project"), ["backend/hard"], projectMode, false],
    ];
    for (const [name, c, owned, settings, want] of cases) assert.equal(applyKeepsProject(c, { owned }, settings), want, name);
  });
});

describe("正文滚不滚", () => {
  test("桌面（网页、不窄）交给宿主滚，按内容长高；手机、窄屏自己滚、按钮钉底", () => {
    assert.equal(bodyScrollable("web", false), true);
    assert.equal(bodyScrollable("web", true), false);
    assert.equal(bodyScrollable("ios", false), false);
    assert.equal(bodyScrollable("android", true), false);
    assert.equal(openConfirm(ask("start"), table(), { scrollable: false }).scrollable, false);
  });
  test("窗口矮时权限列表压矮，按钮还在视野里；窗口够高用满上限，再矮也有个底", () => {
    assert.equal(modesHeight(813), 220);
    assert.equal(modesHeight(553), 150);
    assert.equal(modesHeight(300), 88);
  });
});

describe("规划框的场景", () => {
  const ask = (deployAuto: boolean, lang: "zh" | "en" = "zh"): DispatchAsk =>
    ({ kind: "plan", project: "p", label: "规划", where: "项目管理", planning: { lang, deployAuto } });

  test("默认当面规划、没点过；会话名跟着场景、照项目语言，跟服务端起的一样", () => {
    assert.deepEqual([planChoice(ask(true)), planChoice({ kind: "digest" })], [{ mode: "interactive", autoDeploy: null, autoDeployTiming: null }, null]);
    const titles = (lang: "zh" | "en") => (["interactive", "organize", "advance"] as const).map((mode) => planTitle(ask(true, lang), { mode }));
    assert.deepEqual(titles("zh"), ["项目管理 规划｜当面规划", "项目管理 规划｜自动整理", "项目管理 规划｜自动推进"]);
    assert.deepEqual(titles("en"), ["项目管理 planning | interactive", "项目管理 planning | auto-organize", "项目管理 planning | auto-advance"]);
  });

  test("自动推进只在全自动部署项目显示选项，勾选后才发送时机", () => {
    for (const [deployAuto, mode, autoDeploy, autoDeployTiming, shown, sent] of [
      [true, "advance", true, "end", true, { autoDeploy: true, autoDeployTiming: "end" }],
      [true, "advance", true, "asap", true, { autoDeploy: true, autoDeployTiming: "asap" }],
      [true, "advance", false, "asap", true, {}],
      [false, "advance", true, "asap", false, {}],
      [true, "organize", true, "asap", false, {}],
      [true, "interactive", false, "end", false, {}],
    ] as const) {
      const choice: ShownPlan = { mode, autoDeploy, autoDeployTiming };
      assert.equal(showsAutoDeploy(ask(deployAuto), choice), shown);
      assert.deepEqual(planRequest(ask(deployAuto), choice), { mode, ...sent });
    }
    assert.equal(planRequest({ ...ask(true), kind: "digest" }, null), null);
  });

  test("按项目读写时机，旧布尔值默认统一部署，取消勾选仍记住上次时机", () => {
    const end = { enabled: false, timing: "end" } as const;
    const asap = { enabled: true, timing: "asap" } as const;
    const offAsap = { ...asap, enabled: false };
    const { schema, scope, version } = PLAN_AUTO_DEPLOY;
    assert.deepEqual([scope, version], ["host", 1]);
    assert.deepEqual(schema.parse({ projects: { p: false, q: true, r: { enabled: true }, s: asap } }).projects,
      { p: end, q: { ...end, enabled: true }, r: { ...end, enabled: true }, s: asap });
    const other = { q: asap };
    for (const [deployAuto, mode, toggle, autoDeployTiming, previous, shown, written] of [
      [true, "advance", null, null, undefined, end, null],
      [true, "advance", true, null, undefined, { ...end, enabled: true }, { ...other, p: { ...end, enabled: true } }],
      [true, "advance", false, null, asap, offAsap, { ...other, p: offAsap }],
      [true, "advance", true, null, offAsap, asap, { ...other, p: asap }],
      [true, "advance", null, null, asap, asap, null],
      [true, "advance", false, "asap", end, offAsap, { ...other, p: offAsap }],
      [true, "organize", false, "end", asap, end, null],
      [false, "advance", true, "asap", end, asap, null],
    ] as const) {
      const saved = previous ? { ...other, p: previous } : other;
      const choice = planShown({ mode, autoDeploy: toggle, autoDeployTiming }, previous);
      assert.deepEqual(choice, { mode, autoDeploy: shown.enabled, autoDeployTiming: shown.timing });
      assert.deepEqual(rememberAutoDeploy(ask(deployAuto), choice, saved), written);
    }
    assert.equal(rememberAutoDeploy(ask(true), null, {}), null);
  });

  test("归类立项的澄清方式：框里点的为准，没点用上次的，都没有是所有需求一个会话；别的种类没有", () => {
    const group = { kind: "group" } as const;
    const cases = [
      [group, null, null, "shared"],
      [group, null, "per-requirement", "per-requirement"],
      [group, "shared", "per-requirement", "shared"],
      [{ kind: "plan" }, "shared", "shared", null],
    ] as const;
    for (const [a, picked, saved, used] of cases) assert.equal(clarifyChoice(a, picked, saved), used, JSON.stringify([a, picked, saved]));
  });

  test("「自动立项」「自动澄清」画着又勾了才带 auto；归类立项勾了自动不带澄清方式，取消勾选照原样带", () => {
    const cases = [
      ["promote", true, null, { auto: true }], ["promote", false, null, {}], ["clarify", true, null, { auto: true }],
      ["group", true, "per-requirement", { auto: true }], ["group", false, "per-requirement", { clarifyMode: "per-requirement" }],
      ["start", true, null, {}], ["plan", true, null, {}], ["detail", true, null, {}],
    ] as const;
    for (const [kind, auto, clarify, sent] of cases) assert.deepEqual(autoRequest({ kind }, auto, clarify), sent, JSON.stringify([kind, auto]));
  });
});
