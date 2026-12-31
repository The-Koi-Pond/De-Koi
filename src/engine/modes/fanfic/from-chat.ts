// ──────────────────────────────────────────────
// Turning a chat, roleplay or trance session into a fic
// ──────────────────────────────────────────────
// The chat's model reads what happened in it and drafts an AO3-style request for a fic that retells that story (for a
// trance session: the session itself, as a scene between the guide and the listener). A new
// fic starts from the draft: the request form opens filled in, the requester changes anything and starts the fic as
// usual. Nothing is planned or written until then, and the chat itself is left as it is.
import type { LlmGateway, LlmMessage } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import {
  FANFIC_POVS,
  FANFIC_RATINGS,
  FANFIC_SETTINGS,
  FANFIC_WARNINGS,
  type FanficRequest,
} from "../../contracts/types/fanfic";
import { resolveBackgroundTextConnection } from "../../generation/background-llm-connection";
import { effectiveMaxContext } from "../../generation/context-window";
import { loadCharacters, loadPersona } from "../../generation/prompt-assembly";
import { isRecord, parseRecord, readString, type JsonRecord } from "../../generation/runtime-records";
import { readSourceUncardedNames } from "../../shared/source-cast";
import {
  chatTranscriptLines,
  fanficCanonChapterLines,
  fitTranscript,
  tranceSessionLines,
} from "../../shared/text/chat-transcript";
import { userFacingError } from "../../shared/user-facing-error";
import { loadConnectionRow } from "../../generation/helper-connection";
import {
  completeFanficJson,
  FANFIC_NO_CONNECTION,
  fanficCallBudget,
  fanficMessageChars,
  FanficReplyParseError,
  parseFanficJsonReply,
  FANFIC_HELPER_MAX_TOKENS,
} from "./llm-json";
import { FANFIC_LINK_MODES, linkFanficChat } from "./links";
import { defaultFanficRequest, normalizeFanficRequest, readFanficState } from "./request";

/** The chat modes a fic can be made from. */
export const FANFIC_SOURCE_MODES: ReadonlySet<string> = new Set([
  "conversation",
  "roleplay",
  "visual_novel",
  "trance",
  "fanfic",
]);

/** Where a fic made from a chat came from (`metadata.fanficSource`). */
export interface FanficSource {
  version: 1;
  chatId: string;
  mode: string;
  name: string;
}

/** A card's or persona's description is context here, not the point: the transcript is. */
const PROFILE_MAX_CHARS = 1500;
const TRANSCRIPT_DEFAULT_CHARS = 120_000;
const TRANSCRIPT_MAX_CHARS = 200_000;
const MAX_CHAPTERS = 12;

/** The request a fic made from a chat starts with, until the requester submits the form; null for any other fic. */
export function readFanficDraftRequest(metadata: unknown): FanficRequest | null {
  const raw = parseRecord(metadata).fanficDraftRequest;
  return isRecord(raw) ? normalizeFanficRequest(raw) : null;
}

export function readFanficSource(metadata: unknown): FanficSource | null {
  const raw = parseRecord(parseRecord(metadata).fanficSource);
  const chatId = readString(raw.chatId).trim();
  if (raw.version !== 1 || !chatId) return null;
  return { version: 1, chatId, mode: readString(raw.mode), name: readString(raw.name) };
}

function profile(name: string, description: string): string {
  const text = description.trim();
  return text ? `${name}: ${text.length > PROFILE_MAX_CHARS ? `${text.slice(0, PROFILE_MAX_CHARS)}…` : text}` : name;
}

