// 配发布方式会话（configure-release）、发布会话（release）各处都认、项目数据页两块交付记录的显示条件、自动推进从不发布。跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import { layersSchema } from "../shared/board.ts";
import { gardenSvg } from "../shared/garden-icons.ts";
import { toolNeed } from "../shared/hosttools.ts";
import { cellOf } from "../shared/modes.ts";
import { deliveryRecords, releaseChip } from "../client/delivery-records.ts";
import { runningStageItems } from "../client/live.ts";
import { liveIndex, overlayLayers } from "../client/overlay.ts";
import { RELEASE } from "../client/release-list.ts";
import { runRow } from "../client/runs-store.ts";
import { headerLook, sessionBadge } from "../client/session-badge.ts";
import { findTarget, promptFor, type Target } from "../server/guard.ts";
import { canAsk } from "../server/question-scope.ts";
import { agent, layersInput, live, plugin, step } from "./fixtures.mts";
import { EN, ZH } from "./i18n.mts";
import { setup } from "./planner-setup.mts";

const releasing = { no_release: false, release_auto: true, release_list: { total: 1, outside: 0, outside_stages: [],
  groups: [{ req: null, title: null, stage: "release", steps: [{ req: null, step: "rel", name: "rel" }] }] } };
const board = (detail: object = {}) => layersSchema.parse(layersInput({ ...releasing, ...detail }));
const kind = plugin("p", "configure-release");
const pick = { provider: "claude", model: "haiku", effort: "low" };
const place = { plan: "/plan", root: "/p", readFirst: { deploy: ["RELEASE.md"], plan: ["planning.md"], release: ["docs/ship.md"] } };

test("配发布方式：模型表格、提问卡、标题跟 pgtool 认的一致、没等你配置也能派、开场白；配部署方式补本机和共享", () => {
  const data = board();
  const zh = { ...data, projects: [{ ...data.projects[0]!, language: "zh" as const }] };
  const target = (d: typeof data, k: "configure" | "configure-release") => findTarget(d, { kind: k, project: "p" }) as Target;
  assert.deepEqual([cellOf("configure-release"), toolNeed("configure-release", null, false)?.tools, canAsk({ labels: kind, background: false, purpose: "interactive" }),
    target(zh, "configure-release").title, target(data, "configure-release").title], ["deploy", ["pg_ask", "pg_ask_resolve"], true, "P 配发布方式", "P release setup"]);
  const text = promptFor("configure-release", target(data, "configure-release"), pick, place);
  for (const want of [/“Setting the release method”/, /`pg release mode show`/, /`pg release target set`/, /never publishes/, /RELEASE\.md/]) assert.match(text, want);
  const banner = layersSchema.parse({ ...data, rows: [{ stage: null, status_code: "waiting", action: { id: "configure" }, project: "p", kind: "configure" }] });
  assert.match(promptFor("configure", target(banner, "configure"), pick, place), /`pg deploy mode set … --local`.*`--shared`/);
});

test("发布：落部署与发布格、能提问卡、标题「P 发布」；没开发布或清单空不派；开场白照方式指到 release.md 那一节、读 read_first.release", () => {
  const data = board();
  const zh = { ...data, projects: [{ ...data.projects[0]!, language: "zh" as const }] };
  const target = (d: typeof data) => findTarget(d, { kind: "release", project: "p" });
  assert.deepEqual([cellOf("release"), toolNeed("release", null, false)?.tools, canAsk({ labels: plugin("p", "release"), background: false, purpose: "interactive" }),
    (target(zh) as Target).title, (target(data) as Target).title], ["deploy", ["pg_ask", "pg_ask_resolve"], true, "P 发布", "P release"]);
  for (const over of [{ no_release: true }, { release_list: { total: 0, outside: 0, outside_stages: [], groups: [] } }])
    assert.equal((target(board(over)) as { code?: string }).code, "release-not-needed");
  for (const [auto, want, not] of [[true, /“Automatic release session”.*`pg release --dry-run`/, /status/], [false, /“Manual release session”.*`pg release status`/, /dry-run/]] as const) {
    const text = promptFor("release", target(board({ release_auto: auto })) as Target, pick, place);
    for (const re of [want, /references\/release\.md/, /docs\/ship\.md/]) assert.match(text, re);
    assert.doesNotMatch(text, not);
    assert.doesNotMatch(text, /RELEASE\.md|planning\.md/);
  }
});

