// 步骤栏头的「删除」（client/step-rm-button.tsx）：界面和服务端之间的约定，跟删需求（shared/req-rm.ts）一一对应。预览照
// pg step rm --preview --json 原样读进来（样例在 spec/fixtures/layout/step-rm.json，跟 pg 共用）；执行把预览的 rev 原样交回，
// pg 在计划锁里重算，清单变了就拒。理由留空由服务端按项目语言给默认句（server/i18n/step-rm.ts）。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { attachmentsSchema, inboxRef, stepRef } from "./req-rm";
import { pgLangSchema } from "./settings";

export const stepRmPreviewSchema = z.object({
  step: z.string(),
  name: z.string(),
  /** 能不能删；不能时 blockers 列原因，两组事项是空的。 */
  ok: z.boolean(),
  /** code：archived（已归档）、started（开工过）、dependents（别的步把它当前置，steps 列出来，含已归档的）。 */
  blockers: z.array(z.object({ code: z.string(), steps: z.array(stepRef) })),
  /** 只挂着这一步的事项：一并删掉。 */
  inbox_delete: z.array(inboxRef),
  /** 还挂着别的需求或步的事项：只移出关联，blocks 是删完还挂着的。 */
  inbox_unlink: z.array(inboxRef.extend({ blocks: z.array(z.string()) })),
  attachments: attachmentsSchema.optional(),
  rev: z.string(),
});
export type StepRmPreview = z.infer<typeof stepRmPreviewSchema>;

/** 打开确认框时取：删这一步会连带动哪些，能不能删。 */
export const stepRmPreviewRpc = defineRpc({
  name: "board.step-rm-preview",
  input: z.object({ project: z.string(), step: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ preview: stepRmPreviewSchema.nullable(), error: problemSchema.nullable() }),
});

/** 确认删除：rev 是确认框里那份预览的，why 可为空串。 */
export const stepRmRpc = defineRpc({
  name: "board.step-rm",
  input: z.object({ project: z.string(), step: z.string(), rev: z.string(), why: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});
