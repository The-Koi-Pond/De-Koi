import { z } from "zod";

import type { LlmGateway } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { pickHelperConnection } from "../../../generation/helper-connection";
import { isModelRouteError } from "../../../generation/model-routing";
import { readString, type JsonRecord } from "../../../generation/runtime-records";
import { generateStructured } from "../../../generation/structured-generation";
import { errorMessage } from "../../../shared/error-text";
import { coachSystemPrompt, coachUserPrompt, type CoachAdvice } from "./coach-prompt";
import { loadCoachSource } from "./coach-source";

export type RoleplayCoachErrorCode =
  | "chat_not_found"
  | "not_roleplay"
  | "connection_unavailable"
  | "invalid_output"
  /** The model call itself failed (provider down, not signed in, rate limited); the message says why. */
  | "model_failed";

export class RoleplayCoachError extends Error {
  constructor(
    public readonly code: RoleplayCoachErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RoleplayCoachError";
  }
}

export interface RoleplayCoachCapabilities {
  storage: StorageGateway;
  llm: LlmGateway;
}

export interface AskRoleplayCoachInput {
  chatId: string;
  /** The message box's unsent text; when present the coach reviews it instead of the last sent reply. */
  draft?: string;
  /** The card being replaced by "Another angle". */
  previous?: CoachAdvice | null;
}

const text = z.string().trim().min(1).max(2000);

// Lenient on purpose: a missing or empty tieItBack just leaves that row off the card.
const adviceSchema = z.object({
  verdict: z.enum(["rut", "good"]).catch("rut"),
  whatISee: text,
  askYourself: text,
  tieItBack: z
    .string()
    .nullish()
    .transform((value) => value?.trim() || null),
  tryNext: text,
});

function isUserFacing(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === "user_facing";
}

async function loadRoleplayChat(storage: StorageGateway, chatId: string): Promise<JsonRecord> {
  const chat = await storage.get<JsonRecord>("chats", chatId);
  if (!chat) throw new RoleplayCoachError("chat_not_found", "This chat no longer exists.");
  if (readString(chat.mode).trim() !== "roleplay") {
    throw new RoleplayCoachError("not_roleplay", "The scene coach is only available in Roleplay chats.");
  }
  return chat;
}

/**
 * One card of advice on the user's own writing (one model call, plus one repair call if the answer
 * doesn't parse). Reads only what is on the page (never a campaign's hidden plan) and saves nothing
 * to the chat. Aborting `signal` stops waiting for the answer; the gateway may still finish the call.
 */
export async function askRoleplayCoach(
  capabilities: RoleplayCoachCapabilities,
  input: AskRoleplayCoachInput,
  signal?: AbortSignal,
): Promise<CoachAdvice> {
  const { storage, llm } = capabilities;
  const chat = await loadRoleplayChat(storage, input.chatId);
  const source = await loadCoachSource(storage, input.chatId);

  let connectionId: string;
  try {
    ({ connectionId } = await pickHelperConnection(storage, "coach", chat, {
      chatId: input.chatId,
      job: "advice",
      missing: "Pick a connection for this chat first.",
      gone: "This chat's connection was deleted. Pick another one first.",
      allowRandom: true,
    }));
  } catch (error) {
    // A broken route, no connection on the chat, or a deleted one; storage failures pass through.
    if (isModelRouteError(error) || isUserFacing(error)) {
      throw new RoleplayCoachError("connection_unavailable", errorMessage(error));
    }
    throw error;
  }

  let generated: Awaited<ReturnType<typeof generateStructured<z.infer<typeof adviceSchema>>>>;
  try {
    generated = await generateStructured(
      { llm },
      {
        taskName: "roleplay-coach",
        connectionId,
        messages: [
          { role: "system", content: coachSystemPrompt() },
          {
            role: "user",
            content: coachUserPrompt(source, { draft: input.draft ?? "", previous: input.previous ?? null }),
          },
        ],
        parameters: { temperature: 0.8, max_tokens: 700 },
        schema: adviceSchema,
        schemaDescription:
          '{"verdict":"rut"|"good","whatISee":"string","askYourself":"string","tieItBack":"string or null","tryNext":"string"}',
        maxRepairAttempts: 1,
        failureMessage: "The coach's answer didn't make sense. Try again.",
      },
      signal,
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    // The original stays as the cause so the UI can tell provider copy from internal text.
    throw new RoleplayCoachError("model_failed", errorMessage(error), { cause: error });
  }
  if (!generated.ok) throw new RoleplayCoachError("invalid_output", generated.failure.message);
  return generated.data;
}
