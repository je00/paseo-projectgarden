// 服务端按项目语言出字：项目托管配置的 language（en、zh），缺省用 en。
// 这个目录放服务端按项目语言出的文字，允许中文字面量（tests/no-cjk.test.mts）。

export type ProjectLang = "en" | "zh";

export function projectLang(value: unknown): ProjectLang {
  return value === "zh" ? "zh" : "en";
}
