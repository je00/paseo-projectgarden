// 项目栏「需求」页左边的时间轴（client/sections.ts）：有哪几段、行按 pg 给的段放、段内先后、段头圆点的颜色、哪段默认折着、部署段入口卡第二行写什么。
// 等你配置那行成提示条（projectRows）在 deploying.test。侧栏「项目」行尾按这几段数进行中、等你回话的会话（client/live.ts stageTallies）、
// 悬浮菜单列的那几条（runningStageItems）也在这里。
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Layers, layersSchema, type Row, type RowStage } from "../shared/board.ts";
import { NOT_READY, type RunItem, type RunStage, RUN_STAGES, runningStageItems, stageTallies } from "../client/live.ts";
import { contrast, deploySource, foldState, requirementRowStatus, type StageDot, stageAuto, stageDot, stageRows, stageSpin, type TimelineStage, timelineStages } from "../client/sections.ts";
import { liveIndex, overlayLayers, stagesWorking } from "../client/overlay.ts";
import { rowStatus } from "../client/status.ts";
import { stageNode } from "../client/style.ts";
import { derivePalette } from "../client/theme.ts";
import { FIXES } from "../client/words.ts";
import { EN, ZH } from "./i18n.mts";
import { agent, layersInput, live, paseo, PASEO_THEMES, plugin, req, row, step } from "./fixtures.mts";

const waitingRow = (req: string, stage: Row["stage"], id: string): Row =>
  row(req, stage, { status_code: "waiting", action: { id, req }, waiting: [{ code: id, action: { id, req } }] });
const unsplitRow = (req: string): Row =>
  row(req, "promote", { status_code: "needs-details", action: { id: "detail", req } });
const deployRow = (over: Partial<Row> = {}): Row =>
  row("", "deploy", { kind: "deploy", req: undefined, status_code: "waiting", action: { id: "deploy" }, ...over });

test("时间轴从上到下想法、立项、开发、部署、落地，中英文对应；不部署的项目没有部署段", () => {
  const names = timelineStages({ no_deploy: false, no_release: true }).map((s) => `${ZH.t(`project.stage.${s}`)}/${EN.t(`project.stage.${s}`)}`);
  assert.deepEqual(names, ["想法/Ideas", "立项/Promote", "开发/Develop", "部署/Deploy", "落地/Deliver"]);
  assert.deepEqual(timelineStages({ no_deploy: true, no_release: true }), ["ideas", "promote", "develop", "deliver"]);
});

test("行照 pg 给的 stage 放、段内照 pg 的先后；部署行是部署段首行；等你配置、别的项目的行不在段里；没行也给空段", () => {
  const rows = [
    deployRow(),
    row("", null, { kind: "configure", req: undefined }),
    waitingRow("ask-first", "promote", "clarify"),
    waitingRow("ask-second", "promote", "clarify"),
    unsplitRow("detail-first"),
    unsplitRow("detail-second"),
    waitingRow("reply", "develop", "reply"),
    row("going", "develop"),
    row("", "develop", { kind: "fix", req: undefined }),
    row("merged", "deploy"),
    row("done", "deliver"),
    row("other", "develop", { project: "q" }),
  ];
  const shape = (rs: Row[]) => Object.entries(stageRows(rs, "p")).map(([stage, s]) => [stage, s.head?.kind ?? null, s.rows.map((r) => r.req ?? r.kind)]);
  assert.deepEqual(shape(rows), [
    ["promote", null, ["ask-first", "ask-second", "detail-first", "detail-second"]],
    ["develop", null, ["reply", "going", "fix"]],
    ["deploy", "deploy", ["merged"]],
    ["release", null, []],
    ["deliver", null, ["done"]],
  ]);
  assert.ok(shape([]).every(([, head, list]) => head === null && !(list as string[]).length));
});

