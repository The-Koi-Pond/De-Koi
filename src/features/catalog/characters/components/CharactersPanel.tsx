import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { Compass, Library } from "lucide-react";
import { toast } from "sonner";

import { ExportFormatDialog } from "../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { CatalogActionBar } from "../../components/CatalogPanelControls";
import {
  useCharacterGroups,
  useCharacterPanelSummaries,
  useDeleteCharacter,
  useDeleteGroup,
  useDuplicateCharacter,
} from "../hooks/use-characters";
import { useCharactersPanelChatActions } from "../hooks/use-characters-panel-chat-actions";
import { useCharactersPanelData } from "../hooks/use-characters-panel-data";
import { useCharactersPanelFilters } from "../hooks/use-characters-panel-filters";
import { useCharactersPanelGroups } from "../hooks/use-characters-panel-groups";
import { useCharactersPanelSelection } from "../hooks/use-characters-panel-selection";
import { getText } from "../lib/character-library-model";
import { parseCharacterSearchQuery } from "../lib/character-search";
import { parseCharacterRows, type ParsedCharacterRow, type SortOption } from "../lib/characters-panel-model";
import { CharacterFirstMessageDialog } from "./CharacterFirstMessageDialog";
import {
  CharacterGroupsSection,
  type CharacterGroupContextMenuRequest,
  type CharacterGroupDropTarget,
} from "./CharacterGroupsSection";
import {
  CharacterQuickStartContextMenu,
  type CharacterQuickStartContextMenuState,
} from "./CharacterQuickStartContextMenu";
import { CharactersFilterBar } from "./CharactersFilterBar";
import { CharactersListSection } from "./CharactersListSection";
import { CharactersSelectionToolbar } from "./CharactersSelectionToolbar";

const CHARACTER_GROUP_DRAG_MIME = "application/x-de-koi-character-id";
const SEARCH_DEBOUNCE_MS = 180;

type CharacterDragSource = { kind: "list" } | { kind: "group"; groupId: string | null };

function sameDropTarget(left: CharacterGroupDropTarget | null, right: CharacterGroupDropTarget): boolean {
  if (!left || left.kind !== right.kind) return false;
  if (left.kind === "root") return true;
  return right.kind === "group" && left.groupId === right.groupId;
}

