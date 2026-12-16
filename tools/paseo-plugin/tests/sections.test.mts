// 三层分组的算法（client/sections.ts）和配色的对比度（client/style.ts）：已完成那组开不开、哪些项目沉底、需求层的步分哪几组、
// 待部署清单照 pg 给的原样读、点「等你部署」落到哪、白字和浅底上的字够不够清楚。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { OverviewProject, RowStage, StepRow, Waiting } from "../shared/board.ts";
import {
  contrast,
  parseColor,
  desktopNav,
  type DesktopNav,
  type NavTarget,
  desktopSelection,
  createEntryLedger,
  ENTRY_KEEP,
  entryKey,
  freshTarget,
  noteEntry,
  landSelection,
  listedRows,
  pickProject,
  pickReq,
  projectSummary,
  projectRowStatus,
  deployListIn,
  deployLanding,
  foldState,
  foldSummary,
  needBadgeReq,
  orderProjects,
  resolvePane,
  firstStepForReq,
  stepInView,
  viewSteps,
  withHome,
  paneHolds,
  restoreNav,
  stepCrumb,
  stepSections,
  stepBarParts,
  stepPart,
  partSteps,
  barFilter,
  pressPart,
  partText,
  partHint,
  filterLine,
  stepHome,
} from "../client/sections.ts";
import { keepBoard } from "../client/livefeed.ts";
import { BOARD_LAYOUT, DEFAULT_LAYOUT } from "../shared/layout.ts";
import { mergeProjectOrder, sortByProjectOrder } from "../shared/project-order.ts";
import { filterTone, makeStyles, palette } from "../client/style.ts";
import { derivePalette, isDark, PASEO_RUNNING, type Palette, type ThemeColors } from "../client/theme.ts";
import { DEPLOY, FIXES, CANDIDATE_STEPS, NONURGENT, RESOLVED, stepState } from "../client/words.ts";
import sectionsDict from "../client/i18n/sections.ts";
import { EN, ZH } from "./i18n.mts";
import { step, req, row, full, PASEO_THEMES } from "./fixtures.mts";

describe("已完成那组开不开（三态）", () => {
  type Fold = { auto: boolean; holds: boolean };
  const [idle, auto, holds] = [{ auto: false, holds: false }, { auto: true, holds: false }, { auto: false, holds: true }];
  const cases: [string, boolean | undefined, Fold, Fold | null, { explicit: boolean | undefined; open: boolean }][] = [
    ["没点过：上面有未完成的就折着", undefined, idle, null, { explicit: undefined, open: false }],
    ["没点过：上面没有就展开", undefined, auto, null, { explicit: undefined, open: true }],
    ["点过的压过自动的：点开", true, idle, idle, { explicit: true, open: true }],
    ["点过的压过自动的：收起", false, auto, auto, { explicit: false, open: false }],
    ["从别处跳进这组里的一条：先前收起的清掉、自己展开", false, holds, null, { explicit: undefined, open: true }],
    ["从别处跳进这组里的一条：先前不在组里也一样", false, holds, idle, { explicit: undefined, open: true }],
    ["选中项一直在组里、用户手动收起：照收起，折叠栏上标出来（holds 还是真）", false, holds, holds, { explicit: false, open: false }],
    ["刷新后上面只剩已完成：先前收起的清掉、自己展开", false, auto, idle, { explicit: undefined, open: true }],
    ["换回来时上面本来就只有已完成、先前收起过：照记的收起", false, auto, null, { explicit: false, open: false }],
  ];
  for (const [name, explicit, now, before, want] of cases) test(name, () => assert.deepEqual(foldState(explicit, now, before), want));
});

function project(over: Partial<OverviewProject>): OverviewProject {
  return {
    id: "a",
    name: "A",
    requirements_count: 2,
    progress: { total: 4, done: 4, open_requirements: 0 },
    waiting_count: 0,
    running_count: 0,
    deploying: false,
    zero_commit: false,
    ...over,
  };
}

describe("总览：项目列表的先后", () => {
  const overview = {
    projects: [project({ id: "busy", waiting_count: 2 }), project({ id: "broken", error: "读不到" })],
    other_projects: [project({ id: "c", name: "C" }), project({ id: "gone2", name: "B" }), project({ id: "a" }), project({ id: "gone1", name: "A" })],
  };
  const ids = (list: OverviewProject[]) => list.map((p) => p.id);
  const paseo = { a: 0, c: 3, busy: 1, broken: 2 };
  const cases: [string, Record<string, number> | null, string[] | null, string[], string[]][] = [
    ["没拖过：有事、读不到的也不往前顶，全部照 Paseo 登记先后，Paseo 里没有的排最后按名字", paseo, [], [], ["a", "busy", "broken", "c", "gone1", "gone2"]],
    ["拖过的照手拖的先后在前，后接入的照 Paseo 登记先后追加在后", paseo, ["c", "broken", "busy"], ["a"], ["c", "broken", "busy", "a", "gone1", "gone2"]],
    ["存的先后里已经不接入的不占位", paseo, ["x", "busy", "y", "a"], [], ["busy", "a", "broken", "c", "gone1", "gone2"]],
    ["主机设置没读到：照上次排出来的顶替手拖的，其余照 Paseo 登记先后", paseo, null, ["c", "busy"], ["c", "busy", "a", "broken", "gone1", "gone2"]],
    ["手拖的读到了、候选没到：其余照上次排的，上次没有的照 pg 的先后", null, ["c"], ["gone1", "a", "c"], ["c", "gone1", "a", "busy", "broken", "gone2"]],
    ["主机设置、候选都没到：照上次排的，上次没有的排末尾照 pg 的先后", null, null, ["gone1", "a", "busy"], ["gone1", "a", "busy", "broken", "c", "gone2"]],
    ["什么都没有：照 pg 的先后", null, null, [], ["busy", "broken", "c", "gone2", "a", "gone1"]],
  ];
  for (const [name, order, saved, last, want] of cases)
    test(name, () => assert.deepEqual(ids(orderProjects(overview, order, saved, last)), want));

  test("照先后排别的清单：排得上的照它，排不上的照原样接后面；重复的 id 认头一个", () => {
    const rows = [{ id: "q", n: 1 }, { id: "a", n: 2 }, { id: "z", n: 3 }, { id: "c", n: 4 }];
    assert.deepEqual(sortByProjectOrder(rows, ["c", "a", "c"], (r) => r.id).map((r) => r.n), [4, 2, 1, 3]);
  });
  const merges: Array<[string, string[], string[], string[]]> = [
    ["看板上都在：照拖的", ["a", "b", "c"], ["c", "a", "b"], ["c", "a", "b"]],
    ["暂时没有的接在原来紧跟的那个后面", ["a", "gone", "b", "c"], ["b", "a", "c"], ["b", "a", "gone", "c"]],
    ["打头的暂时没有就放最前，连着没有的保持先后", ["x", "y", "a", "b"], ["b", "a"], ["x", "y", "b", "a"]],
    ["只剩一个：其余照原样留着", ["a", "b", "c"], ["b"], ["a", "b", "c"]],
    ["新出现的、重复的：照拖的，重复认头一个", ["a", "gone", "a"], ["n", "a", "n"], ["n", "a", "gone"]],
  ];
  test("拖完并回存的先后：看板上暂时没有的照原处留着", () => {
    for (const [name, saved, shown, want] of merges) assert.deepEqual(mergeProjectOrder(saved, shown), want, name);
  });
});

