// 附件预览的取数和缓存，按 digest 存（服务端不缓存）：网页端存 blob: 地址，原生端存 data URI，文字另存一份；合计超过上限丢最早、
// 此刻没有卡片在用的，网页端丢的时候收回 blob: 地址。卡片画出来才取（折着的节不画，也就不取）。查状态走 React Query。
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  type AttachmentLike, type AttachmentStatus, attachmentBytesRpc, attachmentFetchRpc, attachmentStatusRpc, attachmentTextRpc, mimeOf,
  STATUS_PATHS_MAX,
} from "../shared/attachments";
import { useRpcJob } from "./rpc";
import { blobUrl, revokeUrl } from "./web";

export const WEB_CACHE_MAX = 64 * 1024 * 1024;
export const NATIVE_CACHE_MAX = 16 * 1024 * 1024;

/** 同时最多取这么多样（每样服务端起一个 pg 子进程）。 */
export const LOAD_LIMIT = 4;

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type Slot = void;

/**
 * 取回来的一样：url 是 blob: 地址或 data URI（图、PDF、下载），plain 是文本，frame 是注入过策略的小样 HTML，
 * raw 是小样、SVG 的原文（手机原生端交给 HtmlFrame）。
 */
export type PreviewAs = "url" | "plain" | "frame" | "raw";
export interface Loaded {
  value: string;
  /** 算上限用：字节数或字数。 */
  size: number;
  truncated: boolean;
}

/** 按键（取法加 digest）存的缓存：同一键同时只取一次；有人拿着（hold）的不丢。 */
export interface PreviewCache {
  /** 有就给，并挪到最新。 */
  get(key: string): Loaded | undefined;
  load(key: string, fetch: () => Promise<Loaded>): Promise<Loaded>;
  /** 卡片画着时拿住它的键，返回放手的函数（放两次也只算一次）。 */
  hold(key: string): () => void;
  total(): number;
}

/** 用工厂函数不用 class：旧版移动端 Hermes 认不得插件包里的 class 语法。limit：同时在取的最多几样，多的排队。 */
export function createPreviewCache(max: number, drop: (value: string) => void = () => {}, limit = LOAD_LIMIT): PreviewCache {
  const entries = new Map<string, Loaded>();
  const pending = new Map<string, Promise<Loaded>>();
  const holds = new Map<string, number>();
  const waiting: Array<() => void> = [];
  let running = 0;

  // 空位直接交给排队的下一个
  const acquire = (): Promise<Slot> => {
    if (running < limit) {
      running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiting.push(() => resolve()));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  };

  const get = (key: string): Loaded | undefined => {
    const entry = entries.get(key);
    if (entry) {
      entries.delete(key);
      entries.set(key, entry);
    }
    return entry;
  };

  const total = (): number => {
    let sum = 0;
    for (const entry of entries.values()) sum += entry.size;
    return sum;
  };

  const trim = (): void => {
    let sum = total();
    for (const [key, entry] of entries) {
      if (sum <= max) return;
      if (holds.has(key)) continue;
      entries.delete(key);
      sum -= entry.size;
      drop(entry.value);
    }
  };

  const load = (key: string, fetch: () => Promise<Loaded>): Promise<Loaded> => {
    const have = get(key);
    if (have) return Promise.resolve(have);
    let wait = pending.get(key);
    if (!wait) {
      wait = acquire()
        .then(() => fetch().finally(release))
        .then((loaded) => {
          entries.set(key, loaded);
          trim();
          return loaded;
        })
        .finally(() => pending.delete(key));
      pending.set(key, wait);
    }
    return wait;
  };

  const hold = (key: string): (() => void) => {
    holds.set(key, (holds.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (holds.get(key) ?? 1) - 1;
      if (left) holds.set(key, left);
      else holds.delete(key);
      trim();
    };
  };

  return { get, load, hold, total };
}

const caches: { web?: PreviewCache; native?: PreviewCache } = {};
function cacheFor(web: boolean): PreviewCache {
  return web
    ? (caches.web ??= createPreviewCache(WEB_CACHE_MAX, revokeUrl))
    : (caches.native ??= createPreviewCache(NATIVE_CACHE_MAX));
}

const keyOf = (item: Pick<AttachmentLike, "digest">, as: PreviewAs) => `${as}:${item.digest}`;
const said = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));

