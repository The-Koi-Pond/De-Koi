import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, Loader2 } from "lucide-react";
import { getConversationStatus } from "../../../../../engine/modes/chat/autonomous/autonomous.service";
import { resolveConversationStatusMessagesEnabled } from "../../../../../engine/modes/chat/status/conversation-status-settings";
import { conversationSettingsApi, conversationSettingsKeys } from "../../../../../shared/api/conversation-settings-api";
import { storageApi } from "../../../../../shared/api/storage-api";
import { useDelayedLoading } from "../../../../../shared/hooks/use-delayed-loading";
import { useIsMobile } from "../../../../../shared/hooks/use-is-mobile";
import { usePageActivity } from "../../../../../shared/hooks/use-page-activity";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  CharacterPublicProfilePopover,
  invalidateCharacterCollectionQueries,
  resolveCharacterPublicProfile,
} from "../../../../catalog/characters/index";
import { useUpdateChatMetadata } from "../../../../catalog/chats/index";
import { useGenerate } from "../../../../runtime/generation/index";
import { ActiveWorldInfoModal } from "../../../../runtime/visuals/index";
import { MakeFromThisDialog } from "../../../shared/chat-ui/index";
import { SceneInProgressCard } from "../../../shared/scene-ui/SceneInProgressCard";
import {
  conversationTypingLabel,
  resolveConversationRegenerationDisplay,
  shouldShowConversationTypingIndicator,
} from "../../lib/conversation-streaming-draft";
import type { VoiceCallSendOptions } from "../../lib/voice-call-ports";
import { ConversationInput } from "../conversation-input";
import { ConversationMessage } from "../ConversationMessage";
import { VoiceCallOverlay } from "../VoiceCallOverlay";
import { ConversationHeaderBar } from "./ConversationHeaderBar";
import { ConversationMobileSheets } from "./ConversationMobileSheets";
import { DelayedStatusRow, TypingIndicatorRow, TypingWaitNote } from "./ConversationTypingIndicators";
import {
  formatWelcomeNames,
  getInactiveCharacterIdSet,
  prepareConversationItems,
  resolveConversationBackgroundStyle,
  resolveConversationCharacters,
  splitTypingParticipants,
} from "./conversation-view-helpers";
import type { ConversationViewProps, ProfilePopoverState } from "./types";
import { useConversationPartReveal } from "./use-conversation-part-reveal";
import { useConversationScroll } from "./use-conversation-scroll";

const STATUS_REFRESH_INTERVAL_MS = 60_000;

const ConversationAutonomousEffects = lazy(() =>
  import("../ConversationAutonomousEffects").then((module) => ({
    default: module.ConversationAutonomousEffects,
  })),
);

