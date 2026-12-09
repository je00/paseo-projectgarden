// 语言的自称：选语言的地方不管界面是什么语言，都写这门语言自己的名字（所以不进词典、不分中英）。
import type { Lang } from "./lang";

/** 界面语言（设置「通用」→ 语言）。 */
export const LANG_NATIVE: Readonly<Record<Lang, string>> = { en: "English", "zh-CN": "简体中文" };

/** 项目模板语言（托管配置的 language，设置「计划同步」→ 模板语言）。 */
export const TEMPLATE_LANG_NATIVE: Readonly<Record<"en" | "zh", string>> = { en: "English", zh: "简体中文" };
