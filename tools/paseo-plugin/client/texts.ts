// shared/ 下几个模块给的结构（代号、数、步的引用）按界面语言出字：等前置步那句、领不了的原因、模型表的格名和对不上的原因、
// 同步三档、测试健康三档、项目数据的数和起止日期。词在词典 shared（client/i18n/shared.ts），共用的词在 common。
// 不引 react、react-native，离线测试直接引。
import type { AfterParts } from "../shared/after";
import type { Blocker, PresetNote, ScopeItem, StepRow } from "../shared/board";
import type { BlockerCode } from "../shared/blockers";
import type { Level } from "../shared/health";
import {
  type Cached,
  DIFFICULTIES,
  isSessionRow,
  type ModeRisk,
  type Offered,
  type OfferedMode,
  type ProviderIssue,
  type RowProblem,
  type RowValue,
  TYPE_IDS,
  type ValueIssue,
  valueText,
} from "../shared/models";
import type { SyncBanner, SyncMode } from "../shared/sync";
import { day, list } from "./i18n/format";
import projectdata from "./i18n/projectdata";
import type { I18n, Key } from "./i18n";

type T = Pick<I18n, "t">;

// ---------- 等前置步、由别的步细化、跟已开工步重叠 ----------

/** 名字的占位：先拿它出整句，再在它两边切开。 */
const NAME = "\u0000";

function afterKey(parts: AfterParts): Key {
  const many = parts.count > 1 ? "Many" : "";
  return `shared.after.${parts.role}${many}` as Key;
}

/**
 * 拆成前、名、后三段：界面只截中间的名，前后两段整段露着（「等「」「名」「」等 3 步合并」）。
 */
export function afterSplit(i18n: T, parts: AfterParts): { head: string; name: string; tail: string } {
  const whole = i18n.t(afterKey(parts), { name: NAME, count: parts.count } as never);
  const at = whole.indexOf(NAME);
  if (at < 0) return { head: whole, name: parts.first.name, tail: "" };
  return { head: whole.slice(0, at), name: parts.first.name, tail: whole.slice(at + NAME.length) };
}

/** 整句：「等「名」合并」「由「名」等 2 步细化」「与「名」重叠」；没有给 null。 */
export function afterSentence(i18n: T, parts: AfterParts | null): string | null {
  return parts ? i18n.t(afterKey(parts), { name: parts.first.name, count: parts.count } as never) : null;
}

// ---------- 领不了的原因 ----------

/** 范围里的一项怎么写：机器「机器:名」，整个仓库，别的仓库带仓库名；withRepo 为假（都在一个仓库）只写路径。 */
export function scopeItemText(i18n: T, item: ScopeItem, withRepo = false): string {
  if ("machine" in item) return i18n.t("shared.blocker.machine", { name: item.machine });
  const path = item.path || i18n.t("shared.blocker.wholeRepo");
  return withRepo ? i18n.t("shared.blocker.repoPath", { repo: item.repo, path }) : path;
}

/** 一串范围项：都在一个仓库（或只有机器）的只写路径，跨了仓库的每项带仓库名。 */
export function scopeItemTexts(i18n: T, items: readonly ScopeItem[]): string[] {
  const repos = new Set(items.flatMap((item) => ("repo" in item ? [item.repo] : [])));
  return items.map((item) => scopeItemText(i18n, item, repos.size > 1));
}

/** 带名字的、名字是需求或步的原因：名字没给时用不带名的说法。 */
function named(i18n: T, key: Key, bare: Key, name: string | null | undefined): string {
  return name ? i18n.t(key, { name } as never) : i18n.t(bare, {} as never);
}

/** 步骤详情阻塞清单一段的标头：按步列的三段（前置、重叠、未写范围）有，单句的段没有（null）。 */
export function blockerTitle(i18n: T, code: BlockerCode): string | null {
  return code === "after" || code === "overlap" || code === "unscoped" ? i18n.t(`shared.blocker.title.${code}`) : null;
}

