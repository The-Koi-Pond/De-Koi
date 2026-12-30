import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Message } from "../../../../engine/contracts/types/chat";
import { playNotificationPing } from "../../../../shared/lib/notification-sound";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import type { CharacterMap } from "../../shared/chat-ui/types";
import { useAutonomousMessaging } from "../hooks/autonomous/use-autonomous-messaging";

const NOTIFICATION_TOAST_DURATION_MS = 5_000;

interface ConversationAutonomousEffectsProps {
  chatId: string;
  messages: Message[] | undefined;
  characterMap: CharacterMap;
  autonomousEnabled: boolean;
  exchangesEnabled: boolean;
  conversationStatusMessagesEnabled: boolean;
}

export function ConversationAutonomousEffects({
  chatId,
  messages,
  characterMap,
  autonomousEnabled,
  exchangesEnabled,
  conversationStatusMessagesEnabled,
}: ConversationAutonomousEffectsProps) {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevUserMessageCountRef = useRef<number | null>(null);
  const characterMapRef = useRef(characterMap);
  characterMapRef.current = characterMap;

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearToastTimer();
    setToastMessage(null);
  }, [clearToastTimer]);

  useEffect(() => {
    prevUserMessageCountRef.current = null;
    dismissToast();
    return () => {
      clearToastTimer();
    };
  }, [chatId, clearToastTimer, dismissToast]);

  const handleAutonomousMessage = useCallback(
    (characterId: string) => {
      const uiState = useUIStore.getState();
      if (uiState.convoNotificationSound) {
        playNotificationPing(uiState.notificationSound, uiState.customNotificationSound);
      }

      const chatState = useChatStore.getState();
      const isInactive = chatState.activeChatId !== chatId || (typeof document !== "undefined" && document.hidden);
      if (isInactive) {
        chatState.incrementUnread(chatId);
      }

      const name = characterMapRef.current.get(characterId)?.name?.trim() || "Someone";
      setToastMessage(`${name} messaged you!`);
      clearToastTimer();
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        setToastMessage(null);
      }, NOTIFICATION_TOAST_DURATION_MS);
    },
    [chatId, clearToastTimer],
  );

  const { recordUserActivity } = useAutonomousMessaging(
    chatId,
    autonomousEnabled,
    exchangesEnabled,
    conversationStatusMessagesEnabled,
    handleAutonomousMessage,
  );

  useEffect(() => {
    if (messages === undefined) return;
    let userCount = 0;
    for (const message of messages) {
      if (message.role === "user") userCount += 1;
    }
    if (prevUserMessageCountRef.current === null) {
      // Skip initial history hydration count.
      prevUserMessageCountRef.current = userCount;
      return;
    }
    if (userCount > prevUserMessageCountRef.current) {
      recordUserActivity();
    }
    prevUserMessageCountRef.current = userCount;
  }, [messages, recordUserActivity]);

  if (!toastMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute right-4 top-14 z-20 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/95 px-3.5 py-2 text-xs font-medium text-[var(--foreground)] shadow-lg backdrop-blur-md"
    >
      <span>{toastMessage}</span>
      <button
        type="button"
        onClick={dismissToast}
        aria-label="Dismiss notification"
        className="rounded p-0.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
      >
        <X size="0.75rem" aria-hidden="true" />
      </button>
    </div>
  );
}
