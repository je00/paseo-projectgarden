// 测试共用的看板数据：一步、一条需求、需求页的一行、一个项目的详情、交给 layersSchema 的整份四层数据。
// 字段给齐（跟 layersSchema 解析完一样），各测试只写跟默认不同的那几项。
import { type ProjectDetail, type Requirement, type Row, type SessionLink, type StepData, stepDataSchema, type StepRow } from "../shared/board.ts";
import type { LiveView, LiveAgent } from "../client/live.ts";

export const questionInput = {
  title: "Next release",
  questions: [
    { id: "layout", kind: "single", title: "Layout", detail: "For narrow screens", options: [
      { label: "Stack", recommended: true, reason: "Fits the screen" }, { label: "Columns" },
    ] },
    { id: "checks", kind: "multi", title: "Checks", options: [
      { label: "Typecheck", recommended: true }, { label: "Unit tests", recommended: true }, { label: "Preview" },
    ] },
    { id: "notes", kind: "text", title: "Anything else?" },
  ],
} as const;

/** 需求 r 下的一步，短名和步名都是 name；action 照 pg 的算法给默认（没挡着的待开工给 start、没挡着的已暂停给 resume），要别的就在 over 里写。 */
export function step(name: string, state: string, over: Partial<StepRow> = {}): StepRow {
  const base = {
    step: name,
    name,
    req: "r",
    state,
    mark: null,
    running: false,
    no_deploy: false,
    no_release: true,
    awaiting: null,
    releases: [],
    completed_on: null,
    blocked: null,
    blocker_codes: [],
    waiting_after: [],
    detailed_by: [],
    overlapping_steps: [],
    difficulty: null,
    types: [],
    hits: null,
    paused_reason: null,
    paused_at: null,
    sessions: [],
    resolved: [],
    claimed: false,
    attachments: [],
    ...over,
  };
  if ("action" in over) return { action: null, ...base };
  return { ...base, action: pgAction(base) };
}

function pgAction(s: Omit<StepRow, "action">): StepRow["action"] {
  const blocked = !!s.blocked || s.waiting_after.length > 0 || s.overlapping_steps.length > 0 || s.blocker_codes.length > 0;
  if (blocked || s.running) return null;
  if (s.state === "ready") return { id: "start", step: s.step, mode: "take" };
  if (s.state === "in-progress" && s.mark === "paused") return { id: "resume", step: s.step, resume_kind: "paused" };
  return null;
}

/** 这一步的详情（过完 stepDataSchema 的样子）：步照 step(name, state)，没格子、没会话、没提交，over 盖上去。 */
export function stepData(name: string, state: string, over: Partial<StepData> = {}): StepData {
  return stepDataSchema.parse({
    ...step(name, state),
    project: { id: "p", name: "P" },
    kind: "req",
    track: [],
    session: { status: "none", name: null, last_at: null, provider: null, model: null, effort: null },
    ...{ unavailable_agents: [], scope: [], intro: "", sections: [], blockers: [], commits: [], waiting: [], inbox_prerequisites: [] },
    ...{ merged_on: null, deployed_on: null, branch_commits: { count: 0, last_at: null } },
    ...over,
  });
}

/** 需求 id，标题「需求<id>」，名下就是这几步。 */
export function req(id: string, steps: StepRow[]): Requirement {
  return { req: id, title: `需求${id}`, state: "open", progress: { total: steps.length, done: 0 }, sections: [], resolved: [], steps, from_idea: [], sessions: [], auto: false };
}

/** 项目 p 在项目页时间轴上的一行需求（stage 是 pg 给的段）。 */
export function row(req: string, stage: Row["stage"], over: Partial<Row> = {}): Row {
  return { stage, status_code: "", action: null, project: "p", kind: "requirement", req, title: req, waiting: [], ...over };
}

