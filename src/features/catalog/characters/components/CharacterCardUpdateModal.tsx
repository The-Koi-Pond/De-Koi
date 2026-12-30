import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import type { EditableCharacterCardField } from "../../../../engine/contracts/types/agent";
import { Modal } from "../../../../shared/components/ui/Modal";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useCharacter, useUpdateCharacter } from "../hooks/use-characters";
import { approveCardEvolutionReview, rejectCardEvolutionReview } from "../lib/card-evolution-reviews";

interface CharacterCardUpdateModalProps {
  open: boolean;
  onClose: () => void;
}

const EXTENSION_FIELDS = new Set<EditableCharacterCardField>(["backstory", "appearance"]);

const FIELD_LABELS: Record<EditableCharacterCardField, string> = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  first_mes: "First Message",
  mes_example: "Example Messages",
  creator_notes: "Creator Notes",
  system_prompt: "System Prompt",
  post_history_instructions: "Post-History Instructions",
  backstory: "Backstory",
  appearance: "Appearance",
};

function parseCharacterData(character: unknown): Record<string, unknown> | null {
  if (!character || typeof character !== "object") return null;
  const raw = (character as { data?: unknown }).data;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

function readCardField(data: Record<string, unknown>, field: EditableCharacterCardField): unknown {
  if (EXTENSION_FIELDS.has(field)) {
    const ext = data.extensions;
    if (ext && typeof ext === "object" && !Array.isArray(ext)) {
      return (ext as Record<string, unknown>)[field];
    }
    return undefined;
  }
  return data[field];
}

function writeCardField(
  data: Record<string, unknown>,
  field: EditableCharacterCardField,
  value: string,
): Record<string, unknown> {
  if (EXTENSION_FIELDS.has(field)) {
    const existingExt =
      data.extensions && typeof data.extensions === "object" && !Array.isArray(data.extensions)
        ? (data.extensions as Record<string, unknown>)
        : {};
    return {
      ...data,
      extensions: {
        ...existingExt,
        [field]: value,
      },
    };
  }
  return {
    ...data,
    [field]: value,
  };
}

function bumpCharacterVersion(rawVersion: unknown): string {
  const raw = typeof rawVersion === "string" ? rawVersion.trim() : "";
  if (!raw) return "1.1";
  const match = /^(.*?)(\d+)$/.exec(raw);
  if (!match) return `${raw}.1`;
  const prefix = match[1] ?? "";
  const digits = match[2] ?? "0";
  const nextNumber = String(Number.parseInt(digits, 10) + 1).padStart(digits.length, "0");
  return `${prefix}${nextNumber}`;
}

export function CharacterCardUpdateModal({ open, onClose }: CharacterCardUpdateModalProps) {
  const pending = useAgentStore((state) => state.pendingCardUpdates);
  const dismissPendingCardUpdate = useAgentStore((state) => state.dismissPendingCardUpdate);

  const entry = pending[0] ?? null;
  const entryId = entry?.id ?? null;

  const { data: character } = useCharacter(entry?.characterId ?? null);
  const updateCharacter = useUpdateCharacter();

  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [entryId]);

  const parsedData = useMemo(() => parseCharacterData(character), [character]);

  const applicableItems = useMemo(() => {
    if (!entry || !parsedData) return [];
    return entry.updates
      .map((update, index) => ({ update, index }))
      .filter(({ update }) => {
        if (update.oldText.length === 0) return false;
        const current = readCardField(parsedData, update.field);
        return typeof current === "string" && current.includes(update.oldText);
      });
  }, [entry, parsedData]);

  const applicableIndexSet = useMemo(() => new Set(applicableItems.map((item) => item.index)), [applicableItems]);

  if (!entry) return null;

  const advance = () => {
    const shouldClose = pending.length <= 1;
    dismissPendingCardUpdate(entry.id);
    setError(null);
    if (shouldClose) {
      onClose();
    }
  };

  const applyToCard = async (): Promise<number[]> => {
    if (!parsedData) {
      throw new Error("Character card data is not available.");
    }

    let nextData: Record<string, unknown> = { ...parsedData };
    for (const { update } of applicableItems) {
      const current = readCardField(nextData, update.field);
      if (typeof current !== "string" || !current.includes(update.oldText)) {
        throw new Error(
          `Two of these edits change the same ${update.field} text, so they can't all be applied. Reject them.`,
        );
      }
      nextData = writeCardField(nextData, update.field, current.replace(update.oldText, update.newText));
    }

    nextData = {
      ...nextData,
      character_version: bumpCharacterVersion(nextData.character_version),
    };

    await updateCharacter.mutateAsync({
      id: entry.characterId,
      data: nextData,
      versionSource: "agent",
      versionReason: `${entry.agentName} card update`,
    });

    return applicableItems.map((item) => item.index);
  };

  const handleApprove = async () => {
    if (!character || !parsedData || applicableItems.length === 0 || deciding) return;
    setDeciding(true);
    setError(null);

    try {
      const outcome = await approveCardEvolutionReview(entry, applyToCard);
      if (outcome === "already-reviewed") {
        toast(`${entry.characterName}'s card update was already reviewed.`);
      }
      advance();
    } catch (err) {
      setError(err instanceof Error && err.message.trim() ? err.message : "Failed to apply the card update.");
    } finally {
      setDeciding(false);
    }
  };

  const closeAndAdvance = async () => {
    if (deciding) return;
    setDeciding(true);
    setError(null);

    try {
      const outcome = await rejectCardEvolutionReview(entry);
      if (outcome === "already-reviewed") {
        toast(`${entry.characterName}'s card update was already reviewed.`);
      }
      advance();
    } catch (err) {
      setError(err instanceof Error && err.message.trim() ? err.message : "Failed to save the rejection.");
    } finally {
      setDeciding(false);
    }
  };

  return (
    <Modal open={open} onClose={() => void closeAndAdvance()} title="Review Character Card Updates" width="max-w-2xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles size="0.9375rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
              <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">{entry.characterName}</h3>
            </div>
            {pending.length > 1 && (
              <span className="shrink-0 rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                ({pending.length - 1} more queued)
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            Proposed by <span className="font-medium text-[var(--foreground)]">{entry.agentName}</span>
          </p>
        </div>

        {parsedData && applicableItems.length === 0 && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              None of these proposed edits match the current character card text anymore. Reject them to clear this
              review.
            </span>
          </div>
        )}

        <div className="flex max-h-96 flex-col gap-3 overflow-y-auto pr-0.5">
          {entry.updates.map((update, index) => {
            const isStale = parsedData !== null && !applicableIndexSet.has(index);
            return (
              <div
                key={`${entry.id}-${update.field}-${index}`}
                className={`flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 ${
                  isStale ? "opacity-65" : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--foreground)]">
                    {FIELD_LABELS[update.field] ?? update.field}
                  </span>
                  {isStale && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-wide text-amber-400">
                      stale
                    </span>
                  )}
                </div>

                {update.reason && (
                  <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">{update.reason}</p>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex flex-col gap-1 rounded-lg border border-red-500/25 bg-red-500/5 p-2.5">
                    <span className="text-[0.625rem] font-semibold uppercase tracking-wide text-red-400">Before</span>
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--muted-foreground)]">
                      {update.oldText}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                    <span className="text-[0.625rem] font-semibold uppercase tracking-wide text-emerald-400">
                      After
                    </span>
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--foreground)]">
                      {update.newText}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            disabled={deciding}
            onClick={() => void closeAndAdvance()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size="0.8125rem" aria-hidden="true" />
            <span>Reject</span>
          </button>

          <button
            type="button"
            disabled={deciding || applicableItems.length === 0}
            onClick={() => void handleApprove()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {deciding ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Check size="0.8125rem" aria-hidden="true" />
            )}
            <span>{applicableItems.length > 0 ? `Approve (${applicableItems.length})` : "Approve"}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
