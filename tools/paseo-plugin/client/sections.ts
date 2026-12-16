// 三层分组不碰界面的算法：沉底那组开不开、项目列表的先后、桌面默认选哪个项目哪条需求、项目栏时间轴怎么分段、项目进度「53/66 需求 · 180 步」和悬停细账、
// 需求层的步怎么分两段排、栏头三段条怎么筛、已暂停那行给不给「接手」、折叠栏上写什么、待部署清单只读 pg 给的那份、部署段入口卡第二行写什么、步骤详情那句「现在」。
// 不引 react、react-native，离线测试直接引。
// 出字的收 i18n（第一个参数），按代号分支，不读 pg 的中文。
import { type AfterParts, afterParts, detailedParts, overlapParts } from "../shared/after";
import { sortByProjectOrder } from "../shared/project-order";
import {
  type Action,
  type DeployList,
  type InboxItem,
  type OverviewProject,
  type ProjectDetail,
  type Row,
  ROW_STAGES,
  type RowStage,
  type StepData,
  type StepRow,
  type StepWaiting,
  type Waiting,
} from "../shared/board";
import { clock, day, unbroken } from "./i18n/format";
import type { I18n } from "./i18n";
import type { LiveState } from "./live";
import { afterSentence, blockedReason, blockedShort, blockerText } from "./texts";
import { shownGroups } from "./triage-store";
import { DEPLOY, FIXES, CANDIDATE_STEPS, isDone, NONURGENT, RESOLVED, stepMark, stepState } from "./words";
import { isMerged, stepEnd } from "./stage-plan";
import { RELEASE, releaseListIn } from "./release-list";

type T = Pick<I18n, "t">;

export function inboxWaiting(item: InboxItem): Pick<StepWaiting, "code" | "action" | "detail" | "questions"> {
  const code = item.kind === "ask" ? "inbox-respond" : "inbox-done";
  return { code, action: { id: code, inbox: item.id, rev: item.rev }, detail: item.prompt, questions: item.questions };
}

type StepHomes = { project_details: Pick<ProjectDetail, "id" | "requirements" | "fixes" | "candidates">[] };

/** 一步在计划里归到哪：某条需求的短名、零碎修补（FIXES）、候选（CANDIDATE_STEPS）；这个项目的数据里查不到给 null。 */
export function stepHome(data: StepHomes, project: string, step: string): string | null {
  const detail = data.project_details.find((p) => p.id === project);
  if (!detail) return null;
  const home = detail.requirements.find((r) => r.steps.some((s) => s.step === step));
  if (home) return home.req;
  if (detail.fixes.steps.some((s) => s.step === step)) return FIXES;
  if (detail.candidates.steps.some((s) => s.step === step)) return CANDIDATE_STEPS;
  return null;
}

/**
 * 侧栏那行会话的「所属需求」写哪条：有步的照计划里步现在归哪（会话标签上的需求可能漏打、过时），
 * 查不到（刚登记没刷新、收口久了）照标签、没标签算零碎修补；只有需求的照标签；都没有（部署、配置）不画，给 null。
 */
export function needBadgeReq(
  data: StepHomes,
  mine: { project: string; req: string | null; step: string | null },
): string | null {
  if (mine.step) return stepHome(data, mine.project, mine.step) ?? (mine.req || FIXES);
  return mine.req || null;
}

/** 组头小圆点的颜色。 */
export type Dot = "orange" | "blue" | "gray" | "green" | "teal";

/**
 * 沉底那组（做完的步、落地段这类）的展开态：用户点过的（explicit）压过自动的；自动展开 = 上面没有没做完的，或者选中项在这一组里。
 * 返回这一轮要记的 explicit：选中项刚切进这一组、或自动展开刚由否变是时，清掉用户先前的「收起」，好让它自己展开。
 */
export function foldState(
  explicit: boolean | undefined,
  now: { auto: boolean; holds: boolean },
  before: { auto: boolean; holds: boolean } | null,
): { explicit: boolean | undefined; open: boolean } {
  const entered = now.holds && !before?.holds;
  const turnedAuto = before !== null && now.auto && !before.auto;
  const kept = explicit === false && (entered || turnedAuto) ? undefined : explicit;
  return { explicit: kept, open: kept ?? (now.auto || now.holds) };
}

/** 图标条小图标右下角的点：有步在做蓝（两步以上 deep），没步在做而项目在部署青，都没有不画。 */
export function nowCell(project: Pick<OverviewProject, "running_count" | "deploying">): "deep" | "light" | "deploying" | "idle" {
  const running = project.running_count ?? 0;
  if (running >= 2) return "deep";
  if (running) return "light";
  return project.deploying ? "deploying" : "idle";
}

/**
 * 项目列表的先后（桌面左栏、图标条、手机总览、桌面默认选中，以及照它排的各处共用）：已接入的平铺成一份，不论有没有事（等你处理、
 * 在跑、在部署、读不到）都不往前顶。saved（主机级设置里手拖出来的，shared/project-order.ts）里有的照它排在前；不在里面的
 * （新接入的、从没拖过时的全部）照 Paseo 登记先后（order：看板项目 id → projects.list() 里的位置）接在后面，Paseo 里已经没有的排最后、按名字。
 * 主机设置还没读到（saved 是 null）时拿上次排出来的 last 顶替它；候选也没到（order 是 null）时后面的照 last、再照 pg 的先后。
 * 刚打开、离线时不先按别的顺序画出来再跳。
 */
