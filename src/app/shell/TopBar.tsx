import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, HelpCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  CharacterAvatarImage,
  useChatSurfaceCharacterSummariesByIds,
  type ChatSurfaceCharacterSummary,
} from "../../features/catalog/characters/index";
import { useChat } from "../../features/catalog/chats/index";
import { getConversationCharacterStatusDetail } from "../../features/modes/conversation/status-display";
import { resolveConversationStatusDisplay } from "../../features/modes/shared/chat-ui/status-display";
import { conversationSettingsApi, conversationSettingsKeys } from "../../shared/api/conversation-settings-api";
import { useTopBarActions } from "../../shared/components/mobile-shell-actions";
import {
  getConnectedChatDisplayName,
  normalizeChatCharacterIds,
  parseChatMetadata,
} from "../../shared/lib/chat-display";
import { presenceDotClass } from "../../shared/lib/status-shapes";
import { cn } from "../../shared/lib/utils";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";

type ValidPresenceStatus = "online" | "idle" | "dnd" | "offline";

const MAX_STACKED_AVATARS = 3;
const STACKED_AVATAR_OFFSET_PX = 20;

function toValidPresenceStatus(value: unknown): ValidPresenceStatus | undefined {
  return value === "online" || value === "idle" || value === "dnd" || value === "offline" ? value : undefined;
}

function getCharacterInitial(name: string | undefined): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "?";
}

interface TopBarProps {
  dekiOpen?: boolean;
  onOpenDeki?: () => void;
  onGoHome?: () => void;
  onShowChatList?: () => void;
  onOpenHelp?: () => void;
}

