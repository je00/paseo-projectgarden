// 需求详情、步骤详情停在哪个标签：全看板共用一份，换需求、换步、换项目、关了再开、路过没标签的视图都还停在上回点的那个。
// 只记在这次运行的内存里，不进设备级设置（shared/layout.ts BOARD_LAYOUT）：重开应用、重载插件回到默认。
// 读不写：没标签的视图（还没拆步骤的需求、零碎修补这些单子）画的时候只读，不会把记着的改掉；只有点标签（或点进度条那一段）才写。
// React 那头的钩子在 client/memory.tsx useStickyTab。

type Listener = () => void;

export function createStickyTabs() {
  const tabs = new Map<string, string>();
  const listeners = new Set<Listener>();
  return {
    /** scope 上次点的标签，没点过给 fallback；只读，不记。 */
    get<T extends string>(scope: string, fallback: T): T {
      return (tabs.get(scope) as T | undefined) ?? fallback;
    },
    /** 记下 scope 点的标签；跟记着的一样就不吵订阅的。 */
    set(scope: string, tab: string): void {
      if (tabs.get(scope) === tab) return;
      tabs.set(scope, tab);
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const stickyTabs = createStickyTabs();
