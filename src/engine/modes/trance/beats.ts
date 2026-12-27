// ──────────────────────────────────────────────
// Scripts / Trance mode: beat reading and parenthetical stage-cue helpers
// ──────────────────────────────────────────────
import type { TranceBeat, TranceScript } from "../../contracts/types/trance";

export interface BeatSegment {
  kind: "spoken" | "cue";
  text: string;
}

const CUE_PATTERN = /\(([^()]+)\)/g;

/**
 * Canonical ordered beats for any script: returns `script.beats` when present and non-empty,
 * otherwise adapts legacy `script.lines` 1:1.
 */
export function scriptBeats(script: Pick<TranceScript, "beats" | "lines"> | null | undefined): TranceBeat[] {
  if (!script) return [];
  if (Array.isArray(script.beats) && script.beats.length > 0) return script.beats;
  if (Array.isArray(script.lines) && script.lines.length > 0) {
    return script.lines.map((line) => ({ text: line.text, phase: line.phase }));
  }
  return [];
}

/** True when the script carries at least one gentle or calm exit track (Trance-style or legacy scripts). */
export function scriptHasExits(script: Pick<TranceScript, "exits"> | null | undefined): boolean {
  if (!script?.exits) return false;
  return script.exits.gentle.length > 0 || script.exits.calm.length > 0;
}

/**
 * Splits a beat into spoken text and non-spoken parenthetical stage cues, e.g. `(soft chuckle)`.
 * Empty `()` and unmatched parentheses stay plain spoken text so nothing is silently dropped.
 */
export function parseBeatSegments(text: string): BeatSegment[] {
  if (!text) return [];
  const segments: BeatSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CUE_PATTERN)) {
    const start = match.index ?? 0;
    const inner = match[1]?.trim() ?? "";
    if (!inner) continue;
    if (start > cursor) {
      segments.push({ kind: "spoken", text: text.slice(cursor, start) });
    }
    segments.push({ kind: "cue", text: match[0] });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ kind: "spoken", text: text.slice(cursor) });
  }
  return segments;
}

/** Returns only the spoken dialogue of a beat with parenthetical cues removed, trimmed for TTS. */
export function beatSpokenText(text: string): string {
  const spoken = parseBeatSegments(text)
    .filter((segment) => segment.kind === "spoken")
    .map((segment) => segment.text)
    .join(" ");
  return spoken
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** True when a beat has at least one stage cue and no spoken words (e.g. `(long, quiet pause)`). */
export function isPauseOnlyBeat(text: string): boolean {
  const segments = parseBeatSegments(text);
  return segments.some((segment) => segment.kind === "cue") && beatSpokenText(text).length === 0;
}
