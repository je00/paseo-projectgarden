// 从哪儿记想法（client/ideas.tsx、client/ideas-store.ts）：记想法的框在「想法」段里哪儿、长什么样，栏头种子按钮怎么叫框、怎么弹小框，
// 小框同时开着哪个；侧栏种子按钮、命令面板默认记到哪个项目；命令面板的框归谁画；侧栏和命令面板的「想法」面板（标签条数、顶栏按钮、
// 跟项目页分开的展开和选择、派会话交给哪个宿主、先收起再开确认框）；「项目」页布局偏好（选中的项目随会话切也存在这里）怎么存。
// 想法本身的记、改、删、挪和草稿在 ideas.test.mts。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  canOpenProjectPicker,
  createBoxCall,
  createCaptureStore,
  createDispatchBridge,
  createPanelScope,
  createPopStore,
  defaultProject,
  filterPanelProjects,
  handOff,
  type IdeaState,
  openIdea,
  pageScope,
  panelGroups,
  panelHead,
  projectOfRoot,
  removeArm,
  scrollToShow,
  selectStore,
  stepProjectIndex,
  tabCount,
} from "../client/ideas-store.ts";
import ideasWords from "../client/i18n/ideas.ts";
import { createPressWatch, PRESS_RECENT_MS, shownOnScreen } from "../client/web.ts";
import type { Idea } from "../shared/board.ts";
import { boardPress, createPills, decodeB64, focusedAgentOf, pickPill, placeOf, projectOfSpot, spotOf } from "../client/where.ts";
import { makeStyles } from "../client/style.ts";
import { contrast } from "../client/theme.ts";
import { PASEO_THEMES } from "./fixtures.mts";
import { createLayoutStore, type LayoutSettings } from "../client/layout-store.ts";
import { type BoardLayout, DEFAULT_LAYOUT } from "../shared/layout.ts";

