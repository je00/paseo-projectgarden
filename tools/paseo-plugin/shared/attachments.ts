// 附件（计划仓 assets/ 下的正式附件、本机草稿）：元数据和引用的 schema、路径规则、三条 RPC、正文切块和引用提取。
// 路径、类型和引用的口径跟 pgtool 的 attachments.py 一样，样例共用 spec/fixtures/attachments.json（tests/attachments.test.mts）。
// 这里只许放纯数据和纯函数。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";

/** pg 出口里的一个附件（pg groups --layers、pg step-data、pg attach show --json）。草稿的 path 写 draft:…。 */
export const attachmentSchema = z.object({
  path: z.string(),
  name: z.string(),
  owner_kind: z.enum(["req", "step"]),
  owner: z.string(),
  kind: z.enum(["image", "mockup", "file"]).catch("file"),
  mime: z.string(),
  size: z.number(),
  digest: z.string(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

/** 提问卡存下、进时间线的那份：来源看路径前缀（draft: 是草稿），不另存。 */
export const attachmentRefSchema = z.strictObject({
  path: z.string(),
  name: z.string(),
  kind: z.enum(["image", "mockup", "file"]),
  size: z.number(),
  digest: z.string(),
});
export type AttachmentRef = z.infer<typeof attachmentRefSchema>;

export const MIME: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".pdf": "application/pdf", ".html": "text/html", ".txt": "text/plain", ".md": "text/markdown",
  ".json": "application/json", ".csv": "text/csv", ".yaml": "application/yaml", ".yml": "application/yaml",
};
const SLUG = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SLUG_MAX = 40;
const FILENAME = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const DIRECTORIES: Readonly<Record<string, "req" | "step">> = { requirements: "req", steps: "step" };

export interface AttachmentPath {
  draft: boolean;
  ownerKind: "req" | "step";
  owner: string;
  name: string;
  ext: string;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

/** assets/<requirements|steps>/<短名>/<文件名> 或 draft:<requirements|steps>/<短名>/<文件名>；别的写法都是 null。 */
export function parseAttachmentPath(path: string): AttachmentPath | null {
  const draft = path.startsWith("draft:");
  const rest = draft ? path.slice("draft:".length) : path.startsWith("assets/") ? path.slice("assets/".length) : null;
  const parts = rest?.split("/") ?? [];
  if (parts.length !== 3) return null;
  const [directory, owner, name] = parts as [string, string, string];
  const ownerKind = DIRECTORIES[directory];
  const ext = extOf(name);
  if (!ownerKind || owner.length > SLUG_MAX || !SLUG.test(owner) || !FILENAME.test(name) || !(ext in MIME)) return null;
  return { draft, ownerKind, owner, name, ext };
}

export function isDraftPath(path: string): boolean {
  return path.startsWith("draft:");
}

/** 站内怎么预览：位图、SVG、交互小样、PDF、文本类。 */
export type PreviewKind = "bitmap" | "svg" | "mockup" | "pdf" | "text";

export function previewKind(path: string): PreviewKind {
  const ext = extOf(path.slice(path.lastIndexOf("/") + 1));
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) return "bitmap";
  if (ext === ".svg") return "svg";
  if (ext === ".html") return "mockup";
  if (ext === ".pdf") return "pdf";
  return "text";
}

/** 类型标签：扩展名大写（PNG、HTML、JSON）。 */
export function typeLabel(path: string): string {
  return extOf(path.slice(path.lastIndexOf("/") + 1)).slice(1).toUpperCase();
}

export function mimeOf(path: string): string {
  return MIME[extOf(path.slice(path.lastIndexOf("/") + 1))] ?? "application/octet-stream";
}

/** 字节数写成「812 B」「48 KB」「1.4 MB」（单位中英文一样）。 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- 看板上怎么摆、怎么预览（纯函数，client/attachment-*.tsx 用） ----------

/** 卡片、预览用到的那几样：看板数据里的完整元数据和提问卡里存的引用都够用。 */
export type AttachmentLike = Pick<Attachment, "path" | "name" | "kind" | "size" | "digest">;
/** 一组附件路径（比如已知取不到的那些）。 */
export type PathSet = ReadonlySet<string>;

/** 原生端位图超过这么大不自动取：先出文件卡，点了才取（base64 解码慢、内存高水位高）。 */
export const NATIVE_AUTO_MAX = 1024 * 1024;

/**
 * 在这一端点开怎么预览：图（灯箱）、沙盒帧、PDF 阅读器、等宽文字。网页端的帧是 client/web.ts 的沙盒帧；
 * 手机应用有 HtmlFrame（Paseo 0.20 起，frame 为真）时 SVG、小样也进帧，没有就和 PDF 一样降级成说明抽屉加「复制路径」。
 */
export type PreviewMode = "image" | "frame" | "pdf" | "text" | "fallback";
export function previewMode(path: string, web: boolean, frame = false): PreviewMode {
  const kind = previewKind(path);
  if (kind === "bitmap" || kind === "text") return kind === "bitmap" ? "image" : "text";
  if (!web) return frame && kind !== "pdf" ? "frame" : "fallback";
  return kind === "svg" ? "image" : kind === "mockup" ? "frame" : "pdf";
}

/** Markdown 附件：预览默认排版，可切源码。 */
export function isMarkdown(path: string): boolean {
  return extOf(path.slice(path.lastIndexOf("/") + 1)) === ".md";
}

/** 卡片上直接画出图来（不用点）：能当图显示的，原生端还要不超过 NATIVE_AUTO_MAX。 */
export function drawsInline(item: Pick<AttachmentLike, "path" | "size">, web: boolean): boolean {
  return previewMode(item.path, web) === "image" && (web || item.size <= NATIVE_AUTO_MAX);
}

/** 同页图集：灯箱里能前后切的，照清单先后、按路径去重。 */
export function galleryOf<T extends Pick<AttachmentLike, "path">>(list: readonly T[], web: boolean): T[] {
  const seen = new Set<string>();
  return list.filter((item) => previewMode(item.path, web) === "image" && !seen.has(item.path) && seen.add(item.path));
}

/** 需求页的汇总：图片和交互小样排成网格（看得出样子），别的排成文件行。 */
export function splitVisual<T extends Pick<AttachmentLike, "path">>(list: readonly T[]): { tiles: T[]; rows: T[] } {
  const visual = (item: T) => ["bitmap", "svg", "mockup"].includes(previewKind(item.path));
  return { tiles: list.filter(visual), rows: list.filter((item) => !visual(item)) };
}

export function sizeTotal(list: readonly Pick<AttachmentLike, "size">[]): number {
  return list.reduce((total, item) => total + item.size, 0);
}

// ---------- 提问卡（client/question-attachments.tsx） ----------

/**
 * 卡内直览的门槛：网页端（含桌面应用）5 MiB 以内的位图和 SVG 出图，手机应用只出 1 MiB 以内的位图；
 * 文本类不超过 64 KiB 出最多约 15 行；别的、超了的出紧凑条。
 */
export const CARD_WEB_IMAGE_MAX = 5 * 1024 * 1024;
export const CARD_NATIVE_IMAGE_MAX = 1024 * 1024;
export const CARD_TEXT_MAX = 64 * 1024;
export const CARD_TEXT_LINES = 15;
/** 手机应用一张提问卡最多直出这么多张位图、合计这么多字节（base64 解码慢，画着的丢不掉），其余退成紧凑条。 */
export const CARD_NATIVE_IMAGES = 4;
export const CARD_NATIVE_BYTES = 4 * 1024 * 1024;

/** 卡内怎么画一条附件：图、文字节选，或紧凑条（HTML、PDF 一律紧凑条，手机应用上 SVG 也是）。 */
export function cardPreview(item: Pick<AttachmentLike, "path" | "size">, web: boolean): "image" | "text" | "row" {
  const kind = previewKind(item.path);
  if (kind === "bitmap" || (kind === "svg" && web)) return item.size <= (web ? CARD_WEB_IMAGE_MAX : CARD_NATIVE_IMAGE_MAX) ? "image" : "row";
  if (kind === "text") return item.size <= CARD_TEXT_MAX ? "text" : "row";
  return "row";
}

/** 提问卡里点开进看图浮窗的（位图，网页端还有 SVG）；别的照旧开文件标签或插件预览。 */
export function opensLightbox(path: string, web: boolean): boolean {
  const kind = previewKind(path);
  return kind === "bitmap" || (kind === "svg" && web);
}

/** 看图浮窗一组里能前后切的：照本组先后、按路径去重，跳过取不到的；点开的那张总在里面。 */
export function lightboxGallery<T extends Pick<AttachmentLike, "path">>(
  group: readonly T[], current: T, web: boolean, gone?: PathSet,
): { list: T[]; index: number } {
  const seen = new Set<string>();
  const list = group.filter((item) =>
    (item.path === current.path || (opensLightbox(item.path, web) && !gone?.has(item.path))) && !seen.has(item.path) && !!seen.add(item.path));
  const index = list.findIndex((item) => item.path === current.path);
  return index < 0 ? { list: [current], index: 0 } : { list, index };
}

/** 看图浮窗的缩放和平移：x、y 是图中心离画面中心多远。 */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}
export const FIT: Zoom = { scale: 1, x: 0, y: 0 };
export const ZOOM_MAX = 4;

type Box = { width: number; height: number };

/** 1x 时图画多大：整张放进画面（小图也放大到贴边）。 */
export function fitSize(natural: Box, stage: Box): Box {
  const ratio = Math.min(stage.width / natural.width, stage.height / natural.height);
  return { width: Math.round(natural.width * ratio), height: Math.round(natural.height * ratio) };
}

/** 平移钳在图边不离开画面边以内；这个方向图比画面小就居中。 */
export function panZoom(zoom: Zoom, dx: number, dy: number, image: Box, stage: Box): Zoom {
  const clamp = (value: number, size: number, room: number) => {
    const limit = Math.max(0, (size * zoom.scale - room) / 2);
    return Math.min(limit, Math.max(-limit, value)) || 0;
  };
  return { scale: zoom.scale, x: clamp(zoom.x + dx, image.width, stage.width), y: clamp(zoom.y + dy, image.height, stage.height) };
}

/** 按倍数缩放（钳在 1x 到 ZOOM_MAX），指针下（at：离画面中心）那一点不动。 */
export function scaleZoom(zoom: Zoom, factor: number, at: { x: number; y: number }, image: Box, stage: Box): Zoom {
  const scale = Math.min(ZOOM_MAX, Math.max(1, zoom.scale * factor));
  const ratio = scale / zoom.scale;
  return panZoom({ scale, x: at.x - (at.x - zoom.x) * ratio, y: at.y - (at.y - zoom.y) * ratio }, 0, 0, image, stage);
}

/** 手指划这么远、且明显是横着的才算切图：左划下一张（1），右划上一张（-1），别的 0。 */
export const SWIPE_MIN = 48;
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** 卡内图的排版参数（client/attachment-cards.tsx ClearImage）：竖图占半行，SVG 先放大到这个框以内再算。 */
export const IMAGE_GAP = 10;
export const IMAGE_CARD_MIN = 220;
const HALF_MAX = 390;
const SVG_BOX = { width: 640, height: 360 };
const CLIP = { compact: 360, portrait: 420, wide: 460, slack: 40 };

/** 一张图在卡里画多大：图的宽高、卡框宽、截不截断（clip 是截到的高，不截是 null）、占半行还是整行。 */
export interface ImageFrame {
  width: number;
  height: number;
  card: number;
  clip: number | null;
  half: boolean;
}

/**
 * 卡内图的尺寸：宽高比不超过 2/3 算竖图（看比例、不看像素），宽屏竖图占半行（可用宽减间距的一半，图宽不超过 390；放不下两张的不并排），
 * 窄屏和别的图占整行；图宽不超过自然宽（不拉糊）和可用宽。卡框贴着图、最窄 IMAGE_CARD_MIN。
 * 高出截断高（窄屏 360、宽屏竖图 420、别的 460）不到 40 的不截。
 */
export function imageFrame(natural: { width: number; height: number }, available: number, compact: boolean, svg = false): ImageFrame {
  const grow = svg ? Math.max(1, Math.min(SVG_BOX.width / natural.width, SVG_BOX.height / natural.height)) : 1;
  const own = natural.width * grow;
  const portrait = natural.width / natural.height <= 2 / 3;
  // 放不下两张最窄的卡框就不并排
  const half = portrait && !compact && available >= 2 * IMAGE_CARD_MIN + IMAGE_GAP;
  const room = half ? Math.min((available - IMAGE_GAP) / 2, HALF_MAX) : available;
  const width = Math.max(1, Math.floor(Math.min(own, room)));
  const height = Math.round((width * natural.height) / natural.width);
  const limit = compact ? CLIP.compact : half ? CLIP.portrait : CLIP.wide;
  return { width, height, card: Math.min(available, Math.max(width, IMAGE_CARD_MIN)), clip: height - limit < CLIP.slack ? null : limit, half };
}

/** 一张提问卡里能直览的：按先后过门槛；手机应用上位图再按张数、合计字节封顶。 */
export function cardInline(list: readonly Pick<AttachmentLike, "path" | "size">[], web: boolean): PathSet {
  const shown = new Set<string>();
  let images = 0;
  let bytes = 0;
  for (const item of list) {
    const mode = cardPreview(item, web);
    if (mode === "row" || shown.has(item.path)) continue;
    if (mode === "image" && !web) {
      if (images >= CARD_NATIVE_IMAGES || bytes + item.size > CARD_NATIVE_BYTES) continue;
      images += 1;
      bytes += item.size;
    }
    shown.add(item.path);
  }
  return shown;
}

/**
 * 点提问卡附件开 Paseo 内置文件标签还是插件自己的预览：宿主有 workspaceLayout（0.19 起）、卡在会话里且取到了这个会话的工作区，
 * 才先导出只读副本再开标签（导出回 null、开不了时调用方再退回预览）；看板上答复（没有工作区）、旧宿主、归档会话都走预览。
 */
export function fileTabWorkspace(layout: boolean, workspaceId: string | null | undefined): string | null {
  return layout && workspaceId ? workspaceId : null;
}

/** 手机应用里用 HtmlFrame 看 SVG：套一层居中、贴合视口、底色跟主题的外壳（外壳不带脚本）。 */
export function svgShell(svg: string, background: string): string {
  return `<style>html,body{margin:0;height:100%;background:${background}}body{display:flex;align-items:center;justify-content:center}` +
    `svg{max-width:100%;max-height:100%}svg:not([width]){width:100%;height:100%}</style>${svg}`;
}

export const STATUS_PATHS_MAX = 32;
/** 文本类预览最多读这么多字节，多了截断、写明并给「下载」。 */
export const TEXT_LIMIT = 256 * 1024;

const project = z.string().min(1);
const path = z.string().min(1).max(200);

/** 查状态：一组路径各自在不在；草稿不在这台机器上回 unavailable-local-draft，不抛错。 */
export const attachmentStatusRpc = defineRpc({
  name: "attachments.status",
  input: z.object({ project, paths: z.array(path).min(1).max(STATUS_PATHS_MAX) }),
  output: z.object({
    items: z.array(z.object({
      path: z.string(),
      status: z.enum(["ok", "missing", "unavailable-local-draft"]),
      attachment: attachmentSchema.nullable(),
    })),
    error: problemSchema.nullable(),
  }),
});
export type AttachmentStatus = z.infer<typeof attachmentStatusRpc.output>["items"][number];

/**
 * 取字节分两步（网页端用）：先起任务调 pg 把字节读进服务端内存，回一张票；再凭票直接取。
 * 字节只能整个作为返回值过线、包不进任务的结果，而守护进程 30 秒掐断插件 RPC，所以调 pg 的那一半走任务，直接回的只读内存。
 */
export const attachmentFetchRpc = defineRpc({
  name: "attachments.fetch",
  input: z.object({ project, path }),
  output: z.object({ ticket: z.string(), size: z.number() }),
});
export const attachmentBytesRpc = defineRpc({
  name: "attachments.bytes",
  input: z.object({ ticket: z.string().min(1) }),
  output: z.instanceof(Uint8Array),
});

/**
 * 取文字：plain 文本类（超过 TEXT_LIMIT 截断）、frame 网页端的交互小样（开头注入了内容安全策略）、
 * raw 手机应用 HtmlFrame 用的交互小样或 SVG 原文（整份、不注入，HtmlFrame 自己加策略）、base64 原生端显示位图。
 */
export const attachmentTextRpc = defineRpc({
  name: "attachments.text",
  input: z.object({ project, path, as: z.enum(["plain", "frame", "raw", "base64"]) }),
  output: z.object({ text: z.string(), truncated: z.boolean() }),
});

/**
 * 导出只读副本，给 Paseo 内置文件标签（paseo/file）打开：回规范写法的绝对路径，路径末段是原文件名；
 * HTML 编码后太大（文件标签显示不了）不落盘、回 null。附件不在、路径不合规照 attachments.fetch 报错。
 */
export const attachmentMaterializeRpc = defineRpc({
  name: "attachments.materialize",
  input: z.object({ project, path }),
  output: z.object({ path: z.string().nullable() }),
});

// ---------- 正文里的引用（照 pgtool attachments.py 的 _paragraphs、links） ----------

const QUOTE = /^[ \t]*(?:>[ \t]*)*/;
const FENCE = /^(?:(?:[-+*]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/;
const INLINE = /\\[^\p{L}\p{N}_\s]|`+|!?\[|\]/gu;
const DEST = /\(\s*(?:<(assets\/[^\s<>()]+)>|(assets\/[^\s<>()]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/y;
const REMOVED = /\(\s*#attachment-removed\s+"(assets\/[^"\s]+)"\s*\)/y;

function lines(text: string): string[] {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
}

/** 空行隔开的块（段落、列表、引用块、表格），围栏代码块整块跳过：[起点, 原文]。 */
export function paragraphs(text: string): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  let start = 0;
  let pos = 0;
  let fence = "";
  let depth = 0;
  for (const line of lines(text)) {
    const prefix = QUOTE.exec(line)![0];
    const quotes = prefix.split(">").length - 1;
    const raw = line.slice(prefix.length).replace(/[\r\n]+$/, "");
    const mark = FENCE.exec(raw);
    if (fence && quotes < depth) fence = "";
    if (fence) {
      if (mark && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = "";
    } else if (mark && (mark[1]![0] !== "`" || !mark[2]!.includes("`"))) {
      if (start < pos) out.push([start, text.slice(start, pos)]);
      fence = mark[1]!;
      depth = quotes;
    } else if (!raw) {
      if (start < pos) out.push([start, text.slice(start, pos)]);
    } else {
      pos += line.length;
      continue;
    }
    pos += line.length;
    start = pos;
  }
  if (start < pos) out.push([start, text.slice(start, pos)]);
  return out;
}

/** 正文里一处引用：start 到 end 是整段写法（图片含开头的「!」），label 是方括号里的字。 */
export interface BodyLink {
  start: number;
  end: number;
  path: string;
  label: string;
  kind: "image" | "link" | "removed";
}

/** 行内的附件链接、图片和已清理占位（围栏、行内代码里的不算）。 */
export function bodyLinks(text: string): BodyLink[] {
  if (!text.includes("assets/")) return [];
  const found: BodyLink[] = [];
  for (const [offset, paragraph] of paragraphs(text)) {
    const labels: number[] = [];
    INLINE.lastIndex = 0;
    for (let mark = INLINE.exec(paragraph); mark; mark = INLINE.exec(paragraph)) {
      const token = mark[0];
      if (token.startsWith("`")) {
        const close = new RegExp(`(?<!\`)${token}(?!\`)`, "g");
        close.lastIndex = INLINE.lastIndex;
        if (close.exec(paragraph)) INLINE.lastIndex = close.lastIndex;
      } else if (token === "[" || token === "![") {
        labels.push(mark.index);
      } else if (token === "]" && labels.length) {
        const start = labels.pop()!;
        const image = paragraph[start] === "!";
        const label = paragraph.slice(start + (image ? 2 : 1), mark.index);
        DEST.lastIndex = REMOVED.lastIndex = INLINE.lastIndex;
        const dest = DEST.exec(paragraph);
        const removed = dest ? null : REMOVED.exec(paragraph);
        const hit = dest ?? removed;
        if (hit) {
          const path = dest ? (dest[1] ?? dest[2]!) : removed![1]!;
          const end = hit.index + hit[0].length;
          found.push({ start: offset + start, end: offset + end, path, label, kind: removed ? "removed" : image ? "image" : "link" });
          INLINE.lastIndex = end;
        }
      }
    }
  }
  return found;
}

