// 读语言设置、跟宿主语言的钩子，和随设置重登带标题的登记。测试不引这里（useSettings 由宿主打包时给）。
import { type PluginTranslations, useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import type { En } from "./dict";
import { type Lang, LANGUAGE, type LangPref, langOf, MESSAGES } from "./lang";

// 设置读出来之前沿用上次读到的，别每开一屏都先按「跟随」画一下再变。
let lastPref: LangPref = "auto";

/** 设置里选的那项；还在读时给上次读到的。 */
export function useLangPref(): LangPref {
  const settings = useSettings(LANGUAGE);
  if (settings.status === "ready") lastPref = settings.values.language;
  const pref = lastPref;
  useEffect(() => switchTitles(pref), [pref]);
  return pref;
}

/** 按设置选的那份词典的翻译函数和此刻的界面语言。 */
type UseTranslation = typeof useTranslation<En>;
type Translate = ReturnType<UseTranslation>["t"];

export function useLangT(): { lang: Lang; t: Translate } {
  const pref = useLangPref();
  const { t, locale } = useTranslation(MESSAGES[pref]);
  return { lang: langOf(pref, locale), t };
}

/** 只要语言（调服务端时带给 pg）。 */
export function useLang(): Lang {
  return useLangT().lang;
}

// ---------- 带标题的登记 ----------
// 函数标题读模块变量不会重算，所以设置一变把带标题的登记全部撤掉、按原先后用选中那份的 message() 重登。

type Register = (messages: PluginTranslations<En>) => () => void;
let register: Register | null = null;
let shown: { pref: LangPref; cleanup: () => void } | null = null;

/** index.client.tsx 交来登记函数：先按上次读到的设置登记一遍，返回撤掉的办法。 */
export function provideTitles(fn: Register): () => void {
  register = fn;
  shown = { pref: lastPref, cleanup: fn(MESSAGES[lastPref]) };
  return () => {
    shown?.cleanup();
    shown = null;
    register = null;
  };
}

function switchTitles(pref: LangPref): void {
  if (!register || !shown || shown.pref === pref) return;
  shown.cleanup();
  shown = { pref, cleanup: register(MESSAGES[pref]) };
}
