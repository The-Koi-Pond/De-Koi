// ──────────────────────────────────────────────
// Fanfic Mode Types
// ──────────────────────────────────────────────

/** AO3-style content ratings, mildest first. */
export const FANFIC_RATINGS = ["general", "teen", "mature", "explicit"] as const;
export type FanficRating = (typeof FANFIC_RATINGS)[number];

/** Archive-style warnings the requester can opt into. */
export const FANFIC_WARNINGS = ["graphic_violence", "major_character_death"] as const;
export type FanficWarning = (typeof FANFIC_WARNINGS)[number];

export const FANFIC_SETTINGS = ["canon", "canon_divergence", "alternate_universe"] as const;
export type FanficSetting = (typeof FANFIC_SETTINGS)[number];

export const FANFIC_POVS = ["first", "second", "third_limited", "third_omniscient"] as const;
export type FanficPov = (typeof FANFIC_POVS)[number];

export const FANFIC_TENSES = ["past", "present"] as const;
export type FanficTense = (typeof FANFIC_TENSES)[number];

/** What the requester asked for, in the shape of an AO3 prompt. */
export interface FanficRequest {
  fandom: string;
  /** Characters by name; linked library cards are the chat's characterIds. */
  characters: string[];
  /** "A/B" for romantic pairings, "A & B" for platonic ones. */
  relationships: string[];
  rating: FanficRating;
  warnings: FanficWarning[];
  /** Freeform tropes and tags. */
  tags: string[];
  setting: FanficSetting;
  settingNotes: string;
  pov: FanficPov;
  povCharacter: string;
  tense: FanficTense;
  /** 1 means a one-shot. */
  chapterCount: number;
  wordsPerChapter: number;
  prompt: string;
  /** Style notes or a short sample of the prose voice the requester wants. */
  styleNotes: string;
  /** When true the outline waits for the requester before chapter 1 is written. */
  reviewOutline: boolean;
  /** The requester confirmed every character in sexual content is an adult (required for mature/explicit). */
  adultsConfirmed: boolean;
  /** Look up the canon and real-world details online before planning. */
  research: boolean;
  /**
   * After each chapter is written, clean up AI-sounding prose and repeats, then check continuity and voices and apply
   * the fixes, saved as one new version. On unless the requester turns it off.
   */
  autoPolish: boolean;
}

export interface FanficOutlineChapter {
  number: number;
  title: string;
  summary: string;
}

/** The plan. The fic's title isn't part of it: that is the chat's name, the one the chat list shows. */
export interface FanficOutline {
  summary: string;
  chapters: FanficOutlineChapter[];
}

export interface FanficResearchSource {
  title: string;
  url: string;
}

/** What the fic should get right, gathered before planning. */
export interface FanficResearch {
  /** Notes the outline and chapters lean on; the requester can edit them. */
  notes: string;
  sources: FanficResearchSource[];
  /** False when no web page could be read, so the notes come from the model's own knowledge. */
  fromWeb: boolean;
}

/** A canon line, copied word for word from a page research read. */
export interface FanficVoiceQuote {
  text: string;
  source: string;
  url: string;
}

/** How one character talks, kept so the chapters (and the voice check) hold them to it. */
export interface FanficVoiceSheet {
  name: string;
  /** Rhythm, register, verbal habits, what they call people. */
  speech: string;
  /** Words, phrases, and registers they would never use. */
  neverSays: string[];
  /** What drives their choices in canon, so their lines come from the right place. */
  motives: string;
  quotes: FanficVoiceQuote[];
}

/** Stored on the chat as `metadata.fanfic`. */
export interface FanficState {
  version: 1;
  request: FanficRequest;
  outline: FanficOutline | null;
  /** True once the requester accepted the outline (or skipped review). */
  outlineApproved: boolean;
  /** Present once research ran for this fic. */
  research: FanficResearch | null;
  /** Voice sheets, one per named character, once built. The requester can edit them. */
  voices?: FanficVoiceSheet[];
  /** Phrases local models are kept from writing (see phrase-bans.ts); unset means the default list. */
  bannedPhrases?: string[];
}

// ── Chapter versions ────────────────────────────

/** A model that wrote part of a chapter version, named as its connection was at write time. */
export interface FanficModelRecord {
  connectionId: string;
  name: string;
  model: string;
}

export const FANFIC_VERSION_ORIGIN_KINDS = ["chapter", "extra", "regenerate", "revise"] as const;
export type FanficVersionOriginKind = (typeof FANFIC_VERSION_ORIGIN_KINDS)[number];

export const FANFIC_UNFINISHED_REASONS = ["provider_reset", "content_filter", "failure", "length", "stopped"] as const;
export type FanficUnfinishedReason = (typeof FANFIC_UNFINISHED_REASONS)[number];

/** Why a version stopped before the model finished it; `code` is the error code, kept for diagnosis. */
export interface FanficUnfinished {
  reason: FanficUnfinishedReason;
  message: string | null;
  code: string | null;
}

/** Stored per chapter version (swipe) as `extra.fanficVersion`; a version without it reads as finished, unlabeled. */
export interface FanficVersion {
  /** Every model that wrote part of the text, in writing order. */
  models: FanficModelRecord[];
  /** The write that made this version, and the version it rewrote; null when the stored origin can't be read. */
  origin: { kind: FanficVersionOriginKind; notes: string; baseVersion?: number } | null;
  unfinished: FanficUnfinished | null;
}

export type FanficPolishStepId = "prose" | "continuity" | "voice";

