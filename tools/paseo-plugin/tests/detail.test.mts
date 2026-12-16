// 需求那一栏和步骤详情的纯逻辑（client/detail.ts）：按 section_id 挑段（中英两种文件一样挑），段名跟界面语言走、不跟文件语言走，
// 五格的格子名、步行右边的字、需求栏的名字；切英文时这些字里没有中文。跑法：npm test。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { layersSchema, type StepRow } from "../shared/board.ts";
import { isStartableReady } from "../client/sections.ts";
import { cellName, linkSquare, rowTrack, reqDocSections, reqTitle, sectionName, stepDocParts, stepDocSections, stepLook, stepStateName, trackCell } from "../client/detail.ts";
import { createStickyTabs } from "../client/tab-memory.ts";
import { CJK, EN, ZH } from "./i18n.mts";
import { layersInput, paseo } from "./fixtures.mts";

type Id = "original" | "goal" | "non_goals" | "acceptance" | "approach" | "references" | "boundaries";
const sec = (title: string, section_id: Id | null) => ({ title, text: `${title} 正文`, section_id });

/** 中文写的需求页、英文写的需求页：段的先后故意跟五段表不一样，另带一段认不出的。 */
const REQ_ZH = [
  sec("原始需求", "original"),
  sec("验收标准", "acceptance"),
  sec("需求目标", "goal"),
  sec("不做范围", "non_goals"),
  sec("技术路线", "approach"),
  sec("备忘", null),
];
const REQ_EN = [
  sec("Original", "original"),
  sec("Acceptance Criteria", "acceptance"),
  sec("Goal", "goal"),
  sec("Non-Goals", "non_goals"),
  sec("Approach", "approach"),
  sec("Notes", null),
];
const STEP_ZH = [sec("参考资料", "references"), sec("验收标准", "acceptance"), sec("边界", "boundaries"), sec("杂记", null)];
const STEP_EN = [sec("References", "references"), sec("Acceptance Criteria", "acceptance"), sec("Boundaries", "boundaries"), sec("Misc", null)];

describe("按 section_id 挑段", () => {
  for (const [lang, req, step] of [["中文", REQ_ZH, STEP_ZH], ["英文", REQ_EN, STEP_EN]] as const) {
    test(`${lang}文件：需求说明的需求目标、验收标准按这个先后展开，步骤说明的验收标准展开，别的小节照原先后折着`, () => {
      for (const [{ shown, folded }, open, rest] of [
        [reqDocSections(req), ["goal", "acceptance"], ["original", "non_goals", "approach", null]],
        [stepDocSections(step), ["acceptance"], ["references", "boundaries", null]],
      ] as const) {
        assert.deepEqual(shown.map((s) => s.section_id), open);
        assert.deepEqual(folded.map((s) => s.section_id), rest);
      }
    });
  }

  test("需求说明：没写目标和验收标准的全折；什么都没写的两边都空", () => {
    const { shown, folded } = reqDocSections([sec("原始需求", "original"), sec("随手记", null)]);
    assert.equal(shown.length, 0);
    assert.equal(folded.length, 2);
    assert.deepEqual(reqDocSections([]), { shown: [], folded: [] });
  });

  for (const [why, sections, shown] of [
    ["探路结论跟在验收标准后面展开", [sec("探路结论", null), sec("边界", "boundaries"), sec("验收标准", "acceptance")], ["验收标准", "探路结论"]],
    ["英文的探路结论（不分大小写）", [sec("Exploration findings", null), sec("Acceptance Criteria", "acceptance")], ["Acceptance Criteria", "Exploration findings"]],
    ["旧叫法「完成标准」pg 没认出也当验收标准", [sec("参考资料", "references"), sec("完成标准", null)], ["完成标准"]],
    ["一节都认不出：全折着", [sec("杂记", null)], []],
  ] as const)
    test(`步骤说明：${why}`, () => {
      const out = stepDocSections(sections);
      assert.deepEqual(out.shown.map((s) => s.title), shown);
      assert.equal(out.shown.length + out.folded.length, sections.length);
    });
});

