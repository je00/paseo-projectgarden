// 词典：命名空间 memory。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {};

type En = typeof en;

const zh: Mirror<En> = {};

export default { en, zh };
