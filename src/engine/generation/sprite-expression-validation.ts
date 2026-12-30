import { readString } from "./runtime-records";

export type SpriteDisplayMode = "expressions" | "full-body";

export interface AvailableSpriteCharacter {
  characterId: string;
  characterName: string;
  expressions: string[];
  expressionChoices?: string[];
}

export interface SpriteExpressionEntry {
  characterId?: unknown;
  characterName?: unknown;
  expression?: unknown;
  transition?: unknown;
}

export interface SpriteExpressionCompletionOptions {
  defaultSourceText?: string;
  sourceTextByCharacterId?: ReadonlyMap<string, string>;
  personaCharacterIds?: ReadonlySet<string>;
}

export interface ExpressionValidationResult {
  expressions: SpriteExpressionEntry[];
  warnings: Array<{ message: string }>;
}

const DEFAULT_SPRITE_DISPLAY_MODES: SpriteDisplayMode[] = ["expressions", "full-body"];
const LEADING_ARTICLE_RE = /^(?:il|la|le|the)\s+/i;
const FIRST_PERSON_PRONOUN_RE = /\b(?:i|i'm|i've|i'd|i'll|my|me|myself)\b/i;
const CLAUSE_SPLIT_RE = /[.!?\n;:,]+|\b(?:while|whereas|though|although|but)\b/i;
const NEUTRAL_FALLBACK_NAMES = ["neutral", "default", "normal", "calm", "idle"] as const;

interface EmotionBucket {
  pattern: RegExp;
  candidates: readonly string[];
}

const EMOTION_BUCKETS: readonly EmotionBucket[] = [
  {
    pattern:
      /\b(?:blush(?:es|ed|ing)?|flushed|shy(?:ly)?|embarrass(?:ed|ing|ment)?|bashful(?:ly)?|sheepish(?:ly)?|flustered|looks?\s+away)\b/i,
    candidates: ["blush", "blushing", "shy", "embarrassed", "flustered", "bashful", "flushed", "sheepish"],
  },
  {
    pattern:
      /\b(?:angr(?:y|ily)|anger|furious(?:ly)?|rage|scowl(?:s|ed|ing)?|glar(?:e|es|ed|ing)|snarl(?:s|ed|ing)?|frown(?:s|ed|ing)?|irritat(?:ed|ing)|annoy(?:ed|ing)|growl(?:s|ed|ing)?|snap(?:s|ped|ping)?|mad)\b/i,
    candidates: ["angry", "anger", "mad", "furious", "annoyed", "irritated", "glare", "scowl", "rage", "frustrated"],
  },
  {
    pattern:
      /\b(?:sad(?:ly|ness)?|cry(?:ing)?|cries|cried|weep(?:s|ing)?|wept|sob(?:s|bed|bing)?|tear(?:s|ful|y)?|grief|mourn(?:s|ed|ing)?|heartbroken|depressed|sigh(?:s|ed|ing)?|dejected|sorrow(?:ful)?|upset|hurt|melancholy)\b/i,
    candidates: [
      "sad",
      "crying",
      "cry",
      "tears",
      "sorrow",
      "upset",
      "hurt",
      "melancholy",
      "depressed",
      "gloomy",
      "downcast",
    ],
  },
  {
    pattern:
      /\b(?:smil(?:e|es|ed|ing)|grin(?:s|ned|ning)?|laugh(?:s|ed|ing)?|chuckle(?:s|d|ing)?|giggl(?:e|es|ed|ing)|beam(?:s|ed|ing)?|happy|happily|joy(?:ful|ous)?|delight(?:ed|ful)?|cheerful(?:ly)?|excited(?:ly)?|pleased|smirk(?:s|ed|ing)?|amused)\b/i,
    candidates: [
      "happy",
      "joy",
      "smile",
      "smiling",
      "grin",
      "cheerful",
      "excited",
      "delighted",
      "pleased",
      "laugh",
      "laughing",
      "amused",
      "smirk",
    ],
  },
  {
    pattern:
      /\b(?:surpris(?:e|ed|ing)|shock(?:ed|ing)?|gasp(?:s|ed|ing)?|startl(?:e|ed|ing)|astonish(?:ed|ing)?|stunned|wide[- ]eyed|amazed|speechless)\b/i,
    candidates: ["surprised", "surprise", "shocked", "shock", "startled", "amazed", "astonished", "stunned", "gasp"],
  },
  {
    pattern:
      /\b(?:scar(?:ed|y)|fear(?:ful|s)?|afraid|terrif(?:ied|ying)|panic(?:s|ked|king)?|frighten(?:ed|ing)?|trembl(?:e|es|ed|ing)|shiver(?:s|ed|ing)?|dread|anxious(?:ly)?|worried|worry|nervous(?:ly)?|alarmed|flinch(?:es|ed|ing)?)\b/i,
    candidates: [
      "scared",
      "fear",
      "afraid",
      "terrified",
      "frightened",
      "panic",
      "panicked",
      "anxious",
      "worried",
      "nervous",
      "alarmed",
    ],
  },
  {
    pattern:
      /\b(?:disgust(?:ed|ing)?|revulsion|grimac(?:e|es|ed|ing)|recoil(?:s|ed|ing)?|cring(?:e|es|ed|ing)|grossed\s+out|sickened|repulsed|sneer(?:s|ed|ing)?)\b/i,
    candidates: ["disgusted", "disgust", "grimace", "repulsed", "cringe", "grossed_out", "sneer"],
  },
  {
    pattern:
      /\b(?:think(?:s|ing)?|thoughtful(?:ly)?|ponder(?:s|ed|ing)?|mus(?:e|es|ed|ing)|consider(?:s|ed|ing)?|curious(?:ly)?|confus(?:ed|ing)|puzzled|squint(?:s|ed|ing)?|wondering|wonder(?:s|ed)?)\b/i,
    candidates: ["thinking", "thoughtful", "confused", "curious", "puzzled", "pondering", "wondering", "serious"],
  },
];

