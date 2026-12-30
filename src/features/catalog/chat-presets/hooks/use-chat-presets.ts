import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { StorageGateway } from "../../../../engine/capabilities/storage";
import { chatModeSchema } from "../../../../engine/contracts/schemas/chat.schema";
import {
  chatPresetSettingsSchema,
  createChatPresetSchema,
  updateChatPresetSchema,
  type CreateChatPresetInput,
  type UpdateChatPresetInput,
} from "../../../../engine/contracts/schemas/chat-preset.schema";
import type {
  Chat,
  ChatMetadata,
  ChatMode,
  RoleplayWorkflowApplicationReceipt,
} from "../../../../engine/contracts/types/chat";
import {
  CHAT_PRESET_EXCLUDED_METADATA_KEYS,
  type ChatPreset,
  type ChatPresetSettings,
} from "../../../../engine/contracts/types/chat-preset";
import type { RoleplayContinuityDirectorState } from "../../../../engine/contracts/types/roleplay-continuity-director";
import { boolish } from "../../../../engine/generation/runtime-records";
import {
  buildRoleplayWorkflowProfilePatch,
  buildRoleplayWorkflowProfileRevertPatch,
  resolveRoleplayWorkflowProfile,
  selectedLocalAssistAgentIds,
  type RoleplayWorkflowCapabilities,
  type RoleplayWorkflowProfileId,
  type RoleplayWorkflowProfilePatch,
  type RoleplayWorkflowProfileResolution,
} from "../../../../engine/modes/roleplay/workflow-profiles";
import { isRecord } from "../../../../engine/shared/value-readers";
import { chatPresetApi } from "../../../../shared/api/chat-preset-api";
import {
  roleplayContinuityDirectorApi,
  roleplayContinuityDirectorKeys,
  type RoleplayContinuityDirectorApi,
} from "../../../../shared/api/roleplay-continuity-director-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { storageCommandsApi } from "../../../../shared/api/storage-commands-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { chatKeys } from "../../chats/query-keys";
import { chatPresetKeys } from "../query-keys";

const EXCLUDED_METADATA_KEY_SET = new Set<string>(CHAT_PRESET_EXCLUDED_METADATA_KEYS);

const CHAT_PRESET_METADATA_DEFAULTS: Partial<ChatMetadata> = {
  agentOverrides: {},
  agentConnectionOverrides: {},
  agentRunIntervalOverrides: {},
  activeAgentIds: [],
  activeToolIds: [],
};

const WORKFLOW_REVERT_MAX_ATTEMPTS = 3;

const chatPresetApplicationQueues = new Map<string, Promise<void>>();

function isExcludedPresetMetadataKey(key: string): boolean {
  return EXCLUDED_METADATA_KEY_SET.has(key) || key.startsWith("scene");
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSortValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, next]) => [key, stableSortValue(next)]),
  );
}

function stableJsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(stableSortValue(left)) === JSON.stringify(stableSortValue(right));
}

function comparableWorkflowPreview(resolution: RoleplayWorkflowProfileResolution): unknown {
  const {
    connectionId: _connectionId,
    hasSourceSnapshot: _hasSourceSnapshot,
    ...comparableDirector
  } = resolution.baseline.continuityDirector;
  return {
    profileId: resolution.profileId,
    version: resolution.version,
    rows: resolution.rows,
    baseline: {
      promptPresetId: resolution.baseline.promptPresetId,
      metadata: resolution.baseline.metadata,
      continuityDirector: comparableDirector,
    },
  };
}

function workflowPreviewsMatch(
  left: RoleplayWorkflowProfileResolution,
  right: RoleplayWorkflowProfileResolution,
): boolean {
  return stableJsonEqual(comparableWorkflowPreview(left), comparableWorkflowPreview(right));
}

function expectedValuesForWorkflowPatch(chat: Chat, patch: RoleplayWorkflowProfilePatch): Record<string, unknown> {
  const expected: Record<string, unknown> = {};
  if ("promptPresetId" in patch) {
    expected.promptPresetId = chat.promptPresetId ?? null;
  }

  const currentMetadata = isRecord(chat.metadata) ? (chat.metadata as Record<string, unknown>) : {};
  const expectedMetadata: Record<string, unknown> = {};
  for (const key of Object.keys(patch.metadata)) {
    expectedMetadata[key] = currentMetadata[key] ?? null;
  }
  if ("activeAgentIds" in patch.metadata && !("enableAgents" in patch.metadata)) {
    expectedMetadata.enableAgents = currentMetadata.enableAgents ?? null;
  }
  if (Object.keys(expectedMetadata).length > 0) {
    expected.metadata = expectedMetadata;
  }

  return expected;
}

