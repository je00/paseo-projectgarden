// 界面取数：服务端存着结果，这里定时拉，别每次渲染都调 pg。
// 改东西的调用（各 useXxx 的 mutation 和包好的 useXxxRpc）都自动带上界面语言 lang，服务端调 pg 时设 PG_LANG，
// pg 报的原话跟界面一个语言；调用的地方不用传。
import type { RpcInput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { output as ZodOutput } from "zod";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  boardRpc,
  dispatchRpc,
  dispatchWatchRpc,
  modelsRpc,
  inboxDoneRpc,
  inboxEditRpc,
  inboxReopenRpc,
  inboxRespondRpc,
  type Layers,
  projectDataRpc,
  replyRpc,
  stepRpc,
} from "../shared/board";
import {
  finished,
  healthMeasureRpc,
  healthMeasureStateRpc,
  healthSetRpc,
  type HealthSetInput,
  healthSetStateRpc,
  healthShowRpc,
  type MeasureStates,
  measuring,
  type SetOutcome,
  setOutcome,
} from "../shared/health";
import { ideaAddRpc, ideaEditRpc, ideaOrderRpc, ideaRmRpc } from "../shared/ideas";
import { candidateActRpc } from "../shared/triage";
import { iconBytesRpc, iconListRpc } from "../shared/icons";
import { limitSetRpc, limitShowRpc } from "../shared/limit";
import { modelSetRpc, modelTableRpc, type RowValue } from "../shared/models";
import { quotaSetRpc } from "../shared/quota";
import {
  type CommitMsgMode,
  projectCommitMsgSetRpc,
  projectCommitMsgShowRpc,
  projectLanguageRpc,
  timezoneSetRpc,
  timezoneShowRpc,
} from "../shared/settings";
import { adoptRpc, autoAdoptRpc, candidatesRpc, detachRpc, ignoreRpc, restoreRpc, syncDefaultRpc, syncPushRpc, syncSetRpc } from "../shared/sync";
import {
  toolchainDirRpc,
  toolchainHooksRpc,
  toolchainInstallRpc,
  toolchainStatusRpc,
  toolchainUninstallPlanRpc,
  toolchainUninstallRpc,
} from "../shared/toolchain";
import { pgLang, useLang } from "./i18n";
import type { IdeaCalls } from "./ideas-store";
import { refetchShown } from "./refetch";
import { useRpcJob, waitForRpcPoll } from "./rpc";
import type { TriageCalls } from "./triage-store";
import { freshBoard, keepBoard, subscribeLive, useLive } from "./livefeed";
import { liveIndex, overlayLayers, overlayStepData, stepLive } from "./overlay";

// 改动类调用的入参去掉 lang（钩子自己带上）
type DispatchRpc = typeof dispatchRpc;
type AdoptRpc = typeof adoptRpc;
type SyncSetRpc = typeof syncSetRpc;
type QuotaSetRpc = typeof quotaSetRpc;
type InboxRespondRpc = typeof inboxRespondRpc;
type InboxDoneRpc = typeof inboxDoneRpc;
type InboxReopenRpc = typeof inboxReopenRpc;
type DispatchInput = Omit<RpcInput<DispatchRpc>, "lang">;
type AdoptInput = Omit<RpcInput<AdoptRpc>, "lang">;
/** 收件箱的四个写操作：答复、修改带 text（文字版）或 answers（提问卡），办完带 note（可空），撤回只带版本。 */
export type InboxWrite =
  | ({ op: "respond" | "edit" } & Omit<RpcInput<InboxRespondRpc>, "lang">)
  | ({ op: "done" } & Omit<RpcInput<InboxDoneRpc>, "lang">)
  | ({ op: "reopen" } & Omit<RpcInput<InboxReopenRpc>, "lang">);
type SyncSetInput = Omit<RpcInput<SyncSetRpc>, "lang">;
type QuotaSetInput = Omit<RpcInput<QuotaSetRpc>, "lang">;

