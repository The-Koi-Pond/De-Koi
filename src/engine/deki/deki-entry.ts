import type { NormalizedTokenUsage } from "../contracts/types/chat";
import type { CampaignFocus, CampaignHeat, CampaignLength } from "../contracts/types/roleplay-campaign";
import { isRecord } from "../shared/value-readers";

export type DekiWorkspaceToolName =
  | "read"
  | "grep"
  | "find"
  | "ls"
  | "outline"
  | "deki_data"
  | "deki_code"
  | "read_deki_library"
  | "read_deki_library_items"
  | "search_deki_code"
  | "read_deki_code_file"
  | "read_deki_chats"
  | "read_deki_chat_messages"
  | "read_deki_memories"
  | "search_deki_web"
  | "read_deki_web_page"
  | "edit_file"
  | "edit_memory";

export const DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT = 200;

export type DekiChatAccessMode = "conversation" | "roleplay" | "visual_novel" | "fanfic" | "trance";

export type DekiChatAccessScope =
  | { type: "specific_chats"; chatIds: string[] }
  | { type: "character"; characterId?: string | null; characterName?: string | null }
  | { type: "latest_character"; characterId?: string | null; characterName?: string | null }
  | { type: "mode"; modes: DekiChatAccessMode[] };

export type DekiChatAccessWindow = {
  messageCount?: number | null;
};

export type DekiChatAccessGrant = {
  id: string;
  actionMessageId?: string | null;
  scope: DekiChatAccessScope;
  window: { messageCount: number };
  grantedAt: string;
  expiresAt?: string | null;
};

export type DekiWorkspaceTraceItem =
  | { type: "text" | "thinking" | "status"; content: string }
  | {
      type: "tool";
      tool: {
        id: string;
        name: DekiWorkspaceToolName;
        status: "running" | "done" | "error";
        input?: unknown;
        output?: string | null;
        updatedAt?: number;
      };
    }
  | { type: "unknown"; raw: unknown };

export type DekiWorkspaceRowChange = {
  entity: string;
  id: string;
  action: "insert" | "update" | "replace" | "delete";
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  effect?: string;
};

export type DekiWorkspacePendingApproval = {
  id: string;
  sessionId: string;
  command: string;
  reason: string | null;
  operationHash: string;
  requestedAt: string;
  expiresAt: string;
  affectedEntities: Record<string, number>;
  affectedRows: number;
  validationStatus: "passed" | "blocked";
  diffPreview: DekiWorkspaceRowChange[];
  fullDiffPreview?: DekiWorkspaceRowChange[];
  diffTruncated: boolean;
};

export type DekiWorkspaceHistoryEntry = {
  id: string;
  sessionId: string;
  command: string;
  reason: string | null;
  status: "dry-run" | "approved" | "rejected" | "cancelled" | "timed_out" | "blocked" | "state_changed" | "failed";
  operationHash?: string;
  affectedEntities: Record<string, number>;
  affectedRows: number;
  validationStatus: "passed" | "blocked";
  journalPath: string | null;
  createdAt: string;
  completedAt?: string | null;
};

export type DekiWorkspaceHistoryItem =
  | DekiWorkspaceHistoryEntry
  | { status: "unknown"; raw: unknown; id?: string; createdAt?: string }
  | { status: "malformed"; reason: string; raw: unknown; id?: string; createdAt?: string };

export type DekiWorkspaceStatus = {
  enabled: boolean;
  workspace: string | null;
  dataDir: string | null;
  tools: DekiWorkspaceToolName[];
  dataAccess: string;
  connection: {
    id?: string | null;
    provider?: string | null;
    model?: string | null;
  } | null;
  active: boolean;
  pendingApprovals: DekiWorkspacePendingApproval[];
  history: DekiWorkspaceHistoryEntry[];
};

