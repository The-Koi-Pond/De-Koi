import { z } from "zod";
import { chatModeSchema } from "./chat.schema";
import { patchSchema } from "./patch-schema";

export const chatPresetSettingsSchema = z
  .object({
    connectionId: z.string().nullable().optional(),
    promptPresetId: z.string().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const createChatPresetSchema = z.object({
  name: z.string().trim().min(1).max(120),
  mode: chatModeSchema,
  settings: chatPresetSettingsSchema.prefault({}),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(false),
});

export const updateChatPresetSchema = patchSchema(createChatPresetSchema).strict();

export type ChatPresetSettingsInput = z.input<typeof chatPresetSettingsSchema>;
export type CreateChatPresetInput = Omit<z.input<typeof createChatPresetSchema>, "mode"> & {
  mode: z.output<typeof chatModeSchema>;
};
export type UpdateChatPresetInput = z.infer<typeof updateChatPresetSchema>;
