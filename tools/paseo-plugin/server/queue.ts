// 改计划仓的写操作（想法的记改删、候选的修补删除）按项目排队一条一条跑：连着点几下时几个 pg 同时提交同一个计划仓会撞。
// 想法和候选共用一条队，同一个项目的写不管从哪个按钮来都排在一起。

/** 按键排队：前一条（成没成都算）跑完再跑这一条。 */
export function makeQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(job, job);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return run;
  };
}

/** 计划仓的写，按项目排。 */
export const planWrites = makeQueue();
