import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { ZodType } from "zod";
import { problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import {
  cleanupPlanSchema, cleanupResultSchema, type ToolchainInventory, toolchainInventorySchema,
  type toolchainStatusRpc, type toolchainInstallRpc, type toolchainDirRpc, type toolchainHooksRpc,
  type toolchainUninstallPlanRpc, type toolchainUninstallRpc,
} from "../shared/toolchain";
import { configOf, notLocal, refreshAfterChange } from "./board";
import { hasPgLauncher, type PgResult, pgProblem, ProblemError, resultProblem, runBundledPg } from "./pg";
import { BUNDLE_UNAVAILABLE, type PluginBundle, pluginBundle } from "./plugindir";
import { pathApi, pathKey, unquote } from "./host-path";
import { hasManagedWindowsPg, PG_BIN } from "./pg-launcher";
import { storeDir } from "./projects";
import { makeQueue } from "./queue";
import { withProjectRefreshPaused } from "./refresh";

type Status = RpcOutput<typeof toolchainStatusRpc>;
type CleanupOptions = RpcInput<typeof toolchainUninstallRpc>;

interface ToolchainDeps {
  bundle: () => Promise<PluginBundle | null>;
  consented: () => Promise<boolean>;
  waitForPluginList: () => Promise<void>;
  pg: (args: string[], lang?: PgLang) => Promise<PgResult>;
  hasLauncher: () => Promise<boolean>;
  config: (project: string) => Promise<string | null>;
  changed: () => Promise<void>;
  pauseRefresh: typeof withProjectRefreshPaused;
  home: () => string;
  windowsBin?: string | null;
}

/** pg 写入这份清单后才允许后台刷新。查询不存在的清单不会建目录。 */
export async function hasToolchainConsent(): Promise<boolean> {
  try {
    return (await lstat(join(storeDir(), "runtime", "toolchain.json"))).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Session-only PATH overlay. The daemon and registry are never updated. */
export async function agentPgEnv(
  env: Record<string, string>,
  inherited = process.env,
  platform = process.platform,
  bin = PG_BIN,
  managed = hasManagedWindowsPg,
): Promise<Record<string, string> | undefined> {
  if (platform !== "win32" || !await managed()) return;
  const inheritedKey = pathKey(inherited, platform);
  const sessionKey = pathKey(env, platform);
  const key = inheritedKey && sessionKey && inheritedKey !== sessionKey ? "PATH" : sessionKey ?? inheritedKey ?? "Path";
  const current = sessionKey ? env[sessionKey] : inherited[key];
  const normalize = (value: string) => pathApi(platform).normalize(unquote(value)).replace(/\\+$/, "").toLowerCase();
  const included = current?.split(";").some((entry) => normalize(entry) === normalize(bin));
  if (included && (!sessionKey || sessionKey === key)) return;
  const overrides = Object.fromEntries(Object.entries(env).filter(([name]) => name.toLowerCase() !== "path"));
  return { ...overrides, [key]: included ? current! : current ? `${current};${bin}` : bin };
}

const realDeps: ToolchainDeps = {
  windowsBin: process.platform === "win32" ? PG_BIN : null,
  bundle: pluginBundle, consented: hasToolchainConsent, pg: runBundledPg,
  waitForPluginList: () => setTimeout(2_000),
  hasLauncher: hasPgLauncher, config: configOf, changed: refreshAfterChange, pauseRefresh: withProjectRefreshPaused, home: homedir,
};

const queue = makeQueue();

/** 状态查询可能补链，模型清单可能写数据。和卸载排在同一条队里。 */
export function withToolchainLock<T>(job: () => Promise<T>): Promise<T> {
  return queue("toolchain", job);
}

export function toolchainHandlers(deps = realDeps) {
  const hostPaths = () => ({ home: deps.home(), windowsBin: deps.windowsBin ?? null });

  async function json<T>(args: string[], schema: ZodType<T>, lang?: PgLang, partial = false): Promise<T> {
    const result = await deps.pg(args, lang);
    if (!result.timedOut && (result.code === 0 || (partial && result.code === 1 && result.stdout.trim()))) {
      return schema.parse(JSON.parse(result.stdout));
    }
    throw new ProblemError(resultProblem(result));
  }

  function inventory(args: string[] = ["toolchain", "status"], lang?: PgLang): Promise<ToolchainInventory> {
    return json([...args, "--json"], toolchainInventorySchema, lang);
  }

  async function withStatus(action: (bundle: PluginBundle) => Promise<ToolchainInventory>): Promise<Status> {
    const bundle = await deps.bundle();
    if (!bundle) return { bundleLocated: false, data: null, error: problem("pg-not-run", {}, BUNDLE_UNAVAILABLE), ...hostPaths() };
    try {
      return { bundleLocated: true, data: await action(bundle), error: null, ...hostPaths() };
    } catch (error) {
      return { bundleLocated: true, data: null, error: pgProblem(error), ...hostPaths() };
    }
  }

  async function readStatus(lang?: PgLang, refresh = false): Promise<Status> {
    const status = await withStatus(async (bundle) => {
      if (refresh && await deps.consented()) return inventory(["toolchain", "refresh", "--skills", bundle.skills], lang);
      return inventory(undefined, lang);
    });
    if (!refresh || !status.bundleLocated || !status.error || status.error.code === "python-missing" || status.error.code === "git-missing") return status;
    // 即使自动补链失败，仍把足迹给设置页，以便修复或清理。
    const current = await withStatus(() => inventory(undefined, lang));
    return { ...current, error: status.error };
  }

  async function checkDirectories(paths: string[], lang?: PgLang): Promise<void> {
    const known = (await inventory(undefined, lang)).skills;
    const invalid = paths.find((path) => !known.some((directory) => directory.path === path));
    if (invalid) throw new ProblemError(problem("pg-failed", {}, `Unknown agent skills directory: ${invalid}`));
  }

  function cleanupArgs(mode: "--dry-run" | "--yes", options: CleanupOptions): string[] {
    return ["uninstall", mode, "--json", ...(options.purgeData ? ["--purge-data"] : []), ...(options.keepHooks ? ["--keep-hooks"] : [])];
  }

  async function clean(options: CleanupOptions): Promise<RpcOutput<typeof toolchainUninstallRpc>> {
    let data: RpcOutput<typeof toolchainUninstallRpc>["data"] = null;
    let error: Status["error"] = null;
    try {
      data = await json(cleanupArgs("--yes", options), cleanupResultSchema, options.lang, true);
    } catch (caught) {
      error = pgProblem(caught);
    }
    // 清理可能部分成功。重新读取足迹和看板，返回这次实际清理的清单。
    const status = await readStatus(options.lang);
    try {
      await deps.changed();
    } catch (caught) {
      console.error(`[toolchain] could not refresh the board after cleanup: ${caught}`);
    }
    return { data, status, error };
  }

  return {
    start: () => withToolchainLock(async () => {
      try {
        if (!await deps.consented()) return;
        let bundle = await deps.bundle();
        if (!bundle) {
          // 新服务端可能比安装列表更新得早，等宿主公布新目录再查一次。
          await deps.waitForPluginList();
          bundle = await deps.bundle();
        }
        if (bundle) await inventory(["toolchain", "refresh", "--skills", bundle.skills]);
      } catch (error) {
        console.error(`[toolchain] could not refresh the toolchain: ${pgProblem(error).detail ?? error}`);
      }
    }),
    status: ({ lang }: RpcInput<typeof toolchainStatusRpc>) => withToolchainLock(() => readStatus(lang, true)),
    install: ({ directories, lang }: RpcInput<typeof toolchainInstallRpc>) => withToolchainLock(() => withStatus(async (bundle) => {
      const selected = [...new Set(directories)];
      if (selected.length) await checkDirectories(selected, lang);
      return inventory(["toolchain", "install", "--skills", bundle.skills, ...selected.flatMap((path) => ["--dir", path])], lang);
    })),
    dir: ({ directory, enabled, lang }: RpcInput<typeof toolchainDirRpc>) => withToolchainLock(() => withStatus(async () => {
      await checkDirectories([directory], lang);
      return inventory(["toolchain", "dir", directory, enabled ? "on" : "off"], lang);
    })),
    hooks: ({ project, extras, enabled, lang }: RpcInput<typeof toolchainHooksRpc>) => withToolchainLock(() => withStatus(async () => {
      if (project && extras) throw new ProblemError(problem("pg-failed", {}, "Choose a project or the other repositories, not both."));
      // 没有稳定入口时，pg hooks 会写死当前 Git 检出的源码位置，插件一升级就失效。
      if (enabled && !(await deps.hasLauncher())) {
        throw new ProblemError(problem("pg-not-run", {}, "Install the toolchain before installing project Git hooks."));
      }
      const config = project ? await deps.config(project) : null;
      if (project && !config) throw new ProblemError(notLocal(project));
      const target = config ? ["--config", config] : extras ? ["--extras"] : ["--all"];
      const args = ["hooks", ...(enabled ? [] : ["--remove", "--json"]), ...target];
      const result = await deps.pg(args, lang);
      if (result.code !== 0 || result.timedOut) throw new ProblemError(resultProblem(result));
      return inventory(undefined, lang);
    })),
    uninstallPlan: (options: RpcInput<typeof toolchainUninstallPlanRpc>): Promise<RpcOutput<typeof toolchainUninstallPlanRpc>> =>
      withToolchainLock(async () => {
        try {
          return { data: await json(cleanupArgs("--dry-run", options), cleanupPlanSchema, options.lang, true), error: null };
        } catch (error) {
          return { data: null, error: pgProblem(error) };
        }
      }),
    uninstall: (options: CleanupOptions) => withToolchainLock(() =>
      options.purgeData ? deps.pauseRefresh(() => clean(options)) : clean(options)),
  };
}
