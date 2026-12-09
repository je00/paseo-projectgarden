// 说明页字号一级比一级小（client/style.ts）：桌面左两栏标题 18 → 步骤栏标题 17 → 折叠小节标题 16（粗）→ 正文 15，
// 手机折叠小节标题 17（粗）→ 正文 16（Paseo Markdown 正文默认字号；正文里的标题由 demoteHeadings 压到正文字号）。
// 卡头（CardHead 的 blockTitle）留 14。浅深两套主题都核；色板照传进来的主题色派生。跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStyles, palette } from "../client/style.ts";
import { derivePalette } from "../client/theme.ts";
import { PASEO_THEMES } from "./fixtures.mts";

for (const [scheme, colors] of [["浅色", PASEO_THEMES.light], ["深色", PASEO_THEMES.dark]] as const) {
  test(`${scheme}：说明页字号阶梯`, () => {
    const theme = { colors } as never;
    assert.deepEqual(palette(theme), derivePalette(colors));
    const [desktop, phone] = [makeStyles(theme, false), makeStyles(theme, true)];
    const sizes = (s: typeof desktop) => [s.colTitle.fontSize, s.inspectorTitle.fontSize, s.foldHeading.fontSize, s.blockTitle.fontSize];
    assert.deepEqual(sizes(desktop), [18, 17, 16, 14]);
    assert.deepEqual([phone.foldHeading.fontSize, phone.blockTitle.fontSize], [17, 14]);
    assert.ok(desktop.foldHeading.fontSize > 15 && phone.foldHeading.fontSize > 16, "折叠标题比 Paseo 正文（桌面 15、手机 16）大");
    for (const s of [desktop, phone]) assert.ok(s.foldHeading.fontWeight === "700" && s.foldHeading.lineHeight > s.foldHeading.fontSize);
  });
}
