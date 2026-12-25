// 设置里的「模型表」（shared/models.ts 给结构，client/texts.ts 出字）：一格怎么画、对不上 Paseo 清单时怎么说、交给 pg 的清单长什么样。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  cachedNames,
  choicesOf,
  effortName,
  findOffered,
  type Cell,
  type ListGroup,
  listInput,
  listSkip,
  type Offered,
  problemOf,
  type RowContext,
  rowView,
  SESSION_ROWS,
  STEP_SECTIONS,
  valueText,
} from "../shared/models.ts";
import { type ModeSettings, NO_MODES } from "../shared/modes.ts";
import { problem } from "../shared/problem.ts";
import {
  badgeOf,
  editingOf,
  expanded,
  modeChoice,
  modelChanged,
  modesBadge,
  modeTag,
  rowChain,
  savedMode,
  tabOf,
} from "../client/models-view.ts";
import { rowLabel, rowName, rowProblemText, typeName, valueIssueText, valueLabel } from "../client/texts.ts";
import { forgetModelListSync, getModelTable, syncAtStart, syncOnRefresh } from "../server/models.ts";
import * as dispatch from "../server/dispatch.ts";
import { offeredFromSnapshot, type Snapshot } from "../server/providers.ts";
import { EN, ZH } from "./i18n.mts";

const MODE = { id: "auto", label: "Auto", description: null, unattended: true };
const OFFERED: Offered[] = [
  group("claude", {
    label: "Claude",
    mode: MODE,
    modes: [MODE],
    models: [
      { id: "claude-opus-5-5", name: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "medium" },
      { id: "claude-haiku-5-5", name: "Haiku 5.5", efforts: [], defaultEffort: null },
    ],
  }),
  group("codex", {
    label: "Codex",
    mode: MODE,
    modes: [MODE],
    models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low", "max"], defaultEffort: "low" }],
  }),
  group("copilot", { label: "Copilot", error: problem("provider-error", {}, "没装好或没登录") }),
];

function group(provider: string, over: Partial<Offered> = {}): Offered {
  return { provider, label: provider, models: [], error: null, pending: false, mode: null, modes: [], ...over };
}

const opus = { provider: "claude", model: "claude-opus-5-5", effort: "high" };
const sol = { provider: "codex", model: "gpt-6.2-sol", effort: "max" };

function cell(over: Partial<Cell>): Cell {
  return { here: null, used: null, gone: false, from: null, ...over };
}

/** 用不了的几家：没启用、没登录、还在认、清单是空的、状态认不得（Copilot 是报错带原因）。 */
const DOWN: Offered[] = [
  ...OFFERED,
  group("off", { label: "Off", error: problem("provider-disabled") }),
  group("cold", { label: "Cold", error: problem("provider-not-ready") }),
  group("wait", { label: "Wait", pending: true, error: problem("provider-loading") }),
  group("empty", { label: "Empty", error: problem("provider-no-models") }),
  group("odd", { label: "Odd", error: problem("provider-status", { status: "starting" }) }),
];
/** pg 缓存的显示名（pg models show 的 model_list）：用不了、Paseo 里没了的家也有。 */
const CACHED = cachedNames({
  off: { ts: 1, label: "Off", available: false, models: [{ id: "off-1", full: "off-1", name: "Off One", efforts: ["high"], default: null }] },
  gone: { ts: 1, label: "Gone Co", available: false, models: [{ id: "gone-1", full: "gone-1", name: "Gone One", efforts: [], default: null }] },
  junk: "not an entry",
});
const at = (provider: string, model: string, effort?: string) => ({ provider, model, ...(effort ? { effort } : {}) });
const off = at("off", "off-1", "high");
/** 同一张表的兜底格（能用的 Codex、没设的）和本机默认表的同一格。 */
const ctx = (fallback: Cell | undefined, base?: Cell): RowContext => ({ fallback, base });
const FB = cell({ here: sol, used: sol });
const NO_FB = cell({});
const TO_SOL = { zh: "回退至 Codex · GPT-6.2 Sol · max", en: "falls back to Codex · GPT-6.2 Sol · max" };