/** 正文切成几段：每段交给 Markdown 的字，后面跟着这段里各处引用的卡片（按出现先后）。 */
/** 块后跟的一张卡。 */
export type BodyCard = Pick<BodyLink, "path" | "label" | "kind">;
export interface BodyPart {
  markdown: string;
  cards: BodyCard[];
}

/** 像文件名或路径的字：Paseo 的 Markdown 会把正文里这样的字连成链接，在看板上点了打不开；行内代码里的不连。 */
const FILE_LIKE = /[\\/]|\.[A-Za-z0-9]{1,8}$/;

/** 引用在字里怎么留：链接留加粗的字，图片整个拿掉（图卡里有替代文字），已清理占位留原字；像文件名的写成行内代码。 */
function rewrite(link: BodyLink): string {
  const label = link.label.trim();
  if (link.kind === "image" || !label) return "";
  if (FILE_LIKE.test(label) && !label.includes("`")) return `\`${label}\``;
  return link.kind === "link" ? `**${label}**` : label;
}

/**
 * 切段混排：有引用的块照旧交给 Markdown（引用先改写），块后面出卡片；没有引用的相邻块合成一段。
 * 一块后面紧跟着缩进开头的块（列表项的续段）算同一块，卡片排在它们后面，不把列表拆断。
 */