test("徽标是精简五瓣花、落到项目页，侧栏进行中算发布一类；已部署的步算已合并之后，不再报橙", () => {
  const data = board();
  const a = agent("r", { labels: kind, status: "running" });
  const badge = sessionBadge(a, data, [a]);
  const items = runningStageItems(live(a), data);
  assert.deepEqual([badge?.role, badge?.icon.svg, badge?.task, badge?.target, items.promote.length, items.release.map((i) => i.agentId)],
    ["release", gardenSvg("blossom", "currentColor", { compact: true }), "configureRelease", { kind: "project", project: "p" }, 0, ["r"]]);
  assert.deepEqual([ZH, EN].map((i18n) => runRow(i18n, items.release[0]!, data, "P").title), ["发布配置", "Release setup"]);
  for (const [state, tone] of [["deployed", "success"], ["merged", "success"], ["in-progress", "warning"]] as const) {
    const stepped = board({ fixes: { count: 1, steps: [step("s", state, { mark: "stopped-unmerged" })] } });
    const s = agent("s", { labels: plugin("p", "start", { "pg.step": "s" }) });
    assert.equal(sessionBadge(s, stepped, [s])?.tone, tone, state);
  }
  // 发布会话：同一朵花，去待发布清单，侧栏一行写「待发布清单」；发完清单空了去项目页
  const r = agent("rel", { labels: plugin("p", "release"), status: "running" });
  const shipping = runningStageItems(live(r), data).release[0]!;
  assert.deepEqual([sessionBadge(r, data, [r])?.role, shipping.target, runRow(ZH, shipping, data, "P").title, headerLook(ZH, sessionBadge(r, data, [r])!, data).label],
    ["release", { kind: "req", project: "p", req: RELEASE }, "待发布清单", "待发布"]);
  const empty = board({ release_list: { total: 0, outside: 0, outside_stages: [], groups: [] } });
  assert.deepEqual([sessionBadge(r, empty, [r])?.target, sessionBadge(r, empty, [r])?.task], [{ kind: "project", project: "p" }, "release"]);
});

test("项目数据页：部署记录照项目开没开部署，发布记录不发布时只留入口不列记录", () => {
  const rel = { repo: "app", target: "app", primary: true, tag: "v1.2", version: "v1.2", at: 1, steps: ["a"] };
  for (const [no_deploy, no_release, want] of [[false, true, { deploys: true, releases: null }], [true, false, { deploys: false, releases: [rel] }]] as const)
    assert.deepEqual(deliveryRecords({ no_deploy, no_release, releases: [rel] }), want);
  assert.deepEqual([releaseChip(rel), releaseChip({ ...rel, target: "sdk" })], ["v1.2", "sdk v1.2"]);
});

test("发布设为自动、又有待发布：不进等你处理，pg_deploy 照样拒、只部署待部署的步，从不派发布会话；点了才派，打 pg.kind", async () => {
  const data = board();
  assert.equal(overlayLayers(data, liveIndex(live(), data)).overview.waiting_count, 0);
  const advance = (timing: string, over: object) => {
    const f = setup();
    Object.assign(f.planner.labels, { "pg.autodeploy": "1", "pg.autodeploy-timing": timing });
    Object.assign(f.deploy, { detail: releasing, ...over });
    return f;
  };
  for (const [timing, auto, code] of [["end", true, "deploy-not-needed"], ["asap", true, "autodeploy-not-ready"], ["end", false, "autodeploy-not-available"]] as const) {
    const f = advance(timing, { auto });
    f.state.beforeMetadata = () => assert.fail("refusal must not write an attempt");
    assert.equal((await f.run("pg_deploy", { action: "start" })).error?.code, code, `${timing} ${auto}`);
  }
  const f = advance("end", { board: "deploy", groups: [{ req: null, title: null, stage: "deploy", steps: [{ req: null, step: "dep", name: "dep" }] }] });
  assert.deepEqual((await f.run("pg_deploy", { action: "start" })).deploy?.pending, ["dep"]);
  assert.deepEqual(f.creates.map((c) => c.input.labels?.["pg.kind"]).filter((k) => k === "release"), []);
  for (const kind of ["configure-release", "release"] as const) {
    assert.equal((await f.click({ kind })).ok, true);
    const { labels, prompt } = f.creates.at(-1)!.input;
    assert.deepEqual([labels?.["pg.kind"], labels?.["pg.key"], prompt?.includes("references/release.md")], [kind, `${kind}:p`, true]);
  }
});
