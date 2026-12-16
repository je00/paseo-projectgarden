// 顶栏搜索的索引和匹配（纯函数，不引 RN）：全部已接入项目的想法全文、需求（标题、短名、五段正文，含已部署）、
// 步（需求名下、零碎修补、候选，标题和短名，含已完成）。索引按看板数据对象缓存，同一份数据反复搜不重建；
// 摘录、高亮只给最后露出来的那几条算（client/search.tsx 画）。
import type { Layers, ProjectDetail, Requirement } from "../shared/board";
import { stateKey } from "./stage-plan";
import { CANDIDATE_STEPS, FIXES, plain } from "./words";

export type SearchKind = "idea" | "req" | "step";
export type SearchScope = "all" | "current";

/** 索引里的一条：原样的展示字段，加上先小写好的两段（head 是标题和短名，text 是正文）。 */
export interface SearchEntry {
  kind: SearchKind;
  project: string;
  /** 想法编号、需求短名、步短名。 */
  id: string;
  /** 步归哪：需求短名、零碎修补（FIXES）、候选（CANDIDATE_STEPS）；想法、需求是 null。 */
  home: string | null;
  title: string;
  /** 需求、步的短名（想法没有）。 */
  slug: string | null;
  /** 正文：想法第一行以后的字、需求五段；步没有。 */
  body: string;
  /**
   * 需求、步的状态代号（想法没有）。走到终点的换成终点名：步照 stage-plan stateKey（released、live、done），
   * 做完的需求要发布的是 released、不部署的是 done。
   */
  state: string | null;
  head: string;
  text: string;
}

/** 一次最多露几条（多的只报总数）。 */
export const SEARCH_LIMIT = 30;
/** 正文摘录在命中处前后各留多少字。 */
export const EXCERPT_RADIUS = 36;

type SearchData = Pick<Layers, "project_details">;

const byData = new WeakMap<SearchData, SearchEntry[]>();
const byProject = new WeakMap<ProjectDetail, SearchEntry[]>();

function entry(kind: SearchKind, project: string, id: string, fields: Partial<SearchEntry> & { title: string }): SearchEntry {
  const slug = fields.slug ?? null;
  const body = fields.body ?? "";
  return {
    kind,
    project,
    id,
    home: fields.home ?? null,
    title: fields.title,
    slug,
    body,
    state: fields.state ?? null,
    head: slug ? `${fields.title}\n${slug}`.toLowerCase() : fields.title.toLowerCase(),
    text: body.toLowerCase(),
  };
}

/** 需求的状态代号：做完的按终点叫，名下有要发布的步或带了发布目标的是 released，项目不部署的是 done，别的照 pg。 */
function reqState(detail: Pick<ProjectDetail, "no_deploy">, r: Pick<Requirement, "state" | "steps" | "releases">): string {
  if (r.state !== "live") return r.state;
  if (r.releases?.length || r.steps.some((s) => !s.no_release)) return "released";
  return detail.no_deploy ? "done" : r.state;
}

function projectEntries(detail: ProjectDetail): SearchEntry[] {
  const kept = byProject.get(detail);
  if (kept) return kept;
  const out: SearchEntry[] = [];
  for (const idea of detail.ideas.items) {
    const [first = "", ...rest] = idea.text.trim().split("\n");
    out.push(entry("idea", detail.id, idea.id, { title: first.trim(), body: rest.join("\n").trim() }));
  }
  for (const r of detail.requirements) {
    const body = r.sections.map((s) => plain(s.text)).filter(Boolean).join("\n");
    out.push(entry("req", detail.id, r.req, { title: r.title, slug: r.req, body, state: reqState(detail, r) }));
    for (const s of r.steps) out.push(entry("step", detail.id, s.step, { title: s.name, slug: s.step, home: r.req, state: stateKey(s) }));
  }
  for (const [home, list] of [[FIXES, detail.fixes.steps], [CANDIDATE_STEPS, detail.candidates.steps]] as const) {
    for (const s of list) out.push(entry("step", detail.id, s.step, { title: s.name, slug: s.step, home, state: stateKey(s) }));
  }
  byProject.set(detail, out);
  return out;
}

/** 这份看板数据的索引：同一个对象第二次来直接给缓存的；没变的项目（同一个对象）也不重算。 */
export function searchIndex(data: SearchData): SearchEntry[] {
  const kept = byData.get(data);
  if (kept) return kept;
  const out = data.project_details.flatMap(projectEntries);
  byData.set(data, out);
  return out;
}

/** 搜的词：按空白拆开、小写，空的去掉。 */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export interface SearchHit {
  entry: SearchEntry;
  /** 每个词都在标题或短名里（排在只有正文命中的前面，不出摘录）。 */
  inHead: boolean;
}

export interface SearchGroup {
  project: string;
  current: boolean;
  hits: SearchHit[];
}

export interface SearchResult {
  terms: string[];
  /** 露出来的几条，按项目分组。 */
  groups: SearchGroup[];
  /** 露出来的几条连成一串（键盘上下移的顺序）。 */
  hits: SearchHit[];
  /** 这个作用域里一共命中几条（露出来的最多 limit 条）。 */
  total: number;
  /** 两档作用域各命中几条（作用域按钮上写）。 */
  counts: Record<SearchScope, number>;
}

