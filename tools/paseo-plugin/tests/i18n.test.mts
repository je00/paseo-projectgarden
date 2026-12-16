// 界面词典（client/i18n/）：中英同键、无空串、占位一样、英文里没有中文；语言解析和钉语言；按时区和语言出日期时刻；
// 侧栏进行中菜单每行中英文写什么、等回话的置顶和状态签。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { en, zh } from "../client/i18n/dict.ts";
import { ago, clock, day, stoppedAt } from "../client/i18n/format.ts";
import { langOf } from "../client/i18n/lang.ts";
import { layersSchema } from "../shared/board.ts";
import { drawerTitle, runGroups, runRow, withoutProject } from "../client/runs-store.ts";
import { FIXES } from "../client/words.ts";
import { layersInput, req, step } from "./fixtures.mts";
import { CJK, EN, makeI18n, ZH } from "./i18n.mts";

type Tree = { readonly [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

function placeholders(value: string): string {
  return [...new Set([...value.matchAll(/{{-?\s*([^},\s]+)[^}]*}}/g)].map((m) => m[1]))].sort().join(",");
}

const EN_KEYS = flatten(en as unknown as Tree);
const ZH_KEYS = flatten(zh as unknown as Tree);

describe("词典完备", () => {
  test("中英同键", () => {
    const onlyEn = [...EN_KEYS.keys()].filter((k) => !ZH_KEYS.has(k));
    const onlyZh = [...ZH_KEYS.keys()].filter((k) => !EN_KEYS.has(k));
    assert.deepEqual({ onlyEn, onlyZh }, { onlyEn: [], onlyZh: [] });
  });

  test("没有空串", () => {
    const empty = [...EN_KEYS, ...ZH_KEYS].filter(([, v]) => !v.trim()).map(([k]) => k);
    assert.deepEqual(empty, []);
  });

  test("中英占位一样", () => {
    const differ = [...EN_KEYS].filter(([k, v]) => placeholders(v) !== placeholders(ZH_KEYS.get(k) ?? "")).map(([k]) => k);
    assert.deepEqual(differ, []);
  });

  test("英文词典里没有中文", () => {
    const leaked = [...EN_KEYS].filter(([, v]) => CJK.test(v)).map(([k, v]) => `${k}: ${v}`);
    assert.deepEqual(leaked, []);
  });

  test("复数键成对：有 _one 就有 _other", () => {
    const lonely = [...EN_KEYS.keys()].filter((k) => k.endsWith("_one") && !EN_KEYS.has(k.replace(/_one$/, "_other")));
    assert.deepEqual(lonely, []);
  });

  test("词典不用旧称呼", () => {
    const hits = [...EN_KEYS, ...ZH_KEYS].filter(([, v]) => /\u8001\u677f|\b\u0062oss\b/i.test(v)).map(([k, v]) => `${k}: ${v}`);
    assert.deepEqual(hits, []);
  });

  test("规划会话的消化按钮和互斥提示", () => {
    assert.equal(ZH.t("common.action.digest"), "消化");
    for (const [code, zh, en] of [
      ["planning-session-running", "已有规划会话「会话」进行中，先去看它", "Planning session “Session” is already running; check it first"],
      ["planning-blocks-sync", "这个项目还有规划会话「会话」进行中，等它完成后再处理同步冲突", "Planning session “Session” is still running for this project; fix the sync conflict after it finishes"],
      ["sync-running", "这个项目正在处理同步冲突（「会话」），等它完成后再试", "This project's sync conflict is being fixed (“Session”); try again when it finishes"],
      ["group-one-free", "只有一条想法没在立项，直接给它单独立项", "Only one idea isn't being promoted; promote it on its own"],
      ["group-none-free", "想法都在立项中，用不着归类立项", "Every idea is already being promoted; nothing to group"],
      ["digest-running", "这个项目正在消化待消化的事，等它完成后再单独讨论这一件", "This project's items are being digested; discuss this one when that finishes"],
      ["inbox-gone", "这件事已经不在收件箱里了，可能刚被处理或清掉", "This item is no longer in the inbox; it may have just been handled or cleared"],
      ["board-tools-off", "Paseo 的「启用工具」关着，会话用不了看板工具。到 设置 → 主机 → 工具与提示词 → 启用工具 打开后再试",
        "Enable tools is off in Paseo, so the session can't use the board tools. Turn it on in Settings → Host → Tools & prompts → Enable tools, then try again"],
      ["board-tools-locked", "Paseo 的 config.json 关了 MCP，会话用不了看板工具。把 daemon.mcp.enabled 改成 true 或删掉，运行 paseo reload 或重启 Paseo 后再试",
        "MCP is off in Paseo's config.json, so the session can't use the board tools. Set daemon.mcp.enabled to true or delete it, run paseo reload or restart Paseo, then try again"],
      ["board-tools-provider", "Paseo 给 会话 设的工具策略禁用了这个会话要用的看板工具。换一家，或在 Paseo 里调整这家的工具策略",
        "Paseo's tools policy for Session turns off board tools this session needs. Pick another provider or change that policy in Paseo"],
    ] as const) {
      assert.equal(ZH.t(`problem.${code}`, { title: "会话", provider: "会话" }), zh);
      assert.equal(EN.t(`problem.${code}`, { title: "Session", provider: "Session" }), en);
    }
  });
});

