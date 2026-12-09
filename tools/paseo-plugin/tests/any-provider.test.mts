// 派活不限哪一家：Paseo 里多一家，插件不用改代码。造一家名字随便起的 provider（带模型、档、默认模式），
// 从 Paseo 快照一路走到起会话的设置和读回核对；再查源码里没有按家名分的判断；末尾是起会话前对清单、一点就派还是弹出来、读回来核对的通用用例。
// 跑法：npm test。
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type ModelChoice, preset } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import {
  choicesOf,
  type ListGroup,
  listInput,
  modeWarning,
  type Offered,
  offeredSchema,
  pickName,
  problemOf,
  providerProblem,
  rowView,
  valueText,
} from "../shared/models.ts";
import { checkOffered, compareReadBack, createConfig } from "../server/guard.ts";
import { modelsFromCli, offeredFromCli, offeredFromSnapshot, type Snapshot, unattendedOf } from "../server/providers.ts";

const MADE_UP = "zz-wombat";

/** Paseo 快照：两家能用的造出来的、一家没启用、一家没登录、一家还在认。 */
function snapshot(over: { modeTier?: string; unattended?: boolean; defaultModeId?: string | null } = {}): Snapshot {
  const mode: Record<string, unknown> = {
    id: "go",
    label: "Go ahead",
    description: "Run without asking.",
    ...(over.modeTier ? { colorTier: over.modeTier } : {}),
    ...(over.unattended ? { isUnattended: true } : {}),
  };
  return {
    entries: [
      {
        provider: MADE_UP,
        label: "Wombat Code",
        status: "ready",
        enabled: true,
        defaultModeId: over.defaultModeId === undefined ? "go" : over.defaultModeId,
        modes: [{ id: "ask", label: "Ask", colorTier: "safe" }, mode],
        models: [
          {
            provider: MADE_UP,
            id: "wombat-large",
            label: "Wombat Large",
            thinkingOptions: [{ id: "shallow", label: "Shallow" }, { id: "deep", label: "Deep", isDefault: true }],
          },
          { provider: MADE_UP, id: "wombat-tiny", label: "Wombat Tiny" },
          { provider: MADE_UP, id: "wombat-hidden", label: "Hidden", isSelectable: false },
        ],
      },
      { provider: "qq-off", label: "Off One", status: "ready", enabled: false, models: [] },
      { provider: "qq-down", label: "Down One", status: "unavailable", enabled: true },
      { provider: "qq-wait", label: "Wait One", status: "loading", enabled: true },
    ],
  } as unknown as Snapshot;
}

