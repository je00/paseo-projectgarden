// 本机会话的实时快照（client/live.ts 的 LiveView）放在模块里：插件入口开一个带订阅的会话列表，推来一条改一条，组件用 useLive 挑一小块读。
// 等批准只有这一路看得出（useAgent 的快照里看不出来），顶栏按钮也要在入口拿到全部会话，所以不用 useAgents 那几个钩子（探路结论「实时状态怎么取」）。
// 会话多了或少了、pg 认得的会话粗状态变了（在跑、等回话、出错、本轮结束、空闲之间切换）时让服务端立刻重取一次看板
// （等一趟新的 pg groups --layers），推给看板页和顶栏按钮，不等轮询：第一次变化立即取，之后 1.5 秒内的变化并成窗口末尾的一次。
// 分页还没补完、订阅报错到下一份快照之间（断线）的快照标成没拉全（LiveView.complete）：收提问卡草稿时，列表里没有的会话不当已经没了。
// 顶栏按钮的增删改也在这里：侧栏的组件会卸载重挂，按钮只能由入口维护（探路结论「跟原计划不一样的」第 6 条）。
// 这里不引 data.ts、parts.tsx（它们引这里，会绕成圈）：看板页换缓存的钩子在 data.ts useBoard。
import type { PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { useRef, useSyncExternalStore } from "react";
import { boardRpc, type Layers, type SessionReservation } from "../shared/board";
import { createProviderSubagents } from "../shared/subagents";
import type { I18n } from "./i18n";
import {
  agentsOf,
  applyUpdate,
  byWorkspace,
  coarseChanged,
  type Held,
  heldBy,
  type LiveView,
  type LiveAgent,
  liveSnapshot,
  needsRuntimeRefresh,
  NOT_READY,
  rememberTurn,
  runtimeBusyIds,
  sameRoster,
  type Target,
} from "./live";
import { liveIndex, overlayLayers } from "./overlay";
import { runRpcJob } from "./rpc";
import { type HeaderLook, headerLook, workspaceBadge } from "./session-badge";

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type FetchBoard = typeof fetchBoard;
type BoardResult = Awaited<ReturnType<FetchBoard>>;
type SetTimeout = typeof setTimeout;
type Timer = ReturnType<SetTimeout>;
type SetInterval = typeof setInterval;
type T = Pick<I18n, "t">;

/** 一页最多取这么多个会话（Paseo 的上限）。 */
const PAGE = 200;
/** 看板数据入口自己隔多久取一次（服务端 60 秒重算一次，取得再勤也一样）。 */
const BOARD_POLL_MS = 60_000;
const RUNTIME_POLL_MS = 30_000;
/** 会话多了少了、状态变了：第一次立即让服务端重取，之后这么久里的变化并成窗口末尾的一次（一下开好几个会话时不连着取）。 */
const NUDGE_MS = 1_500;

let live: LiveView = NOT_READY;
let board: Layers | null = null;
/** 会话多了少了以后重取到的那份，version 每次加一，看板页拿它换掉缓存。 */
let fresh: { result: BoardResult; version: number } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeLive(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function fetchBoard(client: PluginClientContext, refresh: boolean) {
  return runRpcJob(client, boardRpc, refresh ? { refresh: true } : {});
}

/** 插件入口开订阅、定时取看板；返回清理（撤订阅、停定时器、清快照）。 */
export function startLive(client: PluginClientContext): () => void {
  let stopped = false;
  let nudgeTimer: Timer | null = null;
  let runtimePoll: ReturnType<SetInterval> | null = null;
  let releaseAgents: (() => void) | null = null;
  let releaseProviders: (() => void) | null = null;
  let sequence = 0;
  let applied = 0;
  let ready = false;
  type AgentId = LiveAgent["id"];
  let raw = new Map<AgentId, LiveAgent>();
  let pages: Set<AgentId> | null = null;
  /** 订阅报了错、下一份快照还没来（断线）：列表可能不全。 */
  let broken = false;
  let runtimeBusy = runtimeBusyIds(null);
  const providers = createProviderSubagents();

  const loadBoard = async (refresh: boolean) => {
    const request = ++sequence;
    try {
      const result = await fetchBoard(client, refresh);
      if (stopped || request < applied) return;
      applied = request;
      board = result.data ?? board;
      runtimeBusy = runtimeBusyIds(board);
      if (refresh) fresh = { result, version: (fresh?.version ?? 0) + 1 };
      rebuild(false);
    } catch (error) {
      console.error(`[live] board.get failed: ${String(error)}`);
    }
  };
  // 第一次变化立即取；窗口里再有变化，窗口末尾再取一次（那一次又开一个窗口）
  let pending = false;
  const nudge = () => {
    if (nudgeTimer) {
      pending = true;
      return;
    }
    void loadBoard(true);
    nudgeTimer = setTimeout(() => {
      nudgeTimer = null;
      if (!pending) return;
      pending = false;
      nudge();
    }, NUDGE_MS);
  };
  const rebuild = (refresh: boolean) => {
    const before = live;
    live = ready ? liveSnapshot(raw, providers, runtimeBusy, pages === null && !broken) : NOT_READY;
    if (needsRuntimeRefresh(live)) runtimePoll ??= setInterval(() => nudge(), RUNTIME_POLL_MS);
    else if (runtimePoll !== null) {
      clearInterval(runtimePoll);
      runtimePoll = null;
    }
    emit();
    if (refresh && before.ready && (!sameRoster(before.agents, live.agents) || coarseChanged(before, live, board))) nudge();
  };

  const filter = { includeBackground: true };
  const pruneProviders = () => providers.retain(new Set([...raw.values()].filter((agent) => agent.status !== "closed").map((agent) => agent.id)));
  // 补页只属于启动它的那一份快照，不覆盖后续的推送（含撤会话）。
  const loadRest = async (cursor: string | null, touched: Set<AgentId>) => {
    while (cursor && !stopped) {
      const page = await client.paseo.agents.list({ filter, page: { limit: PAGE, cursor } });
      if (stopped || pages !== touched) return;
      const agents = new Map(raw);
      for (const agent of agentsOf(page.entries)) if (!touched.has(agent.id) && !agents.has(agent.id)) agents.set(agent.id, agent);
      raw = agents;
      cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor : null;
      if (!cursor) {
        pages = null;
        pruneProviders();
      }
      rebuild(true);
    }
  };

  void (async () => {
    try {
      const listed = await client.paseo.agents.list({ filter, subscribe: {}, page: { limit: PAGE } });
      const subscription = listed.subscription;
      if (stopped) {
        void subscription.release();
        return;
      }
      const off = subscription.subscribe({
        // 开订阅时立刻来一份，断线重连后再来一份：整份换掉，会话跟上一份不是同一批就重取看板
        snapshot(snapshot) {
          raw = new Map(agentsOf(snapshot.entries).map((agent) => [agent.id, rememberTurn(agent, raw.get(agent.id))]));
          ready = true;
          broken = false;
          const cursor = snapshot.pageInfo.hasMore ? snapshot.pageInfo.nextCursor : null;
          pages = cursor ? new Set() : null;
          if (pages) void loadRest(cursor, pages).catch(report);
          else pruneProviders();
          rebuild(true);
        },
        update(message) {
          if (message.type !== "agent_update") return;
          const { payload } = message;
          const id = payload.kind === "remove" ? payload.agentId : payload.agent.id;
          pages?.add(id);
          const next = applyUpdate(raw, message);
          if (next) raw = next.agents;
          const cleared = (!raw.has(id) || raw.get(id)?.status === "closed") && providers.delete(id);
          if (next || cleared) rebuild(true);
        },
        error(error) {
          broken = true;
          rebuild(false);
          report(error);
        },
      });
      releaseAgents = () => {
        off();
        void subscription.release();
      };
    } catch (error) {
      report(error);
    }
  })();

  // Older hosts can reject the event subscription. Keep the agent snapshot and native fallback usable.
  try {
    const observation = client.paseo.observeEvents?.(["agent.provider_subagents.update"]);
    if (observation) {
      let connected = false;
      const reset = () => {
        providers.clear();
        rebuild(true);
      };
      const off = observation.subscribe({
        snapshot() {
          if (connected) reset();
          connected = true;
        },
        update(message) {
          if (message.type !== "agent.provider_subagents.update" || stopped) return;
          const change = providers.update(message.payload);
          if (change) rebuild(true);
          const { payload } = message;
          const parent = payload.kind === "upsert" && payload.subagent.status !== "running" ? payload.subagent.parentAgentId : null;
          if (parent && live.agents.get(parent)?.runtimeBusy) nudge();
        },
        error: reset,
      });
      releaseProviders = () => { off(); void observation.release(); };
    }
  } catch (error) {
    report(error);
  }

  void loadBoard(false);
  const poll = setInterval(() => void loadBoard(false), BOARD_POLL_MS);
  return () => {
    stopped = true;
    if (nudgeTimer) clearTimeout(nudgeTimer);
    if (runtimePoll !== null) clearInterval(runtimePoll);
    clearInterval(poll);
    releaseAgents?.();
    releaseProviders?.();
    live = NOT_READY;
    board = null;
    fresh = null;
    overlaid = null;
    emit();
  };
}

function report(error: unknown): void {
  console.error(`[live] agents subscription failed: ${String(error)}`);
}

/** 此刻的会话快照（点按钮时现查有没有会话占着用，组件里用 useLive）。 */
export function liveNow(): LiveView {
  return live;
}

/** 同一件事有没有会话占着、停着。 */
export function useHeld(reservation: SessionReservation): Held {
  return useLive((snapshot) => heldBy(snapshot, reservation));
}

/** 等到了没有（网页端审计不让泛型里直接写小写类型名）。 */
type Arrived = boolean;

/** 等派出的那一个会话出现在实时快照里，最多等 ms 毫秒；返回等到了没有。 */
export function waitForAgent(agentId: string, ms = 5_000): Promise<Arrived> {
  const seen = () => live.agents.has(agentId);
  if (seen()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      off();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    const off = subscribeLive(() => {
      if (seen()) done(true);
    });
  });
}

/** 结构上一样就算没变（挑出来的都是小对象）。 */
function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

const UNSET = Symbol("unset");

/**
 * 从实时快照里挑一小块：每推来一条都重挑，挑出来的没变就不重画（行上只挑状态、转不转这几样，输出刷新时间变了也不重画）。
 * select 每次渲染都用最新的（闭包里的看板数据换了照样算对）。
 */
export function useLive<S>(select: (live: LiveView) => S): S {
  const memo = useRef<S | typeof UNSET>(UNSET);
  const read = (): S => {
    const value = select(live);
    if (memo.current !== UNSET && same(memo.current, value)) return memo.current;
    memo.current = value;
    return value;
  };
  return useSyncExternalStore(subscribeLive, read, read);
}

/** 入口在会话多了少了以后重取到的那份看板（data.ts useBoard 拿它换掉查询缓存，不另发请求）。 */
export function freshBoard(): { result: BoardResult; version: number } | null {
  return fresh;
}

/**
 * 重取到的那份换进查询缓存时缓存里该是什么（data.ts useFreshBoard）：这一趟没取到数据（pg 出错、超时）留着缓存里的数据、
 * 只换上这一趟的出错原因，不把整页换成「取不到」、入口跟着重办。
 */
export function keepBoard<T extends { data: unknown; error: unknown }>(cached: T | undefined, got: T): T {
  return got.data !== null || !cached || cached.data === null ? got : { ...cached, error: got.error };
}

// ---------- 顶栏按钮 ----------

/** 叠过实时会话的那份看板（跟看板页、侧栏徽标读的一样，步的记号跟着主会话）：看板和叠加索引都没变就用上一份。 */
let overlaid: { board: Layers; index: string; data: Layers } | null = null;
function boardView(data: Layers): Layers {
  const index = liveIndex(live, data);
  const key = JSON.stringify(index);
  if (overlaid?.board !== data || overlaid.index !== key) overlaid = { board: data, index: key, data: overlayLayers(data, index) };
  return overlaid.data;
}

/**
 * 每个有看板会话的工作区一个顶栏按钮（步骤详情、需求页、待部署清单、项目页），主会话、图标跟侧栏徽标一套
 * （client/session-badge.ts workspaceBadge），会话撤光了（工作区归档）就撤；去处变了原位换字和图标。
 * open 由入口给：按手机、桌面开不同的屏。返回撤掉全部按钮的清理。
 */
export function showHeaderButtons(
  client: PluginClientContext,
  i18n: T,
  open: (target: Target, data: Layers) => void,
): () => void {
  const shown = new Map<string, { registration: PluginButtonRegistration; look: string; target: Target }>();
  const sync = () => {
    if (!board || !live.ready) return;
    const data = boardView(board);
    const all = [...live.agents.values()];
    const want = new Map<string, { target: Target; look: HeaderLook }>();
    for (const [workspace, agents] of byWorkspace(live)) {
      const badge = workspaceBadge(agents, data, all);
      if (badge) want.set(workspace, { target: badge.target, look: headerLook(i18n, badge, data) });
    }
    for (const [workspace, item] of shown)
      if (!want.has(workspace)) {
        item.registration.remove();
        shown.delete(workspace);
      }
    for (const [workspace, { target, look }] of want) {
      const key = JSON.stringify(look);
      const item = shown.get(workspace);
      if (item) {
        item.target = target;
        if (item.look !== key) item.registration.update(look);
        item.look = key;
        continue;
      }
      const registration = client.addHeaderButton({
        id: "board",
        workspaceId: workspace,
        button: {
          ...look,
          behavior: {
            kind: "action",
            onPress: () => {
              const now = shown.get(workspace);
              if (now && board) open(now.target, board);
            },
          },
        },
      });
      shown.set(workspace, { registration, look: key, target });
    }
  };
  sync();
  const off = subscribeLive(sync);
  return () => {
    off();
    for (const item of shown.values()) item.registration.remove();
    shown.clear();
  };
}
