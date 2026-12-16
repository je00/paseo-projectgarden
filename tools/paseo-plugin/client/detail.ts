// 需求那一栏和步骤详情里能离线测的纯逻辑：按 section_id 挑段、段名跟界面语言走（不跟文件语言走），
// 四到六格的格子名，步行右边的字，需求栏的名字。不引 react、react-native，离线测试直接引。
import { detailGuardParts } from "../shared/after";
import type { Layers, Requirement, StepData, StepLink, StepRow, Waiting } from "../shared/board";
import { en } from "./i18n/dict";
import { clock, day, list } from "./i18n/format";
import type { I18n, Key } from "./i18n";
import type { LiveState } from "./live";
import { type Blockable, isStartableReady } from "./sections";
import { RELEASE } from "./release-list";
import { blockedReason, blockedShort } from "./texts";
import { cellKey, type Delivery, type DeliveryState, isMerged, stateKey, stepCells, stepEnd } from "./stage-plan";
import { DEPLOY, FIXES, CANDIDATE_STEPS, isDone, liveWord, NONURGENT, RESOLVED, stepMark, stepState } from "./words";

type T = Pick<I18n, "t">;

/** 需求页、步文件里的一段：原文标题、正文，和归一化的 section_id（认不出是 null）。 */
export type DocSection = Requirement["sections"][number];
export type SectionId = NonNullable<DocSection["section_id"]>;

/** 段名：认得的按 section_id 出界面语言的词（common.section.*），认不出的用原文标题。 */
export function sectionName(i18n: T, section: Pick<DocSection, "title" | "section_id">): string {
  return section.section_id ? i18n.t(`common.section.${section.section_id}` as Key, {} as never) : section.title;
}

/** 需求说明里默认展开的两段，按这个先后排前面；其余默认折着（每节都能点开收起）。 */
const REQ_OPEN: readonly SectionId[] = ["goal", "acceptance"];

/** 需求说明：需求目标、验收标准默认展开（按上面的先后），别的段照原先后默认折着。 */
export function reqDocSections<S extends Pick<DocSection, "section_id">>(sections: readonly S[]): { shown: S[]; folded: S[] } {
  const shown = REQ_OPEN.flatMap((id) => sections.filter((s) => s.section_id === id));
  return { shown, folded: sections.filter((s) => !shown.includes(s)) };
}

/**
 * 步文件里 pg 认不出、要按标题认的两种（不分大小写）：旧叫法的验收标准（pg 只认「验收标准」「Acceptance Criteria」），
 * 探路步写进来的探路结论。
 */
const ACCEPTANCE_TITLES: readonly string[] = ["完成标准", "completion criteria"];
const EXPLORATION_TITLES: readonly string[] = ["探路结论", "exploration findings"];

function titled(section: { title: string }, titles: readonly string[]): boolean {
  return titles.includes(section.title.trim().toLowerCase());
}

/** 步骤说明：验收标准、探路结论默认展开（按这个先后），别的小节照原先后默认折着。 */
export function stepDocSections<S extends Pick<DocSection, "title" | "section_id">>(sections: readonly S[]): {
  shown: S[];
  folded: S[];
} {
  const acceptance = sections.filter((s) => s.section_id === "acceptance" || titled(s, ACCEPTANCE_TITLES));
  const exploration = sections.filter((s) => !acceptance.includes(s) && titled(s, EXPLORATION_TITLES));
  const shown = [...acceptance, ...exploration];
  return { shown, folded: sections.filter((s) => !shown.includes(s)) };
}

/**
 * 步骤说明整页的分节：步文件有简介（去掉首尾空白不空）的，在展开区最前面加一节「步骤简介」（界面语言的名字当标题、
 * section_id 为 null，sectionName 就照写它）；没有简介的跟 stepDocSections 一样。
 */
