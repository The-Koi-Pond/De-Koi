import type { AgentContext, AgentDebugEntry, AgentResult } from "../contracts/types/agent";

type AgentRuntimeDebugEntry = Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number };

export interface AgentRuntimeDebugLogger {
  enabled: boolean;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  isLevelEnabled: (_level: string) => boolean;
  emit: (entry: AgentRuntimeDebugEntry) => void;
}

const MAX_DEBUG_STRING_CHARS = 4_000;
const MAX_DEBUG_ARRAY_ITEMS = 24;
const MAX_DEBUG_OBJECT_KEYS = 48;
const MAX_DEBUG_DEPTH = 4;

function compactDebugString(value: string): string {
  if (value.length <= MAX_DEBUG_STRING_CHARS) {
    return value;
  }
  const omitted = value.length - MAX_DEBUG_STRING_CHARS;
  return `${value.slice(0, MAX_DEBUG_STRING_CHARS)}\n\n[debug output truncated before UI dispatch: ${omitted} more characters]`;
}

function compactDebugValue(value: unknown, depth = 0, seen = new Set<object>()): unknown {
  if (typeof value === "string") {
    return compactDebugString(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (depth >= MAX_DEBUG_DEPTH) {
    return "[debug output truncated before UI dispatch: nested value]";
  }
  if (seen.has(value)) {
    return "[debug output truncated before UI dispatch: circular reference]";
  }

  seen.add(value);
  try {
    if (value instanceof Error) {
      const errorRecord: Record<string, unknown> = {
        name: compactDebugString(value.name),
        message: compactDebugString(value.message),
      };
      if (value.stack) {
        errorRecord.stack = compactDebugString(value.stack);
      }
      return errorRecord;
    }

    if (Array.isArray(value)) {
      const compactedItems = value
        .slice(0, MAX_DEBUG_ARRAY_ITEMS)
        .map((item) => compactDebugValue(item, depth + 1, seen));
      if (value.length > MAX_DEBUG_ARRAY_ITEMS) {
        const omitted = value.length - MAX_DEBUG_ARRAY_ITEMS;
        compactedItems.push(`[debug output truncated before UI dispatch: ${omitted} more items]`);
      }
      return compactedItems;
    }

    const entries = Object.entries(value as Record<string, unknown>);
    const compactedObject: Record<string, unknown> = {};
    const limit = Math.min(entries.length, MAX_DEBUG_OBJECT_KEYS);
    for (let index = 0; index < limit; index += 1) {
      const [key, entryValue] = entries[index]!;
      compactedObject[key] = compactDebugValue(entryValue, depth + 1, seen);
    }
    if (entries.length > MAX_DEBUG_OBJECT_KEYS) {
      const omitted = entries.length - MAX_DEBUG_OBJECT_KEYS;
      compactedObject.__truncated = `${omitted} more keys`;
    }
    return compactedObject;
  } finally {
    seen.delete(value);
  }
}

function noop(): void {}

export function createAgentRuntimeDebug(context: AgentContext): AgentRuntimeDebugLogger {
  const enabled = context.debugMode === true;

  if (!enabled) {
    return {
      enabled: false,
      debug: noop,
      info: noop,
      warn: noop,
      error: noop,
      isLevelEnabled: (_level: string) => false,
      emit: noop,
    };
  }

  return {
    enabled: true,
    debug: (...args: unknown[]) => {
      console.debug(...args.map((arg) => compactDebugValue(arg)));
    },
    info: (...args: unknown[]) => {
      console.info(...args.map((arg) => compactDebugValue(arg)));
    },
    warn: (...args: unknown[]) => {
      console.warn(...args.map((arg) => compactDebugValue(arg)));
    },
    error: (...args: unknown[]) => {
      console.error(...args.map((arg) => compactDebugValue(arg)));
    },
    isLevelEnabled: (_level: string) => true,
    emit: (entry: AgentRuntimeDebugEntry) => {
      if (!context.debugSink) {
        return;
      }
      const compacted: AgentDebugEntry = {
        ...entry,
        ...(typeof entry.message === "string" ? { message: compactDebugString(entry.message) } : {}),
        ...(entry.args !== undefined ? { args: compactDebugValue(entry.args) as unknown[] } : {}),
        ...(entry.results !== undefined ? { results: compactDebugValue(entry.results) as AgentResult[] } : {}),
        ...(entry.toolCall !== undefined
          ? {
              toolCall: {
                ...entry.toolCall,
                arguments: compactDebugString(entry.toolCall.arguments),
              },
            }
          : {}),
        ...(entry.toolResult !== undefined
          ? {
              toolResult: {
                ...entry.toolResult,
                result: compactDebugString(entry.toolResult.result),
              },
            }
          : {}),
        timestamp: entry.timestamp ?? Date.now(),
      };
      context.debugSink(compacted);
    },
  };
}
