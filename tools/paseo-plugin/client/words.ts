// 界面上的字：照 GLOSSARY.md 和 pg words，不自己起名。词在词典 common（client/i18n/common.ts），这里是按代号取词的小函数。
import type { DispatchKind, PlanMode, Requirement, StepRow } from "../shared/board";
import { en } from "./i18n/dict";
import { list } from "./i18n/format";
import type { I18n, Key } from "./i18n";
import type { LiveState } from "./live";

/** 代号在词典这一组里有没有词（认不得的代号照写代号）。 */
function known(group: Readonly<Record<string, unknown>>, code: string): boolean {
  return Object.hasOwn(group, code);
}

/** 步五格和候选的名字（StepRow.state；进行中那格在格子上叫「已开工」，「进行中」只说此刻有会话在做）；认不得的照写代号。 */
export function stepState(i18n: Pick<I18n, "t">, state: string): string {
  return known(en.common.state, state) ? i18n.t(`common.state.${state}` as Key, {} as never) : state;
}

/** 已开工、没有会话在做时，行上写的记号（StepRow.mark；「开发中」「待处理」界面上不用）；没有、认不得的给 null。 */
export function stepMark(i18n: Pick<I18n, "t">, mark: string | null | undefined): string | null {
  return mark && known(en.common.mark, mark) ? i18n.t(`common.mark.${mark}` as Key, {} as never) : null;
}

/** Paseo 会话此刻判成的（client/live.ts liveState）。 */
export function liveWord(i18n: Pick<I18n, "t">, state: LiveState): string {
  return i18n.t(`common.live.${state}`);
}

/** 需求栏里的规划会话在跑时，写它在澄清还是细化。 */
export function planLiveWord(i18n: Pick<I18n, "t">, state: LiveState, requirementState: Requirement["state"]): string {
  if (state !== "run") return liveWord(i18n, state);
  return busyActionLabel(i18n, requirementState === "to-clarify" ? "clarify" : "detail");
}

/** 时间轴想法行、需求行底下会话子行的四种会话：立项、澄清、细化，讨论收件箱的一件事。 */
export type SessionLineKind = "promote" | "clarify" | "detail" | "discuss";

/**
 * 会话子行写什么：「状态词：完整会话名」（没标题写会话编号）。在跑写「立项中」「澄清中」「细化中」并转圈，
 * 空闲写「会话空闲」（跟开发段一个词），等你回话、本轮结束、出错照 liveWord；只有在跑时 spin。
 */
export function sessionSubLine(
  i18n: Pick<I18n, "t">,
  kind: SessionLineKind,
  state: LiveState,
  agent: { id: string; title: string | null },
): { spin: boolean; state: LiveState; text: string } {
  const word =
    state === "run" ? busyActionLabel(i18n, kind) : state === "idle" ? i18n.t("common.mark.session-idle") : liveWord(i18n, state);
  return { spin: state === "run", state, text: `${word}${i18n.t("common.punct.colon")}${agent.title || agent.id}` };
}

/** 会话此刻怎样（session.status：busy、wait、idle、none）；认不得的照写。 */
export function sessionStatus(i18n: Pick<I18n, "t">, status: string): string {
  return known(en.common.session, status) ? i18n.t(`common.session.${status}` as Key, {} as never) : status;
}

/**
 * 起会话用的模型写成一句：「Opus 5.5 · max」「Opus · Extra High」（模型名照模型名单，档照 Paseo 给的显示名，
 * 没给的写编号；跟模型表 valueText 一个写法，紧凑处不写「思考强度」四字）。
 */
export function modelText(pick: { model: string; effort?: string | null }, name?: string, effortLabel?: string): string {
  return [name ?? pick.model, pick.effort ? (effortLabel ?? pick.effort) : null].filter(Boolean).join(" · ");
}

/** 困难原因的维度名：「方案未定、跨仓库或协议变更」（详情页那行字段名已写「困难原因」，这里不再带前缀）；没中返回 null。 */
export function hitNames(i18n: Pick<I18n, "t">, hits: number[] | null | undefined): string | null {
  if (!hits?.length) return null;
  return list(
    i18n,
    hits.map((n) => (known(en.common.hit, String(n)) ? i18n.t(`common.hit.${n}` as Key, {} as never) : i18n.t("common.hit.other", { n }))),
  );
}

