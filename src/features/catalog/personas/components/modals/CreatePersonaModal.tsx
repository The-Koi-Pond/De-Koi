import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useCreatePersona } from "../../hooks/use-personas";

interface CreatePersonaModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreatePersonaModal({ open, onClose }: CreatePersonaModalProps) {
  const createPersona = useCreatePersona();
  const openPersonaDetail = useUIStore((state) => state.openPersonaDetail);
  const [name, setName] = useState("");

  const handleClose = () => {
    setName("");
    onClose();
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || createPersona.isPending) return;

    try {
      const created = (await createPersona.mutateAsync({
        name: trimmedName,
        description: "",
      })) as { id?: unknown } | null | undefined;
      const personaId = typeof created?.id === "string" && created.id.trim() ? created.id : null;

      handleClose();
      if (personaId) {
        openPersonaDetail(personaId);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't create persona. Try again." }));
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Create Persona" width="max-w-sm">
      <div className="flex flex-col gap-4">
        <div>
          <label
            htmlFor="create-persona-name"
            className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]"
          >
            Name *
          </label>
          <input
            id="create-persona-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Persona name..."
            autoFocus
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void handleCreate();
              }
            }}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={!name.trim() || createPersona.isPending}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-all hover:opacity-90 disabled:opacity-50"
          >
            {createPersona.isPending ? (
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles size="0.75rem" aria-hidden="true" />
            )}
            Create
          </button>
        </div>
      </div>
    </Modal>
  );
}