export type DekiWorkspacePromptEvent =
  | {
      type: "status";
      data:
        | string
        | {
            content: string;
            kind?: "compaction_start" | "compaction_end" | "output_limit" | "retry" | "info";
            level?: "info" | "warning" | "error";
          };
    }
  | {
      type: "tool_start";
      data: {
        id?: string;
        name: DekiWorkspaceToolName;
        input?: unknown;
      };
    }
  | {
      type: "tool_end";
      data: {
        id?: string;
        name?: DekiWorkspaceToolName;
        isError: boolean;
        output?: string;
      };
    }
  | { type: "answer_delta"; data: string }
  | { type: "answer_reset" }
  | { type: "approval_pending"; data: DekiWorkspacePendingApproval };

export type DekiWorkspaceAbortResult = {
  status: string;
  aborted: boolean;
  active: boolean;
  reason?: string | null;
};

export type DekiWorkspaceApprovalDecisionResult = {
  id: string;
  status: "approved" | "rejected" | "not_found";
  pendingApprovals: DekiWorkspacePendingApproval[];
  history: DekiWorkspaceHistoryEntry[];
  applied?: {
    entity: string;
    id: string;
    command: string;
  };
};

export type DekiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  action?: DekiEntryAction | null;
  actionApplication?: DekiActionApplication | null;
  workspaceTrace?: DekiWorkspaceTraceItem[];
  workspaceHistory?: DekiWorkspaceHistoryItem[];
};

export type DekiAttachment = {
  id: string;
  name: string;
  type: string;
  size: number;
  content: string;
};

export type DekiPersonaContext = {
  id: string;
  name?: string | null;
  comment?: string | null;
  description?: string | null;
  personality?: string | null;
  scenario?: string | null;
  backstory?: string | null;
  appearance?: string | null;
};

export type DekiWebResearchGrant = {
  id: string;
  actionMessageId?: string | null;
  scope: {
    type: "query";
    query: string;
    allowedDomains?: string[];
  };
  grantedAt: string;
  expiresAt?: string | null;
};

export type DekiEntryRequest = {
  sessionId?: string | null;
  userMessage: string;
  messages: DekiMessage[];
  compactedSummary?: string | null;
  connectionId?: string | null;
  persona?: DekiPersonaContext | null;
  attachments?: DekiAttachment[];
  chatAccessGrants?: DekiChatAccessGrant[];
  webResearchGrants?: DekiWebResearchGrant[];
};

export type DekiActionEntity =
  | "characters"
  | "character-groups"
  | "personas"
  | "persona-groups"
  | "lorebooks"
  | "lorebook-entries"
  | "prompts"
  | "prompt-sections"
  | "prompt-groups"
  | "prompt-variables";

export type DekiEntryAction =
  | { type: "none"; capability: "read_only" | "workspace_agent"; reason: string }
  | {
      type: "apply_lorebook_redraft";
      id?: string;
      lorebook: Record<string, unknown>;
      entries: Record<string, unknown>[];
      label?: string;
      rationale?: string;
    }
  | {
      type: "create_record";
      entity: DekiActionEntity;
      draft: Record<string, unknown>;
      label?: string;
      rationale?: string;
    }
  | {
      type: "edit_record";
      entity: DekiActionEntity;
      id: string;
      patch: Record<string, unknown>;
      label?: string;
      rationale?: string;
    }
  | {
      type: "start_campaign";
      campaign: {
        ask: string;
        heat: CampaignHeat;
        length: CampaignLength;
        blind: boolean;
        limits: string[];
        characters: string[];
        lorebooks: string[];
        focus?: CampaignFocus;
      };
      label?: string;
      rationale?: string;
    }
  | {
      type: "request_web_research";
      scope: {
        type: "query";
        query: string;
        allowedDomains?: string[];
      };
      reason: string;
      sources?: string[];
      label?: string;
    }
  | {
      type: "request_chat_access";
      scope: DekiChatAccessScope;
      window?: { messageCount: number };
      rationale?: string;
      label?: string;
    };

export type DekiActionApplication = {
  status: "applied";
  appliedAt: string;
  resultId: string | null;
};