describe("需求层：步骤两段", () => {
  const ids = (steps: StepRow[]) => steps.map((s) => s.step);
  test("没做完的不分组，按推进先后排：等你处理、在跑、空闲或可接手、受阻已暂停、可开工、受阻已细化、待细化、已合并", () => {
    const after = { step: "x", name: "X", req: null };
    const fullBlock = { code: "full", scope_items: [], missing: [] };
    const steps = [
      step("merged", "merged"),
      step("todo", "needs-details"),
      step("blockedReady", "ready", { waiting_after: [after], blocker_codes: ["after"], action: null }),
      step("ok", "ready"),
      step("stuck", "in-progress", { mark: "paused", blocked: fullBlock, blocker_codes: ["full"], action: null }),
      step("idle", "in-progress", { mark: "session-idle" }),
      step("run", "in-progress", { running: true }),
      step("wait", "ready"),
      step("live", "live"),
    ];
    const { open, done, auto } = stepSections(steps, ["wait"]);
    assert.deepEqual(ids(open), ["wait", "run", "idle", "stuck", "ok", "blockedReady", "todo", "merged"]);
    assert.deepEqual(ids(done), ["live"]);
    assert.equal(auto, false);
  });
  test("同级照原先后", () => {
    const steps = [step("i1", "in-progress"), step("r1", "ready"), step("i2", "in-progress"), step("r2", "ready")];
    assert.deepEqual(ids(stepSections(steps).open), ["i1", "i2", "r1", "r2"]);
  });
  test("底下做完那段：已部署和不部署的已合并，最近完成的在前；上面一步都没有时自己展开", () => {
    const steps = [
      step("c", "merged", { no_deploy: true, completed_on: "2026-11-27" }),
      step("d", "live", { completed_on: "2026-11-29" }),
      step("e", "live", { completed_on: "2026-11-25" }),
    ];
    const r = stepSections(steps);
    assert.deepEqual(ids(r.done), ["d", "c", "e"]);
    assert.deepEqual(r.open, []);
    assert.equal(r.auto, true);
    assert.equal(foldState(undefined, { auto: r.auto, holds: false }, null).open, true);
    assert.equal(foldState(undefined, { auto: false, holds: true }, null).open, true);
  });
  test("不部署的项目：合并了就算做完（段名见下面一段念的那句）", () => {
    const steps = [step("a", "merged", { completed_on: "2026-11-27" }), step("r", "ready")];
    assert.deepEqual(ids(stepSections(steps, [], true).done), ["a"]);
    assert.deepEqual(ids(stepSections(steps, [], false).open), ["r", "a"]);
  });
});

describe("需求栏栏头三段条：筛选", () => {
  const steps = [
    step("l1", "live", { completed_on: "2026-12-01" }),
    step("l2", "live", { completed_on: "2026-12-02" }),
    step("m", "merged"),
    step("r", "ready"),
    step("i", "in-progress", { running: true }),
  ];
  test("从左到右绿（做完）、青（已合并）、灰（其余），按步数；0 步的段不出；不部署的项目没有青段", () => {
    assert.deepEqual(
      stepBarParts(steps, false).map((p) => [p.kind, p.count]),
      [["done", 2], ["merged", 1], ["rest", 2]],
    );
    assert.deepEqual(stepBarParts(steps, true).map((p) => [p.kind, p.count]), [["done", 3], ["rest", 2]]);
    assert.deepEqual(stepBarParts([step("r", "ready")], false).map((p) => p.kind), ["rest"]);
    assert.equal(stepPart(step("m", "merged", { no_deploy: true }), false), "done");
  });
  test("筛一段：做完那段最近完成的在前，其余那段照推进先后，跟条上的数对得上", () => {
    assert.deepEqual(partSteps(steps, "done").map((s) => s.step), ["l2", "l1"]);
    assert.deepEqual(partSteps(steps, "merged").map((s) => s.step), ["m"]);
    assert.deepEqual(partSteps(steps, "rest").map((s) => s.step), ["i", "r"]);
    for (const part of stepBarParts(steps, false)) assert.equal(partSteps(steps, part.kind).length, part.count);
  });
  test("点一段：筛它；再点同一段取消；点别的段换过去；只有一段时不筛", () => {
    const parts = stepBarParts(steps, false);
    assert.equal(pressPart(null, "done", parts), "done");
    assert.equal(pressPart("done", "done", parts), null);
    assert.equal(pressPart("done", "rest", parts), "rest");
    assert.equal(pressPart(null, "rest", stepBarParts([step("r", "ready")], false)), null);
  });
  test("自动退出：切到需求说明、只剩一段、筛的那段归零都回到看全部", () => {
    const parts = stepBarParts(steps, false);
    assert.equal(barFilter("merged", parts, "steps"), "merged");
    assert.equal(barFilter(null, parts, "steps"), null);
    assert.equal(barFilter("merged", parts, "doc"), null);
    const noMerged = stepBarParts([step("l", "live"), step("r", "ready")], false);
    assert.equal(barFilter("merged", noMerged, "steps"), null);
    assert.equal(barFilter("done", noMerged, "steps"), "done");
    assert.equal(barFilter("done", stepBarParts([step("l", "live")], false), "steps"), null);
  });
  test("一段念的那句：段名加步数，做完那段带最后完成那天；其余那段叫未合并（不部署的项目未完成）", () => {
    assert.equal(partText(ZH, { kind: "done", count: 6 }, false, "2026-12-02"), "已部署 6 步 · 最后 12-02");
    assert.equal(partText(ZH, { kind: "done", count: 3 }, true, null), "已完成 3 步");
    assert.equal(partText(ZH, { kind: "merged", count: 2 }, false, "2026-12-02"), "已合并 2 步");
    assert.equal(partText(ZH, { kind: "rest", count: 6 }, false), "未合并 6 步");
    assert.equal(partText(ZH, { kind: "rest", count: 6 }, true), "未完成 6 步");
    assert.equal(partText(EN, { kind: "rest", count: 1 }, false), "Not merged: 1 step");
    assert.equal(partText(EN, { kind: "done", count: 2 }, true, "2026-11-29"), "Completed: 2 steps · last Nov 29");
  });
  test("动作提示：没在筛「点击筛选」，点筛着的「再点取消筛选」，别的「点击切换筛选」；只有一段不写", () => {
    const parts = stepBarParts(steps, false);
    assert.equal(partHint(ZH, "done", null, parts), "点击筛选");
    assert.equal(partHint(ZH, "done", "done", parts), "再点取消筛选");
    assert.equal(partHint(ZH, "rest", "done", parts), "点击切换筛选");
    assert.equal(partHint(EN, "rest", "done", parts), "Click to switch the filter");
    assert.equal(partHint(ZH, "rest", null, stepBarParts([step("r", "ready")], false)), null);
  });
  test("吸顶那条的字和它唯一一个「显示全部 ×」", () => {
    assert.equal(filterLine(ZH, "done", 6, 14, false), "仅看已部署 6/14 步");
    assert.equal(filterLine(ZH, "rest", 6, 14, true), "仅看未完成 6/14 步");
    assert.equal(filterLine(EN, "merged", 2, 14, false), "Only Merged: 2/14 steps");
    assert.equal(ZH.t("sections.bar.clear"), "显示全部 ×");
    assert.equal(EN.t("sections.bar.clear"), "Show all ×");
  });
  test("筛出来的卡片底下那行「已隐藏其余 N 步 · 显示全部」的词条已删，退出筛选只剩吸顶那条", () => {
    for (const bar of [sectionsDict.en.bar, sectionsDict.zh.bar])
      for (const key of ["hidden_one", "hidden_other", "showAll"]) assert.ok(!(key in bar), key);
  });
  test("折叠栏写条数和最后日期", () => {
    assert.equal(foldSummary(ZH, "requirements", 4, "2026-11-29"), "4 条 · 最后 11-29");
    assert.equal(foldSummary(ZH, "steps", 6, ""), "6 步");
    assert.equal(foldSummary(EN, "requirements", 1, "2026-11-29"), "1 requirement · last Nov 29");
    assert.equal(foldSummary(EN, "steps", 6, null), "6 steps");
    assert.deepEqual([foldSummary(EN, "items", 3, null), foldSummary(ZH, "items", 3, null)], ["3 items", "3 条"]);
  });
});

