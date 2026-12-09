// 托管计划仓的同步：三档同步目标、「待同步」「同步冲突」、接入项目，前后端和测试共用。
// 字段照 spec/README.md「托管计划仓」「同步与正文命令」（pg groups --layers 的 plan_sync、pg plan sync、pg plan push、pg plan init）。
// 这里只许放纯数据和纯函数。
import { defineRpc, type RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import { type Problem, problem, problemSchema } from "./problem";
import { pgLangSchema } from "./settings";
import { cleanupResultSchema } from "./toolchain";

export const SYNC_MODES = ["local", "origin", "custom"] as const;
export type SyncMode = (typeof SYNC_MODES)[number];

export const PLAN_REF = "refs/pg/plan";

/** pg 给的一个托管项目的同步状态；旧版 pg 没给的键补成默认的，一个键不对不拖垮整份看板数据。 */
export const planSyncSchema = z.object({
  mode: z.enum(SYNC_MODES).catch("local"),
  ref: z.string().nullable().catch(null),
  url: z.string().nullable().catch(null),
  visibility: z.string().catch("unknown"),
  visibility_confirmed: z.boolean().catch(false),
  private_default: z.boolean().catch(false),
  pending_commits: z.number().catch(0),
  remote_head: z.string().nullable().catch(null),
  conflict: z.boolean().catch(false),
  conflict_files: z.array(z.string()).catch([]),
  last_synced_at: z.number().nullable().catch(null),
  last_error: z.string().nullable().catch(null),
});
export type PlanSync = z.infer<typeof planSyncSchema>;

/**
 * 项目页顶上那一条：冲突最要紧，其次待同步（本机有提交还没推上去），再次同步失败（有报错、没有待推的）；
 * 仅存本机、同步正常的不画。
 */
export type SyncBanner =
  | { kind: "conflict"; files: string[]; error: string | null }
  | { kind: "pending"; count: number; error: string | null }
  | { kind: "failed"; error: string }
  | null;

export function syncBanner(sync: PlanSync | null | undefined): SyncBanner {
  if (!sync || sync.mode === "local") return null;
  if (sync.conflict) return { kind: "conflict", files: sync.conflict_files, error: sync.last_error };
  if (sync.pending_commits > 0) return { kind: "pending", count: sync.pending_commits, error: sync.last_error };
  if (sync.last_error) return { kind: "failed", error: sync.last_error };
  return null;
}

// ---------- 改同步目标 ----------

/** 改一个项目的同步目标。custom 带地址，引用可省（pg 默认 refs/pg/plan）；confirm 是用户在可见性提示里点了「仍然开启」。 */
export const syncSetInput = z.object({
  project: z.string(),
  lang: pgLangSchema.optional(),
  mode: z.enum(SYNC_MODES),
  url: z.string().nullable().optional(),
  ref: z.string().nullable().optional(),
  confirm: z.boolean().optional(),
});
export type SyncSetInput = z.infer<typeof syncSetInput>;

/**
 * ok：改上了。ask 是 "visibility"：代码仓库公开或看不出，pg 没改，等用户在提示里确认（visibility 是 pg 探到的）。
 * 别的没改上的，error 写 pg 的原话。
 */
export const syncSetRpc = defineRpc({
  name: "sync.set",
  input: syncSetInput,
  output: z.object({
    ok: z.boolean(),
    ask: z.enum(["visibility"]).nullable(),
    visibility: z.string().nullable(),
    error: problemSchema.nullable(),
  }),
});

/** pg plan sync set 的参数（不含 --config）；私有远端没填地址回出错代号 sync-url-missing。 */
export function syncSetArgs(input: SyncSetInput): string[] | Problem {
  if (input.mode === "local") return ["plan", "sync", "set", "local"];
  if (input.mode === "origin") return ["plan", "sync", "set", "origin", ...(input.confirm ? ["--confirm-private"] : [])];
  const url = input.url?.trim() ?? "";
  if (!url) return problem("sync-url-missing");
  const ref = input.ref?.trim() ?? "";
  return ["plan", "sync", "set", url, ...(ref ? ["--ref", ref] : [])];
}

/** pg 没开本仓同步是因为要用户确认可见性（它的报错让用户加 --confirm-private）。 */
export function asksVisibility(input: SyncSetInput, stderr: string): boolean {
  return input.mode === "origin" && !input.confirm && stderr.includes("--confirm-private");
}

/**
 * 设置页上换档的三步，界面和测试共用（set 是调 sync.set 的函数）：
 * 选仅存本机、项目仓库马上交给 pg（私有仓直接改上；公开、看不出的 pg 不改，回 ask，界面弹可见性提示）；
 * 选私有远端先填地址（draft），点保存才交；提示里点「仍然开启」带上确认再交一次，点取消什么也不调。
 */
export type SyncOutcome =
  | { kind: "done" }
  | { kind: "draft" }
  | { kind: "ask"; visibility: string }
  /** error 是服务端回的出错；服务端没说原因的是 null（界面写「原因不明」）。 */
  | { kind: "error"; error: Problem | null };

type SetFn = (input: SyncSetInput) => Promise<RpcOutput<typeof syncSetRpc>>;

function outcomeOf(out: RpcOutput<typeof syncSetRpc>): SyncOutcome {
  if (out.ok) return { kind: "done" };
  if (out.ask === "visibility") return { kind: "ask", visibility: out.visibility ?? "unknown" };
  return { kind: "error", error: out.error ? { params: {}, detail: null, ...out.error } : null };
}

export async function pickSync(set: SetFn, project: string, mode: SyncMode): Promise<SyncOutcome> {
  if (mode === "custom") return { kind: "draft" };
  return outcomeOf(await set({ project, mode }));
}

export async function confirmOrigin(set: SetFn, project: string): Promise<SyncOutcome> {
  return outcomeOf(await set({ project, mode: "origin", confirm: true }));
}

export async function saveCustom(set: SetFn, project: string, url: string, ref: string): Promise<SyncOutcome> {
  return outcomeOf(await set({ project, mode: "custom", url, ref: ref.trim() || null }));
}

/** 立即同步、冲突后重试：pg plan push（先取远端、rebase，再推）。 */
export const syncPushRpc = defineRpc({
  name: "sync.push",
  input: z.object({ project: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});

/** 全局「确认的私有仓默认开启同步」：on 为 null 只读，给了就改。 */
export const syncDefaultRpc = defineRpc({
  name: "sync.default",
  input: z.object({ on: z.boolean().nullable(), lang: pgLangSchema.optional() }),
  output: z.object({ on: z.boolean(), error: problemSchema.nullable() }),
});

// ---------- 接入项目 ----------

const candidateSchema = z.object({
  projectId: z.string(),
  name: z.string(),
  root: z.string(),
  kind: z.enum(["git", "non_git"]),
  nonEmpty: z.boolean(),
  ignored: z.boolean(),
});
export type Candidate = z.infer<typeof candidateSchema>;

/** pg 的忽略条目。可能没有对应的 Paseo 项目，恢复用它记录的根目录。 */
export const ignoredProjectSchema = z.object({ root: z.string().min(1), key: z.string().optional() });
export type IgnoredProject = z.infer<typeof ignoredProjectSchema>;

/** 候选按 Paseo 登记先后返回；order 用看板的项目 id，值是同一份 Paseo 列表里的位置。 */
export const candidatesRpc = defineRpc({
  name: "projects.candidates",
  input: z.strictObject({}),
  output: z.object({
    projects: z.array(candidateSchema),
    order: z.record(z.string(), z.number().int().nonnegative()),
    ignored: z.array(ignoredProjectSchema.pick({ root: true })),
    error: problemSchema.nullable(),
  }),
});

/**
 * 接入后返回重算出的看板 id。自动请求被跳过、或者项目已接入时，skipped 为真。
 * 装钩子单独报告问题，避免把已接入的项目报成接入失败。healthHint 供现有的接入弹框读取。
 */
export const adoptRpc = defineRpc({
  name: "projects.adopt",
  input: z.strictObject({
    projectId: z.string().min(1),
    lang: pgLangSchema.optional(),
    initGit: z.boolean().optional(),
    installHooks: z.boolean().optional(),
    auto: z.boolean().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    skipped: z.boolean(),
    name: z.string().nullable(),
    project: z.string().nullable(),
    healthHint: z.boolean(),
    hookError: problemSchema.nullable(),
    error: problemSchema.nullable(),
  }),
});

const mutationResultSchema = z.object({ ok: z.boolean(), error: problemSchema.nullable() });

export const ignoreRpc = defineRpc({
  name: "projects.ignore",
  input: z.strictObject({ projectId: z.string().min(1), lang: pgLangSchema.optional() }),
  output: mutationResultSchema,
});

export const restoreRpc = defineRpc({
  name: "projects.restore",
  input: z.strictObject({ root: z.string().min(1), lang: pgLangSchema.optional() }),
  output: mutationResultSchema,
});

export const detachRpc = defineRpc({
  name: "projects.detach",
  input: z.strictObject({ project: z.string().min(1), purgeData: z.boolean().optional(), lang: pgLangSchema.optional() }),
  output: mutationResultSchema.extend({ data: cleanupResultSchema.nullable() }),
});

export const autoAdoptRpc = defineRpc({
  name: "projects.auto-adopt",
  input: z.strictObject({ enabled: z.boolean().optional(), lang: pgLangSchema.optional() }),
  output: z.object({ enabled: z.boolean(), error: problemSchema.nullable() }),
});