export function orderProjects(
  overview: { projects: OverviewProject[]; other_projects: OverviewProject[] },
  order: Readonly<Record<string, number>> | null,
  saved: readonly string[] | null,
  last: readonly string[] = [],
): OverviewProject[] {
  const all = [...overview.projects, ...overview.other_projects];
  const pinned = saved ?? last;
  const head = sortByProjectOrder(
    all.filter((p) => pinned.includes(p.id)),
    pinned,
    (p) => p.id,
  );
  const rest = all.filter((p) => !pinned.includes(p.id)).map((project, index) => ({ project, index }));
  const rank = (id: string): number => {
    if (order) return order[id] ?? Number.POSITIVE_INFINITY;
    const at = last.indexOf(id);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  rest.sort((a, b) => {
    const diff = rank(a.project.id) - rank(b.project.id);
    if (diff) return diff;
    // 都排不上号的：有 order 时按名字，照上次排的时候新出现的照 pg 的先后
    if (order && rank(a.project.id) === Number.POSITIVE_INFINITY) return a.project.name.localeCompare(b.project.name);
    return a.index - b.index;
  });
  return [...head, ...rest.map(({ project }) => project)];
}

// ---------- 分栏：默认选哪个 ----------

/** 项目页一行（需求、零碎修补）选中时的 req：零碎修补是 FIXES。 */
export function rowReq(row: Pick<Row, "kind" | "req">): string {
  return row.kind === "fix" ? FIXES : (row.req ?? "");
}

/** 项目页列出来的需求行（需求和零碎修补，不含按项目算的部署、配置），按时间轴段从上到下，段内照 pg 给的先后。 */
export function listedRows(rows: Row[], project: string): Row[] {
  const own = rows.filter((r) => r.project === project && (r.kind === "requirement" || r.kind === "fix"));
  return ROW_STAGES.flatMap((stage) => own.filter((r) => r.stage === stage));
}

type PickData = {
  rows: Row[];
  project_details: Pick<ProjectDetail, "id" | "requirements" | "fixes" | "candidates" | "nonurgent" | "resolved" | "deploy_list" | "release_list">[];
};

/** 存着的「上次看的」还在不在：需求还在计划里、零碎修补等还有东西、待部署清单、待发布清单还有步。 */
export function reqStillThere(data: PickData, project: string, req: string): boolean {
  const detail = data.project_details.find((p) => p.id === project);
  if (!detail) return false;
  if (req === FIXES) return detail.fixes.count > 0 || listedRows(data.rows, project).some((r) => r.kind === "fix");
  if (req === CANDIDATE_STEPS) return detail.candidates.count > 0;
  if (req === NONURGENT) return detail.nonurgent.count > 0;
  if (req === RESOLVED) return detail.resolved.count > 0;
  if (req === DEPLOY) return detail.deploy_list.total > 0;
  if (req === RELEASE) return releaseListIn(detail).total > 0;
  return detail.requirements.some((r) => r.req === req);
}

/**
 * 选中一个项目时右边开哪条：上次看的还在就回到它，不然按页面分组先后选第 1 条需求（零碎修补那行也算一条）；
 * 页面上一条都没有的空项目给 undefined（落成两栏）。
 */
export function pickReq(data: PickData, project: string, remembered?: string | null): string | undefined {
  if (remembered && reqStillThere(data, project, remembered)) return remembered;
  const first = listedRows(data.rows, project)[0];
  return first ? rowReq(first) : undefined;
}

/** 打开「项目」页选哪个项目：存着的还在就用它，不然排在最前的；没有项目给 undefined。 */
export function pickProject(projects: Pick<OverviewProject, "id">[], remembered?: string | null): string | undefined {
  if (remembered && projects.some((p) => p.id === remembered)) return remembered;
  return projects[0]?.id;
}

/**
 * 桌面上点了什么落成哪几栏：选了项目没带需求（左栏、图标条点项目，含再点当前项目）收起步骤详情、回到三栏，
 * 需求照 pickReq；别的照原样。
 */
export function landSelection<S extends { project?: string; req?: string; step?: string }>(
  next: S,
  data: PickData,
  remembered: Record<string, string>,
): S {
  if (!next.project || next.req || next.step) return next;
  return { ...next, req: pickReq(data, next.project, remembered[next.project]) };
}

/**
 * 桌面「项目」页这一刻开着哪几栏：点过的（picked）项目还在就照它（只选了项目的补上需求，照 landSelection）；
 * 刚接入、看板数据还没带出来的项目（arriving）也照它，项目栏先画「正在取」；
 * 什么都没点过、或点过的项目没了，回到存着的项目和需求，存的也没了照 pickProject、pickReq 挑；一个项目都没有给 {}。
 */
export function desktopSelection<S extends { project?: string; req?: string; step?: string }>(
  picked: S,
  data: PickData,
  projects: Pick<OverviewProject, "id">[],
  remembered: { project: string | null; reqs: Record<string, string> },
  arriving: string | null = null,
): S | { project?: string; req?: string } {
  if (picked.project && projects.some((p) => p.id === picked.project)) return landSelection(picked, data, remembered.reqs);
  if (picked.project && picked.project === arriving) return { project: picked.project };
  const project = pickProject(projects, remembered.project);
  if (!project) return {};
  return { project, req: pickReq(data, project, remembered.reqs[project]) };
}

// ---------- 桌面最右栏：默认选首个步骤、点「×」收起、记住、脱离上下文 ----------

/** 最右栏开着的一步（含所属项目）。 */
export interface PaneStep {
  project: string;
  step: string;
}

/** 左边看到哪（项目、需求），选中项点到哪就是哪；没点过是 {}（照 desktopSelection 回到存着的）。 */
export interface LeftPick {
  project?: string;
  req?: string;
}

/**
 * 桌面「项目」页的选中：左边看到哪；最右栏点到（或重开恢复出来）的那一步，没有就照 resolvePane 选眼下视图的首个步骤；
 * closed 是在「需求」视图点了「×」（记在本机，点了某一步才复位）；scroll 是点到某一步的次数，涨了才横着滚到最右。
 */
export interface DesktopNav {
  left: LeftPick;
  pane: PaneStep | null;
  closed: boolean;
  scroll: number;
}

/** 点到哪（照 Board.go 收的选中）：带步的开那一步，不带步的只换左边。 */
export type NavTarget = LeftPick & { step?: string };

/** close 的 graph：在「依赖图」标签里点的「×」。 */
export type DesktopEvent = { kind: "go"; to: NavTarget } | { kind: "close"; graph?: boolean };

/**
 * 桌面选中怎么变：
 * - 点到带步的（步骤列表、待部署清单、候选、依赖图节点、关联步、带步的搜索和外部入口）：左边跟过去，最右栏开这一步，
 *   复位收起，scroll 加一（横着滚到最右）；
 * - 点到不带步的（切项目、再点当前项目、切需求、只带项目或需求的搜索和外部入口）：只换左边，清掉点到的步（照 resolvePane 选首个步骤），
 *   收没收起照旧，不滚；
 * - 点「×」：最右栏收起；在「需求」视图里记成收起，在「依赖图」里只关这一下。
 */
export function desktopNav(now: DesktopNav, event: DesktopEvent): DesktopNav {
  if (event.kind === "close") return { ...now, pane: null, closed: event.graph ? now.closed : true };
  const { step, ...left } = event.to;
  if (step && left.project) {
    return { left: { project: left.project, req: left.req }, pane: { project: left.project, step }, closed: false, scroll: now.scroll + 1 };
  }
  return { ...now, left, pane: null };
}

/** 外部入口带没带目标（页面参数里的项目、需求、步）。 */
export function hasTarget(target: NavTarget): boolean {
  return !!(target.project || target.req || target.step);
}

/**
 * 打开「项目」页时的选中：没收起的照本机存的那一步恢复（还属于眼下视图才用，照 resolvePane），收起的照旧收着；
 * 左边回到存着的（{}，照 desktopSelection）。带了外部目标的，在恢复出来的上面按点到那里办（desktopNav go）。
 */
export function restoreNav(saved: { step: PaneStep | null; stepClosed: boolean }, target: NavTarget): DesktopNav {
  const base: DesktopNav = { left: {}, pane: saved.stepClosed ? null : saved.step, closed: saved.stepClosed, scroll: 0 };
  return hasTarget(target) ? desktopNav(base, { kind: "go", to: target }) : base;
}

/** 本机最多记几个办过的外部入口：宿主路由栈里藏着的几份看板页各带一个，刷新落回哪一份都认得。 */
export const ENTRY_KEEP = 20;

/**
 * 外部入口认哪一次：带 at 的认 at（侧栏「项目」、侧栏徽标、顶栏按钮、侧栏进行中菜单每次点都新给一个）；
 * 不带 at 的（窄屏逐层页拉宽成桌面、冷启动的顶栏按钮、旧网址）认它指的那一处。没带目标的不是入口，给 null。
 */
export function entryKey(target: NavTarget, at: string | undefined): string | null {
  if (!hasTarget(target)) return null;
  return at ? `at:${at}` : `to:${target.project ?? ""}/${target.req ?? ""}/${target.step ?? ""}`;
}

/** 记下办过的入口：最近的在前，同一个只留一份，最多 ENTRY_KEEP 个。 */
export function noteEntry(done: readonly string[], key: string): string[] {
  return [key, ...done.filter((k) => k !== key)].slice(0, ENTRY_KEEP);
}

/**
 * 外部入口这回还要不要办：每一次入口只办一回，落定就作废。宿主每开一次页面都压一份新的看板页，下面的藏着不卸载，
 * 几份各带各的入口；办过的（done：这次运行内存里记着的，或本机存着的）不因重画、重挂、别的看板页办了它的入口、刷新页面而再办。
 */
export function freshTarget(target: NavTarget, at: string | undefined, done: (key: string) => boolean): NavTarget {
  const key = entryKey(target, at);
  return key === null || done(key) ? {} : target;
}

/** 一次外部入口（entryKey 给的；类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type EntryKey = string;

/**
 * 这次运行里办过的外部入口，几份看板页共用：办的那一刻就记上，不等本机设置存好（存的那一份留着刷新后用）。
 * 跟本机存着的（saved）合起来判办没办过。
 */
export function createEntryLedger() {
  const taken = new Set<EntryKey>();
  return {
    done: (key: string, saved: readonly string[]) => taken.has(key) || saved.includes(key),
    take(key: string): void {
      taken.add(key);
    },
  };
}

/** 候选点了修补、删除还在等的「项目/候选短名」（client/triage-store.ts；类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type HiddenSlot = string;

type ViewData = {
  overview: { waiting: Waiting[] };
  project_details: Pick<ProjectDetail, "id" | "requirements" | "fixes" | "candidates" | "candidate_triage" | "deploy_list" | "release_list" | "no_deploy" | "no_release">[];
};

/** 只带步没带需求的（搜索命中没归属的步、依赖图节点）：补上这一步在计划里归哪，左边跟到那里；查不到照原样。 */
export function withHome(data: StepHomes, to: NavTarget): NavTarget {
  if (!to.step || !to.project || to.req) return to;
  const home = stepHome(data, to.project, to.step);
  return home ? { ...to, req: home } : to;
}

/**
 * 需求栏这个视图从上到下列着的步（跟界面同一个先后）：需求、零碎修补照 stepSections，没做完的在前、做完的接后面；
 * 候选先待决策再待分流，点过修补、删除还在等的（hidden）不算；待部署清单、待发布清单照分组先后。待跟进、待消化、没拆步的需求给空。
 */
export function viewSteps(data: ViewData, project: string, req: string, hidden: ReadonlySet<HiddenSlot> = new Set()): string[] {
  const detail = data.project_details.find((p) => p.id === project);
  if (!detail) return [];
  if (req === CANDIDATE_STEPS) {
    const groups = shownGroups(detail, hidden, project);
    return [...groups.needsDecision, ...groups.needsTriage].map((s) => s.step);
  }
  if (req === DEPLOY) return deployListIn(detail).groups.flatMap((g) => g.steps.map((s) => s.step));
  if (req === RELEASE) return releaseListIn(detail).groups.flatMap((g) => g.steps.map((s) => s.step));
  const steps = req === FIXES ? detail.fixes.steps : (detail.requirements.find((r) => r.req === req)?.steps ?? []);
  const waiting = waitingFor(data.overview.waiting, project, req, steps);
  const { open, done } = stepSections(steps, waitingSteps(waiting), { no_deploy: !!detail.no_deploy, no_release: detail.no_release ?? true });
  return [...open, ...done].map((s) => s.step);
}

/** 切到这个视图默认选中哪一步：列着的头一步，没有步给 null。 */
export function firstStepForReq(data: ViewData, project: string, req: string, hidden?: ReadonlySet<HiddenSlot>): string | null {
  return viewSteps(data, project, req, hidden)[0] ?? null;
}

/** 这一步此刻还列在这个视图里没有（删了、部署离开待部署清单、候选点了修补删除就不在了）。 */
export function stepInView(data: ViewData, project: string, req: string, step: string, hidden?: ReadonlySet<HiddenSlot>): boolean {
  return viewSteps(data, project, req, hidden).includes(step);
}

/**
 * 最右栏此刻开哪一步。「依赖图」标签里只开点到的那步（还在这个项目的计划里），不自动选；
 * 「需求」视图里收起了不开；点到（或重开恢复）的那步还列在左边这个视图里就留着；不然开这个视图的首个步骤（切需求、切项目、
 * 恢复的那步失效、开着的那步没了都顺延到这里），视图里没有步给 null（只是没得开，不算收起）。
 */
export function resolvePane(
  nav: DesktopNav,
  data: ViewData,
  left: LeftPick,
  view: { graphOn: boolean; hidden?: ReadonlySet<HiddenSlot> },
): PaneStep | null {
  const { project, req } = left;
  const pane = nav.pane && nav.pane.project === project ? nav.pane : null;
  if (view.graphOn) return pane && stepHome(data, pane.project, pane.step) !== null ? pane : null;
  if (nav.closed || !project || !req) return null;
  if (pane && stepInView(data, project, req, pane.step, view.hidden)) return pane;
  const first = firstStepForReq(data, project, req, view.hidden);
  return first ? { project, step: first } : null;
}

/** 这条需求（零碎修补、候选）上等你的事：点到这条需求的，挡着、卡在它名下某一步的；部署、选部署方式那两种不算。 */
export function waitingFor(all: Waiting[], project: string, req: string, steps: Pick<StepRow, "step">[]): Waiting[] {
  const names = new Set(steps.map((s) => s.step));
  return all.filter(
    (w) =>
      w.project === project &&
      w.action?.id !== "deploy" &&
      w.action?.id !== "configure" &&
      ((req !== FIXES && w.req === req) ||
        (w.step !== null && names.has(w.step)) ||
        w.blocking_steps.some((s) => names.has(s.step))),
  );
}

/** 等你处理的步（等你回话、等你重派）：排在顶上那张卡的最前面。 */
export function waitingSteps(waiting: Pick<Waiting, "step">[]): string[] {
  return waiting.flatMap((w) => (w.step ? [w.step] : []));
}

/** 最右栏这一步不归左边时的面包屑：这一步属于哪个项目、哪条需求（或零碎修补、候选）。 */
export interface StepCrumb {
  project: string;
  projectName: string;
  homeReq: string;
  homeTitle: string;
}

type CrumbData = StepHomes & { projects: { id: string; name: string }[] };

/**
 * 最右栏这一步不归左边正看着的项目和需求时（左边在待部署清单、依赖图里点到的步），给面包屑的两级；
 * 正好归左边这条（或查不到这一步）给 null，不画。
 */
export function stepCrumb(
  i18n: T,
  data: CrumbData,
  left: LeftPick,
  pane: PaneStep | null,
): StepCrumb | null {
  if (!pane) return null;
  const home = stepHome(data, pane.project, pane.step);
  if (home === null) return null;
  if (left.project === pane.project && left.req === home) return null;
  const homeTitle =
    home === FIXES
      ? i18n.t("common.noun.fixes")
      : home === CANDIDATE_STEPS
        ? i18n.t("common.noun.candidates")
        : (data.project_details.find((p) => p.id === pane.project)?.requirements.find((r) => r.req === home)?.title ?? home);
  return {
    project: pane.project,
    projectName: data.projects.find((p) => p.id === pane.project)?.name ?? pane.project,
    homeReq: home,
    homeTitle,
  };
}

/** 步骤列表、待部署清单里这一行亮不亮：最右栏开着的正是这个项目的这一步（别的项目同名的步不算）。 */
export function paneHolds(selection: { stepProject?: string; step?: string }, project: string, step: string): boolean {
  return selection.stepProject === project && selection.step === step;
}

// ---------- 项目进度：按需求计数 ----------

/** 一组的几段：做完（已落地）、等部署、等发布、总数（client/progress-bars.ts）。 */
import { awaitsRelease, type BarKind, type BarMode, type BarPart, barDelivery, barParts, bothStages, noStages, stepBarParts, stepPart, type Tally } from "./progress-bars";
export { awaitsRelease, type BarKind, type BarMode, type BarPart, barParts, stepBarParts, stepPart, type Tally };

/** 项目进度：没有需求；或需求几段（主）加全部需求名下的步几段（辅）。项目栏头、桌面左栏、图标条名片、手机总览一个口径。 */
export type ProjectProgress =
  | { kind: "none" }
  | { kind: "reqs"; reqs: Tally; steps: Tally; noDeploy: boolean; noRelease: boolean };

/**
 * 项目进度：只算全部需求（含已落地归档的；零碎修补、候选、想法不算）。做完的需求是 live 的（不部署不发布的项目做完也是 live）；
 * 没做完、至少 1 步、名下的步都已合并或已部署的需求照 pg 时间轴分：还有步等部署的算等部署（部署段），不然有步等发布的算等发布（发布段）。
 * 步照每条需求的 deployProgress 加起来；项目没开的那段不数。有需求但 0 步照样给需求几段。
 */
export function projectProgress(
  detail: (Pick<ProjectDetail, "requirements" | "no_deploy"> & Partial<Pick<ProjectDetail, "no_release">>) | undefined,
): ProjectProgress {
  const list = detail?.requirements ?? [];
  if (!list.length) return { kind: "none" };
  const noDeploy = !!detail?.no_deploy;
  const noRelease = detail?.no_release ?? true;
  const reqs = { done: 0, merged: 0, release: 0, total: list.length };
  const steps = { done: 0, merged: 0, release: 0, total: 0 };
  for (const r of list) {
    const settled = r.steps.length > 0 && r.steps.every(isMerged);
    if (r.state === "live") reqs.done += 1;
    else if (settled && !noDeploy && r.steps.some(awaitsDeploy)) reqs.merged += 1;
    else if (settled && !noRelease && r.steps.some(awaitsRelease)) reqs.release += 1;
    const one = deployProgress(r.steps, r.progress);
    steps.done += one.done;
    steps.merged += noDeploy ? 0 : one.merged;
    steps.release += noRelease ? 0 : one.release;
    steps.total += one.total;
  }
  return { kind: "reqs", reqs, steps, noDeploy, noRelease };
}

/** 项目进度的字：主「53/66 需求」、辅「180 步」（0 步、没有需求是 null）、读屏整句（两行细账连起来）。没有需求时主是「还没有需求」。 */
export function projectProgressText(i18n: T, progress: ProjectProgress): { main: string; sub: string | null; a11y: string } {
  if (progress.kind === "none") {
    const none = i18n.t("sections.head.none");
    return { main: none, sub: null, a11y: none };
  }
  const { reqs, steps } = progress;
  const tip = projectProgressTip(i18n, progress);
  return {
    main: i18n.t("sections.progress.reqs", { done: reqs.done, count: reqs.total }),
    sub: steps.total ? i18n.t("sections.progress.steps", { count: steps.total }) : null,
    a11y: tip.map((line) => [line.label, ...line.parts.map((part) => part.text), line.total].join(" ")).join(i18n.t("sections.progress.sep")),
  };
}

/** 悬停细账的一行：「需求」「步骤」、做完和等部署、等发布各一段（带条上那段的色点）、末尾「共 66 条」（0 步写「还没拆步骤」）。 */
export interface ProgressTipLine {
  label: string;
  parts: { kind: Exclude<BarKind, "rest">; text: string }[];
  total: string;
}

/**
 * 悬停细账两行：需求、步骤。做完照终点写已发布、已部署或已完成；开了部署列待部署、开了发布列待发布（四段条分 deploy、release 两色，
 * 三段条都用 merged 那色）；0 步的步骤行只写「还没拆步骤」。
 */
export function projectProgressTip(i18n: T, progress: Extract<ProjectProgress, { kind: "reqs" }>): ProgressTipLine[] {
  const mode = { no_deploy: progress.noDeploy, no_release: progress.noRelease };
  const both = bothStages(mode);
  const done = !progress.noRelease ? "sections.progress.released" : progress.noDeploy ? "sections.progress.completed" : "sections.progress.live";
  const line = (label: string, tally: Tally, total: string): ProgressTipLine => ({
    label,
    parts: [
      { kind: "done" as const, text: i18n.t(done, { count: tally.done }) },
      ...(progress.noDeploy ? [] : [{ kind: both ? ("deploy" as const) : ("merged" as const), text: i18n.t("sections.progress.toDeploy", { count: tally.merged }) }]),
      ...(progress.noRelease ? [] : [{ kind: both ? ("release" as const) : ("merged" as const), text: i18n.t("sections.progress.toRelease", { count: tally.release }) }]),
    ],
    total,
  });
  const { reqs, steps } = progress;
  return [
    line(i18n.t("sections.progress.reqsLabel"), reqs, i18n.t("sections.progress.reqsTotal", { count: reqs.total })),
    steps.total
      ? line(i18n.t("sections.progress.stepsLabel"), steps, i18n.t("sections.progress.stepsTotal", { count: steps.total }))
      : { label: i18n.t("sections.progress.stepsLabel"), parts: [], total: i18n.t("common.noun.noStepsYet") },
  ];
}

/** 名下步里最近完成的那天（日历日期）：需求页的一条需求、项目页的全部需求；一步都没完成的是 null。 */
export function lastDone(steps: Pick<StepRow, "state" | "no_deploy" | "no_release" | "completed_on">[]): string | null {
  let last: string | null = null;
  for (const s of steps) if (isDone(s) && s.completed_on && (!last || s.completed_on > last)) last = s.completed_on;
  return last;
}

/**
 * 项目栏「落地」段「更早」里的条目：完成了（live）、不在 pg 给的近 7 天那些行里的需求；withFixes（pg 没给零碎修补那行）时
 * 有零碎修补就也算一条，req 是 FIXES、title 空（界面按语言写名字）、完成日期照它名下最后完成的步。按完成日期从近到远，没有日期的排最后。
 * 需求带上 pg 给的版本（version、releases、released_on），落地行的版本胶囊照它画。
 */
export type EarlierReq = {
  req: string;
  title: string;
  completed: string | null;
} & Pick<Row, "version" | "releases" | "released_on">;

export function earlierCompleted(
  detail: Pick<ProjectDetail, "requirements" | "fixes"> | undefined,
  recent: Pick<Row, "req">[],
  withFixes = false,
): EarlierReq[] {
  const shown = new Set(recent.map((row) => row.req));
  const reqs = (detail?.requirements ?? [])
    .filter((r) => r.state === "live" && !shown.has(r.req))
    .map((r) => ({
      req: r.req,
      title: r.title,
      completed: lastDone(r.steps),
      version: r.version ?? null,
      releases: r.releases ?? [],
      released_on: r.released_on ?? null,
    }));
  const fixes = withFixes && detail?.fixes.count ? [{ req: FIXES, title: "", completed: lastDone(detail.fixes.steps) }] : [];
  return [...reqs, ...fixes].sort((a, b) => (b.completed ?? "").localeCompare(a.completed ?? ""));
}

/** 「更早」每点一次多列这么多条。 */
export const EARLIER_BATCH = 20;

/**
 * 「更早」这一回列几条、按钮上写几条：列 requested 条（点过几次「更早」攒下的），选中的那条在更早里时至少列到它；
 * 按钮写下一批的条数（最多 EARLIER_BATCH），到头了是 0（不画按钮）。点按钮把 requested 设成 shown + next。
 */
export function earlierShown(total: number, requested: number, selectedIndex = -1): { shown: number; next: number } {
  const shown = Math.min(total, Math.max(requested, selectedIndex + 1, 0));
  return { shown, next: Math.min(EARLIER_BATCH, total - shown) };
}

/** 图标条名片上的一句状态：待你处理、进行中或部署中；都没有时待建初始提交、需求都已完成或空闲。 */
export function projectSummary(
  i18n: T,
  project: Pick<OverviewProject, "waiting_count" | "running_count" | "deploying" | "error" | "zero_commit" | "requirements_count" | "progress">,
): string {
  if (project.error) return i18n.t("common.load.unreadable");
  const parts: string[] = [];
  if (project.waiting_count) parts.push(i18n.t("sections.summary.waiting", { count: project.waiting_count }));
  if (project.running_count) parts.push(i18n.t("sections.summary.running", { count: project.running_count }));
  else if (project.deploying) parts.push(i18n.t("common.status.deploying"));
  if (parts.length) return parts.join(" · ");
  if (project.zero_commit) return i18n.t("sections.summary.zeroCommit");
  const allDone = (project.requirements_count ?? 0) > 0 && project.progress?.open_requirements === 0;
  return allDone ? i18n.t("sections.head.allDone") : i18n.t("sections.summary.idle");
}

/** 项目行（左栏、手机总览）名字下面那一句：读不到、有步在跑、在部署、待建初始提交、有步待部署，只写最要紧的一样；都没有不写。 */
export type ProjectRowStatus = "unreadable" | "running" | "deploying" | "zeroCommit" | "toDeploy" | null;

export function projectRowStatus(
  project: Pick<OverviewProject, "error" | "running_count" | "deploying" | "zero_commit">,
  toDeploy: number,
): ProjectRowStatus {
  if (project.error) return "unreadable";
  if (project.running_count) return "running";
  if (project.deploying) return "deploying";
  if (project.zero_commit) return "zeroCommit";
  return toDeploy > 0 ? "toDeploy" : null;
}

// ---------- 需求栏：两段步骤、栏头进度条筛选 ----------
// 段怎么分照 client/progress-bars.ts stepPart；mode 给项目详情（no_deploy、no_release），旧调用给 boolean（不部署）。

/**
 * 需求栏、零碎修补「步骤」页的两段：顶上一张卡（没做完的，不分组、不折）按推进先后排，底下沉底的做完那组（最近完成的在前）。
 * 顶上那张从上到下：等你处理（回话、重派）、在跑、本轮结束或空闲或可接手、受阻的已暂停、可开工、受阻的已细化、
 * 待细化（已登记）、已合并或已部署等下一段，同级照原先后。auto：顶上一步都没有时做完那组自己展开（照 foldState）。
 */
export function stepSections(
  steps: StepRow[],
  waiting: readonly string[] = [],
  mode: BarMode = false,
): { open: StepRow[]; done: StepRow[]; auto: boolean } {
  const open = byRank(
    steps.filter((s) => stepPart(s, mode) !== "done"),
    (s) => openRank(s, waiting),
  );
  return { open, done: newestFirst(steps.filter((s) => stepPart(s, mode) === "done")), auto: !open.length };
}

function openRank(step: StepRow, waiting: readonly string[]): number {
  if (waiting.includes(step.step)) return 0;
  if (step.state === "in-progress") return step.running ? 1 : isBlockedPaused(step) ? 3 : 2;
  if (step.state === "ready") return isStartableReady(step) ? 4 : 5;
  if (isMerged(step)) return 7;
  return 6;
}

/** 按 rank 从小到大排，同级照原来的先后。 */
function byRank<T>(list: T[], rank: (item: T) => number): T[] {
  return list
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.item);
}

