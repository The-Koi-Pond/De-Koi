import { useEffect, useMemo, useRef } from "react";
import {
  dispatchMusicPlaybackEvent,
  handleMusicAiPickRequest,
  MUSIC_AI_PICK_REQUEST_EVENT,
} from "../../../../../shared/lib/music-playback-events";
import type { CharacterMap, MessageWithSwipes, PersonaInfo } from "../../../shared/chat-ui/index";
import { buildRoleplayMusicContext, shouldDispatchRoleplayMusicContext } from "../../lib/music-dj-roleplay-context";

type RetryMusicDjAgent = (
  agentType: string,
  options?: { allowDuringGeneration?: boolean; requestedMusicVolume?: number },
) => Promise<void>;

export function useRoleplayMusicDj({
  chatMode,
  chatName,
  chatMeta,
  chatCharIds,
  characterMap,
  characterNames,
  personaInfo,
  messages,
  enabledAgentTypes,
  agentProcessing,
  isStreaming,
  onRetryAgent,
}: {
  chatMode: string;
  chatName?: string | null;
  chatMeta: Record<string, unknown>;
  chatCharIds: readonly string[];
  characterMap: CharacterMap;
  characterNames: readonly string[];
  personaInfo?: PersonaInfo;
  messages: MessageWithSwipes[] | undefined;
  enabledAgentTypes: ReadonlySet<string>;
  agentProcessing: boolean;
  isStreaming: boolean;
  onRetryAgent: RetryMusicDjAgent;
}) {
  const characterProfiles = useMemo(
    () =>
      chatCharIds
        .map((id) => characterMap.get(id))
        .filter((profile): profile is NonNullable<typeof profile> => Boolean(profile)),
    [characterMap, chatCharIds],
  );

  const musicDjContext = useMemo(
    () =>
      buildRoleplayMusicContext({
        chatName,
        chatMeta,
        characterNames,
        characterProfiles,
        personaName: personaInfo?.name ?? null,
        personaProfile: personaInfo ?? null,
        messages,
      }),
    [characterNames, characterProfiles, chatMeta, chatName, messages, personaInfo],
  );

  useEffect(() => {
    if (!shouldDispatchRoleplayMusicContext(chatMode, musicDjContext, enabledAgentTypes)) return;
    dispatchMusicPlaybackEvent({
      type: "context",
      query: musicDjContext?.query ?? null,
      intent: musicDjContext?.intent ?? null,
    });
  }, [chatMode, enabledAgentTypes, musicDjContext]);

  const inFlightRef = useRef(false);

  useEffect(() => {
    if (chatMode !== "roleplay") return;

    const handlePickRequest = (event: Event) => {
      const blocked = (agentProcessing && !isStreaming) || inFlightRef.current;
      handleMusicAiPickRequest(event, {
        blocked,
        run: async (detail) => {
          inFlightRef.current = true;
          try {
            await onRetryAgent("music-dj", {
              allowDuringGeneration: true,
              requestedMusicVolume: detail.volume ?? undefined,
            });
          } finally {
            inFlightRef.current = false;
          }
        },
      });
    };

    window.addEventListener(MUSIC_AI_PICK_REQUEST_EVENT, handlePickRequest);
    return () => window.removeEventListener(MUSIC_AI_PICK_REQUEST_EVENT, handlePickRequest);
  }, [agentProcessing, chatMode, isStreaming, onRetryAgent]);
}
