import { Star, User } from "lucide-react";

import { getCharacterTitle } from "../../../../shared/lib/character-display";
import { cn } from "../../../../shared/lib/utils";
import { characterAvatarUrl } from "../lib/character-avatar-url";
import {
  getCharacterMeta,
  getCharacterSummary,
  getText,
  truncateText,
  type ParsedCharacterRow,
} from "../lib/character-library-model";
import { getCharacterTags } from "../lib/characters-panel-model";
import { CharacterAvatarImage } from "./CharacterAvatarImage";

interface CharacterLibraryCardProps {
  character: ParsedCharacterRow;
  active: boolean;
  onSelect: (id: string) => void;
}

export function CharacterLibraryCard({ character, active, onSelect }: CharacterLibraryCardProps) {
  const characterName = getText(character.parsed.name) || "Unnamed";
  const characterTitle = getCharacterTitle({ name: characterName, comment: character.comment });
  const characterMeta = getCharacterMeta(character);
  const summary = truncateText(getCharacterSummary(character), 180);
  const tags = getCharacterTags(character);
  const isFavorite = Boolean(character.parsed.extensions?.fav);
  const avatarCrop = character.parsed.extensions?.avatarCrop;
  const avatarUrl = characterAvatarUrl(character);

  return (
    <button
      type="button"
      onClick={() => onSelect(character.id)}
      aria-pressed={active}
      className={cn(
        "group flex h-full w-full items-stretch overflow-hidden rounded-2xl border bg-[var(--card)] text-left transition-all sm:flex-col",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
        active
          ? "border-[var(--primary)] shadow-md ring-1 ring-[var(--primary)]/35"
          : "border-[var(--border)] hover:border-[var(--primary)]/45 hover:shadow-sm",
      )}
    >
      <div className="relative h-24 w-24 shrink-0 overflow-hidden bg-[var(--secondary)] sm:aspect-[4/3] sm:h-auto sm:w-full">
        {avatarUrl ? (
          <CharacterAvatarImage
            src={avatarUrl}
            avatarFilePath={character.avatarFilePath}
            avatarFilename={character.avatarFilename}
            alt={characterName}
            crop={avatarCrop}
            thumbnailSize={256}
            upgradeToFullResolution={false}
            className="h-full w-full"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[var(--muted-foreground)]">
            <User size="1.5rem" aria-hidden="true" />
          </div>
        )}

        {isFavorite && (
          <span
            aria-label="Favorite"
            className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-sm ring-1 ring-black/15"
          >
            <Star size="0.625rem" className="fill-current" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="truncate text-sm font-semibold text-[var(--foreground)]">{characterName}</div>

        {characterTitle && (
          <div className="mt-0.5 truncate text-[0.6875rem] italic text-[var(--muted-foreground)]">{characterTitle}</div>
        )}

        {characterMeta && (
          <div className="mt-0.5 truncate text-[0.625rem] text-[var(--muted-foreground)]">{characterMeta}</div>
        )}

        {summary && (
          <p className="mt-1.5 line-clamp-2 text-[0.6875rem] leading-relaxed text-[var(--foreground)]/80 sm:line-clamp-3">
            {summary}
          </p>
        )}

        {tags.length > 0 && (
          <div className="mt-auto flex flex-wrap gap-1 pt-2">
            {tags.slice(0, 2).map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.5625rem] font-medium text-[var(--muted-foreground)]"
              >
                {tag}
              </span>
            ))}
            {tags.length > 2 && (
              <span className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.5625rem] text-[var(--muted-foreground)]">
                +{tags.length - 2}
              </span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
