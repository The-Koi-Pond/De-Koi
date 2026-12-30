import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { toUserMessage } from "../../../../shared/lib/error-message";
import {
  applyGroupMembershipChangesWithRollback,
  buildGroupMembershipMoveChanges,
  GroupMembershipRollbackError,
} from "../../lib/group-membership-move";
import type { ParsedGroupRow } from "../lib/characters-panel-model";
import { useCreateGroup, useUpdateGroup } from "./use-characters";

export function useCharactersPanelGroups() {
  const createGroup = useCreateGroup();
  const updateGroup = useUpdateGroup();

  const [groupsExpanded, setGroupsExpanded] = useState(false);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState("");
  const [assigningToGroup, setAssigningToGroup] = useState<string | null>(null);
  const [membershipMovePending, setMembershipMovePending] = useState(false);
  const membershipMoveInFlightRef = useRef(false);

  const toggleGroupsExpanded = useCallback(() => {
    setGroupsExpanded((expanded) => !expanded);
  }, []);

  const startCreateGroup = useCallback(() => {
    setGroupsExpanded(true);
    setCreatingGroup(true);
  }, []);

  const cancelCreateGroup = useCallback(() => {
    setCreatingGroup(false);
    setNewGroupName("");
  }, []);

  const handleCreateGroup = useCallback(() => {
    const trimmedName = newGroupName.trim();
    if (!trimmedName) return;

    setNewGroupName("");
    setCreatingGroup(false);
    createGroup.mutate(
      { name: trimmedName, characterIds: [] },
      {
        onError: (error) => {
          setNewGroupName(trimmedName);
          setCreatingGroup(true);
          toast.error(toUserMessage(error, { fallback: "Couldn't create folder. Try again." }));
        },
      },
    );
  }, [createGroup, newGroupName]);

  const handleRenameGroup = useCallback(
    (groupId: string) => {
      const trimmedName = editGroupName.trim();
      if (!trimmedName) return;

      setEditingGroupId(null);
      setEditGroupName("");
      updateGroup.mutate(
        { id: groupId, name: trimmedName },
        {
          onError: (error) => {
            setEditingGroupId(groupId);
            setEditGroupName(trimmedName);
            toast.error(toUserMessage(error, { fallback: "Couldn't rename folder. Try again." }));
          },
        },
      );
    },
    [editGroupName, updateGroup],
  );

  const toggleAssigningToGroup = useCallback((groupId: string, onEnterAssigning?: () => void) => {
    setAssigningToGroup((current) => {
      if (current === groupId) return null;
      onEnterAssigning?.();
      return groupId;
    });
  }, []);

  const moveCharacterToGroup = useCallback(
    (targetGroupId: string | null, characterId: string, parsedGroups: readonly ParsedGroupRow[]) => {
      if (updateGroup.isPending || membershipMoveInFlightRef.current) return;

      const changes = buildGroupMembershipMoveChanges({
        groups: parsedGroups,
        itemId: characterId,
        targetGroupId,
      });
      if (changes.length === 0) return;

      membershipMoveInFlightRef.current = true;
      setMembershipMovePending(true);
      void applyGroupMembershipChangesWithRollback(changes, (change) =>
        updateGroup.mutateAsync({ id: change.id, characterIds: change.memberIds }),
      )
        .catch((error) => {
          toast.error(
            error instanceof GroupMembershipRollbackError
              ? "Failed to update character folder assignment. Rollback also failed; refresh before retrying."
              : toUserMessage(error, { fallback: "Failed to update character folder assignment." }),
          );
        })
        .finally(() => {
          membershipMoveInFlightRef.current = false;
          setMembershipMovePending(false);
        });
    },
    [updateGroup],
  );

  const toggleGroupMember = useCallback(
    (groupId: string, characterId: string, parsedGroups: readonly ParsedGroupRow[]) => {
      const targetGroup = parsedGroups.find((group) => group.id === groupId);
      if (!targetGroup || targetGroup.isSynthetic) return;
      const nextTargetGroupId = targetGroup.memberIds.includes(characterId) ? null : groupId;
      moveCharacterToGroup(nextTargetGroupId, characterId, parsedGroups);
    },
    [moveCharacterToGroup],
  );

  return {
    assigningToGroup,
    cancelCreateGroup,
    creatingGroup,
    editGroupName,
    editingGroupId,
    expandedGroupId,
    groupMembershipPending: updateGroup.isPending || membershipMovePending,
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
  };
}
