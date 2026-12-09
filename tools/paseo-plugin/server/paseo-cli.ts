// Paseo's daemon and CLI may be installed without adding the CLI to the daemon's PATH.
import { homedir } from "node:os";
import { executableFile, pathApi, pathFolders, unquote } from "./host-path";

export async function findPaseoCli(
  env = process.env,
  platform = process.platform,
  home = homedir(),
  isExecutable = executableFile,
): Promise<string | undefined> {
  const path = pathApi(platform);
  const windows = platform === "win32";
  const names = windows ? ["paseo.exe", "paseo.cmd", "paseo.bat"] : ["paseo"];
  const onPath = pathFolders(env, platform);
  const folders = [...onPath, path.join(home, ".local", "bin")];
  if (windows) {
    if (env.APPDATA) folders.push(path.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) folders.push(path.join(env.LOCALAPPDATA, "Programs", "Paseo", "resources", "bin"));
    if (env.ProgramFiles) folders.push(path.join(env.ProgramFiles, "Paseo", "resources", "bin"));
  } else if (platform === "darwin") {
    folders.push("/opt/homebrew/bin", "/usr/local/bin", "/Applications/Paseo.app/Contents/Resources/bin",
      path.join(home, "Applications", "Paseo.app", "Contents", "Resources", "bin"));
  } else {
    folders.push("/usr/local/bin", "/usr/bin", "/opt/Paseo/resources/bin");
  }

  const overrides = [env.PASEO_BIN, env.PASEO_CLI].filter((value): value is string => Boolean(value));
  const candidates = overrides.flatMap((value) => {
    const command = unquote(value).replace(/^~(?=[\\/])/, home);
    if (path.isAbsolute(command)) return [command];
    if (path.basename(command) !== command) return [];
    const variants = windows && !path.extname(command) ? [".exe", ".cmd", ".bat"].map((ext) => command + ext) : [command];
    return onPath.flatMap((folder) => variants.map((name) => path.join(folder, name)));
  });
  for (const candidate of new Set([...candidates, ...folders.flatMap((folder) => names.map((name) => path.join(folder, name)))])) {
    if (path.isAbsolute(candidate) && await isExecutable(candidate, platform)) return candidate;
  }
}