export const BOARD_KEY = ["projectgarden", "board"];
export const STEP_KEY = ["projectgarden", "step"];
export const MODELS_KEY = ["projectgarden", "models"];
export const PROJECT_DATA_KEY = ["projectgarden", "project-data"];
export const MODEL_TABLE_KEY = ["projectgarden", "model-table"];
export const CANDIDATES_KEY = ["projectgarden", "candidates"];
export const SYNC_DEFAULT_KEY = ["projectgarden", "sync-default"];
export const AUTO_ADOPT_KEY = ["projectgarden", "auto-adopt"];
export const ICONS_KEY = ["projectgarden", "icons"];
export const ICON_BYTES_KEY = ["projectgarden", "icon-bytes"];
export const HEALTH_KEY = ["projectgarden", "health"];
export const MEASURE_KEY = ["projectgarden", "health-measure"];
export const TIMEZONE_KEY = ["projectgarden", "timezone"];
export const LIMIT_KEY = ["projectgarden", "limit"];
export const TOOLCHAIN_KEY = ["projectgarden", "toolchain"];

/** 这次调 pg 用的语言（界面语言换成 en、zh）。 */
function usePgLang(): "en" | "zh" {
  return pgLang(useLang());
}

export const STEP_STALE_MS = 15_000;
export const MODELS_STALE_MS = 30_000;

export function useBoard() {
  const get = useRpcJob(boardRpc);
  useFreshBoard();
  return useQuery({ queryKey: BOARD_KEY, queryFn: () => get({}), refetchInterval: 30_000 });
}

/**
 * 看板各屏读的那份：pg 的四层数据叠上实时会话（client/overlay.ts）。data 跟 useBoard 的 data 一个样子（data、at、error），
 * 只是里面的四层数据是叠过的；error 是这一趟没取到的原因。
 */
export function useBoardView() {
  const query = useBoard();
  const result = query.data;
  const raw = result?.data ?? null;
  const index = useLive((live) => liveIndex(live, raw));
  const data = useMemo(() => (result && raw ? { ...result, data: overlayLayers(raw, index) } : result), [result, raw, index]);
  return { data, error: query.error };
}

/**
 * 会话多了少了、状态变了，入口让服务端立刻重取了一份（client/livefeed.ts）：换进查询缓存，不等 30 秒；
 * 步的详情也一起作废重取（服务端重取看板时已清了它存的步详情）。这一趟没取到数据的不盖掉缓存里的（livefeed.ts keepBoard）。挂上时手边那份是早先取的，不换：
 * 缓存里可能已经是更新的（拖过先后、记过想法），换了会闪回旧的，等挂上后新到的再换。
 */
function useFreshBoard(): void {
  const queries = useQueryClient();
  const got = useSyncExternalStore(subscribeLive, freshBoard, freshBoard);
  const atMount = useRef(got);
  useEffect(() => {
    if (!got || got === atMount.current) return;
    queries.setQueryData(BOARD_KEY, (cached: typeof got.result | undefined) => keepBoard(cached, got.result));
    void queries.invalidateQueries({ queryKey: STEP_KEY });
  }, [got, queries]);
}

/** 生效的时区（跟 pg 统计日切同一个），只在它变时重画；看板还没取到给 undefined。 */
export function useTimezone(): string | undefined {
  const get = useRpcJob(boardRpc);
  return useQuery({
    queryKey: BOARD_KEY,
    queryFn: () => get({}),
    refetchInterval: 30_000,
    select: (board) => board.data?.timezone?.effective,
  }).data;
}

/** 项目小图标的清单（指纹、画法，不带字节）：跟看板一个节奏刷新，换了图标指纹就变。 */
export function useIconList() {
  const get = useRpcJob(iconListRpc);
  return useQuery({ queryKey: ICONS_KEY, queryFn: () => get({}), refetchInterval: 60_000, staleTime: 30_000 });
}

/** 一个项目、一个指纹的图：指纹不变就不重取。 */
export function useIconBytes(project: string, revision: string | null) {
  const get = useRpcJob(iconBytesRpc);
  return useQuery({
    queryKey: [...ICON_BYTES_KEY, project, revision],
    queryFn: () => get({ project, revision: revision! }),
    enabled: revision !== null,
    staleTime: Infinity,
  });
}

export function useStep(project: string, step: string) {
  const get = useRpcJob(stepRpc);
  return useQuery({
    queryKey: [...STEP_KEY, project, step],
    queryFn: () => get({ project, step }),
    refetchInterval: 60_000,
    staleTime: STEP_STALE_MS,
  });
}