describe("Paseo 里随便哪一家", () => {
  const offered = offeredFromSnapshot(snapshot({ modeTier: "moderate" }));
  const wombat = offered.find((o) => o.provider === MADE_UP)!;

  test("列得出：显示名、模型、档、默认档、默认权限模式都照 Paseo 给的", () => {
    assert.equal(wombat.label, "Wombat Code");
    assert.equal(wombat.error, null);
    assert.deepEqual(wombat.models, [
      { id: "wombat-large", name: "Wombat Large", efforts: ["shallow", "deep"], defaultEffort: "deep", effortLabels: { shallow: "Shallow", deep: "Deep" } },
      { id: "wombat-tiny", name: "Wombat Tiny", efforts: [], defaultEffort: null, effortLabels: {} },
    ]);
    assert.deepEqual(wombat.mode, { id: "go", label: "Go ahead", description: "Run without asking.", unattended: true });
  });

  test("没启用、没登录的写原因，还在认的标出来；只有能用的进弹框，交给 pg 的清单里各家各标状态", () => {
    assert.equal(offered.find((o) => o.provider === "qq-off")!.error?.code, "provider-disabled");
    assert.equal(offered.find((o) => o.provider === "qq-down")!.error?.code, "provider-not-ready");
    assert.equal(offered.find((o) => o.provider === "qq-wait")!.pending, true);
    assert.deepEqual(
      choicesOf(offered).map((c) => `${c.provider}/${c.id}`),
      [`${MADE_UP}/wombat-large`, `${MADE_UP}/wombat-tiny`],
    );
    const input = listInput(offered);
    assert.deepEqual([input["qq-off"], input["qq-down"], input["qq-wait"]], [
      { label: "Off One", available: false },
      { label: "Down One", available: false },
      null,
    ]);
    const wombat = input[MADE_UP] as ListGroup;
    assert.equal(wombat.label, "Wombat Code");
    assert.deepEqual(wombat.models[0], {
      id: "wombat-large",
      model: "Wombat Large",
      thinkingOptionIds: ["shallow", "deep"],
      defaultThinkingOptionId: "deep",
    });
  });

  test("选得了：模型表那一格对得上就一点就派；没有档的模型那一格不带档", () => {
    const choices = choicesOf(offered);
    assert.equal(preset(choices, { provider: MADE_UP, model: "wombat-large", effort: "deep" })!.exact, true);
    assert.deepEqual(preset(choices, { provider: MADE_UP, model: "wombat-tiny", effort: null }), {
      pick: { provider: MADE_UP, model: "wombat-tiny", effort: null },
      exact: true,
      note: null,
    });
    assert.equal(problemOf({ provider: MADE_UP, model: "wombat-tiny" }, offered), null);
    assert.deepEqual(problemOf({ provider: MADE_UP, model: "wombat-tiny", effort: "deep" }, offered), { code: "no-efforts", model: "Wombat Tiny", effort: "deep" });
    assert.equal(valueText({ provider: MADE_UP, model: "wombat-large", effort: "deep" }, offered), "Wombat Code · Wombat Large · Deep");
  });

  test("开工那行写的模型名：别家也有同名的才加家名", () => {
    const pick = { provider: MADE_UP, model: "wombat-tiny" };
    assert.equal(pickName(offered, pick), "Wombat Tiny");
    const twin: Offered = { ...wombat, provider: "zz-other", label: "Other", models: [{ id: "t", name: "Wombat Tiny", efforts: [], defaultEffort: null }] };
    assert.equal(pickName([...offered, twin], pick), "Wombat Code · Wombat Tiny");
    assert.equal(pickName(offered, { provider: MADE_UP, model: "gone" }), undefined);
  });

  test("派得出、读回对得上：模型、档照选的，权限模式照认出来的", () => {
    const pick = { provider: MADE_UP, model: "wombat-large", effort: "deep" };
    const listed = [{ id: "wombat-large", thinkingOptions: [{ id: "shallow" }, { id: "deep" }] }];
    const plan = createConfig(wombat, pick, listed, "go");
    assert.ok(!("code" in plan), JSON.stringify(plan));
    assert.deepEqual(plan.config, { provider: `${MADE_UP}/wombat-large`, modeId: "go", thinkingOptionId: "deep" });
    assert.equal(compareReadBack(plan.expected, { model: "wombat-large", thinkingOptionId: "deep", currentModeId: "go" }), null);
    assert.deepEqual(compareReadBack(plan.expected, { model: "wombat-large", thinkingOptionId: "deep", currentModeId: "ask" }), [
      { code: "readback-mode", params: { expected: "go", got: "ask" }, detail: null },
    ]);
    assert.deepEqual(compareReadBack(plan.expected, { model: "wombat-large", thinkingOptionId: null, currentModeId: null }), [
      { code: "readback-effort-empty", params: { expected: "deep" }, detail: null },
      { code: "readback-mode-empty", params: { expected: "go" }, detail: null },
    ]);
  });

  test("派之前对不上不派：模型、档没有了", () => {
    const listed = [{ id: "wombat-large", thinkingOptions: [{ id: "deep" }] }];
    assert.deepEqual(createConfig(wombat, { provider: MADE_UP, model: "wombat-xl" }, listed, null), {
      code: "model-missing",
      params: { provider: "Wombat Code", model: "wombat-xl" },
      detail: null,
    });
    assert.deepEqual(createConfig(wombat, { provider: MADE_UP, model: "wombat-large", effort: "max" }, listed, null), {
      code: "effort-missing",
      params: { model: "wombat-large", effort: "max", efforts: "deep" },
      detail: null,
    });
  });

  test("Paseo 一个模式都没给：不传模式，读回也不比", () => {
    const bare = { ...offeredFromSnapshot(snapshot({ defaultModeId: null })).find((o) => o.provider === MADE_UP)!, modes: [] };
    const plan = createConfig(bare, { provider: MADE_UP, model: "wombat-tiny" }, [{ id: "wombat-tiny" }], null);
    assert.ok(!("code" in plan));
    assert.deepEqual(plan.config, { provider: `${MADE_UP}/wombat-tiny` });
    assert.equal(plan.expected.mode, null);
    assert.deepEqual(modeWarning(bare), { label: "Wombat Code", mode: null, risk: "default" });
  });

  test("用不了、没有的家：模型表那一格写明哪里对不上", () => {
    assert.deepEqual(providerProblem(offered, "qq-down"), {
      code: "provider-down",
      provider: "qq-down",
      label: "Down One",
      error: { code: "provider-not-ready", params: {}, detail: null },
    });
    assert.deepEqual(providerProblem(offered, "nope"), { code: "provider-missing", provider: "nope" });
    const v = rowView("docs/easy", { here: { provider: "nope", model: "m" }, used: null, gone: false, from: null }, offered, null, { fallback: undefined, base: undefined });
    assert.equal(v.problem?.code === "wrong" && v.problem.issue?.code, "provider-missing");
    assert.deepEqual(createConfig(offered.find((o) => o.provider === "qq-down"), { provider: "qq-down", model: "m" }, [], null), {
      code: "provider-unavailable",
      params: { provider: "qq-down" },
      detail: null,
    });
  });
});