export interface SearchOptions {
  scope?: SearchScope;
  /** 当前项目（桌面左边选中的）：「全部项目」里它那组排最前，「仅当前项目」只搜它。 */
  current?: string | null;
  /** 项目顺序（项目栏的先后）；不在里面的排最后。 */
  order?: readonly string[];
  limit?: number;
}

const KIND_RANK: Record<SearchKind, number> = { req: 0, step: 1, idea: 2 };

const EMPTY: SearchResult = { terms: [], groups: [], hits: [], total: 0, counts: { all: 0, current: 0 } };

/**
 * 搜：每个词都要出现（标题、短名、正文里哪里都算），大小写不分。每组里标题命中的在前，再按需求、步、想法，同类照数据里的先后；
 * 组照项目顺序，「全部项目」时当前项目那组最前。只露前 limit 条。
 */
export function search(data: SearchData, query: string, options: SearchOptions = {}): SearchResult {
  const terms = searchTerms(query);
  if (!terms.length) return EMPTY;
  const { scope = "all", current = null, order = [], limit = SEARCH_LIMIT } = options;
  const matched = new Map<string, SearchHit[]>();
  let all = 0;
  let mine = 0;
  for (const e of searchIndex(data)) {
    let inHead = true;
    let ok = true;
    for (const term of terms) {
      if (e.head.includes(term)) continue;
      inHead = false;
      if (!e.text.includes(term)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    all += 1;
    if (e.project === current) mine += 1;
    if (scope === "current" && e.project !== current) continue;
    const list = matched.get(e.project);
    const hit = { entry: e, inHead };
    if (list) list.push(hit);
    else matched.set(e.project, [hit]);
  }
  const rank = (project: string) => {
    if (project === current) return -1;
    const at = order.indexOf(project);
    return at < 0 ? order.length : at;
  };
  const projects = [...matched.keys()].sort((a, b) => rank(a) - rank(b));
  const groups: SearchGroup[] = [];
  const hits: SearchHit[] = [];
  for (const project of projects) {
    if (hits.length >= limit) break;
    const sorted = matched
      .get(project)!
      .map((hit, at) => ({ hit, at }))
      .sort((a, b) => Number(b.hit.inHead) - Number(a.hit.inHead) || KIND_RANK[a.hit.entry.kind] - KIND_RANK[b.hit.entry.kind] || a.at - b.at)
      .slice(0, limit - hits.length)
      .map((x) => x.hit);
    groups.push({ project, current: project === current, hits: sorted });
    hits.push(...sorted);
  }
  return { terms, groups, hits, total: scope === "current" ? mine : all, counts: { all, current: mine } };
}

/** 小写以后长度没变（个别字母小写后变长，位置就对不上原文）：对得上用原文，对不上用小写的。 */
function sameLength(text: string): string {
  const lower = text.toLowerCase();
  return lower.length === text.length ? text : lower;
}

/**
 * 正文命中处的一段：从第一个词最早出现的地方往前 radius 字、往后 radius 的两倍，空白并成一个，截过的头尾加「…」。
 * 一个词都不在正文里给 null。
 */
export function searchExcerpt(body: string, terms: readonly string[], radius = EXCERPT_RADIUS): string | null {
  const source = sameLength(body);
  const lower = source.toLowerCase();
  let at = -1;
  let size = 0;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found >= 0 && (at < 0 || found < at)) {
      at = found;
      size = term.length;
    }
  }
  if (at < 0) return null;
  const start = Math.max(0, at - radius);
  const end = Math.min(source.length, at + size + radius * 2);
  const piece = source.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${piece}${end < source.length ? "…" : ""}`;
}

export interface Mark {
  text: string;
  hit: boolean;
}

/** 字切成几段，命中词的那几段 hit（重叠、挨着的并成一段）；没有词或没命中给一整段。 */
export function searchMarks(text: string, terms: readonly string[]): Mark[] {
  const source = sameLength(text);
  const lower = source.toLowerCase();
  const spans: [number, number][] = [];
  for (const term of terms) {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + term.length)) spans.push([at, at + term.length]);
  }
  if (!spans.length) return [{ text: source, hit: false }];
  spans.sort((a, b) => a[0] - b[0]);
  const out: Mark[] = [];
  let cursor = 0;
  let [from, to] = spans[0]!;
  const flush = () => {
    if (from > cursor) out.push({ text: source.slice(cursor, from), hit: false });
    out.push({ text: source.slice(from, to), hit: true });
    cursor = to;
  };
  for (const [a, b] of spans.slice(1)) {
    if (a <= to) to = Math.max(to, b);
    else {
      flush();
      [from, to] = [a, b];
    }
  }
  flush();
  if (cursor < source.length) out.push({ text: source.slice(cursor), hit: false });
  return out;
}

/** 点了一条去哪：想法落到项目（再展开「想法」段定位），需求落到需求栏，步落到步骤详情。 */
export function searchTarget(entry: SearchEntry): { project: string; req?: string; step?: string } {
  if (entry.kind === "req") return { project: entry.project, req: entry.id };
  if (entry.kind === "step") return { project: entry.project, req: entry.home ?? undefined, step: entry.id };
  return { project: entry.project };
}
