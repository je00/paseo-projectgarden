// 附件的 RPC（shared/attachments.ts）：查状态、取字节、取文字、导出只读副本，都调 pg attach show。路径先在这里过一遍再交给 pg（pg 自己还会校验）；
// 预览内容服务端不缓存，客户端按 digest 存（client/attachments-store.ts）。交互小样取文字时开头注入内容安全策略，配合 client/web.ts 的沙盒帧。
// 只读副本落在 ~/.cache 下（server/attachment-cache.ts），给 Paseo 内置文件标签打开。
// 守护进程 30 秒掐断插件 RPC：调 pg 的都走任务（rpcJobs）；字节包不进任务的结果，任务把它读进内存回一张票，凭票直接取（只读内存）。
import { randomUUID } from "node:crypto";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  type attachmentBytesRpc, type attachmentFetchRpc, type attachmentMaterializeRpc, attachmentSchema, type attachmentStatusRpc, type attachmentTextRpc,
  isDraftPath, parseAttachmentPath, previewKind, TEXT_LIMIT,
} from "../shared/attachments";
import { problem } from "../shared/problem";
import { type AttachmentCache, attachmentCache, cacheKey, cacheName, tooLargeForTab } from "./attachment-cache";
import { configOf, notLocal } from "./board";
import { type PgResult, ProblemError, resultProblem, runPgBytes, runPgResult } from "./pg";

