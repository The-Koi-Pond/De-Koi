import { z } from "zod";
import { patchSchema } from "./patch-schema";

const customThinkingTagPairSchema = z.object({
  open: z.string().trim().min(1),
  close: z.string().trim().min(1),
});

export const generationParametersSchema = z.object({
  temperature: z.number().min(0).max(5).default(1),
  topP: z.number().min(0).max(1).default(1),
  topK: z.number().int().min(0).default(0),
  minP: z.number().min(0).max(1).default(0),
  maxTokens: z.number().int().min(1).default(4096),
  maxContext: z.number().int().min(0).default(128000),
  frequencyPenalty: z.number().min(-2).max(2).default(0),
  presencePenalty: z.number().min(-2).max(2).default(0),
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "maximum"]).nullable().default(null),
  verbosity: z.enum(["low", "medium", "high"]).nullable().default(null),
  serviceTier: z.enum(["auto", "default", "flex", "scale", "priority", "standard_only"]).nullable().default(null),
  assistantPrefill: z.string().default(""),
  customThinkingTags: z.array(customThinkingTagPairSchema).default([]),
  seed: z.number().int().nullable().optional(),
  customParameters: z.record(z.string(), z.unknown()).default({}),
  custom_params: z.record(z.string(), z.unknown()).optional(),
  squashSystemMessages: z.boolean().default(true),
  showThoughts: z.boolean().default(true),
  useMaxContext: z.boolean().default(false),
  stopSequences: z.array(z.string()).default([]),
  strictRoleFormatting: z.boolean().default(true),
  singleUserMessage: z.boolean().default(false),
  responseFormat: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
});

const choiceOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  description: z.string().optional(),
  value: z.string(),
  isDefault: z.boolean().optional(),
});

const choiceVisibilityRuleSchema = z.object({
  variableName: z.string(),
  values: z.array(z.string()),
});

export const createChoiceBlockSchema = z.object({
  presetId: z.string().min(1),
  variableName: z.string().trim().min(1).max(100),
  question: z.string().min(1).max(500),
  options: z.array(choiceOptionSchema).default([]),
  multiSelect: z.boolean().default(false),
  separator: z.string().max(20).default(", "),
  randomPick: z.boolean().default(false),
  visibilityRule: choiceVisibilityRuleSchema.nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const updateChoiceBlockSchema = patchSchema(createChoiceBlockSchema);

export const createPromptGroupSchema = z.object({
  presetId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  parentGroupId: z.string().nullable().default(null),
  order: z.number().int().default(100),
  enabled: z.boolean().default(true),
  description: z.string().optional(),
  collapsed: z.boolean().optional(),
  color: z.string().nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const updatePromptGroupSchema = patchSchema(createPromptGroupSchema);

const variableGroupSchema = z
  .object({
    name: z.string(),
    label: z.string(),
    options: z.array(z.object({ label: z.string(), value: z.string() }).passthrough()),
  })
  .passthrough();

const createPromptPresetBaseSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  variableGroups: z.array(variableGroupSchema).prefault([]),
  variableValues: z.record(z.string(), z.string()).prefault({}),
  parameters: patchSchema(generationParametersSchema).prefault({}),
  wrapFormat: z.enum(["xml", "markdown", "none"]).default("xml"),
  author: z.string().optional(),
  folderId: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  default: z.boolean().optional(),
  sectionOrder: z.array(z.string()).default([]),
  groupOrder: z.array(z.string()).optional(),
  variableOrder: z.array(z.string()).optional(),
  defaultChoices: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
});

function validateDefaultFlagConsistency(data: { isDefault?: boolean; default?: boolean }, ctx: z.RefinementCtx): void {
  if (data.isDefault !== undefined && data.default !== undefined && data.isDefault !== data.default) {
    ctx.addIssue({
      code: "custom",
      path: ["default"],
      message: "default must match isDefault when both are provided",
    });
  }
}

export const createPromptPresetSchema = createPromptPresetBaseSchema
  .superRefine(validateDefaultFlagConsistency)
  .transform(({ default: legacyDefault, isDefault, ...rest }) => ({
    ...rest,
    isDefault: isDefault ?? legacyDefault ?? false,
  }));

export const updatePromptPresetSchema = patchSchema(createPromptPresetBaseSchema)
  .superRefine(validateDefaultFlagConsistency)
  .transform(({ default: legacyDefault, isDefault, ...rest }) => {
    const resolvedDefault = isDefault ?? legacyDefault;
    return resolvedDefault === undefined ? rest : { ...rest, isDefault: resolvedDefault };
  });

const markerConfigSchema = z
  .object({
    type: z.enum([
      "character",
      "lorebook",
      "persona",
      "chat_history",
      "chat_summary",
      "world_info_before",
      "world_info_after",
      "dialogue_examples",
      "agent_data",
    ]),
    characterFields: z.array(z.string()).optional(),
    lorebookFormat: z.enum(["full", "worldbook_only", "character_only"]).optional(),
    chatHistoryOptions: z
      .object({
        maxMessages: z.number().int().min(1).optional(),
        includeSystemMessages: z.boolean().optional(),
      })
      .optional(),
    agentType: z.string().nullable().optional(),
  })
  .passthrough();

export const createPromptSectionSchema = z.object({
  presetId: z.string().min(1),
  identifier: z.string().optional(),
  name: z.string().min(1).max(200),
  content: z.string().default(""),
  role: z.enum(["system", "user", "assistant"]).default("system"),
  enabled: z.boolean().default(true),
  isMarker: z.boolean().default(false),
  groupId: z.string().nullable().default(null),
  markerConfig: markerConfigSchema.nullable().default(null),
  injectionPosition: z.enum(["ordered", "depth", "relative", "in_chat"]).default("ordered"),
  injectionDepth: z.number().int().min(0).default(0),
  injectionOrder: z.number().int().default(100),
  forbidOverrides: z.boolean().default(false),
  sortOrder: z.number().int().optional(),
});

export const updatePromptSectionSchema = patchSchema(createPromptSectionSchema);

export type GenerationParametersInput = z.input<typeof generationParametersSchema>;
export type CreateChoiceBlockInput = z.input<typeof createChoiceBlockSchema>;
export type UpdateChoiceBlockInput = z.infer<typeof updateChoiceBlockSchema>;
export type CreatePromptGroupInput = z.input<typeof createPromptGroupSchema>;
export type UpdatePromptGroupInput = z.infer<typeof updatePromptGroupSchema>;
export type CreatePromptPresetInput = z.input<typeof createPromptPresetSchema>;
export type UpdatePromptPresetInput = z.input<typeof updatePromptPresetSchema>;
export type CreatePromptSectionInput = z.input<typeof createPromptSectionSchema>;
export type UpdatePromptSectionInput = z.infer<typeof updatePromptSectionSchema>;
