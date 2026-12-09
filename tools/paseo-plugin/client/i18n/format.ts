// 日期、时刻、相对时间、引用和并列：按生效时区（I18n.tz，跟 pg 统计日切同一个）和界面语言出。
// pg 给的日历日期（YYYY-MM-DD）已经是那个时区的日子，只换写法不换算；时刻（Unix 秒）按时区换算。
import type { I18n } from "./index";

interface Parts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsAt(tz: string | undefined, ms: number): Parts {
  const key = tz ?? "";
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(key, f);
  }
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) out[p.type] = p.value;
  return { year: out.year, month: out.month, day: out.day, hour: out.hour, minute: out.minute };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 月、日两个数字串 →「11-29」或「Nov 29」。 */
function monthDay(i18n: Pick<I18n, "lang">, month: string, dayOfMonth: string): string {
  if (i18n.lang === "zh-CN") return `${month}-${dayOfMonth}`;
  return `${MONTHS[Number(month) - 1] ?? month} ${Number(dayOfMonth)}`;
}

/** 某一时刻在生效时区的日子「2026-11-29」。 */
export function dateAt(i18n: Pick<I18n, "tz">, ms: number): string {
  const p = partsAt(i18n.tz, ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 日历日期「2026-11-29」→「11-29」（中文）或「Nov 29」（英文）；认不出原样给，空给空。 */
export function day(i18n: Pick<I18n, "lang">, date: string | null | undefined): string {
  if (!date) return "";
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? monthDay(i18n, m[2], m[3]) : date;
}

/** Unix 秒 → 时刻「23:06」。 */
export function hm(i18n: Pick<I18n, "tz">, ts: number): string {
  const p = partsAt(i18n.tz, ts * 1000);
  return `${p.hour}:${p.minute}`;
}

/** Unix 秒 →「11-28 23:06」或「Nov 28 23:06」。 */
export function clock(i18n: Pick<I18n, "lang" | "tz">, ts: number): string {
  const p = partsAt(i18n.tz, ts * 1000);
  return `${monthDay(i18n, p.month, p.day)} ${p.hour}:${p.minute}`;
}

/** 停在什么时候：今天的只写时刻，别的天带日期。 */
export function stoppedAt(i18n: Pick<I18n, "lang" | "tz">, ts: number, now = Date.now()): string {
  return dateAt(i18n, ts * 1000) === dateAt(i18n, now) ? hm(i18n, ts) : clock(i18n, ts);
}

/** 多久以前：「刚才」「12 分钟前」「3 小时前」「2 天前」。 */
export function ago(i18n: Pick<I18n, "t">, ts: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - ts * 1000) / 60_000));
  if (minutes < 2) return i18n.t("common.time.justNow");
  if (minutes < 60) return i18n.t("common.time.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return i18n.t("common.time.hoursAgo", { count: hours });
  return i18n.t("common.time.daysAgo", { count: Math.round(hours / 24) });
}

/** 跑了多久：「12 分钟」「1.5 小时」（不到 1 分钟写 1 分钟）。 */
export function span(i18n: Pick<I18n, "t">, ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return i18n.t("common.time.spanMinutes", { count: minutes });
  return i18n.t("common.time.spanHours", { count: Math.round(minutes / 6) / 10 });
}

/** 引用一个名字：「需求名」或 “Name”。 */
/** 嵌进句子的日期时刻别在中间折行：连字符后加不可见的连字（U+2060），空格换不断行空格。 */
export function unbroken(text: string): string {
  return text.replace(/-/g, "-\u2060").replace(/ /g, "\u00a0");
}

export function quote(i18n: Pick<I18n, "t">, text: string): string {
  return i18n.t("common.punct.quote", { text });
}

/** 几样并列：「甲、乙」或「A, B」。 */
export function list(i18n: Pick<I18n, "t">, items: readonly string[]): string {
  return items.join(i18n.t("common.punct.listSep"));
}
