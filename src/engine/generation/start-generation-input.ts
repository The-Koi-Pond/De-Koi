import { z } from "zod";

import type { AgentDebugEntry } from "../contracts/types/agent";
import { GENERATION_GUIDE_SOURCES, type GenerationGuideSource } from "../shared/text/generation-guide";
import type { ImageStyleProfileSettings } from "./image-style-profiles";

export interface AgentInjectionOverride {
  agentType: string;
  agentName?: string;
  text: string;
}

interface StartGenerationImagePromptSettings {
  includeAppearances?: boolean;
  format?: "descriptive" | "tags";
  styleProfileId?: string | null;
  styleProfiles?: ImageStyleProfileSettings;
}

interface StartGenerationRequestMessage {
  role?: string;
  content?: unknown;
  [key: string]: unknown;
}

export interface StartGenerationInput {
  chatId: string;
  connectionId?: string | null;
  message?: string | null;
  userMessage?: string | null;
  regenerateMessageId?: string | null;
  continueMessageId?: string | null;
  forCharacterId?: string | null;
  promptPresetId?: string | null;
  parameters?: Record<string, unknown>;
  mentionedCharacterNames?: string[];
  attachments?: unknown[];
  agentInjectionOverrides?: AgentInjectionOverride[];
  userStatus?: string;
  userActivity?: string;
  userTimeZone?: string | null;
  streaming?: boolean;
  trimIncompleteModelOutput?: boolean;
  debugMode?: boolean;
  debugSink?: (entry: Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }) => void;
  hideAutomatedSummarySourceMessages?: boolean;
  impersonate?: boolean;
  impersonatePresetId?: string | null;
  impersonateConnectionId?: string | null;
  impersonateBlockAgents?: boolean;
  impersonatePromptTemplate?: string | null;
  generationGuide?: string | null;
  generationGuideSource?: GenerationGuideSource | null;
  generationProfileMode?: string | null;
  historyLimit?: number | null;
  historyMessageIds?: string[] | null;
  messages?: StartGenerationRequestMessage[] | null;
  textsFirst?: boolean | null;
  textsFirstPhoto?: "send" | "withhold" | null;
  voiceNote?: "send" | null;
  voiceCallDeliveryTags?: boolean | null;
  keepStreamedTextOnFailure?: boolean | null;
  savedExtra?: Record<string, unknown>;
  imagePromptSettings?: StartGenerationImagePromptSettings;
  [key: string]: unknown;
}

const agentInjectionOverrideSchema = z.object({
  agentType: z.string(),
  agentName: z.string().optional(),
  text: z.string(),
});

function nullToUndefined<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((value) => (value === null ? undefined : value), schema);
}

const startGenerationInputSchema = z
  .object({
    chatId: z.string(),
    connectionId: z.string().nullable().optional(),
    message: z.string().nullable().optional(),
    userMessage: z.string().nullable().optional(),
    regenerateMessageId: z.string().nullable().optional(),
    continueMessageId: z.string().nullable().optional(),
    forCharacterId: z.string().nullable().optional(),
    promptPresetId: z.string().nullable().optional(),
    parameters: nullToUndefined(z.record(z.string(), z.unknown()).prefault({})),
    mentionedCharacterNames: nullToUndefined(z.array(z.string()).prefault([])),
    attachments: nullToUndefined(z.array(z.unknown()).prefault([])),
    agentInjectionOverrides: nullToUndefined(z.array(agentInjectionOverrideSchema).prefault([])),
    userStatus: nullToUndefined(z.string().prefault("active")),
    userActivity: nullToUndefined(z.string().prefault("")),
    userTimeZone: z.string().nullable().optional(),
    streaming: nullToUndefined(z.boolean().prefault(true)),
    trimIncompleteModelOutput: nullToUndefined(z.boolean().prefault(false)),
    debugMode: nullToUndefined(z.boolean().prefault(false)),
    hideAutomatedSummarySourceMessages: nullToUndefined(z.boolean().prefault(false)),
    impersonate: nullToUndefined(z.boolean().prefault(false)),
    impersonatePresetId: z.string().nullable().optional(),
    impersonateConnectionId: z.string().nullable().optional(),
    impersonateBlockAgents: nullToUndefined(z.boolean().prefault(false)),
    impersonatePromptTemplate: z.string().nullable().optional(),
    generationGuide: z.string().nullable().optional(),
    generationGuideSource: z.enum(GENERATION_GUIDE_SOURCES).nullable().prefault(null),
    generationProfileMode: z.string().nullable().optional(),
    historyLimit: z.number().nullable().optional(),
    historyMessageIds: z.array(z.string()).nullable().optional(),
    messages: z
      .array(
        z
          .object({
            role: z.string().optional(),
            content: z.unknown().optional(),
          })
          .passthrough(),
      )
      .nullable()
      .optional(),
    textsFirst: z.boolean().nullable().optional(),
    textsFirstPhoto: z.enum(["send", "withhold"]).nullable().optional(),
    voiceNote: z.enum(["send"]).nullable().optional(),
    voiceCallDeliveryTags: z.boolean().nullable().optional(),
    keepStreamedTextOnFailure: z.boolean().nullable().optional(),
    savedExtra: nullToUndefined(z.record(z.string(), z.unknown()).optional()),
    imagePromptSettings: z
      .object({
        includeAppearances: z.boolean().optional(),
        format: z.enum(["descriptive", "tags"]).optional(),
        styleProfileId: z.string().nullable().optional(),
        styleProfiles: z.unknown().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export function normalizeStartGenerationInput(input: unknown): StartGenerationInput {
  const result = startGenerationInputSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "input";
        return `${path}: ${issue.message}`;
      })
      .join("; ");
    throw new Error(`Invalid generation request: ${details}`);
  }
  return result.data as StartGenerationInput;
}
