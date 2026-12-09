// 悬浮气泡、名片放在哪（client/bubble.ts）：格子下方、近底边翻到上方、左右夹在根节点里；左侧图标条的名片在图标右边、上下夹住，
// 顶栏图标条的名片在图标下方、左右夹住；
// 栏头种子按钮的记想法小框贴在栏头那一行下面、右端对齐「规划」，不出项目栏、不出根节点；
// 侧栏「项目」行的进行中悬浮菜单左右对齐行选中卡片（各缩 8），窄侧栏保持最小宽贴左探出，不出视窗。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BUBBLE_GAP,
  EDGE,
  placeBubble,
  placeCard,
  placeCardBelow,
  placeIdeaPop,
  placeRunsMenu,
  type Rect,
  RUNS_MENU_GAP,
  RUNS_MENU_MAX_H,
  RUNS_MENU_MIN_W,
  type Size,
} from "../client/bubble.ts";

const root = { width: 1000, height: 600 };
const cell = { x: 100, y: 200, width: 8, height: 11 };
const bubble = { width: 120, height: 50 };

describe("悬浮气泡", () => {
  test("贴在格子下方、水平居中对着格子", () => {
    assert.deepEqual(placeBubble(cell, bubble, root), { left: 104 - 60, top: 211 + BUBBLE_GAP, above: false });
  });

  test("近底边放不下翻到上方", () => {
    const low = { ...cell, y: 560 };
    assert.deepEqual(placeBubble(low, bubble, root), { left: 44, top: 560 - BUBBLE_GAP - 50, above: true });
  });

  test("上下都放不下：贴着下边缘往上挪", () => {
    const tall = { width: 120, height: 590 };
    assert.deepEqual(placeBubble({ ...cell, y: 20 }, tall, root), { left: 44, top: EDGE, above: false });
  });

  test("左右夹在根节点里", () => {
    assert.equal(placeBubble({ ...cell, x: 2 }, bubble, root).left, EDGE);
    assert.equal(placeBubble({ ...cell, x: 990 }, bubble, root).left, 1000 - 120 - EDGE);
  });
});

describe("图标条的名片", () => {
  const icon = { x: 6, y: 100, width: 40, height: 40 };
  const card = { width: 180, height: 80 };

  test("放在图标右边、顶边对齐图标", () => {
    assert.deepEqual(placeCard(icon, card, root), { left: 46 + BUBBLE_GAP, top: 100 });
  });

  test("下面放不下往上挪", () => {
    assert.deepEqual(placeCard({ ...icon, y: 580 }, card, root), { left: 52, top: 600 - 80 - EDGE });
  });
});

describe("顶栏图标条的名片", () => {
  test("贴在图标下方 BUBBLE_GAP 处、水平居中对着图标；左右放不下贴着根节点边缘", () => {
    const card = { width: 180, height: 80 };
    const icon = (x: number): Rect => ({ x, y: 40, width: 34, height: 34 });
    const top = 74 + BUBBLE_GAP;
    const cases: [string, number, number][] = [
      ["中间", 400, 417 - 90],
      ["靠左", 10, EDGE],
      ["靠右", 960, 1000 - 180 - EDGE],
    ];
    for (const [name, x, left] of cases) assert.deepEqual(placeCardBelow(icon(x), card, root), { left, top }, name);
  });
});

describe("栏头种子按钮的记想法小框", () => {
  test("右端对齐「规划」右端、贴在那一行下面，最宽 360；栏窄收到栏头左边往里 12；栏横着滚走一截不出根节点左边缘", () => {
    // 种子按钮加「规划」那一块右端在 x=600、底边在 y=84
    const anchor = { x: 520, y: 60, width: 80, height: 24 };
    const top = 84 + BUBBLE_GAP;
    const cases: [string, Rect, { left: number; width: number }][] = [
      ["栏够宽", { x: 200, y: 0, width: 412, height: 140 }, { left: 240, width: 360 }],
      ["栏比小框窄", { x: 300, y: 0, width: 312, height: 140 }, { left: 312, width: 288 }],
      ["栏左边滚出了根节点", { x: -100, y: 0, width: 712, height: 140 }, { left: 240, width: 360 }],
    ];
    for (const [name, column, want] of cases) assert.deepEqual(placeIdeaPop(anchor, column, 360, 12), { ...want, top }, name);
    const edge = placeIdeaPop({ ...anchor, x: 100 }, { x: -300, y: 0, width: 500, height: 140 }, 360, 12);
    assert.deepEqual(edge, { left: EDGE, top, width: 180 - EDGE }, "右端离根节点左边缘不到 360：收到左边缘");
  });
});

describe("侧栏「项目」行的进行中悬浮菜单", () => {
  test("够宽左右对齐行选中卡片、不设上限；窄侧栏保持最小宽贴左探出；夹在视窗里；高度不超上限、不出视窗底", () => {
    const wide = { width: 1440, height: 900 };
    const row = (x: number, width: number): Rect => ({ x, y: 40, width, height: 32 });
    const top = 72 + RUNS_MENU_GAP;
    const cases: [string, Rect, Size, { left: number; width: number }][] = [
      ["默认 320 侧栏扣边线 319", row(0, 319), wide, { left: 8, width: 303 }],
      ["默认 320", row(0, 320), wide, { left: 8, width: 304 }],
      ["拉宽 420", row(0, 420), wide, { left: 8, width: 404 }],
      ["最宽 600", row(0, 600), wide, { left: 8, width: 584 }],
      ["临界 316", row(0, 316), wide, { left: 8, width: RUNS_MENU_MIN_W }],
      ["窄侧栏 260", row(0, 260), wide, { left: 8, width: RUNS_MENU_MIN_W }],
      ["窄侧栏 200", row(0, 200), wide, { left: 8, width: RUNS_MENU_MIN_W }],
      ["行左边不在 0", row(60, 420), wide, { left: 68, width: 404 }],
      ["视窗右边放不下：往左夹", row(100, 240), { width: 380, height: 900 }, { left: 72, width: RUNS_MENU_MIN_W }],
      ["视窗比最小宽还窄：收到视窗可用宽", row(0, 200), { width: 250, height: 900 }, { left: EDGE, width: 250 - 2 * EDGE }],
    ];
    for (const [name, anchor, view, want] of cases) {
      assert.deepEqual(placeRunsMenu(anchor, view), { ...want, top, maxHeight: RUNS_MENU_MAX_H }, name);
    }
    assert.equal(placeRunsMenu(row(0, 320), { width: 1440, height: 400 }).maxHeight, 400 - top - EDGE, "下面放不下 360：收到视窗底");
    assert.equal(placeRunsMenu(row(0, 320), { width: 1440, height: 150 }).maxHeight, 120, "再矮也留 120");
  });
});
