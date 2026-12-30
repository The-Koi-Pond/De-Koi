import type { DragEvent } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  MessageCircle,
  Pencil,
  Star,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { getCharacterTitle } from "../../../../shared/lib/character-display";
import { cn } from "../../../../shared/lib/utils";
import type { ParsedGroupRow } from "../lib/characters-panel-model";
import { CharacterAvatarImage } from "./CharacterAvatarImage";

export type CharacterGroupMemberPreview = {
  name: string;
  comment?: string | null;
  avatarPath: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
  isFavorite: boolean;
};

export type CharacterGroupContextMenuRequest = {
  x: number;
  y: number;
  charId: string;
  charName: string;
};

export type CharacterGroupDropTarget = { kind: "group"; groupId: string } | { kind: "root" };

function isMatchingDropTarget(current: CharacterGroupDropTarget | null, target: CharacterGroupDropTarget): boolean {
  if (!current || current.kind !== target.kind) return false;
  if (current.kind === "root") return true;
  return target.kind === "group" && current.groupId === target.groupId;
}

interface CharacterGroupsSectionProps {
  groups: ParsedGroupRow[];
  groupsExpanded: boolean;
  creatingGroup: boolean;
  newGroupName: string;
  expandedGroupId: string | null;
  editingGroupId: string | null;
  editGroupName: string;
  assigningToGroup: string | null;
  draggedCharacterId: string | null;
  characterDropTarget: CharacterGroupDropTarget | null;
  canDragCharacters: boolean;
  hasActiveChat: boolean;
  selectionMode: boolean;
  charMap: Map<string, CharacterGroupMemberPreview>;
  isStartingChat: boolean;
  pendingStartCharacterId: string | null;
  onToggleGroupsExpanded: () => void;
  onCreateGroupStart: () => void;
  onCreateGroup: () => void;
  onCancelCreateGroup: () => void;
  onNewGroupNameChange: (value: string) => void;
  onExpandedGroupChange: (groupId: string | null) => void;
  onEditingGroupChange: (groupId: string | null) => void;
  onEditGroupNameChange: (value: string) => void;
  onRenameGroup: (groupId: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onAddGroupToChat: (memberIds: string[]) => void;
  onToggleAssigningToGroup: (groupId: string) => void;
  onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void;
  onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string, sourceGroupId: string | null) => void;
  onCharacterDragEnd: () => void;
  onCharacterDragOver: (event: DragEvent<HTMLDivElement>, target: CharacterGroupDropTarget) => void;
  onCharacterDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onCharacterDrop: (event: DragEvent<HTMLDivElement>, groupId: string | null) => void;
  onOpenCharacterDetail: (memberId: string) => void;
  onOpenContextMenu: (request: CharacterGroupContextMenuRequest) => void;
  onStartNewChat: (memberId: string, memberName: string) => void;
}

