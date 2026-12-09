// 「项目」层一行、一件等你的事在行上写的状态字：按代号（rows[].status_code、action.id、waiting.code）出界面语言的词。
// 不引 react、react-native，离线测试直接引。
import type { Row } from "../shared/board";
import { en } from "./i18n/dict";
import type { I18n, Key } from "./i18n";

/** 等你做什么（action.id、waiting.code）在行上写的状态：「等你澄清」「等你上线」；没有给空，认不得的照写代号。 */
export function waitingLabel(i18n: Pick<I18n, "t">, code: string | null | undefined): string {
  if (!code) return "";
  return Object.hasOwn(en.common.waiting, code) ? i18n.t(`common.waiting.${code}` as Key, {} as never) : code;
}

/**
 * 一行的状态字（rows[].status_code）：等你的看 action.id（「等你澄清」），在做的写在做的那步名，别的按代号写（「待开工」「上线中」）；
 * 认不得的照写代号。
 */
export function rowStatus(i18n: Pick<I18n, "t">, row: Pick<Row, "status_code" | "action" | "running_step">): string {
  if (row.status_code === "waiting") return waitingLabel(i18n, row.action?.id);
  if (row.status_code === "running" && row.running_step) return row.running_step.name;
  return Object.hasOwn(en.common.status, row.status_code)
    ? i18n.t(`common.status.${row.status_code}` as Key, {} as never)
    : row.status_code;
}