/** 步骤详情读的那份：pg step-data 叠上这一步的实时会话（client/overlay.ts overlayStepData）；step 没取到是 null。 */
export function useStepView(project: string, name: string) {
  const query = useStep(project, name);
  const raw = query.data?.data ?? null;
  const l = useLive((live) => (raw ? stepLive(live, project, raw) : null));
  const step = useMemo(() => (raw ? overlayStepData(raw, l) : null), [raw, l]);
  return { query, step };
}

/**
 * 一个项目的项目数据：页面开着时每分钟来取、切回来时隔了半分钟也取；关了页面不取。服务端存着，没过期、计划仓没换提交
 * 直接给存的（server/data.ts），所以复盘记了一笔，一分钟内「最近复盘」就换成新的日子。
 */
export function useProjectData(project: string) {
  const get = useRpcJob(projectDataRpc);
  const lang = usePgLang();
  return useQuery({
    queryKey: [...PROJECT_DATA_KEY, project, lang],
    queryFn: () => get({ project, lang }),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

/**
 * 收件箱的答复、办完、修改、撤回：只写计划仓。成没成都重取看板和步的详情（被拒多半是这件事刚变过，服务端也重取过了）。
 */
export function useInboxWrite() {
  const respond = useRpcJob(inboxRespondRpc);
  const done = useRpcJob(inboxDoneRpc);
  const edit = useRpcJob(inboxEditRpc);
  const reopen = useRpcJob(inboxReopenRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  const call = ({ op, ...input }: InboxWrite) => {
    const base = { project: input.project, inbox: input.inbox, rev: input.rev, lang };
    if (op === "done") return done({ ...base, note: "note" in input ? input.note : undefined });
    if (op === "reopen") return reopen(base);
    const reply = "answers" in input && input.answers ? { answers: input.answers } : { text: ("text" in input ? input.text : undefined) ?? "" };
    return op === "respond" ? respond({ ...base, ...reply }) : edit({ ...base, ...reply });
  };
  return useMutation({
    // 等看板重取完再回：成了关窗时看板已是新的；被拒时拿新看板对这件事现在的样子（client/inbox.tsx）
    mutationFn: async (write: InboxWrite) => {
      const result = await call(write);
      await queries.invalidateQueries({ queryKey: BOARD_KEY });
      const board = queries.getQueryData<{ data: Layers | null }>(BOARD_KEY)?.data ?? null;
      return { ...result, board };
    },
    onError: () => void queries.invalidateQueries({ queryKey: BOARD_KEY }),
    onSettled: () => void queries.invalidateQueries({ queryKey: STEP_KEY }),
  });
}

/**
 * 想法的记、改、删、存先后：只写计划仓。界面上先画出来、写完重取看板再收掉，都在 client/ideas-store.ts；这里只给它要的几个调用和
 * 手上这份看板里的想法（pg 没成时拿重取回来的对一对写没写进去），调用的组件（侧栏的小框）记完马上关了也照样跑完。
 * 存先后后服务端不重算看板，只改它存着的那份，这里重取拿的就是改过的。
 */
export function useIdeaCalls(): IdeaCalls {
  const add = useRpcJob(ideaAddRpc);
  const edit = useRpcJob(ideaEditRpc);
  const rm = useRpcJob(ideaRmRpc);
  const order = useRpcJob(ideaOrderRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMemo(
    () => ({
      add: (input) => add({ ...input, lang }),
      edit: (input) => edit({ ...input, lang }),
      rm: (input) => rm({ ...input, lang }),
      order: (input) => order({ ...input, lang }),
      refresh: () => refetchShown(queries, BOARD_KEY),
      ideas: (project) =>
        queries.getQueryData<{ data: Layers | null }>(BOARD_KEY)?.data?.project_details.find((p) => p.id === project)?.ideas.items ??
        null,
    }),
    [add, edit, rm, order, lang, queries],
  );
}

/** 候选页「待决策」的修补、删除：只写计划仓。界面上先收掉、写完重取看板再撤掉那一下，都在 client/triage-store.ts。 */
export function useTriageCalls(): TriageCalls {
  const act = useRpcJob(candidateActRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMemo(
    () => ({
      act: (input) => act({ ...input, lang }),
      refresh: () => refetchShown(queries, BOARD_KEY),
    }),
    [act, lang, queries],
  );
}

/** 一个项目起会话用的模型（按步查模型表的建议、模型表各格、模型名单）。有待开工的步、或开着没开工的步的详情时订阅。 */
export function useModels(project: string, enabled = true) {
  const get = useRpcJob(modelsRpc);
  return useQuery({
    queryKey: [...MODELS_KEY, project],
    queryFn: () => get({ project }),
    enabled,
    staleTime: MODELS_STALE_MS,
  });
}

/** 打开项目栏时静默预热该项目模型表：不订阅结果，不触发项目栏重渲染。 */
export function usePrefetchModels(project: string): void {
  const queries = useQueryClient();
  const get = useRpcJob(modelsRpc);
  const latest = useRef(get);
  latest.current = get;
  useEffect(() => {
    void queries.prefetchQuery({
      queryKey: [...MODELS_KEY, project],
      queryFn: () => latest.current({ project }),
      staleTime: MODELS_STALE_MS,
    });
  }, [queries, project]);
}

/** 起会话：带上界面语言（pg 报的原话用）；会话标题和开工提示照项目语言，跟它无关。 */
export function useDispatchRpc() {
  const send = useRpcJob(dispatchRpc);
  const lang = usePgLang();
  return useCallback((input: DispatchInput) => send({ ...input, lang }), [send, lang]);
}

export function useDispatchWatchRpc() {
  return useRpc(dispatchWatchRpc);
}

export function useReplyRpc() {
  return useRpcJob(replyRpc);
}

export function useStepRpc() {
  return useRpcJob(stepRpc);
}

export function useModelsRpc() {
  return useRpcJob(modelsRpc);
}

/**
 * 设置里的模型表（project 为 null 是本机默认表）。这一页打开后的第一次取先让服务端从 Paseo 取一份新清单、交给 pg；
 * 换表、改完重取不再同步。sync 为 false 时只读表（项目覆盖页上要对照默认表时用）。
 */
export function useModelTable(project: string | null, sync = true) {
  const get = useRpcJob(modelTableRpc);
  const synced = useRef(!sync);
  return useQuery({
    queryKey: [...MODEL_TABLE_KEY, project ?? ""],
    queryFn: () => {
      const first = !synced.current;
      synced.current = true;
      return get({ project, sync: first });
    },
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** 改一格、撤回一格：改完重取模型表，开工用的建议也重取。 */
export function useModelSet() {
  const set = useRpcJob(modelSetRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: { project: string | null; row: string; value: RowValue | null }) => set({ ...input, lang }),
    onSuccess: () => {
      void queries.invalidateQueries({ queryKey: MODEL_TABLE_KEY });
      void queries.invalidateQueries({ queryKey: MODELS_KEY });
    },
  });
}

// ---------- 接入项目、计划同步 ----------

/**
 * Paseo 里还没接入的项目（含忽略的）、已接入项目在 Paseo 里的先后、忽略名单：项目栏的「其他 Paseo 项目」、吸底的「接入项目」、
 * 空态卡片和接入弹框共用一份。Paseo 的项目一变（client/adopt.tsx useArrivalRefetch）、接入忽略恢复取消接入以后都重取；fresh 给弹框用，挂上就重取。
 */
export function useCandidates(fresh = false) {
  const get = useRpcJob(candidatesRpc);
  return useQuery({ queryKey: CANDIDATES_KEY, queryFn: () => get({}), staleTime: fresh ? 0 : 60_000 });
}

/** 接入一个：服务端接好、看板数据重取过才回，这里再让界面重取看板和候选。 */
export function useAdopt() {
  const adopt = useRpcJob(adoptRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: AdoptInput) => adopt({ ...input, lang }),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
      void queries.invalidateQueries({ queryKey: CANDIDATES_KEY });
    },
  });
}

/** 忽略、恢复、取消接入：成没成都重取候选和看板（取消接入还动了钩子和项目数据，extra 一起重取）。 */
function useProjectsChange<Input, Output>(call: (input: Input, lang: "en" | "zh") => Promise<Output>, extra: string[][] = []) {
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => call(input, lang),
    onSettled: () => {
      for (const queryKey of [BOARD_KEY, CANDIDATES_KEY, ...extra]) void queries.invalidateQueries({ queryKey });
    },
  });
}

/** 忽略一个 Paseo 项目（记进 pg 的忽略名单，不再催）。 */
export function useIgnore() {
  const ignore = useRpcJob(ignoreRpc);
  return useProjectsChange((projectId: string, lang) => ignore({ projectId, lang }));
}

/** 从忽略名单里恢复（按 pg 记的根目录）。 */
export function useRestore() {
  const restore = useRpcJob(restoreRpc);
  return useProjectsChange((root: string, lang) => restore({ root, lang }));
}

/** 取消接入一个项目（purgeData：同时删本机计划数据）。 */
export function useDetach() {
  const detach = useRpcJob(detachRpc);
  return useProjectsChange(
    (input: { project: string; purgeData: boolean }, lang) => detach({ ...input, lang }),
    [TOOLCHAIN_KEY, PROJECT_DATA_KEY],
  );
}

/** 本机「自动接入 Paseo 新增的 Git 项目」开关（pg 存在 projects.json 的 auto_adopt_git）。 */
export function useAutoAdopt() {
  const call = useRpcJob(autoAdoptRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  const read = useQuery({ queryKey: AUTO_ADOPT_KEY, queryFn: () => call({}), staleTime: 0 });
  const write = useMutation({
    mutationFn: (enabled: boolean) => call({ enabled, lang }),
    onSuccess: (result) => queries.setQueryData(AUTO_ADOPT_KEY, result),
  });
  return { read, write };
}

/** 改同步目标、立即同步：成没成都重取看板（横条、设置页的现状都从看板数据来）。 */
export function useSyncSetRpc() {
  const set = useRpcJob(syncSetRpc);
  const lang = usePgLang();
  return useCallback((input: SyncSetInput) => set({ ...input, lang }), [set, lang]);
}

export function useSyncPush() {
  const push = useRpcJob(syncPushRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (project: string) => push({ project, lang }),
    onSettled: () => void queries.invalidateQueries({ queryKey: BOARD_KEY }),
  });
}

/** 全局「确认的私有仓默认开启同步」。 */
export function useSyncDefault() {
  const call = useRpcJob(syncDefaultRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  const read = useQuery({ queryKey: SYNC_DEFAULT_KEY, queryFn: () => call({ on: null }), staleTime: 0 });
  const write = useMutation({
    mutationFn: (on: boolean) => call({ on, lang }),
    onSuccess: (result) => queries.setQueryData(SYNC_DEFAULT_KEY, result),
  });
  return { read, write };
}

/** 一个项目的测试健康设置（pg health show）：设置页开着时一分钟重取一次，切档后等新评估时 every 给得勤些。 */
export function useHealthShow(project: string | null, every = 60_000) {
  const get = useRpcJob(healthShowRpc);
  const lang = usePgLang();
  return useQuery({
    queryKey: [...HEALTH_KEY, project, lang],
    queryFn: () => get({ project: project!, lang }),
    enabled: project !== null,
    refetchInterval: every,
  });
}

/**
 * 一个项目各仓库的补测（health.measure-state）：有在跑的 3 秒问一次，没有 60 秒；哪个仓库不在跑了，
 * 测试健康和项目数据重取（服务端已等过一轮刷新）。enabled 为假时不问（没有能补测的）。
 */
export function useMeasureState(project: string, enabled = true) {
  const get = useRpc(healthMeasureStateRpc);
  const queries = useQueryClient();
  const key = [...MEASURE_KEY, project];
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      const before = queries.getQueryData<MeasureStates>(key);
      const now = await get({ project });
      if (finished(before, now).length) {
        void queries.invalidateQueries({ queryKey: [...HEALTH_KEY, project] });
        void queries.invalidateQueries({ queryKey: [...PROJECT_DATA_KEY, project] });
      }
      return now;
    },
    enabled,
    refetchInterval: (query) => (measuring(query.state.data) ? 3_000 : 60_000),
  });
}

