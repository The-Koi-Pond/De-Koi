// ──────────────────────────────────────────────
// Scripts / Trance mode: script ideas with a taste of each, before anything is written
// ──────────────────────────────────────────────
// Headings are markdown, not XML: a seeded outgoing-prompt regex strips XML-like tags.
import type { LlmGateway, LlmMessage } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import {
  TRANCE_CATEGORIES,
  TRANCE_ENDINGS,
  TRANCE_FEATURES,
  TRANCE_LENGTHS,
  TRANCE_STYLES,
  TRANCE_TYPES,
  type TranceMood,
  type TranceRequest,
  type TranceStyle,
} from "../../contracts/types/trance";
import { extractLeadingThinkingBlocks } from "../../generation-core/llm/inline-thinking";
import { loadCharacters } from "../../generation/prompt-assembly";
import { isRecord, readString } from "../../generation/runtime-records";
import { parseGameJsonish } from "../../shared/parsing-jsonish";
import { untilAborted } from "../../shared/until-aborted";
import { userFacingError } from "../../shared/user-facing-error";
import { sourceTranscriptBudget } from "../../shared/text/chat-source";
import { loadTranceLoreContext } from "./lore";
import {
  isTranceMultiCharacterCast,
  renderTranceCharacterCard,
  renderTrancePersonaCard,
  type TranceCharacterCard,
  type TrancePersonaCard,
} from "./prompts";
import { loadChosenTrancePersona, toTranceCharacterCard } from "./script";
import { normalizeTranceCharacterIds } from "./session";
import { loadTranceSourceContext, renderTranceSource, type TranceSourceContext } from "./source";
import {
  TRANCE_CATEGORY_LABELS,
  TRANCE_ENDING_LABELS,
  TRANCE_FEATURE_LABELS,
  TRANCE_LENGTH_LABELS,
  TRANCE_MOOD_LABELS,
  TRANCE_PITCH_SAMPLE_LIMIT,
  TRANCE_STYLE_LABELS,
  TRANCE_TYPE_LABELS,
  normalizeTranceRequest,
} from "./request";

/** One suggested script: what it is, its settings, and its opening lines. */
export interface TrancePitch {
  title: string;
  summary: string;
  /** Ready to save: the settings plus this pitch as the picked idea. */
  request: TranceRequest;
}

export interface SuggestTranceInput {
  connectionId: string;
  characterId: string;
  /** Optional full cast (including primary); falls back to `[characterId]` when omitted. */
  characterIds?: string[];
  /** Optional persona to include as the listener. */
  personaId?: string | null;
  moods: TranceMood[];
  moodNote: string;
  /** Their own idea, when they gave one; every suggestion builds on it. */
  idea: string;
  /** Preview exactly these settings (one pitch) instead of suggesting three. */
  exact?: TranceRequest | null;
  /** Titles already shown, so "Show me others" brings new ones. */
  avoidTitles?: string[];
  /** The chat, roleplay or fic the script is made from: every suggestion grows out of it. */
  sourceChatId?: string | null;
}

const SUGGESTION_COUNT = 3;
const MIN_SAMPLE_LINES = 2;
const REPLY_TOKENS = 1800;
const SOURCE_REPLY_TOKENS = 2600;

export class TrancePitchParseError extends Error {
  readonly code = "user_facing" as const;

  constructor() {
    super("The suggestions couldn't be read. Try again, or pick a different connection.");
    this.name = "TrancePitchParseError";
  }
}

const optionList = (values: readonly string[]) => values.map((value) => `"${value}"`).join(", ");

