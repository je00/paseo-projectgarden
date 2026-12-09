// 「项目」层一行、一件等你的事的状态字（client/status.ts）：按代号出字，不读 pg 的中文。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { rowStatus, waitingLabel } from "../client/status.ts";
import { EN, ZH } from "./i18n.mts";

describe("等你的事写什么（waitingLabel）", () => {
  test("按 action.id 出两种语言", () => {
    assert.equal(waitingLabel(ZH, "configure"), "等你配置");
    assert.equal(waitingLabel(EN, "configure"), "Needs setup");
    assert.equal(waitingLabel(ZH, "deploy"), "等你上线");
  });

  test("没有给空，认不得的照写代号", () => {
    assert.equal(waitingLabel(ZH, null), "");
    assert.equal(waitingLabel(EN, "someday"), "someday");
  });
});

describe("一行的状态字（rowStatus）", () => {
  test("等你的看 action.id", () => {
    assert.equal(rowStatus(ZH, { status_code: "waiting", action: { id: "clarify" } }), "等你澄清");
    assert.equal(rowStatus(EN, { status_code: "waiting", action: { id: "reply" } }), "Needs reply");
  });

  test("在做的写那步名（用户内容，原样）", () => {
    const row = { status_code: "running", action: null, running_step: { step: "a1", name: "拆分出字" } };
    assert.equal(rowStatus(EN, row), "拆分出字");
  });

  test("没给在做的步时写「进行中」", () => {
    assert.equal(rowStatus(ZH, { status_code: "running", action: null }), "进行中");
  });

  test("别的按代号，认不得的照写", () => {
    assert.equal(rowStatus(ZH, { status_code: "deploying", action: null }), "上线中");
    assert.equal(rowStatus(EN, { status_code: "ready", action: null }), "Ready");
    assert.equal(rowStatus(EN, { status_code: "brand-new", action: null }), "brand-new");
  });

  test("项目页蓝字「待…」是此刻能做的，受阻灰字「已细化」写停在哪格", () => {
    assert.equal(rowStatus(ZH, { status_code: "ready", action: null }), "待开工");
    assert.equal(rowStatus(ZH, { status_code: "detailed", action: null }), "已细化");
    assert.equal(rowStatus(EN, { status_code: "detailed", action: null }), "Detailed");
    assert.equal(rowStatus(ZH, { status_code: "needs-details", action: null }), "待细化");
    assert.equal(rowStatus(EN, { status_code: "needs-details", action: null }), "Needs details");
    assert.equal(rowStatus(ZH, { status_code: "clarifying", action: null }), "澄清中");
    assert.equal(rowStatus(EN, { status_code: "clarifying", action: null }), "Clarifying");
  });
});

describe("出错提示不带旧阶段词（client/i18n/problem.ts）", () => {
  test("动作不适用写书面的动作说法，回退写新阶段名", () => {
    assert.equal(ZH.t("problem.step-not-ready"), "该步骤当前不可开工");
    assert.equal(ZH.t("problem.step-not-needs-details"), "该步骤当前无需细化");
    assert.match(ZH.t("problem.start-failed-ready"), /回到「已细化」/);
    assert.match(EN.t("problem.start-failed-ready"), /back to Detailed/);
    for (const key of ["problem.step-not-ready", "problem.step-not-needs-details", "problem.start-failed-ready"] as const) {
      assert.doesNotMatch(ZH.t(key), /待开工|待细化/);
      assert.doesNotMatch(EN.t(key), /\bReady\b|Needs details/);
    }
  });
});
