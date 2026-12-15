// 步骤栏头「删除」没填原因时交给 pg 的理由（--why，记进计划仓的提交说明），按项目语言出（server/step-rm.ts）。
import type { ProjectLang } from "./lang";

export const STEP_RM_WHY: Record<ProjectLang, string> = {
  zh: "项目负责人在看板上删除了这一步",
  en: "The Owner deleted this step on the board",
};
