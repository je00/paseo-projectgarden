import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { getBoard, getStep, startRefreshing } from "./server/board";
import { ideaDeps, ideaHandlers } from "./server/ideas";
import { triageDeps, triageHandlers } from "./server/triage";
import { reqRmDeps, reqRmHandlers } from "./server/req-rm";
import { stepRmHandlers } from "./server/step-rm";
import { inboxDeps, inboxHandlers } from "./server/inbox";
import { dispatch, findReply, getModels, reopenAdvance, watchDispatch } from "./server/dispatch";
import { getProjectData } from "./server/data";
import { attachmentDeps, attachmentHandlers } from "./server/attachments";
import { rpcJobs } from "./server/rpc";
import { handleHealthMeasure, handleHealthMeasureState, handleHealthSet, handleHealthSetState, handleHealthShow } from "./server/health";
import { handleLimitSet, handleLimitShow } from "./server/limit";
import { handleIconBytes, handleIconList } from "./server/icons";
import { startProjectRefresh } from "./server/refresh";
import { forgetModelListSync, getModelTable, setModelCell, syncAtStart, syncOnRefresh } from "./server/models";
import { handleQuotaSet, handleQuotaShow } from "./server/quota";
import { startRenaming } from "./server/rename";
import { registerPlannerTools } from "./server/planner-tools";
import { registerQuestions } from "./server/questions";
import { handleProjectCommitMsgSet, handleProjectCommitMsgShow, handleProjectLanguage, handleTimezoneSet, handleTimezoneShow } from "./server/settings";
import {
  handleAdopt, handleAutoAdopt, handleCandidates, handleDetach, handleIgnore, handleRestore,
  handleSyncDefault, handleSyncPush, handleSyncSet,
} from "./server/sync";
import {
  boardRpc,
  dispatchRpc,
  dispatchWatchRpc,
  GROUP_CLARIFY,
  modelsRpc,
  PLAN_AUTO_DEPLOY,
  inboxDoneRpc,
  inboxEditRpc,
  inboxReopenRpc,
  inboxRespondRpc,
  projectDataRpc,
  reopenAdvanceRpc,
  replyRpc,
  stepRpc,
} from "./shared/board";
import { ideaAddRpc, ideaEditRpc, ideaOrderRpc, ideaRmRpc } from "./shared/ideas";
import { attachmentBytesRpc, attachmentFetchRpc, attachmentMaterializeRpc, attachmentStatusRpc, attachmentTextRpc } from "./shared/attachments";
import { candidateActRpc } from "./shared/triage";
import { reqRmPreviewRpc, reqRmRpc } from "./shared/req-rm";
import { stepRmPreviewRpc, stepRmRpc } from "./shared/step-rm";
import { modelSetRpc, modelTableRpc } from "./shared/models";
import { DISPATCH_MODES } from "./shared/modes";
import { healthMeasureRpc, healthMeasureStateRpc, healthSetRpc, healthSetStateRpc, healthShowRpc } from "./shared/health";
import { iconBytesRpc, iconListRpc } from "./shared/icons";
import { limitSetRpc, limitShowRpc } from "./shared/limit";
import { PROJECT_ORDER } from "./shared/project-order";
import { quotaSetRpc, quotaShowRpc } from "./shared/quota";
import { projectCommitMsgSetRpc, projectCommitMsgShowRpc, projectLanguageRpc, timezoneSetRpc, timezoneShowRpc } from "./shared/settings";
import { adoptRpc, autoAdoptRpc, candidatesRpc, detachRpc, ignoreRpc, restoreRpc, syncDefaultRpc, syncPushRpc, syncSetRpc } from "./shared/sync";
import { provideModeSettings } from "./server/modes";
import { agentPgEnv, toolchainHandlers } from "./server/toolchain";
import {
  TOOLCHAIN_GUIDE, toolchainDirRpc, toolchainHooksRpc, toolchainInstallRpc, toolchainStatusRpc,
  toolchainUninstallPlanRpc, toolchainUninstallRpc,
} from "./shared/toolchain";

