import type { TTSConfig } from "../../engine/contracts/types/tts";
import type { TtsAudioKind } from "../api/tts-api";
import {
  DIALOGUE_QUOTE_CAPTURE_GROUP_PATTERN_SOURCE,
  DIALOGUE_QUOTE_PATTERN_SOURCE,
  stripSurroundingDialogueQuotes,
} from "./dialogue-quotes";

export interface TTSVoiceRequest {
  text: string;
  speaker?: string;
  tone?: string;
  voice?: string;
  kind?: TtsAudioKind;
  durationSeconds?: number;
  pauseBeforeMs?: number;
}

export interface CachedTTSVoiceRequest extends TTSVoiceRequest {
  cacheKey: string;
  cacheAliases?: string[];
}

const SYNTHETIC_NARRATOR_SPEAKER = "__narrator__";
const MAX_TTS_CHUNK_LENGTH = 900;

const THINKING_BLOCK_RE = /<(think|thinking|thought)\b[^>]*>[\s\S]*?<\/\1>/gi;
const SPEAKER_TAG_RE = /<speaker(?:\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))|\s+([^>]*))>([\s\S]*?)<\/speaker>/gi;
const VN_LINE_RE = /^\s*\[([^\]]+)\](?:\[([^\]]+)\])?\s*:\s*(.+)$/;
const DIALOGUE_QUOTE_SPAN_RE = new RegExp(DIALOGUE_QUOTE_PATTERN_SOURCE, "g");
const DIALOGUE_QUOTE_CAPTURE_RE = new RegExp(DIALOGUE_QUOTE_CAPTURE_GROUP_PATTERN_SOURCE, "g");

const MALE_NPC_HINTS = new Set([
  "mr",
  "sir",
  "lord",
  "king",
  "prince",
  "duke",
  "baron",
  "count",
  "man",
  "boy",
  "father",
  "dad",
  "brother",
  "son",
  "husband",
  "uncle",
  "guy",
  "gentleman",
  "male",
  "fellow",
  "lad",
  "waiter",
  "butler",
  "priest",
  "monk",
]);

const FEMALE_NPC_HINTS = new Set([
  "ms",
  "mrs",
  "miss",
  "lady",
  "queen",
  "princess",
  "duchess",
  "baroness",
  "countess",
  "woman",
  "girl",
  "mother",
  "mom",
  "sister",
  "daughter",
  "wife",
  "aunt",
  "gal",
  "female",
  "maiden",
  "madam",
  "madame",
  "mistress",
  "lass",
  "waitress",
  "maid",
  "nun",
  "priestess",
]);

export function clientSidePlaybackRate(config?: Pick<TTSConfig, "source" | "baseUrl" | "speed"> | null): number {
  if (!config || config.source !== "openai") return 1;
  const baseUrl = (config.baseUrl ?? "").toLowerCase();
  if (baseUrl.includes("api.openai.com")) return 1;
  const speed = config.speed;
  return typeof speed === "number" && Number.isFinite(speed) && speed > 0 ? speed : 1;
}

