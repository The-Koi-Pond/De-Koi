import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { LorebookActivationTraceEntry, LorebookEntry } from "../../../../../engine/contracts/types/lorebook";
import { resolveActiveLorebookScopeReasons } from "../../../../../engine/generation-core/lorebooks/active-lorebook-scope";
import { scanForActivatedEntriesWithTrace } from "../../../../../engine/generation-core/lorebooks/keyword-scanner";
import { exportApi } from "../../../../../shared/api/export-api";
import { ExportFormatDialog, type ExportFormatChoice } from "../../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { toastExportError, triggerDownloadWithToast } from "../../../../shared/lib/export-feedback";
import { useCharacterSummaries, useCharacterSummariesByIds, type CharacterSummary } from "../../../characters/index";
import { usePersonas, type PersonaSummary } from "../../../personas/index";
import {
  useBulkUnvectorizeLorebookEntries,
  useCreateLorebookEntry,
  useCreateLorebookFolder,
  useDeleteLorebook,
  useLorebook,
  useLorebookEntries,
  useLorebookFolders,
  useLorebooks,
  useReorderLorebookEntries,
  useReorderLorebookFolders,
  useTransferLorebookEntries,
  useUpdateLorebook,
} from "../../hooks/use-lorebooks";
import { estimateTokens } from "../shared/LorebookFormFields";
import type { LinkedResourceItem } from "./LinkedResourcePicker";
import { LorebookEditorHeader } from "./LorebookEditorHeader";
import { LorebookEditorTabs, type LorebookEditorTabId } from "./LorebookEditorTabs";
import { LorebookEntriesTab } from "./LorebookEntriesTab";
import type { EntrySortKey } from "./LorebookEntriesToolbar";
import { LorebookOverviewTab, type LorebookOverviewScopeSummary } from "./LorebookOverviewTab";
import { LorebookUnsavedWarning } from "./LorebookUnsavedWarning";
import { useLorebookEditorDragDrop } from "./use-lorebook-editor-drag-drop";
import { useLorebookEntrySelection } from "./use-lorebook-entry-selection";
import { useLorebookOverviewForm } from "./use-lorebook-overview-form";

const FOLDER_COLLAPSE_STORAGE_PREFIX = "lorebook-folder-collapsed:";

function readCollapsedFolders(lorebookId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${FOLDER_COLLAPSE_STORAGE_PREFIX}${lorebookId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0));
  } catch {
    return new Set();
  }
}

function writeCollapsedFolders(lorebookId: string, collapsedIds: ReadonlySet<string>): void {
  try {
    const key = `${FOLDER_COLLAPSE_STORAGE_PREFIX}${lorebookId}`;
    if (collapsedIds.size === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(Array.from(collapsedIds)));
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function readCharacterTags(character: CharacterSummary): string[] {
  const raw = character.data?.tags;
  if (!Array.isArray(raw)) return [];
  return raw.map((tag) => (typeof tag === "string" ? tag.trim() : "")).filter(Boolean);
}

function toCharacterResourceItem(character: CharacterSummary): LinkedResourceItem {
  const name = character.data?.name?.trim() || "Unnamed Character";
  const description = character.data?.description?.trim() || null;
  const tags = readCharacterTags(character);
  return {
    id: character.id,
    name,
    description,
    searchText: [name, description ?? "", ...tags],
  };
}

function toPersonaResourceItem(raw: unknown): LinkedResourceItem | null {
  if (!raw || typeof raw !== "object") return null;
  const persona = raw as PersonaSummary;
  if (typeof persona.id !== "string" || !persona.id.trim()) return null;
  const name = persona.name?.trim() || "Unnamed Persona";
  const description = persona.description?.trim() || null;
  const tags = Array.isArray(persona.tags)
    ? persona.tags.map((tag) => (typeof tag === "string" ? tag.trim() : "")).filter(Boolean)
    : [];
  return {
    id: persona.id,
    name,
    description,
    searchText: [name, description ?? "", ...tags],
  };
}

function entryMatchesSearch(entry: LorebookEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if ((entry.name ?? "").toLowerCase().includes(q)) return true;
  if ((entry.description ?? "").toLowerCase().includes(q)) return true;
  if ((entry.content ?? "").toLowerCase().includes(q)) return true;
  if ((entry.tag ?? "").toLowerCase().includes(q)) return true;
  if ((entry.group ?? "").toLowerCase().includes(q)) return true;
  if ((entry.keys ?? []).some((key) => key.toLowerCase().includes(q))) return true;
  if ((entry.secondaryKeys ?? []).some((key) => key.toLowerCase().includes(q))) return true;
  return false;
}

function sortEntries(entries: LorebookEntry[], sort: EntrySortKey): LorebookEntry[] {
  const copy = [...entries];
  switch (sort) {
    case "name-asc":
      return copy.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    case "name-desc":
      return copy.sort((a, b) => (b.name ?? "").localeCompare(a.name ?? ""));
    case "tokens":
      return copy.sort((a, b) => estimateTokens(b.content ?? "") - estimateTokens(a.content ?? ""));
    case "keys":
      return copy.sort((a, b) => (b.keys?.length ?? 0) - (a.keys?.length ?? 0));
    case "newest":
      return copy.sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""));
    case "oldest":
      return copy.sort((a, b) => Date.parse(a.createdAt || "") - Date.parse(b.createdAt || ""));
    case "order":
    default:
      return copy.sort((a, b) => a.order - b.order);
  }
}

