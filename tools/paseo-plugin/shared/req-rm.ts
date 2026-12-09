// 需求栏头的「删除」（client/req-rm-button.tsx）：界面和服务端之间的约定。预览照 pg req rm --preview --json 原样读进来
// （样例在 spec/fixtures/layout/req-rm.json，跟 pg 共用）；执行把预览的 rev 原样交回，pg 在计划锁里重算，清单变了就拒。
// 理由留空由服务端按项目语言给默认句（server/i18n/req-rm.ts）。
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

const stepRef = z.object({ step: z.string(), name: z.string() });
const inboxRef = z.object({ id: z.string(), kind: z.string(), resolved: z.boolean(), prompt: z.string() });

export const reqRmPreviewSchema = z.object({
  req: z.string(),
  name: z.string(),
  /** 能不能删；不能时 blockers 列原因，steps 和两组事项是空的。 */
  ok: z.boolean(),
  /** code：archived（已完成归档）、started-steps（名下有步开工了）、external-dependents（需求外的步把名下的步当前置，after 是被当前置的那几步）。 */
  blockers: z.array(z.object({ code: z.string(), steps: z.array(stepRef.extend({ after: z.array(z.string()).optional() })) })),
  /** 一并删掉的未开工步。 */
  steps: z.array(stepRef),
  /** 只挂着这条需求和它名下步的事项：一并删掉。 */
  inbox_delete: z.array(inboxRef),
  /** 还挂着别的需求或步的事项：只移出关联，blocks 是删完还挂着的。 */
  inbox_unlink: z.array(inboxRef.extend({ blocks: z.array(z.string()) })),
  rev: z.string(),
});
export type ReqRmPreview = z.infer<typeof reqRmPreviewSchema>;

/** 打开确认框时取：删这条需求会连带动哪些，能不能删。 */
export const reqRmPreviewRpc = defineRpc({
  name: "board.req-rm-preview",
  input: z.object({ project: z.string(), req: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ preview: reqRmPreviewSchema.nullable(), error: problemSchema.nullable() }),
});

/** 确认删除：rev 是确认框里那份预览的，why 可为空串。 */
export const reqRmRpc = defineRpc({
  name: "board.req-rm",
  input: z.object({ project: z.string(), req: z.string(), rev: z.string(), why: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), error: problemSchema.nullable() }),
});
