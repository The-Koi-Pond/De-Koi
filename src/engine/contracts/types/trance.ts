// ──────────────────────────────────────────────
// Scripts / Trance Mode Types
// ──────────────────────────────────────────────

/** Which kind of script to write: a direct character scene, a slow unwind, or a guided trance. */
export const TRANCE_STYLES = ["scene", "unwind", "trance"] as const;
export type TranceStyle = (typeof TRANCE_STYLES)[number];

/** How intense the session is. */
export const TRANCE_TYPES = ["gentle", "erotic", "kinky"] as const;
export type TranceType = (typeof TRANCE_TYPES)[number];

/** Legacy category field kept for backward compatibility and Trance-style guidance. */
export const TRANCE_CATEGORIES = ["relax", "sleep", "fantasy", "transformation", "effect"] as const;
export type TranceCategory = (typeof TRANCE_CATEGORIES)[number];

/** Optional techniques and themes for Trance-style sessions. */
export const TRANCE_FEATURES = ["fractionation", "amnesia", "obedience", "arousal", "orgasm"] as const;
export type TranceFeature = (typeof TRANCE_FEATURES)[number];

/** Features that only fit an erotic or kinky Trance session. */
export const TRANCE_SEXUAL_FEATURES: readonly TranceFeature[] = ["arousal", "orgasm"];

/** How the requester feels before the session (any number of them); the script opens from it. */
export const TRANCE_MOODS = [
  "calm",
  "good",
  "anxious",
  "stressed",
  "overwhelmed",
  "wired",
  "tired",
  "sad",
  "low",
  "lonely",
  "numb",
  "foggy",
  "blank",
] as const;
export type TranceMood = (typeof TRANCE_MOODS)[number];

export const TRANCE_LENGTHS = [5, 10, 20, 30] as const;
export type TranceLength = (typeof TRANCE_LENGTHS)[number];

/** Wrap up naturally, drift off into sleep, or wake up with a count. */
export const TRANCE_ENDINGS = ["wrap", "sleep", "wake"] as const;
export type TranceEnding = (typeof TRANCE_ENDINGS)[number];

/** A session idea the requester picked from suggestions or a preview; the script opens with its sample lines. */
export interface TrancePitchChoice {
  title: string;
  summary: string;
  /** The first lines/beats of the session, as shown in the preview. */
  sample: string[];
}

export interface TranceRequest {
  style: TranceStyle;
  type: TranceType;
  category: TranceCategory;
  features: TranceFeature[];
  /** Empty when the requester didn't pick any. */
  moods: TranceMood[];
  /** How they feel in their own words, alone or beside the picked moods. */
  moodNote: string;
  /** A theme or image for the session ("a puppet put away in a box"). */
  idea: string;
  minutes: TranceLength;
  ending: TranceEnding;
  /** The picked idea, when the request came from a suggestion or preview; null when built by hand. */
  pitch: TrancePitchChoice | null;
  /**
   * For a session made from a chat, roleplay or fic: the shared details it draws on (places, what the guide calls
   * the listener, a moment they share). Empty otherwise, and on sessions saved before it existed.
   */
  basis: string;
}

/** The parts of a Trance-style session, in reading order. `wake` and `sleep` are the two possible endings. */
export const TRANCE_PHASES = ["pretalk", "induction", "deepener", "suggestions", "wake", "sleep"] as const;
export type TrancePhase = (typeof TRANCE_PHASES)[number];

export interface TranceLine {
  phase: TrancePhase;
  text: string;
}

/** One cohesive reading/speaking beat (1-4 short lines), optionally with a phase for Trance-style scripts. */
export interface TranceBeat {
  text: string;
  phase?: TrancePhase;
}

/** Short scripts the listener can leave a Trance session through at any line. */
export interface TranceExits {
  /** A short count up and out. Also replayed when someone isn't fully awake afterwards. */
  gentle: string[];
  /** Calm and safety first, for someone who got upset, then a count up. */
  calm: string[];
}

export interface TranceScript {
  /** Beat-based script (preferred for newly generated scripts). */
  beats?: TranceBeat[];
  /** Legacy line-based script (empty on newly generated beat scripts; preserved on legacy chats/shares). */
  lines: TranceLine[];
  exits: TranceExits;
  /** The connection that wrote it, for the session's details. */
  connectionId: string | null;
  createdAt: string;
  /** The reading pace it was written for (lines a minute); length estimates use it. Older scripts: 10. */
  linesPerMinute?: number;
}

/** How a run moved on: the listener pressing through silently, or lines moving on by themselves / spoken aloud. */
export type TrancePaceMode = "press" | "auto";

/** How the listener left a run of the session. */
export type TranceFinish = "completed" | "gentle" | "calm" | "stop";

/** What the listener said after a run. */
export interface TranceAfter {
  finishedBy: TranceFinish;
  /** 1-10, or null when they skipped it. */
  rating: number | null;
  /** False when they said they weren't fully awake (they were then walked back up). */
  fullyAwake: boolean | null;
  note: string;
  /** Seconds from Start to the last line read (or the way out finishing); null when unknown. */
  seconds: number | null;
  /** How the run moved on; missing on runs saved before it was recorded. */
  pace?: TrancePaceMode;
  /** Session lines/beats shown (not counting a way out); missing on older runs. */
  lines?: number;
  at: string;
}

/** One chapter/part of a multi-chapter Script. */
export interface TranceChapter {
  /** Stable identifier for the chapter (e.g. "ch-1", "ch-2"). */
  id: string;
  /** 1-based chapter number in reading order. */
  number: number;
  /** Optional chapter title (e.g. from the picked idea or user direction). */
  title: string;
  /** Optional user direction/notes for what happens in this chapter. */
  notes: string;
  /** Settings this chapter was written with. */
  request: TranceRequest;
  /** Written beats and exits for this chapter. */
  script: TranceScript;
}

export interface TranceState {
  version: 1;
  request: TranceRequest;
  script: TranceScript | null;
  /** Ordered chapters when a Script has multiple chapters (or rewritten chapters). Legacy single-chapter scripts omit this and use `script`. */
  chapters?: TranceChapter[];
  /** Newest first. */
  runs: TranceAfter[];
  /** The guide's name from a shared session, shown when no character of this library is linked. */
  guideName?: string;
}
