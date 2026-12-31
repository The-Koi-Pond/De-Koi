import type { QueryClient } from "@tanstack/react-query";
import type { Message } from "../../../../../engine/contracts/types/chat";
import {
  DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT,
  type DekiActionEntity,
  type DekiAttachment,
  type DekiChatAccessGrant,
  type DekiChatAccessMode,
  type DekiChatAccessScope,
  type DekiChatAccessWindow,
  type DekiEntryAction,
  type DekiMessage,
  type DekiWorkspaceHistoryEntry,
  type DekiWorkspacePendingApproval,
} from "../../../../../engine/deki/deki-entry";
import { DEKI_CHAT_ID } from "../../../../../engine/deki/deki-history";
import { dekiRuntimeErrorCode } from "../../../../../shared/api/deki-api";
import { toUserMessage, type UserErrorContext } from "../../../../../shared/lib/error-message";

export const DEKI_AVATAR_URL_LIGHT = "/deki-avatar.svg";
export const DEKI_AVATAR_URL_DARK = "/deki-avatar-dark.svg";
export const DEKI_CHARACTER_ID = "__deki_shell__";
export const DEKI_CHARACTER_NAME = "Deki-senpai";
export const DEKI_CHARACTER_STATUS = "online" as const;
export const DEKI_WELCOME_MESSAGE_ID = "deki-welcome";

export const DEKI_WELCOME_CONTENT =
  "Howdy, welcome to De-Koi!\n\nThe pond is calm, and I'm Deki-senpai. Feeling a little lost? It's not a skill issue yet! Ask me anything about how the app works, or have me edit it to fit what you need. Am I not the best? 😎";

export const DEKI_NO_CONNECTIONS_COPY =
  "Oh, whoops! Looks like you're trying to talk to Deki-senpai without having a model connection set up yet. I'm afraid I need the sweet GPU juice to run. Let me take you to the Connections tab first…";

export const DEKI_NO_CONNECTION_SELECTED_ERROR =
  'No connection set for Deki-senpai! Click the "chains" icon in the input box to select one.';

export const DEKI_INPUT_PLACEHOLDER = "Message Deki-senpai";
export const DEKI_LOADING_COPY = "Restoring Deki-senpai...";
export const DEKI_CHAT_ACCESS_DECLINED_RESULT_ID = "chat-access-declined";
export const DEKI_WEB_RESEARCH_DECLINED_RESULT_ID = "web-research-declined";

const DEKI_TEXT_ATTACHMENT_MAX_BYTES = 64 * 1024;
const DEKI_IMAGE_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const DEKI_IMAGE_EXTENSIONS = new Set(["avif", "gif", "jpeg", "jpg", "png", "webp"]);
const DEKI_IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const MESSAGE_GROUPING_WINDOW_MS = 5 * 60 * 1000;

export function sessionRunKey(sessionId: string | null): string {
  return sessionId ?? "__active-deki-session__";
}

export function normalizeChatAccessWindow(window?: DekiChatAccessWindow | null): { messageCount: number } {
  if (!window || window.messageCount === undefined) {
    return { messageCount: 50 };
  }
  if (window.messageCount === null) {
    return { messageCount: DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT };
  }
  if (typeof window.messageCount !== "number" || !Number.isFinite(window.messageCount)) {
    return { messageCount: 50 };
  }
  const clamped = Math.max(1, Math.min(DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT, Math.floor(window.messageCount)));
  return { messageCount: clamped };
}

export function normalizeDekiMessagesForSurface(messages: readonly DekiMessage[]): DekiMessage[] {
  return messages.map((message) => {
    if (message.action?.type !== "request_chat_access") return message;
    return {
      ...message,
      action: {
        ...message.action,
        window: normalizeChatAccessWindow(message.action.window),
      },
    };
  });
}

export function deriveChatAccessGrantsFromMessages(messages: readonly DekiMessage[]): DekiChatAccessGrant[] {
  const grants: DekiChatAccessGrant[] = [];
  for (const message of messages) {
    if (message.action?.type !== "request_chat_access") continue;
    if (message.actionApplication?.status !== "applied") continue;
    if (message.actionApplication.resultId === DEKI_CHAT_ACCESS_DECLINED_RESULT_ID) continue;
    grants.push({
      id: message.actionApplication.resultId || `chat-grant-${message.id}`,
      actionMessageId: message.id,
      scope: message.action.scope,
      window: normalizeChatAccessWindow(message.action.window),
      grantedAt: message.actionApplication.appliedAt,
    });
  }
  return grants;
}

function formatChatAccessModeLabel(mode: DekiChatAccessMode): string {
  switch (mode) {
    case "roleplay":
      return "Roleplay";
    case "visual_novel":
      return "Visual Novel";
    case "fanfic":
      return "Fanfic";
    case "trance":
      return "Scripts";
    default:
      return "Conversation";
  }
}