export function normalizeTTSCharacterName(name?: string | null): string {
  if (!name) return "";
  return name.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function hashDjb2Unsigned(input: string): number {
  let hash = 5381;
  for (let index = 0; index < input.length; index += 1) {
    hash = ((hash * 33) ^ input.charCodeAt(index)) >>> 0;
  }
  return hash >>> 0;
}

export function hashTTSCacheKey(input: string): string {
  return hashDjb2Unsigned(input).toString(36);
}

function buildConfigSignature(config: Partial<TTSConfig>): string {
  return JSON.stringify([
    config.source ?? "",
    (config.baseUrl ?? "").trim().toLowerCase(),
    config.model ?? "",
    config.audioFormat ?? "",
    config.voice ?? "",
    config.speed ?? 1,
    config.elevenLabsStability ?? 0.5,
    config.elevenLabsLanguageCode ?? "",
    config.voiceMode ?? "single",
    Boolean(config.narratorVoiceEnabled),
    config.narratorVoice ?? "",
  ]);
}

export function withTTSVoiceRequestCacheKeys(
  requests: readonly TTSVoiceRequest[],
  config: Partial<TTSConfig>,
  messageId: string,
): CachedTTSVoiceRequest[] {
  const configSignature = buildConfigSignature(config);
  return requests.map((request, index) => {
    const textSignature = JSON.stringify([
      configSignature,
      request.kind ?? "speech",
      request.durationSeconds ?? "",
      request.voice ?? "",
      request.speaker ?? "",
      request.tone ?? "",
      request.text,
    ]);
    const textHash = hashTTSCacheKey(textSignature);
    const messageHash = hashTTSCacheKey(`${messageId}|${index}|${textSignature}`);
    return {
      ...request,
      cacheKey: `chat-voice-line-v1:${messageId}:${index}:${messageHash}`,
      cacheAliases: [`chat-voice-line-text-v1:${textHash}`],
    };
  });
}

export function resolveTTSNarratorVoice(
  config: Pick<TTSConfig, "voice" | "narratorVoiceEnabled" | "narratorVoice">,
): string {
  if (config.narratorVoiceEnabled) {
    const dedicated = (config.narratorVoice ?? "").trim();
    if (dedicated) return dedicated;
  }
  return (config.voice ?? "").trim();
}

function stripSpeakerBaseName(name: string): string {
  const stripped = name
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .replace(/\s+[-–—:]\s+.*$/, "");
  return normalizeTTSCharacterName(stripped);
}

function inferNpcGender(speaker: string): "male" | "female" | "neutral" {
  const tokens = normalizeTTSCharacterName(speaker)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  for (const token of tokens) {
    if (FEMALE_NPC_HINTS.has(token)) return "female";
    if (MALE_NPC_HINTS.has(token)) return "male";
  }
  return "neutral";
}

function pickNpcDefaultVoice(config: TTSConfig, normalizedSpeaker: string): string {
  const malePool = (config.npcDefaultMaleVoices ?? []).map((voice) => voice.trim()).filter(Boolean);
  const femalePool = (config.npcDefaultFemaleVoices ?? []).map((voice) => voice.trim()).filter(Boolean);
  const combinedPool = Array.from(new Set([...malePool, ...femalePool]));
  if (combinedPool.length === 0) return "";

  const gender = inferNpcGender(normalizedSpeaker);
  const pool =
    gender === "male" && malePool.length > 0
      ? malePool
      : gender === "female" && femalePool.length > 0
        ? femalePool
        : combinedPool;

  return pool[hashDjb2Unsigned(normalizedSpeaker) % pool.length] ?? "";
}

export function resolveTTSVoiceForSpeaker(
  config: TTSConfig,
  speaker?: string | null,
  characterId?: string | null,
): string {
  const rawSpeaker = (speaker ?? "").trim();
  const isSyntheticNarrator = rawSpeaker === SYNTHETIC_NARRATOR_SPEAKER;
  const normalizedSpeaker = isSyntheticNarrator ? "narrator" : normalizeTTSCharacterName(rawSpeaker);

  if (isSyntheticNarrator && config.voiceMode === "single" && config.narratorVoiceEnabled) {
    return resolveTTSNarratorVoice(config);
  }

  if (config.voiceMode === "per-character") {
    const validAssignments = (config.voiceAssignments ?? []).filter((entry) => (entry.voice ?? "").trim().length > 0);
    const trimmedCharId = (characterId ?? "").trim();

    if (trimmedCharId) {
      const byId = validAssignments.find((entry) => entry.characterId.trim() === trimmedCharId);
      if (byId) return byId.voice.trim();
    }

    if (normalizedSpeaker) {
      const byExactName = validAssignments.find(
        (entry) => normalizeTTSCharacterName(entry.characterName) === normalizedSpeaker,
      );
      if (byExactName) return byExactName.voice.trim();

      const targetBase = stripSpeakerBaseName(rawSpeaker);
      if (targetBase) {
        const baseMatches = validAssignments.filter(
          (entry) => stripSpeakerBaseName(entry.characterName) === targetBase,
        );
        const uniqueVoices = new Set(baseMatches.map((entry) => entry.voice.trim()));
        if (uniqueVoices.size === 1) {
          return baseMatches[0]!.voice.trim();
        }
      }
    }

    if ((isSyntheticNarrator || normalizedSpeaker === "narrator") && config.narratorVoiceEnabled) {
      return resolveTTSNarratorVoice(config);
    }
  } else if (normalizedSpeaker === "narrator" && config.narratorVoiceEnabled) {
    return resolveTTSNarratorVoice(config);
  }

  if (
    config.source === "elevenlabs" &&
    config.npcDefaultVoicesEnabled &&
    normalizedSpeaker &&
    !isSyntheticNarrator &&
    normalizedSpeaker !== "narrator"
  ) {
    const npcVoice = pickNpcDefaultVoice(config, normalizedSpeaker);
    if (npcVoice) return npcVoice;
  }

  return (config.voice ?? "").trim();
}

function cleanTTSText(text: string): string {
  let cleaned = text.replace(THINKING_BLOCK_RE, " ");
  let previous = "";
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned.replace(/\{[A-Za-z0-9_-]+\s*:\s*([^{}]*)\}/g, "$1");
  }
  cleaned = cleaned.replace(/\[[A-Za-z0-9_-]+\s*:[^\]]*\]/g, " ");
  cleaned = cleaned.replace(/<[^>]+>/g, " ");
  return cleaned.replace(/\s+/g, " ").trim();
}