/** 点「补测」：带上界面语言；服务端登记了就回，回了再问一次状态，问到之前按钮一直是「补测中」。 */
export function useHealthMeasure() {
  const measure = useRpcJob(healthMeasureRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: { project: string; repo: string }) => measure({ ...input, lang }),
    onSettled: (_out, _error, input) => queries.invalidateQueries({ queryKey: [...MEASURE_KEY, input.project] }),
  });
}

/**
 * 改一样（总开关、档、预算）：服务端起了就回编号，这里拿编号问到结果才算完（改成拦截时 pg 在主干上重判可能比 RPC 的 30 秒长）；
 * 改完设置、项目数据和看板都重取，设置取回来之前一直算在改（不先闪回旧档）。
 */
export function useHealthSet() {
  const set = useRpc(healthSetRpc);
  const ask = useRpc(healthSetStateRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<HealthSetInput, "lang">): Promise<SetOutcome> => {
      const { id, error } = await set({ ...input, lang });
      if (id === null) return { ok: false, error };
      for (let n = 0; ; n += 1) {
        await waitForRpcPoll(n);
        const out = setOutcome(id, await ask({ project: input.project, repo: input.repo, group: input.group }));
        if (out) return out;
      }
    },
    onSettled: (_out, _error, input) => {
      void queries.invalidateQueries({ queryKey: [...PROJECT_DATA_KEY, input.project] });
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
      return queries.invalidateQueries({ queryKey: [...HEALTH_KEY, input.project] });
    },
  });
}