describe("派出去用的模式会不会让没人盯的会话停下来", () => {
  const warn = (o: Parameters<typeof snapshot>[0]) => modeWarning(offeredFromSnapshot(snapshot(o)).find((g) => g.provider === MADE_UP));
  test("Paseo 标了不用人点（moderate、dangerous、isUnattended）：不说", () => {
    assert.equal(warn({ modeTier: "moderate" }), null);
    assert.equal(warn({ modeTier: "dangerous" }), null);
    assert.equal(warn({ unattended: true }), null);
  });
  test("safe、planning：说会停；没标：说 Paseo 没标、可能停。都带家名和模式（界面照它出字）", () => {
    assert.deepEqual(warn({ modeTier: "safe" }), {
      label: "Wombat Code",
      mode: { id: "go", label: "Go ahead", description: "Run without asking.", unattended: false },
      risk: "stops",
    });
    assert.equal(warn({ modeTier: "planning" })?.risk, "stops");
    assert.equal(warn({})?.risk, "unknown");
  });
  test("标记照 Paseo 的模式字段认", () => {
    assert.equal(unattendedOf({ id: "a", label: "A", colorTier: "safe" }), false);
    assert.equal(unattendedOf({ id: "a", label: "A" }), null);
  });
});

describe("Paseo 0.19.1 起的旧版标记、勾的显示模型（选模型器照它折）", () => {
  // 整份快照、压缩快照各一家：legacy 只认 true；shownModels 只留字符串，原样保留顺序和清单里没有的标识，滤完空的不写
  const models = [
    { id: "m-new", label: "New" },
    { id: "m-old", label: "Old", legacy: true },
    { id: "m-odd", label: "Odd", legacy: "yes" },
  ];
  const head = (provider: string, shownModels: unknown) => ({ provider, label: provider, status: "ready", enabled: true, ...(shownModels === undefined ? {} : { shownModels }) });
  const cases: [string, unknown, string[] | undefined][] = [
    ["勾了的照 Paseo 的顺序留着，没有的标识也留着", ["m-old", "ghost", "m-new"], ["m-old", "ghost", "m-new"]],
    ["混了别的类型的只留字符串", ["m-old", 3, null], ["m-old"]],
    ["空的、不是数组的、没给的不写", [], undefined],
    ["不是数组", "m-old", undefined],
    ["没给（旧宿主）", undefined, undefined],
  ];
  for (const [name, shown, want] of cases)
    test(name, () => {
      const full = { entries: [{ ...head("zz-full", shown), models: models.map((m) => ({ ...m, provider: "zz-full" })) }] };
      const compact = { entries: [], compactSnapshot: { entries: [{ ...head("zz-small", shown), models }], thinkingSets: [] } };
      for (const snap of [full, compact]) {
        const [group] = offeredFromSnapshot(snap as unknown as Snapshot);
        assert.deepEqual(group!.shownModels, want);
        assert.equal("shownModels" in group!, want !== undefined);
        assert.deepEqual(
          group!.models.map((m) => [m.id, "legacy" in m ? m.legacy : "-"]),
          [
            ["m-new", "-"],
            ["m-old", true],
            ["m-odd", "-"],
          ],
        );
        // 两条 RPC 共用的 schema 留得住；交给 pg 的清单不带
        assert.deepEqual(offeredSchema.parse(group), group);
        assert.equal(JSON.stringify(listInput([group!])).includes("legacy"), false);
        assert.equal(JSON.stringify(listInput([group!])).includes("ghost"), false);
      }
    });
  test("命令行回退没有这两样：不折", () => {
    const [row] = modelsFromCli([{ id: "x", model: "X", legacy: true }]);
    assert.equal("legacy" in row!, false);
    assert.equal("shownModels" in offeredFromCli({ provider: "zz-cli", status: "available", shownModels: ["x"] } as never)!, false);
  });
});