const ref = (id: string, req: string | null) => ({ step: id, name: `步${id}`, req });
const group = (req: string | null, stage: RowStage, ids: string[]) => ({ req, title: req && `需求${req}`, stage, steps: ids.map((id) => ref(id, req)) });

describe("待部署清单：只读 pg 给的 deploy_list", () => {
  test("总数、部署段以外的步数和段、分组照原样取，零碎修补那组的 req 从 null 换成 FIXES（清单、弹框拿它当键和跳转目标）", () => {
    const deploy_list = {
      total: 4,
      outside: 2,
      outside_stages: ["develop" as const],
      groups: [group("b", "develop", ["b1"]), group("a", "deploy", ["a1", "a2"]), group(null, "develop", ["f1"])],
    };
    const list = deployListIn(full({ deploy_list }));
    assert.deepEqual([list.total, list.outside, list.outside_stages], [4, 2, ["develop"]]);
    assert.deepEqual(
      list.groups.map((g) => [g.req, g.title, g.stage, g.steps.map((s) => s.step)]),
      [
        ["b", "需求b", "develop", ["b1"]],
        ["a", "需求a", "deploy", ["a1", "a2"]],
        [FIXES, null, "develop", ["f1"]],
      ],
    );
  });
  test("项目详情里的需求、零碎修补有已合并的步也不另算；没有详情给空", () => {
    const merged = full({ requirements: [req("a", [step("a1", "merged")])], fixes: { count: 1, steps: [step("f1", "merged", { req: null })] } });
    assert.deepEqual(deployListIn(merged), { total: 0, outside: 0, outside_stages: [], groups: [] });
    assert.deepEqual(deployListIn(undefined), { total: 0, outside: 0, outside_stages: [], groups: [] });
  });
});

describe("点「等你部署」落到哪", () => {
  const two = deployListIn(full({ deploy_list: { total: 2, outside: 1, outside_stages: ["develop"], groups: [group("a", "deploy", ["a1"]), group(null, "develop", ["f1"])] } }));
  const one = deployListIn(full({ deploy_list: { total: 1, outside: 1, outside_stages: ["develop"], groups: [group(null, "develop", ["f1"])] } }));
  const empty = deployListIn(undefined);
  for (const [name, groups, phone, want] of [
    ["两步以上：桌面开待部署清单", two, false, { project: "p", req: DEPLOY }],
    ["两步以上：手机也开待部署清单", two, true, { project: "p", req: DEPLOY }],
    ["只有一步：桌面开清单连那一步", one, false, { project: "p", req: DEPLOY, step: "f1" }],
    ["只有一步：手机直接到那一步（挂在它自己的需求下）", one, true, { project: "p", req: FIXES, step: "f1" }],
    ["一步都没有：开清单（清单里写空着）", empty, true, { project: "p", req: DEPLOY }],
  ] as const)
    test(name, () => assert.deepEqual(deployLanding("p", groups, phone), want));
});