describe("界面语言", () => {
  test("跟随 Paseo：简体中文各种写法给中文，繁体和别的给英文", () => {
    for (const host of ["zh-CN", "zh", "zh-Hans", "zh-Hans-CN", "zh_CN"]) assert.equal(langOf("auto", host), "zh-CN", host);
    for (const host of ["en", "en-US", "zh-TW", "zh-HK", "zh-Hant-TW", "ja", "pt-BR", ""]) assert.equal(langOf("auto", host), "en", host);
  });

  test("设置钉了语言就不看 Paseo", () => {
    assert.equal(langOf("en", "zh-CN"), "en");
    assert.equal(langOf("zh-CN", "en"), "zh-CN");
    assert.equal(langOf("zh-CN", "ja"), "zh-CN");
  });

  test("跟随时按宿主出字，宿主是别的语言回落英文", () => {
    assert.equal(makeI18n("zh-CN", "UTC", "auto", "zh-CN").t("common.noun.step"), "步骤");
    assert.equal(makeI18n("en", "UTC", "auto", "en").t("common.noun.step"), "Step");
    assert.equal(makeI18n("en", "UTC", "auto", "ja").t("common.noun.step"), "Step");
  });

  test("钉中文时宿主是英文也出中文，数量为 1 也是", () => {
    const pinned = makeI18n("zh-CN", "UTC", "zh-CN", "en");
    assert.equal(pinned.t("common.noun.step"), "步骤");
    assert.equal(pinned.t("common.count.steps", { count: 1 }), "1 步");
    assert.equal(pinned.t("common.count.steps", { count: 3 }), "3 步");
  });

  test("钉英文时宿主是中文也出英文，单复数照英文", () => {
    const pinned = makeI18n("en", "UTC", "en", "zh-CN");
    assert.equal(pinned.t("common.count.steps", { count: 1 }), "1 step");
    assert.equal(pinned.t("common.count.steps", { count: 2 }), "2 steps");
  });
});

describe("日期和时刻按生效时区和语言", () => {
  // 2026-11-29 23:30 UTC：上海已是 11-30 07:30，芝加哥还是 11-29 17:30
  const ts = Date.UTC(2026, 10, 29, 23, 30) / 1000;

  test("时刻按时区换算", () => {
    assert.equal(clock(ZH, ts), "11-30 07:30");
    assert.equal(clock(makeI18n("zh-CN", "America/Chicago"), ts), "11-29 17:30");
    assert.equal(clock(makeI18n("en", "America/Chicago"), ts), "Nov 29 17:30");
  });

  test("今天的只写时刻，别的天带日期（今天按时区算）", () => {
    const now = ts * 1000 + 60 * 60_000;
    assert.equal(stoppedAt(ZH, ts, now), "07:30");
    assert.equal(stoppedAt(makeI18n("en", "UTC"), ts - 86_400, now), "Nov 28 23:30");
  });

  test("日历日期只换写法", () => {
    assert.equal(day(ZH, "2026-11-29"), "11-29");
    assert.equal(day(EN, "2026-11-29"), "Nov 29");
    assert.equal(day(EN, null), "");
  });

  test("多久以前", () => {
    const now = ts * 1000;
    assert.equal(ago(ZH, ts, now), "刚才");
    assert.equal(ago(EN, ts - 60, now), "just now");
    assert.equal(ago(EN, ts - 12 * 60, now), "12 min ago");
    assert.equal(ago(ZH, ts - 3 * 3600, now), "3 小时前");
    assert.equal(ago(EN, ts - 86_400 * 3, now), "3 days ago");
    assert.equal(ago(EN, ts - 86_400 * 2.2, now), "2 days ago");
  });
});

