// 项目「部署中」在看板上怎么认、怎么画（client/sections.ts）：协议兼容旧版 pg、图标条小图标右下角亮青点、
// 项目栏按项目算的行（部署行进「部署」段首行，配置行成提示条）、能跳会话和只读两种、部署会话等你回话、步骤详情「正在部署」。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { ADVANCE_DEPLOY, ADVANCE_DONE, layersSchema, type Row, sessionConflict, sessionReservation, stepDataSchema } from "../shared/board.ts";
import { coarseChanged, deployLinked, heldBy, planRunning } from "../client/live.ts";
import {
  deployJump,
  deployListIn,
  isProjectReply,
  mergedNow,
  nowCell,
  projectRows,
  projectRowStatus,
  stepWaitingShown,
} from "../client/sections.ts";
import { FIXES } from "../client/words.ts";
import { agent, layersInput, live, plugin } from "./fixtures.mts";
import { EN, ZH } from "./i18n.mts";

function row(over: Partial<Row>): Row {
  return { stage: "deploy", status_code: "waiting", action: null, project: "a", kind: "deploy", title: "", waiting: [], ...over };
}

const layers = (overviewProject: object, rows: object[] = []) => ({
  projects: [{ id: "a", name: "A" }],
  rows,
  overview: { dates: [], waiting_count: 0, projects: [overviewProject], other_projects: [], waiting: [] },
  project_details: [],
});

describe("协议：部署中的字段", () => {
  test("旧版 pg 没给 deploying：总览项目、步骤详情都当没在部署", () => {
    const parsed = layersSchema.parse(layers({ id: "a", name: "A" }));
    assert.equal(parsed.overview.projects[0]!.deploying, false);
    assert.equal(stepDataSchema.shape.deploying.parse(undefined), false);
  });
  test("新版 pg 给的 deploying、部署中行的 session_id 原样收下；命令行部署时 session_id 没有或是 null", () => {
    const parsed = layersSchema.parse(
      layers({ id: "a", name: "A", deploying: true }, [
        { stage: "deploy", kind: "deploy", status_code: "deploying", action: null, project: "a", title: "", session_id: "s-1" },
        { stage: "deploy", kind: "deploy", status_code: "deploying", action: null, project: "a", title: "", session_id: null },
      ]),
    );
    assert.equal(parsed.overview.projects[0]!.deploying, true);
    assert.equal(parsed.rows[0]!.session_id, "s-1");
    assert.equal(parsed.rows[1]!.session_id, null);
  });
});

describe("协议：待部署清单 deploy_list", () => {
  const cases: { name: string; expect: { total: number; outside: number; groups: { req: string | null; stage: string; steps: unknown[] }[] } }[] =
    JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/layers.json", import.meta.url), "utf8")).deploy_list;
  test("旧版 pg 没给 deploy_list：当全空", () => {
    const parsed = layersSchema.parse(layersInput({ deploy_list: undefined }));
    assert.deepEqual(parsed.project_details[0]!.deploy_list, { total: 0, outside: 0, outside_stages: [], groups: [] });
  });
  // 左栏、时间轴入口卡、待部署清单、待你处理、部署确认弹框、步骤详情都经 deployListIn 读这一份（唯一出处的源码断言在 project-layout.test）
  for (const { name, expect } of cases)
    test(`规范夹具「${name}」：插件读得进；总数等于各组步数之和，部署段以外的步数照组的段，零碎修补那组键是 FIXES，左栏有步才写待部署`, () => {
      const list = deployListIn(layersSchema.parse(layersInput({ deploy_list: expect })).project_details[0]);
      const count = (groups: typeof list.groups) => groups.reduce((n, g) => n + g.steps.length, 0);
      assert.equal(list.total, expect.total);
      assert.equal(count(list.groups), list.total);
      assert.equal(count(list.groups.filter((g) => g.stage !== "deploy")), list.outside);
      assert.deepEqual(list.groups.map((g) => g.req), expect.groups.map((g) => g.req ?? FIXES));
      assert.equal(projectRowStatus({ running_count: 0, deploying: false, zero_commit: false }, list.total), list.total ? "toDeploy" : null);
    });
});

describe("图标条小图标右下角的点、窄栏状态块", () => {
  test("有步在做照旧蓝（一步浅、两步以上深），部署不改它", () => {
    assert.equal(nowCell({ running_count: 1, deploying: true }), "light");
    assert.equal(nowCell({ running_count: 3, deploying: true }), "deep");
  });
  test("没步在做、在部署亮青；都没有不画", () => {
    assert.equal(nowCell({ running_count: 0, deploying: true }), "deploying");
    assert.equal(nowCell({ deploying: true }), "deploying");
    assert.equal(nowCell({ running_count: 0, deploying: false }), "idle");
  });
});

