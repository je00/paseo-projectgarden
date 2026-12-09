// 项目小图标：SDK 不给图标字节，照 Paseo 的规则自己读，读到的算一遍图标指纹跟 Paseo 给的 projectIconRevision 比，对上才用。
// 规则照步「分栏近况、图标条与三段进度条」探路结论 1（自定义图标的存放路径、自动发现的文件名和目录先后、32KB、只收正方形、ICO 取 PNG 帧）；
// 对不上（Paseo 改了规则）记一行日志、画首字色块。结果按「Paseo 项目 + 指纹」缓存。
// 读盘的逻辑只收注入的依赖，测试直接调（tests/icons.test.mts）。
import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { findSvgIconProblem } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { IconEntry, iconBytesRpc, iconListRpc } from "../shared/icons";
import { getBoard } from "./board";
import { baseKey } from "./discover";
import { portfolio } from "./projects";

/** 文件名按先后，带「*」的是通配。SVG、PNG 在前，ICO 垫底。 */
export const ICON_NAMES = [
  "favicon.svg",
  "favicon.png",
  "favicon-*.svg",
  "favicon-*.png",
  "favico.svg",
  "favico.png",
  "icon.svg",
  "icon.png",
  "app-icon.svg",
  "app-icon.png",
  "apple-touch-icon.png",
  "apple-touch-icon-*.png",
  "icon-*.png",
  "android-chrome-*.png",
  "safari-pinned-tab.svg",
  "mstile-*.png",
  "logo.svg",
  "logo.png",
  "favicon.ico",
  "favico.ico",
];
/** 先找的目录，各往下 2 层。 */
export const ASSET_DIRS = ["public", "static", "priv/static", "assets", "images", "img"];
/** 多包仓库：每个包先找上面那几个目录，再找包根。 */
export const PACKAGE_DIRS = ["packages", "apps"];
export const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".output",
  "coverage",
  ".cache",
  "vendor",
  "src",
  "lib",
  "test",
  "tests",
  "__tests__",
]);
export const MAX_ICON_BYTES = 32 * 1024;
const ASSET_DEPTH = 2;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 看文件头认类型；SVG 没有固定的头，认不出给 null，再看扩展名。 */
export function sniff(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG)) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 6 && buf.toString("ascii", 0, 3) === "GIF") return "image/gif";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.length >= 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1 && buf.readUInt16LE(4) > 0) return "image/x-icon";
  return null;
}

