// 选模型器不碰界面的那部分（client/picker.ts）：一家的模型怎么折、桌面分栏还是单栏、手风琴开哪家、跨家搜索、
// 用不了的几家折到底下、换模型时档怎么跟、思考强度栏出不出、列表给多高。家名、模型名都是造的。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Offered, OfferedModel } from "../shared/models.ts";
import { problem } from "../shared/problem.ts";
import {
  chooseIn,
  effortChoices,
  effortFor,
  fitPickerHeight,
  foldOpen,
  initialBrowse,
  pickerHeight,
  pickerLayout,
  railOf,
  searchHits,
  splitModels,
  toggleSection,
  unavailable,
  unavailableText,
} from "../client/picker.ts";
import { EN, ZH } from "./i18n.mts";

const OFFERED: Offered[] = [
  {
    provider: "zz-alpha",
    label: "Alpha Code",
    pending: false,
    mode: null,
    modes: [],
    error: null,
    models: [
      { id: "alpha-big-5", name: "Big 5", efforts: ["low", "high", "xhigh"], defaultEffort: "low", effortLabels: { low: "Low", high: "High", xhigh: "Extra High" } },
      { id: "alpha-mid", name: "Mid", efforts: ["low", "high"], defaultEffort: "high", legacy: true },
      { id: "alpha-tiny", name: "Tiny", efforts: [], defaultEffort: null },
      { id: "alpha-one", name: "One Gear", efforts: ["max"], defaultEffort: "max", legacy: true },
    ],
  },
  { provider: "zz-down", label: "Down Agent", pending: false, mode: null, modes: [], error: problem("provider-error", {}, "没登录"), models: [] },
  {
    provider: "zz-beta",
    label: "Beta",
    pending: false,
    mode: null,
    modes: [],
    error: null,
    shownModels: ["beta-x", "ghost"],
    models: [
      { id: "beta-big", name: "Big 5", efforts: ["max", "low"], defaultEffort: "max" },
      { id: "beta-x", name: "X", efforts: [], defaultEffort: null },
    ],
  },
  { provider: "zz-wait", label: "Wait", pending: true, mode: null, modes: [], error: null, models: [] },
  { provider: "zz-empty", label: "Empty", pending: false, mode: null, modes: [], error: null, models: [] },
];

const ids = (models: OfferedModel[]) => models.map((m) => m.id).join(",");
const m = (id: string, legacy?: boolean): OfferedModel => ({ id, name: id.toUpperCase(), efforts: [], defaultEffort: null, ...(legacy ? { legacy } : {}) });

describe("一家的模型怎么折（照 Paseo 原生）", () => {
  const abc = [m("a"), m("b"), m("c")];
  const mixed = [m("new"), m("old1", true), m("new2"), m("old2", true)];
  // [说明, 模型, 勾的显示模型, 已选, 主列表, 折起来的, 折叠行, 默认展开]
  const cases: [string, OfferedModel[], string[] | undefined, string | null, string, string, string | null, boolean][] = [
    ["勾了显示模型：主列表照勾的顺序、去重，没有的标识跳过，其余进「全部模型」", abc, ["c", "ghost", "a", "c"], null, "c,a", "b", "all", false],
    ["勾的优先于旧版标记", mixed, ["old1"], null, "old1", "new,new2,old2", "all", false],
    ["勾的一个都不在清单里：退到看旧版", mixed, ["ghost"], null, "new,new2", "old1,old2", "older", false],
    ["没勾（或勾了空的）、有新有旧：旧版进「较旧模型」", mixed, [], null, "new,new2", "old1,old2", "older", false],
    ["全是旧版：不折", [m("x", true), m("y", true)], undefined, null, "x,y", "", null, false],
    ["没有旧版标记：不折", abc, undefined, null, "a,b,c", "", null, false],
    ["勾满了：折叠区空的，没有折叠行", abc, ["a", "b", "c"], null, "a,b,c", "", null, false],
    ["已选的在折叠区：默认展开", mixed, undefined, "old2", "new,new2", "old1,old2", "older", true],
    ["已选的在主列表：不展开", abc, ["a"], "a", "a", "b,c", "all", false],
  ];
  for (const [name, models, shown, selected, primary, folded, kind, open] of cases)
    test(name, () => {
      const split = splitModels(models, shown, selected);
      assert.deepEqual([ids(split.primary), ids(split.folded), split.kind, split.open], [primary, folded, kind, open]);
    });

  test("人点过的展开收起盖过默认，没点过照默认", () => {
    const split = splitModels(mixed, undefined, "old1");
    assert.equal(foldOpen(split, {}, "p"), true);
    assert.equal(foldOpen(split, { p: false }, "p"), false);
    assert.equal(foldOpen(splitModels(mixed, undefined, null), { q: true }, "p"), false);
  });
});

