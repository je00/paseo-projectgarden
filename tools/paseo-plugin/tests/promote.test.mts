// 想法立项的两种派法（server/guard.ts）：勾几条一起立项（按记录先后、会话标签拆合），「归类立项」（判重、开场白）；
// 确认框勾了「自动立项」「自动澄清」时四种入口的会话名和开场白自动版。
// 一条想法立项、开场白的通用部分在 guard.test.mts。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type DispatchSubject, groupIdeas, ideaLabel, labelIdeas, layersSchema, sessionReservation } from "../shared/board.ts";
import { groupHeld, ideaHeld, livePromotions } from "../client/live.ts";
import { problem } from "../shared/problem.ts";
import { activePromotions, findTarget, makeLocks, occupant, promptFor } from "../server/guard.ts";
import { agent, layersInput, live, plugin, req, step } from "./fixtures.mts";

const pick = { provider: "claude", model: "haiku", effort: "low" };
const root = { root: "/work/shop", plan: "/store/plans/shop-1a" };
const newer = "i20261202-061547";
const older = "i20261201-213000";
/** 看板上的先后：新的在上（第二条记得早）。 */
const items = [
  { id: newer, text: "导出也支持 --all", created_at: 1796183142 },
  { id: older, text: "导入也要能跳过重复的", created_at: 1796151595 },
];
const board = (language: "zh" | "en" = "zh", ideas = items) => layersSchema.parse({
  ...layersInput({
    ideas: { count: ideas.length, items: ideas },
    requirements: [{ ...req("alpha", []), title: "Alpha 搜索", state: "to-clarify" }],
    candidates: { count: 1, steps: [step("cand1", "candidate", { req: null, name: "候选一" })] },
  }),
  projects: [{ id: "p", name: "P", language }],
  overview: { ...layersInput().overview, waiting: [{ project: "p", req: "alpha", step: null, code: "clarify", action: { id: "clarify", req: "alpha" }, blocking_steps: [] }] },
});

const say = (lang: "zh" | "en", subject: Omit<DispatchSubject, "project">, extra?: string, data = board(lang), active?: ReturnType<typeof activePromotions>) => {
  const t = findTarget(data, { ...subject, project: "p" }, active);
  assert.ok(!("code" in t), JSON.stringify(t));
  return { t, text: promptFor(subject.kind, t, pick, root, extra) };
};

test("勾几条一起立项：标题用最早一条，标签和开场白按记录先后去重", () => {
  const { t, text } = say("zh", { kind: "promote", ideas: [newer, older, newer] });
  assert.equal(t.title, "P 规划｜立项 导入也要能跳过重复的");
  const label = ideaLabel(t.ideas.map((i) => i.id));
  assert.deepEqual([label, labelIdeas(label), labelIdeas(undefined)], [`${older},${newer}`, [older, newer], []]);
  assert.match(text, /^你是项目「P」的规划会话：项目负责人要把 2 条想法（编号 i20261201-213000、i20261202-061547）一起立成一条需求/);
  assert.match(text, /^编号 i20261201-213000：\n> 导入也要能跳过重复的\n编号 i20261202-061547：\n> 导出也支持 --all$/m);
  assert.match(text, /`pg req add <短名> "<标题>" --from-idea i20261201-213000 --from-idea i20261202-061547`/);
  assert.match(text, /按记录先后逐条放进原始需求/);
  assert.equal(text.match(/pg req add/g)?.length, 1);
});

describe("归类立项", () => {
  const group = { kind: "group", project: "p" } as const;
  const promotion = (project: string, ideas: string, status: string) => agent(`${project}-${ideas}-${status}`, {
    status, labels: plugin(project, "promote", { "pg.key": `plan:${project}`, "pg.idea": ideas }),
  });

  test("按总数和空闲数提示。已有同项目的立项占用编号", () => {
    for (const [ideas, promoting, code] of [
      [items.slice(0, 1), older, "group-too-few"],
      [items, older, "group-one-free"],
      [items, ideaLabel([older, newer]), "group-none-free"],
    ] as const) {
      const existing = promotion("p", promoting, "running");
      assert.deepEqual(findTarget(board("zh", ideas), group, activePromotions([existing])), problem(code));
      assert.equal(groupIdeas(ideas, "p", livePromotions(live(existing))), code);
    }
  });

  test("开场白按看板顺序列空闲想法，排除在跑和正在派的单独立项", () => {
    const existing = [
      promotion("p", "i20261201-200000", "running"),
      promotion("p", older, "idle"),
      promotion("other", newer, "running"),
    ];
    const locks = makeLocks();
    assert.ok(locks.take(sessionReservation({ kind: "promote", project: "p", ideas: ["i20261201-190000"] })));
    const all = [...items, ...["i20261201-200000", "i20261201-190000"].map((id) => ({ id, text: `已经在立项 ${id}`, created_at: 1796150000 }))];
    const { t, text } = say("zh", group, undefined, board("zh", all), [...activePromotions(existing), ...locks.inFlight()]);
    assert.equal(t.title, "P 规划｜归类立项");
    assert.match(text, /^你是项目「P」的规划会话：项目负责人要把想法区的想法归类.*派出时有 2 条空闲想法/);
    assert.doesNotMatch(text, /i20261201-(200000|190000)/);
    assert.match(text, /^编号 i20261202-061547：\n> 导出也支持 --all\n编号 i20261201-213000：\n> 导入也要能跳过重复的$/m);
    for (const want of [
      /用 `pg idea list` 核对开场清单，只给清单里仍存在的想法分组/,
      /正在单独立项的想法已排除.*清单外的想法不归这次分组.*等项目负责人同意.*再跑 `pg req add`/,
      /`pg req add <短名> "<标题>" --from-idea <编号> --from-idea <编号> …`.*不要用 `--original`.*没分进任何一组的想法留在想法区/,
      /逐条照技能 dev-workflow `references\/planning\.md`「Questioning」.*`pg req confirm <短名>`/,
      /不要归档你自己这个会话。$/,
    ])
      assert.match(text, want);
  });
});

