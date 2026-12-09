// 派出去用哪个模式（shared/models.ts 的 autoMode、dispatchMode，shared/modes.ts 的单格覆写，server/modes.ts）：哪个算 Auto 的三种认法、
// 设置里存的读回来（旧文档照读）、存的模式 Paseo 里没了退回 Auto；一格的权限照「本格覆写 → 上级覆写（同一家）→ 这一家默认 → Auto」解析；
// 开工弹框的提示照最后真用的那个判；弹框里这一次单独选的模式（chosenMode）照 Paseo 现在的清单核、只管这一次。家名都是造的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createConfig } from "../server/guard.ts";
import { provideModeSettings, savedModes } from "../server/modes.ts";
import { offeredFromSnapshot, type Snapshot } from "../server/providers.ts";
import { autoMode, chosenMode, dispatchMode, modeWarning, type Offered } from "../shared/models.ts";
import { cellMode, DISPATCH_MODES, type ModeSettings, NO_MODES, settleCellMode, withCellMode } from "../shared/modes.ts";
import { compareReadBack } from "../server/guard.ts";

type RawMode = { id: string; label: string; description?: string; colorTier?: string; isUnattended?: boolean };

/** 一家：照 Paseo 快照的样子造，再走 offeredFromSnapshot，跟派活时一样。 */
function one(modes: RawMode[], defaultModeId: string | null): Offered {
  const snapshot = {
    entries: [
      {
        provider: "zz-made",
        label: "Made Up",
        status: "ready",
        enabled: true,
        defaultModeId,
        modes,
        models: [{ provider: "zz-made", id: "m1", label: "M1" }],
      },
    ],
  } as unknown as Snapshot;
  return offeredFromSnapshot(snapshot)[0]!;
}

// 照本机 Paseo 现在三家的模式清单（编号、显示名、标记照抄，家名换成造的）
const FIVE = one(
  [
    { id: "plan", label: "Plan Mode", colorTier: "planning" },
    { id: "default", label: "Always Ask", colorTier: "safe" },
    { id: "acceptEdits", label: "Accept File Edits", colorTier: "moderate" },
    { id: "auto", label: "Auto mode", colorTier: "moderate" },
    { id: "bypassPermissions", label: "Bypass", colorTier: "dangerous" },
  ],
  "default",
);
const TRICKY = one(
  [
    { id: "auto", label: "Default Permissions", colorTier: "moderate" },
    { id: "auto-review", label: "Auto-review", colorTier: "moderate" },
    { id: "full-access", label: "Full Access", colorTier: "dangerous" },
  ],
  "auto",
);
const PLAIN = one(
  [
    { id: "default", label: "Default" },
    { id: "accept-edits", label: "Accept edits" },
    { id: "auto", label: "Auto" },
    { id: "plan", label: "Plan" },
    { id: "full-access", label: "Full access", colorTier: "dangerous", isUnattended: true },
  ],
  "default",
);

describe("哪个算 Auto", () => {
  test("先认显示名以 Auto 开头的（编号叫 auto 的不一定是；不分大小写，前后空格不算）；都不以 Auto 开头认编号是 auto 的；都没有用 Paseo 给的默认模式（只给了默认模式名、没给清单的命令行那种也是），连默认都没给是 null", () => {
    const ask = { id: "ask", label: "Ask" };
    // 同一家里编号不重，认对编号就是认对那一个
    const cases: [Offered, string | null][] = [
      [FIVE, "auto"],
      [TRICKY, "auto-review"],
      [PLAIN, "auto"],
      [one([ask, { id: "x", label: "  AUTOPILOT" }], "ask"), "x"],
      [one([ask, { id: "auto", label: "Hands off" }], "ask"), "auto"],
      [one([ask, { id: "go", label: "Go" }], "go"), "go"],
      [one([ask], null), null],
      [one([], "go"), "go"],
    ];
    for (const [g, id] of cases) assert.equal(autoMode(g)?.id ?? null, id, g.modes.map((m) => m.label).join(","));
  });
});

describe("选过的和没了的", () => {
  test("没选过：用 Auto", () => {
    assert.deepEqual(dispatchMode(FIVE, undefined), { mode: autoMode(FIVE), gone: false });
  });
  test("选过、Paseo 里还有：用选的", () => {
    const got = dispatchMode(FIVE, { id: "bypassPermissions", label: "Bypass" });
    assert.equal(got.mode?.id, "bypassPermissions");
    assert.equal(got.gone, false);
  });
  test("选过的没了（升级后改了名）：退回 Auto，标出来", () => {
    const got = dispatchMode(TRICKY, { id: "on-request", label: "On request" });
    assert.equal(got.mode?.id, "auto-review");
    assert.equal(got.gone, true);
  });
  test("Paseo 这次没给清单：判不了在不在，不标，用默认", () => {
    assert.deepEqual(dispatchMode(one([], "go"), { id: "x", label: "X" }), { mode: autoMode(one([], "go")), gone: false });
  });
  test("起会话的设置带的就是认出来的那个，读回照它比", () => {
    const plan = createConfig(TRICKY, { provider: "zz-made", model: "m1" }, [{ id: "m1" }], dispatchMode(TRICKY, null).mode?.id ?? null);
    assert.ok(!("code" in plan));
    assert.equal(plan.config.modeId, "auto-review");
    assert.equal(plan.expected.mode, "auto-review");
  });
});

