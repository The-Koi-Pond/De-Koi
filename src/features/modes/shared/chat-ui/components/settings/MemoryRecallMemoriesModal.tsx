import {
  AlertTriangle,
  Download,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import type { ChatMemoryChunk, ChatMemoryStatus } from "../../../../../../engine/contracts/types/chat";
import type { CanonicalMemoryRecord } from "../../../../../../engine/contracts/types/memory";
import { Modal } from "../../../../../../shared/components/ui/Modal";
import { showConfirmDialog } from "../../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { cn } from "../../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import {
  useChatMemories,
  useClearChatMemories,
  useCorrectChatMemory,
  useCreateChatMemory,
  useExportChatMemories,
  useImportChatMemories,
  useInheritedCharacterMemories,
  usePinChatMemory,
  useRepairChatMemories,
  useRestoreChatMemory,
  useSoftDeleteChatMemory,
  useUpdateChatMemory,
} from "../../../../../catalog/chats/index";
import { KnowledgeEdgeEditor } from "../../../../../catalog/knowledge";
import { MemoryMaintenanceRecovery } from "../../../../../catalog/memory-maintenance";
import { MEMORY_RECALL_CONSOLE_DESCRIPTION } from "../../lib/memory-recall-copy";
import { MemoryCaptureLogPanel } from "./MemoryCaptureLogPanel";

export type MemoryStatusFilter = "all" | ChatMemoryStatus;

export type MemoryTypeFilter =
  | "all"
  | "transcript"
  | "manual"
  | "imported"
  | "command"
  | "correction"
  | "character"
  | "scene_summary"
  | "summary"
  | "episode"
  | "scene_event";

export type MemoryScopeFilter = "all" | "current" | "imported" | "targeted";

type DisplayMemoryOwner = { kind: "local"; label: string } | { kind: "character"; characterId: string; label: string };

export interface DisplayMemory extends ChatMemoryChunk {
  owner: DisplayMemoryOwner;
  readOnly: boolean;
}

export function formatMemoryDate(value?: string | null): string {
  if (!value) return "Unknown";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

export function inheritedMemoryScopeNotice(inheritedCount: number): string | null {
  if (inheritedCount <= 0) return null;
  return "Character memories are read-only here. Open the character to edit them. Export and clear only affect memories local to this chat or scene.";
}

export function displayLocalMemory(memory: ChatMemoryChunk, chatId: string): DisplayMemory {
  return {
    ...memory,
    chatId: memory.chatId || chatId,
    owner: { kind: "local", label: "Local to this chat" },
    readOnly: false,
  };
}

export function displayInheritedMemory(
  record: CanonicalMemoryRecord,
  character: { id: string; name: string },
  chatId: string,
): DisplayMemory {
  const status: ChatMemoryStatus =
    record.status === "deleted" ? "deleted" : record.status === "superseded" ? "superseded" : "active";
  return {
    id: record.id,
    chatId,
    content: record.content,
    messageCount: record.provenance.messageIds.length,
    messageIds: record.provenance.messageIds,
    firstMessageAt: record.provenance.timestamp ?? record.createdAt,
    lastMessageAt: record.updatedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    hasEmbedding: true,
    canonicalMemoryVersion: 1,
    memoryKind: "character",
    scopeType: "character",
    scopeId: character.id,
    status,
    pinned: record.status === "pinned",
    confidence: record.confidence,
    sourceChatId: record.provenance.sourceChatId ?? null,
    targetCharacterId: character.id,
    targetCharacterName: character.name,
    owner: {
      kind: "character",
      characterId: character.id,
      label: `Inherited from ${character.name}`,
    },
    readOnly: true,
  };
}

export function memoryStatus(memory: ChatMemoryChunk): ChatMemoryStatus {
  if (memory.status === "deleted" || memory.deletedAt) return "deleted";
  if (memory.status === "wrong") return "wrong";
  if (memory.status === "superseded" || memory.supersededAt) return "superseded";
  return "active";
}

export function memoryType(memory: ChatMemoryChunk): Exclude<MemoryTypeFilter, "all"> {
  if (memory.memoryKind) return memory.memoryKind;
  if (memory.correctionOfMemoryId) return "correction";
  if (memory.commandMemoryKey) return "command";
  if (memory.sourceChatId && memory.sourceChatId !== memory.chatId) return "imported";
  if (Array.isArray(memory.messageIds)) {
    return memory.messageIds.length > 0 ? "transcript" : "manual";
  }
  return memory.messageCount > 0 ? "transcript" : "manual";
}

export function memoryScope(memory: ChatMemoryChunk): Exclude<MemoryScopeFilter, "all"> {
  if (memory.targetCharacterName || memory.targetCharacterId || memory.target) return "targeted";
  if (memory.sourceChatId && memory.sourceChatId !== memory.chatId) return "imported";
  return "current";
}

export function filterMemories<T extends ChatMemoryChunk>(
  memories: T[],
  filters: {
    query: string;
    status: MemoryStatusFilter;
    type: MemoryTypeFilter;
    scope: MemoryScopeFilter;
  },
): T[] {
  const query = filters.query.trim().toLowerCase();
  return memories.filter((memory) => {
    if (filters.status !== "all" && memoryStatus(memory) !== filters.status) return false;
    if (filters.type !== "all" && memoryType(memory) !== filters.type) return false;
    if (filters.scope !== "all" && memoryScope(memory) !== filters.scope) return false;
    if (!query) return true;

    const ownerLabel = (memory as Partial<DisplayMemory>).owner?.label ?? "";
    const haystack = [
      memory.content,
      memory.id,
      memory.commandMemoryKey ?? "",
      memory.sourceChatId ?? "",
      memory.targetCharacterName ?? "",
      memory.target ?? "",
      memory.source ?? "",
      memory.creationReason ?? "",
      ownerLabel,
    ];
    return haystack.some((field) => field.toLowerCase().includes(query));
  });
}

const STATUS_BADGE_CLASS: Record<ChatMemoryStatus, string> = {
  active: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  deleted: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  wrong: "bg-amber-500/15 text-amber-800 dark:text-amber-200",
  superseded: "bg-[var(--muted)] text-[var(--muted-foreground)]",
};

interface MemoryRecallMemoriesModalProps {
  chatId: string;
  open: boolean;
  onClose: () => void;
  memoryCaptureEnabled?: boolean;
}

export function MemoryRecallMemoriesModal({
  chatId,
  open,
  onClose,
  memoryCaptureEnabled = true,
}: MemoryRecallMemoriesModalProps) {
  const openCharacterDetail = useUIStore((state) => state.openCharacterDetail);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  const importInputRef = useRef<HTMLInputElement>(null);
  const maintenanceMenuRef = useRef<HTMLDivElement>(null);
  const newMemoryComposerId = useId();

  const memoriesQuery = useChatMemories(chatId, open);
  const inheritedQuery = useInheritedCharacterMemories(chatId, open);
  const createMemory = useCreateChatMemory(chatId);
  const updateMemory = useUpdateChatMemory(chatId);
  const softDeleteMemory = useSoftDeleteChatMemory(chatId);
  const restoreMemory = useRestoreChatMemory(chatId);
  const pinMemory = usePinChatMemory(chatId);
  const correctMemory = useCorrectChatMemory(chatId);
  const clearMemories = useClearChatMemories(chatId);
  const repairMemories = useRepairChatMemories(chatId);
  const exportMemories = useExportChatMemories(chatId);
  const importMemories = useImportChatMemories(chatId);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<MemoryStatusFilter>("active");
  const [typeFilter, setTypeFilter] = useState<MemoryTypeFilter>("all");
  const [scopeFilter, setScopeFilter] = useState<MemoryScopeFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [correctionDraft, setCorrectionDraft] = useState("");
  const [newMemoryOpen, setNewMemoryOpen] = useState(false);
  const [newMemoryDraft, setNewMemoryDraft] = useState("");
  const [maintenanceMenuOpen, setMaintenanceMenuOpen] = useState(false);

  useEffect(() => {
    setNewMemoryOpen(false);
    setNewMemoryDraft("");
    setSelectedId(null);
    setEditDraft("");
    setCorrectionDraft("");
    setMaintenanceMenuOpen(false);
  }, [chatId]);

  useEffect(() => {
    if (!maintenanceMenuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (maintenanceMenuRef.current && !maintenanceMenuRef.current.contains(event.target as Node)) {
        setMaintenanceMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [maintenanceMenuOpen]);

  const localMemories = useMemo(
    () => (memoriesQuery.data ?? []).map((memory) => displayLocalMemory(memory, chatId)),
    [chatId, memoriesQuery.data],
  );

  const inheritedMemories = useMemo(
    () =>
      (inheritedQuery.data ?? []).map((item) =>
        displayInheritedMemory(item.memory, { id: item.characterId, name: item.characterName }, chatId),
      ),
    [chatId, inheritedQuery.data],
  );

  const allMemories = useMemo(() => {
    const combined = [...localMemories, ...inheritedMemories];
    combined.sort((left, right) => {
      const pinDiff = Number(Boolean(right.pinned)) - Number(Boolean(left.pinned));
      if (pinDiff !== 0) return pinDiff;
      return String(right.updatedAt ?? right.createdAt).localeCompare(String(left.updatedAt ?? left.createdAt));
    });
    return combined;
  }, [inheritedMemories, localMemories]);

  const filteredMemories = useMemo(
    () =>
      filterMemories(allMemories, {
        query,
        status: statusFilter,
        type: typeFilter,
        scope: scopeFilter,
      }),
    [allMemories, query, scopeFilter, statusFilter, typeFilter],
  );

  const selectedMemory = useMemo(() => {
    if (selectedId) {
      const found = filteredMemories.find((memory) => memory.id === selectedId);
      if (found) return found;
    }
    return filteredMemories[0] ?? null;
  }, [filteredMemories, selectedId]);

  useEffect(() => {
    setEditDraft(selectedMemory?.content ?? "");
    setCorrectionDraft("");
  }, [selectedMemory?.id, selectedMemory?.content]);

  const stats = useMemo(() => {
    let semantic = 0;
    let lexical = 0;
    let inactive = 0;
    let totalChars = 0;
    for (const memory of allMemories) {
      const status = memoryStatus(memory);
      if (status !== "active") {
        inactive += 1;
        continue;
      }
      totalChars += memory.content.length;
      if (memory.hasEmbedding && memory.embeddingSource !== "lexical") semantic += 1;
      else lexical += 1;
    }
    return {
      total: allMemories.length,
      estimatedTokens: Math.ceil(totalChars / 4),
      semantic,
      lexical,
      inactive,
    };
  }, [allMemories]);

  const scopeNotice = inheritedMemoryScopeNotice(inheritedMemories.length);

  const recoveryTargets = useMemo(
    () => [
      { store: "chat" as const, scope: { kind: "chat" as const, id: chatId } },
      { store: "chat" as const, scope: { kind: "scene" as const, id: chatId } },
    ],
    [chatId],
  );

  const handleCreateMemory = async () => {
    const trimmed = newMemoryDraft.trim();
    if (!trimmed) return;
    const requestChatId = chatId;
    try {
      const created = await createMemory.mutateAsync(trimmed);
      if (chatIdRef.current !== requestChatId) return;
      setNewMemoryDraft("");
      setNewMemoryOpen(false);
      if (created?.id) setSelectedId(created.id);
      toast.success("Memory saved");
    } catch (error) {
      if (chatIdRef.current !== requestChatId) return;
      toast.error(toUserMessage(error, { fallback: "Couldn't save memory. Try again." }));
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedMemory || selectedMemory.readOnly) return;
    const trimmed = editDraft.trim();
    if (!trimmed || trimmed === selectedMemory.content) return;
    try {
      await updateMemory.mutateAsync({ memoryId: selectedMemory.id, content: trimmed });
      toast.success("Memory updated");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't update memory. Try again." }));
    }
  };

  const handleTogglePin = async (memory: DisplayMemory) => {
    if (memory.readOnly) return;
    try {
      await pinMemory.mutateAsync({ memoryId: memory.id, pinned: !memory.pinned });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't update pin status." }));
    }
  };

  const handleSoftDelete = async (memory: DisplayMemory) => {
    if (memory.readOnly) return;
    const confirmed = await showConfirmDialog({
      title: "Delete memory?",
      message: "Hide this memory from future recall? You can restore it later from the Deleted filter.",
      confirmLabel: "Delete memory",
      tone: "destructive",
    });
    if (!confirmed) return;
    try {
      await softDeleteMemory.mutateAsync(memory.id);
      toast.success("Memory deleted");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete memory." }));
    }
  };

  const handleRestore = async (memory: DisplayMemory) => {
    if (memory.readOnly) return;
    try {
      await restoreMemory.mutateAsync(memory.id);
      toast.success("Memory restored");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't restore memory." }));
    }
  };

  const handleCorrect = async (withReplacement: boolean) => {
    if (!selectedMemory || selectedMemory.readOnly) return;
    const replacement = withReplacement ? correctionDraft.trim() : undefined;
    if (withReplacement && !replacement) return;
    try {
      await correctMemory.mutateAsync({ memoryId: selectedMemory.id, replacementContent: replacement });
      setCorrectionDraft("");
      toast.success(withReplacement ? "Correction saved" : "Memory marked wrong");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't save correction." }));
    }
  };

  const handleExportLocal = async () => {
    if (localMemories.length === 0) return;
    try {
      await exportMemories.mutateAsync();
      toast.success("Local memories exported");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't export memories." }));
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const result = await importMemories.mutateAsync(file);
      toast.success(
        `Imported ${result.imported} memor${result.imported === 1 ? "y" : "ies"}${
          result.skipped > 0 ? ` (${result.skipped} skipped)` : ""
        }.`,
      );
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import memories." }));
    }
  };

  const handleClearLocal = async () => {
    if (localMemories.length === 0) return;
    const confirmed = await showConfirmDialog({
      title: "Clear local memories?",
      message: `Remove all ${localMemories.length} local memor${
        localMemories.length === 1 ? "y" : "ies"
      } from this chat? Inherited character memories will not be affected.`,
      confirmLabel: "Clear local memories",
      tone: "destructive",
    });
    if (!confirmed) return;
    try {
      await clearMemories.mutateAsync();
      setSelectedId(null);
      toast.success("Local memories cleared");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't clear memories." }));
    }
  };

  const handleRepairFromHistory = async () => {
    setMaintenanceMenuOpen(false);
    const confirmed = await showConfirmDialog({
      title: "Repair memories from chat history?",
      message:
        "Rebuild chat-local memory chunks deterministically from existing messages. This does not summarize memories or use AI.",
      confirmLabel: "Repair memories",
    });
    if (!confirmed) return;
    try {
      const result = await repairMemories.mutateAsync();
      toast.success(`Repaired memories (${result.rebuilt} rebuilt, ${result.reused} reused).`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't repair memories." }));
    }
  };

  const selectedStatus = selectedMemory ? memoryStatus(selectedMemory) : null;
  const selectedType = selectedMemory ? memoryType(selectedMemory) : null;
  const isCanonicalMemory = Boolean(
    selectedMemory && (selectedMemory.readOnly || selectedMemory.canonicalMemoryVersion),
  );
  const hasLocalMemories = localMemories.length > 0;

  return (
    <Modal open={open} onClose={onClose} title="Memory Console" width="max-w-6xl">
      <div className="space-y-3">
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{MEMORY_RECALL_CONSOLE_DESCRIPTION}</p>

        {scopeNotice && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
            <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" />
            <span>{scopeNotice}</span>
          </div>
        )}

        <MemoryMaintenanceRecovery
          targets={recoveryTargets}
          onChanged={async () => {
            await Promise.all([memoriesQuery.refetch?.(), inheritedQuery.refetch?.()]);
          }}
        />

        {/* Header toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted-foreground)] tabular-nums">
            <span className="font-semibold text-[var(--foreground)]">
              {stats.total.toLocaleString()} {stats.total === 1 ? "memory" : "memories"}
            </span>
            <span>~{stats.estimatedTokens.toLocaleString()} tokens</span>
            <span>
              {stats.semantic} semantic / {stats.lexical} lexical / {stats.inactive} inactive
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,.marinara"
              onChange={(event) => void handleImportFile(event)}
              className="hidden"
            />

            <button
              type="button"
              aria-expanded={newMemoryOpen}
              aria-controls={newMemoryComposerId}
              onClick={() => setNewMemoryOpen((current) => !current)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90"
            >
              <Plus size="0.75rem" />
              New memory
            </button>

            <button
              type="button"
              disabled={!hasLocalMemories || exportMemories.isPending}
              onClick={() => void handleExportLocal()}
              aria-label="Export local memories"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
              title="Export local memories"
            >
              <Upload size="0.75rem" />
              <span>Export</span>
            </button>

            <button
              type="button"
              disabled={importMemories.isPending}
              onClick={() => importInputRef.current?.click()}
              aria-label="Import memories"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
              title="Import memories"
            >
              <Download size="0.75rem" />
              <span>Import</span>
            </button>

            <div ref={maintenanceMenuRef} className="relative">
              <button
                type="button"
                aria-label="Memory maintenance actions"
                aria-expanded={maintenanceMenuOpen}
                aria-haspopup="menu"
                onClick={() => setMaintenanceMenuOpen((current) => !current)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <MoreHorizontal size="0.875rem" />
              </button>

              {maintenanceMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-20 mt-1 w-72 rounded-xl border border-[var(--border)] bg-[var(--popover)] p-2 text-[var(--popover-foreground)] shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={repairMemories.isPending}
                    onClick={() => void handleRepairFromHistory()}
                    className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
                  >
                    <Wrench size="0.8125rem" className="mt-0.5 shrink-0 text-[var(--muted-foreground)]" />
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-[var(--foreground)]">
                        Repair from chat history
                      </span>
                      <span className="mt-0.5 block text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                        Deterministic rebuild from stored messages; does not summarize memories or use AI.
                      </span>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!hasLocalMemories || clearMemories.isPending}
              onClick={() => void handleClearLocal()}
              aria-label="Clear local memories"
              title={hasLocalMemories ? "Clear local memories" : "No local memories to clear yet"}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 size="0.75rem" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {!hasLocalMemories && !memoriesQuery.isLoading && (
          <p className="text-xs text-[var(--muted-foreground)]">
            No local memories yet. Add or import one to enable export and clear.
          </p>
        )}

        {/* New memory composer */}
        {newMemoryOpen && (
          <div
            id={newMemoryComposerId}
            className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3"
          >
            <label className="block text-xs font-semibold text-[var(--foreground)]">
              Add a memory local to this chat
            </label>
            <textarea
              rows={3}
              aria-label="New chat memory"
              value={newMemoryDraft}
              onChange={(event) => setNewMemoryDraft(event.target.value)}
              placeholder="Write a fact, event, or detail to remember for this chat..."
              className="w-full resize-y rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.6875rem] text-[var(--muted-foreground)]">
                {!newMemoryDraft.trim() ? "Enter a memory before saving." : "Saved locally for this chat."}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewMemoryOpen(false);
                    setNewMemoryDraft("");
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!newMemoryDraft.trim() || createMemory.isPending}
                  onClick={() => void handleCreateMemory()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {createMemory.isPending && <Loader2 size="0.75rem" className="animate-spin" />}
                  Save memory
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Capture log */}
        <MemoryCaptureLogPanel chatId={chatId} open={open} captureEnabled={memoryCaptureEnabled} />

        {/* Master-detail layout */}
        <div className="grid min-h-[26rem] gap-3 lg:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)]">
          {/* Left column: search + filters + list */}
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3">
            <div className="relative">
              <Search
                size="0.8125rem"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
              />
              <input
                type="text"
                aria-label="Search memories"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search content, key, or source..."
                className="w-full rounded-lg bg-[var(--background)] py-1.5 pl-8 pr-3 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <select
                aria-label="Filter by scope"
                value={scopeFilter}
                onChange={(event) => setScopeFilter(event.target.value as MemoryScopeFilter)}
                className="rounded-lg bg-[var(--background)] px-2 py-1.5 text-[0.6875rem] text-[var(--foreground)] outline-none ring-1 ring-[var(--border)]"
              >
                <option value="all">All scopes</option>
                <option value="current">Current</option>
                <option value="imported">Imported</option>
                <option value="targeted">Targeted</option>
              </select>

              <select
                aria-label="Filter by type"
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value as MemoryTypeFilter)}
                className="rounded-lg bg-[var(--background)] px-2 py-1.5 text-[0.6875rem] text-[var(--foreground)] outline-none ring-1 ring-[var(--border)]"
              >
                <option value="all">All types</option>
                <option value="transcript">Transcript</option>
                <option value="manual">Manual</option>
                <option value="imported">Imported</option>
                <option value="command">Command</option>
                <option value="correction">Correction</option>
                <option value="character">Character</option>
                <option value="scene_summary">Scene summary</option>
                <option value="summary">Summary</option>
              </select>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as MemoryStatusFilter)}
                className="rounded-lg bg-[var(--background)] px-2 py-1.5 text-[0.6875rem] text-[var(--foreground)] outline-none ring-1 ring-[var(--border)]"
              >
                <option value="active">Active</option>
                <option value="all">All statuses</option>
                <option value="deleted">Deleted</option>
                <option value="wrong">Wrong</option>
                <option value="superseded">Superseded</option>
              </select>
            </div>

            <div
              role="listbox"
              aria-label="Memories"
              className="flex-1 space-y-1.5 overflow-y-auto max-h-[26rem] pr-0.5"
            >
              {memoriesQuery.isLoading || inheritedQuery.isLoading ? (
                <div className="flex items-center gap-2 px-2 py-4 text-xs text-[var(--muted-foreground)]">
                  <Loader2 size="0.875rem" className="animate-spin" />
                  <span>Loading memories...</span>
                </div>
              ) : filteredMemories.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-[var(--muted-foreground)]">
                  No memories match the current filters.
                </p>
              ) : (
                filteredMemories.map((memory) => {
                  const isSelected = selectedMemory?.id === memory.id;
                  const status = memoryStatus(memory);
                  const type = memoryType(memory);
                  return (
                    <button
                      key={`${memory.owner.kind}:${memory.id}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => setSelectedId(memory.id)}
                      className={cn(
                        "block w-full rounded-lg p-2.5 text-left transition-colors ring-1",
                        isSelected
                          ? "bg-[var(--primary)]/12 ring-[var(--primary)]/50"
                          : "bg-[var(--background)]/75 ring-[var(--border)] hover:bg-[var(--accent)]/60",
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        {memory.pinned && <Pin size="0.6875rem" className="shrink-0 text-[var(--primary)]" />}
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[0.625rem] font-medium capitalize",
                            STATUS_BADGE_CLASS[status],
                          )}
                        >
                          {status}
                        </span>
                        <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
                          {type}
                        </span>
                        <span className="ml-auto truncate text-[0.625rem] text-[var(--muted-foreground)]">
                          {memory.owner.label}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[var(--foreground)]">
                        {memory.content}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right column: detail view */}
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
            {!selectedMemory ? (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--muted-foreground)]">
                Select a memory to inspect or edit it.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedStatus && (
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold capitalize",
                          STATUS_BADGE_CLASS[selectedStatus],
                        )}
                      >
                        {selectedStatus}
                      </span>
                    )}
                    {selectedType && (
                      <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.6875rem] text-[var(--foreground)] ring-1 ring-[var(--border)]">
                        {selectedType}
                      </span>
                    )}
                    <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                      {selectedMemory.hasEmbedding && selectedMemory.embeddingSource !== "lexical"
                        ? "Semantic"
                        : "Lexical"}
                    </span>
                    <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                      {selectedMemory.owner.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedMemory.readOnly && selectedMemory.owner.kind === "character" ? (
                      <button
                        type="button"
                        onClick={() => {
                          const targetCharacterId =
                            selectedMemory.owner.kind === "character" ? selectedMemory.owner.characterId : null;
                          if (!targetCharacterId) return;
                          onClose();
                          openCharacterDetail(targetCharacterId, "memories");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
                      >
                        <ExternalLink size="0.75rem" />
                        Open character memories
                      </button>
                    ) : (
                      <>
                        {selectedStatus === "active" && (
                          <button
                            type="button"
                            disabled={pinMemory.isPending}
                            onClick={() => void handleTogglePin(selectedMemory)}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors",
                              selectedMemory.pinned
                                ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-[var(--primary)]/40"
                                : "bg-[var(--secondary)] text-[var(--foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
                            )}
                          >
                            <Pin size="0.75rem" />
                            {selectedMemory.pinned ? "Unpin" : "Pin"}
                          </button>
                        )}
                        {selectedStatus === "active" ? (
                          <button
                            type="button"
                            disabled={softDeleteMemory.isPending}
                            onClick={() => void handleSoftDelete(selectedMemory)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                          >
                            <Trash2 size="0.75rem" />
                            Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={restoreMemory.isPending}
                            onClick={() => void handleRestore(selectedMemory)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
                          >
                            <RotateCcw size="0.75rem" />
                            Restore
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Provenance */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-[var(--secondary)]/40 p-3 text-[0.6875rem] sm:grid-cols-3">
                  <div>
                    <dt className="text-[var(--muted-foreground)]">Created</dt>
                    <dd className="font-medium text-[var(--foreground)]">
                      {formatMemoryDate(selectedMemory.createdAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted-foreground)]">Scope</dt>
                    <dd className="font-medium capitalize text-[var(--foreground)]">{memoryScope(selectedMemory)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--muted-foreground)]">Messages</dt>
                    <dd className="font-medium tabular-nums text-[var(--foreground)]">{selectedMemory.messageCount}</dd>
                  </div>
                  {selectedMemory.sourceChatId && (
                    <div className="col-span-2 sm:col-span-1">
                      <dt className="text-[var(--muted-foreground)]">Source chat</dt>
                      <dd className="truncate font-mono text-[var(--foreground)]">{selectedMemory.sourceChatId}</dd>
                    </div>
                  )}
                  {selectedMemory.targetCharacterName && (
                    <div>
                      <dt className="text-[var(--muted-foreground)]">Character</dt>
                      <dd className="truncate font-medium text-[var(--foreground)]">
                        {selectedMemory.targetCharacterName}
                      </dd>
                    </div>
                  )}
                  {selectedMemory.commandMemoryKey && (
                    <div>
                      <dt className="text-[var(--muted-foreground)]">Command key</dt>
                      <dd className="truncate font-mono text-[var(--foreground)]">{selectedMemory.commandMemoryKey}</dd>
                    </div>
                  )}
                  {selectedMemory.recallCount != null && selectedMemory.recallCount > 0 && (
                    <div>
                      <dt className="text-[var(--muted-foreground)]">Recalled</dt>
                      <dd className="font-medium tabular-nums text-[var(--foreground)]">
                        {selectedMemory.recallCount}×
                        {selectedMemory.lastRecalledAt ? ` (${formatMemoryDate(selectedMemory.lastRecalledAt)})` : ""}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* Memory Text */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[var(--foreground)]">Memory Text</label>
                  {!selectedMemory.readOnly && selectedStatus === "active" ? (
                    <div className="space-y-2">
                      <textarea
                        rows={5}
                        aria-label="Memory Text"
                        value={editDraft}
                        onChange={(event) => setEditDraft(event.target.value)}
                        className="w-full resize-y rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={
                            !editDraft.trim() || editDraft.trim() === selectedMemory.content || updateMemory.isPending
                          }
                          onClick={() => void handleSaveEdit()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Save size="0.75rem" />
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap rounded-lg bg-[var(--secondary)]/50 px-3 py-2.5 text-xs leading-relaxed text-[var(--foreground)] ring-1 ring-[var(--border)]">
                      {selectedMemory.content}
                    </p>
                  )}
                </div>

                {/* Knowledge access or local-row notice */}
                {isCanonicalMemory ? (
                  <KnowledgeEdgeEditor memoryId={selectedMemory.id} />
                ) : (
                  <p className="rounded-lg bg-[var(--secondary)]/40 px-3 py-2 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                    This is a chat-local memory row. Per-character knowledge access controls apply to canonical
                    character memories.
                  </p>
                )}

                {/* Correction box (active local memories only) */}
                {!selectedMemory.readOnly && selectedStatus === "active" && (
                  <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3">
                    <div className="space-y-0.5">
                      <span className="block text-xs font-semibold text-[var(--foreground)]">Correction</span>
                      <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
                        Mark this memory wrong, or provide corrected wording to replace it.
                      </p>
                    </div>
                    <textarea
                      rows={2}
                      aria-label="Replacement memory wording"
                      value={correctionDraft}
                      onChange={(event) => setCorrectionDraft(event.target.value)}
                      placeholder="Optional corrected memory text..."
                      className="w-full resize-y rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={correctMemory.isPending}
                        onClick={() => void handleCorrect(false)}
                        className="rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-amber-700 ring-1 ring-amber-400/40 transition-colors hover:bg-amber-400/10 disabled:opacity-45 dark:text-amber-300"
                      >
                        Mark wrong
                      </button>
                      <button
                        type="button"
                        disabled={!correctionDraft.trim() || correctMemory.isPending}
                        onClick={() => void handleCorrect(true)}
                        className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Correct
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
