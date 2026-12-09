// Resolve tools from the daemon's PATH, never from the current project directory.
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";

export function pathApi(platform: NodeJS.Platform) {
  return platform === "win32" ? win32 : posix;
}

export function pathKey(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return Object.hasOwn(env, "PATH") ? "PATH" : undefined;
  return Object.keys(env).sort().find((key) => key.toLowerCase() === "path");
}

export function unquote(value: string): string {
  return value.trim().replace(/^"(.*)"$/, "$1");
}

export function pathFolders(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const path = pathApi(platform);
  return (env[pathKey(env, platform) ?? "PATH"] ?? "").split(path.delimiter).map(unquote).filter(path.isAbsolute);
}

export async function executableFile(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    if (platform !== "win32") await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}
