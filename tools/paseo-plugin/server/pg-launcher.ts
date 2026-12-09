import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { execCommand } from "@getpaseo/plugin/server";
import { executableFile, pathApi, pathFolders } from "./host-path";

export const PG_BIN = pathApi(process.platform).join(homedir(), ".local", "bin");
export const PG = pathApi(process.platform).join(PG_BIN, "pg");

export async function findPgLauncher(
  platform = process.platform,
  bin = PG_BIN,
  isExecutable = executableFile,
): Promise<string | undefined> {
  const names = platform === "win32" ? ["pg.cmd", "pg"] : ["pg"];
  for (const name of names) {
    const file = pathApi(platform).join(bin, name);
    if (await isExecutable(file, platform)) return file;
  }
}

export async function hasManagedWindowsPg(): Promise<boolean> {
  // The same ownership marker is checked by pg toolchain status and uninstall.
  return readFile(pathApi("win32").join(PG_BIN, "pg.cmd"), "utf8")
    .then((text) => text.split(/\r?\n/, 2)[1] === "@rem # projectgarden：managed pg launcher", () => false);
}

const PYTHON_VERSION = "import sys; print('%d.%d' % sys.version_info[:2])";
const PROBE_TIMEOUT = 3_000;

async function probe(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return (await execCommand(command, args, { env, cwd: homedir(), timeout: PROBE_TIMEOUT, shell: false })).stdout;
}

export async function findPython(
  env: NodeJS.ProcessEnv,
  platform = process.platform,
  isExecutable = executableFile,
  readVersion = probe,
): Promise<{ command: string; prefix: string[] } | undefined> {
  const path = pathApi(platform);
  const windows = platform === "win32";
  const folders = pathFolders(env, platform);
  const candidates = windows ? [["python.exe"], ["py.exe", "-3"]] : [["python3"]];
  for (const [name, ...prefix] of candidates) {
    for (const folder of folders) {
      if (windows && path.normalize(folder).split(/[\\/]/).some((part) => part.toLowerCase() === "windowsapps")) continue;
      const command = path.join(folder, name!);
      if (!await isExecutable(command, platform)) continue;
      const version = (await readVersion(command, [...prefix, "-I", "-c", PYTHON_VERSION], env).catch(() => "")).trim();
      const match = /^(\d+)\.(\d+)$/.exec(version);
      if (match && Number(match[1]) === 3 && Number(match[2]) >= 9) return { command, prefix };
    }
  }
}

export async function hasGit(
  env: NodeJS.ProcessEnv,
  platform = process.platform,
  isExecutable = executableFile,
  readVersion = probe,
): Promise<boolean> {
  const path = pathApi(platform);
  for (const folder of pathFolders(env, platform)) {
    const command = path.join(folder, platform === "win32" ? "git.exe" : "git");
    if (!await isExecutable(command, platform)) continue;
    // Git run from the child will use the first matching executable, including a broken stub.
    return /^git version \d/.test(await readVersion(command, ["--version"], env).catch(() => ""));
  }
  return false;
}
