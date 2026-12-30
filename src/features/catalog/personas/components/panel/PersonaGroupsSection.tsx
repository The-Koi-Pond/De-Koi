import type { DragEvent } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Pencil,
  Star,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { cn } from "../../../../../shared/lib/utils";
import { personaAvatarUrl } from "../../lib/persona-avatar-url";
import { isPersonaActive, type PersonaPanelGroup, type PersonaPanelRow } from "../../lib/personas-panel-model";
import { PersonaAvatarImage } from "../PersonaAvatarImage";

export type PersonaGroupDropTarget = { kind: "group"; groupId: string } | { kind: "root" };

function isMatchingDropTarget(current: PersonaGroupDropTarget | null, target: PersonaGroupDropTarget): boolean {
  if (!current || current.kind !== target.kind) return false;
  if (current.kind === "root") return true;
  return target.kind === "group" && current.groupId === target.groupId;
}

interface PersonaGroupsSectionProps {
  groups: PersonaPanelGroup[];
  groupsExpanded: boolean;
  creatingGroup: boolean;
  newGroupName: string;
  expandedGroupId: string | null;
  editingGroupId: string | null;
  editGroupName: string;
  assigningToGroup: string | null;
  draggedPersonaId: string | null;
  personaDropTarget: PersonaGroupDropTarget | null;
  canDragPersonas: boolean;
  personaMap: Map<string, PersonaPanelRow>;
  onToggleGroupsExpanded: () => void;
  onStartCreateGroup: () => void;
  onCreateGroup: () => void;
  onCancelCreateGroup: () => void;
  onNewGroupNameChange: (value: string) => void;
  onExpandedGroupChange: (groupId: string | null) => void;
  onEditingGroupChange: (groupId: string | null) => void;
  onEditGroupNameChange: (value: string) => void;
  onRenameGroup: (groupId: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onToggleAssigningToGroup: (groupId: string) => void;
  onRemoveGroupMember: (groupId: string, personaId: string) => void;
  onPersonaDragStart: (event: DragEvent<HTMLDivElement>, personaId: string, sourceGroupId: string | null) => void;
  onPersonaDragEnd: () => void;
  onPersonaDragOver: (event: DragEvent<HTMLDivElement>, target: PersonaGroupDropTarget) => void;
  onPersonaDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onPersonaDrop: (event: DragEvent<HTMLDivElement>, groupId: string | null) => void;
  onOpenPersonaDetail: (personaId: string) => void;
}

export function PersonaGroupsSection({
  groups,
  groupsExpanded,
  creatingGroup,
  newGroupName,
  expandedGroupId,
  editingGroupId,
  editGroupName,
  assigningToGroup,
  draggedPersonaId,
  personaDropTarget,
  canDragPersonas,
  personaMap,
  onToggleGroupsExpanded,
  onStartCreateGroup,
  onCreateGroup,
  onCancelCreateGroup,
  onNewGroupNameChange,
  onExpandedGroupChange,
  onEditingGroupChange,
  onEditGroupNameChange,
  onRenameGroup,
  onDeleteGroup,
  onToggleAssigningToGroup,
  onRemoveGroupMember,
  onPersonaDragStart,
  onPersonaDragEnd,
  onPersonaDragOver,
  onPersonaDragLeave,
  onPersonaDrop,
  onOpenPersonaDetail,
}: PersonaGroupsSectionProps) {
  const handleConfirmDeleteGroup = async (group: PersonaPanelGroup) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Folder",
      message: `Delete folder "${group.name}"? Personas inside will not be deleted.`,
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
            onClick={onStartCreateGroup}
            className="rounded-lg p-1 text-[var(--muted-foreground)] transition-all hover:bg-[var(--accent)] hover:text-emerald-400"
            title="Create folder"
            aria-label="Create folder"
          >
            <FolderPlus size="0.8125rem" aria-hidden="true" />
          </button>
        </div>

        {groupsExpanded && (
          <div className="mt-1 flex flex-col gap-1">
            {creatingGroup && (
              <div className="flex items-center gap-1.5 rounded-xl bg-[var(--secondary)] p-2 ring-1 ring-emerald-400/35">
                <FolderOpen size="0.875rem" className="shrink-0 text-emerald-400" aria-hidden="true" />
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
                  className="rounded-md p-0.5 text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-30"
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
              const groupDropTarget: PersonaGroupDropTarget = isSynthetic
                ? { kind: "root" }
                : { kind: "group", groupId: group.id };
              const isDropTarget = isMatchingDropTarget(personaDropTarget, groupDropTarget);

              return (
                <div
                  key={group.id}
                  onDragOver={(event) => onPersonaDragOver(event, groupDropTarget)}
                  onDragLeave={onPersonaDragLeave}
                  onDrop={(event) => onPersonaDrop(event, isSynthetic ? null : group.id)}
                  className={cn(
                    "rounded-xl border border-transparent transition-all hover:border-[var(--border)]/50",
                    draggedPersonaId && "ring-inset",
                    isDropTarget && "border-emerald-400/35 bg-[var(--sidebar-accent)]/45 ring-1 ring-emerald-400/25",
                  )}
                >
                  <div
                    className="group relative flex cursor-pointer items-center gap-2.5 rounded-xl p-2 transition-all hover:bg-[var(--sidebar-accent)]"
                    onClick={() => onExpandedGroupChange(isExpanded ? null : group.id)}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-sm">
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
                          className="w-full rounded bg-transparent px-1 py-0.5 text-xs font-medium outline-none ring-1 ring-emerald-400/40"
                        />
                      ) : (
                        <>
                          <div className="truncate text-xs font-medium">{group.name}</div>
                          <div className="truncate text-[0.625rem] text-[var(--muted-foreground)]">
                            {group.memberIds.length} persona{group.memberIds.length !== 1 ? "s" : ""}
                          </div>
                        </>
                      )}
                    </div>
                    {!isSynthetic && (
                      <div className="absolute right-2 top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-0.5 rounded-lg bg-[var(--sidebar)] px-1 py-0.5 opacity-0 shadow-sm ring-1 ring-[var(--border)] transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:static max-md:translate-y-0 max-md:opacity-100">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onToggleAssigningToGroup(group.id);
                          }}
                          className={cn(
                            "rounded-lg p-1 transition-all hover:bg-[var(--accent)]",
                            isAssigning && "bg-emerald-500/15 text-emerald-400",
                          )}
                          title={isAssigning ? "Done moving" : "Assign personas"}
                          aria-label={isAssigning ? "Done moving personas" : `Assign personas to ${group.name}`}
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
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="ml-5 flex flex-col gap-0.5 border-l border-[var(--border)]/40 pb-2 pl-3">
                      {group.memberIds.length === 0 && (
                        <div className="py-2 text-[0.625rem] italic text-[var(--muted-foreground)]">
                          Empty folder - click <UserPlus size="0.625rem" className="inline" aria-hidden="true" /> to
                          assign personas here
                        </div>
                      )}
                      {group.memberIds.map((memberId) => {
                        const member = personaMap.get(memberId);
                        if (!member) return null;
                        const memberName = member.name.trim() || "Unnamed";
                        const memberActive = isPersonaActive(member);
                        const memberAvatar = personaAvatarUrl(member);

                        return (
                          <div
                            key={memberId}
                            draggable={canDragPersonas}
                            onDragStart={(event) => onPersonaDragStart(event, memberId, isSynthetic ? null : group.id)}
                            onDragEnd={onPersonaDragEnd}
                            onClick={() => onOpenPersonaDetail(memberId)}
                            className={cn(
                              "group/member flex cursor-pointer items-center gap-2 rounded-lg p-1.5 transition-all hover:bg-[var(--sidebar-accent)]",
                              draggedPersonaId === memberId && "opacity-55 ring-1 ring-emerald-400/35",
                            )}
                          >
                            <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-teal-500 text-white">
                              <div className="absolute inset-0 overflow-hidden rounded-lg">
                                {memberAvatar ? (
                                  <PersonaAvatarImage
                                    persona={member}
                                    alt={memberName}
                                    className="h-full w-full"
                                    thumbnailSize={64}
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center">
                                    <User size="0.75rem" aria-hidden="true" />
                                  </div>
                                )}
                              </div>
                              {memberActive && (
                                <span
                                  aria-hidden="true"
                                  className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-1 ring-[var(--background)]"
                                >
                                  <Star size="0.5625rem" className="fill-current" />
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-[0.6875rem]">
                                {memberName}
                                {memberActive && <span className="sr-only"> active</span>}
                              </span>
                              {member.comment && (
                                <span className="block truncate text-[0.5625rem] italic text-[var(--muted-foreground)]">
                                  {member.comment}
                                </span>
                              )}
                            </div>
                            {!isSynthetic && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onRemoveGroupMember(group.id, memberId);
                                }}
                                className="rounded p-0.5 opacity-0 transition-all hover:bg-[var(--destructive)]/15 group-focus-within/member:opacity-100 group-hover/member:opacity-100 max-md:opacity-100"
                                title="Remove from folder"
                                aria-label={`Remove ${memberName} from ${group.name}`}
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
        <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs ring-1 ring-emerald-400/35">
          <UserPlus size="0.8125rem" className="shrink-0 text-emerald-400" aria-hidden="true" />
          <span className="flex-1">
            Click personas to move/remove from <strong>{assigningGroupName}</strong>
          </span>
          <button
            type="button"
            onClick={() => onToggleAssigningToGroup(assigningToGroup)}
            aria-label="Done assigning personas"
            className="rounded p-0.5 hover:bg-[var(--accent)]"
          >
            <X size="0.8125rem" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