describe("桌面分栏、手风琴", () => {
  const pick = (...names: string[]) => OFFERED.filter((o) => names.includes(o.provider));
  const rail = (offered: Offered[]) => {
    const r = railOf(offered);
    return [r.rail.map((x) => `${x.provider}:${x.state}`).join(","), r.off.map((x) => x.provider).join(","), r.twoPane];
  };

  test("左栏是派得了的加还在认的，照 Paseo 的顺序；其余折到底下；满两家才分栏", () => {
    assert.deepEqual(rail(OFFERED), ["zz-alpha:ready,zz-beta:ready,zz-wait:pending", "zz-down,zz-empty", true]);
    assert.deepEqual(rail(pick("zz-alpha", "zz-wait")), ["zz-alpha:ready,zz-wait:pending", "", true]);
    assert.deepEqual(rail(pick("zz-alpha", "zz-down")), ["zz-alpha:ready", "zz-down", false]);
    assert.deepEqual(rail(pick("zz-down")), ["", "zz-down", false]);
  });

  test("搜着就是统一单列；不搜时窄屏手风琴，宽屏满两家分栏、不然单栏", () => {
    const cases: [boolean, string, boolean, string][] = [
      [false, "opus", true, "search"],
      [true, "x", false, "search"],
      [false, "  ", true, "split"],
      [false, "", false, "single"],
      [true, "", true, "accordion"],
      [true, "", false, "accordion"],
    ];
    for (const [compact, query, twoPane, want] of cases) assert.equal(pickerLayout(compact, query, twoPane), want, `${compact} ${query} ${twoPane}`);
  });

  test("开始看哪家（手风琴开哪家）：已选的在左栏用它，不然第一家派得了的，再不然左栏第一家、用不了的第一家", () => {
    const at = (provider: string | null) => ({ provider, model: null, effort: null });
    const cases: [Offered[], string | null, string | null][] = [
      [OFFERED, "zz-beta", "zz-beta"],
      [OFFERED, "zz-wait", "zz-wait"],
      [OFFERED, "zz-down", "zz-alpha"],
      [OFFERED, null, "zz-alpha"],
      [pick("zz-wait", "zz-beta"), "gone", "zz-beta"],
      [pick("zz-wait", "zz-down"), null, "zz-wait"],
      [pick("zz-down", "zz-empty"), "zz-empty", "zz-down"],
      [[], null, null],
    ];
    for (const [offered, selected, want] of cases) assert.equal(initialBrowse(offered, at(selected)), want, String(selected));
  });

  test("手风琴一次开一家：点别家换过去，再点开着的收起", () => {
    assert.equal(toggleSection(null, "a"), "a");
    assert.equal(toggleSection("a", "b"), "b");
    assert.equal(toggleSection("a", "a"), null);
  });
});

const hits = (query: string) => searchHits(OFFERED, query).map((h) => `${h.provider}:${h.model.id}:${h.tag ?? "-"}`);

describe("跨家搜索", () => {
  test("按模型显示名搜、不分大小写：同名的两家都列，折起来的带角标", () => {
    assert.deepEqual(hits("big 5"), ["zz-alpha:alpha-big-5:-", "zz-beta:beta-big:all"]);
    assert.deepEqual(hits("ONE"), ["zz-alpha:alpha-one:older"]);
  });

  test("按模型标识搜", () => {
    assert.deepEqual(hits("beta-x"), ["zz-beta:beta-x:-"]);
    assert.deepEqual(hits("alpha-m"), ["zz-alpha:alpha-mid:older"]);
  });

  test("按家的显示名或家名搜：整家列出来，主列表的在前、折起来的在后；家名加模型名一起搜只剩那一家的", () => {
    assert.deepEqual(hits("alpha code"), ["zz-alpha:alpha-big-5:-", "zz-alpha:alpha-tiny:-", "zz-alpha:alpha-mid:older", "zz-alpha:alpha-one:older"]);
    assert.deepEqual(hits("zz-beta"), ["zz-beta:beta-x:-", "zz-beta:beta-big:all"]);
    assert.deepEqual(hits("beta big"), ["zz-beta:beta-big:all"]);
  });

  test("结果带家的显示名；没匹配的是空的；用不了的、还在认的按名字搜也不出", () => {
    assert.equal(searchHits(OFFERED, "tiny")[0]?.label, "Alpha Code");
    assert.deepEqual(hits("nothing-here"), []);
    assert.deepEqual(hits("down agent"), []);
    assert.deepEqual(hits("wait"), []);
  });
});

