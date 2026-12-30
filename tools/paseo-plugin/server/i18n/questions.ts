import type { QuestionLanguage } from "../../shared/questions";

const wording = {
  en: {
    prompt: "Use pg_ask for every round of planning questions. Its card is the question, so do not repeat the questions in chat. After the tool creates a round, end your turn and wait for the user's reply. Chat messages leave the card open. If the user has answered in chat and no follow-up is needed, call pg_ask_resolve. Use pg_ask again for a follow-up round. To show files with a round or a question, list their paths in its attachments: assets/... from pg attach list, or draft:... from pg attach draft list. Put any terminal command or text the user has to copy in a fenced Markdown code block inside a detail or reason; the card adds a copy button to it. Tool names may have an MCP prefix. Search for them if needed.",
    asked: "Question card saved. End this turn and wait for the user's reply. Leave the questions on the card.",
    syncing: "Question card saved and awaiting display. End this turn and wait for the user's reply.",
    resolved: "Question card closed. Finish any agreed planning updates, then end your turn.",
    noRound: "There is no open question card.",
    tooLarge: "This question card is too large. Shorten questions or reasons and call pg_ask again.",
    attachmentsMissing: (paths: string) => `These attachments were not found: ${paths}. Check pg attach list or pg attach draft list, then call pg_ask again.`,
    attachmentsFailed: (detail: string) => `Couldn't read the attachments (${detail}). Fix this or remove the attachments, then call pg_ask again.`,
  },
  zh: {
    prompt: "每轮规划追问都调用 pg_ask，问题留在卡片里，正文不重复。创建好一轮就结束回合，等用户回答。用户在聊天框插话时保留卡片。用户已在聊天里答完且无需追问时，调用 pg_ask_resolve。有下一轮就再调用 pg_ask。要给人看文件，把路径写进这一轮或某道题的 attachments：正式附件写 pg attach list 里的 assets/…，本机草稿写 pg attach draft list 里的 draft:…。要用户执行的终端命令、要原样复制的片段，在说明（detail）或理由（reason）里写成 Markdown 代码块，卡片会给它加复制按钮。工具名可能带 MCP 前缀，找不到先搜索工具。",
    asked: "提问卡已保存。请结束本回合，等用户回答，问题留在卡片里。",
    syncing: "提问卡已保存，正在同步显示。请结束本回合，等用户回答。",
    resolved: "提问卡已收起。写完已商定的规划更新，再结束回合。",
    noRound: "当前没有待答提问卡。",
    tooLarge: "这张提问卡太长。请缩短问题或推荐理由，再调用 pg_ask。",
    attachmentsMissing: (paths: string) => `找不到这些附件：${paths}。用 pg attach list 或 pg attach draft list 查对路径，再调用 pg_ask。`,
    attachmentsFailed: (detail: string) => `读不到附件（${detail}）。处理好或去掉附件后，再调用 pg_ask。`,
  },
};

export function questionWords(language: QuestionLanguage) {
  return wording[language];
}
