import type {
  AddChatMessageSwipeOptions,
  ChatMemoryCapturePreview,
  ChatMessageListOptions,
  ChatMessageReadOptions,
  ChatMetadataPort,
  ChatSummaryMapsPatch,
  ChatTranscriptPort,
  CommitChatMemoryCaptureInput,
  CommitChatMemoryCaptureResult,
  ListChatMemoriesOptions,
  RefreshChatMemoriesOptions,
  SiblingConversationContextQuery,
  SiblingConversationContextRecord,
  StorageDeleteOptions,
  StorageDeleteResult,
  StorageEntity,
  StorageGateway,
  StorageImageAttachmentReference,
  StorageListOptions,
  StorageReadOptions,
  TrackerSnapshotSelectionQuery,
  TrackerSnapshotTargetQuery,
} from "../../engine/capabilities/storage";
import {
  getStorageCollectionMetadata,
  type StorageInvalidationRule,
  type StorageManagedAssetKind,
  type StorageReadJsonField,
} from "../../engine/capabilities/storage-collections";
import { collapseExcessBlankLines } from "../../engine/shared/text/newlines";
import { ApiError } from "./api-errors";
import { backgroundJobsApi } from "./background-jobs-api";
import { canonicalMemoryApi } from "./canonical-memory-api";
import { resolveGalleryFileUrl } from "./managed-asset-resolvers";
import { memoryCaptureApi } from "./memory-capture-api";
import { invalidateRemoteManagedAssetObjectUrls } from "./remote-managed-assets";
import { storyConsolidationRuntimeApi } from "./story-consolidation-runtime-api";
import { invokeTauri } from "./tauri-client";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeJsonFieldValue(
  value: unknown,
  hasField: boolean,
  field: StorageReadJsonField,
): { set: boolean; value: unknown } {
  if (field.kind === "array") {
    if (Array.isArray(value)) return { set: false, value };
    if (typeof value === "string") {
      try {
        const parsed: unknown = JSON.parse(value);
        if (Array.isArray(parsed)) return { set: true, value: parsed };
      } catch {
        // Fall through to fallback.
      }
      return { set: true, value: [] };
    }
    return hasField ? { set: true, value: [] } : { set: false, value };
  }

  if (isPlainObject(value)) return { set: false, value };
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (isPlainObject(parsed)) return { set: true, value: parsed };
    } catch {
      // Fall through to fallback.
    }
    return { set: true, value: field.fallback === "empty-object" ? {} : null };
  }
  if (hasField || field.fallback === "empty-object") {
    const fallbackValue = field.fallback === "empty-object" ? {} : null;
    if (hasField && value === fallbackValue) return { set: false, value };
    return { set: true, value: fallbackValue };
  }
  return { set: false, value };
}

function normalizeRecord<T>(entity: StorageEntity, value: unknown): T {
  if (!isPlainObject(value)) return value as T;
  const fields = getStorageCollectionMetadata(entity).readJsonFields;
  if (!fields || fields.length === 0) return value as T;

  let copy: Record<string, unknown> | null = null;
  for (const field of fields) {
    const hasField = Object.prototype.hasOwnProperty.call(value, field.name);
    const current = hasField ? value[field.name] : undefined;
    const normalized = normalizeJsonFieldValue(current, hasField, field);
    if (normalized.set) {
      if (!copy) copy = { ...value };
      copy[field.name] = normalized.value;
    }
  }
  return (copy ?? value) as T;
}

function normalizeRecords<T>(entity: StorageEntity, values: unknown): T[] {
  if (!Array.isArray(values)) return [];
  return values.map((item) => normalizeRecord<T>(entity, item));
}

function invalidateStorageManagedAssetKinds(kinds: readonly StorageManagedAssetKind[] | undefined): void {
  if (!kinds || kinds.length === 0) return;
  for (const kind of kinds) {
    invalidateRemoteManagedAssetObjectUrls(kind);
  }
}