export function LorebookEditor() {
  const lorebookId = useUIStore((s) => s.lorebookDetailId);
  const lorebookEntryDetailId = useUIStore((s) => s.lorebookEntryDetailId);
  const closeLorebookDetail = useUIStore((s) => s.closeLorebookDetail);
  const clearLorebookEntryDetail = useUIStore((s) => s.clearLorebookEntryDetail);
  const setEditorDirty = useUIStore((s) => s.setEditorDirty);
  const activeChat = useChatStore((s) => s.activeChat);

  const { data: lorebook, isLoading: lorebookLoading, isError: lorebookError } = useLorebook(lorebookId);
  const { data: lorebooks = [] } = useLorebooks();
  const { data: entries = [] } = useLorebookEntries(lorebookId);
  const { data: folders = [] } = useLorebookFolders(lorebookId);
  const { data: rawPersonas = [], isLoading: personasLoading, isError: personasError } = usePersonas(!!lorebookId);

  const updateLorebook = useUpdateLorebook();
  const deleteLorebook = useDeleteLorebook();
  const createEntry = useCreateLorebookEntry();
  const createFolder = useCreateLorebookFolder();
  const reorderEntries = useReorderLorebookEntries();
  const reorderFolders = useReorderLorebookFolders();
  const transferEntries = useTransferLorebookEntries();
  const unvectorizeEntries = useBulkUnvectorizeLorebookEntries();

  const [activeTab, setActiveTab] = useState<LorebookEditorTabId>("overview");
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [entrySearch, setEntrySearch] = useState("");
  const [entrySort, setEntrySort] = useState<EntrySortKey>("order");
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(() =>
    lorebookId ? readCollapsedFolders(lorebookId) : new Set(),
  );

  // Keyword test state
  const [keywordTestOpen, setKeywordTestOpen] = useState(false);
  const [keywordTestText, setKeywordTestText] = useState("");
  const [previewMatches, setPreviewMatches] = useState<Map<string, "matched" | "constant">>(() => new Map());
  const [traceEntries, setTraceEntries] = useState<LorebookActivationTraceEntry[]>([]);
  const scanCounterRef = useRef(0);

  const form = useLorebookOverviewForm({
    lorebook,
    lorebookId,
    onUpdateLorebook: updateLorebook.mutateAsync,
  });

  // Debounce character picker search by 180ms.
  const [debouncedCharacterSearch, setDebouncedCharacterSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedCharacterSearch(form.characterLinkSearch.trim());
    }, 180);
    return () => clearTimeout(timer);
  }, [form.characterLinkSearch]);

  const { data: linkedCharacters } = useCharacterSummariesByIds(form.formCharacterIds, !!lorebookId);
  const shouldLoadAllCharacters = !!lorebookId && (form.characterLinkPickerOpen || activeTab === "entries");
  const {
    data: allCharacters = [],
    isLoading: charactersLoading,
    isError: charactersError,
  } = useCharacterSummaries(
    shouldLoadAllCharacters,
    form.characterLinkPickerOpen ? debouncedCharacterSearch : undefined,
  );

  // Sync editor dirty state to UI store.
  useEffect(() => {
    setEditorDirty(form.lorebookDirty);
    return () => {
      setEditorDirty(false);
    };
  }, [form.lorebookDirty, setEditorDirty]);

  // Reset per-lorebook UI state when switching lorebooks.
  useEffect(() => {
    setShowUnsavedWarning(false);
    setExpandedEntryId(null);
    setEntrySearch("");
    setEntrySort("order");
    setKeywordTestOpen(false);
    setKeywordTestText("");
    setPreviewMatches(new Map());
    setTraceEntries([]);
    setCollapsedFolderIds(lorebookId ? readCollapsedFolders(lorebookId) : new Set());
  }, [lorebookId]);

  // Close editor with a helpful toast if the lorebook was deleted or cannot be found.
  const missingNotifiedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!lorebookId) {
      missingNotifiedRef.current = null;
      return;
    }
    if (lorebookError && missingNotifiedRef.current !== lorebookId) {
      missingNotifiedRef.current = lorebookId;
      toast.error("This lorebook no longer exists.");
      setEditorDirty(false);
      closeLorebookDetail();
    }
  }, [closeLorebookDetail, lorebookError, lorebookId, setEditorDirty]);

  // Auto-open Entries tab and expand a targeted entry when opened via entry detail link.
  useEffect(() => {
    if (!lorebookEntryDetailId) return;
    if (!entries.some((entry) => entry.id === lorebookEntryDetailId)) return;
    setActiveTab("entries");
    setExpandedEntryId(lorebookEntryDetailId);
    clearLorebookEntryDetail();
  }, [clearLorebookEntryDetail, entries, lorebookEntryDetailId]);

  // Debounced (150ms) keyword preview scan with monotonic scan-id guard.
  const keywordPreviewActive = keywordTestText.trim().length > 0;
  useEffect(() => {
    const scanText = keywordTestText.trim();
    if (!scanText) {
      scanCounterRef.current += 1;
      setPreviewMatches(new Map());
      setTraceEntries([]);
      return;
    }

    const scanId = ++scanCounterRef.current;
    const timer = setTimeout(() => {
      void scanForActivatedEntriesWithTrace([{ role: "user", content: scanText }], entries, {
        ignoreTiming: true,
        generationTriggers: ["test_scan", "chat"],
      })
        .then((result) => {
          if (scanCounterRef.current !== scanId) return;
          const nextMatches = new Map<string, "matched" | "constant">();
          for (const traceEntry of result.trace.entries) {
            if (traceEntry.status === "included") {
              nextMatches.set(traceEntry.entryId, traceEntry.reason === "constant" ? "constant" : "matched");
            }
          }
          setPreviewMatches(nextMatches);
          setTraceEntries(result.trace.entries);
        })
        .catch(() => {
          if (scanCounterRef.current !== scanId) return;
          setPreviewMatches(new Map());
          setTraceEntries([]);
        });
    }, 150);

    return () => clearTimeout(timer);
  }, [entries, keywordTestText]);

  const showFolderGrouping = entrySort === "order" && entrySearch.trim().length === 0;

  const filteredEntries = useMemo(() => {
    const matching = entrySearch.trim() ? entries.filter((entry) => entryMatchesSearch(entry, entrySearch)) : entries;
    return sortEntries(matching, entrySort);
  }, [entries, entrySearch, entrySort]);

  const visibleTraceEntryIds = useMemo(() => filteredEntries.map((entry) => entry.id), [filteredEntries]);
  const visibleEnabledEntryCount = useMemo(
    () => filteredEntries.filter((entry) => entry.enabled).length,
    [filteredEntries],
  );

  const selection = useLorebookEntrySelection({
    lorebookId,
    lorebooks,
    entries,
    filteredEntries,
    folders,
    showFolderGrouping,
    collapsedFolderIds,
    onTransferEntries: transferEntries.mutateAsync,
    onUnvectorizeEntries: unvectorizeEntries.mutateAsync,
  });

  const dragDrop = useLorebookEditorDragDrop({
    lorebookId,
    entries,
    folders,
    showFolderGrouping,
    reorderEntriesPending: reorderEntries.isPending,
    reorderFoldersPending: reorderFolders.isPending,
    onReorderEntries: reorderEntries.mutate,
    onReorderFolders: reorderFolders.mutate,
  });

  const toggleCollapseFolder = useCallback(
    (folderId: string) => {
      setCollapsedFolderIds((prev) => {
        const next = new Set(prev);
        if (next.has(folderId)) next.delete(folderId);
        else next.add(folderId);
        if (lorebookId) writeCollapsedFolders(lorebookId, next);
        return next;
      });
    },
    [lorebookId],
  );

  const characterItems = useMemo<LinkedResourceItem[]>(() => {
    const byId = new Map<string, LinkedResourceItem>();
    for (const character of linkedCharacters) {
      byId.set(character.id, toCharacterResourceItem(character));
    }
    for (const character of allCharacters) {
      byId.set(character.id, toCharacterResourceItem(character));
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allCharacters, linkedCharacters]);

  const personaItems = useMemo<LinkedResourceItem[]>(() => {
    return rawPersonas
      .map(toPersonaResourceItem)
      .filter((item): item is LinkedResourceItem => item !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rawPersonas]);

  const entryFilterCharacters = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; tags: string[] }>();
    for (const character of [...linkedCharacters, ...allCharacters]) {
      byId.set(character.id, {
        id: character.id,
        name: character.data?.name?.trim() || "Unnamed Character",
        tags: readCharacterTags(character),
      });
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allCharacters, linkedCharacters]);

  const entryFilterCharacterTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const character of entryFilterCharacters) {
      for (const tag of character.tags) tagSet.add(tag);
    }
    return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
  }, [entryFilterCharacters]);

  const tagSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const item of lorebooks) {
      if (Array.isArray(item.tags)) {
        for (const tag of item.tags) {
          if (typeof tag === "string" && tag.trim()) set.add(tag.trim());
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [lorebooks]);

  const scopeSummary = useMemo<LorebookOverviewScopeSummary>(() => {
    const activeInChat =
      !!activeChat &&
      !!lorebook &&
      resolveActiveLorebookScopeReasons(
        {
          ...lorebook,
          enabled: form.formEnabled,
          isGlobal: form.formIsGlobal,
          characterIds: form.formIsGlobal ? [] : form.formCharacterIds,
          personaIds: form.formIsGlobal ? [] : form.formPersonaIds,
        },
        {
          chat: activeChat,
          characters: (activeChat.characterIds ?? []).map((id) => ({ id })),
          persona: activeChat.personaId ? { id: activeChat.personaId } : null,
        },
      ).length > 0;

    if (form.formIsGlobal) {
      return {
        label: "All chats (Global)",
        detail: "Available across every conversation",
        active: activeInChat,
      };
    }

    const parts: string[] = [];
    if (form.formCharacterIds.length > 0) {
      parts.push(`${form.formCharacterIds.length} ${form.formCharacterIds.length === 1 ? "character" : "characters"}`);
    }
    if (form.formPersonaIds.length > 0) {
      parts.push(`${form.formPersonaIds.length} ${form.formPersonaIds.length === 1 ? "persona" : "personas"}`);
    }
    if (lorebook?.chatId) {
      parts.push("1 chat");
    }

    if (parts.length === 0) {
      return {
        label: "Manual / Chat selection",
        detail: "Enable per chat or link to characters/personas",
        active: activeInChat,
      };
    }

    return {
      label: parts.join(" • "),
      detail: lorebook?.scope?.mode === "disabled" ? "Scope disabled" : "Auto-activates when linked owner is present",
      active: activeInChat,
    };
  }, [activeChat, form.formCharacterIds, form.formEnabled, form.formIsGlobal, form.formPersonaIds, lorebook]);

  const handleClose = useCallback(() => {
    if (form.lorebookDirty) {
      setShowUnsavedWarning(true);
      return;
    }
    setEditorDirty(false);
    closeLorebookDetail();
  }, [closeLorebookDetail, form.lorebookDirty, setEditorDirty]);

  const handleDiscardAndClose = useCallback(() => {
    setShowUnsavedWarning(false);
    form.setLorebookDirty(false);
    setEditorDirty(false);
    closeLorebookDetail();
  }, [closeLorebookDetail, form, setEditorDirty]);

  const handleSaveAndClose = useCallback(async () => {
    const saved = await form.handleSaveLorebook();
    if (!saved) return;
    setShowUnsavedWarning(false);
    setEditorDirty(false);
    closeLorebookDetail();
  }, [closeLorebookDetail, form, setEditorDirty]);

  const handleDeleteLorebook = useCallback(async () => {
    if (!lorebookId) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Lorebook",
      message: `Delete "${form.formName.trim() || lorebook?.name || "this lorebook"}" and all of its entries? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deleteLorebook.mutateAsync(lorebookId);
      form.setLorebookDirty(false);
      setEditorDirty(false);
      closeLorebookDetail();
      toast.success("Lorebook deleted.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete lorebook. Try again." }));
    }
  }, [closeLorebookDetail, deleteLorebook, form, lorebook?.name, lorebookId, setEditorDirty]);

  const handleExportSelect = useCallback(
    async (format: ExportFormatChoice) => {
      if (!lorebookId) return;
      setExportDialogOpen(false);
      try {
        const apiFormat = format === "compatible" ? "compatible" : "native";
        const payload = await exportApi.lorebook(lorebookId, apiFormat);
        triggerDownloadWithToast(payload, "Lorebook exported.");
      } catch (error) {
        toastExportError(error, "Couldn't export this lorebook. Try again.");
      }
    },
    [lorebookId],
  );

  const handleAddFolder = useCallback(() => {
    if (!lorebookId) return;
    const nextOrder = folders.reduce((max, folder) => Math.max(max, folder.order), -1) + 1;
    createFolder.mutate({
      lorebookId,
      name: "New Folder",
      enabled: true,
      order: nextOrder,
    });
  }, [createFolder, folders, lorebookId]);

  const handleAddEntry = useCallback(async () => {
    if (!lorebookId) return;
    const nextOrder = entries.reduce((max, entry) => Math.max(max, entry.order), -1) + 1;
    try {
      const created = await createEntry.mutateAsync({
        lorebookId,
        name: "New Entry",
        order: nextOrder,
      });
      setActiveTab("entries");
      if (created?.id) {
        setExpandedEntryId(created.id);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't create entry. Try again." }));
    }
  }, [createEntry, entries, lorebookId]);

  if (!lorebookId) return null;

  if (lorebookLoading || !lorebook) {
    return (
      <div className="flex h-full flex-col bg-[var(--background)] p-6">
        <div className="h-10 w-64 animate-pulse rounded-xl bg-[var(--secondary)]" />
        <div className="mt-6 space-y-3">
          <div className="h-12 animate-pulse rounded-xl bg-[var(--secondary)]" />
          <div className="h-28 animate-pulse rounded-xl bg-[var(--secondary)]" />
          <div className="h-20 animate-pulse rounded-xl bg-[var(--secondary)]" />
        </div>
      </div>
    );
  }

  return (
    <div className="@container flex h-full min-h-0 flex-col bg-[var(--background)]">
      <LorebookEditorHeader
        name={form.formName || lorebook.name}
        category={form.formCategory}
        entryCount={entries.length}
        dirty={form.lorebookDirty}
        saving={form.saving}
        onClose={handleClose}
        onSave={() => void form.handleSaveLorebook()}
        onExport={() => setExportDialogOpen(true)}
        onDelete={() => void handleDeleteLorebook()}
      />

      {showUnsavedWarning && (
        <LorebookUnsavedWarning
          onKeepEditing={() => setShowUnsavedWarning(false)}
          onDiscardAndClose={handleDiscardAndClose}
          onSaveAndClose={() => void handleSaveAndClose()}
        />
      )}

      <div className="flex min-h-0 flex-1 flex-row @max-5xl:flex-col">
        <LorebookEditorTabs activeTab={activeTab} entriesCount={entries.length} onChange={setActiveTab} />

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {activeTab === "overview" ? (
            <LorebookOverviewTab
              lorebookId={lorebook.id}
              entries={entries}
              name={form.formName}
              onNameChange={form.setFormName}
              description={form.formDescription}
              onDescriptionChange={form.setFormDescription}
              category={form.formCategory}
              onCategoryChange={form.setFormCategory}
              tags={form.formTags}
              newTag={form.newTag}
              tagSuggestions={tagSuggestions}
              onNewTagChange={form.setNewTag}
              onTagsChange={form.setFormTags}
              enabled={form.formEnabled}
              onEnabledChange={form.setFormEnabled}
              isGlobal={form.formIsGlobal}
              onIsGlobalChange={form.setFormIsGlobal}
              scopeSummary={scopeSummary}
              excludeFromVectorization={form.formExcludeFromVectorization}
              persistedExcludeFromVectorization={lorebook.excludeFromVectorization}
              onExcludeFromVectorizationChange={form.setFormExcludeFromVectorization}
              scanDepth={form.formScanDepth}
              onScanDepthChange={form.setFormScanDepth}
              tokenBudget={form.formTokenBudget}
              onTokenBudgetChange={form.setFormTokenBudget}
              recursive={form.formRecursive}
              onRecursiveChange={form.setFormRecursive}
              maxRecursionDepth={form.formMaxRecursionDepth}
              onMaxRecursionDepthChange={form.setFormMaxRecursionDepth}
              characterItems={characterItems}
              characterIds={form.formCharacterIds}
              characterSearch={form.characterLinkSearch}
              onCharacterSearchChange={form.setCharacterLinkSearch}
              characterPickerOpen={form.characterLinkPickerOpen}
              onCharacterPickerOpen={() => form.setCharacterLinkPickerOpen(true)}
              onCharacterPickerClose={() => {
                form.setCharacterLinkPickerOpen(false);
                form.setCharacterLinkSearch("");
              }}
              onAddCharacter={(id) => form.setFormCharacterIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
              onRemoveCharacter={(id) => form.setFormCharacterIds((prev) => prev.filter((item) => item !== id))}
              charactersLoading={charactersLoading}
              charactersError={charactersError}
              personaItems={personaItems}
              personaIds={form.formPersonaIds}
              personaSearch={form.personaLinkSearch}
              onPersonaSearchChange={form.setPersonaLinkSearch}
              personaPickerOpen={form.personaLinkPickerOpen}
              onPersonaPickerOpen={() => form.setPersonaLinkPickerOpen(true)}
              onPersonaPickerClose={() => {
                form.setPersonaLinkPickerOpen(false);
                form.setPersonaLinkSearch("");
              }}
              onAddPersona={(id) => form.setFormPersonaIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
              onRemovePersona={(id) => form.setFormPersonaIds((prev) => prev.filter((item) => item !== id))}
              personasLoading={personasLoading}
              personasError={personasError}
              onDirty={form.markLorebookDirty}
            />
          ) : (
            <LorebookEntriesTab
              lorebookId={lorebook.id}
              entries={entries}
              filteredEntries={filteredEntries}
              folders={folders}
              characters={entryFilterCharacters}
              characterTags={entryFilterCharacterTags}
              expandedEntryId={expandedEntryId}
              onToggleExpandEntry={(entryId) => setExpandedEntryId((prev) => (prev === entryId ? null : entryId))}
              collapsedFolderIds={collapsedFolderIds}
              onToggleCollapseFolder={toggleCollapseFolder}
              search={entrySearch}
              sort={entrySort}
              showFolderGrouping={showFolderGrouping}
              onSearchChange={setEntrySearch}
              onSortChange={setEntrySort}
              onAddFolder={handleAddFolder}
              onAddEntry={() => void handleAddEntry()}
              selectionMode={selection.entrySelectionMode}
              selectedEntryIds={selection.selectedEntryIds}
              visibleEntryCount={selection.visibleEntryIds.length}
              transferTargetLorebooks={selection.transferTargetLorebooks}
              transferTargetId={selection.entryTransferTargetId}
              transferPending={transferEntries.isPending}
              unvectorizePending={unvectorizeEntries.isPending}
              onToggleSelectionMode={selection.toggleEntrySelectionMode}
              onToggleEntrySelection={selection.toggleEntrySelection}
              onSelectAllVisible={selection.selectAllVisibleEntries}
              onClearSelection={selection.clearEntrySelection}
              onTransferTargetChange={selection.setEntryTransferTargetId}
              onCopySelected={() => void selection.transferSelectedEntries("copy")}
              onMoveSelected={() => void selection.transferSelectedEntries("move")}
              onUnvectorizeSelected={() => void selection.unvectorizeSelectedEntries()}
              onExitSelectionMode={selection.exitEntrySelectionMode}
              keywordTestOpen={keywordTestOpen}
              keywordTestText={keywordTestText}
              keywordPreviewActive={keywordPreviewActive}
              previewMatches={previewMatches}
              traceEntries={traceEntries}
              visibleTraceEntryIds={visibleTraceEntryIds}
              visibleEnabledEntryCount={visibleEnabledEntryCount}
              onKeywordTestOpenChange={setKeywordTestOpen}
              onKeywordTestTextChange={setKeywordTestText}
              canReorderEntries={dragDrop.canReorderEntries}
              canReorderFolders={dragDrop.canReorderFolders}
              draggedEntryId={dragDrop.draggedEntryId}
              dropTarget={dragDrop.dropTarget}
              dropFolderId={dragDrop.dropFolderId}
              dropRoot={dragDrop.dropRoot}
              draggedFolderId={dragDrop.draggedFolderId}
              folderDropTarget={dragDrop.folderDropTarget}
              folderDropRoot={dragDrop.folderDropRoot}
              entryListRef={dragDrop.entryListRef}
              onEntryDragHandleMouseDown={dragDrop.handleEntryDragHandleMouseDown}
              onEntryDragStart={dragDrop.handleEntryDragStart}
              onEntryDragOver={dragDrop.handleEntryDragOver}
              onEntryDrop={dragDrop.handleEntryDrop}
              onEntryDragEnd={dragDrop.handleEntryDragEnd}
              onFolderDragHandleMouseDown={dragDrop.handleFolderDragHandleMouseDown}
              onFolderDragStart={dragDrop.handleFolderDragStart}
              onFolderHeaderDragOver={dragDrop.handleFolderHeaderDragOver}
              onFolderHeaderDrop={dragDrop.handleFolderHeaderDrop}
              onFolderBodyDragOver={dragDrop.handleFolderBodyDragOver}
              onFolderBodyDrop={dragDrop.handleFolderBodyDrop}
              onRootDragOver={dragDrop.handleRootDragOver}
              onRootDrop={dragDrop.handleRootDrop}
              onFolderDragEnd={dragDrop.handleFolderDragEnd}
            />
          )}
        </div>
      </div>

      <ExportFormatDialog
        open={exportDialogOpen}
        title="Export Lorebook"
        onClose={() => setExportDialogOpen(false)}
        onSelect={(format) => void handleExportSelect(format)}
      />
    </div>
  );
}