describe("开工弹框的提示照最后真用的那个判", () => {
  test("Paseo 的默认会停、Auto 不会停：没选过不提示；选了会停的提示带它的名字；选的没了照退回的 Auto 判；Auto 没标会不会停照实说 Paseo 没标", () => {
    assert.equal(FIVE.mode?.id, "default");
    const cases: [Offered, { id: string; label: string } | undefined, [string | undefined, string] | null][] = [
      [FIVE, undefined, null],
      [FIVE, { id: "default", label: "Always Ask" }, ["Always Ask", "stops"]],
      [FIVE, { id: "gone", label: "Gone" }, null],
      [PLAIN, undefined, ["Auto", "unknown"]],
    ];
    for (const [g, chosen, want] of cases) {
      const warning = modeWarning(g, chosen);
      assert.deepEqual(warning && [warning.mode?.label, warning.risk], want, chosen?.id);
    }
  });
});

describe("存在 Paseo 给插件的设置里", () => {
  test("没存过的文档是空的；只存了各家默认的旧文档照读（单格覆写当没有）；存进去的照样解析回来；版本号不变", () => {
    assert.deepEqual(DISPATCH_MODES.schema.parse({}), NO_MODES);
    const old = { modes: { "zz-made": { id: "auto-review", label: "Auto-review" } } };
    assert.deepEqual(DISPATCH_MODES.schema.parse(JSON.parse(JSON.stringify(old))), { ...old, cells: {} });
    const doc = { ...old, cells: { default: { promote: { provider: "zz-made", id: "plan", label: "Plan Mode" } } } };
    assert.deepEqual(DISPATCH_MODES.schema.parse(JSON.parse(JSON.stringify(doc))), doc);
    assert.equal(DISPATCH_MODES.scope, "host");
    assert.equal(DISPATCH_MODES.version, 1);
  });
  test("起会话时读：读到的照用，存坏了当没选过", async () => {
    assert.deepEqual(await savedModes(), NO_MODES);
    const saved = { "zz-made": { id: "bypassPermissions", label: "Bypass" } };
    let state: Awaited<ReturnType<Parameters<typeof provideModeSettings>[0]["read"]>> = {
      status: "ready",
      revision: "1",
      values: { modes: saved, cells: {} },
    };
    provideModeSettings({ read: async () => state, subscribe: () => () => {} });
    assert.deepEqual(await savedModes(), { modes: saved, cells: {} });
    assert.equal(dispatchMode(FIVE, (await savedModes()).modes["zz-made"]).mode?.label, "Bypass");
    state = { status: "invalid", revision: "2", error: "坏了" };
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      assert.deepEqual(await savedModes(), NO_MODES);
    } finally {
      console.error = original;
    }
    assert.equal(logged.length, 1);
  });
});

describe("这一次单独选的权限模式", () => {
  const saved = { "zz-made": { id: "bypassPermissions", label: "Bypass" } };

  test("选了 Paseo 清单里有的：这次就用它建会话、读回照它核；设置里存的原样不动", async () => {
    provideModeSettings({ read: async () => ({ status: "ready", revision: "1", values: { modes: saved, cells: {} } }), subscribe: () => () => {} });
    const before = JSON.stringify(await savedModes());
    const use = chosenMode(FIVE, "default");
    assert.ok(!("code" in use), JSON.stringify(use));
    assert.equal(use.mode?.id, "default");
    const plan = createConfig(FIVE, { provider: "zz-made", model: "m1" }, [{ id: "m1" }], use.mode?.id ?? null);
    assert.ok(!("code" in plan));
    assert.equal(plan.config.modeId, "default");
    assert.equal(compareReadBack(plan.expected, { model: "m1", currentModeId: "default" }), null);
    assert.deepEqual(compareReadBack(plan.expected, { model: "m1", currentModeId: "bypassPermissions" }), [
      { code: "readback-mode", params: { expected: "default", got: "bypassPermissions" }, detail: null },
    ]);
    assert.equal(JSON.stringify(await savedModes()), before, "只管这一次，不写回设置");
  });

  test("选的不在这一家现在的清单里：不派，说清楚，不退回别的模式", () => {
    assert.deepEqual(chosenMode(FIVE, "full-access"), {
      code: "mode-gone",
      params: { provider: "Made Up", mode: "full-access" },
      detail: null,
    });
    assert.deepEqual(chosenMode(one([], "go"), "go"), {
      code: "mode-unverifiable",
      params: { provider: "Made Up", mode: "go" },
      detail: null,
    });
  });

});

