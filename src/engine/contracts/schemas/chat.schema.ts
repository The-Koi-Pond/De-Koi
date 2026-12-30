import { z } from "zod";
import { defaultBackgroundAgentIdsForNewChat } from "../constants/chat-modes";

export const chatModeSchema = z.preprocess(
  (value) => (value === "visual_novel" ? "roleplay" : value),
  z.enum(["conversation", "roleplay", "fanfic", "trance"]),
);

const createChatBaseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mode: chatModeSchema.default("roleplay"),
  characterIds: z.array(z.string()).default([]),
  groupId: z.string().nullable().optional(),
  folderId: z.string().nullable().optional(),
  personaId: z.string().nullable().optional(),
  promptPresetId: z.string().nullable().optional(),
  connectionId: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const createChatSchema = createChatBaseSchema.transform((data) => {
  const activeAgentIds = defaultBackgroundAgentIdsForNewChat(data.mode);
  if (activeAgentIds.length === 0) {
    return data;
  }
  return {
    ...data,
    metadata: {
      activeAgentIds,
      enableAgents: true,
      ...(data.metadata ?? {}),
    },
  };
});

export const createMessageSchema = z
  .object({
    chatId: z.string().min(1).optional(),
    role: z.enum(["system", "user", "assistant", "narrator", "tool"]).default("user"),
    content: z.string().default(""),
    characterId: z.string().nullable().optional(),
    activeSwipeIndex: z.number().int().min(0).default(0),
    swipes: z
      .array(
        z
          .object({
            content: z.string(),
            extra: z.record(z.string(), z.unknown()).optional(),
          })
          .passthrough(),
      )
      .optional(),
    images: z.array(z.string()).optional(),
    attachments: z.array(z.record(z.string(), z.unknown())).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((data, ctx) => {
    const effectiveSwipeCount = data.swipes && data.swipes.length > 0 ? data.swipes.length : 1;
    if (data.activeSwipeIndex >= effectiveSwipeCount) {
      ctx.addIssue({
        code: "custom",
        path: ["activeSwipeIndex"],
        message: "activeSwipeIndex must be less than swipe count",
      });
    }
  });

const summaryEntrySchema = z.object({
  summary: z.string(),
  keyDetails: z.array(z.string()).default([]),
});

export const summariesPatchSchema = z.object({
  daySummaries: z.record(z.string(), summaryEntrySchema.nullable()).optional(),
  weekSummaries: z.record(z.string(), summaryEntrySchema.nullable()).optional(),
  deleteDayKeys: z.array(z.string()).optional(),
  deleteWeekKeys: z.array(z.string()).optional(),
});

export const markAutonomousUnreadSchema = z.object({
  characterId: z.string().nullable().optional(),
  count: z.number().int().min(1).nullable().optional(),
});

export type CreateChatInput = z.input<typeof createChatSchema>;
export type CreateMessageInput = z.input<typeof createMessageSchema>;
export type SummariesPatchInput = z.input<typeof summariesPatchSchema>;
export type MarkAutonomousUnreadInput = z.input<typeof markAutonomousUnreadSchema>;
