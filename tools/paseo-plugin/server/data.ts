// 项目数据（pg project-data）：点开「项目数据」页才取，按项目和界面语言存着（pg 说的话跟界面一个语言）；页面开着时界面每分钟来取一次。
// 存的过了 4 分钟，或者托管计划仓换了提交（复盘记了一笔、计划改了）才重跑，不然直接给存的（只多一次 git rev-parse）。
// 有缓存时一次 1 秒上下；没缓存的项目第一次要现场数每个提交的行数，大仓库要一分多钟，所以超时放宽到 5 分钟。
// 判断只收注入的函数，测试直接调（tests/projectdata-cache.test.mts）。
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { type ProjectData, type projectDataRpc, projectDataSchema } from "../shared/board";
import type { Problem } from "../shared/problem";
import type { PgLang } from "../shared/settings";
import { notLocal, projectOf } from "./board";
import { git, pgError, pgProblem, ProblemError, runPg } from "./pg";

const TTL_MS = 4 * 60_000;
const TIMEOUT_MS = 5 * 60_000;

export interface ProjectDataDeps {
  /** 本机托管的项目：config 传给 pg，plan 是托管计划仓目录。 */
  project(id: string): Promise<{ config: string; plan: string } | null>;
  pg(args: string[], timeout: number, lang?: PgLang): Promise<string>;
  /** 托管计划仓此刻的提交号；读不到是 null。 */
  head(plan: string): Promise<string | null>;
  now(): number;
}

const realDeps: ProjectDataDeps = {
  project: projectOf,
  pg: (args, timeout, lang) => runPg(args, timeout, lang),
  async head(plan) {
    const out = await git(plan, ["rev-parse", "HEAD"]);
    return out.ok ? out.stdout.trim() : null;
  },
  now: () => Date.now(),
};

interface Entry {
  data: ProjectData | null;
  at: number | null;
  error: Problem | null;
  running: Promise<void> | null;
  /** 托管计划仓目录，头一次取时记下。 */
  plan: string | null;
  /** 存的这份是照计划仓哪个提交取的（跑 pg 之前读的）。 */
  head: string | null;
}

type Output = RpcOutput<typeof projectDataRpc>;

export function projectDataStore(deps: ProjectDataDeps) {
  /** 项目 → 界面语言（没带是 ""）→ 存的那份。 */
  const entries = new Map<string, Map<string, Entry>>();

  function load(project: string, lang: PgLang | undefined, entry: Entry): Promise<void> {
    entry.running ??= (async () => {
      try {
        const local = await deps.project(project);
        if (!local) throw new ProblemError(notLocal(project));
        entry.plan = local.plan;
        // 先读提交号再跑：跑的时候又记了一笔的，下次来取看得出换了
        const head = await deps.head(local.plan);
        entry.data = projectDataSchema.parse(JSON.parse(await deps.pg(["project-data", "--config", local.config], TIMEOUT_MS, lang)));
        entry.at = deps.now();
        entry.head = head;
        entry.error = null;
      } catch (caught) {
        entry.error = pgProblem(caught);
        console.error(`[board] pg project-data (${project}) failed: ${entry.error.detail ?? pgError(caught)}`);
      } finally {
        entry.running = null;
      }
    })();
    return entry.running;
  }

  /** 存的过期了没有：没取过、过了 4 分钟、计划仓换了提交（读不到提交号不算换了）。 */
  async function expired(entry: Entry): Promise<boolean> {
    if (!entry.at || deps.now() - entry.at > TTL_MS) return true;
    if (!entry.plan) return false;
    const head = await deps.head(entry.plan);
    return head !== null && head !== entry.head;
  }

  return {
    /** 过期了就取；取失败时给上一份，带上错。 */
    async get(project: string, lang?: PgLang): Promise<Output> {
      let mine = entries.get(project);
      if (!mine) entries.set(project, (mine = new Map()));
      let entry = mine.get(lang ?? "");
      if (!entry) {
        entry = { data: null, at: null, error: null, running: null, plan: null, head: null };
        mine.set(lang ?? "", entry);
      }
      if (await expired(entry)) await load(project, lang, entry);
      return { data: entry.data, at: entry.at, error: entry.error };
    },
    /** 设置改了（测试健康的开关、档）：下次来取时重跑 pg project-data，不等存的过期。 */
    invalidate(project: string): void {
      for (const entry of entries.get(project)?.values() ?? []) entry.at = null;
    },
  };
}

const store = projectDataStore(realDeps);

export function getProjectData({ project, lang }: RpcInput<typeof projectDataRpc>): Promise<Output> {
  return store.get(project, lang);
}

export function invalidateProjectData(project: string): void {
  store.invalidate(project);
}