describe("一格的权限（shared/modes.ts）", () => {
  const made = (id: string, label = id, provider = "zz-made") => ({ provider, id, label });
  const doc = (cells: ModeSettings["cells"], modes: ModeSettings["modes"] = {}): ModeSettings => ({ modes, cells });
  const bypass = { "zz-made": { id: "bypassPermissions", label: "Bypass" } };

  test("本格覆写（项目先于本机默认）→ 模型取自的上级那格的覆写 → 这一家的默认 → Auto；别家的覆写不算；命中的没了退回这一家的默认并标出", () => {
    const chain = ["promote", "dispatch"];
    const cases: [string, ModeSettings, string | null, string, string, string | null][] = [
      ["都没有用 Auto", NO_MODES, null, "auto", "auto", null],
      ["这一家的默认", doc({}, bypass), null, "bypassPermissions", "provider", null],
      ["上级覆写", doc({ default: { dispatch: made("plan") } }, bypass), null, "plan", "parent", null],
      ["本格覆写先于上级", doc({ default: { dispatch: made("plan"), promote: made("default") } }), null, "default", "cell", null],
      ["项目的本格先于本机默认的本格", doc({ default: { promote: made("default") }, "project:p1": { promote: made("acceptEdits") } }), "p1", "acceptEdits", "cell", null],
      ["项目的上级排在本机默认的本格后面", doc({ default: { promote: made("default") }, "project:p1": { dispatch: made("plan") } }), "p1", "default", "cell", null],
      ["看本机默认表不看项目的", doc({ "project:p1": { promote: made("plan") } }), null, "auto", "auto", null],
      ["别家的覆写不算", doc({ default: { promote: made("x", "X", "zz-other") } }, bypass), null, "bypassPermissions", "provider", null],
      ["命中的没了：退回这一家的默认、标出", doc({ default: { promote: made("old", "Old"), dispatch: made("plan") } }, bypass), null, "bypassPermissions", "provider", "Old"],
      ["这一家的默认也没了：Auto、标出", doc({}, { "zz-made": { id: "gone", label: "Gone" } }), null, "auto", "auto", "Gone"],
    ];
    for (const [name, settings, project, id, from, gone] of cases) {
      const got = cellMode(FIVE, settings, project, chain);
      assert.deepEqual([got.mode?.id, got.from, got.gone], [id, from, gone], name);
    }
    assert.equal(cellMode(FIVE, doc({ default: { promote: made("plan") } }), null, []).from, "auto", "审查格、没有格：链是空的");
    const bare = cellMode(one([], "go"), doc({ default: { promote: made("plan") } }), null, chain);
    assert.deepEqual([bare.mode?.id, bare.from, bare.gone], ["go", "auto", null], "没给清单判不了，照 Paseo 的默认");
  });

  test("改一格的覆写：清掉空了的作用域、没变原样返回；存成「解析出来就是选的」：跟上级、跟这一家默认一样的清掉", () => {
    const one = doc({ default: { promote: made("plan", "Plan Mode") } });
    assert.deepEqual(withCellMode(one, null, "promote", null), NO_MODES);
    assert.equal(withCellMode(one, null, "promote", made("plan", "Plan Mode")), one);
    assert.equal(withCellMode(NO_MODES, "p1", "promote", null), NO_MODES);
    assert.deepEqual(withCellMode(one, "p1", "detail", made("default")), doc({ default: { promote: made("plan", "Plan Mode") }, "project:p1": { detail: made("default") } }));
    const mode = (id: string) => FIVE.modes.find((m) => m.id === id)!;
    const chain = ["promote", "dispatch"];
    const parent = doc({ default: { dispatch: made("plan", "Plan Mode") } }, bypass);
    assert.deepEqual(settleCellMode(parent, FIVE, null, chain, mode("plan")), parent, "跟上级一样不存");
    assert.deepEqual(settleCellMode(doc({}, bypass), FIVE, null, chain, mode("bypassPermissions")), doc({}, bypass), "跟这一家默认一样不存");
    assert.deepEqual(settleCellMode(parent, FIVE, "p1", chain, mode("default")), doc({ ...parent.cells, "project:p1": { promote: made("default", "Always Ask") } }, bypass));
  });
});
