import { type DispatchKind, isPlanKind, type PlanMode, type StepKind } from "../board";
import type { PgLang } from "../settings";

type Role = Exclude<DispatchKind, StepKind | "plan">;

// Titles select pg's Read First rules. See spec/README.md.
type AutoRole = "promote" | "group" | "clarify";

/** 会话名后面接说明的几种，说明截到几个字。 */
const SUBJECT_LIMIT: Partial<Record<Role, number>> = { clarify: 40, promote: 12, discuss: 24 };

const words: Record<PgLang, {
  planning: string; modes: Record<PlanMode, string>; roles: Record<Role, string>;
  /** 勾了自动的三种：任务名，和接说明的那个分隔（中文全角冒号，英文照现有的空格）。 */
  auto: Record<AutoRole, string>; autoGap: string;
}> = {
  zh: {
    planning: "规划｜",
    modes: { interactive: "当面规划", organize: "自动整理", advance: "自动推进" },
    roles: {
      promote: "立项",
      group: "归类立项",
      clarify: "澄清",
      detail: "细化",
      triage: "分流",
      digest: "消化",
      discuss: "讨论",
      sync: "同步冲突",
      review: "复盘",
      deploy: "部署",
      configure: "配部署方式",
      "configure-release": "配发布方式",
      release: "发布",
      health: "配测试健康",
      "initial-commit": "整理初始提交",
    },
    auto: { promote: "自动立项", group: "自动归类立项", clarify: "自动澄清" },
    autoGap: "：",
  },
  en: {
    planning: "planning | ",
    modes: { interactive: "interactive", organize: "auto-organize", advance: "auto-advance" },
    roles: {
      promote: "promote",
      group: "group & promote",
      clarify: "clarify",
      detail: "detail",
      triage: "triage",
      digest: "digest",
      discuss: "discuss",
      sync: "sync conflict",
      review: "review",
      deploy: "deploy",
      configure: "deploy setup",
      "configure-release": "release setup",
      release: "release",
      health: "test health setup",
      "initial-commit": "prepare initial commit",
    },
    auto: { promote: "auto-promote", group: "auto-group & promote", clarify: "auto-clarify" },
    autoGap: " ",
  },
};

/**
 * auto：确认框勾了自动（只认立项、归类立项、澄清），任务名换成自动版，说明照中文冒号、英文空格接。
 * subject 只接在澄清（需求名，40 字）、立项（想法原话，12 字）、讨论（事项摘要，24 字）后面。
 */
export function titleFor(
  lang: PgLang, project: string, what: Role | { step: string } | { mode: PlanMode }, subject?: string | null, auto = false,
): string {
  const { planning, modes, roles, auto: autoRoles, autoGap } = words[lang];
  if (typeof what !== "string") {
    return `${project} ${"step" in what ? what.step : planning + modes[what.mode]}`;
  }
  const automatic = auto && (what === "promote" || what === "group" || what === "clarify");
  const title = `${project} ${isPlanKind(what) && what !== "review" ? planning : ""}${automatic ? autoRoles[what] : roles[what]}`;
  const limit = SUBJECT_LIMIT[what];
  if (!subject || !limit) return title;
  const chars = Array.from(subject.trim().replace(/\s+/g, " "));
  const preview = chars.slice(0, limit).join("").trimEnd();
  return preview ? `${title}${automatic ? autoGap : " "}${preview}${chars.length > limit ? "…" : ""}` : title;
}
