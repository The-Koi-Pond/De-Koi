export type MemoryCleanupScope =
  { kind: "chat"; id: string } | { kind: "scene"; id: string } | { kind: "character"; id: string };

type MemoryCleanupStatus = "active" | "pinned" | "deleted" | "wrong" | "stale" | "superseded";

type MemoryCleanupOrigin = "automatic" | "cleanup" | "manual" | "imported" | "correction" | "command";

export interface MemoryCleanupExpectedState {
  content: string;
  status: MemoryCleanupStatus;
  updatedAt: string | null;
  pinned: boolean;
  userEdited: boolean;
}

export interface MemoryCleanupSource {
  id: string;
  scope: MemoryCleanupScope;
  content: string;
  kind: string;
  status: MemoryCleanupStatus;
  origin: MemoryCleanupOrigin;
  confidence: number | null;
  messageIds: string[];
  sourceChatIds: string[];
  createdAt: string | null;
  updatedAt: string | null;
  pinned: boolean;
  userEdited: boolean;
  automaticLineage: boolean;
  /** Has an expiry date. Cleanup leaves it alone: merging it into a lasting memory would make it permanent. */
  expires?: boolean;
  embedding?: number[];
}

export type MemoryCleanupProposalType = "discard" | "keep_one" | "combine" | "clarify" | "conflict";

export type MemoryCleanupReason =
  "Low-value memory" | "Repeated fact" | "Overlapping memories" | "Context clarification" | "Possible conflict";

export interface MemoryCleanupProposal {
  id: string;
  type: MemoryCleanupProposalType;
  /** Rows consumed by Apply. For keep_one, this excludes winnerId. */
  sourceIds: string[];
  expected: Record<string, MemoryCleanupExpectedState>;
  winnerId?: string;
  replacement?: { content: string; kind: string };
  reason: MemoryCleanupReason;
  selected: boolean;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
}

export interface MemoryCleanupPreview {
  version: 1;
  scope: MemoryCleanupScope;
  proposals: MemoryCleanupProposal[];
  beforeCount: number;
  afterCount: number;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  deferredCandidateCount: number;
}

type MemoryCleanupStore = "chat" | "canonical";

export interface MemoryCleanupTarget {
  store: MemoryCleanupStore;
  scope: MemoryCleanupScope;
}

interface MemoryCleanupApplyRequestV1 {
  version: 1;
  scope: MemoryCleanupScope;
  proposals: MemoryCleanupProposal[];
}

export interface MemoryCleanupApplyRequestV2 {
  version: 2;
  target: MemoryCleanupTarget;
  proposals: MemoryCleanupProposal[];
}

export type MemoryCleanupApplyRequest = MemoryCleanupApplyRequestV1 | MemoryCleanupApplyRequestV2;

export interface MemoryCleanupApplyResult {
  batchId: string;
  combined: number;
  clarified: number;
  discarded: number;
  superseded: number;
  created: number;
}

interface MemoryCleanupUndoRequestV1 {
  scope: MemoryCleanupScope;
  batchId: string;
}

export interface MemoryCleanupUndoRequestV2 {
  version: 2;
  target: MemoryCleanupTarget;
  batchId: string;
}

export type MemoryCleanupUndoRequest = MemoryCleanupUndoRequestV1 | MemoryCleanupUndoRequestV2;

export interface MemoryCleanupUndoResult {
  batchId: string;
  restored: number;
  inactivated: number;
}
