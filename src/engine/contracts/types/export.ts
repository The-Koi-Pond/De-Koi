export type ExportType =
  | "marinara_character"
  | "marinara_persona"
  | "marinara_lorebook"
  | "marinara_preset"
  | "marinara_chat"
  | "marinara_chat_preset"
  | "marinara_memory_recall"
  | "marinara_agent"
  | "marinara_theme"
  | "marinara_extension"
  | "marinara_bundle";

export interface ExportEnvelope<T = unknown> {
  type: ExportType;
  version: number;
  exportedAt: string;
  data: T;
}

export interface ChatMemoryRecallExportChunk {
  content: string;
  embedding?: number[] | null;
  messageCount: number;
  firstMessageAt: string;
  lastMessageAt: string;
  createdAt: string;
  memoryKind?: string;
  scopeType?: string;
  canonicalMemoryVersion?: number;
  scopeId?: string;
  legacySourceLane?: string;
  legacySourceId?: string;
  creationReason?: string;
  source?: string;
  target?: string;
  targetCharacterId?: string;
  targetCharacterName?: string;
  commandMemoryKey?: string;
  correctionOfMemoryId?: string;
}

export interface ChatMemoryRecallExportPayload {
  sourceChat: {
    id: string;
    name: string;
    mode: string;
    memoryCount: number;
  };
  chunks: ChatMemoryRecallExportChunk[];
}

export interface ChatMemoryRecallImportResult {
  imported: number;
  skipped: number;
  replaced: boolean;
  lexicalIndexed?: number;
}