/**
 * 取一样附件的函数（按下「下载」时现取也用它）。url：网页端起任务读进服务端内存、凭票取字节、造 blob: 地址；
 * 原生端造不出 blob:，取 base64 拼 data URI。plain、frame 取文字。
 */
export function useAttachmentLoader(project: string, web: boolean) {
  const fetchJob = useRpcJob(attachmentFetchRpc);
  const take = useRpc(attachmentBytesRpc);
  const text = useRpcJob(attachmentTextRpc);
  return useCallback(
    (item: Pick<AttachmentLike, "path" | "digest">, as: PreviewAs): Promise<Loaded> =>
      cacheFor(web).load(keyOf(item, as), async () => {
        const mime = mimeOf(item.path);
        if (as === "url" && web) {
          const { ticket } = await fetchJob({ project, path: item.path });
          const bytes = await take({ ticket });
          const url = blobUrl(bytes, mime);
          if (!url) throw new Error("blob: URLs are unavailable here");
          return { value: url, size: bytes.length, truncated: false };
        }
        const got = await text({ project, path: item.path, as: as === "url" ? "base64" : as });
        return { value: as === "url" ? `data:${mime};base64,${got.text}` : got.text, size: got.text.length, truncated: got.truncated };
      }),
    [project, web, fetchJob, take, text],
  );
}

/** 卡片、预览画着时取一样（item 给 null 不取）；retry 换个数重取失败的那次。 */
export function usePreview(project: string, item: Pick<AttachmentLike, "path" | "digest"> | null, as: PreviewAs, web: boolean) {
  const load = useAttachmentLoader(project, web);
  const key = item ? keyOf(item, as) : null;
  const [state, setState] = useState(null as { key: string; data?: Loaded; error?: string } | null);
  const [attempt, setAttempt] = useState(0);
  const path = item?.path;
  const digest = item?.digest;
  useEffect(() => {
    if (!key || !path || !digest) return;
    const cache = cacheFor(web);
    const release = cache.hold(key);
    let live = true;
    const have = cache.get(key);
    if (have) setState({ key, data: have });
    else
      load({ path, digest }, as).then(
        (data) => live && setState({ key, data }),
        (caught: unknown) => live && setState({ key, error: said(caught) }),
      );
    return () => {
      live = false;
      release();
    };
  }, [key, path, digest, as, web, load, attempt]);
  const current = state?.key === key ? state : null;
  return { data: current?.data, error: current?.error, retry: () => setAttempt((n) => n + 1) };
}

/** 一组路径此刻在不在（提问卡的草稿、正文里不在本页清单的引用）：一次查最多 STATUS_PATHS_MAX 条，多了分几次。 */
export function useAttachmentStatus(project: string | null | undefined, paths: readonly string[]) {
  const get = useRpcJob(attachmentStatusRpc);
  const unique = [...new Set(paths)].sort();
  return useQuery({
    queryKey: ["projectgarden", "attachment-status", project, ...unique],
    enabled: !!project && unique.length > 0,
    staleTime: 30_000,
    queryFn: async (): Promise<ReadonlyMap<string, AttachmentStatus>> => {
      const chunks = Array.from({ length: Math.ceil(unique.length / STATUS_PATHS_MAX) }, (_, i) =>
        unique.slice(i * STATUS_PATHS_MAX, (i + 1) * STATUS_PATHS_MAX));
      const replies = await Promise.all(chunks.map((chunk) => get({ project: project!, paths: chunk })));
      const failed = replies.find((reply) => reply.error)?.error;
      if (failed) throw new Error(failed.detail ?? failed.code);
      return new Map(replies.flatMap((reply) => reply.items).map((item) => [item.path, item]));
    },
  });
}
