import { z } from "zod";

import { patchSchema } from "./patch-schema";

export const generationParametersSchema = z.object({
  temperature: z.number().min(0).max(2).default(1),
  topP: z.number().gt(0).max(1).default(1),
  topK: z.number().int().min(0).default(0),
  minP: z.number().min(0).max(1).default(0),
  maxTokens: z.number().int().min(1).default(4096),
  maxContext: z.number().int().min(1).default(128000),
  frequencyPenalty: z.number().min(-2).max(2).default(0),
  presencePenalty: z.number().min(-2).max(2).default(0),
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "maximum"]).nullable().default(null),
  verbosity: z.enum(["low", "medium", "high"]).nullable().default(null),
  serviceTier: z.enum(["auto", "default", "flex", "scale", "priority", "standard_only"]).nullable().default(null),
  assistantPrefill: z.string().default(""),
  customThinkingTags: z
    .array(
      z.object({
        open: z.string().trim().min(1).max(200),
        close: z.string().trim().min(1).max(200),
      }),
    )
    .max(20)
    .prefault([]),
  seed: z.number().int().min(0).optional(),
  customParameters: z.record(z.string(), z.unknown()).prefault({}),
  custom_params: z.record(z.string(), z.unknown()).optional(),
  squashSystemMessages: z.boolean().default(true),
  showThoughts: z.boolean().default(true),
  useMaxContext: z.boolean().default(false),
  stopSequences: z.array(z.string()).prefault([]),
  strictRoleFormatting: z.boolean().default(true),
  singleUserMessage: z.boolean().default(false),
});

export const createChoiceBlockSchema = z.object({
  presetId: z.string(),
  variableName: z.string().min(1).max(100).regex(/^\w+$/, "Variable name must be alphanumeric/underscores only"),
  question: z.string().min(1).max(500),
  options: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        description: z.string().optional(),
        value: z.string(),
      }),
    )
    .min(1),
  visibilityRule: z
    .object({
      variableName: z.string().min(1),
      values: z.array(z.string()).min(1),
    })
    .nullable()
    .optional(),
  multiSelect: z.boolean().default(false),
  separator: z.string().max(20).default(", "),
  randomPick: z.boolean().default(false),
});

export const updateChoiceBlockSchema = patchSchema(createChoiceBlockSchema.omit({ presetId: true }));

export const createPromptGroupSchema = z.object({
  presetId: z.string(),
  name: z.string().min(1).max(200),
  parentGroupId: z.string().nullable().default(null),
  order: z.number().int().default(100),
  enabled: z.boolean().default(true),
});

export const updatePromptGroupSchema = patchSchema(createPromptGroupSchema.omit({ presetId: true }));

const variableGroupSchema = z.object({
  name: z.string(),
  label: z.string(),
  options: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
    }),
  ),
});

const validateDefaultFlags = (
  value: { isDefault?: boolean | undefined; default?: boolean | undefined },
  ctx: z.RefinementCtx,
) => {
  if (value.isDefault !== undefined && value.default !== undefined && value.isDefault !== value.default) {
    ctx.addIssue({
      code: "custom",
      path: ["default"],
      message: "default must match isDefault when both flags are provided.",
    });
  }
};

export const createPromptPresetSchema = z
  .object({
    name: z.string().min(1).max(200),
    description: z.string().default(""),
    variableGroups: z.array(variableGroupSchema).prefault([]),
    variableValues: z.record(z.string(), z.string()).prefault({}),
    parameters: generationParametersSchema.prefault({}),
    wrapFormat: z.enum(["xml", "markdown", "none"]).default("xml"),
    isDefault: z.boolean().optional(),
    default: z.boolean().optional(),
    author: z.string().default(""),
    folderId: z.string().nullable().default(null),
  })
  .superRefine(validateDefaultFlags)
  .transform(({ default: legacyDefault, ...value }) => ({
    ...value,
    isDefault: value.isDefault ?? legacyDefault ?? false,
  }));

export const updatePromptPresetSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().optional(),
    variableGroups: z.array(variableGroupSchema).optional(),
    variableValues: z.record(z.string(), z.string()).optional(),
    parameters: patchSchema(generationParametersSchema).optional(),
    wrapFormat: z.enum(["xml", "markdown", "none"]).optional(),
    isDefault: z.boolean().optional(),
    default: z.boolean().optional(),
    author: z.string().optional(),
    folderId: z.string().nullable().optional(),
    sectionOrder: z.array(z.string()).optional(),
    groupOrder: z.array(z.string()).optional(),
    variableOrder: z.array(z.string()).optional(),
    defaultChoices: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  })
  .superRefine(validateDefaultFlags)
  .transform(({ default: legacyDefault, ...value }) => {
    if (value.isDefault === undefined && legacyDefault !== undefined) {
      return {
        ...value,
        isDefault: legacyDefault,
      };
    }
    return value;
  });

const markerConfigSchema = z.object({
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
  agentType: z.string().optional(),
});

export const createPromptSectionSchema = z.object({
  presetId: z.string(),
  identifier: z.string(),
  name: z.string().min(1).max(200),
  content: z.string().default(""),
  role: z.enum(["system", "user", "assistant"]).default("system"),
  enabled: z.boolean().default(true),
  isMarker: z.boolean().default(false),
  groupId: z.string().nullable().default(null),
  markerConfig: markerConfigSchema.nullable().default(null),
  injectionPosition: z.enum(["ordered", "depth"]).default("ordered"),
  injectionDepth: z.number().int().min(0).default(0),
  injectionOrder: z.number().int().default(100),
  forbidOverrides: z.boolean().default(false),
});

export const updatePromptSectionSchema = patchSchema(
  createPromptSectionSchema.omit({ presetId: true, identifier: true, isMarker: true }),
);

export type CreatePromptPresetInput = z.input<typeof createPromptPresetSchema>;
export type UpdatePromptPresetInput = z.infer<typeof updatePromptPresetSchema>;
export type CreatePromptSectionInput = z.input<typeof createPromptSectionSchema>;
export type UpdatePromptSectionInput = z.infer<typeof updatePromptSectionSchema>;
export type CreatePromptGroupInput = z.input<typeof createPromptGroupSchema>;
export type UpdatePromptGroupInput = z.infer<typeof updatePromptGroupSchema>;
export type CreateChoiceBlockInput = z.infer<typeof createChoiceBlockSchema>;
export type UpdateChoiceBlockInput = z.infer<typeof updateChoiceBlockSchema>;
export type GenerationParametersInput = z.infer<typeof generationParametersSchema>;