/** 改本机并行额度（设置页「额度」）：带上界面语言。 */
export function useQuotaSetRpc() {
  const set = useRpcJob(quotaSetRpc);
  const lang = usePgLang();
  return useCallback((input: QuotaSetInput) => set({ ...input, lang }), [set, lang]);
}

// ---------- 设置页「通用」：本机时区、项目模板语言 ----------

/** 本机时区：设置里填的、生效的、这台机器的系统时区。 */
export function useTimezoneShow() {
  const get = useRpcJob(timezoneShowRpc);
  return useQuery({ queryKey: TIMEZONE_KEY, queryFn: () => get({}), staleTime: 0 });
}

/** 改本机时区（IANA 名或 "system"）：服务端改完已重算看板，这里重取时区和看板（日期跟着变）。 */
export function useTimezoneSet() {
  const set = useRpcJob(timezoneSetRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (timezone: string) => set({ timezone, lang }),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: TIMEZONE_KEY });
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
    },
  });
}

/** 改一个项目的模板语言：服务端改托管配置、推上、重算看板；这里重取看板（项目行的 language 从那来）。 */
export function useProjectLanguage() {
  const set = useRpcJob(projectLanguageRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: { project: string; language: "en" | "zh" }) => set({ ...input, lang }),
    onSettled: () => void queries.invalidateQueries({ queryKey: BOARD_KEY }),
  });
}