export function normalizeSpriteDisplayModes(value: unknown): SpriteDisplayMode[] {
  const rawModes = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const modes: SpriteDisplayMode[] = [];

  for (const mode of rawModes) {
    const normalized = mode === "fullBody" || mode === "full_body" ? "full-body" : mode;
    if (normalized === "expressions" && !modes.includes("expressions")) {
      modes.push("expressions");
    } else if (normalized === "full-body" && !modes.includes("full-body")) {
      modes.push("full-body");
    }
  }

  return modes.length > 0 ? modes : [...DEFAULT_SPRITE_DISPLAY_MODES];
}

function expressionPrefix(expression: string): string | null {
  const underscoreIndex = expression.indexOf("_");
  if (underscoreIndex <= 0 || underscoreIndex === expression.length - 1) return null;
  return expression.slice(0, underscoreIndex);
}

export function buildAvailableSpriteCharacter(
  characterId: string,
  characterName: string,
  rawExpressions: readonly string[],
): AvailableSpriteCharacter | null {
  const seen = new Set<string>();
  const expressions: string[] = [];

  for (const raw of rawExpressions) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    expressions.push(trimmed);
  }

  if (expressions.length === 0) return null;

  const prefixCounts = new Map<string, number>();
  for (const expression of expressions) {
    const prefix = expressionPrefix(expression);
    if (!prefix) continue;
    const key = prefix.toLowerCase();
    prefixCounts.set(key, (prefixCounts.get(key) ?? 0) + 1);
  }

  const seenChoices = new Set<string>();
  const expressionChoices: string[] = [];
  for (const expression of expressions) {
    const prefix = expressionPrefix(expression);
    const choice = prefix && (prefixCounts.get(prefix.toLowerCase()) ?? 0) >= 2 ? prefix : expression;
    const choiceKey = choice.toLowerCase();
    if (seenChoices.has(choiceKey)) continue;
    seenChoices.add(choiceKey);
    expressionChoices.push(choice);
  }

  return {
    characterId,
    characterName,
    expressions,
    expressionChoices,
  };
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function characterAliases(value: string): string[] {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return [];
  const aliases = new Set<string>();
  const stripped = trimmed.replace(LEADING_ARTICLE_RE, "").trim();
  const normFull = normalizeToken(trimmed);
  const normStripped = normalizeToken(stripped);
  if (normFull) aliases.add(normFull);
  if (normStripped) aliases.add(normStripped);
  return [...aliases];
}

