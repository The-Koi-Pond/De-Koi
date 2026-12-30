import { create } from "zustand";
import type {
  AgentConfig,
  AgentDebugEntry,
  AgentResult,
  CharacterCardFieldUpdate,
} from "../../engine/contracts/types/agent";
import type { AgentFailure } from "../lib/agent-failures";

const MAX_DEBUG_STRING_LENGTH = 1_500;
const MAX_DEBUG_ARRAY_ITEMS = 20;
const MAX_DEBUG_OBJECT_KEYS = 40;
const MAX_DEBUG_LOG_ENTRIES = 80;
const MAX_LAST_RESULTS = 50;
const MAX_THOUGHT_BUBBLES = 50;
const MAX_ECHO_MESSAGES = 500;
const MAX_PENDING_CARD_UPDATES = 20;
const MAX_PENDING_LOREBOOK_UPDATES = 50;

export interface PendingCardUpdate {
  id: string;
  characterId: string;
  characterName: string;
  updates: CharacterCardFieldUpdate[];
  agentName: string;
  timestamp: number;
  runId?: string;
  updateIndexes?: number[];
}

export interface PendingLorebookUpdate {
  id: string;
  chatId: string;
  lorebookId: string;
  lorebookName: string;
  action: "create" | "update" | "delete";
  entryId: string | null;
  entryName: string;
  content: string;
  newFacts: string[];
  keys: string[];
  tag: string;
  reason: string;
  agentName: string;
  timestamp: number;
  runId?: string;
  updateIndex?: number;
}

interface ThoughtBubble {
  agentId: string;
  agentName: string;
  content: string;
  timestamp: number;
}

interface EchoMessage {
  characterName: string;
  reaction: string;
  timestamp: number;
}

interface CyoaChoice {
  label: string;
  text: string;
}

type AgentDebugEntryInput = Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number };

function compactDebugString(value: string): string {
  if (value.length <= MAX_DEBUG_STRING_LENGTH) return value;
  const remaining = value.length - MAX_DEBUG_STRING_LENGTH;
  return `${value.slice(0, MAX_DEBUG_STRING_LENGTH)}\n\n[debug output truncated: ${remaining} more characters]`;
}

function compactDebugValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return compactDebugString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= 3) return "[debug output truncated: nested value]";

  if (Array.isArray(value)) {
    const compacted = value.slice(0, MAX_DEBUG_ARRAY_ITEMS).map((item) => compactDebugValue(item, depth + 1));
    if (value.length > MAX_DEBUG_ARRAY_ITEMS) {
      compacted.push(`[debug output truncated: ${value.length - MAX_DEBUG_ARRAY_ITEMS} more items]`);
    }
    return compacted;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  const compacted: Record<string, unknown> = {};
  for (const [key, entryValue] of entries.slice(0, MAX_DEBUG_OBJECT_KEYS)) {
    compacted[key] = compactDebugValue(entryValue, depth + 1);
  }
  if (entries.length > MAX_DEBUG_OBJECT_KEYS) {
    compacted.__truncated = `${entries.length - MAX_DEBUG_OBJECT_KEYS} more keys`;
  }
  return compacted;
}

function compactAgentResult(result: AgentResult): AgentResult {
  return {
    ...result,
    data: compactDebugValue(result.data, 0),
    error: typeof result.error === "string" ? compactDebugString(result.error) : result.error,
  };
}

function compactDebugEntry(entry: AgentDebugEntryInput): AgentDebugEntry {
  const compactedArgs = entry.args
    ? [
        ...entry.args.slice(0, MAX_DEBUG_ARRAY_ITEMS).map((arg) => compactDebugValue(arg, 0)),
        ...(entry.args.length > MAX_DEBUG_ARRAY_ITEMS
          ? [`[debug output truncated: ${entry.args.length - MAX_DEBUG_ARRAY_ITEMS} more items]`]
          : []),
      ]
    : undefined;

  return {
    ...entry,
    timestamp: entry.timestamp ?? Date.now(),
    ...(entry.args !== undefined ? { args: compactedArgs } : {}),
    ...(entry.results !== undefined ? { results: entry.results.map(compactAgentResult) } : {}),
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
  };
}

