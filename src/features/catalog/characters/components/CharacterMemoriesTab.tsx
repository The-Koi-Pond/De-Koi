import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  Download,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import type { CharacterMemoryPersistence } from "../../../../engine/contracts/types/character";
import type {
  CanonicalMemoryPatch,
  CanonicalMemoryRecord,
  KnowledgeEdge,
} from "../../../../engine/contracts/types/memory";
import {
  isMemoryShownAsExpired,
  keptMemoryPayload,
  memoryExpiresAt,
  memoryLifespan,
} from "../../../../engine/entities/memory-lifespan";
import { canonicalMemoryApi } from "../../../../shared/api/canonical-memory-api";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { downloadBlob } from "../../../../shared/lib/url-blob";
import { cn } from "../../../../shared/lib/utils";
import { KnowledgeEdgeEditor } from "../../knowledge/index";
import { MemoryMaintenanceRecovery } from "../../memory-maintenance";
import {
  useCharacterMemories,
  useCharacterMemorySourceChats,
  useChatMemoryRows,
  useCreateCharacterMemory,
  useImportCharacterMemories,
  useInvalidateCharacterMemoryScope,
  useRebuildCharacterMemoryIndex,
  useUpdateCharacterMemory,
} from "../hooks/use-character-memories";
import {
  characterMemoryStatusLabel,
  createCharacterMemoryExport,
  normalizeCharacterMemoryImportPackage,
  normalizeChatMemoriesForCharacter,
} from "../lib/character-memory-model";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { MemoryLifespanReview } from "./MemoryLifespanReview";

type MemoryFilter = "active" | "pinned" | "expired" | "deleted" | "all";

interface CharacterMemoriesTabProps {
  characterId: string | null | undefined;
  characterName: string;
  memoryPersistence: CharacterMemoryPersistence;
  onMemoryPersistenceChange: (value: CharacterMemoryPersistence) => void;
}

function formatExpiryDate(epochMs: number): string {
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function safeFilenameSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "character";
}