describe("格子", () => {
  test("步骤开发十八格、规划与运维五个会话格加兜底，名字照 pgtool", () => {
    const keys = STEP_SECTIONS.flatMap((s) => s.rows.map((r) => r.key));
    assert.equal(keys.length, 18);
    assert.ok(keys.includes("backend/hard") && keys.includes("review/easy"));
    assert.equal(rowName(ZH, "backend/hard"), "后端 · 困难");
    assert.equal(rowName(ZH, "review/medium"), "审查 · 中等");
    assert.equal(rowName(EN, "backend/hard"), "Backend · Hard");
    assert.deepEqual(SESSION_ROWS.map((k) => rowName(ZH, k)), ["规划", "立项与澄清", "步骤细化", "复盘", "部署与发布", "兜底"]);
    assert.deepEqual(SESSION_ROWS.map((k) => rowLabel(EN, k)), ["Planning", "Promote & clarify", "Step detailing", "Retrospective", "Deploy & release", "Fallback"]);
  });
  test("一类一节，节名是类型，行名是难度", () => {
    assert.deepEqual(STEP_SECTIONS.map((s) => typeName(ZH, s.id)), ["前端", "后端", "架构", "文档", "运维", "审查"]);
    assert.deepEqual(STEP_SECTIONS[0]!.rows.map((r) => rowLabel(ZH, r.key)), ["简单", "中等", "困难"]);
  });
  test("一格写成一句，名字照 Paseo 的清单", () => {
    assert.equal(valueLabel(ZH, sol, OFFERED), "Codex · GPT-6.2 Sol · max");
    assert.equal(valueLabel(ZH, { provider: "claude", model: "claude-haiku-5-5" }, OFFERED), "Claude · Haiku 5.5");
    assert.equal(valueLabel(ZH, { provider: "claude", model: "claude-old" }, OFFERED), "Claude · claude-old", "清单里没有的照写的");
    assert.equal(valueLabel(ZH, null, OFFERED), "没设");
    assert.equal(valueLabel(EN, null, OFFERED), "Not set");
  });
});

describe("对不上 Paseo 的清单", () => {
  test("对得上的不报", () => {
    assert.equal(problemOf(opus, OFFERED), null);
    assert.equal(problemOf({ provider: "claude", model: "claude-haiku-5-5" }, OFFERED), null);
  });
  test("每种原因一句，不重复家名、模型名，中英文都短", () => {
    const cases: [Parameters<typeof problemOf>[0] | null, string, string][] = [
      [at("off", "x"), "未启用", "disabled"],
      [at("cold", "x"), "未就绪", "not ready"],
      [at("antigravity", "gemini-4-neon-high"), "不在 Paseo 中", "not in Paseo"],
      [at("copilot", "gpt-x", "high"), "异常（没装好或没登录）", "error (没装好或没登录)"],
      [at("odd", "x"), "异常（starting）", "error (starting)"],
      [at("empty", "x"), "无可用模型", "no models available"],
      [at("claude", "claude-opus-4-8", "high"), "无此模型", "unknown model"],
      [at("codex", "gpt-6.2-sol", "high"), "不支持该思考强度", "unsupported thinking level"],
      [at("claude", "claude-haiku-5-5", "low"), "该模型无思考强度选项", "model has no thinking levels"],
      [at("claude", "claude-opus-5-5"), "未选思考强度", "thinking level not set"],
      [null, "已不在可用名单中", "not in model list"],
    ];
    for (const [value, zh, en] of cases) {
      const issue = value ? problemOf(value, DOWN) : null;
      assert.ok(!value || issue, JSON.stringify(value));
      assert.equal(valueIssueText(ZH, issue), zh);
      assert.equal(valueIssueText(EN, issue), en);
    }
  });
  test("那家 Paseo 还在认、或者整份清单没取到：判不了，不报", () => {
    const down: Offered[] = [group("claude", { pending: true, error: null })];
    assert.equal(problemOf({ provider: "claude", model: "claude-opus-4-8", effort: "high" }, down), null);
    assert.equal(problemOf({ provider: "whatever", model: "m" }, []), null);
  });
});

