import { isRecord, readString } from "../value-readers";

export interface TranscriptLine {
  role: string;
  name: string;
  content: string;
  note: boolean;
}

export interface TranscriptNames {
  characters: ReadonlyMap<string, string>;
  only: string | null;
  persona: string;
}

const LEADING_CHAPTER_HEADING = /^\s*(?:#{1,6}\s*)?(?:chapter\s+\d+[^\n]*|#{1,6}\s+[^\n]+)\n+/i;

function parseObject(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value;
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isHiddenFromAi(extra: Record<string, unknown>): boolean {
  return extra.hiddenFromAI === true || extra.hiddenFromAi === true;
}

function formatTranscriptLine(line: TranscriptLine): string {
  return line.name ? `${line.name}: ${line.content}` : line.content;
}

export function chatTranscriptLines(
  messages: readonly Record<string, unknown>[],
  names: TranscriptNames,
): TranscriptLine[] {
  const lines: TranscriptLine[] = [];

  for (const message of messages) {
    const extra = parseObject(message.extra);
    if (isHiddenFromAi(extra)) continue;

    const role = readString(message.role).trim();
    const content = readString(message.content).trim();
    if (!content) continue;

    if (role === "user") {
      lines.push({ role: "user", name: names.persona, content, note: false });
      continue;
    }

    if (role === "assistant") {
      const characterId = readString(message.characterId).trim();
      const speaker = (characterId ? names.characters.get(characterId) : undefined) ?? names.only ?? "Character";
      lines.push({ role: "assistant", name: speaker, content, note: false });
      continue;
    }

    if (role === "narrator") {
      lines.push({ role: "narrator", name: "", content: `(Story note) ${content}`, note: true });
    }
  }

  return lines;
}

export function fitTranscript(lines: readonly TranscriptLine[], maxChars: number): { text: string; left: number } {
  if (lines.length === 0 || maxChars <= 0) {
    return { text: "", left: lines.length };
  }

  const formatted = lines.map(formatTranscriptLine);
  const kept: string[] = [];
  let usedChars = 0;

  for (let i = formatted.length - 1; i >= 0; i -= 1) {
    const entry = formatted[i]!;
    const separatorLength = kept.length > 0 ? 2 : 0;
    if (usedChars + separatorLength + entry.length <= maxChars) {
      kept.push(entry);
      usedChars += separatorLength + entry.length;
    } else {
      break;
    }
  }

  if (kept.length === 0) {
    const newest = formatted[formatted.length - 1]!;
    return {
      text: newest.slice(Math.max(0, newest.length - maxChars)),
      left: lines.length - 1,
    };
  }

  kept.reverse();
  return {
    text: kept.join("\n\n"),
    left: lines.length - kept.length,
  };
}

function describeTranceFinish(finishedBy: string): string {
  switch (finishedBy) {
    case "completed":
      return "I finished the session";
    case "gentle":
      return "I left early with the gentle exit";
    case "calm":
      return "I left early with the calm exit";
    case "stop":
      return "I stopped early";
    default:
      return "";
  }
}

function scriptEntriesFromRaw(script: Record<string, unknown>, guide: string): TranscriptLine[] {
  const rawBeats = Array.isArray(script.beats) ? script.beats : [];
  const rawLines = Array.isArray(script.lines) ? script.lines : [];
  const entries: TranscriptLine[] = [];

  if (rawBeats.length > 0) {
    let currentPhase = "";
    let currentGroup: string[] = [];
    const flushBeatGroup = () => {
      if (currentGroup.length === 0) return;
      entries.push({
        role: "assistant",
        name: currentPhase ? `${guide} (${currentPhase})` : guide,
        content: currentGroup.join("\n\n"),
        note: false,
      });
      currentGroup = [];
    };

    for (const rawBeat of rawBeats) {
      if (!isRecord(rawBeat)) continue;
      const text = readString(rawBeat.text).trim();
      if (!text) continue;
      const phase = readString(rawBeat.phase).trim();
      if (currentGroup.length > 0 && phase !== currentPhase) {
        flushBeatGroup();
      }
      currentPhase = phase;
      currentGroup.push(text);
    }
    flushBeatGroup();
  }

  if (entries.length === 0 && rawLines.length > 0) {
    let currentPhase = "";
    let currentGroup: string[] = [];
    const flushLineGroup = () => {
      if (currentGroup.length === 0) return;
      entries.push({
        role: "assistant",
        name: currentPhase ? `${guide} (${currentPhase})` : guide,
        content: currentGroup.join(" "),
        note: false,
      });
      currentGroup = [];
    };

    for (const rawLine of rawLines) {
      if (!isRecord(rawLine)) continue;
      const text = readString(rawLine.text).trim();
      if (!text) continue;
      const phase = readString(rawLine.phase).trim();
      if (currentGroup.length > 0 && phase !== currentPhase) {
        flushLineGroup();
      }
      currentPhase = phase;
      currentGroup.push(text);
    }
    flushLineGroup();
  }

  return entries;
}

export function tranceSessionLines(metadata: unknown, names: { guide: string; listener: string }): TranscriptLine[] {
  const trance = parseObject(parseObject(metadata).trance);
  const rawChapters = Array.isArray(trance.chapters) ? trance.chapters.filter(isRecord) : [];
  const scriptEntries: TranscriptLine[] = [];

  if (rawChapters.length > 0) {
    const multiChapter = rawChapters.length > 1;
    for (let index = 0; index < rawChapters.length; index += 1) {
      const chapter = rawChapters[index]!;
      const entries = scriptEntriesFromRaw(parseObject(chapter.script), names.guide);
      if (entries.length === 0) continue;
      if (multiChapter) {
        const number = typeof chapter.number === "number" && chapter.number > 0 ? chapter.number : index + 1;
        const title = readString(chapter.title).trim();
        const heading = title ? `Chapter ${number}: ${title}` : `Chapter ${number}`;
        scriptEntries.push({ role: "system", name: "", content: heading, note: true });
      }
      scriptEntries.push(...entries);
    }
  } else {
    scriptEntries.push(...scriptEntriesFromRaw(parseObject(trance.script), names.guide));
  }

  if (scriptEntries.length === 0) {
    return [];
  }

  const lines: TranscriptLine[] = [];
  const request = parseObject(trance.request);
  const pitch = parseObject(request.pitch);
  const pitchTitle = readString(pitch.title).trim();
  const pitchSummary = readString(pitch.summary).trim();
  const idea = readString(request.idea).trim();

  if (pitchTitle || pitchSummary) {
    const label = pitchTitle && pitchSummary ? `${pitchTitle}: ${pitchSummary}` : pitchTitle || pitchSummary;
    lines.push({ role: "system", name: "", content: `The session: ${label}`, note: true });
  } else if (idea) {
    lines.push({ role: "system", name: "", content: `The session: ${idea}`, note: true });
  }

  const moods = Array.isArray(request.moods)
    ? request.moods
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((s) => s.trim())
    : [];
  const moodNote = readString(request.moodNote).trim();
  const beforeText = [moods.join(", "), moodNote].filter(Boolean).join(". ");
  if (beforeText) {
    lines.push({
      role: "user",
      name: names.listener,
      content: `(Before the session, how I feel) ${beforeText}`,
      note: true,
    });
  }

  lines.push(...scriptEntries);

  const runs = Array.isArray(trance.runs) ? trance.runs : [];
  const latestRun = runs.length > 0 && isRecord(runs[0]) ? runs[0] : null;
  if (latestRun) {
    const afterParts: string[] = [];
    const finishText = describeTranceFinish(readString(latestRun.finishedBy).trim());
    if (finishText) afterParts.push(finishText);
    if (typeof latestRun.rating === "number" && Number.isFinite(latestRun.rating)) {
      afterParts.push(`felt ${latestRun.rating}/10`);
    }
    if (latestRun.fullyAwake === false) {
      afterParts.push("wasn't fully awake after");
    }
    const note = readString(latestRun.note).trim();
    if (note) {
      afterParts.push(`said: ${note}`);
    }
    if (afterParts.length > 0) {
      const joined = afterParts.join("; ");
      lines.push({
        role: "user",
        name: names.listener,
        content: `(After the session) ${joined.endsWith(".") ? joined : `${joined}.`}`,
        note: true,
      });
    }
  }

  return lines;
}

export function fanficCanonChapterLines(messages: readonly Record<string, unknown>[]): TranscriptLine[] {
  const mains: Array<{ mainNumber: number; content: string }> = [];
  const linked: Array<{ parentChapter: number; canon: boolean; content: string }> = [];

  for (const message of messages) {
    if (readString(message.role).trim() !== "assistant") continue;
    const rawContent = readString(message.content).replace(LEADING_CHAPTER_HEADING, "").trim();
    const extra = parseObject(message.extra);
    const fanficExtra = parseObject(extra.fanficExtra);
    const parentChapter = fanficExtra.parentChapter;
    if (typeof parentChapter === "number" && Number.isInteger(parentChapter) && parentChapter > 0) {
      linked.push({
        parentChapter,
        canon: fanficExtra.canon === true,
        content: rawContent,
      });
    } else {
      mains.push({ mainNumber: mains.length + 1, content: rawContent });
    }
  }

  const chains = new Map<number, Array<{ content: string; canon: boolean }>>();
  for (const entry of linked) {
    if (entry.parentChapter > mains.length) continue;
    const chain = chains.get(entry.parentChapter) ?? [];
    const canon = entry.canon && (chain.at(-1)?.canon ?? true);
    chain.push({ content: entry.content, canon });
    chains.set(entry.parentChapter, chain);
  }

  const result: TranscriptLine[] = [];
  for (const main of mains) {
    if (main.content) {
      result.push({ role: "assistant", name: "Chapter", content: main.content, note: false });
    }
    const extras = chains.get(main.mainNumber) ?? [];
    for (const extra of extras) {
      if (extra.canon && extra.content) {
        result.push({ role: "assistant", name: "Chapter", content: extra.content, note: false });
      }
    }
  }

  return result;
}