describe("配色：Paseo 7 套内置主题下的对比度（client/theme.ts derivePalette）", () => {
  /** 色偏：叠在 page 上后 RGB 三个分量的最大差。 */
  const chroma = (color: string, page: string) => {
    const rgb = parseColor(color, parseColor(page)!)!;
    return Math.max(...rgb) - Math.min(...rgb);
  };
  /** 不带色相：色偏不超过主题自己的中性色（面色、边线、字色；午夜这类主题的中性色本身偏冷）。 */
  const neutral = (color: string, c: ThemeColors) => {
    const own = [c.surface0, c.surface1, c.surface2, c.border, c.foreground, c.foregroundMuted].map((x) => chroma(x, c.surface0));
    return chroma(color, c.surface0) <= Math.max(16, ...own) + 2;
  };
  const textPairs = (p: Palette, c: ThemeColors): [string, string, string, string][] => [
    // [什么, 字, 底, 底透明时叠在哪]
    ["主题主色字 / 页面", p.accentText, c.surface0, c.surface0],
    ["主题主色字 / 卡片", p.accentText, c.surface1, c.surface0],
    ["主题主色字 / 主色淡底", p.accentText, p.accentTint, c.surface1],
    ["主题主色字 / 悬停淡底", p.accentText, p.accentTintHover, c.surface1],
    ...([[c.surface0, c.surface0], [c.surface1, c.surface0], [c.surface2, c.surface0], [p.infoTint, c.surface0], [p.infoTint, c.surface1], [p.infoTint, c.surface2],
      [p.infoTintHover, c.surface1]] as const).map(([bg, page], i): [string, string, string, string] => [`运行蓝字 / 第 ${i + 1} 种底`, p.infoText, bg, page]),
    ["成功字 / 成功淡底", p.successText, p.successTint, c.surface1],
    ["成功字 / 页面", p.successText, c.surface0, c.surface0],
    ["已合并字 / 已合并淡底", p.mergedText, p.mergedTint, c.surface1],
    ["已合并字 / 页面", p.mergedText, c.surface0, c.surface0],
    ["警告字 / 警告淡底", p.warningText, p.warningTint, c.surface1],
    ["警告字 / 页面", p.warningText, c.surface0, c.surface0],
    ["警告字 / 选中行上的警告淡底", p.warningText, p.warningTint, c.surface2],
    ["危险字 / 选中行上的危险淡底", p.dangerText, p.dangerTint, c.surface2],
    ["成功字 / 选中行上的成功淡底", p.successText, p.successTint, c.surface2],
    ["危险字 / 危险淡底", p.dangerText, p.dangerTint, c.surface1],
    ["受阻字 / 受阻底", p.blockedText, p.blockedTint, c.surface0],
    ["次要字 / 选中行", p.mutedStrong, c.surface2, c.surface0],
    ["困难字 / 难度签", p.hardText, p.hardTint, c.surface0],
    ...(["done", "merged", "rest"] as const).flatMap((kind): [string, string, string, string][] => {
      const tone = filterTone(p, kind);
      return [[`${kind} 提示条字`, tone.text, tone.tint, c.surface0], [`${kind} 描边`, tone.ring, c.surface0, c.surface0]];
    }),
  ];

  for (const [name, c] of Object.entries(PASEO_THEMES)) {
    const p = derivePalette(c);
    test(`${name}：淡底色签、正文、细线 ≥ 4.5`, () => {
      for (const [what, fg, bg, page] of textPairs(p, c)) {
        const ratio = contrast(fg, bg, page)!;
        assert.ok(ratio >= 4.5, `${what} ${ratio.toFixed(2)}`);
      }
    });
    test(`${name}：数字角标、危险二次确认的状态实底上字 ≥ 5，字色取主题的面色或主字色`, () => {
      for (const [bg, fg] of [[p.warning, p.warningOnSolid], [p.danger, p.dangerOnSolid]] as const) {
        assert.ok(fg === c.surface0 || fg === c.foreground, fg);
        const ratio = contrast(fg, bg)!;
        assert.ok(ratio >= 5, `${bg} 上 ${fg} ${ratio.toFixed(2)}`);
      }
    });
    test(`${name}：受阻、困难的轮廓对页面 ≥ 2，受阻和困难不带色相`, () => {
      for (const line of [p.blockedLine, p.hardLine]) assert.ok(contrast(line, c.surface0)! >= 2, line);
      for (const color of [p.blockedText, p.blockedTint, p.blockedLine, p.levelHard, p.hardText, p.hardTint, p.hardLine]) {
        assert.ok(neutral(color, c), `${color} 不是中性灰`);
      }
    });
    test(`${name}：三段进度条已部署、已合并、未完成三档分得开`, () => {
      const pairs = [[p.success, p.mergedBar], [p.mergedBar, p.gray], [p.success, p.gray]] as const;
      for (const [a, b] of pairs) assert.ok(contrast(a, b)! >= 2, `${a} / ${b} ${contrast(a, b)!.toFixed(2)}`);
      assert.equal(p.success, c.statusSuccess);
    });
    test(`${name}：时间轴空段柔化灰不带色相、对页面落在 2～4 且比灰点淡，灰点原样用次要字色；已合并筛选竖条用已合并字色`, () => {
      const ratio = contrast(p.stageMuted, c.surface0)!;
      assert.ok(neutral(p.stageMuted, c) && ratio >= 2 && ratio <= 4 && ratio < contrast(p.dotMuted, c.surface0)!, `${p.stageMuted} ${ratio.toFixed(2)}`);
      assert.equal(p.dotMuted, c.foregroundMuted);
      assert.equal(filterTone(p, "merged").accent, p.mergedText);
    });
    test(`${name}：主操作按钮原样用 Paseo 的主题主色配主题前景色，勾选框同样`, () => {
      const styles = makeStyles({ colors: c } as never, false);
      assert.equal(styles.buttonPrimary.backgroundColor, c.accent);
      assert.equal(styles.buttonPrimaryText.color, c.accentForeground);
      assert.equal(styles.checkOn.backgroundColor, c.accent);
      assert.equal(styles.badge.backgroundColor, c.statusWarning);
      assert.equal(styles.buttonDangerArmed.backgroundColor, c.statusDanger);
    });
    test(`${name}：待消化卡「已办完」「已答复」标题用成功字、跟警告字色相拉开；能点的主色字带下划线`, () => {
      const s = makeStyles({ colors: c } as never, false);
      const hue = (color: string) => { const [r, g, b] = parseColor(color)!; return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI; };
      const gap = Math.abs(hue(s.resolvedTitle.color) - hue(p.warningText)) % 360;
      assert.ok(s.resolvedTitle.color === p.successText && Math.min(gap, 360 - gap) >= 60, `${s.resolvedTitle.color} / ${p.warningText}`);
      assert.deepEqual([s.link, s.crumbBarLink, s.linkLine].map((x) => x.textDecorationLine), ["underline", "underline", "underline"]);
    });
    test(`${name}：运行蓝没给色位时照明暗镜像 Paseo 侧栏的蓝（给了 statusDotRunning、statusInfo 先用它们），栏头规划中用它、选中竖条照旧主色`, () => {
      const s = makeStyles({ colors: c } as never, false);
      assert.deepEqual([p.info, s.planDot.backgroundColor, s.planBusyText.color, s.planBusy.backgroundColor, s.tlOnBar.backgroundColor, derivePalette({ ...c, statusInfo: "#1d4ed8", statusDotRunning: "#2563eb" }).info, derivePalette({ ...c, statusInfo: "#1d4ed8" }).info], [isDark(c.surface0) ? PASEO_RUNNING.dark : PASEO_RUNNING.light, p.info, p.infoText, p.infoTint, c.accent, "#2563eb", "#1d4ed8"]);
    });
  }
  test("浅一档成功色只给进度条（取色在 progress-bars.ts，条和悬停图例都经它）：别的地方不读 mergedBar，组头青点读已合并字色", () => {
    const dir = new URL("../client/", import.meta.url);
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const users = files.filter((f) => readFileSync(new URL(f, dir), "utf8").includes("mergedBar"));
    assert.deepEqual(users.sort(), ["progress-bars.ts", "theme.ts"]);
    assert.match(readFileSync(new URL("parts.tsx", dir), "utf8"), /teal: p\.mergedText \}\[dot\]/);
  });
  test("认 rgba 叠在底上", () => {
    assert.equal(contrast("#000000", "rgba(255, 255, 255, 1)", "#000000")!.toFixed(0), "21");
    assert.equal(contrast("#000000", "nope"), null);
  });
});

