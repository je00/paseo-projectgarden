// 「此刻看的会话在哪个项目」：侧栏「项目」、侧栏种子按钮和命令面板「记想法」共用的一套判法（client/here.ts 接宿主，这里只放纯函数，
// 不引 react，离线测试直接引）。网页端、桌面应用认地址：/h/<主机>/workspace/<工作区>（wks_…、b64_<base64url>，旧版的 b64_ 解出来是
// 绝对路径，直接当项目根）、/h/<主机>/agent/<会话>（宿主马上改写成工作区地址，这里接住改写前那一拍）；主机段跟本插件的主机不符不算。
// 原生手机端没有地址：输入框上方挂一枚不画东西的胶囊报自己的工作区和会话，按下那一拍挑「聚焦的输入框是会话的、它那个工作区聚焦的
// 标签正是这枚胶囊的会话」的恰好一枚（挂着不等于看得见，不存状态、不比对象引用；探路 12-08）。
// 认到会话后先看看板派的标签 pg.project（多仓库的子仓也对得上），再拿工作区的项目根按最长前缀对项目（工作树、子目录）；都不中是 null。
import { type IdeaProject, projectOfRoot } from "./ideas-store";

/** 地址认出来的位置：工作区（编号或旧版的项目根）或会话，带主机段。 */
export interface Place {
  host: string;
  workspace: string | null;
  /** 旧版 b64_ 编号解出来的绝对路径。 */
  root: string | null;
  agent: string | null;
}

/** 认到的会话落在哪：标签上的项目、工作区的项目根。 */
export interface Spot {
  label: string | null;
  root: string | null;
}

export interface SpotAgent {
  workspaceId: string | null;
  labels: Readonly<Record<string, string>>;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url 解成 UTF-8 字（不靠 atob、Buffer、TextDecoder，两端一样）；不是合法的 base64url 或 UTF-8 给 null。 */
export function decodeB64(text: string): string | null {
  const bytes = [] as number[];
  let bits = 0;
  let value = 0;
  for (const ch of text.replace(/=+$/, "")) {
    const digit = B64.indexOf(ch);
    if (digit < 0) return null;
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const lead = bytes[i];
    const size = lead < 0x80 ? 1 : lead >> 5 === 6 ? 2 : lead >> 4 === 14 ? 3 : lead >> 3 === 30 ? 4 : 0;
    if (!size || i + size > bytes.length) return null;
    let code = size === 1 ? lead : lead & (0xff >> (size + 1));
    for (let k = 1; k < size; k++) {
      if (bytes[i + k] >> 6 !== 2) return null;
      code = (code << 6) | (bytes[i + k] & 0x3f);
    }
    out += String.fromCodePoint(code);
    i += size;
  }
  return out;
}

const unescape = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/** 地址路径认位置；不在工作区、会话里（首页、新建、设置、历史、插件页）和手机原生端（没地址）是 null。 */
export function placeOf(path: string | null | undefined): Place | null {
  const hit = /^\/h\/([^/]+)\/(workspace|agent)\/([^/?#]+)/.exec(path ?? "");
  const host = hit && unescape(hit[1]);
  const id = hit && unescape(hit[3]);
  if (!hit || !host || !id) return null;
  if (hit[2] === "agent") return { host, workspace: null, root: null, agent: id };
  const decoded = id.startsWith("b64_") ? decodeB64(id.slice(4)) : id;
  if (!decoded) return null;
  if (decoded.startsWith("/")) return { host, workspace: null, root: decoded, agent: null };
  return { host, workspace: decoded, root: null, agent: null };
}

/** 工作区布局里聚焦标签的会话（会话标签的 params.agentId）；聚焦的是终端、文件、草稿是 null。 */
export function focusedAgentOf(
  state: { focusedTabId: string | null; tabs: readonly { id: string; params: Readonly<Record<string, unknown>> }[] } | null,
): string | null {
  const tab = state?.tabs.find((t) => t.id === state.focusedTabId);
  const agent = tab?.params.agentId;
  return typeof agent === "string" && agent ? agent : null;
}

/** 位置落到会话：主机不符给 null；会话从地址或聚焦标签来，再取它的标签和工作区的项目根。 */
export function spotOf(
  place: Place | null,
  {
    hostId,
    rootOf,
    focusedAgent,
    agentOf,
  }: {
    hostId: string | null;
    rootOf(workspace: string): string | null;
    focusedAgent(workspace: string): string | null;
    agentOf(agent: string): SpotAgent | null;
  },
): Spot | null {
  if (!place || !hostId || place.host !== hostId) return null;
  const agentId = place.agent ?? (place.workspace ? focusedAgent(place.workspace) : null);
  const agent = agentId ? agentOf(agentId) : null;
  const workspace = place.workspace ?? agent?.workspaceId ?? null;
  const root = place.root ?? (workspace ? rootOf(workspace) : null);
  const label = agent?.labels["pg.project"] || null;
  return label || root ? { label, root } : null;
}

/** 落在哪个已接入的项目：标签在看板上的先认，再按项目根；未接入、已忽略的目录是 null。 */
export function projectOfSpot(projects: readonly IdeaProject[], spot: Spot | null): string | null {
  if (!spot) return null;
  if (spot.label && projects.some((p) => p.id === spot.label)) return spot.label;
  return projectOfRoot(projects, spot.root);
}

// ---------- 原生手机端：输入框上方的胶囊报自己在哪 ----------

export interface Pill {
  workspaceId: string;
  agentId: string;
}

/** 挂着的胶囊：挂上记一枚，卸了撤（同一会话挂两枚各记各的）。 */
export function createPills() {
  const mounted = new Set([] as Pill[]);
  return {
    mount(workspaceId: string, agentId: string): () => void {
      const pill = { workspaceId, agentId };
      mounted.add(pill);
      return () => void mounted.delete(pill);
    },
    list(): readonly Pill[] {
      return [...mounted];
    },
  };
}

/**
 * 按下那一拍挑胶囊：聚焦的输入框里有会话的（历史页、设置页、聚焦终端、文件、新会话草稿都没有），
 * 挂着的里面它那个工作区聚焦的标签正是这枚的会话的恰好一个；挑不出是 null。
 */
export function pickPill(
  pills: readonly Pill[],
  composers: readonly { context: string }[],
  focusedAgent: (workspace: string) => string | null,
): Pill | null {
  if (!composers.some((c) => c.context === "agent")) return null;
  const hits = new Map(pills.filter((p) => focusedAgent(p.workspaceId) === p.agentId).map((p) => [p.agentId, p] as const));
  return hits.size === 1 ? [...hits.values()][0] : null;
}

/** 侧栏「项目」按下去对准哪个项目：已经在看板任一页（currentScreen 有值）不认、开列表；认不出也是 null。 */
export function boardPress(currentScreen: { screenId: string } | null, here: () => string | null): string | null {
  return currentScreen ? null : here();
}