test("段头圆点：空段空心灰圈；有等你处理的事橙点（等你部署的青按钮不算）；部署段青点；别的有条目蓝点；落地绿点", () => {
  const cases: [TimelineStage, Row[], number, StageDot][] = [
    ["ideas", [], 0, "hollow"],
    ["deliver", [], 0, "hollow"],
    ["ideas", [], 3, "blue"],
    ["promote", [waitingRow("a", "promote", "clarify"), unsplitRow("b")], 2, "orange"],
    ["promote", [unsplitRow("b")], 1, "blue"],
    ["develop", [row("x", "develop", { status_code: "running" }), waitingRow("b", "develop", "reply")], 2, "orange"],
    ["develop", [waitingRow("c", "develop", "inbox-respond")], 1, "orange"],
    ["develop", [waitingRow("d", "develop", "reassign")], 1, "orange"],
    ["develop", [row("x", "develop", { status_code: "ready" })], 1, "blue"],
    ["deploy", [deployRow({ action: { id: "reply", session: "部署", session_id: "s" } })], 1, "orange"],
    ["deploy", [deployRow(), row("m", "deploy", { status_code: "merged" })], 2, "teal"],
    ["deploy", [deployRow({ status_code: "deploying", action: null })], 1, "teal"],
    ["deploy", [], 0, "hollow"],
    ["deliver", [row("d", "deliver", { status_code: "completed" })], 1, "green"],
  ];
  assert.deepEqual(cases.map(([stage, rows, count]) => stageDot(stage, rows, count)), cases.map((c) => c[3]));
});

test("段头转圈：有会话在跑时立项、开发蓝转，部署青转；橙点也蓝转（橙心蓝环）；想法、落地、空段、没在跑不转", () => {
  const cases: [TimelineStage, StageDot, boolean, ReturnType<typeof stageSpin>][] = [
    ["promote", "blue", true, "blue"],
    ["develop", "blue", true, "blue"],
    ["deploy", "teal", true, "teal"],
    ["promote", "orange", true, "blue"],
    ["develop", "orange", true, "blue"],
    ["deploy", "orange", true, "blue"],
    ["develop", "blue", false, null],
    ["deploy", "teal", false, null],
    ["ideas", "blue", true, null],
    ["deliver", "green", true, null],
    ["develop", "hollow", true, null],
  ];
  assert.deepEqual(cases.map(([stage, dot, working]) => stageSpin(stage, dot, working)), cases.map((c) => c[3]));
});

test("段头节点：各段园艺图标，发布段简笔五瓣花，开不开部署、发布的落地都是一树双花", () => {
  const p = derivePalette(Object.values(PASEO_THEMES)[0]!);
  const glyphs = (noDeploy: boolean, noRelease = true) =>
    timelineStages({ no_deploy: noDeploy, no_release: noRelease }).map((stage) => stageNode(stage, "blue", null, p).garden);
  assert.deepEqual(glyphs(false), ["seed", "tilling", "watering", "sprout", "garden"]);
  assert.deepEqual(glyphs(true), ["seed", "tilling", "watering", "garden"]);
  assert.deepEqual(glyphs(false, false), ["seed", "tilling", "watering", "sprout", "blossom", "garden"]);
  assert.deepEqual(glyphs(true, false), ["seed", "tilling", "watering", "blossom", "garden"]);
  assert.deepEqual(stageNode("deliver", "green", null, p), { garden: "garden", color: p.success, spin: null });
});

