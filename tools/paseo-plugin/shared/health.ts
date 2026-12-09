// 测试健康：设置页的读写、补测、「项目数据」里没开时的提示，前后端和测试共用。
// 插件只调 pg 的四样，判定都由 pg 出：pg health show --json --project <项目键> 读，pg health set 写，pg health measure 补测，
// pg project-data 的 health（提醒红了的指标和它的候选步）、test_health（unset、off、on）看结果。
// 这里只许放纯数据和纯函数。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { type Problem, problem, problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

export const LEVELS = ["off", "warn", "block"] as const;
export type Level = (typeof LEVELS)[number];

/** 测试健康那一组在 .health.json 里标的标准。 */
export const TEST_STANDARD = "test";

const candidateSchema = z.object({ name: z.string(), title: z.string(), state: z.string() });
export type CandidateStep = z.infer<typeof candidateSchema>;

/** 一项指标：档、数法稳不稳、现在的状态、现在的数、界限、用到界限的几成（0 到 1 以上），按测试套分的带套名。 */
const metricSchema = z.object({
  id: z.string(),
  title: z.string(),
  level: z.enum(LEVELS).catch("off"),
  stable: z.boolean().nullable().catch(null),
  /** off、unsupported、ok、unmeasured、warn、red。 */
  status: z.string().catch("unmeasured"),
  now: z.unknown().optional(),
  limit: z.number().nullable().catch(null),
  used: z.number().nullable().catch(null),
  unit: z.string().nullable().catch(null),
  suite: z.string().nullable().catch(null),
  step: candidateSchema.nullable().catch(null),
  /** 不支持时的一行原因，别的状态是 null。 */
  reason: z.string().nullable().catch(null),
});
export type HealthMetric = z.infer<typeof metricSchema>;

const budgetSchema = z
  .object({
    class: z.number().optional().catch(undefined),
    total: z.record(z.string(), z.number()).optional().catch(undefined),
  })
  .catch({});
export type Budget = z.infer<typeof budgetSchema>;

const groupSchema = z.object({
  name: z.string(),
  title: z.string().catch(""),
  standard: z.string().nullable().catch(null),
  enabled: z.boolean().catch(false),
  budget: budgetSchema,
  suites: z.array(z.object({ name: z.string(), runner: z.string().catch("") })).catch([]),
  metrics: z.array(metricSchema).catch([]),
  /** 主干上缺实测或缺本机换算比、能补测的套。 */
  missing: z.array(z.string()).catch([]),
  /** 设置改了、后台还没按新设置评估：各项的状态和数还是旧设置的。 */
  pending: z.boolean().catch(false),
});
export type HealthGroupSetting = z.infer<typeof groupSchema>;

/** pg health show --json 的输出。 */
export const healthShowSchema = z.object({
  project: z.string().nullable().catch(null),
  repos: z.array(
    z.object({
      repo: z.string(),
      configured: z.boolean().catch(false),
      groups: z.array(groupSchema).catch([]),
    }),
  ),
});
export type HealthShow = z.infer<typeof healthShowSchema>;

/** 一个仓库的测试健康那组。 */
export interface TestGroup {
  repo: string;
  group: HealthGroupSetting;
}

/** 各仓库里标了测试标准的那组；一组都没有就是还没配（pg health init 还没跑过）。 */
export function testGroups(show: HealthShow): TestGroup[] {
  return show.repos.flatMap((r) => r.groups.filter((g) => g.standard === TEST_STANDARD).map((group) => ({ repo: r.repo, group })));
}

/** 读一个项目的健康设置。指标名、不支持的原因按界面语言（lang）出；data 是 null 时 error 写 pg 的原话。 */
export const healthShowRpc = defineRpc({
  name: "health.show",
  input: z.object({ project: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ data: healthShowSchema.nullable(), error: problemSchema.nullable() }),
});

/** 一次改一样：总开关、一项指标的档、一个预算数（class 是单个类，total.<套> 是整套，CPU 秒）。 */
export const healthChangeSchema = z.discriminatedUnion("what", [
  z.object({ what: z.literal("enabled"), on: z.boolean() }),
  z.object({ what: z.literal("level"), metric: z.string(), level: z.enum(LEVELS) }),
  z.object({ what: z.literal("budget"), key: z.string(), seconds: z.number() }),
]);
export type HealthChange = z.infer<typeof healthChangeSchema>;

