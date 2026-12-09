// 词典：命名空间 hosttools。宿主没给会话注入看板工具时的提示（client/hosttools.tsx）：项目页顶上的轻提示、派会话确认框里的提醒、「立即开启」。
// 设置路径照 Paseo 界面上的叫法写；config.json、daemon.mcp.enabled、paseo reload 原样不翻译。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 项目页顶上：总开关关了、锁住了。 */
  hint: {
    off: "Enable tools is off in Paseo, so new sessions can't use the board tools.",
    locked: "MCP is off in Paseo's config.json, so new sessions can't use the board tools, and the Enable tools switch can't turn them on.",
  },
  /** 派会话确认框：缺了不派的、只少提问卡的、提供方禁用了的。 */
  dispatch: {
    blocks: "This session relies on the board tools and can't run as designed without them, so it can't be started now.",
    ask: "Question cards can't reach this session; it will ask in plain text.",
    provider: "Paseo's tools policy for {{provider}} turns off board tools this session needs.",
    providerFix: "Pick another provider, or change that provider's tools policy in Paseo.",
    /** 卡在哪一句接对这次派发的影响一句。 */
    line: "{{cause}} {{effect}}",
  },
  where: "Settings → Host → Tools & prompts → Enable tools",
  manual: "Set daemon.mcp.enabled in config.json to true or delete it, then run paseo reload or restart Paseo.",
  enable: "Turn on now",
  enabling: "Turning on…",
  enabled: "Tools are on for sessions started from now on",
  notOn: "Paseo didn't turn the tools on. Turn on Enable tools in Paseo's settings.",
  failed: "Couldn't turn the tools on: {{error}}. Turn on Enable tools in Paseo's settings.",
};

type En = typeof en;

const zh: Mirror<En> = {
  hint: {
    off: "Paseo 的「启用工具」关着，新会话用不了看板工具。",
    locked: "Paseo 的 config.json 关了 MCP，新会话用不了看板工具，设置里的「启用工具」也打不开。",
  },
  dispatch: {
    blocks: "这类会话靠看板工具运转，没有它们无法按规程推进，现在不能派出。",
    ask: "提问卡进不了这个会话，追问会退回纯文字。",
    provider: "Paseo 给 {{provider}} 设的工具策略禁用了这个会话要用的看板工具。",
    providerFix: "换一家，或在 Paseo 里调整这家的工具策略。",
    line: "{{cause}}{{effect}}",
  },
  where: "设置 → 主机 → 工具与提示词 → 启用工具",
  manual: "把 config.json 里的 daemon.mcp.enabled 改成 true 或删掉，再运行 paseo reload 或重启 Paseo。",
  enable: "立即开启",
  enabling: "正在开启…",
  enabled: "已开启工具，之后新派的会话生效",
  notOn: "Paseo 没有开启工具，请到 Paseo 设置里打开「启用工具」。",
  failed: "没能开启工具：{{error}}。请到 Paseo 设置里打开「启用工具」。",
};

export default { en, zh };
