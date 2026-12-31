import { z } from "zod";
import { patchSchema } from "./patch-schema";

export const lorebookCategorySchema = z.enum(["world", "character", "npc", "spellbook", "uncategorized"]);

const lorebookScopeSchema = z.object({
  mode: z.enum(["all", "disabled", "specific"]).default("all"),
  chatIds: z.array(z.string()).default([]),
});

export const createLorebookFolderSchema = z.object({
  lorebookId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  parentFolderId: z.string().nullable().default(null),
  enabled: z.boolean().default(true),
  collapsed: z.boolean().default(false),
  order: z.number().int().default(0),
  sortOrder: z.number().int().default(0),
});

export const updateLorebookFolderSchema = patchSchema(createLorebookFolderSchema);

const lorebookGeneratedBySchema = z.enum(["user", "agent", "import", "lorebook-maker", "game-session"]);

const createLorebookBaseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().default(""),
  category: lorebookCategorySchema.default("uncategorized"),
  imagePath: z.string().nullable().default(null),
  characterId: z.string().nullable().optional(),
  characterIds: z.array(z.string()).optional(),
  personaId: z.string().nullable().optional(),
  personaIds: z.array(z.string()).optional(),
  chatId: z.string().nullable().default(null),
  isGlobal: z.boolean().default(false),
  enabled: z.boolean().default(true),
  scope: lorebookScopeSchema.optional(),
  scanDepth: z.number().int().min(0).default(10),
  tokenBudget: z.number().int().min(0).default(8192),
  recursiveScanning: z.boolean().default(true),
  maxRecursionDepth: z.number().int().min(0).default(3),
  excludeFromVectorization: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  folderId: z.string().nullable().optional(),
  generatedBy: lorebookGeneratedBySchema.nullable().default(null),
  sourceAgentId: z.string().nullable().default(null),
});

function validateLorebookScopeTargets(
  data: {
    characterId?: string | null;
    characterIds?: string[];
    personaId?: string | null;
    personaIds?: string[];
    isGlobal?: boolean;
  },
  ctx: z.RefinementCtx,
) {
  const hasCharacterId = typeof data.characterId === "string" && data.characterId.trim().length > 0;
  const hasCharacterIds = Array.isArray(data.characterIds) && data.characterIds.length > 0;
  const hasPersonaId = typeof data.personaId === "string" && data.personaId.trim().length > 0;
  const hasPersonaIds = Array.isArray(data.personaIds) && data.personaIds.length > 0;

  if (hasCharacterId && hasCharacterIds) {
    ctx.addIssue({
      code: "custom",
      path: ["characterIds"],
      message: "Specify either characterId or characterIds, not both",
    });
  }

  if (hasPersonaId && hasPersonaIds) {
    ctx.addIssue({
      code: "custom",
      path: ["personaIds"],
      message: "Specify either personaId or personaIds, not both",
    });
  }

  if (data.isGlobal === true && (hasCharacterId || hasCharacterIds || hasPersonaId || hasPersonaIds)) {
    ctx.addIssue({
      code: "custom",
      path: ["isGlobal"],
      message: "Global lorebooks cannot target specific characters or personas",
    });
  }
}

export const createLorebookSchema = createLorebookBaseSchema.superRefine(validateLorebookScopeTargets);

export const updateLorebookSchema = patchSchema(createLorebookBaseSchema).superRefine(validateLorebookScopeTargets);

const activationConditionSchema = z.object({
  field: z.string(),
  operator: z.enum(["equals", "not_equals", "contains", "not_contains", "gt", "lt"]),
  value: z.string(),
});

const lorebookScheduleSchema = z.object({
  activeTimes: z.array(z.string()).optional(),
  activeDates: z.array(z.string()).optional(),
  activeLocations: z.array(z.string()).optional(),
});

const lorebookMatchingSourceSchema = z.enum([
  "character_name",
  "character_description",
  "character_personality",
  "character_scenario",
  "character_tags",
  "persona_description",
  "persona_tags",
]);

const lorebookFilterModeSchema = z.enum(["any", "include", "exclude"]);

export const createLorebookEntrySchema = z.object({
  lorebookId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  content: z.string().default(""),
  description: z.string().default(""),
  sourceChatId: z.string().nullable().default(null),
  sourceMessageId: z.string().nullable().default(null),
  keys: z.array(z.string()).default([]),
  secondaryKeys: z.array(z.string()).default([]),
  selective: z.boolean().default(false),
  selectiveLogic: z.enum(["and", "and_all", "not", "not_all", "or"]).default("and"),
  constant: z.boolean().default(false),
  enabled: z.boolean().default(true),
  position: z.number().int().default(0),
  role: z.enum(["system", "user", "assistant"]).default("system"),
  depth: z.number().int().min(0).default(4),
  order: z.number().int().default(100),
  sortOrder: z.number().int().optional(),
  probability: z.number().min(0).max(100).nullable().default(null),
  useRegex: z.boolean().default(false),
  matchWholeWords: z.boolean().default(false),
  caseSensitive: z.boolean().default(false),
  ephemeral: z.number().int().min(0).nullable().default(null),
  group: z.string().default(""),
  groupWeight: z.number().min(0).nullable().default(null),
  folderId: z.string().nullable().default(null),
  locked: z.boolean().default(false),
  preventRecursion: z.boolean().default(false),
  excludeRecursion: z.boolean().default(false),
  delayUntilRecursion: z.boolean().default(false),
  groupOverride: z.boolean().default(false),
  useGroupScoring: z.boolean().default(false),
  tag: z.string().default(""),
  relationships: z.record(z.string(), z.string()).default({}),
  dynamicState: z.record(z.string(), z.unknown()).default({}),
  scanDepth: z.number().int().min(0).nullable().default(null),
  sticky: z.number().int().min(0).nullable().default(null),
  cooldown: z.number().int().min(0).nullable().default(null),
  delay: z.number().int().min(0).nullable().default(null),
  activationConditions: z.array(activationConditionSchema).default([]),
  schedule: lorebookScheduleSchema.nullable().default(null),
  excludeFromVectorization: z.boolean().default(false),
  embedding: z.array(z.number()).nullable().optional(),
  embeddingModel: z.string().nullable().optional(),
  embeddingConnectionId: z.string().nullable().optional(),
  embeddingUpdatedAt: z.string().nullable().optional(),
  additionalMatchingSources: z.array(lorebookMatchingSourceSchema).default([]),
  characterFilterMode: lorebookFilterModeSchema.default("any"),
  characterFilterIds: z.array(z.string()).default([]),
  characterTagFilterMode: lorebookFilterModeSchema.default("any"),
  characterTagFilters: z.array(z.string()).default([]),
  generationTriggerFilterMode: lorebookFilterModeSchema.default("any"),
  generationTriggerFilters: z.array(z.string()).default([]),
});

export const updateLorebookEntrySchema = patchSchema(createLorebookEntrySchema);

export type CreateLorebookFolderInput = z.input<typeof createLorebookFolderSchema>;
export type UpdateLorebookFolderInput = z.infer<typeof updateLorebookFolderSchema>;
export type CreateLorebookInput = z.input<typeof createLorebookSchema>;
export type UpdateLorebookInput = z.infer<typeof updateLorebookSchema>;
export type CreateLorebookEntryInput = z.input<typeof createLorebookEntrySchema>;
export type UpdateLorebookEntryInput = z.infer<typeof updateLorebookEntrySchema>;
