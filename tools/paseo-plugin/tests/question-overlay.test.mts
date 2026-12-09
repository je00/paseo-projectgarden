// 看板叠上停在提问卡上的会话（client/overlay.ts askingWaiting、askingRow；client/live.ts askOf、sessionLook）：
// 「待你处理」多一件「等你回话」，冲的需求行改成等你、写「待答 N 题 + 会话名」，探路定的六处打架的定法。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Layers, layersSchema } from "../shared/board.ts";
import { sessionLook } from "../client/live.ts";
import { liveIndex, overlayLayers } from "../client/overlay.ts";
import { isProjectReply } from "../client/sections.ts";
import { agent, layersInput, live, paseo, plugin, req, row, step } from "./fixtures.mts";

const ask = (round: number, count: number, extra: Record<string, string> = {}) => ({
  metadata: { "pg.ask": { v: 1, round, title: `Round ${round}`, count, project: "p", ...extra } },
});
const clarify = (r: string) => ({ project: "p", req: r, step: null, code: "clarify", action: { id: "clarify", req: r }, blocking_steps: [] });
const deploy = { project: "p", req: null, step: null, code: "deploy", action: { id: "deploy" }, blocking_steps: [] };

function board(waiting: object[], rows = [row("r", "promote", { status_code: "waiting", action: { id: "clarify", req: "r" }, waiting: [{ code: "clarify", action: { id: "clarify", req: "r" } }] })]): Layers {
  const input = layersInput({ requirements: [{ ...req("r", []), state: "to-clarify" }, { ...req("d", [step("s", "ready")]), state: "clarified", sessions: [paseo("a", "record", 2)] }] });
  return layersSchema.parse({
    ...input,
    rows,
    overview: { ...input.overview, waiting, waiting_count: waiting.length, projects: [{ id: "p", name: "P", waiting_count: waiting.length }] },
  });
}

const view = (data: Layers, ...agents: Parameters<typeof live>) => overlayLayers(data, liveIndex(live(...agents), data));

describe("待你处理里的「等你回话」", () => {
  test("冲的需求 pg 给了「等你澄清」：原位换成这件，总数不变；带上会话、题数和轮次标题", () => {
    const out = view(board([deploy, clarify("r")]), agent("a", { title: "Clarify r", labels: plugin("p", "clarify", { "pg.req": "r" }), ...ask(2, 3, { req: "r" }) }));
    assert.deepEqual(out.overview.waiting.map((w) => w.code), ["deploy", "reply"]);
    assert.equal(out.overview.waiting_count, 2);
    assert.equal(out.overview.projects[0]!.waiting_count, 2);
    const reply = out.overview.waiting[1]!;
    assert.deepEqual(reply.ask, { agent: "a", count: 3, title: "Round 2", session: "Clarify r" });
    assert.deepEqual(reply.action, { id: "reply", req: "r", session_id: "a", session: "Clarify r" });
  });

  test("没挂需求的会话：排在最前、不改任何行，也不当成上线会话的回话", () => {
    const data = board([deploy]);
    const out = view(data, agent("m", ask(1, 2)));
    assert.deepEqual(out.overview.waiting.map((w) => [w.code, w.req]), [["reply", null], ["deploy", null]]);
    assert.equal(isProjectReply(out.overview.waiting[0]!), false);
    assert.deepEqual(out.rows, data.rows);
  });

  test("同一会话还有待批准：只出一件；看板上没有的项目、认不出的摘要不出", () => {
    const out = view(
      board([]),
      agent("a", { pending: 1, ...ask(1, 2, { req: "r" }) }),
      agent("x", { metadata: { "pg.ask": { v: 1, round: 1, title: "t", count: 1, project: "elsewhere" } } }),
      agent("y", { metadata: { "pg.ask": { v: 2 } } }),
    );
    assert.deepEqual(out.overview.waiting.map((w) => w.ask?.agent), ["a"]);
  });

  test("待答没了原样返回", () => {
    const data = board([clarify("r")]);
    assert.equal(view(data, agent("a")), data);
  });
});

