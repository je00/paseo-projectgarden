// 起会话弹框和「正在派」的外部状态：放在 React 树之外，用 useSyncExternalStore 订阅。
// 开框、异步加载模型、框内换模型/权限只重绘弹框本身，不触发整张看板重渲染；每个按钮只订阅自己那一件的 busy。
// 「补充要求」框的字按点的是哪一件存在内存里（不写本地存储）：派成功清掉，取消、派失败留着，再点同一个按钮还在。
// 不引 react、react-native，离线测试直接引（tests/dispatch-store.test.mts）。
import { autoAllowed, type ClarifyMode, EXTRA_MAX, type ModelPick, type Models, type SessionReservation } from "../shared/board";
import type { Problem } from "../shared/problem";
import type { I18n } from "./i18n";
import { problemText } from "./problem";
import type { AdvanceAutoDeploy } from "./live";
import { byStepTable, type Confirm, type DispatchAsk, modelEdited, openConfirm, type PlanChoice, planChoice } from "./confirm";

type Key = string;
type Listener = () => void;
type Unsubscribe = () => void;

/** 取模型表没成：服务端回的出错、名单是空的、调用本身抛了（原话）。 */
export type LoadError = { kind: "problem"; problem: Problem } | { kind: "empty" } | { kind: "thrown"; message: string };

/** 取模型表没成的那句话（不带「没取到模型表」这类前缀）。 */
export function loadErrorText(i18n: Pick<I18n, "t">, e: LoadError): string {
  if (e.kind === "problem") return problemText(i18n, e.problem) ?? "";
  if (e.kind === "empty") return i18n.t("picker.listEmpty");
  return e.message;
}

export type ConfirmPhase =
  | { status: "loading" }
  | { status: "error"; error: LoadError }
  /** saving：勾了「同时应用到配置」点了派出，正在写配置（按钮不可点、框里不让改），写完才关框派出。 */
  | { status: "ready"; c: Confirm; table: Models; refreshing: boolean; saving?: boolean };

export interface ConfirmModal {
  ticket: number;
  ask: DispatchAsk;
  scrollable: boolean;
  phase: ConfirmPhase;
  /** 「补充要求」框里的字（模型还在取、取失败时也能写）。 */
  extra: string;
  /** 规划框里选的场景和点过的「合并后自动上线」（同样不等模型表，没点过是 null）；别的种类是 null。 */
  plan: PlanChoice | null;
  /** 归类立项框里这次点的澄清方式；没点过是 null（显示、派出用上次选的，见 clarifyChoice）。 */
  clarify: ClarifyMode | null;
  /** 「自动立项」「自动澄清」勾没勾：每次打开都不勾，只活在这一次框里，不写设置、不记上次。 */
  auto: boolean;
}

export interface DispatchResult {
  title: string;
  agentId: string | null;
  /** 读回来对不上的每一处（readback-model 等）。 */
  mismatch: Problem[];
}

export interface ModalSnapshot {
  confirmOpen: boolean;
  confirm: ConfirmModal | null;
  asking: DispatchAsk | null;
  /** 自动推进接管上线时点了「手动上线」：先提醒去看推进会话，还是直接上线。 */
  advanceDeploy: AdvanceDeployAsk | null;
  result: DispatchResult | null;
}

export interface AdvanceDeployAsk {
  ask: DispatchAsk;
  advance: AdvanceAutoDeploy;
}

/** 一次点击起会话的加载结果：用来判断能否从客户端缓存直接开成 ready，还是先画骨架。 */
export function cacheUsable(table: Models | null | undefined): table is Models {
  return Boolean(table && !table.error && table.choices.length);
}

/**
 * 缓存里是不是缺了这一步的建议（看板刚刷新出新步骤、模型缓存还是上一份的）：
 * 开工、接手的步在 steps 里没登记时返回 true，开框后后台顺手补拉一次。
 */
export function missingStep(ask: DispatchAsk, table: Models): boolean {
  return byStepTable(ask.kind) && Boolean(ask.step) && !(ask.step! in table.steps);
}

/** 补充要求的草稿按哪一件存：同一个按钮（种类、项目、需求、步、想法、候选、收件箱事项都一样；几条想法不管勾的先后）才接着用。 */
export function extraKey(ask: DispatchAsk): string {
  const ideas = ask.ideas?.length ? [...ask.ideas].sort() : null;
  return JSON.stringify([ask.kind, ask.project, ask.req ?? null, ask.step ?? null, ideas, ask.candidate ?? null, ask.inbox ?? null]);
}