test("段头节点配色：空段柔化灰、想法主题主色、等你橙（在跑加运行蓝外环）、开发中主题主色（在跑图标也换运行蓝）、待部署浅绿、待发布中绿、落地成功绿；部署嫩芽、发布五瓣花对页面 ≥ 4.5，空段比灰点和已合并字都淡", () => {
  for (const [name, theme] of Object.entries(PASEO_THEMES)) {
    const p = derivePalette(theme);
    const node = ([stage, dot, working]: [TimelineStage, StageDot, boolean]) => {
      const n = stageNode(stage, dot, stageSpin(stage, dot, working), p);
      return { color: n.color, spin: n.spin };
    };
    const cases = [
      ["develop", "orange", true],
      ["promote", "orange", false],
      ["develop", "blue", true],
      ["develop", "blue", false],
      ["deploy", "teal", true],
      ["deploy", "teal", false],
      ["release", "teal", true],
      ["release", "teal", false],
      ["deliver", "green", false],
      ["develop", "hollow", false],
      ["ideas", "blue", false],
      ["ideas", "hollow", false],
    ] as const;
    const want = [
      [p.warning, "blue"],
      [p.warning, null],
      [p.info, "blue"],
      [theme.accent, null],
      [p.deployText, "teal"],
      [p.deployText, null],
      [p.releaseText, "teal"],
      [p.releaseText, null],
      [p.success, null],
      [p.stageMuted, null],
      [theme.accent, null],
      [p.stageMuted, null],
    ];
    assert.deepEqual(cases.map((c) => node([...c])), want.map(([color, spin]) => ({ color, spin })), name);
    const ratio = (color: string) => contrast(color, theme.surface0)!;
    for (const stage of ["deploy", "release"] as const) {
      const color = node([stage, "teal", false]).color;
      assert.ok(ratio(color) >= 4.5, `${name} ${stage} ${ratio(color).toFixed(2)}`);
    }
    assert.ok(ratio(p.stageMuted) < Math.min(ratio(p.dotMuted), ratio(p.mergedText)), `${name} 空段 ${ratio(p.stageMuted).toFixed(2)}`);
  }
});

test("立项段头跟着澄清会话：在跑转运行蓝；提问卡、待批准、停下未敲定回静态橙；同段另有等你、同需求挂收件箱是橙心蓝环；敲定迁出变空段灰", () => {
  const p = derivePalette(PASEO_THEMES.light);
  const clarify = (r: string) => ({ project: "p", req: r, step: null, code: "clarify", action: { id: "clarify", req: r }, blocking_steps: [] });
  const inbox = { project: "p", req: "r", step: null, code: "inbox-respond", action: { id: "inbox-respond", req: "r", inbox: "i1" }, blocking_steps: [] };
  const ask = { metadata: { "pg.ask": { v: 1, round: 1, title: "t", count: 2, project: "p", req: "r" } } };
  const head = (over: object | null, { other = false, held = false, confirmed = false } = {}) => {
    const waiting = confirmed ? [] : [clarify("r"), ...(held ? [inbox] : []), ...(other ? [clarify("q")] : [])];
    const promoteRow = (r: string) => row(r, "promote", { status_code: "waiting", action: { id: "clarify", req: r },
      waiting: waiting.filter((w) => w.req === r).map((w) => ({ code: w.code, action: w.action })) });
    const rows = confirmed ? [row("r", "develop", { status_code: "ready" })] : [promoteRow("r"), ...(other ? [promoteRow("q")] : [])];
    const input = layersInput({ requirements: [{ ...req("r", []), state: confirmed ? "clarified" : "to-clarify" }, { ...req("q", []), state: "to-clarify" }] });
    const data = layersSchema.parse({ ...input, rows, overview: { ...input.overview, waiting, waiting_count: waiting.length } });
    const snapshot = over ? live(agent("a", { labels: plugin("p", "clarify", { "pg.req": "r" }), ...over })) : live();
    const out = overlayLayers(data, liveIndex(snapshot, data));
    const byStage = stageRows(out.rows, "p");
    const dot = stageDot("promote", byStage.promote.rows, byStage.promote.rows.length);
    const working = !!stagesWorking(snapshot, "p", byStage, out.project_details[0]).promote;
    const node = stageNode("promote", dot, stageSpin("promote", dot, working), p);
    const r = byStage.promote.rows.find((x) => x.req === "r");
    return [dot, working, node.color === p.info ? "info" : node.color === p.warning ? "warning" : "muted", node.spin, r?.action?.id ?? null];
  };
  const running = { status: "running" as const };
  const cases: [string, ReturnType<typeof head>, ReturnType<typeof head>][] = [
    ["停在提问卡上（本轮还没收尾）", head({ ...running, ...ask }), ["orange", false, "warning", null, "reply"]],
    ["答完提问卡、会话在跑", head(running), ["blue", true, "info", "blue", null]],
    ["在跑但等批准", head({ ...running, pending: 1 }), ["orange", false, "warning", null, "clarify"]],
    ["同段另一条在等你澄清", head(running, { other: true }), ["orange", true, "warning", "blue", null]],
    ["同需求还挂着收件箱事项", head(running, { held: true }), ["orange", true, "warning", "blue", "inbox-respond"]],
    ["本轮结束没敲定", head({ status: "finished" }), ["orange", false, "warning", null, "clarify"]],
    ["空闲", head({ status: "idle" }), ["orange", false, "warning", null, "clarify"]],
    ["出错", head({ status: "error" }), ["orange", false, "warning", null, "clarify"]],
    ["没有会话", head(null), ["orange", false, "warning", null, "clarify"]],
    ["敲定拆好步、迁进开发段", head({ status: "finished" }, { confirmed: true }), ["hollow", false, "muted", null, null]],
  ];
  for (const [why, got, want] of cases) assert.deepEqual(got, want, why);
});