interface AgentStoreState {
  activeAgents: AgentConfig[];
  lastResults: Map<string, AgentResult>;
  debugLog: AgentDebugEntry[];
  isProcessing: boolean;
  failedAgentTypes: string[];
  failedAgentFailures: AgentFailure[];
  thoughtBubbles: ThoughtBubble[];
  echoMessages: EchoMessage[];
  echoVisibleCount: number;
  echoBaseline: number;
  echoLoadedChatId: string | null;
  cyoaChoices: CyoaChoice[];
  cyoaChoicesChatId: string | null;
  pendingCardUpdates: PendingCardUpdate[];
  pendingLorebookUpdates: PendingLorebookUpdate[];

  setActiveAgents: (agents: AgentConfig[]) => void;
  addResult: (agentId: string, result: AgentResult) => void;
  clearResults: () => void;
  addDebugEntry: (entry: AgentDebugEntryInput) => void;
  addDebugEntries: (entries: AgentDebugEntryInput[]) => void;
  clearDebugLog: () => void;
  setProcessing: (processing: boolean) => void;
  setFailedAgentTypes: (types: string[]) => void;
  setFailedAgentFailures: (failures: AgentFailure[]) => void;
  addFailedAgentFailure: (failure: AgentFailure) => void;
  clearFailedAgentTypes: () => void;
  addThoughtBubble: (agentId: string, agentName: string, content: string) => void;
  dismissThoughtBubble: (index: number) => void;
  clearThoughtBubbles: () => void;
  addEchoMessage: (characterName: string, reaction: string) => void;
  setEchoMessages: (messages: EchoMessage[]) => void;
  clearEchoMessages: () => void;
  setEchoVisibleCount: (count: number) => void;
  setEchoBaseline: (baseline: number) => void;
  setEchoLoadedChatId: (chatId: string | null) => void;
  setCyoaChoices: (choices: CyoaChoice[], chatId?: string | null) => void;
  clearCyoaChoices: () => void;
  enqueuePendingCardUpdate: (update: PendingCardUpdate) => void;
  dismissPendingCardUpdate: (id: string) => void;
  clearPendingCardUpdates: () => void;
  enqueuePendingLorebookUpdate: (update: PendingLorebookUpdate) => void;
  dismissPendingLorebookUpdate: (id: string) => void;
  clearPendingLorebookUpdates: () => void;
  reset: () => void;
}

function createInitialAgentState() {
  return {
    activeAgents: [] as AgentConfig[],
    lastResults: new Map<string, AgentResult>(),
    debugLog: [] as AgentDebugEntry[],
    isProcessing: false,
    failedAgentTypes: [] as string[],
    failedAgentFailures: [] as AgentFailure[],
    thoughtBubbles: [] as ThoughtBubble[],
    echoMessages: [] as EchoMessage[],
    echoVisibleCount: 0,
    echoBaseline: 0,
    echoLoadedChatId: null as string | null,
    cyoaChoices: [] as CyoaChoice[],
    cyoaChoicesChatId: null as string | null,
    pendingCardUpdates: [] as PendingCardUpdate[],
    pendingLorebookUpdates: [] as PendingLorebookUpdate[],
  };
}

