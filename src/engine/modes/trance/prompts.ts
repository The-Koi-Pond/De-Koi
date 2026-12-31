// ──────────────────────────────────────────────
// Scripts / Trance mode: style-dispatched script-writing prompts
// ──────────────────────────────────────────────
// Headings are markdown, not XML: a seeded outgoing-prompt regex strips XML-like tags.
import type { LlmMessage } from "../../capabilities/llm";
import type {
  TranceBeat,
  TranceFeature,
  TranceLine,
  TranceMood,
  TranceRequest,
  TranceStyle,
  TranceType,
} from "../../contracts/types/trance";
import { TRANCE_STYLE_LABELS, tranceTargetBeats } from "./request";

/** The character as the script writer sees them, including their full voice/portrayal system prompt. */
export interface TranceCharacterCard {
  name: string;
  description?: string;
  personality?: string;
  scenario?: string;
  mesExample?: string;
  systemPrompt?: string;
}

/** Optional listener persona injected into the script prompt when the user picks one. */
export interface TrancePersonaCard {
  name: string;
  description?: string;
  appearance?: string;
  personality?: string;
  backstory?: string;
}

const CARD_FIELD_LIMIT = 1800;
const PERSONA_FIELD_LIMIT = 1200;

function cardField(label: string, value: string | undefined, name: string, listenerName = "the listener"): string {
  const resolved = (value ?? "")
    .replace(/\{\{char\}\}/gi, name)
    .replace(/\{\{user\}\}/gi, listenerName)
    .trim();
  if (!resolved) return "";
  const text = resolved.length > CARD_FIELD_LIMIT ? `${resolved.slice(0, CARD_FIELD_LIMIT).trimEnd()}…` : resolved;
  return `${label}: ${text}`;
}

export function renderTranceCharacterCard(card: TranceCharacterCard, listenerName = "the listener"): string {
  const name = card.name.trim() || "The character";
  return [
    `### ${name}`,
    cardField("Voice and portrayal rules", card.systemPrompt, name, listenerName),
    cardField("Description", card.description, name, listenerName),
    cardField("Personality", card.personality, name, listenerName),
    cardField("Usual setting", card.scenario, name, listenerName),
    cardField("How they talk (examples)", card.mesExample, name, listenerName),
  ]
    .filter(Boolean)
    .join("\n");
}

function personaField(label: string, value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  const text = trimmed.length > PERSONA_FIELD_LIMIT ? `${trimmed.slice(0, PERSONA_FIELD_LIMIT).trimEnd()}…` : trimmed;
  return `${label}: ${text}`;
}

export function renderTrancePersonaCard(persona: TrancePersonaCard): string {
  const name = persona.name.trim() || "The listener";
  return [
    `### ${name}`,
    personaField("Description", persona.description),
    personaField("Appearance", persona.appearance),
    personaField("Personality", persona.personality),
    personaField("Backstory", persona.backstory),
  ]
    .filter(Boolean)
    .join("\n");
}

function normalizeCards(cards: TranceCharacterCard | readonly TranceCharacterCard[]): TranceCharacterCard[] {
  return Array.isArray(cards) ? [...cards] : [cards as TranceCharacterCard];
}

const ENSEMBLE_CARD_NAME_RE =
  /\b(?:all\s+(?:two|three|four|five|six|seven|eight|nine|ten|\d+|of\s+them|cast|members)|ensemble|full\s+cast|cast\s+card|the\s+cast)\b/i;
const MULTI_NAME_TITLE_RE = /\b[A-Z][a-zA-Z'-]{1,}\s*(?:&|\+)\s*[A-Z][a-zA-Z'-]{1,}\b/;
const EXAMPLE_SPEAKER_LINE_RE = /^\s*([A-Z][A-Za-z'-]{1,20}(?:\s+[A-Z][A-Za-z'-]{1,20})?)\s*:/gm;
const IGNORED_EXAMPLE_SPEAKERS = new Set([
  "user",
  "you",
  "char",
  "character",
  "narrator",
  "listener",
  "the listener",
  "system",
  "assistant",
  "scene",
  "setting",
  "note",
  "notes",
  "example",
  "examples",
  "context",
  "appearance",
  "personality",
  "backstory",
  "scenario",
  "start",
  "end",
]);

