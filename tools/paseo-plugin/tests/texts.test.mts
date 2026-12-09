// shared/ 只给代号和参数，界面的话由 client/texts.ts 按语言出：派会话前的权限提醒、模型表那格的思考强度对不上、
// 同步三档和可见性、测试健康三档、范围项。别的（领不了的原因、模型表、项目数据的数）在各自的测试里。
// 顶栏搜索（client/search-index.ts、search-store.ts）也在这里：索引缓存、匹配排序、作用域、截断、摘录高亮、状态流转，
// 以及桌面顶栏三态里搜索入口的位置（照 client/screens.tsx 源码的摆放顺序）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  levelLabel,
  modeWarningText,
  presetNoteText,
  riskText,
  scopeItemText,
  syncHint,
  syncLabel,
  visibilityText,
} from "../client/texts.ts";
import { EN, ZH } from "./i18n.mts";
import { full, req, step } from "./fixtures.mts";
import type { Idea, ProjectDetail } from "../shared/board.ts";
import { search, searchExcerpt, searchIndex, searchMarks, searchTarget, searchTerms } from "../client/search-index.ts";
import { createIdeaFocus, createSearchStore, SEARCH_DELAY_MS } from "../client/search-store.ts";
import { SEARCH, STRIP_ICON } from "../client/style.ts";

const ASK = { id: "ask", label: "Ask First", description: "Asks before edits.", unattended: false };

describe("派这一家之前的提醒", () => {
  test("不会停的没有提醒", () => {
    assert.equal(modeWarningText(ZH, null), null);
    assert.equal(riskText(ZH, null), null);
  });
  test("Paseo 没给权限模式：照它自己的默认", () => {
    const w = { label: "Wombat", mode: null, risk: "default" as const };
    assert.equal(modeWarningText(ZH, w), "Paseo 没给 Wombat 的权限模式，派出去照它自己的默认，没人盯时可能停下来等你点。");
    assert.equal(
      modeWarningText(EN, w),
      "Paseo gave no permission modes for Wombat. Uses its own default and may stop to wait for you when unattended.",
    );
  });
  test("选的模式会停：模式名和 Paseo 的说明照原样，说明末尾的句号去掉", () => {
    const w = { label: "Wombat", mode: ASK, risk: "stops" as const };
    assert.equal(modeWarningText(ZH, w), "Wombat 派出去用「Ask First」（Asks before edits），没人盯时会停下来等你点。");
    assert.equal(modeWarningText(EN, w), "Wombat dispatches with “Ask First” (Asks before edits). Stops to wait for you when unattended.");
  });
});

describe("模型表那格思考强度对不上", () => {
  test("没有档、没这一档、没写", () => {
    assert.equal(presetNoteText(ZH, { code: "no-efforts", effort: "high", model: "Tiny" }), "模型表写的思考强度 high，Tiny 没有思考强度可选");
    assert.equal(presetNoteText(ZH, { code: "effort-gone", effort: "turbo", model: "Big" }), "模型表写的思考强度 turbo，Big 没有这一档");
    assert.equal(presetNoteText(EN, { code: "effort-unset" }), "The model table sets no thinking level");
  });
});

describe("同步和测试健康", () => {
  test("同步三档的名字和说明", () => {
    assert.deepEqual(
      (["local", "origin", "custom"] as const).map((m) => syncLabel(ZH, m)),
      ["仅存本机", "项目仓库", "私有远端"],
    );
    assert.equal(syncLabel(EN, "custom"), "Private remote");
    assert.match(syncHint(ZH, "origin"), /refs\/pg\/plan/);
  });
  test("可见性认不得的当看不出", () => {
    assert.equal(visibilityText(ZH, "public"), "这个代码仓库是公开的");
    assert.equal(visibilityText(ZH, "weird"), "看不出这个代码仓库是不是公开的");
    assert.equal(visibilityText(EN, null), "Can't tell whether this code repo is public");
  });
  test("测试健康三档", () => {
    assert.deepEqual(
      (["off", "warn", "block"] as const).map((l) => levelLabel(ZH, l)),
      ["关闭", "提醒", "拦截"],
    );
    assert.equal(levelLabel(EN, "block"), "Block");
  });
});

