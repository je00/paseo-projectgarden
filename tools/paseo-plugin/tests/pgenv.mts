// 跑真 pg（本仓库 tools/pgtool 的源码）的临时环境，照 pgtool 的 tests/harness.py：假的 HOME 和 PASEO_HOME、
// paseo 和代理命令的替身、清掉会把 pg 引到本机真数据的环境变量。HOME/.local/bin/pg 是包一层源码的脚本（server/pg.ts 认这个路径）。
// 要在 import server/ 下的文件之前调（pg.ts 引入时就按 HOME 算好 pg 的路径）。
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(fileURLToPath(import.meta.url), "..", "..", "..", "pgtool", "src");
// 字节码跟 pgtool 的 tests/harness.py 共用一处（按源码绝对路径分目录、改了源码自动失效）：
// 不写字节码时每次 pg 都重新编译整个包，约 0.3 CPU 秒。临时 HOME 换掉前取真实的家目录。
const PYCACHE = join(process.env.PGTOOL_TEST_CACHE || join(userInfo().homedir, ".cache", "projectgarden"), "tests-pycache");

export interface PgEnv {
  tmp: string;
  profile: string;
  /** 在 dir 跑 git，返回标准输出。 */
  git(dir: string, ...args: string[]): string;
  /** 建一个本地裸仓库（本地路径看不出公开私有）。 */
  bare(name: string): string;
  /** 建一个有初始提交的检出，需要推送时才接上 origin。 */
  repo(name: string, origin?: string): string;
  cleanup(): void;
}

const windows = process.platform === "win32";

function script(path: string, unix: string, cmd: string) {
  if (windows) {
    writeFileSync(`${path}.cmd`, `@echo off\r\n${cmd}\r\n`);
  } else {
    writeFileSync(path, `#!/bin/sh\n${unix}\n`);
    chmodSync(path, 0o755);
  }
}

export function fakePg(profile: string, source: string) {
  const bin = join(profile, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "fake-pg.py"), source);
  script(join(bin, "pg"), 'exec python3 "$(dirname "$0")/fake-pg.py" "$@"', 'python "%~dp0fake-pg.py" %*');
}

export function pgEnv(prefix: string): PgEnv {
  // The native call also expands Windows 8.3 short names, matching the paths pg resolves.
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  const home = join(tmp, "home");
  const stub = join(tmp, "stub");
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  mkdirSync(stub);
  script(join(stub, "paseo"), "exit 127", "exit /b 127");
  for (const agent of ["claude", "codex"]) {
    script(join(stub, agent), 'echo "Unexpected agent launch: $0 $*" >&2\nexit 1',
      'echo Unexpected agent launch: %0 %* >&2\r\nexit /b 1');
  }
  script(join(home, ".local", "bin", "pg"), 'exec python3 -m pgtool "$@"', 'python -m pgtool %*');
  const env = process.env;
  for (const key of Object.keys(env)) {
    if (/^(PASEO_|PG_|CLAUDE_|CODEX_)/.test(key) || ["GIT_DIR", "GIT_WORK_TREE", "PYTHONDONTWRITEBYTECODE"].includes(key)) delete env[key];
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    PASEO_HOME: join(home, ".paseo"),
    PATH: `${stub}${delimiter}${env.PATH ?? ""}`,
    PYTHONPATH: SRC,
    PYTHONPYCACHEPREFIX: PYCACHE,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
  });
  const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return {
    tmp,
    profile: home,
    git,
    bare(name: string) {
      const bare = join(tmp, "remotes", `${name}.git`);
      mkdirSync(bare, { recursive: true });
      git(bare, "init", "-q", "--bare", "-b", "main");
      return bare;
    },
    repo(name: string, origin?: string) {
      const root = join(tmp, "code", name);
      mkdirSync(root, { recursive: true });
      git(root, "init", "-q", "-b", "main");
      writeFileSync(join(root, "README.md"), `${name}\n`);
      git(root, "add", "-A");
      git(root, "commit", "-q", "--no-verify", "-m", "chore: 起仓库");
      if (origin) {
        git(root, "remote", "add", "origin", origin);
        git(root, "push", "-q", "-u", "origin", "main");
      }
      return root;
    },
    cleanup() {
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
