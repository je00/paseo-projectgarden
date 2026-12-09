// 定时刷新项目数据：每 2 分钟对本机项目列表里的每个项目调一次 pg refresh（取远端、检查代码健康、补代码量缓存、
// 清记录，spec「刷新项目数据」）。一个项目上一次还没回来就不起第二个；pg 自己带锁，别处也可能在调，
// 撞上了 pg refresh --json 输出 {"skipped": true}、返回 0，算正常跳过（不算好也不算坏）。返回非零记进插件日志（英文），
// 同一个原因只记一次，好了再记一句；下一轮照常调。后台定时的不设 PG_LANG。
// 轮次的逻辑（makeRefresher）只收注入的函数，测试直接调（tests/refresh.test.mts）。
import { homedir } from "node:os";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { pgError, resolvePg } from "./pg";
import { portfolio } from "./projects";

const EVERY_MS = 2 * 60_000;
/**
 * 一轮最多等这么久。代码健康要跑的时候一轮几分钟（编译加测试，pg 给每条代码健康命令 10 分钟），第一次接入的项目
 * 还要补一周前的记录；给足 20 分钟，过了就连它起的代码健康命令一起停掉（不停的话下一轮会跟它在同一个目录里检查代码健康）。
 */
export const TIMEOUT_MS = 20 * 60_000;
/** 停了等这么久还不退，再强杀。 */
const KILL_GRACE_MS = 10_000;

