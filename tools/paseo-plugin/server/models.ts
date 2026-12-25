// 设置里的「模型表」：能选的模型从 Paseo 取（Paseo 里派得了的每一家，server/providers.ts），连同哪几家用不了同步给 pg（pg next、pg take 给建议要用），
// 读表、改一格、撤回覆盖都调 pg models。启动和定时刷新走 Paseo 命令行，打开「模型表」时用 SDK 取实时清单。
import { isDeepStrictEqual } from "node:util";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { execCommand } from "@getpaseo/plugin/server";
import { findPaseoCli } from "./paseo-cli";
import { cachedNames, type Cell, listInput, listSkip, type modelSetRpc, type modelTableRpc, type Offered } from "../shared/models";
import { type Problem, problem } from "../shared/problem";
import { forgetModels, modelTableArgs } from "./dispatch";
import { pgError, pgProblem, ProblemError, runPg, runPgInput } from "./pg";
import { readIndex } from "./projects";
import { modelsFromCli, offeredFromCli, readOffered } from "./providers";
import { makeQueue } from "./queue";
import { hasToolchainConsent, withToolchainLock } from "./toolchain";

type Paseo = PluginHandlerContext["paseo"];

let offered: Offered[] = [];
let syncedAt: number | null = null;
let syncError: Problem | null = null;
let lastInput: ReturnType<typeof listInput> | undefined;
let cliSyncing: Promise<void> | undefined;
// CLI 和 SDK 按顺序取和交，避免先取的快照等得久，盖掉后来那份。
const queue = makeQueue();

/** 删除计划数据也删掉了磁盘上的模型清单，下一次接入或安装会重新同步。 */
export function forgetModelListSync(): void {
  offered = [];
  syncedAt = null;
  syncError = null;
  lastInput = undefined;
  forgetModels();
}

export async function modelsMaySync(
  consented = hasToolchainConsent,
  hasProjects = async () => (await readIndex()).projects.length > 0,
): Promise<boolean> {
  return await consented() || await hasProjects();
}

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

const syncDeps = { maySync: modelsMaySync, write: runPgInput };

async function record(
  next: Offered[],
  { fromSdk = false, signal }: { fromSdk?: boolean; signal?: AbortSignal } = {},
  deps = syncDeps,
): Promise<void> {
  // CLI 清单少了模式详情、档显示名和折叠标记，且启动时各家可能还在初始化；页面只用从 SDK 取的完整清单。
  if (fromSdk) offered = next;
  try {
    // 取模型可能等很久，写之前重新检查，防止同时清理时又建回数据目录。
    await withToolchainLock(async () => {
      if (!(await deps.maySync()) || signal?.aborted) return;
      const skip = listSkip(next);
      if (skip) {
        if (!signal) throw new ProblemError(skip);
        return;
      }
      // 交整份清单让 pg 标出删除的家。只有交成功才记住这份，失败下轮重试。
      const input = listInput(next);
      if (!signal || !isDeepStrictEqual(input, lastInput)) {
        await deps.write(["models", "list-set", "--snapshot"], JSON.stringify(input));
        lastInput = input;
        syncedAt = Date.now();
        forgetModels();
      }
      syncError = null;
    });
  } catch (caught) {
    const error = pgProblem(caught);
    if (!signal || !isDeepStrictEqual(error, syncError)) {
      console.error(`[models] model list not handed to pg: ${error.detail ?? error.code}`);
    }
    syncError = error;
  }
}

/** 打开「模型表」时：从 Paseo 取一份当前快照。 */
async function syncFromPaseo(
  paseo: Paseo,
  deps: { read?: typeof readOffered; sync?: typeof syncDeps } = {},
): Promise<void> {
  let next: Offered[];
  try {
    next = await (deps.read ?? readOffered)(paseo);
  } catch (caught) {
    syncError = problem("paseo-models-failed", {}, errorText(caught));
    console.error(`[models] could not get the model list from Paseo: ${errorText(caught)}`);
    return;
  }
  await record(next, { fromSdk: true }, deps.sync ?? syncDeps);
}

async function cliJson(cli: string, args: string[], signal?: AbortSignal): Promise<unknown> {
  const { stdout } = await execCommand(cli, args, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env: process.env, signal });
  return JSON.parse(stdout) as unknown;
}

