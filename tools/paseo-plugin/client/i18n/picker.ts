// 词典：命名空间 picker（client/picker.ts：选模型器里用不了的一家为什么用不了）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  pending: "Paseo is still detecting this provider",
  /** 派会话的框里取到的模型名单是空的（dispatch-store LoadError empty）。 */
  listEmpty: "The model list is empty",
};

type En = typeof en;

const zh: Mirror<En> = {
  pending: "Paseo 还在认这一家",
  listEmpty: "模型名单是空的",
};

export default { en, zh };