describe("勾了自动立项、自动澄清", () => {
  type Case = [lang: "zh" | "en", subject: Omit<DispatchSubject, "project">, title: string, want: RegExp[]];
  const cases: Case[] = [
    ["zh", { kind: "promote", ideas: [older] }, "P 规划｜自动立项：导入也要能跳过重复的", [
      /^你是项目「P」的自动立项会话：项目负责人在确认框勾了「自动立项」，要把一条想法（编号 i20261201-213000）立成需求，不追问/,
      /--from-idea i20261201-213000`/, /^3\. 照技能 dev-workflow `references\/planning\.md`「Auto promotion」做：不问项目负责人、不等回话.*`pg req confirm <短名> --skill auto`/m,
      /^4\. 拆完步就结束。不要归档你自己这个会话。$/m]],
    ["zh", { kind: "promote", candidate: "cand1" }, "P 规划｜自动立项", [/要把候选「候选一」（短名 cand1）立成需求，不追问/, /`pg step rm cand1 /,
      /^5\. 照技能 dev-workflow `references\/planning\.md`「Auto promotion」.*`pg req confirm cand1 --skill auto`（短名另起了就换成另起的）/m, /^6\. 拆完步就结束。/m]],
    ["zh", { kind: "clarify", req: "alpha" }, "P 规划｜自动澄清：Alpha 搜索", [/^你是项目「P」的自动澄清会话：需求「Alpha 搜索」（短名 alpha）还没澄清。项目负责人在确认框勾了「自动澄清」，不追问/,
      /^2\. 照技能 dev-workflow `references\/planning\.md`「Auto promotion」.*`pg req confirm alpha --skill auto`/m, /^3\. 拆完步就结束。/m]],
    ["zh", { kind: "group" }, "P 规划｜自动归类立项", [/^你是项目「P」的自动归类立项会话：.*派出时有 2 条空闲想法/, /^编号 i20261202-061547：$/m,
      /「Auto promotion」的「Auto Group & Promote」做.*不等项目负责人同意，清单里每条想法都分进某一组（单独一条也算一组）/,
      /建了两条以上：调看板工具 `pg_dispatch`（参数 `\{"kind":"clarify","reqs":\["<短名>", …\],"auto":true\}`）一次给每条各开一个自动澄清会话.*然后结束/,
      /只建了一条：在本会话里照「Auto promotion」接着定.*`pg req confirm <短名> --skill auto`/, /^5\. 开完会话或拆完步就结束。/m]],
    ["en", { kind: "promote", ideas: [newer, older] }, "P planning | auto-promote 导入也要能跳过重复的", [
      /^You are the auto-promote planning session for project “P”: the Owner checked Auto-promote in the dispatch dialog to promote 2 ideas \(IDs i20261201-213000, i20261202-061547\) together/,
      /^3\. Follow “Auto promotion” in the dev-workflow skill's `references\/planning\.md`: don't ask the Owner or wait for replies.*`pg req confirm <short-name> --skill auto`/m,
      /^4\. Stop once the steps are registered\. Don't archive your own session\.$/m]],
    ["en", { kind: "promote", candidate: "cand1" }, "P planning | auto-promote", [/to promote candidate “候选一” \(short name cand1\) to a requirement without being asked/,
      /`pg req confirm cand1 --skill auto` \(with the other short name if you picked one\)/, /^6\. Stop once the steps are registered\./m]],
    ["en", { kind: "clarify", req: "alpha" }, "P planning | auto-clarify Alpha 搜索", [/^You are the auto-clarify planning session.*The Owner checked Auto-clarify in the dispatch dialog, so don't ask them/,
      /^2\. Follow “Auto promotion”.*`pg req confirm alpha --skill auto`/m]],
    ["en", { kind: "group" }, "P planning | auto-group & promote", [/^You are the auto Group & Promote planning session/,
      /Follow “Auto Group & Promote” under “Auto promotion”.*placing every listed idea into a group \(a standalone idea is its own group\)/,
      /open an auto-clarification session for each with the board tool `pg_dispatch` \(arguments `\{"kind":"clarify","reqs":\["<short-name>", …\],"auto":true\}`\)/,
      /If you created only one, continue in this session following “Auto promotion”/]],
  ];

  test("四种入口和两种归类方式的中英文开场白：人工提示自定义技能不可用时补 --skill pg-grill，自动版保持 --skill auto", () => {
    for (const [lang, subject, title, want] of cases) {
      const { t, text } = say(lang, { ...subject, auto: true });
      assert.deepEqual([t.title, t.auto], [title, "dialog"]);
      for (const re of want) assert.match(text, re, `${lang} ${subject.kind}`);
      assert.doesNotMatch(text, /Questioning|当面追问|ask them directly|grill_skill|--skill pg-grill/);
      const zh = lang === "zh";
      const prefix = subject.kind === "clarify" ? "`pg req confirm alpha`"
        : "candidate" in subject ? (zh ? "`pg req confirm cand1`（若改了短名，请用新短名。" : "`pg req confirm cand1` (use the new short name if you renamed it, and ")
        : (zh ? "`pg req confirm <短名>`" : "`pg req confirm <short-name>`");
      const fallback = zh ? "仅在配置的 `grill_skill` 不可用而改用内置追问时加 `--skill pg-grill`）"
        : "add `--skill pg-grill` only if the configured `grill_skill` was unavailable and you used the built-in skill)";
      const manualHint = prefix + ("candidate" in subject ? "" : zh ? "（" : " (") + fallback;
      for (const s of subject.kind === "group" ? [{ ...subject, clarifyMode: "shared" as const }, { ...subject, clarifyMode: "per-requirement" as const }] : [subject]) {
        const manual = say(lang, s).text;
        assert.ok(manual.includes(manualHint), `${lang} ${s.kind}`);
        assert.doesNotMatch(manual, /--skill auto/);
      }
    }
    const { t, text } = say("zh", { kind: "clarify", req: "alpha", auto: true }, "先做导出");
    assert.match(promptFor("clarify", { ...t, auto: "group" }, pick, root), /项目负责人在「归类立项」的确认框勾了「自动立项」，这个会话由归类会话开出，不追问/);
    assert.match(text, /拆完步就结束。.*\n\n派这个会话时项目负责人写了补充要求，原话在下面，算作项目负责人的话.*\n> 先做导出$/s);
  });

  test("勾了自动的归类立项按每条需求一个会话占位；别的种类带 auto 不派", () => {
    const g = findTarget(board(), { kind: "group", project: "p", auto: true });
    assert.equal("code" in g ? g : g.clarifyMode, "per-requirement");
    for (const kind of ["plan", "start", "resume", "reassign", "detail", "deploy", "configure", "sync", "health", "initial-commit", "digest", "review", "triage"] as const)
      assert.deepEqual(findTarget(board(), { kind, project: "p", mode: "interactive", step: "cand1", auto: true }), problem("auto-not-available"), kind);
  });
});

test("还没登记需求页的立项、归类立项会话停在提问卡上等回话：客户端、服务端都照样占着，关了放开", () => {
  const ask = { "pg.ask": { v: 1, round: 1, title: "问", count: 2, project: "p" } };
  const promote = sessionReservation({ kind: "promote", project: "p", ideas: [older] });
  const group = sessionReservation({ kind: "group", project: "p" });
  for (const [status, metadata, held] of [
    ["idle", ask, true],
    ["running", undefined, true],
    ["idle", undefined, false],
    ["closed", ask, false],
  ] as const) {
    const what = `${status}${metadata ? " + 提问卡" : ""}`;
    const one = agent("one", { status, metadata, labels: plugin("p", "promote", { "pg.key": "plan:p", "pg.idea": older }) });
    const all = agent("all", { status, metadata, labels: plugin("p", "group", { "pg.key": "plan:p" }) });
    assert.equal(ideaHeld(live(one), "p", [older]).holder?.agentId ?? null, held ? "one" : null, `ideaHeld ${what}`);
    assert.equal(livePromotions(live(one)).length, held ? 1 : 0, `livePromotions ${what}`);
    assert.equal(activePromotions([one]).length, held ? 1 : 0, `activePromotions ${what}`);
    assert.equal(occupant([one], promote) !== undefined, held, `occupant 立项 ${what}`);
    assert.equal(groupHeld(live(all), "p").holder?.agentId ?? null, held ? "all" : null, `groupHeld ${what}`);
    assert.equal(occupant([all], group) !== undefined, held, `occupant 归类立项 ${what}`);
  }
});
