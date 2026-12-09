// 步骤列表和步骤详情里的难度、模型怎么画（需求「步骤列表难度简化与详情扁平化」）：三格图标两档尺寸、
// 各档柱子的颜色（Paseo 7 套主题下简单中等中性灰、困难主字色、空柱看得见，都不带色相）、选中行的次要字、紧凑处的模型写法不带「思考强度」、
// 列表第二行只写原因（不带「领不了：」）、详情「困难原因」那行只写维度名。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { contrast } from "../client/sections.ts";
import { LEVEL_SIZE, levelBars, mutedOn } from "../client/style.ts";
import { derivePalette, parseColor } from "../client/theme.ts";
import { PASEO_THEMES } from "./fixtures.mts";
import { blockedShort } from "../client/texts.ts";
import { hitNames, modelText } from "../client/words.ts";
import { EN, ZH } from "./i18n.mts";

describe("三格图标", () => {
  test("两档尺寸照定稿小样：sm 总宽 10.5、最高 9.5（矮过 12 号字），md 总宽 13、最高 11", () => {
    const width = (s: { bar: number; gap: number }) => s.bar * 3 + s.gap * 2;
    assert.equal(width(LEVEL_SIZE.sm), 10.5);
    assert.deepEqual([...LEVEL_SIZE.sm.heights], [4.5, 7, 9.5]);
    assert.ok(LEVEL_SIZE.sm.heights[2] < 12);
    assert.equal(width(LEVEL_SIZE.md), 13);
    assert.deepEqual([...LEVEL_SIZE.md.heights], [5, 8, 11]);
  });

  test("7 套主题：简单亮一格、中等两格、困难三格（主字色），没亮的是空柱色（主题的边线色）", () => {
    for (const [name, c] of Object.entries(PASEO_THEMES)) {
      const p = derivePalette(c);
      assert.deepEqual(levelBars(1, p), [p.levelEasy, p.levelDim, p.levelDim], name);
      assert.deepEqual(levelBars(2, p), [p.levelMid, p.levelMid, p.levelDim], name);
      assert.deepEqual(levelBars(3, p), [c.foreground, c.foreground, c.foreground], name);
      assert.equal(p.levelDim, c.border, name);
    }
  });

  test("7 套主题：困难是中性强对比，不占警告色；难度签上的字读得清、描边看得见", () => {
    for (const [name, c] of Object.entries(PASEO_THEMES)) {
      const p = derivePalette(c);
      assert.notEqual(p.levelHard, p.warning, name);
      const chroma = (color: string) => {
        const rgb = parseColor(color)!;
        return Math.max(...rgb) - Math.min(...rgb);
      };
      // 不带色相：色偏不超过主题自己的中性色（午夜这类主题的中性色本身偏冷）
      const own = Math.max(16, ...[c.surface0, c.surface2, c.border, c.foreground, c.foregroundMuted].map(chroma)) + 2;
      for (const color of [p.levelHard, p.hardText, p.hardTint, p.hardLine]) assert.ok(chroma(color) <= own, `${name} ${color} 不是中性灰`);
      assert.ok(contrast(p.hardText, p.hardTint, c.surface0)! >= 4.5, name);
      assert.ok(contrast(p.hardLine, c.surface0)! >= 2, name);
    }
  });
});

describe("选中行的次要字", () => {
  const light = { foreground: "#111114", foregroundMuted: "#8c8c96", surface0: "#ffffff", surface2: "#eff0f3" };
  const p = derivePalette({ ...PASEO_THEMES.light, ...light });

  test("主题灰字在选中底上不到 4.5：换深一档的灰，不回退成步名的黑", () => {
    const color = mutedOn(light, p);
    assert.equal(color, p.mutedStrong);
    assert.notEqual(color, light.foreground);
    assert.ok(contrast(color, light.surface2, light.surface0)! >= 4.5);
  });

  test("主题灰字够 4.5：照用主题的灰字", () => {
    const fine = { ...light, foregroundMuted: "#52525b" };
    assert.equal(mutedOn(fine, p), "#52525b");
  });

  test("深一档的灰也不够：才用主字色", () => {
    const dim = { ...light, surface2: "#7a7a80" };
    assert.equal(mutedOn(dim, p), light.foreground);
  });
});

describe("紧凑处的模型写法", () => {
  test("模型名加档的显示名，不带「思考强度」", () => {
    assert.equal(modelText({ model: "x-opus", effort: "max" }, "Opus 5.5"), "Opus 5.5 · max");
    assert.equal(modelText({ model: "x-opus", effort: "xhigh" }, "Opus", "Extra High"), "Opus · Extra High");
    assert.equal(modelText({ model: "x-opus" }), "x-opus");
    assert.doesNotMatch(modelText({ model: "m", effort: "high" }, "M"), /思考强度/);
  });
});

describe("列表第二行和详情的困难原因", () => {
  test("右边已写「领不了」：第二行只写原因，不带「领不了：」", () => {
    const ref = { step: "s", name: "预算按机器换算", req: null };
    const step = { blocked: { code: "overlap", ...ref, scope_items: [], missing: [] }, overlapping_steps: [ref] };
    assert.equal(blockedShort(ZH, step), "与「预算按机器换算」重叠");
  });

  test("困难原因只写维度名，不带「困难原因：」；没中的不画", () => {
    assert.equal(hitNames(ZH, [3]), "跨仓库或协议变更");
    assert.equal(hitNames(ZH, [1, 3]), "方案未定、跨仓库或协议变更");
    assert.equal(hitNames(EN, [1, 3]), "Approach undecided, Cross-repo or protocol change");
    assert.equal(hitNames(ZH, [9]), "第 9 项");
    assert.equal(hitNames(ZH, []), null);
    assert.equal(hitNames(ZH, null), null);
  });
});
