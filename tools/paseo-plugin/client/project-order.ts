// 手拖出来的项目先后在内存里的一份镜像（存在主机级设置 PROJECT_ORDER 里，shared/project-order.ts）：拖完松手立刻照它画，
// 保存在后面排队，一次存一个、后写的算数，revision 对不上（别处刚改过）重读再存，最多三次（照 client/memory.tsx useLayout）。
// 没在存、手上也没改的时候设置换了 revision（同一台宿主机上另一端拖过、插件重载）就照设置里的换掉镜像。
// 不引 react：界面那头（client/adopt.tsx useHostOrder）把 useSettings 给的交进来、照 subscribe 订；测试换成假的设置。
import { mergeProjectOrder, type ProjectOrder, sameIds } from "../shared/project-order";

type Done = unknown;
type Saved = boolean;
type Listener = () => void;

/** 设置那一头：读到了才有 values、revision。 */
export interface OrderSettings {
  status: string;
  values?: ProjectOrder;
  revision?: string;
  /** 照 revision 存整份；别处改过（revision 对不上）回 false。 */
  save(values: ProjectOrder, revision: string): Promise<Saved>;
  reload(): Promise<Done>;
}

/** revision 对不上时最多试几次、重读以后等多久（毫秒）再存（等页面拿到新的 revision）。 */
const ORDER_TRIES = 3;
const ORDER_RELOAD_MS = 50;

const realPause = (ms: number) =>
  new Promise<Done>((done) => {
    setTimeout(() => done(undefined), ms);
  });

const writable = (settings: OrderSettings | null): settings is OrderSettings & { revision: string } =>
  !!settings?.revision && (settings.status === "ready" || settings.status === "invalid");

export function createOrderStore(pause: (ms: number) => Promise<Done> = realPause) {
  /** null：设置还没读到（界面照上次排的先后顶着）。 */
  let mirror: readonly string[] | null = null;
  let settings: OrderSettings | null = null;
  /** 镜像照的是哪个 revision 的设置。 */
  let seen: string | null = null;
  /** 手上改了还没存上。 */
  let pending = false;
  let running: Promise<Done> | null = null;
  const listeners = new Set<Listener>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  async function persist() {
    while (pending) {
      pending = false;
      for (let tries = 0; tries < ORDER_TRIES; tries += 1) {
        const now = settings;
        if (!writable(now) || !mirror) {
          // 设置还不能存：等读到时（attach）再存
          pending = true;
          return;
        }
        if (await now.save({ ids: [...mirror] }, now.revision)) break;
        await now.reload();
        await pause(ORDER_RELOAD_MS);
      }
    }
  }

  function flush(): Promise<Done> {
    if (running) return running;
    running = (async () => {
      try {
        await persist();
      } finally {
        running = null;
      }
    })();
    return running;
  }

  const store = {
    /** 镜像此刻的先后；设置还没读到是 null。 */
    get: (): readonly string[] | null => mirror,
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** 交进来此刻的设置：头一次读到时载入；之后只在没在存、手上没改、revision 换了时照它换掉镜像。 */
    attach(next: OrderSettings): void {
      settings = next;
      if (next.status !== "ready" || !next.values) return;
      if (pending) {
        if (!running) void flush();
        return;
      }
      if (running || next.revision === seen) return;
      seen = next.revision ?? null;
      if (mirror && sameIds(mirror, next.values.ids)) return;
      mirror = next.values.ids;
      emit();
    },
    /** 换成新的整份先后：立刻按它画，存在后面排队。返回这一轮存完。 */
    set(ids: readonly string[]): Promise<Done> {
      if (mirror && sameIds(mirror, ids)) return running ?? Promise.resolve();
      mirror = [...ids];
      pending = true;
      emit();
      return flush();
    },
    /** 取消接入：从存的先后里拿掉，日后再接入算新项目、排末尾。 */
    remove(id: string): Promise<Done> {
      if (!mirror?.includes(id)) return running ?? Promise.resolve();
      return store.set(mirror.filter((other) => other !== id));
    },
    /** 拖完松手：交此刻看板上的整份先后，存的里面看板上暂时没有的照原处留着（shared/project-order.ts mergeProjectOrder）。 */
    drag(shownIds: readonly string[]): Promise<Done> {
      return store.set(mirror ? mergeProjectOrder(mirror, shownIds) : shownIds);
    },
  };
  return store;
}

type CreateOrderStore = typeof createOrderStore;
export type OrderStore = ReturnType<CreateOrderStore>;

export const orderStore = createOrderStore();