export function CharacterMemoriesTab({
  characterId,
  characterName,
  memoryPersistence,
  onMemoryPersistenceChange,
}: CharacterMemoriesTabProps) {
  const normalizedId = characterId?.trim() || "";
  const { data: memories = [], isLoading } = useCharacterMemories(normalizedId || null);
  const createMemory = useCreateCharacterMemory(normalizedId);
  const rebuildMemoryIndex = useRebuildCharacterMemoryIndex(normalizedId);
  const updateMemory = useUpdateCharacterMemory(normalizedId);
  const importMemories = useImportCharacterMemories(normalizedId);
  const invalidateMemories = useInvalidateCharacterMemoryScope(normalizedId);
  const { data: sourceChats = [] } = useCharacterMemorySourceChats(normalizedId || null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<MemoryFilter>("active");
  const [composerOpen, setComposerOpen] = useState(false);
  const [newMemoryDraft, setNewMemoryDraft] = useState("");
  const [needsRecallIndexRetry, setNeedsRecallIndexRetry] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [expandedKnowledgeId, setExpandedKnowledgeId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [copyAccordionOpen, setCopyAccordionOpen] = useState(false);
  const [selectedSourceChatId, setSelectedSourceChatId] = useState<string>("");
  const [selectedChatRowIds, setSelectedChatRowIds] = useState<Set<string>>(() => new Set());

  const { data: chatMemoryRows = [], isLoading: chatRowsLoading } = useChatMemoryRows(
    copyAccordionOpen && selectedSourceChatId ? selectedSourceChatId : null,
  );

  const composerId = useId();
  const importInputRef = useRef<HTMLInputElement>(null);
  const activeCharacterIdRef = useRef(normalizedId);
  activeCharacterIdRef.current = normalizedId;

  useEffect(() => {
    setComposerOpen(false);
    setNewMemoryDraft("");
    setNeedsRecallIndexRetry(false);
    setEditingId(null);
    setEditDraft("");
    setExpandedKnowledgeId(null);
    setImportError(null);
    setCopyAccordionOpen(false);
    setSelectedSourceChatId("");
    setSelectedChatRowIds(new Set());
  }, [normalizedId]);

  useEffect(() => {
    setSelectedChatRowIds(new Set());
  }, [selectedSourceChatId]);

  const recoveryTargets = useMemo(
    () =>
      normalizedId ? [{ store: "canonical" as const, scope: { kind: "character" as const, id: normalizedId } }] : [],
    [normalizedId],
  );

  const now = Date.now();

  const filteredMemories = useMemo(() => {
    const query = search.trim().toLowerCase();
    return memories.filter((memory) => {
      const expired = isMemoryShownAsExpired(memory, now);
      if (filter === "active") {
        if ((memory.status !== "active" && memory.status !== "pinned") || expired) return false;
      } else if (filter === "pinned") {
        if (memory.status !== "pinned") return false;
      } else if (filter === "expired") {
        if (!expired) return false;
      } else if (filter === "deleted") {
        if (memory.status !== "deleted") return false;
      }

      if (!query) return true;
      const haystack = `${memory.content} ${memory.title ?? ""} ${memory.tags.join(" ")}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [filter, memories, now, search]);

  const handleSaveNewMemory = async () => {
    const trimmed = newMemoryDraft.trim();
    if (!trimmed || !normalizedId || createMemory.isPending) return;
    const requestCharacterId = normalizedId;

    try {
      const result = await createMemory.mutateAsync(trimmed);
      if (activeCharacterIdRef.current !== requestCharacterId) return;
      setNewMemoryDraft("");
      setComposerOpen(false);
      if (result.indexRefreshFailed) {
        setNeedsRecallIndexRetry(true);
        toast.warning("Memory saved, but recall indexing needs a retry.");
      } else {
        setNeedsRecallIndexRetry(false);
        toast.success("Memory saved.");
      }
    } catch (error) {
      if (activeCharacterIdRef.current !== requestCharacterId) return;
      toast.error(toUserMessage(error, { fallback: "Couldn't save memory. Try again." }));
    }
  };

  const handleRetryRecallIndexing = async () => {
    if (!normalizedId || rebuildMemoryIndex.isPending) return;
    const requestCharacterId = normalizedId;
    try {
      await rebuildMemoryIndex.mutateAsync();
      if (activeCharacterIdRef.current !== requestCharacterId) return;
      setNeedsRecallIndexRetry(false);
      toast.success("Recall index updated.");
    } catch (error) {
      if (activeCharacterIdRef.current !== requestCharacterId) return;
      toast.error(toUserMessage(error, { fallback: "Couldn't rebuild recall index. Try again." }));
    }
  };

  const handleSaveEdit = async (memory: CanonicalMemoryRecord) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    const patch: CanonicalMemoryPatch =
      memory.payload?.automatic === true
        ? { content: trimmed, payload: { ...memory.payload, userEdited: true } }
        : { content: trimmed };

    try {
      await updateMemory.mutateAsync({ memoryId: memory.id, patch });
      setEditingId(null);
      setEditDraft("");
      toast.success("Memory updated.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't update memory. Try again." }));
    }
  };

  const handleKeepForever = async (memory: CanonicalMemoryRecord) => {
    try {
      await updateMemory.mutateAsync({
        memoryId: memory.id,
        patch: {
          status: "active",
          payload: keptMemoryPayload(memory.payload),
        },
      });
      toast.success("Memory kept forever.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't keep memory forever. Try again." }));
    }
  };

  const handleTogglePin = async (memory: CanonicalMemoryRecord) => {
    const nextStatus = memory.status === "pinned" ? "active" : "pinned";
    try {
      await updateMemory.mutateAsync({
        memoryId: memory.id,
        patch: { status: nextStatus },
      });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't update pin state. Try again." }));
    }
  };

  const handleDelete = async (memory: CanonicalMemoryRecord) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Memory",
      message: "Move this memory to Deleted? You can restore it later from the Deleted filter.",
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await updateMemory.mutateAsync({
        memoryId: memory.id,
        patch: { status: "deleted" },
      });
      setEditingId((current) => (current === memory.id ? null : current));
      toast.success("Memory deleted.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete memory. Try again." }));
    }
  };

  const handleRestore = async (memory: CanonicalMemoryRecord, expired: boolean) => {
    const patch: CanonicalMemoryPatch = expired
      ? { status: "active", payload: keptMemoryPayload(memory.payload) }
      : { status: "active" };

    try {
      await updateMemory.mutateAsync({ memoryId: memory.id, patch });
      toast.success("Memory restored.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't restore memory. Try again." }));
    }
  };

  const handleExport = async () => {
    if (!normalizedId || exporting) return;
    setExporting(true);
    try {
      let edges: KnowledgeEdge[] | undefined;
      try {
        const capabilities = await canonicalMemoryApi.knowledge.capabilities();
        if (capabilities.knowledge_edges_v1 && memories.length > 0) {
          edges = await canonicalMemoryApi.knowledge.query({ memoryIds: memories.map((memory) => memory.id) });
        }
      } catch {
        edges = undefined;
      }

      const payload = edges
        ? createCharacterMemoryExport({
            character: { id: normalizedId, name: characterName || "Character" },
            memories,
            edges,
          })
        : createCharacterMemoryExport({
            character: { id: normalizedId, name: characterName || "Character" },
            memories,
          });

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      downloadBlob(blob, `${safeFilenameSlug(characterName)}-memories.json`);
      toast.success("Exported character memories.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't export memories. Try again." }));
    } finally {
      setExporting(false);
    }
  };

  const exportMemories = () => {
    void handleExport();
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !normalizedId) return;
    setImportError(null);

    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      const pkg = normalizeCharacterMemoryImportPackage(parsed, { characterId: normalizedId });
      const stored = await importMemories.mutateAsync(pkg);
      toast.success(`Imported ${stored.length} memor${stored.length === 1 ? "y" : "ies"}.`);
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : toUserMessage(error, { fallback: "Couldn't import memories from that file." });
      setImportError(message);
    }
  };

  const handleCopyFromChat = async () => {
    if (!normalizedId || selectedChatRowIds.size === 0 || importMemories.isPending) return;
    const chosen = chatMemoryRows.filter((row) => typeof row.id === "string" && selectedChatRowIds.has(row.id));
    const normalized = normalizeChatMemoriesForCharacter(chosen, { characterId: normalizedId });
    if (normalized.length === 0) return;

    try {
      const stored = await importMemories.mutateAsync(normalized);
      setSelectedChatRowIds(new Set());
      toast.success(
        `Copied ${stored.length} memor${stored.length === 1 ? "y" : "ies"} into ${characterName || "character"}.`,
      );
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't copy memories from that chat. Try again." }));
    }
  };

  const trimmedNewDraft = newMemoryDraft.trim();

  return (
    <div className="space-y-4">
      <CharacterEditorSectionHeader
        title="Memories"
        subtitle="Manage long-term memories carried by this character and control whether chats share them."
      />

      <fieldset className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
        <legend className="text-xs font-semibold text-[var(--foreground)]">Memory Persistence</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors",
              memoryPersistence === "character"
                ? "border-[var(--primary)] bg-[var(--primary)]/10"
                : "border-[var(--border)] bg-[var(--secondary)]/40 hover:bg-[var(--secondary)]",
            )}
          >
            <input
              type="radio"
              name={`memory-persistence-${normalizedId || "draft"}`}
              value="character"
              checked={memoryPersistence === "character"}
              onChange={() => onMemoryPersistenceChange("character")}
              className="mt-0.5 shrink-0"
            />
            <span>
              <span className="block font-semibold text-[var(--foreground)]">Across chats</span>
              <span className="mt-0.5 block text-[0.6875rem] text-[var(--muted-foreground)]">
                Remember facts and events across different chats with {characterName || "this character"}.
              </span>
            </span>
          </label>

          <label
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors",
              memoryPersistence === "chat"
                ? "border-[var(--primary)] bg-[var(--primary)]/10"
                : "border-[var(--border)] bg-[var(--secondary)]/40 hover:bg-[var(--secondary)]",
            )}
          >
            <input
              type="radio"
              name={`memory-persistence-${normalizedId || "draft"}`}
              value="chat"
              checked={memoryPersistence === "chat"}
              onChange={() => onMemoryPersistenceChange("chat")}
              className="mt-0.5 shrink-0"
            />
            <span>
              <span className="block font-semibold text-[var(--foreground)]">This chat only</span>
              <span className="mt-0.5 block text-[0.6875rem] text-[var(--muted-foreground)]">
                Keep newly formed memories isolated inside the chat where they happened.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {!normalizedId ? (
        <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">
          Save this character first to add or manage memories.
        </p>
      ) : (
        <>
          <MemoryMaintenanceRecovery targets={recoveryTargets} onChanged={invalidateMemories} />

          <MemoryLifespanReview
            key={normalizedId}
            memories={memories}
            onApply={async (memoryId, patch) => {
              await updateMemory.mutateAsync({ memoryId, patch });
            }}
            onFinished={invalidateMemories}
          />

          {needsRecallIndexRetry && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>Memory was saved, but it is not ready for recall.</span>
              </div>
              <button
                type="button"
                disabled={rebuildMemoryIndex.isPending}
                onClick={() => void handleRetryRecallIndexing()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold transition-colors hover:bg-amber-500/25 disabled:opacity-45"
              >
                {rebuildMemoryIndex.isPending && <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />}
                <span>Retry recall indexing</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-44 flex-1">
              <Search
                size="0.8125rem"
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search memories…"
                aria-label="Search memories"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>

            <select
              aria-label="Filter memories"
              value={filter}
              onChange={(event) => setFilter(event.target.value as MemoryFilter)}
              className="rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
            >
              <option value="active">Active</option>
              <option value="pinned">Pinned</option>
              <option value="expired">Expired</option>
              <option value="deleted">Deleted</option>
              <option value="all">All</option>
            </select>

            <button
              type="button"
              aria-expanded={composerOpen}
              aria-controls={composerId}
              onClick={() => setComposerOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              <Plus size="0.8125rem" aria-hidden="true" />
              <span>New memory</span>
            </button>

            <button
              type="button"
              disabled={exporting || memories.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
              onClick={exportMemories}
            >
              {exporting ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Upload size="0.75rem" aria-hidden="true" />
              )}
              <span>Export</span>
            </button>

            <button
              type="button"
              disabled={importMemories.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
              onClick={() => importInputRef.current?.click()}
            >
              {importMemories.isPending ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size="0.75rem" aria-hidden="true" />
              )}
              <span>Import</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event) => void handleImportFile(event)}
            />
          </div>

          {importError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-xl border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]"
            >
              <span>{importError}</span>
              <button
                type="button"
                aria-label="Dismiss import error"
                onClick={() => setImportError(null)}
                className="shrink-0 rounded p-0.5 hover:bg-[var(--destructive)]/15"
              >
                <X size="0.75rem" aria-hidden="true" />
              </button>
            </div>
          )}

          {composerOpen && (
            <div
              id={composerId}
              className="space-y-2.5 rounded-xl border border-[var(--primary)]/35 bg-[var(--card)] p-3.5"
            >
              <textarea
                aria-label="New character memory"
                rows={3}
                value={newMemoryDraft}
                disabled={createMemory.isPending}
                placeholder={`Write a lasting fact or memory for ${characterName || "this character"}…`}
                onChange={(event) => setNewMemoryDraft(event.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-2.5 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.6875rem] text-[var(--muted-foreground)]">
                  {trimmedNewDraft ? "Saved manually as a lasting memory." : "Enter a memory before saving."}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={createMemory.isPending}
                    onClick={() => {
                      setComposerOpen(false);
                      setNewMemoryDraft("");
                    }}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!trimmedNewDraft || createMemory.isPending}
                    onClick={() => void handleSaveNewMemory()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {createMemory.isPending && <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />}
                    <span>Save memory</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Loading memories…</span>
            </div>
          ) : filteredMemories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">
              No memories match this filter.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredMemories.map((memory) => {
                const expired = isMemoryShownAsExpired(memory, now);
                const lifespan = memoryLifespan(memory);
                const expiresAt = memoryExpiresAt(memory);
                const isEditing = editingId === memory.id;
                const isKnowledgeOpen = expandedKnowledgeId === memory.id;
                const showKeepForever = !expired && memory.status !== "deleted" && lifespan !== "lasting";

                return (
                  <article
                    key={memory.id}
                    className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5 text-xs"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          rows={3}
                          value={editDraft}
                          onChange={(event) => setEditDraft(event.target.value)}
                          className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-2.5 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setEditDraft("");
                            }}
                            className="rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            aria-label="Save memory"
                            disabled={!editDraft.trim()}
                            onClick={() => void handleSaveEdit(memory)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] disabled:opacity-45"
                          >
                            <Check size="0.75rem" aria-hidden="true" />
                            <span>Save</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap break-words leading-relaxed text-[var(--foreground)]">
                          {memory.content}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                            <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 font-medium text-[var(--foreground)]">
                              {expired ? "Expired" : characterMemoryStatusLabel(memory.status)}
                            </span>
                            <span>{memory.kind.replaceAll("_", " ")}</span>
                            {showKeepForever && expiresAt !== null && (
                              <span className="text-amber-600 dark:text-amber-300">
                                {lifespan === "passing"
                                  ? `Passing moment · expires ${formatExpiryDate(expiresAt)}`
                                  : `Dated · expires ${formatExpiryDate(expiresAt)}`}
                              </span>
                            )}
                            {memory.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[0.625rem]"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {(expired || memory.status === "deleted") && (
                              <button
                                type="button"
                                onClick={() => void handleRestore(memory, expired)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
                              >
                                <RotateCcw size="0.75rem" aria-hidden="true" />
                                <span>Restore</span>
                              </button>
                            )}

                            {showKeepForever && (
                              <button
                                type="button"
                                aria-label="Keep forever"
                                title="Keep forever"
                                onClick={() => void handleKeepForever(memory)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
                              >
                                <ShieldCheck size="0.75rem" aria-hidden="true" />
                                <span>Keep forever</span>
                              </button>
                            )}

                            <button
                              type="button"
                              aria-label="Edit memory"
                              title="Edit memory"
                              onClick={() => {
                                setEditingId(memory.id);
                                setEditDraft(memory.content);
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                            >
                              <Pencil size="0.75rem" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              aria-label="Who knows this?"
                              aria-expanded={isKnowledgeOpen}
                              title="Who knows this?"
                              onClick={() =>
                                setExpandedKnowledgeId((current) => (current === memory.id ? null : memory.id))
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[0.6875rem] font-medium transition-colors",
                                isKnowledgeOpen
                                  ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                              )}
                            >
                              <Users size="0.75rem" aria-hidden="true" />
                              <span>Who knows this?</span>
                            </button>

                            {memory.status !== "deleted" && !expired && (
                              <button
                                type="button"
                                aria-label={memory.status === "pinned" ? "Unpin memory" : "Pin memory"}
                                title={memory.status === "pinned" ? "Unpin memory" : "Pin memory"}
                                onClick={() => void handleTogglePin(memory)}
                                className={cn(
                                  "inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--accent)]",
                                  memory.status === "pinned"
                                    ? "text-[var(--primary)]"
                                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                                )}
                              >
                                {memory.status === "pinned" ? (
                                  <PinOff size="0.75rem" aria-hidden="true" />
                                ) : (
                                  <Pin size="0.75rem" aria-hidden="true" />
                                )}
                              </button>
                            )}

                            {memory.status !== "deleted" && (
                              <button
                                type="button"
                                aria-label="Delete memory"
                                title="Delete memory"
                                onClick={() => void handleDelete(memory)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                              >
                                <Trash2 size="0.75rem" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isKnowledgeOpen && <KnowledgeEdgeEditor memoryId={memory.id} />}
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70">
            <button
              type="button"
              aria-expanded={copyAccordionOpen}
              onClick={() => setCopyAccordionOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-semibold text-[var(--foreground)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Bookmark size="0.8125rem" aria-hidden="true" className="text-[var(--muted-foreground)]" />
                <span>Copy memories from a chat</span>
              </span>
              <ChevronDown
                size="0.875rem"
                aria-hidden="true"
                className={cn("text-[var(--muted-foreground)] transition-transform", copyAccordionOpen && "rotate-180")}
              />
            </button>

            {copyAccordionOpen && (
              <div className="space-y-3 border-t border-[var(--border)] px-4 py-3 text-xs">
                {sourceChats.length === 0 ? (
                  <p className="text-[var(--muted-foreground)]">
                    No chats with {characterName || "this character"} yet.
                  </p>
                ) : (
                  <>
                    <select
                      aria-label="Source chat"
                      value={selectedSourceChatId}
                      onChange={(event) => setSelectedSourceChatId(event.target.value)}
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                    >
                      <option value="">Select a chat…</option>
                      {sourceChats.map((chat) => (
                        <option key={chat.id} value={chat.id}>
                          {chat.name?.trim() || "Untitled chat"}
                          {chat.mode ? ` (${chat.mode})` : ""}
                        </option>
                      ))}
                    </select>

                    {selectedSourceChatId &&
                      (chatRowsLoading ? (
                        <div className="flex items-center gap-2 py-2 text-[var(--muted-foreground)]">
                          <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
                          <span>Loading chat memories…</span>
                        </div>
                      ) : chatMemoryRows.length === 0 ? (
                        <p className="text-[var(--muted-foreground)]">This chat has no saved memories to copy.</p>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                            {chatMemoryRows.map((row, index) => {
                              const rowId = typeof row.id === "string" ? row.id : `row-${index}`;
                              const content = typeof row.content === "string" ? row.content : "";
                              if (!content.trim()) return null;
                              return (
                                <label
                                  key={rowId}
                                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedChatRowIds.has(rowId)}
                                    onChange={() =>
                                      setSelectedChatRowIds((current) => {
                                        const next = new Set(current);
                                        if (next.has(rowId)) next.delete(rowId);
                                        else next.add(rowId);
                                        return next;
                                      })
                                    }
                                    className="mt-0.5 shrink-0"
                                  />
                                  <span className="min-w-0 flex-1 leading-relaxed text-[var(--foreground)]">
                                    {content}
                                  </span>
                                </label>
                              );
                            })}
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={selectedChatRowIds.size === 0 || importMemories.isPending}
                              onClick={() => void handleCopyFromChat()}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {importMemories.isPending && (
                                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                              )}
                              <span>
                                Copy {selectedChatRowIds.size > 0 ? `${selectedChatRowIds.size} ` : ""}selected
                              </span>
                            </button>
                          </div>
                        </div>
                      ))}
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