/** 某一段的步：做完那段最近完成的在前，别的照 stepSections 顶上那张的先后。 */
export function partSteps(
  steps: StepRow[],
  kind: BarKind,
  waiting: readonly string[] = [],
  mode: BarMode = false,
): StepRow[] {
  const { open, done } = stepSections(steps, waiting, mode);
  return (kind === "done" ? done : open).filter((s) => stepPart(s, mode) === kind);
}

/**
 * 这一刻实际按哪段筛：记着的（picked）只在「步骤」页、条上有两段以上、这段还有步时算数，不然是 null（回到默认看全部）。
 * 记着的跟它不一样时调用方清掉记着的，下回这段又有步也不自己筛回去。
 */
export function barFilter(
  picked: BarKind | null,
  parts: Pick<BarPart, "kind">[],
  tab: "steps" | "doc",
): BarKind | null {
  if (!picked || tab !== "steps" || parts.length < 2) return null;
  return parts.some((p) => p.kind === picked) ? picked : null;
}

/** 点条上一段之后记哪段：只有一段不筛；点正筛着的那段取消；别的换成这段。 */
export function pressPart(
  now: BarKind | null,
  kind: BarKind,
  parts: Pick<BarPart, "kind">[],
): BarKind | null {
  if (parts.length < 2) return null;
  return now === kind ? null : kind;
}