describe("侧栏所属需求：按步反查计划里的归属", () => {
  const data = {
    project_details: [
      {
        id: "p",
        requirements: [req("a", [step("a1", "in-progress", { req: "a" })]), req("b", [step("b1", "ready", { req: "b" })])],
        fixes: { count: 1, steps: [step("f1", "live", { req: null })] },
        candidates: { count: 1, steps: [step("i1", "candidate", { req: null })] },
      },
      { id: "q", requirements: [req("a", [step("x", "ready", { req: "a" })])], fixes: { count: 0, steps: [] }, candidates: { count: 0, steps: [] } },
    ],
  };
  const mine = (over: { req?: string | null; step?: string | null; project?: string }) => ({ project: "p", req: null, step: null, ...over });
  const cases: [string, Parameters<typeof mine>[0], string | null][] = [
    ["漏打 pg.req：步挂在哪条需求就写哪条", { step: "a1" }, "a"],
    ["标签上的需求过时：步改挂了另一条需求，照计划", { step: "b1", req: "a" }, "b"],
    ["标签上的需求过时：步移进零碎修补，照计划", { step: "f1", req: "a" }, FIXES],
    ["步在零碎修补", { step: "f1" }, FIXES],
    ["步在候选", { step: "i1" }, CANDIDATE_STEPS],
    ["只在本项目里找：别的项目同名的步不算", { step: "x" }, FIXES],
    ["只在本项目里找：在那个项目里就照它", { step: "x", project: "q" }, "a"],
    ["当前数据里查不到这步：照标签上的需求", { step: "gone", req: "b" }, "b"],
    ["当前数据里查不到这步：标签上没有需求算零碎修补", { step: "gone" }, FIXES],
    ["当前数据里查不到这个项目：算零碎修补", { step: "a1", project: "none" }, FIXES],
    ["只有需求没有步（澄清、细化整条需求的会话）：照标签", { req: "a" }, "a"],
    ["需求、步都没有（部署、配置）：不画", {}, null],
    ["需求、步是空字串：不画", { req: "", step: "" }, null],
  ];
  for (const [name, over, want] of cases) test(name, () => assert.equal(needBadgeReq(data, mine(over)), want));
  test("stepHome 查不到给 null", () => {
    assert.equal(stepHome(data, "p", "a1"), "a");
    assert.equal(stepHome(data, "p", "gone"), null);
  });
});

// ---------- 分栏：默认选哪个、重选项目回三栏 ----------

describe("分栏：默认选哪个项目、哪条需求", () => {
  const rows = [
    row("done", "deliver"),
    row("todo", "develop"),
    row("going", "develop"),
    row("ask", "promote", { status_code: "waiting" }),
    row("other", "promote", { project: "q" }),
    row("", "deploy", { kind: "deploy", req: undefined }),
  ];
  const data = {
    rows,
    project_details: [full({ requirements: ["done", "todo", "going", "ask"].map((id) => req(id, [])) })],
  };

  test("需求行按时间轴段从上到下排（立项、开发、部署、落地），段内照 pg 给的先后；按项目算的部署行、别的项目的不算", () => {
    assert.deepEqual(listedRows(rows, "p").map((r) => r.req), ["ask", "todo", "going", "done"]);
  });

  test("没存过的项目选第 1 条；存的还在就回到它，存的没了回落到第 1 条", () => {
    assert.equal(pickReq(data, "p"), "ask");
    assert.equal(pickReq(data, "p", "todo"), "todo");
    assert.equal(pickReq(data, "p", "gone"), "ask");
  });

  test("零碎修补那行也算一条；一条需求都没有的空项目给 undefined（落成两栏），存的零碎修补、候选、待跟进、待消化、待部署清单没东西了也回落", () => {
    const fixOnly = { rows: [row("", "develop", { kind: "fix", req: undefined })], project_details: [full()] };
    assert.equal(pickReq(fixOnly, "p"), FIXES);
    const empty = { rows: [], project_details: [full()] };
    for (const gone of [undefined, CANDIDATE_STEPS, NONURGENT, RESOLVED, DEPLOY]) assert.equal(pickReq(empty, "p", gone), undefined);
    const quiet = {
      rows: [],
      project_details: [
        full({
          candidates: { count: 1, steps: [] },
          nonurgent: { count: 1, items: [] },
          resolved: { count: 1, items: [] },
          deploy_list: { total: 1, outside: 0, outside_stages: [], groups: [group("r", "deploy", ["m"])] },
        }),
      ],
    };
    assert.equal(pickReq(quiet, "p", CANDIDATE_STEPS), CANDIDATE_STEPS);
    assert.equal(pickReq(quiet, "p", NONURGENT), NONURGENT);
    assert.equal(pickReq(quiet, "p", RESOLVED), RESOLVED);
    assert.equal(pickReq(quiet, "p", DEPLOY), DEPLOY);
  });

  test("项目：存的还在用它，不然排在最前的，没有项目给 undefined", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "z" }];
    assert.equal(pickProject(list), "a");
    assert.equal(pickProject(list, "z"), "z");
    assert.equal(pickProject(list, "gone"), "a");
    assert.equal(pickProject([]), undefined);
  });

  test("重选项目（含再点当前项目）收起步骤详情回三栏，回到这个项目上次看的需求", () => {
    assert.deepEqual(landSelection({ project: "p" }, data, { p: "todo" }), { project: "p", req: "todo" });
    assert.deepEqual(landSelection({ project: "p" }, data, {}), { project: "p", req: "ask" });
    // 带着需求、步骤的照原样
    assert.deepEqual(landSelection({ project: "p", req: "going", step: "s" }, data, {}), { project: "p", req: "going", step: "s" });
  });

  test("打开页面：没点过回到存着的项目和需求；点过的项目没了也回落；一个项目都没有给 {}", () => {
    const split = [{ id: "p" }];
    const remembered = { project: "p", reqs: { p: "going" } };
    assert.deepEqual(desktopSelection({}, data, split, remembered), { project: "p", req: "going" });
    assert.deepEqual(desktopSelection({ project: "gone", req: "x" }, data, split, remembered), { project: "p", req: "going" });
    assert.deepEqual(desktopSelection({ project: "p" }, data, split, { project: null, reqs: {} }), { project: "p", req: "ask" });
    assert.deepEqual(desktopSelection({}, data, [], remembered), {});
    // 刚接入、看板还没带出来的项目：照点的画（项目栏先写「正在取」），别跳回存着的
    assert.deepEqual(desktopSelection({ project: "new" }, data, split, remembered, "new"), { project: "new" });
  });
});

