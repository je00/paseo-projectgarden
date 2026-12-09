// 词典：命名空间 health（设置页「测试健康」和项目数据里的提示，client/health.tsx）。英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 确认框头「配置：商城的测试健康」。 */
  where: "Test health for {{name}}",
  /** 没开时的那句，对账提醒里用。 */
  off: "Test health is off: you won't be warned when tests get slower, grow, or turn flaky.",
  noProjects: "No projects added yet.",
  reading: "Loading…",
  readFailed: "Couldn't read: {{error}}",
  unset: {
    label: "Not set up",
    hint: "Starts a session that learns how this project runs its tests, sets time limits from the current numbers, and leaves every metric at {{level}}.",
    holder: "Session {{title}} is setting it up. Metrics will appear here when it's done.",
  },
  enabled: {
    label: "On",
    offHint: "While off, merges and pushes don't measure tests or warn you.",
    turnedOn: "Test health on",
    turnedOff: "Test health off",
  },
  unknownError: "Not changed; reason unknown",
  levelSet: "{{metric}} set to {{level}}",
  unstable: "Unstable",
  /** 状态点的读屏。 */
  status: { ok: "Passed", warn: "Warning", red: "Blocked", unmeasured: "Not measured", unsupported: "Unsupported", off: "Off" },
  /** 「补测」按钮和设置页那一行：哪几套没量到。 */
  measure: { action: "Measure", busy: "Measuring", missing: "Not measured: {{suites}}" },
  budget: {
    suite: "Suite time limit · {{suite}}",
    class: "Per-class time limit",
    unit: "CPU seconds",
    unset: "Not set",
    invalid: "Enter a number above 0",
    change: "{{from}} → {{to}}",
    save: "Save",
    saved: "{{label}} set to {{seconds}} CPU seconds; applies from the next test run",
  },
  candidate: "Candidate step {{title}}. Open it",
};

type En = typeof en;

const zh: Mirror<En> = {
  where: "{{name}}的测试健康",
  off: "测试健康没开：测试变慢、变多、不稳都不会提醒。",
  noProjects: "还没有接入的项目。",
  reading: "正在读……",
  readFailed: "没读到：{{error}}",
  unset: {
    label: "还没配",
    hint: "起一个会话读这个项目怎么跑测试，照现状定好时长上限，停在{{level}}。",
    holder: "会话{{title}}在配，配好了这里出各项。",
  },
  enabled: {
    label: "开启",
    offHint: "关着时合并、推送都不量测试，也不提醒。",
    turnedOn: "测试健康开了",
    turnedOff: "测试健康关了",
  },
  unknownError: "没改上，原因不明",
  levelSet: "{{metric}}改成{{level}}",
  unstable: "不稳",
  status: { ok: "通过", warn: "提醒", red: "拦下", unmeasured: "没量到", unsupported: "不支持", off: "关着" },
  measure: { action: "补测", busy: "补测中", missing: "没量到：{{suites}}" },
  budget: {
    suite: "整套时长上限 · {{suite}}",
    class: "单项时长上限",
    unit: "CPU 秒",
    unset: "没定",
    invalid: "写大于 0 的数",
    change: "{{from}} → {{to}}",
    save: "保存",
    saved: "{{label}}改成 {{seconds}} CPU 秒，重测后按新的判",
  },
  candidate: "候选步骤{{title}}，点了去看",
};

export default { en, zh };
