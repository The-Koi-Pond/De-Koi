import { useRef, useState, type ChangeEvent } from "react";
import { ImagePlus, Loader2, Sparkles, User, X } from "lucide-react";
import { toast } from "sonner";
import { AvatarImage } from "../../../../shared/components/ui/AvatarImage";
import { Modal } from "../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useCreateCharacter, useUploadAvatar } from "../hooks/use-characters";
import { blankCharacterCreateInput } from "../lib/blank-character-card";

interface CreateCharacterModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreateCharacterModal({ open, onClose }: CreateCharacterModalProps) {
  const createCharacter = useCreateCharacter();
  const uploadAvatar = useUploadAvatar();
  const openCharacterDetail = useUIStore((s) => s.openCharacterDetail);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null);

  const isBusy = createCharacter.isPending || uploadAvatar.isPending;

  const reset = () => {
    setName("");
    setAvatarDataUrl(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleAvatarChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAvatarDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || isBusy) return;

    try {
      const created = (await createCharacter.mutateAsync(blankCharacterCreateInput(trimmedName))) as
        { id?: unknown } | null | undefined;
      const charId = typeof created?.id === "string" && created.id.trim() ? created.id : null;

      if (charId && avatarDataUrl) {
        try {
          await uploadAvatar.mutateAsync({ id: charId, avatar: avatarDataUrl });
        } catch {
          toast.warning("Character created, but the avatar couldn't be uploaded.");
        }
      }

      handleClose();
      if (charId) {
        openCharacterDetail(charId);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't create character. Try again." }));
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Create Character" width="max-w-sm">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3.5">
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isBusy}
              aria-label={avatarDataUrl ? "Change character avatar" : "Choose character avatar"}
              className="group relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)] disabled:opacity-50"
            >
              {avatarDataUrl ? (
                <AvatarImage src={avatarDataUrl} alt={name.trim() || "Character avatar preview"} />
              ) : (
                <User size="1.5rem" aria-hidden="true" />
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100">
                <ImagePlus size="1rem" aria-hidden="true" />
              </span>
            </button>
            {avatarDataUrl && (
              <button
                type="button"
                onClick={() => setAvatarDataUrl(null)}
                disabled={isBusy}
                aria-label="Remove selected avatar"
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] shadow-sm transition-colors hover:text-[var(--foreground)]"
              >
                <X size="0.75rem" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[var(--foreground)]">Avatar (optional)</p>
            <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              Pick an image now or add one later in the editor.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isBusy}
              className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[var(--secondary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
            >
              <ImagePlus size="0.75rem" aria-hidden="true" />
              <span>{avatarDataUrl ? "Change image" : "Choose image"}</span>
            </button>
          </div>

          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
        </div>

        <div>
          <label
            htmlFor="create-character-name"
            className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]"
          >
            Name *
          </label>
          <input
            id="create-character-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Character name..."
            autoFocus
            disabled={isBusy}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void handleCreate();
              }
            }}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={!name.trim() || isBusy}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isBusy ? (
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles size="0.75rem" aria-hidden="true" />
            )}
            <span>Create</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