describe("范围项", () => {
  test("机器、整个仓库、跨仓库带仓库名", () => {
    assert.equal(scopeItemText(ZH, { machine: "nas" }), "机器:nas");
    assert.equal(scopeItemText(EN, { machine: "nas" }), "machine:nas");
    assert.equal(scopeItemText(ZH, { repo: "ops", path: "" }), "（整个仓库）");
    assert.equal(scopeItemText(ZH, { repo: "ops", path: "a/b" }), "a/b");
    assert.equal(scopeItemText(ZH, { repo: "ops", path: "a/b" }, true), "ops a/b");
  });
});

// ---------- 顶栏搜索 ----------

const idea = (id: string, text: string): Idea => ({ id, text, created_at: 0 });

function project(id: string, over: Partial<ProjectDetail> = {}): ProjectDetail {
  return full({ id, ...over });
}

/** 两个项目：a 有想法、一条带正文的需求（含一步）、一个零碎修补；b 有一条已上线需求和一个候选。 */
function board() {
  const r = { ...req("cache-index", [step("search-tokenizer", "merged", { name: "多词分词与高亮" })]), title: "前端缓存索引", state: "in-development" };
  r.sections = [{ title: "目标", text: `${"前文".repeat(60)}条目上千条之后，切标签和**搜索**有卡顿，需要缓存。${"后文".repeat(60)}`, section_id: "goal" }];
  const a = project("a", {
    requirements: [r],
    fixes: { count: 1, steps: [step("fix-scroll", "ready", { name: "搜索清空后滚动条跳回" })] },
    ideas: { count: 1, items: [idea("i20261207-101200-1", "顶栏搜索加类型筛选\n比如前缀过滤 Cache 结果")] },
  });
  const b = project("b", {
    requirements: [{ ...req("search-api", []), title: "统一搜索接口", state: "live" }],
    candidates: { count: 1, steps: [step("cand-help", "candidate", { name: "快捷键说明" })] },
  });
  return { project_details: [a, b] };
}

const keys = (result: ReturnType<typeof search>) => result.hits.map((h) => `${h.entry.project}/${h.entry.kind}:${h.entry.id}`);

describe("搜索索引", () => {
  test("同一份数据第二次来给缓存的；换了外壳、项目没变的不重算", () => {
    const data = board();
    const first = searchIndex(data);
    assert.equal(searchIndex(data), first);
    const again = searchIndex({ project_details: [...data.project_details] });
    assert.notEqual(again, first);
    assert.deepEqual(again.map((e, i) => e === first[i]), first.map(() => true));
  });
  test("收想法（首行是标题）、需求（标题、短名、正文）、需求名下的步、零碎修补、候选", () => {
    const rows = searchIndex(board()).map((e) => [e.kind, e.id, e.home, e.title, e.state]);
    assert.deepEqual(rows, [
      ["idea", "i20261207-101200-1", null, "顶栏搜索加类型筛选", null],
      ["req", "cache-index", null, "前端缓存索引", "in-development"],
      ["step", "search-tokenizer", "cache-index", "多词分词与高亮", "merged"],
      ["step", "fix-scroll", ":fixes", "搜索清空后滚动条跳回", "ready"],
      ["req", "search-api", null, "统一搜索接口", "live"],
      ["step", "cand-help", ":candidates", "快捷键说明", "candidate"],
    ]);
    assert.doesNotMatch(searchIndex(board())[1]!.body, /\*\*/);
  });
});