describe("一行怎么画", () => {
  test("本机默认表：写了的照写，不标改过", () => {
    const v = rowView("backend/hard", cell({ here: sol, used: sol }), OFFERED, null, ctx(FB));
    assert.deepEqual(v, { shown: sol, inherited: false, own: false, fallback: false, parent: false, problem: null });
  });
  test("项目覆盖：自己写的标改过；没写的灰着、照默认", () => {
    assert.equal(rowView("backend/hard", cell({ here: opus, used: opus }), OFFERED, "p1", ctx(FB)).own, true);
    const base = cell({ here: sol, used: sol });
    const inherited = rowView("backend/hard", cell({ used: sol, from: "default" }), OFFERED, "p1", ctx(FB, base));
    assert.deepEqual(inherited, { shown: sol, inherited: true, own: false, fallback: false, parent: false, problem: null });
  });
  test("没写、用兜底的标跟兜底，跟规划的标跟规划；兜底那格自己没写不标；跟上级的格上级也落空时不再报一遍", () => {
    assert.equal(rowView("ops/easy", cell({ used: opus, from: "fallback" }), OFFERED, null, ctx(FB)).fallback, true);
    assert.equal(rowView("deploy", cell({ used: opus, from: "fallback" }), OFFERED, null, ctx(FB)).fallback, true);
    assert.equal(rowView("fallback", cell({ used: opus, from: "fallback" }), OFFERED, "p1", ctx(FB)).fallback, false);
    assert.equal(rowView("promote", cell({ used: opus, from: "dispatch" }), OFFERED, null, ctx(FB)).parent, true);
    assert.equal(rowView("promote", cell({ from: "dispatch" }), OFFERED, null, ctx(NO_FB)).problem, null);
    assert.equal(rowView("deploy", cell({ from: "fallback" }), OFFERED, null, ctx(NO_FB)).problem, null);
    assert.equal(rowView("dispatch", cell({}), OFFERED, null, ctx(NO_FB)).problem?.code, "unset");
  });

  // [说明, 格键, 本格, 上下文, 看哪张表, 严重级别, 中文, 英文]：行下那句单独成句时句首大写，继承的带「本机默认：」
  const rows: [string, string, Partial<Cell>, RowContext, string | null, string, string, string][] = [
    ["没启用、pg 已回退", "backend/hard", { here: off, used: sol, gone: true, from: "fallback" }, ctx(FB), null, "unavailable",
      `未启用，${TO_SOL.zh}`, `Disabled; ${TO_SOL.en}`],
    ["pg 还没同步（used 还是写的）：照实时清单回退", "backend/hard", { here: at("cold", "c"), used: at("cold", "c") }, ctx(FB), null,
      "unavailable", `未就绪，${TO_SOL.zh}`, `Not ready; ${TO_SOL.en}`],
    ["pg 还没同步、兜底那家也用不了", "backend/hard", { here: at("gone", "gone-1"), used: at("gone", "gone-1") },
      ctx(cell({ here: off, used: off })), null, "unavailable", "不在 Paseo 中，无可用兜底", "Not in Paseo; no fallback available"],
    ["状态认不得、兜底没设", "docs/easy", { here: at("odd", "x"), used: null, gone: true, from: "fallback" }, ctx(NO_FB), null,
      "unavailable", "异常（starting），无可用兜底", "Error (starting); no fallback available"],
    ["兜底格自己用不了", "fallback", { here: off, used: null, gone: true }, ctx(cell({ here: off, gone: true })), null,
      "unavailable", "未启用，无法兜底", "Disabled; fallback unavailable"],
    ["没设、兜底也派不了：不标兜底", "ops/easy", { from: "fallback" }, ctx(NO_FB), null, "invalid", "无可用兜底", "No fallback available"],
    ["模型没了", "frontend/hard", { here: at("claude", "claude-opus-4-8", "xhigh"), used: sol, gone: true }, ctx(FB), "p1",
      "invalid", `无此模型，${TO_SOL.zh}`, `Unknown model; ${TO_SOL.en}`],
    ["继承本机默认、那家没启用", "backend/hard", { used: sol, from: "fallback" }, ctx(FB, cell({ here: off, used: sol, gone: true })), "p1",
      "unavailable", `本机默认：未启用，${TO_SOL.zh}`, `Local default: disabled; ${TO_SOL.en}`],
    ["继承本机默认、档没了", "backend/hard", { used: sol, from: "default" }, ctx(FB, cell({ here: at("codex", "gpt-6.2-sol", "high") })), "p1",
      "invalid", `本机默认：不支持该思考强度，${TO_SOL.zh}`, `Local default: unsupported thinking level; ${TO_SOL.en}`],
    ["项目的兜底格跟着本机默认、本机默认的兜底用不了", "fallback", {}, ctx(NO_FB, cell({ here: off, gone: true })), "p1",
      "unavailable", "本机默认：未启用，无法兜底", "Local default: disabled; fallback unavailable"],
  ];
  for (const [name, key, over, context, project, severity, zh, en] of rows)
    test(`标哪种、说什么：${name}`, () => {
      const v = rowView(key, cell(over), DOWN, project, context);
      assert.deepEqual([v.problem?.severity, v.fallback], [severity, false]);
      assert.equal(rowProblemText(ZH, v.problem!, DOWN, CACHED), zh);
      assert.equal(rowProblemText(EN, v.problem!, DOWN, CACHED), en);
    });

  test("继承的有问题：照本机默认写的画、划掉，不标改过；项目自己写的不可用照样标改过", () => {
    const base = cell({ here: off, used: sol, gone: true });
    const v = rowView("backend/hard", cell({ used: sol, from: "fallback" }), DOWN, "p1", ctx(FB, base));
    assert.deepEqual({ ...v, problem: v.problem && v.problem.code === "wrong" && v.problem.fromDefault }, {
      shown: off, inherited: true, own: false, fallback: false, parent: false, problem: true,
    });
    assert.equal(valueLabel(ZH, v.shown, DOWN, CACHED), "Off · Off One · high");
    const own = rowView("backend/hard", cell({ here: off, used: sol, gone: true }), DOWN, "p1", ctx(FB, cell({ here: sol, used: sol })));
    assert.equal(own.own && own.problem?.severity, "unavailable");
    assert.equal(own.problem?.code === "wrong" && own.problem.fromDefault, false);
  });
  test("看本机默认表不看 base；还在认的家不标问题", () => {
    const v = rowView("backend/hard", cell({ used: sol, from: "fallback" }), DOWN, null, ctx(FB, cell({ here: off, gone: true })));
    assert.deepEqual([v.problem, v.fallback], [null, true]);
    assert.equal(rowView("backend/hard", cell({ here: at("wait", "w"), used: sol, gone: true }), DOWN, null, ctx(FB)).problem, null);
  });
  test("pg 已经说没了、清单这会儿判不了：照 pg 的（有缓存的显示名照缓存，没有照写编号）", () => {
    const v = rowView("frontend/hard", cell({ here: opus, used: sol, gone: true }), [], null, ctx(FB));
    assert.equal(v.problem?.severity, "invalid");
    assert.equal(rowProblemText(ZH, v.problem!, []), "已不在可用名单中，回退至 codex · gpt-6.2-sol · max");
    const named = cachedNames({ codex: { label: "Codex", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }] } });
    assert.equal(rowProblemText(EN, v.problem!, [], named), "Not in model list; falls back to Codex · GPT-6.2 Sol · max");
  });
});

