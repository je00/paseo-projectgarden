// 「此刻看的会话在哪个项目」接宿主的那一层（判法在 client/where.ts）：入口订阅一次工作区列表存「工作区 → 项目根」
// （点按的回调里 workspaces.ref(id).current() 没人订阅时是 null，不能用），读工作区布局聚焦的标签、会话的标签（client/livefeed.ts），
// 登记一枚不画东西的输入框胶囊（Paseo 0.20+ 才有，旧宿主跳过）：原生手机端靠它报位置，弹框的宿主也挂在里面。
// 侧栏「项目」、种子按钮、命令面板「记想法」在按下那一拍调 pressHere 读一次、记下，记想法的框挂上以后读记下的那份。
import type { PluginText } from "@getpaseo/plugin";
import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { type ComponentType, createElement, useEffect } from "react";
import { liveNow } from "./livefeed";
import { createPills, focusedAgentOf, pickPill, placeOf, type Place, type Spot, spotOf } from "./where";
import { currentPath } from "./web";

type Client = Pick<PluginClientContext, "paseo"> & {
  workspaceLayout?: PluginClientContext["workspaceLayout"];
  composers?: PluginClientContext["composers"];
  addComposerPillItem?: PluginClientContext["addComposerPillItem"];
};
type Root = string;
type Entry = { id: string; projectRootPath?: string; workspaceDirectory?: string };

const PAGE = 200;
let client: Client | null = null;
let hostId: string | null = null;
let roots = new Map([] as Array<[string, Root]>);
let pressed: Spot | null = null;
const pills = createPills();

const rootOfEntry = (entry: Entry) => entry.projectRootPath || entry.workspaceDirectory || "";

/** 侧栏「项目」那一行画的时候记下本插件的主机（命令面板拿不到主机）。 */
export function noteHost(id: string): void {
  hostId = id;
}

/** 入口里起：订阅工作区列表（快照整份换、补页、增撤），返回撤订阅的。 */
export function startHere(next: Client): () => void {
  client = next;
  let stopped = false;
  let release = () => {};
  const keep = (entries: readonly Entry[], into: Map<string, Root>) => {
    for (const entry of entries) if (!into.has(entry.id) && rootOfEntry(entry)) into.set(entry.id, rootOfEntry(entry));
  };
  const loadRest = async (cursor: string | null) => {
    while (cursor && !stopped) {
      const page = await next.paseo.workspaces.list({ page: { limit: PAGE, cursor } });
      keep(page.entries, roots);
      cursor = page.pageInfo.hasMore ? (page.pageInfo.nextCursor ?? null) : null;
    }
  };
  void (async () => {
    try {
      const listed = await next.paseo.workspaces.list({ subscribe: {}, page: { limit: PAGE } });
      if (stopped) return void listed.subscription.release();
      const off = listed.subscription.subscribe({
        snapshot(snapshot) {
          const fresh = new Map([] as Array<[string, Root]>);
          keep(snapshot.entries, fresh);
          roots = fresh;
          if (snapshot.pageInfo.hasMore) void loadRest(snapshot.pageInfo.nextCursor ?? null).catch(() => {});
        },
        update(message) {
          if (message.type !== "workspace_update") return;
          const { payload } = message;
          if (payload.kind === "remove") roots.delete(payload.id);
          else if (rootOfEntry(payload.workspace)) roots.set(payload.workspace.id, rootOfEntry(payload.workspace));
        },
        error() {},
      });
      release = () => {
        off();
        void listed.subscription.release();
      };
    } catch {
      // 列表没就绪照「没在会话里」回退
    }
  })();
  return () => {
    stopped = true;
    release();
    client = null;
  };
}

/**
 * 会话页上一直挂着的胶囊（宿主有 addComposerPillItem，0.20+，才登记）：挂上报工作区和会话（原生手机端靠它认位置），卸了撤；
 * 自己不画东西、不占位，里面挂 Hosts（弹框的宿主：侧栏收起时，会话页上要有一个看得见的）。返回撤登记的。
 */
export function showHerePill(title: PluginText, Hosts: ComponentType<PluginComposerPillItemProps>): () => void {
  const add = client?.addComposerPillItem;
  if (typeof add !== "function") return () => {};
  function HerePill(props: PluginComposerPillItemProps) {
    const { workspaceId, agentId } = props;
    useEffect(() => pills.mount(workspaceId, agentId), [workspaceId, agentId]);
    return createElement(Hosts, props);
  }
  return add.call(client, { id: "here", title, Component: HerePill });
}

function focusedAgent(workspace: string): string | null {
  const layout = client?.workspaceLayout;
  if (typeof layout !== "function") return null;
  try {
    return focusedAgentOf(layout.call(client, workspace).get());
  } catch {
    return null;
  }
}

/** 此刻的位置：有地址认地址（网页端、桌面应用），没地址（原生手机端）挑胶囊。 */
function placeNow(): Place | null {
  const path = currentPath();
  if (path !== null) return placeOf(path);
  const composers = typeof client?.composers === "function" ? client.composers({ focused: true }) : [];
  const pill = pickPill(pills.list(), composers, focusedAgent);
  return pill && hostId ? { host: hostId, workspace: pill.workspaceId, root: null, agent: pill.agentId } : null;
}

/** 按下那一拍读一次此刻落在哪、记下（记想法的框挂上后读 pressedSpot）；已经在看板页（onBoard）不读，给 null。 */
export function pressHere(onBoard = false): Spot | null {
  const agents = liveNow().agents;
  pressed = spotOf(onBoard ? null : placeNow(), {
    hostId,
    rootOf: (workspace) => roots.get(workspace) ?? null,
    focusedAgent,
    agentOf: (id) => agents.get(id) ?? null,
  });
  return pressed;
}

/** 最近一次按下时读到的位置。 */
export function pressedSpot(): Spot | null {
  return pressed;
}
