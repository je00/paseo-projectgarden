// 「项目」页的布局偏好（shared/layout.ts BOARD_LAYOUT）在内存里的那一份和怎么存（client/memory.tsx useLayout 用）。
// 不引 react、react-native，离线测试直接引（tests/idea-entry.test.mts）。
import { type BoardLayout, DEFAULT_LAYOUT } from "../shared/layout";

type Done = unknown;
type Saved = boolean;
type Listener = () => void;

/** 设置那一头（memory.tsx 把 useSettings(BOARD_LAYOUT) 给的交进来，测试换成假的）：读到了才有 revision。 */
export interface LayoutSettings {
  status: string;
  values?: BoardLayout;
  revision?: string;
  /** 照 revision 存整份；别处改过（revision 对不上）回 false。 */
  save(values: BoardLayout, revision: string): Promise<Saved>;
  reload(): Promise<Done>;
}

/** 存的时候别处改过（revision 对不上）：重读再存，最多几次。 */
const LAYOUT_TRIES = 3;
/** 存完、重读完等页面拿到新 revision 最多等多久（毫秒）：一直没等到（看板页都关了）就照手上那份接着来。 */
export const LAYOUT_REVISION_MS = 1000;

const realPause = (ms: number) =>
  new Promise<Done>((done) => {
    setTimeout(() => done(undefined), ms);
  });

const same = (a: BoardLayout, b: BoardLayout) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 布局偏好：界面照内存里这一份画，改了立刻告诉所有用它的地方（几份看板页、侧栏、项目先后、提示过的项目），保存在后面排队，
 * 后改的算数。设置只在头一次读到时载入。存一次要等页面拿到存完的新 revision 再存下一次：拿旧 revision 存，宿主当成别处改过、拒掉。
 */
export function createLayoutStore(wait: (ms: number) => Promise<Done> = realPause) {
  let mirror: BoardLayout | null = null;
  let settings: LayoutSettings | null = null;
  let running = false;
  let again = false;
  /** 改过几次（界面订阅用：换了就重画）。 */
  let changes = 0;
  const listeners = new Set<Listener>();
  const waiters = new Set<Listener>();
  const emit = () => {
    changes += 1;
    for (const listener of [...listeners]) listener();
  };
  const usable = (now: LayoutSettings | null): now is LayoutSettings & { revision: string } =>
    !!now?.revision && (now.status === "ready" || now.status === "invalid");
  /** 头一次读到就载入（不通知：此刻在画的都照这份画）。 */
  const load = (now: LayoutSettings): boolean => {
    if (mirror || now.status !== "ready" || !now.values) return false;
    mirror = now.values;
    return true;
  };
  /** 等交来的 revision 不再是 before，最多等 LAYOUT_REVISION_MS。 */
  const revisionAfter = (before: string) =>
    new Promise<Done>((done) => {
      const check = () => {
        if (settings?.revision === before) return;
        waiters.delete(check);
        done(undefined);
      };
      waiters.add(check);
      check();
      void wait(LAYOUT_REVISION_MS).then(() => {
        waiters.delete(check);
        done(undefined);
      });
    });
  async function persist() {
    for (let tries = 0; tries < LAYOUT_TRIES; tries += 1) {
      const now = settings;
      const values = mirror;
      if (!values || !usable(now)) return;
      // 跟存着的一样（宿主存同样的字 revision 不变，等不到新的）就不存
      if (now.status === "ready" && now.values && same(now.values, values)) return;
      if (await now.save(values, now.revision)) {
        await revisionAfter(now.revision);
        return;
      }
      await now.reload();
      await revisionAfter(now.revision);
    }
  }
  async function flush() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await persist();
      } while (again);
    } finally {
      running = false;
    }
  }
  return {
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => changes,
    /** 此刻的那一份：内存里还没有、设置读到了就载入；还没读到（或读出错）是 null。 */
    read(now: LayoutSettings): BoardLayout | null {
      load(now);
      return mirror;
    },
    /** 交来此刻的设置（每次画完都交）：存的时候照它的 revision；等新 revision 的存盘接着走。 */
    attach(next: LayoutSettings) {
      settings = next;
      if (load(next)) emit();
      for (const waiter of [...waiters]) waiter();
    },
    /** 改一下：跟当前一样就不动；改了马上通知、排着存。 */
    update(change: (now: BoardLayout) => BoardLayout) {
      const now = mirror ?? DEFAULT_LAYOUT;
      const next = change(now);
      if (same(now, next)) return;
      mirror = next;
      emit();
      void flush();
    },
  };
}

type CreateLayoutStore = typeof createLayoutStore;
export type LayoutStore = ReturnType<CreateLayoutStore>;

/** 几份看板页、侧栏进行中菜单、项目先后、对账提醒共用的一份。 */
export const layoutStore = createLayoutStore();
