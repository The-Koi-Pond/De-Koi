import { useCallback, useEffect, useMemo, useRef } from "react";
import "../../../../styles/globals/06-chat-mode-themes.css";
import { enabledChatAgentIds } from "../../../../engine/contracts/types/agent";
import { cssTargetsTypingIndicator, filterCssByMode } from "../../../../shared/lib/chat-css";
import { extractCreatorNotesCss } from "../../../../shared/lib/creator-notes-css";
import {
  dispatchMusicPlaybackEvent,
  handleMusicAiPickRequest,
  MUSIC_AI_PICK_REQUEST_EVENT,
} from "../../../../shared/lib/music-playback-events";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  CreatorNotesCssInjector,
  isAbandonedChatDraft,
  NewChatConnectionGate,
  useChatMetadataSync,
  useChatOverlays,
  useChatSurfaceData,
  useChatTimelineActions,
  useChatTranscriptShortcuts,
  useChatTtsAutoplay,
  useEditAndResend,
  useNewChatDraft,
  useSpriteMetadataState,
} from "../../shared/chat-ui/index";
import { activeSceneOfOrigin } from "../../shared/scene-ui/SceneInProgressCard";
import { useConversationAvatarOverrides } from "../hooks/use-conversation-avatar-overrides";
import { buildConversationMusicContext } from "../lib/music-dj-conversation-context";
import { ChatConversationSurface } from "./ChatConversationSurface";

interface ConversationModeRouteProps {
  activeChatId: string;
}