function rulesForSource(scriptStyle?: string, sourceMode?: string): string {
  const isFic = sourceMode === "fanfic";
  const intro = isFic
    ? "You turn an existing fanfic into a request for a sequel or spin-off fanfic on AO3. Read the original fic and its metadata, then draft a fresh request that picks up where it left off (or explores an open thread from it) while carrying forward its world, characters, relationships, and tone."
    : scriptStyle === "scene"
      ? "You turn a scripted scene into a request for a fanfic that retells its story as prose. The person who played the script wants it written up as a fic, the way they would request one on AO3. Read the whole transcript and fill in the request for them, keeping the scene's actual characters, tone, dialogue, and beats (do not add hypnosis or trance elements unless the transcript itself has them)."
      : scriptStyle === "unwind"
        ? "You turn a guided relaxation session into a request for a fanfic that retells it as prose. The person who played the session wants it written up as a fic, the way they would request one on AO3. Read the whole transcript and fill in the request for them as the calm, grounding scene it was (do not add hypnosis or trance framing unless the transcript itself has it)."
        : "You turn a chat, roleplay or hypnosis session into a request for a fanfic that retells its story as prose. The person who had the chat wants it written up as a fic, the way they would request one on AO3. Read the whole chat and fill in the request for them. A hypnosis session (a character guiding the user's character into trance, in parts) is retold as the scene it was: the two of them, what the guide said and did to them, and how it felt.";
  const povGuidance =
    sourceMode === "trance"
      ? `  "pov": one of ${FANFIC_POVS.map((value) => `"${value}"`).join(", ")}; prefer "second" for scripts and hypnosis sessions unless the transcript clearly uses another point of view,`
      : `  "pov": one of ${FANFIC_POVS.map((value) => `"${value}"`).join(", ")}, the one this story reads best in,`;
  const promptGuidance = isFic
    ? [
        "The prompt is the heart of it. Open with a tight recap of where the original fic left everyone (the canon events, changed relationships, promises, secrets, and unfinished threads that carry over). Then set up a clear sequel premise picking up from that point — do not simply retell the original fic. Plain sentences, at most 4,000 characters.",
        "Keep to what the original fic established: carry over its fandom, cast, tone, and rating unless a gentler or sharper sequel naturally fits.",
      ]
    : [
        "The prompt is the heart of it. Open with a line or two on the world and on who the user's character is and what the chat established about them: the fic has no other record of them. Then retell what happened in the chat in order: how it starts, the turning points, the choices the characters made, how it ends or where it stopped. Name what has to carry over: key lines, promises, secrets, running jokes. Retell it; don't continue past where the chat stopped. Plain sentences, at most 4,000 characters.",
        "Keep to what the chat shows. Don't invent events, and don't soften or heighten it: the rating and warnings follow what is actually there.",
      ];
  return [
    intro,
    "",
    "Reply with one JSON object and nothing else:",
    "{",
    '  "fandom": the canon the characters come from when they are from an existing work, else "Original Work",',
    '  "existingCanon": true when the fandom is an existing work worth looking up, else false,',
    '  "characters": every character who matters, by name, the user\'s character included,',
    '  "relationships": the relationships the story actually built, "A/B" for romantic, "A & B" for platonic,',
    `  "rating": one of ${FANFIC_RATINGS.map((value) => `"${value}"`).join(", ")}, for what the story actually contains,`,
    `  "warnings": any of ${FANFIC_WARNINGS.map((value) => `"${value}"`).join(", ")} that the story contains, else [],`,
    '  "tags": up to 10 tropes and tags, as on AO3,',
    `  "setting": one of ${FANFIC_SETTINGS.map((value) => `"${value}"`).join(", ")} relative to the fandom ("canon" for Original Work),`,
    '  "settingNotes": only when the setting isn\'t "canon": what is different from canon, else "",',
    povGuidance,
    '  "povCharacter": whose point of view, when it is one character\'s,',
    `  "chapterCount": 1 for a short story, more when it has distinct stages, at most ${MAX_CHAPTERS},`,
    '  "prompt": the story to write',
    "}",
    "",
    ...promptGuidance,
  ].join("\n");
}

