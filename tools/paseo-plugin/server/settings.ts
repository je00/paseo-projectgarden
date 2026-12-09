// 设置页「通用」：本机时区、项目模板语言、提交规范检查。
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";
import { problem } from "../shared/problem";
import {
  commitMsgModeSchema,
  type projectCommitMsgSetRpc,
  type projectCommitMsgShowRpc,
  type projectLanguageRpc,
  type timezoneSetRpc,
  type timezoneShowRpc,
} from "../shared/settings";
import { notLocal, projectOf, refreshAfterChange } from "./board";
import { LANGUAGE_PUSH_WHY } from "./i18n/session";
import { hasPgLauncher, type PgResult, resultProblem, runPgResult } from "./pg";
import { portfolio, validatedConfig, type PortfolioProject } from "./projects";
import { planWrites } from "./queue";
import { withToolchainLock } from "./toolchain";

type Pg = (args: string[], timeout?: number, lang?: "en" | "zh" | null) => Promise<PgResult>;

export interface SettingsDeps {
  pg: Pg;
  /** 这台机器的系统时区：插件进程起来时的环境，pg 的 PG_TZ 管不着它。 */
  systemZone: () => string | null;
  refresh: () => Promise<void>;
}

const realDeps: SettingsDeps = {
  pg: runPgResult,
  systemZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || null,
  refresh: refreshAfterChange,
};

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export async function timezoneShow(deps: SettingsDeps): Promise<RpcOutput<typeof timezoneShowRpc>> {
  const system = deps.systemZone();
  const result = await deps.pg(["timezone", "show", "--json"]);
  if (result.code !== 0) return { configured: null, effective: null, system, error: resultProblem(result) };
  try {
    const raw = JSON.parse(result.stdout) as { configured?: unknown; effective?: unknown };
    return { configured: str(raw.configured), effective: str(raw.effective), system, error: null };
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : String(caught);
    return { configured: null, effective: null, system, error: problem("pg-bad-output", { command: "pg timezone show" }, detail) };
  }
}

/** 改本机时区（IANA 名或 system）；成了马上重算看板，日期按新时区排。 */
export async function timezoneSet(deps: SettingsDeps, input: RpcInput<typeof timezoneSetRpc>): Promise<RpcOutput<typeof timezoneSetRpc>> {
  const result = await deps.pg(["timezone", "set", input.timezone], undefined, input.lang);
  if (result.code !== 0) return { ok: false, error: problem("timezone-set-failed", {}, resultProblem(result).detail) };
  await deps.refresh();
  return { ok: true, error: null };
}

export interface LanguageDeps extends SettingsDeps {
  /** 看板项目 id 对到本机的托管计划仓目录和配置；不在本机是 null。 */
  locate: (project: string) => Promise<{ key?: string; plan: string; config: string } | null>;
}

/**
 * 改项目模板语言：改托管计划仓工作区里 config.json 的 language，再 pg plan push 只推这一个文件。
 * 已经是这个语言的不动、回 ok；理由照新语言写（那是写进计划仓提交的话）。
 */
export async function projectLanguage(deps: LanguageDeps, input: RpcInput<typeof projectLanguageRpc>): Promise<RpcOutput<typeof projectLanguageRpc>> {
  const where = await deps.locate(input.project);
  if (!where) return { ok: false, error: notLocal(input.project) };
  return planWrites(where.key ?? input.project, async () => {
    const path = join(where.plan, "config.json");
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    } catch (caught) {
      return { ok: false, error: problem("language-set-failed", {}, caught instanceof Error ? caught.message : String(caught)) };
    }
    if (config.language === input.language) return { ok: true, error: null };
    config.language = input.language;
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
    const args = ["plan", "push", "config.json", "--config", where.config, "--why", LANGUAGE_PUSH_WHY[input.language]];
    const result = await deps.pg(args, undefined, input.lang);
    if (result.code !== 0) return { ok: false, error: problem("language-set-failed", {}, resultProblem(result).detail) };
    await deps.refresh();
    return { ok: true, error: null };
  });
}

export function handleTimezoneShow(): Promise<RpcOutput<typeof timezoneShowRpc>> {
  return timezoneShow(realDeps);
}

export function handleTimezoneSet(input: RpcInput<typeof timezoneSetRpc>): Promise<RpcOutput<typeof timezoneSetRpc>> {
  return timezoneSet(realDeps, input);
}

export function handleProjectLanguage(input: RpcInput<typeof projectLanguageRpc>): Promise<RpcOutput<typeof projectLanguageRpc>> {
  return projectLanguage({ ...realDeps, locate: projectOf }, input);
}

type SettingsProject = Pick<PortfolioProject, "key" | "name" | "plan" | "config">;

interface CommitMsgDeps extends SettingsDeps {
  list: () => Promise<SettingsProject[]>;
  locate: (project: string) => Promise<SettingsProject | null>;
  readSaved: (plan: string) => Promise<string | null>;
  hasLauncher: () => Promise<boolean>;
}