export function stepDocParts<S extends Pick<DocSection, "title" | "text" | "section_id">>(
  i18n: T,
  sections: readonly S[],
  intro: string | null | undefined,
): { shown: (S | DocSection)[]; folded: S[] } {
  const parts = stepDocSections(sections);
  const text = intro?.trim();
  if (!text) return parts;
  return { shown: [{ title: i18n.t("step.summary"), text, section_id: null }, ...parts.shown], folded: parts.folded };
}

/** 详情还没到时，照四层数据那一行推出 track，栏头的格子先画上、不跳；候选不在格子上，没有 track。 */
export function rowTrack(row: DeliveryState): { state: string }[] {
  if (row.state === "candidate") return [];
  return stepCells(row).map((state) => ({ state }));
}

/** 格子里一格的名字（track[].state）：最后一格按终点叫「已发布」「已部署」或「已完成」。 */
export function cellName(i18n: T, state: string, step: Delivery): string {
  return stepState(i18n, cellKey(state, step));
}

/** 一步此刻在哪格（StepRow.state 加两个开关）：到终点的写终点名。 */
export function stepStateName(i18n: T, step: DeliveryState): string {
  return stepState(i18n, stateKey(step));
}

/** 需求栏的名字：零碎修补、候选、待跟进、待部署清单按界面语言，需求照原文标题，找不到写短名。 */
export function reqTitle(i18n: T, project: string, req: string, data: Pick<Layers, "project_details">): string {
  if (req === FIXES) return i18n.t("common.noun.fixes");
  if (req === CANDIDATE_STEPS) return i18n.t("common.noun.candidates");
  if (req === NONURGENT) return i18n.t("common.noun.nonurgent");
  if (req === RESOLVED) return i18n.t("common.noun.resolved");
  if (req === DEPLOY) return i18n.t("common.noun.deployList");
  if (req === RELEASE) return i18n.t("project.release.list");
  return (
    data.project_details.find((p) => p.id === project)?.requirements.find((r) => r.req === req)?.title ?? req
  );
}

/** 需求详情里一个发布目标一行：「仓库/目标」、盖住它的版本（还没发是 null，写待发布）、是不是胶囊上那个主版本。 */
export interface ReleaseLine {
  name: string;
  version: string | null;
  main: boolean;
}

/** 需求涉及的全部发布目标，照 pg 给的先后；主版本标在主目标上，主目标没发到这个版本时标头一个对得上的。 */
export function releaseLines(req: Pick<Requirement, "releases" | "version">): ReleaseLine[] {
  const releases = req.releases ?? [];
  const version = req.version ?? null;
  const primary = releases.findIndex((r) => r.primary && r.version === version);
  const main = version === null ? -1 : primary >= 0 ? primary : releases.findIndex((r) => r.version === version);
  return releases.map((r, index) => ({ name: `${r.repo}/${r.target}`, version: r.version, main: index === main }));
}

/** 等你的事在行上写的字（waiting.code）；认不得的照写代号。 */
function waitingName(i18n: T, code: string): string {
  return Object.hasOwn(en.common.waiting, code) ? i18n.t(`common.waiting.${code}` as Key, {} as never) : code;
}

export type LineSquare = "done" | "merged" | "started" | "run" | "blocked" | "ready" | "later";

/** 走完的步右边写哪天到的终点：「X 日发布」「X 日部署」「X 日完成」。 */
const DONE_ON = {
  released: "requirement.row.releasedOn",
  live: "requirement.row.deployedOn",
  done: "requirement.row.completedOn",
} as const;

/**
 * 需求页一步一行怎么画：方块、右边的字（短）、字的颜色、名字下面的小字（领不了、排不上的原因，长的放这里不挤步名）。
 * 等前置步合并、跟已开工步重叠、待细化等别的步细化它的：名字下面那行换成可点的步名（requirement.tsx AfterLine），这里不给 why。
 */