function buildMessages(input: {
  chatName: string;
  characters: string[];
  persona: string;
  summary: string;
  sourceMode?: string;
  scriptStyle?: string;
  ficContext?: string;
  transcript: { text: string; left: number };
}): LlmMessage[] {
  const isFic = input.sourceMode === "fanfic";
  const parts = [
    `## The ${isFic ? "original fic" : "chat"}: ${input.chatName || "Untitled"}`,
    input.ficContext?.trim() ? input.ficContext.trim() : "",
    input.characters.length > 0 ? `## The characters\n${input.characters.join("\n\n")}` : "",
    isFic ? "" : `## The user's character\n${input.persona}`,
    input.summary.trim() ? `## What happened earlier, in summary\n${input.summary.trim()}` : "",
    `## The ${isFic ? "fic chapters" : "chat"}, oldest first${input.transcript.left > 0 ? ` (the first ${input.transcript.left} ${isFic ? "chapters" : "messages"} are left out; the summary covers them when there is one)` : ""}\n${input.transcript.text}`,
    "Write the request now.",
  ];
  return [
    { role: "system", content: rulesForSource(input.scriptStyle, input.sourceMode) },
    { role: "user", content: parts.filter(Boolean).join("\n\n") },
  ];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The drafted request: the model's picks, the app's defaults for the rest. Adults are never confirmed for the requester. */
function parseDraft(raw: string, options: { sourceMode?: string; personaName?: string } = {}): FanficRequest {
  const reply = parseFanficJsonReply(raw);
  if (!reply || !readString(reply.prompt).trim()) throw new FanficReplyParseError("The draft has no story prompt.");
  const chapters = Number(reply.chapterCount);
  const rawPov = readString(reply.pov).trim();
  const rawPovCharacter = readString(reply.povCharacter).trim();
  const tranceDefaultsToSecond =
    options.sourceMode === "trance" &&
    (!rawPov ||
      (rawPov === "third_limited" &&
        (!rawPovCharacter ||
          (!!options.personaName && rawPovCharacter.toLowerCase() === options.personaName.toLowerCase()))));
  const request = normalizeFanficRequest({
    ...defaultFanficRequest(),
    fandom: readString(reply.fandom),
    characters: stringList(reply.characters),
    relationships: stringList(reply.relationships),
    rating: readString(reply.rating),
    warnings: stringList(reply.warnings),
    tags: stringList(reply.tags).slice(0, 10),
    setting: readString(reply.setting),
    settingNotes: readString(reply.settingNotes),
    pov: tranceDefaultsToSecond ? "second" : rawPov,
    povCharacter: tranceDefaultsToSecond ? "" : rawPovCharacter,
    chapterCount: Number.isFinite(chapters) ? Math.min(MAX_CHAPTERS, Math.max(1, Math.round(chapters))) : undefined,
    prompt: readString(reply.prompt),
    adultsConfirmed: false,
    research: reply.existingCanon === true,
  });
  // The form only shows setting notes for a setting that isn't canon: nothing goes in that the requester can't see.
  return request.setting === "canon" ? { ...request, settingNotes: "" } : request;
}

/** The chat's own model, else the app's default text model. */
async function draftConnection(storage: StorageGateway, chat: JsonRecord): Promise<{ id: string; row: JsonRecord }> {
  const own = readString(chat.connectionId).trim();
  const row = own ? await loadConnectionRow(storage, own) : null;
  if (row) return { id: own, row };
  const fallback = await resolveBackgroundTextConnection(storage).catch(() => null);
  const id = readString(fallback?.id).trim();
  if (!fallback || !id) throw userFacingError(FANFIC_NO_CONNECTION);
  return { id, row: fallback };
}

function lorebookIds(chat: JsonRecord): string[] {
  const ids = parseRecord(chat.metadata).activeLorebookIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
}

/**
 * Makes a new fic from a chat, roleplay, script or fic: drafts its request from the source and creates the fic with
 * the source's characters, lorebooks and model. Returns the new fic's chat; its request form opens filled in with the
 * draft.
 */
export async function startFanficFromChat(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: { chatId: string },
  options: { signal?: AbortSignal } = {},
): Promise<JsonRecord> {
  const chat = await deps.storage.get<JsonRecord>("chats", input.chatId);
  if (!isRecord(chat)) throw userFacingError("That chat is no longer here.");
  const mode = readString(chat.mode).trim();
  if (!FANFIC_SOURCE_MODES.has(mode) || (mode === "fanfic" && readString(chat.ownerChatId).trim())) {
    throw userFacingError("Only chats, roleplays, scripts and fics can be turned into a fic.");
  }

  const [messages, characters, persona] = await Promise.all([
    deps.storage.listChatMessages<JsonRecord>(input.chatId),
    loadCharacters(deps.storage, chat),
    loadPersona(deps.storage, chat),
  ]);
  const personaName = persona?.name.trim() || "The user's character";
  const guideLabel =
    characters.length > 0
      ? characters.map((character) => character.name).join(" & ")
      : readSourceUncardedNames(chat).join(" & ") || "The guide";
  const lines =
    mode === "trance"
      ? tranceSessionLines(chat.metadata, { guide: guideLabel, listener: personaName })
      : mode === "fanfic"
        ? fanficCanonChapterLines(messages.filter(isRecord))
        : chatTranscriptLines(messages.filter(isRecord), {
            characters: new Map(characters.map((character) => [character.id, character.name])),
            only: characters.length === 1 ? characters[0]!.name : null,
            persona: personaName,
          });
  if (!lines.some((line) => !line.note)) {
    throw userFacingError(
      mode === "trance"
        ? "This session hasn't been written yet, so there's nothing to turn into a fic."
        : mode === "fanfic"
          ? "This fic has no chapters yet, so there's nothing to spin off from."
          : "There's nothing in this chat to turn into a fic yet.",
    );
  }

  const connection = await draftConnection(deps.storage, chat);
  const metadata = parseRecord(chat.metadata);
  const scriptStyle =
    mode === "trance"
      ? readString(parseRecord(parseRecord(metadata.trance).request).style).trim() || undefined
      : undefined;
  const sourceFicState = mode === "fanfic" ? readFanficState(metadata) : null;
  const ficContext = sourceFicState
    ? [
        "## Original fic details",
        sourceFicState.request.fandom ? `Fandom: ${sourceFicState.request.fandom}` : "",
        sourceFicState.request.characters.length > 0
          ? `Characters: ${sourceFicState.request.characters.join(", ")}`
          : "",
        sourceFicState.request.relationships.length > 0
          ? `Relationships: ${sourceFicState.request.relationships.join(", ")}`
          : "",
        `Rating: ${sourceFicState.request.rating}`,
        sourceFicState.request.tags.length > 0 ? `Tags: ${sourceFicState.request.tags.join(", ")}` : "",
        sourceFicState.outline?.summary ? `Summary: ${sourceFicState.outline.summary}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : undefined;
  const sourceTitle =
    (mode === "fanfic" ? sourceFicState?.outline?.title.trim() : "") || readString(chat.name).trim() || "Untitled";
  const frame = {
    chatName: sourceTitle,
    characters: characters.map((character) => profile(character.name, character.description)),
    persona: profile(personaName, persona?.description ?? ""),
    summary: readString(metadata.summary),
    sourceMode: mode,
    scriptStyle,
    ficContext,
  };
  const budget = fanficCallBudget(effectiveMaxContext(connection.row, {}), {
    maxReplyTokens: FANFIC_HELPER_MAX_TOKENS,
    fixedChars: fanficMessageChars(buildMessages({ ...frame, transcript: { text: "", left: 0 } })),
    defaultChars: TRANSCRIPT_DEFAULT_CHARS,
    maxChars: TRANSCRIPT_MAX_CHARS,
    what: mode === "fanfic" ? "spinning off a new fic from this one" : "turning this chat into a fic",
  });
  const request = await completeFanficJson(
    deps.llm,
    {
      connectionId: connection.id,
      messages: buildMessages({ ...frame, transcript: fitTranscript(lines, budget.proseChars) }),
      maxTokens: budget.replyTokens,
    },
    (raw) => parseDraft(raw, { sourceMode: mode, personaName: persona?.name.trim() || undefined }),
    options.signal,
  );
  if (options.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");

  const source: FanficSource = { version: 1, chatId: input.chatId, mode, name: sourceTitle };
  const fic = await deps.storage.create<JsonRecord>("chats", {
    name: `${sourceTitle} (${mode === "fanfic" ? "sequel" : "fic"})`,
    mode: "fanfic",
    characterIds: Array.isArray(chat.characterIds) ? chat.characterIds : [],
    groupId: null,
    folderId: null,
    personaId: readString(chat.personaId).trim() || persona?.id || null,
    promptPresetId: null,
    connectionId: connection.id,
    connectedChatId: null,
    metadata: { fanficDraftRequest: request, fanficSource: source, activeLorebookIds: lorebookIds(chat) },
  });
  // Linked both ways, so each knows what happens in the other from here on.
  if (FANFIC_LINK_MODES.has(mode)) {
    await linkFanficChat(deps.storage, { ficChatId: readString(fic.id), chatId: input.chatId });
  }
  return fic;
}
