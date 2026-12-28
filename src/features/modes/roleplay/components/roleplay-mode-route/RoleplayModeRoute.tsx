import { useCallback, useEffect, useMemo, useRef } from "react";
import "../../../../../styles/globals/06-chat-mode-themes.css";
import { BUILT_IN_AGENT_IDS, enabledChatAgentIds } from "../../../../../engine/contracts/types/agent";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useRoleplayEncounterStore } from "../../../../../shared/stores/roleplay-encounter.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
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
  useNewChatDraft,
  useSpriteMetadataState,
  type MessageWithSwipes,
} from "../../../shared/chat-ui/index";
import { activeSceneOfOrigin } from "../../../shared/scene-ui/SceneInProgressCard";
import { useRoleplayEncounter } from "../../encounter/hooks/use-roleplay-encounter";
import { useAgentInjectionReview } from "../../hooks/use-agent-injection-review";
import { useRoleplayScene } from "../../hooks/use-roleplay-scene";
import { useRoleplaySceneBackgrounds } from "../../hooks/use-roleplay-scene-backgrounds";
import { useRoleplaySceneSound } from "../../hooks/use-roleplay-scene-sound";
import { useRoleplayTranscriptScroll } from "../../hooks/use-roleplay-transcript-scroll";
import { AgentInjectionReviewModal } from "../AgentInjectionReviewModal";
import { ChatRoleplaySurface, type RoleplaySceneControls } from "../roleplay-surface";
import { filterSpriteOverlayOwnerKeys, useRoleplayExpressionAvatars } from "./expression-avatars";
import { useRoleplayMusicDj } from "./use-roleplay-music-dj";

const DEFAULT_SUMMARY_CONTEXT_SIZE = 50;
const SPRITE_MESSAGE_PAYLOAD_WINDOW = 40;

function metadataString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

interface RoleplayModeRouteProps {
  activeChatId: string;
  fallbackChatMode?: "roleplay";
}

