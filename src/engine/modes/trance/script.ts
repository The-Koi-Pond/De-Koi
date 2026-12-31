// ──────────────────────────────────────────────
// Scripts / Trance mode: writing and parsing the session script
// ──────────────────────────────────────────────
import type { LlmGateway } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import type {
  TranceBeat,
  TranceEnding,
  TrancePaceMode,
  TrancePhase,
  TranceScript,
  TranceState,
  TranceStyle,
} from "../../contracts/types/trance";
import { extractLeadingThinkingBlocks } from "../../generation-core/llm/inline-thinking";
import { activeCharacterIds } from "../../generation/active-characters";
import { effectiveMaxContext } from "../../generation/context-window";
import { loadCharacters } from "../../generation/prompt-assembly";
import { isRecord, parseRecord, readString } from "../../generation/runtime-records";
import { untilAborted } from "../../shared/until-aborted";
import { userFacingError } from "../../shared/user-facing-error";
import { scriptBeats } from "./beats";
import { loadTranceLoreContext, tranceLoreScanParts } from "./lore";
import {
  buildTranceScriptMessages,
  pickTranceShape,
  tranceSessionExcerpt,
  tranceTooShortNote,
  type TranceCharacterCard,
  type TrancePersonaCard,
} from "./prompts";
import { readTranceState, tranceTargetBeats } from "./request";

/** The reply couldn't be read as a script; the message says what was wrong. */
export class TranceScriptParseError extends Error {
  readonly raw: string;
  /** Worded for the person: the screen shows what was wrong instead of a generic failure. */
  readonly code = "user_facing" as const;

  constructor(problem: string, raw: string) {
    super(`The script couldn't be read (${problem}). Try again, or pick a different connection.`);
    this.name = "TranceScriptParseError";
    this.raw = raw;
  }
}

/** Fewer beats than this share of the target counts as too short: worth one retry. */
const TOO_SHORT_SHARE = 0.72;
const MIN_BEATS = 3;
const MIN_EXIT_LINES = 3;
/** Lines longer than this are split at sentence ends by legacy splitTranceLine helper. */
const LONG_LINE = 140;
const TOKENS_PER_BEAT = 150;
const REPLY_TOKEN_FLOOR = 4096;
const REPLY_TOKEN_HEADROOM = 4096;
const REPLY_TOKEN_CAP = 24000;

type SectionKey = "session" | TrancePhase | "exit-gentle" | "exit-calm";

const HEADING = /^\s*#{1,6}\s*(.+?)\s*:?\s*$/;

function sectionKey(title: string): SectionKey | null {
  const normalized = title.toLowerCase().replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
  if (/^exit\s*[:\-–—]?\s*gentle/.test(normalized)) return "exit-gentle";
  if (/^exit\s*[:\-–—]?\s*calm/.test(normalized)) return "exit-calm";
  if (/^(?:session|script|main)$/.test(normalized)) return "session";
  if (/^pre-?talk/.test(normalized)) return "pretalk";
  if (/^induction/.test(normalized)) return "induction";
  if (/^deepen/.test(normalized)) return "deepener";
  if (/^suggestion/.test(normalized)) return "suggestions";
  if (/^wake/.test(normalized)) return "wake";
  if (/^sleep/.test(normalized)) return "sleep";
  return null;
}

/** Drops list markers, numbering and wrapping quotes a model adds despite the format. */
function cleanLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, "")
    .replace(/^["“](.*)["”]$/, "$1")
    .trim();
}

