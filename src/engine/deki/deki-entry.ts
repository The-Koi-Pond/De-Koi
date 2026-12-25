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

export type DekiChatAccessMode = "conversation" | "roleplay";

export type DekiChatAccessScope =
  | {
      type: "specific_chats";
      chatIds: string[];
    }
  | {
      type: "character";
      characterId?: string | null;
      characterName?: string | null;
    }
  | {
      type: "latest_character";
      characterId?: string | null;
      characterName?: string | null;
    }
  | {
      type: "mode";
      modes: DekiChatAccessMode[];
    };

export type DekiChatAccessWindow = {
  messageCount?: number | null;
};

export const DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT = 200;

export type DekiChatAccessGrant = {
  id: string;
  actionMessageId: string;
  scope: DekiChatAccessScope;
  window: DekiChatAccessWindow;
  grantedAt: string;
  expiresAt?: string | null;
};

type DekiWorkspaceToolTrace = {
  id: string;
  name: DekiWorkspaceToolName;
  status: "running" | "done" | "error";
  input?: unknown;
  output?: string | null;
  updatedAt?: number;
};

export type DekiWorkspaceTraceItem =
  | { type: "text"; content: string }
  | { type: "thinking"; content: string }
  | { type: "status"; content: string }
  | { type: "tool"; tool: DekiWorkspaceToolTrace }
  | { type: "unknown"; raw: unknown };

type DekiWorkspaceConnectionSummary = {
  id: string;
  name: string;
  provider: string;
  model: string;
};

export type DekiWorkspaceRowChange = {
  entity: string;
  id: string;
  action: "insert" | "update" | "replace" | "delete";
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** For a delete's side-effect row: what happens to it, in plain words. */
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
  /** Unclipped diff rows returned when `diffTruncated` is true so humans can inspect before approving. */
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
  journalPath?: string | null;
  createdAt: string;
  completedAt?: string | null;
};

type DekiWorkspaceUnknownHistoryEntry = {
  status: "unknown";
  raw: unknown;
  id?: string;
  createdAt?: string | null;
};

type DekiWorkspaceMalformedHistoryEntry = {
  status: "malformed";
  raw: unknown;
  reason: string;
  id?: string;
  createdAt?: string | null;
};

export type DekiWorkspaceHistoryItem =
  DekiWorkspaceHistoryEntry | DekiWorkspaceUnknownHistoryEntry | DekiWorkspaceMalformedHistoryEntry;

export type DekiWorkspaceStatus = {
  enabled: boolean;
  workspace: string | null;
  dataDir: string | null;
  tools: DekiWorkspaceToolName[];
  dataAccess: "server-managed";
  connection: DekiWorkspaceConnectionSummary | null;
  active: boolean;
  pendingApprovals: DekiWorkspacePendingApproval[];
  history: DekiWorkspaceHistoryEntry[];
  error?: string | null;
};

type DekiWorkspaceStatusEvent =
  | string
  | {
      content: string;
      kind?: "compaction_start" | "compaction_end" | "output_limit" | "retry" | "info";
      level?: "info" | "warning" | "error";
      reason?: string;
    };

export type DekiWorkspacePromptEvent =
  | { type: "token"; data: string }
  | { type: "thinking"; data: string }
  | { type: "status"; data: DekiWorkspaceStatusEvent }
  | { type: "tool_start"; data: { id?: string; name: DekiWorkspaceToolName; input?: unknown } }
  | { type: "tool_update"; data: { id?: string; name?: DekiWorkspaceToolName; output?: string } }
  | { type: "tool_end"; data: { id?: string; name?: DekiWorkspaceToolName; isError?: boolean; output?: string } }
  | { type: "approval_pending"; data: DekiWorkspacePendingApproval }
  | { type: "metadata"; data: Record<string, unknown> }
  | { type: "answer_delta"; data: string }
  | { type: "answer_reset" }
  | { type: "done"; data?: unknown }
  | { type: "error"; data: string };

export type DekiWorkspaceAbortResult = {
  status: "aborted" | "not_running";
  aborted: boolean;
  active: boolean;
  reason?: string | null;
};

export type DekiWorkspaceApprovalDecisionResult = {
  id: string;
  status: "approved" | "rejected" | "not_found";
  pendingApprovals: DekiWorkspacePendingApproval[];
  history: DekiWorkspaceHistoryEntry[];
  applied?: { entity: string; id: string; command: string };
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
  id?: string;
  name: string;
  type: string;
  size: number;
  content: string;
};

