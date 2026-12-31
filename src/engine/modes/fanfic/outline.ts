import type { LlmGateway } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import type { FanficOutline, FanficState } from "../../contracts/types/fanfic";
import { extractLeadingThinkingBlocks } from "../../generation-core/llm/inline-thinking";
import { loadCharacters, loadPersona, scanLorebooksForText } from "../../generation/prompt-assembly";
import { isRecord, parseRecord, readString } from "../../generation/runtime-records";
import { parseGameJsonish } from "../../shared/parsing-jsonish";
import { fanficLoreScanText } from "./lore";
import {
  buildFanficOutlineMessages,
  fanficInvolvesPersona,
  fanficUserReplacement,
  renderFanficCastCards,
} from "./prompts";
import { normalizeFanficOutline, readFanficState } from "./request";
import { userFacingError } from "../../shared/user-facing-error";
import { pickHelperConnection } from "../../generation/helper-connection";
import { completeFanficText, FANFIC_HELPER_MAX_TOKENS, FANFIC_CONNECTION_GONE, FANFIC_NO_CONNECTION } from "./llm-json";

export class FanficOutlineParseError extends Error {
  readonly raw: string;

  constructor(raw: string) {
    super("The model's outline could not be read. Try again, or pick a different connection.");
    this.name = "FanficOutlineParseError";
    this.raw = raw;
  }
}

export class FanficOutlineCountError extends Error {
  constructor(received: number, requested: number) {
    super(
      `The outline came back with ${received} chapter${received === 1 ? "" : "s"} instead of ${requested}. Try again, or change the chapter count.`,
    );
    this.name = "FanficOutlineCountError";
  }
}

function jsonCandidate(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

/** Reads the model's outline reply and the title it suggests; throws when it holds no usable chapters. */
export function parseFanficOutlineReply(raw: string): { title: string; outline: FanficOutline } {
  const clean = extractLeadingThinkingBlocks(raw).cleanText;
  let parsed: unknown = null;
  try {
    parsed = parseGameJsonish(jsonCandidate(clean));
  } catch {
    parsed = null;
  }
  const outline = normalizeFanficOutline(parsed);
  if (!outline) throw new FanficOutlineParseError(raw);
  return { title: isRecord(parsed) ? readString(parsed.title).trim().slice(0, 200) : "", outline };
}

/** The name a fic starts with, until its first plan names it. */
const DEFAULT_FIC_NAME = "New Fanfic";

/** Names a fic that still has its starting name after the plan; a name the requester chose stays. */
async function nameFanficFromPlan(storage: StorageGateway, chatId: string, title: string): Promise<void> {
  if (!title || title === "Untitled") return;
  // Read again: planning takes a while, and the fic may have been renamed meanwhile.
  const chat = await storage.get("chats", chatId);
  if (isRecord(chat) && readString(chat.name).trim() === DEFAULT_FIC_NAME) {
    await storage.update("chats", chatId, { name: title });
  }
}

export interface GenerateFanficOutlineInput {
  chatId: string;
  connectionId?: string | null;
}

/**
 * Plans the fic and stores the outline on `metadata.fanfic`. The outline starts approved when the
 * requester chose to skip review, so chapter 1 can be written right away.
 */
export async function generateFanficOutline(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: GenerateFanficOutlineInput,
  signal?: AbortSignal,
): Promise<FanficState> {
  const chat = await deps.storage.get("chats", input.chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "fanfic") throw new Error("Outlines are only written for fanfic chats.");
  const state = readFanficState(parseRecord(chat.metadata));
  if (!state) throw userFacingError("Fill in the fanfic request first.");
  const { connectionId } = await pickHelperConnection(deps.storage, "fanficPlanning", chat, {
    chatId: input.chatId,
    connectionId: input.connectionId,
    job: "outline",
    missing: FANFIC_NO_CONNECTION,
    gone: FANFIC_CONNECTION_GONE,
    allowRandom: true,
  });

  const [characters, persona, worldInfo] = await Promise.all([
    loadCharacters(deps.storage, chat),
    loadPersona(deps.storage, chat),
    scanLorebooksForText(deps.storage, chat, fanficLoreScanText(state.request)),
  ]);
  const fanficPersona = fanficInvolvesPersona(state.request, {
    explicitPersonaId: readString(chat.personaId).trim() || null,
    personaName: persona?.name ?? null,
  })
    ? persona
    : null;
  const messages = buildFanficOutlineMessages({
    request: state.request,
    castCards: renderFanficCastCards(characters, undefined, fanficUserReplacement(state.request, fanficPersona)),
    worldInfo,
    researchNotes: state.research?.notes,
    persona: fanficPersona,
  });
  // A long fic's outline outgrows the usual ceiling: room to think, plus each chapter's title and summary.
  const maxTokens = Math.max(FANFIC_HELPER_MAX_TOKENS, 4096 + state.request.chapterCount * 400);
  const raw = await completeFanficText(deps.llm, { connectionId, messages, maxTokens, temperature: 1 }, signal);
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  const { title, outline } = parseFanficOutlineReply(raw);
  // The reader, progress, and export all count against the request, so only an exact plan is stored.
  if (outline.chapters.length !== state.request.chapterCount) {
    throw new FanficOutlineCountError(outline.chapters.length, state.request.chapterCount);
  }
  const next: FanficState = { ...state, outline, outlineApproved: !state.request.reviewOutline };
  await nameFanficFromPlan(deps.storage, input.chatId, title);
  await deps.storage.patchChatMetadata(input.chatId, { fanfic: next });
  return next;
}

/**
 * The requester's reviewed outline, normalized and held to the requested chapter count, ready to store
 * as approved. Rows with neither title nor beats are dropped by normalization, so blanking a chapter
 * fails here instead of quietly shortening the fic.
 */
export function approveFanficOutline(state: FanficState, edited: FanficOutline): FanficState {
  const outline = normalizeFanficOutline(edited);
  const received = outline?.chapters.length ?? 0;
  if (!outline || received !== state.request.chapterCount) {
    throw new FanficOutlineCountError(received, state.request.chapterCount);
  }
  return { ...state, outline, outlineApproved: true };
}

/**
 * The requester's edit of an outline already being written from, normalized. The chapter count stays the outline's
 * own (written chapters keep their numbers), so blanking a chapter fails here instead of renumbering the fic.
 */
export function editFanficOutline(state: FanficState, edited: FanficOutline): FanficState {
  const planned = state.outline?.chapters.length ?? 0;
  const outline = normalizeFanficOutline(edited);
  const received = outline?.chapters.length ?? 0;
  if (!outline || received !== planned) throw new FanficOutlineCountError(received, planned);
  return { ...state, outline };
}
