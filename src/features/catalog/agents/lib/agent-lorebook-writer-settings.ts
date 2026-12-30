export const LOREBOOK_WRITE_TOOL_NAME = "save_lorebook_entry";

export interface AgentLorebookWriterEditorState {
  enabledTools: string[];
  lorebookWriteEnabled: boolean;
  writableLorebookId: string;
}

export interface AgentLorebookWriterSaveState {
  enabledTools: string[];
  lorebookWriterEnabled: boolean;
  writableLorebookId: string;
  writerSettings:
    | {
        lorebookWriteEnabled: true;
        writableLorebookId: string;
        writableLorebookIds: string[];
      }
    | Record<string, never>;
}

function normalizeToolsList(tools: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of tools) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === LOREBOOK_WRITE_TOOL_NAME || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function readTargetLorebookId(settings: Record<string, unknown>): string {
  const direct =
    typeof settings.writableLorebookId === "string"
      ? settings.writableLorebookId.trim()
      : typeof settings.targetLorebookId === "string"
        ? settings.targetLorebookId.trim()
        : "";
  if (direct) return direct;
  if (Array.isArray(settings.writableLorebookIds)) {
    const first = settings.writableLorebookIds.find(
      (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
    );
    if (first) return first.trim();
  }
  return "";
}

function parseBooleanish(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

export function normalizeAgentLorebookWriterEditorState(
  settings: Record<string, unknown>,
  fallbackEnabledTools: readonly string[],
): AgentLorebookWriterEditorState {
  const rawTools = Array.isArray(settings.enabledTools) ? settings.enabledTools : fallbackEnabledTools;
  return {
    enabledTools: normalizeToolsList(rawTools),
    lorebookWriteEnabled: parseBooleanish(settings.lorebookWriteEnabled, false),
    writableLorebookId: readTargetLorebookId(settings),
  };
}

export function buildAgentLorebookWriterSaveState({
  enabledTools,
  isEditingCustomAgent,
  lorebookWriteEnabled,
  writableLorebookId,
}: {
  enabledTools: readonly string[];
  isEditingCustomAgent: boolean;
  lorebookWriteEnabled: boolean;
  writableLorebookId: string;
}): AgentLorebookWriterSaveState {
  const cleanTools = normalizeToolsList(enabledTools);
  const trimmedLorebookId = writableLorebookId.trim();
  const lorebookWriterEnabled = Boolean(isEditingCustomAgent && lorebookWriteEnabled);

  if (!lorebookWriterEnabled) {
    return {
      enabledTools: cleanTools,
      lorebookWriterEnabled: false,
      writableLorebookId: "",
      writerSettings: {},
    };
  }

  return {
    enabledTools: [...cleanTools, LOREBOOK_WRITE_TOOL_NAME],
    lorebookWriterEnabled: true,
    writableLorebookId: trimmedLorebookId,
    writerSettings: trimmedLorebookId
      ? {
          lorebookWriteEnabled: true,
          writableLorebookId: trimmedLorebookId,
          writableLorebookIds: [trimmedLorebookId],
        }
      : {},
  };
}