/**
 * 同一件事已有会话在做时按钮上写的字：带上是哪件事（「澄清中」「重派中」），项目栏「待你处理」的行不再写状态字，按钮自己写明在干什么。
 * 项目级规划的通用文案是「规划中」。不知道是哪件事（kind 没给）写「进行中」。
 */
export function busyActionLabel(i18n: Pick<I18n, "t">, kind: DispatchKind | null | undefined): string {
  return kind && known(en.common.busy, kind) ? i18n.t(`common.busy.${kind}` as Key, {} as never) : i18n.t("common.busy.other");
}

/** 项目栏头「规划」在做时按场景写「规划中」「自动整理中」「自动推进中」；认不出场景的写「规划中」。 */
export function planBusyLabel(i18n: Pick<I18n, "t">, mode: PlanMode | null): string {
  return mode ? i18n.t(`common.planBusy.${mode}`) : busyActionLabel(i18n, "plan");
}

/** 零碎修补、候选、待跟进、待消化、待部署清单在「需求」层的身份：一个项目各一个，不跟需求短名撞（短名不带冒号）。 */
export const FIXES = ":fixes";
export const CANDIDATE_STEPS = ":candidates";
export const NONURGENT = ":nonurgent";
export const RESOLVED = ":resolved";
export const DEPLOY = ":deploy";

/** 做完的判定跟格数一起在 stage-plan.ts。 */
export { isDone } from "./stage-plan";

/** Markdown 原文去掉记号，给只露几行的地方用。 */
export function plain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\s*[-*]\s+/gm, "· ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim();
}

const FENCE = /^\s*(`{3,}|~{3,})/;

/** 代码围栏（「```」「~~~」，含缩进、长围栏）外的每一段交给 fn 改，围栏和围栏里的行原样。 */
function mapProse(markdown: string, fn: (text: string) => string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (prose.length) out.push(fn(prose.join("\n")));
    prose = [];
  };
  for (const line of markdown.split("\n")) {
    if (fence) {
      out.push(line);
      const close = line.match(FENCE);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && !line.slice(close[0].length).trim()) {
        fence = null;
      }
      continue;
    }
    const open = line.match(FENCE);
    // 「`」围栏的信息串里不许再有「`」，有的话这行不是围栏
    if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
      flush();
      out.push(line);
      fence = open[1];
      continue;
    }
    prose.push(line);
  }
  flush();
  return out.join("\n");
}

/**
 * 正文里单个的「~」前面加反斜杠：Paseo 的 Markdown 把一对单「~」当删除线，
 * 「~/.config/…」「30~60」这样两处出现在一段里，中间整段就被画上删除线、「~」也没了。
 * 连着的「~~」、已转义的「\~」、代码块和行内代码里的原样不动。
 */
export function escapeSingleTilde(markdown: string): string {
  return mapProse(markdown, escapeProse);
}