test("段在跑不算停在提问卡上的会话：单步细化会话带待答提问卡不转", () => {
  const input = layersInput({ requirements: [{ ...req("r", [step("s", "needs-details")]), state: "clarified" }] });
  const data = layersSchema.parse({ ...input, rows: [row("r", "develop", { status_code: "needs-details" })] });
  const detailing = (over: object) => live(agent("a", { status: "running", labels: plugin("p", "detail", { "pg.req": "r", "pg.step": "s" }), ...over }));
  const working = (snapshot: ReturnType<typeof live>) => !!stagesWorking(snapshot, "p", stageRows(data.rows, "p"), data.project_details[0]).develop;
  assert.equal(working(detailing({})), true);
  assert.equal(working(detailing({ metadata: { "pg.ask": { v: 1, round: 1, title: "t", count: 1, project: "p", req: "r" } } })), false);
});

test("立项段已敲定的零步需求写待细化，保留这条需求的细化动作", () => {
  const unsplit = stageRows([unsplitRow("export")], "p").promote.rows[0]!;
  const look = requirementRowStatus(unsplit);
  assert.equal(rowStatus(ZH, { ...unsplit, status_code: look.code ?? "" }), "待细化");
  assert.equal(rowStatus(EN, { ...unsplit, status_code: look.code ?? "" }), "Needs details");
  assert.deepEqual(unsplit.action, { id: "detail", req: "export" });
});

test("刚打开只有落地折着；上面各段都空、选中项在落地里时落地展开；点过的记住", () => {
  const open = (stage: TimelineStage, othersEmpty = false, holds = false, explicit?: boolean) =>
    foldState(explicit, { auto: stageAuto(stage, othersEmpty), holds }, null).open;
  assert.deepEqual(timelineStages({ no_deploy: false, no_release: true }).map((s) => open(s)), [true, true, true, true, false]);
  assert.deepEqual([open("deliver", true), open("deliver", false, true), open("develop", false, false, false), open("deliver", false, false, true)], [true, true, false, true]);
});

test("部署段入口卡第二行：有步留在部署段以外才写几步、在哪段（只在开发段写开发段，含立项、落地段写其他段），后一块是待部署清单；全在下方或一步都没有不写", () => {
  const cases: [string, number, number, RowStage[], string | null, string | null][] = [
    ["下方有整条需求、开发段另有步", 7, 3, ["develop"], "另有 3 步在开发段 · 待部署清单 ›", "3 more in Develop · Deploy list ›"],
    ["下方没有、全在开发段", 3, 3, ["develop"], "均在开发段 · 待部署清单 ›", "All in Develop · Deploy list ›"],
    ["含立项段", 4, 2, ["promote", "develop"], "另有 2 步在其他段 · 待部署清单 ›", "2 more in other stages · Deploy list ›"],
    ["全在落地段（需求页已归档）", 1, 1, ["deliver"], "均在其他段 · 待部署清单 ›", "All in other stages · Deploy list ›"],
    ["全在下方", 4, 0, [], null, null],
    ["多仓只合了部分分支", 0, 0, [], null, null],
  ];
  for (const [what, total, outside, outside_stages, zh, en] of cases)
    assert.deepEqual(
      [ZH, EN].map((i18n) => deploySource(i18n, { total, outside, outside_stages })?.join(" ") ?? null),
      [zh, en],
      what,
    );
  assert.equal(EN.t("project.deployElsewhere.moreDevelop", { count: 1 }), "1 more in Develop");
});


