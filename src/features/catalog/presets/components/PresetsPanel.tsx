import { useCallback, useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Sliders,
  Star,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { PromptPreset } from "../../../../engine/contracts/types/prompt";
import { boolish } from "../../../../engine/generation/runtime-records";
import { isRecord } from "../../../../engine/shared/value-readers";
import { exportApi } from "../../../../shared/api/export-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  useCustomToolCapabilities,
  useCustomTools,
  useDeleteCustomTool,
  useSetCustomToolEnabled,
  type CustomToolRow,
} from "../../agents/index";
import { useUpdateChat, useUpdateChatMetadata } from "../../chats/index";
import { CatalogListRow, CatalogListState } from "../../components/CatalogListPrimitives";
import {
  CatalogActionBar,
  CatalogRowActions,
  CatalogSearchStrip,
  catalogRowActionsRowProps,
  type CatalogRowAction,
} from "../../components/CatalogPanelControls";
import {
  getNextUnnamedLibraryFolderName,
  useCreateLibraryFolder,
  useDeleteLibraryFolder,
  useLibraryFolders,
  useMoveLibraryItem,
  useUpdateLibraryFolder,
} from "../../library-folders";
import { RegexScriptsSection } from "../../regex-scripts/shell";
import { useDeletePreset, useDuplicatePreset, usePresets, useSetDefaultPreset } from "../hooks/use-presets";
import { normalizeChoiceSelections } from "../lib/choice-selections";
import { ChoiceSelectionModal } from "./ChoiceSelectionModal";

const PRESET_LIBRARY_DRAG_MIME = "application/x-de-koi-preset-id";
const MOVE_TO_UNFILED = "__unfiled__";

function isDefaultPreset(preset: PromptPreset): boolean {
  return boolish(preset.isDefault ?? (preset as { default?: unknown }).default, false);
}

function countToolParameters(schema: unknown): number {
  if (!isRecord(schema)) return 0;
  const props = schema.properties;
  if (!isRecord(props)) return 0;
  return Object.keys(props).length;
}

function isToolEnabled(value: unknown): boolean {
  return boolish(value, false);
}