export type DekiPersonaContext = {
  id?: string | null;
  name?: string | null;
  comment?: string | null;
  description?: string | null;
  personality?: string | null;
  scenario?: string | null;
  backstory?: string | null;
  appearance?: string | null;
};

type DekiWebResearchScope = {
  type: "query";
  query: string;
  allowedDomains?: string[];
};

export type DekiWebResearchGrant = {
  id: string;
  actionMessageId: string;
  scope: DekiWebResearchScope;
  grantedAt: string;
  expiresAt?: string | null;
};

export type DekiEntryRequest = {
  sessionId: string;
  userMessage: string;
  messages: DekiMessage[];
  compactedSummary?: string | null;
  connectionId?: string | null;
  persona?: DekiPersonaContext | null;
  attachments?: DekiAttachment[];
  chatAccessGrants?: DekiChatAccessGrant[];
  webResearchGrants?: DekiWebResearchGrant[];
};

const DEKI_ACTION_ENTITIES = [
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
] as const;

export type DekiActionEntity = (typeof DEKI_ACTION_ENTITIES)[number];

interface DekiCampaignRequest {
  ask: string;
  heat: "none" | "fade" | "explicit";
  length: "short" | "medium" | "long";
  blind: boolean;
  limits: string[];
  /** Names of the user's own library characters to star in it. */
  characters: string[];
  /** Names of the user's own lorebooks for its world. */
  lorebooks: string[];
  focus?: "story" | "character" | "challenge";
}

const CAMPAIGN_HEATS = ["none", "fade", "explicit"] as const;
const CAMPAIGN_LENGTHS = ["short", "medium", "long"] as const;
const CAMPAIGN_FOCUSES = ["story", "character", "challenge"] as const;

function pick<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value.trim())
    ? (value.trim() as T)
    : undefined;
}

/** The campaign request the backend already checked, or null when it isn't one. */
function normalizeDekiCampaignRequest(value: unknown): DekiCampaignRequest | null {
  if (!isRecord(value)) return null;
  const ask = typeof value.ask === "string" ? value.ask.trim().slice(0, 2000) : "";
  if (!ask) return null;
  const focus = pick(value.focus, CAMPAIGN_FOCUSES);
  const names = (list: unknown) =>
    Array.isArray(list)
      ? list
          .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
          .map((name) => name.trim())
          .slice(0, 6)
      : [];
  return {
    ask,
    heat: pick(value.heat, CAMPAIGN_HEATS) ?? "fade",
    length: pick(value.length, CAMPAIGN_LENGTHS) ?? "medium",
    blind: value.blind === true,
    limits: Array.isArray(value.limits)
      ? value.limits
          .filter((limit): limit is string => typeof limit === "string" && limit.trim().length > 0)
          .map((limit) => limit.trim())
          .slice(0, 8)
      : [],
    characters: names(value.characters),
    lorebooks: names(value.lorebooks),
    ...(focus ? { focus } : {}),
  };
}

type DekiLorebookRedraftEntry = Record<string, unknown> & {
  id?: string;
};

export type DekiEntryAction =
  | {
      type: "none";
      capability: "read_only" | "workspace_agent";
      reason: string;
    }
  | {
      type: "request_web_research";
      scope: DekiWebResearchScope;
      reason: string;
      sources?: string[];
      label?: string;
    }
  | {
      /** A roleplay campaign to build; the app builds it when the user presses Build. Nothing is written before. */
      type: "start_campaign";
      campaign: DekiCampaignRequest;
      label?: string;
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
      type: "apply_lorebook_redraft";
      id?: string;
      lorebook: Record<string, unknown>;
      entries: DekiLorebookRedraftEntry[];
      label?: string;
      rationale?: string;
    }
  | {
      type: "request_chat_access";
      scope: DekiChatAccessScope;
      window?: DekiChatAccessWindow;
      label?: string;
      rationale?: string;
    };

export type DekiActionApplication = {
  status: "applied";
  appliedAt: string;
  resultId?: string | null;
};

const DEKI_DEFAULT_ACTION_REASON = "Deki-senpai returned a plain response with no pending UI approval action.";

const DEKI_DEFAULT_ACTION: DekiEntryAction = {
  type: "none",
  capability: "read_only",
  reason: DEKI_DEFAULT_ACTION_REASON,
};

export type DekiEntryResponse = {
  content: string;
  createdAt: string;
  action: DekiEntryAction;
  usage?: import("../contracts/types/chat").NormalizedTokenUsage | null;
  /** Visible command steps and narration from this turn, bounded by the runtime. */
  workspaceTrace?: DekiWorkspaceTraceItem[];
  /** Data-change approvals Deki's dry-runs created during this turn. */
  pendingApprovals?: DekiWorkspacePendingApproval[];
};

