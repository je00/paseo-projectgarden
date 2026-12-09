// 界面文案的入口（测试和纯函数只 `import type` 这里；它引了宿主才有的钩子）：组件里 `const i18n = useI18n()`，写字用 `i18n.t("命名空间.键", {参数})`；
// 不是组件的函数要出字，第一个参数收 `i18n: I18n`。日期时间用 ./format 里的函数，按生效时区和界面语言出。
import { useMemo } from "react";
import { useTimezone } from "../data";
import { useLangT } from "./hooks";
import type { Lang } from "./lang";

export type { En } from "./dict";
export { provideTitles, useLang, useLangPref } from "./hooks";
export { type Lang, LANGUAGE, type LangPref, langOf, MESSAGES, pgLang } from "./lang";

type UseLangT = typeof useLangT;
export type T = ReturnType<UseLangT>["t"];
export type Key = Parameters<T>[0];

export interface I18n {
  /** 界面语言：跟随 Paseo 时按宿主语言，钉了按设置。 */
  readonly lang: Lang;
  /** 生效的 IANA 时区，跟 pg 统计日切同一个；还没取到看板时没有，按设备时区。 */
  readonly tz: string | undefined;
  readonly t: T;
}

export function useI18n(): I18n {
  const { lang, t } = useLangT();
  const tz = useTimezone();
  return useMemo(() => ({ lang, tz, t }), [lang, tz, t]);
}