export const healthSetInput = z.object({
  project: z.string(),
  lang: pgLangSchema.optional(),
  repo: z.string(),
  group: z.string(),
  change: healthChangeSchema,
});
export type HealthSetInput = z.infer<typeof healthSetInput>;

/**
 * 改一样：起了就回一个编号，结果拿编号问 health.set-state（守护进程给插件 RPC 只等 30 秒，改成拦截时 pg 在主干上重判可能更久）。
 * 没起的 id 是 null、error 是原因（这一组还在改是 health-set-busy）。
 */
export const healthSetRpc = defineRpc({
  name: "health.set",
  input: healthSetInput,
  output: z.object({ id: z.number().nullable(), error: problemSchema.nullable() }),
});

/** 改完的结果：改上了 ok；没改上的 error 是 pg 标准错误的原话（改成拦截被拒时是红的那几处或先跑哪条命令）。 */
export interface SetOutcome {
  ok: boolean;
  error: Problem | null;
}

const setStateSchema = z.object({ id: z.number(), state: z.enum(["running", "done", "failed"]), error: problemSchema.nullable() });
export type SetState = z.infer<typeof setStateSchema>;

/** 一组最近一次改动：在改、改上了、没改上（带原因）；只放内存，下一次改这一组时换掉。没改过、插件重启过是 null。 */
export const healthSetStateRpc = defineRpc({
  name: "health.set-state",
  input: z.object({ project: z.string(), repo: z.string(), group: z.string() }),
  output: setStateSchema.nullable(),
});

/** 问到的状态是不是自己那次的结果：还在改是 null（接着问）；编号对不上（插件重启过、别处又改了这一组）是 health-set-lost。 */
export function setOutcome(id: number, state: SetState | null): SetOutcome | null {
  if (state?.id !== id) return { ok: false, error: problem("health-set-lost") };
  if (state.state === "running") return null;
  return { ok: state.state === "done", error: state.error };
}