const ATX = /^( {0,3})(#{1,6})(?=[ \t]|$)/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const BLOCK = /^ {0,3}(?:[-*+][ \t]|\d{1,9}[.)][ \t]|>|<)|^ {0,3}(?:[-*+]|\d{1,9}[.)])$/;

/**
 * 正文里的标题压到跟正文一样大：Paseo 的 Markdown 画 h1–h4 比正文大（1.6×–1.1×），
 * 压过外面的折叠标题和卡头。代码围栏外一至三级标题（ATX 和 Setext）改成「#####」（h5，正文字号粗体），
 * 四级及更深改成「######」（h6，正文字号粗体灰字）；标题里的行内记号照留，独立的分割线「---」不动。
 */
export function demoteHeadings(markdown: string): string {
  return mapProse(markdown, demoteProse);
}

function demoteProse(text: string): string {
  const out: string[] = [];
  // para：上面连着的是普通段落（plain，Setext 下划线能把它变成标题）、列表引用缩进代码这些（other），还是空行（none）
  let para: "none" | "plain" | "other" = "none";
  let start = 0;
  for (const line of text.split("\n")) {
    const atx = line.match(ATX);
    if (!line.trim()) {
      para = "none";
    } else if (atx) {
      out.push(`${atx[1]}${atx[2].length <= 3 ? "#####" : "######"}${line.slice(atx[0].length)}`);
      para = "none";
      continue;
    } else if (para === "plain" && SETEXT.test(line)) {
      const words = out.splice(start).map((l) => l.trim());
      out.push(`##### ${words.join(" ")}`);
      para = "none";
      continue;
    } else if (BREAK.test(line)) {
      para = "none";
    } else if (BLOCK.test(line) || (para === "none" && /^(?: {4}|\t)/.test(line))) {
      para = "other";
    } else if (para === "none") {
      para = "plain";
      start = out.length;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** 围栏外的一段里，行内代码以外的每一截交给 fn 改；反斜杠转义的两个字（含「\`」）留在截里，行内代码原样。 */
function mapOutsideCode(text: string, fn: (plain: string) => string): string {
  let result = "";
  let plain = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      plain += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (text[i + run] === "`") run++;
      const ticks = "`".repeat(run);
      let close = -1;
      for (let j = text.indexOf(ticks, i + run); j !== -1; j = text.indexOf(ticks, j + 1)) {
        if (text[j - 1] !== "`" && text[j + run] !== "`") {
          close = j;
          break;
        }
        while (text[j + 1] === "`") j++;
      }
      // 配得上的是行内代码，整段照抄；配不上的这串「`」只是字
      if (close === -1) {
        plain += ticks;
        i += run;
      } else {
        result += fn(plain) + text.slice(i, close + run);
        plain = "";
        i = close + run;
      }
      continue;
    }
    plain += ch;
    i++;
  }
  return result + fn(plain);
}

/** 围栏外的一段：跳过反斜杠转义和行内代码，落单的「~」转义。 */
function escapeProse(text: string): string {
  return mapOutsideCode(text, (plain) => plain.replace(/\\[\s\S]?|~+/g, (m) => (m === "~" ? "\\~" : m)));
}

// 下面照抄 Paseo 0.19.1 网页端自动连路径的正则（web 包里 linkRecognition.text 那条）：
// 路径字是「a-zA-Z0-9」加整段「\u0080-\uFFFF」，全角标点和中文都算，只有半角空格和半角标点断得开；
// 网址那条倒是排除了全角标点（WIDE_PUNCT 就是它那份）。Paseo 改了正则，这里跟着改。
const FILE_EXTENSIONS = new Set(
  ("astro bash c cc cjs cpp cs css csv cts cxx env fish go gql gradle graphql h hpp htm html ini java js json jsonc jsx kt kts less " +
    "lock lua md mdx mjs mts php proto py rb rs sass scss sh sql svelte swift toml ts tsx txt vue xml yaml yml zsh").split(" "),
);
const WIDE_PUNCT = String.raw`\u2018\u2019\u201C\u201D\u2026\u3000-\u3003\u3008-\u3011\u3014-\u301F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65`;
const PASEO_LINK = (() => {
  const u = String.raw`[a-zA-Z0-9\u0080-\uFFFF_@.%+-]`;
  const p = String.raw`${u}*[a-zA-Z0-9\u0080-\uFFFF_@%+-]`;
  const line = String.raw`(?::\d+(?::\d+)?(?:-\d+(?::\d+)?)?)?`;
  const ext = [...FILE_EXTENSIONS].map((e) => e.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)).join("|");
  const root = String.raw`(?:[A-Za-z]:[\\/]|\.{0,2}\/|~\/)`;
  const letter = String.raw`(?=${u}*(?:[\\/]${u}*)*[a-zA-Z])`;
  const multi = String.raw`${p}(?:[\\/]${p})+`;
  const file = String.raw`${p}\.(?:${ext})`;
  const path = String.raw`(?:${root}${letter}${multi}|${letter}(?:${p}(?:[\\/]${p})*[\\/]${file}|${p}(?:[\\/]${p}){2,}|${multi}(?=:)))`;
  const c = String.raw`[^\s<>()"'\x60${WIDE_PUNCT}]`;
  const paren = String.raw`\(${c}*\)`;
  const url = String.raw`https?://(?:${c}|${paren})*(?:[^\s<>()"'\x60.,;:!?${WIDE_PUNCT}]|${paren})`;
  return new RegExp(
    String.raw`(?:${url}|(?<![a-zA-Z0-9\u0080-\uFFFF_@.%\x2b~:/\\-])(?:${path}|${file})${line}(?![a-zA-Z0-9\u0080-\uFFFF_@%+:/\\-]|\.${u}))`,
    "g",
  );
})();
const WIDE_RUN = new RegExp(`([${WIDE_PUNCT}]+)`);
const FILE_TAIL = /\.([A-Za-z0-9]+)(?::[\d:-]*)?$/;

