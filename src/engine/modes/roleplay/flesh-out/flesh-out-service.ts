import type { LlmGateway } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { pickHelperConnection } from "../../../generation/helper-connection";
import { isModelRouteError } from "../../../generation/model-routing";
import { readString, type JsonRecord } from "../../../generation/runtime-records";
import { errorMessage } from "../../../shared/error-text";
import { completeCoachText } from "../coach/coach-call";
import { loadCoachSource } from "../coach/coach-source";
import { fleshOutSystemPrompt, fleshOutUserPrompt } from "./flesh-out-prompt";

export type FleshOutErrorCode =
  | "empty_sketch"
  | "chat_not_found"
  | "not_roleplay"
  | "connection_unavailable"
  | "invalid_output"
  /** The model call itself failed (provider down, not signed in, rate limited); the message says why. */
  | "model_failed";

export class FleshOutError extends Error {
  constructor(
    public readonly code: FleshOutErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "FleshOutError";
  }
}

export interface FleshOutCapabilities {
  storage: StorageGateway;
  llm: LlmGateway;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The reply as it should land in the message box: no code fence or speaker label the model added anyway. */
function cleanReply(text: string, personaName: string): string {
  let reply = text.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(reply);
  if (fenced) reply = fenced[1]!.trim();
  if (personaName) {
    const label = new RegExp(`^(?:\\*\\*)?${escapeRegExp(personaName)}:(?:\\*\\*)?\\s*`, "i");
    reply = reply.replace(label, "");
  }
  return reply.trim();
}

function isUserFacing(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === "user_facing";
}

async function loadRoleplayChat(storage: StorageGateway, chatId: string): Promise<JsonRecord> {
  const chat = await storage.get<JsonRecord>("chats", chatId);
  if (!chat) throw new FleshOutError("chat_not_found", "This chat no longer exists.");
  if (readString(chat.mode).trim() !== "roleplay") {
    throw new FleshOutError("not_roleplay", "Flesh it out is only available in Roleplay chats.");
  }
  return chat;
}

/**
 * Turns the player's quick sketch into the fuller reply they would have written, in their own style, in one
 * model call. Reads only what is on the page (never a campaign's hidden plan) and saves nothing: the caller
 * puts the text in the message box for the player to edit and send. Aborting `signal` cancels the model call.
 */
export async function fleshOutReply(
  capabilities: FleshOutCapabilities,
  input: { chatId: string; sketch: string },
  signal?: AbortSignal,
): Promise<string> {
  const { storage, llm } = capabilities;
  const sketch = input.sketch.trim();
  if (!sketch) throw new FleshOutError("empty_sketch", 'Type a quick sketch first, like "kiss him, pull his hair".');
  const chat = await loadRoleplayChat(storage, input.chatId);
  const source = await loadCoachSource(storage, input.chatId);

  let connectionId: string;
  try {
    ({ connectionId } = await pickHelperConnection(storage, "fleshOut", chat, {
      chatId: input.chatId,
      job: "reply",
      missing: "Pick a connection for this chat first.",
      gone: "This chat's connection was deleted. Pick another one first.",
      allowRandom: true,
    }));
  } catch (error) {
    // A broken route, no connection on the chat, or a deleted one; storage failures pass through.
    if (isModelRouteError(error) || isUserFacing(error)) {
      throw new FleshOutError("connection_unavailable", errorMessage(error));
    }
    throw error;
  }

  let answer: string;
  try {
    answer = await completeCoachText(
      llm,
      {
        connectionId,
        messages: [
          { role: "system", content: fleshOutSystemPrompt() },
          { role: "user", content: fleshOutUserPrompt(source, sketch) },
        ],
        temperature: 0.8,
        maxTokens: 900,
      },
      signal,
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    // The original stays as the cause so the UI can tell provider copy from internal text.
    throw new FleshOutError("model_failed", errorMessage(error), { cause: error });
  }
  const reply = cleanReply(answer, source.personaName);
  if (!reply) throw new FleshOutError("invalid_output", "The model came back empty. Try again.");
  return reply;
}