/** Splits a long line at sentence ends; a long single sentence stays whole. */
export function splitTranceLine(text: string): string[] {
  if (text.length <= LONG_LINE) return [text];
  const sentences =
    text
      .match(/[^.!?…]+(?:[.!?…]+["”’)]*|$)\s*/g)
      ?.map((part) => part.trim())
      .filter(Boolean) ?? [];
  if (sentences.length <= 1) return [text];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const joined = current ? `${current} ${sentence}` : sentence;
    if (current && joined.length > LONG_LINE) {
      out.push(current);
      current = sentence;
    } else {
      current = joined;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Parses blank-line-separated blocks into beats; falls back to grouping/lines if no blank lines exist. */
function parseBeatBlocks(rawBlock: string, phase?: TrancePhase): TranceBeat[] {
  const trimmed = rawBlock.trim();
  if (!trimmed) return [];
  const paragraphs = trimmed
    .split(/\r?\n\s*\r?\n+/)
    .map((block) =>
      block
        .split(/\r?\n/)
        .filter((line) => !HEADING.test(line))
        .map(cleanLine)
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean);
  // If the model ignored blank lines and returned one single multi-line block, treat each non-empty line as a beat.
  if (paragraphs.length === 1 && paragraphs[0]!.includes("\n")) {
    const individual = paragraphs[0]!
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (individual.length >= MIN_BEATS) {
      return individual.map((text) => (phase ? { text, phase } : { text }));
    }
  }
  return paragraphs.map((text) => (phase ? { text, phase } : { text }));
}

export interface ParsedTranceReply {
  beats: TranceBeat[];
  exits: TranceScript["exits"];
}

const PHASE_SECTIONS: readonly TrancePhase[] = ["pretalk", "induction", "deepener", "suggestions", "wake", "sleep"];

function isPhaseKey(key: SectionKey): key is TrancePhase {
  return (PHASE_SECTIONS as readonly string[]).includes(key);
}

/**
 * Parses a model reply into beats (and exits for `trance` style).
 * - `scene` and `unwind`: blank-line-separated beats, no exits required.
 * - `trance`: supports `## session` or legacy phase headings + required `## exit: gentle` and `## exit: calm`.
 */
export function parseTranceReply(
  raw: string,
  _ending: TranceEnding = "wrap",
  style: TranceStyle = "trance",
): ParsedTranceReply {
  const text = extractLeadingThinkingBlocks(raw).cleanText.trim();
  if (!text) throw new TranceScriptParseError("empty reply", raw);

  if (style !== "trance") {
    const beats = parseBeatBlocks(text);
    if (beats.length < MIN_BEATS) throw new TranceScriptParseError("too few beats", raw);
    return { beats, exits: { gentle: [], calm: [] } };
  }

  const buckets = new Map<SectionKey, string[]>();
  const order: SectionKey[] = [];
  let current: SectionKey | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const heading = rawLine.match(HEADING);
    if (heading) {
      const key = sectionKey(heading[1] ?? "");
      if (key) {
        current = key;
        if (!buckets.has(key)) {
          buckets.set(key, []);
          order.push(key);
        }
        continue;
      }
    }
    if (!current) continue;
    buckets.get(current)!.push(rawLine);
  }

  const parseExit = (key: "exit-gentle" | "exit-calm") =>
    (buckets.get(key) ?? [])
      .map(cleanLine)
      .filter(Boolean)
      .flatMap((line) => splitTranceLine(line));

  const gentle = parseExit("exit-gentle");
  const calm = parseExit("exit-calm");
  if (gentle.length < MIN_EXIT_LINES) throw new TranceScriptParseError("no gentle exit", raw);
  if (calm.length < MIN_EXIT_LINES) throw new TranceScriptParseError("no calm exit", raw);

  const beats: TranceBeat[] = [];
  for (const key of order) {
    if (key === "exit-gentle" || key === "exit-calm") continue;
    const rawSection = (buckets.get(key) ?? []).join("\n");
    beats.push(...parseBeatBlocks(rawSection, isPhaseKey(key) ? key : undefined));
  }
  if (beats.length < MIN_BEATS) throw new TranceScriptParseError("too few beats", raw);

  return { beats, exits: { gentle, calm } };
}

function tranceReplyTokens(targetBeats: number, maxContext?: number | null): number {
  const target = Math.min(
    REPLY_TOKEN_CAP,
    Math.max(REPLY_TOKEN_FLOOR, Math.round((targetBeats + 8) * TOKENS_PER_BEAT) + REPLY_TOKEN_HEADROOM),
  );
  if (typeof maxContext === "number" && Number.isFinite(maxContext) && maxContext > 0) {
    return Math.min(target, Math.max(2048, Math.floor(maxContext * 0.45)));
  }
  return target;
}

export function toTranceCharacterCard(character: {
  name: string;
  description: string;
  personality?: string;
  scenario?: string;
  mesExample?: string;
  systemPrompt?: string;
}): TranceCharacterCard {
  return {
    name: character.name,
    description: character.description,
    personality: character.personality,
    scenario: character.scenario,
    mesExample: character.mesExample,
    systemPrompt: character.systemPrompt,
  };
}

/** Loads an explicitly chosen persona for a script; returns null when none was selected. */
export async function loadChosenTrancePersona(
  storage: StorageGateway,
  personaId: string | null | undefined,
): Promise<TrancePersonaCard | null> {
  const id = readString(personaId).trim();
  if (!id) return null;
  const row = await storage.get("personas", id);
  if (!isRecord(row)) return null;
  const data = parseRecord(row.data);
  const name = readString(data.name).trim() || readString(row.name).trim();
  if (!name) return null;
  const baseDescription = readString(data.description).trim() || readString(row.description).trim();
  const altSource = Array.isArray(data.altDescriptions)
    ? data.altDescriptions
    : Array.isArray(row.altDescriptions)
      ? row.altDescriptions
      : [];
  const activeAlts = altSource
    .filter((item): item is Record<string, unknown> => isRecord(item) && item.active === true)
    .map((item) => readString(item.content).trim())
    .filter(Boolean);
  const description = [baseDescription, ...activeAlts].filter(Boolean).join("\n\n") || undefined;
  return {
    name,
    description,
    appearance: readString(data.appearance).trim() || readString(row.appearance).trim() || undefined,
    personality: readString(data.personality).trim() || readString(row.personality).trim() || undefined,
    backstory: readString(data.backstory).trim() || readString(row.backstory).trim() || undefined,
  };
}

/** How many earlier scripts with the same character(s) the writer sees, so a new one doesn't repeat them. */
const EARLIER_SESSIONS = 3;

async function earlierTranceExcerpts(
  storage: StorageGateway,
  chatId: string,
  characterIds: readonly string[],
  current: TranceScript | null,
): Promise<string[][]> {
  const wanted = new Set(characterIds);
  const others: TranceScript[] = [];
  for (const row of await storage.list<unknown>("chats")) {
    if (!isRecord(row) || readString(row.id) === chatId || readString(row.mode) !== "trance") continue;
    if (!activeCharacterIds(row).some((id) => wanted.has(id))) continue;
    const script = readTranceState(parseRecord(row.metadata))?.script;
    if (script && scriptBeats(script).length > 0) others.push(script);
  }
  others.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...(current && scriptBeats(current).length > 0 ? [current] : []), ...others]
    .slice(0, EARLIER_SESSIONS)
    .map((script) => tranceSessionExcerpt(scriptBeats(script)));
}

const TRANCE_NO_CONNECTION = "Pick a model connection for this script first.";
const TRANCE_NO_CHARACTER = "Pick a character for this script first.";

export interface GenerateTranceScriptOptions {
  signal?: AbortSignal;
  now?: () => Date;
  /** Picks the way in, deepener and thread for Trance-style scripts; Math.random by default. */
  random?: () => number;
  /** Retained for call-site compatibility; beat targets no longer depend on tap pace. */
  pace?: TrancePaceMode;
}

/**
 * Writes the script from the stored request in the chat character's voice and stores it on `metadata.trance`.
 * A reply that fails parsing retries once; a reply shorter than 72% of target beats retries once and keeps the
 * fuller valid parse.
 */
export async function generateTranceScript(
  deps: { storage: StorageGateway; llm: LlmGateway },
  chatId: string,
  options: GenerateTranceScriptOptions = {},
): Promise<TranceState> {
  const { signal } = options;
  const chat = await deps.storage.get("chats", chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "trance") throw new Error("Scripts are only written for script sessions.");
  const state = readTranceState(parseRecord(chat.metadata));
  if (!state) throw userFacingError("Fill in the script request first.");
  const connectionId = readString(chat.connectionId).trim();
  if (!connectionId) throw userFacingError(TRANCE_NO_CONNECTION);
  const characters = await loadCharacters(deps.storage, chat);
  if (characters.length === 0) throw userFacingError(TRANCE_NO_CHARACTER);

  const cards = characters.map(toTranceCharacterCard);
  const targetBeats = tranceTargetBeats(state.request.minutes);
  const shape = pickTranceShape(options.random);
  const [earlier, lore, persona, connectionRow] = await Promise.all([
    earlierTranceExcerpts(
      deps.storage,
      chatId,
      characters.map((character) => character.id),
      state.script,
    ),
    loadTranceLoreContext({
      storage: deps.storage,
      chat,
      characters,
      scanParts: tranceLoreScanParts(state.request),
    }),
    loadChosenTrancePersona(deps.storage, readString(chat.personaId)),
    deps.storage.get("connections", connectionId).catch(() => null),
  ]);
  const maxContext = isRecord(connectionRow) ? effectiveMaxContext(connectionRow, {}) : 0;
  const maxTokens = tranceReplyTokens(targetBeats, maxContext);
  const call = (retry?: { previous: string; note: string }) => {
    signal?.throwIfAborted();
    return untilAborted(
      deps.llm.complete(
        {
          connectionId,
          messages: buildTranceScriptMessages(state.request, cards, shape, earlier, retry, targetBeats, lore, persona),
          parameters: { maxTokens, temperature: 1 },
        },
        signal,
        { cancelOnAbort: true },
      ),
      signal,
    );
  };

  let raw = await call();
  let parsed: ParsedTranceReply;
  try {
    parsed = parseTranceReply(raw, state.request.ending, state.request.style);
  } catch (error) {
    if (!(error instanceof TranceScriptParseError)) throw error;
    raw = await call();
    parsed = parseTranceReply(raw, state.request.ending, state.request.style);
  }
  if (parsed.beats.length < targetBeats * TOO_SHORT_SHARE) {
    const retryRaw = await call({ previous: raw, note: tranceTooShortNote(parsed.beats.length, targetBeats) });
    try {
      const longer = parseTranceReply(retryRaw, state.request.ending, state.request.style);
      if (longer.beats.length > parsed.beats.length) parsed = longer;
    } catch (error) {
      if (!(error instanceof TranceScriptParseError)) throw error;
    }
  }
  if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");

  const script: TranceScript = {
    beats: parsed.beats,
    lines: [],
    exits: parsed.exits,
    connectionId,
    createdAt: (options.now?.() ?? new Date()).toISOString(),
  };
  const next: TranceState = { ...state, script };
  await deps.storage.patchChatMetadata(chatId, { trance: next });
  return next;
}