describe("搜索匹配", () => {
  const data = board();
  const cases: [string, string, Parameters<typeof search>[2], string[], { all: number; current: number }][] = [
    ["空的不搜", "  ", {}, [], { all: 0, current: 0 }],
    ["大小写不分，想法正文也算（短名命中的需求在前）", "cache", {}, ["a/req:cache-index", "a/idea:i20261207-101200-1"], { all: 2, current: 0 }],
    ["多个词都要中", "搜索 滚动", {}, ["a/step:fix-scroll"], { all: 1, current: 0 }],
    ["标题命中排在正文命中前，同组按需求、步、想法", "搜索", { current: "a" }, ["a/step:fix-scroll", "a/idea:i20261207-101200-1", "a/req:cache-index", "b/req:search-api"], { all: 4, current: 3 }],
    ["全部项目：当前项目那组最前，其余照项目顺序", "搜索", { current: "b", order: ["a", "b"] }, ["b/req:search-api", "a/step:fix-scroll", "a/idea:i20261207-101200-1", "a/req:cache-index"], { all: 4, current: 1 }],
    ["没有当前项目照项目顺序", "搜索", { order: ["b", "a"] }, ["b/req:search-api", "a/step:fix-scroll", "a/idea:i20261207-101200-1", "a/req:cache-index"], { all: 4, current: 0 }],
    ["仅当前项目只列它，两档数照样给", "搜索", { scope: "current", current: "b" }, ["b/req:search-api"], { all: 4, current: 1 }],
    ["短名也算标题", "cand-help", {}, ["b/step:cand-help"], { all: 1, current: 0 }],
  ];
  for (const [name, query, options, want, counts] of cases) {
    test(name, () => {
      const result = search(data, query, options);
      assert.deepEqual(keys(result), want);
      assert.deepEqual(result.counts, counts);
      assert.deepEqual(result.groups.flatMap((g) => g.hits), result.hits);
    });
  }
  test("只露前 limit 条，total 报总数，组跟着截", () => {
    const many = { project_details: ["a", "b"].map((p) => project(p, { fixes: { count: 20, steps: Array.from({ length: 20 }, (_, i) => step(`s${i}`, "ready", { name: `步 ${i}` })) } })) };
    const result = search(many, "步", { limit: 24, order: ["a", "b"] });
    assert.equal(result.hits.length, 24);
    assert.equal(result.total, 40);
    assert.deepEqual(result.groups.map((g) => [g.project, g.hits.length]), [["a", 20], ["b", 4]]);
  });
  test("2000 多条也快：索引建一次，之后每次搜远不到一帧", () => {
    const steps = Array.from({ length: 2400 }, (_, i) => step(`step-${i}`, "ready", { name: `第 ${i} 步 处理导出与缓存 ${i % 7}` }));
    const big = { project_details: [project("big", { fixes: { count: steps.length, steps } })] };
    searchIndex(big);
    const started = performance.now();
    for (const q of ["导出", "缓存 3", "step-23", "不存在的词", "第 1"]) search(big, q);
    assert.ok((performance.now() - started) / 5 < 16, "每次搜要在 16 毫秒以内");
    const brute = steps.filter((s) => `${s.name}\n${s.step}`.includes("缓存") && `${s.name}\n${s.step}`.includes("3")).length;
    assert.equal(search(big, "缓存 3").total, brute);
  });
  test("点了去哪", () => {
    const [i, r, s, f] = searchIndex(data);
    assert.deepEqual([i, r, s, f].map((e) => searchTarget(e!)), [
      { project: "a" },
      { project: "a", req: "cache-index" },
      { project: "a", req: "cache-index", step: "search-tokenizer" },
      { project: "a", req: ":fixes", step: "fix-scroll" },
    ]);
  });
});

describe("摘录和高亮", () => {
  test("摘录只截命中处附近一段，头尾截过加省略号", () => {
    const body = searchIndex(board())[1]!.body;
    const piece = searchExcerpt(body, searchTerms("卡顿"), 10)!;
    assert.match(piece, /^….*卡顿.*…$/);
    assert.ok(piece.length <= 10 + 2 + 20 + 2);
    assert.equal(searchExcerpt("短短一句", ["短"]), "短短一句");
    assert.equal(searchExcerpt("没有", ["x"]), null);
  });
  test("命中的几段标出来，重叠、挨着的并成一段", () => {
    assert.deepEqual(searchMarks("Cache cached", ["cache", "ched"]), [
      { text: "Cache", hit: true },
      { text: " ", hit: false },
      { text: "cached", hit: true },
    ]);
    assert.deepEqual(searchMarks("abc", []), [{ text: "abc", hit: false }]);
  });
});