/**
 * 段名：做完照终点叫已发布、已部署或已完成；三段条中间叫已合并；四段条分待部署、待发布；
 * 其余叫未合并（部署、发布都不开的项目叫未完成）。
 */
export function partName(i18n: T, kind: BarKind, mode: BarMode): string {
  const delivery = barDelivery(mode);
  if (kind === "done") return stepState(i18n, stepEnd(delivery));
  if (kind === "merged") return stepState(i18n, "merged");
  if (kind === "deploy") return i18n.t("sections.bar.toDeploy");
  if (kind === "release") return i18n.t("sections.bar.toRelease");
  return i18n.t(noStages(delivery) ? "sections.bar.restNoDeploy" : "sections.bar.rest");
}

/** 条上一段悬浮、读屏念的那句：「已部署 6 步 · 最后 12-02」「未合并 6 步」；last 只跟在做完那段后面。 */
export function partText(
  i18n: Pick<I18n, "t" | "lang">,
  part: Pick<BarPart, "kind" | "count">,
  mode: BarMode,
  last?: string | null,
): string {
  const what = i18n.t("sections.bar.text", {
    name: partName(i18n, part.kind, mode),
    steps: i18n.t("common.count.steps", { count: part.count }),
  });
  return part.kind === "done" && last ? i18n.t("sections.fold.last", { what, day: day(i18n, last) }) : what;
}