describe("插件启动时走命令行", () => {
  test("provider ls 的写法：Enabled、available 能用，Disabled、unavailable 写原因", () => {
    assert.deepEqual(offeredFromCli({ provider: MADE_UP, label: "Wombat Code", status: "available", enabled: "Enabled", defaultMode: "go" }), {
      provider: MADE_UP,
      label: "Wombat Code",
      models: [],
      pending: false,
      mode: { id: "go", label: "go", description: null, unattended: null },
      modes: [],
      error: null,
    });
    assert.equal(offeredFromCli({ provider: "x", status: "available", enabled: "Disabled" })!.error?.code, "provider-disabled");
    assert.equal(offeredFromCli({ provider: "x", status: "unavailable", enabled: "Enabled" })!.error?.code, "provider-not-ready");
    assert.equal(offeredFromCli({ label: "no id" }), null);
  });
  test("provider models 的写法", () => {
    assert.deepEqual(
      modelsFromCli([
        { id: "wombat-large", model: "Wombat Large", thinkingOptionIds: ["deep"], defaultThinkingOptionId: "deep" },
        { id: "wombat-hidden", isSelectable: false },
        { model: "no id" },
      ]),
      [{ id: "wombat-large", name: "Wombat Large", efforts: ["deep"], defaultEffort: "deep" }],
    );
  });
});

describe("源码里不按家名分", () => {
  const root = join(fileURLToPath(import.meta.url), "..", "..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  for (const dir of ["client", "server", "shared"]) walk(join(root, dir));
  files.push(join(root, "index.client.tsx"), join(root, "index.server.ts"));

  test("除了注释、开场白里的 CLAUDE.md、CLAUDE.local.md，搜不到 claude、codex、gemini、antigravity", () => {
    const hits: string[] = [];
    for (const file of files) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "").replace(/\/\*\*.*\*\//, "").replaceAll("CLAUDE.md", "").replaceAll("CLAUDE.local.md", "");
          if (/claude|codex|gemini|antigravity/i.test(code)) hits.push(`${file.slice(root.length + 1)}:${i + 1}: ${line.trim()}`);
        });
    }
    assert.deepEqual(hits, []);
  });
});

// 给类型检查用：Offered 的字段有变，这里跟着报
const _shape: Offered = { provider: "", label: "", models: [], error: null, pending: false, mode: null, modes: [] };
void _shape;

