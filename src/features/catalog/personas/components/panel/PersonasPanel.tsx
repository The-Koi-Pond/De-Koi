import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { User } from "lucide-react";
import { toast } from "sonner";

import { exportApi } from "../../../../../shared/api/export-api";
import { ExportFormatDialog, type ExportFormatChoice } from "../../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { toastExportError, triggerDownloadWithToast } from "../../../../shared/lib/export-feedback";
import { CatalogActionBar } from "../../../components/CatalogPanelControls";
import {
  applyGroupMembershipChangesWithRollback,
  buildGroupMembershipMoveChanges,
  GroupMembershipRollbackError,
} from "../../../lib/group-membership-move";
import {
  NO_TAG_FILTERS,
  cycleTagFilter,
  hasTagFilters,
  keepExistingTagFilters,
  withoutTagFilter,
  type TagFilters,
} from "../../../lib/tag-filters";
import {
  useActivatePersona,
  useCreatePersonaGroup,
  useDeletePersona,
  useDeletePersonaGroup,
  useDuplicatePersona,
  usePersonaGroups,
  usePersonaSummaries,
  useUpdatePersona,
  useUpdatePersonaGroup,
  useUploadPersonaAvatar,
} from "../../hooks/use-personas";
import {
  buildPersonaMap,
  filterPersonas,
  getPersonaTags,
  isPersonaActive,
  parsePersonaGroups,
  parsePersonaTags,
  sortPersonas,
  type PersonaActiveFilter,
  type PersonaGroupRow,
  type PersonaPanelRow,
  type SortOption,
} from "../../lib/personas-panel-model";
import { PersonaGroupsSection, type PersonaGroupDropTarget } from "./PersonaGroupsSection";
import { PersonaListItem } from "./PersonaListItem";
import { PersonasFilterBar } from "./PersonasFilterBar";
import { PersonasSelectionToolbar } from "./PersonasSelectionToolbar";

const PERSONA_GROUP_DRAG_MIME = "application/x-de-koi-persona-id";

type PersonaDragSource = { kind: "list" } | { kind: "group"; groupId: string | null };

function sameDropTarget(left: PersonaGroupDropTarget | null, right: PersonaGroupDropTarget): boolean {
  if (!left || left.kind !== right.kind) return false;
  if (left.kind === "root") return true;
  return right.kind === "group" && left.groupId === right.groupId;
}

function extractImageExtension(filename: string): string {
  const parts = filename.split(".");
  if (parts.length < 2) return "png";
  const ext = parts[parts.length - 1]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext || "png";
}

function normalizePersonaPanelRow(raw: Record<string, unknown>): PersonaPanelRow {
  const activeValue = raw.isActive ?? raw.active ?? false;
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    name: typeof raw.name === "string" ? raw.name : "",
    comment: typeof raw.comment === "string" ? raw.comment : undefined,
    description: typeof raw.description === "string" ? raw.description : undefined,
    personality: typeof raw.personality === "string" ? raw.personality : undefined,
    scenario: typeof raw.scenario === "string" ? raw.scenario : undefined,
    backstory: typeof raw.backstory === "string" ? raw.backstory : undefined,
    appearance: typeof raw.appearance === "string" ? raw.appearance : undefined,
    avatarPath: typeof raw.avatarPath === "string" ? raw.avatarPath : null,
    avatarFilePath: typeof raw.avatarFilePath === "string" ? raw.avatarFilePath : null,
    avatarFilename: typeof raw.avatarFilename === "string" ? raw.avatarFilename : null,
    avatarCrop: raw.avatarCrop,
    isActive: typeof activeValue === "boolean" || typeof activeValue === "string" ? activeValue : false,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
    tags: raw.tags,
  };
}