const commitMsgDeps: CommitMsgDeps = {
  ...realDeps,
  list: portfolio,
  locate: projectOf,
  readSaved: validatedConfig,
  hasLauncher: hasPgLauncher,
};

const commitConfig = z.looseObject({
  commit_msg: commitMsgModeSchema.optional(),
  repos: z.array(z.object({
    name: z.string(),
    label: z.string().optional(),
    commit_msg: commitMsgModeSchema.optional(),
  })).optional(),
});

const hookProblems = z.array(z.object({ where: z.string(), kind: z.string() }));

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function projectCommitMsgShow(deps: CommitMsgDeps): Promise<RpcOutput<typeof projectCommitMsgShowRpc>> {
  try {
    const projects = await Promise.all((await deps.list()).map(async ({ key: project, name, plan }) => {
      const row = { project, name };
      try {
        const config = commitConfig.parse(JSON.parse(await deps.readSaved(plan) ?? "null"));
        return { ...row, mode: config.commit_msg ?? "warn", hasOverrides: config.repos?.some((repo) => repo.commit_msg !== undefined) ?? false, error: null };
      } catch {
        return { ...row, mode: null, hasOverrides: false, error: problem("commit-msg-read-failed") };
      }
    }));
    return { projects, error: null };
  } catch (caught) {
    return { projects: [], error: problem("commit-msg-read-failed", {}, errorText(caught)) };
  }
}

type CommitMsgInput = RpcInput<typeof projectCommitMsgSetRpc>;
type CommitMsgOutput = RpcOutput<typeof projectCommitMsgSetRpc>;

async function refreshCommitHooks(deps: CommitMsgDeps, target: string[], input: CommitMsgInput, config: z.infer<typeof commitConfig>) {
  const installed = await deps.pg(["hooks", ...target], undefined, input.lang);
  if (installed.code !== 0) return resultProblem(installed);
  const checked = await deps.pg(["hooks", "--check", "--json", ...target], undefined, input.lang);
  if (checked.code === 0) return null;
  const issues = checked.code === 1 && hookProblems.safeParse(JSON.parse(checked.stdout || "null"));
  if (!issues || !issues.success) return resultProblem(checked);
  const enabled = config.repos?.filter((repo) => (repo.commit_msg ?? input.mode) !== "off");
  const affected = issues.data.filter(({ kind, where }) => kind === "commit-msg" ||
    (kind === "core.hooksPath" && (enabled ? enabled.some((repo) => (repo.label ?? repo.name) === where) : input.mode !== "off")));
  return affected.length
    ? problem("commit-msg-hooks-failed", {}, [...new Set(affected.map(({ where }) => where))].join(", "))
    : null;
}

export async function projectCommitMsgSet(deps: CommitMsgDeps, input: CommitMsgInput): Promise<CommitMsgOutput> {
  const where = await deps.locate(input.project);
  if (!where) return { ok: false, error: notLocal(input.project) };
  return planWrites(where.key, async () => {
    if (!await deps.hasLauncher()) return { ok: false, error: problem("adopt-hooks-needs-toolchain") };
    const target = ["--config", where.config];
    let config: z.infer<typeof commitConfig>;
    try {
      const draft = JSON.parse(await readFile(where.config, "utf8"));
      config = commitConfig.parse(draft);
      if (config.commit_msg !== input.mode) {
        const temporary = `${where.config}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, `${JSON.stringify({ ...draft, commit_msg: input.mode }, null, 2)}\n`, { flag: "wx" });
          await rename(temporary, where.config);
        } finally {
          await rm(temporary, { force: true });
        }
      }
    } catch (caught) {
      return { ok: false, error: problem("commit-msg-set-failed", {}, errorText(caught)) };
    }
    const pushed = await deps.pg(["plan", "push", "config.json", ...target], undefined, input.lang);
    let pushError = pushed.code === 0
      ? null
      : pushed.problem ?? problem("commit-msg-set-failed", {}, resultProblem(pushed).detail);
    try {
      // pg can commit locally and still report a sync failure. Apply the committed mode on this host.
      if (pushed.code === 3) {
        const saved = commitConfig.safeParse(JSON.parse(await deps.readSaved(where.plan) ?? "null"));
        if (!saved.success || saved.data.commit_msg !== input.mode) return { ok: false, error: pushError };
        config = saved.data;
        pushError = problem("commit-msg-sync-failed", {}, resultProblem(pushed).detail);
      } else if (pushError) {
        return { ok: false, error: pushError };
      }
      const hookError = await refreshCommitHooks(deps, target, input, config);
      const error = hookError ? problem("commit-msg-hooks-failed", {}, hookError.detail) : pushError;
      return { ok: !error, error };
    } catch (caught) {
      return { ok: false, error: pushError ?? problem("commit-msg-hooks-failed", {}, errorText(caught)) };
    } finally {
      await deps.refresh();
    }
  });
}

export function handleProjectCommitMsgShow() {
  return projectCommitMsgShow(commitMsgDeps);
}

export function handleProjectCommitMsgSet(input: CommitMsgInput) {
  return withToolchainLock(() => projectCommitMsgSet(commitMsgDeps, input));
}
