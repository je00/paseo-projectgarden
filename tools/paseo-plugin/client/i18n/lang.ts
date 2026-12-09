// 界面语言：默认跟随 Paseo，设置里可钉成英文或简体中文（docs/adr/0003 第 5 条）。
// 这里只放不碰宿主的部分（测试直接引）；读设置、跟宿主语言的钩子在 hooks.ts。
// 钉的做法照探路结论：另建只有 en 位的两份资源，要钉的语言放在 en 位上，宿主是什么语言都回落到它。
import { defineSettings } from "@getpaseo/plugin";
import { defineTranslations, type PluginTranslations } from "@getpaseo/plugin/client";
import { z } from "zod";
import { en, type En, zh } from "./dict";

export const LANGS = ["en", "zh-CN"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_PREFS = ["auto", ...LANGS] as const;
export type LangPref = (typeof LANG_PREFS)[number];

/** 每台设备各选各的（跟 Paseo 自己的语言设置一样存在本机）。 */
export const LANGUAGE = defineSettings({
  id: "language",
  scope: "device",
  version: 1,
  schema: z.object({ language: z.enum(LANG_PREFS).catch("auto").default("auto") }),
});

export const MESSAGES: Readonly<Record<LangPref, PluginTranslations<En>>> = {
  auto: defineTranslations({ resources: { en, "zh-CN": zh } }),
  en: defineTranslations({ resources: { en } }),
  "zh-CN": defineTranslations({ resources: { en: zh as unknown as En } }),
};

/** 宿主语言归到两种：简体中文（zh、zh-CN、zh-Hans…）给 zh-CN，繁体和别的都给 en。 */
export function langOf(pref: LangPref, hostLocale: string): Lang {
  if (pref !== "auto") return pref;
  const tag = hostLocale.toLowerCase().replace(/_/g, "-");
  if (tag !== "zh" && !tag.startsWith("zh-")) return "en";
  return /^zh-(hant|tw|hk|mo)\b/.test(tag) ? "en" : "zh-CN";
}

/** 给 pg 的语言（PG_LANG）。 */
export function pgLang(lang: Lang): "en" | "zh" {
  return lang === "zh-CN" ? "zh" : "en";
}
