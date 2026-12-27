import { useRef, type ChangeEvent } from "react";
import { ArrowLeft, Camera, Download, Loader2, Save, Trash2, User, Wand2 } from "lucide-react";
import { AvatarImage } from "../../../../../../shared/components/ui/AvatarImage";
import { HelpTooltip } from "../../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../../shared/lib/utils";
import type { PersonaFormData } from "../../../lib/persona-editor-model";

interface PersonaEditorHeaderProps {
  formData: PersonaFormData;
  avatarPreview: string | null;
  dirty: boolean;
  saving: boolean;
  confirmClose: boolean;
  imageGenerationAvailable: boolean;
  onClose: () => void;
  onKeepEditing: () => void;
  onDiscardAndClose: () => void;
  onSaveAndClose: () => void;
  onSave: () => void;
  onOpenExport: () => void;
  onDelete: () => void;
  onOpenAvatarGeneration: () => void;
  onAvatarFileSelected: (file: File) => void;
  onUpdateField: <K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => void;
}

export function PersonaEditorHeader({
  formData,
  avatarPreview,
  dirty,
  saving,
  confirmClose,
  imageGenerationAvailable,
  onClose,
  onKeepEditing,
  onDiscardAndClose,
  onSaveAndClose,
  onSave,
  onOpenExport,
  onDelete,
  onOpenAvatarGeneration,
  onAvatarFileSelected,
  onUpdateField,
}: PersonaEditorHeaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onAvatarFileSelected(file);
    }
    event.target.value = "";
  };

  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--card)]/70 backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title="Back"
            aria-label="Back"
          >
            <ArrowLeft size="1.125rem" />
          </button>

          <div className="relative shrink-0">
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="group relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-[var(--secondary)] ring-2 ring-emerald-400/25 transition-all hover:ring-emerald-400/50"
              title="Upload persona avatar"
              aria-label="Upload persona avatar"
            >
              {avatarPreview ? (
                <AvatarImage
                  src={avatarPreview}
                  alt={formData.name || "Persona avatar"}
                  crop={formData.avatarCrop}
                  className="h-full w-full"
                />
              ) : (
                <User size="1.25rem" className="text-[var(--muted-foreground)]" />
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                <Camera size="1rem" className="text-white" />
              </span>
            </button>

            {imageGenerationAvailable && (
              <button
                type="button"
                onClick={onOpenAvatarGeneration}
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-emerald-400 shadow-sm transition-colors hover:bg-emerald-500/20"
                title="Generate avatar with AI"
                aria-label="Generate persona avatar"
              >
                <Wand2 size="0.75rem" />
              </button>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <input
              type="text"
              value={formData.name}
              onChange={(event) => onUpdateField("name", event.target.value)}
              placeholder="Persona name"
              aria-label="Persona name"
              className="w-full truncate rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-base font-bold text-[var(--foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 hover:border-[var(--border)] focus:border-emerald-400/40 focus:bg-[var(--secondary)]/60"
            />
            <div className="flex flex-wrap items-center gap-2 px-1.5">
              <span className="inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
                Your persona
                <HelpTooltip text="Personas represent who you play as in chats. Your description, personality, and appearance are sent to the AI so characters know who you are." />
              </span>
              <input
                type="text"
                value={formData.comment}
                onChange={(event) => onUpdateField("comment", event.target.value)}
                placeholder="Comment (e.g. 'Modern AU version')"
                aria-label="Persona comment"
                className="min-w-[10rem] flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--muted-foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 hover:border-[var(--border)] focus:border-emerald-400/40 focus:bg-[var(--secondary)]/60 focus:text-[var(--foreground)]"
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenExport}
            className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            title="Export persona"
          >
            <Download size="0.875rem" />
            <span className="max-sm:hidden">Export</span>
          </button>

          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:border-red-500/30 hover:bg-red-500/15 hover:text-red-400"
            title="Delete persona"
            aria-label="Delete persona"
          >
            <Trash2 size="0.875rem" />
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={!dirty || saving}
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-all",
              dirty && !saving
                ? "bg-emerald-500 text-white shadow-sm hover:bg-emerald-400 active:scale-[0.98]"
                : "cursor-not-allowed bg-[var(--secondary)] text-[var(--muted-foreground)]/60",
            )}
          >
            {saving ? <Loader2 size="0.875rem" className="animate-spin" /> : <Save size="0.875rem" />}
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {confirmClose && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 md:px-6"
        >
          <span className="font-medium">You have unsaved changes. Close without saving?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onKeepEditing}
              className="rounded-lg border border-amber-400/30 px-2.5 py-1 font-medium text-amber-100 transition-colors hover:bg-amber-500/20"
            >
              Keep editing
            </button>
            <button
              type="button"
              onClick={onDiscardAndClose}
              className="rounded-lg bg-red-500/20 px-2.5 py-1 font-medium text-red-200 transition-colors hover:bg-red-500/30"
            >
              Discard &amp; close
            </button>
            <button
              type="button"
              onClick={onSaveAndClose}
              disabled={saving}
              className="rounded-lg bg-emerald-500 px-2.5 py-1 font-semibold text-white transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save &amp; close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