const COMMIT_MSG_KEY = ["projectgarden", "commit-msg"];

export function useProjectCommitMsgShow() {
  const get = useRpcJob(projectCommitMsgShowRpc);
  return useQuery({ queryKey: COMMIT_MSG_KEY, queryFn: () => get({}) });
}

export function useProjectCommitMsgSet() {
  const set = useRpcJob(projectCommitMsgSetRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: { project: string; mode: CommitMsgMode }) => set({ ...input, lang }),
    onSettled: async () => {
      await Promise.all([COMMIT_MSG_KEY, BOARD_KEY, PROJECT_DATA_KEY, TOOLCHAIN_KEY].map(
        (queryKey) => queries.invalidateQueries({ queryKey }),
      ));
    },
  });
}

// ---------- 设置页「通用」：并行步骤上限 ----------

/** 本机默认和各项目的并行步骤上限、进行中几步（pg 逐项目算，要一两秒）。 */
export function useLimitShow() {
  const get = useRpcJob(limitShowRpc);
  return useQuery({ queryKey: LIMIT_KEY, queryFn: () => get({}), staleTime: 0 });
}

/** 改并行步骤上限（project 为 null 是本机默认，value 为 null 是恢复）：服务端改完已重算看板，这里把看板、步详情和这份数据都重取。 */
export function useLimitSet() {
  const set = useRpcJob(limitSetRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: { project: string | null; value: number | null }) => set({ ...input, lang }),
    // 服务端回了改完重读的，先照它画，不等重取（pg 逐项目算进行中步数，要一两秒）
    onSuccess: (out) => {
      if (out.ok && out.data) queries.setQueryData(LIMIT_KEY, { data: out.data, error: null });
    },
    onSettled: (out) => {
      if (!out?.data) void queries.invalidateQueries({ queryKey: LIMIT_KEY });
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
      void queries.invalidateQueries({ queryKey: STEP_KEY });
    },
  });
}