describe("搜索状态", () => {
  test("敲字马上进框、停手才搜；回车不等；清空、收起、上下绕回", () => {
    const queued: (() => void)[] = [];
    const store = createSearchStore((fn, ms) => (assert.equal(ms, SEARCH_DELAY_MS), queued.push(fn), () => queued.splice(queued.indexOf(fn), 1)));
    store.type("ca");
    store.type("cache");
    assert.deepEqual([store.get().text, store.get().query, store.get().popped, queued.length], ["cache", "", true, 1]);
    queued.shift()!();
    assert.equal(store.get().query, "cache");
    store.type("cache x");
    store.flush();
    assert.deepEqual([store.get().query, queued.length], ["cache x", 0]);
    store.move(-1, 3);
    assert.equal(store.get().active, 2);
    store.move(1, 3);
    assert.equal(store.get().active, 0);
    store.scope("current");
    assert.deepEqual([store.get().scope, store.get().active], ["current", 0]);
    store.expand();
    store.dismiss();
    assert.deepEqual([store.get().popped, store.get().expanded, store.get().text], [false, true, "cache x"]);
    store.focus();
    assert.equal(store.get().popped, true);
    store.clear();
    store.dismiss();
    assert.deepEqual([store.get().text, store.get().query, store.get().expanded], ["", "", false]);
  });
  test("没变就不通知", () => {
    const store = createSearchStore(() => () => undefined);
    let calls = 0;
    store.subscribe(() => (calls += 1));
    store.dismiss();
    store.point(0);
    assert.equal(calls, 0);
  });
  test("定位想法的信号只接一次，不是这条不接", () => {
    const focus = createIdeaFocus();
    focus.send({ project: "a", id: "i1" });
    assert.equal(focus.take("a", "i2"), false);
    assert.equal(focus.take("a", "i1"), true);
    assert.equal(focus.take("a", "i1"), false);
  });
});