describe("步骤说明的步骤简介（需求「步骤详情栏头与说明折叠优化」）", () => {
  test("有简介：「步骤简介」排在展开区第一节，验收标准、探路结论跟在后面，折着的不变", () => {
    const out = stepDocParts(ZH, [sec("边界", "boundaries"), sec("探路结论", null), sec("验收标准", "acceptance")], "  这一步做什么。\n");
    assert.deepEqual(out.shown.map((s) => sectionName(ZH, s)), ["步骤简介", "验收标准", "探路结论"]);
    assert.equal(out.shown[0].text, "这一步做什么。");
    assert.deepEqual(out.folded.map((s) => s.title), ["边界"]);
  });

  test("简介空或全空白：不生成这一节，跟原来的分节一样", () => {
    for (const intro of ["", "  \n\t", null, undefined]) {
      const out = stepDocParts(ZH, STEP_ZH, intro);
      assert.deepEqual(out, stepDocSections(STEP_ZH));
    }
  });

  test("只有简介、没别的小节：只有「步骤简介」一节（不算空）", () => {
    const out = stepDocParts(ZH, [], "只有简介");
    assert.deepEqual(out.shown.map((s) => s.title), ["步骤简介"]);
    assert.equal(out.folded.length, 0);
  });

  test("段名跟界面语言走：英文界面叫 Summary，没有中文", () => {
    const [summary] = stepDocParts(EN, STEP_ZH, "中文简介").shown;
    assert.equal(sectionName(EN, summary), "Summary");
    assert.doesNotMatch(sectionName(EN, summary), CJK);
  });
});

describe("段名跟界面语言走", () => {
  test("中文界面：需求说明五段、步骤详情三个小节的段名", () => {
    assert.deepEqual(
      REQ_EN.slice(0, 5).map((s) => sectionName(ZH, s)),
      ["原始需求", "验收标准", "需求目标", "不做范围", "技术路线"],
    );
    assert.deepEqual(
      ["original", "goal", "non_goals", "acceptance", "approach"].map((id) => sectionName(ZH, sec("x", id as Id))),
      ["原始需求", "需求目标", "不做范围", "验收标准", "技术路线"],
    );
    assert.deepEqual(STEP_EN.slice(0, 3).map((s) => sectionName(ZH, s)), ["参考资料", "验收标准", "边界"]);
  });

  test("英文界面：认得的段名没有中文，中文文件也出英文", () => {
    assert.deepEqual(
      REQ_ZH.slice(0, 5).map((s) => sectionName(EN, s)),
      ["Original", "Acceptance Criteria", "Goal", "Non-Goals", "Approach"],
    );
    assert.deepEqual(STEP_ZH.slice(0, 3).map((s) => sectionName(EN, s)), ["References", "Acceptance Criteria", "Boundaries"]);
    for (const s of [...REQ_ZH, ...STEP_ZH].filter((s) => s.section_id)) assert.doesNotMatch(sectionName(EN, s), CJK);
  });

  test("认不出的段用原文标题，不翻", () => {
    assert.equal(sectionName(EN, sec("备忘", null)), "备忘");
    assert.equal(sectionName(ZH, sec("Notes", null)), "Notes");
  });

  test("等你澄清的追问段名", () => {
    assert.equal(ZH.t("common.section.questions"), "待确认事项");
    assert.equal(EN.t("common.section.questions"), "Questions for Owner");
  });
});

describe("格子名", () => {
  const SIX = ["needs-details", "ready", "in-progress", "merged", "deployed", "live"];
  const DEPLOY = { no_deploy: false, no_release: true };
  const NONE = { no_deploy: true, no_release: true };
  const BOTH = { no_deploy: false, no_release: false };

  test("中文界面：格子名按组合，最后一格叫已部署、已完成或已发布", () => {
    const cases: [typeof DEPLOY, string[]][] = [
      [DEPLOY, ["已登记", "已细化", "已开工", "已合并", "已部署"]],
      [NONE, ["已登记", "已细化", "已开工", "已完成"]],
      [BOTH, ["已登记", "已细化", "已开工", "已合并", "已部署", "已发布"]],
    ];
    for (const [step, names] of cases)
      assert.deepEqual(rowTrack({ state: "ready", ...step }).map((c) => cellName(ZH, c.state, step)), names);
    assert.deepEqual(rowTrack({ state: "candidate", ...DEPLOY }), []);
  });

  test("英文界面：格子名没有中文；终点是 Completed、Deployed 或 Released", () => {
    for (const step of [DEPLOY, NONE, BOTH]) for (const s of SIX) assert.doesNotMatch(cellName(EN, s, step), CJK);
    assert.equal(cellName(EN, "live", NONE), "Completed");
    assert.equal(cellName(EN, "live", DEPLOY), "Deployed");
    assert.equal(cellName(EN, "live", BOTH), "Released");
  });

  test("一步此刻在哪格：不部署不发布的合并就算已完成，要发布的已部署还没完", () => {
    assert.equal(stepStateName(ZH, { state: "merged", ...NONE }), "已完成");
    assert.equal(stepStateName(ZH, { state: "merged", ...DEPLOY }), "已合并");
    assert.equal(stepStateName(ZH, { state: "deployed", ...BOTH }), "已部署");
    assert.equal(stepStateName(EN, { state: "live", ...BOTH }), "Released");
  });
});