function findLastBoundary(slice: string, pattern: RegExp): number {
  let lastEnd = -1;
  pattern.lastIndex = 0;
  let match = pattern.exec(slice);
  while (match !== null) {
    const end = match.index + match[0].length;
    if (end > 0) {
      lastEnd = end;
    }
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
    }
    match = pattern.exec(slice);
  }
  return lastEnd;
}

function splitLongChunk(text: string, maxLength: number): string[] {
  const chunks: string[] = [];
  let remaining = text.trim();

  while (remaining.length > maxLength) {
    const slice = remaining.slice(0, maxLength);
    let splitAt = findLastBoundary(
      slice,
      /[.!?\u2026\u3002\uff01\uff1f]+(?:["'\u201d\u2019\u00bb\u300d\u300f)\]}]+)?(?=\s|$)/g,
    );
    if (splitAt <= 0) {
      splitAt = findLastBoundary(slice, /[,;:\u2014\u2013]+(?=\s|$)/g);
    }
    if (splitAt <= 0) {
      splitAt = slice.lastIndexOf(" ");
    }
    if (splitAt <= 0) {
      splitAt = maxLength;
    }

    const head = remaining.slice(0, splitAt).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

export function splitTTSChunks(text: string, maxChunkLength = MAX_TTS_CHUNK_LENGTH): string[] {
  const limit = Math.max(1, Math.floor(maxChunkLength));
  const paragraphs = text.split(/\r?\n\s*\r?\n/);
  const result: string[] = [];

  for (const paragraph of paragraphs) {
    const cleaned = cleanTTSText(paragraph);
    if (!cleaned) continue;
    if (cleaned.length <= limit) {
      result.push(cleaned);
    } else {
      result.push(...splitLongChunk(cleaned, limit));
    }
  }

  return result;
}

function parseSpeakerTagAttributes(rawAttrs: string): { speaker: string; tone?: string } {
  const nameMatch = rawAttrs.match(/(?:name|speaker)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const toneMatch = rawAttrs.match(/tone\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  return {
    speaker: (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? "").trim(),
    tone: (toneMatch?.[1] ?? toneMatch?.[2] ?? toneMatch?.[3] ?? "").trim() || undefined,
  };
}

function stripOuterQuotes(text: string): string {
  return stripSurroundingDialogueQuotes(text.trim()).trim();
}

export function buildTTSVoiceRequests(
  content: string,
  config: TTSConfig,
  fallbackSpeaker?: string | null,
  fallbackCharacterId?: string | null,
  resolveCharacterIdForSpeaker?: (speaker?: string | null) => string | null | undefined,
): TTSVoiceRequest[] {
  const withoutThinking = content.replace(THINKING_BLOCK_RE, "").trim();
  if (!withoutThinking) return [];

  const normalizedFallback = normalizeTTSCharacterName(fallbackSpeaker);
  const targetDialogueName =
    config.dialogueScope === "character" ? normalizeTTSCharacterName(config.dialogueCharacterName) : "";
  const requests: TTSVoiceRequest[] = [];

  const matchesScope = (speaker?: string | null): boolean => {
    if (!targetDialogueName) return true;
    return normalizeTTSCharacterName(speaker) === targetDialogueName;
  };

  const resolveCharId = (speaker?: string | null): string | null => {
    const normalized = normalizeTTSCharacterName(speaker);
    if (normalized && normalized === normalizedFallback && fallbackCharacterId) {
      return fallbackCharacterId;
    }
    if (resolveCharacterIdForSpeaker) {
      return resolveCharacterIdForSpeaker(speaker) ?? null;
    }
    return !normalized && fallbackCharacterId ? fallbackCharacterId : null;
  };

  const pushSegment = (
    rawText: string,
    speaker: string | null | undefined,
    tone?: string,
    isSyntheticNarrator = false,
  ): void => {
    const chunks = splitTTSChunks(rawText);
    if (chunks.length === 0) return;

    const effectiveSpeaker = isSyntheticNarrator ? SYNTHETIC_NARRATOR_SPEAKER : speaker;
    const voice = resolveTTSVoiceForSpeaker(
      config,
      effectiveSpeaker,
      isSyntheticNarrator ? null : resolveCharId(speaker),
    );
    if (config.source === "elevenlabs" && !voice) return;

    const mappedSpeaker = isSyntheticNarrator ? "Narrator" : (speaker ?? "").trim() || undefined;
    const trimmedTone = tone?.trim() || undefined;

    for (const chunk of chunks) {
      requests.push({
        text: chunk,
        ...(mappedSpeaker ? { speaker: mappedSpeaker } : {}),
        ...(trimmedTone ? { tone: trimmedTone } : {}),
        ...(voice ? { voice } : {}),
      });
    }
  };

  const splitSingleNarratorAndDialogue = (segmentText: string): void => {
    DIALOGUE_QUOTE_SPAN_RE.lastIndex = 0;
    let cursor = 0;
    let match = DIALOGUE_QUOTE_SPAN_RE.exec(segmentText);
    while (match !== null) {
      const narration = segmentText.slice(cursor, match.index);
      if (narration.trim()) {
        pushSegment(narration, null, undefined, true);
      }
      const quoted = stripOuterQuotes(match[0]);
      if (quoted) {
        pushSegment(quoted, fallbackSpeaker, undefined, false);
      }
      cursor = match.index + match[0].length;
      match = DIALOGUE_QUOTE_SPAN_RE.exec(segmentText);
    }
    const tail = segmentText.slice(cursor);
    if (tail.trim()) {
      pushSegment(tail, null, undefined, true);
    }
  };

  SPEAKER_TAG_RE.lastIndex = 0;
  if (SPEAKER_TAG_RE.test(withoutThinking)) {
    SPEAKER_TAG_RE.lastIndex = 0;
    let cursor = 0;
    let match = SPEAKER_TAG_RE.exec(withoutThinking);
    const useNarratorSplit = config.voiceMode === "single" && config.narratorVoiceEnabled;

    while (match !== null) {
      const before = withoutThinking.slice(cursor, match.index);
      if (!config.dialogueOnly && before.trim()) {
        if (useNarratorSplit) {
          pushSegment(before, null, undefined, true);
        } else {
          pushSegment(before, fallbackSpeaker, undefined, false);
        }
      }

      const shorthandSpeaker = (match[1] ?? match[2] ?? match[3] ?? "").trim();
      const attrParsed = match[4] ? parseSpeakerTagAttributes(match[4]) : { speaker: shorthandSpeaker };
      const tagSpeaker = attrParsed.speaker || shorthandSpeaker || fallbackSpeaker || "";
      const innerText = match[5] ?? "";

      if (!config.dialogueOnly || matchesScope(tagSpeaker)) {
        pushSegment(innerText, tagSpeaker, attrParsed.tone, false);
      }

      cursor = match.index + match[0].length;
      match = SPEAKER_TAG_RE.exec(withoutThinking);
    }

    const tail = withoutThinking.slice(cursor);
    if (!config.dialogueOnly && tail.trim()) {
      if (useNarratorSplit) {
        pushSegment(tail, null, undefined, true);
      } else {
        pushSegment(tail, fallbackSpeaker, undefined, false);
      }
    }
    return requests;
  }

  if (config.dialogueOnly) {
    const lines = withoutThinking.split(/\r?\n/);
    for (const line of lines) {
      const vnMatch = line.match(VN_LINE_RE);
      if (vnMatch) {
        const vnSpeaker = vnMatch[1]!.trim();
        const vnTone = vnMatch[2]?.trim() || undefined;
        const vnText = stripOuterQuotes(vnMatch[3]!);
        if (matchesScope(vnSpeaker)) {
          pushSegment(vnText, vnSpeaker, vnTone, false);
        }
        continue;
      }

      DIALOGUE_QUOTE_CAPTURE_RE.lastIndex = 0;
      let match = DIALOGUE_QUOTE_CAPTURE_RE.exec(line);
      while (match !== null) {
        const quoted = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6] ?? "";
        if (quoted.trim() && matchesScope(fallbackSpeaker)) {
          pushSegment(quoted, fallbackSpeaker, undefined, false);
        }
        match = DIALOGUE_QUOTE_CAPTURE_RE.exec(line);
      }
    }
    return requests;
  }

  if (config.voiceMode === "single" && config.narratorVoiceEnabled) {
    splitSingleNarratorAndDialogue(withoutThinking);
    return requests;
  }

  const lines = withoutThinking.split(/\r?\n/);
  const hasVnLines = lines.some((line) => VN_LINE_RE.test(line));
  if (hasVnLines) {
    const proseBuffer: string[] = [];
    const flushProse = () => {
      if (proseBuffer.length === 0) return;
      pushSegment(proseBuffer.join("\n"), fallbackSpeaker, undefined, false);
      proseBuffer.length = 0;
    };

    for (const line of lines) {
      const vnMatch = line.match(VN_LINE_RE);
      if (vnMatch) {
        flushProse();
        pushSegment(stripOuterQuotes(vnMatch[3]!), vnMatch[1]!.trim(), vnMatch[2]?.trim() || undefined, false);
      } else {
        proseBuffer.push(line);
      }
    }
    flushProse();
    return requests;
  }

  pushSegment(withoutThinking, fallbackSpeaker, undefined, false);
  return requests;
}