/** @public Public return type of `runDekiEntry`. */
export type DekiEntryResponse = {
  content: string;
  createdAt: string;
  action: DekiEntryAction;
  usage?: NormalizedTokenUsage | null;
  workspaceTrace?: DekiWorkspaceTraceItem[];
  pendingApprovals?: DekiWorkspacePendingApproval[];
};

export type DekiGatewayResponse = {
  content: string;
  createdAt: string;
  action?: unknown;
  usage?: NormalizedTokenUsage | null;
  workspaceTrace?: DekiWorkspaceTraceItem[];
  pendingApprovals?: DekiWorkspacePendingApproval[];
};

export type DekiGateway = {
  prompt(request: DekiEntryRequest): Promise<DekiGatewayResponse>;
  promptEvents?(
    request: DekiEntryRequest,
    onEvent: (event: DekiWorkspacePromptEvent) => void,
  ): Promise<DekiGatewayResponse>;
};

/** @public Public options parameter of `runDekiEntry`. */
export type DekiEntryRunOptions = {
  onEvent?: (event: DekiWorkspacePromptEvent) => void;
};

const DEFAULT_DEKI_ACTION_REASON = "Deki-senpai returned a plain response with no pending UI approval action.";

const DEFAULT_DEKI_ACTION: DekiEntryAction = {
  type: "none",
  capability: "read_only",
  reason: DEFAULT_DEKI_ACTION_REASON,
};

const DEKI_ACTION_ENTITIES = new Set<DekiActionEntity>([
  "characters",
  "character-groups",
  "personas",
  "persona-groups",
  "lorebooks",
  "lorebook-entries",
  "prompts",
  "prompt-sections",
  "prompt-groups",
  "prompt-variables",
]);

const PERSONA_ALLOWED_KEYS = new Set([
  "name",
  "comment",
  "description",
  "personality",
  "scenario",
  "backstory",
  "appearance",
  "tags",
]);

const PERSONA_REQUIRED_KEYS = ["name", "description", "personality", "scenario", "backstory", "appearance"] as const;

const CHARACTER_OUTER_ALLOWED_KEYS = new Set(["data"]);

const CHARACTER_DATA_ALLOWED_KEYS = new Set([
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
  "post_history_instructions",
  "tags",
  "creator",
  "character_version",
  "alternate_greetings",
  "extensions",
  "character_book",
]);

const CHARACTER_DATA_REQUIRED_STRINGS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
] as const;

const CHARACTER_EXTENSIONS_ALLOWED_KEYS = new Set([
  "talkativeness",
  "fav",
  "world",
  "depth_prompt",
  "publicProfile",
  "backstory",
  "appearance",
  "marinara",
]);

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readStringList(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const entry of value) {
    const trimmed = readNonEmptyString(entry);
    if (!trimmed) continue;
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }
  return items;
}

function isDekiActionEntity(value: unknown): value is DekiActionEntity {
  return typeof value === "string" && DEKI_ACTION_ENTITIES.has(value as DekiActionEntity);
}

function hasAnyAllowedCharacterDataKey(payload: Record<string, unknown>): boolean {
  return Object.keys(payload).some((key) => CHARACTER_DATA_ALLOWED_KEYS.has(key));
}

function normalizeCharacterPatchPayload(payload: Record<string, unknown>): Record<string, unknown> {
  if (!("data" in payload) && hasAnyAllowedCharacterDataKey(payload)) {
    return { data: payload };
  }
  return payload;
}

function unsupportedKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>): string[] {
  return Object.keys(record).filter((key) => !allowed.has(key));
}

function validatePersonaPayload(payload: Record<string, unknown>, requireCompleteCard: boolean): string | null {
  const unknown = unsupportedKeys(payload, PERSONA_ALLOWED_KEYS);
  if (unknown.length > 0) {
    return `persona card contains unsupported field(s): ${unknown.join(", ")}`;
  }
  if ("tags" in payload && !Array.isArray(payload.tags)) {
    return "persona card requires tags to be an array";
  }
  if (requireCompleteCard) {
    const missing = PERSONA_REQUIRED_KEYS.filter((key) => !readNonEmptyString(payload[key]));
    if (missing.length > 0) {
      return `persona card requires ${missing.join(", ")}`;
    }
  }
  return null;
}

