import { z } from "zod";
import { patchSchema } from "./patch-schema";

export const createRegexScriptSchema = z.object({
  characterId: z.string().nullable().default(null),
  targetCharacterIds: z.array(z.string()).optional(),
  name: z.string().trim().min(1).max(200),
  enabled: z.boolean().default(true),
  findRegex: z.string().min(1),
  replaceString: z.string().default(""),
  trimStrings: z.array(z.string()).default([]),
  placement: z.array(z.enum(["user_input", "ai_output"])).default(["ai_output"]),
  flags: z.string().default("gi"),
  promptOnly: z.boolean().default(false),
  applyMode: z.enum(["prompt", "display", "both"]).optional(),
  order: z.number().int().default(0),
  minDepth: z.number().int().min(0).nullable().default(null),
  maxDepth: z.number().int().min(0).nullable().default(null),
});

export const updateRegexScriptSchema = patchSchema(createRegexScriptSchema).extend({
  sortOrder: z.number().int().optional(),
});

export const reorderRegexScriptsSchema = z.object({
  scriptIds: z.array(z.string().min(1)),
});

export type CreateRegexScriptInput = z.infer<typeof createRegexScriptSchema>;
export type UpdateRegexScriptInput = z.infer<typeof updateRegexScriptSchema>;
export type ReorderRegexScriptsInput = z.infer<typeof reorderRegexScriptsSchema>;
