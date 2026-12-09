// 词典：命名空间 quota（设置页里本机并行额度那一节，client/quota.tsx）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  title: "Parallel slots on this machine",
  reading: "Loading…",
  used: "{{used}} of {{quota}} slots in use",
  over_one: "Plus {{count}} slot over quota",
  over_other: "Plus {{count}} slots over quota",
  starting: "Starting",
  slots: "Slots {{slots}}",
  overSlots: "Over quota {{slots}}",
  input: {
    label: "Parallel slots",
    hint_one: "Default for this machine: {{count}} slot",
    hint_other: "Default for this machine: {{count}} slots",
    invalid: "Enter a whole number above 0",
  },
  change_one: "{{from}} → {{count}} slot",
  change_other: "{{from}} → {{count}} slots",
  save: "Save",
  useDefault: "Use this machine's default",
  reset: "Reset",
};

type En = typeof en;

const zh: Mirror<En> = {
  title: "本机并行额度",
  reading: "正在读额度……",
  used: "已占 {{used}} / {{quota}} 份",
  over_one: "另有 {{count}} 份超领",
  over_other: "另有 {{count}} 份超领",
  starting: "正在启动",
  slots: "份 {{slots}}",
  overSlots: "超领 {{slots}}",
  input: {
    label: "并行份数",
    hint_one: "本机默认 {{count}} 份",
    hint_other: "本机默认 {{count}} 份",
    invalid: "写大于 0 的整数",
  },
  change_one: "{{from}} → {{count}} 份",
  change_other: "{{from}} → {{count}} 份",
  save: "保存",
  useDefault: "使用本机默认额度",
  reset: "恢复默认",
};

export default { en, zh };