describe("图标条名片", () => {
  test("图标条名片上的一句状态", () => {
    const open = { total: 4, done: 2, open_requirements: 1 };
    assert.equal(projectSummary(ZH, project({ waiting_count: 2, running_count: 1 })), "待你处理 2 件 · 进行中 1 步");
    assert.equal(projectSummary(ZH, project({ deploying: true })), "部署中");
    assert.equal(projectSummary(ZH, project({})), "需求都已完成");
    assert.equal(projectSummary(ZH, project({ progress: open })), "没有步骤进行中");
    assert.equal(projectSummary(ZH, project({ zero_commit: true, requirements_count: 0 })), "待建初始提交");
    assert.equal(projectSummary(ZH, project({ error: "x" })), "读不到");
    assert.equal(projectSummary(EN, project({ waiting_count: 1, running_count: 2 })), "1 item needs you · 2 steps in progress");
  });

  test("项目行名字下面只写最要紧的一句，安静的不写", () => {
    const cases: [Partial<OverviewProject>, number, ReturnType<typeof projectRowStatus>][] = [
      [{ error: "x", running_count: 1 }, 2, "unreadable"],
      [{ running_count: 1, deploying: true }, 2, "running"],
      [{ deploying: true, zero_commit: true }, 0, "deploying"],
      [{ zero_commit: true }, 1, "zeroCommit"],
      [{}, 1, "toDeploy"],
      [{ waiting_count: 3 }, 0, null],
    ];
    for (const [fields, toDeploy, want] of cases) assert.equal(projectRowStatus(project(fields), toDeploy), want, JSON.stringify(fields));
  });
});

// ---------- 桌面最右栏：默认选首个步骤、点「×」收起、记住、脱离上下文 ----------

describe("最右栏默认选哪一步：跟需求栏列着的同一个先后", () => {
  const cand = (name: string) => ({ ...step(name, "candidate", { req: null }), triage: null });
  const merged = (name: string) => step(name, "merged");
  const group = (r: string | null, names: string[]) => ({ req: r, title: r, stage: "deploy" as const, steps: names.map(merged) });
  const p = full({
    requirements: [
      req("a", [step("a1", "ready"), step("a2", "in-progress", { running: true }), step("a3", "ready")]),
      req("done", [step("d1", "live", { completed_on: "2026-12-01" }), step("d2", "live", { completed_on: "2026-12-05" })]),
      req("empty", []),
    ],
    fixes: { count: 1, steps: [step("f1", "ready", { req: null })] },
    candidate_triage: { needs_triage: [cand("t1"), cand("t2")], needs_decision: [cand("c1")] },
    deploy_list: { total: 3, outside: 0, outside_stages: [], groups: [group("a", ["m1", "m2"]), group(null, ["m3"])] },
  });
  const waiting = [{ project: "p", req: "a", step: "a3", action: null, blocking_steps: [] }] as unknown as Waiting[];
  const data = { overview: { waiting }, project_details: [p] };

  test("普通需求等你处理、在跑的在前，全做完取最近完成的；零碎修补、候选先待决策、待部署清单首组首步；没步的视图给 null", () => {
    const cases: [string, string, string[]][] = [
      ["需求（等你处理的 a3 置顶、在跑的 a2 其次）", "a", ["a3", "a2", "a1"]],
      ["已全部完成的需求：最近完成的在前", "done", ["d2", "d1"]],
      ["零碎修补", FIXES, ["f1"]],
      ["候选：待决策再待分流", CANDIDATE_STEPS, ["c1", "t1", "t2"]],
      ["待部署清单：照分组先后", DEPLOY, ["m1", "m2", "m3"]],
      ["没拆步的需求", "empty", []],
      ["待跟进", NONURGENT, []],
      ["待消化", RESOLVED, []],
      ["计划里没有的需求", "gone", []],
    ];
    for (const [name, r, want] of cases) {
      assert.deepEqual(viewSteps(data, "p", r), want, name);
      assert.equal(firstStepForReq(data, "p", r), want[0] ?? null, name);
    }
    assert.deepEqual(viewSteps(data, "nope", "a"), [], "项目没了");
  });

  test("候选点了修补、删除（hidden）就不算列着：首个步骤顺延到剩下的", () => {
    const hidden = new Set(["p/c1"]);
    assert.equal(firstStepForReq(data, "p", CANDIDATE_STEPS, hidden), "t1");
    assert.equal(stepInView(data, "p", CANDIDATE_STEPS, "c1", hidden), false);
    assert.equal(stepInView(data, "p", CANDIDATE_STEPS, "c1"), true);
    assert.equal(stepInView(data, "p", DEPLOY, "m3"), true);
    assert.equal(stepInView(data, "p", DEPLOY, "a1"), false, "没合并的不在待部署清单");
    assert.equal(stepInView(data, "p", "a", "f1"), false, "别处的步不算这条需求的");
  });

  test("只带步没带需求的补上归属，查不到、带了需求的照原样", () => {
    assert.deepEqual(withHome(data, { project: "p", step: "f1" }), { project: "p", req: FIXES, step: "f1" });
    assert.deepEqual(withHome(data, { project: "p", req: DEPLOY, step: "m1" }), { project: "p", req: DEPLOY, step: "m1" });
    assert.deepEqual(withHome(data, { project: "p", step: "gone" }), { project: "p", step: "gone" });
  });

  const nav = (over: Partial<DesktopNav> = {}): DesktopNav => ({ left: {}, pane: null, closed: false, scroll: 0, ...over });
  const at = (s: string, project = "p") => ({ project, step: s });

  test("此刻开哪一步：点到的还列着就留着，不然顺延首个步骤；「需求」视图收起了不开；依赖图只开点到的那步", () => {
    const cases: [string, DesktopNav, { project?: string; req?: string }, boolean, ReturnType<typeof at> | null][] = [
      ["切需求、切项目（没点到步）：首个步骤", nav(), { project: "p", req: "a" }, false, at("a3")],
      ["点到的还列着：留着", nav({ pane: at("a1") }), { project: "p", req: "a" }, false, at("a1")],
      ["点到的没了、换了视图：顺延首个步骤", nav({ pane: at("a1") }), { project: "p", req: FIXES }, false, at("f1")],
      ["旧版钉住的跨项目那步：回落首个步骤", nav({ pane: at("x1", "q") }), { project: "p", req: "a" }, false, at("a3")],
      ["没步的视图：不开（不记成收起）", nav(), { project: "p", req: NONURGENT }, false, null],
      ["收起了：不开", nav({ closed: true }), { project: "p", req: "a" }, false, null],
      ["依赖图：不自动选", nav(), { project: "p", req: "a" }, true, null],
      ["依赖图：开点到的这个项目的步", nav({ pane: at("f1") }), { project: "p", req: "a" }, true, at("f1")],
      ["依赖图：计划里没了的不开", nav({ pane: at("gone") }), { project: "p", req: "a" }, true, null],
    ];
    for (const [name, now, left, graphOn, want] of cases) assert.deepEqual(resolvePane(now, data, left, { graphOn }), want, name);
    const hidden = new Set(["p/c1"]);
    const onC1 = nav({ pane: at("c1") });
    assert.deepEqual(resolvePane(onC1, data, { project: "p", req: CANDIDATE_STEPS }, { graphOn: false, hidden }), at("t1"), "候选点了修补删除顺延");
  });

  const go = (now: DesktopNav, to: NavTarget) => desktopNav(now, { kind: "go", to });

  test("点到某一步：开这一步、复位收起、scroll 加一；不带步的只换左边、清掉点到的步，收没收起照旧、不滚", () => {
    const shut = nav({ left: { project: "p", req: "a" }, closed: true, scroll: 2 });
    assert.deepEqual(go(shut, { project: "q", req: "x", step: "x1" }), { left: { project: "q", req: "x" }, pane: at("x1", "q"), closed: false, scroll: 3 });
    for (const to of [{ project: "q" }, { project: "p" }, { project: "p", req: "b" }, { project: "q", req: "x" }]) {
      assert.deepEqual(go({ ...shut, pane: at("a1") }, to), { left: to, pane: null, closed: true, scroll: 2 }, JSON.stringify(to));
      assert.deepEqual(go(nav({ pane: at("a1") }), to), nav({ left: to }), JSON.stringify(to));
    }
  });

  test("点「×」：「需求」视图里记成收起，依赖图里只关这一下", () => {
    const open = nav({ left: { project: "p", req: "a" }, pane: at("a1"), scroll: 1 });
    assert.deepEqual(desktopNav(open, { kind: "close" }), { ...open, pane: null, closed: true });
    assert.deepEqual(desktopNav(open, { kind: "close", graph: true }), { ...open, pane: null, closed: false });
  });
});