export function stepLook(
  i18n: Pick<I18n, "t" | "lang">,
  step: StepRow,
  waiting: readonly Pick<Waiting, "step" | "code">[],
): { square: LineSquare; text: string; tone: "blue" | "teal" | "orange" | "muted"; why?: string } {
  const mine = waiting.find((w) => w.step === step.step);
  if (isDone(step)) {
    const text = step.completed_on ? i18n.t(DONE_ON[stepEnd(step)], { day: day(i18n, step.completed_on) }) : stepStateName(i18n, step);
    return { square: "done", text, tone: "muted" };
  }
  if (step.state === "deployed") return { square: "merged", text: stepStateName(i18n, step), tone: "teal" };
  if (step.state === "merged") {
    const text = i18n.t(step.no_deploy ? "requirement.row.mergedNotReleased" : "requirement.row.mergedNotLive");
    return { square: "merged", text, tone: "teal" };
  }
  if (step.state === "in-progress") {
    if (mine) return { square: "started", text: waitingName(i18n, mine.code), tone: "orange" };
    if (step.running) return { square: "run", text: i18n.t("common.status.running"), tone: "blue" };
    return {
      square: "started",
      text: stepMark(i18n, step.mark) ?? i18n.t("requirement.row.startedIdle"),
      tone: "muted",
    };
  }
  if (step.state === "ready") {
    const blocked = i18n.t("shared.blocker.blocked");
    if (step.waiting_after.length || step.overlapping_steps.length) return { square: "blocked", text: blocked, tone: "muted" };
    if (step.blocked) return { square: "blocked", text: blocked, tone: "muted", why: blockedShort(i18n, step) ?? undefined };
    if (!isStartableReady(step)) return { square: "blocked", text: blocked, tone: "muted" };
    return { square: "ready", text: i18n.t("common.status.ready"), tone: "blue" };
  }
  if (step.state === "needs-details" && detailGuardParts(step))
    return { square: "later", text: i18n.t("common.status.needs-details"), tone: "muted" };
  if (step.state === "needs-details")
    return { square: "later", text: i18n.t("common.status.needs-details"), tone: "muted", why: blockedReason(i18n, step) ?? undefined };
  return { square: "later", text: stepState(i18n, step.state), tone: "muted", why: blockedReason(i18n, step) ?? undefined };
}

/**
 * 格子里第 index 格怎么画：走过的（passed）、没到的（ahead）、走完了的终点（done）、停在已合并（merged）、
 * 停在待开工但此刻领不了或停在待细化而需求没澄清（blocked，中性灰底灰描边，不带主色）、别的此刻这格（current，实心主题主色）。
 */
export type TrackCell = "passed" | "ahead" | "done" | "merged" | "blocked" | "current";

type Tracked = Blockable & Pick<StepRow, "no_deploy" | "no_release"> & { track: { state: string }[] };

/** 此刻在第几格：不部署不发布的步合并了（旧版 pg 的 state 还是 merged）算最后那格「已完成」；不在格子上（候选）是 -1。 */
export function trackIndex(step: Pick<Tracked, "state" | "no_deploy" | "no_release" | "track">): number {
  const state = isDone(step) ? "live" : step.state;
  return step.track.findIndex((cell) => cell.state === state);
}

export function trackCell(step: Tracked, index: number): TrackCell {
  const at = trackIndex(step);
  if (index < at) return "passed";
  if (index > at) return "ahead";
  if (isDone(step)) return "done";
  if (step.state === "ready" && !isStartableReady(step)) return "blocked";
  if (step.state === "needs-details" && step.blocked?.code === "clarify") return "blocked";
  return isMerged(step) ? "merged" : "current";
}

/**
 * 前置步、后续步在步骤详情里画的小方块：只看格子（会话在不在跑这里不知道，已开工一律浅一档主色）。待开工的照四层数据里那一行（row）
 * 此刻领不领得了，领不了画灰框；waiting：这一步还没合，待开工的后续步正等着它，也画灰框。
 */