// ---------- 工具链引导和设置页「本机工具链」 ----------

/** 客户端收到的足迹（解析过、默认值补齐）。 */
export type ToolchainStatus = ZodOutput<(typeof toolchainStatusRpc)["output"]>;
export type CleanupOptions = { purgeData: boolean; keepHooks: boolean };

/**
 * 工具链足迹（pg toolchain status）：项目页、派会话确认框、设置页共用一份，按界面语言分（pg 写的原因跟着语言）。
 * 同意过安装的主机查一次服务端会顺带补链，所以项目页隔几分钟才重取；设置页挂上就重取（staleTime 传 0）。
 */
export function useToolchainStatus(staleTime = 5 * 60_000) {
  const get = useRpcJob(toolchainStatusRpc);
  const lang = usePgLang();
  return useQuery({ queryKey: [...TOOLCHAIN_KEY, lang], queryFn: () => get({ lang }), staleTime });
}

/** 改了工具链：服务端回了改完重读的足迹就先照它画，没回再重取；看板也重取（Git 钩子、pg 的提示在那）。 */
function useToolchainChange<Input>(call: (input: Input, lang: "en" | "zh") => Promise<ToolchainStatus>) {
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => call(input, lang),
    onSuccess: (out) => {
      if (out.data) queries.setQueryData([...TOOLCHAIN_KEY, lang], out);
    },
    onSettled: (out) => {
      if (!out?.data) void queries.invalidateQueries({ queryKey: TOOLCHAIN_KEY });
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
    },
  });
}

/** 一键安装或修复：directories 不给是装检测到的全部代理目录（修复时照之前选的）。 */
export function useToolchainInstall() {
  const install = useRpcJob(toolchainInstallRpc);
  return useToolchainChange((input: { directories?: string[] }, lang) => install({ ...input, lang }));
}

/** 开关一个代理技能目录（关了记住，不再自动补链）。 */
export function useToolchainDir() {
  const dir = useRpcJob(toolchainDirRpc);
  return useToolchainChange((input: { directory: string; enabled: boolean }, lang) => dir({ ...input, lang }));
}

/** 装、清 Git 钩子：project 是那个项目，extras 是只动其他仓库（hook_repos），都不给是全部项目和其他仓库。 */
export function useToolchainHooks() {
  const hooks = useRpcJob(toolchainHooksRpc);
  return useToolchainChange((input: { project?: string; extras?: boolean; enabled: boolean }, lang) => hooks({ ...input, lang }));
}

/** 「清理或卸载」确认框打开时列的预案（pg uninstall --dry-run），每次打开、换勾选都重列，不留缓存；重列时先留着上一份免得闪。 */
export function useUninstallPlan(options: CleanupOptions, enabled: boolean) {
  const plan = useRpcJob(toolchainUninstallPlanRpc);
  const lang = usePgLang();
  return useQuery({
    queryKey: [...TOOLCHAIN_KEY, "plan", options.purgeData, options.keepHooks, lang],
    queryFn: () => plan({ ...options, lang }),
    enabled,
    staleTime: 0,
    gcTime: 0,
    placeholderData: keepPreviousData,
  });
}

/** 执行清理（pg uninstall --yes，keepHooks 留 Git 钩子）。完了换上新足迹，看板整个重取。 */
export function useToolchainCleanup() {
  const uninstall = useRpcJob(toolchainUninstallRpc);
  const lang = usePgLang();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (options: CleanupOptions) => uninstall({ ...options, lang }),
    onSuccess: (out) => {
      if (out.status.data) queries.setQueryData([...TOOLCHAIN_KEY, lang], out.status);
    },
    // 删了数据时看板、项目数据、设置都变了：插件的查询全部重取
    onSettled: () => void queries.invalidateQueries({ queryKey: ["projectgarden"] }),
  });
}