function sourceRules(source: TranceSourceContext, exact: boolean, personaName: string | null): string[] {
  const kind = source.kind;
  return [
    personaName
      ? `- basis: 1 to 3 plain sentences naming exactly what from the ${kind} this script draws on (a place, what the character calls ${personaName}, a moment or promise they share), for whoever writes the full script.`
      : `- basis: 1 to 3 plain sentences naming exactly what from the ${kind} this script draws on (a place, what the character calls the listener, a moment or promise they share), for whoever writes the full script. Call the listener "the listener" there, not by name.`,
    "",
    `## Made from a ${kind}`,
    `The listener wants a script that grows out of the ${kind} below. Build ${exact ? "it" : "every suggestion"} from it: its places and images, the bond between the character and the listener, the names and phrases the character uses for them, the feeling it had.${exact ? "" : " Each suggestion picks a different thread."}`,
    kind === "fic"
      ? "- Speak to the listener as a reader who has been through this story with the character."
      : kind === "script"
        ? "- Treat the source script as a session that already happened: build follow-up or companion scripts that carry its dynamic forward to somewhere fresh, rather than repeating its opening or beats."
        : `- The listener is ${source.listener} there; speak to them the way the character did by the end.`,
    personaName
      ? `- Honor ${personaName}'s persona details, name, and pronouns naturally; pet names the character gave them are welcome too. Never call them "the listener" or "the user" aloud in spoken lines.`
      : `- A pet name the character gave them is welcome; never use their character's name (the script is for the person reading it), never guess their gender, and never call them "the listener" or "the user" aloud in spoken lines.`,
    "- The character speaks as themself, to the listener: never about themself in the third person, even when the source is told that way.",
    "- Don't retell it or quote long stretches; a detail or two they will recognise is enough.",
    "- Keep to what it shows; don't invent shared history.",
  ];
}

function buildTrancePitchSystemPrompt(
  exact: boolean,
  source: TranceSourceContext | null,
  options: { multiCharacter?: boolean; personaName?: string | null } = {},
): string {
  return [
    exact
      ? "You give a taste of one direct-to-you character script before it is written, in the character's true voice."
      : "You suggest direct-to-you character scripts (scenes, slow wind-downs, or optional trance) for someone to read beat by beat.",
    "The reader reads on screen one beat at a time (TTS is optional) and does not type or reply.",
    "",
    "## Each suggestion",
    "- title: a short, evocative name (2 to 6 words).",
    "- summary: one plain sentence saying what happens and how it feels. No jargon.",
    '- sample: the first 2 to 4 lines of the script, in the character\'s real voice (following their Voice and portrayal rules): second person (\'you\'), written directly without quotation marks or prose dialogue tags (\'"Hold still," he whispers\'), with optional brief parenthetical stage cues like (leans closer) where natural. Never mention buttons, screens, apps, or stopping, and never call the reader "the listener" or "the user" aloud. Do not use hypnosis disclaimers or stock relaxation openings unless style is "trance".',
    ...(options.multiCharacter
      ? ["- Multiple characters are in this scene: label speakers cleanly (e.g., Name: ...) when dialogue switches."]
      : []),
    `- style: one of ${optionList(TRANCE_STYLES)} ("scene" = direct character monologue/ASMR-style scene, "unwind" = slow bedtime/comfort with no hypnosis framing, "trance" = guided hypnosis).`,
    `- type: one of ${optionList(TRANCE_TYPES)}.`,
    `- category: one of ${optionList(TRANCE_CATEGORIES)}.`,
    `- features: only when style is "trance", any of ${optionList(TRANCE_FEATURES)} ("arousal"/"orgasm" only with erotic or kinky); otherwise [].`,
    `- minutes: one of ${TRANCE_LENGTHS.join(", ")} (5 = short, 10 = medium, 20 = long).`,
    `- ending: one of ${optionList(TRANCE_ENDINGS)} ("wrap" = clean scene close, "sleep" = drift to sleep, "wake" = wake count for trance).`,
    "- idea: the script's premise or central image in one short phrase.",
    ...(source ? sourceRules(source, exact, options.personaName ?? null) : []),
    ...(exact
      ? []
      : [
          "",
          "## The set",
          `- Exactly ${SUGGESTION_COUNT} suggestions that feel clearly different from each other (style, imagery, pace).`,
          '- Prefer "scene" and "unwind" unless their words or idea ask for hypnosis/trance.',
          "- Keep the character's actual voice, edge, and humor intact rather than softening them into a generic therapist.",
          source
            ? `- Nothing sexual (type "erotic" or "kinky", or arousal or orgasm) unless the ${source.kind} itself was sexual or their words or idea ask for it.`
            : '- Nothing sexual (type "erotic" or "kinky", or arousal or orgasm) unless their words or idea ask for it.',
          "- Fit how they feel. If they gave an idea, every suggestion builds on it.",
        ]),
    "",
    "## Reply format",
    `Reply with JSON only: {"pitches": [{"title": "", "summary": "", "sample": [""], "style": "scene", "type": "", "category": "", "features": [], "minutes": 10, "ending": "wrap", "idea": ""${source ? ', "basis": ""' : ""}}]}`,
  ].join("\n");
}