describe("桌面顶栏搜索入口三态都在左边", () => {
  const src = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
  const screens = src("screens.tsx");
  const bar = screens.slice(screens.indexOf("const top = ("), screens.indexOf("const detail ="));
  const line = "<View style={{ width: 1, height: 16, backgroundColor: styles.hairline }} />";
  const order = (text: string, parts: string[]) => parts.map((p) => text.indexOf(p));
  test("切换器、分隔线后面：顶栏图标态是放大镜、再一道分隔线、图标排；左侧两态是常显的框；没有项目只写一句", () => {
    const strip = bar.slice(bar.indexOf("{strip ? ("), bar.indexOf(") : (", bar.indexOf("{strip ? (")));
    const at = order(strip, ["<SearchToggle />", line, "<TopIconStrip"]);
    assert.ok(at.every((i, k) => i >= 0 && (k === 0 || i > at[k - 1]!)), `顶栏图标态顺序：${at}`);
    assert.equal(strip.split("<SearchToggle />").length, 2, "顶栏图标态只有一个放大镜，最右不再有");
    const head = order(bar, ["<RailModeSwitch", line, "{strip ? ("]);
    assert.ok(head[0]! >= 0 && head[0]! < head[1]! && head[1]! < head[2]!, `切换器、分隔线在搜索入口前：${head}`);
    assert.match(bar.slice(head[2]!), /\) : \(\s*<SearchBox variant="wide" \/>/);
    assert.match(bar, /\) : \(\s*<Text style=\{styles\.topText\}>\{i18n\.t\("adopt\.empty\.top"\)\}<\/Text>/);
  });
  test("放大镜展开、收回时收起悬停名片", () => {
    const search = src("search.tsx");
    const toggle = search.slice(search.indexOf("export function SearchToggle("), search.indexOf("function SearchIconButton("));
    assert.match(toggle, /useEffect\(\(\) => hover\?\.store\.hideAll\(\), \[expanded, hover\]\)/);
  });
  test("空框按在外面：等这一下按完再收回（不然图标排先左挪，点选、拖动落空）；有字只收浮层，马上收", () => {
    const search = src("search.tsx");
    const outside = search.slice(search.indexOf("const watch = pressWatch();"), search.indexOf("}, [shown, expanded, anchor]);"));
    assert.ok(outside.indexOf("const watch = pressWatch();") < outside.indexOf("onPressOutside("), "pressWatch 先挂上");
    assert.match(outside, /now\.expanded && !now\.text\.trim\(\)\) watch\.afterPress\(\(\) => searchStore\.dismiss\(\)\);\s*else searchStore\.dismiss\(\);/);
  });
  test("顶栏图标态展开的框在窄屏按可用空间收缩、宽屏保持 260，不把「+」顶出界，左侧宽框与放大镜不动", () => {
    const search = src("search.tsx");
    const box = search.slice(search.indexOf("export function SearchBox("), search.indexOf("export function SearchToggle("));
    assert.match(box, /variant === "wide"\s*\?\s*\{\s*width:\s*SEARCH\.wide,\s*flexShrink:\s*1\s*\}/);
    assert.match(
      box,
      /flexGrow:\s*SEARCH\.narrowGrow,\s*flexShrink:\s*1,\s*flexBasis:\s*0,\s*minWidth:\s*SEARCH\.narrowMin,\s*maxWidth:\s*SEARCH\.narrow/,
    );
    assert.match(box, /:\s*\{\s*flex:\s*1\s*\}/);
    assert.equal(SEARCH.narrow, 260);
    // 桌面顶栏（paddingHorizontal 16*2 + 切换器 82 + 两条 1px 分隔线 + 4 道 12px 间距 = 164）；
    // border-box 下 flexBasis 0 至少占框的边和左右内边距 2*(1+9)=20，右侧 TopIconStrip 至少需要 gap 4 +「+」按钮 34 才不溢出。
    const overhead = 16 * 2 + 82 + 2 + 4 * 12;
    const boxChrome = 2 * (1 + 9);
    const adoptMin = 4 + STRIP_ICON.top.box;
    const layout = (barW: number) => {
      const avail = barW - overhead;
      const share = boxChrome + ((avail - boxChrome) * SEARCH.narrowGrow) / (SEARCH.narrowGrow + 1);
      const searchW = Math.min(SEARCH.narrow, Math.max(SEARCH.narrowMin, share));
      const stripW = avail - searchW;
      return { searchW, stripW };
    };
    for (const barW of [400, 440]) {
      const { searchW, stripW } = layout(barW);
      assert.ok(searchW >= SEARCH.narrowMin && searchW < SEARCH.narrow, `窄顶栏 ${barW} 搜索框应收缩：${searchW}`);
      assert.ok(stripW >= adoptMin, `窄顶栏 ${barW} 右侧图标排给「+」留宽：${stripW} >= ${adoptMin}`);
      assert.ok(overhead + searchW + Math.max(stripW, adoptMin) <= barW, `窄顶栏 ${barW} 不溢出`);
      assert.ok(stripW - adoptMin >= STRIP_ICON.top.box, `窄顶栏 ${barW} 图标排仍露得出图标：${stripW - adoptMin}`);
    }
    for (const barW of [700, 900]) {
      const { searchW, stripW } = layout(barW);
      assert.equal(searchW, SEARCH.narrow, `宽顶栏 ${barW} 保持理想宽 ${SEARCH.narrow}`);
      assert.ok(stripW >= adoptMin, `宽顶栏 ${barW} 右侧图标排留足空间：${stripW}`);
    }
  });
});
