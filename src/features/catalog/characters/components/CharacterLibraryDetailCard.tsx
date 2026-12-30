import { Hash, MessageCircle, Music2, Pencil, RotateCcw, Star, User } from "lucide-react";

import { getCharacterTitle } from "../../../../shared/lib/character-display";
import { useStartChatFromCharacter } from "../hooks/use-start-chat-from-character";
import { characterAvatarUrl } from "../lib/character-avatar-url";
import {
  getCharacterMeta,
  getCharacterSections,
  getText,
  truncateText,
  type ParsedCharacterRow,
} from "../lib/character-library-model";
import { resolveCharacterPublicProfile } from "../lib/character-public-profile";
import { estimateCharacterCardTokens, formatEstimatedTokens } from "../lib/character-token-count";
import { CharacterAvatarImage } from "./CharacterAvatarImage";

interface CharacterLibraryDetailCardProps {
  character: ParsedCharacterRow;
  onEdit: (id: string) => void;
  fullRecordLoading?: boolean;
  fullRecordError?: boolean;
  onRetryFullRecord?: () => void;
}

export function CharacterLibraryDetailCard({
  character,
  onEdit,
  fullRecordLoading = false,
  fullRecordError = false,
  onRetryFullRecord,
}: CharacterLibraryDetailCardProps) {
  const { startChatFromCharacter, isStartingChat } = useStartChatFromCharacter();

  const characterName = getText(character.parsed.name);
  const displayName = characterName || "Unnamed";
  const characterTitle = getCharacterTitle({ name: displayName, comment: character.comment });
  const characterMeta = getCharacterMeta(character);
  const isFavorite = Boolean(character.parsed.extensions?.fav);
  const avatarCrop = character.parsed.extensions?.avatarCrop;
  const avatarUrl = characterAvatarUrl(character);

  const publicProfile = resolveCharacterPublicProfile({
    id: character.id,
    data: character.parsed,
    comment: character.comment,
  });
  const sections = getCharacterSections(character);
  const estimatedTokens = !fullRecordLoading && !fullRecordError ? estimateCharacterCardTokens(character.parsed) : null;

  const startDisabled = isStartingChat || fullRecordLoading || fullRecordError;

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-sm">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--secondary)]">
        {avatarUrl ? (
          <CharacterAvatarImage
            src={avatarUrl}
            avatarFilePath={character.avatarFilePath}
            avatarFilename={character.avatarFilename}
            alt={characterName || "Selected character"}
            crop={avatarCrop}
            thumbnailSize={avatarCrop ? 256 : undefined}
            className="h-full w-full"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[var(--muted-foreground)]">
            <User size="2.25rem" aria-hidden="true" />
          </div>
        )}

        {isFavorite && (
          <span
            aria-label="Favorite"
            className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm ring-1 ring-black/15"
          >
            <Star size="0.75rem" className="fill-current" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[var(--foreground)]">{displayName}</h2>
            {characterTitle && (
              <p className="mt-0.5 truncate text-xs italic text-[var(--muted-foreground)]">{characterTitle}</p>
            )}
            {characterMeta && (
              <p className="mt-0.5 truncate text-[0.6875rem] text-[var(--muted-foreground)]">{characterMeta}</p>
            )}
          </div>

          {estimatedTokens !== null && estimatedTokens > 0 && (
            <span className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
              {formatEstimatedTokens(estimatedTokens)}
            </span>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3">
          <div className="text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Public Profile
          </div>

          {publicProfile.nowListeningLine && (
            <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/70 px-2 py-1 text-[0.6875rem] text-[var(--muted-foreground)]">
              <Music2 size="0.75rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
              <span className="truncate">{publicProfile.nowListeningLine}</span>
            </div>
          )}

          <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]/85">
            {publicProfile.bio}
          </p>

          {publicProfile.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {publicProfile.tags.slice(0, 6).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--card)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)]"
                >
                  <Hash size="0.5625rem" aria-hidden="true" />
                  {tag}
                </span>
              ))}
              {publicProfile.tags.length > 6 && (
                <span className="rounded-full bg-[var(--card)] px-2 py-0.5 text-[0.625rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                  +{publicProfile.tags.length - 6}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={startDisabled}
            onClick={() =>
              startChatFromCharacter({
                characterId: character.id,
                characterName: displayName,
                mode: "conversation",
              })
            }
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size="0.8125rem" aria-hidden="true" />
            {fullRecordLoading ? "Loading..." : "Start New Chat"}
          </button>
          <button
            type="button"
            onClick={() => onEdit(character.id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <Pencil size="0.8125rem" aria-hidden="true" />
            Edit Character
          </button>
        </div>

        {fullRecordError && (
          <button
            type="button"
            onClick={onRetryFullRecord}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--destructive)]/30 bg-[var(--destructive)]/10 px-3 py-2 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/15"
          >
            <RotateCcw size="0.75rem" aria-hidden="true" />
            Character details could not be loaded. Retry
          </button>
        )}

        {sections.length > 0 && (
          <div className="space-y-3 border-t border-[var(--border)] pt-3">
            {sections.map((section) => {
              const maxLen = section.title === "Opening Message" ? 420 : 620;
              return (
                <section key={section.title} className="space-y-1">
                  <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                    {section.title}
                  </h3>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]/85">
                    {truncateText(section.content, maxLen)}
                  </p>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
