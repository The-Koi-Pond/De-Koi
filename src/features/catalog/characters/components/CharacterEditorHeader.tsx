import { useMemo, useRef, type ChangeEvent, type KeyboardEvent } from "react";
import {
  ArrowLeft,
  Camera,
  Copy,
  Download,
  Hash,
  Loader2,
  MessageCircle,
  Save,
  Star,
  Trash2,
  User,
  UserPlus,
  Wand2,
  X,
} from "lucide-react";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import { AvatarImage } from "../../../../shared/components/ui/AvatarImage";
import { cn } from "../../../../shared/lib/utils";
import { estimateCharacterCardTokens, formatEstimatedTokens } from "../lib/character-token-count";

interface CharacterEditorHeaderProps {
  characterId: string | null;
  formData: CharacterData;
  characterComment: string;
  avatarPreview: string | null;
  avatarUploading: boolean;
  dirty: boolean;
  imageGenerationAvailable: boolean;
  isImportingPersona: boolean;
  isStartingChat: boolean;
  refreshingDerivedArtifact?: boolean;
  saving: boolean;
  onAvatarUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onBack: () => void;
  onCommentChange: (value: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onGenerateAvatar: () => void;
  onImportAsPersona: () => void;
  onNameChange: (value: string) => void;
  onRemoveAvatar: () => void;
  onSave: () => void;
  onStartChat: () => void;
  onToggleFavorite: () => void;
}

export function CharacterEditorHeader({
  characterId,
  formData,
  characterComment,
  avatarPreview,
  avatarUploading,
  dirty,
  imageGenerationAvailable,
  isImportingPersona,
  isStartingChat,
  refreshingDerivedArtifact = false,
  saving,
  onAvatarUpload,
  onBack,
  onCommentChange,
  onDelete,
  onDuplicate,
  onExport,
  onGenerateAvatar,
  onImportAsPersona,
  onNameChange,
  onRemoveAvatar,
  onSave,
  onStartChat,
  onToggleFavorite,
}: CharacterEditorHeaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isFavorite = formData.extensions.fav === true;
  const creatorLabel = formData.creator.trim() ? `by ${formData.creator.trim()}` : "No creator";
  const versionLabel = formData.character_version.trim()
    ? `v${formData.character_version.trim().replace(/^v/i, "")}`
    : "v1.0";
  const estimatedTokens = useMemo(() => estimateCharacterCardTokens(formData), [formData]);

  const handleAvatarBoxKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!avatarUploading) fileInputRef.current?.click();
    }
  };

  const saveLabel = avatarUploading ? "Updating…" : saving ? "Saving…" : "Save";

  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--card)]/70 backdrop-blur-md">
      <div className="flex flex-col gap-2.5 px-4 py-3 md:flex-row md:items-center md:justify-between md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title="Back"
            aria-label="Back"
          >
            <ArrowLeft size="1.125rem" aria-hidden="true" />
          </button>

          <div className="relative shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={onAvatarUpload}
              disabled={avatarUploading}
            />
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload avatar"
              aria-disabled={avatarUploading}
              title="Upload avatar"
              onClick={() => {
                if (!avatarUploading) fileInputRef.current?.click();
              }}
              onKeyDown={handleAvatarBoxKeyDown}
              className={cn(
                "group relative flex h-12 w-12 cursor-pointer items-center justify-center overflow-hidden rounded-2xl bg-[var(--secondary)] ring-2 ring-[var(--primary)]/25 transition-all hover:ring-[var(--primary)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]",
                avatarUploading && "cursor-wait opacity-70",
              )}
            >
              {avatarPreview ? (
                <AvatarImage
                  src={avatarPreview}
                  alt={formData.name || "Character avatar"}
                  crop={formData.extensions.avatarCrop}
                  className="h-full w-full"
                />
              ) : (
                <User size="1.25rem" className="text-[var(--muted-foreground)]" aria-hidden="true" />
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                {avatarUploading ? (
                  <Loader2 size="1rem" className="animate-spin text-white" aria-hidden="true" />
                ) : (
                  <Camera size="1rem" className="text-white" aria-hidden="true" />
                )}
              </span>
            </div>

            {imageGenerationAvailable && (
              <button
                type="button"
                onClick={onGenerateAvatar}
                disabled={avatarUploading}
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--primary)] shadow-sm transition-colors hover:bg-[var(--primary)]/15 disabled:cursor-not-allowed disabled:opacity-50"
                title="Generate avatar"
                aria-label="Generate avatar"
              >
                <Wand2 size="0.75rem" aria-hidden="true" />
              </button>
            )}

            {avatarPreview && (
              <button
                type="button"
                onClick={onRemoveAvatar}
                disabled={avatarUploading}
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] shadow-sm transition-colors hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                title="Remove avatar"
                aria-label="Remove avatar"
              >
                <X size="0.6875rem" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <input
              type="text"
              value={formData.name}
              onChange={(event) => onNameChange(event.target.value)}
              placeholder="Character name"
              aria-label="Character name"
              className="w-full truncate rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-base font-bold text-[var(--foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 hover:border-[var(--border)] focus:border-[var(--primary)]/40 focus:bg-[var(--secondary)]/60"
            />
            <input
              type="text"
              value={characterComment}
              onChange={(event) => onCommentChange(event.target.value)}
              placeholder="Title or short note (e.g. 'Modern AU')"
              aria-label="Character title or comment"
              className="w-full truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--muted-foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 hover:border-[var(--border)] focus:border-[var(--primary)]/40 focus:bg-[var(--secondary)]/60 focus:text-[var(--foreground)]"
            />
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              <span className="truncate">{creatorLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{versionLabel}</span>
              <span aria-hidden="true">·</span>
              <span
                className="inline-flex items-center gap-0.5"
                title="Estimated from character card text fields; actual tokenizer counts vary by model."
              >
                <Hash size="0.6875rem" aria-hidden="true" />
                {formatEstimatedTokens(estimatedTokens)}
              </span>
              {refreshingDerivedArtifact && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 text-[0.6875rem] text-purple-300"
                  >
                    Refreshing behavior profile
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={onStartChat}
            disabled={!characterId || isStartingChat || avatarUploading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)]/15 px-3 py-2 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:cursor-not-allowed disabled:opacity-50"
            title="Start Chat"
          >
            {isStartingChat ? (
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <MessageCircle size="0.875rem" aria-hidden="true" />
            )}
            <span>Start Chat</span>
          </button>

          <button
            type="button"
            onClick={onToggleFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
            title={isFavorite ? "Remove from favorites" : "Add to favorites"}
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors",
              isFavorite
                ? "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                : "border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            )}
          >
            <Star size="0.875rem" className={isFavorite ? "fill-current" : undefined} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onExport}
            disabled={!characterId}
            title="Export character"
            aria-label="Export character"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download size="0.875rem" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onImportAsPersona}
            disabled={!characterId || isImportingPersona || avatarUploading}
            title="Import character as persona"
            aria-label="Import character as persona"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isImportingPersona ? (
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <UserPlus size="0.875rem" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onDuplicate}
            disabled={!characterId}
            title="Duplicate character"
            aria-label="Duplicate character"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Copy size="0.875rem" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onDelete}
            disabled={!characterId}
            title="Delete character"
            aria-label="Delete character"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] transition-colors hover:border-red-500/30 hover:bg-red-500/15 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 size="0.875rem" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={!dirty || saving || avatarUploading}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-all",
              dirty && !saving && !avatarUploading
                ? "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm hover:opacity-90 active:scale-[0.98]"
                : "cursor-not-allowed bg-[var(--secondary)] text-[var(--muted-foreground)]/60",
            )}
          >
            {saving || avatarUploading ? (
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Save size="0.875rem" aria-hidden="true" />
            )}
            <span>{saveLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
