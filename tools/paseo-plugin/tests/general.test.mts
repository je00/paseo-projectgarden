// 设置「通用」页的纯逻辑（client/general-options.ts）：语言、时区下拉的选项，现在的设置落在哪一项，自定义时区名粗查。
// 跑法：npm test。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMMON_ZONES,
  CUSTOM_ZONE,
  languageOptions,
  SYSTEM_ZONE,
  timezoneChoice,
  timezoneNameOk,
  timezoneOptions,
} from "../client/general-options.ts";
import { EN, ZH } from "./i18n.mts";

test("语言：跟随 Paseo 按界面语言写，English、简体中文不管界面是什么语言都写自称", () => {
  assert.deepEqual(languageOptions(EN), [
    { value: "auto", label: "Follow Paseo" },
    { value: "en", label: "English" },
    { value: "zh-CN", label: "简体中文" },
  ]);
  assert.deepEqual(
    languageOptions(ZH).map((o) => o.label),
    ["跟随 Paseo", "English", "简体中文"],
  );
});

test("时区：跟随系统在最前，常用时区照原名，自定义在最后", () => {
  const zh = timezoneOptions(ZH);
  assert.deepEqual(zh[0], { value: SYSTEM_ZONE, label: "跟随系统" });
  assert.deepEqual(zh.at(-1), { value: CUSTOM_ZONE, label: "自定义" });
  assert.deepEqual(
    zh.slice(1, -1).map((o) => o.value),
    [...COMMON_ZONES],
  );
  assert.ok(zh.slice(1, -1).every((o) => o.label === o.value));
  const en = timezoneOptions(EN);
  assert.equal(en[0].label, "Follow system");
  assert.equal(en.at(-1)?.label, "Custom");
});


test("现在的设置落在哪一项：没填、system 是跟随系统，常用的是它自己，别的算自定义", () => {
  assert.equal(timezoneChoice(null), SYSTEM_ZONE);
  assert.equal(timezoneChoice(undefined), SYSTEM_ZONE);
  assert.equal(timezoneChoice(""), SYSTEM_ZONE);
  assert.equal(timezoneChoice("system"), SYSTEM_ZONE);
  assert.equal(timezoneChoice("Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(timezoneChoice("UTC"), "UTC");
  assert.equal(timezoneChoice("Europe/Madrid"), CUSTOM_ZONE);
  assert.equal(timezoneChoice("America/Argentina/Buenos_Aires"), CUSTOM_ZONE);
});

test("自定义时区名粗查：认 UTC、地区/城市（可多段），挡明显填错的", () => {
  for (const ok of ["UTC", "GMT", "Europe/Madrid", " Asia/Ho_Chi_Minh ", "America/Argentina/Buenos_Aires", "Etc/GMT+8", "America/Port-au-Prince"]) {
    assert.ok(timezoneNameOk(ok), ok);
  }
  for (const bad of ["", "  ", "Shanghai", "Asia/", "/Tokyo", "Asia//Tokyo", "Asia/Tok yo", "上海", "UTC+8"]) {
    assert.ok(!timezoneNameOk(bad), bad);
  }
});