export function splitBody(text: string): BodyPart[] {
  const links = bodyLinks(text);
  if (!links.length) return [{ markdown: text, cards: [] }];
  const blocks: Array<{ start: number; end: number }> = [];
  for (const [start, body] of paragraphs(text)) {
    const last = blocks[blocks.length - 1];
    if (last && /^[ \t]/.test(body)) last.end = start + body.length;
    else blocks.push({ start, end: start + body.length });
  }
  const parts: BodyPart[] = [];
  let at = 0;
  for (const block of blocks) {
    const inside = links.filter((link) => link.start >= block.start && link.start < block.end);
    if (!inside.length) continue;
    let markdown = text.slice(at, block.start);
    let cursor = block.start;
    for (const link of inside) {
      markdown += text.slice(cursor, link.start) + rewrite(link);
      cursor = link.end;
    }
    markdown += text.slice(cursor, block.end);
    parts.push({ markdown: markdown.trim() ? markdown : "", cards: inside.map(({ path, label, kind }) => ({ path, label, kind })) });
    at = block.end;
  }
  const rest = text.slice(at);
  if (rest.trim()) parts.push({ markdown: rest, cards: [] });
  return parts;
}

/** 卡片标题用的字：去掉行内代码的反引号和加粗记号。 */
export function plainLabel(label: string): string {
  return label.replace(/`+/g, "").replace(/\*\*/g, "").trim();
}
