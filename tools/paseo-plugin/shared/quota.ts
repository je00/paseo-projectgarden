import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { pgLangSchema } from "./settings";

const positive = z.number().int().positive();
const holder = z.object({ slot: positive, pid: positive.nullable(), command: z.string().nullable() });

export const quotaStatus = z.object({
  quota: positive,
  default: positive,
  configured: positive.nullable(),
  slots: z.array(holder),
  over: z.array(holder),
});
export type QuotaStatus = z.infer<typeof quotaStatus>;

export const quotaShowRpc = defineRpc({
  name: "quota.show",
  input: z.object({}),
  output: z.object({ data: quotaStatus.nullable(), error: problemSchema.nullable() }),
});

export const quotaSetRpc = defineRpc({
  name: "quota.set",
  input: z.object({ quota: z.union([positive, z.literal("default")]), lang: pgLangSchema.optional() }),
  output: z.object({ ok: z.boolean(), warning: z.string().nullable(), error: problemSchema.nullable() }),
});