/** 悬浮那句后面的动作提示：只有一段不写；没在筛「点击筛选」，点的正是筛着的「再点取消筛选」，别的「点击切换筛选」。 */
export function partHint(
  i18n: T,
  kind: BarKind,
  filter: BarKind | null,
  parts: Pick<BarPart, "kind">[],
): string | null {
  if (parts.length < 2) return null;
  if (!filter) return i18n.t("sections.bar.hint.filter");
  return i18n.t(filter === kind ? "sections.bar.hint.clear" : "sections.bar.hint.switch");
}

/** 筛着时标签下吸顶那条的字：「仅看已部署 6/14 步」。 */
export function filterLine(i18n: T, kind: BarKind, count: number, total: number, mode: BarMode): string {
  return i18n.t("sections.bar.only", { name: partName(i18n, kind, mode), count, total });
}

// ---------- 此刻派不派得出去：待开工能不能开工、已暂停能不能接手 ----------
// 能不能派只看步上的 action（pg 唯一算的那份，经 client/overlay.ts 叠过实时会话）：start 能开工，resume 能接手，界面不再自己判。

export type Blockable = Pick<
  StepRow,
  "state" | "mark" | "running" | "blocked" | "blocker_codes" | "waiting_after" | "overlapping_steps" | "action"
>;

/** 没有会话占着的已暂停步（有会话挂着、停着的叫「会话空闲」，不在这里）。 */
function isIdlePaused(step: Blockable): boolean {
  return step.state === "in-progress" && step.mark === "paused" && !step.running;
}

/** 此刻能点「开工」的待开工步：pg 给了开工（没有前置、重叠、未写范围、范围写法有误、并行上限这些阻塞），也没有会话在跑。 */
export function isStartableReady(step: Blockable): boolean {
  return step.state === "ready" && step.action?.id === "start";
}

/** 此刻能点「接手」的已暂停步：pg 给了接手（没人接管、没有阻塞、没等你重派），也没有会话挂着。 */
export function isResumablePaused(step: Blockable): boolean {
  return step.state === "in-progress" && step.action?.id === "resume";
}

/** 被挡住、此刻接手不了的已暂停步。 */
export function isBlockedPaused(step: Blockable): boolean {
  return isIdlePaused(step) && !isResumablePaused(step);
}

/** 只卡在并行步骤上限上（调大上限就能派）：阻塞代号只有 full；旧版 pg 没给代号的不算。 */
export function isBlockedOnlyByFull(step: Blockable): boolean {
  const codes = step.blocker_codes;
  return (step.state === "ready" || isIdlePaused(step)) && codes.length === 1 && codes[0] === "full";
}

/** 项目页需求行第二行右边那个状态字：code 照 rows[].status_code 的代号出字（null 不写），tone 是颜色，hover 是能不能悬停看阻塞。 */
export interface RowLook {
  code: string | null;
  tone: "blue" | "gray" | "teal";
  hover: boolean;
}

/**
 * 不等你的需求行、零碎修补行第二行右边的字，照叠过实时会话的行状态（pg 的 work_status，client/overlay.ts workStatus 重算）：
 * 待接手、带开工动作的待开工蓝字（有步在跑也亮）；在跑、会话空闲留空（底行写了是哪一步）；已暂停（受阻）灰字、
 * 不带动作的待开工（全受阻）灰字「已细化」，这两样能悬停看原因；别的照 pg 给的状态（「待细化」等），已合并青、其余灰。
 * 等你的行（右上是按钮）、落地段的行照 pg 给的状态。立项段已敲定的零步需求照行状态写「待细化」；
 * 规划会话这一轮在拆的（实时叠加层写的 detailing）蓝字「细化中」，行上画成进会话的按钮。
 */
export function requirementRowStatus(row: Pick<Row, "stage" | "status_code" | "action">): RowLook {
  const fallback: RowLook = { code: row.status_code, tone: row.status_code === "merged" ? "teal" : "gray", hover: false };
  if (row.status_code === "waiting" || row.stage === "deliver") return fallback;
  // 发布段的行（pg 给 merged 或 deployed）：都写待发布，青（界面取中绿 releaseText）
  if (row.stage === "release") return { code: "to-release", tone: "teal", hover: false };
  if (row.status_code === "detailing") return { code: "detailing", tone: "blue", hover: false };
  if (row.status_code === "clarifying") return { code: "clarifying", tone: "blue", hover: false };
  if (row.status_code === "ready-to-resume") return { code: "ready-to-resume", tone: "blue", hover: false };
  if (row.status_code === "ready")
    return row.action ? { code: "ready", tone: "blue", hover: false } : { code: "detailed", tone: "gray", hover: true };
  if (row.status_code === "running" || row.status_code === "session-idle") return { code: null, tone: "gray", hover: false };
  if (row.status_code === "paused") return { code: "paused", tone: "gray", hover: true };
  return fallback;
}