/** 一截像路径：带「/」「\」，或以 Paseo 认的扩展名（可带行号）收尾。 */
function pathLike(piece: string | undefined): boolean {
  if (!piece) return false;
  const tail = piece.match(FILE_TAIL);
  return /[\\/]/.test(piece) || (!!tail && FILE_EXTENSIONS.has(tail[1].toLowerCase()));
}

/** Paseo 会连成一个链接、里面又夹着全角标点的一串：按全角标点切开，像路径的那截跟全角标点之间插半角空格。 */
function splitAtWidePunct(link: string): string {
  const parts = link.split(WIDE_RUN);
  return parts
    .map((part, i) => (i % 2 === 0 ? part : `${pathLike(parts[i - 1]) ? " " : ""}${part}${pathLike(parts[i + 1]) ? " " : ""}`))
    .join("");
}

/**
 * 路径和紧跟的全角标点之间插半角空格：Paseo 自动连路径时把全角标点和后面的中文也算进路径，
 * 「~/.cache/x/，中间会故意把」整段连成一个链接，点了打开不存在的路径；Markdown 里没有不改字面的隔断写法。
 * 只改 Paseo 会连成链接、里面夹着全角标点的地方，它本来不连的（「看「~/a」」）不动；围栏和行内代码里原样。
 */
export function spacePathPunct(markdown: string): string {
  return mapProse(markdown, (text) =>
    mapOutsideCode(text, (plain) => {
      // 切开后剩下的几截可能又凑成一个夹全角标点的链接，改到不再变为止
      for (let next = plain; ; plain = next) {
        next = plain.replace(PASEO_LINK, (m) => (WIDE_RUN.test(m) ? splitAtWidePunct(m) : m));
        if (next === plain) return plain;
      }
    }),
  );
}

/** 交给 Paseo Markdown 之前的三样：标题压到正文字号、路径和全角标点隔开、落单的「~」转义。 */
export function boardMarkdown(markdown: string): string {
  return escapeSingleTilde(spacePathPunct(demoteHeadings(markdown)));
}

/** 一节原文有几行（空行不算），折起来时写在右边。 */
export function lineCount(markdown: string): number {
  return markdown.split("\n").filter((line) => line.trim()).length;
}

// ---------- 行内 Markdown（提问卡外层的说明和理由） ----------

/** 一截字：普通、粗体、斜体、行内代码；链接另带真实地址。 */
export type InlineKind = "text" | "bold" | "italic" | "code";
export type InlinePiece =
  | { readonly kind: InlineKind; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string };
/** 一行几截。 */
export type InlineLine = readonly InlinePiece[];

