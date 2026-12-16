// 从本机托管索引读取项目，并使用代码检查已认可的计划配置。
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve as resolvePath } from "node:path";
import { type ProjectLang, projectLang } from "./i18n/lang";
import { git } from "./pg";

export type ReadFirst = Partial<Record<"plan" | "step" | "deploy" | "release", string[]>>;

export interface PortfolioProject {
  /** 配置里的 name，就是 pg groups 里项目的 name。 */
  name: string;
  /** 托管计划仓的 config.json，可传给 pg --config。 */
  config: string;
  /** 主仓库的共用检出，照索引的 root。 */
  root: string;
  /** 配置的仓库（共用检出的绝对路径），第一项是主仓库；配置读不了是空的。 */
  repos: { name: string; path: string }[];
  /** 主干：配置 gated 的第一项，没写是 main。 */
  main: string;
  /** 配置 read_first 里各类会话要先读的文件。 */
  readFirst: ReadFirst;
  /** 托管索引的项目键（remote:… 或 local:…）。 */
  key: string;
  /** 项目键和子仓库的键，用来对上 Paseo 的项目。 */
  keys: string[];
  /** 托管计划仓的目录。 */
  plan: string;
  /** 项目语言（配置的 language，缺省用 en）：会话开场白、替人写的理由照它。 */
  language: ProjectLang;
}

/** 托管计划仓的数据目录：${PASEO_HOME:-~/.paseo}/plugin-data/projectgarden（跟 pg 同一条规则，用时现算，测试换得了）。 */
export function storeDir(): string {
  return join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "plugin-data", "projectgarden");
}

interface RawConfig {
  name?: unknown;
  repos?: unknown;
  gated?: unknown;
  read_first?: ReadFirst;
  language?: unknown;
}

async function readJson(path: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw caught;
  }
}

/** 与 pg 一样，读取 refs/pg/validated 里已校验的配置。 */
export async function validatedConfig(plan: string): Promise<string | null> {
  const shown = await git(plan, ["show", "refs/pg/validated:config.json"]);
  return shown.ok ? shown.stdout : null;
}

interface IndexEntry {
  dir: string;
  root: string;
  repos: Record<string, string>;
}

/** 托管索引（projects.json）：没有这个文件是空的。 */
export async function readIndex(): Promise<{ privateDefault: boolean; projects: [string, IndexEntry][] }> {
  const raw = (await readJson(join(storeDir(), "projects.json"))) as {
    sync_private_default?: unknown;
    projects?: Record<string, Partial<IndexEntry>>;
  } | null;
  const entries = Object.entries(raw?.projects ?? {}).filter(
    (item): item is [string, IndexEntry] =>
      typeof item[1]?.dir === "string" && typeof item[1]?.root === "string" && typeof item[1]?.repos === "object" && item[1].repos !== null,
  );
  return { privateDefault: raw?.sync_private_default === true, projects: entries };
}

export async function portfolio(): Promise<PortfolioProject[]> {
  const { projects } = await readIndex();
  return Promise.all(projects.map(async ([key, { dir, root, repos: aliases }]) => {
    const plan = join(storeDir(), "plans", dir);
    const config = join(plan, "config.json");
    let cfg: RawConfig | null = null;
    try {
      const validated = await validatedConfig(plan);
      if (validated) cfg = JSON.parse(validated) as RawConfig;
    } catch {
      // 配置错误由 pg groups 上报。
    }
    const name = typeof cfg?.name === "string" ? cfg.name : basename(root);
    const repos = Array.isArray(cfg?.repos)
      ? cfg.repos.filter((r): r is { name: string; path: string } => typeof r?.name === "string" && typeof r?.path === "string")
        .map((r) => ({ name: r.name, path: resolvePath(root, r.path) }))
      : [];
    const main = Array.isArray(cfg?.gated) && typeof cfg.gated[0] === "string" ? cfg.gated[0] : "main";
    const readFirst = cfg?.read_first ?? {};
    const language = projectLang(cfg?.language);
    return { name, config, root, repos, main, readFirst, key, keys: [key, ...Object.keys(aliases)], plan, language };
  }));
}
