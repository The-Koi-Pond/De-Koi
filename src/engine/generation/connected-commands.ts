import type { IntegrationGateway } from "../capabilities/integrations";
import type { LlmGateway } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import type { VisualAssetGateway } from "../capabilities/visual-assets";
import { connectionImagePromptWording } from "../contracts/constants/image-generation-defaults";
import { normalizeGeneratedImageResult } from "../contracts/generated-image";
import type { GenerationEvent } from "../contracts/types/generation";
import { illustrationReferencesForRequest } from "../generation-core/images/illustration-reference-selection";
import { extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import {
  commandCapabilityEnabled,
  conversationCommandCapabilities,
  conversationCommandPromptEnabled,
  conversationSelfieCommandEnabled,
} from "../modes/chat/commands/activation";
import {
  parseCharacterCommands,
  parseDirectMessageCommands,
  type CharacterCommand,
  type CreateCharacterCommand,
  type CreateLorebookCommand,
  type CreatePersonaCommand,
  type CreatePresetCommand,
  type DirectMessageCommand,
  type UpdateCharacterCommand,
  type UpdateLorebookCommand,
  type UpdatePersonaCommand,
} from "../modes/chat/commands/character-commands";
import { readMessageReactions, withMessageReaction } from "../modes/chat/core/message-reactions";
import { stripConversationPromptTimestamps } from "../modes/chat/core/summaries/transcript-sanitize";
import { isSelfieAttachment } from "../modes/chat/selfies/selfie-attachment";
import { sceneRequestFromTag, startRoleplayScene } from "../modes/roleplay/scene/scene-start";
import { MUSIC_RECENT_TRACKS_KEY, readChatMusicRecentTracks, withMusicRecentTrack } from "../shared/music/chat-music";
import { userFacingError } from "../shared/user-facing-error";
import { activeCharacterIds } from "./active-characters";
import {
  appendSelfieReferenceGuidance,
  avatarReferenceImage,
  characterImageReferenceSubject,
  fullBodySpriteReferenceImage,
  referenceGuidanceSuitsImageConnection,
} from "./character-image-references";
import { sha256MemoryId } from "./deterministic-memory-id";
import {
  compileImagePrompt,
  createDefaultImageStyleProfileSettings,
  type ImageStyleProfileSettings,
} from "./image-style-profiles";
import { resolveConversationSelfieSystemPrompt } from "./prompt-overrides";
import {
  boolish,
  isRecord,
  newId,
  nowIso,
  parseArray,
  parseRecord,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";

export interface ConnectedCommandResult {
  displayContent: string;
  createdNotes: JsonRecord[];
  executedCommands: string[];
  events: GenerationEvent[];
  assistantAttachments: JsonRecord[];
  suppressAssistantMessage: boolean;
}

interface SelfieImagePromptSettings {
  includeAppearances?: boolean;
  format?: "descriptive" | "tags";
  styleProfileId?: string | null;
  styleProfiles?: ImageStyleProfileSettings;
}

interface PersistConnectedCommandOptions {
  pendingSelfieIntent?: boolean;
  selfieRequest?: string;
  reactionTarget?: { messageId: string; reactorId: string } | null;
  textsFirstPhoto?: "send" | "withhold";
  textsFirstCharacterId?: string | null;
  replyingCharacterId?: string | null;
}

const DEFAULT_SELFIE_WIDTH = 512;
const DEFAULT_SELFIE_HEIGHT = 768;
const SCHEDULE_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const SELFIE_DECLINE_RE =
  /(?:^|[.!?]\s*)(?:not yet|nope|nah)\b|\b(?:can(?:not|'t)|won't|will not|unable to|refuse to|rather not|do not|don't)\s+(?:have\s+(?:a\s+)?(?:selfie|photo|pic|picture)|send|share|take|snap|give|show)\b|\b(?:aren't|are not|not)\s+getting\s+(?:one|a\s+(?:selfie|photo|pic|picture))\b|\bno\s+(?:selfie|photo|pic|picture)s?\b/i;

const SELFIE_CLAIM_OR_HANDOVER_RE =
  /(?:\b(?:send(?:ing)?|shar(?:e|ing)|tak(?:e|ing)|snapp?(?:ing)?|attach(?:ing)?|here(?:'s| is))\s+(?:you\s+)?(?:a\s+|my\s+|this\s+|one\s+|another\s+|quick\s+)?(?:selfie|photo|pic|picture|shot|one|it)\b|\balready\s+(?:taking|snapping|sending)\s+(?:it|one)\b|\b(?:here|there)\s+you\s+(?:go|are)\b|(?:^|[.!?]\s*)here[.!,](?:\s|$)|\blook\s+(?:at\s+this|closely)\b)/i;

const SELFIE_NSFW_REQUEST_RE = /\b(?:nude|naked|nsfw|unclothed|no clothes|nothing on|undressed|explicit)\b/i;

const SELFIE_CLOTHING_CHANGE_RE =
  /\b(?:shirtless|topless|bottomless|underwear|lingerie|swimsuit|bikini|pajamas|pyjamas|robe|towel|bathrobe|wearing\s+\w+|dressed\s+(?:in|as)|outfit|costume|uniform|suit|dress|hoodie|sweater|jeans|shorts|without\s+(?:your\s+|their\s+|his\s+|her\s+)?(?:shirt|jacket|coat|cape|armor|armour|clothes))\b/i;

const SELFIE_REMOVE_HEADWEAR_RE =
  /\b(?:hat\s+off|no\s+hat|without\s+(?:your\s+|their\s+|his\s+|her\s+)?(?:hat|hood|cap|helmet|crown|mask|headwear|glasses)|bareheaded|bare-headed)\b/i;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function connectedNoteTargetsChat(note: JsonRecord, chatId: string): boolean {
  const targetChatId = readString(note.targetChatId).trim();
  return !targetChatId || targetChatId === chatId;
}

function connectedNoteStorageChatId(chat: JsonRecord): string {
  const connectedChatId = readString(chat.connectedChatId).trim();
  return connectedChatId || readString(chat.id).trim();
}

export function pruneConnectedConversationNotes(notes: JsonRecord[], chatId: string, budgetChars = 4000): JsonRecord[] {
  const limit = Math.max(0, Math.floor(budgetChars));
  const keepIndexes = new Set<number>();
  let usedChars = 0;
  let keptNewest = false;

  for (let index = notes.length - 1; index >= 0; index -= 1) {
    const note = notes[index]!;
    if (readString(note.type) !== "note" || !connectedNoteTargetsChat(note, chatId)) {
      keepIndexes.add(index);
      continue;
    }
    const noteChars = readString(note.content).length;
    if (!keptNewest) {
      keepIndexes.add(index);
      usedChars += noteChars;
      keptNewest = true;
      continue;
    }
    if (usedChars + noteChars <= limit) {
      keepIndexes.add(index);
      usedChars += noteChars;
    }
  }

  return notes.filter((_note, index) => keepIndexes.has(index));
}

export async function consumePendingConnectedInfluences(storage: StorageGateway, chat: JsonRecord): Promise<void> {
  const chatId = readString(chat.id).trim();
  const mode = readString(chat.mode || chat.chatMode, "conversation").trim();
  const meta = parseRecord(chat.metadata);
  if (!chatId || (mode !== "roleplay" && mode !== "conversation") || !readString(chat.connectedChatId).trim()) {
    return;
  }
  if (readString(meta.sceneStatus) === "active") return;

  const notes = parseArray(chat.notes).filter(isRecord);
  let changed = false;
  const consumedAt = nowIso();
  const nextNotes = notes.map((note) => {
    if (
      readString(note.type) !== "influence" ||
      !connectedNoteTargetsChat(note, chatId) ||
      boolish(note.consumed, false)
    ) {
      return note;
    }
    changed = true;
    return { ...note, consumed: true, consumedAt };
  });

  if (!changed) return;
  await storage.update("chats", chatId, { notes: nextNotes });
}

export async function spotifyCommandAvailable(chat: JsonRecord, integrations?: IntegrationGateway): Promise<boolean> {
  if (!conversationCommandPromptEnabled(chat)) return false;
  if (!commandCapabilityEnabled(conversationCommandCapabilities(chat), ["spotify", "music"])) return false;
  const spotify = integrations?.music?.spotify;
  if (!spotify?.isReady) return false;
  return spotify.isReady().catch(() => false);
}

function parseResolution(
  value: unknown,
  fallbackWidth = DEFAULT_SELFIE_WIDTH,
  fallbackHeight = DEFAULT_SELFIE_HEIGHT,
): {
  width: number;
  height: number;
} {
  const text = readString(value).trim();
  const match = text.match(/^(\d{2,4})\s*[x×]\s*(\d{2,4})$/i);
  if (!match) return { width: fallbackWidth, height: fallbackHeight };
  const width = Number.parseInt(match[1]!, 10);
  const height = Number.parseInt(match[2]!, 10);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 64 || height < 64) {
    return { width: fallbackWidth, height: fallbackHeight };
  }
  return { width, height };
}

function joinUniqueTags(parts: readonly (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const raw of part.split(",")) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result.join(", ");
}

function characterDisplayName(character: JsonRecord | null | undefined, fallback = "Character"): string {
  if (!character) return fallback;
  const data = parseRecord(character.data);
  return readString(data.name).trim() || readString(character.name).trim() || fallback;
}

function characterAppearanceText(character: JsonRecord | null | undefined): string {
  if (!character) return "";
  const data = parseRecord(character.data);
  const extensions = parseRecord(data.extensions);
  return (
    readString(extensions.appearance).trim() ||
    readString(data.appearance).trim() ||
    readString(data.description).trim()
  );
}

async function resolveSelfieImageConnection(
  storage: StorageGateway,
  chatMeta: JsonRecord,
  character: JsonRecord | null,
): Promise<{ connectionId: string; connection: JsonRecord | null }> {
  const extensions = parseRecord(parseRecord(character?.data).extensions);
  const charConnectionId = readString(extensions.selfieImageConnectionId).trim();
  if (charConnectionId) {
    const charConnection = await storage.get<unknown>("connections", charConnectionId).catch(() => null);
    if (isRecord(charConnection)) {
      return { connectionId: charConnectionId, connection: charConnection };
    }
  }
  const chatConnectionId = readString(chatMeta.imageGenConnectionId).trim();
  if (!chatConnectionId) return { connectionId: "", connection: null };
  const chatConnection = await storage.get<unknown>("connections", chatConnectionId).catch(() => null);
  return {
    connectionId: chatConnectionId,
    connection: isRecord(chatConnection) ? chatConnection : null,
  };
}

async function resolveSelfieReferenceImages(
  visuals: VisualAssetGateway | undefined,
  chatMeta: JsonRecord,
  character: JsonRecord | null,
  characterId: string,
  characterName: string,
): Promise<string[]> {
  if (!boolish(chatMeta.selfieUseAvatarReferences, false) || !character) return [];
  const subject = characterImageReferenceSubject(character, "character", characterId);
  const spriteRef = await fullBodySpriteReferenceImage(visuals, subject);
  const chosenRef = spriteRef || (await avatarReferenceImage(visuals, subject));
  if (!chosenRef) return [];
  return illustrationReferencesForRequest([{ image: chosenRef, subjectName: characterName }]).referenceImages;
}

function buildSelfieFilename(characterName: string, ext: string): string {
  const slug = characterName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `selfie_${slug || "character"}_${Date.now()}.${ext}`;
}

export async function regenerateSelfieAttachment(args: {
  storage: StorageGateway;
  integrations: IntegrationGateway;
  visuals?: VisualAssetGateway;
  chatId: string;
  messageId: string;
  attachment: { galleryId?: string | null; url?: string | null };
}): Promise<JsonRecord> {
  const chat = await args.storage.get<JsonRecord>("chats", args.chatId);
  if (!isRecord(chat)) throw userFacingError("Chat not found.");
  const message = await args.storage.getChatMessage<JsonRecord>(args.messageId);
  if (!isRecord(message)) throw userFacingError("Message not found.");

  const extra = parseRecord(message.extra);
  const attachments = parseArray(extra.attachments).filter(isRecord);
  const targetGalleryId = readString(args.attachment.galleryId).trim();
  const targetUrl = readString(args.attachment.url).trim();

  const targetIndex = attachments.findIndex((entry) => {
    if (!isSelfieAttachment(entry)) return false;
    if (targetGalleryId && readString(entry.galleryId).trim() === targetGalleryId) return true;
    if (targetUrl && readString(entry.url).trim() === targetUrl) return true;
    return false;
  });
  if (targetIndex < 0) throw userFacingError("Selfie attachment was not found on this message.");

  const target = attachments[targetIndex]!;
  const chatMeta = parseRecord(chat.metadata);
  const characterId =
    readString(target.characterId).trim() ||
    readString(message.characterId).trim() ||
    activeCharacterIds(chat)[0] ||
    "";
  const character = characterId ? await args.storage.get<JsonRecord>("characters", characterId) : null;
  const characterName = characterDisplayName(character);

  const { connectionId } = await resolveSelfieImageConnection(
    args.storage,
    chatMeta,
    isRecord(character) ? character : null,
  );
  if (!connectionId) {
    throw userFacingError("Choose an image connection for selfies in chat or character settings first.");
  }

  const prompt = readString(target.prompt).trim();
  if (!prompt) throw userFacingError("This selfie has no saved prompt to regenerate from.");

  const savedNegativePrompt = typeof target.negativePrompt === "string" ? target.negativePrompt.trim() : "";
  const extensions = parseRecord(parseRecord(character?.data).extensions);
  const negativePrompt =
    savedNegativePrompt ||
    joinUniqueTags([readString(chatMeta.selfieNegativePrompt).trim(), readString(extensions.selfieAvoidTags).trim()]);

  const savedWidth = Math.trunc(readNumber(target.width, 0));
  const savedHeight = Math.trunc(readNumber(target.height, 0));
  const { width, height } =
    savedWidth >= 64 && savedHeight >= 64
      ? { width: savedWidth, height: savedHeight }
      : parseResolution(chatMeta.selfieResolution);

  const referenceImages = await resolveSelfieReferenceImages(
    args.visuals,
    chatMeta,
    isRecord(character) ? character : null,
    characterId,
    characterName,
  );

  const generated = await args.integrations.image.generate({
    connectionId,
    kind: "selfie",
    reviewId: newId("selfie"),
    reviewTitle: `Selfie: ${characterName}`,
    prompt,
    negativePrompt,
    width,
    height,
    ...(referenceImages.length > 0 ? { referenceImages } : {}),
  });

  const normalized = normalizeGeneratedImageResult(generated);
  if (!normalized.dataUrl) throw userFacingError("Image provider returned an empty selfie.");

  const fallbackFilename = buildSelfieFilename(characterName, normalized.ext);
  const description = readString(target.description).trim();
  const galleryRow = await args.storage.create<JsonRecord>("gallery", {
    chatId: args.chatId,
    filename: fallbackFilename,
    dataUrl: normalized.dataUrl,
    mimeType: normalized.mimeType,
    prompt,
    negativePrompt,
    width,
    height,
    kind: "selfie",
    ...(characterId ? { characterId } : {}),
    ...(description ? { description } : {}),
  });

  const storedFilename =
    readString(galleryRow?.filename).trim() || readString(galleryRow?.filePath).trim() || fallbackFilename;
  const storedUrl = readString(galleryRow?.url).trim() || normalized.dataUrl;
  const nextAttachment: JsonRecord = {
    ...target,
    type: "image",
    kind: "selfie",
    galleryId: readString(galleryRow?.id).trim() || readString(target.galleryId).trim(),
    url: storedUrl,
    filename: storedFilename,
    prompt,
    negativePrompt,
    width,
    height,
    ...(characterId ? { characterId } : {}),
  };

  const nextAttachments = attachments.map((entry, index) => (index === targetIndex ? nextAttachment : entry));
  await args.storage.patchChatMessageExtra(args.messageId, { attachments: nextAttachments });
  return nextAttachment;
}

function findCharacterByNameOrId(characters: readonly JsonRecord[], query: string): JsonRecord | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  for (const character of characters) {
    if (readString(character.id).trim().toLowerCase() === needle) return character;
  }
  for (const character of characters) {
    const dataName = readString(parseRecord(character.data).name).trim().toLowerCase();
    const topName = readString(character.name).trim().toLowerCase();
    if (dataName === needle || topName === needle) return character;
  }
  return null;
}

function findRecordByName(records: readonly JsonRecord[], name: string): JsonRecord | null {
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  for (const record of records) {
    const dataName = readString(parseRecord(record.data).name).trim().toLowerCase();
    const topName = readString(record.name).trim().toLowerCase();
    if (dataName === needle || topName === needle) return record;
  }
  return null;
}

function parseMinutes(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number.parseInt(match[1]!, 10);
  const minutes = Number.parseInt(match[2]!, 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 24 || minutes < 0 || minutes > 59) {
    return null;
  }
  if (hours === 24 && minutes !== 0) return null;
  return hours * 60 + minutes;
}

function scheduleBlockContainsMinute(timeRange: string, minuteOfDay: number): boolean {
  const parts = timeRange.split("-");
  if (parts.length !== 2) return false;
  const start = parseMinutes(parts[0]!);
  const end = parseMinutes(parts[1]!);
  if (start === null || end === null || end <= start) return false;
  return minuteOfDay >= start && minuteOfDay < end;
}

function patchScheduleCurrentBlock(
  schedule: JsonRecord,
  dayName: string,
  minuteOfDay: number,
  update: { status?: string; activity?: string },
): JsonRecord | null {
  const days = parseRecord(schedule.days);
  const rawBlocks = parseArray(days[dayName]).filter(isRecord);
  if (rawBlocks.length === 0) return null;

  let matched = false;
  const nextBlocks = rawBlocks.map((block) => {
    if (matched || !scheduleBlockContainsMinute(readString(block.time), minuteOfDay)) return block;
    matched = true;
    return {
      ...block,
      ...(update.status ? { status: update.status } : {}),
      ...(update.activity ? { activity: update.activity } : {}),
    };
  });
  if (!matched) return null;

  return {
    ...schedule,
    days: {
      ...days,
      [dayName]: nextBlocks,
    },
  };
}

function buildCharacterData(
  command: CreateCharacterCommand | UpdateCharacterCommand,
  existingData: JsonRecord = {},
): JsonRecord {
  const isUpdate = command.type === "update_character";
  const nextData: JsonRecord = isUpdate ? { ...existingData } : { name: command.name };
  const existingExtensions = parseRecord(existingData.extensions);
  const nextExtensions: JsonRecord = { ...existingExtensions };

  // Migrate legacy top-level extension keys onto data.extensions and delete top-level copies.
  const legacyTopKeys = ["backstory", "appearance", "fav", "world"] as const;
  for (const key of legacyTopKeys) {
    if (nextData[key] !== undefined && nextExtensions[key] === undefined) {
      nextExtensions[key] = nextData[key];
    }
    delete nextData[key];
  }

  // Normalize legacy depth_prompt fields (top-level or flat in extensions) into structured depth_prompt object.
  const rawDepthPrompt = nextExtensions.depth_prompt ?? nextData.depth_prompt;
  const existingDepthObj = isRecord(rawDepthPrompt) ? rawDepthPrompt : {};
  const legacyDepthText = typeof rawDepthPrompt === "string" ? rawDepthPrompt : undefined;
  const legacyDepthNum = nextExtensions.depth_prompt_depth ?? nextData.depth_prompt_depth ?? existingDepthObj.depth;
  const legacyDepthRole = nextExtensions.depth_prompt_role ?? nextData.depth_prompt_role ?? existingDepthObj.role;
  delete nextData.depth_prompt;
  delete nextData.depth_prompt_depth;
  delete nextData.depth_prompt_role;
  delete nextExtensions.depth_prompt_depth;
  delete nextExtensions.depth_prompt_role;

  if (!isUpdate) {
    nextData.name = command.name;
  }

  if (command.description !== undefined) nextData.description = command.description;
  if (command.personality !== undefined) nextData.personality = command.personality;
  if (command.firstMessage !== undefined) nextData.first_mes = command.firstMessage;
  if (command.scenario !== undefined) nextData.scenario = command.scenario;
  if (command.mesExample !== undefined) nextData.mes_example = command.mesExample;
  if (command.creatorNotes !== undefined) nextData.creator_notes = command.creatorNotes;
  if (command.systemPrompt !== undefined) nextData.system_prompt = command.systemPrompt;
  if (command.postHistoryInstructions !== undefined) {
    nextData.post_history_instructions = command.postHistoryInstructions;
  }
  if (command.creator !== undefined) nextData.creator = command.creator;
  if (command.characterVersion !== undefined) nextData.character_version = command.characterVersion;
  if (command.tags !== undefined) nextData.tags = command.tags;
  if (command.alternateGreetings !== undefined) nextData.alternate_greetings = command.alternateGreetings;

  if (command.backstory !== undefined) nextExtensions.backstory = command.backstory;
  if (command.appearance !== undefined) nextExtensions.appearance = command.appearance;
  if (command.fav !== undefined) nextExtensions.fav = command.fav;
  if (command.world !== undefined) nextExtensions.world = command.world;
  if (command.talkativeness !== undefined) nextExtensions.talkativeness = command.talkativeness;

  const hasDepthInput =
    command.depthPrompt !== undefined ||
    command.depthPromptDepth !== undefined ||
    command.depthPromptRole !== undefined;
  const hasExistingDepth =
    rawDepthPrompt !== undefined || legacyDepthNum !== undefined || legacyDepthRole !== undefined;

  if (hasDepthInput || hasExistingDepth) {
    const parsedLegacyDepth = Math.max(0, Math.floor(readNumber(legacyDepthNum, 4)));
    const parsedLegacyRole =
      legacyDepthRole === "user" || legacyDepthRole === "assistant" || legacyDepthRole === "system"
        ? legacyDepthRole
        : "system";
    const promptText =
      command.depthPrompt !== undefined
        ? command.depthPrompt
        : typeof existingDepthObj.prompt === "string"
          ? existingDepthObj.prompt
          : (legacyDepthText ?? "");
    nextExtensions.depth_prompt = {
      prompt: promptText,
      depth: command.depthPromptDepth !== undefined ? command.depthPromptDepth : parsedLegacyDepth,
      role: command.depthPromptRole !== undefined ? command.depthPromptRole : parsedLegacyRole,
    };
  }

  nextData.extensions = nextExtensions;
  return nextData;
}

async function executeCreatePersona(
  storage: StorageGateway,
  cmd: CreatePersonaCommand,
  events: GenerationEvent[],
): Promise<void> {
  const created = await storage.create<JsonRecord>("personas", {
    name: cmd.name,
    data: {
      name: cmd.name,
      description: cmd.description ?? "",
      personality: cmd.personality ?? "",
      appearance: cmd.appearance ?? "",
    },
  });
  events.push({
    type: "assistant_action",
    data: {
      action: "persona_created",
      personaId: readString(created?.id),
      personaName: cmd.name,
    },
  });
}

async function executeUpdatePersona(
  storage: StorageGateway,
  cmd: UpdatePersonaCommand,
  events: GenerationEvent[],
): Promise<void> {
  const personas = await storage.list<JsonRecord>("personas");
  const existing = findRecordByName(personas, cmd.name);
  if (!existing) throw new Error(`Persona "${cmd.name}" not found.`);
  const existingId = readString(existing.id).trim();
  const data = { ...parseRecord(existing.data) };
  if (cmd.description !== undefined) data.description = cmd.description;
  if (cmd.personality !== undefined) data.personality = cmd.personality;
  if (cmd.appearance !== undefined) data.appearance = cmd.appearance;
  if (cmd.scenario !== undefined) data.scenario = cmd.scenario;
  if (cmd.backstory !== undefined) data.backstory = cmd.backstory;
  await storage.update("personas", existingId, { data });
  events.push({
    type: "assistant_action",
    data: {
      action: "persona_updated",
      personaId: existingId,
      personaName: readString(data.name).trim() || cmd.name,
    },
  });
}

async function executeCreateCharacter(
  storage: StorageGateway,
  cmd: CreateCharacterCommand,
  events: GenerationEvent[],
): Promise<void> {
  const data = buildCharacterData(cmd);
  const created = await storage.create<JsonRecord>("characters", {
    name: cmd.name,
    data,
  });
  events.push({
    type: "assistant_action",
    data: {
      action: "character_created",
      characterId: readString(created?.id),
      characterName: cmd.name,
    },
  });
}

async function executeUpdateCharacter(
  storage: StorageGateway,
  cmd: UpdateCharacterCommand,
  events: GenerationEvent[],
): Promise<void> {
  const characters = await storage.list<JsonRecord>("characters");
  const existing = findCharacterByNameOrId(characters, cmd.name);
  if (!existing) throw new Error(`Character "${cmd.name}" not found.`);
  const existingId = readString(existing.id).trim();
  const nextData = buildCharacterData(cmd, parseRecord(existing.data));
  await storage.update("characters", existingId, { data: nextData });
  events.push({
    type: "assistant_action",
    data: {
      action: "character_updated",
      characterId: existingId,
      characterName: characterDisplayName({ ...existing, data: nextData }, cmd.name),
    },
  });
}

async function executeCreateLorebook(
  storage: StorageGateway,
  cmd: CreateLorebookCommand,
  events: GenerationEvent[],
): Promise<void> {
  const created = await storage.create<JsonRecord>("lorebooks", {
    name: cmd.name,
    description: cmd.description ?? "",
    category: cmd.category ?? "",
    tags: cmd.tags ?? [],
  });
  const lorebookId = readString(created?.id).trim();
  for (const entry of cmd.entries ?? []) {
    await storage.create("lorebook-entries", {
      lorebookId,
      name: entry.name,
      content: entry.content ?? entry.description ?? "",
      keys: entry.keys ?? [],
      secondaryKeys: entry.secondaryKeys ?? [],
      enabled: true,
      constant: entry.constant ?? false,
      selective: entry.selective ?? false,
      tag: entry.tag ?? "",
      order: 0,
    });
  }
  events.push({
    type: "assistant_action",
    data: {
      action: "lorebook_created",
      lorebookId,
      lorebookName: cmd.name,
    },
  });
}

async function executeUpdateLorebook(
  storage: StorageGateway,
  cmd: UpdateLorebookCommand,
  events: GenerationEvent[],
): Promise<void> {
  const lorebooks = await storage.list<JsonRecord>("lorebooks");
  const existing = findRecordByName(lorebooks, cmd.name);
  if (!existing) throw new Error(`Lorebook "${cmd.name}" not found.`);
  const lorebookId = readString(existing.id).trim();

  const lorebookPatch: JsonRecord = {};
  if (cmd.newName) lorebookPatch.name = cmd.newName;
  if (cmd.description !== undefined) lorebookPatch.description = cmd.description;
  if (cmd.category !== undefined) lorebookPatch.category = cmd.category;
  if (cmd.tags !== undefined) lorebookPatch.tags = cmd.tags;
  if (Object.keys(lorebookPatch).length > 0) {
    await storage.update("lorebooks", lorebookId, lorebookPatch);
  }

  if (cmd.entries && cmd.entries.length > 0) {
    const existingEntries = await storage.listLorebookEntries<JsonRecord>(lorebookId);
    for (const incoming of cmd.entries) {
      const lookupName = (incoming.matchName || incoming.name).trim().toLowerCase();
      const matched = existingEntries.find((entry) => readString(entry.name).trim().toLowerCase() === lookupName);
      const nextContent = incoming.content !== undefined ? incoming.content : incoming.description;
      if (matched) {
        const patch: JsonRecord = { name: incoming.name };
        if (nextContent !== undefined) patch.content = nextContent;
        if (incoming.keys !== undefined) patch.keys = incoming.keys;
        if (incoming.secondaryKeys !== undefined) patch.secondaryKeys = incoming.secondaryKeys;
        if (incoming.constant !== undefined) patch.constant = incoming.constant;
        if (incoming.selective !== undefined) patch.selective = incoming.selective;
        if (incoming.tag !== undefined) patch.tag = incoming.tag;
        await storage.update("lorebook-entries", readString(matched.id).trim(), patch);
      } else {
        const createdEntry = await storage.create<JsonRecord>("lorebook-entries", {
          lorebookId,
          name: incoming.name,
          content: nextContent ?? "",
          keys: incoming.keys ?? [],
          secondaryKeys: incoming.secondaryKeys ?? [],
          enabled: true,
          constant: incoming.constant ?? false,
          selective: incoming.selective ?? false,
          tag: incoming.tag ?? "",
          order: 0,
        });
        if (isRecord(createdEntry)) existingEntries.push(createdEntry);
      }
    }
  }

  events.push({
    type: "assistant_action",
    data: {
      action: "lorebook_updated",
      lorebookId,
      lorebookName: cmd.newName || cmd.name,
    },
  });
}

async function executeCreatePreset(
  storage: StorageGateway,
  cmd: CreatePresetCommand,
  events: GenerationEvent[],
): Promise<void> {
  const createdPreset = await storage.create<JsonRecord>("prompts", {
    name: cmd.name,
    description: cmd.description ?? "",
    wrapFormat: cmd.wrapFormat ?? "xml",
    author: cmd.author ?? "",
    ...(cmd.variableGroups ? { variableGroups: cmd.variableGroups } : {}),
    ...(cmd.variableValues ? { variableValues: cmd.variableValues } : {}),
    ...(cmd.defaultChoices ? { defaultChoices: cmd.defaultChoices } : {}),
    ...(cmd.parameters ? { parameters: cmd.parameters } : {}),
  });
  const presetId = readString(createdPreset?.id).trim();

  const groupIdMap = new Map<string, string>();
  for (const [index, group] of (cmd.groups ?? []).entries()) {
    const parentGroupId = group.parentGroupId ? (groupIdMap.get(group.parentGroupId) ?? group.parentGroupId) : null;
    const createdGroup = await storage.create<JsonRecord>("prompt-groups", {
      presetId,
      name: group.name,
      parentGroupId,
      order: group.order ?? index * 10,
      enabled: group.enabled ?? true,
    });
    const createdGroupId = readString(createdGroup?.id).trim();
    if (group.id && createdGroupId) groupIdMap.set(group.id, createdGroupId);
  }

  for (const [index, section] of (cmd.sections ?? []).entries()) {
    const mappedGroupId = section.groupId ? (groupIdMap.get(section.groupId) ?? section.groupId) : null;
    await storage.create("prompt-sections", {
      presetId,
      identifier: section.identifier ?? newId("sec"),
      name: section.name,
      content: section.content ?? "",
      role: section.role ?? "system",
      enabled: section.enabled ?? true,
      isMarker: section.isMarker ?? false,
      groupId: mappedGroupId,
      markerConfig: section.markerConfig ?? null,
      injectionPosition: section.injectionPosition ?? "ordered",
      injectionDepth: section.injectionDepth ?? 0,
      injectionOrder: section.injectionOrder ?? section.order ?? index * 10,
      order: section.order ?? index * 10,
      forbidOverrides: section.forbidOverrides ?? false,
    });
  }

  for (const [index, block] of (cmd.choiceBlocks ?? []).entries()) {
    await storage.create("prompt-variables", {
      presetId,
      variableName: block.variableName,
      question: block.question,
      options: block.options,
      multiSelect: block.multiSelect ?? false,
      separator: block.separator ?? ", ",
      randomPick: block.randomPick ?? false,
      sortOrder: block.sortOrder ?? index,
    });
  }

  events.push({
    type: "assistant_action",
    data: {
      action: "preset_created",
      presetId,
      presetName: cmd.name,
    },
  });
}

async function executeSelfieCommand(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  displayContent: string;
  context?: string;
  integrations?: IntegrationGateway;
  llm?: LlmGateway;
  llmConnectionId?: string | null;
  imagePromptSettings?: SelfieImagePromptSettings;
  visuals?: VisualAssetGateway;
  options?: PersistConnectedCommandOptions;
}): Promise<{ attachment: JsonRecord; event: GenerationEvent } | null> {
  const chatId = readString(args.chat.id).trim();
  const chatMeta = parseRecord(args.chat.metadata);
  const characterId =
    readString(args.options?.textsFirstCharacterId).trim() ||
    readString(args.options?.replyingCharacterId).trim() ||
    activeCharacterIds(args.chat)[0] ||
    "";
  const character = characterId ? await args.storage.get<JsonRecord>("characters", characterId) : null;
  const charRecord = isRecord(character) ? character : null;
  const charName = characterDisplayName(charRecord);

  const { connectionId, connection } = await resolveSelfieImageConnection(args.storage, chatMeta, charRecord);
  if (!connectionId || !args.integrations?.image?.generate) {
    return null;
  }

  const charData = parseRecord(charRecord?.data);
  const extensions = parseRecord(charData.extensions);
  const appearance = characterAppearanceText(charRecord);
  const lookTags = readString(extensions.selfieLookTags).trim();
  const outfitTags = readString(extensions.selfieOutfitTags).trim();
  const headwearTags = readString(extensions.selfieHeadwearTags).trim();
  const avoidTags = readString(extensions.selfieAvoidTags).trim();
  const chatPositive = readString(chatMeta.selfiePositivePrompt).trim();
  const chatNegative = readString(chatMeta.selfieNegativePrompt).trim();
  const chatPromptTemplate = readString(chatMeta.selfiePromptTemplate).trim();

  const requestText = [args.options?.selfieRequest, args.context].filter(Boolean).join(" ");
  const requestsNsfw = SELFIE_NSFW_REQUEST_RE.test(requestText);
  const changesClothing = requestsNsfw || SELFIE_CLOTHING_CHANGE_RE.test(requestText);
  const removesHeadwear = SELFIE_REMOVE_HEADWEAR_RE.test(requestText);

  const requiredPositiveTags = joinUniqueTags([
    lookTags,
    changesClothing ? "" : outfitTags,
    requestsNsfw ? "nsfw" : "",
    chatPositive,
  ]);
  const combinedNegativeTags = joinUniqueTags([chatNegative, avoidTags]);

  const effectiveWording = connectionImagePromptWording(connection) ?? args.imagePromptSettings?.format ?? "tags";

  let rawPrompt = "";
  if (args.llm && args.llmConnectionId) {
    const selfieTagsBlock = requiredPositiveTags
      ? `\n\nAlways include these tags or modifiers: ${requiredPositiveTags}`
      : "";
    const systemPrompt = await resolveConversationSelfieSystemPrompt({
      storage: args.storage,
      chatPromptTemplate,
      appearance,
      charName,
      selfieTagsBlock,
    });

    const userLines: string[] = [`Character: ${charName}`];
    if (appearance) userLines.push(`Appearance: ${appearance}`);
    if (requiredPositiveTags) userLines.push(`Required image tags: ${requiredPositiveTags}`);
    if (outfitTags && changesClothing) {
      userLines.push(
        "This selfie changes what they are wearing; omit their usual outfit and follow what was requested.",
      );
    }
    if (headwearTags) {
      userLines.push(
        removesHeadwear
          ? `Usual headwear: ${headwearTags}. The request takes it off, so leave it out.`
          : `Usual headwear: ${headwearTags}. Include it unless the moment or request makes taking it off more natural.`,
      );
    }
    if (args.options?.selfieRequest?.trim()) {
      userLines.push(`What the user asked for: ${args.options.selfieRequest.trim()}`);
    }
    if (args.context?.trim()) {
      userLines.push(`Selfie context: ${args.context.trim()}`);
    }
    if (args.displayContent.trim()) {
      userLines.push(`Message accompanying the selfie: ${args.displayContent.trim()}`);
    }
    userLines.push(
      effectiveWording === "descriptive"
        ? "Format: Write a concise natural-language description."
        : "Format: Write concise comma-separated image tags.",
    );

    try {
      const completed = await args.llm.complete({
        connectionId: args.llmConnectionId,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userLines.join("\n") },
        ],
        parameters: { temperature: 0.7, maxTokens: 300 },
      });
      rawPrompt = extractLeadingThinkingBlocks(completed).cleanText.trim();
    } catch {
      rawPrompt = "";
    }
  }

  if (!rawPrompt) {
    rawPrompt = [appearance, args.context?.trim(), "selfie"].filter(Boolean).join(", ") || `${charName}, selfie`;
  }

  const styleProfiles = args.imagePromptSettings?.styleProfiles ?? createDefaultImageStyleProfileSettings();
  const compiled = compileImagePrompt({
    kind: "selfie",
    prompt: rawPrompt,
    styleProfiles,
    styleProfileId: args.imagePromptSettings?.styleProfileId,
    userPositive: requiredPositiveTags,
    userNegative: combinedNegativeTags,
  });

  const referenceImages = await resolveSelfieReferenceImages(args.visuals, chatMeta, charRecord, characterId, charName);
  const finalPrompt =
    referenceImages.length > 0 && referenceGuidanceSuitsImageConnection(connection)
      ? appendSelfieReferenceGuidance(compiled.prompt, charName)
      : compiled.prompt;

  const { width, height } = parseResolution(chatMeta.selfieResolution);
  const generated = await args.integrations.image.generate({
    connectionId,
    kind: "selfie",
    reviewId: newId("selfie"),
    reviewTitle: `Selfie: ${charName}`,
    prompt: finalPrompt,
    negativePrompt: compiled.negativePrompt,
    width,
    height,
    ...(referenceImages.length > 0 ? { referenceImages } : {}),
  });

  const normalized = normalizeGeneratedImageResult(generated);
  if (!normalized.dataUrl) {
    throw new Error("Image provider returned an empty selfie.");
  }

  const fallbackFilename = buildSelfieFilename(charName, normalized.ext);
  const description = args.context?.trim() || "";
  const galleryRow = await args.storage.create<JsonRecord>("gallery", {
    chatId,
    filename: fallbackFilename,
    dataUrl: normalized.dataUrl,
    mimeType: normalized.mimeType,
    prompt: finalPrompt,
    negativePrompt: compiled.negativePrompt,
    width,
    height,
    kind: "selfie",
    ...(characterId ? { characterId } : {}),
    ...(description ? { description } : {}),
  });

  const storedFilename =
    readString(galleryRow?.filename).trim() || readString(galleryRow?.filePath).trim() || fallbackFilename;
  const storedUrl = readString(galleryRow?.url).trim() || normalized.dataUrl;
  const attachment: JsonRecord = {
    type: "image",
    kind: "selfie",
    ...(readString(galleryRow?.id).trim() ? { galleryId: readString(galleryRow?.id).trim() } : {}),
    url: storedUrl,
    filename: storedFilename,
    prompt: finalPrompt,
    negativePrompt: compiled.negativePrompt,
    width,
    height,
    ...(characterId ? { characterId } : {}),
    ...(description ? { description } : {}),
    ...(args.options?.textsFirstPhoto === "send" ? { unprompted: true } : {}),
  };

  return {
    attachment,
    event: {
      type: "selfie",
      data: {
        chatId,
        characterId,
        characterName: charName,
        attachment,
      },
    },
  };
}

function shouldRecoverImplicitSelfie(displayContent: string): boolean {
  const trimmed = displayContent.trim();
  if (!trimmed) return false;
  if (SELFIE_DECLINE_RE.test(trimmed)) return false;
  return SELFIE_CLAIM_OR_HANDOVER_RE.test(trimmed);
}

export async function persistConnectedCommandTags(
  storage: StorageGateway,
  chat: JsonRecord,
  content: string,
  integrations?: IntegrationGateway,
  llm?: LlmGateway,
  llmConnectionId?: string | null,
  imagePromptSettings?: SelfieImagePromptSettings,
  visuals?: VisualAssetGateway,
  options?: PersistConnectedCommandOptions,
): Promise<ConnectedCommandResult> {
  const chatId = readString(chat.id).trim();
  const mode = readString(chat.mode || chat.chatMode, "conversation").trim();
  const chatMeta = parseRecord(chat.metadata);

  // Isolate Roleplay DM commands before parsing other commands so command-shaped
  // text inside a DM payload is never interpreted as commands on the source chat.
  const dmEnabled =
    (mode === "roleplay" || mode === "visual_novel") && boolish(chatMeta.roleplayDmCommandsEnabled, false);
  const dmPlaceholders: Array<{ token: string; command: DirectMessageCommand }> = [];
  let contentForCommandParsing = content;
  let hadInvalidDmCommands = false;

  if (dmEnabled) {
    const parsedDm = parseDirectMessageCommands(content);
    if (parsedDm.commands.length > 0 || parsedDm.invalidCommands > 0) {
      let isolated = content;
      parsedDm.commands.forEach((dmCommand, index) => {
        if (!dmCommand.raw) return;
        const token = `__DEKOI_DM_PLACEHOLDER_${index}__`;
        isolated = isolated.replace(dmCommand.raw, token);
        dmPlaceholders.push({ token, command: dmCommand });
      });
      for (const invalidRaw of parsedDm.invalidCommandRaws) {
        isolated = isolated.replace(invalidRaw, "");
        hadInvalidDmCommands = true;
      }
      contentForCommandParsing = isolated;
    }
  }

  const parsed = parseCharacterCommands(contentForCommandParsing, {
    allowAngleMemoryCommands: mode === "conversation",
  });

  let displayContent = parsed.cleanContent;
  const commands: CharacterCommand[] = [...parsed.commands];
  let resolvedDmCount = 0;

  if (dmPlaceholders.length > 0) {
    const characters = await storage.list<JsonRecord>("characters");
    for (const { token, command } of dmPlaceholders) {
      const targetCharacter = findCharacterByNameOrId(characters, command.character);
      if (targetCharacter) {
        command.resolvedCharacterId = readString(targetCharacter.id).trim();
        command.resolvedCharacterName = characterDisplayName(targetCharacter, command.character);
        commands.push(command);
        displayContent = displayContent.replace(token, "");
        resolvedDmCount += 1;
      } else {
        displayContent = displayContent.replace(token, command.message);
      }
    }
    if (resolvedDmCount > 0 || hadInvalidDmCommands) {
      displayContent = displayContent.replace(/\n{3,}/g, "\n\n").trim();
    }
  } else if (hadInvalidDmCommands) {
    displayContent = displayContent.replace(/\n{3,}/g, "\n\n").trim();
  }

  // Handle texts-first photo decisions & implicit selfie recovery.
  let effectiveCommands: CharacterCommand[];
  if (options?.textsFirstPhoto === "withhold") {
    effectiveCommands = commands.filter((command) => command.type !== "selfie");
  } else {
    effectiveCommands = [...commands];
    const hasSelfie = effectiveCommands.some((command) => command.type === "selfie");
    if (!hasSelfie && options?.textsFirstPhoto === "send") {
      effectiveCommands.push({ type: "selfie" });
    } else if (
      !hasSelfie &&
      options?.pendingSelfieIntent === true &&
      conversationSelfieCommandEnabled(chat) &&
      shouldRecoverImplicitSelfie(displayContent)
    ) {
      const replyingCharId = readString(options.replyingCharacterId).trim() || activeCharacterIds(chat)[0] || "";
      const replyingChar = replyingCharId ? await storage.get<JsonRecord>("characters", replyingCharId) : null;
      const { connectionId } = await resolveSelfieImageConnection(
        storage,
        chatMeta,
        isRecord(replyingChar) ? replyingChar : null,
      );
      if (connectionId && integrations?.image?.generate) {
        effectiveCommands.push({ type: "selfie" });
      }
    }
  }

  const createdNotes: JsonRecord[] = [];
  const executedCommands: string[] = [];
  const events: GenerationEvent[] = [];
  const assistantAttachments: JsonRecord[] = [];
  let requestedSuppression = false;

  const hadRemovedCommands = parsed.commands.length > 0 || resolvedDmCount > 0 || hadInvalidDmCommands;

  for (const cmd of effectiveCommands) {
    try {
      switch (cmd.type) {
        case "react": {
          const target = options?.reactionTarget;
          if (!target?.messageId || !target.reactorId) break;
          const message = await storage.getChatMessage<JsonRecord>(target.messageId);
          if (!isRecord(message)) break;
          const currentReactions = readMessageReactions(message.extra);
          const alreadySame = currentReactions.some(
            (reaction) => reaction.by === target.reactorId && reaction.emoji === cmd.emoji,
          );
          const nextReactions = alreadySame
            ? currentReactions
            : withMessageReaction(currentReactions, target.reactorId, cmd.emoji, nowIso());
          await storage.patchChatMessageExtra(target.messageId, { reactions: nextReactions });
          executedCommands.push("react");
          events.push({
            type: "message_reaction",
            data: {
              chatId,
              messageId: target.messageId,
              reactorId: target.reactorId,
              emoji: cmd.emoji,
              reactions: nextReactions,
            },
          });
          break;
        }

        case "spotify": {
          if (!cmd.title.trim()) {
            events.push({
              type: "command_error",
              data: { command: "spotify", error: "Spotify command is missing a song title." },
            });
            break;
          }
          const spotify = integrations?.music?.spotify;
          const ready = spotify?.isReady ? await spotify.isReady().catch(() => false) : false;
          if (!spotify || !ready) {
            events.push({
              type: "command_error",
              data: {
                command: "spotify",
                error: "Spotify isn't connected. Open Music Player settings to connect it.",
              },
            });
            break;
          }
          const track = await spotify.findTrack<JsonRecord>({ title: cmd.title, artist: cmd.artist });
          const playback = await spotify.playOnRepeat<JsonRecord>({ track });
          const latestChat = (await storage.get<JsonRecord>("chats", chatId)) ?? chat;
          const trackId = readString(track?.id).trim();
          const provider = readString(track?.provider, "spotify").trim() || "spotify";
          if (trackId) {
            const history = readChatMusicRecentTracks(latestChat.metadata);
            await storage.patchChatMetadata(chatId, {
              [MUSIC_RECENT_TRACKS_KEY]: withMusicRecentTrack(history, { provider, id: trackId }),
            });
          }
          executedCommands.push("spotify");
          events.push({
            type: "music_now_playing",
            data: {
              chatId,
              track,
              message: readString(playback?.message).trim() || null,
            },
          });
          break;
        }

        case "scene": {
          if (!llm) {
            throw new Error("There's no model connection for this scene.");
          }
          const initiatorCharId =
            readString(options?.replyingCharacterId).trim() || activeCharacterIds(chat)[0] || null;
          const started = await startRoleplayScene(
            { storage, llm },
            {
              originChatId: chatId,
              request: sceneRequestFromTag(cmd),
              initiatorCharId,
              connectionId: llmConnectionId ?? null,
            },
          );
          executedCommands.push("scene");
          events.push({
            type: "scene_created",
            data: {
              chatId: started.scene.chatId,
              chatName: started.scene.chatName,
              originChatId: chatId,
              background: started.scene.background,
              openingGenerationGuide: started.openingGenerationGuide,
            },
          });
          break;
        }

        case "note":
        case "influence": {
          const storageChatId = connectedNoteStorageChatId(chat);
          if (!storageChatId) break;
          const targetChat = (await storage.get<JsonRecord>("chats", storageChatId)) ?? chat;
          const existingNotes = parseArray(targetChat.notes).filter(isRecord);
          const noteRecord: JsonRecord = {
            id: newId(cmd.type),
            type: cmd.type,
            content: cmd.content,
            sourceChatId: chatId,
            targetChatId: storageChatId,
            createdAt: nowIso(),
            ...(cmd.type === "influence" ? { consumed: false } : {}),
          };
          const combined = [...existingNotes, noteRecord];
          const nextNotes = cmd.type === "note" ? pruneConnectedConversationNotes(combined, storageChatId) : combined;
          await storage.update("chats", storageChatId, { notes: nextNotes });
          createdNotes.push(noteRecord);
          executedCommands.push(cmd.type);
          break;
        }

        case "memory": {
          const cleanSummary = stripConversationPromptTimestamps(cmd.summary)
            .replace(/^\[\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\]\s*/g, "")
            .trim();
          if (!cleanSummary) break;
          const characters = await storage.list<JsonRecord>("characters");
          const targetCharacter = findCharacterByNameOrId(characters, cmd.target);
          const targetName = targetCharacter ? characterDisplayName(targetCharacter, cmd.target) : cmd.target.trim();
          const targetCharacterId = targetCharacter ? readString(targetCharacter.id).trim() : "";
          const commandMemoryKey = `${chatId}::${(targetCharacterId || targetName).toLowerCase()}::${cleanSummary.toLowerCase()}`;
          const commandMemoryId = await sha256MemoryId("cmd-mem", commandMemoryKey);
          const timestamp = nowIso();

          const latestChat = (await storage.get<JsonRecord>("chats", chatId)) ?? chat;
          const existingChatMemories = parseArray(latestChat.memories).filter(isRecord);
          const alreadyInChat = existingChatMemories.some(
            (entry) =>
              readString(entry.commandMemoryKey) === commandMemoryKey || readString(entry.id) === commandMemoryId,
          );
          if (!alreadyInChat) {
            const chatMemoryEntry: JsonRecord = {
              id: commandMemoryId,
              chatId,
              content: `Memory for ${targetName}: ${cleanSummary}`,
              messageCount: 0,
              messageIds: [],
              hasEmbedding: false,
              embeddingStatus: "unavailable",
              embeddingSource: "command",
              source: "connected_command",
              sourceChatId: chatId,
              commandMemoryKey,
              target: targetName,
              targetCharacterName: targetName,
              ...(targetCharacterId ? { targetCharacterId } : {}),
              createdAt: timestamp,
            };
            await storage.update("chats", chatId, {
              memories: [...existingChatMemories, chatMemoryEntry],
            });
          }

          if (targetCharacter && targetCharacterId) {
            const freshChar = (await storage.get<JsonRecord>("characters", targetCharacterId)) ?? targetCharacter;
            const charData = parseRecord(freshChar.data);
            const charExtensions = parseRecord(charData.extensions);
            const existingCharMemories = parseArray(charExtensions.characterMemories).filter(isRecord);
            const alreadyInChar = existingCharMemories.some(
              (entry) =>
                readString(entry.commandMemoryKey) === commandMemoryKey ||
                readString(entry.commandMemoryId) === commandMemoryId,
            );
            if (!alreadyInChar) {
              const charMemoryEntry: JsonRecord = {
                from: readString(latestChat.name).trim() || "Conversation",
                fromCharId: targetCharacterId,
                sourceChatId: chatId,
                commandMemoryId,
                commandMemoryKey,
                summary: cleanSummary,
                createdAt: timestamp,
              };
              await storage.update("characters", targetCharacterId, {
                data: {
                  ...charData,
                  extensions: {
                    ...charExtensions,
                    characterMemories: [...existingCharMemories, charMemoryEntry],
                  },
                },
              });
            }
          }

          executedCommands.push("memory");
          break;
        }

        case "schedule_update": {
          const characterId = readString(options?.replyingCharacterId).trim() || activeCharacterIds(chat)[0] || "";
          if (!characterId) break;
          const now = new Date();
          const dayName = SCHEDULE_DAYS[(now.getDay() + 6) % 7]!;
          const minuteOfDay = now.getHours() * 60 + now.getMinutes();

          const currentSchedules = parseRecord(chatMeta.characterSchedules);
          const ownSchedule = parseRecord(currentSchedules[characterId]);
          const patchedOwn = Object.keys(ownSchedule).length
            ? patchScheduleCurrentBlock(ownSchedule, dayName, minuteOfDay, cmd)
            : null;
          if (patchedOwn) {
            await storage.patchChatMetadata(chatId, {
              characterSchedules: {
                ...currentSchedules,
                [characterId]: patchedOwn,
              },
            });
          }

          const allChats = await storage.list<JsonRecord>("chats");
          for (const sibling of allChats) {
            const siblingId = readString(sibling.id).trim();
            if (!siblingId || siblingId === chatId) continue;
            if (readString(sibling.mode || sibling.chatMode) !== "conversation") continue;
            const siblingMeta = parseRecord(sibling.metadata);
            const siblingSchedules = parseRecord(siblingMeta.characterSchedules);
            const siblingSchedule = siblingSchedules[characterId];
            if (!isRecord(siblingSchedule)) continue;
            const patchedSibling = patchScheduleCurrentBlock(siblingSchedule, dayName, minuteOfDay, cmd);
            if (!patchedSibling) continue;
            await storage.patchChatMetadata(siblingId, {
              characterSchedules: {
                ...siblingSchedules,
                [characterId]: patchedSibling,
              },
            });
          }

          const character = await storage.get<JsonRecord>("characters", characterId);
          if (isRecord(character)) {
            const charData = parseRecord(character.data);
            const charExtensions = parseRecord(charData.extensions);
            await storage.update("characters", characterId, {
              data: {
                ...charData,
                extensions: {
                  ...charExtensions,
                  ...(cmd.status ? { conversationStatus: cmd.status } : {}),
                  ...(cmd.activity ? { conversationActivity: cmd.activity } : {}),
                  conversationStatusSource: "schedule",
                },
              },
            });
          }

          executedCommands.push("schedule_update");
          break;
        }

        case "create_persona": {
          await executeCreatePersona(storage, cmd, events);
          executedCommands.push("create_persona");
          break;
        }

        case "update_persona": {
          await executeUpdatePersona(storage, cmd, events);
          executedCommands.push("update_persona");
          break;
        }

        case "create_character": {
          await executeCreateCharacter(storage, cmd, events);
          executedCommands.push("create_character");
          break;
        }

        case "update_character": {
          await executeUpdateCharacter(storage, cmd, events);
          executedCommands.push("update_character");
          break;
        }

        case "create_lorebook": {
          await executeCreateLorebook(storage, cmd, events);
          executedCommands.push("create_lorebook");
          break;
        }

        case "update_lorebook": {
          await executeUpdateLorebook(storage, cmd, events);
          executedCommands.push("update_lorebook");
          break;
        }

        case "create_preset": {
          await executeCreatePreset(storage, cmd, events);
          executedCommands.push("create_preset");
          break;
        }

        case "create_chat": {
          const characters = await storage.list<JsonRecord>("characters");
          const character = findCharacterByNameOrId(characters, cmd.character);
          if (!character) throw new Error(`Character "${cmd.character}" not found.`);
          const targetCharId = readString(character.id).trim();
          const targetCharName = characterDisplayName(character, cmd.character);
          const createdChat = await storage.create<JsonRecord>("chats", {
            name: targetCharName,
            mode: cmd.mode ?? "conversation",
            characterIds: [targetCharId],
            metadata: {},
          });
          executedCommands.push("create_chat");
          events.push({
            type: "assistant_action",
            data: {
              action: "chat_created",
              chatId: readString(createdChat?.id),
              chatName: targetCharName,
              mode: cmd.mode ?? "conversation",
            },
          });
          break;
        }

        case "navigate": {
          executedCommands.push("navigate");
          events.push({
            type: "assistant_action",
            data: {
              action: "navigate",
              panel: cmd.panel,
              ...(cmd.tab ? { tab: cmd.tab } : {}),
            },
          });
          break;
        }

        case "fetch": {
          const entityMap = {
            character: "characters",
            persona: "personas",
            lorebook: "lorebooks",
            chat: "chats",
            preset: "prompts",
          } as const;
          const entity = entityMap[cmd.fetchType];
          const records = await storage.list<JsonRecord>(entity);
          const found =
            cmd.fetchType === "character"
              ? findCharacterByNameOrId(records, cmd.name)
              : findRecordByName(records, cmd.name);
          if (!found) throw new Error(`Could not find ${cmd.fetchType} "${cmd.name}".`);

          const latestChat = (await storage.get<JsonRecord>("chats", chatId)) ?? chat;
          const latestMeta = parseRecord(latestChat.metadata);
          const existingContext = parseArray(latestMeta.mariContext).filter(isRecord);
          const nextEntry: JsonRecord = {
            type: cmd.fetchType,
            id: readString(found.id).trim(),
            name: readString(parseRecord(found.data).name).trim() || readString(found.name).trim() || cmd.name,
            data: found,
            fetchedAt: nowIso(),
          };
          const filteredContext = existingContext.filter(
            (item) => !(readString(item.type) === cmd.fetchType && readString(item.id) === readString(nextEntry.id)),
          );
          await storage.patchChatMetadata(chatId, {
            mariContext: [...filteredContext, nextEntry].slice(-10),
          });
          executedCommands.push("fetch");
          events.push({
            type: "assistant_action",
            data: {
              action: "data_fetched",
              fetchType: cmd.fetchType,
              id: nextEntry.id,
              name: nextEntry.name,
              label: `${cmd.fetchType}: ${String(nextEntry.name)}`,
            },
          });
          break;
        }

        case "cross_post": {
          const allChats = await storage.list<JsonRecord>("chats");
          const needle = cmd.target.trim().toLowerCase();
          let targetChat: JsonRecord | null = null;
          if (needle === "group") {
            targetChat =
              allChats.find(
                (candidate) =>
                  readString(candidate.id).trim() !== chatId &&
                  readString(candidate.mode || candidate.chatMode) === "conversation" &&
                  stringArray(candidate.characterIds).length > 1,
              ) ?? null;
          } else {
            targetChat =
              allChats.find(
                (candidate) =>
                  readString(candidate.id).trim() !== chatId &&
                  readString(candidate.name).trim().toLowerCase() === needle,
              ) ?? null;
            if (!targetChat) {
              const characters = await storage.list<JsonRecord>("characters");
              const char = findCharacterByNameOrId(characters, cmd.target);
              const targetCharId = readString(char?.id).trim();
              if (targetCharId) {
                targetChat =
                  allChats.find(
                    (candidate) =>
                      readString(candidate.id).trim() !== chatId &&
                      readString(candidate.mode || candidate.chatMode) === "conversation" &&
                      stringArray(candidate.characterIds).includes(targetCharId),
                  ) ?? null;
              }
            }
          }
          if (!targetChat) throw new Error(`Cross-post target "${cmd.target}" not found.`);
          const targetChatId = readString(targetChat.id).trim();
          const targetChatName = readString(targetChat.name).trim() || cmd.target;
          const speakerId = readString(options?.replyingCharacterId).trim() || activeCharacterIds(chat)[0] || undefined;
          if (displayContent.trim()) {
            await storage.createChatMessage(targetChatId, {
              role: "assistant",
              ...(speakerId ? { characterId: speakerId } : {}),
              content: displayContent.trim(),
            });
          }
          requestedSuppression = true;
          executedCommands.push("cross_post");
          events.push({
            type: "cross_post",
            data: {
              sourceChatId: chatId,
              targetChatId,
              targetChatName,
            },
          });
          break;
        }

        case "dm": {
          const targetCharId = readString(cmd.resolvedCharacterId).trim();
          const targetCharName = readString(cmd.resolvedCharacterName).trim() || cmd.character;
          if (!targetCharId) break;

          const allChats = await storage.list<JsonRecord>("chats");
          let dmChat =
            allChats.find((candidate) => {
              if (readString(candidate.mode || candidate.chatMode) !== "conversation") return false;
              const meta = parseRecord(candidate.metadata);
              return (
                boolish(meta.roleplayDmThread, false) &&
                readString(meta.dmOriginChatId).trim() === chatId &&
                readString(meta.dmTargetCharacterId).trim() === targetCharId
              );
            }) ?? null;

          if (!dmChat) {
            const linkedChatId = readString(chat.connectedChatId).trim();
            const linkedChat = linkedChatId
              ? (allChats.find((candidate) => readString(candidate.id).trim() === linkedChatId) ?? null)
              : null;
            if (
              linkedChat &&
              readString(linkedChat.mode || linkedChat.chatMode) === "conversation" &&
              stringArray(linkedChat.characterIds).includes(targetCharId)
            ) {
              await storage.patchChatMetadata(linkedChatId, {
                roleplayDmThread: true,
                dmOriginChatId: chatId,
                dmTargetCharacterId: targetCharId,
              });
              dmChat = linkedChat;
            }
          }

          if (!dmChat) {
            const folderId = readString(chat.folderId).trim();
            dmChat = await storage.create<JsonRecord>("chats", {
              name: targetCharName,
              mode: "conversation",
              characterIds: [targetCharId],
              ...(folderId ? { folderId } : {}),
              metadata: {
                roleplayDmThread: true,
                dmOriginChatId: chatId,
                dmTargetCharacterId: targetCharId,
              },
            });
          }

          const dmChatId = readString(dmChat.id).trim();
          const dmChatName = readString(dmChat.name).trim() || targetCharName;
          await storage.createChatMessage(dmChatId, {
            role: "assistant",
            characterId: targetCharId,
            content: cmd.message,
          });
          executedCommands.push("dm");
          events.push({
            type: "ooc_posted",
            data: {
              chatId: dmChatId,
              chatName: dmChatName,
              count: 1,
              roleplayDmThread: true,
              sourceChatId: chatId,
              targetCharacterId: targetCharId,
            },
          });
          break;
        }

        case "selfie": {
          const selfie = await executeSelfieCommand({
            storage,
            chat,
            displayContent,
            context: cmd.context,
            integrations,
            llm,
            llmConnectionId,
            imagePromptSettings,
            visuals,
            options,
          });
          if (selfie) {
            assistantAttachments.push(selfie.attachment);
            executedCommands.push("selfie");
            events.push(selfie.event);
          }
          break;
        }
      }
    } catch (error) {
      events.push(
        cmd.type === "selfie"
          ? { type: "selfie_error", data: { error: errorText(error) } }
          : { type: "command_error", data: { command: cmd.type, error: errorText(error) } },
      );
    }
  }

  const suppressAssistantMessage = Boolean(
    requestedSuppression || (hadRemovedCommands && !displayContent.trim() && assistantAttachments.length === 0),
  );

  return {
    displayContent,
    createdNotes,
    executedCommands,
    events,
    assistantAttachments,
    suppressAssistantMessage,
  };
}
