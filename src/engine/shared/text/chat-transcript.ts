// ──────────────────────────────────────────────
// A chat as a plain transcript, for helpers that turn one mode's chat into another
// ──────────────────────────────────────────────
import { isRecord, parseRecord, readString, type JsonRecord } from "../../generation/runtime-records";

export interface TranscriptLine {
  role: string;
  name: string;
  content: string;
  /** A hidden note (a scene summary), not something anyone said. */
  note: boolean;
}

export interface TranscriptNames {
  /** Character names by card id. */
  characters: Map<string, string>;
  /** The one character's name when the chat has exactly one, for replies with no character id. */
  only: string | null;
  persona: string;
}

/** The chat's messages in order, each with who said it. Hidden notes (scene summaries) stay in, marked as notes. */
export function chatTranscriptLines(messages: readonly JsonRecord[], names: TranscriptNames): TranscriptLine[] {
  return [...messages]
    .filter((message) => ["user", "assistant", "narrator"].includes(readString(message.role)))
    .filter((message) => readString(message.content).trim())
    .sort((a, b) => readString(a.createdAt).localeCompare(readString(b.createdAt)))
    .map((message) => {
      const role = readString(message.role);
      const name =
        role === "user"
          ? names.persona
          : role === "narrator"
            ? "Narrator"
            : (names.characters.get(readString(message.characterId)) ?? names.only ?? "Character");
      const extra = parseRecord(message.extra);
      return { role, name, content: readString(message.content).trim(), note: extra.hiddenFromUser === true };
    });
}

/** The newest lines that fit in `maxChars`, oldest first, and how many earlier ones were left out. */
export function fitTranscript(lines: readonly TranscriptLine[], maxChars: number): { text: string; left: number } {
  const kept: string[] = [];
  let used = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const text = line.note ? `(Story note) ${line.content}` : `${line.name}: ${line.content}`;
    if (used + text.length > maxChars && kept.length > 0) return { text: kept.join("\n\n"), left: index + 1 };
    kept.unshift(text);
    used += text.length + 2;
  }
  return { text: kept.join("\n\n"), left: 0 };
}

/**
 * A trance session (`metadata.trance`) as transcript lines, so it can be carried on or retold like a chat: what the
 * session was, how the listener felt going in, the script in the guide's voice (one line per part), and what they said
 * after their latest run. Empty until a script is written.
 */
export function tranceSessionLines(metadata: unknown, names: { guide: string; listener: string }): TranscriptLine[] {
  const trance = parseRecord(parseRecord(metadata).trance);
  const request = parseRecord(trance.request);
  const rawScript = parseRecord(trance.script);
  const rawBeats = Array.isArray(rawScript.beats) && rawScript.beats.length > 0 ? (rawScript.beats as unknown[]) : null;
  const entries = rawBeats ?? (Array.isArray(rawScript.lines) ? (rawScript.lines as unknown[]) : []);
  const parts: Array<{ phase: string; speaker: string; text: string[] }> = [];
  for (const raw of entries) {
    const item = parseRecord(raw);
    const text = readString(item.text).trim();
    if (!text) continue;
    const phase = readString(item.phase);
    const speaker = readString(item.speaker).trim() || names.guide;
    if (parts.at(-1)?.phase === phase && parts.at(-1)?.speaker === speaker) parts.at(-1)!.text.push(text);
    else parts.push({ phase, speaker, text: [text] });
  }
  if (parts.length === 0) return [];
  const say = (role: string, name: string, content: string): TranscriptLine => ({ role, name, content, note: false });
  const pitch = parseRecord(request.pitch);
  const about = [readString(pitch.title).trim(), readString(pitch.summary).trim() || readString(request.idea).trim()]
    .filter(Boolean)
    .join(": ");
  const moods = Array.isArray(request.moods) ? request.moods.map((mood) => readString(mood)).filter(Boolean) : [];
  const felt = [moods.join(", "), readString(request.moodNote).trim()].filter(Boolean).join(". ");
  const run = parseRecord(Array.isArray(trance.runs) ? trance.runs[0] : null);
  const rating = typeof run.rating === "number" ? `felt ${run.rating}/10` : "";
  const after = [
    run.finishedBy === "completed" ? "finished the session" : run.finishedBy ? "left the session early" : "",
    rating,
    run.fullyAwake === false ? "wasn't fully awake at first" : "",
    readString(run.note).trim() ? `said: ${readString(run.note).trim()}` : "",
  ].filter(Boolean);
  return [
    ...(about ? [say("narrator", "The session", about)] : []),
    ...(felt ? [say("user", names.listener, `(Before the session, how I feel) ${felt}`)] : []),
    ...parts.map((part) =>
      say(
        "assistant",
        part.phase ? `${part.speaker} (${part.phase})` : part.speaker,
        part.text.join(rawBeats ? "\n\n" : " "),
      ),
    ),
    ...(after.length > 0 ? [say("user", names.listener, `(After the session) I ${after.join("; ")}.`)] : []),
  ];
}

const FANFIC_LEADING_HEADING = /^\s*(?:#{1,6}\s*)?(?:chapter\s+\d+[^\n]*|#{1,6}\s+[^\n]+)\n+/i;

/**
 * A fanfic's canon chapters in reading order (main chapters followed by their prefix-normalized canon extras,
 * excluding non-canon side stories and orphaned extras). Lives in shared transcript helpers so other modes never
 * import fanfic internals directly.
 */
export function fanficCanonChapterLines(messages: readonly JsonRecord[]): TranscriptLine[] {
  const mains: Array<{ mainNumber: number; content: string }> = [];
  const linked: Array<{ parentChapter: number; canon: boolean; content: string }> = [];

  for (const message of messages) {
    if (readString(message.role) !== "assistant") continue;
    const content = readString(message.content).replace(FANFIC_LEADING_HEADING, "").trim();
    const rawExtra = parseRecord(message.extra).fanficExtra;
    if (isRecord(rawExtra)) {
      const parent = rawExtra.parentChapter;
      if (typeof parent === "number" && Number.isInteger(parent) && parent > 0) {
        linked.push({ parentChapter: parent, canon: rawExtra.canon === true, content });
        continue;
      }
    }
    mains.push({ mainNumber: mains.length + 1, content });
  }

  const canonChains = new Map<number, Array<{ canon: boolean; content: string }>>();
  for (const entry of linked) {
    if (entry.parentChapter > mains.length) continue;
    const chain = canonChains.get(entry.parentChapter) ?? [];
    const canon = entry.canon && (chain.at(-1)?.canon ?? true);
    chain.push({ canon, content: entry.content });
    canonChains.set(entry.parentChapter, chain);
  }

  const lines: TranscriptLine[] = [];
  for (const main of mains) {
    if (main.content) {
      lines.push({ role: "assistant", name: "Chapter", content: main.content, note: false });
    }
    for (const extra of canonChains.get(main.mainNumber) ?? []) {
      if (extra.canon && extra.content) {
        lines.push({ role: "assistant", name: "Chapter", content: extra.content, note: false });
      }
    }
  }
  return lines;
}