function validateCharacterPayload(payload: Record<string, unknown>, requireCompleteCard: boolean): string | null {
  const normalized = !requireCompleteCard ? normalizeCharacterPatchPayload(payload) : payload;
  const unknownOuter = unsupportedKeys(normalized, CHARACTER_OUTER_ALLOWED_KEYS);
  if (unknownOuter.length > 0) {
    return `character card contains unsupported field(s): ${unknownOuter.join(", ")}`;
  }

  const rawData = normalized.data;
  if (requireCompleteCard && !isRecord(rawData)) {
    return "character card requires data";
  }
  if (rawData === undefined) {
    return null;
  }
  if (!isRecord(rawData)) {
    return "character card requires data to be an object";
  }

  const unknownData = unsupportedKeys(rawData, CHARACTER_DATA_ALLOWED_KEYS);
  if (unknownData.length > 0) {
    return `character card contains unsupported field(s): ${unknownData.join(", ")}`;
  }

  if (requireCompleteCard) {
    const missing = CHARACTER_DATA_REQUIRED_STRINGS.filter((key) => !readNonEmptyString(rawData[key]));
    if (missing.length > 0) {
      return `character card requires ${missing.join(", ")}`;
    }
    if (!Array.isArray(rawData.tags)) {
      return "character card requires tags";
    }
    if (!isRecord(rawData.extensions)) {
      return "character card requires extensions";
    }
    const unknownExt = unsupportedKeys(rawData.extensions, CHARACTER_EXTENSIONS_ALLOWED_KEYS);
    if (unknownExt.length > 0) {
      return `character card extensions contains unsupported field(s): ${unknownExt.join(", ")}`;
    }
    const missingExt = (["backstory", "appearance"] as const).filter(
      (key) => !readNonEmptyString((rawData.extensions as Record<string, unknown>)[key]),
    );
    if (missingExt.length > 0) {
      return `character card requires extensions.${missingExt.join(", extensions.")}`;
    }
    return null;
  }

  if ("tags" in rawData && !Array.isArray(rawData.tags)) {
    return "character card requires tags to be an array";
  }
  if ("extensions" in rawData) {
    if (!isRecord(rawData.extensions)) {
      return "character card requires extensions to be an object";
    }
    const unknownExt = unsupportedKeys(rawData.extensions, CHARACTER_EXTENSIONS_ALLOWED_KEYS);
    if (unknownExt.length > 0) {
      return `character card extensions contains unsupported field(s): ${unknownExt.join(", ")}`;
    }
  }
  return null;
}

export function validateDekiRecordActionPayload(
  entity: DekiActionEntity,
  payload: Record<string, unknown>,
  options: { requireCompleteCard: boolean },
): string | null {
  if (!isRecord(payload)) {
    return `${entity} payload must be an object`;
  }
  if (entity === "personas") {
    return validatePersonaPayload(payload, options.requireCompleteCard);
  }
  if (entity === "characters") {
    return validateCharacterPayload(payload, options.requireCompleteCard);
  }
  return null;
}

