import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent,
} from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Layers,
  Pencil,
  Tag,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import type { Lorebook, LorebookCategory } from "../../../../../engine/contracts/types/lorebook";
import type { ActiveLorebookScopeContext } from "../../../../../engine/generation-core/lorebooks/active-lorebook-scope";
import { exportApi } from "../../../../../shared/api/export-api";
import { ExportFormatDialog, type ExportFormatChoice } from "../../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { parseCharacterDisplayData } from "../../../../../shared/lib/character-display";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useCharacterSummaries } from "../../../characters/index";
import {
  CatalogActionBar,
  CatalogFilterPill,
  CatalogFilterRow,
  CatalogSearchStrip,
  TagFilterChip,
  TagFilterClear,
  tagFilterSummary,
} from "../../../components/CatalogPanelControls";
import {
  getNextUnnamedLibraryFolderName,
  useCreateLibraryFolder,
  useDeleteLibraryFolder,
  useLibraryFolders,
  useMoveLibraryItem,
  useUpdateLibraryFolder,
} from "../../../library-folders";
import {
  NO_TAG_FILTERS,
  cycleTagFilter,
  hasTagFilters,
  keepExistingTagFilters,
  withoutTagFilter,
  type TagFilters,
} from "../../../lib/tag-filters";
import { useEnabledToggleMutation } from "../../../lib/use-enabled-toggle-mutation";
import { useActivePersonaSummary, usePersonaSummaries } from "../../../personas/index";
import {
  lorebookKeys,
  useDeleteLorebook,
  useDuplicateLorebook,
  useLorebooks,
  useUpdateLorebook,
  useUploadLorebookImage,
} from "../../hooks/use-lorebooks";
import { uniqueIds } from "../../lib/lorebook-assignment-model";
import { LOREBOOK_PANEL_CATEGORIES, type LorebookPanelCategoryMeta } from "./lorebook-panel-config";
import {
  collectLorebookTags,
  filterLorebooksForPanel,
  groupLorebooksByCategory,
  parseLorebookTags,
  sortLorebooksForPanel,
  type LorebookPanelActiveFilter,
  type LorebookPanelSort,
} from "./lorebook-panel-model";
import { LorebookRow } from "./LorebookRow";

const LOREBOOK_LIBRARY_DRAG_MIME = "application/x-de-koi-lorebook-id";
const MOVE_TO_UNFILED = "__unfiled__";

const SORT_OPTIONS: ReadonlyArray<{ value: LorebookPanelSort; label: string; short?: string }> = [
  { value: "name-asc", label: "A-Z" },
  { value: "name-desc", label: "Z-A" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "tokens", label: "Token Budget", short: "Budget" },
];

const TYPE_CATEGORIES: ReadonlyArray<LorebookPanelCategoryMeta & { id: LorebookCategory }> =
  LOREBOOK_PANEL_CATEGORIES.filter(
    (entry): entry is LorebookPanelCategoryMeta & { id: LorebookCategory } =>
      entry.id !== "all" && entry.id !== "active",
  );