describe("需求行", () => {
  test("待澄清的行：改成等你、动作是回话，去掉「等你澄清」，带上 ask", () => {
    const out = view(board([clarify("r")]), agent("a", { title: "Clarify r", ...ask(1, 3, { req: "r" }) }));
    const r = out.rows.find((x) => x.req === "r")!;
    assert.equal(r.status_code, "waiting");
    assert.equal(r.action?.id, "reply");
    assert.deepEqual(r.waiting.map((w) => w.code), ["reply"]);
    assert.deepEqual(r.ask, { agent: "a", count: 3, title: "Round 1", session: "Clarify r" });
  });

  test("细化中的行：先挪回立项段，再落在等你", () => {
    const rows = [row("d", "develop", { status_code: "ready", action: { id: "start", step: "s" } })];
    const data = board([], rows);
    const detailing = { status: "running", turnAt: 1000, labels: plugin("p", "detail", { "pg.req": "d" }), ...ask(1, 2, { req: "d" }) };
    const r = view(data, agent("a", detailing)).rows[0]!;
    assert.deepEqual([r.stage, r.status_code, r.action?.id, r.session_id], ["promote", "waiting", "reply", "a"]);
  });
});

describe("澄清会话在跑时收起「等你澄清」", () => {
  const clarifier = (over: object) => agent("a", { title: "Clarify r", labels: plugin("p", "clarify", { "pg.req": "r" }), ...over });
  const inbox = { project: "p", req: "r", step: null, code: "inbox-done", action: { id: "inbox-done", req: "r", inbox: "i1" }, blocking_steps: [] };
  const heldRow = row("r", "promote", { status_code: "waiting", action: { id: "clarify", req: "r" },
    waiting: [{ code: "clarify", action: { id: "clarify", req: "r" } }, { code: "inbox-done", action: inbox.action }] });
  // [为什么, 会话改哪些, 收件箱挂没挂, 期望总览等你的事, 期望行状态、动作、会话]
  const cases: [string, object, boolean, string[], [string, string | null, string | null | undefined]][] = [
    ["在跑：总览、项目角标不算，行写澄清中", { status: "running" }, false, ["deploy"], ["clarifying", null, "a"]],
    ["在跑、同需求挂着收件箱：只收澄清，行照等你、按钮换成收件箱", { status: "running" }, true, ["deploy", "inbox-done"], ["waiting", "inbox-done", undefined]],
    ["在跑但自己等批准", { status: "running", pending: 1 }, false, ["deploy", "clarify"], ["waiting", "clarify", undefined]],
    ["在跑但子会话等批准", { status: "running", subagents: { running: false, waitingId: "child" } }, false, ["deploy", "clarify"], ["waiting", "clarify", undefined]],
    ["在跑又发了提问卡", { status: "running", ...ask(2, 1, { req: "r" }) }, false, ["deploy", "reply"], ["waiting", "reply", "a"]],
    ["本轮结束没敲定", { status: "finished" }, false, ["deploy", "clarify"], ["waiting", "clarify", undefined]],
    ["空闲", { status: "idle" }, false, ["deploy", "clarify"], ["waiting", "clarify", undefined]],
    ["出错", { status: "error" }, false, ["deploy", "clarify"], ["waiting", "clarify", undefined]],
  ];
  for (const [why, over, held, waiting, [status, action, session]] of cases)
    test(why, () => {
      const out = view(board(held ? [deploy, clarify("r"), inbox] : [deploy, clarify("r")], held ? [heldRow] : undefined), clarifier(over), agent("child"));
      assert.deepEqual(out.overview.waiting.map((w) => w.code), waiting);
      assert.equal(out.overview.waiting_count, waiting.length);
      assert.equal(out.overview.projects[0]!.waiting_count, waiting.length);
      const r = out.rows.find((x) => x.req === "r")!;
      assert.deepEqual([r.status_code, r.action?.id ?? null, r.session_id], [status, action, session]);
      if (status === "clarifying") assert.deepEqual(r.waiting, []);
    });
});

test("会话子行：带待答摘要的算等你（liveState 本身不改）", () => {
  assert.equal(sessionLook(live(agent("a", ask(1, 1))), "a")?.state, "wait");
  assert.equal(sessionLook(live(agent("a")), "a")?.state, "idle");
});
