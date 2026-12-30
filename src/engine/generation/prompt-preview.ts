import type { StorageGateway } from "../capabilities/storage";
import type { VisualAssetGateway } from "../capabilities/visual-assets";
import type { GenerationPromptSnapshotInfo } from "../contracts/types/chat";
import type { ChatMLMessage } from "../contracts/types/prompt";
import { getAttachmentFilename, type PromptAttachment } from "../shared/attachments/image-attachments";
import { llmParameters, loadChatMessages, requireRecord, resolveGenerationConnection } from "./context";
import { appendReadableAttachmentsToContent, extractImageAttachmentDataUrls } from "./generate-route-utils";
import { assembleGenerationPrompt } from "./prompt-assembly";
import { buildPromptBudgetEstimate, type PromptBudgetEstimate } from "./prompt-budget";
import { buildGenerationPromptPresetCandidates } from "./prompt-preset-selection";
import { generationInfoFromVisibleParameters, providerVisibleLlmParameters } from "./provider-visible-parameters";
import {
  boolish,
  hiddenFromAi,
  isRecord,
  oldestFirst,
  parseRecord,
  readNumber,
  readString,
  type JsonRecord,
} from "./runtime-records";

export interface PromptPreviewInput {
  chatId: string;
  connectionId?: string | null;
  promptPresetId?: string | null;
  presetId?: string | null;
  forCharacterId?: string | null;
  beforeMessageId?: string | null;
  message?: string | null;
  userMessage?: string | null;
  attachments?: PromptAttachment[] | null;
  choices?: Record<string, string | string[]> | null;
  parameters?: Record<string, unknown> | null;
  impersonate?: boolean;
  impersonatePresetId?: string | null;
  generationGuide?: string | null;
}

export interface PromptPreviewResult {
  messages: ChatMLMessage[];
  previewMessages: ChatMLMessage[];
  parameters: Record<string, unknown>;
  promptPresetId: string | null;
  source: "live_preview";
  exact: false;
  generationInfo: GenerationPromptSnapshotInfo;
  agentNote: string;
  budget: PromptBudgetEstimate;
}

const LIVE_PREVIEW_AGENT_NOTE =
  "No saved model request was available, so this is a live best-effort preview assembled without sending.";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

async function resolveChoicesPromptPresetId(
  storage: StorageGateway,
  chat: JsonRecord,
  connection: JsonRecord,
  input: PromptPreviewInput,
): Promise<string | null> {
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  const baseCandidates = buildGenerationPromptPresetCandidates({
    chatMode: mode,
    chatPromptPresetId: chat.promptPresetId,
    connectionPromptPresetId: connection.promptPresetId,
    impersonate: input.impersonate === true,
    impersonatePromptPresetId: input.impersonatePresetId,
    requestPromptPresetId: readString(input.promptPresetId).trim() || readString(input.presetId).trim(),
  });

  const candidateIds = baseCandidates.map((candidate) => candidate.id);
  let listedPrompts: JsonRecord[] | null = null;
  const loadPromptsList = async (): Promise<JsonRecord[]> => {
    if (!listedPrompts) {
      try {
        listedPrompts = (await storage.list<unknown>("prompts")).filter(isRecord);
      } catch {
        listedPrompts = [];
      }
    }
    return listedPrompts;
  };

  if (mode !== "conversation") {
    const prompts = await loadPromptsList();
    const defaultPrompt = prompts.find((prompt) => boolish(prompt.isDefault ?? prompt.default, false));
    const defaultId = readString(defaultPrompt?.id).trim();
    if (defaultId && !candidateIds.includes(defaultId)) {
      candidateIds.push(defaultId);
    }
  }

  for (const candidateId of candidateIds) {
    if (typeof storage.promptFull === "function") {
      try {
        const full = await storage.promptFull<unknown>(candidateId);
        if (isRecord(full)) return candidateId;
      } catch {
        // Fall through to get/list lookup.
      }
    }

    try {
      const direct = await storage.get<unknown>("prompts", candidateId);
      if (isRecord(direct)) return candidateId;
    } catch {
      // Fall through to list lookup.
    }

    const prompts = await loadPromptsList();
    if (prompts.some((prompt) => readString(prompt.id).trim() === candidateId)) {
      return candidateId;
    }
  }

  return null;
}

function latestVisibleUserInput(messages: JsonRecord[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (hiddenFromAi(message)) continue;
    if (readString(message.role).trim() === "user") {
      return readString(message.content);
    }
  }
  return "";
}