function serializeChatPresetApplication<T>(chatId: string, task: () => Promise<T>): Promise<T> {
  const previous = chatPresetApplicationQueues.get(chatId) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chatPresetApplicationQueues.set(chatId, tail);
  void tail.finally(() => {
    if (chatPresetApplicationQueues.get(chatId) === tail) {
      chatPresetApplicationQueues.delete(chatId);
    }
  });
  return run;
}

export function sanitizeChatPresetSettings(
  settings: ChatPresetSettings | Record<string, unknown> | null | undefined,
  mode?: ChatMode,
): ChatPresetSettings {
  if (!isRecord(settings)) {
    return chatPresetSettingsSchema.parse({});
  }

  const cleaned: Record<string, unknown> = {};

  if ("connectionId" in settings && settings.connectionId !== undefined) {
    cleaned.connectionId = settings.connectionId;
  }
  if (mode !== "conversation" && "promptPresetId" in settings && settings.promptPresetId !== undefined) {
    cleaned.promptPresetId = settings.promptPresetId;
  }
  if (isRecord(settings.metadata)) {
    const filteredMetadata: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(settings.metadata)) {
      if (value === undefined || isExcludedPresetMetadataKey(key)) continue;
      filteredMetadata[key] = value;
    }
    cleaned.metadata = filteredMetadata;
  }

  return chatPresetSettingsSchema.parse(cleaned);
}

export interface ChatPresetExportEnvelope {
  type: "marinara_chat_preset";
  version: 1;
  exportedAt: string;
  data: {
    name: string;
    mode: ChatMode;
    settings: ChatPresetSettings;
  };
}

export function createChatPresetExportEnvelope(preset: ChatPreset): ChatPresetExportEnvelope {
  return {
    type: "marinara_chat_preset",
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      name: preset.name,
      mode: preset.mode,
      settings: sanitizeChatPresetSettings(preset.settings, preset.mode),
    },
  };
}

export function parseChatPresetImportEnvelope(envelope: unknown): CreateChatPresetInput {
  if (!isRecord(envelope) || envelope.type !== "marinara_chat_preset" || !isRecord(envelope.data)) {
    throw new Error("Invalid chat preset export file.");
  }
  const rawName = typeof envelope.data.name === "string" ? envelope.data.name.trim().slice(0, 120) : "";
  if (!rawName) {
    throw new Error("Chat preset export is missing a valid name.");
  }
  const mode = chatModeSchema.parse(envelope.data.mode);
  const settings = sanitizeChatPresetSettings(isRecord(envelope.data.settings) ? envelope.data.settings : {}, mode);
  return createChatPresetSchema.parse({
    name: rawName,
    mode,
    settings,
  });
}

export function buildChatPresetApplicationPatch(
  preset: ChatPreset,
  chat: Pick<Chat, "mode" | "connectionId" | "promptPresetId" | "metadata">,
): {
  connectionId: string | null;
  promptPresetId: string | null;
  metadata: Partial<ChatMetadata>;
} {
  const sanitized = sanitizeChatPresetSettings(preset.settings, chat.mode);
  const presetMetadata = sanitized.metadata ?? {};
  const mergedMetadata: Partial<ChatMetadata> = {
    ...CHAT_PRESET_METADATA_DEFAULTS,
    ...presetMetadata,
    appliedChatPresetId: preset.id,
  };

  if (presetMetadata.enableAgents === undefined) {
    const activeIds = Array.isArray(mergedMetadata.activeAgentIds) ? mergedMetadata.activeAgentIds : [];
    mergedMetadata.enableAgents = activeIds.length > 0;
  }

  const connectionId = sanitized.connectionId !== undefined ? sanitized.connectionId : (chat.connectionId ?? null);
  const promptPresetId =
    chat.mode === "conversation"
      ? null
      : sanitized.promptPresetId !== undefined
        ? sanitized.promptPresetId
        : (chat.promptPresetId ?? null);

  return {
    connectionId,
    promptPresetId,
    metadata: mergedMetadata,
  };
}

