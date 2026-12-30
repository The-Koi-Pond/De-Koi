import { useRef, type DragEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { User } from "lucide-react";

import { cn } from "../../../../shared/lib/utils";
import type { ParsedCharacterRow } from "../lib/characters-panel-model";
import {
  CharacterListRow,
  type CharacterListRowAssigningGroup,
  type CharacterListRowContextMenuRequest,
} from "./CharacterListRow";

interface CharactersListSectionProps {
  characters: ParsedCharacterRow[];
  filteredCount: number;
  search: string;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  selectionMode: boolean;
  selectedCount: number;
  selectedCharacterIds: ReadonlySet<string>;
  chatCharacterIds: readonly string[];
  hasActiveChat: boolean;
  isAssigning: boolean;
  assigningGroup: CharacterListRowAssigningGroup | null;
  canDragCharacters: boolean;
  draggedCharacterId: string | null;
  isRootDropTarget: boolean;
  onRetry: () => void;
  onToggleSelection: (characterId: string) => void;
  onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void;
  onOpenCharacterDetail: (characterId: string) => void;
  onOpenContextMenu: (request: CharacterListRowContextMenuRequest) => void;
  onToggleChatCharacter: (characterId: string) => void;
  onDuplicateCharacter: (character: ParsedCharacterRow) => void;
  onDeleteCharacter: (character: ParsedCharacterRow) => void;
  onToggleIncludedTag: (tag: string) => void;
  onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string) => void;
  onCharacterDragEnd: () => void;
  onCharacterRootDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onCharacterDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onCharacterRootDrop: (event: DragEvent<HTMLDivElement>) => void;
}

export function CharactersListSection({
  characters,
  filteredCount,
  search,
  isLoading,
  isFetching,
  isError,
  selectionMode,
  selectedCount,
  selectedCharacterIds,
  chatCharacterIds,
  hasActiveChat,
  isAssigning,
  assigningGroup,
  canDragCharacters,
  draggedCharacterId,
  isRootDropTarget,
  onRetry,
  onToggleSelection,
  onToggleGroupMember,
  onOpenCharacterDetail,
  onOpenContextMenu,
  onToggleChatCharacter,
  onDuplicateCharacter,
  onDeleteCharacter,
  onToggleIncludedTag,
  onCharacterDragStart,
  onCharacterDragEnd,
  onCharacterRootDragOver,
  onCharacterDragLeave,
  onCharacterRootDrop,
}: CharactersListSectionProps) {
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const chatCharacterIdSet = new Set(chatCharacterIds);

  const rowVirtualizer = useVirtualizer({
    count: characters.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 74,
    getItemKey: (index) => characters[index]?.id ?? index,
    overscan: 10,
    useAnimationFrameWithResizeObserver: true,
  });

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 px-1 pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
        <User size="0.6875rem" aria-hidden="true" />
        <span>Characters ({filteredCount})</span>
        {isFetching && !isLoading && (
          <span className="text-[0.625rem] font-normal normal-case">{"\u00b7"} updating</span>
        )}
        {selectionMode && (
          <span className="text-[0.625rem] font-normal normal-case">
            {"\u00b7"} {selectedCount} selected
          </span>
        )}
      </div>

      {isLoading && (
        <div className="flex flex-col gap-2 py-2">
          {[1, 2, 3].map((item) => (
            <div key={item} className="shimmer h-14 rounded-xl" />
          ))}
        </div>
      )}

      {!isLoading && isError && (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <p className="text-xs text-[var(--destructive)]">Characters could not be loaded.</p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--secondary-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && filteredCount === 0 && (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <div className="animate-float flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--primary)]/12 text-[var(--primary)]">
            <User size="1.25rem" aria-hidden="true" />
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">{search ? "No matches found" : "No characters yet"}</p>
        </div>
      )}

      {!isLoading && !isError && (characters.length > 0 || draggedCharacterId !== null) && (
        <div
          ref={listScrollRef}
          data-character-group-root
          onDragOver={onCharacterRootDragOver}
          onDragLeave={onCharacterDragLeave}
          onDrop={onCharacterRootDrop}
          className={cn(
            "max-h-[min(52vh,34rem)] overflow-y-auto rounded-xl pr-0.5 transition-colors",
            draggedCharacterId && "min-h-8",
            isRootDropTarget && "bg-[var(--sidebar-accent)]/45 ring-1 ring-[var(--primary)]/30",
          )}
        >
          <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const character = characters[virtualRow.index];
              if (!character) return null;

              return (
                <div
                  key={character.id}
                  ref={rowVirtualizer.measureElement}
                  data-index={virtualRow.index}
                  style={{
                    position: "absolute",
                    left: 0,
                    top: virtualRow.start,
                    width: "100%",
                  }}
                  className="pb-1"
                >
                  <CharacterListRow
                    character={character}
                    hasActiveChat={hasActiveChat}
                    isSelected={chatCharacterIdSet.has(character.id)}
                    isBulkSelected={selectedCharacterIds.has(character.id)}
                    selectionMode={selectionMode}
                    isAssigning={isAssigning}
                    assigningGroup={assigningGroup}
                    draggable={canDragCharacters}
                    isDragging={draggedCharacterId === character.id}
                    onToggleSelection={onToggleSelection}
                    onToggleGroupMember={onToggleGroupMember}
                    onOpenCharacterDetail={onOpenCharacterDetail}
                    onOpenContextMenu={onOpenContextMenu}
                    onToggleChatCharacter={onToggleChatCharacter}
                    onDuplicateCharacter={onDuplicateCharacter}
                    onDeleteCharacter={onDeleteCharacter}
                    onToggleIncludedTag={onToggleIncludedTag}
                    onCharacterDragStart={onCharacterDragStart}
                    onCharacterDragEnd={onCharacterDragEnd}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {hasActiveChat && !isAssigning && !selectionMode && (
        <p className="px-1 text-[0.625rem] text-[var(--muted-foreground)]">
          Click to edit {"\u00b7"} Use {"\u2713"} to assign/remove from chat
        </p>
      )}
    </div>
  );
}
