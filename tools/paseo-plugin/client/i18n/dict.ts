// 整本词典：一个命名空间一个文件，英文是母版，中文同键。新加命名空间在这里登记一次。
import common from "./common";
import nav from "./nav";
import general from "./general";
import problem from "./problem";
import overview from "./overview";
import project from "./project";
import requirement from "./requirement";
import step from "./step";
import parts from "./parts";
import projectdata from "./projectdata";
import health from "./health";
import quota from "./quota";
import dispatch from "./dispatch";
import confirm from "./confirm";
import picker from "./picker";
import modelpicker from "./modelpicker";
import models from "./models";
import sync from "./sync";
import how from "./how";
import memory from "./memory";
import hover from "./hover";
import sections from "./sections";
import shared from "./shared";
import inbox from "./inbox";
import ideas from "./ideas";
import triage from "./triage";
import graph from "./graph";
import toolchain from "./toolchain";
import hosttools from "./hosttools";
import adopt from "./adopt";
import questions from "./questions";
import attachments from "./attachments";
import search from "./search";
import type { Mirror } from "./mirror";

export const en = {
  common: common.en,
  nav: nav.en,
  general: general.en,
  problem: problem.en,
  overview: overview.en,
  project: project.en,
  requirement: requirement.en,
  step: step.en,
  parts: parts.en,
  projectdata: projectdata.en,
  health: health.en,
  quota: quota.en,
  dispatch: dispatch.en,
  confirm: confirm.en,
  picker: picker.en,
  modelpicker: modelpicker.en,
  models: models.en,
  sync: sync.en,
  how: how.en,
  memory: memory.en,
  hover: hover.en,
  sections: sections.en,
  shared: shared.en,
  inbox: inbox.en,
  ideas: ideas.en,
  triage: triage.en,
  graph: graph.en,
  toolchain: toolchain.en,
  hosttools: hosttools.en,
  adopt: adopt.en,
  questions: questions.en,
  attachments: attachments.en,
  search: search.en,
};

export type En = typeof en;

export const zh: Mirror<En> = {
  common: common.zh,
  nav: nav.zh,
  general: general.zh,
  problem: problem.zh,
  overview: overview.zh,
  project: project.zh,
  requirement: requirement.zh,
  step: step.zh,
  parts: parts.zh,
  projectdata: projectdata.zh,
  health: health.zh,
  quota: quota.zh,
  dispatch: dispatch.zh,
  confirm: confirm.zh,
  picker: picker.zh,
  modelpicker: modelpicker.zh,
  models: models.zh,
  sync: sync.zh,
  how: how.zh,
  memory: memory.zh,
  hover: hover.zh,
  sections: sections.zh,
  shared: shared.zh,
  inbox: inbox.zh,
  ideas: ideas.zh,
  triage: triage.zh,
  graph: graph.zh,
  toolchain: toolchain.zh,
  hosttools: hosttools.zh,
  adopt: adopt.zh,
  questions: questions.zh,
  attachments: attachments.zh,
  search: search.zh,
};