export function CharacterGroupsSection({
  groups,
  groupsExpanded,
  creatingGroup,
  newGroupName,
  expandedGroupId,
  editingGroupId,
  editGroupName,
  assigningToGroup,
  draggedCharacterId,
  characterDropTarget,
  canDragCharacters,
  hasActiveChat,
  selectionMode,
  charMap,
  isStartingChat,
  pendingStartCharacterId,
  onToggleGroupsExpanded,
  onCreateGroupStart,
  onCreateGroup,
  onCancelCreateGroup,
  onNewGroupNameChange,
  onExpandedGroupChange,
  onEditingGroupChange,
  onEditGroupNameChange,
  onRenameGroup,
  onDeleteGroup,
  onAddGroupToChat,
  onToggleAssigningToGroup,
  onToggleGroupMember,
  onCharacterDragStart,
  onCharacterDragEnd,
  onCharacterDragOver,
  onCharacterDragLeave,
  onCharacterDrop,
  onOpenCharacterDetail,
  onOpenContextMenu,
  onStartNewChat,
}: CharacterGroupsSectionProps) {
  const handleConfirmDeleteGroup = async (group: ParsedGroupRow) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Folder",
      message: `Delete folder "${group.name}"? Characters inside will not be deleted.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    onDeleteGroup(group.id);
  };

  const assigningGroupName = assigningToGroup
    ? (groups.find((group) => group.id === assigningToGroup)?.name ?? "folder")
    : null;

  return (
    <>
      <div className="mt-1">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onToggleGroupsExpanded}
            aria-expanded={groupsExpanded}
            className="flex items-center gap-1.5 px-1 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]"
          >
            {groupsExpanded ? (
              <ChevronDown size="0.75rem" aria-hidden="true" />
            ) : (
              <ChevronRight size="0.75rem" aria-hidden="true" />
            )}
            <Users size="0.6875rem" aria-hidden="true" />
            Folders ({groups.length})
          </button>
          <button
            type="button"
            onClick={onCreateGroupStart}
            className="rounded-lg p-1 text-[var(--muted-foreground)] transition-all hover:bg-[var(--accent)] hover:text-[var(--primary)]"
            title="Create folder"
            aria-label="Create folder"
          >
            <FolderPlus size="0.8125rem" aria-hidden="true" />
          </button>
        </div>

        {groupsExpanded && (
          <div className="mt-1 flex flex-col gap-1">
            {creatingGroup && (
              <div className="flex items-center gap-1.5 rounded-xl bg-[var(--secondary)] p-2 ring-1 ring-[var(--primary)]/35">
                <FolderOpen size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                <input
                  autoFocus
                  value={newGroupName}
                  onChange={(event) => onNewGroupNameChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") onCreateGroup();
                    if (event.key === "Escape") onCancelCreateGroup();
                  }}
                  placeholder="Folder name..."
                  aria-label="New folder name"
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--muted-foreground)]/50"
                />
                <button
                  type="button"
                  onClick={onCreateGroup}
                  disabled={!newGroupName.trim()}
                  aria-label="Confirm folder creation"
                  className="rounded-md p-0.5 text-[var(--primary)] hover:bg-[var(--primary)]/15 disabled:opacity-30"
                >
                  <Check size="0.8125rem" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onCancelCreateGroup}
                  aria-label="Cancel folder creation"
                  className="rounded-md p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)]"
                >
                  <X size="0.8125rem" aria-hidden="true" />
                </button>
              </div>
            )}

            {groups.map((group) => {
              const isExpanded = expandedGroupId === group.id;
              const isEditing = editingGroupId === group.id;
              const isAssigning = assigningToGroup === group.id;
              const isSynthetic = group.isSynthetic === true;
              const groupDropTarget: CharacterGroupDropTarget = isSynthetic
                ? { kind: "root" }
                : { kind: "group", groupId: group.id };
              const isDropTarget = isMatchingDropTarget(characterDropTarget, groupDropTarget);
              const showActionTray = hasActiveChat || !isSynthetic;

              return (
                <div
                  key={group.id}
                  onDragOver={(event) => onCharacterDragOver(event, groupDropTarget)}
                  onDragLeave={onCharacterDragLeave}
                  onDrop={(event) => onCharacterDrop(event, isSynthetic ? null : group.id)}
                  className={cn(
                    "rounded-xl border border-transparent transition-all hover:border-[var(--border)]/50",
                    draggedCharacterId && "ring-inset",
                    isDropTarget &&
                      "border-[var(--primary)]/35 bg-[var(--sidebar-accent)]/45 ring-1 ring-[var(--primary)]/25",
                  )}
                >
                  <div
                    className="group relative flex cursor-pointer items-center gap-2.5 rounded-xl p-2 transition-all hover:bg-[var(--sidebar-accent)]"
                    onClick={() => onExpandedGroupChange(isExpanded ? null : group.id)}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)]/15 text-[var(--primary)] shadow-sm">
                      {isExpanded ? (
                        <ChevronDown size="0.875rem" aria-hidden="true" />
                      ) : (
                        <FolderOpen size="0.875rem" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <input
                          autoFocus
                          value={editGroupName}
                          onChange={(event) => onEditGroupNameChange(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") onRenameGroup(group.id);
                            if (event.key === "Escape") onEditingGroupChange(null);
                          }}
                          onClick={(event) => event.stopPropagation()}
                          aria-label="Rename folder"
                          className="w-full rounded bg-transparent px-1 py-0.5 text-xs font-medium outline-none ring-1 ring-[var(--primary)]/40"
                        />
                      ) : (
                        <>
                          <div className="truncate text-xs font-medium">{group.name}</div>
                          <div className="truncate text-[0.625rem] text-[var(--muted-foreground)]">
                            {group.memberIds.length} character{group.memberIds.length !== 1 ? "s" : ""}
                          </div>
                        </>
                      )}
                    </div>

                    {showActionTray && (
                      <div className="absolute right-2 top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-0.5 rounded-lg bg-[var(--sidebar)] px-1 py-0.5 opacity-0 shadow-sm ring-1 ring-[var(--border)] transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:static max-md:translate-y-0 max-md:opacity-100">
                        {hasActiveChat && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onAddGroupToChat(group.memberIds);
                            }}
                            disabled={group.memberIds.length === 0}
                            className="rounded-lg p-1 text-[var(--muted-foreground)] transition-all hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:opacity-40"
                            title="Add all to chat"
                            aria-label={`Add all characters in ${group.name} to chat`}
                          >
                            <Users size="0.6875rem" aria-hidden="true" />
                          </button>
                        )}
                        {!isSynthetic && (
                          <>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onToggleAssigningToGroup(group.id);
                              }}
                              className={cn(
                                "rounded-lg p-1 transition-all hover:bg-[var(--accent)]",
                                isAssigning && "bg-violet-500/15 text-violet-400",
                              )}
                              title={isAssigning ? "Done moving" : "Move characters"}
                              aria-label={isAssigning ? "Done moving characters" : `Move characters to ${group.name}`}
                            >
                              <UserPlus size="0.6875rem" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onEditingGroupChange(group.id);
                                onEditGroupNameChange(group.name);
                              }}
                              className="rounded-lg p-1 transition-all hover:bg-[var(--accent)]"
                              title="Rename folder"
                              aria-label={`Rename folder ${group.name}`}
                            >
                              <Pencil size="0.6875rem" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleConfirmDeleteGroup(group);
                              }}
                              className="rounded-lg p-1 transition-all hover:bg-[var(--destructive)]/15"
                              title="Delete folder"
                              aria-label={`Delete folder ${group.name}`}
                            >
                              <Trash2 size="0.6875rem" className="text-[var(--destructive)]" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="ml-5 flex flex-col gap-0.5 border-l border-[var(--border)]/40 pb-2 pl-3">
                      {group.memberIds.length === 0 && (
                        <div className="py-2 text-[0.625rem] italic text-[var(--muted-foreground)]">
                          Empty folder - click <UserPlus size="0.625rem" className="inline" aria-hidden="true" /> to
                          move characters here
                        </div>
                      )}
                      {group.memberIds.map((memberId) => {
                        const member = charMap.get(memberId);
                        if (!member) return null;
                        const memberTitle = getCharacterTitle({ name: member.name, comment: member.comment });
                        const startDisabled = isStartingChat || pendingStartCharacterId === memberId;

                        return (
                          <div
                            key={memberId}
                            draggable={canDragCharacters}
                            onDragStart={(event) =>
                              onCharacterDragStart(event, memberId, isSynthetic ? null : group.id)
                            }
                            onDragEnd={onCharacterDragEnd}
                            onClick={() => onOpenCharacterDetail(memberId)}
                            onContextMenu={(event) => {
                              if (selectionMode || assigningToGroup !== null) return;
                              event.preventDefault();
                              onOpenContextMenu({
                                x: event.clientX,
                                y: event.clientY,
                                charId: memberId,
                                charName: member.name,
                              });
                            }}
                            className={cn(
                              "group/member flex cursor-pointer items-center gap-2 rounded-lg p-1.5 transition-all hover:bg-[var(--sidebar-accent)]",
                              draggedCharacterId === memberId && "opacity-55 ring-1 ring-[var(--primary)]/35",
                            )}
                          >
                            <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--secondary)] text-[var(--muted-foreground)]">
                              <div className="absolute inset-0 overflow-hidden rounded-lg">
                                {member.avatarPath ? (
                                  <CharacterAvatarImage
                                    src={member.avatarPath}
                                    avatarFilePath={member.avatarFilePath}
                                    avatarFilename={member.avatarFilename}
                                    alt={member.name}
                                    crop={member.avatarCrop}
                                    className="h-full w-full"
                                    thumbnailSize={128}
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center">
                                    <User size="0.75rem" aria-hidden="true" />
                                  </div>
                                )}
                              </div>
                              {member.isFavorite && (
                                <span
                                  aria-hidden="true"
                                  className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm ring-1 ring-[var(--background)]"
                                >
                                  <Star size="0.5625rem" className="fill-current" />
                                </span>
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-[0.6875rem] font-medium">{member.name}</span>
                              {memberTitle && (
                                <span className="block truncate text-[0.5625rem] italic text-[var(--muted-foreground)]">
                                  {memberTitle}
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              disabled={startDisabled}
                              onClick={(event) => {
                                event.stopPropagation();
                                onStartNewChat(memberId, member.name);
                              }}
                              className="rounded p-0.5 text-[var(--muted-foreground)] opacity-0 transition-all hover:bg-[var(--primary)]/15 hover:text-[var(--primary)] disabled:opacity-40 group-focus-within/member:opacity-100 group-hover/member:opacity-100 max-md:opacity-100"
                              title="Start New Chat"
                              aria-label={`Start New Chat with ${member.name}`}
                            >
                              <MessageCircle size="0.6875rem" aria-hidden="true" />
                            </button>

                            {!isSynthetic && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onToggleGroupMember(group.id, memberId, group.memberIds);
                                }}
                                className="rounded p-0.5 opacity-0 transition-all hover:bg-[var(--destructive)]/15 group-focus-within/member:opacity-100 group-hover/member:opacity-100 max-md:opacity-100"
                                title="Remove from folder"
                                aria-label={`Remove ${member.name} from ${group.name}`}
                              >
                                <UserMinus size="0.6875rem" className="text-[var(--destructive)]" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {assigningToGroup && (
        <div className="flex items-center gap-2 rounded-xl bg-violet-500/10 px-3 py-2 text-xs ring-1 ring-violet-400/35">
          <UserPlus size="0.8125rem" className="shrink-0 text-violet-400" aria-hidden="true" />
          <span className="flex-1">
            Click characters to move/remove from <strong>{assigningGroupName}</strong>
          </span>
          <button
            type="button"
            onClick={() => onToggleAssigningToGroup(assigningToGroup)}
            aria-label="Done moving characters"
            className="rounded p-0.5 hover:bg-[var(--accent)]"
          >
            <X size="0.8125rem" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