/** pg 给能开工的步的动作（领得了才有；没给的当领不了）。 */
const START = { id: "start", mode: "take" };

/** 需求 r 下的几步，过一遍 layersSchema 补默认值。 */
function rows(steps: object[]): StepRow[] {
  const base = { mark: null, running: false, no_deploy: false, completed_on: null, req: "r", resolved: [] };
  const list = steps.map((s, i) => ({ step: `s${i}`, name: `第 ${i} 步`, ...base, ...s }));
  const requirement = { req: "r", title: "某条需求", state: "in-development", progress: { total: steps.length, done: 0 }, sections: [], resolved: [], steps: list };
  return layersSchema.parse(layersInput({ requirements: [requirement] })).project_details[0]!.requirements[0]!.steps;
}

describe("看板数据：候选读 candidates，想法读 ideas", () => {
  const parse = (extra: object) => layersSchema.parse(layersInput(extra)).project_details[0]!;

  test("pg 没给 candidates、ideas：当空的", () => {
    const detail = parse({ candidates: undefined, ideas: undefined });
    assert.deepEqual(detail.candidates, { count: 0, steps: [] });
    assert.deepEqual(detail.ideas, { count: 0, items: [] });
  });

  test("ideas 照 pg 给的想法清单原样读（spec 的样例），候选照 candidates", () => {
    const ideas = JSON.parse(readFileSync(new URL("../../../spec/fixtures/layout/layers.json", import.meta.url), "utf8"))
      .idea_details.expect;
    const step = { step: "c", name: "C", req: null, state: "candidate", mark: null, running: false, no_deploy: false, completed_on: null, resolved: [] };
    const detail = parse({ ideas, candidates: { count: 1, steps: [step] } });
    assert.deepEqual(detail.candidates.steps.map((s) => s.step), ["c"]);
    assert.deepEqual(detail.ideas, ideas);
  });

  test("需求保留想法来源、会话关联和是不是 AI 拟定，旧版 pg 缺字段时用空列表、不是 AI 拟定", () => {
    const requirement = { req: "r", title: "某条需求", state: "to-clarify", progress: { total: 0, done: 0 }, sections: [], resolved: [], steps: [] };
    const read = (extra: object) => {
      const { from_idea, sessions, auto } = parse({ requirements: [{ ...requirement, ...extra }] }).requirements[0]!;
      return { from_idea, sessions, auto };
    };
    const ids = ["i20261202-061547", "i20261202-061547-2"];
    const sessions = [paseo("manual", "record")];
    assert.deepEqual(read({ from_idea: ids, sessions, auto: true }), { from_idea: ids, sessions, auto: true });
    assert.deepEqual(read({}), { from_idea: [], sessions: [], auto: false });
  });
});

describe("需求页步行右边的字", () => {
  const steps = rows([
    { state: "live", completed_on: "2026-11-29" },
    { state: "merged", no_deploy: true, completed_on: "2026-11-28" },
    { state: "live" },
    { state: "merged" },
    { state: "in-progress", running: true },
    { state: "in-progress", mark: "paused" },
    { state: "in-progress" },
    { state: "in-progress" },
    { state: "ready", action: START },
    { state: "ready", blocked: { code: "full", used: 3, limit: 3 } },
    { state: "needs-details", blocked: { code: "clarify", req: "r", name: "Board" } },
    { state: "ready", blocked: { code: "clarify", req: "r", name: "Board" }, blocker_codes: ["clarify"] },
    { state: "candidate", req: null },
  ]);
  const waiting = [{ step: "s7", code: "reply" }];

  test("中文界面", () => {
    assert.deepEqual(
      steps.map((s) => stepLook(ZH, s, waiting).text),
      [
        "11-29 部署",
        "11-28 完成",
        "已部署",
        "已合并，没部署",
        "进行中",
        "已暂停",
        "已开工，没有会话在跑",
        "等你回话",
        "待开工",
        "领不了",
        "待细化",
        "领不了",
        "候选",
      ],
    );
  });

  test("英文界面：行上写行动语境的 Ready、Needs details，不写阶段名 Detailed、Registered", () => {
    const texts = steps.map((s) => stepLook(EN, s, waiting).text);
    assert.equal(texts[8], "Ready");
    assert.equal(texts[10], "Needs details");
    assert.ok(!texts.includes("Detailed") && !texts.includes("Registered"));
  });

  test("需求没澄清：名下的步停在待细化、待开工，灰的，写着需求还没澄清，点不了开工", () => {
    const [details, ready] = [steps[10]!, steps[11]!];
    assert.deepEqual(
      [details, ready].map((s) => {
        const look = stepLook(ZH, s, waiting);
        return [look.square, look.tone, look.why];
      }),
      [
        ["later", "muted", "领不了：需求「Board」还没澄清"],
        ["blocked", "muted", "需求「Board」还没澄清"],
      ],
    );
    assert.equal(isStartableReady(ready), false);
  });

  test("终端直开、会话停着的（pg 记号会话空闲）：右边写会话空闲", () => {
    const [idle] = rows([{ state: "in-progress", mark: "session-idle" }]);
    assert.equal(stepLook(ZH, idle!, []).text, "会话空闲");
    assert.equal(stepLook(EN, idle!, []).text, "Session idle");
  });

  test("英文界面：右边的字和第二行原因都没有中文", () => {
    for (const s of steps) {
      const look = stepLook(EN, s, waiting);
      assert.doesNotMatch(look.text, CJK, `${s.state}: ${look.text}`);
      if (look.why) assert.doesNotMatch(look.why, CJK, `${s.state}: ${look.why}`);
    }
    assert.equal(stepLook(EN, steps[0], waiting).text, "Deployed Nov 29");
    assert.equal(stepLook(EN, steps[1], waiting).text, "Completed Nov 28");
  });
});