function invalidateWriteAssets(entity: StorageEntity, payload: Record<string, unknown>): void {
  const rules: readonly StorageInvalidationRule[] | undefined = getStorageCollectionMetadata(entity).writeInvalidation;
  if (!rules || rules.length === 0) return;
  for (const rule of rules) {
    const matched =
      !rule.whenAnyField || rule.whenAnyField.some((field) => Object.prototype.hasOwnProperty.call(payload, field));
    if (!matched) continue;
    invalidateStorageManagedAssetKinds(rule.kinds);
  }
}

function invalidateDeleteAssets(entity: StorageEntity): void {
  invalidateStorageManagedAssetKinds(getStorageCollectionMetadata(entity).deleteInvalidation);
}

function messageExtraRecord(extra: unknown): Record<string, unknown> {
  if (extra === undefined || extra === null) return {};
  if (typeof extra === "string") {
    try {
      const parsed: unknown = JSON.parse(extra);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      throw new ApiError("Message extra must be a JSON object", 400);
    }
    throw new ApiError("Message extra must be a JSON object", 400);
  }
  if (!isPlainObject(extra)) {
    throw new ApiError("Message extra must be a JSON object", 400);
  }
  return extra;
}

function chatMessageDefaults(chatId: string, value: Record<string, unknown>): Record<string, unknown> {
  const role = typeof value.role === "string" && value.role.trim() ? value.role : "user";
  const content = typeof value.content === "string" ? value.content : "";
  const extra = {
    displayText: null,
    isGenerated: role !== "user",
    tokenCount: null,
    generationInfo: null,
    ...messageExtraRecord(value.extra),
  };
  const swipes = Array.isArray(value.swipes) && value.swipes.length > 0 ? value.swipes : [{ content, extra }];
  const rawActiveSwipe =
    typeof value.activeSwipeIndex === "number" && Number.isFinite(value.activeSwipeIndex)
      ? Math.trunc(value.activeSwipeIndex)
      : 0;
  const activeSwipeIndex = Math.max(0, Math.min(rawActiveSwipe, Math.max(0, swipes.length - 1)));

  return {
    ...value,
    chatId,
    role,
    content,
    extra,
    swipes,
    activeSwipeIndex,
  };
}

function collapseSwipeBlankLines(swipes: unknown): unknown {
  if (!Array.isArray(swipes)) return swipes;
  return swipes.map((swipe) => {
    if (!isPlainObject(swipe) || typeof swipe.content !== "string") return swipe;
    return {
      ...swipe,
      content: collapseExcessBlankLines(swipe.content),
    };
  });
}

function inlineImageDataUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return /^data:image\//i.test(trimmed) ? trimmed : null;
}

function normalizePromptPresetBundle<T>(value: unknown): T | null {
  if (!isPlainObject(value)) return (value ?? null) as T | null;
  return {
    ...value,
    ...(value.preset !== undefined ? { preset: normalizeRecord("prompts", value.preset) } : {}),
    ...(Array.isArray(value.sections) ? { sections: normalizeRecords("prompt-sections", value.sections) } : {}),
    ...(Array.isArray(value.groups) ? { groups: normalizeRecords("prompt-groups", value.groups) } : {}),
    ...(Array.isArray(value.choiceBlocks)
      ? { choiceBlocks: normalizeRecords("prompt-variables", value.choiceBlocks) }
      : {}),
  } as T;
}

async function list<T = unknown>(entity: StorageEntity, options?: StorageListOptions): Promise<T[]> {
  const rows = await invokeTauri<unknown[]>("storage_list", { entity, options: options ?? null });
  return normalizeRecords<T>(entity, rows);
}

async function get<T = unknown>(entity: StorageEntity, id: string, options?: StorageReadOptions): Promise<T | null> {
  const row = await invokeTauri<unknown>("storage_get", { entity, id, options: options ?? null });
  if (row === null || row === undefined) return null;
  return normalizeRecord<T>(entity, row);
}

async function create<T = unknown>(entity: StorageEntity, value: Record<string, unknown>): Promise<T> {
  const created = await invokeTauri<unknown>("storage_create", { entity, value }, { timeoutMs: null });
  invalidateWriteAssets(entity, value);
  return normalizeRecord<T>(entity, created);
}