export function formatChatAccessScopeLabel(scope: DekiChatAccessScope): string {
  switch (scope.type) {
    case "character": {
      const target = scope.characterName?.trim() || scope.characterId?.trim() || "this character";
      return `Chats involving ${target}`;
    }
    case "latest_character": {
      const target = scope.characterName?.trim() || scope.characterId?.trim() || "this character";
      return `Latest chat with ${target}`;
    }
    case "specific_chats":
      return scope.chatIds.length === 1 ? "1 selected chat" : `${scope.chatIds.length} selected chats`;
    case "mode":
      if (scope.modes.length === 1 && scope.modes[0] === "trance") {
        return "Scripts";
      }
      return `${scope.modes.map(formatChatAccessModeLabel).join(" & ")} chats`;
  }
}

export function formatChatAccessWindowLabel(window?: DekiChatAccessWindow | null): string {
  const { messageCount } = normalizeChatAccessWindow(window);
  return `Up to ${messageCount} recent messages per chat`;
}

export function buildChatAccessResumePrompt(originalUserMessage: string): string {
  return (
    "The user approved the requested scoped chat access.\n" +
    "Resume the original task now using the approved chat context.\n" +
    "Do not greet the user, ask what to work on, or repeat the access request.\n" +
    `Original user request:\n${originalUserMessage}`
  );
}

export function toConversationMessage(message: DekiMessage): Message {
  return {
    id: message.id,
    chatId: DEKI_CHAT_ID,
    role: message.role,
    content: message.content,
    characterId: message.role === "assistant" ? DEKI_CHARACTER_ID : null,
    activeSwipeIndex: 0,
    extra: {
      displayText: null,
      isGenerated: message.role === "assistant",
      tokenCount: null,
      generationInfo: null,
    },
    createdAt: message.createdAt,
  };
}