/** 悬停气泡最多列几步，余下的写「还有 N 步」。 */
export const TIP_STEPS = 5;

/** 悬停气泡里的一步：步名、简短的阻塞原因，paused 是已暂停的（不是待开工）。 */
export interface BlockedItem {
  step: string;
  name: string;
  reason: string;
  paused: boolean;
}

/** 一步为什么派不了，写短：等哪步合并、跟哪步重叠，别的照 blocked 的代号；都没给写「领不了」。 */
function blockedWhy(i18n: T, step: StepRow): string {
  return (
    afterSentence(i18n, afterParts(step.waiting_after) ?? overlapParts(step.overlapping_steps)) ??
    blockedShort(i18n, step) ??
    i18n.t("shared.blocker.blocked")
  );
}

/** 需求行悬停气泡：受阻的已暂停步在前（半成品优先），受阻的待开工步在后，各照原先后；只列前 TIP_STEPS 步，more 是余下几步。 */
export function blockedTooltipItems(i18n: T, steps: StepRow[]): { items: BlockedItem[]; more: number } {
  const paused = steps.filter(isBlockedPaused);
  const ready = steps.filter((s) => s.state === "ready" && !isStartableReady(s));
  const all = [...paused, ...ready].map((s) => ({ step: s.step, name: s.name, reason: blockedWhy(i18n, s), paused: s.state !== "ready" }));
  return { items: all.slice(0, TIP_STEPS), more: Math.max(0, all.length - TIP_STEPS) };
}

/**
 * 项目页顶上的满槽提示条：并行步骤占满了（used ≥ limit），且没完成的需求、零碎修补里至少一步只卡在上限上才给；
 * count 是这样的步有几步，resume 是里面有没有已暂停的。旧版 pg 没给 seats、没满、全卡在前置或范围上都是 null。
 */
export function projectFullBanner(
  detail: Pick<ProjectDetail, "seats" | "requirements" | "fixes"> | undefined,
): { used: number; limit: number; count: number; resume: boolean } | null {
  const seats = detail?.seats;
  if (!detail || !seats || seats.used < seats.limit) return null;
  const steps = [...detail.requirements.filter((r) => r.state !== "live").flatMap((r) => r.steps), ...detail.fixes.steps];
  const only = steps.filter(isBlockedOnlyByFull);
  if (!only.length) return null;
  return { used: seats.used, limit: seats.limit, count: only.length, resume: only.some((s) => s.state !== "ready") };
}

/** 最近完成的在前，没有日期的排最后。 */
function newestFirst(steps: StepRow[]): StepRow[] {
  return [...steps].sort((a, b) => (b.completed_on ?? "").localeCompare(a.completed_on ?? ""));
}

/** 折叠栏上一句：「4 条 · 最后 11-29」「3 步 · 最后 11-29」；last 是日历日期，没有只写条数。 */
export function foldSummary(
  i18n: Pick<I18n, "t" | "lang">,
  unit: "requirements" | "items" | "steps",
  count: number,
  last: string | null | undefined,
): string {
  const what = i18n.t(`sections.fold.${unit}`, { count });
  return last ? i18n.t("sections.fold.last", { what, day: day(i18n, last) }) : what;
}

// ---------- 等部署 ----------

/**
 * 项目页按项目算的行：等你配置（正文顶上的提示条），和「部署」段顶上的入口卡（等你部署、部署中、部署会话等你回话，pg 给的部署行）。
 */
export function projectRows(rows: Row[]): { configure: Row | undefined; deploy: Row | undefined } {
  return {
    configure: rows.find((row) => row.kind === "configure"),
    deploy: rows.find((row) => row.kind === "deploy"),
  };
}

// ---------- 项目栏时间轴 ----------

/** 项目栏「需求」页时间轴的段，从上到下：想法段放想法区，其余放 pg 给的行（行上的 stage）。 */
import { type TimelineStage, timelineStages } from "./stage-plan";
export { type TimelineStage, timelineStages };

/** 时间轴上一段的行：head 是按项目算的部署行（只在「部署」段，排第一行），rows 是需求行和零碎修补行，照 pg 给的先后。 */
export interface StageRows {
  head: Row | null;
  rows: Row[];
}

/**
 * 一个项目的行按段分（段由 pg 给，界面照原样放、不再排；细化中的需求实时叠加层已挪回立项段）：等你配置那行不在段里（stage 是 null，画成正文顶上的提示条），
 * 按项目算的部署行是「部署」段顶上的入口卡（自成一张卡）。
 */
export function stageRows(rows: Row[], project: string): Record<RowStage, StageRows> {
  const out = Object.fromEntries(ROW_STAGES.map((stage) => [stage, { head: null, rows: [] }])) as unknown as Record<RowStage, StageRows>;
  for (const row of rows) {
    if (row.project !== project || !row.stage) continue;
    if (row.kind === "deploy") out[row.stage].head = row;
    else if (row.kind === "requirement" || row.kind === "fix") out[row.stage].rows.push(row);
  }
  return out;
}

/** 段头圆点：空心灰圈、橙、蓝、青、绿。 */
export type StageDot = "hollow" | "orange" | "blue" | "teal" | "green";

/**
 * 段头圆点：空段（一行都没有）是空心灰圈；「落地」是绿点；段里有等你处理的事（橙按钮：澄清、回话、去办、答复、重派、部署会话等你回话）是橙点；
 * 「部署」段有待部署、部署中的，「发布」段有待发布的（入口卡、需求行）是青点（style.ts stageNode 按段取浅绿、中绿）；别的有条目的是蓝点，
 * 包括只有待细化需求的「立项」段。「等你部署」的按钮是青的，不算橙。rows 是叠过实时会话的行。
 */
export function stageDot(stage: TimelineStage, rows: Pick<Row, "status_code" | "action">[], count: number): StageDot {
  if (count <= 0) return "hollow";
  if (stage === "deliver") return "green";
  if (rows.some((row) => row.status_code === "waiting" && row.action?.id !== "deploy")) return "orange";
  return stage === "deploy" || stage === "release" ? "teal" : "blue";
}

/** 时间轴节点转圈的颜色（会话工作中）：蓝、青；null 不转，画静止的点。 */
export type RailSpin = "blue" | "teal" | null;

/**
 * 项目栏时间轴段头转不转（working：段里有会话真在跑，不含空闲、本轮结束、等回话）：蓝点蓝转、青点（部署）青转；
 * 橙点（段里有事等你）也蓝转，画成橙心加运行蓝外环，两样一起看得见；「想法」是种子按钮、「落地」不转。
 */
export function stageSpin(stage: TimelineStage, dot: StageDot, working: boolean): RailSpin {
  if (!working || stage === "ideas") return null;
  if (dot === "orange") return "blue";
  return dot === "blue" || dot === "teal" ? dot : null;
}

/** 步骤栏「进展」上会话做着的几格：在这几格时主会话在跑就蓝转。 */
const WORKING_CELLS = new Set(["needs-details", "ready", "in-progress"]);

/**
 * 步骤栏「进展」一段转不转：只转当前段。「已登记」「已细化」「已开工」时这一步的会话在跑（已开工的看 running，没开工的看
 * live：单步细化会话在跑，都是叠过实时会话的）蓝转；停在「已合并」（要部署的步）时项目在部署（deploying）、部署会话在跑
 * （deploySpin，命令行部署也算）青转；别的不转。
 */
export function stepStageSpin(
  stage: { state: string; place: string },
  step: { running: boolean; deploying: boolean; no_deploy: boolean; live?: LiveState | null },
  deploySpin: boolean,
): RailSpin {
  if (stage.place !== "current") return null;
  if (WORKING_CELLS.has(stage.state)) return step.running || step.live === "run" ? "blue" : null;
  return stage.state === "merged" && !step.no_deploy && step.deploying && deploySpin ? "teal" : null;
}