async function update<T = unknown>(entity: StorageEntity, id: string, patch: Record<string, unknown>): Promise<T> {
  const updated = await invokeTauri<unknown>("storage_update", { entity, id, patch }, { timeoutMs: null });
  invalidateWriteAssets(entity, patch);
  return normalizeRecord<T>(entity, updated);
}

async function remove(entity: StorageEntity, id: string, options?: StorageDeleteOptions): Promise<StorageDeleteResult> {
  const args: Record<string, unknown> = { entity, id };
  if (options?.force !== undefined) args.force = options.force;
  if (options?.deleteMemories !== undefined) args.deleteMemories = options.deleteMemories;
  const result = await invokeTauri<StorageDeleteResult>("storage_delete", args, { timeoutMs: null });
  invalidateDeleteAssets(entity);
  return result;
}

async function listChatMessages<T = unknown>(chatId: string, options?: ChatMessageListOptions): Promise<T[]> {
  const { role, characterId, ...rest } = options ?? {};
  const filters: Record<string, unknown> = { chatId };
  if (role !== undefined) filters.role = role;
  if (characterId !== undefined) filters.characterId = characterId;
  return list<T>("messages", { ...rest, filters } as StorageListOptions);
}

async function getChatMessage<T = unknown>(messageId: string, options?: ChatMessageReadOptions): Promise<T | null> {
  return get<T>("messages", messageId, options);
}

async function createChatMessage<T = unknown>(chatId: string, value: Record<string, unknown>): Promise<T> {
  return create<T>("messages", chatMessageDefaults(chatId, value));
}

async function updateChatMessage<T = unknown>(messageId: string, patch: Record<string, unknown>): Promise<T> {
  const nextPatch: Record<string, unknown> = { ...patch };
  if (Object.prototype.hasOwnProperty.call(nextPatch, "extra")) {
    nextPatch.extra = messageExtraRecord(nextPatch.extra);
  }
  if (typeof nextPatch.content === "string") {
    nextPatch.content = collapseExcessBlankLines(nextPatch.content);
  }
  if (Array.isArray(nextPatch.swipes)) {
    nextPatch.swipes = collapseSwipeBlankLines(nextPatch.swipes);
  }
  return update<T>("messages", messageId, nextPatch);
}

async function updateChatMessageContentIfUnchanged<T = unknown>(
  chatId: string,
  messageId: string,
  expectedContent: string,
  content: string,
): Promise<{ updated: boolean; message?: T }> {
  const result = await invokeTauri<{ updated: boolean; message?: unknown }>(
    "chat_message_update_content_if_unchanged",
    {
      chatId,
      messageId,
      expectedContent,
      content: collapseExcessBlankLines(content),
    },
    { timeoutMs: null },
  );
  return {
    updated: Boolean(result?.updated),
    ...(result?.message !== undefined ? { message: normalizeRecord<T>("messages", result.message) } : {}),
  };
}

async function deleteChatMessage(messageId: string): Promise<{ deleted: boolean }> {
  return remove("messages", messageId);
}

async function bulkDeleteChatMessages(chatId: string, messageIds: string[]): Promise<{ deleted: number }> {
  return invokeTauri<{ deleted: number }>("chat_messages_bulk_delete", { chatId, messageIds }, { timeoutMs: null });
}

async function patchChatMessageExtra<T = unknown>(messageId: string, patch: Record<string, unknown>): Promise<T> {
  const existing = await storageApi.get<Record<string, unknown>>("messages", messageId, { fields: ["extra"] });
  if (!existing) {
    throw new ApiError(`Message ${messageId} not found`, 404);
  }
  const mergedExtra = {
    ...messageExtraRecord(existing.extra),
    ...messageExtraRecord(patch),
  };
  return update<T>("messages", messageId, { extra: mergedExtra });
}

