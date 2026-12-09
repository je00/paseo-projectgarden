// 候选页（client/triage.tsx）不碰界面的那部分：「待决策」的「修补」「删除」点了先从界面上收掉这一条，等 pg 写完、看板重取回来
// 再撤掉这一下；写没成当场放回来、交回原因给界面提示（照想法那套，client/ideas-store.ts settleWrite）。还有两组各画哪几条、
// 「其他」分区候选那一行写的两个数，栏头按钮画哪个。不引 react、react-native，离线测试直接引（tests/triage.test.mts）。
import type { CandidateRow, ProjectDetail } from "../shared/board";
import type { Problem } from "../shared/problem";
import type { CandidateAct } from "../shared/triage";
import { type Done, settleWrite } from "./ideas-store";
import type { WriteFailure } from "./problem";

/** 「项目/候选短名」（类型参数用别名：插件检查把小写开头的尖括号当网页写法）。 */
type Slot = string;

/** 调服务端的写操作和重取看板，界面从 client/data.ts useTriageCalls 拿，测试换成假的。 */
export interface TriageCalls {
  act(input: { project: string; step: string; act: CandidateAct }): Promise<{ ok: boolean; error: Problem | null }>;
  /** 重取看板，等它回来。 */
  refresh(): Promise<Done>;
}

const slot = (project: string, step: string): Slot => `${project}/${step}`;

type Listener = () => void;

export function createTriageStore() {
  let hidden: ReadonlySet<Slot> = new Set();
  const listeners = new Set<Listener>();
  const set = (next: ReadonlySet<Slot>) => {
    hidden = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    /** 点过「修补」「删除」、还在等 pg 和看板重取的：「项目/候选短名」。 */
    get: (): ReadonlySet<Slot> => hidden,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** 修补、删除：直接办，不确认。 */
    act(calls: TriageCalls, project: string, step: string, act: CandidateAct): Promise<WriteFailure | null> {
      const at = slot(project, step);
      set(new Set(hidden).add(at));
      const undo = () => {
        const next = new Set(hidden);
        next.delete(at);
        set(next);
      };
      return settleWrite(() => calls.act({ project, step, act }), undo, () => calls.refresh(), "candidate-write-failed");
    },
  };
}

type CreateTriageStore = typeof createTriageStore;
export type TriageStore = ReturnType<CreateTriageStore>;

export const triageStore = createTriageStore();

export interface ShownGroups {
  needsTriage: CandidateRow[];
  needsDecision: CandidateRow[];
}

/** 一个项目此刻画的两组：点过修补、删除还在等的不画。 */
export function shownGroups(detail: Pick<ProjectDetail, "candidate_triage"> | undefined, hidden: ReadonlySet<Slot>, project: string): ShownGroups {
  const keep = (rows: readonly CandidateRow[]) => rows.filter((row) => !hidden.has(slot(project, row.step)));
  return {
    needsTriage: keep(detail?.candidate_triage.needs_triage ?? []),
    needsDecision: keep(detail?.candidate_triage.needs_decision ?? []),
  };
}

/** 栏头按钮：triage「分流」、retriage「重新分流」、busy「分流中」，null 不画。 */
export type TriageButtonState = "triage" | "retriage" | "busy" | null;

/**
 * 分流会话在跑画「分流中」；有待分流画「分流」；没有待分流、待决策里还有没在立项的画「重新分流」；都没有不画
 * （服务端 findTarget 照同一条拦）。promoting 是正在立项的候选短名。
 */
export function triageButton(running: boolean, groups: ShownGroups, promoting: ReadonlySet<Slot>): TriageButtonState {
  if (running) return "busy";
  if (groups.needsTriage.length) return "triage";
  return groups.needsDecision.some((row) => !promoting.has(row.step)) ? "retriage" : null;
}
