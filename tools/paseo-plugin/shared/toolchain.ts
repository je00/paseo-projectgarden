import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { sortByProjectOrder } from "./project-order";
import { pgLangSchema } from "./settings";

/** 跳过只影响引导卡片，安装同意和目录开关由 pg 保存。 */
export const TOOLCHAIN_GUIDE = defineSettings({
  id: "toolchain-guide",
  scope: "host",
  version: 1,
  schema: z.object({ skipped: z.boolean().default(false) }),
});

const mode = z.enum(["link", "copy"]);
const pgEntry = z.object({ path: z.string(), state: z.enum(["managed", "stale", "external", "missing"]), version: z.string().nullable() });
const skill = z.object({ path: z.string(), name: z.string(), state: z.enum(["managed", "managed-copy", "broken", "external", "missing"]) });
/** exempt：没写 check、没配 review_paths 的仓库里别的工具的 pre-push（Git LFS 这类），不算不对。 */
const hook = z.object({
  path: z.string().nullable(),
  name: z.enum(["commit-msg", "pre-commit", "pre-merge-commit", "pre-push"]),
  state: z.enum(["ok", "missing", "outdated", "foreign", "no-repo", "unreadable"]),
  exempt: z.boolean().optional(),
});
/** hooks 最多四道（commit_msg 是 off 时没有 commit-msg）；bypassed：core.hooksPath 指到别处，Git 从 hooks_path 跑钩子。 */
const repo = z.object({
  name: z.string(), path: z.string(), hooks_path: z.string().nullable(), hooks: z.array(hook), depends_on: z.string().optional(),
  bypassed: z.boolean().optional(),
});

/** pg toolchain status --json（保留 pg 的字段名和状态）。 */
export const toolchainInventorySchema = z.object({
  state: z.enum(["absent", "external", "installed", "needs-repair"]),
  runtime: z.object({ path: z.string(), manifest: z.string(), pgtool: z.string(), exists: z.boolean() }),
  relay: z.object({ path: z.string(), state: z.enum(["ok", "dangling", "missing"]), mode: mode.nullable(), target: z.string().nullable() }),
  pg: pgEntry.extend({ entrypoints: z.array(pgEntry) }),
  skills: z.array(z.object({ path: z.string(), state: z.enum(["on", "off"]), mode, exists: z.boolean(), skills: z.array(skill) })),
  hooks: z.array(z.object({
    id: z.string().optional(), key: z.string().optional(), name: z.string(),
    path: z.string(), worktrees: z.array(z.string()), repositories: z.array(repo),
  })),
  hook_repos: z.array(repo),
  legacy: z.array(z.string()),
  data: z.array(z.object({ path: z.string(), kind: z.enum(["plugin-data", "worktrees"]), exists: z.boolean() })),
  errors: z.array(z.object({ path: z.string(), reason: z.string() })),
});
export type ToolchainInventory = z.infer<typeof toolchainInventorySchema>;
type HookGroup = ToolchainInventory["hooks"][number];

/** 单项目装卸和核对结果用同一个标识。旧版 pg 只给显示名。 */
export function hookProject(group: HookGroup): string {
  return group.key ?? group.id ?? group.name;
}

/** 照看板短名排，只有旧分组按名称排，避免把显示名当成另一个项目的短名。 */
export function sortHookGroups(groups: readonly HookGroup[], projects: readonly { id: string; name: string }[]): HookGroup[] {
  const order = projects.flatMap(({ id, name }) => [`id:${id}`, `name:${name}`]);
  return sortByProjectOrder(groups, order, (group) => group.id === undefined ? `name:${group.name}` : `id:${group.id}`);
}

/** home：服务端的家目录，界面把路径缩写成 ~/…。 */
const status = z.object({
  bundleLocated: z.boolean(), data: toolchainInventorySchema.nullable(), error: problemSchema.nullable(), home: z.string(),
  windowsBin: z.string().nullable().default(null),
});
const language = { lang: pgLangSchema.optional() };
const cleanupOptions = z.object({ purgeData: z.boolean().optional(), keepHooks: z.boolean().optional(), ...language });
const cleanupRows = z.array(z.object({ path: z.string(), kind: z.string(), reason: z.string().optional() }));
export const cleanupPlanSchema = z.object({ remove: cleanupRows, keep: cleanupRows, edit: cleanupRows, errors: cleanupRows.optional() });
export const cleanupResultSchema = z.object({ removed: cleanupRows, kept: cleanupRows, edited: cleanupRows, failed: cleanupRows });
const cleanupOutput = z.object({ data: cleanupResultSchema.nullable(), status, error: problemSchema.nullable() });

export const toolchainStatusRpc = defineRpc({ name: "toolchain.status", input: z.object(language), output: status });
export const toolchainInstallRpc = defineRpc({
  name: "toolchain.install",
  input: z.object({ directories: z.array(z.string().min(1)).min(1).optional(), ...language }),
  output: status,
});
export const toolchainDirRpc = defineRpc({
  name: "toolchain.dir",
  input: z.object({ directory: z.string().min(1), enabled: z.boolean(), ...language }),
  output: status,
});
/** 装、清 Git 钩子：project 是那个项目，extras 是只动其他仓库（hook_repos），都不给是全部；project 和 extras 同给拒绝。 */
export const toolchainHooksRpc = defineRpc({
  name: "toolchain.hooks",
  input: z.object({ project: z.string().min(1).optional(), extras: z.boolean().optional(), enabled: z.boolean(), ...language }),
  output: status,
});
export const toolchainUninstallPlanRpc = defineRpc({
  name: "toolchain.uninstall-plan",
  input: cleanupOptions,
  output: z.object({ data: cleanupPlanSchema.nullable(), error: problemSchema.nullable() }),
});
export const toolchainUninstallRpc = defineRpc({ name: "toolchain.uninstall", input: cleanupOptions, output: cleanupOutput });