async function resolveImageAttachmentDataUrl(attachment: StorageImageAttachmentReference): Promise<string | null> {
  const directInline =
    inlineImageDataUrl(attachment.data) ??
    inlineImageDataUrl(attachment.url) ??
    inlineImageDataUrl(attachment.imageUrl);
  if (directInline) return directInline;

  let resolvedUrl: string | null = null;

  if (attachment.galleryId?.trim()) {
    const galleryItem = await storageApi.get<Record<string, unknown>>("gallery", attachment.galleryId.trim());
    if (galleryItem) {
      const galleryInline =
        inlineImageDataUrl(typeof galleryItem.data === "string" ? galleryItem.data : null) ??
        inlineImageDataUrl(typeof galleryItem.url === "string" ? galleryItem.url : null) ??
        inlineImageDataUrl(typeof galleryItem.imageUrl === "string" ? galleryItem.imageUrl : null);
      if (galleryInline) return galleryInline;

      const galleryFilename = typeof galleryItem.filename === "string" ? galleryItem.filename : null;
      const galleryFilePath = typeof galleryItem.filePath === "string" ? galleryItem.filePath : null;
      resolvedUrl =
        (await resolveGalleryFileUrl(galleryFilename, galleryFilePath).catch(() => null)) ??
        (typeof galleryItem.url === "string" && galleryItem.url.trim() ? galleryItem.url.trim() : null);
    }
  }

  if (!resolvedUrl) {
    const candidate = attachment.url?.trim() || attachment.imageUrl?.trim() || null;
    if (candidate) {
      resolvedUrl = candidate;
    } else if (attachment.filename || attachment.name || attachment.filePath) {
      resolvedUrl = await resolveGalleryFileUrl(attachment.filename ?? attachment.name, attachment.filePath).catch(
        () => null,
      );
    }
  }

  if (!resolvedUrl) return null;
  const resolvedInline = inlineImageDataUrl(resolvedUrl);
  if (resolvedInline) return resolvedInline;

  const binary = await invokeTauri<{ base64?: unknown; mimeType?: unknown }>("load_url_binary", {
    url: resolvedUrl,
    fallbackMime: "image/png",
  });
  if (typeof binary?.base64 !== "string" || !binary.base64) return null;
  const mimeType = typeof binary.mimeType === "string" && binary.mimeType.trim() ? binary.mimeType.trim() : "image/png";
  return `data:${mimeType};base64,${binary.base64}`;
}

async function evictPromptSnapshots(chatId: string, keepLast?: number): Promise<{ evicted: number }> {
  return invokeTauri<{ evicted: number }>(
    "chat_evict_prompt_snapshots",
    { chatId, ...(keepLast !== undefined ? { keepLast } : {}) },
    { timeoutMs: null },
  );
}

async function addChatMessageSwipe<T = unknown>(
  chatId: string,
  messageId: string,
  content: string,
  options?: AddChatMessageSwipeOptions,
): Promise<T> {
  const body: Record<string, unknown> = { content };
  if (options?.extra !== undefined) body.extra = messageExtraRecord(options.extra);
  if (options?.activate !== undefined) body.activate = options.activate;
  if (options?.characterId !== undefined) body.characterId = options.characterId;
  const result = await invokeTauri<unknown>("chat_message_add_swipe", { chatId, messageId, body }, { timeoutMs: null });
  return normalizeRecord<T>("messages", result);
}

async function deleteChatMessageSwipe<T = unknown>(chatId: string, messageId: string, index: number): Promise<T> {
  const result = await invokeTauri<unknown>("chat_message_delete_swipe", {
    chatId,
    messageId,
    index: String(index),
  });
  return normalizeRecord<T>("messages", result);
}

async function setChatMessageActiveSwipe<T = unknown>(chatId: string, messageId: string, index: number): Promise<T> {
  const result = await invokeTauri<unknown>(
    "chat_message_set_active_swipe",
    { chatId, messageId, index },
    { timeoutMs: null },
  );
  return normalizeRecord<T>("messages", result);
}

async function patchChatMetadata<T = unknown>(chatId: string, patch: Record<string, unknown>): Promise<T> {
  return update<T>("chats", chatId, { metadata: patch });
}