/** 补测一个仓库（pg health measure）：登记了就回，不等跑完；这个仓库已经在跑、在排队的什么都不做，照样回成。 */
export const healthMeasureRpc = defineRpc({
  name: "health.measure",
  input: z.object({ project: z.string(), repo: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});

const measureStateSchema = z.object({ state: z.enum(["running", "failed"]), error: problemSchema.nullable() });
export type MeasureState = z.infer<typeof measureStateSchema>;
const measureStatesSchema = z.object({ repos: z.record(z.string(), measureStateSchema) });
export type MeasureStates = z.infer<typeof measureStatesSchema>;

/** 一个项目各仓库的补测：排队中也算 running；成了的不留；失败的留到这个仓库下一次补测开始，error 带 pg 的原话。 */
export const healthMeasureStateRpc = defineRpc({
  name: "health.measure-state",
  input: z.object({ project: z.string() }),
  output: measureStatesSchema,
});

/** 有仓库在补测（界面 3 秒问一次，没有 60 秒）。 */
export function measuring(states: MeasureStates | undefined): boolean {
  return Object.values(states?.repos ?? {}).some((s) => s.state === "running");
}

/** 上一回在补测、这一回不在了的仓库：要重取测试健康和项目数据。 */
export function finished(before: MeasureStates | undefined, now: MeasureStates): string[] {
  return Object.entries(before?.repos ?? {})
    .filter(([repo, s]) => s.state === "running" && now.repos[repo]?.state !== "running")
    .map(([repo]) => repo);
}

/** 切档后等后台按新设置评估，最多等这么久（同一份设置算起），过了照实显示。 */
export const PENDING_WAIT_MS = 60_000;

/** steady 里一组的键（waiting 里的也是它）。 */
export const steadyKey = (project: string | null, repo: string, group: string) => `${project ?? ""}/${repo}/${group}`;

/** 每组记着：上一份不在等（pending 为假）的那组；在等的从什么时候、哪份设置起等。键是 steadyKey。 */
export interface Steady {
  last: Record<string, HealthGroupSetting>;
  wait: Record<string, { since: number; policy: string }>;
}

const policyOf = (g: HealthGroupSetting) => JSON.stringify([g.enabled, g.budget, g.metrics.map((m) => [m.id, m.suite, m.level])]);

/** 在等的组里一行：档用新的，状态、数、进度条沿用上一份同 id 加套名那行；没有的照关着画。 */
function carry(metric: HealthMetric, before: HealthGroupSetting | undefined): HealthMetric {
  const was = before?.metrics.find((m) => m.id === metric.id && m.suite === metric.suite);
  if (!was) return { ...metric, status: "off", now: undefined, used: null, reason: null };
  return { ...metric, status: was.status, now: was.now, limit: was.limit, used: was.used, reason: was.reason };
}

/**
 * 切档不闪：pending 的组照 carry 画，等满 PENDING_WAIT_MS 照实显示。at 是这份数据取到的时刻；
 * waiting 是还在等的组（界面置忙、2 秒重取），memo 留给下一份。
 */
export function steady(show: HealthShow, before: Steady, at: number): { show: HealthShow; memo: Steady; waiting: string[] } {
  const memo: Steady = { last: { ...before.last }, wait: {} };
  const waiting: string[] = [];
  const repos = show.repos.map((r) => ({
    ...r,
    groups: r.groups.map((g) => {
      const key = steadyKey(show.project, r.repo, g.name);
      if (!g.pending) {
        memo.last[key] = g;
        return g;
      }
      const policy = policyOf(g);
      const old = before.wait[key];
      const since = old?.policy === policy ? old.since : at;
      memo.wait[key] = { since, policy };
      if (at - since >= PENDING_WAIT_MS) return g;
      waiting.push(key);
      return { ...g, metrics: g.metrics.map((m) => carry(m, memo.last[key])) };
    }),
  }));
  return { show: { ...show, repos }, memo, waiting };
}

/** 预算键：整套按套名，单个类一个。 */
export function budgetKey(suite: string | null): string {
  return suite ? `total.${suite}` : "class";
}

/** 预算现在是多少（没写的单个类照 pg 的默认，由 pg 报在 class-time 那项的 limit 里）。 */
export function budgetOf(group: HealthGroupSetting, key: string): number | null {
  if (key === "class") return group.budget.class ?? group.metrics.find((m) => m.id === "class-time")?.limit ?? null;
  return group.budget.total?.[key.slice("total.".length)] ?? null;
}

/** 这一改是不是放宽：降档、关总开关、调大预算。pg 对这几样要 --why（防会话悄悄放宽）。 */
export function loosens(group: HealthGroupSetting, change: HealthChange): boolean {
  if (change.what === "enabled") return group.enabled && !change.on;
  if (change.what === "level") {
    const old = group.metrics.find((m) => m.id === change.metric)?.level ?? "off";
    return LEVELS.indexOf(change.level) < LEVELS.indexOf(old);
  }
  const old = budgetOf(group, change.key);
  return old === null || change.seconds > old;
}

/**
 * pg health set 的参数（--project、--repo 由服务端照本机项目列表补）；数不对的回出错代号（budget-key-unknown 带 key，
 * budget-not-positive）。why 是降档、关总开关、调大预算时 pg 要的一句理由：界面上是人点的，服务端按项目语言带这句，不让人填。
 */
export function healthSetArgs(input: HealthSetInput, group: HealthGroupSetting, why: string): string[] | Problem {
  const { change } = input;
  const because = loosens(group, change) ? ["--why", why] : [];
  if (change.what === "enabled") return ["health", "set", input.group, "--enabled", String(change.on), ...because];
  if (change.what === "level") return ["health", "set", `${input.group}/${change.metric}`, "--level", change.level, ...because];
  if (!(change.key === "class" || /^total\.[a-z0-9][a-z0-9_-]*$/.test(change.key))) return problem("budget-key-unknown", { key: change.key });
  if (!Number.isFinite(change.seconds) || change.seconds <= 0) return problem("budget-not-positive");
  return ["health", "set", input.group, "--budget", `${change.key}=${change.seconds}`, ...because];
}

/** 输入框里的字认成秒数：认不出、不大于 0 的是 null。 */
export function parseSeconds(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value > 0 ? value : null;
}

/** 离界限多远的颜色：没量到灰，八成以下绿，八成到界限橙，超了红。跟 pg「用到八成提醒」一致。 */
export type Tone = "none" | "ok" | "near" | "over";
export function toneOf(used: number | null): Tone {
  if (used === null) return "none";
  if (used > 1) return "over";
  return used >= 0.8 ? "near" : "ok";
}

/** 项目数据里「对账提醒」那条没开的提示：只在一个仓库都没配过时出，提示过的（记在设备级设置里）不再出。 */
export function showHint(testHealth: string | undefined, hinted: readonly string[], project: string): boolean {
  return testHealth === "unset" && !hinted.includes(project);
}