export function RoleplayModeRoute({ activeChatId, fallbackChatMode = "roleplay" }: RoleplayModeRouteProps) {
  const messagesPerPage = useUIStore((state) => state.messagesPerPage);
  const weatherEffects = useUIStore((state) => state.weatherEffects);
  const centerCompact = useUIStore((state) => state.centerCompact);
  const pendingNewChatMode = useChatStore((state) => state.pendingNewChatMode);
  const setActiveChatId = useChatStore((state) => state.setActiveChatId);
  const encounterShown = useRoleplayEncounterStore((state) => state.encounter?.chatId === activeChatId);

  const overlays = useChatOverlays(activeChatId);
  const data = useChatSurfaceData({
    activeChatId,
    messagePageSize: messagesPerPage,
    fallbackChatMode,
    personaFallback: "active-persona",
  });
  const { chatBackground, updateMeta } = useChatMetadataSync({
    chat: data.chat,
    chatMeta: data.chatMeta,
    messages: data.messages,
    messagePageCount: data.pageCount,
  });

  const enabledAgentTypes = useMemo(() => {
    const ids = enabledChatAgentIds(data.chatMeta, fallbackChatMode);
    const set = new Set<string>();
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) set.add(trimmed);
    }
    return set;
  }, [data.chatMeta, fallbackChatMode]);

  const agentsUiEnabled = enabledAgentTypes.size > 0;
  const expressionAgentEnabled = enabledAgentTypes.has("expression");
  const encountersEnabled = enabledAgentTypes.has(BUILT_IN_AGENT_IDS.COMBAT);

  const timeline = useChatTimelineActions({
    activeChatId,
    messages: data.messages,
    messageIdByOrderIndex: data.messageIdByOrderIndex,
    enabledAgentTypes,
    refreshWorldStateOnTimelineChange: agentsUiEnabled,
  });

  // Preserve the previous non-undefined message snapshot for the active chat while queries refetch.
  const cachedMessagesRef = useRef<{ chatId: string; messages: MessageWithSwipes[] } | null>(null);
  if (data.messages !== undefined) {
    cachedMessagesRef.current = { chatId: activeChatId, messages: data.messages };
  }
  const isRenderingCachedMessages = data.messages === undefined && cachedMessagesRef.current?.chatId === activeChatId;
  const renderMessages = isRenderingCachedMessages ? cachedMessagesRef.current?.messages : data.messages;

  // Animate messages only on the first populated render for each chat.
  const hasAnimatedRef = useRef(false);
  const animatedChatIdRef = useRef(activeChatId);
  if (animatedChatIdRef.current !== activeChatId) {
    animatedChatIdRef.current = activeChatId;
    hasAnimatedRef.current = false;
  }
  const shouldAnimateMessages = !hasAnimatedRef.current;
  useEffect(() => {
    if (renderMessages?.length) {
      hasAnimatedRef.current = true;
    }
  }, [activeChatId, renderMessages?.length]);

  const summaryContextSize = (data.chatMeta.summaryContextSize as number) ?? DEFAULT_SUMMARY_CONTEXT_SIZE;
  const handleSummaryContextSizeChange = useCallback(
    (size: number) => {
      if (!data.chat?.id) return;
      updateMeta.mutate({ id: data.chat.id, summaryContextSize: size });
    },
    [data.chat?.id, updateMeta],
  );

  const shortcutsBlocked =
    overlays.settingsOpen ||
    overlays.filesOpen ||
    overlays.galleryOpen ||
    overlays.wizardOpen ||
    overlays.spriteArrangeMode ||
    timeline.multiSelectMode ||
    Boolean(timeline.deleteDialogMessageId) ||
    Boolean(timeline.peekPromptData) ||
    encounterShown;

  const { scrollRef, messagesEndRef, handleLoadMore } = useRoleplayTranscriptScroll({
    activeChatId,
    messages: renderMessages,
    pageCount: data.pageCount,
    hasNextPage: data.hasNextPage,
    isFetchingNextPage: data.isFetchingNextPage,
    fetchNextPage: data.fetchNextPage,
    isStreaming: timeline.isStreaming,
    totalMessageCount: data.totalMessageCount,
    messageOffset: data.messageOffset,
    messageIdByOrderIndex: data.messageIdByOrderIndex,
  });

  useChatTranscriptShortcuts({
    activeChatId,
    blocked: shortcutsBlocked,
    isStreaming: timeline.isStreaming,
    agentProcessing: timeline.agentProcessing,
    latestAssistantMessageForSwipes: timeline.latestAssistantMessageForSwipes,
    latestMessageForEdit: timeline.latestMessageForEdit,
    touchSurfaceRef: scrollRef,
    onSetActiveSwipe: timeline.handleSetActiveSwipe,
    onRegenerate: timeline.handleRegenerate,
  });

  useChatTtsAutoplay({
    chatId: activeChatId,
    mode: "roleplay",
    messages: renderMessages,
    characterMap: data.characterMap,
    isStreaming: timeline.isStreaming,
  });

  const sceneText = typeof data.chatMeta.sceneDescription === "string" ? data.chatMeta.sceneDescription : "";
  useRoleplaySceneSound({
    chatId: activeChatId,
    messages: renderMessages,
    isStreaming: timeline.isStreaming,
    sceneText,
  });

  const isRoleplay = data.chatMode === "roleplay";
  useRoleplaySceneBackgrounds({
    enabled: isRoleplay,
    chatId: activeChatId,
    chatMeta: data.chatMeta,
    chatCharacterIds: data.chatCharIds,
    characterRows: data.allCharacters,
    messages: renderMessages,
    isStreaming: timeline.isStreaming,
    updateMeta,
  });

  useRoleplayMusicDj({
    chatMode: data.chatMode,
    chatName: data.chat?.name,
    chatMeta: data.chatMeta,
    chatCharIds: data.chatCharIds,
    characterMap: data.characterMap,
    characterNames: data.characterNames,
    personaInfo: data.personaInfo,
    messages: renderMessages,
    enabledAgentTypes,
    agentProcessing: timeline.agentProcessing,
    isStreaming: timeline.isStreaming,
    onRetryAgent: timeline.handleRetryAgent,
  });

  const spriteState = useSpriteMetadataState({
    chat: data.chat,
    chatMeta: data.chatMeta,
    messages: renderMessages,
  });

  const msgPayload = useMemo(
    () =>
      (renderMessages ?? []).slice(-SPRITE_MESSAGE_PAYLOAD_WINDOW).map((message) => ({
        role: message.role,
        characterId: message.characterId,
        content: message.content,
      })),
    [renderMessages],
  );

  const spriteOverlayOwnerKeys = useMemo(
    () =>
      filterSpriteOverlayOwnerKeys({
        spriteCharacterIds: spriteState.spriteCharacterIds,
        chatCharIds: data.chatCharIds,
        personaId: data.chat?.personaId,
      }),
    [data.chat?.personaId, data.chatCharIds, spriteState.spriteCharacterIds],
  );

  const expressionAvatarsEnabled =
    isRoleplay &&
    data.chatMeta.expressionAvatarsEnabled === true &&
    expressionAgentEnabled &&
    (data.chatCharIds.length > 0 || Boolean(data.personaInfo?.id));

  const expressionAvatarResolver = useRoleplayExpressionAvatars({
    enabled: expressionAvatarsEnabled,
    chatCharIds: data.chatCharIds,
    personaId: data.personaInfo?.id,
    personaName: data.personaInfo?.name,
    spriteOverlayOwnerKeys,
    characterMap: data.characterMap,
    spriteExpressions: spriteState.spriteExpressions,
  });

  const encounter = useRoleplayEncounter();
  const handleOpenEncounterSetup = useCallback(() => encounter.openSetup(activeChatId), [activeChatId, encounter]);

  const {
    request: injectionReviewRequest,
    drafts: injectionReviewDrafts,
    onDraftChange: handleInjectionDraftChange,
    onContinue: handleInjectionContinue,
    onClose: handleInjectionClose,
  } = useAgentInjectionReview();

  const { concludeScene, discardScene, reopenScene, forkScene, isForking } = useRoleplayScene();

  const groupChatMode = data.chatCharIds.length > 1 ? metadataString(data.chatMeta.groupChatMode, "merged") : undefined;

  const sceneOriginChatId =
    typeof data.chatMeta.sceneOriginChatId === "string" ? data.chatMeta.sceneOriginChatId.trim() : "";
  const isActiveScene = data.chatMeta.sceneStatus === "active";
  const isSceneChat = isActiveScene || Boolean(sceneOriginChatId);

  const sceneControls = useMemo<RoleplaySceneControls | undefined>(() => {
    if (!isSceneChat) return undefined;
    return {
      ...(sceneOriginChatId ? { onBackToOrigin: () => setActiveChatId(sceneOriginChatId) } : {}),
      onConclude: () => concludeScene(activeChatId),
      onDiscard: () => discardScene(activeChatId),
      onConvert: () => forkScene(activeChatId, "convert"),
      onReopen: () => reopenScene(activeChatId),
      isForking,
    };
  }, [
    activeChatId,
    concludeScene,
    discardScene,
    forkScene,
    isForking,
    isSceneChat,
    reopenScene,
    sceneOriginChatId,
    setActiveChatId,
  ]);

  const handleCloneSceneFromHere = useCallback(
    (messageId: string) => {
      if (isForking || timeline.isStreaming) return;
      void forkScene(activeChatId, "clone", { upToMessageId: messageId });
    },
    [activeChatId, forkScene, isForking, timeline.isStreaming],
  );

  const activeOriginScene = useMemo(
    () => activeSceneOfOrigin(data.chatMeta, data.chatList),
    [data.chatList, data.chatMeta],
  );

  const messagesLoaded = renderMessages !== undefined;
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

  const cardCssMode =
    data.chatMeta.cardCssMode === "disabled" || data.chatMeta.cardCssMode === "exclusive"
      ? data.chatMeta.cardCssMode
      : "chat";

  return (
    <>
      <CreatorNotesCssInjector
        allCharacters={data.allCharacters}
        characterIds={data.chatCharIds}
        mode={cardCssMode}
        chatMode="roleplay"
      />
      <ChatRoleplaySurface
        activeChatId={activeChatId}
        chat={data.chat}
        allChats={data.chatList}
        chatMeta={data.chatMeta}
        chatMode={data.chatMode}
        isRoleplay={isRoleplay}
        centerCompact={centerCompact}
        chatBackground={chatBackground}
        weatherEffects={weatherEffects}
        agentsUiEnabled={agentsUiEnabled}
        expressionAgentEnabled={expressionAgentEnabled}
        expressionAvatarsEnabled={expressionAvatarsEnabled}
        expressionAvatarResolver={expressionAvatarResolver}
        encountersEnabled={encountersEnabled}
        encounterShown={encounterShown}
        spritePosition={spriteState.spritePosition}
        spriteCharacterIds={spriteOverlayOwnerKeys}
        spriteDisplayModes={spriteState.spriteDisplayModes}
        spriteExpressions={spriteState.spriteExpressions}
        spritePlacements={spriteState.spritePlacements}
        spriteScale={spriteState.spriteScale}
        spriteOpacity={spriteState.spriteOpacity}
        spriteArrangeMode={overlays.spriteArrangeMode}
        enabledAgentTypes={enabledAgentTypes}
        chatCharIds={data.chatCharIds}
        allCharacters={data.allCharacters}
        characterMap={data.characterMap}
        characterNames={data.characterNames}
        personaInfo={data.personaInfo}
        messages={renderMessages}
        msgPayload={msgPayload}
        isLoading={data.isLoading && !isRenderingCachedMessages}
        hasNextPage={data.hasNextPage}
        isFetchingNextPage={data.isFetchingNextPage}
        isStreaming={timeline.isStreaming}
        regenerateMessageId={timeline.regenerateMessageId}
        shouldAnimateMessages={shouldAnimateMessages}
        summaryContextSize={summaryContextSize}
        totalMessageCount={data.totalMessageCount}
        lastAssistantMessageId={timeline.lastAssistantMessageId}
        settingsOpen={overlays.settingsOpen}
        settingsDestination={overlays.pendingDiscoverySection}
        filesOpen={overlays.filesOpen}
        galleryOpen={overlays.galleryOpen}
        wizardOpen={overlays.wizardOpen}
        peekPromptData={timeline.peekPromptData}
        deleteDialogMessageId={timeline.deleteDialogMessageId}
        deleteDialogCanDeleteSwipe={timeline.deleteDialogCanDeleteSwipe}
        deleteDialogActiveSwipeIndex={timeline.deleteDialogActiveSwipeIndex}
        deleteDialogSwipeCount={timeline.deleteDialogSwipeCount}
        multiSelectMode={timeline.multiSelectMode}
        selectedMessageIds={timeline.selectedMessageIds}
        groupChatMode={groupChatMode}
        scrollRef={scrollRef}
        messagesEndRef={messagesEndRef}
        onLoadMore={handleLoadMore}
        onDelete={timeline.handleDelete}
        onRegenerate={timeline.handleRegenerate}
        onEdit={timeline.handleEdit}
        onSetActiveSwipe={timeline.handleSetActiveSwipe}
        onToggleConversationStart={timeline.handleToggleConversationStart}
        onToggleHiddenFromAI={timeline.handleToggleHiddenFromAI}
        onPeekPrompt={timeline.handlePeekPrompt}
        onBranch={isSceneChat ? undefined : timeline.handleBranch}
        onCloneSceneFromHere={isActiveScene ? handleCloneSceneFromHere : undefined}
        isCloneSceneFromHereDisabled={isForking || timeline.isStreaming}
        onToggleSelectMessage={timeline.handleToggleSelectMessage}
        onSummaryContextSizeChange={handleSummaryContextSizeChange}
        onRerunTrackers={timeline.handleRerunTrackers}
        onRerunSingleTracker={timeline.handleRerunSingleTracker}
        onRetryFailedAgents={timeline.handleRetryFailedAgents}
        onRetryAgent={timeline.handleRetryAgent}
        onOpenEncounterSetup={handleOpenEncounterSetup}
        sceneControls={sceneControls}
        activeOriginScene={activeOriginScene}
        onGoToScene={setActiveChatId}
        onOpenSettings={overlays.openSettings}
        onOpenFiles={overlays.openFiles}
        onOpenGallery={overlays.openGallery}
        onCloseSettings={overlays.closeSettings}
        onCloseFiles={overlays.closeFiles}
        onCloseGallery={overlays.closeGallery}
        onIllustrate={timeline.handleIllustrate}
        onWizardFinish={newChatDraft.finish}
        onWizardCancel={newChatDraft.cancel}
        onResumeSetup={showResumeSetup ? overlays.resumeSetup : undefined}
        onClosePeekPrompt={timeline.closePeekPrompt}
        onResetSpritePlacements={spriteState.handleResetSpritePlacements}
        onSpriteSideChange={spriteState.handleSetSpritePosition}
        onToggleSpriteArrange={overlays.toggleSpriteArrange}
        onExpressionChange={spriteState.handleExpressionChange}
        onSpritePlacementChange={spriteState.handleSpritePlacementChange}
        onDeleteConfirm={timeline.handleDeleteConfirm}
        onDeleteSwipe={timeline.handleDeleteSwipe}
        onDeleteMore={timeline.handleDeleteMore}
        onCloseDeleteDialog={timeline.closeDeleteDialog}
        onBulkDelete={timeline.handleBulkDelete}
        onCancelMultiSelect={timeline.handleCancelMultiSelect}
        onUnselectAllMessages={timeline.handleUnselectAllMessages}
        onSelectAllAboveSelection={timeline.handleSelectAllAboveSelection}
        onSelectAllBelowSelection={timeline.handleSelectAllBelowSelection}
        isGrouped={timeline.isGrouped}
      />
      {injectionReviewRequest && (
        <AgentInjectionReviewModal
          request={injectionReviewRequest}
          drafts={injectionReviewDrafts}
          onDraftChange={handleInjectionDraftChange}
          onContinue={handleInjectionContinue}
          onClose={handleInjectionClose}
        />
      )}
      {pendingNewChatMode && (
        <NewChatConnectionGate
          mode={pendingNewChatMode}
          onClose={() => useChatStore.getState().setPendingNewChatMode(null)}
        />
      )}
    </>
  );
}
