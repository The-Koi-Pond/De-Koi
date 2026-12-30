import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import {
  buildSaveMomentLoreDraft,
  type SaveMomentLoreDraftSource,
} from "../../../../../shared/lib/save-moment-lore-draft";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useCreateLorebookEntry, useLorebooks } from "../../hooks/use-lorebooks";

export interface SaveMomentLoreDraftModalProps {
  open: boolean;
  onClose: () => void;
  source?: SaveMomentLoreDraftSource | null;
}

function parseCommaSeparatedKeys(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function SaveMomentLoreDraftModal({ open, onClose, source }: SaveMomentLoreDraftModalProps) {
  const lorebooksQuery = useLorebooks();
  const createEntry = useCreateLorebookEntry();
  const openLorebookEntryDetail = useUIStore((state) => state.openLorebookEntryDetail);

  const lorebookSelectId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const keysId = useId();
  const contentId = useId();

  const lorebooks = useMemo(() => lorebooksQuery.data ?? [], [lorebooksQuery.data]);
  const draft = useMemo(() => (source ? buildSaveMomentLoreDraft(source) : null), [source]);

  const [targetLorebookId, setTargetLorebookId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keysInput, setKeysInput] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(draft?.name ?? "");
    setDescription(draft?.description ?? "");
    setKeysInput(draft?.keys.join(", ") ?? "");
    setContent(draft?.content ?? "");
    setError(null);
  }, [open, draft]);

  const effectiveTargetLorebookId = lorebooks.some((lb) => lb.id === targetLorebookId)
    ? targetLorebookId
    : (lorebooks[0]?.id ?? "");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createEntry.isPending) return;
    if (!effectiveTargetLorebookId) {
      setError("Create a lorebook before saving a lore draft.");
      return;
    }
    if (!name.trim()) {
      setError("Enter a name for this lore draft.");
      return;
    }

    setError(null);
    try {
      const created = await createEntry.mutateAsync({
        lorebookId: effectiveTargetLorebookId,
        name: name.trim(),
        description: description.trim(),
        content: content.trim(),
        keys: parseCommaSeparatedKeys(keysInput),
        enabled: false,
        sourceChatId: draft?.sourceChatId ?? null,
        sourceMessageId: draft?.sourceMessageId ?? null,
      });

      toast.success("Lore draft created");
      onClose();
      if (created?.id) {
        openLorebookEntryDetail(effectiveTargetLorebookId, created.id);
      }
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't create lore draft. Try again." }));
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Save Moment as Lore Draft" width="max-w-lg">
      <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3.5">
        <p className="text-xs text-[var(--muted-foreground)]">
          Creates a disabled draft entry so you can refine its keywords and details before enabling it.
        </p>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={lorebookSelectId} className="text-xs font-medium text-[var(--foreground)]">
            Lorebook
          </label>
          {lorebooks.length === 0 && !lorebooksQuery.isLoading ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              No lorebooks available yet. Create a lorebook first to save this draft.
            </p>
          ) : (
            <select
              id={lorebookSelectId}
              value={effectiveTargetLorebookId}
              onChange={(event) => setTargetLorebookId(event.target.value)}
              disabled={lorebooks.length === 0}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            >
              {lorebooks.map((lorebook) => (
                <option key={lorebook.id} value={lorebook.id}>
                  {lorebook.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-xs font-medium text-[var(--foreground)]">
            Entry Name
          </label>
          <input
            id={nameId}
            type="text"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Entry title"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={descriptionId} className="text-xs font-medium text-[var(--foreground)]">
            Description
          </label>
          <input
            id={descriptionId}
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Short note about where this came from"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={keysId} className="text-xs font-medium text-[var(--foreground)]">
            Keywords (comma-separated)
          </label>
          <input
            id={keysId}
            type="text"
            value={keysInput}
            onChange={(event) => setKeysInput(event.target.value)}
            placeholder="e.g. lantern, harbor, old pact"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={contentId} className="text-xs font-medium text-[var(--foreground)]">
            Content
          </label>
          <textarea
            id={contentId}
            rows={5}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Lore content…"
            className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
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

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!effectiveTargetLorebookId || !name.trim() || createEntry.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {createEntry.isPending && <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />}
            <span>Save Draft</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
