import { useMemo, useState } from "react";
import { AlertCircle, BookOpen, Check, Link2, Loader2, Plus, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";

import type { Lorebook, LorebookScope, LorebookScopeMode } from "../../../../../engine/contracts/types/lorebook";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useChatSummaries } from "../../../chats";
import { useLorebooks, useUpdateLorebook } from "../../hooks/use-lorebooks";
import {
  DEFAULT_LOREBOOK_SCOPE,
  eligibleScopeChatIds,
  normalizeLorebookScope,
  ownerCreateDefaultCategory,
  uniqueIds,
  type LorebookOwnerType,
} from "../../lib/lorebook-assignment-model";
import { LOREBOOK_CATEGORY_OPTIONS } from "../../lib/lorebook-category-options";

interface LorebookAssignmentSectionProps {
  ownerType: LorebookOwnerType;
  ownerId: string | null;
  ownerName: string;
}

const SCOPE_OPTIONS: Array<{ value: LorebookScopeMode; label: string; description: string }> = [
  { value: "all", label: "All chats", description: "Active in every chat featuring this owner." },
  { value: "specific", label: "Specific chats", description: "Active only in selected chats." },
  { value: "disabled", label: "Disabled", description: "Linked, but paused until enabled." },
];

const CATEGORY_LABELS = new Map(LOREBOOK_CATEGORY_OPTIONS.map((option) => [option.value, option.label]));

function ownerIdsOf(lorebook: Lorebook, ownerType: LorebookOwnerType): string[] {
  return ownerType === "character"
    ? uniqueIds([...(lorebook.characterIds ?? []), lorebook.characterId])
    : uniqueIds([...(lorebook.personaIds ?? []), lorebook.personaId]);
}

function ownerPatchFor(ownerType: LorebookOwnerType, nextIds: string[]) {
  return ownerType === "character"
    ? { characterId: null, characterIds: nextIds }
    : { personaId: null, personaIds: nextIds };
}

function formatScopeLabel(lorebook: Lorebook): string {
  const scope = normalizeLorebookScope(lorebook.scope);
  if (scope.mode === "disabled") return "Disabled";
  if (scope.mode === "specific") {
    const count = scope.chatIds.length;
    return count === 1 ? "1 chat" : `${count} chats`;
  }
  return "All chats";
}