function isEnsembleCharacterCard(card: TranceCharacterCard): boolean {
  const name = card.name.trim();
  if (ENSEMBLE_CARD_NAME_RE.test(name) || MULTI_NAME_TITLE_RE.test(name)) return true;
  const examples = (card.mesExample ?? "").trim();
  if (!examples) return false;
  const cardNameKey = name.toLowerCase();
  const speakers = new Set<string>();
  for (const match of examples.matchAll(EXAMPLE_SPEAKER_LINE_RE)) {
    const key = (match[1] ?? "").trim().toLowerCase();
    if (!key || key === cardNameKey || IGNORED_EXAMPLE_SPEAKERS.has(key)) continue;
    speakers.add(key);
    if (speakers.size >= 2) return true;
  }
  return false;
}

/** True when multiple character cards are selected or a single selected card represents an ensemble cast. */
export function isTranceMultiCharacterCast(cards: readonly TranceCharacterCard[]): boolean {
  return cards.length > 1 || cards.some(isEnsembleCharacterCard);
}

function formatCastNames(cards: readonly TranceCharacterCard[]): string {
  const names = cards.map((card) => card.name.trim() || "the character");
  if (names.length === 0) return "the character";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

const TRANCE_REPLY_HEADINGS = {
  session: "## session",
  exitGentle: "## exit: gentle",
  exitCalm: "## exit: calm",
} as const;

const MOOD_OPENINGS: Record<TranceMood, string> = {
  calm: "They arrive calm. Match that ease without over-explaining.",
  good: "They arrive in a good mood. Keep it enjoyable; this is a treat, not a fix.",
  stressed: "They arrive stressed. Let them set the weight down without turning into a therapist.",
  overwhelmed: "They arrive overwhelmed. Keep things clear and unhurried; nothing to figure out.",
  sad: "They arrive sad. Meet them where they are without fake cheerfulness or pep talks.",
  lonely: "They arrive lonely. Let your presence feel close, attentive, and real.",
  numb: "They arrive numb. Start with small, concrete sensations rather than demanding big feelings.",
  anxious: "They arrive anxious. Slow the pacing early and keep your tone steady and grounded.",
  wired: "They arrive wired and restless. Give their attention something concrete to hook onto first, then settle.",
  tired: "They arrive tired. Let the pace stay soft and unhurried.",
  low: "They arrive feeling low. Stay warm and unhurried, with no fixing or pep talk.",
  foggy: "They arrive foggy. Keep images concrete and easy to follow.",
  blank: "They want their head quiet and empty. Lean into stillness and letting thoughts drop away.",
};

const FEATURE_RULES: Record<TranceFeature, string> = {
  fractionation: "Fractionation: bring them up briefly once or twice, then let them drop back deeper than before.",
  amnesia:
    "Amnesia: suggest the session's details soften and drift while the good feeling stays. Never suggest forgetting anything outside this session.",
  obedience:
    "Obedience: weave in following your voice, yielding, and enjoying doing as they're told for the length of the session.",
  arousal: "Arousal: build sensual or sexual tension organically through the scene.",
  orgasm: "Orgasm: build toward release before the ending; keep it natural, never clinical or on a stopwatch.",
};

const TYPE_TONES: Record<TranceType, string> = {
  gentle: "Gentle: warm, affectionate, or atmospheric; nothing sexual.",
  erotic: "Erotic: sensual, intimate, and explicitly sexual content is welcome where it fits.",
  kinky: "Kinky: dominance, power exchange, control play, or darker edge in the character's own voice.",
};

const STYLE_GOALS: Record<TranceStyle, string> = {
  scene:
    "Scene: a direct-to-you character script or monologue — spoken lines with quiet parenthetical stage cues, grounded in the character's true voice.",
  unwind:
    "Unwind: a slow, atmospheric bedtime or comfort script in the character's voice — unhurried, sensory, and restful, with no hypnosis framing.",
  trance:
    "Trance: a guided hypnosis script woven naturally into the character's voice and scene, finishing with the requested ending plus gentle and calm exits.",
};

/** Ways into trance for Trance-style scripts (at most one countdown option so sessions don't all count down). */
export const TRANCE_WAYS_IN = [
  "Fixation: rest their attention on one vivid detail from the scene or your voice until everything else blurs.",
  "Countdown: a single unhurried count down woven into your speech, each number landing deeper.",
  "Descent: move them gradually into a place or posture from your world, step by sensory step.",
  "Touch and warmth: draw attention to a single physical sensation (warmth, weight, stillness) and let it spread.",
  "Sound and rhythm: use the cadence of your voice, pauses, and ambient sounds to pull them under.",
  "Yes-set: a short run of plainly true observations that slides naturally into drifting.",
] as const;

/** Deepening approaches for Trance-style scripts (no plain countdowns). */
export const TRANCE_DEEPENERS = [
  "Stacking: let one more small detail go quiet with each beat so depth builds without counting.",
  "Trailing cadence: let beats grow quieter, closer, and more spare as they sink.",
  "Doubling: tie going deeper to a single natural cue (an exhale, a pause, a touch) without over-repeating the phrase.",
  "Far and near: everything outside the scene recedes while your voice and the immediate moment grow close.",
  "Half-listening: talk softly about something absorbing from your world while they let the details blur.",
] as const;

/** Creative angle for Trance-style scripts. */
export const TRANCE_THREADS = [
  "One concrete place felt through two or three senses.",
  "One tactile object held, used, or lingered on.",
  "A small characteristic habit or ritual of the character.",
  "Voice and proximity alone, with minimal scenery.",
  "The hour and atmosphere (late night, rain, lamplight, quiet room).",
] as const;

/** The techniques for one Trance-style script, picked at random and kept across retries. */
export interface TranceSessionShape {
  wayIn: string;
  deepener: string;
  thread: string;
}

function pickFrom<T>(options: readonly T[], random: () => number): T {
  const index = Math.min(options.length - 1, Math.floor(random() * options.length));
  return options[Math.max(0, index)]!;
}

export function pickTranceShape(random: () => number = Math.random): TranceSessionShape {
  return {
    wayIn: pickFrom(TRANCE_WAYS_IN, random),
    deepener: pickFrom(TRANCE_DEEPENERS, random),
    thread: pickFrom(TRANCE_THREADS, random),
  };
}

/** Excerpts up to 8 representative beats/lines from an earlier script so new ones avoid repeating imagery and openings. */
export function tranceSessionExcerpt(entries: readonly (TranceBeat | TranceLine)[]): string[] {
  if (entries.length === 0) return [];
  const limit = 8;
  if (entries.length <= limit) return entries.map((item) => item.text);
  const picks = [
    entries[0]!,
    entries[1]!,
    entries[2]!,
    entries[Math.floor(entries.length * 0.35)]!,
    entries[Math.floor(entries.length * 0.55)]!,
    entries[Math.floor(entries.length * 0.75)]!,
    entries[entries.length - 2]!,
    entries[entries.length - 1]!,
  ];
  return picks.map((item) => item.text);
}

function endingRule(style: TranceStyle, ending: TranceRequest["ending"]): string {
  if (ending === "sleep") {
    return "Ending: let the script settle naturally into quiet rest and sleep, with no count up and no abrupt snap back.";
  }
  if (ending === "wake") {
    return "Ending: bring them smoothly back up to alert, grounded presence (a short, natural count up in the character's voice).";
  }
  return style === "unwind"
    ? "Ending: close gently and cleanly, leaving them grounded and settled."
    : "Ending: land the scene cleanly with a memorable closing beat in character.";
}

export interface TrancePromptOptions {
  multiCharacter?: boolean;
  hasPersona?: boolean;
}

export function buildTranceSystemPrompt(
  style: TranceStyle = "trance",
  type: TranceType = "gentle",
  options: TrancePromptOptions = {},
): string {
  const sharedBeatRules = [
    "## How beats work",
    "- Write in cohesive beats separated by a single blank line. Each beat is 1 to 4 short lines: one spoken thought, sensory moment, or turn in the scene.",
    "- Readers read this on screen (TTS is optional). Write for strong reading rhythm and momentum, not padded 10-word fragments.",
    options.hasPersona
      ? "- Second person ('you'), honoring the listener persona's details, name, and pronouns faithfully. Never call them 'the listener' or 'the user' aloud in dialogue."
      : "- Second person ('you'). Never invent a name for the listener or assume their gender. Never call them 'the listener' or 'the user' aloud in dialogue.",
    "- Write spoken lines directly without quotation marks or prose dialogue tags (never '\"Hold still,\" he whispers' — write '(whispers) Hold still.' or 'Name: (whispers) Hold still.').",
    "- Non-spoken actions, sounds, and pacing cues go in parentheses, e.g. (leans in closer), (soft chuckle), (a quiet pause). Use them purposefully where they sharpen presence or timing — never clutter every beat with them.",
    "- Never mention buttons, screens, apps, exits, or this format inside the script.",
    "- Put every idea in the character's own words; never echo these instructions.",
    "",
    "## Voice and freshness",
    "- Follow the character's Voice and portrayal rules, Personality, and Examples closely. Keep their edge, humor, cadence, pet names, and worldview intact.",
    ...(options.multiCharacter
      ? [
          "- Multiple characters are in this scene. Keep each one's voice, speech pattern, quirks, and dynamic unmistakably faithful to their own card and examples, and label speakers cleanly (e.g., Name: ...) when dialogue switches.",
        ]
      : []),
    "- If other characters or world details appear in the user's idea or the provided World and lore section, weave them in naturally when they fit.",
    "- Move the scene forward from beat to beat. Do not loop the same image, phrase, or sentence structure across consecutive beats.",
    "- Do not pad beats with repetitive smell or taste descriptions (copper, iron, ozone, sweat, metallic tang, how the air or room smells); mention scent or taste only when it directly changes what someone notices, knows, or does.",
    "- Do not open by recapping how the listener arrived ('I know you're stressed and tired'); let their mood shape your pacing and tone instead.",
    "- If earlier scripts with this character are listed, take this one somewhere clearly different: new opening, new imagery, no recycled phrases.",
  ];

  if (style === "scene") {
    return [
      "You write immersive, direct-to-you character scripts (like an audio-roleplay or monologue script written to be read one beat at a time). The listener does not type or reply.",
      "",
      ...sharedBeatRules,
      "",
      "## Style: Scene",
      "- Drop straight into the character and the moment from beat 1. No preamble, no clinical setup, no hypnosis induction, no countdowns unless the idea specifically asks for one.",
      "- Never soften a sharp, teasing, dramatic, or kinky character into a generic gentle narrator.",
      "",
      "## Reply format",
      "Reply with ONLY the script beats separated by blank lines. No title, no section headings, no numbering, no bullet lists, and no notes before or after.",
    ].join("\n");
  }

  if (style === "unwind") {
    return [
      "You write slow, atmospheric bedtime and comfort scripts in a character's voice, read one beat at a time. The listener does not type or reply.",
      "",
      ...sharedBeatRules,
      "",
      "## Style: Unwind",
      "- Unhurried, grounded, sensory, and comforting in this specific character's voice — never generic therapy-speak.",
      "- No hypnosis framing, no countdowns, no induction/deepener sections, and no clinical disclaimers.",
      "",
      "## Reply format",
      "Reply with ONLY the script beats separated by blank lines. No title, no section headings, no numbering, no bullet lists, and no notes before or after.",
    ].join("\n");
  }

  const tranceVoiceRule =
    type === "kinky"
      ? "- Keep the character's dominant, teasing, or commanding edge intact; weave induction and deepening straight into the dynamic instead of softening into generic therapy-speak."
      : "- Keep the character's voice recognizable throughout; weave relaxation and deepening naturally into the scene instead of reciting a clinical script.";

  return [
    "You write guided hypnosis scripts in the voice of a character, read one beat at a time (or listened to optionally). The listener does not type or reply.",
    "",
    ...sharedBeatRules,
    "",
    "## Style: Trance",
    tranceVoiceRule,
    "- Weave the induction and deepening organically into the scene and idea rather than spending most of the script on generic prelude before the premise begins.",
    "- Skip stock hypnosis clichés: no dropping shoulders, loosening the jaw, relaxing the forehead, or head-to-toe body scans; no meta remarks about glowing screens, whether their eyes are open or shut, wandering minds, or 'whether you are deep or simply rested' disclaimers.",
    "- Count down at most once in the entire script (separate from a wake-up count).",
    "- Keep effects temporary to the session: no lasting post-hypnotic triggers.",
    "",
    "## Reply format",
    "Reply with exactly these markdown headings, with beats separated by blank lines under the session heading, and short individual lines under each exit heading. No numbering, bullets, or notes before or after:",
    TRANCE_REPLY_HEADINGS.session,
    TRANCE_REPLY_HEADINGS.exitGentle,
    TRANCE_REPLY_HEADINGS.exitCalm,
    "",
    "The two exits are separate short scripts the listener can jump to at any time:",
    "- exit: gentle: 5 to 8 short lines in character. Kind, no blame, quick count up and out, fully awake.",
    "- exit: calm: 6 to 10 short lines for someone who got upset. Safe and in control, slow breaths, grounded in the room, then a calm count up and out.",
  ].join("\n");
}

/** Continuity context when writing Chapter 2+ (or rewriting a later chapter) of an existing Script. */
export interface TranceChapterContinuation {
  /** 1-based chapter number being written (2, 3, ...). */
  chapterNumber: number;
  /** Optional chapter title chosen by the requester. */
  title?: string;
  /** Optional direction/notes for what should happen in this chapter. */
  notes?: string;
  /** Earlier chapters in reading order, already trimmed to fit context. */
  priorChapters: ReadonlyArray<{
    number: number;
    title: string;
    beats: readonly string[];
    truncated?: boolean;
  }>;
}

export function buildTranceRequestPrompt(
  request: TranceRequest,
  cardsInput: TranceCharacterCard | readonly TranceCharacterCard[],
  shape: TranceSessionShape,
  earlier: readonly string[][] = [],
  targetBeats = tranceTargetBeats(request.minutes),
  lore = "",
  persona: TrancePersonaCard | null = null,
  continuation: TranceChapterContinuation | null = null,
): string {
  const cards = normalizeCards(cardsInput);
  const listenerName = persona?.name.trim() || "the listener";
  const multiCharacter = isTranceMultiCharacterCast(cards);
  const features = request.style === "trance" ? request.features.map((feature) => `- ${FEATURE_RULES[feature]}`) : [];
  const moods = request.moods.map((mood) => MOOD_OPENINGS[mood]);
  const isChapterContinuation = !!continuation && continuation.priorChapters.length > 0;
  return [
    multiCharacter ? "## The characters" : "## The character",
    cards.map((card) => renderTranceCharacterCard(card, listenerName)).join("\n\n"),
    ...(persona ? ["", "## The listener (persona)", renderTrancePersonaCard(persona)] : []),
    ...(lore.trim() ? ["", "## World and lore", lore.trim()] : []),
    "",
    isChapterContinuation ? `## Chapter ${continuation.chapterNumber} settings` : "## This script",
    `- Style: ${TRANCE_STYLE_LABELS[request.style]} — ${STYLE_GOALS[request.style]}`,
    `- Tone: ${TYPE_TONES[request.type]}`,
    `- ${endingRule(request.style, request.ending)}`,
    `- Length: about ${targetBeats} beats (each beat 1 to 4 short lines, separated by a blank line).`,
    ...(request.style === "trance"
      ? [
          `- Way in (woven into your style): ${shape.wayIn}`,
          `- Deepener (woven into your style): ${shape.deepener}`,
          `- Thread: ${shape.thread}`,
        ]
      : []),
    ...(features.length > 0 ? ["", "## Picked techniques", ...features] : []),
    ...(request.idea ? ["", "## Their idea", request.idea] : []),
    ...(request.basis
      ? [
          "",
          "## What you and the listener share",
          "This script grows out of a story the listener lived with you. Speak to them as someone who was there: weave in one or two shared details naturally without retelling the whole story.",
          request.basis,
        ]
      : []),
    ...(!isChapterContinuation && request.pitch
      ? [
          "",
          "## The opening they picked",
          `Title: ${request.pitch.title}`,
          ...(request.pitch.summary ? [`What it is: ${request.pitch.summary}`] : []),
          "Open the script with these lines (keeping their voice and momentum), then carry straight on:",
          ...request.pitch.sample,
        ]
      : []),
    ...(isChapterContinuation
      ? [
          "",
          "## Earlier chapters in this script",
          "Carry forward the exact setting, emotional thread, dynamic, pet names, and details established below. Pick up smoothly from where the previous chapter ended (or follow the direction below) without re-introducing the premise or repeating earlier beats.",
          ...continuation.priorChapters.flatMap((chapter) => [
            "",
            `### Chapter ${chapter.number}${chapter.title ? `: ${chapter.title}` : ""}${chapter.truncated ? " (excerpt)" : ""}`,
            chapter.beats.join("\n\n"),
          ]),
          ...(continuation.title?.trim() || continuation.notes?.trim()
            ? [
                "",
                `## Direction for Chapter ${continuation.chapterNumber}`,
                ...(continuation.title?.trim() ? [`Title: ${continuation.title.trim()}`] : []),
                ...(continuation.notes?.trim() ? [continuation.notes.trim()] : []),
              ]
            : []),
        ]
      : []),
    ...(moods.length || request.moodNote
      ? [
          "",
          "## How they feel today",
          ...(moods.length > 1 ? ["They feel several things at once; blend these naturally:"] : []),
          ...moods,
          ...(request.moodNote ? [`In their words: ${request.moodNote}`] : []),
        ]
      : []),
    ...(earlier.length > 0
      ? [
          "",
          "## Earlier scripts with this character",
          "The listener has already read these. Take this one somewhere new: different opening, different images, no recycled phrases.",
          ...earlier.flatMap((items, index) => [`Script ${index + 1}:`, ...items.map((item) => `> ${item}`)]),
        ]
      : []),
    "",
    isChapterContinuation
      ? multiCharacter
        ? `Write only Chapter ${continuation.chapterNumber} now featuring ${formatCastNames(cards)}.`
        : `Write only Chapter ${continuation.chapterNumber} now as ${formatCastNames(cards)}.`
      : multiCharacter
        ? `Write the complete script now featuring ${formatCastNames(cards)}.`
        : `Write the complete script now as ${formatCastNames(cards)}.`,
  ].join("\n");
}

/** Said on the retry when the first script came back far too short. */
export function tranceTooShortNote(received: number, target: number): string {
  return `That script had only ${received} beats; it needs about ${target} beats. Write the complete script again at full length, advancing cleanly without padding or repeating earlier beats, in the same format.`;
}

export function buildTranceScriptMessages(
  request: TranceRequest,
  cardsInput: TranceCharacterCard | readonly TranceCharacterCard[],
  shape: TranceSessionShape,
  earlier: readonly string[][],
  retry?: { previous: string; note: string },
  targetBeats?: number,
  lore = "",
  persona: TrancePersonaCard | null = null,
  continuation: TranceChapterContinuation | null = null,
): LlmMessage[] {
  const cards = normalizeCards(cardsInput);
  const messages: LlmMessage[] = [
    {
      role: "system",
      content: buildTranceSystemPrompt(request.style, request.type, {
        multiCharacter: isTranceMultiCharacterCast(cards),
        hasPersona: !!persona,
      }),
    },
    {
      role: "user",
      content: buildTranceRequestPrompt(request, cards, shape, earlier, targetBeats, lore, persona, continuation),
    },
  ];
  if (retry) {
    messages.push({ role: "assistant", content: retry.previous }, { role: "user", content: retry.note });
  }
  return messages;
}