const RULE = /^ {0,3}(?:([-*_])(?:[ \t]*\1){2,}|=+)[ \t]*$/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]+|$)/;
const QUOTE = /^ {0,3}>[ \t]?/;
const BULLET = /^([ \t]*)[-*+][ \t]+/;
const LINK = /^!?\[([^\]]*)\]\((<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:[ \t]+"[^"]*")?\)/;
const AUTOLINK = /^<((?:https?|mailto):[^>\s]+)>/i;
// 能点开的只有这几种协议，别的（javascript:、file:、仓库里的相对路径）只留字
const OPENABLE = /^(?:https?:\/\/|mailto:)./i;
// 裸网址到空白、尖括号、引号、反引号为止；中文里网址后常紧贴着字，全角标点和汉字也算断开（带中文的地址写成链接）
const BARE = /^https?:\/\/[^\s<>"'`\\\u2013-\u2026\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+/i;
const CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** 裸网址尾巴上的句读和强调记号、落单的右括号不算地址的一部分。 */
function trimUrl(url: string): string {
  for (;;) {
    const last = url[url.length - 1]!;
    const open = CLOSERS[last];
    if (!/[.,;:!?*_~]/.test(last) && !(open && url.split(last).length > url.split(open).length)) return url;
    url = url.slice(0, -1);
  }
}

/** 接一个链接；协议不放行的只留字。 */
function pushLink(out: InlinePiece[], href: string, label: readonly InlinePiece[]): void {
  if (OPENABLE.test(href)) out.push({ kind: "link", text: label.map((piece) => piece.text).join("") || href, href });
  else for (const piece of label) appendPiece(out, piece);
}

/** 链接整个接上，别的照同类并。 */
function appendPiece(out: InlinePiece[], piece: InlinePiece): void {
  if (piece.kind === "link") out.push(piece);
  else pushPiece(out, piece.kind, piece.text);
}
const ESCAPABLE = /[\\`*_{}[\]()#+\-.!~|<>]/;

/** 接一截：跟前一截同类的并起来，空的不要。 */
function pushPiece(out: InlinePiece[], kind: InlineKind, text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.kind === kind) out[out.length - 1] = { kind, text: last.text + text };
  else out.push({ kind, text });
}

/** 行内代码：从 i 起的一串「`」配得上同样长的一串就返回 [内容, 下一个位置]，配不上是 null。 */
function codeSpan(text: string, i: number): [string, number] | null {
  let run = 1;
  while (text[i + run] === "`") run++;
  const ticks = "`".repeat(run);
  for (let j = text.indexOf(ticks, i + run); j !== -1; j = text.indexOf(ticks, j + 1)) {
    if (text[j - 1] !== "`" && text[j + run] !== "`") {
      const inner = text.slice(i + run, j);
      return [/^ .*[^ ].* $/.test(inner) ? inner.slice(1, -1) : inner, j + run];
    }
    while (text[j + 1] === "`") j++;
  }
  return null;
}

/** 从 from 起找收尾的 mark：跳过反斜杠转义的；单个「*」不认挨着别的「*」的。找不到是 -1。 */
function closer(text: string, from: number, mark: string): number {
  for (let j = text.indexOf(mark, from); j !== -1; j = text.indexOf(mark, j + 1)) {
    if (text[j - 1] === "\\") continue;
    if (mark === "*" && (text[j - 1] === "*" || text[j + 1] === "*")) {
      while (text[j + 1] === "*") j++;
      continue;
    }
    return j;
  }
  return -1;
}

/** 一行里的行内记号：「**粗体**」「*斜体*」「`代码`」「[字](链接)」、尖括号和裸网址、反斜杠转义的照字面；配不上的记号照字面。 */
function inlinePieces(text: string): InlinePiece[] {
  const out: InlinePiece[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const rest = text.slice(i);
    if (ch === "\\" && ESCAPABLE.test(text[i + 1] ?? "")) {
      pushPiece(out, "text", text[i + 1]!);
      i += 2;
      continue;
    }
    if (ch === "`") {
      const span = codeSpan(text, i);
      if (span) {
        pushPiece(out, "code", span[0]);
        i = span[1];
      } else {
        let run = 1;
        while (text[i + run] === "`") run++;
        pushPiece(out, "text", text.slice(i, i + run));
        i += run;
      }
      continue;
    }
    if (ch === "*") {
      // 「***」配下一个「***」（粗斜体按粗体画），「**」配下一个「**」，单个「*」配下一个落单的「*」；
      // 里面头尾紧挨着字才算（「2 * 3」照字面），配不上的整串照字面
      const triple = rest.startsWith("***") && closer(text, i + 3, "***") !== -1;
      const strong = triple || rest.startsWith("**");
      const mark = triple ? "***" : strong ? "**" : "*";
      const close = closer(text, i + mark.length, mark);
      const inner = close === -1 ? "" : text.slice(i + mark.length, close);
      if (inner.trim() && !/^\s/.test(inner) && !/\s$/.test(inner)) {
        for (const piece of inlinePieces(inner)) appendPiece(out, piece.kind === "text" ? { kind: strong ? "bold" : "italic", text: piece.text } : piece);
        i = close + mark.length;
        continue;
      }
      pushPiece(out, "text", mark);
      i += mark.length;
      continue;
    }
    if (ch === "[" || (ch === "!" && text[i + 1] === "[")) {
      const link = rest.match(LINK);
      if (link) {
        const label = inlinePieces(link[1]!);
        if (ch === "!") for (const piece of label) appendPiece(out, piece);
        else pushLink(out, link[2]!.replace(/^<|>$/g, ""), label);
        i += link[0].length;
        continue;
      }
    }
    if (ch === "<") {
      const auto = rest.match(AUTOLINK);
      if (auto) {
        pushLink(out, auto[1]!, [{ kind: "text", text: auto[1]! }]);
        i += auto[0].length;
        continue;
      }
    }
    if ((ch === "h" || ch === "H") && !/[A-Za-z0-9]/.test(text[i - 1] ?? "")) {
      const bare = rest.match(BARE);
      const url = bare ? trimUrl(bare[0]) : "";
      if (/\/\/./.test(url)) {
        pushLink(out, url, [{ kind: "text", text: url }]);
        i += url.length;
        continue;
      }
    }
    pushPiece(out, "text", ch);
    i += 1;
  }
  return out;
}

/**
 * Markdown 原文拆成几行、每行几截（client/question-form.tsx 用嵌套的 Text 画，字号字色由外面定，不露原始记号）：
 * 空行、分割线、Setext 标题的下划线不占行；「#」标题、「>」引用去掉前缀；行首「- 」「* 」「+ 」换成「· 」；
 * 代码围栏去掉、里面的行整行是代码；行内照 inlinePieces。
 */
export function inlineMarkdown(markdown: string): InlineLine[] {
  const lines: InlineLine[] = [];
  let fence: string | null = null;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const mark = raw.match(FENCE);
    if (fence) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !raw.slice(mark[0].length).trim()) fence = null;
      else if (raw.trim()) lines.push([{ kind: "code", text: raw.replace(/\s+$/, "") }]);
      continue;
    }
    if (mark && !(mark[1]![0] === "`" && raw.slice(mark[0].length).includes("`"))) {
      fence = mark[1]!;
      continue;
    }
    if (!raw.trim() || RULE.test(raw)) continue;
    let line = raw.replace(QUOTE, "");
    if (HEADING.test(line)) line = line.replace(HEADING, "").replace(/[ \t]+#+[ \t]*$/, "");
    const bullet = line.match(BULLET);
    const pieces = bullet ? [{ kind: "text" as const, text: `${bullet[1]}· ` }, ...inlinePieces(line.slice(bullet[0].length))] : inlinePieces(line.replace(/\s+$/, ""));
    const merged: InlinePiece[] = [];
    for (const piece of pieces) appendPiece(merged, piece);
    if (merged.length) lines.push(merged);
  }
  return lines;
}

/** 列表里的一项：圆点或原来的序号（「1.」「2)」）、第几层缩进（0 起）、几行字（接续行各占一行）。 */
export interface DetailItem {
  readonly marker: string;
  readonly depth: number;
  readonly lines: readonly InlineLine[];
}
/** 单题详情弹窗里说明、选项理由的一块（client/question-form.tsx DetailText 画）。 */
export type DetailBlock =
  | { readonly kind: "paragraph" | "heading"; readonly lines: readonly InlineLine[] }
  | { readonly kind: "list"; readonly items: readonly DetailItem[] }
  | { readonly kind: "quote"; readonly blocks: readonly DetailBlock[] }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "rule" };

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;