export interface RunResult {
  /** 退出码；没起来、被信号停掉的是 null。 */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RefreshDeps {
  /** 本机项目列表：名字和配置路径。 */
  projects(): Promise<{ name: string; config: string }[]>;
  run(config: string, signal: AbortSignal): Promise<RunResult>;
  log(line: string): void;
}

/** 退出码不是 0 时的原因（写日志）：pg 打在标准错误里的几行（取远端失败是一个仓库一行），没有就写退出码。 */
export function failure(result: RunResult, timeout = TIMEOUT_MS): string | null {
  if (result.timedOut) return `timed out after ${Math.round(timeout / 60_000)} min; stopped, will retry next round`;
  if (result.code === 0) return null;
  const said = result.stderr.trim() || result.stdout.trim();
  return said || (result.code === null ? "killed" : `exit code ${result.code}`);
}

/**
 * 撞上别人那一轮（锁被占）：pg refresh --json 输出 {"skipped": true}（跑完了是 false）。
 * 这一轮什么都没做，不能当成好了：不然一直失败的项目会「没成、好了、没成」地反复记。
 */
export function skipped(result: RunResult): boolean {
  if (result.code !== 0 || result.timedOut) return false;
  try {
    return (JSON.parse(result.stdout) as { skipped?: unknown }).skipped === true;
  } catch {
    return false;
  }
}

/**
 * 一轮：每个项目各调一次，互不等。上一次还在跑的项目这轮不调；每个项目记着上次的原因，
 * 原因变了才记日志，好了记一句「好了」。
 */
export function makeRefresher(deps: RefreshDeps) {
  /** 正在跑的那一轮；跑完前又要「现在就调」的，等它完了接着跑的那一轮。 */
  const running = new Map<string, Promise<void>>();
  const again = new Map<string, Promise<void>>();
  const lastError = new Map<string, string>();
  let batch = new AbortController();

  async function attempt(name: string, config: string, signal: AbortSignal): Promise<void> {
    let result: RunResult;
    try {
      result = await deps.run(config, signal);
    } catch (caught) {
      result = { code: null, stdout: "", stderr: caught instanceof Error ? caught.message : String(caught), timedOut: false };
    }
    if (signal.aborted || skipped(result)) return;
    const error = failure(result);
    const before = lastError.get(config);
    if (error === null) {
      if (before !== undefined) deps.log(`[refresh] ${name}: pg refresh recovered`);
      lastError.delete(config);
    } else if (error !== before) {
      deps.log(`[refresh] ${name}: pg refresh failed: ${error}`);
      lastError.set(config, error);
    }
  }

  function one(name: string, config: string): Promise<void> {
    const run = attempt(name, config, batch.signal).finally(() => running.delete(config));
    running.set(config, run);
    return run;
  }

  /** 起这一轮，等这一轮起了的都回来（测试用；定时器不等）。 */
  async function tick(): Promise<void> {
    const { signal } = batch;
    if (signal.aborted) return;
    let list: { name: string; config: string }[];
    try {
      list = await deps.projects();
    } catch (caught) {
      const error = `cannot read the local project list: ${caught instanceof Error ? caught.message : String(caught)}`;
      if (lastError.get("") !== error) deps.log(`[refresh] ${error}`);
      lastError.set("", error);
      return;
    }
    if (signal.aborted) return;
    lastError.delete("");
    await Promise.all(list.filter((p) => !running.has(p.config)).map((p) => one(p.name, p.config)));
  }

  /**
   * 不等下一轮，现在就调这一个。它正在跑的那一轮可能是改动之前起的：等它跑完再跑一轮；
   * 等的时候又来的并进同一轮，那时定时的已经起了一轮就等那一轮。
   */
  function now(name: string, config: string): Promise<void> {
    const { signal } = batch;
    if (signal.aborted) return Promise.resolve();
    const current = running.get(config);
    if (!current) return one(name, config);
    let next = again.get(config);
    if (!next) {
      next = current.then(() => {
        again.delete(config);
        if (!signal.aborted) return running.get(config) ?? one(name, config);
      });
      again.set(config, next);
    }
    return next;
  }

  /** 删除计划数据前停掉本插件的后台刷新，避免它重建刚清掉的项目缓存。 */
  async function pause<T>(job: () => Promise<T>): Promise<T> {
    batch.abort();
    try {
      await Promise.allSettled(running.values());
      return await job();
    } finally {
      batch = new AbortController();
    }
  }

  return { tick, now, pause, stop: () => batch.abort() };
}

/** 跑一次 pg refresh：自成一个进程组，超时连它起的代码健康命令一起停。 */
export function runRefresh(config: string, timeout = TIMEOUT_MS, signal?: AbortSignal): Promise<RunResult> {
  return runGroup(["refresh", "--json", "--config", config], timeout, process.env, signal);
}

/**
 * 跑一条会起子进程的 pg（pg refresh、pg health measure）：自成一个进程组，超时先 SIGTERM 整组（pg 收掉子进程、删临时检出），
 * 过 KILL_GRACE_MS 还不退再 SIGKILL。env 默认照进程原来的环境（后台定时的不设 PG_LANG）。
 */
export async function runGroup(args: string[], timeout: number, env = process.env, signal?: AbortSignal): Promise<RunResult> {
  const invocation = await resolvePg(env);
  if (signal?.aborted) return { code: null, stdout: "", stderr: "", timedOut: false };
  return new Promise((resolve) => {
    const child = spawnProcess(invocation.command, [...invocation.prefix, ...args], {
      stdio: "pipe", cwd: homedir(), env: invocation.env, detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const stop = (signal: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, signal);
      } catch {
        // 已经退了
      }
    };
    const stopGroup = () => {
      if (process.platform === "win32") {
        void terminateProcess(child).catch((error) => { stderr ||= pgError(error); });
        return;
      }
      stop("SIGTERM");
      setTimeout(() => stop("SIGKILL"), KILL_GRACE_MS).unref();
    };
    signal?.addEventListener("abort", stopGroup, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stopGroup();
    }, timeout);
    const finish = (code: number | null) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stopGroup);
      resolve({ code, stdout, stderr, timedOut });
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => {
      stderr ||= pgError(error);
      finish(null);
    });
    child.on("close", finish);
  });
}

let active: ReturnType<typeof makeRefresher> | null = null;

/**
 * 改了一个项目的测试健康（预算、档）、补测完了：pg health show 里各项的现值、界限、状态是上次量的那一次的，
 * 要再评估一次才按新设置、新实测判。现在就调这个项目的 pg refresh（正在跑就等它完了再跑一轮），
 * 跟定时那几轮共用「一个项目同时只跑一次」；回来时这一轮跑完了。
 */
export function refreshProjectNow(project: { name: string; config: string }): Promise<void> {
  return active ? active.now(project.name, project.config) : Promise.resolve();
}

export function withProjectRefreshPaused<T>(job: () => Promise<T>): Promise<T> {
  return active ? active.pause(job) : job();
}

export function startProjectRefresh(syncModels: (signal: AbortSignal) => Promise<void>): () => void {
  const refresher = makeRefresher({
    projects: portfolio,
    run: (config, signal) => runRefresh(config, TIMEOUT_MS, signal),
    log: (line) => console.error(line),
  });
  const models = new AbortController();
  active = refresher;
  void refresher.tick();
  const timer = setInterval(() => {
    void syncModels(models.signal);
    void refresher.tick();
  }, EVERY_MS);
  return () => {
    clearInterval(timer);
    models.abort();
    refresher.stop();
    if (active === refresher) active = null;
  };
}