/** 一条原因写全（步骤详情的阻塞清单、「现在」那句）。重叠的范围超过 3 处只列前 3 处。 */
export function blockerText(i18n: T, b: Blocker): string {
  const name = b.name ?? b.step ?? "";
  switch (b.code) {
    case "after":
      return i18n.t("shared.blocker.text.after", { name });
    case "detailed-by":
      return i18n.t("shared.blocker.text.detailed-by", { name });
    case "overlap": {
      const items = b.scope_items ?? [];
      if (!items.length) return i18n.t("shared.blocker.text.overlapNoPaths", { name });
      const shown = list(i18n, scopeItemTexts(i18n, items).slice(0, 3));
      const paths = items.length > 3 ? `${shown} …` : shown;
      return i18n.t("shared.blocker.text.overlap", { name, paths });
    }
    case "unscoped":
      return i18n.t("shared.blocker.text.unscoped", { name });
    case "bad-scope":
      return i18n.t("shared.blocker.text.bad-scope");
    case "full":
      return b.used !== undefined && b.limit !== undefined
        ? i18n.t("shared.blocker.text.full", { used: b.used, limit: b.limit })
        : i18n.t("shared.blocker.text.fullBare");
    case "clarify":
      return named(i18n, "shared.blocker.text.clarify", "shared.blocker.short.clarifyBare", b.name);
    case "details": {
      const missing = (b.missing ?? []).map((m) =>
        m === "scope" || m === "difficulty" || m === "types" ? i18n.t(`shared.blocker.missing.${m}`) : m,
      );
      return missing.length
        ? i18n.t("shared.blocker.text.details", { missing: list(i18n, missing) })
        : i18n.t("shared.blocker.text.detailsBare");
    }
    default:
      return i18n.t("shared.blocker.text.unknown", { code: b.code });
  }
}

/** 一条原因写短（StepRow.blocked，列表第二行）；overlapCount 是一共重叠几步（StepRow.overlapping_steps 的长度）。 */
export function blockerShort(i18n: T, b: Blocker, overlapCount = 1): string {
  const name = b.name ?? b.step ?? "";
  switch (b.code) {
    case "after":
      return i18n.t("shared.after.after", { name });
    case "detailed-by":
      return i18n.t("shared.after.detail", { name });
    case "overlap":
      return overlapCount > 1
        ? i18n.t("shared.after.overlapMany", { name, count: overlapCount })
        : i18n.t("shared.after.overlap", { name });
    case "unscoped":
      return i18n.t("shared.blocker.short.unscoped", { name });
    case "bad-scope":
      return i18n.t("shared.blocker.short.bad-scope");
    case "full":
      return i18n.t("shared.blocker.short.full");
    case "clarify":
      return named(i18n, "shared.blocker.short.clarify", "shared.blocker.short.clarifyBare", b.name);
    case "details":
      return i18n.t("shared.blocker.short.details");
    default:
      return i18n.t("shared.blocker.text.unknown", { code: b.code });
  }
}

/** 步为什么领不了，写短（不带「领不了：」）；领得了是 null。 */
export function blockedShort(i18n: T, step: Pick<StepRow, "blocked" | "overlapping_steps">): string | null {
  return step.blocked ? blockerShort(i18n, step.blocked, step.overlapping_steps.length) : null;
}

/** 带「领不了：」的一句（原来 pg 给的 blocked_reason）；领得了是 null。 */
export function blockedReason(i18n: T, step: Pick<StepRow, "blocked" | "overlapping_steps">): string | null {
  const reason = blockedShort(i18n, step);
  if (!reason) return null;
  // 单独写时句首大写（Not detailed yet），接在「Can't start:」后面改小写；中文不受影响
  const tail = /^[A-Z][a-z]/.test(reason) ? reason[0].toLowerCase() + reason.slice(1) : reason;
  return i18n.t("shared.blocker.blockedReason", { reason: tail });
}

// ---------- 难度、类型、困难原因 ----------

function isType(type: string): type is (typeof TYPE_IDS)[number] {
  return (TYPE_IDS as readonly string[]).includes(type);
}

function isDifficulty(level: string): level is (typeof DIFFICULTIES)[number] {
  return (DIFFICULTIES as readonly string[]).includes(level);
}

/** 一个类型的名字（前端、后端…）；认不得的照写。 */
export function typeName(i18n: T, type: string): string {
  return isType(type) ? i18n.t(`common.type.${type}`) : type;
}

