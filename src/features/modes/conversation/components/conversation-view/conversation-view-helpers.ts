import type { CSSProperties } from "react";
import type { Message } from "../../../../../engine/contracts/types/chat";
import type { ConversationMessageStyle } from "../../../../../shared/stores/ui.store";
import type { CharacterMap } from "../../../shared/chat-ui/types";
import type { BubbleGroupPosition, PreparedConversationItem, ResolvedConversationCharacter } from "./types";

const GROUP_WINDOW_MS = 5 * 60 * 1000;
const LEADING_TIMESTAMP_RE = /^(?:\[(?:\d{1,2}[:.]\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\]\s*)+/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})/;
const LIST_ITEM_RE = /^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;
const TABLE_LINE_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_RE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/;

type ConvoGradient = {
  dark: { from: string; to: string };
  light: { from: string; to: string };
};

export function resolveConversationBackgroundStyle(
  theme: "dark" | "light",
  convoGradient: ConvoGradient,
): CSSProperties {
  const g = convoGradient[theme];
  const isDefaultDark = theme === "dark" && g.from === "#0a0a0e" && g.to === "#1c2133";
  const isDefaultLight = theme === "light" && g.from === "#f2eff7" && g.to === "#eae6f0";
  if (isDefaultDark || isDefaultLight) {
    return { background: "var(--convo-background, var(--secondary))" };
  }
  return { background: `linear-gradient(135deg, ${g.from}, ${g.to})` };
}

function parseMessageExtra(extra: unknown): Record<string, unknown> {
  if (typeof extra === "object" && extra !== null && !Array.isArray(extra)) {
    return extra as Record<string, unknown>;
  }
  if (typeof extra === "string" && extra.trim().startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(extra);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function readPersonaSnapshotId(extra: Record<string, unknown>): string | null {
  const snapshot = extra.personaSnapshot;
  if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot)) return null;
  const id = (snapshot as { personaId?: unknown }).personaId;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

function getDayKey(dateStr: string): string {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatDaySeparator(dateStr: string): string {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const targetKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  if (targetKey === todayKey) return "Today";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;
  if (targetKey === yesterdayKey) return "Yesterday";

  return date.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripAssistantDisplayPrefixes(
  content: string,
  characterName?: string,
): { displayContent: string; modified: boolean } {
  let next = content;
  next = next.replace(LEADING_TIMESTAMP_RE, "");

  const trimmedName = characterName?.trim();
  if (trimmedName) {
    const namePrefixRe = new RegExp(`^${escapeRegExp(trimmedName)}:?\\r?\\n`, "i");
    next = next.replace(namePrefixRe, "");
  }

  return {
    displayContent: next,
    modified: next !== content,
  };
}

function isPipeTableStart(lines: string[], index: number): boolean {
  const current = lines[index] ?? "";
  const next = lines[index + 1] ?? "";
  if (TABLE_LINE_RE.test(current)) return true;
  if (current.includes("|") && TABLE_SEPARATOR_RE.test(next)) return true;
  return false;
}

function splitClassicMarkdownParts(content: string): string[] | undefined {
  if (!content.includes("\n")) return undefined;

  const lines = content.split(/\r?\n/);
  const parts: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const fenceMarker = fenceMatch[2] ?? "```";
      const fenceChar = fenceMarker[0] ?? "`";
      const closeRe = new RegExp(`^\\s*${escapeRegExp(fenceChar)}{${fenceMarker.length},}\\s*$`);
      const blockLines = [line];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index] ?? "";
        blockLines.push(candidate);
        index += 1;
        if (closeRe.test(candidate)) break;
      }
      parts.push(blockLines.join("\n"));
      continue;
    }

    // Pipe table
    if (isPipeTableStart(lines, index)) {
      const blockLines = [line];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index] ?? "";
        if (!candidate.trim() || (!TABLE_LINE_RE.test(candidate) && !candidate.includes("|"))) break;
        blockLines.push(candidate);
        index += 1;
      }
      parts.push(blockLines.join("\n"));
      continue;
    }

    // Bullet / numbered / task list with indented continuations
    if (LIST_ITEM_RE.test(line)) {
      const blockLines = [line];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index] ?? "";
        if (!candidate.trim()) {
          const nextLine = lines[index + 1] ?? "";
          if (LIST_ITEM_RE.test(nextLine) || /^\s{2,}\S/.test(nextLine)) {
            blockLines.push(candidate);
            index += 1;
            continue;
          }
          break;
        }
        if (LIST_ITEM_RE.test(candidate) || /^\s{2,}\S/.test(candidate)) {
          blockLines.push(candidate);
          index += 1;
          continue;
        }
        break;
      }
      parts.push(blockLines.join("\n"));
      continue;
    }

    // Blockquote
    if (/^\s*>/.test(line)) {
      const blockLines = [line];
      index += 1;
      while (index < lines.length) {
        const candidate = lines[index] ?? "";
        if (!/^\s*>/.test(candidate)) break;
        blockLines.push(candidate);
        index += 1;
      }
      parts.push(blockLines.join("\n"));
      continue;
    }

    // Single non-empty line
    parts.push(line);
    index += 1;
  }

  return parts.length > 1 ? parts : undefined;
}