function buildTrancePitchUserPrompt(
  input: SuggestTranceInput,
  cards: readonly TranceCharacterCard[],
  source: TranceSourceContext | null,
  lore = "",
  persona: TrancePersonaCard | null = null,
): string {
  const feelings = [
    ...input.moods.map((mood) => TRANCE_MOOD_LABELS[mood]),
    ...(input.moodNote ? [`in their words: ${input.moodNote}`] : []),
  ];
  const exact = input.exact;
  const listenerName = persona?.name.trim() || "the listener";
  const multiCharacter = isTranceMultiCharacterCast(cards);
  return [
    multiCharacter ? "## The characters" : "## The character",
    cards.map((card) => renderTranceCharacterCard(card, listenerName)).join("\n\n"),
    ...(persona ? ["", "## The listener (persona)", renderTrancePersonaCard(persona)] : []),
    ...(lore.trim() ? ["", "## World and lore", lore.trim()] : []),
    ...(source ? ["", renderTranceSource(source)] : []),
    "",
    "## How they feel today",
    feelings.length ? feelings.join("; ") : "They didn't say.",
    ...(input.idea ? ["", "## Their idea", input.idea] : []),
    ...(exact
      ? [
          "",
          "## The settings they chose (keep them exactly)",
          `Style: ${TRANCE_STYLE_LABELS[exact.style]}; tone: ${TRANCE_TYPE_LABELS[exact.type]}${
            exact.style === "trance"
              ? `; category: ${TRANCE_CATEGORY_LABELS[exact.category]}; features: ${
                  exact.features.map((feature) => TRANCE_FEATURE_LABELS[feature]).join(", ") || "none"
                }`
              : ""
          }; length: ${TRANCE_LENGTH_LABELS[exact.minutes]}; ending: ${TRANCE_ENDING_LABELS[exact.ending]}.`,
        ]
      : []),
    ...(input.avoidTitles?.length
      ? ["", "## Already shown (suggest different ones)", ...input.avoidTitles.map((title) => `- ${title}`)]
      : []),
    "",
    exact ? "Give one taste of this script now." : `Suggest ${SUGGESTION_COUNT} scripts now.`,
  ].join("\n");
}

function buildTrancePitchMessages(
  input: SuggestTranceInput,
  cards: readonly TranceCharacterCard[],
  source: TranceSourceContext | null,
  lore = "",
  persona: TrancePersonaCard | null = null,
): LlmMessage[] {
  return [
    {
      role: "system",
      content: buildTrancePitchSystemPrompt(!!input.exact, source, {
        multiCharacter: isTranceMultiCharacterCast(cards),
        personaName: persona?.name.trim() || null,
      }),
    },
    { role: "user", content: buildTrancePitchUserPrompt(input, cards, source, lore, persona) },
  ];
}

