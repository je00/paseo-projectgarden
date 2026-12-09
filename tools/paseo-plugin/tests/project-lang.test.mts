import assert from "node:assert/strict";
import { test } from "node:test";
import { projectLang } from "../server/i18n/lang.ts";
import { LANGUAGE_PUSH_WHY } from "../server/i18n/session.ts";

test("project messages default to English and honor explicit Chinese", () => {
  for (const language of [undefined, null, "en", "unknown"]) {
    assert.equal(projectLang(language), "en");
  }
  assert.equal(projectLang("zh"), "zh");
  assert.match(LANGUAGE_PUSH_WHY[projectLang("zh")], /\p{Script=Han}/u);
});
