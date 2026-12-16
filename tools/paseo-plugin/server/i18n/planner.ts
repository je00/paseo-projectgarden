import type { AutoDeployTiming } from "../../shared/board";
import type { Problem } from "../../shared/problem";
import type { ProjectLang } from "./lang";

export type TurnFact = "merged" | "paused" | "waiting" | "claimed" | "unclaimed" | "unreadable" | "archived" | "deploy" | "deploy-waiting" | "deploy-archived";

const facts: Record<ProjectLang, Record<TurnFact, string>> = {
  zh: {
    merged: "已合并",
    paused: "已暂停",
    waiting: "会话在等批准",
    claimed: "步骤还占着位子，会话结束了一个回合",
    unclaimed: "会话结束了一个回合，当前没有领步记录",
    unreadable: "会话结束了一个回合，当前看板上读不到步骤状态",
    deploy: "上线会话结束了一个回合，请核对上线结果",
    "deploy-waiting": "上线会话在等批准",
    archived: "会话已被归档",
    "deploy-archived": "上线会话已被归档",
  },
  en: {
    merged: "merged",
    paused: "paused",
    waiting: "the session is waiting for approval",
    claimed: "the step still holds a seat and the session ended a turn",
    unclaimed: "the session ended a turn and there is no current claim",
    unreadable: "the session ended a turn and the step status is unavailable",
    deploy: "the deploy session ended a turn. Check the deployment result",
    "deploy-waiting": "the deploy session is waiting for approval",
    archived: "the session was archived",
    "deploy-archived": "the deploy session was archived",
  },
};

export function turnMessage(lang: ProjectLang, name: string, fact: TurnFact, why?: string | null, background = 0): string {
  const detail = why ? ` (${why})` : "";
  if (lang === "en") {
    const tasks = background > 0 ? ` ${background} background ${background === 1 ? "task is" : "tasks are"} still running.` : "";
    return `${name} — ${facts.en[fact]}${detail}.${tasks} Continue with the auto-advance procedure.`;
  }
  const tasks = background > 0 ? `还挂着 ${background} 个后台任务。` : "";
  return `${name}，${facts.zh[fact]}${detail}。${tasks}照自动推进规程接着办。`;
}

export function reopenMessage(lang: ProjectLang): string {
  return lang === "en"
    ? "The Owner clicked “Continue advance” on the Projects board. This run is open again. Follow “Auto-advance” from step 2. If the Owner named specific steps, dispatch only those steps."
    : "负责人已在项目看板点了「继续推进」，这一轮已重新打开。照「Auto-advance」从第 2 步接着做。负责人点名了步时，只派点名的步。";
}

type Params = Problem["params"];
export type FinishRefusal = "finish-sessions-active" | "finish-deploy-pending" | "finish-board-unavailable" | "finish-inbox-resolved";

const finishWords: Record<ProjectLang, Record<FinishRefusal, (params: Params) => string>> = {
  en: {
    "finish-sessions-active": ({ sessions }) => `Sessions dispatched by this run are still running or waiting for approval: ${sessions}. Wait for their callbacks before finishing.`,
    "finish-inbox-resolved": ({ items }) => `Inbox items still need digestion (${items}). Run pg inbox list --resolved and pg inbox show <slug>, record the replies or notes in the plan, then clear each item with pg inbox rm <slug> --rev <revision>. Continue newly unblocked work before calling pg_finish again.`,
    "finish-deploy-pending": () => 'The project has changes awaiting deployment and no deploy attempt on the current main. Call pg_deploy {action: "start"} first.',
    "finish-board-unavailable": () => "The board is unavailable, so pending deployment cannot be checked. Try again later.",
  },
  zh: {
    "finish-sessions-active": ({ sessions }) => `本轮派出的会话还在跑或在等批准：${sessions}。等它们的回调再收尾。`,
    "finish-inbox-resolved": ({ items }) => `项目还有待消化事项（${items}）。用 pg inbox list --resolved 和 pg inbox show <短名> 查看，将答复或备注写入计划，再用 pg inbox rm <短名> --rev <版本> 清除条目。继续推进因此解除阻塞的步骤或需求，再调 pg_finish。`,
    "finish-deploy-pending": () => '项目还有待上线的改动，当前主干上还没有上线尝试。先调 pg_deploy {action: "start"}。',
    "finish-board-unavailable": () => "读不到看板，无法确认是否还需上线。稍后再试。",
  },
};

export function finishMessage(lang: ProjectLang, code: FinishRefusal, params: Params, timing?: AutoDeployTiming | null): string {
  if (code === "finish-deploy-pending" && timing === "asap") {
    return lang === "en"
      ? 'A fully merged requirement or small fix is awaiting deployment. Call pg_deploy {action: "start"} first.'
      : '有整条合完的需求或零碎修补还没上线。先调 pg_deploy {action: "start"}。';
  }
  return finishWords[lang][code](params);
}

export type AutoDeployRefusal = "autodeploy-not-ready" | "autodeploy-exhausted";

