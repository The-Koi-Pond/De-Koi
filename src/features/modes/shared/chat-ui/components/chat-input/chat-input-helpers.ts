import type { ReactNode } from "react";
import type { InfiniteData } from "@tanstack/react-query";
import type { Message } from "../../../../../../engine/contracts/types/chat";
import type { EphemeralAttachmentDraft } from "../../../../../../shared/lib/ephemeral-attachment-drafts";
import type { SlashCommand } from "../../../../../../shared/lib/slash-commands";
import type { AvatarCropValue } from "../../../../../../shared/lib/utils";
import type { PeekPromptOptions } from "../../types";

export type ChatInputMode = "conversation" | "roleplay";

export interface ChatInputCharacter {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarCrop?: AvatarCropValue | null;
}

export interface ChatInputProps {
  mode?: ChatInputMode;
  characterNames?: string[];
  groupResponseOrder?: string;
  chatCharacters?: ChatInputCharacter[];
  onExpressionChange?: (
    characterId: string,
    expression: string,
    options?: { immediate?: boolean },
  ) => void | Promise<void>;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
  renderAboveInput?: (getDraft: () => string) => ReactNode;
  renderInputAction?: (getDraft: () => string, setDraft: (text: string) => void) => ReactNode;
}

export interface SubmittedChatSnapshot {
  chatId: string;
  text: string;
  height: string;
  attachments: readonly EphemeralAttachmentDraft[];
  completions: SlashCommand[];
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const CHAT_INPUT_FILE_ACCEPT = "image/*,.txt,.md,.markdown,.json,.jsonl,.csv,.log,.xml,.yaml,.yml";
const RP_ENTER_TIP_SEEN_KEY = "de-koi:rp-enter-tip-seen";

const TEXT_FILE_EXTENSIONS = new Set(["csv", "json", "jsonl", "log", "markdown", "md", "txt", "xml", "yaml", "yml"]);

const TEXT_MIME_TYPES = new Set(["application/json", "application/xml", "application/yaml", "application/x-yaml"]);

const EXTENSION_TO_MIME: Record<string, string> = {
  csv: "text/csv",
  json: "application/json",
  jsonl: "application/json",
  log: "text/plain",
  markdown: "text/markdown",
  md: "text/markdown",
  txt: "text/plain",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
};

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

export function isSupportedTextFile(file: File): boolean {
  if (file.type.startsWith("text/") || TEXT_MIME_TYPES.has(file.type)) return true;
  return TEXT_FILE_EXTENSIONS.has(getFileExtension(file.name));
}

export function inferTextMimeType(file: File): string {
  if (file.type) return file.type;
  return EXTENSION_TO_MIME[getFileExtension(file.name)] ?? "text/plain";
}

export function getLatestMessageRole(data: InfiniteData<Message[]> | undefined): "user" | "assistant" | null {
  if (!data?.pages?.length) return null;
  for (let pageIdx = data.pages.length - 1; pageIdx >= 0; pageIdx -= 1) {
    const page = data.pages[pageIdx];
    if (!page?.length) continue;
    for (let msgIdx = page.length - 1; msgIdx >= 0; msgIdx -= 1) {
      const role = page[msgIdx]?.role;
      if (role === "user" || role === "assistant") return role;
    }
  }
  return null;
}

export function getLatestAssistantMessage(
  data: InfiniteData<Message[]> | undefined,
): { id: string; content: string } | null {
  if (!data?.pages?.length) return null;
  for (let pageIdx = data.pages.length - 1; pageIdx >= 0; pageIdx -= 1) {
    const page = data.pages[pageIdx];
    if (!page?.length) continue;
    for (let msgIdx = page.length - 1; msgIdx >= 0; msgIdx -= 1) {
      const msg = page[msgIdx];
      if (msg?.role === "assistant") {
        return { id: msg.id, content: msg.content };
      }
    }
  }
  return null;
}

export function matchesQueryKey(actual: unknown, expected: readonly unknown[]): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    actual.every((segment, index) => segment === expected[index])
  );
}

export function hasSeenRoleplayEnterTip(): boolean {
  try {
    return localStorage.getItem(RP_ENTER_TIP_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markRoleplayEnterTipSeen(): void {
  try {
    localStorage.setItem(RP_ENTER_TIP_SEEN_KEY, "1");
  } catch {
    // Ignore storage errors in restricted environments.
  }
}
