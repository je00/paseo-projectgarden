// 跑 pg 和 git。本机的 pg 用绝对路径，没装时用插件内置源码。本机项目列表在 projects.ts。
import { homedir } from "node:os";
import { execCommand, spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { type Problem, problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { BUNDLE_UNAVAILABLE, type PluginBundle, pluginBundle } from "./plugindir";

import { findPgLauncher, findPython, hasGit } from "./pg-launcher";

export { PG } from "./pg-launcher";
const TIMEOUT_MS = 60_000;

/**
 * 跑 pg 的环境：界面发起的操作带界面语言（PG_LANG），pg 报的原话跟界面一个语言；后台定时的不带，照进程原来的环境。
 */
export function envFor(lang?: PgLang | null): NodeJS.ProcessEnv {
  return lang ? { ...process.env, PG_LANG: lang } : process.env;
}

/** 只带得走一句原话的地方（日志、包进别的代号）用：外部原话；超时没有原话，补一句等了多久。 */
export function problemReason(problem: Problem): string | null {
  return problem.detail ?? (problem.code === "pg-timeout" ? `pg timed out after ${problem.params.seconds} seconds` : null);
}

/** 出错时带着代号抛：调用的一方用 toProblem 原样取回。 */
export class ProblemError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problemReason(problem) ?? problem.code);
    this.problem = problem;
  }
}

interface PgInvocation {
  command: string;
  prefix: string[];
  env: NodeJS.ProcessEnv;
}

const pgDeps = { launcher: findPgLauncher, python: findPython, git: hasGit, bundle: pluginBundle };

export async function hasPgLauncher(): Promise<boolean> {
  return Boolean(await findPgLauncher());
}

export function isPrereqMissing(code: string): boolean {
  return code === "python-missing" || code === "git-missing" || code === "python-git-missing";
}

/** 每次检查入口是否还在，清理过的主机下一次立即回落到内置源码。 */
export async function resolvePg(env = process.env, bundled = false, deps = pgDeps, platform = process.platform): Promise<PgInvocation> {
  const [python, gitOk] = await Promise.all([deps.python(env, platform), deps.git(env, platform)]);
  if (!python && !gitOk) throw new ProblemError(problem("python-git-missing"));
  if (!python) throw new ProblemError(problem("python-missing"));
  if (!gitOk) throw new ProblemError(problem("git-missing"));
  const launcher = bundled ? undefined : await deps.launcher(platform);
  // On Windows the extensionless launcher is for Git Bash. Node can run the .cmd shim.
  if (launcher && (platform !== "win32" || launcher.toLowerCase().endsWith(".cmd"))) {
    return { command: launcher, prefix: [], env };
  }
  const bundle = await deps.bundle();
  if (!bundle) throw new ProblemError(problem("pg-not-run", {}, BUNDLE_UNAVAILABLE));
  return {
    command: python.command,
    prefix: [...python.prefix, "-m", "pgtool"],
    // Windows pipes otherwise use the ANSI code page; pg reads and writes UTF-8.
    env: { ...env, PYTHONPATH: bundle.pgSource, PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" },
  };
}

/** execFile 抛的错：到点被停掉的它只报 Command failed，看不出是超时，换成 pg-timeout。输出超限也会停掉进程，跟别的错一样原样交回。 */
export function pgFailure(caught: unknown, timeout: number): unknown {
  const { killed, code, stderr } = caught as { killed?: boolean; code?: unknown; stderr?: string };
  if (!killed || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return caught;
  return new ProblemError(problem("pg-timeout", { seconds: Math.round(timeout / 1000) }, stderr?.trim() || null));
}

export async function runPg(args: string[], timeout = TIMEOUT_MS, lang?: PgLang | null): Promise<string> {
  const invocation = await resolvePg(envFor(lang));
  try {
    const { stdout } = await execCommand(invocation.command, [...invocation.prefix, ...args], {
      timeout, maxBuffer: 64 * 1024 * 1024, cwd: homedir(), env: invocation.env,
    });
    return stdout;
  } catch (caught) {
    throw pgFailure(caught, timeout);
  }
}

/** 跑一条要从标准输入收数据的 pg 命令（pg models list-set）。退出码不是 0 时带着标准错误报错。 */
export async function runPgInput(args: string[], input: string, timeout = TIMEOUT_MS): Promise<string> {
  const result = await runPgResult(args, timeout, undefined, input);
  if (result.code !== 0 || result.timedOut) throw new ProblemError(resultProblem(result));
  return result.stdout;
}

export interface PgResult {
  /** 退出码；没起来、被停掉的是 null。 */
  code: number | null;
  stdout: string;
  stderr: string;
  /** 超时停掉的：等了几秒。 */
  timedOut?: number;
  problem?: Problem;
}

/**
 * 跑一条 pg，不管退出码都把标准输出、标准错误交回来（计划同步按退出码和原话分情况）。lang 见 envFor；
 * input 是交给标准输入的原文（收件箱的答复、备注），不给是空的。
 */
export function runPgResult(args: string[], timeout = TIMEOUT_MS, lang?: PgLang | null, input = ""): Promise<PgResult> {
  return runResult(args, timeout, lang, input, false);
}

/** 用户可能安装了旧版外部 pg，工具链协议和要同步的源码都以插件内置版本为准。 */
export function runBundledPg(args: string[], lang?: PgLang): Promise<PgResult> {
  return runResult(args, TIMEOUT_MS, lang, "", true);
}

async function runResult(args: string[], timeout: number, lang: PgLang | null | undefined, input: string, bundled: boolean): Promise<PgResult> {
  let invocation: PgInvocation;
  try {
    invocation = await resolvePg(envFor(lang), bundled);
  } catch (error) {
    return { code: null, stdout: "", stderr: pgError(error), problem: pgProblem(error) };
  }
  return new Promise((resolve) => {
    const child = spawnProcess(invocation.command, [...invocation.prefix, ...args], { stdio: "pipe", cwd: homedir(), env: invocation.env });
    let stdout = "";
    let stderr = "";
    let timedOut: number | undefined;
    const timer = setTimeout(() => {
      timedOut = Math.round(timeout / 1000);
      void terminateProcess(child);
    }, timeout);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || pgError(error), ...(timedOut ? { timedOut } : {}) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ...(timedOut ? { timedOut } : {}) });
    });
    // pg 先退出（参数不对）时写标准输入会报 EPIPE，退出码和原话照上面交回
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** 跑一条按字节收标准输出的 pg（pg attach show --out -）：标准输出原样交回，超过 maxBytes 就停掉它、按超时那样报。 */
export async function runPgBytes(args: string[], timeout: number, maxBytes: number): Promise<Omit<PgResult, "stdout"> & { stdout: Buffer }> {
  let invocation: PgInvocation;
  try {
    invocation = await resolvePg(envFor());
  } catch (error) {
    return { code: null, stdout: Buffer.alloc(0), stderr: pgError(error), problem: pgProblem(error) };
  }
  return new Promise((resolve) => {
    const child = spawnProcess(invocation.command, [...invocation.prefix, ...args], { stdio: "pipe", cwd: homedir(), env: invocation.env });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let timedOut: number | undefined;
    const stop = () => {
      timedOut = Math.round(timeout / 1000);
      void terminateProcess(child);
    };
    const timer = setTimeout(stop, timeout);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) stop();
      else chunks.push(chunk);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const done = (code: number | null, said: string) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(chunks), stderr: said, ...(timedOut ? { timedOut } : {}) });
    };
    child.on("error", (error) => done(null, stderr || pgError(error)));
    child.on("close", (code) => done(code, stderr));
    child.stdin.end();
  });
}