async function applyChatPresetToChat(presetId: string, chatId: string): Promise<Chat> {
  return serializeChatPresetApplication(chatId, async () => {
    const preset = await storageApi.get<ChatPreset>("chat-presets", presetId);
    if (!preset) {
      throw new Error("Chat preset not found.");
    }
    const chat = await storageApi.get<Chat>("chats", chatId);
    if (!chat) {
      throw new Error("Chat not found.");
    }
    const patch = buildChatPresetApplicationPatch(preset, chat);
    return storageApi.update<Chat>("chats", chatId, patch as Record<string, unknown>);
  });
}

export function useChatPresets(mode?: ChatMode | null, enabled = true) {
  return useQuery({
    queryKey: chatPresetKeys.list(mode),
    queryFn: () => storageApi.list<ChatPreset>("chat-presets", mode ? { filters: { mode } } : undefined),
    enabled,
    staleTime: 2 * 60_000,
  });
}

export function useCreateChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateChatPresetInput) =>
      storageApi.create<ChatPreset>(
        "chat-presets",
        createChatPresetSchema.parse({
          ...data,
          settings: sanitizeChatPresetSettings(data.settings, data.mode),
        }),
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useUpdateChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & UpdateChatPresetInput) =>
      storageApi.update<ChatPreset>("chat-presets", id, updateChatPresetSchema.parse(data)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useSaveChatPresetSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, settings, mode }: { id: string; settings: ChatPresetSettings; mode?: ChatMode }) =>
      storageApi.update<ChatPreset>(
        "chat-presets",
        id,
        updateChatPresetSchema.parse({ settings: sanitizeChatPresetSettings(settings, mode) }),
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useDuplicateChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name?: string }) => {
      const duplicated = await storageCommandsApi.duplicate<ChatPreset>("chat-presets", id);
      const trimmedName = name?.trim().slice(0, 120);
      if (duplicated?.id && trimmedName && duplicated.name !== trimmedName) {
        return storageApi.update<ChatPreset>(
          "chat-presets",
          duplicated.id,
          updateChatPresetSchema.parse({ name: trimmedName }),
        );
      }
      return duplicated;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useSetActiveChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (presetId: string) => chatPresetApi.setActive(presetId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useDeleteChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("chat-presets", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useImportChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (envelope: unknown) =>
      storageApi.create<ChatPreset>("chat-presets", parseChatPresetImportEnvelope(envelope)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatPresetKeys.all });
    },
  });
}

export function useApplyChatPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ presetId, chatId }: { presetId: string; chatId: string }) => applyChatPresetToChat(presetId, chatId),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: chatKeys.detail(vars.chatId) });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}

export async function applyUserStarredChatPreset(
  queryClient: QueryClient,
  { mode, chatId }: { mode: ChatMode; chatId: string },
): Promise<Chat | null> {
  const presets = await queryClient.fetchQuery({
    queryKey: chatPresetKeys.list(mode),
    queryFn: () => storageApi.list<ChatPreset>("chat-presets", { filters: { mode } }),
  });
  const starred = presets.find(
    (preset) =>
      preset.mode === mode &&
      boolish(preset.isActive ?? preset.active, false) &&
      !boolish(preset.isDefault ?? preset.default, false),
  );
  if (!starred) return null;

  const updated = await applyChatPresetToChat(starred.id, chatId);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: chatKeys.detail(chatId) }),
    queryClient.invalidateQueries({ queryKey: chatKeys.list() }),
  ]);
  return updated;
}

type WorkflowStorage = Pick<StorageGateway, "get" | "updateChatIfUnchanged">;

export interface ApplyRoleplayWorkflowProfileInput {
  chatId: string;
  profileId: RoleplayWorkflowProfileId;
  preview: RoleplayWorkflowProfileResolution;
  selectedItemIds: readonly string[];
  resolveCapabilities: (chat: Chat) => Promise<RoleplayWorkflowCapabilities>;
  isLocalSidecarAssignmentReady?: (agentId: string, chat: Chat) => Promise<boolean>;
  storage?: WorkflowStorage;
  now?: () => string;
}

export type ApplyRoleplayWorkflowProfileResult =
  | {
      outcome: "stale";
      chat: Chat;
      resolution: RoleplayWorkflowProfileResolution;
    }
  | {
      outcome: "applied";
      chat: Chat;
      selectedItemIds: string[];
      omittedLocalAgentIds: string[];
      skippedLocalRoutingAgentIds: string[];
      shouldCreateContinuityPlan: boolean;
    };

export interface RevertRoleplayWorkflowProfileInput {
  chatId: string;
  storage?: WorkflowStorage;
  now?: () => string;
}

