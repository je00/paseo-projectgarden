// 测试用的 I18n：跟 Paseo 运行时一样用 i18next 按词典出字（fallbackLng en、不转义），时区默认上海，可换。
import { createInstance } from "i18next";
import type { I18n, Lang, LangPref, T } from "../client/i18n/index.ts";
import { MESSAGES } from "../client/i18n/lang.ts";

/** pref 是设置里选的那项，host 是 Paseo 的语言；默认跟随、宿主就是要的语言。 */
export function makeI18n(lang: Lang, tz = "Asia/Shanghai", pref: LangPref = "auto", host: string = lang): I18n {
  const engine = createInstance();
  void engine.init({
    initAsync: false,
    lng: host,
    fallbackLng: "en",
    resources: Object.fromEntries(
      Object.entries(MESSAGES[pref].resources).map(([language, translation]) => [language, { translation }]),
    ),
    interpolation: { escapeValue: false },
    returnNull: false,
    returnObjects: false,
  });
  const t = ((key: string, options?: Record<string, unknown>) => engine.t(key, { ...options, lng: host })) as T;
  return { lang, tz, t };
}

export const EN = makeI18n("en");
export const ZH = makeI18n("zh-CN");

/** 带中日韩字（含全角标点）的。 */
export const CJK = /[　-〿㐀-鿿＀-￯]/;