export function linkSquare(
  link: StepLink,
  row: Blockable | undefined,
  waiting: boolean,
): LineSquare {
  if (isDone(link)) return "done";
  if (isMerged(link)) return "merged";
  if (link.state === "in-progress") return "started";
  if (link.state === "ready") return waiting || (row && !isStartableReady(row)) ? "blocked" : "ready";
  return "later";
}

/**
 * 阻塞清单里挡着它的那一步画什么方块、步名后面补什么灰字：照四层数据里叠过实时会话的那一行（row），会话在跑的实心主色，
 * 已开工没在跑的浅一档主色，后缀写真实状态：对上了 Paseo 主会话的写会话此刻怎样（等你回话、出错、本轮结束、空闲），
 * 没对上的照记号（会话空闲、已暂停、合并失败、等你回话）；找不到的画灰框。
 */
export function blockerLook(
  i18n: Pick<I18n, "t">,
  row: StepRow | undefined,
  live: LiveState | null,
): { square: LineSquare; suffix: string | null } {
  if (!row) return { square: "blocked", suffix: null };
  if (isDone(row)) return { square: "done", suffix: null };
  if (isMerged(row)) return { square: "merged", suffix: null };
  if (row.state === "in-progress") {
    if (row.running) return { square: "run", suffix: null };
    if (live && live !== "run") return { square: "started", suffix: live === "idle" ? stepMark(i18n, "session-idle") : liveWord(i18n, live) };
    const suffix = row.mark === "action-needed" ? liveWord(i18n, "wait") : stepMark(i18n, row.mark);
    return { square: "started", suffix };
  }
  if (row.state === "ready") return { square: isStartableReady(row) ? "ready" : "blocked", suffix: null };
  return { square: "later", suffix: null };
}

// ---------- 步骤页「进展」按阶段分段（左侧时间线） ----------

/** 一段里的事实行，照这个先后画；归哪一段看它是哪个阶段产生的（stepStages）。 */
export type StageFact =
  | "who"
  | "model"
  | "suggested"
  | "grade"
  | "hardReasons"
  | "scope"
  | "after"
  | "detailers"
  | "commits"
  | "dependents"
  | "tag";

/** 走过的段收着时标题行右边那句：难度小标加类型、「3 个提交」、「后续 2 步」。 */
export type StageSummary = { kind: "grade" } | { kind: "commits"; count: number } | { kind: "dependents"; count: number };

/**
 * 没到的段写还差什么：待开工列缺的几样，已开工「还没人领」，已合并「还没合并」，已部署「还没部署」，已发布「还没发布」
 * （都不做的「已完成」写还没合并）。
 */
export type StageGap =
  | { kind: "missing"; missing: ("scope" | "difficulty" | "types")[] }
  | { kind: "nobody" }
  | { kind: "not-merged" }
  | { kind: "not-deployed" }
  | { kind: "not-released" };

/** 标题行上到这一格的时刻：到秒的（at，Unix 秒），只有日期的（day，合并、部署没取到时刻），没留下记录的（none，写「无记录」）。 */
export type StageWhen = { kind: "at"; at: number } | { kind: "day"; day: string } | { kind: "none" };

export interface Stage {
  state: string;
  /** 这一段的节点、段名画成什么色，跟栏头色签同一套（trackCell）。 */
  cell: TrackCell;
  place: "passed" | "current" | "ahead";
  /** 走过的、当前的段标题行的时刻；没到的是 null（写还差什么）。 */
  when: StageWhen | null;
  facts: StageFact[];
  summary: StageSummary | null;
  gap: StageGap | null;
}

export type StageStep = Blockable &
  Pick<StepRow, "no_deploy" | "no_release"> &
  Pick<
    StepData,
    | "track"
    | "difficulty"
    | "types"
    | "hits"
    | "scope"
    | "after"
    | "dependents"
    | "detailers"
    | "detailed_by"
    | "commits"
    | "branch_commits"
    | "merged_on"
    | "deployed_on"
    | "completed_on"
  >;

