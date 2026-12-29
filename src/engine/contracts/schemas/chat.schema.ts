import { z } from "zod";

import { defaultBackgroundAgentIdsForNewChat } from "../constants/chat-modes";

export const chatModeSchema = z.preprocess(
  (value) => (value === "visual_novel" ? "roleplay" : value),
  z.enum(["conversation", "roleplay", "fanfic", "trance"]),
);

export const createChatSchema = z
  .object({
    name: z.string().min(1).max(200),
    mode: chatModeSchema,
    characterIds: z.array(z.string()).prefault([]),
    groupId: z.string().nullable().default(null),
    personaId: z.string().nullable().default(null),
    promptPresetId: z.string().nullable().default(null),
    connectionId: z.string().nullable().default(null),
  })
  .transform((chat): typeof chat & { metadata?: { activeAgentIds: string[]; enableAgents: boolean } } => {
    const activeAgentIds = defaultBackgroundAgentIdsForNewChat(chat.mode);
    if (activeAgentIds.length > 0) {
      return {
        ...chat,
        metadata: {
          activeAgentIds,
          enableAgents: true,
        },
      };
    }
    return chat;
  });

export const createMessageSchema = z
  .object({
    chatId: z.string(),
    role: z.enum(["user", "assistant", "system", "narrator"]),
    characterId: z.string().nullable().default(null),
    content: z.string(),
    extra: z.record(z.string(), z.unknown()).optional(),
    activeSwipeIndex: z.number().int().min(0).optional(),
    swipes: z.array(z.object({ content: z.string() }).passthrough()).optional(),
  })
  .superRefine((value, ctx) => {
    const effectiveSwipeCount = value.swipes?.length ? value.swipes.length : 1;
    if (value.activeSwipeIndex !== undefined && value.activeSwipeIndex >= effectiveSwipeCount) {
      ctx.addIssue({
        code: "custom",
        path: ["activeSwipeIndex"],
        message: "activeSwipeIndex must resolve to an existing swipe",
      });
    }
  });

const summaryEntrySchema = z.object({
  summary: z.string(),
  keyDetails: z.array(z.string()),
});

export const summariesPatchSchema = z.object({
  daySummaries: z.record(z.string(), summaryEntrySchema).optional(),
  weekSummaries: z.record(z.string(), summaryEntrySchema).optional(),
});

export const markAutonomousUnreadSchema = z.object({
  characterId: z.string().min(1).nullable().optional().default(null),
  count: z.number().int().positive().max(100).optional().default(1),
});

export type CreateChatInput = z.infer<typeof createChatSchema>;
export type CreateMessageInput = z.input<typeof createMessageSchema>;
export type SummariesPatchInput = z.infer<typeof summariesPatchSchema>;
export type MarkAutonomousUnreadInput = z.infer<typeof markAutonomousUnreadSchema>;
