// 暂停的步怎么读、怎么画（需求「步骤暂停状态与接手」）：步行和步详情读暂停原因和时刻（旧版 pg 没给当 null）；
// 需求页已暂停那行没被挡住给「接手」、第二行写原因，被挡住不给按钮、第二行写挡着它的；步骤详情「现在」那句写全原因。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { layersSchema, type StepData, stepDataSchema, type StepRow } from "../shared/board.ts";
import { pausedLine, stepNow } from "../client/sections.ts";
import { busyActionLabel } from "../client/words.ts";
import type { StepView } from "../client/overlay.ts";
import { CJK, EN, ZH } from "./i18n.mts";
import { layersInput, step } from "./fixtures.mts";

const ROW = {
  step: "s1",
  name: "某一步",
  req: "r",
  state: "in-progress",
  mark: "paused",
  running: false,
  no_deploy: false,
  completed_on: null,
  blocked: null,
  blocker_codes: [],
  resolved: [],
};

/** 需求 r 下只有这一步。 */
const layers = (one: object) =>
  layersInput({ requirements: [{ req: "r", title: "R", state: "in-development", progress: { total: 1, done: 0 }, sections: [], resolved: [], steps: [one] }] });

const DATA = {
  ...ROW,
  project: { id: "p", name: "P" },
  kind: "req",
  track: [],
  session: { status: "none", name: null, last_at: null, provider: null, model: null, effort: null },
  unavailable_agents: [],
  scope: [],
  intro: "",
  sections: [],
  blockers: [],
  commits: [],
  waiting: [],
  inbox_prerequisites: [],
  merged_on: null,
  deployed_on: null,
  branch_commits: { count: 2, last_at: null },
};

describe("读暂停原因", () => {
  test("步行和步详情原样读暂停原因和时刻", () => {
    const row = layersSchema.parse(layers({ ...ROW, paused_reason: "等上游接口", paused_at: 1764500000 })).project_details[0]!
      .requirements[0]!.steps[0]!;
    assert.equal(row.paused_reason, "等上游接口");
    assert.equal(row.paused_at, 1764500000);
    const data = stepDataSchema.parse({ ...DATA, paused_reason: "等上游接口", paused_at: 1764500000 });
    assert.equal(data.paused_reason, "等上游接口");
    assert.equal(data.paused_at, 1764500000);
  });

  test("旧版 pg 没给的当 null", () => {
    const row = layersSchema.parse(layers(ROW)).project_details[0]!.requirements[0]!.steps[0]!;
    assert.equal(row.paused_reason, null);
    assert.equal(row.paused_at, null);
    assert.equal(stepDataSchema.parse(DATA).paused_reason, null);
  });
});

const row = (over: Partial<StepRow> = {}) => step("s1", "in-progress", { name: "某一步", mark: "paused", ...over });

describe("需求页已暂停那一行", () => {
  test("没被挡住：给「接手」，第二行写暂停原因（多行并成一行）；没写原因的第二行留给接手会预填的模型", () => {
    assert.deepEqual(pausedLine(ZH, row({ paused_reason: "等上游\n接口定下来", paused_at: 1 }), false), {
      resume: true,
      reason: "等上游 接口定下来",
    });
    assert.deepEqual(pausedLine(ZH, row(), false), { resume: true, reason: null });
  });

  test("被前置步、重叠挡住：不给按钮，第二行写可点的步名（前置步优先）", () => {
    const after = { step: "a", name: "上一步", req: "r" };
    const over = { step: "o", name: "旁边一步", req: null };
    const both = pausedLine(
      ZH,
      row({ paused_reason: "等接口", waiting_after: [after], overlapping_steps: [over], blocked: { code: "after", ...after, scope_items: [], missing: [] } }),
      false,
    );
    assert.equal(both?.resume, false);
    assert.equal(both && !both.resume ? both.parts?.first.name : null, "上一步");
    const overlap = pausedLine(ZH, row({ overlapping_steps: [over], blocked: { code: "overlap", ...over, scope_items: [], missing: [] } }), false);
    assert.equal(overlap && !overlap.resume ? overlap.parts?.role : null, "overlap");
  });

  test("并行上限这类没有指向的：不给按钮，第二行按代号写短的原因（不带「领不了：」）", () => {
    const full = row({ paused_reason: "等接口", blocked: { code: "full", used: 2, limit: 2, scope_items: [], missing: [] } });
    assert.deepEqual(pausedLine(ZH, full, false), { resume: false, parts: null, why: "已达并行上限" });
    assert.deepEqual(pausedLine(EN, full, false), { resume: false, parts: null, why: "Parallel limit reached" });
  });

  test("有事等你（等你回话、等你重派）、没暂停、不在已开工的，不归这里", () => {
    assert.equal(pausedLine(ZH, row({ paused_reason: "等接口" }), true), null);
    assert.equal(pausedLine(ZH, row({ mark: "merge-failed" }), false), null);
    assert.equal(pausedLine(ZH, row({ mark: null, running: true }), false), null);
    assert.equal(pausedLine(ZH, row({ state: "ready", mark: null }), false), null);
  });
});

