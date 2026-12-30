import { useEffect, useState } from "react";
import { EyeOff, Image as ImageIcon, Loader2, Smile, Sparkles, UserCircle2 } from "lucide-react";

import type { ConversationAvatarMode, ConversationAvatarOverride } from "../../../../engine/contracts/types/character";
import { AvatarImage } from "../../../../shared/components/ui/AvatarImage";
import { cn } from "../../../../shared/lib/utils";
import { useSprites } from "../../sprites/index";
import { useCharacterGalleryImages } from "../hooks/use-characters";

const VALID_MODES = new Set<ConversationAvatarMode>(["default", "hide", "emoji", "sprite", "gallery"]);

export function parseConversationAvatarOverride(value: unknown): ConversationAvatarOverride | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const mode = typeof record.mode === "string" ? (record.mode as ConversationAvatarMode) : null;
  if (!mode || !VALID_MODES.has(mode) || mode === "default") return null;
  if (mode === "hide") return { mode: "hide" };
  const rawValue = typeof record.value === "string" ? record.value.trim() : "";
  if (!rawValue) return null;
  return { mode, value: rawValue };
}

interface ConversationAvatarControlProps {
  characterId: string | null | undefined;
  value: unknown;
  onChange: (value: ConversationAvatarOverride | null) => void;
}

const MODE_OPTIONS: Array<{
  mode: ConversationAvatarMode;
  label: string;
  icon: typeof UserCircle2;
}> = [
  { mode: "default", label: "Default", icon: UserCircle2 },
  { mode: "hide", label: "Hide", icon: EyeOff },
  { mode: "emoji", label: "Emoji", icon: Smile },
  { mode: "sprite", label: "Sprite", icon: Sparkles },
  { mode: "gallery", label: "Gallery", icon: ImageIcon },
];

export function ConversationAvatarControl({ characterId, value, onChange }: ConversationAvatarControlProps) {
  const parsed = parseConversationAvatarOverride(value);
  const [draftMode, setDraftMode] = useState<ConversationAvatarMode | null>(null);
  const [emojiDraft, setEmojiDraft] = useState(() => (parsed?.mode === "emoji" ? (parsed.value ?? "") : ""));

  useEffect(() => {
    setDraftMode(null);
    setEmojiDraft(parsed?.mode === "emoji" ? (parsed.value ?? "") : "");
  }, [characterId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (parsed?.mode === "emoji") {
      setEmojiDraft(parsed.value ?? "");
    }
  }, [parsed?.mode, parsed?.value]);

  const activeMode: ConversationAvatarMode = draftMode ?? parsed?.mode ?? "default";
  const normalizedCharacterId = characterId?.trim() || null;

  const { data: sprites = [], isLoading: spritesLoading } = useSprites(
    activeMode === "sprite" ? normalizedCharacterId : null,
  );
  const { data: galleryImages = [], isLoading: galleryLoading } = useCharacterGalleryImages(
    activeMode === "gallery" ? normalizedCharacterId : null,
  );

  const selectMode = (nextMode: ConversationAvatarMode) => {
    if (nextMode === "default") {
      setDraftMode(null);
      setEmojiDraft("");
      onChange(null);
      return;
    }
    if (nextMode === "hide") {
      setDraftMode(null);
      onChange({ mode: "hide" });
      return;
    }
    if (nextMode === "emoji") {
      setDraftMode("emoji");
      const trimmed = emojiDraft.trim();
      if (trimmed) {
        onChange({ mode: "emoji", value: trimmed });
      }
      return;
    }
    setDraftMode(nextMode);
  };

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
      <div>
        <h3 className="text-xs font-semibold text-[var(--foreground)]">Conversation Avatar</h3>
        <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
          Choose how this character&apos;s avatar appears in Conversation chats.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Conversation avatar mode">
        {MODE_OPTIONS.map(({ mode, label, icon: Icon }) => {
          const selected = activeMode === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={selected}
              onClick={() => selectMode(mode)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                selected
                  ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]"
                  : "border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
            >
              <Icon size="0.75rem" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {activeMode === "emoji" && (
        <div className="space-y-1.5">
          <label htmlFor="conversation-avatar-emoji" className="block text-[0.6875rem] text-[var(--muted-foreground)]">
            Emoji or short symbol
          </label>
          <input
            id="conversation-avatar-emoji"
            type="text"
            aria-label="Avatar emoji"
            value={emojiDraft}
            maxLength={16}
            placeholder="e.g. 🦊"
            onChange={(event) => {
              const next = event.target.value;
              setEmojiDraft(next);
              const trimmed = next.trim();
              if (trimmed) {
                setDraftMode(null);
                onChange({ mode: "emoji", value: trimmed });
              } else {
                setDraftMode("emoji");
                onChange(null);
              }
            }}
            className="w-36 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-sm outline-none focus:border-[var(--primary)]"
          />
        </div>
      )}

      {activeMode === "sprite" && (
        <div className="space-y-2">
          {!normalizedCharacterId ? (
            <p className="text-xs text-[var(--muted-foreground)]">Save the character first to choose a sprite.</p>
          ) : spritesLoading ? (
            <div className="flex items-center gap-2 py-3 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Loading sprites…</span>
            </div>
          ) : sprites.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              No sprites uploaded yet. Add sprites in the Sprites tab to select one here.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {sprites.map((sprite) => {
                const selected = parsed?.mode === "sprite" && parsed.value === sprite.expression;
                return (
                  <button
                    key={sprite.expression}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDraftMode(null);
                      onChange({ mode: "sprite", value: sprite.expression });
                    }}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg border p-1.5 text-center transition-colors",
                      selected
                        ? "border-[var(--primary)] bg-[var(--primary)]/15 ring-1 ring-[var(--primary)]"
                        : "border-[var(--border)] bg-[var(--secondary)]/60 hover:border-[var(--primary)]/50",
                    )}
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-md bg-[var(--background)]/40">
                      <AvatarImage src={sprite.url} alt={sprite.expression} imageClassName="object-contain" />
                    </div>
                    <span className="w-full truncate text-[0.6875rem] font-medium text-[var(--foreground)]">
                      {sprite.expression}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeMode === "gallery" && (
        <div className="space-y-2">
          {!normalizedCharacterId ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              Save the character first to choose a gallery image.
            </p>
          ) : galleryLoading ? (
            <div className="flex items-center gap-2 py-3 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Loading gallery images…</span>
            </div>
          ) : galleryImages.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              No gallery images uploaded yet. Add images in the Gallery tab to select one here.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {galleryImages.map((image) => {
                const selected = parsed?.mode === "gallery" && parsed.value === image.id;
                const label = image.filename || image.prompt || "Gallery image";
                return (
                  <button
                    key={image.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDraftMode(null);
                      onChange({ mode: "gallery", value: image.id });
                    }}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg border p-1.5 text-center transition-colors",
                      selected
                        ? "border-[var(--primary)] bg-[var(--primary)]/15 ring-1 ring-[var(--primary)]"
                        : "border-[var(--border)] bg-[var(--secondary)]/60 hover:border-[var(--primary)]/50",
                    )}
                  >
                    <div className="aspect-square w-full overflow-hidden rounded-md bg-[var(--background)]/40">
                      <AvatarImage src={image.url} alt={label} />
                    </div>
                    <span className="w-full truncate text-[0.6875rem] text-[var(--muted-foreground)]">{label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
