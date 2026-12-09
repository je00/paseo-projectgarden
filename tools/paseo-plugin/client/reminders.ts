// 对账提醒（pg project-data 的 reminder_details）拼成一类一句，按界面语言出。
// 合并和截短照 pgtool words.project_reminders 原来的规矩：名字加引号并列，名字不超过 3 个且整句不长时写全，
// 否则写总数加放得下的前几个名字；一个也放不下时截第一个名字。整句多长算长按语言定（中文 60 字，英文 150 个字符）。
import type { ProjectData } from "../shared/board";
import { en } from "./i18n/dict";
import { list, quote } from "./i18n/format";
import type { I18n, Key, Lang } from "./i18n";

export type ReminderDetail = ProjectData["reminder_details"][number];

/** 整句超过这么长就改写总数加前几个名字。 */
export const REMINDER_MAX: Readonly<Record<Lang, number>> = { "zh-CN": 60, en: 150 };

/** 名字最多写全几个。 */
const NAMES_SHOWN = 3;

function known(kind: string): boolean {
  return Object.hasOwn(en.projectdata.reminder.text, `${kind}_one`);
}

/** 一类提醒写成一句；认不得的类写「类名：名字、名字」。 */
export function reminderSentence(i18n: Pick<I18n, "t" | "lang">, detail: ReminderDetail): string {
  const names = detail.names.map((entry) => {
    if (typeof entry === "string") return entry.trim().replace(/\s+/g, " ");
    const hookName = Object.hasOwn(en.projectdata.reminder.hookName, entry.hook)
      ? i18n.t(`projectdata.reminder.hookName.${entry.hook as keyof typeof en.projectdata.reminder.hookName}`)
      : entry.hook;
    return i18n.t("projectdata.reminder.gitCheck", { repo: entry.repo.trim().replace(/\s+/g, " "), hook: hookName });
  });
  const quoted = names.map((name) => quote(i18n, name));
  const kind = detail.kind;
  if (!known(kind)) return `${kind}${i18n.t("common.punct.colon")}${list(i18n, quoted)}`;
  const count = names.length;
  const t = (key: string, params: Record<string, unknown>) => i18n.t(key as Key, params as never);
  const say = (items: string) =>
    capitalize(i18n, t(`projectdata.reminder.text.${kind}`, { items, count, limit: detail.limit ?? "?" }).trim());
  const max = REMINDER_MAX[i18n.lang];

  if (count <= NAMES_SHOWN) {
    const full = say(t(`projectdata.reminder.names.${kind}`, { names: list(i18n, quoted), count }));
    if (full.length <= max) return full;
  }

  const total = t(`projectdata.reminder.count.${kind}`, { count });
  const withSamples = (samples: string[], more: boolean) =>
    samples.length
      ? total + i18n.t("common.punct.paren", { text: list(i18n, samples) + (more ? i18n.t("projectdata.reminder.more") : "") })
      : total;
  // 留「等」的位置算长短（跟 pg 一样，最后全写下了再去掉）
  const several = count > 1;
  const samples: string[] = [];
  for (const name of quoted.slice(0, NAMES_SHOWN)) {
    if (say(withSamples([...samples, name], several)).length > max) break;
    samples.push(name);
  }
  if (!samples.length && names.length) {
    const room = max - say(withSamples([quote(i18n, "…")], several)).length;
    if (room >= 1) samples.push(quote(i18n, `${names[0]!.slice(0, room)}…`));
  }
  return say(withSamples(samples, samples.length < names.length));
}

/** 英文句首的小写字母（名字前的「branch」这类排在句首时）改大写；中文不动。 */
function capitalize(i18n: Pick<I18n, "lang">, text: string): string {
  if (i18n.lang !== "en") return text;
  return text.replace(/^[a-z]/, (c) => c.toUpperCase());
}