describe("项目栏：按项目算的行放哪", () => {
  const req = row({ kind: "requirement", stage: "develop", status_code: "ready", req: "r" });
  test("部署行（部署中、等你部署、部署会话等你回话）是「部署」段首行，配置行是正文顶上的提示条", () => {
    const deploying = row({ status_code: "deploying", session_id: "s-1" });
    const configure = row({ kind: "configure", stage: null, action: { id: "configure" } });
    assert.deepEqual(projectRows([req, deploying, configure]), { configure, deploy: deploying });
    const wait = row({ action: { id: "deploy" } });
    const reply = row({ action: { id: "reply", session: "部署", session_id: "s-2" } });
    assert.deepEqual(projectRows([wait, req]), { configure: undefined, deploy: wait });
    assert.deepEqual(projectRows([reply]), { configure: undefined, deploy: reply });
  });
  test("没配置、没部署的事：两样都没有", () => {
    assert.deepEqual(projectRows([req]), { configure: undefined, deploy: undefined });
  });
});

describe("部署中能不能跳到会话", () => {
  test("插件派的部署会话在跑：开它（压过 pg 给的会话号）", () => {
    assert.deepEqual(deployJump({ session_id: "s-1" }, { agentId: "ag-1" }), { agentId: "ag-1" });
  });
  test("只有 pg 给的会话号：照会话号找", () => {
    assert.deepEqual(deployJump({ session_id: "s-1" }, undefined), { sessionId: "s-1" });
  });
  test("命令行在跑部署命令：没处可跳，只显示状态", () => {
    assert.equal(deployJump({ session_id: null }, undefined), null);
    assert.equal(deployJump(undefined, undefined), null);
  });
});

test("推进会话只在顺手部署进行中且仍在跑或等回话时占用本项目部署入口", () => {
  const metadata = { [ADVANCE_DEPLOY]: { inline: true, inProgress: true } };
  const planner = agent("advance", { labels: plugin("p", "plan", { "pg.mode": "advance" }), metadata, status: "running" });
  const deploy = sessionReservation({ kind: "deploy", project: "p" });
  const other = sessionReservation({ kind: "deploy", project: "q" });
  const start = sessionReservation({ kind: "start", project: "p", step: "work" });
  for (const [over, active] of [
    [{}, true], [{ status: "idle", pending: 1 }, true], [{ status: "idle" }, false],
    [{ status: "error", pending: 1 }, false], [{ status: "closed", subagents: { running: true } }, false],
    [{ archivedAt: "archived" }, false], [{ metadata: { ...metadata, [ADVANCE_DONE]: true } }, false],
    [{ metadata: { [ADVANCE_DEPLOY]: { inline: true, inProgress: false } } }, false],
  ] as const) {
    const current = { ...planner, ...over };
    assert.equal(sessionConflict(deploy, current), active ? "session-running" : null, JSON.stringify(over));
    assert.equal(heldBy(live(current), deploy).holder?.agentId, active ? planner.id : undefined);
    assert.equal(deployLinked(live(current), "p", []).agents[0]?.id, active ? planner.id : undefined);
    assert.deepEqual([sessionConflict(other, current), sessionConflict(start, current)], [null, null]);
  }
  const outside = live({ ...planner, metadata: {} });
  assert.equal(planRunning(live(planner), "p")?.mode, "advance");
  assert.equal(coarseChanged(outside, live(planner), null), true);
  assert.equal(coarseChanged(live(planner), live({ ...planner, metadata: { [ADVANCE_DEPLOY]: { inline: true, inProgress: false } } }), null), true);
});

describe("部署会话等你回话", () => {
  const reply = { req: null, step: null, blocking_steps: [], action: { id: "reply", session_id: "s" } };
  test("不冲需求、不冲步的回话是按项目算的（部署会话）", () => {
    assert.equal(isProjectReply(reply), true);
  });
  test("做一步的会话等回话、等你部署都不算", () => {
    assert.equal(isProjectReply({ ...reply, step: "x" }), false);
    assert.equal(isProjectReply({ ...reply, action: { id: "deploy" } }), false);
  });
});

describe("步骤详情：已合并、正在部署", () => {
  test("在部署：写「正在部署」，不写合并日期", () => {
    assert.deepEqual(mergedNow(ZH, { merged_on: "2026-11-30", deploying: true }), { lead: "已合并", rest: "，正在部署。" });
    assert.deepEqual(mergedNow(EN, { merged_on: "2026-11-30", deploying: true }), { lead: "Merged", rest: ", deploying now." });
  });
  test("没在部署：照旧写哪天合进主干、还没部署", () => {
    assert.deepEqual(mergedNow(ZH, { merged_on: "2026-11-30", deploying: false }), { lead: "已合并", rest: "，11-\u206030 合进主干，还没部署。" });
    assert.deepEqual(mergedNow(ZH, { merged_on: null, deploying: false }), { lead: "已合并", rest: "，还没部署。" });
    assert.deepEqual(mergedNow(EN, { merged_on: "2026-11-30", deploying: false }), {
      lead: "Merged",
      rest: ", merged into main on Nov\u00a030, not deployed yet.",
    });
  });
  test("在部署不挂「等你部署」卡，别的待办照挂；没在部署全挂", () => {
    const deploy = { action: { id: "deploy" } };
    const done = { action: { id: "inbox-done" } };
    assert.deepEqual(stepWaitingShown([deploy, done], true), [done]);
    assert.deepEqual(stepWaitingShown([deploy, done], false), [deploy, done]);
  });
});