describe("最右栏记在本机：重开恢复", () => {
  test("重开：没收起的恢复上回那步（还列着才用，照 resolvePane），收起的照旧收着、不滚；带外部目标的在上面按点过去办", () => {
    const step1 = { project: "q", step: "x1" };
    assert.deepEqual(restoreNav({ step: step1, stepClosed: false }, {}), { left: {}, pane: step1, closed: false, scroll: 0 });
    assert.deepEqual(restoreNav({ step: step1, stepClosed: true }, {}), { left: {}, pane: null, closed: true, scroll: 0 });
    assert.deepEqual(restoreNav({ step: step1, stepClosed: true }, { project: "p", req: "a" }), { left: { project: "p", req: "a" }, pane: null, closed: true, scroll: 0 });
    assert.deepEqual(restoreNav({ step: step1, stepClosed: true }, { project: "p", req: "a", step: "a1" }), {
      left: { project: "p", req: "a" },
      pane: { project: "p", step: "a1" },
      closed: false,
      scroll: 1,
    });
  });

  test("外部入口只办一回：办过的（这次运行记着的、本机存着的）不再办，带不带 at 都算；没带目标的不是入口", () => {
    const to = { project: "p", req: "a", step: "a1" };
    const cases: [string, NavTarget, string | undefined, string[], string[], NavTarget][] = [
      ["新的 at", to, "200", [], ["at:100"], to],
      ["刷新页面落回办过的 at（本机存着）", to, "100", [], ["at:100"], {}],
      ["刚办过、本机还没存上（内存记着）", to, "100", ["at:100"], [], {}],
      ["不带 at 的头一回（冷启动顶栏按钮、窄屏拉宽）", to, undefined, [], [], to],
      ["不带 at 的办过了", to, undefined, ["to:p/a/a1"], [], {}],
      ["不带 at、指到别处", { project: "p" }, undefined, ["to:p/a/a1"], [], { project: "p" }],
      ["没带目标", {}, "300", [], [], {}],
    ];
    for (const [name, target, at, taken, saved, want] of cases) {
      const ledger = createEntryLedger();
      for (const key of taken) ledger.take(key);
      assert.deepEqual(freshTarget(target, at, (key) => ledger.done(key, saved)), want, name);
    }
    assert.equal(entryKey({}, "1"), null);
    assert.deepEqual(noteEntry(["at:1", "at:2"], "at:2"), ["at:2", "at:1"], "最近的在前、不重复");
    assert.equal(noteEntry(Array.from({ length: ENTRY_KEEP }, (_, i) => `at:${i}`), "at:new").length, ENTRY_KEEP);
  });

  test("宿主路由栈里藏着几份看板页、各带各的入口：每份办完以后谁重画都不再办（12-08 点步骤自动收起、切项目被拉回）", () => {
    // 先从侧栏「项目」进来（A），再点侧栏徽标（B 压在上面，A 藏着照样重画）；每存一次设置两份都重画
    const pages = [
      { at: "1", target: { project: "p" } },
      { at: "2", target: { project: "q", req: ":fixes", step: "d" } },
    ];
    for (const [name, lost] of [["存得上", false], ["存的那一下丢了", true]] as const) {
      const ledger = createEntryLedger();
      let saved: string[] = [];
      const landed: string[] = [];
      const render = (page: (typeof pages)[number]) => {
        const target = freshTarget(page.target, page.at, (key) => ledger.done(key, saved));
        const key = entryKey(page.target, page.at);
        if (!key || !Object.keys(target).length) return;
        ledger.take(key);
        landed.push(page.at);
        if (!lost) saved = noteEntry(saved, key);
      };
      render(pages[0]);
      render(pages[1]);
      for (let round = 0; round < 3; round += 1) pages.forEach(render);
      assert.deepEqual(landed, ["1", "2"], name);
    }
    // 刷新页面：这次运行的内存清了，本机存着的两个都认得
    const saved = pages.map((page) => entryKey(page.target, page.at)!);
    for (const page of pages) assert.deepEqual(freshTarget(page.target, page.at, (key) => createEntryLedger().done(key, saved)), {});
  });

  test("会话多了少了重取到的看板换进缓存：没取到数据的不盖掉手上的（整页不换成「取不到」、入口不跟着重办），只换上出错原因", () => {
    type Got = { data: { ok: number } | null; at: number | null; error: string | null };
    const shown: Got = { data: { ok: 1 }, at: 1, error: null };
    const failed: Got = { data: null, at: null, error: "pg-timeout" };
    const cases: [string, Got | undefined, Got, Got][] = [
      ["取到了：换上新的", shown, { data: { ok: 2 }, at: 2, error: null }, { data: { ok: 2 }, at: 2, error: null }],
      ["没取到、手上有：留着、换上原因", shown, failed, { data: { ok: 1 }, at: 1, error: "pg-timeout" }],
      ["没取到、手上也没有：照实换", undefined, failed, failed],
    ];
    for (const [name, cached, got, want] of cases) assert.deepEqual(keepBoard(cached, got), want, name);
  });

  test("旧存盘没有最右栏那两项、进行中菜单的收起：读出来是关着、没收起、全展开；旧的钉住丢掉；存坏了也回落", () => {
    const old = BOARD_LAYOUT.schema.parse({ railOpen: false, project: "p", reqs: { p: "a" }, hinted: [] });
    assert.deepEqual(old, { railMode: "rail", project: "p", reqs: { p: "a" }, hinted: [], step: null, stepClosed: false, order: [], entries: [], collapsedRunGroups: [] });
    const broken = BOARD_LAYOUT.schema.parse({ ...old, step: { project: 1 }, stepClosed: "yes", collapsedRunGroups: "develop/p" });
    assert.equal(broken.step, null);
    assert.equal(broken.stepClosed, false);
    // 侧栏进行中菜单收起的分组：旧存盘没有、存坏了都是全展开
    assert.deepEqual(broken.collapsedRunGroups, []);
    assert.deepEqual(BOARD_LAYOUT.schema.parse({ ...old, collapsedRunGroups: ["develop/p"] }).collapsedRunGroups, ["develop/p"]);
    assert.deepEqual(BOARD_LAYOUT.schema.parse({}), DEFAULT_LAYOUT);
    const pinned = BOARD_LAYOUT.schema.parse({ ...old, step: { project: "q", step: "x1" }, pinned: true });
    assert.deepEqual([pinned.step, pinned.stepClosed, "pinned" in pinned], [{ project: "q", step: "x1" }, false, false]);
    assert.equal(BOARD_LAYOUT.schema.parse({ ...old, stepClosed: true }).stepClosed, true);
  });

  test("项目栏三种摆法：存的照读；旧存盘只有 railOpen 的，收起映射成左侧小图标条，别的回落左侧列表", () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["左侧列表", { railMode: "open" }, "open"],
      ["左侧小图标条", { railMode: "rail" }, "rail"],
      ["顶栏小图标条", { railMode: "top" }, "top"],
      ["旧存盘收起", { railOpen: false }, "rail"],
      ["旧存盘展开", { railOpen: true }, "open"],
      ["新旧都有，新的算数", { railMode: "top", railOpen: false }, "top"],
      ["认不得的", { railMode: "side" }, "open"],
      ["什么都没存", {}, "open"],
    ];
    for (const [name, saved, want] of cases) {
      const read = BOARD_LAYOUT.schema.parse(saved);
      assert.equal(read.railMode, want, name);
      assert.equal("railOpen" in read, false, name);
    }
  });
});