describe("侧栏进行中菜单的行（client/runs-store.ts runRow、runGroups）", () => {
  const data = layersSchema.parse(layersInput({ requirements: [req("r", [step("going", "in-progress")])], deploy_list: { total: 2, outside: 0, outside_stages: [], groups: [] } }));
  const idle = { waiting: false, askCount: null, jumpAgentId: null } as const;
  const develop = { stage: "develop", project: "p", agentId: null, terminal: true, step: "going", req: "r", target: { kind: "step", project: "p", step: "going", req: "r" }, ...idle } as const;
  const fix = { ...develop, agentId: "s", jumpAgentId: "s", terminal: false, req: FIXES } as const;
  const plan = { stage: "promote", project: "p", agentId: "o", jumpAgentId: "o", terminal: false, task: "organize", title: "P · 整理计划", target: { kind: "project", project: "p" }, waiting: false, askCount: null } as const;
  const clarify = { ...plan, agentId: "c", jumpAgentId: "c", task: "clarify", title: "P 澄清 r", target: { kind: "req", project: "p", req: "r" } } as const;
  const cli = { stage: "deploy", project: "p", agentId: null, terminal: true, title: null, inline: false, pending: 2, target: { kind: "deploy", project: "p" }, ...idle } as const;
  const inline = { ...cli, agentId: "a", jumpAgentId: "a", terminal: false, title: "P 自动推进", inline: true } as const;
  const look = (i18n: typeof ZH, item: Parameters<typeof runRow>[1]) => {
    const row = runRow(i18n, item, data, "P");
    return [row.title, row.tag, row.sub, row.terminal];
  };
  test("开发写步名、所属需求（零碎修补）；规划写需求或任务名，第二行类型签加去掉项目名的会话标题；部署写待部署几步", () => {
    const cases: [string, Parameters<typeof runRow>[1], unknown[], unknown[]][] = [
      ["终端步", develop, ["going", null, "需求r", true], ["going", null, "需求r", true]],
      ["零碎修补", fix, ["going", null, "零碎修补", false], ["going", null, "Small fixes", false]],
      ["项目级规划：任务名当标题，不再挂签", plan, ["自动整理", null, "整理计划", false], ["Auto-organize", null, "整理计划", false]],
      ["澄清：需求名当标题，签写类型", clarify, ["需求r", "澄清", "澄清 r", false], ["需求r", "Clarify", "澄清 r", false]],
      ["命令行部署", cli, ["命令行部署中", null, "待部署 2 步", true], ["Deploying from the command line", null, "2 steps to deploy", true]],
      ["顺手部署", inline, ["自动推进", null, "自动推进顺手部署 · 待部署 2 步", false], ["自动推进", null, "Deploying during auto-advance · 2 steps to deploy", false]],
    ];
    for (const [why, item, zh, en] of cases) assert.deepEqual([look(ZH, item), look(EN, item)], [zh, en], why);
  });
  test("按项目先后分组，排不上的接在后面；会话标题只去掉开头的项目名", () => {
    const two = layersSchema.parse({ ...layersInput(), projects: [{ id: "p", name: "P" }, { id: "q", name: "Q" }] });
    const items = { promote: [], develop: [develop, { ...develop, project: "q" }, { ...fix, step: "f" }], deploy: [], release: [] };
    assert.deepEqual(runGroups(ZH, "develop", items, two, ["q"]).map((g) => [g.name, g.rows.length]), [["Q", 1], ["P", 2]]);
    assert.deepEqual(["P · 规划", "P", "PX 规划", "规划 P"].map((t) => withoutProject(t, "P")), ["规划", "P", "PX 规划", "规划 P"]);
  });
  test("组里等回话的置顶（同档照原先后），带题数和跳转落点；组记等回话几条", () => {
    const wait = (agentId: string, askCount: number | null) => ({ ...plan, agentId, jumpAgentId: `${agentId}-jump`, waiting: true, askCount });
    const items = { promote: [plan, wait("w1", 2), clarify, wait("w2", null)], develop: [], deploy: [], release: [] };
    const [group] = runGroups(ZH, "promote", items, data, ["p"]);
    assert.deepEqual(group?.rows.map((r) => [r.agentId, r.waiting, r.askCount, r.jumpAgentId]), [
      ["w1", true, 2, "w1-jump"], ["w2", true, null, "w2-jump"], ["o", false, null, "o"], ["c", false, null, "c"],
    ]);
    assert.equal(group?.waiting, 2);
  });
  test("手机抽屉顶栏：只一个阶段写「阶段头 · 条数」，多个阶段写「进行中会话」", () => {
    const cases: [string, Parameters<typeof drawerTitle>[1], Parameters<typeof drawerTitle>[2], string, string][] = [
      ["只开发", "develop", { promote: 0, develop: 2, deploy: 0, release: 0 }, "步骤开发进行中 · 2", "Steps in progress · 2"],
      ["只部署一个", "deploy", { promote: 0, develop: 0, deploy: 1, release: 0 }, "部署中 · 1", "Deploying · 1"],
      ["规划加开发", "promote", { promote: 1, develop: 3, deploy: 0, release: 0 }, "进行中会话", "Running sessions"],
    ];
    for (const [why, stage, counts, zh, en] of cases) assert.deepEqual([drawerTitle(ZH, stage, counts), drawerTitle(EN, stage, counts)], [zh, en], why);
  });
  test("等回话的状态签、行尾读屏中英文", () => {
    assert.deepEqual([ZH, EN].map((i18n) => [i18n.t("questions.left", { count: 2 }), i18n.t("common.waiting.reply")]), [["待答 2 题", "等你回话"], ["2 to answer", "Needs reply"]]);
    const label = (i18n: typeof ZH) => [
      i18n.t("nav.waiting.develop", { count: 1 }),
      i18n.t("nav.waiting.both", { running: i18n.t("nav.running.promote", { count: 2 }), count: 3 }),
      i18n.t("nav.runs.waitingA11y", { title: "步", status: i18n.t("common.waiting.reply") }),
    ];
    assert.deepEqual(label(ZH), ["步骤开发等你回话 1 个", "立项与规划进行中 2 个，等你回话 3 个", "步，等你回话，点了跳到会话"]);
    assert.deepEqual(label(EN), ["1 step session needs your reply", "2 planning sessions running, 3 need your reply", "步, Needs reply. Opens the session."]);
  });
});
