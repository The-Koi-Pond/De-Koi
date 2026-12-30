import { z } from "zod";

import { patchSchema } from "./patch-schema";

export const lorebookCategorySchema = z.enum(["world", "character", "npc", "spellbook", "uncategorized"]);

export const createLorebookFolderSchema = z.object({
  lorebookId: z.string(),
  name: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  parentFolderId: z.string().nullable().default(null),
  order: z.number().int().default(0),
  sortOrder: z.number().int().optional(),
});

export const updateLorebookFolderSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  parentFolderId: z.string().nullable().optional(),
  order: z.number().int().optional(),
  sortOrder: z.number().int().optional(),
});

const lorebookScopeSchema = z.object({
  mode: z.enum(["all", "disabled", "specific"]).default("all"),
  chatIds: z.array(z.string()).prefault([]),
});

const lorebookGeneratedBySchema = z.enum(["user", "agent", "import", "lorebook-maker", "game-session"]);

export const createLorebookSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  category: lorebookCategorySchema.default("uncategorized"),
  imagePath: z.string().nullable().default(null),
  scanDepth: z.number().int().min(0).default(2),
  tokenBudget: z.number().int().min(0).default(2048),
  recursiveScanning: z.boolean().default(false),
  maxRecursionDepth: z.number().int().min(1).max(10).default(3),
  characterId: z.string().nullable().default(null),
  characterIds: z.array(z.string()).prefault([]),
  personaId: z.string().nullable().default(null),
  personaIds: z.array(z.string()).prefault([]),
  chatId: z.string().nullable().default(null),
  scope: lorebookScopeSchema.prefault({ mode: "all", chatIds: [] }),
  isGlobal: z.boolean().default(false),
  enabled: z.boolean().default(true),
  excludeFromVectorization: z.boolean().default(false),
  tags: z.array(z.string()).prefault([]),
  folderId: z.string().nullable().default(null),
  generatedBy: lorebookGeneratedBySchema.nullable().default(null),
  sourceAgentId: z.string().nullable().default(null),
});

export const updateLorebookSchema = patchSchema(createLorebookSchema).superRefine((value, ctx) => {
  const hasCharacterId = typeof value.characterId === "string" && value.characterId.trim().length > 0;
  const hasCharacterIds = Array.isArray(value.characterIds) && value.characterIds.length > 0;
  const hasPersonaId = typeof value.personaId === "string" && value.personaId.trim().length > 0;
  const hasPersonaIds = Array.isArray(value.personaIds) && value.personaIds.length > 0;

  if (hasCharacterId && hasCharacterIds) {
    ctx.addIssue({
      code: "custom",
      path: ["characterIds"],
      message: "Use either characterId or characterIds, not both.",
    });
  }

  if (hasPersonaId && hasPersonaIds) {
    ctx.addIssue({
      code: "custom",
      path: ["personaIds"],
      message: "Use either personaId or personaIds, not both.",
    });
  }

  if (value.isGlobal === true && (hasCharacterId || hasCharacterIds || hasPersonaId || hasPersonaIds)) {
    ctx.addIssue({
      code: "custom",
      path: ["isGlobal"],
      message: "Global lorebooks cannot also target specific characters or personas.",
    });
  }
});

const filterModeSchema = z.enum(["any", "include", "exclude"]);

const additionalMatchingSourceSchema = z.enum([
  "character_name",
  "character_description",
  "character_personality",
  "character_scenario",
  "character_tags",
  "persona_description",
  "persona_tags",
]);

const activationConditionSchema = z.object({
  field: z.string(),
  operator: z.enum(["equals", "not_equals", "contains", "not_contains", "gt", "lt"]),
  value: z.string(),
});

const lorebookEntryScheduleSchema = z.object({
  activeTimes: z.array(z.string()).prefault([]),
  activeDates: z.array(z.string()).prefault([]),
  activeLocations: z.array(z.string()).prefault([]),
});

export const createLorebookEntrySchema = z.object({
  lorebookId: z.string(),
  name: z.string().min(1).max(200),
  content: z.string().default(""),
  description: z.string().default(""),
  sourceChatId: z.string().nullable().default(null),
  sourceMessageId: z.string().nullable().default(null),
  keys: z.array(z.string()).prefault([]),
  secondaryKeys: z.array(z.string()).prefault([]),
  enabled: z.boolean().default(true),
  constant: z.boolean().default(false),
  selective: z.boolean().default(false),
  selectiveLogic: z.enum(["and", "and_all", "or", "not", "not_all"]).default("and"),
  probability: z.number().nullable().default(null),
  scanDepth: z.number().nullable().default(null),
  matchWholeWords: z.boolean().default(false),
  caseSensitive: z.boolean().default(false),
  useRegex: z.boolean().default(false),
  characterFilterMode: filterModeSchema.default("any"),
  characterFilterIds: z.array(z.string()).prefault([]),
  characterTagFilterMode: filterModeSchema.default("any"),
  characterTagFilters: z.array(z.string()).prefault([]),
  generationTriggerFilterMode: filterModeSchema.default("any"),
  generationTriggerFilters: z.array(z.string()).prefault([]),
  additionalMatchingSources: z.array(additionalMatchingSourceSchema).prefault([]),
  position: z.number().int().min(0).max(2).default(0),
  depth: z.number().int().min(0).default(4),
  order: z.number().int().default(100),
  sortOrder: z.number().int().optional(),
  role: z.enum(["system", "user", "assistant"]).default("system"),
  sticky: z.number().nullable().default(null),
  cooldown: z.number().nullable().default(null),
  delay: z.number().nullable().default(null),
  ephemeral: z.number().int().min(0).nullable().default(null),
  group: z.string().default(""),
  groupWeight: z.number().nullable().default(null),
  folderId: z.string().nullable().default(null),
  preventRecursion: z.boolean().default(false),
  excludeRecursion: z.boolean().default(false),
  delayUntilRecursion: z.boolean().default(false),
  groupOverride: z.boolean().default(false),
  useGroupScoring: z.boolean().default(false),
  locked: z.boolean().default(false),
  excludeFromVectorization: z.boolean().default(false),
  tag: z.string().default(""),
  relationships: z.record(z.string(), z.string()).prefault({}),
  dynamicState: z.record(z.string(), z.unknown()).prefault({}),
  activationConditions: z.array(activationConditionSchema).prefault([]),
  schedule: lorebookEntryScheduleSchema.nullable().default(null),
  embedding: z.array(z.number()).nullable().optional(),
  embeddingModel: z.string().nullable().optional(),
  embeddingConnectionId: z.string().nullable().optional(),
  embeddingUpdatedAt: z.string().nullable().optional(),
});

export const updateLorebookEntrySchema = patchSchema(createLorebookEntrySchema);

export type CreateLorebookInput = z.input<typeof createLorebookSchema>;
export type UpdateLorebookInput = z.infer<typeof updateLorebookSchema>;
export type CreateLorebookEntryInput = z.input<typeof createLorebookEntrySchema>;
export type UpdateLorebookEntryInput = z.infer<typeof updateLorebookEntrySchema>;
export type CreateLorebookFolderInput = z.input<typeof createLorebookFolderSchema>;
export type UpdateLorebookFolderInput = z.infer<typeof updateLorebookFolderSchema>;