export function PresetsPanel() {
  const { data: presets, isLoading } = usePresets();
  const deletePreset = useDeletePreset();
  const duplicatePreset = useDuplicatePreset();
  const setDefaultPreset = useSetDefaultPreset();
  const updateChat = useUpdateChat();
  const updateMetadata = useUpdateChatMetadata();

  const { data: customTools } = useCustomTools();
  const { data: customToolCapabilities } = useCustomToolCapabilities();
  const deleteCustomTool = useDeleteCustomTool();
  const setCustomToolEnabled = useSetCustomToolEnabled();

  const {
    data: presetFolders,
    isLoading: foldersLoading,
    isError: foldersError,
    refetch: refetchFolders,
  } = useLibraryFolders("presets");
  const createPresetFolder = useCreateLibraryFolder("presets");
  const updatePresetFolder = useUpdateLibraryFolder("presets");
  const deletePresetFolder = useDeleteLibraryFolder("presets");
  const movePresetItem = useMoveLibraryItem("presets");

  const activeChat = useChatStore((state) => state.activeChat);
  const openModal = useUIStore((state) => state.openModal);
  const openPresetDetail = useUIStore((state) => state.openPresetDetail);
  const openToolDetail = useUIStore((state) => state.openToolDetail);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPresetIds, setSelectedPresetIds] = useState<Set<string>>(new Set());
  const [exportingSelected, setExportingSelected] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState("");
  const [draggedPresetId, setDraggedPresetId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null | undefined>(undefined);
  const [choiceModalPresetId, setChoiceModalPresetId] = useState<string | null>(null);

  const presetList = useMemo(() => (presets ?? []) as PromptPreset[], [presets]);
  const folderList = useMemo(() => presetFolders ?? [], [presetFolders]);
  const customToolRows = useMemo(() => (customTools ?? []) as CustomToolRow[], [customTools]);

  const filteredPresets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return presetList;
    return presetList.filter(
      (preset) => preset.name.toLowerCase().includes(query) || (preset.description ?? "").toLowerCase().includes(query),
    );
  }, [presetList, searchQuery]);

  const folderIds = useMemo(() => new Set(folderList.map((folder) => folder.id)), [folderList]);
  const foldersReady = !foldersLoading && !foldersError;
  const libraryLoading = isLoading || foldersLoading;
  const searchActive = searchQuery.trim().length > 0;

  const rootPresets = useMemo(
    () => filteredPresets.filter((preset) => !preset.folderId || !folderIds.has(preset.folderId)),
    [filteredPresets, folderIds],
  );

  const presetsByFolder = useMemo(() => {
    const map = new Map<string, PromptPreset[]>();
    for (const folder of folderList) map.set(folder.id, []);
    for (const preset of filteredPresets) {
      if (preset.folderId && map.has(preset.folderId)) {
        map.get(preset.folderId)?.push(preset);
      }
    }
    return map;
  }, [filteredPresets, folderList]);

  const displayedFolders = useMemo(() => {
    if (!searchActive) return folderList;
    return folderList.filter((folder) => (presetsByFolder.get(folder.id)?.length ?? 0) > 0);
  }, [folderList, presetsByFolder, searchActive]);

  const canAssignToActiveChat = Boolean(activeChat && activeChat.mode !== "conversation");
  const canDragPresets = foldersReady && folderList.length > 0 && !selectionMode;

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedPresetIds(new Set());
  }, []);

  const toggleSelection = useCallback((presetId: string) => {
    setSelectedPresetIds((prev) => {
      const next = new Set(prev);
      if (next.has(presetId)) next.delete(presetId);
      else next.add(presetId);
      return next;
    });
  }, []);

  const selectPreset = useCallback(
    async (newId: string | null) => {
      if (!activeChat) return;
      if (activeChat.mode === "conversation") {
        toast.warning("Prompt presets are not used in Conversation mode.");
        return;
      }

      const previousId = activeChat.promptPresetId ?? null;
      try {
        await updateChat.mutateAsync({ id: activeChat.id, promptPresetId: newId });
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't update chat preset. Try again." }));
        return;
      }

      try {
        await updateMetadata.mutateAsync({ id: activeChat.id, presetChoices: {} });
      } catch (error) {
        try {
          await updateChat.mutateAsync({ id: activeChat.id, promptPresetId: previousId });
          toast.error(toUserMessage(error, { fallback: "Couldn't reset preset choices. Previous preset restored." }));
        } catch (rollbackError) {
          toast.error(
            toUserMessage(rollbackError, {
              fallback: "Couldn't reset preset choices or restore the previous preset.",
            }),
          );
        }
        return;
      }

      if (newId) {
        try {
          const variables = await storageApi.list<unknown>("prompt-variables", { filters: { presetId: newId } });
          if (Array.isArray(variables) && variables.length > 0) {
            setChoiceModalPresetId(newId);
          }
        } catch {
          // Non-fatal: the preset is assigned; choices can be configured from chat settings.
        }
      }
    },
    [activeChat, updateChat, updateMetadata],
  );

  const handleMoveSelectedToFolder = useCallback(
    async (folderId: string | null) => {
      const presetById = new Map(presetList.map((preset) => [preset.id, preset]));
      const ids = [...selectedPresetIds].filter((id) => {
        const existingFolderId = presetById.get(id)?.folderId ?? null;
        const normalizedFolderId = existingFolderId && folderIds.has(existingFolderId) ? existingFolderId : null;
        return normalizedFolderId !== folderId;
      });
      if (ids.length === 0) return;

      const results = await Promise.allSettled(ids.map((id) => movePresetItem.mutateAsync({ itemId: id, folderId })));
      const failedCount = results.filter((result) => result.status === "rejected").length;
      const movedCount = ids.length - failedCount;
      const folderName = folderId ? folderList.find((folder) => folder.id === folderId)?.name : null;

      if (movedCount > 0) {
        const plural = movedCount === 1 ? "" : "s";
        toast.success(
          folderName
            ? `Moved ${movedCount} preset${plural} to "${folderName}"`
            : `Moved ${movedCount} preset${plural} out of folders`,
        );
      }
      if (failedCount > 0) {
        toast.error(`Couldn't move ${failedCount} preset${failedCount === 1 ? "" : "s"}. Try again.`);
      }
    },
    [folderIds, folderList, movePresetItem, presetList, selectedPresetIds],
  );

  const handleDeleteSelected = useCallback(async () => {
    const ids = [...selectedPresetIds];
    if (ids.length === 0) return;
    if (
      !(await showConfirmDialog({
        title: "Delete Presets",
        message: `Delete ${ids.length} preset${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
        confirmLabel: "Delete",
        tone: "destructive",
      }))
    ) {
      return;
    }

    const results = await Promise.allSettled(ids.map((id) => deletePreset.mutateAsync(id)));
    const failedIds = ids.filter((_, index) => results[index]?.status === "rejected");
    const deletedCount = ids.length - failedIds.length;

    if (deletedCount > 0) {
      toast.success(`Deleted ${deletedCount} preset${deletedCount === 1 ? "" : "s"}`);
    }
    if (failedIds.length > 0) {
      setSelectedPresetIds(new Set(failedIds));
      toast.error(`Couldn't delete ${failedIds.length} preset${failedIds.length === 1 ? "" : "s"}. Try again.`);
      return;
    }
    exitSelectionMode();
  }, [deletePreset, exitSelectionMode, selectedPresetIds]);

  const handleExportSelected = useCallback(async () => {
    const ids = [...selectedPresetIds];
    if (ids.length === 0) return;
    setExportingSelected(true);
    try {
      exportApi.triggerDownload(await exportApi.promptsBulk(ids));
      toast.success(`Exported ${ids.length} preset${ids.length === 1 ? "" : "s"}`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't export presets. Try again." }));
    } finally {
      setExportingSelected(false);
    }
  }, [selectedPresetIds]);

  const handleCreateFolder = useCallback(() => {
    createPresetFolder.mutate({ name: getNextUnnamedLibraryFolderName(folderList) });
  }, [createPresetFolder, folderList]);

  const handleRenameFolder = useCallback(
    (folderId: string) => {
      const trimmed = editFolderName.trim();
      setEditingFolderId(null);
      setEditFolderName("");
      if (!trimmed) return;
      updatePresetFolder.mutate({ id: folderId, name: trimmed });
    },
    [editFolderName, updatePresetFolder],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string, name: string) => {
      if (
        !(await showConfirmDialog({
          title: "Delete Folder",
          message: `Delete "${name}"? Presets inside it move back to the main list.`,
          confirmLabel: "Delete",
          tone: "destructive",
        }))
      ) {
        return;
      }
      deletePresetFolder.mutate(folderId);
    },
    [deletePresetFolder],
  );

  const clearDragState = useCallback(() => {
    setDraggedPresetId(null);
    setDropTargetFolderId(undefined);
  }, []);

  const handlePresetDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, presetId: string) => {
      if (!canDragPresets) {
        event.preventDefault();
        return;
      }
      event.stopPropagation();
      setDraggedPresetId(presetId);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(PRESET_LIBRARY_DRAG_MIME, presetId);
      event.dataTransfer.setData("text/plain", presetId);
    },
    [canDragPresets],
  );

  const handleDragOverTarget = useCallback(
    (event: DragEvent<HTMLDivElement>, folderId: string | null) => {
      if (!draggedPresetId) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropTargetFolderId((current) => (current === folderId ? current : folderId));
    },
    [draggedPresetId],
  );

  const handleDragLeaveTarget = useCallback((event: DragEvent<HTMLDivElement>) => {
    const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (related && event.currentTarget.contains(related)) return;
    setDropTargetFolderId(undefined);
  }, []);

  const handleDropOnTarget = useCallback(
    (event: DragEvent<HTMLDivElement>, folderId: string | null) => {
      event.preventDefault();
      event.stopPropagation();
      const presetId =
        draggedPresetId ||
        event.dataTransfer.getData(PRESET_LIBRARY_DRAG_MIME) ||
        event.dataTransfer.getData("text/plain");
      if (!presetId) {
        clearDragState();
        return;
      }
      const existingFolderId = presetList.find((preset) => preset.id === presetId)?.folderId ?? null;
      const normalizedFolderId = existingFolderId && folderIds.has(existingFolderId) ? existingFolderId : null;
      if (normalizedFolderId !== folderId) {
        movePresetItem.mutate({ itemId: presetId, folderId });
      }
      clearDragState();
    },
    [clearDragState, draggedPresetId, folderIds, movePresetItem, presetList],
  );

  const renderPresetRow = (preset: PromptPreset) => {
    const isAssigned = activeChat?.promptPresetId === preset.id;
    const isDefault = isDefaultPreset(preset);
    const isSelected = selectedPresetIds.has(preset.id);
    const sectionCount = Array.isArray(preset.sectionOrder) ? preset.sectionOrder.length : 0;
    const assignTitle = isAssigned ? "Unassign from chat" : "Assign to chat";

    const actions: CatalogRowAction[] = [];
    if (canAssignToActiveChat) {
      actions.push({
        key: "assign",
        label: assignTitle,
        title: assignTitle,
        icon: <Check size="0.75rem" aria-hidden="true" />,
        className: isAssigned
          ? "text-[var(--primary)] hover:bg-[var(--primary)]/15"
          : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--primary)]",
        onClick: () => void selectPreset(isAssigned ? null : preset.id),
      });
    }
    actions.push(
      {
        key: "default",
        label: isDefault ? "Default preset" : "Set as default",
        title: isDefault ? "Default preset" : "Set as default",
        icon: <Star size="0.75rem" className={cn(isDefault && "fill-current")} aria-hidden="true" />,
        className: isDefault
          ? "text-amber-400 hover:bg-amber-400/15"
          : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-amber-400",
        onClick: () => setDefaultPreset.mutate(preset.id),
      },
      {
        key: "copy",
        label: "Copy",
        title: "Copy",
        icon: <Copy size="0.75rem" aria-hidden="true" />,
        className: "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
        onClick: () => duplicatePreset.mutate(preset.id),
      },
      {
        key: "delete",
        label: "Delete",
        title: "Delete",
        icon: <Trash2 size="0.75rem" aria-hidden="true" />,
        className: "text-[var(--muted-foreground)] hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]",
        onClick: async () => {
          if (
            await showConfirmDialog({
              title: "Delete Preset",
              message: `Delete "${preset.name}"? This cannot be undone.`,
              confirmLabel: "Delete",
              tone: "destructive",
            })
          ) {
            deletePreset.mutate(preset.id);
          }
        },
      },
    );

    const rowActionProps = catalogRowActionsRowProps(actions.length);

    return (
      <div
        key={preset.id}
        draggable={canDragPresets}
        onDragStart={(event) => handlePresetDragStart(event, preset.id)}
        onDragEnd={clearDragState}
        onClick={() => {
          if (selectionMode) toggleSelection(preset.id);
          else openPresetDetail(preset.id);
        }}
        style={selectionMode ? undefined : rowActionProps.style}
        className={cn(
          "group relative flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition-colors hover:bg-[var(--sidebar-accent)]",
          !selectionMode && rowActionProps.className,
          isAssigned ? "border-[var(--primary)]/45 bg-[var(--primary)]/8" : "border-transparent",
          isSelected && "border-[var(--primary)]/50 bg-[var(--primary)]/12",
          draggedPresetId === preset.id && "opacity-45",
        )}
      >
        {selectionMode && (
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleSelection(preset.id)}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Select ${preset.name}`}
            className="h-4 w-4 shrink-0 accent-[var(--primary)]"
          />
        )}

        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
            isAssigned
              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)]",
          )}
        >
          <Sliders size="0.875rem" aria-hidden="true" />
        </span>

        <div className={cn("min-w-0 flex-1", !selectionMode && "pr-8 max-md:pr-0")}>
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-[var(--foreground)]">{preset.name}</span>
            {isDefault && (
              <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[0.5625rem] font-medium text-amber-400">
                Default
              </span>
            )}
            {isAssigned && (
              <span className="shrink-0 rounded-full bg-[var(--primary)]/15 px-1.5 py-0.5 text-[0.5625rem] font-medium text-[var(--primary)]">
                Active
              </span>
            )}
          </div>
          {preset.description && (
            <div className="mt-0.5 truncate text-[0.625rem] text-[var(--muted-foreground)]">{preset.description}</div>
          )}
          <div className="mt-0.5 text-[0.5625rem] text-[var(--muted-foreground)]">
            {sectionCount} section{sectionCount === 1 ? "" : "s"}
          </div>
        </div>

        {!selectionMode && <CatalogRowActions actions={actions} collapseOnPhone />}
      </div>
    );
  };

  const renderFolder = (folder: (typeof folderList)[number]) => {
    const folderPresets = presetsByFolder.get(folder.id) ?? [];
    const isExpanded = !folder.collapsed;
    const isDropTarget = dropTargetFolderId === folder.id;

    return (
      <div
        key={folder.id}
        data-preset-library-folder-id={folder.id}
        onDragOver={(event) => handleDragOverTarget(event, folder.id)}
        onDragLeave={handleDragLeaveTarget}
        onDrop={(event) => handleDropOnTarget(event, folder.id)}
        className={cn(
          "rounded-xl border border-transparent bg-[var(--secondary)]/35 transition-colors",
          isDropTarget && "border-[var(--primary)]/40 bg-[var(--primary)]/10",
        )}
      >
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <button
            type="button"
            onClick={() => updatePresetFolder.mutate({ id: folder.id, collapsed: !folder.collapsed })}
            className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title={isExpanded ? "Collapse folder" : "Expand folder"}
          >
            <ChevronRight size="0.75rem" className={cn("transition-transform", isExpanded && "rotate-90")} />
          </button>
          <FolderOpen size="0.875rem" className="shrink-0 text-[var(--primary)]" />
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
              className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs outline-none focus:border-[var(--primary)]"
            />
          ) : (
            <button
              type="button"
              onClick={() => updatePresetFolder.mutate({ id: folder.id, collapsed: !folder.collapsed })}
              className="min-w-0 flex-1 truncate text-left text-xs font-medium text-[var(--foreground)]"
              title={folder.name}
            >
              {folder.name}
            </button>
          )}
          <span className="rounded-md bg-[var(--background)]/60 px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
            {folderPresets.length}
          </span>
          {!selectionMode && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditingFolderId(folder.id);
                  setEditFolderName(folder.name);
                }}
                className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                title="Rename folder"
              >
                <Pencil size="0.6875rem" />
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteFolder(folder.id, folder.name)}
                className="rounded-md p-1 text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/15"
                title="Delete folder"
              >
                <Trash2 size="0.6875rem" />
              </button>
            </>
          )}
        </div>
        {isExpanded && (
          <div className="flex flex-col gap-1 px-1 pb-1">
            {folderPresets.length > 0 ? (
              folderPresets.map(renderPresetRow)
            ) : (
              <div className="rounded-lg border border-dashed border-[var(--border)] px-2 py-2 text-center text-[0.625rem] text-[var(--muted-foreground)]">
                Drop presets here
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const scriptExecutionEnabled = customToolCapabilities?.scriptExecutionEnabled;
  const showEmptyState =
    !libraryLoading && filteredPresets.length === 0 && (foldersError || searchActive || displayedFolders.length === 0);

  return (
    <div className="flex flex-col">
      <CatalogActionBar
        tone="koi"
        selectionMode={selectionMode}
        onCreate={() => openModal("create-preset")}
        onImport={() => openModal("import-preset")}
        onToggleSelectionMode={() => {
          if (selectionMode) exitSelectionMode();
          else setSelectionMode(true);
        }}
      />

      <CatalogSearchStrip search={searchQuery} onSearchChange={setSearchQuery} placeholder="Search presets" />

      {selectionMode && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)]/60 bg-[var(--secondary)]/40 px-3 py-2 text-[0.6875rem]">
          <button
            type="button"
            onClick={() => setSelectedPresetIds(new Set(filteredPresets.map((preset) => preset.id)))}
            className="rounded-md bg-[var(--secondary)] px-2 py-1 text-[var(--foreground)] hover:bg-[var(--accent)]"
          >
            Select visible
          </button>
          <button
            type="button"
            onClick={() => setSelectedPresetIds(new Set())}
            disabled={selectedPresetIds.size === 0}
            className="rounded-md bg-[var(--secondary)] px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] disabled:opacity-40"
          >
            Clear
          </button>
          {foldersReady && folderList.length > 0 && (
            <select
              aria-label="Move selected presets to folder"
              value=""
              disabled={selectedPresetIds.size === 0 || movePresetItem.isPending}
              onChange={(event) => {
                const value = event.target.value;
                if (!value) return;
                void handleMoveSelectedToFolder(value === MOVE_TO_UNFILED ? null : value);
              }}
              className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[0.6875rem] text-[var(--foreground)] disabled:opacity-40"
            >
              <option value="">Move to folder…</option>
              <option value={MOVE_TO_UNFILED}>Main list (unfiled)</option>
              {folderList.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void handleDeleteSelected()}
            disabled={selectedPresetIds.size === 0}
            className="rounded-md bg-[var(--destructive)]/15 px-2 py-1 text-[var(--destructive)] hover:bg-[var(--destructive)]/25 disabled:opacity-40"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={() => void handleExportSelected()}
            disabled={selectedPresetIds.size === 0 || exportingSelected}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)]/15 px-2 py-1 text-[var(--primary)] hover:bg-[var(--primary)]/25 disabled:opacity-40"
          >
            <Download size="0.6875rem" aria-hidden="true" />
            Export ZIP
          </button>
          <button
            type="button"
            onClick={exitSelectionMode}
            className="ml-auto rounded-md px-2 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
          >
            Done
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2 p-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
            Presets ({filteredPresets.length})
          </span>
          {foldersReady && !selectionMode && (
            <button
              type="button"
              onClick={handleCreateFolder}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="New folder"
            >
              <FolderPlus size="0.75rem" aria-hidden="true" /> Folder
            </button>
          )}
        </div>

        {foldersError && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-2 text-[0.6875rem] text-red-300">
            <span>Couldn&apos;t load preset folders.</span>
            <button
              type="button"
              onClick={() => void refetchFolders()}
              className="shrink-0 font-semibold underline underline-offset-2"
            >
              Retry
            </button>
          </div>
        )}

        {libraryLoading ? (
          <div className="space-y-2">
            <div className="shimmer h-14 rounded-xl bg-[var(--secondary)]/60" />
            <div className="shimmer h-14 rounded-xl bg-[var(--secondary)]/60" />
            <div className="shimmer h-14 rounded-xl bg-[var(--secondary)]/60" />
          </div>
        ) : showEmptyState ? (
          <CatalogListState
            state="empty"
            label="presets"
            message={searchActive ? "No presets match your search." : undefined}
          />
        ) : foldersError ? (
          <div className="flex flex-col gap-1">{filteredPresets.map(renderPresetRow)}</div>
        ) : (
          <div className="flex flex-col gap-2">
            {displayedFolders.length > 0 && (
              <div className="flex flex-col gap-1.5">{displayedFolders.map(renderFolder)}</div>
            )}
            <div
              data-preset-library-root
              onDragOver={(event) => handleDragOverTarget(event, null)}
              onDragLeave={handleDragLeaveTarget}
              onDrop={(event) => handleDropOnTarget(event, null)}
              className={cn(
                "flex flex-col gap-1 rounded-xl border border-transparent transition-colors",
                dropTargetFolderId === null && "border-[var(--primary)]/40 bg-[var(--primary)]/10 p-1",
              )}
            >
              {rootPresets.map(renderPresetRow)}
            </div>
          </div>
        )}

        <RegexScriptsSection title="Regexes" className="mt-1" />

        <PanelSection
          title="Functions"
          icon={<Wrench size="0.8125rem" />}
          action={
            <button
              type="button"
              onClick={() => openToolDetail("__new__")}
              className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)]"
              title="Create custom tool"
            >
              <Plus size="0.8125rem" aria-hidden="true" />
            </button>
          }
        >
          {customToolRows.length === 0 ? (
            <CatalogListState state="empty" label="functions" />
          ) : (
            <div className="flex flex-col gap-1">
              {customToolRows.map((tool) => {
                const pendingEnabled = setCustomToolEnabled.pendingEnabledById?.get(tool.id);
                const enabled = pendingEnabled ?? isToolEnabled(tool.enabled);
                const togglePending = setCustomToolEnabled.pendingEnabledById?.has(tool.id) ?? false;
                const paramCount = countToolParameters(tool.parametersSchema);
                const scriptDisabled = tool.executionType === "script" && scriptExecutionEnabled === false;

                return (
                  <CatalogListRow
                    key={tool.id}
                    className={cn("group relative flex items-center gap-2 p-2", !enabled && "opacity-55")}
                  >
                    <button
                      type="button"
                      onClick={() => openToolDetail(tool.id)}
                      className="min-w-0 flex-1 pr-20 text-left max-md:pr-0"
                    >
                      <div className="truncate font-mono text-xs font-medium text-[var(--foreground)]">{tool.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.5625rem] text-[var(--muted-foreground)]">
                        <span className="rounded bg-[var(--secondary)] px-1.5 py-0.5">{tool.executionType}</span>
                        <span>
                          {paramCount} param{paramCount === 1 ? "" : "s"}
                        </span>
                        {scriptDisabled && (
                          <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-amber-400">Script disabled</span>
                        )}
                      </div>
                    </button>
                    <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:static max-md:translate-y-0 max-md:opacity-100">
                      <button
                        type="button"
                        disabled={togglePending}
                        aria-busy={togglePending}
                        title={enabled ? "Disable function" : "Enable function"}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (setCustomToolEnabled.setEnabled) {
                            setCustomToolEnabled.setEnabled({ id: tool.id, enabled: !enabled });
                          } else {
                            setCustomToolEnabled.mutate({ id: tool.id, enabled: !enabled });
                          }
                        }}
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-wait disabled:opacity-60"
                      >
                        {enabled ? (
                          <ToggleRight size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
                        ) : (
                          <ToggleLeft size="0.875rem" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Edit function"
                        onClick={(event) => {
                          event.stopPropagation();
                          openToolDetail(tool.id);
                        }}
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--primary)]"
                      >
                        <Pencil size="0.75rem" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        title="Delete function"
                        onClick={async (event) => {
                          event.stopPropagation();
                          if (
                            await showConfirmDialog({
                              title: "Delete Function",
                              message: `Delete "${tool.name}"?`,
                              confirmLabel: "Delete",
                              tone: "destructive",
                            })
                          ) {
                            deleteCustomTool.mutate(tool.id);
                          }
                        }}
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--destructive)]"
                      >
                        <Trash2 size="0.75rem" aria-hidden="true" />
                      </button>
                    </div>
                  </CatalogListRow>
                );
              })}
            </div>
          )}
        </PanelSection>
      </div>

      {activeChat && (
        <ChoiceSelectionModal
          open={Boolean(choiceModalPresetId)}
          onClose={() => setChoiceModalPresetId(null)}
          presetId={choiceModalPresetId}
          chatId={activeChat.id}
          existingChoices={normalizeChoiceSelections(activeChat.metadata?.presetChoices)}
        />
      )}
    </div>
  );
}

function PanelSection({
  title,
  icon,
  action,
  defaultOpen = true,
  children,
}: {
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="mb-1 border-b border-[var(--border)] pb-1 last:border-b-0">
      <div className="flex items-center gap-1.5 px-1 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="flex flex-1 items-center gap-1.5 text-left"
        >
          <span className="text-[var(--muted-foreground)]">{icon}</span>
          <span className="text-[0.6875rem] font-semibold">{title}</span>
          <ChevronDown
            size="0.6875rem"
            className={cn("text-[var(--muted-foreground)] transition-transform", open && "rotate-180")}
          />
        </button>
        {action}
      </div>
      {open && <div className="px-0.5">{children}</div>}
    </div>
  );
}