const BY_EXT: Record<string, string> = {
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

function mimeOfName(name: string): string {
  return BY_EXT[extname(name).toLowerCase()] ?? "application/octet-stream";
}

/** 宽高；SVG、ICO 不量，当正方形；认不出给 null。 */
export function dimensions(buf: Buffer, mime: string): { width: number; height: number } | null {
  if (mime === "image/svg+xml" || mime === "image/x-icon") return { width: 1, height: 1 };
  if (mime === "image/png") {
    if (buf.length < 24 || !buf.subarray(0, 4).equals(PNG.subarray(0, 4))) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (mime === "image/gif") return buf.length < 10 ? null : { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (mime === "image/jpeg") {
    let at = 2;
    while (at < buf.length - 8) {
      if (buf[at] !== 0xff) {
        at += 1;
        continue;
      }
      const marker = buf[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) return { width: buf.readUInt16BE(at + 7), height: buf.readUInt16BE(at + 5) };
      at += 2 + buf.readUInt16BE(at + 2);
    }
    return null;
  }
  if (mime === "image/webp") {
    if (buf.length < 30) return null;
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  return null;
}

/** ICO 里最大的一帧 PNG；没有 PNG 帧给 null。 */
export function icoPngFrame(buf: Buffer): Buffer | null {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const count = buf.readUInt16LE(4);
  let best: Buffer | null = null;
  let bestWidth = -1;
  for (let i = 0; i < count; i += 1) {
    const entry = 6 + i * 16;
    if (entry + 16 > buf.length) break;
    const width = buf[entry] === 0 ? 256 : buf[entry]!;
    const size = buf.readUInt32LE(entry + 8);
    const offset = buf.readUInt32LE(entry + 12);
    if (offset + size > buf.length) continue;
    const frame = buf.subarray(offset, offset + size);
    if (frame.length >= 8 && frame.subarray(0, 8).equals(PNG) && width > bestWidth) {
      best = frame;
      bestWidth = width;
    }
  }
  return best;
}

/** Paseo 的图标指纹：sha256(类型 + "\0" + base64) 的十六进制。 */
export function fingerprint(mime: string, base64: string): string {
  return createHash("sha256").update(`${mime}\0${base64}`).digest("hex");
}

/** 自定义图标存在哪：<PASEO_HOME>/projects/icons/<sha256(项目 id)>.bin。 */
export function customIconPath(home: string, projectId: string): string {
  return join(home, "projects", "icons", `${createHash("sha256").update(projectId).digest("hex")}.bin`);
}

/** PASEO_HOME：跟 server/projects.ts storeDir() 同一条规则。 */
function paseoHome(): string {
  return process.env.PASEO_HOME || join(homedir(), ".paseo");
}

/** 指纹拆成哪一类和摘要；两种 none（没有图、登记了自定义但文件没了）和认不出的给 null。 */
export function parseRevision(revision: string | null | undefined): { kind: "custom" | "automatic"; hash: string } | null {
  const match = revision?.match(/^(custom|automatic):([0-9a-f]+)$/);
  return match ? { kind: match[1] as "custom" | "automatic", hash: match[2]! } : null;
}

// ---------- 自动发现 ----------

async function isDir(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isDirectory(), () => false);
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isFile(), () => false);
}

async function list(dir: string): Promise<string[] | null> {
  return readdir(dir).catch(() => null);
}

function matches(name: string, pattern: string): boolean {
  if (!pattern.includes("*")) return name === pattern;
  return new RegExp(`^${pattern.replace(/\./g, "\\.").replace(/\*/g, ".*")}$`).test(name);
}

/** 一个目录里按文件名先后找；同一个名字规则下照目录给的先后。 */
async function inDir(dir: string): Promise<string | null> {
  const names = await list(dir);
  if (!names) return null;
  for (const pattern of ICON_NAMES) {
    for (const name of names) {
      if (matches(name, pattern) && (await isFile(join(dir, name)))) return join(dir, name);
    }
  }
  return null;
}

/** 目录本身找不到再往下找子目录（跳过 SKIP_DIRS），最多 depth 层。 */
async function downward(dir: string, depth: number): Promise<string | null> {
  const found = await inDir(dir);
  if (found || depth <= 0) return found;
  for (const name of (await list(dir)) ?? []) {
    if (SKIP_DIRS.has(name)) continue;
    const sub = join(dir, name);
    if (!(await isDir(sub))) continue;
    const hit = await downward(sub, depth - 1);
    if (hit) return hit;
  }
  return null;
}

async function inAssetDirs(base: string): Promise<string | null> {
  for (const dir of ASSET_DIRS) {
    const path = join(base, dir);
    if (!(await isDir(path))) continue;
    const hit = await downward(path, ASSET_DEPTH);
    if (hit) return hit;
  }
  return null;
}

/** 找图标文件：先资源目录，再 packages/*、apps/*（每个包先资源目录再包根），最后项目根。 */
export async function findIconFile(root: string): Promise<string | null> {
  const asset = await inAssetDirs(root);
  if (asset) return asset;
  for (const group of PACKAGE_DIRS) {
    const base = join(root, group);
    for (const name of (await list(base)) ?? []) {
      const pkg = join(base, name);
      if (!(await isDir(pkg))) continue;
      const hit = (await inAssetDirs(pkg)) ?? (await inDir(pkg));
      if (hit) return hit;
    }
  }
  return inDir(root);
}

export interface IconData {
  mime: string;
  base64: string;
}

/** 照 Paseo 的规则读自动发现的图标：先找到的那个不合格（超 32KB、不是正方形）就算没有，不往下找。 */
export async function readAutoIcon(root: string): Promise<IconData | null> {
  const path = await findIconFile(root);
  if (!path) return null;
  try {
    if ((await stat(path)).size > MAX_ICON_BYTES) return null;
    let buf: Buffer = await readFile(path);
    let mime = sniff(buf) ?? mimeOfName(path);
    if (mime === "image/x-icon") {
      const frame = icoPngFrame(buf);
      if (frame) {
        buf = frame;
        mime = "image/png";
      }
    }
    const size = dimensions(buf, mime);
    if (!size || size.width !== size.height) return null;
    return { mime, base64: buf.toString("base64") };
  } catch {
    return null;
  }
}

/** 读自定义图标：文件头认类型，认不出给 null。 */
export async function readCustomIcon(home: string, projectId: string): Promise<IconData | null> {
  try {
    const buf = await readFile(customIconPath(home, projectId));
    const mime = sniff(buf);
    return mime ? { mime, base64: buf.toString("base64") } : null;
  } catch {
    return null;
  }
}

// ---------- 对上 Paseo 的项目 ----------

/** paseo.projects.list() 的一项，只取用得上的。 */
export interface PaseoIconProject {
  projectId: string;
  projectKey?: string;
  projectDisplayName: string;
  projectCustomName?: string | null;
  projectRootPath: string;
  projectIconRevision?: string | null;
}

/** 看板上的一个已接入的项目：id、名字、项目键，和用来对路径的项目根、各仓库。 */
export interface GovernedIcon {
  id: string;
  name: string;
  key: string | null;
  keys: string[];
  paths: string[];
}

/** 已接入的项目对哪个 Paseo 项目：项目键一样的先，再比去掉 #subdir: 的键、子仓库的键，最后比真实路径。 */
export async function matchPaseo(
  governed: GovernedIcon,
  projects: PaseoIconProject[],
  resolve: (path: string) => Promise<string>,
): Promise<PaseoIconProject | null> {
  const exact = governed.key ? projects.find((p) => p.projectKey === governed.key) : undefined;
  if (exact) return exact;
  const keys = new Set(governed.keys);
  const byKey = projects.find((p) => {
    const key = baseKey(p.projectKey);
    return key !== null && keys.has(key);
  });
  if (byKey) return byKey;
  const paths = new Set(await Promise.all(governed.paths.map(resolve)));
  for (const project of projects) {
    if (paths.has(await resolve(project.projectRootPath))) return project;
  }
  return null;
}

export interface IconDeps {
  /** Paseo 的项目列表。 */
  list(): Promise<PaseoIconProject[]>;
  /** 看板上的已接入的项目。 */
  governed(): Promise<GovernedIcon[]>;
  realpath(path: string): Promise<string>;
  /** PASEO_HOME。 */
  home(): string;
  log(line: string): void;
}

interface Loaded extends IconData {
  svg: string | null;
  svgOk: boolean;
}

const MAX_CACHE = 200;
/** 「Paseo 项目 id + 指纹」→ 读到并对上指纹的图（null 是没对上）。 */
const cache = new Map<string, Loaded | null>();
const warned = new Set<string>();

/** 测试用：清掉缓存。 */
export function clearIconCache(): void {
  cache.clear();
  warned.clear();
}

async function load(deps: IconDeps, project: PaseoIconProject): Promise<Loaded | null> {
  const revision = project.projectIconRevision ?? null;
  const parsed = parseRevision(revision);
  if (!parsed) return null;
  const id = `${project.projectId}\0${revision}`;
  if (cache.has(id)) return cache.get(id)!;
  const data =
    parsed.kind === "custom"
      ? await readCustomIcon(deps.home(), project.projectId)
      : await readAutoIcon(project.projectRootPath);
  let loaded: Loaded | null = null;
  if (data && fingerprint(data.mime, data.base64) === parsed.hash) {
    const svg = data.mime === "image/svg+xml" ? Buffer.from(data.base64, "base64").toString("utf8") : null;
    loaded = { ...data, svg, svgOk: svg !== null && findSvgIconProblem(svg) === null };
  } else if (!warned.has(id)) {
    warned.add(id);
    deps.log(
      `[icons] icon for ${project.projectDisplayName} ${data ? "has a different fingerprint" : "could not be read"} (Paseo gave ${revision}); drawing the initial instead`,
    );
  }
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(id, loaded);
  return loaded;
}

/** 每个已接入的项目的图标清单：指纹、画法、取色用的键、首字的名字。 */
export async function listIcons(deps: IconDeps): Promise<IconEntry[]> {
  const [projects, governed] = await Promise.all([deps.list(), deps.governed()]);
  const keyCount = new Map<string, number>();
  for (const p of projects) if (p.projectKey) keyCount.set(p.projectKey, (keyCount.get(p.projectKey) ?? 0) + 1);
  return Promise.all(
    governed.map(async (g): Promise<IconEntry> => {
      const paseo = await matchPaseo(g, projects, deps.realpath);
      if (!paseo) {
        return { project: g.id, revision: null, mime: null, svgOk: false, colorKey: g.key ?? g.id, projectId: null, name: g.name };
      }
      const loaded = await load(deps, paseo);
      const unique = !!paseo.projectKey && keyCount.get(paseo.projectKey) === 1;
      return {
        project: g.id,
        revision: paseo.projectIconRevision ?? null,
        mime: loaded?.mime ?? null,
        svgOk: loaded?.svgOk ?? false,
        colorKey: unique ? paseo.projectKey! : null,
        projectId: paseo.projectId,
        name: paseo.projectCustomName || paseo.projectDisplayName,
      };
    }),
  );
}

/** 一个已接入的项目、一个指纹的图；指纹已经变了或没有图给 null。 */
export async function iconBytes(deps: IconDeps, project: string, revision: string): Promise<Loaded | null> {
  const governed = (await deps.governed()).find((g) => g.id === project);
  if (!governed) return null;
  const paseo = await matchPaseo(governed, await deps.list(), deps.realpath);
  if (!paseo || paseo.projectIconRevision !== revision) return null;
  return load(deps, paseo);
}

// ---------- RPC ----------

/** 看板上的已接入的项目，带托管索引里的子仓库键和各仓库的路径。 */
async function governedNow(): Promise<GovernedIcon[]> {
  const board = (await getBoard()).data;
  if (!board) return [];
  const owned = await portfolio();
  return board.projects.map((p) => {
    const own = p.key ? owned.find((o) => o.key === p.key) : undefined;
    return {
      id: p.id,
      name: p.name,
      key: p.key ?? null,
      keys: own?.keys ?? (p.key ? [p.key] : []),
      paths: own ? [own.root, ...own.repos.map((r) => r.path)] : p.root ? [p.root] : [],
    };
  });
}

function realDeps(paseo: PluginHandlerContext["paseo"]): IconDeps {
  return {
    list: async () => (await paseo.projects.list()).projects as PaseoIconProject[],
    governed: governedNow,
    realpath: (path) => realpath(path).catch(() => path),
    home: paseoHome,
    log: (line) => console.warn(line),
  };
}

export async function handleIconList(
  _input: RpcInput<typeof iconListRpc>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof iconListRpc>> {
  try {
    return { icons: await listIcons(realDeps(paseo)) };
  } catch (caught) {
    console.warn(`[icons] could not list project icons: ${caught instanceof Error ? caught.message : String(caught)}`);
    return { icons: [] };
  }
}

export async function handleIconBytes(
  { project, revision }: RpcInput<typeof iconBytesRpc>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof iconBytesRpc>> {
  const loaded = await iconBytes(realDeps(paseo), project, revision).catch(() => null);
  return loaded ? { mime: loaded.mime, base64: loaded.base64, svg: loaded.svg } : null;
}
