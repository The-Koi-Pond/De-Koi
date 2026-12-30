import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createAgentConfigSchema,
  updateAgentConfigSchema,
  type CreateAgentConfigInput,
} from "../../../../engine/contracts/schemas/agent.schema";
import { BUILT_IN_AGENTS, type AgentResultType } from "../../../../engine/contracts/types/agent";
import { boolish, isRecord, readNumber, readString } from "../../../../engine/generation/runtime-records";
import { agentApi } from "../../../../shared/api/agent-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { useEnabledToggleMutation } from "../../lib/use-enabled-toggle-mutation";

export const agentKeys = {
  all: ["agents"] as const,
  customRuns: (chatId: string) => ["agents", "runs", "custom", chatId] as const,
};

export interface AgentConfigRow {
  id: string;
  type: string;
  name: string;
  description: string;
  credit?: string;
  phase: string;
  enabled: boolean | string | number;
  connectionId: string | null;
  resultType?: AgentResultType | string;
  promptTemplate: string;
  settings: string;
  imagePath?: string | null;
  imageFilePath?: string | null;
  imageFilename?: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface AgentRunRow {
  id: string;
  agentConfigId: string;
  agentType: string;
  agentName: string;
  chatId: string;
  messageId: string;
  resultType: string;
  resultData: unknown;
  tokensUsed: number;
  durationMs: number;
  success: boolean;
  error: string | null;
  createdAt: string;
}

const KNOWN_RESULT_TYPES = new Set<string>([
  "game_state_update",
  "text_rewrite",
  "sprite_change",
  "echo_message",
  "quest_update",
  "image_prompt",
  "context_injection",
  "continuity_check",
  "director_event",
  "lorebook_update",
  "character_card_update",
  "prompt_review",
  "background_change",
  "character_tracker_update",
  "persona_stats_update",
  "custom_tracker_update",
  "chat_summary",
  "music_control",
  "cyoa_choices",
  "secret_plot",
]);

const BUILT_IN_OR_LEGACY_AGENT_TYPES = new Set<string>([
  ...BUILT_IN_AGENTS.map((agent) => agent.id),
  "spotify",
  "narrative-craft",
  "prose-guardian",
  "director",
  "secret-plot-driver",
]);

function stripBuiltInPrefix(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("builtin:") ? trimmed.slice("builtin:".length).trim() : trimmed;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

export function normalizeAgentRunRow(
  raw: Record<string, unknown> | null | undefined,
  configsById?: ReadonlyMap<string, AgentConfigRow>,
): AgentRunRow | null {
  if (!isRecord(raw)) return null;

  const id = readString(raw.id).trim();
  const chatId = readString(raw.chatId ?? raw.chat_id).trim();
  if (!id || !chatId) return null;

  const agentConfigId = readString(raw.agentConfigId ?? raw.agent_config_id ?? raw.agentId ?? raw.agent_id).trim();
  const resultType = readString(raw.resultType ?? raw.result_type).trim();

  const config = agentConfigId ? configsById?.get(agentConfigId) : undefined;
  let agentType = readString(raw.agentType ?? raw.agent_type).trim();
  if (!agentType && agentConfigId) {
    if (config?.type) {
      agentType = config.type.trim();
    } else if (agentConfigId.startsWith("builtin:")) {
      agentType = stripBuiltInPrefix(agentConfigId);
    }
  }
  if (!agentType) {
    const rawType = readString(raw.type).trim();
    if (rawType && !KNOWN_RESULT_TYPES.has(rawType) && rawType !== resultType) {
      agentType = rawType;
    }
  }
  if (!agentType) return null;

  const agentName = readString(raw.agentName ?? raw.agent_name).trim() || config?.name?.trim() || agentType;
  const messageId = readString(raw.messageId ?? raw.message_id).trim();
  const errorRaw = typeof raw.error === "string" ? raw.error : null;
  const rawResultData = raw.resultData ?? raw.result_data ?? raw.data ?? null;

  return {
    id,
    agentConfigId,
    agentType,
    agentName,
    chatId,
    messageId,
    resultType,
    resultData: parseMaybeJson(rawResultData),
    tokensUsed: readNumber(raw.tokensUsed ?? raw.tokens_used, 0),
    durationMs: readNumber(raw.durationMs ?? raw.duration_ms, 0),
    success: boolish(raw.success, errorRaw === null),
    error: errorRaw,
    createdAt: readString(raw.createdAt ?? raw.created_at),
  };
}

export function agentCreditLabel(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function agentEnabledFlag(value: unknown, fallback = true): boolean {
  return boolish(value, fallback);
}

export function isBuiltInOrLegacyAgentType(type: string | null | undefined): boolean {
  if (typeof type !== "string") return false;
  const normalized = stripBuiltInPrefix(type);
  return normalized.length > 0 && BUILT_IN_OR_LEGACY_AGENT_TYPES.has(normalized);
}

export function isCustomAgentConfig(config: { type?: string | null } | null | undefined): boolean {
  const type = typeof config?.type === "string" ? config.type.trim() : "";
  return type.length > 0 && !isBuiltInOrLegacyAgentType(type);
}

export function useAgentConfigs(enabled = true) {
  return useQuery({
    queryKey: agentKeys.all,
    queryFn: () => storageApi.list<AgentConfigRow>("agents"),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useCustomAgentRuns(chatId: string | null | undefined, enabled = true) {
  const qc = useQueryClient();
  const normalizedChatId = typeof chatId === "string" ? chatId.trim() : "";
  return useQuery({
    queryKey: agentKeys.customRuns(normalizedChatId),
    queryFn: async () => {
      const cachedAgents = qc.getQueryData<AgentConfigRow[]>(agentKeys.all);
      const [rows, agents] = await Promise.all([
        agentApi.listRunsForChat<Record<string, unknown>>(normalizedChatId),
        cachedAgents ? Promise.resolve(cachedAgents) : storageApi.list<AgentConfigRow>("agents"),
      ]);
      const configsById = new Map(agents.map((agent) => [agent.id, agent]));
      return rows
        .map((row) => normalizeAgentRunRow(row, configsById))
        .filter((row): row is AgentRunRow => row !== null && isCustomAgentConfig({ type: row.agentType }));
    },
    enabled: Boolean(normalizedChatId) && enabled,
    staleTime: 15_000,
  });
}

export function useUpdateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...rest }: { id: string; [key: string]: unknown }) => {
      const keys = Object.keys(rest);
      const rawPatch = keys.length === 1 && keys[0] === "data" && isRecord(rest.data) ? rest.data : rest;
      const patch = updateAgentConfigSchema.parse(rawPatch);
      return storageApi.update<AgentConfigRow>("agents", id, patch);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function useUploadAgentImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      agentType,
      image,
      filename,
    }: {
      id?: string;
      agentType?: string;
      image: string;
      filename?: string;
    }) => {
      if (id) return agentApi.uploadImage<AgentConfigRow>(id, image, filename);
      if (agentType) return agentApi.uploadImageByType<AgentConfigRow>(agentType, image, filename);
      throw new Error("An agent id or type is required to upload an image.");
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function useSetAgentEnabledByType() {
  return useEnabledToggleMutation({
    mutationKey: ["agents", "enabled"],
    queryKey: agentKeys.all,
    update: (agentType, enabled) => agentApi.patchByType(agentType, { enabled }),
    errorMessage: "Couldn't update agent state. Try again.",
  });
}

export function useCreateAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateAgentConfigInput | Record<string, unknown>) => {
      const parsed = createAgentConfigSchema.parse(data);
      return storageApi.create<AgentConfigRow>("agents", parsed);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function useUpdateAgentRunData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, resultData }: { id: string; chatId?: string; resultData: unknown }) =>
      storageApi.update("agent-runs", id, { resultData }),
    onSuccess: (_data, variables) => {
      if (variables.chatId) {
        void qc.invalidateQueries({ queryKey: agentKeys.customRuns(variables.chatId) });
        return;
      }
      void qc.invalidateQueries({ queryKey: ["agents", "runs"] });
    },
  });
}

export function useDeleteAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("agents", id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}