export function LorebookAssignmentSection({ ownerType, ownerId, ownerName }: LorebookAssignmentSectionProps) {
  const lorebooksQuery = useLorebooks();
  const chatSummariesQuery = useChatSummaries();
  const updateLorebook = useUpdateLorebook();
  const openModal = useUIStore((state) => state.openModal);
  const openLorebookDetail = useUIStore((state) => state.openLorebookDetail);

  const [modalOpen, setModalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedLorebookId, setSelectedLorebookId] = useState<string | null>(null);
  const [scopeMode, setScopeMode] = useState<LorebookScopeMode>("all");
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const assignableLorebooks = useMemo(
    () => (lorebooksQuery.data ?? []).filter((lorebook) => !lorebook.isGlobal),
    [lorebooksQuery.data],
  );

  const assignedLorebooks = useMemo(() => {
    if (!ownerId) return [];
    return assignableLorebooks.filter((lorebook) => ownerIdsOf(lorebook, ownerType).includes(ownerId));
  }, [assignableLorebooks, ownerId, ownerType]);

  const allChats = useMemo(() => chatSummariesQuery.data ?? [], [chatSummariesQuery.data]);

  const eligibleChats = useMemo(() => {
    if (!ownerId) return [];
    return allChats
      .filter((chat) =>
        ownerType === "character"
          ? Array.isArray(chat.characterIds) && chat.characterIds.includes(ownerId)
          : chat.personaId === ownerId,
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }, [allChats, ownerId, ownerType]);

  const filteredLorebooks = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return assignableLorebooks;
    return assignableLorebooks.filter((lorebook) => {
      const categoryLabel = CATEGORY_LABELS.get(lorebook.category) ?? lorebook.category;
      return (
        lorebook.name.toLowerCase().includes(query) ||
        lorebook.description.toLowerCase().includes(query) ||
        categoryLabel.toLowerCase().includes(query)
      );
    });
  }, [assignableLorebooks, search]);

  const selectedLorebook = useMemo(
    () => assignableLorebooks.find((lorebook) => lorebook.id === selectedLorebookId) ?? null,
    [assignableLorebooks, selectedLorebookId],
  );

  const loadLorebookIntoDraft = (lorebook: Lorebook | null) => {
    setSelectedLorebookId(lorebook?.id ?? null);
    const normalized = lorebook ? normalizeLorebookScope(lorebook.scope) : DEFAULT_LOREBOOK_SCOPE;
    setScopeMode(normalized.mode);
    setSelectedChatIds(normalized.chatIds);
    setValidationError(null);
  };

  const openAssignModal = (initialLorebook: Lorebook | null) => {
    setSearch("");
    if (initialLorebook) {
      loadLorebookIntoDraft(initialLorebook);
    } else {
      const firstUnassigned =
        assignableLorebooks.find((lb) => !ownerId || !ownerIdsOf(lb, ownerType).includes(ownerId)) ??
        assignableLorebooks[0] ??
        null;
      loadLorebookIntoDraft(firstUnassigned);
    }
    setModalOpen(true);
  };

  const closeAssignModal = () => {
    setModalOpen(false);
    setValidationError(null);
  };

  const handleOpenCreateModal = () => {
    if (!ownerId) return;
    openModal("create-lorebook", {
      defaultCategory: ownerCreateDefaultCategory(ownerType),
      defaultScope: DEFAULT_LOREBOOK_SCOPE,
      ...(ownerType === "character" ? { characterId: ownerId } : { personaId: ownerId }),
    });
  };

  const handleRemoveLorebook = async (lorebook: Lorebook) => {
    if (!ownerId || updateLorebook.isPending) return;
    const nextIds = ownerIdsOf(lorebook, ownerType).filter((id) => id !== ownerId);
    try {
      await updateLorebook.mutateAsync({
        id: lorebook.id,
        ...ownerPatchFor(ownerType, nextIds),
      });
      toast.success(`Unlinked "${lorebook.name}" from ${ownerName}.`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't remove lorebook assignment. Try again." }));
    }
  };

  const toggleChatSelection = (chatId: string) => {
    setValidationError(null);
    setSelectedChatIds((prev) => (prev.includes(chatId) ? prev.filter((id) => id !== chatId) : [...prev, chatId]));
  };

  const handleSaveAssignment = async () => {
    if (!ownerId || !selectedLorebook || updateLorebook.isPending) return;

    let nextScope: LorebookScope;
    if (scopeMode === "specific") {
      const ownerSelectedChatIds = eligibleScopeChatIds(selectedChatIds, eligibleChats);
      if (ownerSelectedChatIds.length === 0) {
        setValidationError("Choose at least one chat or use a different scope.");
        return;
      }

      const eligibleIdSet = new Set(eligibleChats.map((chat) => chat.id));
      const allKnownChatIds = new Set(allChats.map((chat) => chat.id));
      const storedChatIds = normalizeLorebookScope(selectedLorebook.scope).chatIds;
      const untouchedOtherOwnerChatIds = storedChatIds.filter(
        (chatId) => !eligibleIdSet.has(chatId) && allKnownChatIds.has(chatId),
      );

      nextScope = {
        mode: "specific",
        chatIds: uniqueIds([...untouchedOtherOwnerChatIds, ...ownerSelectedChatIds]),
      };
    } else {
      nextScope = { mode: scopeMode, chatIds: [] };
    }

    const nextOwnerIds = uniqueIds([...ownerIdsOf(selectedLorebook, ownerType), ownerId]);

    setValidationError(null);
    try {
      await updateLorebook.mutateAsync({
        id: selectedLorebook.id,
        ...ownerPatchFor(ownerType, nextOwnerIds),
        scope: nextScope,
      });
      toast.success(`Updated assignment for "${selectedLorebook.name}".`);
      closeAssignModal();
    } catch (error) {
      setValidationError(toUserMessage(error, { fallback: "Couldn't save lorebook assignment. Try again." }));
    }
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen size="0.9375rem" className="text-amber-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[var(--foreground)]">Assigned Lorebooks</h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!ownerId}
            onClick={handleOpenCreateModal}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size="0.75rem" aria-hidden="true" />
            <span>New</span>
          </button>
          <button
            type="button"
            disabled={!ownerId}
            onClick={() => openAssignModal(null)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)]/15 px-2.5 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Link2 size="0.75rem" aria-hidden="true" />
            <span>Assign</span>
          </button>
        </div>
      </div>

      {!ownerId ? (
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          Save {ownerName} first to create or assign lorebooks.
        </p>
      ) : assignedLorebooks.length === 0 ? (
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          No lorebooks assigned to {ownerName} yet. Global lorebooks stay active automatically.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {assignedLorebooks.map((lorebook) => {
            const categoryLabel = CATEGORY_LABELS.get(lorebook.category) ?? lorebook.category;
            return (
              <li
                key={lorebook.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/50 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => openLorebookDetail(lorebook.id)}
                    className="max-w-full truncate text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:text-[var(--primary)]"
                  >
                    {lorebook.name}
                  </button>
                  <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
                    {formatScopeLabel(lorebook)} · {categoryLabel}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openAssignModal(lorebook)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                  >
                    <SlidersHorizontal size="0.6875rem" aria-hidden="true" />
                    <span>Scope</span>
                  </button>
                  <button
                    type="button"
                    disabled={updateLorebook.isPending}
                    onClick={() => void handleRemoveLorebook(lorebook)}
                    aria-label="Remove lorebook"
                    title="Remove lorebook"
                    className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] p-1.5 text-[var(--muted-foreground)] transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 size="0.75rem" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={modalOpen} onClose={closeAssignModal} title="Assign Lorebook" width="max-w-3xl">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <div className="relative">
                <Search
                  size="0.8125rem"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search lorebooks…"
                  aria-label="Search lorebooks"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] py-1.5 pl-8 pr-3 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
              </div>

              <div className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 p-1.5">
                {filteredLorebooks.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-[var(--muted-foreground)]">
                    {assignableLorebooks.length === 0
                      ? "No non-global lorebooks available."
                      : "No lorebooks match your search."}
                  </p>
                ) : (
                  filteredLorebooks.map((lorebook) => {
                    const isSelected = lorebook.id === selectedLorebookId;
                    const alreadyAssigned = !!ownerId && ownerIdsOf(lorebook, ownerType).includes(ownerId);
                    const categoryLabel = CATEGORY_LABELS.get(lorebook.category) ?? lorebook.category;

                    return (
                      <button
                        key={lorebook.id}
                        type="button"
                        onClick={() => loadLorebookIntoDraft(lorebook)}
                        className={cn(
                          "flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                          isSelected
                            ? "bg-[var(--primary)]/15 text-[var(--foreground)] ring-1 ring-[var(--primary)]/40"
                            : "hover:bg-[var(--accent)]",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[var(--foreground)]">{lorebook.name}</p>
                          <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
                            {categoryLabel}
                            {alreadyAssigned ? ` · ${formatScopeLabel(lorebook)}` : ""}
                          </p>
                        </div>
                        {alreadyAssigned && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[0.625rem] font-medium text-amber-300">
                            Assigned
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-[var(--foreground)]">Activation scope</p>
                <div className="flex flex-col gap-1.5">
                  {SCOPE_OPTIONS.map((option) => {
                    const active = scopeMode === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          setScopeMode(option.value);
                          setValidationError(null);
                        }}
                        className={cn(
                          "flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                          active
                            ? "border-[var(--primary)]/50 bg-[var(--primary)]/10 text-[var(--foreground)]"
                            : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--muted-foreground)] hover:bg-[var(--accent)]",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-[var(--foreground)]">{option.label}</p>
                          <p className="text-[0.6875rem] text-[var(--muted-foreground)]">{option.description}</p>
                        </div>
                        {active && <Check size="0.875rem" className="mt-0.5 shrink-0 text-[var(--primary)]" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {scopeMode === "specific" && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-xs font-medium text-[var(--foreground)]">Chats for {ownerName}</p>
                  <div className="flex max-h-44 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 p-1.5">
                    {chatSummariesQuery.isLoading ? (
                      <p className="px-2 py-4 text-center text-xs text-[var(--muted-foreground)]">Loading chats…</p>
                    ) : eligibleChats.length === 0 ? (
                      <p className="px-2 py-4 text-center text-xs text-[var(--muted-foreground)]">
                        No chats found for {ownerName}.
                      </p>
                    ) : (
                      eligibleChats.map((chat) => {
                        const checked = selectedChatIds.includes(chat.id);
                        return (
                          <label
                            key={chat.id}
                            className={cn(
                              "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors",
                              checked ? "bg-[var(--primary)]/10 text-[var(--foreground)]" : "hover:bg-[var(--accent)]",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleChatSelection(chat.id)}
                              className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
                            />
                            <span className="min-w-0 flex-1 truncate">{chat.name || "Untitled chat"}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {validationError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
            >
              <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border)]/40 pt-3">
            <button
              type="button"
              onClick={closeAssignModal}
              className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedLorebook || updateLorebook.isPending}
              onClick={() => void handleSaveAssignment()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {updateLorebook.isPending && <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />}
              <span>Save Assignment</span>
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}