/** 一个难度的名字（简单、中等、困难）；认不得的照写。 */
export function difficultyName(i18n: T, level: string): string {
  return isDifficulty(level) ? i18n.t(`common.difficulty.${level}`) : level;
}

/** 类型写成一句：单类型「后端」，多类型标主「后端（主）、文档」；primary 只写主类型。没登记是空串。 */
export function typesText(i18n: T, types: string[], primary = false): string {
  const names = types.map((t) => typeName(i18n, t));
  if (primary || names.length < 2) return names[0] ?? "";
  return list(i18n, [i18n.t("shared.models.primary", { type: names[0]! }), ...names.slice(1)]);
}

/** 难度和类型写成一句：「困难 · 后端」「中等 · 后端（主）、文档」；两样都没登记是空串。 */
export function gradeText(i18n: T, step: { difficulty: string | null; types: string[] }, primary = false): string {
  return [step.difficulty ? difficultyName(i18n, step.difficulty) : "", typesText(i18n, step.types, primary)]
    .filter(Boolean)
    .join(" · ");
}

/** 「困难原因：方案未定、跨仓库或协议变更」；没中（全否、没登记）返回 null。认不得的号照写号。 */
export function reasonText(i18n: T, hits: number[] | null | undefined): string | null {
  if (!hits?.length) return null;
  const names = hits.map((n) => (n >= 1 && n <= 4 ? i18n.t(`common.hit.${n as 1 | 2 | 3 | 4}`) : i18n.t("common.hit.other", { n })));
  return i18n.t("shared.models.hardReasons", { reasons: list(i18n, names) });
}

// ---------- 模型表 ----------

/** 「步骤开发」一节（一类）的名字。 */
export function sectionTitle(i18n: T, id: string): string {
  return typeName(i18n, id);
}

/** 模型表一行在节里的名字：难度，或「规划」「立项与澄清」…「兜底」。 */
export function rowLabel(i18n: T, key: string): string {
  if (isSessionRow(key)) return i18n.t(`shared.models.row.${key}`);
  return difficultyName(i18n, key.split("/")[1] ?? key);
}

/** 格键的全名：「后端 · 困难」「规划」「兜底」（步的格照 pgtool models.row_name）。 */
export function rowName(i18n: T, key: string): string {
  if (isSessionRow(key)) return i18n.t(`shared.models.row.${key}`);
  const [kind = "", level = ""] = key.split("/");
  return `${typeName(i18n, kind)} · ${difficultyName(i18n, level)}`;
}

/** 一格写成一句（valueText，名字依次照实时清单、pg 缓存）；没设的写「没设」。 */
export function valueLabel(i18n: T, value: RowValue | null | undefined, offered: Offered[], cached: Cached = {}): string {
  return valueText(value, offered, cached) ?? i18n.t("shared.models.notSet");
}

