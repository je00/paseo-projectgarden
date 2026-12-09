// 计划同步：改一个项目的同步目标（三档）、立即同步（冲突后重试也是它）、全局「确认的私有仓默认开启同步」，
// 和项目接入的 RPC。都调 pg，改完看板数据重取过才回，界面马上看到新状态。
// 判断只收注入的函数，测试直接调（tests/sync.test.mts、tests/adopt.test.mts）。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { readdir, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import type { Layers } from "../shared/board";
import { testGroups } from "../shared/health";
import {
  type adoptRpc,
  asksVisibility,
  type autoAdoptRpc,
  type candidatesRpc,
  type detachRpc,
  type ignoreRpc,
  ignoredProjectSchema,
  type restoreRpc,
  type syncDefaultRpc,
  type SyncSetInput,
  syncSetArgs,
  type syncPushRpc,
  type syncSetRpc,
} from "../shared/sync";
import { type Problem, problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { cleanupResultSchema } from "../shared/toolchain";
import { getBoard, notLocal, projectOf, refreshAfterChange } from "./board";
import { discover, type DiscoveryFs, governedLookup, isIgnored, type Governed, type PaseoProject, remoteKey } from "./discover";
import { showHealth } from "./health";
import { syncAtStart } from "./models";
import { hasPgLauncher, type PgResult, ProblemError, resultProblem, runPgResult, toProblem } from "./pg";
import { portfolio, type PortfolioProject, readIndex } from "./projects";
import { withProjectRefreshPaused } from "./refresh";
import { withToolchainLock } from "./toolchain";

export interface SyncDeps {
  project(id: string): Promise<PortfolioProject | null>;
  /** 跑一条 pg；lang 是界面语言（pg 报的原话跟界面一个语言）。 */
  pg(args: string[], lang?: PgLang): Promise<PgResult>;
  refresh(): Promise<void>;
}

const realDeps: SyncDeps = {
  project: projectOf,
  pg: (args, lang) => runPgResult(args, undefined, lang),
  refresh: refreshAfterChange,
};

type SetOutput = RpcOutput<typeof syncSetRpc>;

export async function setSync(deps: SyncDeps, input: SyncSetInput): Promise<SetOutput> {
  const fail = (error: SetOutput["error"]): SetOutput => ({ ok: false, ask: null, visibility: null, error });
  const project = await deps.project(input.project);
  if (!project) return fail(notLocal(input.project));
  const args = syncSetArgs(input);
  if (!Array.isArray(args)) return fail(args);
  const result = await deps.pg([...args, "--config", project.config], input.lang);
  if (result.code === 0) {
    await deps.refresh();
    return { ok: true, ask: null, visibility: null, error: null };
  }
  if (asksVisibility(input, result.stderr)) {
    // pg 没改目标，只记下了探到的可见性：读出来给提示用
    const shown = await deps.pg(["plan", "sync", "show", "--json", "--config", project.config]);
    let visibility: string | null = null;
    try {
      const parsed = JSON.parse(shown.stdout) as { visibility?: unknown };
      visibility = typeof parsed.visibility === "string" ? parsed.visibility : null;
    } catch {
      // 读不到就按看不出说
    }
    return { ok: false, ask: "visibility", visibility, error: null };
  }
  // pg 没成时标准错误整段是原话（同步的原因、冲突文件、下一步怎么办是几行）
  return fail(resultProblem(result));
}

export async function pushSync(deps: SyncDeps, id: string, lang?: PgLang): Promise<RpcOutput<typeof syncPushRpc>> {
  const project = await deps.project(id);
  if (!project) return { ok: false, error: notLocal(id) };
  const result = await deps.pg(["plan", "push", "--config", project.config], lang);
  // 成没成都重取：待同步清了、冲突记下了，横条要跟着变
  await deps.refresh();
  return result.code === 0 ? { ok: true, error: null } : { ok: false, error: resultProblem(result) };
}

export async function syncDefault(
  deps: Pick<SyncDeps, "pg">,
  on: boolean | null,
  read: () => Promise<boolean>,
  lang?: PgLang,
): Promise<RpcOutput<typeof syncDefaultRpc>> {
  if (on !== null) {
    const result = await deps.pg(["plan", "sync", "default", on ? "on" : "off"], lang);
    if (result.code !== 0) return { on: await read().catch(() => !on), error: resultProblem(result) };
  }
  try {
    return { on: await read(), error: null };
  } catch (caught) {
    return { on: false, error: problem("sync-settings-unreadable", {}, caught instanceof Error ? caught.message : String(caught)) };
  }
}

// ---------- RPC ----------

export function handleSyncSet(input: RpcInput<typeof syncSetRpc>): Promise<SetOutput> {
  return setSync(realDeps, input);
}

export function handleSyncPush({ project, lang }: RpcInput<typeof syncPushRpc>): Promise<RpcOutput<typeof syncPushRpc>> {
  return pushSync(realDeps, project, lang);
}

export function handleSyncDefault({ on, lang }: RpcInput<typeof syncDefaultRpc>): Promise<RpcOutput<typeof syncDefaultRpc>> {
  return syncDefault(realDeps, on, async () => (await readIndex()).privateDefault, lang);
}

// ---------- 接入项目 ----------

type BoardProject = Pick<Layers["projects"][number], "id" | "name" | "key" | "root"> & { zero_commit?: boolean };
type Managed = Governed & Pick<PortfolioProject, "key" | "config">;
type AdoptInput = RpcInput<typeof adoptRpc>;
type AdoptOutput = RpcOutput<typeof adoptRpc>;

/** 现有的测试健康提示只给手动接入且已有提交的项目。 */
async function healthOff(project: string): Promise<boolean> {
  const shown = await showHealth({ project: projectOf, pg: runPgResult, changed: async () => {} }, project);
  return shown.data ? !testGroups(shown.data).some((t) => t.group.enabled) : false;
}

interface OnboardingDeps extends DiscoveryFs, Pick<SyncDeps, "pg" | "refresh"> {
  list(): Promise<PaseoProject[]>;
  governed(): Promise<Managed[]>;
  boardProjects(): Promise<BoardProject[]>;
  hasLauncher(): Promise<boolean>;
  healthOff(project: string): Promise<boolean>;
}

const ignoredIndexSchema = z.object({ ignored_projects: z.array(ignoredProjectSchema) });
const autoAdoptSettingSchema = z.object({ auto_adopt_git: z.boolean() });

export function onboardingHandlers(deps: OnboardingDeps) {
  async function command(args: string[], lang?: PgLang): Promise<PgResult> {
    const result = await deps.pg(args, lang);
    if (result.code !== 0 || result.timedOut) throw new ProblemError(resultProblem(result));
    return result;
  }

  async function readIgnored(lang?: PgLang) {
    const { stdout } = await command(["plan", "ignored", "--json"], lang);
    return ignoredIndexSchema.parse(JSON.parse(stdout)).ignored_projects;
  }

  async function autoAdoptSetting(enabled?: boolean, lang?: PgLang): Promise<boolean> {
    const { stdout } = await command(["plan", "auto-adopt", ...(enabled === undefined ? [] : [enabled ? "on" : "off"]), "--json"], lang);
    return autoAdoptSettingSchema.parse(JSON.parse(stdout)).auto_adopt_git;
  }

  async function listedProject(id: string) {
    const found = (await deps.list()).find((project) => project.projectId === id);
    if (!found || !isAbsolute(found.projectRootPath)) return null;
    const root = await deps.realpath(found.projectRootPath).catch(() => null);
    return root ? { ...found, root, key: remoteKey(found.projectKey) } : null;
  }

  async function hookWarning(root: string, lang?: PgLang): Promise<Problem | null> {
    try {
      if (!(await deps.hasLauncher())) return problem("adopt-hooks-needs-toolchain");
      const repo = (await deps.governed()).find((item) => item.root === root);
      // pg hooks 装的是整个项目里的仓库。已有计划可能后来加过其他仓库。
      if (!repo || repo.repos.length !== 1 || (await deps.realpath(repo.repos[0]!.path)) !== root) {
        return problem("adopt-hooks-repo-scope");
      }
      await command(["hooks", "--config", repo.config], lang);
      return null;
    } catch (caught) {
      return toProblem(caught);
    }
  }

  const selected = (rows: BoardProject[], repo: Managed) =>
    rows.find((p) => p.key === repo.key) ?? rows.find((p) => p.root === repo.root);
  const adoptResult = (fields: Partial<AdoptOutput>): AdoptOutput => ({
    ok: true, skipped: false, name: null, project: null, healthHint: false, hookError: null, error: null, ...fields,
  });

  // 和工具链卸载共用一把锁：先在锁内取实时列表、设置和接入状态，再交给 pg。不同路径也可能是同一远端仓库。
  async function adopt({ projectId, auto, initGit, installHooks, lang }: AdoptInput): Promise<AdoptOutput> {
    const item = await listedProject(projectId);
    if (auto && item?.projectKind !== "git") return adoptResult({ skipped: true });
    if (!item) throw new ProblemError(problem("adopt-gone"));
    const name = item.projectDisplayName;
    const find = await governedLookup(await deps.governed(), deps.realpath);
    const existing = find(item);
    if (existing) {
      let board = selected(await deps.boardProjects(), existing);
      if (!board) {
        await deps.refresh();
        board = selected(await deps.boardProjects(), existing);
      }
      return adoptResult({ skipped: true, project: board?.id ?? null, name: board?.name ?? name });
    }
    const needsGit = item.projectKind !== "git";
    if (needsGit && !initGit) throw new ProblemError(problem("adopt-init-required"));
    if (auto) {
      const [enabled, ignored] = await Promise.all([autoAdoptSetting(undefined, lang), readIgnored(lang)]);
      if (!enabled || isIgnored(item, ignored)) return adoptResult({ skipped: true });
    }
    // 值以一个参数传入，Paseo 显示名即使以 “--” 开头也只作为名称。
    await command(["plan", "init", "--root", item.root, `--name=${name}`, ...(needsGit ? ["--init-git"] : [])], lang);
    const hookError = !auto && installHooks ? await hookWarning(item.root, lang) : null;
    await deps.refresh();
    const board = (await deps.boardProjects()).find((p) => p.root === item.root);
    if (!board) return adoptResult({ ok: false, name, hookError, error: problem("adopt-board-unavailable") });
    const healthHint = !auto && !board.zero_commit && await deps.healthOff(board.id).catch(() => false);
    return adoptResult({ name: board.name, project: board.id, healthHint, hookError });
  }

  const write = (job: () => Promise<void>) => withToolchainLock(async () => {
    try {
      await job();
      return { ok: true, error: null };
    } catch (caught) {
      return { ok: false, error: toProblem(caught) };
    }
  });

  return {
    async candidates(): Promise<RpcOutput<typeof candidatesRpc>> {
      try {
        const [list, governed, board, ignored] = await Promise.all([deps.list(), deps.governed(), deps.boardProjects(), readIgnored()]);
        const matched = governed.map((repo) => ({ ...repo, id: selected(board, repo)?.id ?? null }));
        const data = await discover(list, matched, ignored, deps);
        return { ...data, ignored: ignored.map(({ root }) => ({ root })), error: null };
      } catch (caught) {
        return { projects: [], order: {}, ignored: [], error: toProblem(caught) };
      }
    },
    adopt: (input: AdoptInput) => withToolchainLock(async () => {
      try {
        return await adopt(input);
      } catch (caught) {
        return adoptResult({ ok: false, error: toProblem(caught) });
      }
    }),
    ignore: ({ projectId, lang }: RpcInput<typeof ignoreRpc>) => write(async () => {
      const item = await listedProject(projectId);
      if (!item) throw new ProblemError(problem("adopt-gone"));
      const find = await governedLookup(await deps.governed(), deps.realpath);
      if (find(item)) throw new ProblemError(problem("adopt-gone"));
      await command(["plan", "ignore", item.root], lang);
    }),
    restore: ({ root, lang }: RpcInput<typeof restoreRpc>) => write(async () => {
      const entry = (await readIgnored(lang)).find((row) => row.root === root);
      if (!entry || !isAbsolute(entry.root)) throw new ProblemError(problem("ignored-project-missing"));
      await command(["plan", "restore", entry.root], lang);
    }),
    detach: ({ project, purgeData, lang }: RpcInput<typeof detachRpc>): Promise<RpcOutput<typeof detachRpc>> =>
      withToolchainLock(async () => {
        try {
          const board = (await deps.boardProjects()).filter((p) => p.id === project);
          const repo = board.length === 1 ? (await deps.governed()).find((p) => p.key === board[0]!.key) : undefined;
          if (!repo) throw new ProblemError(notLocal(project));
          const args = ["detach", "--json", "--config", repo.config, ...(purgeData ? ["--purge-data"] : [])];
          return await withProjectRefreshPaused(async () => {
            try {
              const result = await deps.pg(args, lang);
              // pg 退出 1 时也可能给出已经清理和尚未清理的条目。
              if (result.timedOut || (result.code !== 0 && !(result.code === 1 && result.stdout.trim()))) {
                throw new ProblemError(resultProblem(result));
              }
              const data = cleanupResultSchema.parse(JSON.parse(result.stdout));
              const ok = result.code === 0 && !data.failed.length;
              return { ok, data, error: ok ? null : problem("detach-incomplete") };
            } finally {
              await deps.refresh();
            }
          });
        } catch (caught) {
          return { ok: false, data: null, error: toProblem(caught) };
        }
      }),
    async autoAdopt({ enabled, lang }: RpcInput<typeof autoAdoptRpc>): Promise<RpcOutput<typeof autoAdoptRpc>> {
      try {
        const read = () => autoAdoptSetting(enabled, lang);
        return { enabled: await (enabled === undefined ? read() : withToolchainLock(read)), error: null };
      } catch (caught) {
        return { enabled: false, error: toProblem(caught) };
      }
    },
  };
}

/** 接入模板语言跟着界面（pg 没给 --language 时照 PG_LANG 定）。 */
function onboarding(paseo?: PluginHandlerContext["paseo"]) {
  return onboardingHandlers({
    list: async () => paseo ? (await paseo.projects.list()).projects : [],
    governed: portfolio,
    boardProjects: async () => (await getBoard()).data?.projects ?? [],
    realpath,
    // 和 pg --init-git 的判空一致。读不到时按已有文件提示。
    nonEmpty: async (root) => readdir(root).then((names) => names.some((name) => name !== ".DS_Store"), () => true),
    hasLauncher: hasPgLauncher,
    healthOff,
    pg: realDeps.pg,
    refresh: realDeps.refresh,
  });
}

export function handleCandidates(_input: RpcInput<typeof candidatesRpc>, { paseo }: PluginHandlerContext) {
  return onboarding(paseo).candidates();
}

export async function handleAdopt(input: AdoptInput, { paseo }: PluginHandlerContext) {
  const result = await onboarding(paseo).adopt(input);
  if (result.ok && !result.skipped) void syncAtStart();
  return result;
}

export function handleIgnore(input: RpcInput<typeof ignoreRpc>, { paseo }: PluginHandlerContext) {
  return onboarding(paseo).ignore(input);
}

export const { restore: handleRestore, detach: handleDetach, autoAdopt: handleAutoAdopt } = onboarding();
