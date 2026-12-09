// 设置页「通用」和项目模板语言的约定：本机时区走 pg timezone show/set，项目语言写托管配置的 language（spec/README.md）。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";

/** 界面发起的操作带上界面语言，服务端调 pg 时设 PG_LANG，pg 报的原话跟界面一个语言。 */
export const pgLangSchema = z.enum(["en", "zh"]);
export type PgLang = z.infer<typeof pgLangSchema>;

/** 本机时区：configured 是设置里填的（跟随系统为 null），effective 是生效的，system 是这台机器的系统时区。 */
export const timezoneShowRpc = defineRpc({
  name: "timezone.show",
  input: z.object({}),
  output: z.object({
    configured: z.string().nullable(),
    effective: z.string().nullable(),
    system: z.string().nullable(),
    error: problemSchema.nullable(),
  }),
});

/** 改本机时区：IANA 时区名，或 "system" 跟随系统。成了服务端重算看板。 */
export const timezoneSetRpc = defineRpc({
  name: "timezone.set",
  input: z.object({ timezone: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});

/** 改一个项目的模板语言（托管配置的 language）。project 是看板的项目 id。 */
export const projectLanguageRpc = defineRpc({
  name: "project.language",
  input: z.object({ project: z.string(), language: pgLangSchema, lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});

export const commitMsgModeSchema = z.enum(["warn", "block", "off"]);
export type CommitMsgMode = z.infer<typeof commitMsgModeSchema>;

export const projectCommitMsgShowRpc = defineRpc({
  name: "project.commit-msg.show",
  input: z.object({}),
  output: z.object({
    projects: z.array(z.object({
      project: z.string(),
      name: z.string(),
      mode: commitMsgModeSchema.nullable(),
      hasOverrides: z.boolean(),
      error: problemSchema.nullable(),
    })),
    error: problemSchema.nullable(),
  }),
});

export type ProjectCommitMsgSetting = z.infer<typeof projectCommitMsgShowRpc.output>["projects"][number];

export const projectCommitMsgSetRpc = defineRpc({
  name: "project.commit-msg.set",
  input: z.object({ project: z.string(), mode: commitMsgModeSchema, lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});
