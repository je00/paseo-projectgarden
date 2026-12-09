// 在 Paseo 里新加的项目：客户端入口层（index.client.tsx）订阅 paseo.projects，认出新项目后弹轻提示或自动接入。
// 订阅来的事件分不出「新增」和「改名、换图标」，拿已知编号对比（步「侧栏接入重构、进度条移位与引导界面」探路结论）：
// 先订阅、把事件缓冲起来，等 list() 回来播种已知编号再处理；list() 失败丢掉缓冲，一条都不当新的，等下次重连；
// 重连（事件的 generation 换了）重新播种，断开期间加的只进已知编号，不弹提示、不自动接入，它们照常出现在「其他 Paseo 项目」里。
// 非 Git 目录后来 git init 是同一个编号的 upsert，不算新的。移除后加回同一目录会换编号，再当一次新的：弹之前看候选里忽略没有，自动接入由服务端再核一遍。
// 不引 react、react-native，离线测试直接引。
import type { Problem } from "../shared/problem";
import type { Candidate } from "../shared/sync";

// 尖括号里不写小写的类型名：scripts/check 的界面扫描会当成网页标签
type ProjectId = string;
type Nothing = void;
type Flag = boolean;

export interface PaseoProjectLike {
  projectId: string;
  projectDisplayName: string;
  projectRootPath: string;
}

export type ProjectEvent =
  | { kind: "upsert"; project: PaseoProjectLike; generation?: string }
  | { kind: "remove"; projectId: string; generation?: string };

export interface ProjectSource {
  list(): Promise<{ projects: readonly PaseoProjectLike[] }>;
  subscribe(handler: (event: ProjectEvent) => void): () => void;
}

/** onNew：已知编号之外的 upsert；onChange：每来一条事件都叫（改名、移除、新增，让界面重取候选）。 */
export function watchProjects(source: ProjectSource, onNew: (project: PaseoProjectLike) => void, onChange: () => void): () => void {
  let known: Set<ProjectId> | null = null;
  let failed = false;
  let buffer: ProjectEvent[] = [];
  let generation: string | undefined;
  let token = 0;
  let stopped = false;

  const handle = (event: ProjectEvent) => {
    if (event.kind === "remove") known?.delete(event.projectId);
    else if (known && !known.has(event.project.projectId)) {
      known.add(event.project.projectId);
      onNew(event.project);
    }
  };

  const seed = () => {
    known = null;
    failed = false;
    const mine = ++token;
    source.list().then(
      ({ projects }) => {
        if (stopped || mine !== token) return;
        known = new Set(projects.map((p) => p.projectId));
        const pending = buffer;
        buffer = [];
        for (const event of pending) handle(event);
      },
      () => {
        if (stopped || mine !== token) return;
        buffer = [];
        failed = true;
      },
    );
  };

  const unsubscribe = source.subscribe((event) => {
    if (stopped) return;
    onChange();
    if (event.generation !== undefined && generation !== undefined && event.generation !== generation) {
      generation = event.generation;
      buffer = [event];
      seed();
      return;
    }
    if (event.generation !== undefined) generation = event.generation;
    if (failed) return;
    if (known) handle(event);
    else buffer.push(event);
  });
  seed();
  return () => {
    stopped = true;
    unsubscribe();
  };
}

// ---------- 认出新项目以后 ----------

/** 自动接入的结果，由一直挂着的组件弹轻提示（入口层拿不到 useToast）。 */
type NoticeBody =
  | { kind: "adopted"; name: string; project: string | null }
  | { kind: "failed"; name: string; problem: Problem | null; reason: string | null };
export type ArrivalNotice = NoticeBody & { id: number };

export interface ArrivalState {
  /** 顶栏下面轻提示条要提的新项目，先来的在前。 */
  banners: readonly Candidate[];
  notices: readonly ArrivalNotice[];
  /** Paseo 的项目每变一次加一，界面照它重取候选。 */
  rev: number;
}

export interface ArrivalCalls {
  candidates(): Promise<{ projects: readonly Candidate[] }>;
  autoAdopt(): Promise<Flag>;
  /** 照 projects.adopt 的回复（auto 为真，服务端再核一遍开关、种类和忽略名单）。 */
  adopt(projectId: string): Promise<{ ok: boolean; skipped: boolean; name: string | null; project: string | null; error: Problem | null }>;
}

export interface Arrivals {
  get(): ArrivalState;
  subscribe(listener: () => void): () => void;
  /** 有项目变了（index.client.tsx 交给 watchProjects 的 onChange）。 */
  changed(): void;
  /** 认出一个新项目：没接入、没忽略的，开了自动接入且是 Git 项目就自动接，不然弹轻提示。 */
  arrive(project: PaseoProjectLike): Promise<Nothing>;
  /** 接入、忽略了（或不想再看）：收起这个项目的提示条。 */
  dismiss(projectId: string): void;
  /** 弹过的轻提示拿走（只弹一次）。 */
  take(): ArrivalNotice[];
}

export function createArrivals(calls: ArrivalCalls): Arrivals {
  let state: ArrivalState = { banners: [], notices: [], rev: 0 };
  let seq = 0;
  const listeners = new Set<() => void>();
  const set = (next: ArrivalState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const notify = (notice: NoticeBody) => set({ ...state, notices: [...state.notices, { ...notice, id: ++seq }], rev: state.rev + 1 });
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    changed: () => set({ ...state, rev: state.rev + 1 }),
    async arrive(project) {
      let candidate: Candidate | undefined;
      try {
        candidate = (await calls.candidates()).projects.find((c) => c.projectId === project.projectId);
      } catch {
        return;
      }
      if (!candidate || candidate.ignored) return;
      if (candidate.kind === "git" && (await calls.autoAdopt().catch(() => false))) {
        let result: Awaited<ReturnType<ArrivalCalls["adopt"]>>;
        try {
          result = await calls.adopt(candidate.projectId);
        } catch (caught) {
          return notify({ kind: "failed", name: candidate.name, problem: null, reason: caught instanceof Error ? caught.message : String(caught) });
        }
        const name = result.name ?? candidate.name;
        if (result.ok && !result.skipped) return notify({ kind: "adopted", name, project: result.project });
        if (!result.ok) return notify({ kind: "failed", name, problem: result.error, reason: null });
        // 服务端跳过（开关刚关、刚被忽略或已接入）：照常提示，由界面按最新候选决定画不画
      }
      if (state.banners.some((b) => b.projectId === candidate.projectId)) return;
      set({ ...state, banners: [...state.banners, candidate], rev: state.rev + 1 });
    },
    dismiss(projectId) {
      if (!state.banners.some((b) => b.projectId === projectId)) return;
      set({ ...state, banners: state.banners.filter((b) => b.projectId !== projectId) });
    },
    take() {
      if (!state.notices.length) return [];
      const taken = [...state.notices];
      set({ ...state, notices: [] });
      return taken;
    },
  };
}