function resolveAvailableCharacter(
  entry: SpriteExpressionEntry,
  availableSprites: readonly AvailableSpriteCharacter[],
): AvailableSpriteCharacter | null {
  const rawId = readString(entry.characterId).trim();
  const rawName = readString(entry.characterName).trim();

  if (rawId) {
    const exactId = availableSprites.find((character) => character.characterId === rawId);
    if (exactId) return exactId;

    const lowerId = rawId.toLowerCase();
    const ciId = availableSprites.find((character) => character.characterId.toLowerCase() === lowerId);
    if (ciId) return ciId;
  }

  const queryAliases = new Set<string>([...characterAliases(rawName), ...characterAliases(rawId)]);
  if (queryAliases.size === 0) return null;

  for (const character of availableSprites) {
    const targetAliases = [...characterAliases(character.characterName), ...characterAliases(character.characterId)];
    if (targetAliases.some((alias) => queryAliases.has(alias))) {
      return character;
    }
  }

  for (const query of queryAliases) {
    if (query.length < 3) continue;
    for (const character of availableSprites) {
      const targetAliases = [...characterAliases(character.characterName), ...characterAliases(character.characterId)];
      if (targetAliases.some((alias) => alias.length >= 3 && (alias.includes(query) || query.includes(alias)))) {
        return character;
      }
    }
  }

  return null;
}