// ---------- 起会话前对清单、一点就派还是弹出来、起完读回来核对（server/guard.ts、shared/board.ts preset） ----------

describe("模型名", () => {
  test("起之前对 Paseo 给的清单", () => {
    const offered = [{ id: "claude-haiku-5-5", thinkingOptions: [{ id: "low" }, { id: "high" }] }];
    assert.equal(checkOffered("claude", "claude-haiku-5-5", "low", offered), null);
    assert.deepEqual(checkOffered("claude", "claude-opus-5-5", "low", offered), problem("model-missing", { provider: "claude", model: "claude-opus-5-5" }));
    assert.deepEqual(
      checkOffered("claude", "claude-haiku-5-5", "max", offered),
      problem("effort-missing", { model: "claude-haiku-5-5", effort: "max", efforts: "low, high" }),
    );
  });
});

describe("一点就派还是弹出来", () => {
  const choices: ModelChoice[] = [
    { provider: "claude", id: "claude-opus-5-5", name: "Opus", efforts: ["high", "xhigh"] },
    { provider: "codex", id: "gpt-6.2-sol", name: "GPT", efforts: [] },
  ];
  test("模型、思考强度都对上：一点就派", () => {
    assert.deepEqual(preset(choices, { provider: "claude", model: "claude-opus-5-5", effort: "xhigh" }), {
      pick: { provider: "claude", model: "claude-opus-5-5", effort: "xhigh" },
      exact: true,
      note: null,
    });
  });
  test("思考强度没写、这个模型没有那一档：思考强度空着，弹出来", () => {
    const none = preset(choices, { provider: "claude", model: "claude-opus-5-5", effort: null })!;
    assert.equal(none.exact, false);
    assert.equal(none.pick.effort, null);
    assert.deepEqual(none.note, { code: "effort-unset" });
    const bad = preset(choices, { provider: "claude", model: "claude-opus-5-5", effort: "max" })!;
    assert.equal(bad.exact, false);
    assert.equal(bad.pick.effort, null);
    assert.deepEqual(bad.note, { code: "effort-gone", effort: "max", model: "Opus" });
    assert.equal(preset(choices, { provider: "codex", model: "gpt-6.2-sol", effort: "max" })!.exact, false);
  });
  test("Paseo 的清单里没有的模型、派不了的那家：查不到", () => {
    assert.equal(preset(choices, { provider: "claude", model: "claude-haiku-5-5", effort: "low" }), null);
    assert.equal(preset(choices, { provider: "claude", model: "opus", effort: "high" }), null, "旧名单的编号不再认");
    assert.equal(preset(choices, { provider: "antigravity", model: "claude-opus-5-5", effort: "high" }), null);
    assert.equal(preset(choices, null), null);
  });
});

describe("读回来核对", () => {
  const expected = { model: "claude-haiku-5-5", effort: "low", mode: "auto" };
  test("都对上没话说；模型、思考强度、权限模式哪样不对写哪样；没设思考强度、Paseo 没给默认权限模式（没传模式）时不核它", () => {
    const wrong = [
      problem("readback-model", { expected: "claude-haiku-5-5", got: "claude-opus-5-5" }),
      problem("readback-effort", { expected: "low", got: "high" }),
      problem("readback-mode-empty", { expected: "auto" }),
    ];
    for (const [want, got, issues] of [
      [expected, { model: "claude-haiku-5-5", thinkingOptionId: "low", currentModeId: "auto" }, null],
      [expected, { model: "claude-opus-5-5", thinkingOptionId: "high", currentModeId: null }, wrong],
      [{ ...expected, effort: null }, { model: "claude-haiku-5-5", thinkingOptionId: null, currentModeId: "auto" }, null],
      [{ ...expected, mode: null }, { model: "claude-haiku-5-5", thinkingOptionId: "low", currentModeId: "x" }, null],
    ] as const) assert.deepEqual(compareReadBack(want, got), issues, JSON.stringify(got));
  });
});