/** 行首空白有多宽：制表符算 4。 */
const indentOf = (line: string) => line.match(/^[ \t]*/)![0].replace(/\t/g, "    ").length;

/**
 * 第 at 行开的是不是代码围栏：是就给里面的字（去掉围栏的缩进，里面的空行、缩进照留，头尾空行不要）和收尾那一行的下标
 * （没收尾的到末尾）；信息串带「`」的反引号行不算。
 */
function fencedAt(lines: readonly string[], at: number): { text: string; end: number } | null {
  const raw = lines[at]!;
  const fence = raw.match(FENCE);
  if (!fence || (fence[1]![0] === "`" && raw.slice(fence[0].length).includes("`"))) return null;
  const cut = new RegExp(`^ {0,${indentOf(raw)}}`);
  const body: string[] = [];
  let end = at + 1;
  for (; end < lines.length; end++) {
    const close = lines[end]!.match(FENCE);
    if (close && close[1]![0] === fence[1]![0] && close[1]!.length >= fence[1]!.length && !lines[end]!.slice(close[0].length).trim()) break;
    body.push(lines[end]!.replace(cut, "").trimEnd());
  }
  return { text: body.join("\n").replace(/^\n+|\n+$/g, ""), end };
}

/** 卡面上的说明切成的一段：正文（照 inlineMarkdown 画、折叠）或一块代码（独立的命令框）。 */
export interface CardSegment {
  readonly kind: "text" | "code";
  readonly text: string;
}