/**
 * 一段默认开不开（给 useFold 的 auto，照 foldState 三态）：只有「落地」默认折着；上面各段都是空的时它也展开。
 * 用户点过的展开、收起记住；选中项在折着的段里时自己展开。
 */
export function stageAuto(stage: TimelineStage, othersEmpty: boolean): boolean {
  return stage !== "deliver" || othersEmpty;
}

/**
 * 「部署中」能跳到哪：插件派的部署会话还在跑就开它，pg 给了会话号就照会话号找；
 * 都没有（命令行在跑部署命令）是 null，只显示状态不放按钮。
 */
export function deployJump(
  row: Pick<Row, "session_id"> | undefined,
  holder: { agentId: string } | undefined,
): { agentId: string } | { sessionId: string } | null {
  if (holder) return { agentId: holder.agentId };
  if (row?.session_id) return { sessionId: row.session_id };
  return null;
}

/** 按项目算的「等你回话」：部署会话停在等批准或提问上（不冲哪条需求、哪一步）。没挂需求的规划会话停在提问卡上的不算（带 ask）。 */
export function isProjectReply(waiting: Pick<StepWaiting, "req" | "step" | "blocking_steps" | "action" | "ask">): boolean {
  return !waiting.req && !waiting.step && !waiting.blocking_steps?.length && waiting.action?.id === "reply" && !waiting.ask;
}

/**
 * 已合并步骤的「现在」：项目在部署写「正在部署」，不然写哪天合进主干、还没部署；不用部署、在等发布的（no_deploy 为真）写还没发布。
 */
export function mergedNow(
  i18n: Pick<I18n, "t" | "lang">,
  step: { merged_on: string | null; deploying: boolean; no_deploy?: boolean },
): { lead: string; rest: string } {
  const lead = i18n.t("common.state.merged");
  if (step.no_deploy) {
    const at = step.merged_on ? unbroken(day(i18n, step.merged_on)) : null;
    return { lead, rest: at ? i18n.t("sections.now.mergedOnRelease", { day: at }) : i18n.t("sections.now.notReleased") };
  }
  if (step.deploying) return { lead, rest: i18n.t("sections.now.mergedDeploying") };
  if (step.merged_on) return { lead, rest: i18n.t("sections.now.mergedOn", { day: unbroken(day(i18n, step.merged_on)) }) };
  return { lead, rest: i18n.t("sections.now.mergedNotLive") };
}

/**
 * 已暂停、没有事等你处理（等你回话、等你重派）的步在需求页那一行（需求「步骤暂停状态与接手」）：没被挡住的给「接手」，
 * 第二行写暂停原因（多行并成一行，没写原因的第二行留给接手会预填的模型）；被前置步、范围重叠挡住的不给按钮，
 * 第二行写可点的步名（前置步优先），别的（并行上限这类）按 blocked 的代号写短的一句（不带「领不了：」）。不是这种步返回 null。
 */
export type PausedLine = { resume: true; reason: string | null } | { resume: false; parts: AfterParts | null; why: string | null };

export function pausedLine(i18n: T, step: Blockable & Pick<StepRow, "paused_reason">, waiting: boolean): PausedLine | null {
  if (step.state !== "in-progress" || step.mark !== "paused" || waiting) return null;
  if (isResumablePaused(step)) return { resume: true, reason: step.paused_reason?.replace(/\s+/g, " ").trim() || null };
  const parts = afterParts(step.waiting_after) ?? overlapParts(step.overlapping_steps);
  if (parts) return { resume: false, parts, why: null };
  return { resume: false, parts: null, why: step.blocked ? blockedShort(i18n, step) : null };
}

/**
 * 一步此刻唯一的派活按钮：照步上的 action（pg 唯一算的那份，经 client/overlay.ts 叠过实时会话），开工、接手、细化三种给按钮，
 * 别的（含会话空闲、有会话在跑、等你回话、等你重派、需求还等你澄清、由别的步细化）给 null。需求页的步骤行和步骤页「进展」当前那段的标题行共用；
 * 服务端派之前照同一个 action 核（server/guard.ts）。
 */
export function stepAction(step: Pick<StepRow, "action">): Action | null {
  const id = step.action?.id;
  return id === "start" || id === "resume" || id === "detail" ? step.action : null;
}

/** 分支上还没提交、列出来的提交都在主干上（多是改计划的）时，说一句是什么，「现在」和提交列表都用。 */
export function mainOnly(step: StepData): { plan: boolean; count: number } | null {
  if (step.branch_commits.count || !step.commits.length) return null;
  if (isMerged(step)) return null;
  return {
    plan: step.commits.every((c) => c.subject.startsWith("docs(plan)")),
    count: step.commits.length,
  };
}

/** 句末补句号：原话自带句末标点的不再补。 */
function sentence(i18n: T, text: string): string {
  return /[\u3002\uff01\uff1f.!?]$/.test(text) ? text : `${text}${i18n.t("sections.now.stop")}`;
}

/** 分支上的提交：几次、最后一次什么时候；没有的说一句为什么列出来的提交在主干上。 */
function onBranch(i18n: Pick<I18n, "t" | "lang" | "tz">, step: StepData): string {
  const commits = step.branch_commits;
  if (commits.count) {
    const last = commits.last_at ? i18n.t("sections.now.lastAt", { time: unbroken(clock(i18n, commits.last_at)) }) : "";
    return `${i18n.t("sections.now.commits", { count: commits.count })}${last}`;
  }
  const main = mainOnly(step);
  if (!main) return i18n.t("sections.now.noCommits");
  return main.plan
    ? i18n.t("sections.now.noCommitsPlan", { count: main.count })
    : i18n.t("sections.now.noCommitsMain", { count: main.count });
}

/** 已开工的步此刻怎样：有 Paseo 主会话听它（client/overlay.ts 叠上的 live），没有的照 pg（会话在跑、在等，记号会话空闲、已暂停）。 */
export type StartedNow = "run" | "wait" | "finished" | "idle" | "paused" | null;

export function startedNow(step: Pick<StepData, "mark" | "session"> & { live?: LiveState | null }): StartedNow {
  if (step.live === "run" || step.live === "wait" || step.live === "finished") return step.live;
  if (step.live === "idle" || step.live === "error") return "idle";
  if (step.session.status === "busy") return "run";
  if (step.session.status === "wait") return "wait";
  if (step.mark === "session-idle") return "idle";
  if (step.mark === "paused") return "paused";
  return null;
}

/**
 * 步骤详情的一句「现在」：前面一个带颜色的词，后面是事实。已开工的直接写此刻怎样（startedNow）：进行中、停在提问上、本轮结束、
 * 会话空闲、已暂停；暂停过的（有本机暂停记录）写暂停时刻和原因全文，原会话已结束、没暂停记录的写清分支和副本还在；
 * 已暂停被挡住的说暂时接手不了（清单在下面）。
 */