export function LorebooksPanel() {
  const { data: lorebooks, isLoading } = useLorebooks();
  const { data: characterSummaries } = useCharacterSummaries();
  const { data: personaSummaries } = usePersonaSummaries();
  const { data: activePersona } = useActivePersonaSummary();

  const updateLorebook = useUpdateLorebook();
  const deleteLorebook = useDeleteLorebook();
  const duplicateLorebook = useDuplicateLorebook();
  const uploadLorebookImage = useUploadLorebookImage();

  const enabledToggle = useEnabledToggleMutation({
    mutationKey: [...lorebookKeys.all, "toggle-enabled"],
    queryKey: lorebookKeys.all,
    update: (id, enabled) => updateLorebook.mutateAsync({ id, enabled }),
    errorMessage: "Couldn't switch that lorebook. Try again.",
  });

  const {
    data: libraryFolders,
    isLoading: foldersLoading,
    isError: foldersError,
    refetch: refetchFolders,
  } = useLibraryFolders("lorebooks");
  const createFolder = useCreateLibraryFolder("lorebooks");
  const updateFolder = useUpdateLibraryFolder("lorebooks");
  const deleteFolder = useDeleteLibraryFolder("lorebooks");
  const moveLorebookItem = useMoveLibraryItem("lorebooks");

  const openModal = useUIStore((state) => state.openModal);
  const openLorebookDetail = useUIStore((state) => state.openLorebookDetail);
  const activeChat = useChatStore((state) => state.activeChat);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const [imageTargetId, setImageTargetId] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<LorebookPanelSort>("name-asc");
  const [activeFilter, setActiveFilter] = useState<LorebookPanelActiveFilter>("all");
  const [typeFilters, setTypeFilters] = useState<TagFilters>(NO_TAG_FILTERS);
  const [typesExpanded, setTypesExpanded] = useState(false);
  const [tagFilters, setTagFilters] = useState<TagFilters>(NO_TAG_FILTERS);
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedLorebookIds, setSelectedLorebookIds] = useState<Set<string>>(new Set());
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportingSelected, setExportingSelected] = useState(false);

  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState("");
  const [draggedLorebookId, setDraggedLorebookId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null | undefined>(undefined);

  const rawLorebooks = useMemo(() => lorebooks ?? [], [lorebooks]);
  const folderList = useMemo(() => libraryFolders ?? [], [libraryFolders]);
  const folderIds = useMemo(() => new Set(folderList.map((folder) => folder.id)), [folderList]);

  const allTags = useMemo(() => collectLorebookTags(rawLorebooks), [rawLorebooks]);

  useEffect(() => {
    if (!lorebooks) return;
    setTagFilters((filters) => keepExistingTagFilters(filters, allTags));
  }, [lorebooks, allTags]);

  const characterNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const character of characterSummaries ?? []) {
      const display = parseCharacterDisplayData({ data: character.data, comment: character.comment });
      map.set(character.id, display.name);
    }
    return map;
  }, [characterSummaries]);

  const personaNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const persona of personaSummaries ?? []) {
      const name = typeof persona.name === "string" && persona.name.trim() ? persona.name.trim() : "Unnamed Persona";
      map.set(persona.id, name);
    }
    return map;
  }, [personaSummaries]);

  const getCharacterNames = useCallback(
    (lorebook: Lorebook): string[] => {
      const ids = uniqueIds([
        ...(Array.isArray(lorebook.characterIds) ? lorebook.characterIds : []),
        lorebook.characterId,
      ]);
      return ids.map((id) => characterNameById.get(id)).filter((name): name is string => Boolean(name));
    },
    [characterNameById],
  );

  const getPersonaNames = useCallback(
    (lorebook: Lorebook): string[] => {
      const ids = uniqueIds([...(Array.isArray(lorebook.personaIds) ? lorebook.personaIds : []), lorebook.personaId]);
      return ids.map((id) => personaNameById.get(id)).filter((name): name is string => Boolean(name));
    },
    [personaNameById],
  );

  const getLinkedName = useCallback(
    (lorebook: Lorebook): string | null => {
      const names = [...getCharacterNames(lorebook), ...getPersonaNames(lorebook)];
      return names.length > 0 ? names.join(", ") : null;
    },
    [getCharacterNames, getPersonaNames],
  );

  const activeScopeContext = useMemo<ActiveLorebookScopeContext>(() => {
    const chatCharacterIds = Array.isArray(activeChat?.characterIds) ? activeChat.characterIds : [];
    const resolvedPersona = activeChat?.personaId
      ? (personaSummaries?.find((persona) => persona.id === activeChat.personaId) ?? activePersona ?? null)
      : (activePersona ?? null);

    return {
      chat: activeChat
        ? {
            id: activeChat.id,
            mode: activeChat.mode,
            metadata: activeChat.metadata,
            personaId: activeChat.personaId,
          }
        : null,
      characters: chatCharacterIds.map((id) => ({ id })),
      persona: resolvedPersona ? { id: resolvedPersona.id, name: resolvedPersona.name } : null,
    };
  }, [activeChat, activePersona, personaSummaries]);

  const filteredLorebooks = useMemo(
    () =>
      filterLorebooksForPanel({
        lorebooks: rawLorebooks,
        activeFilter,
        activeScopeContext,
        typeFilters,
        tagFilters,
        searchQuery: search,
        getCharacterNames,
        getPersonaNames,
      }),
    [
      rawLorebooks,
      activeFilter,
      activeScopeContext,
      typeFilters,
      tagFilters,
      search,
      getCharacterNames,
      getPersonaNames,
    ],
  );

  const sortedLorebooks = useMemo(() => sortLorebooksForPanel(filteredLorebooks, sort), [filteredLorebooks, sort]);

  const libraryLoading = isLoading || foldersLoading;
  const folderDataReady = !foldersLoading && !foldersError;
  const filtersActive =
    search.trim().length > 0 || activeFilter !== "all" || hasTagFilters(typeFilters) || hasTagFilters(tagFilters);

  const rootLorebooks = useMemo(
    () => sortedLorebooks.filter((lorebook) => !lorebook.folderId || !folderIds.has(lorebook.folderId)),
    [sortedLorebooks, folderIds],
  );

  const lorebooksByFolder = useMemo(() => {
    const byFolder = new Map<string, Lorebook[]>();
    for (const folder of folderList) byFolder.set(folder.id, []);
    for (const lorebook of sortedLorebooks) {
      if (lorebook.folderId && byFolder.has(lorebook.folderId)) {
        byFolder.get(lorebook.folderId)?.push(lorebook);
      }
    }
    return byFolder;
  }, [sortedLorebooks, folderList]);

  const displayedFolders = useMemo(() => {
    if (!filtersActive) return folderList;
    return folderList.filter((folder) => (lorebooksByFolder.get(folder.id)?.length ?? 0) > 0);
  }, [filtersActive, folderList, lorebooksByFolder]);

  const groupedRootLorebooks = useMemo(() => groupLorebooksByCategory(rootLorebooks), [rootLorebooks]);
  const shouldGroupRootByCategory = (sort === "name-asc" || sort === "name-desc") && groupedRootLorebooks.size > 1;

  const canDragLorebooks = folderDataReady && folderList.length > 0 && !selectionMode;
  const folderMoveOptions = folderDataReady ? folderList : [];

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedLorebookIds(new Set());
  }, []);

  const toggleSelection = useCallback((lorebookId: string) => {
    setSelectedLorebookIds((prev) => {
      const next = new Set(prev);
      if (next.has(lorebookId)) next.delete(lorebookId);
      else next.add(lorebookId);
      return next;
    });
  }, []);

  const handleImageClick = useCallback((event: MouseEvent<HTMLButtonElement>, lorebookId: string) => {
    event.stopPropagation();
    setImageTargetId(lorebookId);
    imageInputRef.current?.click();
  }, []);

  const handleImageUpload = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !imageTargetId) return;
      if (!file.type.startsWith("image/")) {
        toast.error("Please choose an image file.");
        return;
      }
      const targetId = imageTargetId;
      const ext = file.name.split(".").pop() || "png";
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string") return;
        uploadLorebookImage.mutate(
          {
            id: targetId,
            image: reader.result,
            filename: `lorebook-${targetId}-${Date.now()}.${ext}`,
          },
          {
            onError: (error) => {
              toast.error(toUserMessage(error, { fallback: "Couldn't upload lorebook image. Try again." }));
            },
          },
        );
      };
      reader.readAsDataURL(file);
    },
    [imageTargetId, uploadLorebookImage],
  );

  const handleToggleEnabled = useCallback(
    (lorebook: Lorebook) => {
      const currentEnabled = enabledToggle.pendingEnabledById.get(lorebook.id) ?? lorebook.enabled !== false;
      enabledToggle.setEnabled({ id: lorebook.id, enabled: !currentEnabled });
    },
    [enabledToggle],
  );

  const handleDuplicate = useCallback(
    async (lorebook: Lorebook) => {
      try {
        await duplicateLorebook.mutateAsync(lorebook.id);
        toast.success(`Copied "${lorebook.name}"`);
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: `Couldn't copy "${lorebook.name}". Try again.` }));
      }
    },
    [duplicateLorebook],
  );

  const handleDeleteLorebook = useCallback(
    async (lorebook: Lorebook) => {
      if (
        !(await showConfirmDialog({
          title: "Delete Lorebook",
          message: `Delete "${lorebook.name}"? This cannot be undone.`,
          confirmLabel: "Delete",
          tone: "destructive",
        }))
      ) {
        return;
      }
      deleteLorebook.mutate(lorebook.id);
    },
    [deleteLorebook],
  );

  const handleDeleteTag = useCallback(
    async (tag: string) => {
      if (
        !(await showConfirmDialog({
          title: "Remove Tag",
          message: `Remove tag "${tag}" from all lorebooks?`,
          confirmLabel: "Remove",
          tone: "destructive",
        }))
      ) {
        return;
      }
      try {
        const affected = rawLorebooks.filter((lorebook) => parseLorebookTags(lorebook).includes(tag));
        for (const lorebook of affected) {
          const nextTags = parseLorebookTags(lorebook).filter((candidate) => candidate !== tag);
          await updateLorebook.mutateAsync({ id: lorebook.id, tags: nextTags });
        }
        setTagFilters((filters) => withoutTagFilter(filters, tag));
      } catch {
        toast.error("Couldn't remove the tag from some lorebooks. Try again.");
      }
    },
    [rawLorebooks, updateLorebook],
  );

  const handleDeleteSelected = useCallback(async () => {
    const ids = [...selectedLorebookIds];
    if (ids.length === 0) return;

    if (
      !(await showConfirmDialog({
        title: "Delete Lorebooks",
        message: `Delete ${ids.length} lorebook${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
        confirmLabel: "Delete",
        tone: "destructive",
      }))
    ) {
      return;
    }

    const results = await Promise.allSettled(ids.map((id) => deleteLorebook.mutateAsync(id)));
    const failedIds = ids.filter((_, index) => results[index]?.status === "rejected");
    const deletedCount = ids.length - failedIds.length;

    if (deletedCount > 0) {
      toast.success(`Deleted ${deletedCount} lorebook${deletedCount === 1 ? "" : "s"}`);
    }

    if (failedIds.length > 0) {
      setSelectedLorebookIds(new Set(failedIds));
      toast.error(`Couldn't delete ${failedIds.length} lorebook${failedIds.length === 1 ? "" : "s"}. Try again.`);
      return;
    }

    exitSelectionMode();
  }, [deleteLorebook, exitSelectionMode, selectedLorebookIds]);

  const handleMoveSelectedToFolder = useCallback(
    async (folderId: string | null) => {
      const lorebookById = new Map(rawLorebooks.map((lorebook) => [lorebook.id, lorebook]));
      const ids = [...selectedLorebookIds].filter((id) => {
        const existingFolderId = lorebookById.get(id)?.folderId ?? null;
        const currentFolderId = existingFolderId && folderIds.has(existingFolderId) ? existingFolderId : null;
        return currentFolderId !== folderId;
      });
      if (ids.length === 0) return;

      const results = await Promise.allSettled(ids.map((id) => moveLorebookItem.mutateAsync({ itemId: id, folderId })));
      const failedCount = results.filter((result) => result.status === "rejected").length;
      const movedCount = ids.length - failedCount;
      const folderName = folderId ? folderList.find((folder) => folder.id === folderId)?.name : null;

      if (movedCount > 0) {
        const plural = movedCount === 1 ? "" : "s";
        toast.success(
          folderName
            ? `Moved ${movedCount} lorebook${plural} to "${folderName}"`
            : `Moved ${movedCount} lorebook${plural} out of folders`,
        );
      }
      if (failedCount > 0) {
        toast.error(`Couldn't move ${failedCount} lorebook${failedCount === 1 ? "" : "s"}. Try again.`);
      }
    },
    [folderIds, folderList, moveLorebookItem, rawLorebooks, selectedLorebookIds],
  );

  const handleExportSelected = useCallback(
    async (format: ExportFormatChoice) => {
      if (selectedLorebookIds.size === 0) return;
      setExportingSelected(true);
      setExportDialogOpen(false);
      try {
        exportApi.triggerDownload(await exportApi.lorebooksBulk([...selectedLorebookIds], format));
        toast.success(`Exported ${selectedLorebookIds.size} lorebook${selectedLorebookIds.size === 1 ? "" : "s"}`);
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't export lorebooks. Try again." }));
      } finally {
        setExportingSelected(false);
      }
    },
    [selectedLorebookIds],
  );

  const handleCreateFolder = useCallback(() => {
    createFolder.mutate({ name: getNextUnnamedLibraryFolderName(folderList) });
  }, [createFolder, folderList]);

  const handleStartRenameFolder = useCallback((folderId: string, name: string) => {
    setEditingFolderId(folderId);
    setEditFolderName(name);
  }, []);

  const handleRenameFolder = useCallback(
    (folderId: string) => {
      const trimmed = editFolderName.trim();
      if (!trimmed) {
        setEditingFolderId(null);
        setEditFolderName("");
        return;
      }
      updateFolder.mutate({ id: folderId, name: trimmed });
      setEditingFolderId(null);
      setEditFolderName("");
    },
    [editFolderName, updateFolder],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string, name: string) => {
      if (
        !(await showConfirmDialog({
          title: "Delete Folder",
          message: `Delete "${name}"? Lorebooks inside it move back to the main list.`,
          confirmLabel: "Delete",
          tone: "destructive",
        }))
      ) {
        return;
      }
      deleteFolder.mutate(folderId);
    },
    [deleteFolder],
  );

  const handleToggleFolderCollapsed = useCallback(
    (folderId: string, collapsed: boolean) => {
      updateFolder.mutate({ id: folderId, collapsed });
    },
    [updateFolder],
  );

  const clearDragState = useCallback(() => {
    setDraggedLorebookId(null);
    setDropTargetFolderId(undefined);
  }, []);

  const handleLorebookDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, lorebookId: string) => {
      if (!canDragLorebooks) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      setDraggedLorebookId(lorebookId);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(LOREBOOK_LIBRARY_DRAG_MIME, lorebookId);
      event.dataTransfer.setData("text/plain", lorebookId);
    },
    [canDragLorebooks],
  );

  const handleDragOverZone = useCallback(
    (event: DragEvent<HTMLDivElement>, folderId: string | null) => {
      if (!draggedLorebookId) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropTargetFolderId((current) => (current === folderId ? current : folderId));
    },
    [draggedLorebookId],
  );

  const handleDragLeaveZone = useCallback((event: DragEvent<HTMLDivElement>) => {
    const relatedTarget = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (relatedTarget && event.currentTarget.contains(relatedTarget)) return;
    setDropTargetFolderId(undefined);
  }, []);

  const handleDropOnZone = useCallback(
    (event: DragEvent<HTMLDivElement>, folderId: string | null) => {
      event.preventDefault();
      event.stopPropagation();
      const lorebookId =
        draggedLorebookId ||
        event.dataTransfer.getData(LOREBOOK_LIBRARY_DRAG_MIME) ||
        event.dataTransfer.getData("text/plain");
      if (!lorebookId) {
        clearDragState();
        return;
      }

      const existingFolderId = rawLorebooks.find((lorebook) => lorebook.id === lorebookId)?.folderId ?? null;
      const currentFolderId = existingFolderId && folderIds.has(existingFolderId) ? existingFolderId : null;
      if (currentFolderId !== folderId) {
        moveLorebookItem.mutate({ itemId: lorebookId, folderId });
      }
      clearDragState();
    },
    [clearDragState, draggedLorebookId, folderIds, moveLorebookItem, rawLorebooks],
  );

  const renderLorebookRow = (lorebook: Lorebook) => {
    const effectiveEnabled = enabledToggle.pendingEnabledById.get(lorebook.id) ?? lorebook.enabled !== false;
    return (
      <LorebookRow
        key={lorebook.id}
        lorebook={lorebook}
        enabled={effectiveEnabled}
        linkedName={getLinkedName(lorebook)}
        selectionMode={selectionMode}
        isSelected={selectedLorebookIds.has(lorebook.id)}
        draggable={canDragLorebooks}
        isDragging={draggedLorebookId === lorebook.id}
        onOpen={openLorebookDetail}
        onImageClick={handleImageClick}
        onToggleSelection={toggleSelection}
        onToggleEnabled={handleToggleEnabled}
        onDuplicate={handleDuplicate}
        onDelete={handleDeleteLorebook}
        onDragStart={handleLorebookDragStart}
        onDragEnd={clearDragState}
      />
    );
  };

  const renderFolder = (folder: (typeof folderList)[number]) => {
    const folderLorebooks = lorebooksByFolder.get(folder.id) ?? [];
    const isExpanded = !folder.collapsed;
    const isDropTarget = dropTargetFolderId === folder.id;

    return (
      <div
        key={folder.id}
        data-lorebook-library-folder-id={folder.id}
        onDragOver={(event) => handleDragOverZone(event, folder.id)}
        onDragLeave={handleDragLeaveZone}
        onDrop={(event) => handleDropOnZone(event, folder.id)}
        className={cn(
          "rounded-xl border border-transparent bg-[var(--secondary)]/35 transition-colors",
          isDropTarget && "border-amber-400/35 bg-amber-400/10",
        )}
      >
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <button
            type="button"
            onClick={() => handleToggleFolderCollapsed(folder.id, !folder.collapsed)}
            className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title={isExpanded ? "Collapse folder" : "Expand folder"}
            aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
          >
            <ChevronRight
              size="0.75rem"
              className={cn("transition-transform", isExpanded && "rotate-90")}
              aria-hidden="true"
            />
          </button>
          <FolderOpen size="0.875rem" className="shrink-0 text-amber-400" aria-hidden="true" />
          {editingFolderId === folder.id ? (
            <input
              autoFocus
              value={editFolderName}
              onChange={(event) => setEditFolderName(event.target.value)}
              onBlur={() => handleRenameFolder(folder.id)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleRenameFolder(folder.id);
                if (event.key === "Escape") {
                  setEditingFolderId(null);
                  setEditFolderName("");
                }
              }}
              aria-label="Folder name"
              className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs outline-none focus:border-amber-400/50"
            />
          ) : (
            <button
              type="button"
              onClick={() => handleToggleFolderCollapsed(folder.id, !folder.collapsed)}
              className="min-w-0 flex-1 truncate text-left text-xs font-medium text-[var(--foreground)]"
              title={folder.name}
            >
              {folder.name}
            </button>
          )}
          <span className="rounded-md bg-[var(--background)]/60 px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
            {folderLorebooks.length}
          </span>
          {!selectionMode && (
            <>
              <button
                type="button"
                onClick={() => handleStartRenameFolder(folder.id, folder.name)}
                className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                title="Rename folder"
                aria-label={`Rename ${folder.name}`}
              >
                <Pencil size="0.6875rem" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteFolder(folder.id, folder.name)}
                className="rounded-md p-1 text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/15"
                title="Delete folder"
                aria-label={`Delete ${folder.name}`}
              >
                <Trash2 size="0.6875rem" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
        {isExpanded && (
          <div className="flex flex-col gap-1 px-1 pb-1">
            {folderLorebooks.length > 0 ? (
              folderLorebooks.map(renderLorebookRow)
            ) : (
              <div className="rounded-lg border border-dashed border-[var(--border)] px-2 py-2 text-center text-[0.625rem] text-[var(--muted-foreground)]">
                Drop lorebooks here
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const typeFiltering = hasTagFilters(typeFilters);
  const typeSummary = tagFilterSummary(typeFilters);
  const tagFiltering = hasTagFilters(tagFilters);
  const tagSummary = tagFilterSummary(tagFilters);

  const showEmptyState =
    !libraryLoading && sortedLorebooks.length === 0 && (foldersError || filtersActive || displayedFolders.length === 0);
  const showFlatFallback = !libraryLoading && foldersError && sortedLorebooks.length > 0;
  const showRootList = !libraryLoading && !foldersError && (rootLorebooks.length > 0 || draggedLorebookId !== null);

  return (
    <div className="flex flex-col">
      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />

      <CatalogActionBar
        tone="amber"
        selectionMode={selectionMode}
        onCreate={() => openModal("create-lorebook")}
        onImport={() => openModal("import-lorebook")}
        onOpenMaker={() => openModal("lorebook-maker")}
        onToggleSelectionMode={() => {
          if (selectionMode) exitSelectionMode();
          else setSelectionMode(true);
        }}
      />

      <CatalogSearchStrip
        search={search}
        onSearchChange={setSearch}
        placeholder="Search lorebooks"
        sort={sort}
        sortOptions={SORT_OPTIONS}
        onSortChange={setSort}
      />

      <CatalogFilterRow label="Filter lorebooks">
        <CatalogFilterPill
          tone="amber"
          active={activeFilter === "all"}
          pressed={activeFilter === "all"}
          title="All lorebooks"
          onClick={() => setActiveFilter("all")}
        >
          <Layers size="0.5625rem" className="shrink-0" aria-hidden="true" />
          All
        </CatalogFilterPill>
        <CatalogFilterPill
          tone="amber"
          active={activeFilter === "active"}
          pressed={activeFilter === "active"}
          title="Lorebooks active in the current chat"
          onClick={() => setActiveFilter("active")}
        >
          <Zap size="0.5625rem" className="shrink-0" aria-hidden="true" />
          Active
        </CatalogFilterPill>
        <CatalogFilterPill
          tone="amber"
          active={typeFiltering || typesExpanded}
          expanded={typesExpanded}
          onClick={() => setTypesExpanded((open) => !open)}
        >
          Type{typeSummary && <span className="ml-0.5 opacity-70">· {typeSummary}</span>}
          <ChevronDown
            size="0.625rem"
            className={cn("transition-transform", typesExpanded && "rotate-180")}
            aria-hidden="true"
          />
        </CatalogFilterPill>
        {allTags.length > 0 && (
          <CatalogFilterPill
            tone="amber"
            active={tagFiltering || tagsExpanded}
            expanded={tagsExpanded}
            onClick={() => setTagsExpanded((open) => !open)}
          >
            <Tag size="0.625rem" aria-hidden="true" />
            Tags ({allTags.length}){tagSummary && <span className="ml-0.5 opacity-70">· {tagSummary}</span>}
            <ChevronDown
              size="0.625rem"
              className={cn("transition-transform", tagsExpanded && "rotate-180")}
              aria-hidden="true"
            />
          </CatalogFilterPill>
        )}
      </CatalogFilterRow>

      {typesExpanded && (
        <div className="flex flex-wrap gap-1 border-b border-[var(--border)]/60 p-2">
          {typeFiltering && <TagFilterClear onClear={() => setTypeFilters(NO_TAG_FILTERS)} />}
          {TYPE_CATEGORIES.map((category) => (
            <TagFilterChip
              key={category.id}
              tag={category.label}
              noun="Type"
              tone="amber"
              mode={typeFilters[category.id]}
              onCycle={() => setTypeFilters((filters) => cycleTagFilter(filters, category.id))}
            />
          ))}
        </div>
      )}

      {allTags.length > 0 && tagsExpanded && (
        <div className="flex flex-wrap gap-1 border-b border-[var(--border)]/60 p-2">
          {tagFiltering && <TagFilterClear onClear={() => setTagFilters(NO_TAG_FILTERS)} />}
          {allTags.map((tag) => (
            <TagFilterChip
              key={tag}
              tag={tag}
              tone="amber"
              mode={tagFilters[tag]}
              onCycle={() => setTagFilters((filters) => cycleTagFilter(filters, tag))}
              onDelete={() => void handleDeleteTag(tag)}
            />
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 px-3 pb-3 pt-0.5">
        {selectionMode && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
              {selectedLorebookIds.size} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedLorebookIds(new Set(sortedLorebooks.map((lorebook) => lorebook.id)))}
              disabled={sortedLorebooks.length === 0}
              className="rounded-lg px-2.5 py-1 text-[0.625rem] font-medium text-amber-400 transition-colors hover:bg-[var(--accent)] disabled:opacity-40"
            >
              Select visible
            </button>
            <button
              type="button"
              onClick={() => setSelectedLorebookIds(new Set())}
              disabled={selectedLorebookIds.size === 0}
              className="rounded-lg px-2.5 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40"
            >
              Clear
            </button>
            {folderMoveOptions.length > 0 && (
              <select
                value=""
                disabled={selectedLorebookIds.size === 0 || moveLorebookItem.isPending}
                aria-label="Move selected lorebooks to folder"
                title="Move to folder"
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value) return;
                  void handleMoveSelectedToFolder(value === MOVE_TO_UNFILED ? null : value);
                }}
                className="h-6 max-w-[9rem] rounded-lg border border-[var(--border)] bg-[var(--background)] px-1.5 text-[0.625rem] font-medium text-[var(--foreground)] outline-none transition-colors focus:border-amber-400/50 disabled:opacity-40"
              >
                <option value="">Move to folder…</option>
                <option value={MOVE_TO_UNFILED}>Unfiled</option>
                {folderMoveOptions.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void handleDeleteSelected()}
              disabled={selectedLorebookIds.size === 0}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--destructive)]/12 px-2.5 py-1 text-[0.625rem] font-medium text-[var(--destructive)] transition-all hover:bg-[var(--destructive)]/20 disabled:opacity-40"
            >
              <Trash2 size="0.6875rem" aria-hidden="true" />
              Delete
            </button>
            <button
              type="button"
              onClick={() => setExportDialogOpen(true)}
              disabled={selectedLorebookIds.size === 0 || exportingSelected}
              className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-2.5 py-1 text-[0.625rem] font-medium text-white transition-all hover:opacity-90 disabled:opacity-40"
            >
              <Upload size="0.6875rem" aria-hidden="true" />
              {exportingSelected ? "Exporting..." : "Export ZIP"}
            </button>
            <button
              type="button"
              onClick={exitSelectionMode}
              className="rounded-lg px-2.5 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              Done
            </button>
          </div>
        )}

        <ExportFormatDialog
          open={exportDialogOpen}
          title="Export Lorebooks"
          description="Native keeps De-Koi lorebook metadata and folders. Compatible exports SillyTavern-friendly JSON."
          compatibleDescription="Exports SillyTavern-compatible world info JSON files inside the ZIP."
          onClose={() => setExportDialogOpen(false)}
          onSelect={(format) => void handleExportSelected(format)}
        />

        {!libraryLoading && !foldersError && (
          <div className="mt-1">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 px-1 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                <FolderOpen size="0.6875rem" aria-hidden="true" />
                Folders ({folderList.length})
              </span>
              <button
                type="button"
                onClick={handleCreateFolder}
                className="rounded-lg p-1 text-[var(--muted-foreground)] transition-all hover:bg-[var(--accent)] hover:text-amber-400"
                title="Create folder"
                aria-label="Create folder"
              >
                <FolderPlus size="0.8125rem" aria-hidden="true" />
              </button>
            </div>

            {displayedFolders.length > 0 && (
              <div className="mt-1 flex flex-col gap-1">{displayedFolders.map(renderFolder)}</div>
            )}
          </div>
        )}

        {libraryLoading && (
          <div className="flex flex-col gap-2 py-2">
            {[1, 2, 3].map((item) => (
              <div key={item} className="shimmer h-16 rounded-xl" />
            ))}
          </div>
        )}

        {!libraryLoading && foldersError && (
          <div className="rounded-xl border border-[var(--destructive)]/25 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]">
            <p>Could not load lorebook folders.</p>
            <button
              type="button"
              onClick={() => void refetchFolders()}
              className="mt-1 rounded-md px-2 py-1 text-[0.625rem] font-medium ring-1 ring-[var(--destructive)]/30 hover:bg-[var(--destructive)]/10"
            >
              Retry
            </button>
          </div>
        )}

        {showEmptyState && (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <div className="animate-float flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400/20 to-orange-500/20">
              <BookOpen size="1.25rem" className="text-amber-400" aria-hidden="true" />
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              {rawLorebooks.length === 0 ? "No lorebooks yet — create one!" : "No lorebooks match the current filters."}
            </p>
          </div>
        )}

        {showFlatFallback && <div className="flex flex-col gap-1">{sortedLorebooks.map(renderLorebookRow)}</div>}

        {showRootList && (
          <div
            data-lorebook-library-root
            onDragOver={(event) => handleDragOverZone(event, null)}
            onDragLeave={handleDragLeaveZone}
            onDrop={(event) => handleDropOnZone(event, null)}
            className={cn(
              "flex flex-col gap-2 rounded-xl transition-colors",
              draggedLorebookId && "min-h-8",
              dropTargetFolderId === null && "bg-[var(--sidebar-accent)]/45 ring-1 ring-amber-400/35",
            )}
          >
            {shouldGroupRootByCategory ? (
              TYPE_CATEGORIES.map((category) => {
                const items = groupedRootLorebooks.get(category.id);
                if (!items || items.length === 0) return null;
                const CategoryIcon = category.icon;
                return (
                  <div key={category.id} className="flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 px-1 pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                      <CategoryIcon size="0.6875rem" aria-hidden="true" />
                      <span>{category.label}</span>
                      <span className="opacity-70">({items.length})</span>
                    </div>
                    {items.map(renderLorebookRow)}
                  </div>
                );
              })
            ) : (
              <div className="flex flex-col gap-1">{rootLorebooks.map(renderLorebookRow)}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
