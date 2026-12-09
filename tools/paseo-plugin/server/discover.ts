// Paseo 的远端键去掉 #subdir: 后跟 pg 对照；本地仓库和普通目录靠真实路径。
import type { Candidate, IgnoredProject } from "../shared/sync";

export interface PaseoProject {
  projectId: string;
  projectKey?: string;
  projectDisplayName: string;
  projectRootPath: string;
  projectKind: string;
}

export interface Governed {
  keys: string[];
  root: string;
  repos: { path: string }[];
}

type Realpath = (path: string) => Promise<string>;

export interface DiscoveryFs {
  realpath: Realpath;
  nonEmpty(path: string): Promise<boolean>;
}

export function baseKey(key: string | undefined): string | null {
  return key?.split("#subdir:", 1)[0] || null;
}

export function remoteKey(key: string | undefined): string | undefined {
  if (key?.startsWith("remote:")) return baseKey(key) ?? undefined;
}

export interface Identity {
  key?: string;
  root: string;
}

export function isIgnored({ key, root }: Identity, ignored: IgnoredProject[]): boolean {
  return ignored.some((row) => (key !== undefined && row.key === key) || row.root === root);
}

export async function governedLookup<T extends Governed>(projects: T[], realpath: Realpath) {
  const byKey = new Map<string, T>();
  const byPath = new Map<string, T>();
  const paths = await Promise.all(projects.map((p) =>
    Promise.all([p.root, ...p.repos.map((r) => r.path)].map((path) => realpath(path).catch(() => path))),
  ));
  for (const [index, project] of projects.entries()) {
    for (const key of project.keys) if (!byKey.has(key)) byKey.set(key, project);
    for (const path of paths[index]!) if (!byPath.has(path)) byPath.set(path, project);
  }
  return ({ key, root }: Identity): T | undefined => (key ? byKey.get(key) : undefined) ?? byPath.get(root);
}

export async function discover(
  projects: PaseoProject[],
  governed: (Governed & { id: string | null })[],
  ignored: IgnoredProject[],
  fs: DiscoveryFs,
): Promise<{ projects: Candidate[]; order: Record<string, number> }> {
  const [find, roots] = await Promise.all([
    governedLookup(governed, fs.realpath),
    Promise.all(projects.map((p) => fs.realpath(p.projectRootPath).catch(() => p.projectRootPath))),
  ]);
  const order = new Map<string, number>();
  const seen = new Set<string>();
  const candidates: Promise<Candidate>[] = [];
  for (const [index, project] of projects.entries()) {
    const { projectId, projectDisplayName: name, projectRootPath, projectKind } = project;
    const root = roots[index]!;
    const key = remoteKey(project.projectKey);
    const registered = find({ key, root });
    if (registered) {
      if (registered.id !== null && !order.has(registered.id)) order.set(registered.id, index);
      continue;
    }
    if (seen.has(root) || (key && seen.has(key))) continue;
    seen.add(root);
    if (key) seen.add(key);
    candidates.push(fs.nonEmpty(root).then((nonEmpty) => ({
      projectId, name, root: projectRootPath, kind: projectKind === "git" ? "git" : "non_git", nonEmpty,
      ignored: isIgnored({ key, root }, ignored),
    })));
  }
  return { projects: await Promise.all(candidates), order: Object.fromEntries(order) };
}
