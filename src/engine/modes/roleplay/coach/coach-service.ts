import type { LlmGateway } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { pickHelperConnection } from "../../../generation/helper-connection";
import { isModelRouteError } from "../../../generation/model-routing";
import { readString, type JsonRecord } from "../../../generation/runtime-records";
import { errorMessage } from "../../../shared/error-text";
import { completeCoachText } from "./coach-call";
import { coachSystemPrompt, coachUserPrompt, readCoachBrief } from "./coach-prompt";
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
  /** The note being replaced by "Another take". */
  previous?: string | null;
}

/** How much the reviewed reply or draft needs changing, in the coach's own judgement. */
export type CoachVerdict = "nothing" | "tweak" | "fix";

export interface CoachNote {
  /** Null when the model gave no verdict line (or there was nothing to judge yet). */
  verdict: CoachVerdict | null;
  text: string;
}

// "VERDICT: tweak", "**Verdict:** Nothing to fix", "verdict - worth fixing", ...
const VERDICT_LINE = /^[\s*_#>]*verdict[\s*_]*[:\-–—][\s*_]*(nothing|small tweak|tweak|worth fixing|fix)\b/i;

/** Takes the coach's verdict line off its answer. Only the first line that looks like one is read. */
function splitVerdict(answer: string): { verdict: CoachVerdict | null; rest: string } {
  const lines = answer.split("\n");
  const index = lines.findIndex((line) => VERDICT_LINE.test(line));
  if (index < 0) return { verdict: null, rest: answer };
  const word = VERDICT_LINE.exec(lines[index]!)![1]!.toLowerCase();
  const verdict: CoachVerdict = word.includes("tweak") ? "tweak" : word.includes("fix") ? "fix" : "nothing";
  lines.splice(index, 1);
  return { verdict, rest: lines.join("\n") };
}

/**
 * The note as the player should read it: plain sentences. Models sometimes add a heading, a bold label or
 * bullets despite the prompt, so those are taken off.
 */
function cleanCoachNote(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
        .replace(/^\s*\*\*[^*\n]{1,40}:\*\*\s*/, "")
        .replace(/\*\*([^*\n]+)\*\*/g, "$1"),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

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
 * A few sentences from the coach on the user's own writing, with its verdict, in one model call, following
 * the chat's coach brief when there is one. Reads only what is on the page and the brief (never a campaign's
 * hidden plan) and saves nothing to the chat. Aborting `signal` cancels the model call.
 */
export async function askRoleplayCoach(
  capabilities: RoleplayCoachCapabilities,
  input: AskRoleplayCoachInput,
  signal?: AbortSignal,
): Promise<CoachNote> {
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

  const userPrompt = coachUserPrompt(source, {
    draft: input.draft ?? "",
    previous: input.previous ?? null,
    brief: readCoachBrief(chat.metadata),
  });
  let answer: string;
  try {
    answer = await completeCoachText(
      llm,
      {
        connectionId,
        messages: [
          { role: "system", content: coachSystemPrompt() },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.8,
        maxTokens: 600,
      },
      signal,
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    // The original stays as the cause so the UI can tell provider copy from internal text.
    throw new RoleplayCoachError("model_failed", errorMessage(error), { cause: error });
  }
  const { verdict, rest } = splitVerdict(answer);
  const text = cleanCoachNote(rest);
  if (!text) throw new RoleplayCoachError("invalid_output", "The coach didn't say anything. Try again.");
  return { verdict, text };
}