export type DekiGatewayResponse = Omit<DekiEntryResponse, "action" | "pendingApprovals"> & {
  action?: unknown;
  pendingApprovals?: DekiWorkspacePendingApproval[] | null;
};

export type DekiGateway = {
  prompt(input: DekiEntryRequest): Promise<DekiGatewayResponse>;
  /** Same turn as `prompt`, reporting live workspace events while it runs. */
  promptEvents?(
    input: DekiEntryRequest,
    onEvent: (event: DekiWorkspacePromptEvent) => void,
  ): Promise<DekiGatewayResponse>;
};

export type DekiEntryRunOptions = {
  onEvent?: (event: DekiWorkspacePromptEvent) => void;
};

export async function runDekiEntry(
  input: DekiEntryRequest,
  gateway: DekiGateway,
  options: DekiEntryRunOptions = {},
): Promise<DekiEntryResponse> {
  const request: DekiEntryRequest = {
    ...input,
    userMessage: input.userMessage.trim(),
    messages: input.messages.slice(),
    compactedSummary: input.compactedSummary ?? null,
    attachments: input.attachments ?? [],
    chatAccessGrants: input.chatAccessGrants ?? [],
    webResearchGrants: input.webResearchGrants ?? [],
    connectionId: input.connectionId ?? null,
    persona: input.persona ?? null,
  };
  const { onEvent } = options;
  const response =
    onEvent && gateway.promptEvents ? await gateway.promptEvents(request, onEvent) : await gateway.prompt(request);
  const content = typeof response.content === "string" ? response.content : "";
  if (!content.trim()) {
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

/**
 * The history row an assistant message keeps for a data change it proposed.
 * The pending approval itself lives in the runtime; the message keeps this
 * compact record so the outcome stays readable after the approval resolves or
 * expires.
 */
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

const DEKI_PERSONA_CARD_ALLOWED_FIELDS = new Set([
  "name",
  "comment",
  "description",
  "personality",
  "scenario",
  "backstory",
  "appearance",
  "tags",
]);

const DEKI_PERSONA_CARD_REQUIRED_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "backstory",
  "appearance",
] as const;

const DEKI_CHARACTER_DRAFT_ALLOWED_FIELDS = new Set(["data"]);

const DEKI_CHARACTER_DATA_ALLOWED_FIELDS = new Set([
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

const DEKI_CHARACTER_DATA_REQUIRED_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
] as const;

const DEKI_CHARACTER_EXTENSION_ALLOWED_FIELDS = new Set([
  "talkativeness",
  "fav",
  "world",
  "depth_prompt",
  "publicProfile",
  "backstory",
  "appearance",
  "marinara",
]);

function unsupportedFields(object: Record<string, unknown>, allowed: ReadonlySet<string>): string[] {
  return Object.keys(object).filter((key) => !allowed.has(key));
}

function requiredText(object: Record<string, unknown>, field: string): boolean {
  return typeof object[field] === "string" && object[field].trim().length > 0;
}

function validateKnownFields(
  object: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  owner: string,
): string | null {
  const unsupported = unsupportedFields(object, allowed);
  return unsupported.length > 0 ? `${owner} contains unsupported field(s): ${unsupported.join(", ")}.` : null;
}

function validateRequiredTextFields(
  object: Record<string, unknown>,
  fields: readonly string[],
  owner: string,
): string | null {
  const missing = fields.filter((field) => !requiredText(object, field));
  return missing.length > 0 ? `${owner} requires ${missing.join(", ")}.` : null;
}

function validateDekiPersonaPayload(payload: Record<string, unknown>, requireCompleteCard: boolean): string | null {
  const knownError = validateKnownFields(payload, DEKI_PERSONA_CARD_ALLOWED_FIELDS, "persona card");
  if (knownError) return knownError;
  if (!requireCompleteCard) return null;
  return validateRequiredTextFields(payload, DEKI_PERSONA_CARD_REQUIRED_FIELDS, "persona card");
}

function validateDekiCharacterExtensions(
  extensions: Record<string, unknown>,
  requireCompleteCard: boolean,
): string | null {
  const knownError = validateKnownFields(extensions, DEKI_CHARACTER_EXTENSION_ALLOWED_FIELDS, "character extensions");
  if (knownError) return knownError;
  if (!requireCompleteCard) return null;
  return validateRequiredTextFields(extensions, ["backstory", "appearance"], "character card");
}

function validateDekiCharacterData(data: Record<string, unknown>, requireCompleteCard: boolean): string | null {
  const knownError = validateKnownFields(data, DEKI_CHARACTER_DATA_ALLOWED_FIELDS, "character card");
  if (knownError) return knownError;
  if (requireCompleteCard) {
    const requiredError = validateRequiredTextFields(data, DEKI_CHARACTER_DATA_REQUIRED_FIELDS, "character card");
    if (requiredError) return requiredError;
    if (!Array.isArray(data.tags)) return "character card requires tags.";
  } else if ("tags" in data && !Array.isArray(data.tags)) {
    return "character card tags must be an array.";
  }
  if (!("extensions" in data)) {
    return requireCompleteCard ? "character card requires extensions.backstory and extensions.appearance." : null;
  }
  if (!isRecord(data.extensions)) return "character card extensions must be an object.";
  return validateDekiCharacterExtensions(data.extensions, requireCompleteCard);
}

function normalizeDekiCharacterPayload(
  payload: Record<string, unknown>,
  requireCompleteCard: boolean,
): Record<string, unknown> {
  if (requireCompleteCard || "data" in payload) return payload;
  return Object.keys(payload).some((key) => DEKI_CHARACTER_DATA_ALLOWED_FIELDS.has(key)) ? { data: payload } : payload;
}

function validateDekiCharacterPayload(payload: Record<string, unknown>, requireCompleteCard: boolean): string | null {
  const knownError = validateKnownFields(payload, DEKI_CHARACTER_DRAFT_ALLOWED_FIELDS, "character draft");
  if (knownError) return knownError;
  if (!("data" in payload)) return requireCompleteCard ? "character draft requires data." : null;
  if (!isRecord(payload.data)) return "character draft data must be an object.";
  return validateDekiCharacterData(payload.data, requireCompleteCard);
}

function normalizeDekiRecordActionPayload(
  entity: DekiActionEntity,
  payload: Record<string, unknown>,
  options: { requireCompleteCard: boolean },
): Record<string, unknown> {
  if (entity === "characters") return normalizeDekiCharacterPayload(payload, options.requireCompleteCard);
  return payload;
}

export function validateDekiRecordActionPayload(
  entity: DekiActionEntity,
  payload: Record<string, unknown>,
  options: { requireCompleteCard: boolean },
): string | null {
  const normalizedPayload = normalizeDekiRecordActionPayload(entity, payload, options);
  if (entity === "personas") return validateDekiPersonaPayload(normalizedPayload, options.requireCompleteCard);
  if (entity === "characters") return validateDekiCharacterPayload(normalizedPayload, options.requireCompleteCard);
  return null;
}
export function normalizeDekiEntryAction(value: unknown): DekiEntryAction {
  if (!isRecord(value)) return DEKI_DEFAULT_ACTION;
  if (value.type === "none" && (value.capability === "read_only" || value.capability === "workspace_agent")) {
    return {
      type: "none",
      capability: value.capability,
      reason: typeof value.reason === "string" && value.reason.trim() ? value.reason : DEKI_DEFAULT_ACTION_REASON,
    };
  }
  if (value.type === "apply_lorebook_redraft" && isRecord(value.lorebook) && Array.isArray(value.entries)) {
    const entries = value.entries.filter(isRecord);
    if (entries.length > 0) {
      const id = typeof value.id === "string" && value.id.trim() ? value.id.trim() : undefined;
      return {
        type: "apply_lorebook_redraft",
        ...(id ? { id } : {}),
        lorebook: value.lorebook,
        entries,
        ...(typeof value.label === "string" ? { label: value.label } : {}),
        ...(typeof value.rationale === "string" ? { rationale: value.rationale } : {}),
      };
    }
  }
  if (value.type === "create_record" && isDekiActionEntity(value.entity) && isRecord(value.draft)) {
    const payloadError = validateDekiRecordActionPayload(value.entity, value.draft, { requireCompleteCard: true });
    if (!payloadError) {
      return {
        type: "create_record",
        entity: value.entity,
        draft: value.draft,
        ...(typeof value.label === "string" ? { label: value.label } : {}),
        ...(typeof value.rationale === "string" ? { rationale: value.rationale } : {}),
      };
    }
  }
  const campaign = value.type === "start_campaign" ? normalizeDekiCampaignRequest(value.campaign) : null;
  if (campaign) {
    return {
      type: "start_campaign",
      campaign,
      ...(typeof value.label === "string" && value.label.trim() ? { label: value.label.trim() } : {}),
    };
  }
  const webResearchScope = normalizeDekiWebResearchScope(value.scope);
  if (
    value.type === "request_web_research" &&
    webResearchScope &&
    typeof value.reason === "string" &&
    value.reason.trim()
  ) {
    const sources = Array.isArray(value.sources)
      ? value.sources.filter((source): source is string => typeof source === "string" && source.trim().length > 0)
      : undefined;
    return {
      type: "request_web_research",
      scope: webResearchScope,
      reason: value.reason.trim(),
      ...(sources && sources.length > 0 ? { sources: sources.map((source) => source.trim()).slice(0, 6) } : {}),
      ...(typeof value.label === "string" && value.label.trim() ? { label: value.label.trim() } : {}),
    };
  }
  if (
    value.type === "edit_record" &&
    isDekiActionEntity(value.entity) &&
    typeof value.id === "string" &&
    value.id.trim() &&
    isRecord(value.patch)
  ) {
    const patch = normalizeDekiRecordActionPayload(value.entity, value.patch, { requireCompleteCard: false });
    const payloadError = validateDekiRecordActionPayload(value.entity, patch, { requireCompleteCard: false });
    if (!payloadError) {
      return {
        type: "edit_record",
        entity: value.entity,
        id: value.id,
        patch,
        ...(typeof value.label === "string" ? { label: value.label } : {}),
        ...(typeof value.rationale === "string" ? { rationale: value.rationale } : {}),
      };
    }
  }
  const chatAccessScope = normalizeDekiChatAccessScope(value.scope);
  if (value.type === "request_chat_access" && chatAccessScope) {
    return {
      type: "request_chat_access",
      scope: chatAccessScope,
      window: normalizeDekiChatAccessWindow(value.window),
      ...(typeof value.label === "string" ? { label: value.label } : {}),
      ...(typeof value.rationale === "string" ? { rationale: value.rationale } : {}),
    };
  }
  return DEKI_DEFAULT_ACTION;
}

function normalizeDekiWebResearchScope(value: unknown): DekiWebResearchScope | null {
  if (!isRecord(value)) return null;
  if (value.type !== "query") return null;
  const query = typeof value.query === "string" ? value.query.trim() : "";
  if (!query) return null;
  const allowedDomains = Array.isArray(value.allowedDomains)
    ? value.allowedDomains.filter((domain): domain is string => typeof domain === "string" && domain.trim().length > 0)
    : undefined;
  return {
    type: "query",
    query,
    ...(allowedDomains && allowedDomains.length > 0
      ? { allowedDomains: allowedDomains.map((domain) => domain.trim()).slice(0, 10) }
      : {}),
  };
}

function isDekiActionEntity(value: unknown): value is DekiActionEntity {
  return typeof value === "string" && DEKI_ACTION_ENTITIES.includes(value as DekiActionEntity);
}

function normalizeDekiChatAccessWindow(value: unknown): DekiChatAccessWindow {
  if (!isRecord(value)) return { messageCount: 50 };
  if ("messageCount" in value && value.messageCount === null)
    return { messageCount: DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT };
  const messageCount =
    typeof value.messageCount === "number" && Number.isFinite(value.messageCount)
      ? Math.max(1, Math.min(DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT, Math.floor(value.messageCount)))
      : 50;
  return { messageCount };
}

function normalizeDekiChatAccessScope(value: unknown): DekiChatAccessScope | null {
  if (!isRecord(value)) return null;
  if (value.type === "specific_chats") {
    const chatIds = Array.isArray(value.chatIds)
      ? value.chatIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    return chatIds.length > 0 ? { type: "specific_chats", chatIds } : null;
  }
  if (value.type === "character") {
    const characterId = typeof value.characterId === "string" ? value.characterId.trim() : "";
    const characterName = typeof value.characterName === "string" ? value.characterName.trim() : "";
    if (!characterId && !characterName) return null;
    return {
      type: "character",
      characterId: characterId || null,
      characterName: characterName || null,
    };
  }
  if (value.type === "latest_character") {
    const characterId = typeof value.characterId === "string" ? value.characterId.trim() : "";
    const characterName = typeof value.characterName === "string" ? value.characterName.trim() : "";
    if (!characterId && !characterName) return null;
    return {
      type: "latest_character",
      characterId: characterId || null,
      characterName: characterName || null,
    };
  }
  if (value.type === "mode") {
    const modes = Array.isArray(value.modes)
      ? value.modes.filter((mode): mode is DekiChatAccessMode => mode === "conversation" || mode === "roleplay")
      : [];
    return modes.length > 0 ? { type: "mode", modes } : null;
  }
  return null;
}