type CliDeps = typeof syncDeps & { command: () => string | undefined | Promise<string | undefined>; read: typeof cliJson };
const cliDeps: CliDeps = { ...syncDeps, command: () => findPaseoCli(), read: cliJson };

/**
 * 插件启动时手里没有 SDK：调 Paseo 命令行取同一份清单。先 `paseo provider ls --json` 看有哪几家、
 * 哪几家没启用、用不了，再逐家 `paseo provider models <家> --json`（还在认的也取）。
 */
export function syncAtStart(deps: CliDeps = cliDeps): Promise<void> {
  return syncFromCliOnce(undefined, deps);
}

export function syncOnRefresh(signal: AbortSignal, deps: CliDeps = cliDeps): Promise<void> {
  return syncFromCliOnce(signal, deps);
}

function syncFromCliOnce(signal?: AbortSignal, deps: CliDeps = cliDeps): Promise<void> {
  cliSyncing ??= queue("model-list", () => syncFromCli(signal, deps)).catch((error) => {
    if (!signal?.aborted) console.error(`[models] Could not sync the model list: ${pgError(error)}`);
  }).finally(() => { cliSyncing = undefined; });
  return cliSyncing;
}

async function syncFromCli(signal: AbortSignal | undefined, deps: CliDeps): Promise<void> {
  if ((!signal && syncedAt !== null) || signal?.aborted || !(await deps.maySync())) return;
  const cli = await deps.command();
  if (!cli) {
    if (!signal) console.error("[models] Paseo CLI not found; skipping the model list sync at startup until the model table is opened");
    return;
  }
  const rows = await deps.read(cli, ["provider", "ls", "--json"], signal);
  const heads = (Array.isArray(rows) ? rows : []).map(offeredFromCli).filter((o): o is Offered => o !== null);
  const next = await Promise.all(
    heads.map(async (head): Promise<Offered> => {
      // 插件起来时 Paseo 多半也刚起，各家还在认：照样取，provider models 会等它认完
      if (head.error && (signal || !head.pending)) return head;
      try {
        const models = modelsFromCli(await deps.read(cli, ["provider", "models", head.provider, "--json"], signal));
        return { ...head, pending: false, models, error: models.length ? null : problem("provider-no-models") };
      } catch (caught) {
        // 后台某一家的命令失败时先沿用 pg 缓存，下一轮再试。
        return { ...head, pending: Boolean(signal), error: problem("provider-error", {}, pgError(caught)) };
      }
    }),
  );
  if (!signal?.aborted) await record(next, { signal }, deps);
}

export async function getModelTable(
  { project, sync }: RpcInput<typeof modelTableRpc>,
  { paseo }: PluginHandlerContext,
  deps: { read?: typeof readOffered; show?: (project: string | null) => Promise<string>; sync?: typeof syncDeps } = {},
): Promise<RpcOutput<typeof modelTableRpc>> {
  if (sync || !offered.length) {
    await queue("model-list", async () => {
      if (sync || !offered.length) await syncFromPaseo(paseo, deps);
    });
  }
  const base = { project, offered, syncedAt, syncError };
  try {
    const raw = await (deps.show ? deps.show(project) : runPg(modelTableArgs(project, "show")));
    const shown = JSON.parse(raw) as {
      cells?: Record<string, Cell>;
      model_list?: unknown;
    };
    return { ...base, cells: shown.cells ?? {}, cached: cachedNames(shown.model_list), error: null };
  } catch (caught) {
    return { ...base, cells: {}, cached: {}, error: pgProblem(caught) };
  }
}

export async function setModelCell({ project, row, value, lang }: RpcInput<typeof modelSetRpc>): Promise<RpcOutput<typeof modelSetRpc>> {
  const cell = value ? { provider: value.provider, model: value.model, ...(value.effort ? { effort: value.effort } : {}) } : null;
  try {
    await runPg(modelTableArgs(project, "set", JSON.stringify({ [row]: cell })), undefined, lang);
    forgetModels();
    return { ok: true, error: null };
  } catch (caught) {
    return { ok: false, error: pgProblem(caught) };
  }
}