describe("记想法的框：在哪儿、长什么样", () => {
  const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
  const project = readFileSync(new URL("../client/project.tsx", import.meta.url), "utf8");
  const parts = readFileSync(new URL("../client/parts.tsx", import.meta.url), "utf8");
  const stages = readFileSync(new URL("../client/stages.tsx", import.meta.url), "utf8");
  const screens = readFileSync(new URL("../client/screens.tsx", import.meta.url), "utf8");
  const box = ideas.slice(ideas.indexOf("function IdeaBox("), ideas.indexOf("function addIdea("));
  const between = (from: string, to: string) => ideas.slice(ideas.indexOf(from), ideas.indexOf(to));

  test("在「想法」段头下面、列表上面，段折着、空着也在，栏头里没有；段里记下不弹提示、栏头小框记下弹「已记到…」，两处记上的都自动点开、折着的段先展开；侧栏种子按钮、命令面板的不点开", () => {
    assert.match(project, /fixed=\{stage === "ideas" \? <IdeaInput project=\{project\} \/> : undefined\}/);
    assert.match(project, /useFold\(timelineFold\(project, stage\), auto, holds\)/, "展开的跟折叠记的是同一个键");
    assert.match(stages, /\{fixed \|\| \(open && children\) \? \([\s\S]*?\{fixed\}\s*\{open \? children : null\}/, "折叠只管下面的列表");
    assert.doesNotMatch(project + parts, /aboveTabs/);
    const adds = ideas.match(/addIdea\(calls, \w+, body, \{[^}]*\}\)/g);
    assert.deepEqual(adds, ["addIdea(calls, project, body, { opens: true })", "addIdea(calls, project, body, { saved, opens: true })"]);
    for (const from of ["export function IdeaInput(", "function IdeaPopBox("]) {
      assert.match(between(from, "/** 栏头小框开着哪个项目的"), /if \(!adding\) return;\s*unfold\(timelineFold\(project, "ideas"\)\);/, from);
    }
  });

  test("桌面栏头种子按钮：「需求」页叫段里的框（不顺带让浏览器滚、看板连段头一起翻出来），别的页弹浮层、没有悬浮层可画时底下弹（Modal 再提供看板上下文）；换标签页、换项目关；浮层在根节点里、悬浮层前面，横着滚、点外面关", () => {
    const input = between("export function IdeaInput(", "function IdeaPopBox(");
    assert.match(input, /focusStill\(input\.current\);\s*scroll\?\.reveal\(wrap\.current, HEAD_ABOVE\);/);
    const memory = readFileSync(new URL("../client/memory.tsx", import.meta.url), "utf8");
    assert.match(memory, /if \(at - above < start\) \{\s*to\(Math\.max\(0, at - above\), true\)/, "框露着、段头被遮住也往回滚");
    const bulb = between("export function HeadIdeaButton(", "export function IdeaPopLayer(");
    assert.match(bulb, /if \(tab === "reqs"\) return boxCall\.call\(project\);\s*if \(!hover\) return setSheet\(true\);/);
    assert.match(bulb, /return \(\) => ideaPop\.closeIf\(project\);\s*\}, \[project, tab\]\);/);
    assert.match(bulb, /<IdeaSheet project=\{project\} open=\{sheet\} onClose=\{\(\) => setSheet\(false\)\} \/>/);
    const sheet = between("function IdeaSheet(", "export function ProjectIdeaFab(");
    assert.match(sheet, /<Modal[\s\S]*<BoardContext\.Provider value=\{board\}>\s*<IdeaPopBox project=\{project\} delay=\{FOCUS_DELAY_MS\} onDone=\{onClose\} \/>/);
    const layer = between("export function IdeaPopLayer(", "/**\n * 一条想法。");
    assert.match(layer, /onPressOutside\(\[box\.current, pop\.owns\.current\], ideaPop\.close\)/);
    assert.match(screens, /hoverStore\.hideAll\(\);\s*ideaPop\.close\(\);/);
    assert.match(screens, /\{modal\}\s*<IdeaPopLayer rootSize=\{size\} \/>\s*<HoverLayer/);
  });

  test("「记下」挪不挪照一份看不见的同字号字量的宽（外层量框宽）；挪下去字那一格上下限不变，框只多出底栏", () => {
    assert.match(box, /room: ideaTextRoom\(boxW, saveW\)/);
    assert.match(box, /onPress=\{\(\) => ref\.current\?\.focus\(\)\}\s*onLayout=\{\(event\) => \{\s*const width = event\.nativeEvent\.layout\.width;\s*setBoxW/);
    assert.match(box, /styles\.ideaMeasure\}>[\s\S]*fontSize: styles\.ideaInput\.fontSize, lineHeight: styles\.ideaInput\.lineHeight/);
  });

  test("「记下」在框里（框底一栏，不叠在字上）、框下不另起一行，不等松手；原地改套外扩框：字零边框、跟显示的字同字号行高，失焦等松手；选择模式的行没有 ✕、字不挪", () => {
    assert.match(box, /styles\.ideaFoot/);
    assert.doesNotMatch(box, /ideaSaveIn|pressWatch|afterPress/);
    for (const call of ideas.match(/<IdeaBox\s[\s\S]*?\/>/g) ?? []) assert.doesNotMatch(call, /onBlur|editHint/);
    const edit = ideas.slice(ideas.indexOf("function IdeaEdit("), ideas.indexOf("// ---------- 段头"));
    for (const used of [/styles\.ideaEdit\b/, /pressWatch\(\)\.afterPress/]) assert.match(edit, used);
    assert.doesNotMatch(edit, /inboxInput|<IdeaBox/);
    const styles = makeStyles({ colors: new Proxy({}, { get: () => "#ffffff" }) } as never, false);
    const { fontSize, lineHeight, padding, borderWidth } = styles.ideaEdit;
    assert.deepEqual([fontSize, lineHeight, padding, borderWidth], [styles.text.fontSize, styles.text.lineHeight, 0, 0]);
    assert.equal(styles.ideaActs.flexWrap, "wrap", "操作行放不下折行");
    const act = ideas.slice(ideas.indexOf("function ActButton("), ideas.indexOf("function RemoveAct("));
    assert.doesNotMatch(act, /numberOfLines/, "操作行的字不截");
    const row = ideas.slice(ideas.indexOf("function IdeaRow("), ideas.indexOf("function ActRow("));
    assert.match(row, /acts\.edits && id\s*\?\s*\[\s*<PromoteAct key="promote"[^>]*\/>,\s*<ActButton\s+key="change"/, "操作行第一个是立项");
    const promote = ideas.slice(ideas.indexOf("function PromoteAct("), ideas.indexOf("function RemoveAct("));
    assert.match(promote, /tone="link"[\s\S]*onPress=\{\(\) => promote\(\[id\]\)\}/, "蓝字，走单条立项的派发");
    const picking = row.slice(row.indexOf("if (selecting)"), row.indexOf("const setOpen"));
    assert.doesNotMatch(picking, /RemoveAct|name="X"/);
    // 选择模式字不挪：字那块跟平时同一个 ideaRow；勾选框在按得到的那块往左伸进轨道列的那截里（不在它框外，原生端才点得到），
    // 把手叠在上面，都不另占字的宽；点勾选框、点字、点把手不拖都算勾
    assert.match(picking, /const reach = scope\.inline \? styles\.ideaInlineReach : styles\.ideaReach;\s*const check = scope\.inline \? \[styles\.ideaCheck, styles\.ideaInlineCheck\] : styles\.ideaCheck;/);
    assert.match(picking, /onPress=\{toggle\}\s*style=\{reach\}\s*>\s*<View style=\{check\}>\{box\}<\/View>\s*<View style=\{\[styles\.ideaRow, edge,/);
    assert.match(ideas, /<View style=\{styles\.ideaList\}>[\s\S]*<DragRow key=\{idea\.key\} sort=\{sort\} id=\{idea\.id\}>/, "列表、拖动的那层都从勾选框左边起");
    assert.match(picking, /<DragHandle[\s\S]*onTap=\{toggle\}/);
    assert.doesNotMatch(picking, /ideaPick/);
  });

  test("正在立项的想法：右边不再有灰框「立项中」，字下面一行会话子行；选择模式里锁着的行不套 disabled 的 Pressable，子行点得进", () => {
    const row = ideas.slice(ideas.indexOf("function IdeaRow("), ideas.indexOf("function ActRow("));
    assert.doesNotMatch(ideas, /HeldTag/);
    assert.match(ideas, /function useIdeaHolder\([^)]*\): SessionLook \| null \{\s*return useLive\(\(live\) => \(idea \? sessionLook\(live, ideaHeld\(live, project, \[idea\]\)\.holder\?\.agentId\) : null\)\);/);
    assert.match(row, /const sub = holder \? <SessionSubLine kind="promote" session=\{holder\} \/> : null;/);
    assert.match(row, /const saving = !id \?[\s\S]*ideas\.saving/, "「正在保存」照旧");
    const picking = row.slice(row.indexOf("if (selecting)"), row.indexOf("const setOpen"));
    const [locked, free] = picking.slice(picking.indexOf("{locked ? (")).split(") : (");
    assert.match(locked, /^\{locked \? \(\s*\/\/[^\n]*\n\s*<View style=\{reach\}>[\s\S]*accessibilityState=\{\{ checked: false, disabled: true \}\}[\s\S]*<View style=\{\[styles\.ideaRow, edge\]\}>\s*<View style=\{styles\.ideaBody\}>\s*\{words\}\s*\{sub\}/);
    assert.doesNotMatch(locked, /<Pressable|<DragHandle/);
    assert.match(free, /<Pressable[\s\S]*onPress=\{toggle\}/);
    assert.doesNotMatch(free.slice(0, free.indexOf("</Pressable>")), /\{sub\}|disabled=/);
    const normal = row.slice(row.indexOf("const setOpen"));
    assert.match(normal, /<View style=\{styles\.ideaBody\}>[\s\S]*<IdeaWords[\s\S]*\/>\s*\)\}\s*\{sub\}\s*\{open && !local/, "子行在字下面、操作行上面");
  });

  test("手机悬浮种子按钮：三页同一个底下弹的框、记到这个项目；「想法」段的框、原地改的框聚焦着藏起来，失焦、卸了回来", () => {
    const fab = between("export function ProjectIdeaFab(", "/**\n * 桌面项目栏头");
    assert.match(fab, /\{typing \? null : \(\s*<View style=\{styles\.ideaFabHalo\}>\s*<Pressable[\s\S]*onPress=\{\(\) => setSheet\(true\)\}/);
    assert.match(fab, /<IdeaSheet project=\{project\} open=\{sheet\} onClose=\{\(\) => setSheet\(false\)\} \/>/);
    assert.match(fab, /useEffect\(\(\) => setSheet\(false\), \[project\]\);/, "换了项目关");
    assert.doesNotMatch(fab, /tab/, "三页一样");
    const pop = between("function IdeaPopBox(", "/** 栏头小框开着哪个项目的");
    assert.match(pop, /const saved = \(\) => toast\.show\(i18n\.t\("ideas\.saved"/, "记下了提示已记到哪");
    assert.match(between("export function IdeaInput(", "function IdeaPopBox("), /typing=\{typing\}/);
    assert.equal(ideas.match(/typing=\{typing\}/g)?.length, 1, "只有「想法」段的框藏它，弹出来的框不管");
    assert.match(box, /onFocus=\{\(\) => \{\s*setFocused\(true\);\s*typing\?\.focus\(\);/);
    assert.match(box, /onBlur=\{\(\) => \{\s*setFocused\(false\);\s*typing\?\.blur\(\);/);
    const edit = ideas.slice(ideas.indexOf("function IdeaEdit("), ideas.indexOf("// ---------- 段头"));
    assert.match(edit, /onFocus=\{typing\.focus\}\s*onBlur=\{\(\) => \{\s*typing\.blur\(\);\s*session\.blur\(\);/);
    assert.match(ideas, /useEffect\(\(\) => \(\) => typingStore\.blur\(key\), \[key\]\);/, "框卸了也算失焦");
  });

  test("手机悬浮种子按钮 7 套主题：主色实心、反色图标看得清、主题色柔光环、投影带 Android 高度，按住半透明不变灰", () => {
    for (const [name, colors] of Object.entries(PASEO_THEMES)) {
      const s = makeStyles({ colors } as never, true);
      const [halo, fab, p] = [s.ideaFabHalo, s.ideaFab, s.p];
      assert.deepEqual([halo.backgroundColor, fab.backgroundColor, p.accentForeground], [p.accentHalo, p.accent, colors.accentForeground], name);
      assert.notEqual(p.accentHalo, p.accent, name);
      assert.ok((contrast(p.accentForeground, p.accent, colors.surface0) ?? 0) >= 3, `${name} 图标对主色`);
      assert.ok(fab.shadowColor && fab.shadowOpacity >= 0.3 && fab.shadowRadius > 0 && fab.shadowOffset.height > 0 && fab.elevation >= 4, name);
      assert.deepEqual(s.ideaFabPressed, { opacity: 0.78 }, name);
    }
  });

  test("按键说明进按钮的悬停提示、读屏提示", () => {
    assert.match(box, /accessibilityHint=\{hint\}/);
    assert.match(box, /hovered && Platform\.OS === "web" \?[\s\S]*\{hint\}/);
  });
});

describe("「记想法」默认记到哪个项目", () => {
  const projects = [
    { id: "shop", name: "商城", root: "/work/shop" },
    { id: "shop-app", name: "商城 App", root: "/work/shop/app/" },
    { id: "ops", name: "运维", root: "/private/tmp/ops" },
    { id: "remote", name: "远端" },
  ];

  test("工作区的项目根对到项目：一样的、在项目根下面的，取最长的；/private/tmp 和结尾斜杠不算差别", () => {
    assert.equal(projectOfRoot(projects, "/work/shop"), "shop");
    assert.equal(projectOfRoot(projects, "/work/shop/lib"), "shop");
    assert.equal(projectOfRoot(projects, "/work/shop/app/src"), "shop-app");
    assert.equal(projectOfRoot(projects, "/tmp/ops/"), "ops");
    assert.equal(projectOfRoot(projects, "/work/shopping"), null);
    assert.equal(projectOfRoot(projects, null), null);
  });

  test("地址认位置：wks_、b64_（含中文；解出绝对路径当项目根）、别的编号、/agent/；非会话页、坏编码、手机没地址是 null", () => {
    const at = (host: string, workspace: string | null, root: string | null, agent: string | null) => ({ host, workspace, root, agent });
    const cases: Array<[string | null, ReturnType<typeof placeOf>]> = [
      ["/h/srv_1/workspace/wks_ab-C9_x", at("srv_1", "wks_ab-C9_x", null, null)],
      ["/h/srv_1/workspace/wks_ab/agent/1", at("srv_1", "wks_ab", null, null)],
      ["/h/srv_1/workspace/B64", at("srv_1", "wks_中文", null, null)],
      ["/h/srv_1/workspace/OLD", at("srv_1", null, "/work/商城/app", null)],
      ["/h/srv_1/workspace/plain-id", at("srv_1", "plain-id", null, null)],
      ["/h/srv_1/agent/ag_7", at("srv_1", null, null, "ag_7")],
      ["/h/srv_1/workspace/b64_%%%", null],
      ["/h/srv_1/workspace/b64_-w", null],
      ["/h/srv_1", null],
      ["/h/srv_1/plugin/projectgarden/main", null],
      ["/settings/general", null],
      ["/", null],
      [null, null],
    ];
    for (const [path, want] of cases) {
      const real = path?.replace("B64", "b64_d2tzX-S4reaWhw").replace("OLD", "b64_L3dvcmsv5ZWG5Z-OL2FwcA") ?? null;
      assert.deepEqual(placeOf(real), want, String(path));
    }
    assert.equal(decodeB64("5ZWG5Z-OIQ"), "商城!");
  });

  test("落到哪个项目：主机不符不算；标签在看板上的先认（子仓、未接入目录），再按项目根（工作树、子目录）；会话地址找它的工作区；认不出是 null", () => {
    const roots: Record<string, string> = { w1: "/work/shop", w2: "/work/shop/app/src", w3: "/elsewhere", w4: "/tmp/ops/.wt/x" };
    const agents: Record<string, { workspaceId: string | null; labels: Record<string, string> }> = {
      a1: { workspaceId: "w1", labels: {} },
      a2: { workspaceId: "w3", labels: { "pg.project": "ops" } },
      a3: { workspaceId: "w1", labels: { "pg.project": "gone" } },
      a4: { workspaceId: "w2", labels: {} },
    };
    const focus: Record<string, string> = { w1: "a1", w3: "a2" };
    const ports = (hostId: string | null) => ({
      hostId,
      rootOf: (w: string) => roots[w] ?? null,
      focusedAgent: (w: string) => focus[w] ?? null,
      agentOf: (a: string) => agents[a] ?? null,
    });
    const place = (workspace: string | null, agent: string | null, root: string | null = null, host = "srv_1") => ({ host, workspace, root, agent });
    const cases: Array<[string, ReturnType<typeof placeOf>, string | null, string | null]> = [
      ["项目根", place("w1", null), "srv_1", "shop"],
      ["子目录另立的项目取最长", place("w2", null), "srv_1", "shop-app"],
      ["工作树在项目根下", place("w4", null), "srv_1", "ops"],
      ["未接入目录带标签", place("w3", null), "srv_1", "ops"],
      ["标签的项目不在看板上，退回项目根", place(null, "a3"), "srv_1", "shop"],
      ["会话地址找工作区", place(null, "a4"), "srv_1", "shop-app"],
      ["旧版编号的项目根", place(null, null, "/work/shop/lib"), "srv_1", "shop"],
      ["未接入目录", place("w9", null, "/nowhere"), "srv_1", null],
      ["另一台主机", place("w1", null, null, "srv_2"), "srv_1", null],
      ["还不知道本机主机", place("w1", null), null, null],
      ["不在会话里", null, "srv_1", null],
    ];
    for (const [name, at, host, want] of cases) assert.equal(projectOfSpot(projects, spotOf(at, ports(host))), want, name);
    const tabs = [{ id: "t1", params: { agentId: "a1" } }, { id: "t2", params: { path: "/x" } }];
    assert.equal(focusedAgentOf({ focusedTabId: "t1", tabs }), "a1");
    assert.equal(focusedAgentOf({ focusedTabId: "t2", tabs }), null, "终端、文件、草稿标签");
    assert.equal(focusedAgentOf(null), null);
  });

  test("原生端胶囊：挂上记、卸了撤；按下时聚焦的输入框是会话的、且挂着的里恰好一个会话是它工作区聚焦的才取", () => {
    const pills = createPills();
    const off1 = pills.mount("w1", "a1");
    const off2 = pills.mount("w2", "a2");
    pills.mount("w2", "a2");
    const agent = [{ context: "agent" }];
    const cases: Array<[string, Record<string, string>, Array<{ context: string }>, string | null]> = [
      ["一枚对上", { w1: "a1", w2: "x" }, agent, "a1"],
      ["同一会话挂两枚算一个", { w1: "x", w2: "a2" }, agent, "a2"],
      ["两个工作区都对上，说不准", { w1: "a1", w2: "a2" }, agent, null],
      ["聚焦的不是会话（草稿）", { w1: "a1" }, [{ context: "draft" }], null],
      ["composers 为空（历史页、终端标签）", { w1: "a1" }, [], null],
      ["一个都没对上", {}, agent, null],
    ];
    for (const [name, focus, composers, want] of cases) assert.equal(pickPill(pills.list(), composers, (w) => focus[w] ?? null)?.agentId ?? null, want, name);
    off1();
    off2();
    assert.deepEqual(pills.list(), [{ workspaceId: "w2", agentId: "a2" }], "卸一枚只撤那一枚");
  });

  test("侧栏「项目」落点：已在看板任一页不解析、开列表；认出项目对准它；认不出开列表", () => {
    let asked = 0;
    const here = (project: string | null) => () => (asked++, project);
    assert.equal(boardPress({ screenId: "project" }, here("shop")), null);
    assert.equal(asked, 0, "currentScreen 有值就不解析");
    assert.equal(boardPress(null, here("shop")), "shop");
    assert.equal(boardPress(null, here(null)), null);
  });

  test("先看工作区，再看看板选中的，再看上次用的，都没有（或不在看板上）就第一个", () => {
    const pick = (workspace: string | null, selected: string | null, last: string | null) =>
      defaultProject(projects, { workspace, selected, last });
    assert.equal(pick("ops", "shop", "remote"), "ops");
    assert.equal(pick(null, "shop-app", "ops"), "shop-app");
    assert.equal(pick(null, "gone", "ops"), "ops");
    assert.equal(pick(null, null, null), "shop");
    assert.equal(defaultProject([], { workspace: null, selected: null, last: null }), null);
  });
});

describe("栏头种子按钮的小框开着哪个、叫段里的框", () => {
  test("同时只开一个：再点同一个关、点别的项目换成它；closeIf 只关这个项目的；moved 只让这个项目的重新量；卸了不再通知", () => {
    const pop = createPopStore<{ project: string }>();
    let told = 0;
    const stop = pop.subscribe(() => told++);
    pop.toggle({ project: "甲" });
    pop.toggle({ project: "乙" });
    pop.closeIf("甲");
    assert.equal(pop.get()?.project, "乙");
    const was = pop.get();
    pop.moved("甲");
    assert.equal(pop.get(), was);
    pop.moved("乙");
    assert.ok(pop.get() !== was && pop.get()?.project === "乙", "换个新的，画的人重新量");
    pop.toggle({ project: "乙" });
    assert.equal(pop.get(), null);
    pop.toggle({ project: "甲" });
    pop.closeIf("甲");
    assert.deepEqual([pop.get(), told], [null, 6]);
    stop();
    pop.toggle({ project: "甲" });
    assert.equal(told, 6);
  });

  test("种子按钮叫段里的框：挂着的都听得到（各自认项目），卸了不再叫", () => {
    const call = createBoxCall();
    const heard: string[] = [];
    const stop = call.listen((project) => heard.push(project));
    call.call("甲");
    stop();
    call.call("乙");
    assert.deepEqual(heard, ["甲"]);
  });
});

describe("命令面板的框归谁画", () => {
  test("宿主看不看得见：网页端切走的标签页被冻住（ref 摘掉）、display:none（量不到盒子）都算看不见；原生端一律算看得见", () => {
    const box = (count: number) => ({ getClientRects: () => ({ length: count }) });
    assert.deepEqual([shownOnScreen(true, null), shownOnScreen(true, box(0)), shownOnScreen(true, box(1))], [false, false, true]);
    assert.equal(shownOnScreen(false, null), true);
  });

  test("弹的时候排最前的看得见的画：收起的侧栏里那份让给会话页的；它撤了换下一个看得见的", () => {
    const capture = createCaptureStore();
    const stopSidebar = capture.host("sidebar", () => false);
    const stopSession = capture.host("session");
    capture.host("page");
    capture.open();
    capture.open();
    assert.deepEqual(capture.get(), { open: true, seq: 2, owner: "session" });
    stopSidebar();
    assert.equal(capture.get().owner, "session");
    stopSession();
    assert.deepEqual(capture.get(), { open: true, seq: 2, owner: "page" });
    capture.close();
    assert.deepEqual([capture.get().open, capture.get().owner], [false, "page"], "关的时候不换人，让框走完收起");
  });

  test("一个看得见的都没有：先没人画（命令开看板页），看得见的挂上来才弹", () => {
    const capture = createCaptureStore();
    capture.host("sidebar", () => false);
    capture.open();
    assert.deepEqual([capture.get().open, capture.get().owner], [true, null]);
    capture.host("hidden tab", () => false);
    assert.equal(capture.get().owner, null);
    capture.host("page");
    assert.equal(capture.get().owner, "page");
  });

  test("画着框的撤了、又没有看得见的能接：框关掉，不在以后别的页面上冒出来", () => {
    const capture = createCaptureStore();
    capture.host("sidebar", () => false);
    const stopSession = capture.host("session");
    capture.open();
    stopSession();
    assert.deepEqual([capture.get().open, capture.get().owner], [false, null]);
    capture.host("page");
    assert.equal(capture.get().open, false);
  });
});

describe("侧栏种子按钮和命令面板的「想法」面板（client/sidebar-ideas.tsx）", () => {
  const src = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const idea = (id: string, text = id) => ({ id, text }) as Idea;
  const state = (over: Partial<IdeaState> = {}): IdeaState => ({ adds: [], edits: new Map(), removed: new Set(), orders: new Map(), ...over });

  test("标签上的数是面板里列的总条数：想法叠过乐观层（刚记的加、删了的减、别的项目的不算）加立项段需求，0 条不写", () => {
    const items = [idea("i1"), idea("i2")];
    const cases: [string, readonly Idea[], IdeaState, number, number | null][] = [
      ["只有想法", items, state(), 0, 2],
      ["只有立项", [], state(), 2, 2],
      ["两样都有", items, state(), 3, 5],
      ["刚记还没回编号", items, state({ adds: [{ key: "new-1", project: "甲", text: "新", id: null }] }), 1, 4],
      ["刚记的已在数据里不重算", items, state({ adds: [{ key: "new-1", project: "甲", text: "i1", id: "i1" }] }), 0, 2],
      ["别的项目刚记的不算", items, state({ adds: [{ key: "new-1", project: "乙", text: "新", id: null }] }), 0, 2],
      ["删了一条", items, state({ removed: new Set(["甲/i2"]) }), 1, 2],
      ["想法全删了还有立项", items, state({ removed: new Set(["甲/i1", "甲/i2"]) }), 1, 1],
      ["想法全删了、没有立项不写数", items, state({ removed: new Set(["甲/i1", "甲/i2"]) }), 0, null],
      ["都没有", [], state(), 0, null],
    ];
    for (const [name, list, now, promoting, want] of cases) assert.equal(tabCount(list, now, "甲", promoting), want, name);
  });

  test("列表区两组空的不画；窄屏只在两组都空时一打开就聚焦框，宽屏都聚焦", () => {
    const cases: [string, number, number, boolean, boolean, ReturnType<typeof panelGroups>][] = [
      ["都空 宽屏", 0, 0, false, false, { ideas: false, promote: false, focus: true }],
      ["都空 窄屏", 0, 0, false, true, { ideas: false, promote: false, focus: true }],
      ["只有想法 窄屏", 2, 0, false, true, { ideas: true, promote: false, focus: false }],
      ["只有立项 窄屏", 0, 1, false, true, { ideas: false, promote: true, focus: false }],
      ["只有立项 宽屏", 0, 1, false, false, { ideas: false, promote: true, focus: true }],
      ["两样都有", 1, 2, false, true, { ideas: true, promote: true, focus: false }],
      ["没想法但归类立项在跑", 0, 0, true, true, { ideas: true, promote: false, focus: true }],
    ];
    for (const [name, ideas, promoting, grouping, compact, want] of cases) assert.deepEqual(panelGroups(ideas, promoting, grouping, compact), want, name);
  });

  test("顶栏项目列表：两个项目以上才点得开；搜索按空白分词、不分大小写、照看板先后，没词原样；上下键到头绕回、空列表 -1，挪出可见区跟着滚", () => {
    assert.deepEqual([0, 1, 2, 20].map(canOpenProjectPicker), [false, false, true, true]);
    const list = [{ name: "Project Garden" }, { name: "Shop Ops" }, { name: "garden tools" }, { name: "甲项目开发" }];
    const cases: [string, string, string[]][] = [
      ["没词原样", "  ", ["Project Garden", "Shop Ops", "garden tools", "甲项目开发"]],
      ["不分大小写、照原先后", "GARDEN", ["Project Garden", "garden tools"]],
      ["多个词都得有", "garden  pro", ["Project Garden"]],
      ["中文", "甲项目", ["甲项目开发"]],
      ["搜不到", "zzz", []],
    ];
    for (const [name, query, want] of cases) assert.deepEqual(filterPanelProjects(list, query).map((p) => p.name), want, name);
    const steps: [number, 1 | -1, number, number][] = [
      [0, 1, 3, 1],
      [2, 1, 3, 0],
      [0, -1, 3, 2],
      [-1, 1, 3, 0],
      [-1, -1, 3, 2],
      [5, 1, 3, 0],
      [0, 1, 0, -1],
    ];
    for (const [at, delta, total, want] of steps) assert.equal(stepProjectIndex(at, delta, total), want, `${at} ${delta} ${total}`);
    // 高亮挪到看不见的行滚到刚好看全：列表滚到 offset、可见高 100，行 [y, y+34)
    const shows: [number, number, number | null][] = [
      [0, 40, null],
      [0, 90, 28],
      [200, 150, 146],
      [200, 2, 0],
    ];
    for (const [offset, y, want] of shows) assert.equal(scrollToShow(offset, 100, y, 34), want, `${offset} ${y}`);
  });

  test("顶栏是项目标题按钮加跳项目页图标，没有一排标签和「打开 ›」；项目列表的文案中英文都有；Esc 不拦，交宿主关整个面板", () => {
    for (const lang of ["en", "zh"] as const) {
      const words: Record<string, string> = ideasWords[lang];
      for (const key of ["openLabel", "switchProject", "closePicker", "searchProjects", "clearSearch", "noProjectMatch"]) assert.ok(words[key], `${lang} ${key}`);
      assert.equal(words.open, undefined, `${lang} 没有「打开 ›」`);
    }
    const panel = src("client/sidebar-ideas.tsx");
    assert.doesNotMatch(panel, /ProjectTab|OpenLink|ideas\.open"/);
    assert.match(panel, /<TopIcon icon="ExternalLink" label=\{i18n\.t\("ideas\.openLabel", \{ project: name \}\)\} tip onPress=\{openProject\} \/>/);
    assert.match(panel, /<ProjectIcon project=\{project\} size=\{18\} \/>/);
    assert.match(panel, /autoFocus=\{!compact\}/);
    assert.doesNotMatch(panel, /"Escape"/, "网页端宿主先拿走 Esc，面板里不写收不到的分支");
    assert.match(panel, /if \(id !== project\) onPick\(id\);\s*shut\(\);/, "点回当前项目不换、不重置");
  });

  test("标签读屏名说的是想法和立项的总条数，中英文都有单复数", () => {
    for (const [lang, one, other] of [
      ["en", "P, 1 idea or promotion", "P, 3 ideas and promotions"],
      ["zh", "P，想法和立项共 1 条", "P，想法和立项共 3 条"],
    ] as const) {
      const words = ideasWords[lang];
      assert.equal(words.tabLabel_one.replace("{{project}}", "P").replace("{{count}}", "1"), one, lang);
      assert.equal(words.tabLabel_other.replace("{{project}}", "P").replace("{{count}}", "3"), other, lang);
    }
  });

  test("列表顶上的按钮没有拖动排序：0 条没有（归类在跑仍是归类立项中），1 条只有立项，两条以上选择加归类立项", () => {
    const cases: [number, boolean, boolean, ReturnType<typeof panelHead>][] = [
      [0, false, false, { select: false, action: null }],
      [0, true, false, { select: false, action: "group-busy" }],
      [1, false, false, { select: false, action: "promote" }],
      [1, false, true, { select: false, action: null }],
      [1, true, false, { select: false, action: "group-busy" }],
      [2, false, false, { select: true, action: "group" }],
      [5, true, false, { select: true, action: "group-busy" }],
    ];
    for (const [count, grouping, oneHeld, want] of cases) assert.deepEqual(panelHead(count, grouping, oneHeld), want, `${count} ${grouping} ${oneHeld}`);
  });

  test("面板的展开行、选择、删除确认跟项目页各管各的；换项目标签、关面板 reset 收起、退出、恢复", () => {
    const timers: (() => void)[] = [];
    const panel = createPanelScope((fn) => {
      timers.push(fn);
      return () => undefined;
    });
    assert.equal(panel.inline, true);
    assert.equal(pageScope.inline, false);
    assert.deepEqual([pageScope.open, pageScope.select, pageScope.arm], [openIdea, selectStore, removeArm]);
    panel.open.open("甲", "i1");
    panel.select.start("乙");
    panel.select.toggle("乙", "i2");
    panel.arm.arm("甲", "i1");
    assert.deepEqual([openIdea.of("甲"), selectStore.of("乙").on, removeArm.get()], [null, false, null], "项目页那组不动");
    panel.reset("乙");
    assert.deepEqual([panel.open.of("甲"), panel.select.of("乙").on, panel.arm.get()], ["i1", false, null], "只收起这个项目的，删除确认都恢复");
    panel.reset("甲");
    assert.equal(panel.open.of("甲"), null);
    panel.arm.arm("甲", "i3");
    panel.reset(null);
    assert.equal(panel.arm.get(), null, "还没选中项目也恢复删除确认");
  });

  test("派会话交给全局派发宿主：先挂的接，它撤了换下一个，都撤了没有；换了才通知", () => {
    const bridge = createDispatchBridge<{ name: string }>();
    let heard = 0;
    bridge.subscribe(() => (heard += 1));
    assert.deepEqual([bridge.owner(), bridge.run()], [null, null]);
    const stopSidebar = bridge.host("sidebar", { name: "侧栏" });
    const stopPage = bridge.host("page", { name: "看板" });
    assert.deepEqual([bridge.owner(), bridge.run()?.name, heard], ["sidebar", "侧栏", 1], "后挂的不抢");
    stopSidebar();
    assert.deepEqual([bridge.owner(), bridge.run()?.name, heard], ["page", "看板", 2]);
    stopSidebar();
    assert.equal(heard, 2, "撤两次不乱");
    stopPage();
    assert.deepEqual([bridge.owner(), bridge.run(), heard], [null, null, 3]);
  });

  test("派之前画确认框的那个看不见：换成排最前的看得见的；看得见、或谁都看不见就不换", () => {
    const bridge = createDispatchBridge<{ name: string }>();
    let sidebar = false;
    let session = true;
    bridge.host("sidebar", { name: "侧栏" }, () => sidebar);
    bridge.host("session", { name: "会话页" }, () => session);
    assert.equal(bridge.owner(), "sidebar", "挂上时不挑，派之前才挑");
    assert.deepEqual([bridge.pick()?.name, bridge.owner()], ["会话页", "session"]);
    sidebar = true;
    assert.equal(bridge.pick()?.name, "会话页", "手上的看得见就不换");
    sidebar = session = false;
    assert.equal(bridge.pick()?.name, "会话页");
  });

  test("立项、跳会话先收起面板，下一轮再开确认框、跳过去", () => {
    const seen: string[] = [];
    let later: (() => void) | null = null;
    handOff(
      () => seen.push("close"),
      () => seen.push("run"),
      (fn, ms) => {
        seen.push(`later ${ms}`);
        later = fn;
        return () => undefined;
      },
    );
    assert.deepEqual(seen, ["close", "later 0"]);
    (later as unknown as () => void)();
    assert.deepEqual(seen, ["close", "later 0", "run"]);
  });

  test("原地改按 Esc：宿主先拿走 Esc 关面板，框跟着没了时没按过就当取消；按着、刚松开（点到外面）照常存", () => {
    const listeners = new Map<string, () => void>();
    const target = { addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn) };
    let clock = 5000;
    const watch = createPressWatch(target, (fn) => (fn(), () => undefined), () => clock);
    assert.equal(watch.pressedLately(), false, "没按过");
    listeners.get("pointerdown")?.();
    clock += 3000;
    assert.equal(watch.pressedLately(), true, "按着");
    listeners.get("pointerup")?.();
    clock += PRESS_RECENT_MS - 1;
    assert.equal(watch.pressedLately(), true, "刚松开");
    clock += 1;
    assert.equal(watch.pressedLately(), false, "松开够久");
    listeners.get("pointerdown")?.();
    listeners.get("pointercancel")?.();
    assert.equal(watch.pressedLately(), true, "按下被打断也算刚按过");
    const ideas = src("client/ideas.tsx");
    assert.match(ideas, /useLayoutEffect\(\s*\(\) => \(\) => \{\s*if \(inline && Platform\.OS === "web" && !pressWatch\(\)\.pressedLately\(\)\) session\.cancel\(\);/);
    assert.doesNotMatch(ideas, /onEscapeIn/);
  });

  test("入口叫「想法」，项目页两个种子按钮仍叫「记想法」；面板记下不关、不弹提示；列表区、项目列表各一层滚；两处都挂派发宿主", () => {
    assert.deepEqual([ideasWords.en.panel, ideasWords.zh.panel, ideasWords.en.capture, ideasWords.zh.capture], ["Ideas", "想法", "New idea", "记想法"]);
    const panel = src("client/sidebar-ideas.tsx");
    const entry = src("index.client.tsx");
    const screens = src("client/screens.tsx");
    const ideas = src("client/ideas.tsx");
    assert.match(entry, /addCommandCenterItem\(\{[\s\S]*?title: messages\.message\("ideas\.panel"\)/);
    assert.match(panel, /export function IdeaButton[\s\S]*?accessibilityLabel=\{i18n\.t\("ideas\.panel"\)\}/);
    assert.match(panel, /<Modal title=\{i18n\.t\("ideas\.panel"\)\}[\s\S]*?<Modal\.Content scrollable=\{!compact\}/);
    assert.equal(ideas.match(/i18n\.t\("ideas\.capture"\)/g)?.length, 3, "栏头种子按钮、手机悬浮按钮和它们弹的框");
    const submit = panel.slice(panel.indexOf("const submit = () => {"), panel.indexOf("const placeholder"));
    assert.match(submit, /submitDraft\(draftStore, null, \(body\) => addIdea\(calls, project, body\)\)/);
    assert.doesNotMatch(submit, /close|saved|toast\.show/);
    assert.match(panel, /maxHeight=\{layout\.compact \? drawerHeight\(height\) : POPOVER_H\}/);
    assert.equal(panel.match(/<ScrollView/g)?.length, 2, "列表区、项目列表各一层滚，同一时刻只挂一个");
    assert.match(panel, /\{open \? \(\s*<ProjectPickerView[\s\S]*?\) : \(\s*<>\s*<PanelInput[\s\S]*?<PanelList/);
    assert.match(panel, /dispatch: \(ask\) => handOff\(close, /);
    assert.match(panel, /openAgent: \(agentId, reply\) => handOff\(close, /);
    assert.match(entry, /<SidebarDispatchHost theme=\{theme\} compact=\{layout\.compact\} \/>/);
    assert.match(screens, /<SidebarDispatchHost theme=\{theme\} compact=\{layout\.compact\} navigation=\{props\.navigation\} \/>/);
  });
});

describe("「项目」页布局偏好怎么存（client/layout-store.ts）", () => {
  /** 假的宿主设置：照 revision 存，存完换新的 revision；页面重画（view）才拿到新的。 */
  function fakeHost() {
    let stored: BoardLayout = DEFAULT_LAYOUT;
    let revision = 1;
    const log: string[] = [];
    const view = (): LayoutSettings => ({
      status: "ready",
      values: stored,
      revision: String(revision),
      async save(values, rev) {
        const ok = rev === String(revision);
        log.push(`${ok ? "存" : "拒"} ${rev}`);
        if (ok) [stored, revision] = [values, revision + 1];
        return ok;
      },
      async reload() {
        log.push("重读");
      },
    });
    const elsewhere = (change: (now: BoardLayout) => BoardLayout) => {
      [stored, revision] = [change(stored), revision + 1];
    };
    return { view, log, stored: () => stored, elsewhere };
  }
  const settle = () => new Promise((done) => setImmediate(done));

  test("连着改几下：存完等页面拿到新 revision 再存下一次，不拿旧的去撞；别处改过的重读再存；后改的算数（12-08 切项目被拉回）", async () => {
    const pick = (now: BoardLayout): BoardLayout => ({ ...now, project: "乙", reqs: { 乙: "a" } });
    const cases: [string, boolean, ((now: BoardLayout) => BoardLayout)[], string[]][] = [
      ["同一下点击里记入口、换项目、开第 4 栏", false, [(now) => ({ ...now, entries: ["at:1"] }), pick, (now) => ({ ...now, step: { project: "乙", step: "s" } })], ["存 1", "存 2"]],
      ["别处改过（revision 对不上）", true, [pick], ["拒 1", "重读", "存 2"]],
    ];
    for (const [name, changed, changes, log] of cases) {
      const host = fakeHost();
      const store = createLayoutStore(() => new Promise(() => undefined));
      store.attach(host.view());
      if (changed) host.elsewhere((now) => ({ ...now, pinned: true }));
      for (const change of changes) store.update(change);
      const want = store.read(host.view());
      for (let round = 0; round < 6; round += 1) {
        await settle();
        store.attach(host.view());
      }
      assert.deepEqual(host.log, log, name);
      assert.deepEqual(host.stored(), want, name);
    }
  });

  test("用它的地方共用一份：改了都收到通知、读到同一份；跟当前一样不通知不存；头一次读到才载入，存完回来的不盖回", async () => {
    const host = fakeHost();
    const store = createLayoutStore(() => new Promise(() => undefined));
    const loading: LayoutSettings = { ...host.view(), status: "loading", values: undefined, revision: undefined };
    assert.equal(store.read(loading), null);
    const stale = host.view();
    assert.deepEqual(store.read(stale), DEFAULT_LAYOUT);
    const heard = [0, 0];
    const stops = heard.map((_, i) => store.subscribe(() => (heard[i] += 1)));
    const version = store.version();
    store.update((now) => now);
    assert.deepEqual([heard, store.version()], [[0, 0], version]);
    store.update((now) => ({ ...now, project: "乙" }));
    assert.deepEqual(heard, [1, 1]);
    assert.notEqual(store.version(), version);
    assert.equal(store.read(stale)?.project, "乙", "重画时手上还是旧设置，也读内存那一份");
    stops.forEach((stop) => stop());
    store.update((now) => ({ ...now, project: "丙" }));
    assert.deepEqual(heard, [1, 1]);
    await settle();
  });
});
