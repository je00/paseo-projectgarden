// 设置「通用」页的纯逻辑：语言、时区两个下拉的选项，现在的设置对应哪一项，自定义时区名的粗查。
// 界面在 general.tsx；这里不碰宿主，测试直接引。
import type { I18n } from "./i18n";
import { LANG_PREFS, type LangPref } from "./i18n/lang";
import { LANG_NATIVE } from "./i18n/native";

/** 「跟随系统」和「自定义」两项的值；别的值就是 IANA 时区名。 */
export const SYSTEM_ZONE = "system";
export const CUSTOM_ZONE = "custom";

/** 常用时区：大致自西向东。 */
export const COMMON_ZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Australia/Sydney",
] as const;

export interface Option<Value extends string = string> {
  label: string;
  value: Value;
}

/** 语言下拉：跟随 Paseo 按界面语言写，English、简体中文写自称。 */
export function languageOptions(i18n: Pick<I18n, "t">): Option<LangPref>[] {
  return LANG_PREFS.map((value) => ({
    value,
    label: value === "auto" ? i18n.t("general.language.auto") : LANG_NATIVE[value],
  }));
}

/** 时区下拉：跟随系统、常用时区、自定义。系统时区写在下拉下面那行（下拉菜单窄，长名字放不下）。 */
export function timezoneOptions(i18n: Pick<I18n, "t">): Option[] {
  return [
    { value: SYSTEM_ZONE, label: i18n.t("general.timezone.system") },
    ...COMMON_ZONES.map((zone) => ({ value: zone, label: zone })),
    { value: CUSTOM_ZONE, label: i18n.t("general.timezone.custom") },
  ];
}

/** 设置里填的时区落在下拉的哪一项：没填或 system 是跟随系统，常用的是它自己，别的算自定义。 */
export function timezoneChoice(configured: string | null | undefined): string {
  const name = configured?.trim() ?? "";
  if (!name || name === SYSTEM_ZONE) return SYSTEM_ZONE;
  return (COMMON_ZONES as readonly string[]).includes(name) ? name : CUSTOM_ZONE;
}

/**
 * 自定义时区名粗查：UTC、GMT，或「地区/城市」（可多段，字母、数字、_ + -）。
 * 只挡明显填错的，真认不认得由 pg 定（不认得它会报，界面照出错显示）。
 */
export function timezoneNameOk(name: string): boolean {
  const text = name.trim();
  if (text === "UTC" || text === "GMT") return true;
  return /^[A-Za-z][A-Za-z_+-]*(\/[A-Za-z0-9_+-]+)+$/.test(text);
}
