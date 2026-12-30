import { useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Sliders } from "lucide-react";
import { toast } from "sonner";
import { createPromptPresetSchema } from "../../../../engine/contracts/schemas/prompt.schema";
import type { PromptPreset } from "../../../../engine/contracts/types/prompt";
import { storageApi } from "../../../../shared/api/storage-api";
import { Modal } from "../../../../shared/components/ui/Modal";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUIStore } from "../../../../shared/stores/ui.store";

interface CreatePresetModalProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_PRESET_PARAMETERS = {
  temperature: 0.9,
  maxTokens: 8192,
  topP: 0.95,
  frequencyPenalty: 0,
  presencePenalty: 0,
  assistantPrefill: "",
  customParameters: {},
};

export function CreatePresetModal({ open, onClose }: CreatePresetModalProps) {
  const qc = useQueryClient();
  const openPresetDetail = useUIStore((state) => state.openPresetDetail);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const createPreset = useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: (data: { name: string; description: string; parameters: typeof DEFAULT_PRESET_PARAMETERS }) =>
      storageApi.create<PromptPreset>("prompts", createPromptPresetSchema.parse(data)),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["presets"] });
      setName("");
      setDescription("");
      onClose();
      if (created?.id) {
        openPresetDetail(created.id);
      }
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Couldn't create preset. Try again." }));
    },
  });

  const handleSubmit = () => {
    const trimmedName = name.trim();
    if (!trimmedName || createPreset.isPending) return;
    createPreset.mutate({
      name: trimmedName,
      description: description.trim(),
      parameters: DEFAULT_PRESET_PARAMETERS,
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleSubmit();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create Preset" width="max-w-sm">
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">Name *</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
            placeholder="My Writing Preset"
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">Description</span>
          <input
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Optional short description"
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]"
          />
        </label>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!name.trim() || createPreset.isPending}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {createPreset.isPending ? (
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Sliders size="0.75rem" aria-hidden="true" />
            )}
            Create
          </button>
        </div>
      </div>
    </Modal>
  );
}