export const useAgentStore = create<AgentStoreState>()((set) => ({
  ...createInitialAgentState(),

  setActiveAgents: (agents) => set({ activeAgents: agents }),

  addResult: (agentId, result) =>
    set((state) => {
      const next = new Map(state.lastResults);
      if (next.has(agentId)) {
        next.delete(agentId);
      }
      next.set(agentId, compactAgentResult(result));
      while (next.size > MAX_LAST_RESULTS) {
        const oldestKey = next.keys().next().value;
        if (oldestKey === undefined) break;
        next.delete(oldestKey);
      }
      return { lastResults: next };
    }),

  clearResults: () => set({ lastResults: new Map() }),

  addDebugEntry: (entry) =>
    set((state) => ({
      debugLog: [...state.debugLog, compactDebugEntry(entry)].slice(-MAX_DEBUG_LOG_ENTRIES),
    })),

  addDebugEntries: (entries) =>
    set((state) => {
      if (entries.length === 0) return state;
      return {
        debugLog: [...state.debugLog, ...entries.map(compactDebugEntry)].slice(-MAX_DEBUG_LOG_ENTRIES),
      };
    }),

  clearDebugLog: () => set({ debugLog: [], lastResults: new Map() }),

  setProcessing: (processing) => set({ isProcessing: processing }),

  setFailedAgentTypes: (types) =>
    set({
      failedAgentTypes: types,
      failedAgentFailures: types.map((agentType) => ({
        agentType,
        agentName: agentType,
        error: null,
        reasonLabel: null,
      })),
    }),

  setFailedAgentFailures: (failures) =>
    set({
      failedAgentFailures: failures,
      failedAgentTypes: failures.map((failure) => failure.agentType),
    }),

  addFailedAgentFailure: (failure) =>
    set((state) => {
      const next = [
        ...state.failedAgentFailures.filter((existing) => existing.agentType !== failure.agentType),
        failure,
      ];
      return {
        failedAgentFailures: next,
        failedAgentTypes: next.map((item) => item.agentType),
      };
    }),

  clearFailedAgentTypes: () => set({ failedAgentTypes: [], failedAgentFailures: [] }),

  addThoughtBubble: (agentId, agentName, content) =>
    set((state) => {
      const timestamp = Date.now();
      const existingIndex = state.thoughtBubbles.findIndex((bubble) => bubble.agentId === agentId);
      if (existingIndex !== -1) {
        const next = [...state.thoughtBubbles];
        next[existingIndex] = { agentId, agentName, content, timestamp };
        return { thoughtBubbles: next };
      }
      return {
        thoughtBubbles: [...state.thoughtBubbles, { agentId, agentName, content, timestamp }].slice(
          -MAX_THOUGHT_BUBBLES,
        ),
      };
    }),

  dismissThoughtBubble: (index) =>
    set((state) => ({
      thoughtBubbles: state.thoughtBubbles.filter((_, i) => i !== index),
    })),

  clearThoughtBubbles: () => set({ thoughtBubbles: [] }),

  addEchoMessage: (characterName, reaction) =>
    set((state) => ({
      echoMessages: [...state.echoMessages, { characterName, reaction, timestamp: Date.now() }].slice(
        -MAX_ECHO_MESSAGES,
      ),
    })),

  setEchoMessages: (messages) => set({ echoMessages: messages.slice(-MAX_ECHO_MESSAGES) }),

  clearEchoMessages: () =>
    set({
      echoMessages: [],
      echoVisibleCount: 0,
      echoBaseline: 0,
      echoLoadedChatId: null,
    }),

  setEchoVisibleCount: (count) => set({ echoVisibleCount: count }),

  setEchoBaseline: (baseline) => set({ echoBaseline: baseline }),

  setEchoLoadedChatId: (chatId) => set({ echoLoadedChatId: chatId }),

  setCyoaChoices: (choices, chatId = null) => set({ cyoaChoices: choices, cyoaChoicesChatId: chatId }),

  clearCyoaChoices: () => set({ cyoaChoices: [], cyoaChoicesChatId: null }),

  enqueuePendingCardUpdate: (update) =>
    set((state) => ({
      pendingCardUpdates: [...state.pendingCardUpdates, update].slice(-MAX_PENDING_CARD_UPDATES),
    })),

  dismissPendingCardUpdate: (id) =>
    set((state) => ({
      pendingCardUpdates: state.pendingCardUpdates.filter((entry) => entry.id !== id),
    })),

  clearPendingCardUpdates: () => set({ pendingCardUpdates: [] }),

  enqueuePendingLorebookUpdate: (update) =>
    set((state) => ({
      pendingLorebookUpdates: [...state.pendingLorebookUpdates, update].slice(-MAX_PENDING_LOREBOOK_UPDATES),
    })),

  dismissPendingLorebookUpdate: (id) =>
    set((state) => ({
      pendingLorebookUpdates: state.pendingLorebookUpdates.filter((entry) => entry.id !== id),
    })),

  clearPendingLorebookUpdates: () => set({ pendingLorebookUpdates: [] }),

  reset: () => set(createInitialAgentState()),
}));
