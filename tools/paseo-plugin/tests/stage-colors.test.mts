// 部署、发布两阶段的三阶绿（client/theme.ts derivePalette、client/style.ts filterTone）：Paseo 7 套内置主题下，
// 待部署、待发布、已落地的字在六种底上 ≥ 4.5，条上的字（onSolid）≥ 4.5，四段条相邻两段 ≥ 1.45（ADR 0024）。
// 跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import { filterTone } from "../client/style.ts";
import { contrast, derivePalette, onSolid } from "../client/theme.ts";
import { PASEO_THEMES } from "./fixtures.mts";

for (const [name, c] of Object.entries(PASEO_THEMES)) {
  const p = derivePalette(c);
  const tiers = [
    ["待部署", p.deployText, p.deployTint, p.deployBar, "deploy"],
    ["待发布", p.releaseText, p.mergedTint, p.releaseBar, "release"],
    ["已落地", p.successText, p.successTint, p.success, "done"],
  ] as const;

  test(`${name}：三阶字在页面、卡片、选中行和淡底叠在这三种底上都 ≥ 4.5，筛选提示条照同一档取色`, () => {
    for (const [what, text, tint, , kind] of tiers) {
      const grounds = [[c.surface0, c.surface0], [c.surface1, c.surface0], [c.surface2, c.surface0], [tint, c.surface0], [tint, c.surface1], [tint, c.surface2]];
      for (const [i, [bg, page]] of grounds.entries()) {
        const ratio = contrast(text, bg!, page)!;
        assert.ok(ratio >= 4.5, `${what} 第 ${i + 1} 种底 ${ratio.toFixed(2)}`);
      }
      assert.deepEqual(filterTone(p, kind), { accent: kind === "done" ? p.success : text, tint, text, ring: text }, what);
    }
  });

  test(`${name}：进度条填充上的字取主题面色或主字色、≥ 4.5；四段条灰→浅绿→中绿→满绿相邻 ≥ 1.45`, () => {
    for (const [what, , , bar] of tiers) {
      const ink = onSolid(bar, c);
      assert.ok(ink === c.surface0 || ink === c.foreground, what);
      assert.ok(contrast(ink, bar)! >= 4.5, `${what} 条上字 ${contrast(ink, bar)!.toFixed(2)}`);
    }
    const bars = [p.gray, p.deployBar, p.releaseBar, p.success];
    for (let i = 1; i < bars.length; i++) {
      const ratio = contrast(bars[i - 1]!, bars[i]!)!;
      assert.ok(ratio >= 1.45, `第 ${i} 处相邻 ${ratio.toFixed(2)}`);
    }
  });
}
