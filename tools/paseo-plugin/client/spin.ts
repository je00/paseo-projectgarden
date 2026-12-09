// 手机原生端插件里所有转圈共用的一个时钟（网页端走 client/web.ts attachSharedSpin，钉在宿主的时间轴上）：
// 有转圈挂着（引用数 0 → 1）才开转、全卸了（1 → 0）就停，系统开了「减弱动态效果」停着、关了再转，大家转的是同一个值，同相。
// 怎么转、怎么听「减弱动态效果」由 driver 给（client/parts.tsx 用 Animated 和 AccessibilityInfo）。不引 react-native，离线测试直接引。

export interface SpinDriver {
  start(): void;
  stop(): void;
  /** 开始听「减弱动态效果」（开着 still 为真），返回不听了的函数：有转圈挂着时才听。 */
  watch(set: (still: boolean) => void): () => void;
}

export function createSpinClock(driver: SpinDriver) {
  let users = 0;
  let still = false;
  let on = false;
  let unwatch: (() => void) | null = null;
  const sync = () => {
    const want = users > 0 && !still;
    if (want === on) return;
    on = want;
    if (want) driver.start();
    else driver.stop();
  };
  const setStill = (next: boolean) => {
    still = next;
    sync();
  };
  return {
    /** 挂上一个转圈，返回卸下的函数（多调无妨）。 */
    retain(): () => void {
      users++;
      if (users === 1) unwatch = driver.watch(setStill);
      sync();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        users--;
        if (users === 0) {
          unwatch?.();
          unwatch = null;
        }
        sync();
      };
    },
    /** 此刻在不在转（给测试看）。 */
    spinning: () => on,
  };
}