export type RevertRoleplayWorkflowProfileResult =
  | {
      outcome: "not_applied";
      chat: Chat;
      skippedConflicts: [];
    }
  | {
      outcome: "stale";
      chat: Chat;
      skippedConflicts: [];
    }
  | {
      outcome: "reverted";
      chat: Chat;
      skippedConflicts: string[];
    };

export async function applyRoleplayWorkflowProfile(
  input: ApplyRoleplayWorkflowProfileInput,
): Promise<ApplyRoleplayWorkflowProfileResult> {
  const storage = input.storage ?? storageApi;
  const now = input.now ?? (() => new Date().toISOString());

  const currentChat = await storage.get<Chat>("chats", input.chatId);
  if (!currentChat) {
    throw new Error("Chat not found.");
  }
  if (currentChat.mode !== "roleplay") {
    throw new Error("Roleplay workflow profiles can only be applied to Roleplay chats.");
  }

  const capabilities = await input.resolveCapabilities(currentChat);
  const initialResolution = resolveRoleplayWorkflowProfile(input.profileId, {
    chat: currentChat,
    capabilities,
  });
  if (!workflowPreviewsMatch(input.preview, initialResolution)) {
    return {
      outcome: "stale",
      chat: currentChat,
      resolution: initialResolution,
    };
  }

  let effectiveSelectedItemIds = [...new Set(input.selectedItemIds)];
  const omittedLocalAgentIds: string[] = [];
  const skippedLocalRoutingAgentIds: string[] = [];

  if (input.profileId === "local-assist") {
    const selectedSet = new Set(effectiveSelectedItemIds);
    const localAgentIds = selectedLocalAssistAgentIds(initialResolution, selectedSet);
    if (localAgentIds.length > 0) {
      if (!input.isLocalSidecarAssignmentReady) {
        throw new Error("Local Assist assignments require a sidecar readiness resolver.");
      }
      for (const agentId of localAgentIds) {
        const ready = await input.isLocalSidecarAssignmentReady(agentId, currentChat);
        if (ready) continue;
        const alreadyActive = initialResolution.baseline.metadata.activeAgentIds?.includes(agentId) === true;
        if (alreadyActive && !selectedSet.has(`agent:${agentId}`)) {
          selectedSet.delete(`connection:${agentId}`);
          skippedLocalRoutingAgentIds.push(agentId);
        } else {
          selectedSet.delete(`agent:${agentId}`);
          selectedSet.delete(`connection:${agentId}`);
          omittedLocalAgentIds.push(agentId);
        }
      }
      effectiveSelectedItemIds = [...selectedSet];
    }
  }

  const latestChat = await storage.get<Chat>("chats", input.chatId);
  if (!latestChat) {
    throw new Error("Chat not found.");
  }
  if (latestChat.mode !== "roleplay") {
    throw new Error("Roleplay workflow profiles can only be applied to Roleplay chats.");
  }

  const latestResolution = resolveRoleplayWorkflowProfile(input.profileId, {
    chat: latestChat,
    capabilities,
  });
  if (!workflowPreviewsMatch(input.preview, latestResolution)) {
    return {
      outcome: "stale",
      chat: latestChat,
      resolution: latestResolution,
    };
  }

  const appliedAt = now();
  const patch = buildRoleplayWorkflowProfilePatch(
    latestResolution,
    effectiveSelectedItemIds,
    appliedAt,
    latestChat.metadata?.roleplayContinuityDirector,
  );
  const finalSelected = new Set(effectiveSelectedItemIds);
  const shouldCreateContinuityPlan =
    finalSelected.has("continuity-director") &&
    !latestResolution.baseline.continuityDirector.enabled &&
    !latestResolution.baseline.continuityDirector.hasPlan;

  const updateChatIfUnchanged = storage.updateChatIfUnchanged;
  if (!updateChatIfUnchanged) {
    throw new Error("Conditional chat persistence is unavailable.");
  }

  const expected = expectedValuesForWorkflowPatch(latestChat, patch);
  const conditional = await updateChatIfUnchanged.call(
    storage,
    input.chatId,
    expected,
    patch as unknown as Record<string, unknown>,
  );

  if (!conditional.updated) {
    const staleChat = conditional.chat as Chat;
    const staleResolution = resolveRoleplayWorkflowProfile(input.profileId, {
      chat: staleChat,
      capabilities,
    });
    return {
      outcome: "stale",
      chat: staleChat,
      resolution: staleResolution,
    };
  }

  return {
    outcome: "applied",
    chat: conditional.chat as Chat,
    selectedItemIds: effectiveSelectedItemIds,
    omittedLocalAgentIds,
    skippedLocalRoutingAgentIds,
    shouldCreateContinuityPlan,
  };
}

