// 插件只有一套卡片（client/card.tsx，底座在 client/style.ts 的 cardShell）：样式表里不再长出第二套浅底、细边、圆角，
// 各分栏、弹窗的 .tsx 里也不手写。设置页用 Paseo 的 SettingsCard，不归这里。分隔线卡片每项按自己的 key 套。这几样只读源码断言。
// 末尾是侧栏进行中悬浮菜单（浮层）的开合计时、行尾三态配色、窄时只留图标、分组收起和跳会话，全插件转圈的共享时钟。跑法：npm test。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { POPOVER_H } from "../client/question-store.ts";
import { activeHoverStage, activeStages, CLOSE_MS, createJumper, createRunsDrawer, createRunsHover, RELAY_GIVE_UP_MS, type RelayParams, rowNeeds, runGroupKey, showRunCounts, shownStage, stageHoverTone, tallyLook, toggleRunGroup } from "../client/runs-store.ts";
import { createSpinClock } from "../client/spin.ts";
import { attachSharedSpin, hasSelection, type MotionQuery, SPIN_PERIOD_MS, SPIN_STEPS } from "../client/web.ts";

const dir = new URL("../client/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8");

/** 只含平的一层 { … } 的对象字面量（样式对象几乎都是这样）。 */
function flatObjects(src: string): string[] {
  return src.match(/\{[^{}]*\}/g) ?? [];
}

/** 一个样式对象同时有浅一档的底、边宽、卡片那么大的圆角（按钮是 6 及以下，全圆角 999 是胶囊）：就是一张手写的卡片。 */
function looksLikeCard(obj: string): boolean {
  const radius = /\bborderRadius:\s*(\d+)/.exec(obj);
  return (
    /backgroundColor:\s*(c\.surface1|theme\.colors\.surface1|[\w.]*colors\.surface1|styles\.inspectorBg)\b/.test(obj) &&
    /\bborderWidth:/.test(obj) &&
    radius !== null &&
    Number(radius[1]) >= 8 &&
    Number(radius[1]) < 999
  );
}