function resolveCharacterExpression(requested: string, expressions: readonly string[]): string | null {
  const trimmed = requested.trim();
  if (!trimmed || expressions.length === 0) return null;
  const lower = trimmed.toLowerCase();

  const prefixVariants = expressions.filter((expression) => expression.toLowerCase().startsWith(`${lower}_`));
  if (prefixVariants.length >= 2) {
    const index = Math.floor(Math.random() * prefixVariants.length);
    return prefixVariants[index] ?? prefixVariants[0]!;
  }

  const exact = expressions.find((expression) => expression.toLowerCase() === lower);
  if (exact) return exact;

  const normalizedQuery = normalizeToken(trimmed);
  if (normalizedQuery) {
    const normalizedMatch = expressions.find((expression) => normalizeToken(expression) === normalizedQuery);
    if (normalizedMatch) return normalizedMatch;

    if (normalizedQuery.length >= 3) {
      const containmentMatch = expressions.find((expression) => {
        const normalizedTarget = normalizeToken(expression);
        return (
          normalizedTarget.length >= 3 &&
          (normalizedTarget.includes(normalizedQuery) || normalizedQuery.includes(normalizedTarget))
        );
      });
      if (containmentMatch) return containmentMatch;
    }
  }

  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nameMentionPatterns(characterName: string): RegExp[] {
  const trimmed = characterName.trim();
  if (!trimmed) return [];
  const names = new Set<string>([trimmed]);
  const withoutArticle = trimmed.replace(LEADING_ARTICLE_RE, "").trim();
  if (withoutArticle) names.add(withoutArticle);
  return [...names].map((name) => new RegExp(`\\b${escapeRegExp(name)}\\b`, "i"));
}

function scopedSourceTextForCharacter(
  character: AvailableSpriteCharacter,
  sourceText: string,
  isPersona: boolean,
): string {
  const trimmed = sourceText.trim();
  if (!trimmed) return "";

  const clauses = trimmed
    .split(CLAUSE_SPLIT_RE)
    .map((clause) => clause.trim())
    .filter(Boolean);
  const namePatterns = nameMentionPatterns(character.characterName);

  const matchingClauses = clauses.filter((clause) => {
    if (namePatterns.some((pattern) => pattern.test(clause))) return true;
    if (isPersona && FIRST_PERSON_PRONOUN_RE.test(clause)) return true;
    return false;
  });

  if (matchingClauses.length > 0) {
    return matchingClauses.join(" ");
  }

  if (isPersona) {
    return "";
  }

  return trimmed;
}

function matchInferredCandidateExpression(
  candidates: readonly string[],
  expressions: readonly string[],
): string | null {
  for (const candidate of candidates) {
    const candidateLower = candidate.toLowerCase();
    const candidateNormalized = normalizeToken(candidate);

    const exact = expressions.find((expression) => expression.toLowerCase() === candidateLower);
    if (exact) return exact;

    const normalized = expressions.find((expression) => normalizeToken(expression) === candidateNormalized);
    if (normalized) return normalized;

    const prefixVariant = expressions.find((expression) => expression.toLowerCase().startsWith(`${candidateLower}_`));
    if (prefixVariant) return prefixVariant;
  }
  return null;
}

function inferFallbackExpression(
  character: AvailableSpriteCharacter,
  options: SpriteExpressionCompletionOptions,
): string {
  const explicitSource = options.sourceTextByCharacterId?.get(character.characterId);
  const rawSource = explicitSource ?? options.defaultSourceText ?? "";
  const isPersona = options.personaCharacterIds?.has(character.characterId) ?? false;
  const scopedText = scopedSourceTextForCharacter(character, rawSource, isPersona);

  if (scopedText) {
    for (const bucket of EMOTION_BUCKETS) {
      if (!bucket.pattern.test(scopedText)) continue;
      const match = matchInferredCandidateExpression(bucket.candidates, character.expressions);
      if (match) return match;
    }
  }

  const neutralMatch = matchInferredCandidateExpression(NEUTRAL_FALLBACK_NAMES, character.expressions);
  if (neutralMatch) return neutralMatch;

  return character.expressions[0] ?? "neutral";
}

export function completeRequiredSpriteExpressionEntries(
  entries: readonly SpriteExpressionEntry[],
  availableSprites: readonly AvailableSpriteCharacter[],
  requiredCharacterIds: readonly unknown[] = [],
  options: SpriteExpressionCompletionOptions = {},
): ExpressionValidationResult {
  const validated: SpriteExpressionEntry[] = [];
  const warnings: Array<{ message: string }> = [];
  const presentCharacterIds = new Set<string>();

  for (const entry of entries) {
    const character = resolveAvailableCharacter(entry, availableSprites);
    if (!character) {
      const label = readString(entry.characterName).trim() || readString(entry.characterId).trim() || "unknown";
      warnings.push({ message: `Expression agent referenced unknown sprite character "${label}"` });
      continue;
    }

    const rawExpression = readString(entry.expression).trim();
    const resolvedExpression = resolveCharacterExpression(rawExpression, character.expressions);
    if (!resolvedExpression) {
      warnings.push({
        message: `Expression agent chose unavailable expression "${rawExpression}" for ${character.characterName}`,
      });
      continue;
    }

    const nextEntry: SpriteExpressionEntry = {
      ...entry,
      characterId: character.characterId,
      expression: resolvedExpression,
    };
    if (nextEntry.transition === undefined) {
      delete nextEntry.transition;
    }
    validated.push(nextEntry);
    presentCharacterIds.add(character.characterId);
  }

  const availableById = new Map(availableSprites.map((character) => [character.characterId, character]));
  const seenRequired = new Set<string>();

  for (const rawRequiredId of requiredCharacterIds) {
    const requiredId = readString(rawRequiredId).trim();
    if (!requiredId || seenRequired.has(requiredId)) continue;
    seenRequired.add(requiredId);

    if (presentCharacterIds.has(requiredId)) continue;
    const character = availableById.get(requiredId);
    if (!character || character.expressions.length === 0) continue;

    const fallbackExpression = inferFallbackExpression(character, options);
    validated.push({
      characterId: character.characterId,
      characterName: character.characterName,
      expression: fallbackExpression,
      transition: "crossfade",
    });
    presentCharacterIds.add(character.characterId);
    warnings.push({
      message: `Expression agent omitted ${character.characterName} - filled missing required expression "${fallbackExpression}"`,
    });
  }

  return {
    expressions: validated,
    warnings,
  };
}