describe("分栏、角标、单格权限（client/models-view.ts）", () => {
  const ASK = { id: "ask", label: "Ask", description: null, unattended: false };
  const FULL = { id: "full", label: "Full", description: null, unattended: true };
  const claude: Offered = { ...OFFERED[0]!, modes: [MODE, ASK, FULL] };
  const offered = [claude, OFFERED[1]!];
  const entry = (id: string, label = id, provider = "claude") => ({ provider, id, label });
  const modes = (cells: ModeSettings["cells"], defaults: ModeSettings["modes"] = {}): ModeSettings => ({ modes: defaults, cells });
  const unset = rowView("dispatch", cell({}), OFFERED, null, ctx(NO_FB));
  const down = rowView("backend/hard", cell({ here: off, used: sol, gone: true, from: "fallback" }), DOWN, null, ctx(FB));
  const fine = rowView("backend/hard", cell({ here: opus, used: opus }), OFFERED, null, ctx(FB));

  test("格键去哪个分栏：步骤格去步骤开发，会话格和兜底去规划与运维，没有格不跳", () => {
    const cases: [string | null, string | null][] = [
      ["backend/hard", "steps"], ["review/easy", "steps"], ["dispatch", "sessions"], ["promote", "sessions"],
      ["deploy", "sessions"], ["fallback", "sessions"], [null, null], ["bogus", null],
    ];
    for (const [key, tab] of cases) assert.equal(tabOf(key), tab, String(key));
  });

  test("角标：有误的红、只有不可用的橙，都好不挂；默认权限数没了的默认模式，读不了算一个红的；有问题的类自己展开，手点的为准", () => {
    assert.deepEqual(badgeOf([fine, unset, down]), { count: 2, tone: "invalid" });
    assert.deepEqual(badgeOf([down, fine]), { count: 1, tone: "unavailable" });
    assert.equal(badgeOf([fine]), null);
    assert.deepEqual(modesBadge(offered, null), { count: 1, tone: "invalid" });
    assert.deepEqual(modesBadge(offered, modes({}, { claude: entry("gone") })), { count: 1, tone: "unavailable" });
    assert.equal(modesBadge(offered, modes({}, { claude: entry("ask") })), null);
    const cases: [boolean | undefined, typeof fine[], boolean][] = [[undefined, [down], true], [false, [down], false], [undefined, [fine], false], [true, [fine], true]];
    for (const [manual, views, want] of cases) assert.equal(expanded(manual, views), want, JSON.stringify(manual));
  });

  test("权限链：自己写了模型只认本格，跟规划的加规划、落到兜底的加兜底，审查格没有", () => {
    const cases: [string, Cell, string[]][] = [
      ["promote", cell({ used: opus, from: "dispatch" }), ["promote", "dispatch"]],
      ["promote", cell({ here: opus, used: opus, from: "dispatch" }), ["promote"]],
      ["ops/easy", cell({ used: sol, from: "fallback" }), ["ops/easy", "fallback"]],
      ["backend/hard", cell({ used: opus, from: "default" }), ["backend/hard"]],
      ["review/hard", cell({ here: opus, used: opus }), []],
    ];
    for (const [row, c, want] of cases) assert.deepEqual(rowChain(row, c), want, `${row} ${JSON.stringify(c)}`);
  });

  test("行上的权限标签：给这一格现在用的那一家存了覆写才标；项目表里看本机默认存的不算自己的；存的没了标没了；审查格不标", () => {
    const saved = modes({ default: { "backend/hard": entry("ask", "Ask"), "review/hard": entry("ask") } });
    const review = rowView("review/hard", cell({ here: opus, used: opus }), offered, null, ctx(FB));
    const cases: [string, ModeSettings, string | null, typeof fine, object | null][] = [
      ["本机默认表", saved, null, fine, { label: "Ask", own: true, gone: false }],
      ["项目表看本机默认的", saved, "p1", fine, { label: "Ask", own: false, gone: false }],
      ["项目自己存的", modes({ "project:p1": { "backend/hard": entry("full", "Full") } }), "p1", fine, { label: "Full", own: true, gone: false }],
      ["存的是别家", modes({ default: { "backend/hard": entry("auto", "Auto", "codex") } }), null, fine, null],
      ["存的没了", modes({ default: { "backend/hard": entry("old", "Old") } }), null, fine, { label: "Old", own: true, gone: true }],
      ["审查格", saved, null, review, null],
    ];
    for (const [name, settings, project, view, want] of cases)
      assert.deepEqual(modeTag(view === review ? "review/hard" : "backend/hard", view, offered, settings, project), want, name);
  });

  test("编辑弹框的权限：「跟随」写跟谁（上级的覆写、本机默认的覆写、这一家默认），选着的是这张表存的，存的没了说出来；存时写或清", () => {
    const chain = ["promote", "dispatch"];
    const parent = modeChoice(modes({ default: { promote: entry("full", "Full"), dispatch: entry("ask", "Ask") } }), claude, null, "promote", chain);
    assert.deepEqual([parent?.follow.mode?.id, parent?.follow.from, parent?.source, parent?.current, parent?.lost], ["ask", "parent", "dispatch", "full", null]);
    const inProject = modeChoice(modes({ default: { promote: entry("full") }, "project:p1": { promote: entry("ask") } }), claude, "p1", "promote", chain);
    assert.deepEqual([inProject?.follow.mode?.id, inProject?.follow.from, inProject?.current], ["full", "cell", "ask"]);
    const lost = modeChoice(modes({ default: { promote: entry("old", "Old") } }), claude, null, "promote", chain);
    assert.deepEqual([lost?.follow.from, lost?.follow.mode?.id, lost?.current, lost?.lost], ["auto", "auto", null, "Old"]);
    assert.equal(modeChoice(NO_MODES, claude, null, "review/hard", []), null, "审查格没有权限");
    assert.equal(modeChoice(NO_MODES, OFFERED[2]!, null, "promote", chain), null, "这一家没给模式");
    const saved = modes({ default: { promote: entry("full", "Full") } });
    assert.deepEqual(savedMode(saved, claude, null, "promote", null), NO_MODES);
    assert.deepEqual(savedMode(NO_MODES, claude, "p1", "promote", "ask"), modes({ "project:p1": { promote: entry("ask", "Ask") } }));
    assert.equal(savedMode(saved, claude, null, "promote", "full"), saved, "没变原样返回");
    assert.equal(savedMode(saved, claude, null, "promote", "nope"), saved);
  });

  test("编辑弹框打开时填什么、存时写不写模型格：自己写的照写的比，跟着的照打开时填的比（只改权限不把继承的钉成自己的）", () => {
    const own = editingOf("backend/hard", cell({ here: opus, used: opus }), offered, modes({ default: { "backend/hard": entry("ask") } }), null);
    assert.deepEqual([own.opened, own.mode, own.openedMode], [opus, "ask", "ask"]);
    assert.equal(modelChanged(own, opus), false);
    assert.equal(modelChanged(own, { ...opus, effort: "max" }), true);
    const followed = editingOf("promote", cell({ used: sol, from: "dispatch" }), offered, NO_MODES, null);
    assert.deepEqual([followed.here, followed.opened, followed.mode], [null, sol, null]);
    assert.equal(modelChanged(followed, sol), false);
    assert.equal(modelChanged(followed, opus), true);
    assert.equal(modelChanged(followed, null), false, "没选完不写");
    const odd = editingOf("backend/hard", cell({ here: { ...opus, effort: "turbo" }, used: sol }), offered, NO_MODES, null);
    assert.equal(odd.opened.effort, "medium", "档对不上换成这个模型的默认档");
    assert.equal(modelChanged(odd, { ...opus, effort: "medium" }), true, "跟写的不一样就能存");
    assert.deepEqual(editingOf("backend/hard", cell({ here: off }), DOWN, NO_MODES, null).opened, { provider: null, model: null, effort: null });
  });
});