describe("卡片底座只有一份", () => {
  const style = read("style.ts");
  const body = style.slice(style.indexOf("export function makeStyles("));

  test("样式表里带浅底、边、圆角的只有 cardShell", () => {
    const cards = flatObjects(body).filter(looksLikeCard);
    assert.equal(cards.length, 1, cards.join("\n---\n"));
    assert.match(body, /const cardShell = \{\s*backgroundColor: c\.surface1,/);
  });

  test("卡片和悬浮气泡都从 cardShell 展开", () => {
    assert.match(body, /card: \{ \.\.\.cardShell, overflow: "hidden" as const \}/);
    assert.match(body, /float: \{\s*\.\.\.cardShell,/);
  });
});

describe("各分栏、弹窗不手写卡片", () => {
  const files = readdirSync(dir).filter((name) => name.endsWith(".tsx") && name !== "card.tsx");

  test("没有自己拼浅底、边、圆角的样式对象", () => {
    const found = files.flatMap((name) =>
      flatObjects(read(name))
        .filter(looksLikeCard)
        .map((obj) => `${name}: ${obj.replace(/\s+/g, " ")}`),
    );
    assert.deepEqual(found, []);
  });

  test("卡片的变体只在 card.tsx 里挑", () => {
    const variant = /styles\.(card|cardQuiet|cardWarn|cardMerged|cardPadded)\b(?!Head)/;
    assert.deepEqual(
      files.filter((name) => variant.test(read(name))),
      [],
    );
  });

  test("看板四栏和弹窗的卡片都用 Card 或 cardStyle", () => {
    const uses: Record<string, RegExp> = {
      "parts.tsx": /<Card styles=\{styles\} padded tone=\{tone \?\? \(teal \? "merged" : "warn"\)\}>[\s\S]*<Card styles=\{styles\} divided quiet=\{quiet\}>[\s\S]*cardStyle\(styles\),\s*styles\.foldBar/,
      "inbox.tsx": /<Card styles=\{styles\} padded>/,
      "step.tsx": /<Card styles=\{styles\} divided>/,
      "dispatch.tsx": /<Card styles=\{styles\} divided accessible[\s\S]*<Card styles=\{styles\} padded[\s\S]*<Card styles=\{styles\} divided>/,
      "modelpicker.tsx": /<Card styles=\{styles\} style=\{\{ flex: 1, minHeight: 0 \}\}>/,
      "projectdata.tsx": /<Card styles=\{styles\} padded/,
      "project.tsx": /<Card\s+styles=\{styles\}/,
      "overview.tsx": /<Card styles=\{styles\} divided>/,
      "adopt.tsx": /<Card styles=\{styles\} divided>[\s\S]*<Card styles=\{styles\} padded>[\s\S]*cardStyle\(styles\)/,
      "requirement.tsx": /<Card styles=\{styles\} divided>/,
    };
    for (const [name, re] of Object.entries(uses)) assert.match(read(name), re, name);
  });
});

describe("分隔线卡片里的每项", () => {
  test("按子项自己的 key 套，不按位置：顶上插进刚记的想法、少一行时，正在原地改的那行不重挂、不被关掉", () => {
    const card = read("card.tsx");
    assert.match(card, /<Fragment key=\{isValidElement\(child\) && child\.key !== null \? child\.key : index\}>/);
    assert.doesNotMatch(card, /<Fragment key=\{index\}>/);
  });
});

// 桌面宽弹窗壳（client/dialog.tsx）：探路 12-07 在桌面应用里核过的几条，改了就会压住红绿灯、点不到、卡死。
describe("宽弹窗壳", () => {
  const dialog = read("dialog.tsx");

  test("RN 透明 Modal，Esc 走 onRequestClose；遮罩是能聚焦的 Pressable、点了关；顶上留白不小于 48", () => {
    assert.match(dialog, /<Modal visible transparent animationType="fade" onRequestClose=\{onClose\}>/);
    assert.match(dialog, /<Pressable\s+accessibilityRole="button"\s+accessibilityLabel=\{label\}\s+onPress=\{onClose\}/);
    assert.match(dialog, /paddingTop: DIALOG_TOP\b/);
    assert.ok(Number(/export const DIALOG_TOP = (\d+);/.exec(dialog)?.[1]) >= 48);
  });

  test("fitHeight 只限 maxHeight、不给是定高；提问卡单题 660、整轮 860 都跟着内容高，附件预览照旧定高", () => {
    assert.match(dialog, /fitHeight = false,/);
    assert.match(dialog, /\.\.\.\(fitHeight \? \{ maxHeight: height \} : \{ height \}\)/);
    assert.match(read("question-detail.tsx"), /<WideDialog theme=\{theme\} maxWidth=\{whole \? 860 : 660\} heightRatio=\{0\.85\} fitHeight /);
    assert.doesNotMatch(read("attachment-preview.tsx"), /fitHeight/);
  });

  test("桌面跟内容高时正文收进上限自己滚：单题正文、整轮面板不撑满（flex: 1 只给手机抽屉）", () => {
    // 手机的翻题栏夹在中间、钉在正文上面，底栏只有桌面画翻题
    assert.match(read("question-detail.tsx"), /<View style=\{compact \? \{ flex: 1 \} : \{ flexShrink: 1 \}\}>\s*\{compact && navGroup \? .*\{navGroup\}<\/View> : null\}\s*<ScrollView style=\{\{ flexShrink: 1 \}\}[\s\S]*\{compact \? null : navGroup\}/);
    assert.match(read("question-form.tsx"), /const fill = inDialog && compact;[\s\S]*<View style=\{fill \? \{ flex: 1 \} : inDialog \? \{ flexShrink: 1, alignSelf: "stretch" \}[\s\S]*style=\{fill \? \{ flex: 1 \} : \{ flexShrink: 1 \}\}/);
  });

  test("单题详情字号色阶：题名、选项名 15，说明 13.5 柔和次要色、理由 12.5 浅次要色，拆块画、不走 Paseo 的 Markdown；文字版正文照旧", () => {
    const form = read("question-form.tsx");
    const detail = read("question-detail.tsx");
    assert.match(form, /qTitle: \{ color: c\.foreground, fontSize: 15, lineHeight: 22, fontWeight: "600"/);
    assert.match(form, /optionLabel: \{ color: c\.foreground, fontSize: 15, lineHeight: 22, fontWeight: "500"/);
    assert.match(form, /fullDetail: \{ color: soft, fontSize: 13\.5, lineHeight: 21 \}/);
    assert.match(form, /reason: \{ color: c\.foregroundMuted, fontSize: 12\.5, lineHeight: 18 \}/);
    assert.match(detail, /<Text selectable style=\{\[s\.qTitle, \{ flex: 1 \}\]\}>/);
    assert.match(detail, /<DetailText s=\{s\} text=\{question\.detail\} tone="detail" \/>/);
    assert.match(detail, /<DetailText s=\{s\} text=\{option\.reason\} tone="reason" \/>/);
    assert.deepEqual([...detail.matchAll(/<BoardMarkdown>/g)].length, 1, "BoardMarkdown 只留给文字版的 fullBody");
    assert.match(detail, /const fullBody = \(text: string\) => <BoardMarkdown>\{text\}<\/BoardMarkdown>;/);
  });

  test("胶囊弹层内容里不画 Modal，开宽弹窗前先收起弹层", () => {
    const pill = read("question-pill.tsx");
    assert.doesNotMatch(pill, /WideDialog|<Modal\b/);
    assert.match(pill, /close\(\);\s*show\(\);/);
  });
});

// 颜色只从主题来（docs/adr/0024）：界面代码里不写颜色字面量，取 Paseo 的 theme.colors 或 client/theme.ts 派生的色板。
// 例外只有三个文件：client/theme.ts（阴影这类跟主题无关的固定值）、shared/icons.ts（项目首字头像 10 色）、shared/figures.ts（多条折线的数据色板）。
describe("颜色卫生：主题模块和两处例外之外不写颜色字面量", () => {
  const root = new URL("../", import.meta.url);
  const allowed = new Set(["client/theme.ts", "shared/icons.ts", "shared/figures.ts"]);
  const sources = (sub: string): string[] =>
    readdirSync(new URL(sub, root), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !name.split("/").includes("i18n"))
      .map((name) => `${sub}${name}`);
  /** 去掉块注释和行注释（网址里的 // 不算）。 */
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const literal = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(|["'](?:white|black)["']/;

  test("index.client.tsx、client/、shared/ 里只有例外文件带颜色字面量", () => {
    const files = ["index.client.tsx", ...sources("client/"), ...sources("shared/")].filter((name) => !allowed.has(name));
    assert.ok(files.length > 50, `只扫到 ${files.length} 个文件`);
    const found = files.flatMap((name) =>
      code(readFileSync(new URL(name, root), "utf8"))
        .split("\n")
        .flatMap((line, i) => (literal.test(line) ? [`${name}:${i + 1}: ${line.trim()}`] : [])),
    );
    assert.deepEqual(found, []);
  });
});

// 侧栏进行中菜单的开合、抽屉阶段、分组收起、跳会话（client/runs-store.ts），计时器换成手动放的。
describe("侧栏进行中菜单（client/runs-store.ts）", () => {
  const AT = { x: 0, y: 0, width: 200, height: 30 };
  test("悬停：进图标开、横滑换阶段，进菜单不收，图标和菜单都离开 CLOSE_MS 后才收；进出先后颠倒也一样", () => {
    let queued: [() => void, number][] = [];
    const later = (fn: () => void, ms: number) => {
      const item: [() => void, number] = [fn, ms];
      queued.push(item);
      return () => (queued = queued.filter((q) => q !== item));
    };
    const flush = () => {
      const run = queued;
      queued = [];
      for (const [fn, ms] of run) (assert.equal(ms, CLOSE_MS), fn());
    };
    const hover = createRunsHover(later);
    const steps: [string, () => void, string | null][] = [
      ["进图标就开", () => hover.enterIcon("develop", AT), "develop"],
      ["先进下一个再出上一个，到点不收", () => (hover.enterIcon("deploy", AT), hover.leaveIcon("develop"), flush()), "deploy"],
      ["先进菜单再出图标，到点不收", () => (hover.enterMenu(), hover.leaveIcon("deploy"), flush()), "deploy"],
      ["出菜单还没到点", () => hover.leaveMenu(), "deploy"],
      ["到点收起", flush, null],
      ["出了又回来，排的收起作废", () => (hover.enterIcon("promote", AT), hover.leaveIcon("promote"), hover.enterIcon("promote", AT), flush()), "promote"],
      ["点了行马上收", () => hover.close(), null],
    ];
    for (const [why, act, want] of steps) {
      act();
      assert.equal(hover.get().stage, want, why);
    }
    assert.equal(CLOSE_MS >= 150 && CLOSE_MS <= 180, true);
  });

  test("抽屉停在点的阶段，归零了换头一个还有的，全空是 null", () => {
    const counts = { promote: 0, develop: 2, deploy: 1, release: 0 };
    assert.deepEqual(activeStages(counts), ["develop", "deploy"]);
    assert.deepEqual([shownStage("deploy", counts), shownStage("promote", counts), shownStage(null, counts)], ["deploy", "develop", "develop"]);
    assert.equal(shownStage("develop", { promote: 0, develop: 0, deploy: 0, release: 0 }), null);
  });

  test("手机抽屉：点图标开在那个阶段，切标签只换阶段，关了记着阶段；每次变动都通知", () => {
    const drawer = createRunsDrawer();
    let heard = 0;
    const stop = drawer.subscribe(() => heard++);
    const steps: [string, () => void, { open: boolean; stage: string | null }][] = [
      ["初始关着", () => undefined, { open: false, stage: null }],
      ["点图标开", () => drawer.open("develop"), { open: true, stage: "develop" }],
      ["切标签", () => drawer.select("deploy"), { open: true, stage: "deploy" }],
      ["关", () => drawer.close(), { open: false, stage: "deploy" }],
      ["关着切（宽屏触屏弹层）不开", () => drawer.select("promote"), { open: false, stage: "promote" }],
    ];
    for (const [why, act, want] of steps) {
      act();
      assert.deepEqual(drawer.get(), want, why);
    }
    assert.equal(heard, 4);
    drawer.close();
    assert.equal(heard, 4, "没变不通知");
    stop();
    drawer.open("develop");
    assert.equal(heard, 4, "退订后不再通知");
  });

  test("手机走 SDK Modal 标准抽屉、正文自己滚；只有桌面悬浮菜单的 ScrollView 带 flexGrow: 0，宽屏触屏弹层限高", () => {
    const src = read("sidebar-runs.tsx");
    assert.match(src, /<Modal\.Content scrollable=\{false\} contentContainerStyle=\{\{ padding: 0, gap: 0 \}\}>/);
    assert.match(src, /<ScrollView style=\{\{ flex: 1 \}\}/);
    const chunks = src.split(/\n(?=(?:export )?function )/);
    const shrunk = chunks.filter((c) => /<ScrollView style=\{\{[^}]*flexGrow: 0/.test(c)).map((c) => /function (\w+)/.exec(c)?.[1]);
    assert.deepEqual(shrunk, ["FloatMenu"]);
    const popover = chunks.find((c) => c.startsWith("function RunsPopover")) ?? "";
    assert.match(popover, /maxHeight: POPOVER_H/);
    assert.match(read("question-pill.tsx"), /maxHeight: POPOVER_H/);
    assert.equal(POPOVER_H, 408, "桌面弹层可见高 440 扣掉宿主两层上下内边距 32，不超过 408 才不触发外层滚动");
    assert.match(read("../index.client.tsx"), /<RunsDrawerHost theme=\{theme\} hostId=\{host\.id\} compact=\{layout\.compact\} openScreen=\{openScreen\} \/>/);
  });

  test("行尾三态：只在跑阶段色转；只等回话静态警告橙环；都有阶段色转圈包警告橙图标、警告橙数", () => {
    const look = (running: number, waiting: number) => Object.values(tallyLook({ running, waiting, total: running + waiting }));
    assert.deepEqual(look(2, 0), ["stage", "stage", "stage", true]);
    assert.deepEqual(look(0, 1), ["warning", "warning", "warning", false]);
    assert.deepEqual(look(1, 1), ["stage", "warning", "warning", true]);
  });

  test("图标悬浮高亮：宽屏、悬着的阶段还有才亮；色调跟阶段色，有等回话的是警告橙", () => {
    const counts = { promote: 0, develop: 2, deploy: 1, release: 0 };
    const cases: [Parameters<typeof activeHoverStage>[0], boolean, string | null][] = [
      ["develop", false, "develop"],
      ["deploy", false, "deploy"],
      ["promote", false, null],
      [null, false, null],
      ["develop", true, null],
    ];
    for (const [stage, compact, want] of cases) assert.equal(activeHoverStage(stage, compact, counts), want, `${stage} compact=${compact}`);
    assert.deepEqual(
      [stageHoverTone("promote"), stageHoverTone("develop"), stageHoverTone("deploy"), stageHoverTone("develop", true), stageHoverTone("deploy", true)],
      ["info", "info", "merged", "warning", "warning"],
    );
  });

  test("行尾放不下带数的就只留图标：照行宽（侧栏宽减 1）和各类位数切，没量到照旧写数；只留图标时侧栏最窄也不挤", () => {
    const cases: [number | null, number[], "zh-CN" | "en", boolean][] = [
      [null, [3, 2, 1], "zh-CN", true],
      [319, [3, 2, 1], "zh-CN", true],
      [319, [12, 10, 11], "en", true],
      [239, [3, 2, 1], "zh-CN", true],
      [238, [3, 2, 1], "zh-CN", false],
      [219, [12, 1], "zh-CN", true],
      [199, [12, 1], "zh-CN", false],
      [219, [12, 1], "en", false],
      [199, [3], "zh-CN", true],
    ];
    for (const [width, totals, lang, want] of cases) assert.equal(showRunCounts(width, totals, lang), want, `${width} ${totals} ${lang}`);
    assert.ok(rowNeeds([12, 10, 11], false, "zh-CN") <= 199);
    assert.ok(rowNeeds([12, 10, 11], false, "en") <= 219);
  });

  test("分组收起的键是阶段/项目：点一下收、再点展开，顺手清掉不在看板上的项目", () => {
    const key = runGroupKey("develop", "p");
    assert.equal(key, "develop/p");
    assert.deepEqual(toggleRunGroup([], key, ["p"]), ["develop/p"]);
    assert.deepEqual(toggleRunGroup(["develop/p", "deploy/p"], key, ["p"]), ["deploy/p"]);
    assert.deepEqual(toggleRunGroup(["develop/gone", "promote/p"], "deploy/p", ["p"]), ["promote/p", "deploy/p"]);
  });

  test("跳会话：缓存到导航直接跳，没有开跳转屏接力；跳转屏同一对 agent@at 只跳一次", () => {
    const relays: RelayParams[] = [];
    const opened: string[] = [];
    const jumper = createJumper((params) => relays.push(params), () => 7);
    assert.equal(jumper.open("a1", "p"), "relay");
    assert.deepEqual(relays, [{ agent: "a1", project: "p", at: "7" }]);
    assert.equal(jumper.relayed(relays[0]!), false, "跳转屏还没交导航");
    jumper.note({ openAgent: ({ agentId }) => opened.push(agentId) });
    jumper.note(undefined);
    assert.deepEqual([jumper.relayed(relays[0]!), jumper.relayed(relays[0]!), jumper.relayed({ agent: "a1" })], [true, false, false]);
    assert.equal(jumper.open("a2", "p"), "direct");
    assert.deepEqual(opened, ["a1", "a2"]);
    assert.equal(RELAY_GIVE_UP_MS, 1500);
  });
});

// 全插件转圈（client/parts.tsx SpinRing）跟 Paseo 原生运行环同相：网页端 Web Animations 钉在时间轴零点，手机原生端共用一个时钟。
describe("转圈的共享时钟", () => {
  test("网页端：照宿主的关键帧、27 步 900ms，startTime 钉 0；减弱动态效果时不转、关了再转；卸载取消、不再听", () => {
    const made: { keyframes: object[]; options: object; startTime: number | null; cancelled: boolean }[] = [];
    const node = {
      animate(keyframes: object[], options: object) {
        const anim = { keyframes, options, startTime: null as number | null, cancelled: false, cancel: () => void (anim.cancelled = true) };
        made.push(anim);
        return anim;
      },
    };
    const listeners = new Set<() => void>();
    const motion: MotionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const flip = (on: boolean) => ((motion.matches = on), [...listeners].forEach((fn) => fn()));
    const detach = attachSharedSpin(node, motion);
    assert.deepEqual([SPIN_PERIOD_MS, SPIN_STEPS], [900, 27]);
    assert.deepEqual(made[0]?.keyframes, [{ transform: "rotate(0deg)", easing: "steps(27)" }, { transform: "rotate(360deg)" }]);
    assert.deepEqual(made[0]?.options, { duration: 900, iterations: Number.POSITIVE_INFINITY });
    assert.equal(made[0]?.startTime, 0);
    flip(true);
    assert.deepEqual([made.length, made[0]?.cancelled], [1, true], "减弱动态效果：取消、不另起");
    flip(false);
    assert.deepEqual([made.length, made[1]?.startTime], [2, 0], "关了再转，还钉 0");
    detach?.();
    assert.deepEqual([made[1]?.cancelled, listeners.size], [true, 0], "卸载取消、不再听");
    assert.equal(attachSharedSpin({}, motion), null, "不能 animate 的节点（手机原生端）交给共享时钟");
    motion.matches = true;
    attachSharedSpin(node, motion);
    assert.equal(made.length, 2, "一开始就减弱动态效果：不起动画");
  });

  test("手机原生端：有转圈挂着才转、全卸了停、只听一份减弱动态效果；减弱时停着、关了再转；卸两次不多减", () => {
    const log: string[] = [];
    let set: ((still: boolean) => void) | null = null;
    const clock = createSpinClock({
      start: () => log.push("start"),
      stop: () => log.push("stop"),
      watch: (fn) => ((set = fn), log.push("watch"), () => log.push("unwatch")),
    });
    const a = clock.retain();
    const b = clock.retain();
    assert.deepEqual([log, clock.spinning()], [["watch", "start"], true], "两个转圈一个时钟");
    set!(true);
    set!(false);
    a();
    a();
    assert.deepEqual([log, clock.spinning()], [["watch", "start", "stop", "start"], true], "减弱时停、关了再转；卸两次只减一次");
    b();
    assert.deepEqual([log.slice(4), clock.spinning()], [["unwatch", "stop"], false], "全卸了停、不再听");
  });
});

test("提问卡选项：只有自己里面拖选出字时这一下不算点；别处的选区、空选区、原生端不挡", () => {
  const box = { contains: (node: unknown) => node === "inside" };
  const picked = (anchorNode: string, focusNode: string, text = "pg") => ({ isCollapsed: !text, anchorNode, focusNode, toString: () => text });
  assert.deepEqual(
    [picked("inside", "inside"), picked("outside", "inside"), picked("outside", "outside"), picked("inside", "inside", ""), null].map((selection) => hasSelection(box, selection)),
    [true, true, false, false, false],
  );
  assert.equal(hasSelection(null, picked("inside", "inside")), false);
});
