// 园艺图标（shared/garden-icons.ts）：六个都是 Paseo 收的 SVG（findSvgIconProblem），24 满幅、圆头描边 1.9、淡填充 0.18，
// 颜色只用传进来的那个（主题色板里的或 currentColor），文本里没有别的颜色。11–16px 的精简版、会话徽标和顶栏的五种角色图标也在这里。
// 跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { SESSION_ROLE_ICONS } from "../client/session-badge.ts";
import {
  GARDEN_COMPACT_FILL,
  GARDEN_COMPACT_STROKE,
  GARDEN_FILL,
  GARDEN_ICONS,
  GARDEN_STROKE,
  gardenSvg,
  ROLE_TOOL_STROKE,
  ROLE_TOOLS,
  roleToolSvg,
} from "../shared/garden-icons.ts";

const COLOR = "rgb(12, 34, 56)";

test("六个图标都过 findSvgIconProblem（传主题色、传 currentColor 都一样）", () => {
  assert.deepEqual([...GARDEN_ICONS], ["seed", "tilling", "watering", "sprout", "blossom", "garden"]);
  for (const name of GARDEN_ICONS) {
    for (const color of [COLOR, "currentColor"]) assert.equal(findSvgIconProblem(gardenSvg(name, color)), null, `${name} ${color}`);
  }
});

test("24 满幅、圆头描边 1.9、闭合形状淡填充 0.18，描边和填充都是传进来的颜色", () => {
  assert.deepEqual([GARDEN_STROKE, GARDEN_FILL], [1.9, 0.18]);
  for (const name of GARDEN_ICONS) {
    const svg = gardenSvg(name, COLOR);
    assert.match(svg, /^<svg viewBox="0 0 24 24" fill="none" stroke="rgb\(12, 34, 56\)" stroke-width="1\.9" stroke-linecap="round" stroke-linejoin="round">/, name);
    assert.match(svg, /fill="rgb\(12, 34, 56\)" fill-opacity="0\.18"/, `${name} 有淡填充`);
    const colors = [...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(colors)].sort(), ["none", COLOR].sort(), name);
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(svg), `${name} 没有颜色字面量`);
  }
});

test("一树双花的花心是实心圆点，不描边，填的也是传进来的颜色", () => {
  for (const color of [COLOR, "currentColor"]) {
    assert.match(gardenSvg("garden", color), new RegExp(`<circle stroke="none" fill="${color.replace(/[()]/g, "\\$&")}" cx="18\\.1" cy="12\\.2" r="0\\.95"/>`), color);
  }
});

test("简笔五瓣花（flower-icons D 款）：花瓣两版同一路径；完整版空心花心 r2.2，精简版描边 2.15、实心花心 r2.1", () => {
  const petals = `<path fill="${COLOR}" fill-opacity="OP" d="M9.9 9.2C7.4 1.8 16.6 1.8 14.1 9.2C20.3 4.5 23.1 13.2 15.3 13.1C21.7 17.6 14.3 23.0 12.0 15.5C9.7 23.0 2.3 17.6 8.7 13.1C0.9 13.2 3.7 4.5 9.9 9.2Z"/>`;
  const full = gardenSvg("blossom", COLOR);
  assert.ok(full.includes(petals.replace("OP", "0.18") + `<circle fill="none" cx="12" cy="12" r="2.2"/>`), full);
  const small = gardenSvg("blossom", COLOR, { compact: true });
  assert.match(small, /stroke-width="2\.15"/);
  assert.ok(small.includes(petals.replace("OP", "0.24") + `<circle stroke="none" fill="${COLOR}" cx="12" cy="12" r="2.1"/>`), small);
});

test("11–16px 精简版：铲子、露滴、嫩芽描边 2.15、淡填充 0.24；露滴两滴都空心、留着土坡弧；种子、一树双花和原稿一样", () => {
  assert.deepEqual([GARDEN_COMPACT_STROKE, GARDEN_COMPACT_FILL], [2.15, 0.24]);
  for (const name of GARDEN_ICONS) {
    for (const color of [COLOR, "currentColor"]) {
      const svg = gardenSvg(name, color, { compact: true });
      assert.equal(findSvgIconProblem(svg), null, `${name} ${color}`);
      const colors = [...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual([...new Set(colors)].sort(), ["none", color].sort(), `${name} 单色`);
    }
  }
  const small = (name: (typeof GARDEN_ICONS)[number]) => gardenSvg(name, COLOR, { compact: true });
  for (const name of ["tilling", "watering", "sprout"] as const) assert.match(small(name), /stroke-width="2\.15"/, name);
  assert.ok(!/fill="rgb/.test(small("watering")), "露滴不填色（出错的红色下不像血滴）");
  assert.match(small("watering"), /<path d="M3\.0 20\.6c5\.4-2\.4 12\.6-2\.4 18\.0 0"\/>/, "土坡弧");
  assert.match(small("tilling"), /<path d="M2\.6 21\.2c5\.6-1\.8 13\.2-1\.8 18\.8 0"\/>/, "铲子留着地面弧线");
  assert.match(small("sprout"), /fill-opacity="0\.24"/);
  for (const name of ["seed", "garden"] as const) assert.equal(small(name), gardenSvg(name, COLOR));
  assert.match(gardenSvg("watering", COLOR), /stroke-width="1\.9"/, "22px 原稿不变");
});

test("六种角色的徽标、顶栏图标：四枚精简园艺图标加自画的指南针、扳手（描边 2.0），都用 currentColor", () => {
  const want = {
    projectPlan: roleToolSvg("compass", "currentColor"),
    reqPlan: gardenSvg("tilling", "currentColor", { compact: true }),
    step: gardenSvg("watering", "currentColor", { compact: true }),
    deploy: gardenSvg("sprout", "currentColor", { compact: true }),
    release: gardenSvg("blossom", "currentColor", { compact: true }),
    maintenance: roleToolSvg("wrench", "currentColor"),
  };
  assert.deepEqual(Object.fromEntries(Object.entries(SESSION_ROLE_ICONS).map(([role, icon]) => [role, icon.svg])), want);
  assert.equal(ROLE_TOOL_STROKE, 2);
  for (const name of ROLE_TOOLS) {
    const svg = roleToolSvg(name, "currentColor");
    assert.equal(findSvgIconProblem(svg), null, name);
    assert.match(svg, /stroke-width="2"/, name);
    assert.deepEqual([...new Set([...svg.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]))].sort(), ["currentColor", "none"], name);
  }
});
