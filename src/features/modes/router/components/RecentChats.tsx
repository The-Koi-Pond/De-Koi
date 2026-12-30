import { useMemo, useState } from "react";
import { BookOpen, Feather, MessageSquare, Orbit } from "lucide-react";

import type { ChatMode } from "../../../../engine/contracts/types/chat";
import { ModeIcon, useIsPondTheme } from "../../../../shared/components/ModeIcon";
import { getChatDisplayName, normalizeChatCharacterIds } from "../../../../shared/lib/chat-display";
import { cn } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import {
  CharacterAvatarImage,
  characterAvatarUrl,
  useCharacterSummariesByIds,
  type CharacterSummary,
} from "../../../catalog/characters/index";
import { useRecentChatSummaries, type ChatListItem } from "../../../catalog/chats/index";

const RECENT_CHAT_LIMIT = 3;

const MODE_LABELS: Record<ChatMode, string> = {
  conversation: "Conversation",
  roleplay: "Roleplay",
  fanfic: "Fanfic",
  trance: "Scripts",
};

function ModeFallbackIcon({ mode }: { mode: ChatMode }) {
  switch (mode) {
    case "conversation":
      return <MessageSquare size="0.875rem" aria-hidden="true" />;
    case "fanfic":
      return <Feather size="0.875rem" aria-hidden="true" />;
    case "trance":
      return <Orbit size="0.875rem" aria-hidden="true" />;
    default:
      return <BookOpen size="0.875rem" aria-hidden="true" />;
  }
}

function readCharacterInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : "?";
}

function formatUpdatedLabel(updatedAt: string | undefined): string | null {
  if (!updatedAt) return null;
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return null;
  const deltaMs = Math.max(0, Date.now() - parsed);
  const minutes = Math.floor(deltaMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(parsed).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function RecentChatCard({
  chat,
  primaryCharacter,
  avatarFailed,
  isPond,
  onSelect,
  onAvatarError,
}: {
  chat: ChatListItem;
  primaryCharacter: CharacterSummary | undefined;
  avatarFailed: boolean;
  isPond: boolean;
  onSelect: (chatId: string) => void;
  onAvatarError: (chatId: string) => void;
}) {
  const mode: ChatMode = chat.mode ?? "roleplay";
  const title = getChatDisplayName(chat) || "Untitled chat";
  const characterName =
    typeof primaryCharacter?.data?.name === "string" && primaryCharacter.data.name.trim()
      ? primaryCharacter.data.name.trim()
      : title;
  const avatarSrc = characterAvatarUrl(primaryCharacter);
  const avatarCrop = primaryCharacter?.data?.extensions?.avatarCrop;
  const showAvatar = Boolean(avatarSrc) && !avatarFailed;
  const updatedLabel = formatUpdatedLabel(chat.updatedAt);

  return (
    <button
      type="button"
      onClick={() => onSelect(chat.id)}
      className={cn(
        "group flex min-w-0 items-center gap-3 rounded-xl border border-[var(--border)] px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        isPond
          ? "bg-[var(--card)] hover:border-[var(--primary)]/60 hover:bg-[var(--card)]/85"
          : "bg-[var(--card)]/90 hover:border-[var(--primary)]/50 hover:bg-[var(--accent)]/40",
      )}
    >
      <div className="relative h-9 w-9 shrink-0">
        {showAvatar ? (
          <CharacterAvatarImage
            src={avatarSrc}
            avatarFilePath={primaryCharacter?.avatarFilePath}
            avatarFilename={primaryCharacter?.avatarFilename}
            alt={characterName}
            crop={avatarCrop}
            thumbnailSize={96}
            className="h-9 w-9 rounded-full border border-[var(--border)] object-cover"
            onError={() => onAvatarError(chat.id)}
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)]"
          >
            {readCharacterInitial(characterName)}
          </div>
        )}
        <span
          aria-hidden="true"
          className={cn(
            "absolute -bottom-1 -right-1 flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] shadow-xs",
            isPond ? "h-5 w-5 text-[var(--foreground)]" : "h-4.5 w-4.5",
          )}
        >
          <ModeIcon mode={mode} size={isPond ? "0.875rem" : "0.75rem"} fallback={<ModeFallbackIcon mode={mode} />} />
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-[var(--foreground)] group-hover:text-[var(--primary)]">
          {title}
        </p>
        <p className="truncate text-xs text-[var(--muted-foreground)]">
          {MODE_LABELS[mode]}
          {updatedLabel ? ` · ${updatedLabel}` : ""}
        </p>
      </div>
    </button>
  );
}

export function RecentChats() {
  const isPond = useIsPondTheme();
  const setActiveChatId = useChatStore((state) => state.setActiveChatId);
  const { data: recentChats } = useRecentChatSummaries(RECENT_CHAT_LIMIT);
  const [failedAvatarChatIds, setFailedAvatarChatIds] = useState<Set<string>>(() => new Set());

  const primaryCharacterIds = useMemo(() => {
    if (!recentChats?.length) return [] as string[];
    const ids: string[] = [];
    for (const chat of recentChats) {
      const firstId = normalizeChatCharacterIds(chat.characterIds)[0];
      if (firstId) ids.push(firstId);
    }
    return ids;
  }, [recentChats]);

  const { data: characterSummaries } = useCharacterSummariesByIds(primaryCharacterIds, primaryCharacterIds.length > 0);

  const characterById = useMemo(() => {
    const map = new Map<string, CharacterSummary>();
    for (const character of characterSummaries) {
      map.set(character.id, character);
    }
    return map;
  }, [characterSummaries]);

  if (!recentChats || recentChats.length === 0) {
    return null;
  }

  return (
    <section aria-label="Recent chats" className="w-full space-y-2.5">
      <h2
        className={cn(
          "text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]",
          isPond && "text-center",
        )}
      >
        Recent
      </h2>
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
        {recentChats.map((chat) => {
          const firstCharacterId = normalizeChatCharacterIds(chat.characterIds)[0];
          const primaryCharacter = firstCharacterId ? characterById.get(firstCharacterId) : undefined;
          return (
            <RecentChatCard
              key={chat.id}
              chat={chat}
              primaryCharacter={primaryCharacter}
              avatarFailed={failedAvatarChatIds.has(chat.id)}
              isPond={isPond}
              onSelect={setActiveChatId}
              onAvatarError={(chatId) => {
                setFailedAvatarChatIds((previous) => {
                  if (previous.has(chatId)) return previous;
                  const next = new Set(previous);
                  next.add(chatId);
                  return next;
                });
              }}
            />
          );
        })}
      </div>
    </section>
  );
}