export function prepareConversationItems(
  messages: readonly Message[] | undefined,
  options: {
    startIndex: number;
    characterMap: CharacterMap;
    messageGrouping: boolean;
    conversationMessageStyle: ConversationMessageStyle;
  },
): PreparedConversationItem[] {
  if (!messages || messages.length === 0) return [];

  const visible: Array<{ message: Message; extra: Record<string, unknown>; orderIndex: number }> = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    const extra = parseMessageExtra(msg.extra);
    if (extra.hiddenFromUser === true) continue;
    visible.push({ message: msg, extra, orderIndex: options.startIndex + i });
  }

  const items: PreparedConversationItem[] = [];
  let prevDayKey = "";

  for (let i = 0; i < visible.length; i += 1) {
    const { message, extra, orderIndex } = visible[i]!;
    const prev = i > 0 ? visible[i - 1]! : null;
    const dayKey = getDayKey(message.createdAt);
    const showDaySeparator = dayKey !== "" && dayKey !== prevDayKey;
    prevDayKey = dayKey;

    let isGrouped = false;
    if (options.messageGrouping && prev && !showDaySeparator && message.role !== "system") {
      const prevTime = new Date(prev.message.createdAt).getTime();
      const currTime = new Date(message.createdAt).getTime();
      const withinWindow =
        Number.isFinite(prevTime) &&
        Number.isFinite(currTime) &&
        currTime - prevTime >= 0 &&
        currTime - prevTime <= GROUP_WINDOW_MS;

      const sameSpeaker =
        prev.message.role === message.role && (prev.message.characterId ?? null) === (message.characterId ?? null);

      let personaMatches = true;
      if (message.role === "user") {
        const prevPersonaId = readPersonaSnapshotId(prev.extra);
        const currPersonaId = readPersonaSnapshotId(extra);
        if (prevPersonaId && currPersonaId && prevPersonaId !== currPersonaId) {
          personaMatches = false;
        }
      }

      isGrouped = withinWindow && sameSpeaker && personaMatches;
    }

    let displayMessage = message;
    let originalContent: string | undefined;
    let contentParts: string[] | undefined;

    if (message.role === "assistant") {
      const charInfo = message.characterId ? options.characterMap.get(message.characterId) : undefined;
      const stripped = stripAssistantDisplayPrefixes(message.content, charInfo?.name);
      if (stripped.modified) {
        originalContent = message.content;
        displayMessage = { ...message, content: stripped.displayContent };
      }
      if (options.conversationMessageStyle === "classic") {
        contentParts = splitClassicMarkdownParts(displayMessage.content);
      }
    }

    items.push({
      message,
      displayMessage,
      originalContent,
      contentParts,
      showDaySeparator,
      dayLabel: showDaySeparator ? formatDaySeparator(message.createdAt) : "",
      isGrouped,
      bubbleGroupPosition: "single",
      orderIndex,
    });
  }

  for (let i = 0; i < items.length; i += 1) {
    const current = items[i]!;
    const next = items[i + 1];
    const joinedPrev = current.isGrouped;
    const joinedNext = Boolean(next?.isGrouped);
    let pos: BubbleGroupPosition = "single";
    if (joinedPrev && joinedNext) pos = "middle";
    else if (joinedPrev) pos = "last";
    else if (joinedNext) pos = "first";
    current.bubbleGroupPosition = pos;
  }

  return items;
}

