// 候选页（client/triage-store.ts、server/triage.ts、server/guard.ts）：pg 给的两组怎么读进来；「修补」「删除」先从界面上收掉、写完收回，
// 失败放回；服务端核过还是候选才调 pg，理由按项目语言写；「分流」「重新分流」按钮、「分流」「立项」派的会话和开场白。跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Layers, layersSchema, type SessionReservation, sessionReservation } from "../shared/board.ts";
import { problem } from "../shared/problem.ts";
import { createTriageStore, shownGroups, type TriageCalls, triageButton } from "../client/triage-store.ts";
import { findTarget, promptFor } from "../server/guard.ts";
import type { PgResult } from "../server/pg.ts";
import { type TriageDeps, triageHandlers } from "../server/triage.ts";
import { full, layersInput, step } from "./fixtures.mts";
import { EN, ZH } from "./i18n.mts";

const cand = (name: string) => step(name, "candidate", { req: null });
const decided = { on: "2026-12-02", suggestion: "fix", reason: "改一个文件" } as const;

describe("pg 给的两组", () => {
  test("待分流、待决策照原样读进来；没给两组（旧 pg）当空的，看不懂的建议当没分流过", () => {
    const parsed = layersSchema.parse(
      layersInput({
        candidate_triage: {
          needs_triage: [{ ...cand("a"), triage: null }],
          needs_decision: [
            { ...cand("b"), triage: decided },
            { ...cand("c"), triage: { on: "2026-12-02", suggestion: "later", reason: "?" } },
          ],
        },
      }),
    );
    const groups = parsed.project_details[0]!.candidate_triage;
    assert.deepEqual(groups.needs_triage.map((s) => s.step), ["a"]);
    assert.deepEqual(groups.needs_decision.map((s) => [s.step, s.triage?.suggestion ?? null]), [["b", "fix"], ["c", null]]);
    const old = layersSchema.parse(layersInput({ candidate_triage: undefined }));
    assert.deepEqual(old.project_details[0]!.candidate_triage, { needs_triage: [], needs_decision: [] });
  });

  test("旧规则下记的「建议删除」照样读、照样有字；按钮文案两种语言都在", () => {
    const parsed = layersSchema.parse(
      layersInput({
        candidate_triage: { needs_triage: [], needs_decision: [{ ...cand("old"), triage: { ...decided, suggestion: "delete" } }] },
      }),
    );
    assert.equal(parsed.project_details[0]!.candidate_triage.needs_decision[0]!.triage?.suggestion, "delete");
    assert.deepEqual([ZH.t("triage.suggest.delete"), EN.t("triage.suggest.delete")], ["建议删除", "Suggest deleting"]);
    assert.deepEqual([ZH.t("triage.retriage"), EN.t("triage.retriage")], ["重新分流", "Re-triage"]);
    assert.deepEqual([ZH.t("common.busy.triage"), EN.t("common.busy.triage")], ["分流中", "Triaging"]);
    assert.deepEqual([ZH.t("problem.triage-nothing"), EN.t("problem.triage-nothing")], ["这个项目现在没有可分流的候选", "This project has no candidates to triage now"]);
  });
});

/** 一个等着手动放行的承诺。 */
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("「修补」「删除」先收掉，写完收回", () => {
  const detail = full({
    candidate_triage: { needs_triage: [{ ...cand("a"), triage: null }], needs_decision: [{ ...cand("b"), triage: decided }] },
  });
  function fakeCalls() {
    const log: string[] = [];
    const reply = gate<{ ok: boolean; error: ReturnType<typeof problem> | null }>();
    const calls: TriageCalls = {
      act: (input) => {
        log.push(`${input.act} ${input.project} ${input.step}`);
        return reply.promise;
      },
      refresh: async () => {
        log.push("refresh");
      },
    };
    return { calls, log, reply };
  }
  const shown = (hidden: ReadonlySet<string>, project = "p") => {
    const g = shownGroups(detail, hidden, project);
    return [g.needsTriage.map((s) => s.step), g.needsDecision.map((s) => s.step)];
  };

  test("点了马上不画，写完、重取完才撤这一下；别的项目同名的不受影响", async () => {
    const store = createTriageStore();
    const { calls, log, reply } = fakeCalls();
    let heard = 0;
    store.subscribe(() => {
      heard += 1;
    });
    const done = store.act(calls, "p", "b", "delete");
    assert.deepEqual(shown(store.get()), [["a"], []]);
    assert.deepEqual(shown(store.get(), "q"), [["a"], ["b"]]);
    reply.open({ ok: true, error: null });
    assert.equal(await done, null);
    assert.deepEqual(log, ["delete p b", "refresh"]);
    assert.deepEqual(shown(store.get()), [["a"], ["b"]], "重取回来以后照数据画");
    assert.equal(heard, 2);
  });

  test("没办成放回原处、交回原因；调用本身抛错也放回", async () => {
    const store = createTriageStore();
    const { calls, reply } = fakeCalls();
    const done = store.act(calls, "p", "b", "fix");
    reply.open({ ok: false, error: problem("candidate-gone") });
    assert.deepEqual(await done, { problem: problem("candidate-gone") });
    assert.deepEqual(shown(store.get()), [["a"], ["b"]]);

    const thrown = await store.act({ act: async () => Promise.reject(new Error("断了")), refresh: async () => {} }, "p", "b", "fix");
    assert.deepEqual(thrown, { thrown: "断了" });
    assert.deepEqual(shown(store.get()), [["a"], ["b"]]);
  });
});