export function stepNow(
  i18n: Pick<I18n, "t" | "lang" | "tz">,
  step: StepData & { live?: LiveState | null },
): {
  lead: string;
  tone: "green" | "blue" | "orange" | "teal" | "plain";
  rest: string;
} {
  if (isDone(step) && !step.no_release) {
    const at = step.completed_on ? unbroken(day(i18n, step.completed_on)) : null;
    const version = step.releases.find((r) => r.primary && r.version)?.version ?? step.releases.find((r) => r.version)?.version;
    const rest = at
      ? i18n.t(version ? "sections.now.releasedAtVersion" : "sections.now.releasedAt", { day: at, version })
      : i18n.t("sections.now.stop");
    return { lead: i18n.t("common.state.released"), tone: "green", rest };
  }
  if (isDone(step)) {
    const when = step.no_deploy
      ? (step.merged_on ?? step.completed_on)
      : (step.deployed_on ?? step.completed_on);
    const at = when ? unbroken(day(i18n, when)) : null;
    // 不部署的项目合并就是「已完成」；部署的照五格叫「已部署」
    if (step.no_deploy)
      return {
        lead: i18n.t("common.state.done"),
        tone: "green",
        rest: at ? i18n.t("sections.now.mergedAt", { day: at }) : i18n.t("sections.now.stop"),
      };
    return {
      lead: i18n.t("common.state.live"),
      tone: "green",
      rest: at ? i18n.t("sections.now.deployedAt", { day: at }) : i18n.t("sections.now.stop"),
    };
  }
  if (step.state === "deployed") {
    const at = step.deployed_on ? unbroken(day(i18n, step.deployed_on)) : null;
    return {
      lead: i18n.t("common.state.deployed"),
      tone: "teal",
      rest: at ? i18n.t("sections.now.deployedOnRelease", { day: at }) : i18n.t("sections.now.notReleased"),
    };
  }
  if (step.state === "merged") return { ...mergedNow(i18n, step), tone: "teal" };
  if (step.state === "in-progress") {
    const branch = onBranch(i18n, step);
    const failed = step.mark === "merge-failed" ? i18n.t("sections.now.mergeFailed") : "";
    const now = startedNow(step);
    if (now === "run")
      return { lead: i18n.t("common.status.running"), tone: "blue", rest: i18n.t("sections.now.busy", { branch, failed }) };
    if (now === "wait") return { lead: i18n.t("common.session.wait"), tone: "orange", rest: i18n.t("sections.now.wait", { branch }) };
    if (now === "finished")
      return { lead: i18n.t("common.live.finished"), tone: "green", rest: i18n.t("sections.now.finished", { branch, failed }) };
    if (now === "idle")
      return { lead: i18n.t("common.mark.session-idle"), tone: "plain", rest: i18n.t("sections.now.sessionIdle", { branch, failed }) };
    const blocked = step.mark === "paused" && step.blockers.length ? i18n.t("sections.now.cantResume") : "";
    if (now === "paused") {
      const reason = step.paused_reason?.trim();
      const recorded = step.action?.resume_kind ? step.action.resume_kind === "paused" : !!reason || step.paused_at !== null;
      const at = step.paused_at !== null ? i18n.t("sections.now.pausedAt", { time: clock(i18n, step.paused_at) }) : "";
      const rest = !recorded
        ? i18n.t("sections.now.orphan", { branch, failed, blocked })
        : reason
          ? i18n.t("sections.now.pausedWhy", { at, reason: sentence(i18n, reason), branch, failed, blocked })
          : i18n.t("sections.now.paused", { at, branch, failed, blocked });
      return { lead: i18n.t("common.mark.paused"), tone: "plain", rest };
    }
    // 别的记号（合并失败、等你处理这类，没有会话）：记号当开头
    return {
      lead: stepMark(i18n, step.mark) ?? i18n.t("common.state.in-progress"),
      tone: "plain",
      rest: i18n.t("sections.now.idle", { branch, failed, blocked }),
    };
  }
  const notStarted = i18n.t("sections.now.notStarted");
  if (step.state === "needs-details") {
    // 有步负责细化它、前置步没合：写清等谁，那几步在下面「负责细化」「前置步骤」里点得到
    const owner = detailedParts(step.detailed_by);
    if (owner)
      return {
        lead: notStarted,
        tone: "plain",
        rest:
          owner.count > 1
            ? i18n.t("sections.now.detailedByMany", { name: owner.first.name, count: owner.count })
            : i18n.t("sections.now.detailedBy", { name: owner.first.name }),
      };
    const after = afterSentence(i18n, afterParts(step.waiting_after));
    if (after) return { lead: notStarted, tone: "plain", rest: i18n.t("sections.now.detailAfter", { after }) };
  }
  if (step.state === "candidate") return { lead: notStarted, tone: "plain", rest: i18n.t("sections.now.candidate") };
  // 待开工领不了的原因在下面的清单里一条条列，这句只说领不了
  if (step.state === "ready")
    return {
      lead: notStarted,
      tone: "plain",
      rest: step.blockers.length ? i18n.t("sections.now.readyBlocked") : i18n.t("sections.now.readyOk"),
    };
  const why =
    step.blockers.map((b) => blockerText(i18n, b)).join(i18n.t("sections.now.whySep")) ||
    blockedReason(i18n, step) ||
    i18n.t("sections.now.notYet");
  return { lead: notStarted, tone: "plain", rest: i18n.t("sections.now.why", { why }) };
}

/** 步骤详情里挂的待办卡：项目在部署时不挂「等你部署」（旧版 pg 还会给）。 */
export function stepWaitingShown<T extends Pick<StepWaiting, "action">>(waiting: T[], deploying: boolean): T[] {
  return deploying ? waiting.filter((w) => w.action?.id !== "deploy") : waiting;
}

/** 合进了主干、项目要部署、还没部署的步。 */
export function awaitsDeploy(step: Pick<StepRow, "state" | "no_deploy" | "no_release">): boolean {
  return step.state === "merged" && !step.no_deploy;
}

/** 待部署清单的一组：一条需求，或零碎修补（req 是 FIXES，title 是 null，界面写 common.noun.fixes）。 */
export type DeployGroup = Omit<DeployList["groups"][number], "req"> & { req: string };

/** 看板读到的待部署清单：pg 给的 deploy_list，零碎修补那组的 req 是 FIXES。 */
export type DeployListView = Omit<DeployList, "groups"> & { groups: DeployGroup[] };

/**
 * 一个项目的待部署清单：原样取 pg 算好的 deploy_list，看板各处（左栏、时间轴、待部署清单、待你处理、部署弹框、步骤详情）
 * 只经这里读，不再自己数；零碎修补那组的 req 从 null 换成 FIXES（清单、弹框拿它当键、当跳转目标）。没有详情给空。
 */
export function deployListIn(detail: Pick<ProjectDetail, "deploy_list"> | undefined): DeployListView {
  if (!detail) return { total: 0, outside: 0, outside_stages: [], groups: [] };
  const list = detail.deploy_list;
  return { ...list, groups: list.groups.map((g) => ({ ...g, req: g.req ?? FIXES })) };
}

/**
 * 部署段入口卡（等你部署、部署中）的第二行，两块：几步在哪段（末尾带「 ·」）、「待部署清单 ›」。有步留在部署段以外才写：
 * 下方也有整条需求写「另有 N 步」，没有写「均在」；只在开发段写开发段，含立项、落地段写其他段。全在下方、一步都没有给 null。
 */
export function deploySource(i18n: T, list: Pick<DeployList, "total" | "outside" | "outside_stages">): [string, string] | null {
  if (!list.outside) return null;
  const develop = list.outside_stages.every((stage) => stage === "develop");
  const where =
    list.outside < list.total
      ? i18n.t(develop ? "project.deployElsewhere.moreDevelop" : "project.deployElsewhere.moreOther", { count: list.outside })
      : i18n.t(develop ? "project.deployElsewhere.allDevelop" : "project.deployElsewhere.allOther");
  return [`${where} ·`, `${i18n.t("common.noun.deployList")} ›`];
}

/**
 * 需求行、零碎修补行进度条的数：做完的、已合并等部署的、等发布的（client/progress-bars.ts awaitsRelease）、总数。
 * 给了 base（pg 算好的做完数、总数）就照它，等部署、等发布的从步里数；画成几段照项目开关（progress-bars.ts barCounts）。
 */
export function deployProgress(steps: StepRow[], base?: { done: number; total: number }): Tally {
  return {
    done: base?.done ?? steps.filter(isDone).length,
    merged: steps.filter(awaitsDeploy).length,
    release: steps.filter(awaitsRelease).length,
    total: base?.total ?? steps.length,
  };
}

/** 点「等你部署」落到哪：开待部署清单，只有一步时桌面连那一步一起开，手机直接到那一步。 */
export function deployLanding(
  project: string,
  list: { total: number; groups: DeployGroup[] },
  compact: boolean,
): { project: string; req: string; step?: string } {
  const only = list.total === 1 ? list.groups[0] : undefined;
  const step = only?.steps[0]?.step;
  if (!only || !step) return { project, req: DEPLOY };
  return compact ? { project, req: only.req, step } : { project, req: DEPLOY, step };
}

/** 展开以后超过这么多条，底下再补一行「收起」。 */
export const LONG_FOLD = 5;

// ---------- 对比度（WCAG）：实现在 client/theme.ts ----------

export { contrast, parseColor } from "./theme";