describe("显示名：实时清单、pg 缓存、编号依次取", () => {
  test("用不了、Paseo 里没了的家照 pg 缓存的显示名；实时清单有的照实时", () => {
    assert.equal(valueLabel(ZH, at("gone", "gone-1"), DOWN, CACHED), "Gone Co · Gone One");
    assert.equal(valueLabel(ZH, at("gone", "gone-9", "x"), DOWN, CACHED), "Gone Co · gone-9 · x");
    assert.equal(valueLabel(ZH, at("nope", "m"), DOWN, CACHED), "nope · m");
    const stale = cachedNames({ codex: { label: "Old", models: [{ id: "gpt-6.2-sol", name: "Old Sol" }] } });
    assert.equal(valueLabel(ZH, sol, OFFERED, stale), "Codex · GPT-6.2 Sol · max");
    assert.deepEqual([cachedNames(null), cachedNames([1]), Object.keys(CACHED)], [{}, {}, ["off", "gone"]]);
  });
});

test("派发和设置读写模型表：项目短名连同 --project= 只占一个参数，本机默认不带项目", () => {
  for (const [project, args] of [[null, []], ["-demo", ["--project=-demo"]], ["甲", ["--project=甲"]]] as const) {
    assert.deepEqual(dispatch.modelTableArgs(project, "show"), ["models", "show", ...args]);
    assert.deepEqual(dispatch.modelTableArgs(project, "set", "{}"), ["models", "set", "{}", ...args]);
  }
});