function normalizeChatAccessScope(value: unknown): DekiChatAccessScope | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case "specific_chats": {
      const chatIds = Array.isArray(value.chatIds)
        ? Array.from(new Set(value.chatIds.map(readNonEmptyString).filter((id): id is string => id !== null)))
        : [];
      return chatIds.length > 0 ? { type: "specific_chats", chatIds } : null;
    }
    case "character":
    case "latest_character": {
      const characterId = readNonEmptyString(value.characterId);
      const characterName = readNonEmptyString(value.characterName);
      if (!characterId && !characterName) return null;
      return {
        type: value.type,
        characterId,
        characterName,
      };
    }
    case "mode": {
      if (!Array.isArray(value.modes)) return null;
      const modes = Array.from(
        new Set(
          value.modes
            .map((raw): DekiChatAccessMode | null => {
              if (typeof raw !== "string") return null;
              switch (raw.trim().toLowerCase()) {
                case "conversation":
                  return "conversation";
                case "roleplay":
                  return "roleplay";
                case "visual_novel":
                case "visual-novel":
                  return "visual_novel";
                case "fanfic":
                case "fic":
                case "fics":
                  return "fanfic";
                case "trance":
                case "script":
                case "scripts":
                  return "trance";
                default:
                  return null;
              }
            })
            .filter((mode): mode is DekiChatAccessMode => mode !== null),
        ),
      );
      return modes.length > 0 ? { type: "mode", modes } : null;
    }
    default:
      return null;
  }
}

function normalizeChatAccessWindow(value: unknown): { messageCount: number } {
  if (!isRecord(value) || value.messageCount === undefined) {
    return { messageCount: 50 };
  }
  if (value.messageCount === null) {
    return { messageCount: DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT };
  }
  if (typeof value.messageCount !== "number" || !Number.isFinite(value.messageCount)) {
    return { messageCount: 50 };
  }
  const clamped = Math.max(1, Math.min(DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT, Math.floor(value.messageCount)));
  return { messageCount: clamped };
}

export function normalizeDekiEntryAction(value: unknown): DekiEntryAction {
  if (!isRecord(value)) return DEFAULT_DEKI_ACTION;

  const label = readNonEmptyString(value.label);
  const rationale = readNonEmptyString(value.rationale);

  switch (value.type) {
    case "none": {
      const capability = value.capability === "workspace_agent" ? "workspace_agent" : "read_only";
      const reason = readNonEmptyString(value.reason) ?? DEFAULT_DEKI_ACTION_REASON;
      return { type: "none", capability, reason };
    }

    case "apply_lorebook_redraft": {
      if (!isRecord(value.lorebook) || !Array.isArray(value.entries)) return DEFAULT_DEKI_ACTION;
      const entries = value.entries.filter(isRecord);
      if (entries.length === 0) return DEFAULT_DEKI_ACTION;
      const id = readNonEmptyString(value.id);
      return {
        type: "apply_lorebook_redraft",
        ...(id ? { id } : {}),
        lorebook: value.lorebook,
        entries,
        ...(label ? { label } : {}),
        ...(rationale ? { rationale } : {}),
      };
    }

    case "create_record": {
      if (!isDekiActionEntity(value.entity) || !isRecord(value.draft)) return DEFAULT_DEKI_ACTION;
      if (validateDekiRecordActionPayload(value.entity, value.draft, { requireCompleteCard: true }) !== null) {
        return DEFAULT_DEKI_ACTION;
      }
      return {
        type: "create_record",
        entity: value.entity,
        draft: value.draft,
        ...(label ? { label } : {}),
        ...(rationale ? { rationale } : {}),
      };
    }

    case "edit_record": {
      const id = readNonEmptyString(value.id);
      if (!isDekiActionEntity(value.entity) || !id || !isRecord(value.patch)) return DEFAULT_DEKI_ACTION;
      const patch = value.entity === "characters" ? normalizeCharacterPatchPayload(value.patch) : value.patch;
      if (validateDekiRecordActionPayload(value.entity, patch, { requireCompleteCard: false }) !== null) {
        return DEFAULT_DEKI_ACTION;
      }
      return {
        type: "edit_record",
        entity: value.entity,
        id,
        patch,
        ...(label ? { label } : {}),
        ...(rationale ? { rationale } : {}),
      };
    }

    case "start_campaign": {
      if (!isRecord(value.campaign)) return DEFAULT_DEKI_ACTION;
      const rawAsk = readNonEmptyString(value.campaign.ask);
      if (!rawAsk) return DEFAULT_DEKI_ACTION;
      const ask = rawAsk.slice(0, 2000);
      const heat: CampaignHeat =
        value.campaign.heat === "none" || value.campaign.heat === "fade" || value.campaign.heat === "explicit"
          ? value.campaign.heat
          : "fade";
      const length: CampaignLength =
        value.campaign.length === "short" || value.campaign.length === "medium" || value.campaign.length === "long"
          ? value.campaign.length
          : "medium";
      const focus: CampaignFocus | undefined =
        value.campaign.focus === "story" || value.campaign.focus === "character" || value.campaign.focus === "challenge"
          ? value.campaign.focus
          : undefined;
      return {
        type: "start_campaign",
        campaign: {
          ask,
          heat,
          length,
          blind: value.campaign.blind === true,
          limits: readStringList(value.campaign.limits, 8),
          characters: readStringList(value.campaign.characters, 6),
          lorebooks: readStringList(value.campaign.lorebooks, 6),
          ...(focus ? { focus } : {}),
        },
        ...(label ? { label } : {}),
        ...(rationale ? { rationale } : {}),
      };
    }

    case "request_web_research": {
      if (!isRecord(value.scope) || value.scope.type !== "query") return DEFAULT_DEKI_ACTION;
      const query = readNonEmptyString(value.scope.query);
      const reason = readNonEmptyString(value.reason);
      if (!query || !reason) return DEFAULT_DEKI_ACTION;
      const allowedDomains = readStringList(value.scope.allowedDomains, 10);
      const sources = readStringList(value.sources, 6);
      return {
        type: "request_web_research",
        scope: {
          type: "query",
          query,
          ...(allowedDomains.length > 0 ? { allowedDomains } : {}),
        },
        reason,
        ...(sources.length > 0 ? { sources } : {}),
        ...(label ? { label } : {}),
      };
    }

    case "request_chat_access": {
      const scope = normalizeChatAccessScope(value.scope);
      if (!scope) return DEFAULT_DEKI_ACTION;
      return {
        type: "request_chat_access",
        scope,
        window: normalizeChatAccessWindow(value.window),
        ...(rationale ? { rationale } : {}),
        ...(label ? { label } : {}),
      };
    }

    default:
      return DEFAULT_DEKI_ACTION;
  }
}