/** One automatic polish step on a chapter: what it fixed, what it found and couldn't fix, or why it failed. */
export interface FanficPolishStep {
  step: FanficPolishStepId;
  status: "clean" | "fixed" | "failed";
  /** Fixes applied (for prose, 1 when the clean-up rewrite was kept). */
  fixed: number;
  /** Problems found that had no fix that could be placed. */
  left: number;
  /** Why the step failed; null otherwise. */
  error: string | null;
}

/**
 * Stored per chapter version as `extra.fanficPolish` once the automatic polish ran on it. `textKey` is the polished
 * text's fingerprint, so the note stops showing once the text is edited.
 */
export interface FanficPolishReport {
  textKey: string;
  steps: FanficPolishStep[];
}

/**
 * Stored on an extra chapter's message as `extra.fanficExtra` (not per version). It names its main chapter by number,
 * so numbers and order are derived, never stored.
 */
export interface FanficExtraLink {
  parentChapter: number;
  canon: boolean;
}

// ── Quality check ───────────────────────────────

export type FanficQualityGroupId = "creativity" | "coherence" | "character" | "prose";

export type FanficQualityCriterionId =
  | "compelling_plot"
  | "world_building"
  | "earned_tone"
  | "uncreative"
  | "coherent"
  | "pacing"
  | "faithful"
  | "unearned_transformations"
  | "believable_actions"
  | "nuanced_characters"
  | "emotionally_engaging"
  | "weak_dialogue"
  | "tell_dont_show"
  | "purple_prose"
  | "forced_poetry"
  | "amateurish";

/** ConStory-Bench's five contradiction categories. */
export const FANFIC_CONTINUITY_CATEGORIES = ["timeline", "character", "world", "detail", "narrative"] as const;
export type FanficContinuityCategory = (typeof FANFIC_CONTINUITY_CATEGORIES)[number];

/** Two passages that can't both be true, each quoted from the fic. */
export interface FanficContinuityIssue {
  category: FanficContinuityCategory;
  subtype: string;
  earlierChapter: number;
  earlierQuote: string;
  laterChapter: number;
  laterQuote: string;
  explanation: string;
  /**
   * The chapters' messages, so their labels follow renumbering. Issues saved before extra chapters have none and show
   * their stored numbers, which were main-chapter numbers.
   */
  earlierMessageId?: string;
  laterMessageId?: string;
}

export interface FanficQualityMechanics {
  words: number;
  aiTellHits: number;
  aiTellsPer1k: number;
  topTells: Array<{ label: string; count: number }>;
  /** Uses of the pet names, details, and phrases the whole fic overuses. */
  repeatUses: number;
  repeatUsesPer1k: number;
  repeats: Array<{ kind: "pet_name" | "detail" | "phrase"; term: string; count: number }>;
}

export interface FanficQualityRun {
  id: string;
  createdAt: string;
  label: string;
  /** Runs with different judge versions or models aren't directly comparable. */
  judgeVersion: number;
  judge: { connectionId: string; connectionName: string; model: string };
  chapterCount: number;
  /** Fingerprint of the chapter text that was scored. */
  textKey: string;
  mechanics: FanficQualityMechanics;
  rubric: {
    /** Raw 0-20 judge scores; fault criteria are higher-is-worse. */
    criteria: Record<FanficQualityCriterionId, number>;
    /** 0-10, faults inverted. */
    groups: Record<FanficQualityGroupId, number>;
    overall: number;
    analysis: string;
    /** Judge reads averaged into these scores. */
    passes: number;
    /** Gap between the reads' overall scores: changes smaller than this are noise. */
    spread: number;
  };
  continuity: {
    /** Confirmed contradictions. */
    issues: FanficContinuityIssue[];
    /** What the first pass listed. */
    candidates: number;
    /** Listed with quotes that aren't in the fic. */
    ungrounded: number;
    /** Quoted correctly but the second read found no contradiction. */
    rejected: number;
    /** The same contradiction as another note, reported again. */
    merged: number;
    /** Confirmed contradictions per 10,000 words. */
    per10k: number;
  };
}

/** Stored on the chat as `metadata.fanficQuality`, apart from `metadata.fanfic` so fic edits never drop it. */
export interface FanficQualityStore {
  runs: FanficQualityRun[];
}

// ── Story ledger ────────────────────────────────

/** One fact in the ledger: who or what it is about, and what is true. */
export interface FanficLedgerFact {
  subject: string;
  detail: string;
}

/** What a writer must keep straight, as of the end of one chapter. */
export interface FanficLedgerEntry {
  chapter: number;
  /** The chapter message and the exact text this entry was built from; a rewrite makes it stale. */
  messageId: string;
  textKey: string;
  /** What happens in this chapter. */
  summary: string;
  /** When the chapter ends, relative to the story's start and the chapter before. */
  timeline: string;
  /** Secrets, names, plans: who knows what, and who doesn't know yet. */
  knowledge: FanficLedgerFact[];
  /** Injuries, clothing, objects (who has what, where), and where people are. */
  conditions: FanficLedgerFact[];
  /** Pairs and where they stand. */
  relationships: FanficLedgerFact[];
  /** Promises, questions, and plans the story hasn't resolved. */
  openThreads: string[];
}

/** Stored on the chat as `metadata.fanficLedger`, one entry per chapter in order. */
export interface FanficLedger {
  version: 1;
  entries: FanficLedgerEntry[];
}

/** A comment thread under one chapter, stored on the thread's own chat as `metadata.fanficComment`. */
export interface FanficCommentThread {
  version: 1;
  ficChatId: string;
  /** The chapter the thread is under: its message, so it follows the chapter through renumbering and rewrites. */
  chapterMessageId: string;
  /** The chapter's label when the thread started ("3", "3.5"), for when the chapter is gone. */
  chapterLabel: string;
  /** The text the first comment was on; a later rewrite of the chapter shows up as a different key. */
  textKey: string;
}
