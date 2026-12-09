// 候选页「修补」「删除」交给 pg 的理由（--why，记进计划仓的提交说明），按项目语言出（server/triage.ts）。
import type { ProjectLang } from "./lang";

export interface TriageWords {
  fix: string;
  delete: string;
}

export const TRIAGE_WORDS: Record<ProjectLang, TriageWords> = {
  zh: { fix: "项目负责人在看板上点了「修补」", delete: "项目负责人在看板上点了「删除」" },
  en: { fix: "The Owner chose Fix on the board", delete: "The Owner chose Delete on the board" },
};