export function getInactiveCharacterIdSet(chatMeta: Record<string, unknown>): Set<string> {
  const raw = chatMeta.inactiveCharacterIds;
  if (!Array.isArray(raw)) return new Set();
  const ids = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      ids.add(item.trim());
    }
  }
  return ids;
}

export function resolveConversationCharacters(
  charIds: readonly string[],
  characterMap: CharacterMap,
): ResolvedConversationCharacter[] {
  const list: ResolvedConversationCharacter[] = [];
  for (const id of charIds) {
    const entry = characterMap.get(id);
    if (!entry) continue;
    list.push({
      id,
      name: entry.name,
      avatarUrl: entry.conversationAvatarSrc ?? entry.avatarUrl,
      avatarFilePath: entry.avatarFilePath,
      avatarFilename: entry.avatarFilename,
      avatarCrop: entry.avatarCrop,
      conversationStatus: entry.conversationStatus,
      conversationStatusMessage: entry.conversationStatusMessage,
      conversationActivity: entry.conversationActivity,
      conversationAvailabilityExplanation: entry.conversationAvailabilityExplanation,
    });
  }
  return list;
}

export function formatCharacterListSummary(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]} + ${names.length - 1}`;
}

export function formatWelcomeNames(names: readonly string[]): string {
  if (names.length === 0) return "your character";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export type TypingParticipantEntry = {
  id: string;
  name: string;
};

export function splitTypingParticipants(options: {
  streamingCharacterId: string | null;
  typingCharacterName: string | null;
  activeChatCharIds: readonly string[];
  characterMap: CharacterMap;
  characterNames: readonly string[];
  typingStyledCharacterIds?: Set<string>;
}): {
  plainNames: string | null;
  styledRows: TypingParticipantEntry[];
  hasSpecificTypingTarget: boolean;
} {
  const concrete: TypingParticipantEntry[] = [];

  if (options.streamingCharacterId) {
    const info = options.characterMap.get(options.streamingCharacterId);
    if (info) {
      concrete.push({ id: options.streamingCharacterId, name: info.name });
    }
  }

  if (concrete.length === 0 && options.typingCharacterName) {
    const rawNames = options.typingCharacterName
      .split(/\s*(?:,|&)\s*/)
      .map((n) => n.trim())
      .filter(Boolean);
    for (const rawName of rawNames) {
      const matchedId = options.activeChatCharIds.find((id) => {
        const info = options.characterMap.get(id);
        return info?.name.toLowerCase() === rawName.toLowerCase();
      });
      if (matchedId) {
        const info = options.characterMap.get(matchedId)!;
        if (!concrete.some((entry) => entry.id === matchedId)) {
          concrete.push({ id: matchedId, name: info.name });
        }
      }
    }
  }

  const hasSpecificTypingTarget = Boolean(
    options.streamingCharacterId || options.typingCharacterName || concrete.length > 0,
  );

  if (concrete.length === 0 && options.activeChatCharIds.length === 1) {
    const onlyId = options.activeChatCharIds[0]!;
    const info = options.characterMap.get(onlyId);
    if (info) {
      concrete.push({ id: onlyId, name: info.name });
    }
  }

  if (concrete.length > 0) {
    const styledRows: TypingParticipantEntry[] = [];
    const plainList: string[] = [];
    for (const participant of concrete) {
      if (options.typingStyledCharacterIds?.has(participant.id)) {
        styledRows.push(participant);
      } else {
        plainList.push(participant.name);
      }
    }
    styledRows.sort((a, b) => a.name.localeCompare(b.name));
    const plainNames =
      plainList.length === 0
        ? null
        : plainList.length === 1
          ? plainList[0]!
          : plainList.length === 2
            ? `${plainList[0]} & ${plainList[1]}`
            : `${plainList.slice(0, -1).join(", ")} & ${plainList[plainList.length - 1]}`;
    return { plainNames, styledRows, hasSpecificTypingTarget };
  }

  const fallback =
    options.typingCharacterName?.trim() ||
    (options.characterNames.length === 1
      ? options.characterNames[0]!
      : options.characterNames.length === 2
        ? `${options.characterNames[0]} & ${options.characterNames[1]}`
        : options.characterNames.length > 2
          ? options.characterNames.join(", ")
          : "Character");

  return { plainNames: fallback, styledRows: [], hasSpecificTypingTarget };
}