function jsonCandidate(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

function pitchStyle(item: Record<string, unknown>): TranceStyle {
  if (typeof item.style === "string" && (TRANCE_STYLES as readonly string[]).includes(item.style)) {
    return item.style as TranceStyle;
  }
  // Legacy pitch JSON without `style` defaults to "trance" if it requested trance techniques, else "scene".
  const hasFeatures = Array.isArray(item.features) && item.features.length > 0;
  return hasFeatures ? "trance" : "scene";
}

/**
 * Reads the model's suggestions. Settings are normalized, how they feel is carried over from the input,
 * and a preview keeps the chosen settings exactly whatever the model wrote.
 */
export function parseTrancePitchReply(raw: string, input: SuggestTranceInput): TrancePitch[] {
  let parsed: unknown = null;
  try {
    parsed = parseGameJsonish(jsonCandidate(extractLeadingThinkingBlocks(raw).cleanText));
  } catch {
    parsed = null;
  }
  const list = isRecord(parsed) && Array.isArray(parsed.pitches) ? parsed.pitches : [];
  const pitches = list.flatMap((item): TrancePitch[] => {
    if (!isRecord(item)) return [];
    const title = readString(item.title).trim();
    const summary = readString(item.summary).trim();
    const sample = Array.isArray(item.sample)
      ? item.sample
          .map((line) => readString(line).trim())
          .filter(Boolean)
          .slice(0, TRANCE_PITCH_SAMPLE_LIMIT)
      : [];
    if (!title || sample.length < MIN_SAMPLE_LINES) return [];
    const settings = input.exact
      ? { ...input.exact }
      : { ...item, style: pitchStyle(item), idea: readString(item.idea).trim() || input.idea };
    const fromSource = input.sourceChatId ? readString(item.basis).trim() : "";
    const basis = input.exact ? input.exact.basis || fromSource : fromSource;
    const request = normalizeTranceRequest({
      ...settings,
      moods: input.moods,
      moodNote: input.moodNote,
      pitch: { title, summary, sample },
      basis,
    });
    return [{ title, summary, request }];
  });
  if (pitches.length === 0) throw new TrancePitchParseError();
  return pitches.slice(0, input.exact ? 1 : SUGGESTION_COUNT);
}

const TRANCE_PITCH_NO_CONNECTION = "Pick a model connection first.";
const TRANCE_PITCH_NO_CHARACTER = "Pick a character first.";

/**
 * Suggests three scripts (or, with `exact`, previews one) on the given connection, in the given character's voice.
 * Nothing is saved: picking one fills the request. A reply that can't be read gets one retry.
 */
export async function suggestTrancePitches(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: SuggestTranceInput,
  signal?: AbortSignal,
): Promise<TrancePitch[]> {
  const connectionId = input.connectionId.trim();
  if (!connectionId) throw userFacingError(TRANCE_PITCH_NO_CONNECTION);
  const requestedIds = normalizeTranceCharacterIds(input.characterIds, input.characterId);
  const characters = await loadCharacters(deps.storage, { characterIds: requestedIds });
  if (characters.length === 0) throw userFacingError(TRANCE_PITCH_NO_CHARACTER);
  const cards: TranceCharacterCard[] = characters.map(toTranceCharacterCard);
  const sourceChatId = input.sourceChatId?.trim() || null;
  const maxTokens = sourceChatId ? SOURCE_REPLY_TOKENS : REPLY_TOKENS;
  const [source, lore, persona] = await Promise.all([
    sourceChatId
      ? loadTranceSourceContext(
          deps.storage,
          sourceChatId,
          await sourceTranscriptBudget(deps.storage, connectionId, maxTokens),
        )
      : Promise.resolve(null),
    loadTranceLoreContext({
      storage: deps.storage,
      chat: {
        id: sourceChatId ?? "",
        mode: "trance",
        characterIds: characters.map((character) => character.id),
        metadata: {},
      },
      characters,
      scanParts: [input.idea, input.moodNote, input.exact?.basis],
    }),
    loadChosenTrancePersona(deps.storage, input.personaId),
  ]);
  const messages = buildTrancePitchMessages(input, cards, source, lore, persona);
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const raw = await untilAborted(
      deps.llm.complete({ connectionId, messages, parameters: { maxTokens, temperature: 1 } }, signal, {
        cancelOnAbort: true,
      }),
      signal,
    );
    try {
      return parseTrancePitchReply(raw, input);
    } catch (error) {
      if (attempt >= 1 || !(error instanceof TrancePitchParseError)) throw error;
    }
  }
}
