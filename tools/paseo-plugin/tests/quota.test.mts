import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { quotaHandlers } from "../server/quota.ts";
import { quotaStatus } from "../shared/quota.ts";

const fixture = JSON.parse(readFileSync(new URL("../../../spec/fixtures/quota.json", import.meta.url), "utf8"));

test("额度协议保留空闲、占用和超出额度的槽位", () => {
  assert.deepEqual(quotaStatus.parse(fixture.idle), fixture.idle);
  assert.deepEqual(quotaStatus.parse(fixture.occupied), fixture.occupied);
});

test("设置页通过 pg 写本机额度、保留超出默认的提醒，并可恢复默认", async () => {
  // 输出对应 pg quota set 和 pg quota --json。额度和恢复默认由 pgtool 测试实跑。
  const warning = "note: 并行额度超过本机默认值，CPU 秒会变多，时长预算可能误拦";
  const raised = { ...fixture.idle, quota: 5, configured: 5 };
  const restored = { ...fixture.idle, configured: null };
  const responses = [
    { args: ["quota", "set", "5"], stdout: "", stderr: `${warning}\n` },
    { args: ["quota", "--json"], stdout: JSON.stringify(raised), stderr: "" },
    { args: ["quota", "set", "default"], stdout: "", stderr: "" },
    { args: ["quota", "--json"], stdout: JSON.stringify(restored), stderr: "" },
  ];
  const { set, show } = quotaHandlers(async (args) => {
    const response = responses.shift();
    assert.ok(response);
    assert.deepEqual(args, response.args);
    return { code: 0, stdout: response.stdout, stderr: response.stderr };
  });
  assert.deepEqual(await set({ quota: 5 }), { ok: true, warning, error: null });
  assert.deepEqual(await show(), { data: raised, error: null });
  assert.deepEqual(await set({ quota: "default" }), { ok: true, warning: null, error: null });
  assert.deepEqual(await show(), { data: restored, error: null });
  assert.equal(responses.length, 0);
});

test("改额度时传界面语言，错误原话交回设置页", async () => {
  const { set } = quotaHandlers(async (args, _timeout, lang) => {
    assert.deepEqual([args, lang], [["quota", "set", "4"], "zh"]);
    return { code: 3, stdout: "", stderr: "quota set failed\n" };
  });
  const result = await set({ quota: 4, lang: "zh" });
  assert.deepEqual([result.ok, result.warning, result.error?.detail], [false, null, "quota set failed"]);
});