export function ConversationView({
  chatId,
  messages,
  isLoading,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  pageCount,
  totalMessageCount,
  characterMap,
  characterNames,
  personaInfo,
  chatMeta,
  chatName,
  chatGroupId,
  chatCharIds,
  allCharacters,
  typingStyledCharacterIds,
  onDelete,
  onRegenerate,
  onEdit,
  onEditAndResend,
  onSetActiveSwipe,
  onPeekPrompt,
  onToggleHiddenFromAI,
  onBranch,
  onSaveMomentSummary,
  onIllustrate,
  lastAssistantMessageId,
  onOpenSettings,
  onOpenFiles,
  onOpenGallery,
  multiSelectMode,
  selectedMessageIds,
  onToggleSelectMessage,
  connectedChatName,
  onSwitchChat,
  activeOriginScene,
  onGoToScene,
}: ConversationViewProps) {
  const qc = useQueryClient();
  const isPageActive = usePageActivity();
  const isMobile = useIsMobile();
  const updateMeta = useUpdateChatMetadata();
  const { generate: generateForCall } = useGenerate();

  const theme = useUIStore((s) => s.theme);
  const convoGradient = useUIStore((s) => s.convoGradient);
  const messageGrouping = useUIStore((s) => s.messageGrouping);
  const conversationMessageStyle = useUIStore((s) => s.conversationMessageStyle);
  const openCharacterDetail = useUIStore((s) => s.openCharacterDetail);

  const isStreamingGlobal = useChatStore((s) => s.isStreaming);
  const streamingChatId = useChatStore((s) => s.streamingChatId);
  const hasAbortController = useChatStore((s) => s.abortControllers.has(chatId));
  const streamBuffer = useChatStore((s) =>
    s.streamingChatId === chatId ? s.streamBuffer : (s.streamBuffers.get(chatId) ?? ""),
  );
  const thinkingBuffer = useChatStore((s) =>
    s.streamingChatId === chatId ? s.thinkingBuffer : (s.thinkingBuffers.get(chatId) ?? ""),
  );
  const regenerateMessageId = useChatStore(
    (s) => s.regenerateMessageIdByChatId.get(chatId) ?? (s.streamingChatId === chatId ? s.regenerateMessageId : null),
  );
  const streamingCharacterId = useChatStore(
    (s) => s.streamingCharacterIdByChatId.get(chatId) ?? (s.streamingChatId === chatId ? s.streamingCharacterId : null),
  );
  const typingCharacterName = useChatStore(
    (s) => s.perChatTyping.get(chatId) ?? (s.streamingChatId === chatId ? s.typingCharacterName : null),
  );
  const delayedCharacterInfo = useChatStore(
    (s) => s.perChatDelayed.get(chatId) ?? (s.streamingChatId === chatId ? s.delayedCharacterInfo : null),
  );
  const isRecordingVoiceNote = useChatStore((s) => s.voiceNoteRecordingChatIds.has(chatId));
  const generationPhaseStartedAt = useChatStore((s) => s.generationPhaseStartedAtByChatId.get(chatId) ?? null);

  const isChatStreaming = (isStreamingGlobal && streamingChatId === chatId) || hasAbortController;

  const [voiceCallChatId, setVoiceCallChatId] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [makeFromOpen, setMakeFromOpen] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [mobileWorldInfoOpen, setMobileWorldInfoOpen] = useState(false);
  const [profilePopover, setProfilePopover] = useState<ProfilePopoverState | null>(null);
  const [activeActionMessageId, setActiveActionMessageId] = useState<string | null>(null);

  const sheetContentRef = useRef<HTMLDivElement>(null);

  // Reset per-chat ephemeral overlays when switching chats.
  useEffect(() => {
    setVoiceCallChatId(null);
    setSummaryOpen(false);
    setMakeFromOpen(false);
    setProfilePopover(null);
    setActiveActionMessageId(null);
    setToolsSheetOpen(false);
    setMoreMenuOpen(false);
    setMobileWorldInfoOpen(false);
  }, [chatId]);

  // Dismiss message action bar on outside pointerdown.
  useEffect(() => {
    if (!activeActionMessageId) return;
    const selector = `[data-message-id="${CSS.escape(activeActionMessageId)}"]`;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(selector)) return;
      setActiveActionMessageId(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [activeActionMessageId]);

  // Close profile popover on Escape.
  useEffect(() => {
    if (!profilePopover) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProfilePopover(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [profilePopover]);

  // Periodic conversation status refresh while the page is active.
  useEffect(() => {
    if (!chatId || !isPageActive) return;

    let cancelled = false;
    const refreshStatus = () => {
      void getConversationStatus(storageApi, chatId)
        .then((result) => {
          if (!cancelled && result.persistedCharacterIds.length > 0) {
            invalidateCharacterCollectionQueries(qc);
          }
        })
        .catch(() => {
          /* status refresh is best-effort */
        });
    };

    refreshStatus();
    const interval = window.setInterval(refreshStatus, STATUS_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [chatId, isPageActive, qc]);

  const conversationSettingsQuery = useQuery({
    queryKey: conversationSettingsKeys.settings,
    queryFn: conversationSettingsApi.settings.get,
  });

  const autonomousEnabled = Boolean(chatMeta.autonomousMessages);
  const exchangesEnabled = Boolean(chatMeta.characterExchanges);
  const conversationStatusMessagesEnabled = resolveConversationStatusMessagesEnabled(
    chatMeta,
    conversationSettingsQuery.data?.statusMessagesEnabledByDefault === true,
  );
  const mountAutonomousEffects = autonomousEnabled || exchangesEnabled || conversationStatusMessagesEnabled;

  const backgroundStyle = useMemo(
    () => resolveConversationBackgroundStyle(theme, convoGradient),
    [theme, convoGradient],
  );

  const headerCharacters = useMemo(
    () => resolveConversationCharacters(chatCharIds, characterMap),
    [chatCharIds, characterMap],
  );

  const inactiveIds = useMemo(() => getInactiveCharacterIdSet(chatMeta), [chatMeta]);
  const activeChatCharIds = useMemo(() => chatCharIds.filter((id) => !inactiveIds.has(id)), [chatCharIds, inactiveIds]);
  const activeCharacters = useMemo(
    () => resolveConversationCharacters(activeChatCharIds, characterMap),
    [activeChatCharIds, characterMap],
  );
  const activeCharacterNames = useMemo(() => {
    if (activeCharacters.length > 0) return activeCharacters.map((c) => c.name);
    return characterNames;
  }, [activeCharacters, characterNames]);

  const callCharacter = useMemo(() => {
    const primaryId = chatCharIds[0];
    if (!primaryId) return null;
    return headerCharacters.find((c) => c.id === primaryId) ?? null;
  }, [chatCharIds, headerCharacters]);

  const voiceCallOpen = voiceCallChatId === chatId;

  const sendCallText = useCallback(
    async (text: string, options: VoiceCallSendOptions): Promise<boolean> => {
      const result = await generateForCall({
        chatId,
        connectionId: null,
        userMessage: text,
        ...(options.deliveryTags ? { voiceCallDeliveryTags: true } : {}),
      });
      return result !== false;
    },
    [chatId, generateForCall],
  );

  const summary = typeof chatMeta.summary === "string" ? chatMeta.summary : null;
  const summaryContextSize =
    typeof chatMeta.summaryContextSize === "number" && Number.isFinite(chatMeta.summaryContextSize)
      ? chatMeta.summaryContextSize
      : 50;

  const handleSummaryContextSizeChange = useCallback(
    (size: number) => {
      updateMeta.mutate({ id: chatId, summaryContextSize: size });
    },
    [chatId, updateMeta],
  );

  const handleOpenProfile = useCallback((characterId: string, anchorRect: DOMRect) => {
    setProfilePopover({ characterId, anchorRect });
  }, []);

  const {
    scrollContainerRef,
    transcriptWindow,
    showJumpToLatest,
    handleJumpToLatest,
    handleLoadOlder,
    handleShowNewer,
    scrollToBottomIfFollowing,
  } = useConversationScroll({
    chatId,
    messages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    pageCount,
    isStreaming: isChatStreaming,
    streamBuffer,
    thinkingBuffer,
  });

  const showTranscriptLoading = useDelayedLoading(isLoading);

  const renderedItems = useMemo(
    () =>
      prepareConversationItems(transcriptWindow.messages, {
        startIndex: transcriptWindow.startIndex,
        characterMap,
        messageGrouping,
        conversationMessageStyle,
      }),
    [characterMap, conversationMessageStyle, messageGrouping, transcriptWindow.messages, transcriptWindow.startIndex],
  );

  const { getVisiblePartCount } = useConversationPartReveal({
    chatId,
    items: renderedItems,
    isLoading,
    characterMap,
    onPartRevealed: scrollToBottomIfFollowing,
  });

  const typingParticipants = useMemo(
    () =>
      splitTypingParticipants({
        streamingCharacterId,
        typingCharacterName,
        activeChatCharIds,
        characterMap,
        characterNames: activeCharacterNames,
        typingStyledCharacterIds,
      }),
    [
      activeCharacterNames,
      activeChatCharIds,
      characterMap,
      streamingCharacterId,
      typingCharacterName,
      typingStyledCharacterIds,
    ],
  );

  const showTypingIndicator = shouldShowConversationTypingIndicator({
    isStreaming: isChatStreaming,
    hasDelayedCharacterInfo: Boolean(delayedCharacterInfo),
    messageStyle: conversationMessageStyle,
    activeCharacterCount: activeChatCharIds.length,
    hasSpecificTypingTarget: typingParticipants.hasSpecificTypingTarget,
  });

  const typingTargetId = regenerateMessageId ?? lastAssistantMessageId;
  const typingTargetItem = useMemo(
    () => (typingTargetId ? renderedItems.find((item) => item.message.id === typingTargetId) : undefined),
    [renderedItems, typingTargetId],
  );

  const inlineTypingNames = useMemo(() => {
    if (typingParticipants.plainNames) return typingParticipants.plainNames;
    if (typingParticipants.styledRows.length === 1) return typingParticipants.styledRows[0]!.name;
    if (typingParticipants.styledRows.length > 1) {
      return typingParticipants.styledRows.map((row) => row.name).join(", ");
    }
    return "Character";
  }, [typingParticipants.plainNames, typingParticipants.styledRows]);

  const typingLabelInMessage =
    showTypingIndicator &&
    typingTargetItem &&
    (regenerateMessageId != null || !typingTargetItem.displayMessage.content.trim())
      ? conversationTypingLabel(inlineTypingNames, isRecordingVoiceNote)
      : undefined;

  const showDelayedIndicator = Boolean(delayedCharacterInfo && isChatStreaming && !streamBuffer && !thinkingBuffer);
  const showStandaloneTyping = showTypingIndicator && !typingLabelInMessage;

  const activeProfileData = useMemo(() => {
    if (!profilePopover) return null;
    const record = allCharacters?.find((c) => c.id === profilePopover.characterId);
    const mapEntry = characterMap.get(profilePopover.characterId);
    const profile = resolveCharacterPublicProfile({
      id: profilePopover.characterId,
      data: record?.data ?? (mapEntry ? { name: mapEntry.name, description: mapEntry.description } : undefined),
      comment: record?.comment,
    });
    return {
      profile,
      avatarUrl: mapEntry?.conversationAvatarSrc ?? mapEntry?.avatarUrl ?? record?.avatarPath ?? null,
      avatarFilePath: mapEntry?.avatarFilePath ?? record?.avatarFilePath ?? null,
      avatarFilename: mapEntry?.avatarFilename ?? record?.avatarFilename ?? null,
      avatarCrop: mapEntry?.avatarCrop,
    };
  }, [allCharacters, characterMap, profilePopover]);

  const groupResponseOrder = typeof chatMeta.groupResponseOrder === "string" ? chatMeta.groupResponseOrder : undefined;

  const showOlderButton = hasNextPage || transcriptWindow.hiddenBeforeCount > 0;
  const showWelcome = !isLoading && !hasNextPage && messages?.length === 0;

  return (
    <div
      className="mari-chat-area mari-card-css relative flex flex-1 flex-col overflow-hidden"
      data-chat-mode="conversation"
      style={{ ...backgroundStyle, isolation: "isolate" }}
    >
      {mountAutonomousEffects && (
        <Suspense fallback={null}>
          <ConversationAutonomousEffects
            key={chatId}
            chatId={chatId}
            messages={messages}
            characterMap={characterMap}
            autonomousEnabled={autonomousEnabled}
            exchangesEnabled={exchangesEnabled}
            conversationStatusMessagesEnabled={conversationStatusMessagesEnabled}
          />
        </Suspense>
      )}

      <ConversationMobileSheets
        chatId={chatId}
        chatName={chatName}
        chatGroupId={chatGroupId}
        callCharacter={callCharacter}
        summary={summary}
        summaryContextSize={summaryContextSize}
        totalMessageCount={totalMessageCount}
        isMobile={isMobile}
        toolsSheetOpen={toolsSheetOpen}
        moreMenuOpen={moreMenuOpen}
        summaryOpen={summaryOpen}
        sheetContentRef={sheetContentRef}
        onSetToolsSheetOpen={setToolsSheetOpen}
        onSetMoreMenuOpen={setMoreMenuOpen}
        onSetSummaryOpen={setSummaryOpen}
        onSummaryContextSizeChange={handleSummaryContextSizeChange}
        onOpenWorldInfo={() => setMobileWorldInfoOpen(true)}
        onStartVoiceCall={() => setVoiceCallChatId(chatId)}
        onOpenMakeFrom={() => setMakeFromOpen(true)}
        onOpenGallery={onOpenGallery}
        onOpenFiles={onOpenFiles}
        onOpenSettings={onOpenSettings}
      />

      <div ref={sheetContentRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollContainerRef}
          className="mari-messages-scroll relative flex-1 overflow-y-auto overflow-x-hidden [overflow-anchor:auto]"
        >
          <ConversationHeaderBar
            chatId={chatId}
            chatName={chatName}
            chatGroupId={chatGroupId}
            characters={headerCharacters}
            callCharacter={callCharacter}
            summary={summary}
            summaryContextSize={summaryContextSize}
            totalMessageCount={totalMessageCount}
            summaryOpen={summaryOpen}
            isMobile={isMobile}
            connectedChatName={connectedChatName}
            onOpenProfile={handleOpenProfile}
            onToggleSummary={() => setSummaryOpen((open) => !open)}
            onCloseSummary={() => setSummaryOpen(false)}
            onSummaryContextSizeChange={handleSummaryContextSizeChange}
            onStartVoiceCall={() => setVoiceCallChatId(chatId)}
            onOpenMakeFrom={() => setMakeFromOpen(true)}
            onOpenGallery={onOpenGallery}
            onOpenFiles={onOpenFiles}
            onSwitchChat={onSwitchChat}
            onOpenSettings={onOpenSettings}
          />

          <div className="mx-auto flex w-full max-w-4xl flex-col px-2 pb-4 pt-2 sm:px-4">
            {showOlderButton && (
              <div className="my-2 flex justify-center">
                <button
                  type="button"
                  disabled={isFetchingNextPage}
                  onClick={handleLoadOlder}
                  className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--background)]/75 px-3.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] backdrop-blur-md transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  {isFetchingNextPage && <Loader2 size="0.75rem" className="animate-spin" />}
                  {transcriptWindow.hiddenBeforeCount > 0 ? "Older Messages" : "Load More"}
                </button>
              </div>
            )}

            {showTranscriptLoading && (
              <div role="status" aria-label="Loading conversation" className="flex flex-col gap-3 px-2 py-6">
                <div className="flex items-start gap-2.5">
                  <div className="shimmer h-8 w-8 shrink-0 rounded-full" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="shimmer h-3 w-24 rounded" />
                    <div className="shimmer h-14 w-3/4 max-w-md rounded-xl" />
                  </div>
                </div>
                <div className="flex justify-end">
                  <div className="shimmer h-10 w-1/2 max-w-xs rounded-xl" />
                </div>
                <div className="flex items-start gap-2.5">
                  <div className="shimmer h-8 w-8 shrink-0 rounded-full" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <div className="shimmer h-3 w-28 rounded" />
                    <div className="shimmer h-16 w-4/5 max-w-lg rounded-xl" />
                  </div>
                </div>
              </div>
            )}

            {showWelcome && (
              <div className="py-12 text-center text-sm text-[var(--muted-foreground)]">
                This is the start of your conversation with {formatWelcomeNames(activeCharacterNames)}. Say hi!
              </div>
            )}

            {renderedItems.map((item) => {
              const isRegenerating = isChatStreaming && regenerateMessageId === item.message.id;
              const isMessageStreaming =
                isChatStreaming &&
                (isRegenerating || (regenerateMessageId == null && item.message.id === lastAssistantMessageId));

              const regenDisplay = resolveConversationRegenerationDisplay({
                isRegenerating,
                savedMessageContent: item.displayMessage.content,
                savedContentParts: item.contentParts,
              });

              const renderedMessage =
                regenDisplay.messageContent === item.displayMessage.content
                  ? item.displayMessage
                  : { ...item.displayMessage, content: regenDisplay.messageContent };

              const partCount = regenDisplay.contentParts?.length ?? 1;
              const visiblePartCount = getVisiblePartCount(item.message.id, partCount);

              return (
                <div key={item.message.id}>
                  {item.showDaySeparator && item.dayLabel && (
                    <div className="my-3 flex items-center gap-3 px-2">
                      <div className="h-px flex-1 bg-[var(--border)]/60" />
                      <span className="text-[11px] font-medium text-[var(--muted-foreground)]">{item.dayLabel}</span>
                      <div className="h-px flex-1 bg-[var(--border)]/60" />
                    </div>
                  )}
                  <ConversationMessage
                    message={renderedMessage}
                    originalContent={item.originalContent}
                    contentParts={regenDisplay.contentParts}
                    visiblePartCount={visiblePartCount}
                    isStreaming={isMessageStreaming}
                    isGrouped={item.isGrouped}
                    bubbleGroupPosition={item.bubbleGroupPosition}
                    actionsActive={activeActionMessageId === item.message.id}
                    onActiveActionMessageChange={setActiveActionMessageId}
                    isLastAssistantMessage={item.message.id === lastAssistantMessageId}
                    characterMap={characterMap}
                    personaInfo={personaInfo}
                    chatCharacterIds={chatCharIds}
                    messageIndex={item.orderIndex + 1}
                    messageOrderIndex={item.orderIndex}
                    multiSelectMode={multiSelectMode}
                    isSelected={selectedMessageIds?.has(item.message.id)}
                    onToggleSelect={onToggleSelectMessage}
                    messageStyle={conversationMessageStyle}
                    typingLabel={item.message.id === typingTargetId ? typingLabelInMessage : undefined}
                    onDelete={onDelete}
                    onRegenerate={onRegenerate}
                    onEdit={onEdit}
                    onEditAndResend={onEditAndResend}
                    onSetActiveSwipe={onSetActiveSwipe}
                    onPeekPrompt={onPeekPrompt}
                    onToggleHiddenFromAI={onToggleHiddenFromAI}
                    onBranch={onBranch}
                    onOpenCharacterProfile={handleOpenProfile}
                    onSaveMomentSummary={onSaveMomentSummary}
                    onIllustrateMoment={onIllustrate}
                  />
                </div>
              );
            })}

            {transcriptWindow.hiddenAfterCount > 0 && (
              <div className="my-2 flex justify-center">
                <button
                  type="button"
                  onClick={handleShowNewer}
                  className="rounded-full border border-[var(--border)] bg-[var(--background)]/75 px-3.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] backdrop-blur-md transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  Newer Messages
                </button>
              </div>
            )}

            {showDelayedIndicator && delayedCharacterInfo && (
              <DelayedStatusRow name={delayedCharacterInfo.name} status={delayedCharacterInfo.status} />
            )}

            {showStandaloneTyping && (
              <div className="mt-1 flex flex-col">
                {typingParticipants.plainNames && (
                  <TypingIndicatorRow names={typingParticipants.plainNames} recordingVoiceNote={isRecordingVoiceNote} />
                )}
                {typingParticipants.styledRows.map((participant) => (
                  <TypingIndicatorRow
                    key={participant.id}
                    names={participant.name}
                    recordingVoiceNote={isRecordingVoiceNote}
                    cardCssId={participant.id}
                  />
                ))}
                <TypingWaitNote startedAt={generationPhaseStartedAt} />
              </div>
            )}

            {activeOriginScene && onGoToScene && (
              <SceneInProgressCard
                sceneName={activeOriginScene.name}
                onGoToScene={() => onGoToScene(activeOriginScene.chatId)}
              />
            )}
          </div>
        </div>

        {showJumpToLatest && (
          <div className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center px-4 sm:bottom-24">
            <button
              type="button"
              onClick={handleJumpToLatest}
              aria-label="Jump to latest messages"
              className={cn(
                "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-lg backdrop-blur-md transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]",
                isChatStreaming
                  ? "border-[var(--primary)]/50 bg-[var(--card)]/95 text-[var(--foreground)] hover:border-[var(--primary)] hover:bg-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--card)]/90 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <ArrowDown size="0.8rem" className={isChatStreaming ? "text-[var(--primary)]" : undefined} aria-hidden />
              <span>{isChatStreaming ? "New reply · Jump to latest" : "Jump to latest"}</span>
            </button>
          </div>
        )}

        <ConversationInput
          key={chatId}
          characterNames={activeCharacterNames}
          groupResponseOrder={activeChatCharIds.length > 1 ? groupResponseOrder : undefined}
          chatCharacters={activeChatCharIds.length > 1 ? activeCharacters : undefined}
          onPeekPrompt={onPeekPrompt}
        />
      </div>

      {voiceCallOpen && callCharacter && (
        <VoiceCallOverlay
          chatId={chatId}
          character={callCharacter}
          sendText={sendCallText}
          onClose={() => setVoiceCallChatId(null)}
        />
      )}

      {profilePopover && activeProfileData && (
        <CharacterPublicProfilePopover
          profile={activeProfileData.profile}
          avatarUrl={activeProfileData.avatarUrl}
          avatarFilePath={activeProfileData.avatarFilePath}
          avatarFilename={activeProfileData.avatarFilename}
          avatarCrop={activeProfileData.avatarCrop}
          anchorRect={profilePopover.anchorRect}
          onClose={() => setProfilePopover(null)}
          onOpenFullProfile={() => {
            const targetId = profilePopover.characterId;
            setProfilePopover(null);
            openCharacterDetail(targetId);
          }}
        />
      )}

      <MakeFromThisDialog
        open={makeFromOpen}
        onClose={() => setMakeFromOpen(false)}
        source={{
          id: chatId,
          mode: "conversation",
          characterIds: chatCharIds,
          linked: Boolean(onSwitchChat),
        }}
      />

      <ActiveWorldInfoModal chatId={chatId} open={mobileWorldInfoOpen} onClose={() => setMobileWorldInfoOpen(false)} />
    </div>
  );
}