export function TopBar({
  dekiOpen: _dekiOpen = false,
  onOpenDeki: _onOpenDeki,
  onGoHome,
  onShowChatList,
  onOpenHelp,
}: TopBarProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const activeChat = useChatStore((s) => s.activeChat);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const setTrackerPanelOpen = useUIStore((s) => s.setTrackerPanelOpen);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);

  const { data: queriedChat } = useChat(activeChatId);
  const chat = activeChat?.id === activeChatId ? activeChat : (queriedChat ?? null);

  const characterIds = useMemo(() => normalizeChatCharacterIds(chat?.characterIds), [chat?.characterIds]);
  const { data: characters } = useChatSurfaceCharacterSummariesByIds(characterIds, characterIds.length > 0);
  const { rightSlot } = useTopBarActions();

  const showStatus = chat?.mode === "conversation";
  const chatMeta = useMemo(() => parseChatMetadata(chat?.metadata), [chat?.metadata]);
  const { data: conversationSettings } = useQuery({
    queryKey: conversationSettingsKeys.settings,
    queryFn: conversationSettingsApi.settings.get,
    enabled: showStatus,
  });
  const statusMessagesEnabledByDefault = conversationSettings?.statusMessagesEnabledByDefault === true;

  const getStatusInfo = useCallback(
    (character: ChatSurfaceCharacterSummary | undefined) => {
      if (!character || !showStatus) {
        return { status: undefined as ValidPresenceStatus | undefined, detail: null as string | null };
      }
      const extensions = (character.data?.extensions ?? {}) as Record<string, unknown>;
      const status = toValidPresenceStatus(extensions.conversationStatus);
      const resolved = resolveConversationStatusDisplay(extensions, chatMeta, statusMessagesEnabledByDefault);
      const availabilityExplanation =
        typeof extensions.conversationAvailabilityExplanation === "string"
          ? extensions.conversationAvailabilityExplanation
          : undefined;
      const detail = getConversationCharacterStatusDetail({
        name: character.data?.name ?? "Character",
        conversationStatus: status,
        conversationStatusMessage: resolved.conversationStatusMessage,
        conversationActivity: resolved.conversationActivity,
        conversationAvailabilityExplanation: availabilityExplanation,
      });
      return { status, detail };
    },
    [chatMeta, showStatus, statusMessagesEnabledByDefault],
  );

  const chatName = getConnectedChatDisplayName(chat) || "Chat";
  const firstChar = characters?.[0];
  const firstCharacterName = firstChar?.data?.name?.trim() || chatName;
  const firstCharStatusInfo = getStatusInfo(firstChar);
  const activity = firstCharStatusInfo.detail;
  const showSingleCharacterStatus = Boolean(activity) && (!characters || characters.length <= 1);

  const [charPopup, setCharPopup] = useState<number | null>(null);
  const [statusPopupOpen, setStatusPopupOpen] = useState(false);

  useEffect(() => {
    setCharPopup(null);
    setStatusPopupOpen(false);
  }, [activeChatId]);

  useEffect(() => {
    if (!showSingleCharacterStatus) {
      setStatusPopupOpen(false);
    }
  }, [showSingleCharacterStatus]);

  useEffect(() => {
    if (charPopup === null && !statusPopupOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setCharPopup(null);
      setStatusPopupOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [charPopup, statusPopupOpen]);

  if (!activeChatId) return null;

  const dismissPopovers = () => {
    setCharPopup(null);
    setStatusPopupOpen(false);
  };

  const handleBack = () => {
    dismissPopovers();
    setActiveChatId(null);
    closeAllDetails();
    closeRightPanel();
    setTrackerPanelOpen(false);
    onShowChatList?.();
    onGoHome?.();
  };

  const visibleStackedChars = characters && characters.length > 1 ? characters.slice(0, MAX_STACKED_AVATARS) : [];
  const extraCharCount =
    characters && characters.length > MAX_STACKED_AVATARS ? characters.length - MAX_STACKED_AVATARS : 0;
  const activePopupChar = charPopup !== null ? visibleStackedChars[charPopup] : undefined;
  const activePopupStatus = activePopupChar ? getStatusInfo(activePopupChar) : null;

  return (
    <header
      data-component="TopBar"
      className="mari-topbar relative z-30 flex h-[3.25rem] flex-shrink-0 items-center gap-2 px-2 md:hidden"
    >
      {(charPopup !== null || statusPopupOpen) && (
        <div className="fixed inset-0 z-40" onClick={dismissPopovers} aria-hidden />
      )}

      <button
        type="button"
        onClick={handleBack}
        aria-label="Back"
        title="Back"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-all active:scale-90 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
      >
        <ArrowLeft size="1.125rem" aria-hidden />
      </button>

      {visibleStackedChars.length > 1 ? (
        <div className="relative flex shrink-0 items-center">
          <div
            className="relative h-8"
            style={{
              width: `${(visibleStackedChars.length - 1) * STACKED_AVATAR_OFFSET_PX + 32 + (extraCharCount > 0 ? STACKED_AVATAR_OFFSET_PX : 0)}px`,
            }}
          >
            {visibleStackedChars.map((character, index) => {
              const charName = character.data?.name ?? "Character";
              const { status } = getStatusInfo(character);
              return (
                <button
                  key={character.id}
                  type="button"
                  aria-label={charName}
                  onClick={() => {
                    setStatusPopupOpen(false);
                    setCharPopup((prev) => (prev === index ? null : index));
                  }}
                  style={{ left: `${index * STACKED_AVATAR_OFFSET_PX}px`, zIndex: visibleStackedChars.length - index }}
                  className="absolute top-0 h-8 w-8 rounded-xl border border-[var(--sidebar)] bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)] shadow-sm transition-transform active:scale-95"
                >
                  {character.avatarPath ? (
                    <CharacterAvatarImage
                      src={character.avatarPath}
                      avatarFilePath={character.avatarFilePath}
                      avatarFilename={character.avatarFilename}
                      alt={charName}
                      crop={character.data?.extensions?.avatarCrop}
                      thumbnailSize={128}
                      upgradeToFullResolution
                      className="h-full w-full rounded-xl object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center rounded-xl">
                      {getCharacterInitial(charName)}
                    </span>
                  )}
                  {status && (
                    <span
                      className={cn(
                        "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--sidebar)]",
                        presenceDotClass(status),
                      )}
                      aria-hidden
                    />
                  )}
                </button>
              );
            })}
            {extraCharCount > 0 && (
              <span
                style={{ left: `${visibleStackedChars.length * STACKED_AVATAR_OFFSET_PX}px` }}
                className="absolute top-0 flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--sidebar)] bg-[var(--secondary)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]"
              >
                +{extraCharCount}
              </span>
            )}
          </div>
          {activePopupChar && (
            <div className="absolute left-0 top-full z-50 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border)] bg-[var(--popover)] p-3 text-xs text-[var(--popover-foreground)] shadow-xl">
              <div className="font-semibold text-[var(--foreground)]">{activePopupChar.data?.name ?? "Character"}</div>
              {activePopupStatus?.detail && (
                <p className="mt-1 leading-relaxed text-[var(--muted-foreground)]">{activePopupStatus.detail}</p>
              )}
            </div>
          )}
        </div>
      ) : firstChar ? (
        <div className="relative h-8 w-8 shrink-0">
          {firstChar.avatarPath ? (
            <CharacterAvatarImage
              src={firstChar.avatarPath}
              avatarFilePath={firstChar.avatarFilePath}
              avatarFilename={firstChar.avatarFilename}
              alt={firstCharacterName}
              crop={firstChar.data?.extensions?.avatarCrop}
              thumbnailSize={128}
              upgradeToFullResolution
              className="h-8 w-8 rounded-xl object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)]">
              {getCharacterInitial(firstCharacterName)}
            </div>
          )}
          {firstCharStatusInfo.status && (
            <span
              className={cn(
                "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--sidebar)]",
                presenceDotClass(firstCharStatusInfo.status),
              )}
              aria-hidden
            />
          )}
        </div>
      ) : (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)]">
          {getCharacterInitial(chatName)}
        </div>
      )}

      <div className="relative flex min-w-0 flex-1 flex-col justify-center">
        <span className="truncate text-sm font-semibold leading-tight text-[var(--foreground)]">
          {chatName || "Chat"}
        </span>
        {showSingleCharacterStatus && activity && (
          <>
            <button
              type="button"
              onClick={() => {
                setCharPopup(null);
                setStatusPopupOpen((prev) => !prev);
              }}
              aria-label={`Show full status for ${firstCharacterName}`}
              aria-expanded={statusPopupOpen}
              aria-haspopup="dialog"
              aria-controls="mobile-character-status-popover"
              className="mt-0.5 max-w-full truncate text-left text-xs text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
            >
              {activity}
            </button>
            {statusPopupOpen && (
              <div
                id="mobile-character-status-popover"
                role="dialog"
                aria-label={`Full status for ${firstCharacterName}`}
                className="absolute left-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border)] bg-[var(--popover)] p-3 text-xs leading-relaxed text-[var(--popover-foreground)] shadow-xl"
              >
                {activity}
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {onOpenHelp && (
          <button
            type="button"
            onClick={onOpenHelp}
            aria-label="Help"
            title="Help"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-all active:scale-90 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
          >
            <HelpCircle size="1.05rem" aria-hidden />
          </button>
        )}
        {rightSlot}
      </div>
    </header>
  );
}