export function PersonasPanel() {
  const openModal = useUIStore((state) => state.openModal);
  const openPersonaDetail = useUIStore((state) => state.openPersonaDetail);

  const { data: personasRaw, isLoading, isError, refetch } = usePersonaSummaries();
  const { data: personaGroupsRaw } = usePersonaGroups();
  const updatePersona = useUpdatePersona();
  const deletePersona = useDeletePersona();
  const duplicatePersona = useDuplicatePersona();
  const activatePersona = useActivatePersona();
  const uploadAvatar = useUploadPersonaAvatar();
  const createGroup = useCreatePersonaGroup();
  const updateGroup = useUpdatePersonaGroup();
  const deleteGroup = useDeletePersonaGroup();

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortOption>("name-asc");
  const [activeFilter, setActiveFilter] = useState<PersonaActiveFilter>("all");
  const [tagFilters, setTagFilters] = useState<TagFilters>(NO_TAG_FILTERS);
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPersonaIds, setSelectedPersonaIds] = useState<Set<string>>(() => new Set());
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportingSelected, setExportingSelected] = useState(false);

  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState("");
  const [assigningToGroup, setAssigningToGroup] = useState<string | null>(null);
  const [membershipMovePending, setMembershipMovePending] = useState(false);
  const membershipMoveInFlightRef = useRef(false);

  const [draggedPersonaId, setDraggedPersonaId] = useState<string | null>(null);
  const [draggedPersonaSource, setDraggedPersonaSource] = useState<PersonaDragSource | null>(null);
  const [personaDropTarget, setPersonaDropTarget] = useState<PersonaGroupDropTarget | null>(null);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const avatarTargetPersonaIdRef = useRef<string | null>(null);

  const personas = useMemo<PersonaPanelRow[]>(
    () =>
      Array.isArray(personasRaw)
        ? personasRaw
            .map((entry) => normalizePersonaPanelRow(entry as unknown as Record<string, unknown>))
            .filter((entry) => entry.id.length > 0)
        : [],
    [personasRaw],
  );

  const personaMap = useMemo(() => buildPersonaMap(personas), [personas]);
  const allTags = useMemo(() => getPersonaTags(personas), [personas]);

  useEffect(() => {
    if (personasRaw === undefined) return;
    setTagFilters((previous) => keepExistingTagFilters(previous, allTags));
  }, [allTags, personasRaw]);

  const parsedGroups = useMemo(
    () => parsePersonaGroups(personaGroupsRaw as PersonaGroupRow[] | undefined, personas),
    [personaGroupsRaw, personas],
  );

  const assigningGroup = useMemo(
    () =>
      assigningToGroup
        ? (parsedGroups.find((group) => group.id === assigningToGroup && group.isSynthetic !== true) ?? null)
        : null,
    [assigningToGroup, parsedGroups],
  );

  const filteredPersonas = useMemo(
    () => filterPersonas({ personas, activeFilter, search, tagFilters }),
    [activeFilter, personas, search, tagFilters],
  );

  const sortedPersonas = useMemo(() => sortPersonas(filteredPersonas, sort), [filteredPersonas, sort]);

  const canDragPersonas = useMemo(
    () =>
      parsedGroups.some((group) => group.isSynthetic !== true) &&
      !selectionMode &&
      assigningToGroup === null &&
      !membershipMovePending &&
      !updateGroup.isPending,
    [assigningToGroup, membershipMovePending, parsedGroups, selectionMode, updateGroup.isPending],
  );

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedPersonaIds(new Set());
  }, []);

  const handleToggleSelectionMode = useCallback(() => {
    if (selectionMode) {
      exitSelectionMode();
    } else {
      setAssigningToGroup(null);
      setSelectionMode(true);
    }
  }, [exitSelectionMode, selectionMode]);

  const handleToggleSelection = useCallback((personaId: string) => {
    setSelectedPersonaIds((previous) => {
      const next = new Set(previous);
      if (next.has(personaId)) next.delete(personaId);
      else next.add(personaId);
      return next;
    });
  }, []);

  const handleSelectVisible = useCallback(() => {
    setSelectedPersonaIds(new Set(sortedPersonas.map((persona) => persona.id)));
  }, [sortedPersonas]);

  const handleClearSelection = useCallback(() => {
    setSelectedPersonaIds(new Set());
  }, []);

  const handleExportSelected = useCallback(
    async (format: ExportFormatChoice) => {
      const ids = [...selectedPersonaIds];
      if (ids.length === 0) return;
      setExportDialogOpen(false);
      setExportingSelected(true);
      try {
        const payload = await exportApi.personasBulk(ids, format);
        triggerDownloadWithToast(payload, `Exported ${ids.length} persona${ids.length === 1 ? "" : "s"}.`);
      } catch (error) {
        toastExportError(error, "Couldn't export personas. Try again.");
      } finally {
        setExportingSelected(false);
      }
    },
    [selectedPersonaIds],
  );

  const handleCycleTag = useCallback((tag: string) => {
    setTagFilters((previous) => cycleTagFilter(previous, tag));
  }, []);

  const handleClearTagFilters = useCallback(() => {
    setTagFilters(NO_TAG_FILTERS);
  }, []);

  const handleDeleteTag = useCallback(
    async (tag: string) => {
      const confirmed = await showConfirmDialog({
        title: "Remove Tag",
        message: `Remove tag "${tag}" from all personas?`,
        confirmLabel: "Remove",
        tone: "destructive",
      });
      if (!confirmed) return;

      const affected = personas.filter((persona) => parsePersonaTags(persona).includes(tag));
      if (affected.length === 0) {
        setTagFilters((previous) => withoutTagFilter(previous, tag));
        return;
      }

      const results = await Promise.allSettled(
        affected.map((persona) => {
          const remainingTags = parsePersonaTags(persona).filter((candidate) => candidate !== tag);
          return updatePersona.mutateAsync({ id: persona.id, tags: remainingTags });
        }),
      );
      const failedCount = results.filter((result) => result.status === "rejected").length;
      const successCount = affected.length - failedCount;

      if (failedCount === 0) {
        setTagFilters((previous) => withoutTagFilter(previous, tag));
        toast.success(`Removed tag from ${successCount} persona${successCount === 1 ? "" : "s"}.`);
      } else if (successCount > 0) {
        toast.warning(`Removed tag from ${successCount} of ${affected.length} personas. Try again for the rest.`);
      } else {
        toast.error("Couldn't remove the tag. Try again.");
      }
    },
    [personas, updatePersona],
  );

  const handleTriggerAvatarUpload = useCallback((personaId: string) => {
    avatarTargetPersonaIdRef.current = personaId;
    avatarInputRef.current?.click();
  }, []);

  const handleAvatarFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      const targetId = avatarTargetPersonaIdRef.current;
      avatarTargetPersonaIdRef.current = null;
      if (!file || !targetId) return;

      const extension = extractImageExtension(file.name);
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : null;
        if (!dataUrl) return;
        try {
          await uploadAvatar.mutateAsync({
            id: targetId,
            avatar: dataUrl,
            filename: `persona-${targetId}-${Date.now()}.${extension}`,
          });
          toast.success("Persona avatar updated.");
        } catch (error) {
          toast.error(toUserMessage(error, { fallback: "Couldn't upload avatar. Try again." }));
        }
      };
      reader.onerror = () => {
        toast.error("Couldn't read that image. Pick a PNG, JPG or WEBP file and try again.");
      };
      reader.readAsDataURL(file);
    },
    [uploadAvatar],
  );

  const handleActivatePersona = useCallback(
    (persona: PersonaPanelRow) => {
      activatePersona.mutate(persona.id, {
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't activate persona. Try again." }));
        },
      });
    },
    [activatePersona],
  );

  const handleDuplicatePersona = useCallback(
    (persona: PersonaPanelRow) => {
      duplicatePersona.mutate(persona.id, {
        onSuccess: () => {
          toast.success(`Duplicated "${persona.name || "persona"}"`);
        },
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't duplicate persona. Try again." }));
        },
      });
    },
    [duplicatePersona],
  );

  const handleDeletePersona = useCallback(
    async (persona: PersonaPanelRow) => {
      const confirmed = await showConfirmDialog({
        title: "Delete Persona",
        message: `Delete "${persona.name || "this persona"}"? This cannot be undone.`,
        confirmLabel: "Delete",
        tone: "destructive",
      });
      if (!confirmed) return;

      try {
        await deletePersona.mutateAsync(persona.id);
        setSelectedPersonaIds((previous) => {
          if (!previous.has(persona.id)) return previous;
          const next = new Set(previous);
          next.delete(persona.id);
          return next;
        });
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete persona. Try again." }));
      }
    },
    [deletePersona],
  );

  const handleStartCreateGroup = useCallback(() => {
    setCreatingGroup(true);
    setGroupsExpanded(true);
  }, []);

  const handleCancelCreateGroup = useCallback(() => {
    setCreatingGroup(false);
    setNewGroupName("");
  }, []);

  const handleCreateGroup = useCallback(async () => {
    const name = newGroupName.trim();
    if (!name) return;
    const previousName = newGroupName;
    setNewGroupName("");
    setCreatingGroup(false);
    try {
      await createGroup.mutateAsync({ name, personaIds: [] });
    } catch (error) {
      setNewGroupName(previousName);
      setCreatingGroup(true);
      toast.error(toUserMessage(error, { fallback: "Couldn't create persona folder. Try again." }));
    }
  }, [createGroup, newGroupName]);

  const handleRenameGroup = useCallback(
    async (groupId: string) => {
      const name = editGroupName.trim();
      if (!name) return;
      const previousEditingId = editingGroupId;
      const previousEditName = editGroupName;
      setEditingGroupId(null);
      setEditGroupName("");
      try {
        await updateGroup.mutateAsync({ id: groupId, name });
      } catch (error) {
        setEditingGroupId(previousEditingId ?? groupId);
        setEditGroupName(previousEditName);
        toast.error(toUserMessage(error, { fallback: "Couldn't rename persona folder. Try again." }));
      }
    },
    [editGroupName, editingGroupId, updateGroup],
  );

  const handleDeleteGroup = useCallback(
    async (groupId: string) => {
      try {
        await deleteGroup.mutateAsync(groupId);
        setAssigningToGroup((current) => (current === groupId ? null : current));
        setExpandedGroupId((current) => (current === groupId ? null : current));
        setEditingGroupId((current) => (current === groupId ? null : current));
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete persona folder. Try again." }));
      }
    },
    [deleteGroup],
  );

  const movePersonaToGroup = useCallback(
    (targetGroupId: string | null, personaId: string) => {
      if (updateGroup.isPending || membershipMoveInFlightRef.current) return;
      const changes = buildGroupMembershipMoveChanges({
        groups: parsedGroups,
        itemId: personaId,
        targetGroupId,
      });
      if (changes.length === 0) return;

      membershipMoveInFlightRef.current = true;
      setMembershipMovePending(true);
      void applyGroupMembershipChangesWithRollback(changes, (change) =>
        updateGroup.mutateAsync({ id: change.id, personaIds: change.memberIds }),
      )
        .catch((error) => {
          toast.error(
            error instanceof GroupMembershipRollbackError
              ? "Failed to update folder assignment. Rollback also failed; refresh before retrying."
              : toUserMessage(error, { fallback: "Failed to update folder assignment." }),
          );
        })
        .finally(() => {
          membershipMoveInFlightRef.current = false;
          setMembershipMovePending(false);
        });
    },
    [parsedGroups, updateGroup],
  );

  const handleToggleGroupMember = useCallback(
    (groupId: string, personaId: string) => {
      const targetGroup = parsedGroups.find((group) => group.id === groupId && group.isSynthetic !== true);
      if (!targetGroup) return;
      const targetGroupId = targetGroup.memberIds.includes(personaId) ? null : groupId;
      movePersonaToGroup(targetGroupId, personaId);
    },
    [movePersonaToGroup, parsedGroups],
  );

  const handleToggleAssigningToGroup = useCallback(
    (groupId: string) => {
      if (assigningToGroup !== groupId) {
        exitSelectionMode();
      }
      setAssigningToGroup((current) => (current === groupId ? null : groupId));
    },
    [assigningToGroup, exitSelectionMode],
  );

  const clearDragState = useCallback(() => {
    setDraggedPersonaId(null);
    setDraggedPersonaSource(null);
    setPersonaDropTarget(null);
  }, []);

  const canDropOnTarget = useCallback(
    (target: PersonaGroupDropTarget) => {
      if (!draggedPersonaId) return false;
      if (target.kind !== "root") return true;
      return draggedPersonaSource?.kind === "group" && draggedPersonaSource.groupId !== null;
    },
    [draggedPersonaId, draggedPersonaSource],
  );

  const handlePersonaDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, personaId: string, source: PersonaDragSource) => {
      if (!canDragPersonas) {
        event.preventDefault();
        return;
      }
      setDraggedPersonaId(personaId);
      setDraggedPersonaSource(source);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(PERSONA_GROUP_DRAG_MIME, personaId);
      event.dataTransfer.setData("text/plain", personaId);
    },
    [canDragPersonas],
  );

  const handleListDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, personaId: string) => handlePersonaDragStart(event, personaId, { kind: "list" }),
    [handlePersonaDragStart],
  );

  const handleGroupMemberDragStart = useCallback(
    (event: DragEvent<HTMLDivElement>, personaId: string, sourceGroupId: string | null) =>
      handlePersonaDragStart(event, personaId, { kind: "group", groupId: sourceGroupId }),
    [handlePersonaDragStart],
  );

  const handlePersonaDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>, target: PersonaGroupDropTarget) => {
      if (!canDropOnTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setPersonaDropTarget((current) => (sameDropTarget(current, target) ? current : target));
    },
    [canDropOnTarget],
  );

  const handlePersonaDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setPersonaDropTarget(null);
  }, []);

  const handlePersonaDrop = useCallback(
    (event: DragEvent<HTMLDivElement>, targetGroupId: string | null) => {
      event.preventDefault();
      event.stopPropagation();
      const personaId = draggedPersonaId || event.dataTransfer.getData(PERSONA_GROUP_DRAG_MIME);
      if (!personaId) {
        clearDragState();
        return;
      }
      if (targetGroupId === null && !canDropOnTarget({ kind: "root" })) {
        clearDragState();
        return;
      }
      movePersonaToGroup(targetGroupId, personaId);
      clearDragState();
    },
    [canDropOnTarget, clearDragState, draggedPersonaId, movePersonaToGroup],
  );

  const hasFiltersActive = search.trim().length > 0 || activeFilter !== "all" || hasTagFilters(tagFilters);

  return (
    <div className="flex min-h-full flex-col">
      <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFileChange} />

      <CatalogActionBar
        tone="jade"
        selectionMode={selectionMode}
        onCreate={() => openModal("create-persona")}
        onImport={() => openModal("import-persona")}
        onOpenMaker={() => openModal("persona-maker")}
        onToggleSelectionMode={handleToggleSelectionMode}
      />

      <PersonasFilterBar
        search={search}
        sort={sort}
        activeFilter={activeFilter}
        allTags={allTags}
        tagFilters={tagFilters}
        tagsExpanded={tagsExpanded}
        onSearchChange={setSearch}
        onSortChange={setSort}
        onActiveFilterChange={setActiveFilter}
        onCycleTag={handleCycleTag}
        onClearTagFilters={handleClearTagFilters}
        onTagsExpandedChange={setTagsExpanded}
        onDeleteTag={(tag) => void handleDeleteTag(tag)}
      />

      <div className="flex flex-1 flex-col gap-2 px-3 pb-3 pt-0.5">
        {selectionMode && (
          <PersonasSelectionToolbar
            selectedCount={selectedPersonaIds.size}
            visibleCount={sortedPersonas.length}
            exportingSelected={exportingSelected}
            onSelectVisible={handleSelectVisible}
            onClearSelection={handleClearSelection}
            onOpenExportDialog={() => setExportDialogOpen(true)}
            onDone={exitSelectionMode}
          />
        )}

        <ExportFormatDialog
          open={exportDialogOpen}
          title="Export Personas"
          description="Native keeps De-Koi metadata. Compatible JSON exports direct persona JSON files without the native wrapper."
          onClose={() => setExportDialogOpen(false)}
          onSelect={(format) => void handleExportSelected(format)}
        />

        <PersonaGroupsSection
          groups={parsedGroups}
          groupsExpanded={groupsExpanded}
          creatingGroup={creatingGroup}
          newGroupName={newGroupName}
          expandedGroupId={expandedGroupId}
          editingGroupId={editingGroupId}
          editGroupName={editGroupName}
          assigningToGroup={assigningToGroup}
          draggedPersonaId={draggedPersonaId}
          personaDropTarget={personaDropTarget}
          canDragPersonas={canDragPersonas}
          personaMap={personaMap}
          onToggleGroupsExpanded={() => setGroupsExpanded((expanded) => !expanded)}
          onStartCreateGroup={handleStartCreateGroup}
          onCreateGroup={() => void handleCreateGroup()}
          onCancelCreateGroup={handleCancelCreateGroup}
          onNewGroupNameChange={setNewGroupName}
          onExpandedGroupChange={setExpandedGroupId}
          onEditingGroupChange={setEditingGroupId}
          onEditGroupNameChange={setEditGroupName}
          onRenameGroup={(groupId) => void handleRenameGroup(groupId)}
          onDeleteGroup={(groupId) => void handleDeleteGroup(groupId)}
          onToggleAssigningToGroup={handleToggleAssigningToGroup}
          onRemoveGroupMember={handleToggleGroupMember}
          onPersonaDragStart={handleGroupMemberDragStart}
          onPersonaDragEnd={clearDragState}
          onPersonaDragOver={handlePersonaDragOver}
          onPersonaDragLeave={handlePersonaDragLeave}
          onPersonaDrop={handlePersonaDrop}
          onOpenPersonaDetail={openPersonaDetail}
        />

        <div className="flex items-center gap-1.5 px-1 pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          <User size="0.6875rem" aria-hidden="true" />
          Personas ({sortedPersonas.length})
          {selectionMode && (
            <span className="text-[0.625rem] font-normal normal-case">· {selectedPersonaIds.size} selected</span>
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
            <p className="text-xs text-[var(--destructive)]">Personas could not be loaded.</p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--secondary-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !isError && sortedPersonas.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <div className="animate-float flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400/20 to-teal-500/20">
              <User size="1.25rem" className="text-emerald-400" aria-hidden="true" />
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              {hasFiltersActive ? "No matches found" : "No personas yet"}
            </p>
          </div>
        )}

        <div
          data-persona-group-root
          onDragOver={(event) => handlePersonaDragOver(event, { kind: "root" })}
          onDragLeave={handlePersonaDragLeave}
          onDrop={(event) => handlePersonaDrop(event, null)}
          className={cn(
            "flex flex-col gap-1 rounded-xl transition-colors",
            draggedPersonaId && "min-h-8",
            personaDropTarget?.kind === "root" && "bg-[var(--sidebar-accent)]/45 ring-1 ring-emerald-400/25",
          )}
        >
          {sortedPersonas.map((persona) => {
            const isInTargetGroup = assigningGroup?.memberIds.includes(persona.id) ?? false;
            return (
              <PersonaListItem
                key={persona.id}
                persona={persona}
                isActive={isPersonaActive(persona)}
                selectionMode={selectionMode}
                isSelected={selectedPersonaIds.has(persona.id)}
                isAssigning={assigningGroup !== null}
                isInTargetGroup={isInTargetGroup}
                draggable={canDragPersonas}
                isDragging={draggedPersonaId === persona.id}
                onToggleSelection={handleToggleSelection}
                onToggleAssign={(personaId) => {
                  if (assigningGroup) handleToggleGroupMember(assigningGroup.id, personaId);
                }}
                onOpenDetail={openPersonaDetail}
                onUploadAvatar={handleTriggerAvatarUpload}
                onActivate={handleActivatePersona}
                onDuplicate={handleDuplicatePersona}
                onDelete={(target) => void handleDeletePersona(target)}
                onCycleTag={handleCycleTag}
                onDragStart={handleListDragStart}
                onDragEnd={clearDragState}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