async function updateChatIfUnchanged<T = unknown>(
  chatId: string,
  expected: Record<string, unknown>,
  patch: Record<string, unknown>,
): Promise<{ updated: boolean; chat: T }> {
  const response = await invokeTauri<unknown>(
    "chat_update_if_unchanged",
    { chatId, expected, patch },
    { timeoutMs: null },
  );
  if (
    !isPlainObject(response) ||
    typeof response.updated !== "boolean" ||
    !isPlainObject(response.chat) ||
    response.chat.id !== chatId
  ) {
    throw new ApiError("Invalid conditional chat update response", 500, response);
  }
  return {
    updated: response.updated,
    chat: normalizeRecord<T>("chats", response.chat),
  };
}

async function patchChatSummaries<T = unknown>(chatId: string, patch: ChatSummaryMapsPatch): Promise<T> {
  const result = await invokeTauri<unknown>("chat_summary_maps_patch", { chatId, patch }, { timeoutMs: null });
  return normalizeRecord<T>("chats", result);
}

async function updateAppSettingsIfUnchanged<T = Record<string, unknown>>(
  id: string,
  expectedValue: unknown,
  value: unknown,
): Promise<{ updated: boolean; record: T }> {
  const response = await invokeTauri<unknown>(
    "app_settings_update_if_unchanged",
    { id, expectedValue, value },
    { timeoutMs: null },
  );
  if (
    !isPlainObject(response) ||
    typeof response.updated !== "boolean" ||
    !isPlainObject(response.record) ||
    response.record.id !== id
  ) {
    throw new ApiError("Invalid conditional settings update response", 500, response);
  }
  return {
    updated: response.updated,
    record: normalizeRecord<T>("app-settings", response.record),
  };
}

export const chatTranscriptStorageApi: ChatTranscriptPort = {
  listChatMessages,
  getChatMessage,
  createChatMessage,
  updateChatMessage,
  updateChatMessageContentIfUnchanged,
  deleteChatMessage,
  bulkDeleteChatMessages,
  patchChatMessageExtra,
  resolveImageAttachmentDataUrl,
  evictPromptSnapshots,
  addChatMessageSwipe,
  deleteChatMessageSwipe,
  setChatMessageActiveSwipe,
};

export const chatMetadataStorageApi: ChatMetadataPort = {
  patchChatMetadata,
  updateChatIfUnchanged,
  patchChatSummaries,
};