describe("需求栏的名字", () => {
  const data = { project_details: [{ id: "p", requirements: [{ req: "r", title: "某条需求" }] }] } as never;

  test("几张单子按界面语言，需求照原文标题，找不到写短名", () => {
    assert.deepEqual(
      [":fixes", ":candidates", ":nonurgent", ":resolved", ":deploy"].map((req) => reqTitle(ZH, "p", req, data)),
      ["零碎修补", "候选", "待跟进", "待消化", "待部署清单"],
    );
    assert.deepEqual(
      [":fixes", ":candidates", ":nonurgent", ":resolved", ":deploy"].map((req) => reqTitle(EN, "p", req, data)),
      ["Small fixes", "Candidates", "Follow-ups", "To digest", "Deploy list"],
    );
    assert.equal(reqTitle(EN, "p", "r", data), "某条需求");
    assert.equal(reqTitle(EN, "p", "gone", data), "gone");
  });
});

describe("步骤详情：领不了的待开工去蓝（需求「待开工按可派色区分」）", () => {
  test("旧版 pg 没给阻塞代号、占槽：代号当空的，占槽没有", () => {
    const [step] = rows([{ state: "ready" }]);
    assert.deepEqual(step?.blocker_codes, []);
    const [coded] = rows([{ state: "ready", blocker_codes: ["full"] }]);
    assert.deepEqual(coded?.blocker_codes, ["full"]);
  });
  test("格子：停在待开工、领不了的那格画受阻灰格，领得了的照旧实心蓝；走过的、没到的不变", () => {
    const track = [{ state: "needs-details" }, { state: "ready" }, { state: "in-progress" }];
    const [ok, after, full, coded] = rows([
      { state: "ready", action: START },
      { state: "ready", waiting_after: [{ step: "x", name: "X", req: null }] },
      { state: "ready", blocked: { code: "full", used: 2, limit: 2 } },
      { state: "ready", blocker_codes: ["overlap"] },
    ]);
    const cells = (step: StepRow) => track.map((_, i) => trackCell({ ...step, track }, i));
    assert.deepEqual(cells(ok!), ["passed", "current", "ahead"]);
    for (const step of [after!, full!, coded!]) assert.deepEqual(cells(step), ["passed", "blocked", "ahead"]);
    const [merged, live] = rows([{ state: "merged" }, { state: "live" }]);
    const deploy = [{ state: "ready" }, { state: "merged" }, { state: "live" }];
    assert.deepEqual(deploy.map((_, i) => trackCell({ ...merged!, track: deploy }, i)), ["passed", "merged", "ahead"]);
    assert.deepEqual(deploy.map((_, i) => trackCell({ ...live!, track: deploy }, i)), ["passed", "passed", "done"]);
  });
  test("格子：需求没澄清时停在待细化的那格也画受阻灰格，别的待细化照旧实心蓝", () => {
    const track = [{ state: "needs-details" }, { state: "ready" }];
    const [clarify, plain] = rows([
      { state: "needs-details", blocked: { code: "clarify", req: "r", name: "R" } },
      { state: "needs-details", blocked: { code: "details", missing: ["scope"] } },
    ]);
    assert.deepEqual(track.map((_, i) => trackCell({ ...clarify!, track }, i)), ["blocked", "ahead"]);
    assert.deepEqual(track.map((_, i) => trackCell({ ...plain!, track }, i)), ["current", "ahead"]);
  });
  test("前置步、后续步的小方块：待开工但此刻领不了的画灰框，查不到四层数据的照后续步等不等它", () => {
    const link = (state: string) => ({ step: "a", name: "A", req: null, state, no_deploy: false, no_release: true });
    const [ok, blocked, coded] = rows([
      { state: "ready", action: START },
      { state: "ready", blocked: { code: "full", used: 1, limit: 1 } },
      { state: "ready", blocker_codes: ["after"] },
    ]);
    assert.equal(linkSquare(link("ready"), ok, false), "ready");
    assert.equal(linkSquare(link("ready"), blocked, false), "blocked");
    assert.equal(linkSquare(link("ready"), coded, false), "blocked");
    assert.equal(linkSquare(link("ready"), ok, true), "blocked");
    assert.equal(linkSquare(link("ready"), undefined, false), "ready");
    assert.equal(linkSquare(link("in-progress"), undefined, false), "started");
    assert.equal(linkSquare(link("merged"), undefined, true), "merged");
    assert.equal(linkSquare(link("needs-details"), undefined, false), "later");
  });
});

