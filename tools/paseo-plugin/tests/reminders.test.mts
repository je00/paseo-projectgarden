// 对账提醒的中英文渲染和长清单截短。
// 跑法：node --import ./tests/ts-resolve.mjs --test tests/reminders.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { REMINDER_MAX, type ReminderDetail, reminderSentence } from "../client/reminders.ts";
import { en } from "../client/i18n/dict.ts";
import { CJK, EN, ZH } from "./i18n.mts";

const fixture = new URL("../../../spec/fixtures/layout/project-data.json", import.meta.url);
const KINDS = [
  ...new Set(Object.keys(en.projectdata.reminder.text).map((key) => key.replace(/_(one|other)$/, ""))),
];

const detail = (kind: string, names: string[], limit: number | null = null): ReminderDetail => ({ kind, names, limit });

describe("对账提醒", () => {
  test("词典里每类三段都有：名字段、总数段、整句", () => {
    assert.equal(KINDS.length, 20);
    for (const kind of KINDS) {
      for (const part of ["names", "count", "text"] as const) {
        const group = en.projectdata.reminder[part] as Record<string, string>;
        assert.ok(group[`${kind}_one`] && group[`${kind}_other`], `${part}.${kind}`);
      }
    }
  });

  test("按协议样例渲染对账提醒和双语 Git 检查名", () => {
    const cases = JSON.parse(readFileSync(fixture, "utf8")) as { expect: { reminder_details: ReminderDetail[] } }[];
    const details = cases.flatMap(({ expect }) => expect.reminder_details);
    assert.deepEqual(details.filter(({ kind }) => kind !== "hook-git").map((entry) => reminderSentence(ZH, entry)), [
      "最近推送的分支「样例补丁」还没登记，请补到对应的步骤里。",
      "近两周有提交提到的步骤「样例甲」、「样例乙」不在计划里，请补登记或核对提交说明。",
      "计划格式有误，涉及「示例需求」、「示例步骤」，请运行 pg plan check 查明并修正。",
      "需求「示例需求」找不到负责会话，请确认由谁接手。",
      "工作文件「示例记录.md」所属的步骤已完成，请将长期结论移入正式文档再删。",
      "已合并的分支「sample-change」还有未合并提交，请另起零碎修补步骤。",
      "「app」的 Git 自动检查被跳过，请运行 pg hooks 查看修法。",
      "「worker」创建工作副本时可能漏带本机配置，请在项目根运行 pg hooks 检查。",
    ]);
    const hooks = details.find(({ kind }) => kind === "hook-git")!;
    const zh = ["app的提交说明检查", "app的提交前检查", "worker的合并前检查", "worker的推送前检查"];
    const en = ["app's commit message check", "app's pre-commit check", "worker's pre-merge check", "worker's pre-push check"];
    hooks.names.forEach((name, index) => {
      const reminder = { ...hooks, names: [name] };
      assert.equal(reminderSentence(ZH, reminder), `「${zh[index]}」的配置有误，请运行 pg hooks 并按提示修复。`);
      assert.equal(reminderSentence(EN, reminder), `“${en[index]}” is misconfigured. Run pg hooks and follow its fixes.`);
    });
    for (const i18n of [ZH, EN]) {
      const text = reminderSentence(i18n, hooks);
      assert.match(text, /4 (项检查|checks)/);
      assert.ok(text.length <= REMINDER_MAX[i18n.lang], text);
    }
  });

  test("中文长清单写总数和放得下的名字", () => {
    assert.equal(
      reminderSentence(ZH, detail("remote-branch", ["甲", "乙", "丙", "丁"])),
      "最近推送的 4 支分支（「甲」、「乙」、「丙」等）还没登记，请补到对应的步骤里。",
    );
    const long = "一个名字非常非常长的步骤名字".repeat(4);
    assert.equal(
      reminderSentence(ZH, detail("step-shipped", [long])),
      "1 个步骤（「一个名字非常非常长的步骤名字一个名字非常非常长的步骤…」）已完成，请运行 pg plan tidy 归档。",
    );
    assert.equal(
      reminderSentence(ZH, detail("line-limit", ["步一", "步二", "步三"], 2)),
      "同时进行的步骤「步一」、「步二」、「步三」超过上限 2，请先完成或暂停一部分。",
    );
    assert.equal(
      reminderSentence(ZH, detail("orphan-doc", ["超长的工作文件名称超长的工作文件名称超长的工作文件名称.md", "第二份工作文件名称很长很长很长很长很长很长.md"])),
      "2 份工作文件（「超长的工作文件名称超长的工作文件名称超长的工作文件名称.md」等）没挂到计划，请归到对应的步骤或清理。",
    );
  });

  test("英文：每类都出句子，句首大写，没有中文，按名字个数分单复数", () => {
    for (const kind of KINDS) {
      for (const names of [["alpha"], ["alpha", "beta"]]) {
        const text = reminderSentence(EN, detail(kind, names, 2));
        assert.doesNotMatch(text, CJK, `${kind}: ${text}`);
        assert.match(text, /^[A-Z“0-9]/, `${kind}: ${text}`);
        assert.ok(text.includes("“alpha”"), `${kind}: ${text}`);
        assert.doesNotMatch(text, /{{|undefined|null/, `${kind}: ${text}`);
      }
    }
    assert.equal(
      reminderSentence(EN, detail("remote-branch", ["fix-a"])),
      "Recently pushed branch “fix-a” isn't registered yet. Add it to its step.",
    );
    assert.equal(
      reminderSentence(EN, detail("remote-branch", ["fix-a", "fix-b"])),
      "Recently pushed branches “fix-a”, “fix-b” aren't registered yet. Add them to their steps.",
    );
    assert.equal(
      reminderSentence(EN, detail("step-shipped", ["Login page"])),
      "Step “Login page” is done. Run pg plan tidy to archive it.",
    );
    assert.equal(
      reminderSentence(EN, detail("line-limit", ["a", "b", "c"], 2)),
      "Steps “a”, “b”, “c” in progress at once go over the limit of 2. Finish or pause some first.",
    );
  });

  test("英文长清单截短：写总数加放得下的几个，整句不超过英文的长度", () => {
    const names = ["feature-one", "feature-two", "feature-three", "feature-four", "feature-five"];
    const text = reminderSentence(EN, detail("remote-branch", names));
    assert.equal(text, "Recently pushed 5 branches (“feature-one”, “feature-two”, “feature-three”, …) aren't registered yet. Add them to their steps.");
    assert.ok(text.length <= REMINDER_MAX.en);
    const long = "a-very-long-branch-name-".repeat(10);
    const one = reminderSentence(EN, detail("remote-branch", [long]));
    assert.ok(one.length <= REMINDER_MAX.en, one);
    assert.match(one, /^Recently pushed 1 branch \(“a-very-long-branch-name-.*…”\) isn't registered yet\./);
    // 英文的上限比中文长：三个短名字的英文句子写全，不按 60 截
    const three = reminderSentence(EN, detail("orphan-doc", ["notes-a.md", "notes-b.md", "notes-c.md"]));
    assert.ok(three.length > REMINDER_MAX["zh-CN"], three);
    assert.match(three, /^Working files “notes-a\.md”, “notes-b\.md”, “notes-c\.md” aren't linked/);
  });

  test("名字里的连续空白压成一个；认不得的类照写类名和名字", () => {
    assert.equal(
      reminderSentence(ZH, detail("who-gone", ["示例\n  需求"])),
      "需求「示例 需求」找不到负责会话，请确认由谁接手。",
    );
    assert.equal(reminderSentence(EN, detail("brand-new", ["x", "y"])), "brand-new: “x”, “y”");
  });
});