/** 原样照抄探路定案：脚本能跑、源是 null、取不了网，只认 data: 和 blob: 的图片、字体、媒体。 */
export const FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'";
export const FRAME_HEAD = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`;

const PG_MS = 20_000;
/** pgtool 的单文件上限；超过的不收（pg 本来就存不进来）。 */
const BYTES_MAX = 5 * 1024 * 1024;
/** 票：一分钟内取，取一次就删；没取的合计超过 64 MiB 丢最早的。 */
const TICKET_MS = 60_000;
const TICKETS_MAX = 64 * 1024 * 1024;

type BytesResult = Omit<PgResult, "stdout"> & { stdout: Buffer };

export interface AttachmentDeps {
  /** 项目的托管配置；本机项目列表里没有是 null。 */
  config(project: string): Promise<string | null>;
  run(args: string[]): Promise<PgResult>;
  bytes(args: string[]): Promise<BytesResult>;
}

export const attachmentDeps: AttachmentDeps = {
  config: configOf,
  run: (args) => runPgResult(args, PG_MS),
  bytes: (args) => runPgBytes(args, PG_MS, BYTES_MAX),
};

/** 只收 assets/… 和 draft:… 两种写法；含 ..、反斜杠、NUL、开头斜杠的直接拒。 */
export function safePath(path: string): boolean {
  if (path.includes("..") || path.includes("\\") || path.includes("\0") || path.startsWith("/")) return false;
  return parseAttachmentPath(path) !== null;
}

/** 文本类：UTF-8 解码，超过 TEXT_LIMIT 退到字的边界截断。 */
export function plainText(bytes: Buffer): { text: string; truncated: boolean } {
  if (bytes.length <= TEXT_LIMIT) return { text: bytes.toString("utf8"), truncated: false };
  let end = TEXT_LIMIT;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

export function attachmentHandlers(deps: AttachmentDeps, now = Date.now, cache: AttachmentCache = attachmentCache()) {
  const tickets = new Map<string, { bytes: Uint8Array<ArrayBuffer>; expiresAt: number }>();
  function keep(bytes: Uint8Array<ArrayBuffer>): string {
    let total = bytes.length;
    for (const [id, held] of [...tickets].reverse()) {
      if (held.expiresAt <= now() || total + held.bytes.length > TICKETS_MAX) tickets.delete(id);
      else total += held.bytes.length;
    }
    const ticket = randomUUID();
    tickets.set(ticket, { bytes, expiresAt: now() + TICKET_MS });
    return ticket;
  }

  async function read(project: string, path: string): Promise<Buffer> {
    if (!safePath(path)) throw new ProblemError(problem("attachment-bad-path", { paths: path }));
    const config = await deps.config(project);
    if (!config) throw new ProblemError(notLocal(project));
    const result = await deps.bytes(["attach", "show", path, "--out", "-", "--config", config]);
    if (result.code !== 0 || result.timedOut) throw new ProblemError(resultProblem({ ...result, stdout: "" }));
    return result.stdout;
  }

  const handlers = {
    async status({ project, paths }: RpcInput<typeof attachmentStatusRpc>): Promise<RpcOutput<typeof attachmentStatusRpc>> {
      const bad = paths.filter((path) => !safePath(path));
      if (bad.length) return { items: [], error: problem("attachment-bad-path", { paths: bad.join(", ") }) };
      const config = await deps.config(project);
      if (!config) return { items: [], error: notLocal(project) };
      const unique = [...new Set(paths)];
      const result = await deps.run(["attach", "show", ...unique, "--json", "--config", config]);
      if (result.code !== 0) return { items: [], error: resultProblem(result) };
      let rows: unknown;
      try {
        rows = JSON.parse(result.stdout);
      } catch (caught) {
        return { items: [], error: problem("pg-bad-output", { command: "pg attach show --json" }, String(caught)) };
      }
      const found = new Map(
        (Array.isArray(rows) ? rows : []).flatMap((row: { path?: unknown; found?: unknown }) => {
          const parsed = row?.found === true ? attachmentSchema.safeParse(row) : null;
          return parsed?.success ? [[parsed.data.path, parsed.data] as const] : [];
        }),
      );
      return {
        items: unique.map((path) => {
          const attachment = found.get(path);
          if (attachment) return { path, status: "ok" as const, attachment };
          return { path, status: isDraftPath(path) ? ("unavailable-local-draft" as const) : ("missing" as const), attachment: null };
        }),
        error: null,
      };
    },
    async fetch({ project, path }: RpcInput<typeof attachmentFetchRpc>): Promise<RpcOutput<typeof attachmentFetchRpc>> {
      // 拷一份：Buffer 可能是共享池里的一段，线上只认独占 ArrayBuffer 的整个 Uint8Array
      const bytes = new Uint8Array(await read(project, path));
      return { ticket: keep(bytes), size: bytes.length };
    },
    bytes({ ticket }: RpcInput<typeof attachmentBytesRpc>): RpcOutput<typeof attachmentBytesRpc> {
      const held = tickets.get(ticket);
      tickets.delete(ticket);
      if (!held || held.expiresAt <= now()) throw new Error("Attachment ticket expired; fetch it again.");
      return held.bytes;
    },
    async text({ project, path, as }: RpcInput<typeof attachmentTextRpc>): Promise<RpcOutput<typeof attachmentTextRpc>> {
      const kind = previewKind(path);
      if ((as === "frame" && kind !== "mockup") || (as === "raw" && kind !== "mockup" && kind !== "svg")) {
        throw new ProblemError(problem("attachment-bad-path", { paths: path }));
      }
      const bytes = await read(project, path);
      if (as === "base64") return { text: bytes.toString("base64"), truncated: false };
      if (as === "frame") return { text: FRAME_HEAD + bytes.toString("utf8"), truncated: false };
      if (as === "raw") return { text: bytes.toString("utf8"), truncated: false };
      return plainText(bytes);
    },
    /** 只读副本：先查状态拿摘要和大小，现成的直接回；没有再取字节写一份。HTML 太大回 null。 */
    async materialize({ project, path }: RpcInput<typeof attachmentMaterializeRpc>): Promise<RpcOutput<typeof attachmentMaterializeRpc>> {
      const name = cacheName(path);
      if (!safePath(path) || !name) throw new ProblemError(problem("attachment-bad-path", { paths: path }));
      const { items, error } = await handlers.status({ project, paths: [path] });
      if (error) throw new ProblemError(problem(error.code, error.params, error.detail));
      const found = items[0]?.attachment;
      if (!found) throw new ProblemError(problem("pg-failed", {}, `${path}: ${items[0]?.status ?? "missing"}`));
      const key = cacheKey(found.digest, name);
      let file = await cache.lookup(key, name, found.size);
      if (!file) {
        const bytes = await read(project, path);
        file = tooLargeForTab(name, bytes) ? null : await cache.store(key, name, bytes);
      }
      void cache.sweep().catch((caught: unknown) => console.error(`[attachments] cache sweep failed (${caught instanceof Error ? caught.name : "error"})`));
      return { path: file };
    },
  };
  return handlers;
}
