import { useEffect, useId, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";

import { createLorebookSchema } from "../../../../../engine/contracts/schemas/lorebook.schema";
import type { Lorebook, LorebookCategory, LorebookScope } from "../../../../../engine/contracts/types/lorebook";
import { storageApi } from "../../../../../shared/api/storage-api";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { useMutation } from "../../../../../shared/hooks/use-mutation";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { LOREBOOK_CATEGORY_OPTIONS } from "../../lib/lorebook-category-options";
import { lorebookKeys } from "../../query-keys";

export type CreateLorebookModalDefaults = {
  defaultCategory?: LorebookCategory;
  characterId?: string | null;
  personaId?: string | null;
  defaultScope?: LorebookScope | null;
};

interface CreateLorebookModalProps extends CreateLorebookModalDefaults {
  open: boolean;
  onClose: () => void;
}

interface CreateLorebookFormState {
  name: string;
  description: string;
  category: LorebookCategory;
}

export function CreateLorebookModal({
  open,
  onClose,
  defaultCategory = "world",
  characterId = null,
  personaId = null,
  defaultScope = null,
}: CreateLorebookModalProps) {
  const queryClient = useQueryClient();
  const nameId = useId();
  const descriptionId = useId();
  const categoryId = useId();

  const [form, setForm] = useState<CreateLorebookFormState>({
    name: "",
    description: "",
    category: defaultCategory,
  });

  useEffect(() => {
    if (!open) return;
    setForm((prev) => ({ ...prev, category: defaultCategory }));
  }, [open, defaultCategory]);

  const createMutation = useMutation({
    mutationFn: (data: CreateLorebookFormState) =>
      storageApi.create<Lorebook>(
        "lorebooks",
        createLorebookSchema.parse({
          name: data.name.trim(),
          description: data.description.trim(),
          category: data.category,
          ...(characterId ? { characterIds: [characterId] } : {}),
          ...(personaId ? { personaIds: [personaId] } : {}),
          ...(defaultScope ? { scope: defaultScope } : {}),
        }),
      ),
    meta: { handlesOwnErrors: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: lorebookKeys.all });
      setForm({ name: "", description: "", category: defaultCategory });
      onClose();
    },
  });

  const handleClose = () => {
    createMutation.reset();
    onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.name.trim() || createMutation.isPending) return;
    createMutation.mutate(form);
  };

  const errorMessage = createMutation.error
    ? toUserMessage(createMutation.error, { fallback: "Couldn't create lorebook. Try again." })
    : null;

  return (
    <Modal open={open} onClose={handleClose} title="Create Lorebook">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-xs font-medium text-[var(--foreground)]">
            Name <span className="text-red-400">*</span>
          </label>
          <input
            id={nameId}
            type="text"
            autoFocus
            required
            value={form.name}
            onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="e.g. Shattered Coast Atlas"
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={descriptionId} className="text-xs font-medium text-[var(--foreground)]">
            Description
          </label>
          <textarea
            id={descriptionId}
            rows={3}
            value={form.description}
            onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
            placeholder="What world, faction, or character details does this lorebook hold?"
            className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={categoryId} className="text-xs font-medium text-[var(--foreground)]">
            Category
          </label>
          <select
            id={categoryId}
            value={form.category}
            onChange={(event) => setForm((prev) => ({ ...prev, category: event.target.value as LorebookCategory }))}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          >
            {LOREBOOK_CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!form.name.trim() || createMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {createMutation.isPending && <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />}
            <span>Create Lorebook</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