export function CharactersPanel() {
  const openModal = useUIStore((state) => state.openModal);
  const openCharacterDetail = useUIStore((state) => state.openCharacterDetail);
  const openCharacterLibrary = useUIStore((state) => state.openCharacterLibrary);
  const openBotBrowser = useUIStore((state) => state.openBotBrowser);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState<SortOption>("name-asc");
  const [contextMenu, setContextMenu] = useState<CharacterQuickStartContextMenuState | null>(null);

  const [draggedCharacterId, setDraggedCharacterId] = useState<string | null>(null);
  const [draggedCharacterSource, setDraggedCharacterSource] = useState<CharacterDragSource | null>(null);
  const [characterDropTarget, setCharacterDropTarget] = useState<CharacterGroupDropTarget | null>(null);

  useEffect(() => {
    if (!search.trim()) {
      setDebouncedSearch("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  const searchQuery = useMemo(() => parseCharacterSearchQuery(debouncedSearch), [debouncedSearch]);

  const {
    data: characters,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useCharacterPanelSummaries(true, searchQuery.text);
  const { data: groups } = useCharacterGroups();
  const deleteCharacter = useDeleteCharacter();
  const duplicateCharacter = useDuplicateCharacter();
  const deleteGroup = useDeleteGroup();

  const parsedCharacters = useMemo(() => parseCharacterRows(characters), [characters]);

  const {
    addGroupToChat,
    chatCharacterIds,
    closeFirstMessageConfirm,
    firstMesConfirm,
    handleAddFirstMessage,
    handleStartConversation,
    handleStartFanfic,
    handleStartNewChat,
    handleStartRoleplay,
    handleStartTrance,
    hasActiveChat,
    isStartingChat,
    pendingStartCharacterId,
    toggleCharacter,
  } = useCharactersPanelChatActions();

  const {
    allTags,
    clearTagFilters,
    cycleTag,
    excludedTags,
    favFilter,
    handleDeleteTag,
    includedTags,
    setFavFilter,
    setTagsExpanded,
    tagsExpanded,
    toggleIncludedTag,
  } = useCharactersPanelFilters(parsedCharacters, characters !== undefined && !searchQuery.text.trim());

  const {
    assigningToGroup,
    cancelCreateGroup,
    creatingGroup,
    editGroupName,
    editingGroupId,
    expandedGroupId,
    groupMembershipPending,
    groupsExpanded,
    handleCreateGroup,
    handleRenameGroup,
    moveCharacterToGroup,
    newGroupName,
    setAssigningToGroup,
    setEditGroupName,
    setEditingGroupId,
    setExpandedGroupId,
    setNewGroupName,
    startCreateGroup,
    toggleAssigningToGroup,
    toggleGroupMember,
    toggleGroupsExpanded,
  } = useCharactersPanelGroups();

  const { assigningGroup, charMap, filteredCharacters, parsedGroups, sortedCharacters } = useCharactersPanelData({
    assigningToGroup,
    excludedTags,
    favoriteFilter: favFilter,
    groups,
    includedTags,
    parsedCharacters,
    scopedSearchTerms: searchQuery.scopedTerms,
    searchExcludedTags: searchQuery.excludedTags,
    sort,
  });

  const {
    clearSelection,
    enterSelectionMode,
    exitSelectionMode,
    exportDialogOpen,
    exportingSelected,
    handleDeleteSelected,
    handleExportSelected,
    includeMemoriesInExport,
    selectAllVisible,
    selectedCharacterIds,
    selectionMode,
    setExportDialogOpen,
    setIncludeMemoriesInExport,
    toggleSelection,
  } = useCharactersPanelSelection({
    sortedCharacters,
    deleteCharacter,
  });

  const canDragCharacters = useMemo(
    () =>
      parsedGroups.some((group) => group.isSynthetic !== true) &&
      !selectionMode &&
      assigningToGroup === null &&
      !groupMembershipPending,
    [assigningToGroup, groupMembershipPending, parsedGroups, selectionMode],
  );

  const handleToggleSelectionMode = useCallback(() => {
    if (selectionMode) {
      exitSelectionMode();
    } else {
      setAssigningToGroup(null);
      enterSelectionMode();
    }
  }, [enterSelectionMode, exitSelectionMode, selectionMode, setAssigningToGroup]);

  const handleDuplicateCharacter = useCallback(
    (character: ParsedCharacterRow) => {
      const charName = getText(character.parsed.name) || "character";
      duplicateCharacter.mutate(character.id, {
        onSuccess: () => {
          toast.success(`Duplicated "${charName}"`);
        },
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't duplicate character. Try again." }));
        },
      });
    },
    [duplicateCharacter],
  );

  const handleDeleteCharacter = useCallback(
    async (character: ParsedCharacterRow) => {
      const charName = getText(character.parsed.name) || "this character";
      const confirmed = await showConfirmDialog({
        title: "Delete Character",
        message: `Delete "${charName}"? This cannot be undone.`,
        confirmLabel: "Delete",
        tone: "destructive",
      });
      if (!confirmed) return;

      deleteCharacter.mutate(character.id, {
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't delete character. Try again." }));
        },
      });
    },
    [deleteCharacter],
  );

  const handleDeleteGroup = useCallback(
    (groupId: string) => {
      deleteGroup.mutate(groupId, {
        onSuccess: () => {
          if (assigningToGroup === groupId) setAssigningToGroup(null);
          if (expandedGroupId === groupId) setExpandedGroupId(null);
          if (editingGroupId === groupId) setEditingGroupId(null);
        },
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't delete folder. Try again." }));
        },
      });
    },
    [
      assigningToGroup,
      deleteGroup,
      editingGroupId,
      expandedGroupId,
      setAssigningToGroup,
      setEditingGroupId,
      setExpandedGroupId,
    ],
  );

  const clearDragState = useCallback(() => {
    setDraggedCharacterId(null);
    setDraggedCharacterSource(null);
    setCharacterDropTarget(null);
  }, []);

  const canDropOnTarget = useCallback(
    (target: CharacterGroupDropTarget) => {
      if (!draggedCharacterId) return false;
      if (target.kind !== "root") return true;
      return draggedCharacterSource?.kind === "group" && draggedCharacterSource.groupId !== null;
    },
    [draggedCharacterId, draggedCharacterSource],
  );

  const handleCharacterDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, characterId: string, source: CharacterDragSource) => {
      if (!canDragCharacters) {
        event.preventDefault();
        return;
      }
      setDraggedCharacterId(characterId);
      setDraggedCharacterSource(source);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(CHARACTER_GROUP_DRAG_MIME, characterId);
      event.dataTransfer.setData("text/plain", characterId);
    },
    [canDragCharacters],
  );

  const handleListCharacterDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, characterId: string) =>
      handleCharacterDragStart(event, characterId, { kind: "list" }),
    [handleCharacterDragStart],
  );

  const handleGroupCharacterDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, characterId: string, sourceGroupId: string | null) =>
      handleCharacterDragStart(event, characterId, { kind: "group", groupId: sourceGroupId }),
    [handleCharacterDragStart],
  );

  const handleCharacterDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>, target: CharacterGroupDropTarget) => {
      if (!canDropOnTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setCharacterDropTarget((current) => (sameDropTarget(current, target) ? current : target));
    },
    [canDropOnTarget],
  );

  const handleCharacterRootDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => handleCharacterDragOver(event, { kind: "root" }),
    [handleCharacterDragOver],
  );

  const handleCharacterDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setCharacterDropTarget(null);
  }, []);

  const handleCharacterDrop = useCallback(
    (event: DragEvent<HTMLDivElement>, targetGroupId: string | null) => {
      event.preventDefault();
      event.stopPropagation();
      const characterId = draggedCharacterId || event.dataTransfer.getData(CHARACTER_GROUP_DRAG_MIME);
      if (!characterId) {
        clearDragState();
        return;
      }
      if (targetGroupId === null && !canDropOnTarget({ kind: "root" })) {
        clearDragState();
        return;
      }
      moveCharacterToGroup(targetGroupId, characterId, parsedGroups);
      clearDragState();
    },
    [canDropOnTarget, clearDragState, draggedCharacterId, moveCharacterToGroup, parsedGroups],
  );

  const handleCharacterRootDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => handleCharacterDrop(event, null),
    [handleCharacterDrop],
  );

  const handleOpenGroupContextMenu = useCallback((request: CharacterGroupContextMenuRequest) => {
    setContextMenu(request);
  }, []);

  const handleToggleGroupMember = useCallback(
    (groupId: string, memberId: string, _memberIds: string[]) => {
      toggleGroupMember(groupId, memberId, parsedGroups);
    },
    [parsedGroups, toggleGroupMember],
  );

  return (
    <div className="flex min-h-full flex-col">
      <CatalogActionBar
        tone="koi"
        selectionMode={selectionMode}
        onCreate={() => openModal("create-character")}
        onImport={() => openModal("import-character")}
        onOpenMaker={() => openModal("character-maker")}
        onToggleSelectionMode={handleToggleSelectionMode}
      />

      <CharactersFilterBar
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={setSort}
        favoriteFilter={favFilter}
        onFavoriteFilterChange={setFavFilter}
        allTags={allTags}
        tagsExpanded={tagsExpanded}
        onToggleTagsExpanded={() => setTagsExpanded((expanded) => !expanded)}
        includedTags={includedTags}
        excludedTags={excludedTags}
        onClearTagFilters={clearTagFilters}
        onCycleTag={cycleTag}
        onDeleteTag={(tag) => void handleDeleteTag(tag)}
      />

      <div className="flex flex-1 flex-col gap-2 px-3 pb-3 pt-0.5">
        {selectionMode && (
          <CharactersSelectionToolbar
            selectedCount={selectedCharacterIds.size}
            visibleCount={sortedCharacters.length}
            exportingSelected={exportingSelected}
            onSelectVisible={selectAllVisible}
            onClearSelection={clearSelection}
            onDeleteSelected={() => void handleDeleteSelected()}
            onExportSelected={() => setExportDialogOpen(true)}
            onDone={exitSelectionMode}
          />
        )}

        <ExportFormatDialog
          open={exportDialogOpen}
          title="Export Characters"
          description="Choose a format to export the selected characters."
          showCardV3Options
          option={{
            checked: includeMemoriesInExport,
            label: "Include character memories",
            description: "Applies to De-Koi Native exports.",
            onCheckedChange: setIncludeMemoriesInExport,
          }}
          onClose={() => setExportDialogOpen(false)}
          onSelect={(format) => void handleExportSelected(format)}
        />

        <CharacterGroupsSection
          groups={parsedGroups}
          groupsExpanded={groupsExpanded}
          creatingGroup={creatingGroup}
          newGroupName={newGroupName}
          expandedGroupId={expandedGroupId}
          editingGroupId={editingGroupId}
          editGroupName={editGroupName}
          assigningToGroup={assigningToGroup}
          draggedCharacterId={draggedCharacterId}
          characterDropTarget={characterDropTarget}
          canDragCharacters={canDragCharacters}
          hasActiveChat={hasActiveChat}
          selectionMode={selectionMode}
          charMap={charMap}
          isStartingChat={isStartingChat}
          pendingStartCharacterId={pendingStartCharacterId}
          onToggleGroupsExpanded={toggleGroupsExpanded}
          onCreateGroupStart={startCreateGroup}
          onCreateGroup={handleCreateGroup}
          onCancelCreateGroup={cancelCreateGroup}
          onNewGroupNameChange={setNewGroupName}
          onExpandedGroupChange={setExpandedGroupId}
          onEditingGroupChange={setEditingGroupId}
          onEditGroupNameChange={setEditGroupName}
          onRenameGroup={handleRenameGroup}
          onDeleteGroup={handleDeleteGroup}
          onAddGroupToChat={addGroupToChat}
          onToggleAssigningToGroup={(groupId) => toggleAssigningToGroup(groupId, exitSelectionMode)}
          onToggleGroupMember={handleToggleGroupMember}
          onCharacterDragStart={handleGroupCharacterDragStart}
          onCharacterDragEnd={clearDragState}
          onCharacterDragOver={handleCharacterDragOver}
          onCharacterDragLeave={handleCharacterDragLeave}
          onCharacterDrop={handleCharacterDrop}
          onOpenCharacterDetail={openCharacterDetail}
          onOpenContextMenu={handleOpenGroupContextMenu}
          onStartNewChat={handleStartNewChat}
        />

        <CharactersListSection
          characters={sortedCharacters}
          filteredCount={filteredCharacters.length}
          search={search}
          isLoading={isLoading}
          isFetching={isFetching}
          isError={isError}
          selectionMode={selectionMode}
          selectedCount={selectedCharacterIds.size}
          selectedCharacterIds={selectedCharacterIds}
          chatCharacterIds={chatCharacterIds}
          hasActiveChat={hasActiveChat}
          isAssigning={assigningGroup !== null}
          assigningGroup={assigningGroup}
          canDragCharacters={canDragCharacters}
          draggedCharacterId={draggedCharacterId}
          isRootDropTarget={characterDropTarget?.kind === "root"}
          onRetry={() => void refetch()}
          onToggleSelection={toggleSelection}
          onToggleGroupMember={handleToggleGroupMember}
          onOpenCharacterDetail={openCharacterDetail}
          onOpenContextMenu={setContextMenu}
          onToggleChatCharacter={toggleCharacter}
          onDuplicateCharacter={handleDuplicateCharacter}
          onDeleteCharacter={(character) => void handleDeleteCharacter(character)}
          onToggleIncludedTag={toggleIncludedTag}
          onCharacterDragStart={handleListCharacterDragStart}
          onCharacterDragEnd={clearDragState}
          onCharacterRootDragOver={handleCharacterRootDragOver}
          onCharacterDragLeave={handleCharacterDragLeave}
          onCharacterRootDrop={handleCharacterRootDrop}
        />
      </div>

      {contextMenu && (
        <CharacterQuickStartContextMenu
          menu={contextMenu}
          pendingStartCharacterId={pendingStartCharacterId}
          onClose={() => setContextMenu(null)}
          onStartConversation={(menu) => handleStartConversation(menu.charId, menu.charName)}
          onStartRoleplay={(menu) =>
            void handleStartRoleplay(menu.charId, menu.charName, menu.firstMes, menu.altGreetings)
          }
          onStartFanfic={(menu) => handleStartFanfic(menu.charId, menu.charName)}
          onStartTrance={(menu) => handleStartTrance(menu.charId, menu.charName)}
        />
      )}

      {firstMesConfirm && (
        <CharacterFirstMessageDialog
          confirmation={firstMesConfirm}
          onClose={closeFirstMessageConfirm}
          onAddMessage={handleAddFirstMessage}
        />
      )}

      <div className="sticky bottom-0 grid h-10 shrink-0 grid-cols-2 border-t border-[var(--border)]/60 bg-[var(--sidebar)]">
        <button
          type="button"
          onClick={openBotBrowser}
          className="flex min-w-0 items-center justify-center gap-1.5 px-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
        >
          <Compass size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="truncate">Browse online</span>
        </button>
        <button
          type="button"
          onClick={openCharacterLibrary}
          className="flex min-w-0 items-center justify-center gap-1.5 border-l border-[var(--border)]/60 px-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
        >
          <Library size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="truncate">Full library</span>
        </button>
      </div>
    </div>
  );
}