describe("用不了的几家", () => {
  test("Paseo 里有、派不了的列出来，照 Paseo 的顺序，原因跟模型表同一套说法；还在认的不算（它在左栏）", () => {
    const off = unavailable(OFFERED);
    assert.deepEqual(
      off.map((u) => [u.provider, u.label]),
      [
        ["zz-down", "Down Agent"],
        ["zz-empty", "Empty"],
      ],
    );
    // 异常带 Paseo 给的原话；没启用、清单空的用模型表的词，英文单独成句句首大写
    assert.equal(unavailableText(ZH, off[0]!), "异常（没登录）");
    assert.equal(unavailableText(ZH, off[1]!), "无可用模型");
    assert.equal(unavailableText(EN, off[1]!), "No models available");
    const disabled = { provider: "zz-off", label: "Off", error: problem("provider-disabled"), pending: false };
    assert.deepEqual([unavailableText(ZH, disabled), unavailableText(EN, disabled)], ["未启用", "Disabled"]);
    assert.equal(unavailableText(ZH, { provider: "zz-wait", label: "Wait", error: null, pending: true }), "Paseo 还在认这一家");
  });
  test("都派得了的没有这一行", () => {
    assert.deepEqual(unavailable(OFFERED.filter((o) => o.provider === "zz-alpha")), []);
  });
  test("折叠行和角标的词：中英同键，数字照填", () => {
    const keys = ["modelpicker.older", "modelpicker.all", "modelpicker.off"] as const;
    const words = (i: typeof EN) => keys.map((k) => i.t(k, { count: 3 })).concat(i.t("modelpicker.tagOlder"), i.t("modelpicker.tagAll"));
    assert.deepEqual(words(EN), ["Older models (3)", "All models (3)", "3 unavailable", "Older", "All models"]);
    assert.deepEqual(words(ZH), ["较旧模型 (3)", "全部模型 (3)", "3 个不可用", "旧版", "全部模型"]);
  });
});

describe("换模型时档怎么跟", () => {
  const value = { provider: "zz-alpha", model: "alpha-big-5", effort: "high" };
  test("新模型也有原来那一档：留着", () => {
    assert.deepEqual(chooseIn(OFFERED, value, "zz-alpha", "alpha-mid"), { provider: "zz-alpha", model: "alpha-mid", effort: "high" });
  });
  test("新模型没有那一档：用它的默认档；跨家也一样", () => {
    assert.deepEqual(chooseIn(OFFERED, { ...value, effort: "xhigh" }, "zz-alpha", "alpha-mid"), { provider: "zz-alpha", model: "alpha-mid", effort: "high" });
    assert.deepEqual(chooseIn(OFFERED, value, "zz-beta", "beta-big"), { provider: "zz-beta", model: "beta-big", effort: "max" });
  });
  test("新模型没有档：空着；再换回有档的用默认档", () => {
    const tiny = chooseIn(OFFERED, value, "zz-alpha", "alpha-tiny");
    assert.equal(tiny.effort, null);
    assert.equal(chooseIn(OFFERED, tiny, "zz-alpha", "alpha-big-5").effort, "low");
  });
  test("清单里找不到的模型：档空着", () => {
    assert.equal(effortFor(undefined, "high"), null);
  });
});

describe("思考强度栏", () => {
  test("选着的模型有两档以上才出，档照 Paseo 的顺序", () => {
    assert.deepEqual(effortChoices(OFFERED, { provider: "zz-alpha", model: "alpha-big-5", effort: "low" })?.efforts, ["low", "high", "xhigh"]);
    assert.deepEqual(effortChoices(OFFERED, { provider: "zz-beta", model: "beta-big", effort: "max" })?.efforts, ["max", "low"]);
  });
  test("只有一档、没有档、没选、清单里没有的：不出", () => {
    assert.equal(effortChoices(OFFERED, { provider: "zz-alpha", model: "alpha-one", effort: "max" }), null);
    assert.equal(effortChoices(OFFERED, { provider: "zz-alpha", model: "alpha-tiny", effort: null }), null);
    assert.equal(effortChoices(OFFERED, { provider: null, model: null, effort: null }), null);
    assert.equal(effortChoices(OFFERED, { provider: "zz-alpha", model: "gone", effort: null }), null);
  });
});

describe("列表多高", () => {
  test("宿主弹框上限（窗口高减上下留白 48 的 85%）减掉弹框里别的；窗口矮有个底、窗口高有个顶", () => {
    assert.equal(pickerHeight(813, 260), 390);
    assert.equal(pickerHeight(900, 250), 474);
    assert.equal(pickerHeight(400, 260), 220);
    assert.equal(pickerHeight(1400, 260), 560);
    // 窄屏抽屉：可视 405，上面一行 36、权限行 50，间距 16 → 405 − 52 − 66 = 287，不够 300 取 300；没量出先给最矮
    assert.equal(fitPickerHeight(405, [36, 50], 16, 300), 300);
    assert.equal(fitPickerHeight(600, [36, 50], 16, 300), 482);
    assert.equal(fitPickerHeight(600, [0, 50], 16, 300), 534);
    assert.equal(fitPickerHeight(0, [36, 50], 16, 300), 300);
  });
});