export async function revertRoleplayWorkflowProfile(
  input: RevertRoleplayWorkflowProfileInput,
): Promise<RevertRoleplayWorkflowProfileResult> {
  const storage = input.storage ?? storageApi;
  const now = input.now ?? (() => new Date().toISOString());

  let currentChat = await storage.get<Chat>("chats", input.chatId);
  if (!currentChat) {
    throw new Error("Chat not found.");
  }

  const requestedReceipt: RoleplayWorkflowApplicationReceipt | null =
    currentChat.metadata?.roleplayWorkflowApplication ?? null;
  if (!requestedReceipt) {
    return {
      outcome: "not_applied",
      chat: currentChat,
      skippedConflicts: [],
    };
  }

  const updateChatIfUnchanged = storage.updateChatIfUnchanged;
  if (!updateChatIfUnchanged) {
    throw new Error("Conditional chat persistence is unavailable.");
  }

  for (let attempt = 0; attempt < WORKFLOW_REVERT_MAX_ATTEMPTS; attempt += 1) {
    const currentReceipt = currentChat.metadata?.roleplayWorkflowApplication ?? null;
    if (!currentReceipt) {
      return {
        outcome: "not_applied",
        chat: currentChat,
        skippedConflicts: [],
      };
    }
    if (!stableJsonEqual(requestedReceipt, currentReceipt)) {
      return {
        outcome: "stale",
        chat: currentChat,
        skippedConflicts: [],
      };
    }

    const { patch, skippedConflicts } = buildRoleplayWorkflowProfileRevertPatch(currentChat, currentReceipt, now);
    const expected = expectedValuesForWorkflowPatch(currentChat, patch);
    const conditional = await updateChatIfUnchanged.call(
      storage,
      input.chatId,
      expected,
      patch as unknown as Record<string, unknown>,
    );

    if (conditional.updated) {
      return {
        outcome: "reverted",
        chat: conditional.chat as Chat,
        skippedConflicts,
      };
    }

    currentChat = conditional.chat as Chat;
  }

  const finalReceipt = currentChat.metadata?.roleplayWorkflowApplication ?? null;
  if (!finalReceipt) {
    return {
      outcome: "not_applied",
      chat: currentChat,
      skippedConflicts: [],
    };
  }
  if (!stableJsonEqual(requestedReceipt, finalReceipt)) {
    return {
      outcome: "stale",
      chat: currentChat,
      skippedConflicts: [],
    };
  }

  throw new Error("Could not revert the workflow profile because chat settings kept changing. Try again.");
}

function invalidateWorkflowChatQueries(qc: QueryClient, chatId: string): void {
  qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
  qc.invalidateQueries({ queryKey: chatKeys.list() });
  qc.invalidateQueries({ queryKey: roleplayContinuityDirectorKeys.state(chatId) });
}

export function useApplyRoleplayWorkflowProfile(options: {
  resolveCapabilities: (chat: Chat) => Promise<RoleplayWorkflowCapabilities>;
  isLocalSidecarAssignmentReady?: (agentId: string, chat: Chat) => Promise<boolean>;
}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      chatId: string;
      profileId: RoleplayWorkflowProfileId;
      preview: RoleplayWorkflowProfileResolution;
      selectedItemIds: readonly string[];
    }) =>
      applyRoleplayWorkflowProfile({
        ...vars,
        resolveCapabilities: options.resolveCapabilities,
        isLocalSidecarAssignmentReady: options.isLocalSidecarAssignmentReady,
      }),
    onSettled: (_data, _error, vars) => {
      invalidateWorkflowChatQueries(qc, vars.chatId);
    },
  });
}

export function useCreateInitialContinuityPlan(
  api: Pick<RoleplayContinuityDirectorApi, "refresh"> = roleplayContinuityDirectorApi,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      chatId,
      expectedDirectorState,
    }: {
      chatId: string;
      expectedDirectorState: RoleplayContinuityDirectorState;
    }) => api.refresh(chatId, { initialExpectedDirectorState: expectedDirectorState }),
    onSettled: (_data, _error, vars) => {
      invalidateWorkflowChatQueries(qc, vars.chatId);
    },
  });
}

export function useRevertRoleplayWorkflowProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => revertRoleplayWorkflowProfile({ chatId }),
    onSettled: (_data, _error, chatId) => {
      invalidateWorkflowChatQueries(qc, chatId);
    },
  });
}
