// 存设备级设置的三样（只在这台设备上，关了页面、插件重载都还在）：
// 「项目」页的布局偏好（BOARD_LAYOUT）：项目栏摆成哪种（左侧列表、左侧小图标条、顶栏小图标条）、选中哪个项目、每个项目上次看的哪条需求、哪些项目提示过「测试健康没开」，
// 桌面最右栏（步骤详情）开着哪一步（含所属项目）、在「需求」视图点没点「×」收起，上次项目列表的先后，侧栏进行中菜单收起了哪些项目分组。
// 想法草稿（IDEA_DRAFTS）：记想法的框里还没记下的字。跟布局偏好分开存：设置按整份带 revision 存，放一起打字时会跟换项目、
// 开关最右栏互相顶掉。
// 提问卡草稿（QUESTION_DRAFTS）：待答提问卡里选了的项、每题补充说明、整轮总备注，也单独一份，理由同上。
// 设备级的定义只在客户端用（client/memory.tsx useLayout、useIdeaDraft、useQuestionDraftSettings），服务端 registerSettings 传它会抛错。
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** 项目栏的三种摆法：open 左侧项目列表，rail 左侧小图标条，top 顶栏小图标条（左栏整个不画）。 */
export const RAIL_MODES = ["open", "rail", "top"] as const;
export type RailMode = (typeof RAIL_MODES)[number];

/**
 * 顶栏三态切换器上三种摆法的图标（24×24，圆头描边，颜色由调用方从主题色板传进来）：方框里左边一道竖线加三条短横是左侧列表，
 * 方框里靠左一道竖线是左侧小图标条，方框里靠上一道横线是顶栏小图标条。SVG 文本放在 shared/（client/ 不写小写尖括号，scripts/check 跨端审计）。
 */
export function railModeSvg(mode: RailMode, color: string): string {
  const inner = mode === "open" ? "M11 3v18M6 8h2.5M6 12h2.5M6 16h2.5" : mode === "rail" ? "M8 3v18" : "M3 9h18";
  return (
    `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">` +
    `<rect width="18" height="18" x="3" y="3" rx="2"/><path d="${inner}"/></svg>`
  );
}

/** 旧存盘只有 railOpen（false 是收成小图标条）：没写 railMode 时照它换成 rail，免得升级后布局突然展开。 */
function migrateRail(values: unknown): unknown {
  if (!values || typeof values !== "object" || Array.isArray(values)) return values;
  const saved = values as Record<string, unknown>;
  if (saved.railMode !== undefined || saved.railOpen !== false) return values;
  return { ...saved, railMode: "rail" };
}

export const BOARD_LAYOUT = defineSettings({
  id: "board-layout",
  scope: "device",
  version: 1,
  schema: z.preprocess(migrateRail, z.object({
    /** 项目栏摆成哪种；首次默认左侧列表。 */
    railMode: z.enum(RAIL_MODES).catch("open").default("open"),
    /** 选中的项目 id。 */
    project: z.string().nullable().catch(null).default(null),
    /** 项目 id → 上次看的需求（也可以是零碎修补、候选、待跟进、待上线清单）。 */
    reqs: z.record(z.string(), z.string()).catch({}).default({}),
    /** 「项目数据」的对账提醒里提示过「测试健康没开」的项目 id：提示一次，不点不再提示。 */
    hinted: z.array(z.string()).catch([]).default([]),
    /** 桌面最右栏上回开着的步：重开「项目」页还属于眼下视图就回到它；关着是 null。旧版钉住时存的跨项目那步不在眼下视图，回落首个步骤。 */
    step: z.object({ project: z.string(), step: z.string() }).nullable().catch(null).default(null),
    /**
     * 在「需求」视图点了最右栏的「×」：切需求、切项目、重开都不再自动选首个步骤，直到点了某一步。
     * 旧存盘没有这一项（钉住那项 pinned 读的时候丢掉）、存坏了都是 false：升级后照常自动选。
     */
    stepClosed: z.boolean().catch(false).default(false),
    /** 上次排出来的项目先后（看板项目 id）：Paseo 的登记先后还没取到、离线时照它排，不先按别的顺序画出来再跳（client/sections.ts orderProjects）。 */
    order: z.array(z.string()).catch([]).default([]),
    /**
     * 办过的外部入口（client/sections.ts entryKey：侧栏「项目」、侧栏徽标、顶栏按钮、侧栏进行中菜单每次点都带个新的 at），最近的在前：
     * 刷新页面落回的那一份看板页网址里还是办过的入口，不再办一遍，免得盖掉后来点的。
     */
    entries: z.array(z.string()).catch([]).default([]),
    /** 侧栏进行中菜单（桌面悬浮、手机抽屉共用）里收起的项目分组，键是「阶段/项目 id」；默认全展开（client/runs-store.ts）。 */
    collapsedRunGroups: z.array(z.string()).catch([]).default([]),
  })),
});

export type BoardLayout = z.infer<(typeof BOARD_LAYOUT)["schema"]>;

export const DEFAULT_LAYOUT: BoardLayout = { railMode: "open", project: null, reqs: {}, hinted: [], step: null, stepClosed: false, order: [], entries: [], collapsedRunGroups: [] };

export const IDEA_DRAFTS = defineSettings({
  id: "idea-drafts",
  scope: "device",
  version: 1,
  schema: z.object({
    /** 项目 id → 项目栏头的框里没记下的字（记下、删空了就没有这一项）。 */
    projects: z.record(z.string(), z.string()).catch({}).default({}),
    /** 侧栏种子按钮和命令面板的框共用的那一份，不分项目。 */
    capture: z.string().catch("").default(""),
  }),
});

export type IdeaDrafts = z.infer<(typeof IDEA_DRAFTS)["schema"]>;

/** 存着的一轮提问卡草稿（client/question-store.ts）：不存补充说明框展开没有，有字的框恢复时自己展开。 */
const SAVED_ROUND = z.object({
  /** 题目 id → 选了的项。 */
  choices: z.record(z.string(), z.array(z.string())).catch({}).default({}),
  /** 题目 id → 补充说明（开放题的回答也在这里）。 */
  notes: z.record(z.string(), z.string()).catch({}).default({}),
  /** 整轮总备注。 */
  note: z.string().catch("").default(""),
});

export const QUESTION_DRAFTS = defineSettings({
  id: "question-drafts",
  scope: "device",
  version: 1,
  schema: z.object({
    /** 「会话标识#轮次号」→ 那一轮的草稿（交了、关了、不再待答就没有这一项）；认不得的一轮当空的。 */
    rounds: z.record(z.string(), SAVED_ROUND.catch({ choices: {}, notes: {}, note: "" })).catch({}).default({}),
  }),
});

export type QuestionDrafts = z.infer<(typeof QUESTION_DRAFTS)["schema"]>;
export type SavedRound = QuestionDrafts["rounds"][string];