const FACT_ORDER: readonly StageFact[] = [
  "who",
  "model",
  "suggested",
  "grade",
  "hardReasons",
  "scope",
  "after",
  "detailers",
  "commits",
  "dependents",
  "tag",
];

/** 开工了：已开工、已合并（含已部署）、走完了。 */
function begun(step: Pick<StepRow, "state">): boolean {
  return step.state === "in-progress" || isMerged(step);
}

/** 每样事实行归哪一格（state），这一步没有这样的给 null。live：有对上这一步的 Paseo 会话在（开工前的细化会话也算）。 */
function factHome(step: StageStep, fact: StageFact, live: boolean, current: string): string | null {
  const started = begun(step);
  const last = step.track.some((cell) => cell.state === "merged") ? "merged" : "live";
  switch (fact) {
    case "who":
    case "model":
      // 开工前对上的会话（细化这一步的那种）是眼下的事，放当前那段
      return started ? "in-progress" : live ? current : null;
    case "suggested":
      return !started && step.difficulty && step.types.length ? "ready" : null;
    case "grade":
      // 还没细化完的，缺的已写在「还差」里，两样都有才画
      if (step.state === "needs-details") return step.difficulty && step.types.length ? "ready" : null;
      return step.difficulty || step.types.length ? "ready" : null;
    case "hardReasons":
      return step.difficulty === "hard" && step.hits?.length ? "ready" : null;
    case "scope":
      return step.scope.length ? "ready" : null;
    case "after":
      return step.after.length ? "ready" : null;
    case "detailers":
      return step.detailers.length || step.detailed_by.length ? "ready" : null;
    case "commits":
      return started || step.commits.length || step.branch_commits.count ? "in-progress" : null;
    case "dependents":
      return step.dependents.length ? last : null;
    case "tag":
      // 部署标签在部署那格：都开的是「已部署」，只部署的是终点
      return step.track.find((cell) => cell.tag)?.state ?? null;
  }
}

/** 段标题行的时刻：pg 给了到秒的用它；没给的合并、部署、终点按日期补（终点：要发布的取完成那天，只部署的取部署那天）。 */
function stageWhen(step: StageStep, cell: StepData["track"][number]): StageWhen {
  if (cell.at != null) return { kind: "at", at: cell.at };
  const end = stepEnd(step);
  const day =
    cell.state === "merged"
      ? step.merged_on
      : cell.state === "deployed"
        ? step.deployed_on
        : cell.state === "live"
          ? ((end === "released" ? null : end === "done" ? step.merged_on : step.deployed_on) ?? step.completed_on)
          : null;
  return day ? { kind: "day", day } : { kind: "none" };
}

/** 跳过部署直接发布：「已部署」那格没有时刻也没有部署日期，后面已到终点；画成已过、不写时间。 */
function skippedDeploy(step: StageStep, cell: StepData["track"][number]): boolean {
  return cell.state === "deployed" && cell.at == null && !step.deployed_on && isDone(step);
}

/** 终点那格还没到时差的那样：要发布的差发布，只部署的差部署，都不做的差合并。 */
const END_GAP = { released: "not-released", live: "not-deployed", done: "not-merged" } as const;

function stageGap(step: StageStep, state: string): StageGap | null {
  if (state === "ready") {
    const missing = (["scope", "difficulty", "types"] as const).filter((key) =>
      key === "scope" ? !step.scope.length : key === "difficulty" ? !step.difficulty : !step.types.length,
    );
    return missing.length ? { kind: "missing", missing } : null;
  }
  if (state === "in-progress") return { kind: "nobody" };
  if (state === "merged") return { kind: "not-merged" };
  if (state === "deployed") return { kind: "not-deployed" };
  if (state === "live") return { kind: END_GAP[stepEnd(step)] };
  return null;
}

