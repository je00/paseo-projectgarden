// 提问卡附件的只读副本（attachments.materialize 用）：Paseo 内置文件标签只能开 ~/.paseo 之外的文件，
// 计划仓的原件也不能交给它（标签的源码页能改能存）。所以导出一份到 <根>/<键>/<文件名>：一个附件一个目录，
// 目录 0555、文件 0444（宿主保存是同目录写临时文件再改名，只把文件设只读挡不住）。同一附件内容没变路径就不变，标签能复用。
// 淘汰只在导出时顺手做，保守：挂着的标签在缓存被清后要点宿主的「重试」才恢复。
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const CACHE_ROOT = join(homedir(), ".cache", "projectgarden", "attachment-preview");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 两次淘汰至少隔这么久。 */
export const SWEEP_EVERY_MS = 10 * MINUTE;
/** 这么久没用过的删。 */
export const UNUSED_MS = 30 * DAY;
/** 总量超了从最久没用的删起，但这么久之内用过的不删。 */
export const TOTAL_MAX = 512 * 1024 * 1024;
export const RECENT_MS = DAY;
/** 写到一半丢下的临时目录。 */
export const TMP_STALE_MS = HOUR;
/** 内置文件标签把整份 HTML 百分号编码成 data: 地址，超过 2 MiB 显示不了；1024 留给宿主注入的策略头。 */
export const TAB_HTML_MAX = 2 * 1024 * 1024;

/** 目录名：digest 加文件名的 sha256 前 20 位（同内容不同文件名要分开放）。 */
export function cacheKey(digest: string, name: string): string {
  return createHash("sha256").update(`${digest}\n${name}`).digest("hex").slice(0, 20);
}

/** 落盘用的文件名：附件路径的末段；空的、.、..、带 /、\ 或 NUL 的是 null。 */
export function cacheName(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (!name || name === "." || name === ".." || /[\\/\0]/.test(name)) return null;
  return name;
}

/** HTML 交互小样编码后超过文件标签能显示的大小：不落盘，客户端走插件自己的预览。 */
export function tooLargeForTab(name: string, bytes: Buffer): boolean {
  return /\.html?$/i.test(name) && encodeURIComponent(bytes.toString("utf8")).length + 1024 > TAB_HTML_MAX;
}

export function attachmentCache({ root = CACHE_ROOT, now = Date.now, max = TOTAL_MAX, platform = process.platform }:
  { root?: string; now?: () => number; max?: number; platform?: NodeJS.Platform } = {}) {
  const windows = platform === "win32";
  async function drop(dir: string): Promise<void> {
    await chmod(dir, 0o755).catch(() => undefined);
    if (windows) {
      // Cache entries are flat. Do not follow a link out of the cache when clearing the read-only bit.
      const files = await readdir(dir, { withFileTypes: true }).catch(() => []);
      await Promise.all(files.filter((file) => file.isFile()).map((file) =>
        chmod(join(dir, file.name), 0o644).catch(() => undefined),
      ));
    }
    await rm(dir, { recursive: true, force: true, maxRetries: windows ? 3 : 0 });
  }


  let real: Promise<string> | null = null;
  let swept = -Infinity;
  /** 启动后第一次用时建好并取一次真实路径，之后都回这一种写法（文件标签只按路径字符串去重）。 */
  function base(): Promise<string> {
    real ??= mkdir(root, { recursive: true }).then(() => realpath(root)).catch((caught: unknown) => {
      real = null;
      throw caught;
    });
    return real;
  }

  /** 已有的副本：在、大小对就回路径并记作刚用过；大小不对删掉。 */
  async function lookup(key: string, name: string, size: number): Promise<string | null> {
    const dir = join(await base(), key);
    const file = join(dir, name);
    const found = await stat(file).catch(() => null);
    if (!found) return null;
    if (found.isFile() && found.size === size) {
      const at = new Date(now());
      await utimes(dir, at, at);
      return file;
    }
    await drop(dir);
    return null;
  }

  /** 写一份：先写进临时目录，设好权限再整个改名过去；两处同时写、改名撞上现成的就用现成的。 */
  async function store(key: string, name: string, bytes: Uint8Array): Promise<string> {
    const top = await base();
    const dir = join(top, key);
    if (dirname(join(dir, name)) !== dir) throw new Error("Attachment file name escapes its cache directory");
    const tmp = join(top, `.tmp-${randomUUID()}`);
    await mkdir(tmp);
    try {
      await writeFile(join(tmp, name), bytes);
      if (!windows) await chmod(join(tmp, name), 0o444);
      await rename(tmp, dir);
    } catch (caught) {
      await drop(tmp);
      const there = await stat(join(dir, name)).catch(() => null);
      if (!there) throw caught;
      return join(dir, name);
    }
    if (windows) await chmod(join(dir, name), 0o444);
    else await chmod(dir, 0o555);
    return join(dir, name);
  }

  /** 淘汰：10 分钟内最多一次。删 30 天没用的、丢下超过 1 小时的临时目录；总量还超就从最久没用的删，24 小时内用过的留着。 */
  async function sweep(): Promise<void> {
    if (now() - swept < SWEEP_EVERY_MS) return;
    swept = now();
    const top = await base();
    const kept: Array<{ dir: string; used: number; size: number }> = [];
    for (const entry of await readdir(top, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(top, entry.name);
      const info = await stat(dir).catch(() => null);
      if (!info) continue;
      const age = now() - info.mtimeMs;
      if (entry.name.startsWith(".tmp-")) {
        if (age > TMP_STALE_MS) await drop(dir);
        continue;
      }
      if (age > UNUSED_MS) {
        await drop(dir);
        continue;
      }
      const files = await readdir(dir, { withFileTypes: true }).catch(() => []);
      const sizes = await Promise.all(files.map((file) => stat(join(dir, file.name)).then((s) => s.size, () => 0)));
      kept.push({ dir, used: info.mtimeMs, size: sizes.reduce((a, b) => a + b, 0) });
    }
    let total = kept.reduce((sum, item) => sum + item.size, 0);
    for (const item of kept.sort((a, b) => a.used - b.used)) {
      if (total <= max) break;
      if (now() - item.used < RECENT_MS) continue;
      await drop(item.dir);
      total -= item.size;
    }
  }

  return { base, lookup, store, sweep };
}
export type AttachmentCache = ReturnType<typeof attachmentCache>;