test("侧栏「项目」行尾按阶段数进行中、等回话：本轮结束和空闲不数，子会话不重算，开发、部署算过的不再算进规划，终端步、命令行部署照 pg", () => {
  const run = { status: "running" } as const;
  const board = (detail: object = {}, deploying = false): Layers =>
    layersSchema.parse({
      ...layersInput({ requirements: [req("r", [step("going", "in-progress"), step("done", "completed")])], ...detail }),
      overview: { dates: [], waiting_count: 0, projects: [{ id: "p", name: "P", deploying }], other_projects: [], waiting: [] },
    });
  const running = (over: object = {}) => board({ requirements: [req("r", [step("going", "in-progress", { running: true, ...over })])] });
  // 每类 [进行中, 等回话]，没写的是 [0, 0]
  type Want = Partial<Record<RunStage, [number, number]>>;
  const zero: Want = {};
  const tallies = (now: ReturnType<typeof live> | typeof NOT_READY, data: Layers | undefined) => {
    const t = stageTallies(runningStageItems(now, data));
    return Object.fromEntries(RUN_STAGES.filter((s) => t[s].total).map((s) => [s, [t[s].running, t[s].waiting]]));
  };
  const started = (over: object = {}) => plugin("p", "start", { "pg.step": "going", ...over });
  const child = agent("child", { status: "running" });
  const ask = { "pg.ask": { v: 1, round: 1, title: "问", count: 1, project: "p" } };
  const inline = { "pg.advance.deploy": { inline: true, inProgress: true } };
  const advance = plugin("p", "plan", { "pg.mode": "advance" });
  const cases: [string, ReturnType<typeof live> | typeof NOT_READY, Layers, Want][] = [
    ["没有会话、没在跑的", live(), board(), zero],
    ["快照没到：规划不数，开发、部署照 pg", NOT_READY, running(), { develop: [1, 0] }],
    ["规划几类在跑都算（立项、澄清、细化、复盘、维护）", live(
      agent("a", { ...run, labels: plugin("p", "promote") }),
      agent("b", { ...run, labels: plugin("p", "clarify", { "pg.req": "r" }) }),
      agent("c", { ...run, labels: plugin("p", "detail", { "pg.req": "r", "pg.step": "going" }) }),
      agent("d", { ...run, labels: plugin("p", "review") }),
      agent("e", { ...run, labels: plugin("p", "initial-commit") }),
    ), board(), { promote: [5, 0] }],
    ["等批准、停在提问卡上（在跑也算）、子会话等批准的规划算等回话；空闲、本轮结束、出错的不算", live(
      agent("a", { ...run, pending: 1, labels: plugin("p", "plan") }),
      agent("b", { metadata: ask, labels: plugin("p", "clarify") }),
      agent("c", { ...run, metadata: ask, labels: plugin("p", "clarify") }),
      agent("d", { labels: plugin("p", "group") }),
      agent("e", { attention: true, labels: plugin("p", "triage") }),
      agent("f", { status: "error", labels: plugin("p", "detail") }),
      agent("g", { subagents: { running: false, waitingId: "child" }, labels: plugin("p", "promote") }),
      agent("h", { ...run, labels: plugin("p", "promote") }),
    ), board(), { promote: [1, 4] }],
    ["手动开、停在提问卡上、问的项目在看板上的会话算规划等回话；问别的项目的不算", live(
      agent("m", { metadata: ask }),
      agent("n", { metadata: { "pg.ask": { ...ask["pg.ask"], project: "gone" } } }),
    ), board(), { promote: [0, 1] }],
    ["自动推进空闲等回调不算，在跑才算规划", live(agent("a", { labels: advance }), agent("b", { ...run, labels: advance })), board(), { promote: [1, 0] }],
    ["不在看板上的项目、认不得的种类、手动开没对上的不算", live(
      agent("a", { ...run, labels: plugin("gone", "plan") }),
      agent("b", { ...run, labels: plugin("p", "chat") }),
      agent("c", run),
    ), board(), zero],
    ["pg 记在需求上的手动规划会话算规划，等批准算等回话", live(agent("m", run), agent("w", { ...run, pending: 1 })),
      board({ requirements: [{ ...req("r", []), sessions: [paseo("m"), paseo("w")] }] }), { promote: [1, 1] }],
    ["主会话在跑的步一步算一个，子会话已折进父会话", live(agent("s", { ...run, labels: started(), subagents: { running: true } })), running(), { develop: [1, 0] }],
    ["已开工的步主会话等批准、停在提问卡上算等回话，空闲的不算", live(agent("s", { ...run, pending: 1, labels: started() })), board(), { develop: [0, 1] }],
    ["已开工的步主会话停在提问卡上", live(agent("s", { metadata: ask, labels: started() })), board(), { develop: [0, 1] }],
    ["已开工的步主会话空闲", live(agent("s", { labels: started() })), board(), zero],
    ["没对上 Paseo 会话的终端步照 pg 在跑", live(), running(), { develop: [1, 0] }],
    ["开工会话在跑、pg 还没认成开工的步也算，同一步两个会话算一个，有一个等回话就算等回话", live(
      agent("s1", { ...run, labels: plugin("p", "start", { "pg.step": "next" }) }),
      agent("s2", { ...run, labels: plugin("p", "reassign", { "pg.step": "next" }) }),
      agent("t1", { ...run, labels: plugin("p", "start", { "pg.step": "other" }) }),
      agent("t2", { ...run, pending: 1, labels: plugin("p", "reassign", { "pg.step": "other" }) }),
    ), board(), { develop: [1, 1] }],
    ["独立部署会话在跑：部署一个，不算进规划", live(agent("d", { ...run, labels: plugin("p", "deploy") })), board(), { deploy: [1, 0] }],
    ["顺手部署的推进会话算部署、不算规划", live(agent("a", { ...run, labels: advance, metadata: inline })), board(), { deploy: [1, 0] }],
    ["部署会话等批准：算部署等回话，不算规划", live(agent("d", { ...run, pending: 1, labels: plugin("p", "deploy") })), board({}, true), { deploy: [0, 1] }],
    ["顺手部署的推进会话等批准：算部署等回话", live(agent("a", { ...run, pending: 1, labels: advance, metadata: inline })), board(), { deploy: [0, 1] }],
    ["命令行部署（没对上 Paseo 部署会话）照 pg 的 deploying", live(), board({}, true), { deploy: [1, 0] }],
    ["对上过、已结束的部署会话：不再照 pg 转", live(), board({ deploy_sessions: [paseo("gone")] }, true), zero],
    ["不部署的项目不数部署", live(agent("d", { ...run, pending: 1, labels: plugin("p", "deploy") })), board({ no_deploy: true }, true), zero],
  ];
  for (const [name, now, data, want] of cases) assert.deepEqual(tallies(now, data), want, name);
  assert.deepEqual(tallies(live(agent("a", { ...run, labels: plugin("p", "plan") })), undefined), zero, "看板数据还没到");

  // 等回话的那条：提问卡记题数，等批准 null；点了跳哪（子会话等批准直达子会话，子会话不在了回主会话）
  const jumps: [string, ReturnType<typeof live>, object][] = [
    ["提问卡", live(agent("a", { metadata: ask, labels: plugin("p", "clarify") })), { agentId: "a", waiting: true, askCount: 1, jumpAgentId: "a" }],
    ["自己等批准", live(agent("a", { ...run, pending: 1, labels: plugin("p", "clarify") })), { agentId: "a", waiting: true, askCount: null, jumpAgentId: "a" }],
    ["子会话等批准", { ...live(agent("a", { subagents: { running: false, waitingId: "child" }, labels: plugin("p", "clarify") })), allAgents: live(child).agents },
      { agentId: "a", waiting: true, askCount: null, jumpAgentId: "child" }],
    ["子会话已不在", live(agent("a", { subagents: { running: false, waitingId: "child" }, labels: plugin("p", "clarify") })), { agentId: "a", waiting: true, askCount: null, jumpAgentId: "a" }],
    ["在跑", live(agent("a", { ...run, labels: plugin("p", "clarify") })), { agentId: "a", waiting: false, askCount: null, jumpAgentId: "a" }],
  ];
  for (const [name, now, want] of jumps) {
    const [item] = runningStageItems(now, board()).promote;
    assert.deepEqual({ agentId: item?.agentId, waiting: item?.waiting, askCount: item?.askCount, jumpAgentId: item?.jumpAgentId }, want, name);
  }

  // 菜单里每条：跳哪个会话（终端运行没有），点了去看板哪，规划的任务类型、部署的顺手部署
  const pick = (now: ReturnType<typeof live>, data: Layers) =>
    RUN_STAGES.flatMap((stage): RunItem[] => runningStageItems(now, data)[stage]).map((item) => {
      const { stage, agentId, terminal, target } = item;
      const extra = item.stage === "promote" || item.stage === "release" ? { task: item.task } : item.stage === "deploy" ? { inline: item.inline } : { step: item.step, req: item.req };
      return { stage, agentId, terminal, target, ...extra };
    });
  const going = { kind: "step", project: "p", step: "going", req: "r" } as const;
  const items: [string, ReturnType<typeof live>, Layers, object[]][] = [
    ["终端步：没有会话，去步骤详情", live(), running(), [{ stage: "develop", agentId: null, terminal: true, target: going, step: "going", req: "r" }]],
    ["主会话在跑的步", live(agent("s", { ...run, labels: plugin("p", "start", { "pg.step": "going" }) })), running(), [
      { stage: "develop", agentId: "s", terminal: false, target: going, step: "going", req: "r" },
    ]],
    ["pg 还没认成开工的步归零碎修补", live(agent("s1", { ...run, labels: plugin("p", "start", { "pg.step": "next" }) })), board(), [
      { stage: "develop", agentId: "s1", terminal: false, target: { ...going, step: "next", req: FIXES }, step: "next", req: FIXES },
    ]],
    ["命令行部署：没有会话，去待部署清单", live(), board({}, true), [{ stage: "deploy", agentId: null, terminal: true, target: { kind: "deploy", project: "p" }, inline: false }]],
    ["顺手部署", live(agent("a", { ...run, labels: advance, metadata: inline })), board(), [
      { stage: "deploy", agentId: "a", terminal: false, target: { kind: "deploy", project: "p" }, inline: true },
    ]],
    ["规划会话照场景、标签认任务和去处；手动的去 pg 记的需求", live(
      agent("o", { ...run, labels: plugin("p", "plan", { "pg.mode": "organize" }) }),
      agent("c", { ...run, labels: plugin("p", "clarify", { "pg.req": "r" }) }),
      agent("m", run),
    ), board({ requirements: [{ ...req("r", []), sessions: [paseo("m")] }] }), [
      { stage: "promote", agentId: "o", terminal: false, target: { kind: "project", project: "p" }, task: "organize" },
      { stage: "promote", agentId: "c", terminal: false, target: { kind: "req", project: "p", req: "r" }, task: "clarify" },
      { stage: "promote", agentId: "m", terminal: false, target: { kind: "req", project: "p", req: "r" }, task: null },
    ]],
  ];
  for (const [name, now, data, want] of items) assert.deepEqual(pick(now, data), want, name);
});