/** 项目 p 的详情，几张单子默认是空的。 */
export function full(over: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    id: "p",
    no_deploy: false,
    no_release: true,
    release_auto: false,
    unavailable_agents: [],
    requirements: [],
    fixes: { count: 0, steps: [] },
    candidates: { count: 0, steps: [] },
    nonurgent: { count: 0, items: [] },
    resolved: { count: 0, items: [] },
    ideas: { count: 0, items: [] },
    candidate_triage: { needs_triage: [], needs_decision: [] },
    deploy_sessions: [],
    deploy_list: { total: 0, outside: 0, outside_stages: [], groups: [] },
    release_list: { total: 0, outside: 0, outside_stages: [], groups: [] },
    graph: null,
    ...over,
  };
}

/** pg 给的整份四层数据（还没过 layersSchema）：只有项目 p，详情照 detail 盖在空详情上；值为 undefined 的键当 pg 没给。 */
export function layersInput(detail: object = {}) {
  return {
    projects: [{ id: "p", name: "P" }],
    rows: [],
    overview: { dates: [], waiting_count: 0, projects: [], other_projects: [], waiting: [] },
    project_details: [{ ...full(), ...detail }],
  };
}

/** 一个 Paseo 会话（订阅收好的），默认停着、不是插件派的。 */
export function agent(id: string, over: Partial<LiveAgent> = {}): LiveAgent {
  return {
    id,
    workspaceId: `w-${id}`,
    status: "idle",
    title: id,
    provider: "claude",
    model: null,
    thinking: null,
    mode: null,
    labels: {},
    pending: 0,
    background: 0,
    attention: false,
    activeAt: 1000,
    turnAt: null,
    ...over,
  };
}

/** 插件派的会话带的标签。 */
export const plugin = (project: string, kind: string, extra: Record<string, string> = {}) => ({
  "pg.plugin": "projectgarden",
  "pg.project": project,
  "pg.kind": kind,
  ...extra,
});

/** 快照已到、只有这几个会话。 */
export function live(...agents: LiveAgent[]): LiveView {
  return { ready: true, agents: new Map(agents.map((a) => [a.id, a])) };
}

/** pg 对上的一个 Paseo 会话。 */
export const paseo = (id: string, match = "binding", at: number | null = null): SessionLink => ({ id, source: "paseo", provider: "claude", name: id, status: "busy", match, at });

/** Paseo 7 套内置主题的 11 个主题色（配色测试的夹具；插件代码里不放预设，只认 Paseo 传进来的 theme.colors）。 */
export const PASEO_THEMES = {
  light: {
    surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", border: "#e4e4e7",
    foreground: "#1a1a1e", foregroundMuted: "#71717a", accent: "#20744A", accentForeground: "#ffffff",
    statusSuccess: "#3e704a", statusWarning: "#7b5d39", statusDanger: "#9d433b",
  },
  dark: {
    surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", border: "#252B2A",
    foreground: "#fafafa", foregroundMuted: "#A1A5A4", accent: "#20744A", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  zinc: {
    surface0: "#18181b", surface1: "#1f1f22", surface2: "#27272a", border: "#27272a",
    foreground: "#fafafa", foregroundMuted: "#a1a1aa", accent: "#e4e4e7", accentForeground: "#18181b",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  midnight: {
    surface0: "#161820", surface1: "#1c1e27", surface2: "#252731", border: "#242636",
    foreground: "#fafafa", foregroundMuted: "#9a9db0", accent: "#3b6fcf", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  claude: {
    surface0: "#1f1f1e", surface1: "#262523", surface2: "#2f2d2b", border: "#2c2a27",
    foreground: "#fafafa", foregroundMuted: "#ada9a5", accent: "#d97757", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  ghostty: {
    surface0: "#282c34", surface1: "#2f333d", surface2: "#383c48", border: "#353a47",
    foreground: "#fafafa", foregroundMuted: "#c8ccd8", accent: "#3570e0", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  pureBlack: {
    surface0: "#000000", surface1: "#0a0a0a", surface2: "#181818", border: "#1c1c1c",
    foreground: "#fafafa", foregroundMuted: "#a1a1aa", accent: "#20744A", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
} as const;