export function ConversationModeRoute({ activeChatId }: ConversationModeRouteProps) {
  const messagesPerPage = useUIStore((state) => state.messagesPerPage);
  const pendingNewChatMode = useChatStore((state) => state.pendingNewChatMode);
  const setActiveChatId = useChatStore((state) => state.setActiveChatId);

  const overlays = useChatOverlays(activeChatId);
  const data = useChatSurfaceData({
    activeChatId,
    messagePageSize: messagesPerPage,
    fallbackChatMode: "conversation",
    personaFallback: "active-persona",
  });
  const characterMap = useConversationAvatarOverrides(data.characterMap);

  useChatMetadataSync({
    chat: data.chat,
    chatMeta: data.chatMeta,
    messages: data.messages,
    messagePageCount: data.pageCount,
  });

  const enabledAgentTypes = useMemo(() => {
    const ids = enabledChatAgentIds(data.chatMeta, "conversation");
    const set = new Set<string>();
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) set.add(trimmed);
    }
    return set;
  }, [data.chatMeta]);

  const spriteState = useSpriteMetadataState({
    chat: data.chat,
    chatMeta: data.chatMeta,
    messages: data.messages,
  });

  const timeline = useChatTimelineActions({
    activeChatId,
    messages: data.messages,
    messageIdByOrderIndex: data.messageIdByOrderIndex,
    enabledAgentTypes,
    refreshWorldStateOnTimelineChange: false,
  });

  const { handleEditAndResend, pairReplyWithUserVersion } = useEditAndResend({
    activeChatId,
    messages: data.messages,
    setActiveSwipe: timeline.handleSetActiveSwipe,
  });

  const handleSetActiveSwipe = useCallback(
    (messageId: string, index: number) => {
      timeline.handleSetActiveSwipe(messageId, index);
      void pairReplyWithUserVersion(messageId, index);
    },
    [pairReplyWithUserVersion, timeline],
  );

  const shortcutsBlocked =
    overlays.settingsOpen ||
    overlays.filesOpen ||
    overlays.galleryOpen ||
    overlays.wizardOpen ||
    overlays.spriteArrangeMode ||
    timeline.multiSelectMode ||
    Boolean(timeline.deleteDialogMessageId) ||
    Boolean(timeline.peekPromptData);

  useChatTranscriptShortcuts({
    activeChatId,
    blocked: shortcutsBlocked,
    isStreaming: timeline.isStreaming,
    agentProcessing: timeline.agentProcessing,
    latestAssistantMessageForSwipes: timeline.latestAssistantMessageForSwipes,
    latestMessageForEdit: timeline.latestMessageForEdit,
    onSetActiveSwipe: handleSetActiveSwipe,
    onRegenerate: timeline.handleRegenerate,
  });

  useChatTtsAutoplay({
    chatId: activeChatId,
    mode: "conversation",
    messages: data.messages,
    characterMap,
    isStreaming: timeline.isStreaming,
  });

  const characterProfiles = useMemo(
    () =>
      data.chatCharIds
        .map((id) => characterMap.get(id))
        .filter((profile): profile is NonNullable<typeof profile> => Boolean(profile)),
    [characterMap, data.chatCharIds],
  );

  const musicDjContext = useMemo(
    () =>
      buildConversationMusicContext({
        chatName: data.chat?.name,
        chatMeta: data.chatMeta,
        characterNames: data.characterNames,
        characterProfiles,
        personaName: data.personaInfo?.name ?? null,
        personaProfile: data.personaInfo ?? null,
        messages: data.messages,
      }),
    [characterProfiles, data.characterNames, data.chat?.name, data.chatMeta, data.messages, data.personaInfo],
  );

  useEffect(() => {
    dispatchMusicPlaybackEvent({
      type: "context",
      query: musicDjContext?.query ?? null,
      intent: musicDjContext?.intent ?? null,
    });
  }, [musicDjContext]);

  const musicPickInFlightRef = useRef(false);
  useEffect(() => {
    const handlePickRequest = (event: Event) => {
      const blocked = (timeline.agentProcessing && !timeline.isStreaming) || musicPickInFlightRef.current;
      handleMusicAiPickRequest(event, {
        blocked,
        run: async (detail) => {
          musicPickInFlightRef.current = true;
          try {
            await timeline.handleRetryAgent("music-dj", {
              allowDuringGeneration: true,
              requestedMusicVolume: detail.volume,
            });
          } finally {
            musicPickInFlightRef.current = false;
          }
        },
      });
    };

    window.addEventListener(MUSIC_AI_PICK_REQUEST_EVENT, handlePickRequest);
    return () => window.removeEventListener(MUSIC_AI_PICK_REQUEST_EVENT, handlePickRequest);
  }, [timeline]);

  const cardCssMode =
    data.chatMeta.cardCssMode === "disabled" || data.chatMeta.cardCssMode === "exclusive"
      ? data.chatMeta.cardCssMode
      : "chat";

  const typingStyledCharacterIds = useMemo(() => {
    const styled = new Set<string>();
    if (cardCssMode !== "exclusive" || !data.allCharacters?.length || data.chatCharIds.length === 0) {
      return styled;
    }

    const rowById = new Map(data.allCharacters.map((row) => [row.id, row]));
    for (const charId of data.chatCharIds) {
      const row = rowById.get(charId);
      if (!row) continue;

      let parsed: Record<string, unknown>;
      try {
        parsed = typeof row.data === "string" ? (JSON.parse(row.data) as Record<string, unknown>) : row.data;
      } catch {
        continue;
      }

      const creatorNotes = typeof parsed.creator_notes === "string" ? parsed.creator_notes : "";
      if (!creatorNotes) continue;

      const { css: rawCss } = extractCreatorNotesCss(creatorNotes);
      if (!rawCss) continue;

      const filteredCss = filterCssByMode(rawCss, "conversation");
      if (filteredCss.trim() && cssTargetsTypingIndicator(filteredCss)) {
        styled.add(charId);
      }
    }

    return styled;
  }, [cardCssMode, data.allCharacters, data.chatCharIds]);

  const activeOriginScene = useMemo(
    () => activeSceneOfOrigin(data.chatMeta, data.chatList),
    [data.chatList, data.chatMeta],
  );

  const connectedChatId = data.chat?.connectedChatId ?? null;
  const handleSwitchChat = useMemo(() => {
    if (!connectedChatId) return undefined;
    return () => setActiveChatId(connectedChatId);
  }, [connectedChatId, setActiveChatId]);

  const messagesLoaded = data.messages !== undefined;
  const newChatDraft = useNewChatDraft({
    activeChatId,
    overlays,
    chatCharIds: data.chatCharIds,
    totalMessageCount: data.totalMessageCount,
    messagesLoaded,
  });

  const showResumeSetup = isAbandonedChatDraft({
    activeChatId,
    setupChatId: overlays.newChatSetupChatId,
    chatCharIds: data.chatCharIds,
    totalMessageCount: data.totalMessageCount,
    messagesLoaded,
    wizardOpen: overlays.wizardOpen,
  });

  return (
    <>
      <CreatorNotesCssInjector
        allCharacters={data.allCharacters}
        characterIds={data.chatCharIds}
        mode={cardCssMode}
        chatMode="conversation"
      />
      <ChatConversationSurface
        activeChatId={activeChatId}
        chat={data.chat}
        enabledAgentTypes={enabledAgentTypes}
        messages={data.messages}
        isLoading={data.isLoading}
        hasNextPage={data.hasNextPage}
        isFetchingNextPage={data.isFetchingNextPage}
        fetchNextPage={data.fetchNextPage}
        pageCount={data.pageCount}
        totalMessageCount={data.totalMessageCount}
        characterMap={characterMap}
        characterNames={data.characterNames}
        personaInfo={data.personaInfo}
        chatMeta={data.chatMeta}
        chatName={data.chat?.name}
        chatGroupId={data.chat?.groupId ?? null}
        chatCharIds={data.chatCharIds}
        allCharacters={data.allCharacters}
        typingStyledCharacterIds={typingStyledCharacterIds}
        onDelete={timeline.handleDelete}
        onRegenerate={timeline.handleRegenerate}
        onEdit={timeline.handleEdit}
        onEditAndResend={handleEditAndResend}
        onSetActiveSwipe={handleSetActiveSwipe}
        onPeekPrompt={timeline.handlePeekPrompt}
        onToggleHiddenFromAI={timeline.handleToggleHiddenFromAI}
        onBranch={timeline.handleBranch}
        onIllustrate={timeline.handleIllustrate}
        lastAssistantMessageId={timeline.lastAssistantMessageId}
        onOpenSettings={overlays.openSettings}
        onOpenFiles={overlays.openFiles}
        onOpenGallery={overlays.openGallery}
        multiSelectMode={timeline.multiSelectMode}
        selectedMessageIds={timeline.selectedMessageIds}
        onToggleSelectMessage={timeline.handleToggleSelectMessage}
        connectedChatName={data.connectedChatName}
        onSwitchChat={handleSwitchChat}
        activeOriginScene={activeOriginScene}
        onGoToScene={setActiveChatId}
        settingsOpen={overlays.settingsOpen}
        settingsDestination={overlays.pendingDiscoverySection}
        filesOpen={overlays.filesOpen}
        galleryOpen={overlays.galleryOpen}
        wizardOpen={overlays.wizardOpen}
        spriteArrangeMode={overlays.spriteArrangeMode}
        peekPromptData={timeline.peekPromptData}
        deleteDialogMessageId={timeline.deleteDialogMessageId}
        deleteDialogCanDeleteSwipe={timeline.deleteDialogCanDeleteSwipe}
        deleteDialogActiveSwipeIndex={timeline.deleteDialogActiveSwipeIndex}
        deleteDialogSwipeCount={timeline.deleteDialogSwipeCount}
        onCloseSettings={overlays.closeSettings}
        onCloseFiles={overlays.closeFiles}
        onCloseGallery={overlays.closeGallery}
        onWizardFinish={newChatDraft.finish}
        onWizardCancel={newChatDraft.cancel}
        onResumeSetup={showResumeSetup ? overlays.resumeSetup : undefined}
        onClosePeekPrompt={timeline.closePeekPrompt}
        onToggleSpriteArrange={overlays.toggleSpriteArrange}
        onResetSpritePlacements={spriteState.handleResetSpritePlacements}
        onSpriteSideChange={spriteState.handleSetSpritePosition}
        onDeleteConfirm={timeline.handleDeleteConfirm}
        onDeleteSwipe={timeline.handleDeleteSwipe}
        onDeleteMore={timeline.handleDeleteMore}
        onCloseDeleteDialog={timeline.closeDeleteDialog}
        onBulkDelete={timeline.handleBulkDelete}
        onCancelMultiSelect={timeline.handleCancelMultiSelect}
        onUnselectAllMessages={timeline.handleUnselectAllMessages}
        onSelectAllAboveSelection={timeline.handleSelectAllAboveSelection}
        onSelectAllBelowSelection={timeline.handleSelectAllBelowSelection}
      />
      {pendingNewChatMode && (
        <NewChatConnectionGate
          mode={pendingNewChatMode}
          onClose={() => useChatStore.getState().setPendingNewChatMode(null)}
        />
      )}
    </>
  );
}