function stageSummary(step: StageStep, state: string, facts: readonly StageFact[]): StageSummary | null {
  if (state === "ready" && facts.includes("grade")) return { kind: "grade" };
  if (state === "in-progress") {
    const count = step.commits.length || step.branch_commits.count;
    return count ? { kind: "commits", count } : null;
  }
  if (facts.includes("dependents")) return { kind: "dependents", count: step.dependents.length };
  return null;
}

/** 时间线一段左轨上的一截连线：头一段的上截、末一段的下截不画（none），走过的是成功色线（passed），当前段往下和没到的是淡灰线（ahead）。 */
export type RailLine = "none" | "passed" | "ahead";

/**
 * 一段左轨的上截、下截各画什么：进当前段（含）为止的上截是成功色，走过的段的下截是成功色；当前段往下、没到的段之间是淡灰的。
 * 头一段没有上截、末一段没有下截。
 */
export function stageRail(place: Stage["place"], first: boolean, last: boolean): { top: RailLine; bottom: RailLine } {
  return {
    top: first ? "none" : place === "ahead" ? "ahead" : "passed",
    bottom: last ? "none" : place === "passed" ? "passed" : "ahead",
  };
}

/**
 * 步骤页「进展」按阶段分段：track 有几格就几段。走过的段收着（标题行是段名、时刻、一句摘要），当前段默认展开，
 * 没到的段写还差什么、下面直接列已经有的事实行。track 是空的或此刻不在格子上（候选）给 null，界面照平铺排。
 */
export function stepStages(step: StageStep, live = false): Stage[] | null {
  const at = trackIndex(step);
  if (at < 0) return null;
  const current = step.track[at].state;
  const homes = new Map(FACT_ORDER.map((fact) => [fact, factHome(step, fact, live, current)]));
  return step.track.map((cell, index) => {
    const place = index < at ? "passed" : index > at ? "ahead" : "current";
    const facts = FACT_ORDER.filter((fact) => homes.get(fact) === cell.state);
    return {
      state: cell.state,
      cell: trackCell(step, index),
      place,
      when: place === "ahead" || skippedDeploy(step, cell) ? null : stageWhen(step, cell),
      facts,
      summary: place === "passed" ? stageSummary(step, cell.state, facts) : null,
      gap: place === "ahead" ? stageGap(step, cell.state) : null,
    };
  });
}

/** 段标题行的时刻：到秒的「11-28 14:30」，只有日期的「11-12」，没留下记录的「无记录」。 */
export function stageWhenText(i18n: Pick<I18n, "t" | "lang" | "tz">, when: StageWhen): string {
  if (when.kind === "at") return clock(i18n, when.at);
  if (when.kind === "day") return day(i18n, when.day);
  return i18n.t("step.stage.none");
}

/** 没到的段写的那句：「还差范围、难度」「还没人领」「还没合并」「还没部署」「还没发布」。 */
export function stageGapText(i18n: T, gap: StageGap): string {
  if (gap.kind === "missing") return i18n.t("step.stage.missing", { list: list(i18n, gap.missing.map((key) => i18n.t(`step.stage.part.${key}`))) });
  if (gap.kind === "nobody") return i18n.t("step.who.nobody");
  return i18n.t(gap.kind === "not-merged" ? "step.stage.notMerged" : gap.kind === "not-deployed" ? "step.stage.notDeployed" : "step.stage.notReleased");
}

/** 走过的段收着时的一句字：「3 个提交」「后续 2 步」；难度与类型那种由界面画签，给 null。 */
export function stageSummaryText(i18n: T, summary: StageSummary): string | null {
  if (summary.kind === "commits") return i18n.t("step.stage.commits", { count: summary.count });
  if (summary.kind === "dependents") return i18n.t("step.stage.dependents", { count: summary.count });
  return null;
}