/** 单独成句时句首大写（英文「Disabled; …」）；接在「Local default: 」这类话后面的保持小写。中文不受影响。 */
export function sentence(text: string): string {
  return /^[a-z]/.test(text) ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/** 一家为什么派不了，小写起头、不带家名（主行、前文已经写了）：未启用、未就绪、不在 Paseo 中、无可用模型、异常（原因）。 */
export function providerIssueText(i18n: T, issue: ProviderIssue): string {
  if (issue.code === "provider-missing") return i18n.t("shared.models.issue.notInPaseo");
  const { error } = issue;
  if (error.code === "provider-disabled") return i18n.t("shared.models.issue.disabled");
  if (error.code === "provider-not-ready") return i18n.t("shared.models.issue.notReady");
  if (error.code === "provider-no-models") return i18n.t("shared.models.issue.noModels");
  // 别的都归「异常」：带 Paseo 给的原话，没有带状态
  const reason = error.detail || (error.params.status === undefined ? "" : String(error.params.status));
  return reason ? i18n.t("shared.models.issue.error", { reason }) : i18n.t("shared.models.issue.errorBare");
}

/** 一格跟 Paseo 的清单哪里对不上（problemOf），小写起头、不带模型名；null 是 pg 存的模型名单里没有它了。 */
export function valueIssueText(i18n: T, issue: ValueIssue | null): string {
  if (!issue) return i18n.t("shared.models.issue.listGone");
  switch (issue.code) {
    case "provider-missing":
    case "provider-down":
      return providerIssueText(i18n, issue);
    case "model-gone":
      return i18n.t("shared.models.issue.modelGone");
    case "no-efforts":
      return i18n.t("shared.models.issue.noEfforts");
    case "effort-gone":
      return i18n.t("shared.models.issue.effortGone");
    case "effort-unset":
      return i18n.t("shared.models.issue.effortUnset");
  }
}

/**
 * 一格有问题的原因加回退结果（rowView 的 problem），小写起头：「未启用，回退至 …」「disabled; falls back to …」。
 * 没设的只说回退结果（主行已写「没设」）。
 */
export function problemNote(i18n: T, problem: RowProblem, offered: Offered[], cached: Cached = {}): string {
  if (problem.code === "unset") return i18n.t("shared.models.then.none");
  const then =
    problem.then.code === "fallback-cell"
      ? i18n.t("shared.models.then.fallbackCell")
      : problem.then.code === "use-fallback"
        ? i18n.t("shared.models.then.useFallback", { value: valueLabel(i18n, problem.then.value, offered, cached) })
        : i18n.t("shared.models.then.none");
  return i18n.t("shared.models.wrong", { issue: valueIssueText(i18n, problem.issue), then });
}

/** 模型表行下那句：单独成句句首大写；跟着本机默认的格前面加「本机默认：」。 */
export function rowProblemText(i18n: T, problem: RowProblem, offered: Offered[], cached: Cached = {}): string {
  const note = problemNote(i18n, problem, offered, cached);
  return problem.fromDefault ? i18n.t("shared.models.fromDefault", { note }) : sentence(note);
}

/** 模型表那格模型对上、思考强度对不上（preset 的 note）。 */
export function presetNoteText(i18n: T, note: PresetNote): string {
  if (note.code === "effort-unset") return i18n.t("shared.models.preset.effortUnset");
  const key = note.code === "no-efforts" ? "shared.models.preset.noEfforts" : "shared.models.preset.effortGone";
  return i18n.t(key, { effort: note.effort, model: note.model });
}

/** 没人盯时会不会停下来等人点，单独成句（modeRisk）；不会停的是 null。 */
export function riskText(i18n: T, risk: ModeRisk | null): string | null {
  return risk ? i18n.t(`shared.models.risk.${risk}`) : null;
}

/** 派这一家之前的提醒（modeWarning）；不会停的是 null。 */
export function modeWarningText(
  i18n: T,
  warning: { label: string; mode: OfferedMode | null; risk: ModeRisk } | null,
): string | null {
  if (!warning) return null;
  const risk = riskText(i18n, warning.risk)!;
  const { mode } = warning;
  if (!mode) return i18n.t("shared.models.warningNoMode", { provider: warning.label, risk });
  const text = mode.description?.replace(/[\u3002.]\s*$/, "");
  const said = text ? i18n.t("common.punct.paren", { text }) : "";
  return i18n.t("shared.models.warningMode", { provider: warning.label, mode: mode.label, said, risk });
}

// ---------- 同步、测试健康 ----------

/** 同步三档的名字。 */
export function syncLabel(i18n: T, mode: SyncMode): string {
  return i18n.t(`shared.sync.mode.${mode}`);
}

/** 同步三档各一句。 */
export function syncHint(i18n: T, mode: SyncMode): string {
  return i18n.t(`shared.sync.hint.${mode}`);
}

/** 代码仓库公开不公开（pg 探到的 visibility）；认不得的当看不出。 */
export function visibilityText(i18n: T, visibility: string | null | undefined): string {
  const v = visibility === "public" || visibility === "private" ? visibility : "unknown";
  return i18n.t(`shared.sync.visibility.${v}`);
}

/** 项目页顶上那一条的状态。 */
export function bannerStatus(i18n: T, kind: NonNullable<SyncBanner>["kind"]): string {
  return i18n.t(`shared.sync.banner.${kind}`);
}

/** 测试健康三档的名字。 */
export function levelLabel(i18n: T, level: Level): string {
  return i18n.t(`shared.level.${level}`);
}

/**
 * 代码健康组名：内置默认组（arch、test）没改过名（空着，或是哪种语言的默认名，pg 按它自己的语言出）时按界面语言出，
 * 仓库自定义的组名原样。
 */
export function healthGroupTitle(i18n: T, group: { name: string; title: string }): string {
  const name = group.name === "arch" || group.name === "test" ? group.name : null;
  if (name && (!group.title || Object.values(projectdata).some((m) => m.health.group[name] === group.title))) {
    return i18n.t(`projectdata.health.group.${name}`);
  }
  return group.title || group.name;
}

// ---------- 项目数据的数和日期 ----------

/** 一位小数，到了 100 就不要小数（「305 万」而不是「305.0 万」）。 */
function trim(x: number): string {
  return Math.abs(x) >= 100 ? String(Math.round(x)) : x.toFixed(1);
}

/**
 * 换单位的门槛：过了 at 就除以 by、写成词典 shared.figures 的那个单位。中文过万写「30.5 万」、过亿写「1.2 亿」；
 * 英文过万写 30.5K、过百万 3.1M、过十亿 1.2B。不到一万照写。
 */
const SCALES: Record<I18n["lang"], { at: number; by: number; unit: "unit1" | "unit2" | "unit3" }[]> = {
  "zh-CN": [
    { at: 1e8, by: 1e8, unit: "unit2" },
    { at: 1e4, by: 1e4, unit: "unit1" },
  ],
  en: [
    { at: 1e9, by: 1e9, unit: "unit3" },
    { at: 1e6, by: 1e6, unit: "unit2" },
    { at: 1e4, by: 1e3, unit: "unit1" },
  ],
};

/** 行数：不到一万照写，过万换单位（SCALES）。 */
export function lines(i18n: Pick<I18n, "lang" | "t">, n: number): string {
  const abs = Math.abs(n);
  const scale = SCALES[i18n.lang].find((s) => abs >= s.at);
  return scale ? i18n.t(`shared.figures.${scale.unit}`, { n: trim(n / scale.by) }) : String(n);
}

/** 起止日期：跨了年两头都写年（中文「2021-12-04」，英文「Dec 4, 2021」），没跨年只写月日。 */
export function span(i18n: Pick<I18n, "lang">, first: string, last: string): [string, string] {
  if (first.slice(0, 4) === last.slice(0, 4)) return [day(i18n, first), day(i18n, last)];
  if (i18n.lang === "zh-CN") return [first, last];
  return [`${day(i18n, first)}, ${first.slice(0, 4)}`, `${day(i18n, last)}, ${last.slice(0, 4)}`];
}

/** 日历日期「2026-12-01」的前一天「2026-11-30」（按日历算，不受夏令时影响）。 */
function dayBefore(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

/**
 * 「复盘」按钮旁那一句：最近复盘那天（pg 给的生效时区日历日期）是今天、昨天写字，更早的写月日（跨年带年，照 span）；
 * 从没复盘过写「尚未复盘」。today 是生效时区的今天。只陈述日期，不催。
 */
export function reviewSentence(i18n: Pick<I18n, "lang" | "t">, date: string | null, today: string): string {
  if (!date) return i18n.t("projectdata.review.never");
  if (date === today) return i18n.t("projectdata.review.today");
  if (date === dayBefore(today)) return i18n.t("projectdata.review.yesterday");
  return i18n.t("projectdata.review.on", { date: span(i18n, date, today)[0] });
}

/**
 * 每天合并柱下的日期。short（窄栏）：跟前一天同月的只写几号（「11-25 26 27」「Nov 25 26 27」），头一天和换月那天写全。
 */
export function barDays(i18n: Pick<I18n, "lang">, dates: string[], short: boolean): string[] {
  return dates.map((date, i) =>
    short && i > 0 && dates[i - 1]!.slice(0, 7) === date.slice(0, 7) ? String(Number(date.slice(8, 10))) : day(i18n, date),
  );
}

/** 测试时长的秒数：不到 100 留一位小数（整数不带 .0），到了 100 取整；英文「25s」，中文「25 秒」。 */
export function seconds(i18n: Pick<I18n, "t">, n: number): string {
  return i18n.t("projectdata.tests.seconds", { n: bareSeconds(n) });
}

/** 秒数只写数、不带单位（测试时长图里角上的最高最低：标题里写了单位，角上的数短一点少压线）。 */
export function bareSeconds(n: number): string {
  return String(Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
}
