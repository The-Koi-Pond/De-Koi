import { z } from "zod";
import { deepPatchSchema, patchSchema } from "./patch-schema";

export const characterMemoryPersistenceSchema = z.enum(["chat", "character"]);

export const depthPromptSchema = z.object({
  prompt: z.string().default(""),
  depth: z.number().int().min(0).default(4),
  role: z.enum(["system", "user", "assistant"]).default("system"),
});

export const publicProfileSchema = z
  .object({
    displayName: z.string().optional(),
    handle: z.string().optional(),
    bio: z.string().optional(),
  })
  .passthrough();

export const musicFavoriteSongSchema = z.object({
  title: z.string(),
  artist: z.string().optional(),
  url: z.string().optional(),
});

export const musicProfileSchema = z
  .object({
    publicListeningEnabled: z.boolean().optional(),
    favoriteGenres: z.array(z.string()).optional(),
    favoriteArtists: z.array(z.string()).optional(),
    favoriteSongs: z.array(musicFavoriteSongSchema).optional(),
    vibeNotes: z.string().optional(),
  })
  .passthrough();

export const characterExtensionsSchema = z
  .object({
    talkativeness: z.number().default(0.5),
    fav: z.boolean().default(false),
    world: z.string().default(""),
    depth_prompt: depthPromptSchema.prefault({}),
    backstory: z.string().optional(),
    appearance: z.string().optional(),
    nameColor: z.string().optional(),
    dialogueColor: z.string().optional(),
    boxColor: z.string().optional(),
    trackerCardColors: z.unknown().optional(),
    avatarCrop: z.unknown().optional(),
    conversationAvatar: z.unknown().optional(),
    publicProfile: publicProfileSchema.nullable().optional(),
    musicProfile: musicProfileSchema.nullable().optional(),
    sceneBackgrounds: z
      .array(
        z.object({
          background: z.string(),
          name: z.string(),
          keywords: z.array(z.string()).default([]),
        }),
      )
      .optional(),
    rpgStats: z.unknown().optional(),
    behavioralInterpretation: z.unknown().optional(),
  })
  .passthrough();

export const characterBookEntrySchema = z
  .object({
    id: z.number().optional(),
    keys: z.array(z.string()).default([]),
    secondary_keys: z.array(z.string()).optional(),
    comment: z.string().optional(),
    content: z.string().default(""),
    constant: z.boolean().optional(),
    selective: z.boolean().optional(),
    insertion_order: z.number().default(100),
    enabled: z.boolean().default(true),
    position: z.string().optional(),
    priority: z.number().default(10),
    name: z.string().optional(),
    case_sensitive: z.boolean().optional(),
    extensions: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export const characterBookSchema = z
  .object({
    name: z.string().optional(),
    description: z.string().optional(),
    scan_depth: z.number().optional(),
    token_budget: z.number().optional(),
    recursive_scanning: z.boolean().optional(),
    extensions: z.record(z.string(), z.unknown()).optional(),
    entries: z.array(characterBookEntrySchema).default([]),
  })
  .passthrough();

export const characterDataSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().default(""),
    personality: z.string().default(""),
    scenario: z.string().default(""),
    first_mes: z.string().default(""),
    mes_example: z.string().default(""),
    creator_notes: z.string().default(""),
    system_prompt: z.string().default(""),
    post_history_instructions: z.string().default(""),
    alternate_greetings: z.array(z.string()).default([]),
    tags: z.array(z.string()).default([]),
    creator: z.string().default(""),
    character_version: z.string().default("1.0"),
    extensions: characterExtensionsSchema.prefault({}),
    character_book: characterBookSchema.nullable().default(null),
  })
  .passthrough();

export const characterCardV2Schema = z.object({
  spec: z.literal("chara_card_v2"),
  spec_version: z.literal("2.0"),
  data: characterDataSchema,
});

export const createCharacterSchema = z
  .object({
    data: characterDataSchema,
    comment: z.string().nullable().optional(),
    avatarPath: z.string().nullable().optional(),
    memoryPersistence: characterMemoryPersistenceSchema.optional(),
  })
  .passthrough();

export const updateCharacterSchema = z
  .object({
    data: deepPatchSchema(characterDataSchema)
      .extend({
        character_book: patchSchema(characterBookSchema.omit({ entries: true }))
          .extend({ entries: z.array(patchSchema(characterBookEntrySchema)).optional() })
          .nullable()
          .optional(),
      })
      .optional(),
    comment: z.string().nullable().optional(),
    avatarPath: z.string().nullable().optional(),
    memoryPersistence: characterMemoryPersistenceSchema.optional(),
  })
  .passthrough();

export const createGroupSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  characterIds: z.array(z.string()).default([]),
  collapsed: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export const updateGroupSchema = patchSchema(createGroupSchema);

export const createPersonaGroupSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().default(""),
  personaIds: z.array(z.string()).default([]),
  collapsed: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export const updatePersonaGroupSchema = patchSchema(createPersonaGroupSchema);

export type CreateCharacterInput = z.input<typeof createCharacterSchema>;
export type UpdateCharacterInput = z.infer<typeof updateCharacterSchema>;
export type CreateGroupInput = z.input<typeof createGroupSchema>;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;
export type CreatePersonaGroupInput = z.input<typeof createPersonaGroupSchema>;
export type UpdatePersonaGroupInput = z.infer<typeof updatePersonaGroupSchema>;