export function formatDaySeparatorLabel(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function isDifferentCalendarDay(prevIso: string, nextIso: string): boolean {
  const a = new Date(prevIso);
  const b = new Date(nextIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return false;
  return a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate();
}

export function shouldGroupDekiMessages(prev: DekiMessage | undefined, current: DekiMessage): boolean {
  if (!prev || prev.role !== current.role) return false;
  if (isDifferentCalendarDay(prev.createdAt, current.createdAt)) return false;
  const prevMs = Date.parse(prev.createdAt);
  const currMs = Date.parse(current.createdAt);
  if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) return false;
  return currMs - prevMs <= MESSAGE_GROUPING_WINDOW_MS;
}

export function formatDekiErrorMessage(error: unknown, context: UserErrorContext): string {
  if (dekiRuntimeErrorCode(error) === "deki_workspace_aborted") {
    return "Stopped. Deki-senpai didn't finish that reply.";
  }
  return toUserMessage(error, context);
}

export function formatWorkspaceApprovalError(error: unknown): string {
  switch (dekiRuntimeErrorCode(error)) {
    case "deki_workspace_state_changed":
      return "This record changed after Deki-senpai previewed it. Ask Deki-senpai to check it again before applying.";
    case "deki_workspace_approval_blocked":
      return "This change was blocked by validation and was not applied.";
    case "deki_workspace_apply_failed":
      return "De-Koi couldn't apply this change, so nothing was saved. It's still waiting for your approval.";
    case "deki_workspace_partial_apply":
      return "Part of this change failed while saving. Check the affected records before trying again.";
    default:
      return toUserMessage(error, "applyDekiAction");
  }
}

const ENTITY_QUERY_KEY_GROUPS: Record<string, readonly (readonly string[])[]> = {
  characters: [["characters"], ["character-groups"]],
  "character-groups": [["character-groups"], ["characters"]],
  personas: [["personas"], ["persona-groups"]],
  "persona-groups": [["persona-groups"], ["personas"]],
  lorebooks: [["lorebooks"]],
  "lorebook-entries": [["lorebooks"], ["lorebook-entries"]],
  prompts: [["presets"], ["prompts"]],
  "prompt-sections": [["presets"], ["prompts"]],
  "prompt-groups": [["presets"], ["prompts"]],
  "prompt-variables": [["presets"], ["prompts"]],
  extensions: [["extensions"]],
  agents: [["agents"]],
};

const ALL_CREATIVE_LIBRARY_QUERY_KEYS: readonly (readonly string[])[] = [
  ["characters"],
  ["character-groups"],
  ["personas"],
  ["persona-groups"],
  ["lorebooks"],
  ["presets"],
  ["extensions"],
  ["agents"],
];

export async function invalidateDekiLibraryQueries(
  queryClient: QueryClient,
  entities?: readonly (DekiActionEntity | string)[],
): Promise<void> {
  const keys = new Map<string, readonly string[]>();
  const targetList = entities && entities.length > 0 ? entities : [];
  for (const entity of targetList) {
    const mapped = ENTITY_QUERY_KEY_GROUPS[entity];
    if (mapped) {
      for (const key of mapped) keys.set(key.join("/"), key);
    } else if (entity) {
      keys.set(entity, [entity]);
    }
  }
  if (keys.size === 0) {
    for (const key of ALL_CREATIVE_LIBRARY_QUERY_KEYS) keys.set(key.join("/"), key);
  }
  await Promise.all([...keys.values()].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function actionPreviewRows(action: DekiEntryAction): Array<{ label: string; value: string }> {
  if (action.type === "create_record") {
    return [{ label: "Collection", value: action.entity.replace(/-/g, " ") }];
  }
  if (action.type === "edit_record") {
    return [
      { label: "Collection", value: action.entity.replace(/-/g, " ") },
      { label: "Record", value: action.id },
    ];
  }
  if (action.type === "apply_lorebook_redraft") {
    const rows: Array<{ label: string; value: string }> = [
      { label: "Entries", value: `${action.entries.length} ${action.entries.length === 1 ? "entry" : "entries"}` },
    ];
    if (action.id) rows.unshift({ label: "Record", value: action.id });
    return rows;
  }
  return [];
}

export function actionCardTitle(action: DekiEntryAction): string {
  if ("label" in action && action.label?.trim()) return action.label.trim();
  switch (action.type) {
    case "create_record":
      return `Create ${action.entity.replace(/-/g, " ")}`;
    case "edit_record":
      return `Edit ${action.entity.replace(/-/g, " ")}`;
    case "apply_lorebook_redraft":
      return action.id ? "Update lorebook redraft" : "Create lorebook redraft";
    case "start_campaign":
      return "Start a Roleplay campaign";
    case "request_web_research":
      return "Search the web";
    case "request_chat_access":
      return "Chat context and scoped memory access";
    default:
      return "Proposed action";
  }
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function isImageAttachmentFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return DEKI_IMAGE_EXTENSIONS.has(fileExtension(file.name));
}

function normalizedImageMimeType(file: File): string {
  if (file.type.startsWith("image/")) return file.type;
  return DEKI_IMAGE_MIME_BY_EXTENSION[fileExtension(file.name)] ?? "image/png";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export async function readDekiAttachmentFile(file: File): Promise<DekiAttachment> {
  if (isImageAttachmentFile(file)) {
    const mimeType = normalizedImageMimeType(file);
    if (file.size > DEKI_IMAGE_ATTACHMENT_MAX_BYTES) {
      return {
        id: `${file.name}-${file.lastModified}-${file.size}`,
        name: file.name,
        type: mimeType,
        size: file.size,
        content: "",
      };
    }
    let dataUrl = await readFileAsDataUrl(file);
    if (!file.type && dataUrl.startsWith("data:")) {
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex > 0) {
        dataUrl = `data:${mimeType};base64${dataUrl.slice(commaIndex)}`;
      }
    }
    return {
      id: `${file.name}-${file.lastModified}-${file.size}`,
      name: file.name,
      type: mimeType,
      size: file.size,
      content: dataUrl,
    };
  }

  const truncated = file.size > DEKI_TEXT_ATTACHMENT_MAX_BYTES;
  const slice = truncated ? file.slice(0, DEKI_TEXT_ATTACHMENT_MAX_BYTES) : file;
  const rawText = await slice.text();
  const content = truncated
    ? `${rawText}\n\n[Attachment truncated in the browser after ${DEKI_TEXT_ATTACHMENT_MAX_BYTES} bytes.]`
    : rawText;

  return {
    id: `${file.name}-${file.lastModified}-${file.size}`,
    name: file.name,
    type: file.type || "text/plain",
    size: file.size,
    content,
  };
}

export function findPrecedingUserMessage(
  messages: readonly DekiMessage[],
  targetMessageId: string,
): DekiMessage | null {
  const index = messages.findIndex((m) => m.id === targetMessageId);
  if (index < 0) return null;
  for (let i = index; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === "user") return candidate;
  }
  return null;
}

export function unclaimedPendingApprovals(
  messages: readonly DekiMessage[],
  pendingApprovals: readonly DekiWorkspacePendingApproval[],
): DekiWorkspacePendingApproval[] {
  const claimedIds = new Set<string>();
  for (const message of messages) {
    for (const item of message.workspaceHistory ?? []) {
      if (item.status !== "unknown" && item.status !== "malformed") {
        claimedIds.add(item.id);
      }
    }
  }
  return pendingApprovals.filter((approval) => !claimedIds.has(approval.id));
}

export function mergeHistoryEntryFromRuntime(
  entry: DekiWorkspaceHistoryEntry,
  runtimeHistory: readonly DekiWorkspaceHistoryEntry[],
): DekiWorkspaceHistoryEntry {
  const match = runtimeHistory.find((item) => item.id === entry.id);
  return match ?? entry;
}