describe("服务端：「修补」「删除」调 pg", () => {
  function data(language: "zh" | "en", steps = [cand("b")]): Layers {
    return {
      ...(layersInput() as unknown as Layers),
      projects: [{ id: "p", name: "P", language }],
      project_details: [full({ candidates: { count: steps.length, steps } })],
    } as Layers;
  }
  function fake(got: Awaited<ReturnType<TriageDeps["fresh"]>>, results: PgResult[] = [], config: string | null = "/plans/p/config.json") {
    const calls: { args: string[]; lang?: string }[] = [];
    let refreshed = 0;
    const deps: TriageDeps = {
      config: async () => config,
      run: async (args, _input, lang) => {
        calls.push({ args, ...(lang ? { lang } : {}) });
        return results.shift() ?? { code: 0, stdout: "", stderr: "" };
      },
      refresh: async () => {
        refreshed += 1;
      },
      fresh: async () => got,
    };
    return { deps, calls, refreshed: () => refreshed };
  }
  const config = ["--config", "/plans/p/config.json"];

  test("修补排进零碎修补、删除直接删，理由照项目语言写；办完重取看板", async () => {
    const zh = fake({ data: data("zh") });
    assert.deepEqual(await triageHandlers(zh.deps).act({ project: "p", step: "b", act: "fix", lang: "en" }), { ok: true, error: null });
    const en = fake({ data: data("en") });
    assert.deepEqual(await triageHandlers(en.deps).act({ project: "p", step: "b", act: "delete" }), { ok: true, error: null });
    assert.deepEqual(zh.calls, [{ args: ["step", "move", "b", "--fix", "--why", "项目负责人在看板上点了「修补」", ...config], lang: "en" }]);
    assert.deepEqual(en.calls, [{ args: ["step", "rm", "b", "--why", "The Owner chose Delete on the board", ...config] }]);
    assert.equal(zh.refreshed() + en.refreshed(), 2);
  });

  test("刚取的数据里已经不是候选（分流会话刚转走、删了）：不调 pg，回 candidate-gone", async () => {
    const { deps, calls, refreshed } = fake({ data: data("zh", [cand("a")]) });
    assert.deepEqual(await triageHandlers(deps).act({ project: "p", step: "b", act: "delete" }), { ok: false, error: problem("candidate-gone") });
    assert.deepEqual(calls, []);
    assert.equal(refreshed(), 0);
  });

  test("取不到数据、本机没这个项目：不调 pg；pg 拒了回原话、照样重取", async () => {
    const down = fake({ error: problem("pg-exit", { code: 1 }) });
    assert.deepEqual(await triageHandlers(down.deps).act({ project: "p", step: "b", act: "fix" }), { ok: false, error: problem("pg-exit", { code: 1 }) });
    const away = fake({ data: data("zh") }, [], null);
    assert.deepEqual(await triageHandlers(away.deps).act({ project: "p", step: "b", act: "fix" }), {
      ok: false,
      error: problem("project-not-local", { project: "p" }),
    });
    assert.deepEqual([...down.calls, ...away.calls], []);

    const said = "找不到这一步";
    const refused = fake({ data: data("zh") }, [{ code: 2, stdout: "", stderr: said }]);
    assert.deepEqual(await triageHandlers(refused.deps).act({ project: "p", step: "b", act: "delete" }), {
      ok: false,
      error: problem("pg-failed", {}, said),
    });
    assert.equal(refused.refreshed(), 1);
  });
});

