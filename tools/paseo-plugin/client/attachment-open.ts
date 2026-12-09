// 提问卡附件点开：Paseo 0.19 起先导出只读副本（attachments.materialize），再开进这张卡所在会话的工作区的内置文件标签
// （paseo/file；宽屏是当前窗格新标签，窄屏和手机是对话上方的文件页）。开不了的（低于 0.19、没有工作区、导出失败、HTML 太大、
// open 抛错）返回 false，调用的照旧开插件自己的预览。工作区只认这张卡所在会话的：传别的工作区会悄悄开到别处。
// 导出要起一次 pg，等的时候按「项目 + 附件路径」记忙，同一条不重复发。
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useMemo, useSyncExternalStore } from "react";
import { attachmentMaterializeRpc, fileTabWorkspace, type PathSet } from "../shared/attachments";
import { closeQuestionDetail } from "./question-store";
import { runRpcJob } from "./rpc";

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type Opened = boolean;
type Client = Pick<PluginClientContext, "rpc"> & { workspaceLayout?: PluginClientContext["workspaceLayout"] };

let client: Client | null = null;
const busy = new Set([] as string[]);
let snapshot: PathSet = new Set(busy);
const listeners = new Set([] as Array<() => void>);

/** 插件激活时交进来；旧宿主上 workspaceLayout 不是函数。 */
export function provideAttachmentOpener(next: Client): void {
  client = next;
}

/** 宿主有没有工作区布局（Paseo 0.19+）。 */
export function canOpenTabs(): boolean {
  return typeof client?.workspaceLayout === "function";
}

const keyOf = (project: string, path: string) => `${project}\n${path}`;

function mark(key: string, on: boolean): void {
  if (on) busy.add(key);
  else busy.delete(key);
  snapshot = new Set(busy);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 这个项目里正在导出的附件路径。 */
export function useOpening(project: string | undefined): PathSet {
  const all = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return useMemo(() => {
    const prefix = `${project}\n`;
    return new Set([...all].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)));
  }, [all, project]);
}

/**
 * 开进文件标签：开成了（或同一条正在开）回 true；回 false 时调用的开插件自己的预览。
 * fromDetail：从详情弹窗、抽屉里点的，开成了同一拍收起弹窗（草稿留着）；open 先调，抛了弹窗还在，独立预览叠在上面。
 */
export async function openAttachment({
  project,
  path,
  workspaceId,
  fromDetail,
}: {
  project: string;
  path: string;
  workspaceId: string | null | undefined;
  fromDetail: boolean;
}): Promise<Opened> {
  const workspace = fileTabWorkspace(canOpenTabs(), workspaceId);
  if (!client?.workspaceLayout || !workspace) return false;
  const key = keyOf(project, path);
  if (busy.has(key)) return true;
  mark(key, true);
  try {
    const { path: file } = await runRpcJob(client, attachmentMaterializeRpc, { project, path });
    if (!file) return false;
    client.workspaceLayout(workspace).open({ panelId: "paseo/file", params: { path: file } }, { placement: { type: "focused" }, intent: "reveal" });
    if (fromDetail) closeQuestionDetail();
    return true;
  } catch {
    return false;
  } finally {
    mark(key, false);
  }
}