describe("交给 pg 的清单", () => {
  test("后台刷新：停用、恢复和删除交给 pg，名单相同不写，失败后重试", async (t) => {
    t.after(forgetModelListSync);
    const writes: unknown[][] = [];
    let entries: readonly object[] = [];
    let fail = false;
    const deps = {
      command: () => "paseo",
      maySync: async () => true,
      read: async (_cli: string, args: string[]) => args[1] === "ls" ? entries : [{ id: "model", model: "Model" }],
      write: async (args: string[], input: string) => {
        writes.push([args, JSON.parse(input)]);
        if (fail) throw new Error("test write failed");
        return "";
      },
    };
    const signal = new AbortController().signal;
    const ready = (provider: string) => ({ provider, status: "available", enabled: "Enabled" });
    const a = ready("a");
    const b = ready("b");
    const off = { ...a, enabled: "Disabled" };
    for (const [snapshot, fails] of [
      [[a, b], false], [[b, a], false], [[off, b], true], [[off, b], false], [[a, b], false], [[b], false], [[], false],
    ] as const) {
      entries = snapshot;
      fail = fails;
      await syncOnRefresh(signal, deps);
    }
    const model = { models: [{ id: "model", model: "Model", thinkingOptionIds: [], defaultThinkingOptionId: null }] };
    const both = { a: model, b: model };
    const disabled = { a: { available: false }, b: model };
    assert.deepEqual(writes, [both, disabled, disabled, both, { b: model }].map((input) => [["models", "list-set", "--snapshot"], input]));
  });
  test("启动 CLI 同步不占页面清单，打开模型表仍走 SDK 取完整清单并合并并发请求", async (t) => {
    t.after(forgetModelListSync);
    const writes: unknown[][] = [];
    const write = async (args: string[], input: string) => {
      writes.push([args, JSON.parse(input)]);
      return "";
    };
    const syncDeps = { maySync: async () => true, write };
    // 启动时 CLI 读到两家未就绪：交给 pg，但不写入页面用的 offered。
    await syncAtStart({
      ...syncDeps,
      command: () => "paseo",
      read: async (_cli, args) => args[1] === "ls"
        ? [{ provider: "a", label: "Alpha", status: "unavailable", enabled: "Enabled" }]
        : [],
    });
    assert.equal(writes.length, 1);

    let sdkReads = 0;
    const sdkOffered: Offered[] = [
      group("a", {
        label: "Alpha",
        mode: MODE,
        modes: [MODE],
        models: [{ id: "m1", name: "Model 1", efforts: ["high"], defaultEffort: "high", effortLabels: { high: "High" } }],
      }),
    ];
    const read = async () => {
      sdkReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return sdkOffered;
    };
    const show = async () => JSON.stringify({ cells: {}, model_list: {} });
    const ctx = { paseo: {} as never };
    const [first, second] = await Promise.all([
      getModelTable({ project: null, sync: true }, ctx, { read, show, sync: syncDeps }),
      getModelTable({ project: null, sync: false }, ctx, { read, show, sync: syncDeps }),
    ]);
    assert.equal(sdkReads, 1);
    assert.deepEqual(first.offered, sdkOffered);
    assert.deepEqual(second.offered, sdkOffered);
    assert.equal(first.syncError, null);
    assert.equal(writes.length, 2);
  });
  test("交整份快照：能用的交模型，用不了的交不可用（带显示名），还在认的交 null", () => {
    const input = listInput([...DOWN, group("claude2")]);
    assert.deepEqual(Object.keys(input), ["claude", "codex", "copilot", "off", "cold", "wait", "empty", "odd", "claude2"]);
    assert.deepEqual(input.codex, {
      label: "Codex",
      models: [{ id: "gpt-6.2-sol", model: "GPT-6.2 Sol", thinkingOptionIds: ["low", "max"], defaultThinkingOptionId: "low" }],
    });
    assert.deepEqual([input.off, input.empty, input.wait, input.claude2], [
      { label: "Off", available: false }, { label: "Empty", available: false }, null, { available: false },
    ]);
  });
  test("不交：一家都没给、各家都还在认；各家都用不了照样交", () => {
    assert.equal(listSkip([])?.code, "models-none-offered");
    assert.equal(listSkip([DOWN[5]!, group("w2", { pending: true })])?.code, "models-all-loading");
    assert.equal(listSkip(DOWN.slice(2)), null);
    assert.equal(listSkip([group("off", { error: problem("provider-disabled") })]), null);
  });
  test("显示名就是家名（Paseo 没给、拿家名垫的）：不交显示名，pg 沿用上次的", () => {
    const input = listInput([group("codex", { models: [{ id: "m", name: "M", efforts: [], defaultEffort: null }] })]);
    assert.deepEqual(Object.keys(input.codex!), ["models"]);
  });
  test("默认档不在档里的交 null（pg 会拒）", () => {
    const input = listInput([
      group("claude", { models: [{ id: "m", name: "M", efforts: ["low"], defaultEffort: "high" }] }),
    ]);
    assert.equal((input.claude as ListGroup).models[0]!.defaultThinkingOptionId, null);
  });
});