describe("最右栏脱离左边时的面包屑", () => {
  const data = {
    projects: [
      { id: "p", name: "Shop" },
      { id: "q", name: "A very long English project name for wrapping" },
    ],
    project_details: [
      {
        id: "p",
        requirements: [req("a", [step("a1", "merged")]), req("b", [step("b1", "ready")])],
        fixes: { count: 1, steps: [step("f1", "ready", { req: null })] },
        candidates: { count: 1, steps: [step("i1", "candidate", { req: null })] },
      },
      { id: "q", requirements: [req("x", [step("a1", "ready")])], fixes: { count: 0, steps: [] }, candidates: { count: 0, steps: [] } },
    ],
  };
  const pane = (project: string, s: string) => ({ project, step: s });

  test("正好归左边这个项目这条需求、计划里查不到这一步：不画", () => {
    assert.equal(stepCrumb(ZH, data, { project: "p", req: "a" }, pane("p", "a1")), null);
    assert.equal(stepCrumb(ZH, data, { project: "p", req: FIXES }, pane("p", "f1")), null);
    assert.equal(stepCrumb(ZH, data, { project: "p", req: "a" }, null), null);
    assert.equal(stepCrumb(ZH, data, { project: "q", req: "x" }, pane("p", "gone")), null);
  });

  test("跨项目：写那一步自己的项目和需求", () => {
    assert.deepEqual(stepCrumb(EN, data, { project: "p", req: "a" }, pane("q", "a1")), {
      project: "q",
      projectName: "A very long English project name for wrapping",
      homeReq: "x",
      homeTitle: "需求x",
    });
  });

  test("同项目别的需求、待部署清单：都画", () => {
    assert.equal(stepCrumb(ZH, data, { project: "p", req: "b" }, pane("p", "a1"))?.homeReq, "a");
    assert.equal(stepCrumb(ZH, data, { project: "p", req: DEPLOY }, pane("p", "a1"))?.homeTitle, "需求a");
  });

  test("零碎修补、候选照写其名", () => {
    assert.deepEqual(
      [stepCrumb(ZH, data, { project: "p", req: "a" }, pane("p", "f1"))?.homeTitle, stepCrumb(EN, data, { project: "p", req: "a" }, pane("p", "i1"))?.homeTitle],
      [ZH.t("common.noun.fixes"), EN.t("common.noun.candidates")],
    );
    assert.equal(stepCrumb(ZH, data, { project: "p", req: "a" }, pane("p", "i1"))?.homeReq, CANDIDATE_STEPS);
  });

  test("步骤行亮不亮：同项目且同一步，别的项目同名的步不亮", () => {
    // 左边看着 p，最右栏开的是 q 的 a1
    const selection = { step: "a1", stepProject: "q" };
    assert.equal(paneHolds(selection, "q", "a1"), true);
    assert.equal(paneHolds(selection, "p", "a1"), false);
    assert.equal(paneHolds({ step: "a1" }, "p", "a1"), false);
  });
});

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