/** 在 cwd 跑一条 git（查分支在哪、读回工作副本检出的分支），退出码不是 0 时 ok 为假。 */
export async function git(cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  try {
    const { stdout } = await execCommand("git", ["-C", cwd, ...args], { timeout: 30_000, env: process.env });
    return { ok: true, stdout };
  } catch {
    return { ok: false, stdout: "" };
  }
}

/** 出错时 pg 把原因打在标准错误里，取最后一行（写日志、放进 detail）。 */
export function pgError(error: unknown): string {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  const text = typeof stderr === "string" && stderr.trim() ? stderr : error instanceof Error ? error.message : String(error);
  const lines = text.trim().split("\n");
  return lines[lines.length - 1] ?? text;
}

/** runPg、runPgInput 抛的错换成代号：pg 报的最后一行放 detail；带着代号抛的原样取回。 */
export function pgProblem(caught: unknown): Problem {
  if (caught instanceof ProblemError) return caught.problem;
  return problem("pg-failed", {}, pgError(caught));
}

/** 别处抛的错（Paseo、读文件）换成代号：带着代号的原样取回，带标准错误的按 pg 的算，别的原话放 detail。 */
export function toProblem(caught: unknown): Problem {
  if (caught instanceof ProblemError) return caught.problem;
  if (typeof (caught as { stderr?: unknown } | null)?.stderr === "string") return pgProblem(caught);
  return problem("error", {}, caught instanceof Error ? caught.message : String(caught));
}

/**
 * runPgResult 没成的代号：超时 pg-timeout，没跑起来 pg-not-run，别的 pg-failed；detail 是 pg 的原话（标准错误整段，
 * 没有就标准输出；withStdout 两段都要），什么都没说的写退出码。
 */
export function resultProblem(result: PgResult, withStdout = false): Problem {
  const err = result.stderr.trim();
  const out = result.stdout.trim();
  const said = (withStdout ? [err, out].filter(Boolean).join("\n") : err || out) || null;
  if (result.problem) return result.problem;
  if (result.timedOut) return problem("pg-timeout", { seconds: result.timedOut }, said);
  if (result.code === null) return problem("pg-not-run", {}, said);
  return said ? problem("pg-failed", {}, said) : problem("pg-exit", { code: result.code });
}
