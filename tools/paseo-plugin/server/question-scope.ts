import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import type { AgentToolContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { plannerMode, PLUGIN_LABEL, type Layers } from "../shared/board";
import type { QuestionLanguage } from "../shared/questions";
import { governedLookup, remoteKey, type Governed } from "./discover";
import { projectLang } from "./i18n/lang";
import { portfolio } from "./projects";

const interactiveKinds = new Set(["clarify", "promote", "group", "digest", "discuss", "configure", "configure-release", "release", "detail"]);
const askName = "pg_ask";
const resolveName = "pg_ask_resolve";
export { askName, resolveName };

type OpenScope = { labels: Readonly<Record<string, string>>; background: boolean; purpose: string };

export function canAsk({ labels, background, purpose }: OpenScope): boolean {
  if (background || purpose !== "interactive" || Object.hasOwn(labels, "pg.advance")) return false;
  if (Object.hasOwn(labels, "pg.plugin")) {
    return labels["pg.plugin"] === PLUGIN_LABEL
      && (interactiveKinds.has(labels["pg.kind"] ?? "") || plannerMode(labels) === "interactive");
  }
  return !Object.hasOwn(labels, "paseo.parent-agent-id");
}

export function matchingQuestionProject<T extends Pick<Governed, "root" | "repos">>(paths: readonly string[], projects: readonly T[]): T | undefined {
  for (const path of paths) {
    let best: { project: T; length: number } | undefined;
    for (const project of projects) {
      for (const root of [project.root, ...project.repos.map((repo) => repo.path)]) {
        const rest = relative(root, path);
        if (rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest)) continue;
        if (!best || root.length > best.length) best = { project, length: root.length };
      }
    }
    if (best) return best.project;
  }
}

type Permission = { kind: string; name: string; description?: string; metadata?: Record<string, unknown> };
export function isQuestionPermission(request: Permission): boolean {
  return request.kind === "tool" && (/^mcp_+paseo_+pg_ask(_resolve)?$/.test(request.name)
    || (request.metadata?.serverName === "paseo" && /\btool "pg_ask(_resolve)?"/.test(request.description ?? "")));
}

export type QuestionTarget = { project: string; req?: string; language: QuestionLanguage };

async function canonical(path: string): Promise<string> {
  return realpath(path).catch((caught: NodeJS.ErrnoException) => {
    if (caught.code === "ENOENT") return path;
    throw caught;
  });
}

export async function questionTarget(
  request: PluginSessionOpenRequest, paseo: AgentToolContext["paseo"], board: Layers | null,
): Promise<QuestionTarget | undefined> {
  const { labels } = request;
  if (labels["pg.plugin"] === PLUGIN_LABEL) {
    const project = labels["pg.project"];
    if (!project) return;
    const language = projectLang(board?.projects.find(({ id }) => id === project)?.language);
    const req = labels["pg.req"];
    return { project, language, ...(req ? { req } : {}) };
  }

  const local = await portfolio();
  if (!local.length || !board) return;
  const projects = await Promise.all(local.map(async (project) => ({
    ...project,
    root: await canonical(project.root),
    repos: await Promise.all(project.repos.map(async (repo) => ({ ...repo, path: await canonical(repo.path) }))),
  })));
  let matched = matchingQuestionProject([await canonical(request.cwd)], projects);
  if (!matched && request.workspaceId) {
    const workspace = await paseo.workspaces.ref(request.workspaceId).refresh();
    if (workspace) {
      const root = await canonical(workspace.projectRootPath);
      matched = matchingQuestionProject([root], projects);
      if (!matched) {
        const project = (await paseo.projects.list()).projects.find(({ projectId }) => projectId === workspace.projectId);
        const key = remoteKey(project?.projectKey);
        if (key) {
          const lookup = await governedLookup(projects, async (path) => path);
          matched = lookup({ key, root });
        }
      }
    }
  }
  if (!matched) return;
  const project = board.projects.find(({ key }) => key === matched.key)?.id;
  return project ? { project, language: matched.language } : undefined;
}
