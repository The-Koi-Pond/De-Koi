import { z } from "zod";
import { patchSchema } from "./patch-schema";

export const createCustomToolSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z][a-z0-9_]*$/),
  description: z.string().min(1).max(500),
  parametersSchema: z.record(z.string(), z.unknown()).default({}),
  executionType: z.enum(["webhook", "static"]).default("static"),
  webhookUrl: z.string().url().nullable().optional(),
  staticResult: z.string().nullable().optional(),
  enabled: z.boolean().default(true),
});

export const updateCustomToolSchema = patchSchema(createCustomToolSchema);

export type CreateCustomToolInput = z.input<typeof createCustomToolSchema>;
export type UpdateCustomToolInput = z.infer<typeof updateCustomToolSchema>;
