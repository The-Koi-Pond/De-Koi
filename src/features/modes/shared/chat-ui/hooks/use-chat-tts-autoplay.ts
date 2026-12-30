import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Message } from "../../../../../engine/contracts/types/chat";
import { useTTSConfig } from "../../../../../shared/hooks/use-tts";
import { chatAutoplayHeld, subscribeChatAutoplayHolds } from "../../../../../shared/lib/chat-autoplay-hold";
import {
  buildTTSVoiceRequests,
  clientSidePlaybackRate,
  normalizeTTSCharacterName,
  withTTSVoiceRequestCacheKeys,
} from "../../../../../shared/lib/tts-dialogue";
import { ttsService } from "../../../../../shared/lib/tts-service";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import type { CharacterMap } from "../../../../runtime/visuals/types";
import { useStreamingTTS } from "./use-streaming-tts";

type AutoplayMode = "conversation" | "roleplay" | "game";

interface UseChatTtsAutoplayOptions {
  chatId: string | null;
  mode: AutoplayMode;
  messages: readonly Message[] | undefined;
  characterMap: CharacterMap;
  isStreaming: boolean;
}

function messageSnapshotKey(message: Message | undefined): string | null {
  if (!message || message.role !== "assistant") return null;
  return `${message.id}:${message.activeSwipeIndex ?? 0}:${message.content}`;
}

export function useChatTtsAutoplay({
  chatId,
  mode,
  messages,
  characterMap,
  isStreaming,
}: UseChatTtsAutoplayOptions): void {
  const { data: ttsConfig } = useTTSConfig();
  const streamingCharacterId = useChatStore((state) => state.streamingCharacterId);
  const typingCharacterName = useChatStore((state) => state.typingCharacterName);

  const heldByCall = useSyncExternalStore(
    subscribeChatAutoplayHolds,
    () => chatAutoplayHeld(chatId),
    () => false,
  );

  const modeAutoplay =
    mode === "conversation"
      ? Boolean(ttsConfig?.autoplayConvo)
      : mode === "roleplay"
        ? Boolean(ttsConfig?.autoplayRP)
        : Boolean(ttsConfig?.autoplayGame);

  const singleCharacterId = useMemo(() => {
    if (characterMap.size !== 1) return null;
    for (const id of characterMap.keys()) {
      return id;
    }
    return null;
  }, [characterMap]);

  const resolveCharacterIdForSpeaker = useCallback(
    (speaker?: string | null): string | null | undefined => {
      const target = normalizeTTSCharacterName(speaker);
      if (!target) return undefined;
      for (const [id, entry] of characterMap.entries()) {
        if (normalizeTTSCharacterName(entry.name) === target) {
          return id;
        }
        if (entry.speakerAliases?.some((alias) => normalizeTTSCharacterName(alias) === target)) {
          return id;
        }
      }
      return undefined;
    },
    [characterMap],
  );

  const streamingFallbackCharacterId = streamingCharacterId ?? singleCharacterId;
  const streamingFallbackSpeaker =
    (streamingFallbackCharacterId ? characterMap.get(streamingFallbackCharacterId)?.name : null) ??
    typingCharacterName ??
    null;

  useStreamingTTS({
    enabled: Boolean(!heldByCall && ttsConfig?.enabled && ttsConfig.autoplayStreaming && modeAutoplay),
    chatId,
    ttsConfig,
    fallbackSpeaker: streamingFallbackSpeaker,
    fallbackCharacterId: streamingFallbackCharacterId,
    resolveCharacterIdForSpeaker,
  });

  const wasStreamingRef = useRef(false);
  const streamingChatIdRef = useRef<string | null>(null);
  const baselineRef = useRef<{ chatId: string | null; snapshot: string | null }>({
    chatId: null,
    snapshot: null,
  });

  useEffect(() => {
    const lastMessage = messages && messages.length > 0 ? messages[messages.length - 1] : undefined;
    const currentSnapshot = messageSnapshotKey(lastMessage);

    if (isStreaming) {
      wasStreamingRef.current = true;
      streamingChatIdRef.current = chatId;
      return;
    }

    const finishedSameChat = wasStreamingRef.current && streamingChatIdRef.current === chatId && chatId !== null;
    wasStreamingRef.current = false;
    streamingChatIdRef.current = null;

    if (!finishedSameChat) {
      baselineRef.current = { chatId, snapshot: currentSnapshot };
      return;
    }

    const unchangedBaseline = baselineRef.current.chatId === chatId && baselineRef.current.snapshot === currentSnapshot;
    baselineRef.current = { chatId, snapshot: currentSnapshot };

    if (
      unchangedBaseline ||
      heldByCall ||
      !ttsConfig?.enabled ||
      ttsConfig.autoplayStreaming ||
      !modeAutoplay ||
      !lastMessage ||
      lastMessage.role !== "assistant" ||
      !lastMessage.content.trim()
    ) {
      return;
    }

    const fallbackCharacterId = lastMessage.characterId ?? singleCharacterId;
    const fallbackSpeaker = (fallbackCharacterId ? characterMap.get(fallbackCharacterId)?.name : null) ?? null;

    const rawRequests = buildTTSVoiceRequests(
      lastMessage.content,
      ttsConfig,
      fallbackSpeaker,
      fallbackCharacterId,
      resolveCharacterIdForSpeaker,
    ).filter((request) => request.text.trim().length > 0);

    if (rawRequests.length === 0) return;

    const cachedRequests = withTTSVoiceRequestCacheKeys(rawRequests, ttsConfig, lastMessage.id);
    void ttsService.speakSequence(cachedRequests, lastMessage.id, {
      playbackRate: clientSidePlaybackRate(ttsConfig),
    });
  }, [
    characterMap,
    chatId,
    heldByCall,
    isStreaming,
    messages,
    modeAutoplay,
    resolveCharacterIdForSpeaker,
    singleCharacterId,
    ttsConfig,
  ]);
}
