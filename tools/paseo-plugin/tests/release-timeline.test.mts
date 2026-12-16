// 项目时间轴的发布段（client/sections.ts、progress-bars.ts、release-list.ts）：4/5/6 段、待发布入口卡和清单、四段条、落地行版本胶囊。
import assert from "node:assert/strict";
import { test } from "node:test";
import { layersSchema, type Release } from "../shared/board.ts";
import { liveIndex, overlayLayers } from "../client/overlay.ts";
import { barCounts, stepBarParts, tallyParts } from "../client/progress-bars.ts";
import { pillTip, pillVersion, RELEASE, releaseEntry, releaseListIn } from "../client/release-list.ts";
import { earlierCompleted, partName, projectProgress, requirementRowStatus, reqStillThere, stageDot, stageRows, stepNow, timelineStages, viewSteps } from "../client/sections.ts";
import { EN, ZH } from "./i18n.mts";
import { full, layersInput, live, req, row, step, stepData } from "./fixtures.mts";

const rel = (target: string, version: string | null, primary = false, repo = "app"): Release => ({ repo, target, primary, tag: version, version, at: null });
const BOTH = { no_deploy: false, no_release: false };
const list = (steps: { step: string; name: string; targets?: Release[] }[]) => ({ total: steps.length, outside: 0, outside_stages: [], groups: [{ req: "r", title: "R", stage: "release" as const, steps: steps.map((s) => ({ ...s, req: "r" })) }] });

test("时间轴按开关 4/5/6 段；发布段的行进发布段、青点、行写待发布", () => {
  const stages = [[true, true], [false, true], [true, false], [false, false]].map(([d, r]) => timelineStages({ no_deploy: d!, no_release: r! }).length);
  assert.deepEqual(stages, [4, 5, 5, 6]);
  assert.deepEqual(timelineStages(BOTH), ["ideas", "promote", "develop", "deploy", "release", "deliver"]);
  const rows = [row("a", "release", { status_code: "deployed" }), row("b", "release", { status_code: "merged" }), row("c", "deliver")];
  assert.deepEqual(stageRows(rows, "p").release.rows.map((r) => r.req), ["a", "b"]);
  assert.equal(stageDot("release", rows.slice(0, 2), 3), "teal");
  assert.deepEqual(requirementRowStatus(rows[0]!), { code: "to-release", tone: "teal", hover: false });
});

test("待发布入口卡：清单有步才画、写受影响目标；能当一栏选中；不产生等你处理", () => {
  assert.equal(releaseEntry(ZH, releaseListIn(full())), null);
  const detail = full({ ...BOTH, release_list: list([{ step: "s1", name: "S1", targets: [rel("cli", null), rel("web", null, true)] }, { step: "s2", name: "S2" }]) });
  assert.deepEqual(releaseEntry(ZH, releaseListIn(detail)), { head: "待发布：2 步", sub: ["目标：web · cli ·", "待发布清单 ›"] });
  assert.deepEqual(releaseEntry(EN, releaseListIn(detail))?.head, "To release: 2\u00a0steps");
  const data = { rows: [], overview: { waiting: [] }, project_details: [detail] };
  assert.deepEqual([reqStillThere(data, "p", RELEASE), viewSteps(data, "p", RELEASE)], [true, ["s1", "s2"]]);
  const parsed = layersSchema.parse({ ...layersInput(detail), rows: [row("r", "release", { status_code: "merged" })] });
  const out = overlayLayers(parsed, liveIndex(live(), parsed));
  assert.deepEqual([out.overview.waiting_count, out.rows.filter((r) => r.status_code === "waiting").length], [0, 0]);
});

test("进度条：只开一个阶段三段（等那一段并成 merged），双开四段（待发布、待部署分开），都不开合并算做完", () => {
  const steps = [step("l", "live"), step("d", "deployed", BOTH), step("m", "merged", BOTH), step("r", "merged", { no_deploy: true, no_release: false }), step("x", "ready")];
  const kinds = (mode: Parameters<typeof stepBarParts>[1]) => stepBarParts(steps, mode).map((p) => `${p.kind}:${p.count}`);
  assert.deepEqual(kinds(BOTH), ["done:1", "release:2", "deploy:1", "rest:1"]);
  assert.deepEqual(kinds({ no_deploy: true, no_release: false }), ["done:1", "merged:3", "rest:1"]);
  assert.deepEqual(kinds(true), ["done:3", "merged:1", "rest:1"]);
  const tally = { done: 1, merged: 2, release: 3, total: 8 };
  assert.deepEqual(tallyParts(tally, BOTH).map((p) => p.share * 8), [1, 3, 2, 2]);
  assert.deepEqual(barCounts(tally, { no_deploy: false, no_release: true }), { done: 1, merged: 5, total: 8 });
  assert.deepEqual(["done", "deploy", "release"].map((k) => partName(ZH, k as "done", BOTH)), ["已发布", "待部署", "待发布"]);
  const reqs = [{ ...req("a", [step("a1", "deployed", BOTH)]) }, { ...req("b", [step("b1", "merged", BOTH)]) }, { ...req("c", []), state: "live" }];
  const p = projectProgress({ ...BOTH, requirements: reqs });
  assert.deepEqual(p.kind === "reqs" && [p.reqs, p.steps], [{ done: 1, merged: 1, release: 1, total: 3 }, { done: 0, merged: 1, release: 1, total: 2 }]);
});

test("落地行版本：更早的行合成时带上版本；胶囊优先 pg 选的、再主目标、再头一个发了的；悬停列全部", () => {
  const done = { ...req("old", [step("o", "live", { completed_on: "2026-12-01" })]), state: "live", version: "v2", releases: [rel("web", "v2", true)] };
  assert.deepEqual(earlierCompleted(full({ requirements: [done] }), []).map((r) => [r.req, r.version, r.releases?.length]), [["old", "v2", 1]]);
  const releases = [rel("cli", "v1.0"), rel("web", "v2.1", true), rel("api", null, false, "srv")];
  assert.deepEqual([pillVersion("v9", releases), pillVersion(null, releases), pillVersion(null, [rel("cli", null), rel("b", "v3")]), pillVersion(null, [])], ["v9", "v2.1", "v3", null]);
  assert.equal(pillTip(ZH, releases), "app/cli v1.0 · app/web v2.1 · srv/api 待发布");
});

test("「现在」那句：已发布带版本、已部署等发布、只发布的已合并等发布", () => {
  const now = (state: string, over = {}) => stepNow(ZH, stepData("s", state, { ...BOTH, ...over }));
  assert.deepEqual(now("live", { completed_on: "2026-12-02", releases: [rel("web", "v2", true)] }).lead, "已发布");
  assert.match(now("live", { completed_on: "2026-12-02", releases: [rel("web", "v2", true)] }).rest, /随 v2 发布/);
  assert.deepEqual(now("deployed", { deployed_on: "2026-12-02" }).rest, "：12-⁠02 部署，还没发布。");
  assert.deepEqual(now("merged", { no_deploy: true }).rest, "，还没发布。");
});