/** 整卡背景、每题说明、选项理由：按代码围栏切开，引用里的围栏也切；画不出字的正文段、空代码块不出。 */
export function cardSegments(markdown: string): CardSegment[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: CardSegment[] = [];
  let prose: string[] = [];
  const flush = () => {
    const text = prose.join("\n").replace(/^\n+|\n+$/g, "");
    if (inlineMarkdown(text).length) out.push({ kind: "text", text });
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    if (QUOTE.test(lines[i]!)) {
      const from = i;
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) i++;
      const quoted = lines.slice(from, i + 1);
      const inner = cardSegments(quoted.map((line) => line.replace(QUOTE, "")).join("\n"));
      if (inner.some((segment) => segment.kind === "code")) {
        flush();
        out.push(...inner);
      } else prose.push(...quoted);
      continue;
    }
    const code = fencedAt(lines, i);
    if (!code) {
      prose.push(lines[i]!);
      continue;
    }
    flush();
    if (code.text) out.push({ kind: "code", text: code.text });
    i = code.end;
  }
  flush();
  return out;
}

/** 一行字拆成几截：去掉头尾空白和行尾表示换行的反斜杠。 */
function inlineLine(text: string): InlineLine {
  return inlinePieces(text.trim().replace(/(?<!\\)\\$/, "").trimEnd());
}

/**
 * Markdown 原文拆成几块（单题详情弹窗用，全露、不露原始记号）：空行分段、段内换行照留；「#」和下划线（Setext）标题；
 * 「-」「*」「+」和数字列表（按缩进分层，数字照原样）；「>」引用（里面再拆块）；代码围栏（去掉围栏和围栏的缩进，
 * 里面的空行、缩进照留）；分割线。行内照 inlinePieces。列表项后紧跟的、空行后缩进的行接在那一项里。
 */
export function detailBlocks(markdown: string): DetailBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: DetailBlock[] = [];
  let para: string[] = [];
  let list: { items: { marker: string; depth: number; lines: InlineLine[] }[]; stack: number[]; blank: boolean } | null = null;
  const flush = () => {
    const kept = para.map(inlineLine).filter((line) => line.length);
    if (kept.length) blocks.push({ kind: "paragraph", lines: kept });
    if (list) blocks.push({ kind: "list", items: list.items });
    para = [];
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const code = fencedAt(lines, i);
    if (code) {
      flush();
      if (code.text) blocks.push({ kind: "code", text: code.text });
      i = code.end;
      continue;
    }
    if (!raw.trim()) {
      if (list) list.blank = true;
      else flush();
      continue;
    }
    if (para.length && SETEXT.test(raw)) {
      const kept = para.map(inlineLine).filter((line) => line.length);
      para = [];
      if (kept.length) blocks.push({ kind: "heading", lines: kept });
      continue;
    }
    if (QUOTE.test(raw)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) quoted.push(lines[i]!.replace(QUOTE, ""));
      i--;
      blocks.push({ kind: "quote", blocks: detailBlocks(quoted.join("\n")) });
      continue;
    }
    if (BREAK.test(raw)) {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    if (HEADING.test(raw)) {
      flush();
      const line = inlineLine(raw.replace(HEADING, "").replace(/(?:^|[ \t]+)#+[ \t]*$/, ""));
      if (line.length) blocks.push({ kind: "heading", lines: [line] });
      continue;
    }
    const item = raw.match(ITEM);
    if (item) {
      if (para.length) flush();
      list ??= { items: [], stack: [], blank: false };
      const indent = indentOf(raw);
      while (list.stack.length && indent < list.stack[list.stack.length - 1]!) list.stack.pop();
      if (!list.stack.length || indent > list.stack[list.stack.length - 1]!) list.stack.push(indent);
      const rest = inlineLine(raw.slice(item[0].length));
      list.items.push({ marker: /\d/.test(item[2]!) ? item[2]! : "·", depth: list.stack.length - 1, lines: rest.length ? [rest] : [] });
      list.blank = false;
      continue;
    }
    // 列表项后紧跟的行、空行后缩进的行：接在那一项里
    if (list && (!list.blank || indentOf(raw) >= 2)) {
      list.items[list.items.length - 1]!.lines.push(inlineLine(raw));
      list.blank = false;
      continue;
    }
    if (list) flush();
    para.push(raw);
  }
  flush();
  return blocks;
}

/** 卡片上的说明最多露几行，多了折起来、下面一行「查看详情」。 */
export const DETAIL_LINES = 3;

/** 说明超过 max 行（默认 3）：拆出来就超过，或全文量出来的高超过（长行折行；半行以内的出入不算，还没量出来的不算）。 */
export function detailLong(lines: number, full: number | null, lineHeight: number, max = DETAIL_LINES): boolean {
  return lines > max || (full !== null && full > (max + 0.5) * lineHeight);
}