describe("栏头按钮：有待分流叫「分流」，只剩待决策叫「重新分流」，在跑叫「分流中」", () => {
  const rows = (...names: string[]) => names.map((n) => ({ ...cand(n), triage: null }));
  const none: ReadonlySet<string> = new Set();
  const cases: { name: string; running: boolean; triage: string[]; decision: string[]; promoting?: string[]; want: ReturnType<typeof triageButton> }[] = [
    { name: "两组都空、没在跑：不画", running: false, triage: [], decision: [], want: null },
    { name: "有待分流：分流", running: false, triage: ["a"], decision: ["b"], want: "triage" },
    { name: "只有待决策：重新分流", running: false, triage: [], decision: ["b", "c"], want: "retriage" },
    { name: "只有待决策、一部分在立项：重新分流", running: false, triage: [], decision: ["b", "c"], promoting: ["b"], want: "retriage" },
    { name: "只有待决策、全在立项：不画", running: false, triage: [], decision: ["b", "c"], promoting: ["b", "c"], want: null },
    { name: "有待分流、待决策全在立项：分流", running: false, triage: ["a"], decision: ["b"], promoting: ["b"], want: "triage" },
    { name: "在跑、两组都空：分流中", running: true, triage: [], decision: [], want: "busy" },
    { name: "在跑、只有待决策：分流中", running: true, triage: [], decision: ["b"], want: "busy" },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const groups = { needsTriage: rows(...c.triage), needsDecision: rows(...c.decision) };
      assert.equal(triageButton(c.running, groups, c.promoting ? new Set(c.promoting) : none), c.want);
    });
  }
});