function data(over: Partial<StepData> = {}): StepData {
  return { ...stepDataSchema.parse(DATA), ...over };
}

describe("步骤详情「现在」那句", () => {
  test("暂停过的：前面写「已暂停」和暂停时刻，原因全文照写，再写分支的事实", () => {
    const n = stepNow(ZH, data({ paused_reason: "等上游接口定下来，再接着改界面", paused_at: 1764500000 }));
    assert.equal(n.lead, "已暂停");
    assert.equal(n.tone, "plain");
    assert.match(n.rest, /^（\d\d-\d\d \d\d:\d\d）：等上游接口定下来，再接着改界面。现在没有会话在跑，分支上提交 2 次。$/);
  });

  test("原因自带句号的不再补；被挡住的说暂时接手不了", () => {
    const n = stepNow(
      ZH,
      data({ paused_reason: "等接口。", paused_at: null, blockers: [{ code: "full", scope_items: [], missing: [], used: 2, limit: 2 }] }),
    );
    assert.equal(n.rest, "：等接口。现在没有会话在跑，分支上提交 2 次。暂时接手不了。");
  });

  test("原会话已结束（pg 给 orphan，或旧版 pg 没给、本机也没暂停记录）：写已暂停，说清原会话没了、现场还在", () => {
    const orphan = "：原来的会话已经结束（归档或退出），分支和工作副本还在，没人接着做，分支上提交 2 次。";
    for (const d of [data(), data({ paused_reason: "等接口", action: { id: "resume", step: "s1", resume_kind: "orphan" } })]) {
      const n = stepNow(ZH, d);
      assert.deepEqual([n.lead, n.rest], ["已暂停", orphan]);
    }
    const en = stepNow(EN, data());
    assert.equal(en.lead, "Paused");
    assert.equal(en.rest, ": the original session has ended (archived or exited); the branch and worktree remain and nobody is working on it, 2 commits on the branch.");
  });

  test("pg 给 paused、本机没记原因：照暂停写", () => {
    const n = stepNow(ZH, data({ action: { id: "resume", step: "s1", resume_kind: "paused" } }));
    assert.deepEqual([n.lead, n.rest], ["已暂停", "：现在没有会话在跑，分支上提交 2 次。"]);
  });

  test("叠过实时会话的：进行中、等回话、本轮结束、会话空闲各一句，都不写「已开工」", () => {
    const now = (live: StepView["live"], over: Partial<StepData> = {}) => {
      const n = stepNow(ZH, { ...data({ mark: "developing", ...over }), live });
      return [n.lead, n.tone, n.rest];
    };
    assert.deepEqual(now("run", { running: true }), ["进行中", "blue", "：会话在跑，分支上提交 2 次，还没合并。"]);
    assert.deepEqual(now("wait", { mark: "action-needed" }), ["停在提问上", "orange", "：会话在等你回话，分支上提交 2 次。"]);
    assert.deepEqual(now("finished", { mark: "session-idle" }), ["本轮结束", "green", "：会话这一轮做完了，分支上提交 2 次，还没合并。"]);
    assert.deepEqual(now("idle", { mark: "session-idle" }), ["会话空闲", "plain", "：会话还挂着、没在跑，分支上提交 2 次，还没合并。"]);
    // 没对上 Paseo 会话（终端里停着）：照 pg 的记号
    assert.deepEqual(now(null, { mark: "session-idle" }), ["会话空闲", "plain", "：会话还挂着、没在跑，分支上提交 2 次，还没合并。"]);
    for (const live of ["run", "wait", "finished", "idle", null] as const)
      assert.doesNotMatch(stepNow(EN, { ...data({ mark: "session-idle" }), live }).rest, CJK);
  });

  test("候选：还没开工，写明是会话登记、还没挂到需求上", () => {
    const n = stepNow(ZH, data({ state: "candidate", mark: null, req: null }));
    assert.deepEqual([n.lead, n.rest], ["还没开工", "。会话登记的候选，还没挂到需求上。"]);
    assert.equal(stepNow(EN, data({ state: "candidate", mark: null, req: null })).rest, ". Registered by a session; not under a requirement yet.");
  });
});

test("接手的会话在跑时按钮写「接手中」", () => {
  assert.equal(busyActionLabel(ZH, "resume"), "接手中");
  assert.equal(busyActionLabel(ZH, null), "进行中");
});
