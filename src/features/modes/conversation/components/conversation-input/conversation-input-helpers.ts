import type { InfiniteData } from "@tanstack/react-query";
import type { Message } from "../../../../../engine/contracts/types/chat";
import type { AvatarCropValue } from "../../../../../shared/lib/utils";
import type { PeekPromptOptions } from "../../../shared/chat-ui/index";

export interface ConversationInputCharacter {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarCrop?: AvatarCropValue | null;
  conversationStatus?: "online" | "idle" | "dnd" | "offline";
  conversationStatusMessage?: string;
  conversationActivity?: string;
  conversationAvailabilityExplanation?: string;
}

export interface ConversationInputProps {
  characterNames?: string[];
  groupResponseOrder?: string;
  chatCharacters?: ConversationInputCharacter[];
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const ACCEPTED_ATTACHMENT_ATTR = "image/*,.txt,.md,.markdown,.json,.jsonl,.csv,.log,.xml,.yaml,.yml";

const TEXT_ATTACHMENT_MIME_BY_EXT: Record<string, string> = {
  csv: "text/csv",
  json: "application/json",
  jsonl: "application/x-ndjson",
  log: "text/plain",
  markdown: "text/markdown",
  md: "text/markdown",
  txt: "text/plain",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
};

const SUPPORTED_TEXT_MIMES = new Set(["application/json", "application/xml", "application/yaml", "application/x-yaml"]);

export function isImageFile(file: File): boolean {
  return file.type.toLowerCase().startsWith("image/");
}

export function resolveTextAttachmentMime(file: File): string | null {
  const mime = file.type.trim().toLowerCase();
  if (mime.startsWith("text/") || SUPPORTED_TEXT_MIMES.has(mime)) {
    return mime;
  }
  const dotIndex = file.name.lastIndexOf(".");
  if (dotIndex < 0) return null;
  const ext = file.name.slice(dotIndex + 1).toLowerCase();
  return TEXT_ATTACHMENT_MIME_BY_EXT[ext] ?? null;
}

export function normalizeDataUrlMime(dataUrl: string, mime: string): string {
  if (!mime || !dataUrl.startsWith("data:")) return dataUrl;
  return dataUrl.replace(/^data:application\/octet-stream;/i, `data:${mime};`);
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extract `@mentioned` character names from raw user input.
 * Matches longest names first (case-insensitive) so multi-word names win over shorter prefixes.
 */
export function extractMentionedCharacterNames(rawText: string, characterNames: readonly string[]): string[] {
  if (!rawText.includes("@") || characterNames.length === 0) return [];

  const uniqueNames = Array.from(new Set(characterNames.map((name) => name.trim()).filter(Boolean)));
  uniqueNames.sort((a, b) => b.length - a.length);

  let remaining = rawText;
  const matched: string[] = [];

  for (const name of uniqueNames) {
    const pattern = new RegExp(`(^|\\s)@${escapeRegExp(name)}(?=$|[\\s.,!?;:)'"\\]])`, "gi");
    if (pattern.test(remaining)) {
      matched.push(name);
      remaining = remaining.replace(pattern, "$1");
    }
  }

  return matched;
}

/**
 * Find an active `@mention` query ending at `cursorPos`, if `@` is at the start
 * of the input or preceded by whitespace and there is no newline before the cursor.
 */
export function findMentionQuery(text: string, cursorPos: number): { start: number; query: string } | null {
  const beforeCursor = text.slice(0, cursorPos);
  const atIndex = beforeCursor.lastIndexOf("@");
  if (atIndex < 0) return null;
  if (atIndex > 0 && !/\s/.test(beforeCursor[atIndex - 1]!)) return null;

  const query = beforeCursor.slice(atIndex + 1);
  if (/[\r\n]/.test(query)) return null;

  return { start: atIndex, query };
}

export function filterMentionMatches(characterNames: readonly string[], query: string): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...characterNames];
  return characterNames.filter((name) => name.toLowerCase().includes(normalized));
}

export function getLatestMessageRole(data: InfiniteData<Message[]> | undefined): "user" | "assistant" | null {
  if (!data?.pages?.length) return null;
  for (const page of data.pages) {
    if (!page?.length) continue;
    const latest = page[page.length - 1];
    if (!latest) continue;
    if (latest.role === "user" || latest.role === "assistant") return latest.role;
    return null;
  }
  return null;
}

export function getLatestAssistantMessage(
  data: InfiniteData<Message[]> | undefined,
): { id: string; content: string } | null {
  if (!data?.pages?.length) return null;
  for (const page of data.pages) {
    if (!page?.length) continue;
    for (let i = page.length - 1; i >= 0; i -= 1) {
      const msg = page[i];
      if (msg && msg.role === "assistant") {
        return { id: msg.id, content: msg.content };
      }
    }
  }
  return null;
}

export function buildPlaceholderText({
  groupResponseOrder,
  characterNames,
  chatName,
}: {
  groupResponseOrder?: string;
  characterNames: readonly string[];
  chatName: string;
}): string {
  if (groupResponseOrder === "manual") {
    return characterNames.length > 0 ? `Message freely; @${characterNames[0]} to get a reply` : "Message freely...";
  }
  if (characterNames.length > 1 && chatName) {
    return `Message ${chatName}, / for commands`;
  }
  if (characterNames.length > 0) {
    return `Message @${characterNames[0]}, / for commands`;
  }
  return "Message...";
}

export function insertTranscriptAtSelection(
  currentValue: string,
  selectionStart: number,
  selectionEnd: number,
  transcript: string,
): { nextValue: string; nextCursor: number } {
  const cleanTranscript = transcript.trim();
  if (!cleanTranscript) {
    return { nextValue: currentValue, nextCursor: selectionEnd };
  }

  const before = currentValue.slice(0, selectionStart);
  const after = currentValue.slice(selectionEnd);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
  const inserted = `${needsLeadingSpace ? " " : ""}${cleanTranscript}${needsTrailingSpace ? " " : ""}`;
  const nextValue = `${before}${inserted}${after}`;
  const nextCursor = before.length + inserted.length;
  return { nextValue, nextCursor };
}