export const storageApi: StorageGateway = {
  list,
  get,
  create,
  update,
  delete: remove,
  ...chatTranscriptStorageApi,
  ...chatMetadataStorageApi,
  listSiblingConversationContext: <T = SiblingConversationContextRecord>(query: SiblingConversationContextQuery) =>
    invokeTauri<T[]>("chat_sibling_conversation_context", { body: query }),
  updateAppSettingsIfUnchanged,
  backgroundJobs: backgroundJobsApi,
  acquireMemoryCaptureWorker: memoryCaptureApi.acquireWorker,
  releaseMemoryCaptureWorker: memoryCaptureApi.releaseWorker,
  updateMemoryCaptureJob: memoryCaptureApi.updateJob,
  createMemoryCaptureMemory: memoryCaptureApi.createMemory,
  updateMemoryCaptureMemory: memoryCaptureApi.updateMemory,
  patchMemoryCaptureMessageExtra: memoryCaptureApi.patchMessageExtra,
  createMemory: canonicalMemoryApi.create,
  updateMemory: canonicalMemoryApi.update,
  queryMemories: canonicalMemoryApi.query,
  queryMemoriesBatch: canonicalMemoryApi.queryBatch,
  querySemanticMemories: canonicalMemoryApi.querySemantic,
  knowledgeEdgeCapabilities: canonicalMemoryApi.knowledge.capabilities,
  upsertKnowledgeEdge: canonicalMemoryApi.knowledge.upsert,
  queryKnowledgeEdges: canonicalMemoryApi.knowledge.query,
  approveKnowledgeEdge: canonicalMemoryApi.knowledge.approve,
  invalidateKnowledgeEdge: canonicalMemoryApi.knowledge.invalidate,
  queryMemoryIndex: canonicalMemoryApi.index.query,
  queryMemoryIndexBatch: canonicalMemoryApi.index.queryBatch,
  rebuildMemoryIndex: canonicalMemoryApi.index.rebuildLexical,
  memoryIndexHealth: canonicalMemoryApi.index.health,
  acquireStoryConsolidationWorker: (workerId: string, leaseId?: string) =>
    memoryCaptureApi.acquireWorker(`story:${workerId}`, leaseId),
  releaseStoryConsolidationWorker: (workerId: string, leaseId: string) =>
    memoryCaptureApi.releaseWorker(`story:${workerId}`, leaseId),
  updateStoryConsolidationJob: storyConsolidationRuntimeApi.updateJob,
  commitStoryProjection: storyConsolidationRuntimeApi.commitProjection,
  listChatMemories: <T = unknown>(chatId: string, options?: ListChatMemoriesOptions) =>
    invokeTauri<T[]>("chat_memories_list", {
      chatId,
      ...(options?.limit !== undefined ? { limit: options.limit } : {}),
      ...(options?.order !== undefined ? { order: options.order } : {}),
      ...(options?.excludeRecentMessageIds !== undefined
        ? { excludeRecentMessageIds: options.excludeRecentMessageIds }
        : {}),
      ...(options?.excludeRecentStartAt !== undefined ? { excludeRecentStartAt: options.excludeRecentStartAt } : {}),
    }),
  refreshChatMemories: <T = unknown>(chatId: string, options?: RefreshChatMemoriesOptions) =>
    invokeTauri<T>("chat_memories_refresh", {
      chatId,
      ...(options?.sourceMessageIds !== undefined ? { sourceMessageIds: options.sourceMessageIds } : {}),
    }),
  previewChatMemoryCapture: (chatId: string, sourceMessageIds: string[]) =>
    invokeTauri<ChatMemoryCapturePreview>("chat_memory_capture_preview", {
      body: { version: 1, chatId, sourceMessageIds },
    }),
  commitChatMemoryCapture: (body: CommitChatMemoryCaptureInput) =>
    invokeTauri<CommitChatMemoryCaptureResult>("chat_memory_capture_commit", { body }),
  getWorldState: async <T = unknown>(chatId: string) => {
    const chat = await storageApi.get<Record<string, unknown>>("chats", chatId);
    return (chat?.gameState as T | null | undefined) ?? null;
  },
  getTrackerSnapshot: <T = unknown>(chatId: string, target: TrackerSnapshotTargetQuery) =>
    invokeTauri<T | null>("tracker_snapshot_get", {
      chatId,
      messageId: target.messageId,
      swipeIndex: Math.max(0, Math.floor(target.swipeIndex)),
    }),
  selectTrackerSnapshot: <T = unknown>(chatId: string, query: TrackerSnapshotSelectionQuery) =>
    invokeTauri<T | null>("tracker_snapshot_select", { chatId, query }),
  saveTrackerSnapshot: <T = unknown>(chatId: string, snapshot: Record<string, unknown>) =>
    invokeTauri<T>("tracker_snapshot_save", { chatId, snapshot }, { timeoutMs: null }),
  listLorebookEntries: <T = unknown>(lorebookId: string) => list<T>("lorebook-entries", { filters: { lorebookId } }),
  listLorebookEntriesByLorebookIds: async <T = unknown>(lorebookIds: string[]) => {
    if (lorebookIds.length === 0) return [];
    const rows = await invokeTauri<unknown[]>("lorebook_entries_list_by_lorebook_ids", { lorebookIds });
    return normalizeRecords<T>("lorebook-entries", rows);
  },
  createLorebookEntries: async <T = unknown>(lorebookId: string, entries: Array<Record<string, unknown>>) => {
    const created: T[] = [];
    for (const entry of entries) {
      created.push(await create<T>("lorebook-entries", { ...entry, lorebookId }));
    }
    return created;
  },
  knowledgeSourceText: <T = unknown>(id: string) => invokeTauri<T | null>("knowledge_source_text", { id }),
  promptFull: async <T = unknown>(presetId: string) => {
    const bundle = await invokeTauri<unknown>("prompt_preset_bundle", { presetId });
    return normalizePromptPresetBundle<T>(bundle);
  },
};
