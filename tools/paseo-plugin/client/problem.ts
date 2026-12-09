// 服务端回的出错和拒绝（shared/problem.ts）按词典 problem 命名空间出字。
import type { Problem } from "../shared/problem";
import { en } from "./i18n/dict";
import type { I18n, Key } from "./i18n";

function known(code: string): boolean {
  return Object.hasOwn(en.problem, code) || Object.hasOwn(en.problem, `${code}_other`);
}

/** 只要那句话，不带外部原话。认不得的代号写「出错了（代号）」，不丢。 */
export function problemMessage(i18n: Pick<I18n, "t">, p: Problem): string {
  if (!known(p.code)) return i18n.t("problem.unknown" as Key, { code: p.code } as never);
  return i18n.t(`problem.${p.code}` as Key, p.params as never);
}

/** 界面先画出来的一次写（想法、候选）没成：服务端回的原因，或者调用本身抛的错。 */
export type WriteFailure = { problem: Problem } | { thrown: string };

/** 一次写没成的原因，给提示用。 */
export function failureText(i18n: Pick<I18n, "t">, failure: WriteFailure): string {
  return "problem" in failure ? (problemText(i18n, failure.problem) ?? failure.problem.code) : failure.thrown;
}

/** 那句话加外部原话（有的话），给只有一行地方的报错用；没出错给 null。 */
export function problemText(i18n: Pick<I18n, "t">, p: Problem | null | undefined): string | null {
  if (!p) return null;
  const message = problemMessage(i18n, p);
  return p.detail ? `${message}${i18n.t("common.punct.colon")}${p.detail}` : message;
}