describe("详情页标签全看板共用一份（需求「切换需求步骤时保留说明页停留」）", () => {
  const source = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");

  test("头一回落在默认；点过之后换需求、换步、换项目都停在上回点的那个，需求和步骤各记各的", () => {
    const tabs = createStickyTabs();
    assert.equal(tabs.get("req", "steps"), "steps");
    assert.equal(tabs.get("step", "progress"), "progress");
    tabs.set("req", "doc");
    // 换哪条需求、哪个项目都只看 scope
    for (let i = 0; i < 3; i++) assert.equal(tabs.get("req", "steps"), "doc");
    assert.equal(tabs.get("step", "progress"), "progress");
    tabs.set("step", "doc");
    tabs.set("req", "steps");
    assert.equal(tabs.get("req", "steps"), "steps");
    assert.equal(tabs.get("step", "progress"), "doc");
  });

  test("只读不写：路过没标签的视图（还没拆步骤的需求、零碎修补这些单子）拿别的默认值读，不改记着的", () => {
    const tabs = createStickyTabs();
    // 停在「步骤」时路过还没拆步骤的需求：用 doc 当默认读一回，回来还是没点过、落在「步骤」
    assert.equal(tabs.get("req", "doc"), "doc");
    assert.equal(tabs.get("req", "steps"), "steps");
    tabs.set("req", "doc");
    assert.equal(tabs.get("req", "steps"), "doc");
  });

  test("同值不吵；变了通知每个订阅的，退订后不再通知", () => {
    const tabs = createStickyTabs();
    const heard: string[] = [];
    const offA = tabs.subscribe(() => heard.push("a"));
    tabs.subscribe(() => heard.push("b"));
    tabs.set("step", "doc");
    tabs.set("step", "doc");
    assert.deepEqual(heard, ["a", "b"]);
    offA();
    tabs.set("step", "progress");
    assert.deepEqual(heard, ["a", "b", "b"]);
  });

  test("网页端读屏分得出选中的标签：每个 role=tab 的格子都带 aria-selected，跟 accessibilityState.selected 同值", () => {
    for (const file of ["parts.tsx", "models.tsx", "sidebar-runs.tsx"]) {
      const tabs = source(file).match(/accessibilityRole="tab"[^>]*?>/g) ?? [];
      assert.ok(tabs.length > 0, file);
      for (const tab of tabs) assert.match(tab, /accessibilityState=\{\{ selected: (\w+) \}\}\s*aria-selected=\{\1\}/, file);
    }
  });

  test("接线：需求、步骤详情用共用的标签，条上筛的段、项目栏照旧按哪一处记", () => {
    const requirement = source("requirement.tsx");
    assert.match(requirement, /useStickyTab<ReqTab>\("req", "steps"\)/);
    assert.match(requirement, /useTab<[^>]+>\("req-filter", `\$\{project\}\/\$\{req\}`, ""\)/);
    assert.match(source("step.tsx"), /useStickyTab<StepTab>\("step", "progress"\)/);
    assert.match(source("project.tsx"), /useTab<ProjectTab>\("project", project, "reqs"\)/);
    assert.match(source("screens.tsx"), /useTab<ProjectTab>\("project", project \?\? "", "reqs"\)/);
    assert.doesNotMatch(requirement + source("step.tsx"), /useTab<(ReqTab|StepTab)>/);
  });
});