export function dekiApprovalHistoryEntry(approval: DekiWorkspacePendingApproval): DekiWorkspaceHistoryEntry {
  return {
    id: approval.id,
    sessionId: approval.sessionId,
    command: approval.command,
    reason: approval.reason,
    status: "dry-run",
    operationHash: approval.operationHash,
    affectedEntities: approval.affectedEntities,
    affectedRows: approval.affectedRows,
    validationStatus: approval.validationStatus,
    journalPath: null,
    createdAt: approval.requestedAt,
  };
}

export async function runDekiEntry(
  input: DekiEntryRequest,
  gateway: DekiGateway,
  options: DekiEntryRunOptions = {},
): Promise<DekiEntryResponse> {
  const request: DekiEntryRequest = {
    sessionId: input.sessionId ?? null,
    userMessage: input.userMessage.trim(),
    messages: input.messages.slice(),
    compactedSummary: input.compactedSummary ?? null,
    connectionId: input.connectionId ?? null,
    persona: input.persona ?? null,
    attachments: Array.isArray(input.attachments) ? input.attachments.slice() : [],
    chatAccessGrants: Array.isArray(input.chatAccessGrants) ? input.chatAccessGrants.slice() : [],
    webResearchGrants: Array.isArray(input.webResearchGrants) ? input.webResearchGrants.slice() : [],
  };

  const response =
    options.onEvent && gateway.promptEvents
      ? await gateway.promptEvents(request, options.onEvent)
      : await gateway.prompt(request);

  const content = response.content.trim();
  if (!content) {
    throw new Error("Deki-senpai returned an empty response. Try again or select a different connection.");
  }

  return {
    ...response,
    content,
    action: normalizeDekiEntryAction(response.action),
    usage: response.usage ?? null,
    pendingApprovals: Array.isArray(response.pendingApprovals) ? response.pendingApprovals : [],
  };
}
