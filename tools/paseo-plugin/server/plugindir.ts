import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { findPaseoCli } from "./paseo-cli";
import bundleInfo from "../shared/toolchain-bundle.json" with { type: "json" };

export const BUNDLE_UNAVAILABLE = "Could not locate the bundled Project Garden toolchain on the Paseo host.";

export interface PluginBundle {
  skills: string;
  pgSource: string;
}

interface LocateDeps {
  command: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
  list: (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string>;
  readFile: (path: string) => Promise<string>;
  isFile: (path: string) => Promise<boolean>;
}

const realDeps: LocateDeps = {
  command: findPaseoCli,
  list: async (command, args, env) => (await execCommand(command, args, { env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 })).stdout,
  readFile: (path) => readFile(path, "utf8"),
  isFile: async (path) => (await stat(path).catch(() => null))?.isFile() ?? false,
};

async function manifestId(directory: string, deps: LocateDeps): Promise<unknown> {
  try {
    return JSON.parse(await deps.readFile(join(directory, "paseo-plugin.json")))?.id;
  } catch {
    // 插件更新时，列表短时间内可能还指向已经删掉的目录。
    return undefined;
  }
}

async function completeBundle(pgSource: string, skills: string, deps: LocateDeps): Promise<PluginBundle | null> {
  if (!await deps.isFile(join(pgSource, "pgtool", "__init__.py"))) return null;
  for (const skill of bundleInfo.skills) {
    if (!await deps.isFile(join(skills, skill, "SKILL.md"))) return null;
  }
  return { skills, pgSource };
}

/** Paseo 编译后没有模块路径。运行 ID 可以自定，包身份与宿主清单用同一个 ID。 */
export async function locateBundle(env = process.env, deps = realDeps): Promise<PluginBundle> {
  const command = await deps.command(env);
  if (!command) throw new Error(BUNDLE_UNAVAILABLE);
  const output: unknown = JSON.parse(await deps.list(command, ["plugin", "ls", "--json"], env));
  if (!Array.isArray(output)) throw new Error("Paseo did not return a plugin list.");
  const available: { bundle: PluginBundle; running: boolean }[] = [];
  for (const row of output) {
    const path: unknown = row?.path;
    if (typeof path !== "string" || !isAbsolute(path) || await manifestId(path, deps) !== bundleInfo.manifestId) continue;
    const bundled = join(path, "bundled");
    let bundle = await completeBundle(bundled, join(bundled, "skills"), deps);
    if (!bundle && row.installation?.identity?.kind === "directory") {
      bundle = await completeBundle(resolve(path, "../pgtool/src"), resolve(path, "../../plugins/projectgarden/skills"), deps);
    }
    if (bundle) available.push({ bundle, running: row.status === "running" });
  }
  const selected = available.find(({ running }) => running) ?? available[0];
  if (!selected) throw new Error(BUNDLE_UNAVAILABLE);
  if (available.length > 1) console.warn(`[toolchain] Multiple Project Garden installations found. Using ${selected.bundle.pgSource}.`);
  return selected.bundle;
}

/** 更新插件会重启服务端。成功时缓存路径，失败后下一次重新查询。 */
export function createBundleLookup(locate: () => Promise<PluginBundle> = locateBundle) {
  let located: Promise<PluginBundle | null> | undefined;
  return () => {
    located ??= locate().catch((error) => {
      located = undefined;
      console.error(`[toolchain] ${error}`);
      return null;
    });
    return located;
  };
}

export const pluginBundle = createBundleLookup();
