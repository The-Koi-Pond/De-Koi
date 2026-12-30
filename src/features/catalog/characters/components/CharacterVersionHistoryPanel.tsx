import { useMemo, useState } from "react";
import { Clock, GitCompare, Loader2, Pin, PinOff, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import type { CharacterCardVersion, CharacterData } from "../../../../engine/contracts/types/character";
import { Modal } from "../../../../shared/components/ui/Modal";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import {
  useCharacterVersions,
  useDeleteCharacterVersion,
  useRestoreCharacterVersion,
  useSetCharacterVersionPinned,
} from "../hooks/use-characters";
import {
  formatVersionTimestamp,
  getVersionFieldValue,
  getVersionTitle,
  VERSION_COMPARE_FIELDS,
  type VersionCompareFieldKey,
} from "../lib/character-editor-model";

interface ComparisonRow {
  key: VersionCompareFieldKey | "comment" | "avatarPath";
  label: string;
  savedValue: string;
  currentValue: string;
  changed: boolean;
}

interface CharacterVersionHistoryPanelProps {
  characterId: string | null | undefined;
  currentData: CharacterData;
  currentComment: string;
  currentAvatarPath: string | null;
}

export function CharacterVersionHistoryPanel({
  characterId,
  currentData,
  currentComment,
  currentAvatarPath,
}: CharacterVersionHistoryPanelProps) {
  const normalizedId = characterId?.trim() || null;
  const { data: versions = [], isLoading } = useCharacterVersions(normalizedId);
  const setPinned = useSetCharacterVersionPinned();
  const restoreVersion = useRestoreCharacterVersion();
  const deleteVersion = useDeleteCharacterVersion();

  const [selectedVersion, setSelectedVersion] = useState<CharacterCardVersion | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(false);

  const comparisonRows = useMemo<ComparisonRow[]>(() => {
    if (!selectedVersion) return [];
    const fieldRows: ComparisonRow[] = VERSION_COMPARE_FIELDS.map((field) => {
      const savedValue = getVersionFieldValue(selectedVersion.data, field.key);
      const currentValue = getVersionFieldValue(currentData, field.key);
      return {
        key: field.key,
        label: field.label,
        savedValue,
        currentValue,
        changed: savedValue !== currentValue,
      };
    });
    const savedComment = selectedVersion.comment ?? "";
    const savedAvatar = selectedVersion.avatarPath ?? "";
    const currentAvatar = currentAvatarPath ?? "";
    return [
      ...fieldRows,
      {
        key: "comment",
        label: "Title / Comment",
        savedValue: savedComment,
        currentValue: currentComment,
        changed: savedComment !== currentComment,
      },
      {
        key: "avatarPath",
        label: "Avatar",
        savedValue: savedAvatar,
        currentValue: currentAvatar,
        changed: savedAvatar !== currentAvatar,
      },
    ];
  }, [currentAvatarPath, currentComment, currentData, selectedVersion]);

  if (!normalizedId) return null;

  const isMutatingModal = restoreVersion.isPending || deleteVersion.isPending;

  const handleTogglePin = async (version: CharacterCardVersion) => {
    if (setPinned.isPending) return;
    const nextPinned = !version.pinned;
    if (!nextPinned) {
      const confirmed = await showConfirmDialog({
        title: "Unpin Version",
        message:
          "Unpin this version? De-Koi keeps only the newest 50 unpinned versions, so this older version may be deleted immediately.",
        confirmLabel: "Unpin",
        tone: "destructive",
      });
      if (!confirmed) return;
    }

    try {
      await setPinned.mutateAsync({
        characterId: normalizedId,
        versionId: version.id,
        pinned: nextPinned,
      });
      setSelectedVersion((current) => (current?.id === version.id ? { ...current, pinned: nextPinned } : current));
      toast.success(nextPinned ? "Version pinned." : "Version unpinned.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't update version pin. Try again." }));
    }
  };

  const handleRestore = async (version: CharacterCardVersion) => {
    if (restoreVersion.isPending) return;
    const confirmed = await showConfirmDialog({
      title: "Restore Version",
      message: `Restore ${getVersionTitle(version)} from ${formatVersionTimestamp(version.createdAt)}? Your current saved character will be backed up in version history first.`,
      confirmLabel: "Restore",
    });
    if (!confirmed) return;

    try {
      await restoreVersion.mutateAsync({ id: normalizedId, versionId: version.id });
      setSelectedVersion(null);
      toast.success("Character version restored.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't restore that version. Try again." }));
    }
  };

  const handleDelete = async (version: CharacterCardVersion) => {
    if (deleteVersion.isPending) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Version",
      message: "Delete this saved version from history? This cannot be undone.",
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deleteVersion.mutateAsync({ id: normalizedId, versionId: version.id });
      setSelectedVersion((current) => (current?.id === version.id ? null : current));
      toast.success("Saved version deleted.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete that version. Try again." }));
    }
  };

  const visibleComparisonRows = showUnchanged ? comparisonRows : comparisonRows.filter((row) => row.changed);
  const changedCount = comparisonRows.filter((row) => row.changed).length;

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
            <Clock size="0.8125rem" aria-hidden="true" className="text-[var(--muted-foreground)]" />
            <span>Version History</span>
          </h3>
          <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
            De-Koi keeps the newest 50 unpinned versions plus all pinned versions.
          </p>
        </div>
        <span className="text-[0.6875rem] tabular-nums text-[var(--muted-foreground)]">{versions.length} saved</span>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-[var(--muted-foreground)]">
          <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
          <span>Loading version history…</span>
        </div>
      ) : versions.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">
          No saved versions yet. Versions are recorded when you save changes.
        </p>
      ) : (
        <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {versions.map((version) => {
            const isDeletingThis = deleteVersion.isPending && deleteVersion.variables?.versionId === version.id;
            return (
              <div
                key={version.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setShowUnchanged(false);
                    setSelectedVersion(version);
                  }}
                  className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-[var(--foreground)]">{getVersionTitle(version)}</span>
                    {version.pinned && (
                      <span className="rounded-full bg-[var(--primary)]/15 px-1.5 py-0.5 text-[0.625rem] font-semibold text-[var(--primary)]">
                        Pinned
                      </span>
                    )}
                    {version.source && (
                      <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
                        {version.source}
                      </span>
                    )}
                    {version.reason && (
                      <span className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{version.reason}</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                    {formatVersionTimestamp(version.createdAt)}
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Compare version"
                    title="Compare with current"
                    onClick={() => {
                      setShowUnchanged(false);
                      setSelectedVersion(version);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                  >
                    <GitCompare size="0.8125rem" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={version.pinned ? "Unpin version" : "Pin version"}
                    title={version.pinned ? "Unpin version" : "Pin version"}
                    disabled={setPinned.isPending}
                    onClick={() => void handleTogglePin(version)}
                    className={cn(
                      "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--accent)] disabled:opacity-45",
                      version.pinned
                        ? "text-[var(--primary)]"
                        : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                    )}
                  >
                    {version.pinned ? (
                      <PinOff size="0.8125rem" aria-hidden="true" />
                    ) : (
                      <Pin size="0.8125rem" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Restore version"
                    title="Restore version"
                    disabled={restoreVersion.isPending}
                    onClick={() => void handleRestore(version)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-45"
                  >
                    <RotateCcw size="0.8125rem" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete version"
                    title="Delete version"
                    disabled={deleteVersion.isPending}
                    onClick={() => void handleDelete(version)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-45"
                  >
                    {isDeletingThis ? (
                      <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 size="0.8125rem" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={selectedVersion !== null}
        onClose={() => {
          if (!isMutatingModal) setSelectedVersion(null);
        }}
        title={
          selectedVersion
            ? `Compare ${getVersionTitle(selectedVersion)} (${formatVersionTimestamp(selectedVersion.createdAt)})`
            : "Compare Version"
        }
        width="max-w-5xl"
      >
        {selectedVersion && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[var(--muted-foreground)]">
                <span>
                  {changedCount === 0
                    ? "Matches your current draft."
                    : `${changedCount} field${changedCount === 1 ? "" : "s"} differ from your current draft.`}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={showUnchanged}
                    onChange={(event) => setShowUnchanged(event.target.checked)}
                    className="rounded border-[var(--border)]"
                  />
                  <span>Show unchanged fields</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={setPinned.isPending}
                  onClick={() => void handleTogglePin(selectedVersion)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
                >
                  {selectedVersion.pinned ? (
                    <PinOff size="0.75rem" aria-hidden="true" />
                  ) : (
                    <Pin size="0.75rem" aria-hidden="true" />
                  )}
                  <span>{selectedVersion.pinned ? "Unpin" : "Pin"}</span>
                </button>
                <button
                  type="button"
                  disabled={isMutatingModal}
                  onClick={() => void handleRestore(selectedVersion)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  {restoreVersion.isPending ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Restore Version</span>
                </button>
                <button
                  type="button"
                  disabled={isMutatingModal}
                  onClick={() => void handleDelete(selectedVersion)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-1.5 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/20 disabled:opacity-45"
                >
                  {deleteVersion.isPending ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Delete</span>
                </button>
              </div>
            </div>

            {visibleComparisonRows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">
                No differences found between this saved version and your current draft.
              </p>
            ) : (
              <div className="space-y-3">
                {visibleComparisonRows.map((row) => (
                  <div
                    key={row.key}
                    className={cn(
                      "rounded-xl border p-3",
                      row.changed
                        ? "border-[var(--primary)]/35 bg-[var(--secondary)]/40"
                        : "border-[var(--border)] bg-[var(--secondary)]/20",
                    )}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--foreground)]">{row.label}</span>
                      {row.changed && (
                        <span className="rounded-full bg-[var(--primary)]/15 px-2 py-0.5 text-[0.625rem] font-semibold text-[var(--primary)]">
                          Changed
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="space-y-1">
                        <div className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Saved Version</div>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--background)]/70 p-2.5 font-sans text-xs text-[var(--foreground)]">
                          {row.savedValue || "(empty)"}
                        </pre>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Current Draft</div>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--background)]/70 p-2.5 font-sans text-xs text-[var(--foreground)]">
                          {row.currentValue || "(empty)"}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </section>
  );
}