function buildAttachmentSummaryMessage(attachments: PromptAttachment[]): ChatMLMessage | null {
  if (attachments.length === 0) return null;
  const filenames = attachments.map((attachment) => getAttachmentFilename(attachment));
  const header = `[Attached: ${filenames.join(", ")}]`;
  const content = appendReadableAttachmentsToContent(header, attachments);
  const images = extractImageAttachmentDataUrls(attachments);
  return {
    role: "user",
    content,
    displayName: "Attachments",
    ...(images.length > 0 ? { images } : {}),
  };
}

export async function previewGenerationPrompt(
  storage: StorageGateway,
  input: PromptPreviewInput,
  visuals?: VisualAssetGateway,
): Promise<PromptPreviewResult> {
  const chat = requireRecord(await storage.get<unknown>("chats", input.chatId), "Chat");
  const requestRecord: JsonRecord = { ...input };
  const connection = await resolveGenerationConnection(storage, chat, requestRecord);

  const chatMeta = parseRecord(chat.metadata);
  const contextMessageLimit = readNumber(chatMeta.contextMessageLimit, 0);
  const historyLimit = clamp(Math.floor(contextMessageLimit || 300), 1, 9999);
  const fetchLimit = clamp(historyLimit + 20, 40, 340);

  const loadedMessages = oldestFirst(
    (
      await loadChatMessages(storage, input.chatId, {
        orderBy: "createdAt",
        descending: true,
        limit: fetchLimit,
      })
    ).filter(isRecord),
  );

  const beforeMessageId = readString(input.beforeMessageId).trim();
  const beforeIndex = beforeMessageId
    ? loadedMessages.findIndex((message) => readString(message.id).trim() === beforeMessageId)
    : -1;
  const storedMessages = beforeIndex >= 0 ? loadedMessages.slice(0, beforeIndex) : loadedMessages;

  let chatForAssembly: JsonRecord = chat;
  if (input.choices && isRecord(input.choices) && Object.keys(input.choices).length > 0) {
    const choicesPromptPresetId = await resolveChoicesPromptPresetId(storage, chat, connection, input);
    if (choicesPromptPresetId) {
      const existingPresetChoices = parseRecord(chatMeta.presetChoices);
      chatForAssembly = {
        ...chat,
        metadata: {
          ...chatMeta,
          presetChoices: {
            ...existingPresetChoices,
            [choicesPromptPresetId]: {
              ...parseRecord(existingPresetChoices[choicesPromptPresetId]),
              ...input.choices,
            },
          },
        },
      };
    }
  }

  const draftText = readString(input.userMessage ?? input.message).trim();
  const attachments = Array.isArray(input.attachments) ? input.attachments.filter(isRecord) : [];
  const latestUserInput = draftText || latestVisibleUserInput(storedMessages);

  const assembly = await assembleGenerationPrompt(storage, {
    chat: chatForAssembly,
    storedMessages,
    connection,
    request: requestRecord,
    latestUserInput,
    visuals,
    persistPromptVariables: false,
  });

  const mergedParameters = llmParameters(connection, requestRecord, chatForAssembly, assembly.parameters);
  const visibleParameters = providerVisibleLlmParameters(connection, mergedParameters, { stream: true });
  const generationInfo = generationInfoFromVisibleParameters(connection, visibleParameters);

  const messages: ChatMLMessage[] = [...assembly.messages];
  const previewMessages: ChatMLMessage[] = [...assembly.previewMessages];

  if (draftText) {
    const draftMessage: ChatMLMessage = {
      role: "user",
      content: draftText,
      contextKind: "history",
      displayName: "Current Draft",
    };
    messages.push(draftMessage);
    previewMessages.push(draftMessage);
  }

  const attachmentMessage = buildAttachmentSummaryMessage(attachments as PromptAttachment[]);
  if (attachmentMessage) {
    messages.push(attachmentMessage);
    previewMessages.push(attachmentMessage);
  }

  const budget = buildPromptBudgetEstimate({
    messages,
    connection,
    parameters: mergedParameters,
    budgetSkippedLorebookEntries: assembly.budgetSkippedLorebookEntries,
  });

  return {
    messages,
    previewMessages,
    parameters: visibleParameters,
    promptPresetId: assembly.promptPresetId,
    source: "live_preview",
    exact: false,
    generationInfo,
    agentNote: LIVE_PREVIEW_AGENT_NOTE,
    budget,
  };
}