const FULL = {
  entries: [
    {
      provider: "zz-full",
      label: "Full Kit",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "zz-full",
          id: "full-big",
          label: "Full Big",
          thinkingOptions: [
            { id: "lo", label: "Low" },
            { id: "xhi", label: "Extra High", isDefault: true },
            { id: "bare", label: "" },
          ],
        },
        { provider: "zz-full", id: "full-small", label: "Full Small" },
      ],
    },
  ],
} as unknown as Snapshot;

const COMPACT = {
  entries: [],
  compactSnapshot: {
    entries: [
      {
        provider: "zz-small",
        label: "Small Kit",
        status: "ready",
        enabled: true,
        models: [
          { id: "small-a", label: "Small A", thinkingSet: 0 },
          { id: "small-b", label: "Small B" },
        ],
      },
    ],
    thinkingSets: [{ options: [{ id: "think", label: "Think Hard" }, { id: "max", label: "max" }], defaultOptionId: "think" }],
  },
} as unknown as Snapshot;

describe("思考强度的显示名", () => {
  test("整份快照：照 thinkingOptions[].label 原样留，空的退回编号；编号清单、默认档照旧", () => {
    const [kit] = offeredFromSnapshot(FULL);
    const big = kit!.models.find((m) => m.id === "full-big")!;
    assert.deepEqual(big.efforts, ["lo", "xhi", "bare"]);
    assert.equal(big.defaultEffort, "xhi");
    assert.deepEqual(big.effortLabels, { lo: "Low", xhi: "Extra High", bare: "bare" });
    assert.deepEqual(kit!.models.find((m) => m.id === "full-small")!.effortLabels, {});
  });

  test("压缩快照：从 thinkingSets 里取显示名", () => {
    const [kit] = offeredFromSnapshot(COMPACT);
    assert.deepEqual(kit!.models.find((m) => m.id === "small-a")!.effortLabels, { think: "Think Hard", max: "max" });
    assert.deepEqual(kit!.models.find((m) => m.id === "small-b")!.effortLabels, {});
  });

  test("哪里写都用显示名：弹框能选的带着它，模型表一行写它，没给显示名的写编号", () => {
    const offered = offeredFromSnapshot(FULL);
    const choice = choicesOf(offered).find((c) => c.id === "full-big")!;
    assert.deepEqual(choice.effortLabels, { lo: "Low", xhi: "Extra High", bare: "bare" });
    const pick = { provider: "zz-full", model: "full-big", effort: "xhi" };
    assert.equal(effortName(findOffered(offered, pick), "xhi"), "Extra High");
    assert.equal(effortName(undefined, "xhi"), "xhi");
    assert.equal(effortName({ effortLabels: undefined }, "xhi"), "xhi", "命令行取的清单没有显示名");
    assert.equal(valueText(pick, offered), "Full Kit · Full Big · Extra High");
    // 清单里没这个模型（那一家停用了、没了）：借别的模型同一档的名字，没有一个模型给过的写编号
    assert.equal(valueText({ provider: "zz-gone", model: "gone-1", effort: "xhi" }, offered), "zz-gone · gone-1 · Extra High");
    assert.equal(valueText({ provider: "zz-gone", model: "gone-1", effort: "ultra" }, offered), "zz-gone · gone-1 · ultra");
  });

  test("交给 pg 的清单照旧只交编号（pg models list-set 不认显示名）", () => {
    const listed = (listInput(offeredFromSnapshot(FULL))["zz-full"] as ListGroup).models[0]!;
    assert.deepEqual(listed, { id: "full-big", model: "Full Big", thinkingOptionIds: ["lo", "xhi", "bare"], defaultThinkingOptionId: "xhi" });
  });
});