export default function contribute(server: PluginServerContext) {
  const jobs = rpcJobs(server);
  const questions = registerQuestions(server, jobs);
  const planner = registerPlannerTools(server);
  const hostPaseo = (server as { paseo?: PluginHandlerContext["paseo"] }).paseo;
  if (hostPaseo) {
    questions.setPaseo(hostPaseo);
    planner.setPaseo(hostPaseo);
  }
  // 设置「模型表」页上选的「派出去用哪个模式」，起会话时读
  provideModeSettings(server.registerSettings(DISPATCH_MODES));
  // 澄清方式、各项目自动部署开关与时机由客户端读写，登记后各设备共用主机设置。
  server.registerSettings(GROUP_CLARIFY);
  server.registerSettings(PLAN_AUTO_DEPLOY);
  // 手拖出来的项目先后：只在客户端读写（client/adopt.tsx useHostOrder），同一台宿主机上各端共用一份
  server.registerSettings(PROJECT_ORDER);
  jobs.handle(boardRpc, (input, { paseo }) => {
    questions.setPaseo(paseo);
    planner.setPaseo(paseo);
    return getBoard(input);
  });
  jobs.handle(stepRpc, getStep);
  // 收件箱的答复、办完、修改、撤回：只写计划仓、刷新看板，不起会话、不发消息
  const inbox = inboxHandlers(inboxDeps);
  jobs.handle(inboxRespondRpc, inbox.respond);
  jobs.handle(inboxDoneRpc, inbox.done);
  jobs.handle(inboxEditRpc, inbox.edit);
  jobs.handle(inboxReopenRpc, inbox.reopen);
  // 想法的记、改、删、存先后：一样只写计划仓；立项、归类立项走下面的起会话（promote、group）
  const ideas = ideaHandlers(ideaDeps);
  jobs.handle(ideaAddRpc, ideas.add);
  jobs.handle(ideaEditRpc, ideas.edit);
  jobs.handle(ideaRmRpc, ideas.rm);
  jobs.handle(ideaOrderRpc, ideas.order);
  // 候选页「待决策」的修补、删除：一样只写计划仓；立项、分流走下面的起会话（promote、triage）
  jobs.handle(candidateActRpc, triageHandlers(triageDeps).act);
  // 需求栏头的「删除」：预览只读；确认后一样只写计划仓，不归档还开着的规划会话
  const reqRm = reqRmHandlers(reqRmDeps);
  jobs.handle(reqRmPreviewRpc, reqRm.preview);
  jobs.handle(reqRmRpc, reqRm.rm);
  const stepRm = stepRmHandlers(reqRmDeps);
  jobs.handle(stepRmPreviewRpc, stepRm.preview);
  jobs.handle(stepRmRpc, stepRm.rm);
  jobs.handle(modelsRpc, getModels);
  jobs.handle(dispatchRpc, dispatch);
  jobs.handle(reopenAdvanceRpc, reopenAdvance);
  server.handle(dispatchWatchRpc, watchDispatch);
  jobs.handle(replyRpc, findReply);
  jobs.handle(projectDataRpc, getProjectData);
  // 附件只读预览：查状态、取文字、把字节读进内存、导出只读副本都走任务；凭票取字节只读内存，直接回（字节包不进任务的结果）
  const attachments = attachmentHandlers(attachmentDeps);
  jobs.handle(attachmentStatusRpc, attachments.status);
  jobs.handle(attachmentTextRpc, attachments.text);
  jobs.handle(attachmentFetchRpc, attachments.fetch);
  jobs.handle(attachmentMaterializeRpc, attachments.materialize);
  server.handle(attachmentBytesRpc, attachments.bytes);
  jobs.handle(modelTableRpc, getModelTable);
  jobs.handle(modelSetRpc, setModelCell);
  // 计划同步（三档目标、立即同步、私有仓默认开）和接入项目，都调 pg
  jobs.handle(syncSetRpc, handleSyncSet);
  jobs.handle(syncPushRpc, handleSyncPush);
  jobs.handle(syncDefaultRpc, handleSyncDefault);
  jobs.handle(candidatesRpc, handleCandidates);
  jobs.handle(adoptRpc, handleAdopt);
  jobs.handle(ignoreRpc, handleIgnore);
  jobs.handle(restoreRpc, handleRestore);
  jobs.handle(detachRpc, handleDetach);
  jobs.handle(autoAdoptRpc, handleAutoAdopt);
  // 测试健康：设置页读写各项目的总开关、档、预算，都调 pg health；改设置、补测起了就回，界面轮询状态
  jobs.handle(healthShowRpc, handleHealthShow);
  server.handle(healthSetRpc, handleHealthSet);
  server.handle(healthSetStateRpc, handleHealthSetState);
  jobs.handle(healthMeasureRpc, handleHealthMeasure);
  server.handle(healthMeasureStateRpc, handleHealthMeasureState);
  jobs.handle(quotaShowRpc, handleQuotaShow);
  jobs.handle(quotaSetRpc, handleQuotaSet);
  // 设置页「通用」：本机时区（pg timezone）、项目模板语言（改托管配置的 language 再 pg plan push）；改完都马上重算看板
  jobs.handle(timezoneShowRpc, handleTimezoneShow);
  jobs.handle(timezoneSetRpc, handleTimezoneSet);
  jobs.handle(projectLanguageRpc, handleProjectLanguage);
  jobs.handle(projectCommitMsgShowRpc, handleProjectCommitMsgShow);
  jobs.handle(projectCommitMsgSetRpc, handleProjectCommitMsgSet);
  // 设置页「通用」：并行步骤上限（pg limit），改完马上重算看板，满槽的阻塞跟着变
  jobs.handle(limitShowRpc, handleLimitShow);
  jobs.handle(limitSetRpc, handleLimitSet);
  // 项目小图标（跟 Paseo 会话栏同一个）：清单带指纹，字节按「项目 + 指纹」取；左栏收展和选中记忆是设备级设置，只在客户端用，这里不注册
  jobs.handle(iconListRpc, handleIconList);
  jobs.handle(iconBytesRpc, handleIconBytes);
  server.registerSettings(TOOLCHAIN_GUIDE);
  const toolchain = toolchainHandlers();
  jobs.handle(toolchainStatusRpc, toolchain.status);
  jobs.handle(toolchainInstallRpc, async (input) => {
    const status = await toolchain.install(input);
    if (!status.error) void syncAtStart();
    return status;
  });
  jobs.handle(toolchainDirRpc, toolchain.dir);
  jobs.handle(toolchainHooksRpc, toolchain.hooks);
  jobs.handle(toolchainUninstallPlanRpc, toolchain.uninstallPlan);
  jobs.handle(toolchainUninstallRpc, async (input) => {
    const result = await toolchain.uninstall(input);
    if (result.data?.removed.some((entry) => entry.kind === "plugin-data")) forgetModelListSync();
    return result;
  });
  // 同意过的主机先刷新工具链，模型清单只在同意或接入项目后交给 pg。
  void toolchain.start().then(() => syncAtStart());
  // 四层数据每分钟重算；每 2 分钟给每个项目跑一轮 pg refresh（取远端、检查代码健康，网页看板删了以后就靠它）
  const removePgPathHook = process.platform === "win32" ? server.addHook("agent.open.before", async ({ request }) => {
    const env = await agentPgEnv(request.env);
    if (env) return { ...request, env };
  }) : undefined;
  const stops = [
    jobs.stop, planner.stop, startRefreshing(questions.reconcile),
    startRenaming(), startProjectRefresh(syncOnRefresh), questions.stop,
  ];
  return () => {
    removePgPathHook?.();
    stops.forEach((stop) => stop());
  };
}
