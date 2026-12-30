import { useMemo, type DragEvent as ReactDragEvent, type ReactNode, type RefObject } from "react";
import { BookOpen, Folder, Hash, Plus } from "lucide-react";
import type {
  Lorebook,
  LorebookActivationTraceEntry,
  LorebookEntry,
  LorebookFolder,
} from "../../../../../engine/contracts/types/lorebook";
import { cn } from "../../../../../shared/lib/utils";
import { buildFolderForest } from "../../lib/lorebook-folder-tree";
import { LorebookEntryRow } from "../entries/LorebookEntryRow";
import { LorebookFolderRow } from "../entries/LorebookFolderRow";
import { estimateTokens } from "../shared/LorebookFormFields";
import { LorebookEntriesToolbar, LorebookEntrySelectionToolbar, type EntrySortKey } from "./LorebookEntriesToolbar";
import { LorebookKeywordTestPanel } from "./LorebookKeywordTestPanel";
import type { EntryDropTarget, FolderDropTarget } from "./use-lorebook-editor-drag-drop";

interface LorebookEntriesTabProps {
  lorebookId: string;
  entries: LorebookEntry[];
  filteredEntries: LorebookEntry[];
  folders: LorebookFolder[];
  characters: Array<{ id: string; name: string; tags: string[] }>;
  characterTags: string[];
  expandedEntryId: string | null;
  onToggleExpandEntry: (entryId: string) => void;
  collapsedFolderIds: ReadonlySet<string>;
  onToggleCollapseFolder: (folderId: string) => void;
  search: string;
  sort: EntrySortKey;
  showFolderGrouping: boolean;
  onSearchChange: (value: string) => void;
  onSortChange: (sort: EntrySortKey) => void;
  onAddFolder: () => void;
  onAddEntry: () => void;
  // Selection
  selectionMode: boolean;
  selectedEntryIds: ReadonlySet<string>;
  visibleEntryCount: number;
  transferTargetLorebooks: Lorebook[];
  transferTargetId: string;
  transferPending: boolean;
  unvectorizePending: boolean;
  onToggleSelectionMode: () => void;
  onToggleEntrySelection: (entryId: string) => void;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onTransferTargetChange: (id: string) => void;
  onCopySelected: () => void;
  onMoveSelected: () => void;
  onUnvectorizeSelected: () => void;
  onExitSelectionMode: () => void;
  // Keyword test
  keywordTestOpen: boolean;
  keywordTestText: string;
  keywordPreviewActive: boolean;
  previewMatches: ReadonlyMap<string, "matched" | "constant">;
  traceEntries: LorebookActivationTraceEntry[];
  visibleTraceEntryIds: string[];
  visibleEnabledEntryCount: number;
  onKeywordTestOpenChange: (open: boolean) => void;
  onKeywordTestTextChange: (text: string) => void;
  // Drag-and-drop
  canReorderEntries: boolean;
  canReorderFolders: boolean;
  draggedEntryId: string | null;
  dropTarget: EntryDropTarget | null;
  dropFolderId: string | null;
  dropRoot: boolean;
  draggedFolderId: string | null;
  folderDropTarget: FolderDropTarget | null;
  folderDropRoot: boolean;
  entryListRef: RefObject<HTMLDivElement | null>;
  onEntryDragHandleMouseDown: () => void;
  onEntryDragStart: (entryId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onEntryDragOver: (entryId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onEntryDrop: (entryId: string, folderId: string | null, event: ReactDragEvent<HTMLDivElement>) => void;
  onEntryDragEnd: () => void;
  onFolderDragHandleMouseDown: () => void;
  onFolderDragStart: (folderId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onFolderHeaderDragOver: (folderId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onFolderHeaderDrop: (folderId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onFolderBodyDragOver: (folderId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onFolderBodyDrop: (folderId: string, event: ReactDragEvent<HTMLDivElement>) => void;
  onRootDragOver: (event: ReactDragEvent<HTMLDivElement>) => void;
  onRootDrop: (event: ReactDragEvent<HTMLDivElement>) => void;
  onFolderDragEnd: () => void;
}

export function LorebookEntriesTab({
  lorebookId,
  entries,
  filteredEntries,
  folders,
  characters,
  characterTags,
  expandedEntryId,
  onToggleExpandEntry,
  collapsedFolderIds,
  onToggleCollapseFolder,
  search,
  sort,
  showFolderGrouping,
  onSearchChange,
  onSortChange,
  onAddFolder,
  onAddEntry,
  selectionMode,
  selectedEntryIds,
  visibleEntryCount,
  transferTargetLorebooks,
  transferTargetId,
  transferPending,
  unvectorizePending,
  onToggleSelectionMode,
  onToggleEntrySelection,
  onSelectAllVisible,
  onClearSelection,
  onTransferTargetChange,
  onCopySelected,
  onMoveSelected,
  onUnvectorizeSelected,
  onExitSelectionMode,
  keywordTestOpen,
  keywordTestText,
  keywordPreviewActive,
  previewMatches,
  traceEntries,
  visibleTraceEntryIds,
  visibleEnabledEntryCount,
  onKeywordTestOpenChange,
  onKeywordTestTextChange,
  canReorderEntries,
  canReorderFolders,
  draggedEntryId,
  dropTarget,
  dropFolderId,
  dropRoot,
  draggedFolderId,
  folderDropTarget,
  folderDropRoot,
  entryListRef,
  onEntryDragHandleMouseDown,
  onEntryDragStart,
  onEntryDragOver,
  onEntryDrop,
  onEntryDragEnd,
  onFolderDragHandleMouseDown,
  onFolderDragStart,
  onFolderHeaderDragOver,
  onFolderHeaderDrop,
  onFolderBodyDragOver,
  onFolderBodyDrop,
  onRootDragOver,
  onRootDrop,
  onFolderDragEnd,
}: LorebookEntriesTabProps) {
  const totalTokens = useMemo(
    () => entries.reduce((sum, entry) => sum + estimateTokens(entry.content ?? ""), 0),
    [entries],
  );

  const folderForest = useMemo(() => buildFolderForest(folders), [folders]);

  const { entriesByFolder, rootEntries } = useMemo(() => {
    const knownFolderIds = new Set(folders.map((folder) => folder.id));
    const grouped = new Map<string, LorebookEntry[]>();
    const root: LorebookEntry[] = [];
    const ordered = [...filteredEntries].sort((a, b) => a.order - b.order);

    for (const entry of ordered) {
      if (entry.folderId && knownFolderIds.has(entry.folderId)) {
        const list = grouped.get(entry.folderId);
        if (list) list.push(entry);
        else grouped.set(entry.folderId, [entry]);
      } else {
        root.push(entry);
      }
    }
    return { entriesByFolder: grouped, rootEntries: root };
  }, [filteredEntries, folders]);

  const renderEntryRow = (entry: LorebookEntry, folderId: string | null, allowDrag: boolean) => {
    const showBefore = allowDrag && dropTarget?.id === entry.id && dropTarget.position === "before";
    const showAfter = allowDrag && dropTarget?.id === entry.id && dropTarget.position === "after";

    return (
      <div key={entry.id} className="relative">
        {showBefore && <div className="mb-1 h-0.5 rounded-full bg-amber-400" />}
        <LorebookEntryRow
          entry={entry}
          lorebookId={lorebookId}
          isExpanded={expandedEntryId === entry.id}
          onToggleExpand={() => onToggleExpandEntry(entry.id)}
          characters={characters}
          characterTags={characterTags}
          folders={folders}
          draggable={allowDrag}
          isDragging={draggedEntryId === entry.id}
          onDragHandleMouseDown={onEntryDragHandleMouseDown}
          onDragStart={(event) => onEntryDragStart(entry.id, event)}
          onDragOver={(event) => onEntryDragOver(entry.id, event)}
          onDrop={(event) => onEntryDrop(entry.id, folderId, event)}
          onDragEnd={onEntryDragEnd}
          selectionMode={selectionMode}
          isSelected={selectedEntryIds.has(entry.id)}
          onToggleSelected={() => onToggleEntrySelection(entry.id)}
          previewMatch={keywordPreviewActive ? previewMatches.get(entry.id) : undefined}
        />
        {showAfter && <div className="mt-1 h-0.5 rounded-full bg-amber-400" />}
      </div>
    );
  };

  const renderedFolderIds = new Set<string>();

  const renderFolderTree = (folder: LorebookFolder, ancestorDisabled: boolean): ReactNode => {
    if (renderedFolderIds.has(folder.id)) return null;
    renderedFolderIds.add(folder.id);

    const isCollapsed = collapsedFolderIds.has(folder.id);
    const folderEntries = entriesByFolder.get(folder.id) ?? [];
    const childFolders = folderForest.childrenByParent.get(folder.id) ?? [];
    const childAncestorDisabled = ancestorDisabled || folder.enabled === false;
    const isBefore = folderDropTarget?.id === folder.id && folderDropTarget.zone === "before";
    const isAfter = folderDropTarget?.id === folder.id && folderDropTarget.zone === "after";
    const isNestTarget =
      dropFolderId === folder.id || (folderDropTarget?.id === folder.id && folderDropTarget.zone === "inside");

    return (
      <div key={folder.id} className="space-y-1.5">
        {isBefore && <div className="h-0.5 rounded-full bg-amber-400" />}
        <LorebookFolderRow
          folder={folder}
          folders={folders}
          lorebookId={lorebookId}
          entryCount={folderEntries.length}
          isCollapsed={isCollapsed}
          onToggleCollapse={() => onToggleCollapseFolder(folder.id)}
          draggable={canReorderFolders}
          isDragging={draggedFolderId === folder.id}
          isNestTarget={isNestTarget}
          inheritedDisabled={ancestorDisabled}
          onDragHandleMouseDown={onFolderDragHandleMouseDown}
          onDragStart={(event) => onFolderDragStart(folder.id, event)}
          onDragOver={(event) => onFolderHeaderDragOver(folder.id, event)}
          onDrop={(event) => onFolderHeaderDrop(folder.id, event)}
          onDragEnd={onFolderDragEnd}
        />

        {!isCollapsed && (
          <div
            onDragOver={(event) => onFolderBodyDragOver(folder.id, event)}
            onDrop={(event) => onFolderBodyDrop(folder.id, event)}
            className={cn(
              "ml-4 space-y-1.5 border-l border-[var(--border)] pl-3 transition-colors",
              isNestTarget && "border-amber-400/70",
            )}
          >
            {folderEntries.map((entry) => renderEntryRow(entry, folder.id, canReorderEntries))}
            {childFolders.map((child) => renderFolderTree(child, childAncestorDisabled))}
            {folderEntries.length === 0 && childFolders.length === 0 && (
              <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-[0.6875rem] text-[var(--muted-foreground)]">
                Empty folder — drag entries or folders here.
              </p>
            )}
          </div>
        )}

        {isAfter && <div className="h-0.5 rounded-full bg-amber-400" />}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <LorebookKeywordTestPanel
        open={keywordTestOpen}
        text={keywordTestText}
        previewActive={keywordPreviewActive}
        traceEntries={traceEntries}
        visibleTraceEntryIds={visibleTraceEntryIds}
        visibleEnabledEntryCount={visibleEnabledEntryCount}
        onOpenChange={onKeywordTestOpenChange}
        onTextChange={onKeywordTestTextChange}
      />

      <LorebookEntriesToolbar
        search={search}
        sort={sort}
        selectionMode={selectionMode}
        onSearchChange={onSearchChange}
        onSortChange={onSortChange}
        onToggleSelectionMode={onToggleSelectionMode}
        onAddFolder={onAddFolder}
        onAddEntry={onAddEntry}
      />

      {selectionMode && (
        <LorebookEntrySelectionToolbar
          selectedCount={selectedEntryIds.size}
          visibleEntryCount={visibleEntryCount}
          transferTargetLorebooks={transferTargetLorebooks}
          transferTargetId={transferTargetId}
          transferPending={transferPending}
          unvectorizePending={unvectorizePending}
          onSelectAll={onSelectAllVisible}
          onClear={onClearSelection}
          onTransferTargetChange={onTransferTargetChange}
          onCopy={onCopySelected}
          onMove={onMoveSelected}
          onUnvectorize={onUnvectorizeSelected}
          onDone={onExitSelectionMode}
        />
      )}

      {/* Summary metrics row */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-[var(--muted-foreground)]">
        <span className="inline-flex items-center gap-1">
          <BookOpen size="0.75rem" className="text-amber-400" />
          {entries.length} {entries.length === 1 ? "entry" : "entries"}
        </span>
        {folders.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <Folder size="0.75rem" className="text-amber-400" />
            {folders.length} {folders.length === 1 ? "folder" : "folders"}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <Hash size="0.75rem" />~{totalTokens.toLocaleString()} tokens
        </span>
        {!showFolderGrouping && folders.length > 0 && (
          <span className="text-amber-300/90">Folder view paused while searching or sorting.</span>
        )}
      </div>

      {/* Entries & folders body */}
      {entries.length === 0 && folders.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border)] bg-[var(--secondary)]/30 px-6 py-12 text-center">
          <BookOpen size="1.75rem" className="mb-2 text-amber-400/70" />
          <p className="text-sm font-medium text-[var(--foreground)]">No entries yet</p>
          <p className="mt-1 max-w-sm text-xs text-[var(--muted-foreground)]">
            Add your first lorebook entry to define world facts, characters, or rules that activate during chat.
          </p>
          <button
            type="button"
            onClick={onAddEntry}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-3.5 py-2 text-xs font-medium text-white shadow-sm transition-opacity hover:opacity-95"
          >
            <Plus size="0.875rem" />
            <span>Add Entry</span>
          </button>
        </div>
      ) : showFolderGrouping ? (
        <div className="space-y-3">
          {folderForest.roots.length > 0 && (
            <div className="space-y-2">{folderForest.roots.map((folder) => renderFolderTree(folder, false))}</div>
          )}

          <div
            ref={entryListRef}
            onDragOver={onRootDragOver}
            onDrop={onRootDrop}
            className={cn(
              "space-y-1.5 rounded-xl transition-colors",
              (dropRoot || folderDropRoot) && "bg-amber-400/10 p-2 ring-2 ring-dashed ring-amber-400/60",
            )}
          >
            {rootEntries.map((entry) => renderEntryRow(entry, null, canReorderEntries))}
            {rootEntries.length === 0 && folders.length > 0 && (dropRoot || folderDropRoot) && (
              <p className="py-2 text-center text-xs text-amber-300">Drop here to move to root level</p>
            )}
          </div>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--secondary)]/30 px-6 py-10 text-center">
          <p className="text-sm font-medium text-[var(--foreground)]">No entries match your search</p>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            Try a different keyword or clear the search filter.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">{filteredEntries.map((entry) => renderEntryRow(entry, null, false))}</div>
      )}
    </div>
  );
}
