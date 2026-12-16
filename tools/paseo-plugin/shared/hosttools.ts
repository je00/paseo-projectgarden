// 看板工具（pg_* 插件工具）进不进会话：宿主「启用工具」总开关和各提供方的 Paseo 工具策略。前后端共用的判定、必需工具表和「立即开启」的补丁。
// 读法照探路结论（步「看板工具没注入时提示」）：config 是 paseo.config.get() 回的整份配置，SDK 里 tools 是 unknown，这里自己收窄；
// 读不到、字段缺失、不是布尔值都算「未知」，一律放行：不提示、不拦。
import type { DispatchKind, PlanMode } from "./board";

/** 总开关：开、关、锁住（mcp.enabled 是 false，没在注入，插件也开不了）、未知。 */
export type ToolSwitch = "on" | "off" | "locked" | "unknown";
/** 这次派发拿不到必需的看板工具：总开关关了、锁住了，或总开关开着但所选提供方禁用了；拿得到或判不出是 null。 */
export type ToolBlock = "off" | "locked" | "provider";
/** 这次派发要哪些看板工具（裸名，不带 mcp__paseo__ 这类前缀）；blocks：缺了就不派，否则只提醒。 */
export interface ToolNeed {
  tools: readonly string[];
  blocks: boolean;
}

/** 0.18.2 只认 mcp.injectIntoAgents（单发 tools 静默无效），0.19.x 两键都认，所以一起发；不带 mcp.enabled（宿主会丢掉）。 */
export const ENABLE_TOOLS_PATCH = { tools: { enabled: true }, mcp: { injectIntoAgents: true } };

const ADVANCE: ToolNeed = { tools: ["pg_sessions", "pg_dispatch", "pg_deploy", "pg_archive", "pg_finish"], blocks: true };
const ORGANIZE: ToolNeed = { tools: ["pg_sessions"], blocks: true };
const GROUP: ToolNeed = { tools: ["pg_dispatch"], blocks: true };
const ASK: ToolNeed = { tools: ["pg_ask", "pg_ask_resolve"], blocks: false };
/** 当面追问的种类（server/question-scope.ts 给它们挂提问卡）；立项、澄清勾了自动不追问。 */
const ASKING = new Set(["clarify", "promote", "detail", "digest", "discuss", "configure", "configure-release", "release"]);

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : undefined;
}

export function toolSwitch(config: unknown): ToolSwitch {
  const all = fields(config);
  const mcp = fields(all?.mcp);
  // mcp.enabled 关了时 tools.enabled 可能显示 true，不算数
  if (mcp?.enabled === false) return "locked";
  const on = fields(all?.tools)?.enabled ?? mcp?.injectIntoAgents;
  return on === true ? "on" : on === false ? "off" : "unknown";
}

/** 种类、规划场景、勾没勾自动 → 要哪些看板工具；不用看板工具的是 null。 */
export function toolNeed(kind: DispatchKind, mode: PlanMode | null | undefined, auto: boolean): ToolNeed | null {
  if (kind === "plan") return mode === "advance" ? ADVANCE : mode === "organize" ? ORGANIZE : mode === "interactive" ? ASK : null;
  if (kind === "group") return GROUP;
  if (auto && (kind === "clarify" || kind === "promote")) return null;
  return ASKING.has(kind) ? ASK : null;
}

/** 总开关开着时才看提供方：策略按提供方 id 精确取、没有继承；内置分组（tools.groups）管不到插件工具，不看。 */
export function toolBlock(config: unknown, provider: string | null | undefined, need: ToolNeed | null): ToolBlock | null {
  if (!need) return null;
  const state = toolSwitch(config);
  if (state === "off" || state === "locked") return state;
  if (state !== "on" || !provider) return null;
  const policy = fields(fields(fields(fields(config)?.providers)?.[provider])?.paseoTools);
  const off = Array.isArray(policy?.disabledTools) ? (policy.disabledTools as unknown[]) : [];
  return policy?.enabled === false || need.tools.some((tool) => off.includes(tool)) ? "provider" : null;
}

/** 缺了就不派的那种拿不到工具时，拒绝的问题代号（词典 problem 命名空间）。 */
export function toolProblemCode(block: ToolBlock): string {
  return `board-tools-${block}`;
}