/** 按钮的派发状态按整组独占键去重。不同组合即使有交集，也由服务端检查互斥。 */
export function dispatchBusyKey(reservation: SessionReservation): string {
  return JSON.stringify([...reservation.claims].sort());
}

export function createDispatchStore() {
  let tickets = 0;
  let modal: ModalSnapshot = {
    confirmOpen: false,
    confirm: null,
    asking: null,
    advanceDeploy: null,
    result: null,
  };
  const held = new Set<Key>();
  const drafts = new Map<string, string>();
  const modalListeners = new Set<Listener>();
  const busyListeners = new Set<Listener>();

  const publishModal = (next: ModalSnapshot) => {
    modal = next;
    for (const listener of [...modalListeners]) listener();
  };
  const publishBusy = () => {
    for (const listener of [...busyListeners]) listener();
  };

  return {
    modalSnapshot: (): ModalSnapshot => modal,
    subscribeModal(listener: Listener): Unsubscribe {
      modalListeners.add(listener);
      return () => {
        modalListeners.delete(listener);
      };
    },
    subscribeBusy(listener: Listener): Unsubscribe {
      busyListeners.add(listener);
      return () => {
        busyListeners.delete(listener);
      };
    },
    isBusy: (key: Key): boolean => held.has(key),
    hold(key: Key): boolean {
      if (held.has(key)) return false;
      held.add(key);
      publishBusy();
      return true;
    },
    release(key: Key): void {
      if (!held.delete(key)) return;
      publishBusy();
    },

    /** 无缓存时立刻开确认框（骨架占位），返回递增 ticket 防竞态。 */
    openLoading(ask: DispatchAsk, scrollable: boolean): number {
      const ticket = ++tickets;
      publishModal({
        ...modal,
        confirmOpen: true,
        confirm: { ticket, ask, scrollable, phase: { status: "loading" }, extra: drafts.get(extraKey(ask)) ?? "", plan: planChoice(ask), clarify: null, auto: false },
      });
      return ticket;
    },

    /** 命中缓存时立刻开 ready 确认框；refreshing 为真表示后台正在静默刷新。 */
    openReady(ask: DispatchAsk, c: Confirm, table: Models, refreshing = false): number {
      const ticket = ++tickets;
      publishModal({
        ...modal,
        confirmOpen: true,
        confirm: {
          ticket,
          ask,
          scrollable: c.scrollable,
          phase: { status: "ready", c, table, refreshing },
          extra: drafts.get(extraKey(ask)) ?? "",
          plan: planChoice(ask),
          clarify: null,
          auto: false,
        },
      });
      return ticket;
    },

    /** 异步拉取模型（及重派时的步详情）回来：过期 ticket 丢弃；用户已改选或进了选模型器时只更新 table 不覆盖选择。 */
    resolve(ticket: number, table: Models, last?: ModelPick | null): void {
      if (!modal.confirmOpen || !modal.confirm || modal.confirm.ticket !== ticket) return;
      const cur = modal.confirm;
      if (cur.phase.status === "ready") {
        const touched = modelEdited(cur.phase.c) || cur.phase.c.mode !== null || cur.phase.c.open !== null;
        const c = touched ? cur.phase.c : openConfirm(cur.ask, table, { last, scrollable: cur.scrollable });
        publishModal({
          ...modal,
          confirm: { ...cur, phase: { status: "ready", c, table, refreshing: false } },
        });
        return;
      }
      const c = openConfirm(cur.ask, table, { last, scrollable: cur.scrollable });
      publishModal({
        ...modal,
        confirm: { ...cur, phase: { status: "ready", c, table, refreshing: false } },
      });
    },

    /** 加载失败：正在骨架或出错态时框内报原因并给重试；已有缓存 ready 在屏时保留缓存，只清 refreshing。 */
    failLoad(ticket: number, error: LoadError): void {
      if (!modal.confirmOpen || !modal.confirm || modal.confirm.ticket !== ticket) return;
      const cur = modal.confirm;
      if (cur.phase.status === "ready") {
        if (!cur.phase.refreshing) return;
        publishModal({
          ...modal,
          confirm: { ...cur, phase: { ...cur.phase, refreshing: false } },
        });
        return;
      }
      publishModal({
        ...modal,
        confirm: { ...cur, phase: { status: "error", error } },
      });
    },

    /** 框内点「重试」：切回骨架并分配新 ticket。 */
    retryConfirm(): { ticket: number; ask: DispatchAsk } | null {
      if (!modal.confirmOpen || !modal.confirm) return null;
      const ticket = ++tickets;
      const ask = modal.confirm.ask;
      publishModal({
        ...modal,
        confirm: { ...modal.confirm, ticket, phase: { status: "loading" } },
      });
      return { ticket, ask };
    },

    updateConfirm(next: (c: Confirm) => Confirm): void {
      const cur = modal.confirm;
      if (!cur || cur.phase.status !== "ready" || cur.phase.saving) return;
      const updated = next(cur.phase.c);
      if (updated === cur.phase.c) return;
      publishModal({
        ...modal,
        confirm: { ...cur, phase: { ...cur.phase, c: updated } },
      });
    },

    /** 「补充要求」框里改了字：多的截到 EXTRA_MAX，草稿跟着记下（删空了不留）。 */
    setExtra(text: string): void {
      const cur = modal.confirm;
      if (!cur || !modal.confirmOpen) return;
      const extra = text.slice(0, EXTRA_MAX);
      if (extra === cur.extra) return;
      if (extra) drafts.set(extraKey(cur.ask), extra);
      else drafts.delete(extraKey(cur.ask));
      publishModal({ ...modal, confirm: { ...cur, extra } });
    },

    /** 规划框里换了场景、勾了或取消「合并后自动上线」：只改点了的那一项，没点过的「合并后自动上线」照旧跟着记下的。 */
    setPlan(patch: Partial<PlanChoice>): void {
      const cur = modal.confirm;
      if (!cur?.plan || !modal.confirmOpen) return;
      publishModal({ ...modal, confirm: { ...cur, plan: { ...cur.plan, ...patch } } });
    },

    /** 归类立项框里点了一种澄清方式（别的种类不理）。 */
    setClarify(clarify: ClarifyMode): void {
      const cur = modal.confirm;
      if (!cur || cur.ask.kind !== "group" || !modal.confirmOpen || cur.clarify === clarify) return;
      publishModal({ ...modal, confirm: { ...cur, clarify } });
    },

    /** 勾了或取消「自动立项」「自动澄清」（框里不画这个勾选框的种类不理）。 */
    setAuto(auto: boolean): void {
      const cur = modal.confirm;
      if (!cur || !autoAllowed(cur.ask.kind) || !modal.confirmOpen || cur.auto === auto) return;
      publishModal({ ...modal, confirm: { ...cur, auto } });
    },

    /** 派成功了：这一件的补充要求清掉，下次打开是空的。 */
    dropExtra(ask: DispatchAsk): void {
      drafts.delete(extraKey(ask));
    },

    /** 派出去的会话刚起就出错了（之前已按成功清掉）：字放回去，这一件没另写新的才放。 */
    restoreExtra(ask: DispatchAsk, text: string): void {
      const key = extraKey(ask);
      if (text && !drafts.has(key)) drafts.set(key, text.slice(0, EXTRA_MAX));
    },

    /** 派出前写配置：开始时标上（按钮不可点、框里不让改），没写成时放开、留在框里。 */
    setSaving(saving: boolean): void {
      const cur = modal.confirm;
      if (!cur || cur.phase.status !== "ready" || Boolean(cur.phase.saving) === saving) return;
      publishModal({ ...modal, confirm: { ...cur, phase: { ...cur.phase, saving } } });
    },

    /** 还开着 ticket 那一次的框：写配置期间关了框（或换了一件）就不派了。 */
    stillOpen(ticket: number): boolean {
      return modal.confirmOpen && modal.confirm?.ticket === ticket;
    },

    /** 关上确认框：作废在途 ticket；保留 confirm 内容供宿主淡出时不闪白。 */
    closeConfirm(): void {
      tickets += 1;
      if (!modal.confirmOpen) return;
      publishModal({ ...modal, confirmOpen: false });
    },

    openAsking(ask: DispatchAsk): void {
      publishModal({ ...modal, asking: ask });
    },

    closeAsking(): void {
      if (modal.asking === null) return;
      publishModal({ ...modal, asking: null });
    },

    openAdvanceDeploy(ask: DispatchAsk, advance: AdvanceAutoDeploy): void {
      publishModal({ ...modal, advanceDeploy: { ask, advance } });
    },

    closeAdvanceDeploy(): void {
      if (modal.advanceDeploy === null) return;
      publishModal({ ...modal, advanceDeploy: null });
    },

    openResult(result: DispatchResult): void {
      publishModal({ ...modal, result });
    },

    closeResult(): void {
      if (modal.result === null) return;
      publishModal({ ...modal, result: null });
    },

    /** 页面卸载时作废在途请求。 */
    dispose(): void {
      tickets += 1;
    },
  };
}

type CreateDispatchStore = typeof createDispatchStore;
export type DispatchStore = ReturnType<CreateDispatchStore>;