const autoDeployWords: Record<ProjectLang, Record<AutoDeployRefusal, string>> = {
  en: {
    "autodeploy-not-ready": "Nothing is ready to deploy: no fully merged requirement or small fix is awaiting deployment, or a deployment is already running.",
    "autodeploy-exhausted": "The one repair round for this failure is used up, so automatic deployment stops. Finish once the running steps settle.",
  },
  zh: {
    "autodeploy-not-ready": "现在没有可以上线的整条需求或零碎修补，或者已有上线在跑。",
    "autodeploy-exhausted": "这次故障的 1 轮排修已经用完，不再自动上线；等在跑的步落定后收尾。",
  },
};

export function autoDeployMessage(lang: ProjectLang, code: AutoDeployRefusal): string {
  return autoDeployWords[lang][code];
}

export function finishCleanupMessage(
  lang: ProjectLang, unarchived: { workspaceId: string; titles: string[]; error: Problem }[],
  detachFailed: { agentId: string; title: string; error: Problem }[],
): string {
  const reason = (error: Problem) => error.detail ? `${error.code} (${error.detail})` : error.code;
  const lines = [];
  if (unarchived.length) {
    lines.push(lang === "zh" ? "请在收尾汇报中列出以下未归档的会话及原因。"
      : "List these unarchived sessions and their reasons in your closing report.");
    for (const { workspaceId, titles, error } of unarchived) lines.push(`- ${titles.join(", ")} (${workspaceId}) ${reason(error)}`);
  }
  if (detachFailed.length) {
    lines.push(lang === "zh" ? "请在收尾汇报中列出以下分离失败的步骤会话及原因，提醒负责人先手动分离，再归档自动推进会话，以免连带归档。"
      : "Report these detachment failures and their reasons. Ask the Owner to detach these steps before archiving the auto-advance session to avoid archiving them with it.");
    for (const { agentId, title, error } of detachFailed) lines.push(`- ${title} (${agentId}) ${reason(error)}`);
  }
  return lines.join("\n");
}

const clarificationWords: Record<ProjectLang, {
  opened: string;
  mismatch: string;
  errors: Partial<Record<string, (params: Params) => string>>;
  failure: (code: string) => string;
}> = {
  en: {
    opened: "Opened a clarification session.",
    mismatch: "Opened a clarification session. Check its reported settings.",
    errors: {
      "clarify-not-needed": () => "This requirement is no longer awaiting clarification.",
      "group-clarify-not-created": () => "This Group & Promote session did not create it.",
      "group-auto-not-selected": () => "This Group & Promote session wasn't dispatched with Auto-promote, so it can't open auto-clarification sessions.",
      "planning-session-running": ({ title }: Params) => `“${title}” is already handling this requirement.`,
      "dispatch-busy": () => "A dispatch is already in progress for this requirement.",
      "group-clarify-cancelled": () => "The dispatch was cancelled.",
      "group-clarify-model-unavailable": () => "The Group & Promote session's model is unavailable.",
      "group-clarify-mode-unavailable": () => "The Group & Promote session's permission mode could not be read.",
      "mode-gone": ({ provider, mode }: Params) => `${provider} no longer offers permission mode “${mode}”.`,
      "mode-unverifiable": ({ provider, mode }: Params) => `Could not verify permission mode “${mode}” with ${provider}.`,
    },
    failure: (code: string) => `Could not open a clarification session (${code}).`,
  },
  zh: {
    opened: "已开出澄清会话。",
    mismatch: "已开出澄清会话，请核对返回的会话设置。",
    errors: {
      "clarify-not-needed": () => "这条需求现在已不在待澄清状态。",
      "group-clarify-not-created": () => "这条需求不是本归类立项会话建的。",
      "group-auto-not-selected": () => "本归类立项会话派出时没勾「自动立项」，开不了自动澄清会话。",
      "planning-session-running": ({ title }: Params) => `「${title}」已在处理这条需求。`,
      "dispatch-busy": () => "这条需求已在派发中。",
      "group-clarify-cancelled": () => "本次派发已取消。",
      "group-clarify-model-unavailable": () => "读不到归类立项会话在用的模型。",
      "group-clarify-mode-unavailable": () => "读不到归类立项会话在用的权限模式。",
      "mode-gone": ({ provider, mode }: Params) => `${provider} 已经没有「${mode}」这个权限模式了。`,
      "mode-unverifiable": ({ provider, mode }: Params) => `向 ${provider} 核对权限模式「${mode}」失败。`,
    },
    failure: (code: string) => `澄清会话没开成（${code}）。`,
  },
};

export function clarificationMessage(lang: ProjectLang, error: (Partial<Problem> & Pick<Problem, "code">) | null, mismatch: boolean): string {
  const words = clarificationWords[lang];
  if (!error) return mismatch ? words.mismatch : words.opened;
  const format = words.errors[error.code];
  return [format?.(error.params ?? {}) ?? words.failure(error.code), error.detail].filter(Boolean).join(" ");
}