describe("候选：「分流」派会话过待分流、重过待决策，「立项」把一条候选立成需求", () => {
  const pick = { provider: "claude", model: "haiku", effort: "low" };
  /** 项目 p 叫「商城」：待分流 triage 几条，待决策 decision 几条（建议修补）。 */
  const candidates = (lang: "zh" | "en" = "zh", triage = ["cand1"], decision = ["cand2"]): Layers => {
    const data = layersSchema.parse(
      layersInput({
        candidates: { count: triage.length + decision.length, steps: [...triage, ...decision].map(cand) },
        candidate_triage: {
          needs_triage: triage.map((n) => ({ ...cand(n), triage: null })),
          needs_decision: decision.map((n) => ({ ...cand(n), triage: decided })),
        },
      }),
    );
    data.projects = data.projects.map((p) => ({ ...p, name: "商城", language: lang }));
    return data;
  };
  const root = { root: "/work/shop", plan: "/store/plans/shop-1a" };
  /** 正在立项的候选（会话的占位，照标签 pg.candidate 认），外加一个别的项目同名的、一个想法立项，都不算。 */
  const promoting = (...names: string[]): SessionReservation[] => [
    ...names.map((candidate) => sessionReservation({ kind: "promote", project: "p", candidate }, null)),
    sessionReservation({ kind: "promote", project: "q", candidate: "cand3" }, null),
    sessionReservation({ kind: "promote", project: "p", ideas: ["cand3"] }, null),
  ];
  const triageText = (data: Layers, held: SessionReservation[] = []) => {
    const t = findTarget(data, { kind: "triage", project: "p" }, held);
    assert.ok(!("code" in t), JSON.stringify(t));
    return { title: t.title, text: promptFor("triage", t, pick, root) };
  };

  test("不派、回 triage-nothing：两组都空；只剩待决策、全在立项", () => {
    assert.deepEqual(findTarget(candidates("zh", [], []), { kind: "triage", project: "p" }), problem("triage-nothing"));
    const decisionOnly = candidates("zh", [], ["cand2", "cand3"]);
    assert.deepEqual(findTarget(decisionOnly, { kind: "triage", project: "p" }, promoting("cand2", "cand3")), problem("triage-nothing"));
    assert.ok(!("code" in findTarget(decisionOnly, { kind: "triage", project: "p" }, promoting("cand2"))), "还有一条没在立项，能派");
  });

  test("规则照技能、前三种直接办、留待决策的只写 promote 或 fix，中英文都是", () => {
    const zh = triageText(candidates());
    assert.equal(zh.title, "商城 规划｜分流");
    assert.match(zh.text, /reconciliation-and-review\.md`「Candidate triage rules」的「Triaging candidates」/);
    assert.match(zh.text, /`pg step list --candidate`/);
    assert.match(zh.text, /前三种去向（删除、并入需求、转零碎修补）直接办/);
    assert.match(zh.text, /`pg step triage`.*（`promote` 或 `fix`，不写 `delete`）/);
    assert.match(zh.text, /逐条的汇总：每条候选的名字、去向、理由/);
    assert.match(zh.text, /不要归档你自己这个会话。$/);
    const en = triageText(candidates("en"));
    assert.match(en.text, /“Triaging candidates” under “Candidate triage rules”/);
    assert.match(en.text, /`pg step triage`.*\(`promote` or `fix`, never `delete`\)/);
    assert.doesNotMatch(en.text.replaceAll("商城", ""), /\p{Script=Han}/u);
  });

  const intros: { name: string; triage: string[]; decision: string[]; held?: string[]; zh: RegExp; en: RegExp; skip?: [RegExp, RegExp] }[] = [
    {
      name: "只有待分流",
      triage: ["cand1"],
      decision: [],
      zh: /^你是项目「商城」的规划会话：候选里有 1 条待分流，逐条分流。\n/,
      en: /^You are the planning session for project “商城”: 1 candidate needs triage; triage it\.\n/,
    },
    {
      name: "只有待决策",
      triage: [],
      decision: ["cand2", "cand3"],
      zh: /^你是项目「商城」的规划会话：候选里有 2 条待决策，按最新主干和现行规则重新分流。\n/,
      en: /^You are the planning session for project “商城”: 2 candidates are in Needs decision; re-triage them against the latest main and current rules\.\n/,
    },
    {
      name: "两组都有",
      triage: ["cand1", "cand4"],
      decision: ["cand2"],
      zh: /^你是项目「商城」的规划会话：候选里有 2 条待分流、1 条待决策，逐条分流待分流的，再按最新主干和现行规则重过待决策的。\n/,
      en: /^You are the planning session for project “商城”: 2 candidates need triage and 1 is in Needs decision; triage the former one by one, then re-check the latter against the latest main and current rules\.\n/,
    },
    {
      name: "待决策里有正在立项的：条数不算它们，点名跳过",
      triage: ["cand1"],
      decision: ["cand2", "cand3", "cand5"],
      held: ["cand3", "cand5"],
      zh: /^你是项目「商城」的规划会话：候选里有 1 条待分流、1 条待决策，/,
      en: /^You are the planning session for project “商城”: 1 candidate needs triage and 1 is in Needs decision;/,
      skip: [/\n另有 2 条待决策正在立项，跳过不动：「cand3」「cand5」。\n/, /\nAnother 2 candidates in Needs decision are being promoted; skip them: “cand3”, “cand5”\.\n/],
    },
    {
      name: "只剩待决策，一条在立项",
      triage: [],
      decision: ["cand2", "cand3"],
      held: ["cand3"],
      zh: /^你是项目「商城」的规划会话：候选里有 1 条待决策，按最新主干和现行规则重新分流。\n另有 1 条待决策正在立项，跳过不动：「cand3」。\n/,
      en: /^You are the planning session for project “商城”: 1 candidate is in Needs decision; re-triage it against the latest main and current rules\.\nAnother 1 candidate in Needs decision is being promoted; skip it: “cand3”\.\n/,
    },
  ];
  for (const c of intros) {
    test(`开场白条数：${c.name}`, () => {
      const held = promoting(...(c.held ?? []));
      const zh = triageText(candidates("zh", c.triage, c.decision), held).text;
      const en = triageText(candidates("en", c.triage, c.decision), held).text;
      assert.match(zh, c.zh);
      assert.match(en, c.en);
      if (c.skip) {
        assert.match(zh, c.skip[0]);
        assert.match(en, c.skip[1]);
      } else if (!c.held) {
        assert.doesNotMatch(zh, /跳过不动/);
        assert.doesNotMatch(en, /are being promoted|is being promoted/);
      }
    });
  }

  test("候选已经删了、转走了、立项了（候选里没有了）：不派，回 candidate-gone", () => {
    assert.deepEqual(findTarget(candidates(), { kind: "promote", project: "p", candidate: "ready1" }), problem("candidate-gone"));
    assert.deepEqual(findTarget(candidates(), { kind: "promote", project: "p", candidate: "nope" }), problem("candidate-gone"));
  });

  test("立项候选的开场白：读候选，用候选短名和原话建需求，删候选，再追问、拆步", () => {
    const t = findTarget(candidates(), { kind: "promote", project: "p", candidate: "cand2" });
    assert.ok(!("code" in t));
    assert.equal(t.title, "商城 规划｜立项");
    assert.deepEqual(t.candidate, { step: "cand2", name: "cand2", req: null });
    assert.deepEqual(t.ideas, []);
    const text = promptFor("promote", t, pick, root);
    assert.match(text, /^你是项目「商城」的规划会话：项目负责人要把候选「cand2」（短名 cand2）立成需求，再当面追问确认。/);
    assert.match(text, /`pg step show cand2`/);
    assert.match(text, /`pg req add cand2 "<标题>" --original "<候选的名字和正文>"`/);
    assert.match(text, /`pg step rm cand2 --why "已立为需求"`/);
    assert.match(text, /「Questioning」.*`pg req confirm cand2`.*「Splitting into steps」/);
    assert.doesNotMatch(text, /--from-idea/);
    assert.match(text, /不要归档你自己这个会话。$/);
  });
});
