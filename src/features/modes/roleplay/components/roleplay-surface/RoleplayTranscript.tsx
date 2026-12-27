import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type RefObject,
} from "react";
import { ArrowDown, ChevronDown, ChevronUp, Loader2, Sparkles } from "lucide-react";
import { useDelayedLoading } from "../../../../../shared/hooks/use-delayed-loading";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import {
  ChatMessage,
  getTranscriptRenderWindow,
  readTranscriptScrollMetrics,
  SLOW_REPLY_HINT,
  TRANSCRIPT_RENDER_WINDOW_STEP,
  transcriptScrollTopAfterBottomInsetGrowth,
  useJumpToMessage,
  useReplyWait,
  type CharacterMap,
  type ExpressionAvatarResolver,
  type MessageSelectionToggle,
  type MessageWithSwipes,
  type PeekPromptOptions,
  type PersonaInfo,
  type RegenerateOptions,
  type SaveMomentSource,
} from "../../../shared/chat-ui/index";
import { SceneInProgressCard } from "../../../shared/scene-ui/SceneInProgressCard";
import { CyoaChoices } from "../CyoaChoices";

function parseMessageExtraRecord(extra: unknown): Record<string, unknown> {
  if (!extra) return {};
  if (typeof extra === "string") {
    try {
      const parsed = JSON.parse(extra);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {};
}

function isHiddenFromUser(message: MessageWithSwipes): boolean {
  return parseMessageExtraRecord(message.extra).hiddenFromUser === true;
}

function formatCharacterNameList(names: string[]): string {
  const cleaned = names.map((name) => name.trim()).filter(Boolean);
  if (cleaned.length === 0) return "your characters";
  if (cleaned.length === 1) return cleaned[0]!;
  if (cleaned.length === 2) return `${cleaned[0]} & ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join(", ")} & ${cleaned[cleaned.length - 1]}`;
}

function RoleplayStartHint({ characterNames }: { characterNames: string[] }) {
  const castLabel = formatCharacterNameList(characterNames);
  return (
    <div className="mx-auto my-auto flex max-w-md flex-col items-center gap-2 px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)]/80 text-[var(--primary)] shadow-sm backdrop-blur-md">
        <Sparkles size="1.125rem" aria-hidden="true" />
      </div>
      <p className="text-sm font-semibold text-[var(--foreground)]">Begin your scene with {castLabel}</p>
      <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
        Send a message below to start the roleplay, or open Chat Settings to customize the scene.
      </p>
    </div>
  );
}

function RegeneratingMessageContent({
  activeChatId,
  message,
  ...rest
}: {
  activeChatId: string;
  message: MessageWithSwipes;
} & Omit<ComponentProps<typeof ChatMessage>, "message" | "isStreaming">) {
  const streamBuffer = useChatStore((state) => state.streamBuffers.get(activeChatId) ?? state.streamBuffer);
  const thinkingBuffer = useChatStore((state) => state.thinkingBuffers.get(activeChatId) ?? state.thinkingBuffer);

  const liveMessage = useMemo<MessageWithSwipes>(() => {
    const existingExtra = parseMessageExtraRecord(message.extra);
    return {
      ...message,
      content: streamBuffer,
      extra: {
        ...existingExtra,
        attachments: null,
        ...(thinkingBuffer ? { thinking: thinkingBuffer } : {}),
      } as MessageWithSwipes["extra"],
    };
  }, [message, streamBuffer, thinkingBuffer]);

  return <ChatMessage {...rest} message={liveMessage} isStreaming />;
}

function StreamingIndicator({
  activeChatId,
  characterMap,
  chatCharIds,
  chatMode,
  groupChatMode,
  personaInfo,
  expressionAvatarResolver,
}: {
  activeChatId: string;
  characterMap: CharacterMap;
  chatCharIds: string[];
  chatMode: string;
  groupChatMode?: string;
  personaInfo?: PersonaInfo;
  expressionAvatarResolver?: ExpressionAvatarResolver;
}) {
  const streamBuffer = useChatStore((state) => state.streamBuffers.get(activeChatId) ?? state.streamBuffer);
  const thinkingBuffer = useChatStore((state) => state.thinkingBuffers.get(activeChatId) ?? state.thinkingBuffer);
  const streamingCharacterId = useChatStore(
    (state) => state.streamingCharacterIdByChatId.get(activeChatId) ?? state.streamingCharacterId,
  );
  const phase = useChatStore((state) => state.generationPhaseByChatId.get(activeChatId) ?? null);
  const phaseStartedAt = useChatStore((state) => state.generationPhaseStartedAtByChatId.get(activeChatId) ?? null);
  const { elapsed, slow } = useReplyWait(streamBuffer || thinkingBuffer ? null : phaseStartedAt);

  if (streamBuffer || thinkingBuffer) {
    const syntheticMessage = {
      id: `streaming-${activeChatId}`,
      chatId: activeChatId,
      role: "assistant",
      characterId: streamingCharacterId ?? chatCharIds[0] ?? null,
      content: streamBuffer,
      orderIndex: Number.MAX_SAFE_INTEGER,
      createdAt: new Date().toISOString(),
      extra: thinkingBuffer ? { thinking: thinkingBuffer } : {},
    } as unknown as MessageWithSwipes;

    return (
      <ChatMessage
        message={syntheticMessage}
        isStreaming
        characterMap={characterMap}
        chatMode={chatMode}
        personaInfo={personaInfo}
        groupChatMode={groupChatMode}
        chatCharacterIds={chatCharIds}
        expressionAvatarResolver={expressionAvatarResolver}
      />
    );
  }

  const speakingChar = streamingCharacterId ? characterMap.get(streamingCharacterId) : undefined;
  const label = phase || (speakingChar ? `${speakingChar.name} is writing...` : "Writing...");

  return (
    <div className="mx-auto my-2 flex w-full max-w-4xl flex-col gap-1 px-4" role="status" aria-live="polite">
      <div className="inline-flex w-fit items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)]/85 px-3 py-1.5 text-xs text-[var(--muted-foreground)] backdrop-blur-md">
        <Loader2 size="0.75rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
        <span>{label}</span>
        {elapsed && <span className="tabular-nums opacity-70">{elapsed}</span>}
      </div>
      {slow && <p className="px-1 text-[0.6875rem] text-[var(--muted-foreground)]">{SLOW_REPLY_HINT}</p>}
    </div>
  );
}

export interface RoleplayTranscriptProps {
  activeChatId: string;
  chatMode: string;
  isConcludedScene: boolean;
  topChromeRef: RefObject<HTMLDivElement | null>;
  inputChromeRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  messagesEndRef: RefObject<HTMLDivElement | null>;
  messages: MessageWithSwipes[] | undefined;
  isLoading: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isStreaming: boolean;
  regenerateMessageId: string | null;
  shouldAnimateMessages: boolean;
  totalMessageCount: number;
  lastAssistantMessageId: string | null;
  chatCharIds: string[];
  characterMap: CharacterMap;
  characterNames: string[];
  personaInfo?: PersonaInfo;
  groupChatMode?: string;
  expressionAvatarResolver?: ExpressionAvatarResolver;
  multiSelectMode: boolean;
  selectedMessageIds: Set<string>;
  activeOriginScene?: { chatId: string; name: string } | null;
  onGoToScene?: (sceneChatId: string) => void;
  onLoadMore: () => void;
  onDelete: (messageId: string) => void;
  onRegenerate: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onEdit: (messageId: string, content: string) => void | Promise<void>;
  onSetActiveSwipe: (messageId: string, index: number) => void;
  onToggleConversationStart: (messageId: string, current: boolean) => void;
  onToggleHiddenFromAI: (messageId: string, current: boolean) => void;
  onPeekPrompt: (options?: PeekPromptOptions) => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onCloneSceneFromHere?: (messageId: string) => void;
  isCloneSceneFromHereDisabled?: boolean;
  onToggleSelectMessage: (toggle: MessageSelectionToggle) => void;
  onOpenCharacterProfile: (characterId: string, anchorRect: DOMRect) => void;
  onSaveMomentSummary: (source: SaveMomentSource) => void;
  onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>;
  isGrouped: (index: number) => boolean;
}

export function RoleplayTranscript({
  activeChatId,
  chatMode,
  isConcludedScene,
  topChromeRef,
  inputChromeRef,
  scrollRef,
  messagesEndRef,
  messages,
  isLoading,
  hasNextPage,
  isFetchingNextPage,
  isStreaming,
  regenerateMessageId,
  shouldAnimateMessages,
  totalMessageCount,
  lastAssistantMessageId,
  chatCharIds,
  characterMap,
  characterNames,
  personaInfo,
  groupChatMode,
  expressionAvatarResolver,
  multiSelectMode,
  selectedMessageIds,
  activeOriginScene,
  onGoToScene,
  onLoadMore,
  onDelete,
  onRegenerate,
  onEdit,
  onSetActiveSwipe,
  onToggleConversationStart,
  onToggleHiddenFromAI,
  onPeekPrompt,
  onBranch,
  onCloneSceneFromHere,
  isCloneSceneFromHereDisabled,
  onToggleSelectMessage,
  onOpenCharacterProfile,
  onSaveMomentSummary,
  onIllustrate,
  isGrouped,
}: RoleplayTranscriptProps) {
  const [chromeHeights, setChromeHeights] = useState<{ top: number; bottom: number }>({ top: 0, bottom: 0 });
  const [transcriptWindowStart, setTranscriptWindowStart] = useState<number | null>(null);
  const pendingLoadMoreRevealRef = useRef<number | null>(null);
  const previousTailIdRef = useRef<string | undefined>(undefined);
  const previousStreamingRef = useRef(isStreaming);
  const previousBottomInsetRef = useRef(0);

  // Reset transcript windowing state when switching chats.
  useEffect(() => {
    setTranscriptWindowStart(null);
    pendingLoadMoreRevealRef.current = null;
    previousTailIdRef.current = undefined;
  }, [activeChatId]);

  // Measure top and bottom chrome overlays to pad and mask the transcript scroller.
  useEffect(() => {
    const topEl = topChromeRef.current;
    const bottomEl = inputChromeRef.current;
    const measure = () => {
      const top = topEl ? Math.ceil(topEl.getBoundingClientRect().height) : 0;
      const bottom = bottomEl ? Math.ceil(bottomEl.getBoundingClientRect().height) : 0;
      setChromeHeights((current) => (current.top === top && current.bottom === bottom ? current : { top, bottom }));
    };

    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    if (topEl) observer.observe(topEl);
    if (bottomEl) observer.observe(bottomEl);
    return () => observer.disconnect();
  }, [inputChromeRef, topChromeRef]);

  // Keep readers pinned at the bottom when bottom chrome grows (e.g. Coach card opening).
  useLayoutEffect(() => {
    const previousBottom = previousBottomInsetRef.current;
    previousBottomInsetRef.current = chromeHeights.bottom;
    const growth = chromeHeights.bottom - previousBottom;
    if (growth <= 0 || previousBottom <= 0) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const nextTop = transcriptScrollTopAfterBottomInsetGrowth(readTranscriptScrollMetrics(scroller), growth);
    if (nextTop !== null) {
      scroller.scrollTop = nextTop;
    }
  }, [chromeHeights.bottom, scrollRef]);

  const transcriptWindow = useMemo(
    () => getTranscriptRenderWindow(messages, { startIndex: transcriptWindowStart }),
    [messages, transcriptWindowStart],
  );

  useJumpToMessage({
    chatId: activeChatId,
    messages,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage: onLoadMore,
    setTranscriptWindowStart,
    scrollContainerRef: scrollRef,
  });

  // Reset render window to the latest tail when a new tail message arrives or streaming starts.
  useEffect(() => {
    const tailId = messages?.[messages.length - 1]?.id;
    const tailChanged =
      previousTailIdRef.current !== undefined && tailId !== undefined && tailId !== previousTailIdRef.current;
    const streamingStarted = !previousStreamingRef.current && isStreaming;
    previousTailIdRef.current = tailId;
    previousStreamingRef.current = isStreaming;

    if ((tailChanged || streamingStarted) && transcriptWindowStart !== null) {
      setTranscriptWindowStart(null);
    }
  }, [isStreaming, messages, transcriptWindowStart]);

  // Reveal prepended older slice after fetching an older page finishes.
  useEffect(() => {
    if (isFetchingNextPage) return;
    const expectedPreviousCount = pendingLoadMoreRevealRef.current;
    if (expectedPreviousCount === null) return;
    pendingLoadMoreRevealRef.current = null;
    if ((messages?.length ?? 0) > expectedPreviousCount) {
      setTranscriptWindowStart(0);
    }
  }, [isFetchingNextPage, messages?.length]);

  const handleLoadOlder = useCallback(() => {
    if (transcriptWindow.hiddenBeforeCount > 0) {
      setTranscriptWindowStart(Math.max(0, transcriptWindow.startIndex - TRANSCRIPT_RENDER_WINDOW_STEP));
      return;
    }
    if (hasNextPage && !isFetchingNextPage) {
      pendingLoadMoreRevealRef.current = messages?.length ?? 0;
      onLoadMore();
    }
  }, [
    hasNextPage,
    isFetchingNextPage,
    messages?.length,
    onLoadMore,
    transcriptWindow.hiddenBeforeCount,
    transcriptWindow.startIndex,
  ]);

  const handleShowNewer = useCallback(() => {
    const nextStart = transcriptWindow.startIndex + TRANSCRIPT_RENDER_WINDOW_STEP;
    if (nextStart >= transcriptWindow.latestStartIndex) {
      setTranscriptWindowStart(null);
    } else {
      setTranscriptWindowStart(nextStart);
    }
  }, [transcriptWindow.latestStartIndex, transcriptWindow.startIndex]);

  const showTranscriptLoading = useDelayedLoading(isLoading);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  useEffect(() => {
    setShowJumpToLatest(false);
  }, [activeChatId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      setShowJumpToLatest(distanceFromBottom > 160);
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, [activeChatId, scrollRef]);

  const handleJumpToLatest = useCallback(() => {
    setTranscriptWindowStart(null);
    setShowJumpToLatest(false);
    const el = scrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [scrollRef]);

  const topPadding = chromeHeights.top + 12;
  const bottomPadding = chromeHeights.bottom + 16;
  const maskGradient =
    chromeHeights.top > 0
      ? `linear-gradient(to bottom, transparent ${chromeHeights.top}px, black ${chromeHeights.top + 10}px)`
      : undefined;

  const scrollerStyle: CSSProperties = {
    paddingTop: `${topPadding}px`,
    paddingBottom: `${bottomPadding}px`,
    scrollPaddingTop: `${topPadding}px`,
    scrollPaddingBottom: `${bottomPadding}px`,
    paddingLeft: "var(--tracker-chat-scroll-avoid-left, 0px)",
    paddingRight: "var(--tracker-chat-scroll-avoid-right, 0px)",
    maskImage: maskGradient,
    WebkitMaskImage: maskGradient,
  };

  const visibleMessages = useMemo(() => {
    if (!transcriptWindow.messages) return [];
    const items: Array<{ message: MessageWithSwipes; fullIndex: number }> = [];
    for (let offset = 0; offset < transcriptWindow.messages.length; offset += 1) {
      const message = transcriptWindow.messages[offset]!;
      if (isHiddenFromUser(message)) continue;
      items.push({ message, fullIndex: transcriptWindow.startIndex + offset });
    }
    return items;
  }, [transcriptWindow.messages, transcriptWindow.startIndex]);

  const totalLoadedCount = messages?.length ?? 0;

  return (
    <div
      ref={scrollRef}
      data-chat-scroll=""
      style={scrollerStyle}
      className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [overflow-anchor:auto]"
    >
      <div
        className={
          shouldAnimateMessages
            ? "mx-auto flex w-full max-w-4xl flex-1 flex-col animate-message-in"
            : "mx-auto flex w-full max-w-4xl flex-1 flex-col"
        }
      >
        {(hasNextPage || transcriptWindow.hiddenBeforeCount > 0) && (
          <div className="flex justify-center py-2">
            <button
              type="button"
              onClick={handleLoadOlder}
              disabled={isFetchingNextPage}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)]/85 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]/80 backdrop-blur-md transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)] disabled:opacity-50"
            >
              {isFetchingNextPage ? (
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <ChevronUp size="0.75rem" aria-hidden="true" />
              )}
              <span>{transcriptWindow.hiddenBeforeCount > 0 ? "Older Messages" : "Load More"}</span>
            </button>
          </div>
        )}

        {showTranscriptLoading && (
          <div role="status" aria-label="Loading messages" className="my-auto flex flex-col gap-3 px-4 py-8">
            <div className="flex items-start gap-2.5">
              <div className="shimmer h-9 w-9 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="shimmer h-3 w-28 rounded" />
                <div className="shimmer h-20 w-4/5 max-w-xl rounded-xl" />
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <div className="shimmer h-9 w-9 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="shimmer h-3 w-24 rounded" />
                <div className="shimmer h-14 w-3/5 max-w-md rounded-xl" />
              </div>
            </div>
          </div>
        )}

        {!isLoading && !isStreaming && totalMessageCount === 0 && <RoleplayStartHint characterNames={characterNames} />}

        {visibleMessages.map(({ message, fullIndex }) => {
          const isRegenerating = isStreaming && regenerateMessageId === message.id;
          const messageDepth = Math.max(0, totalLoadedCount - 1 - fullIndex);
          const commonProps = {
            onDelete: isConcludedScene ? undefined : onDelete,
            onRegenerate: isConcludedScene ? undefined : onRegenerate,
            onEdit: isConcludedScene ? undefined : onEdit,
            onSetActiveSwipe: isConcludedScene ? undefined : onSetActiveSwipe,
            onToggleConversationStart: isConcludedScene ? undefined : onToggleConversationStart,
            onToggleHiddenFromAI: isConcludedScene ? undefined : onToggleHiddenFromAI,
            onPeekPrompt,
            onBranch: isConcludedScene ? undefined : onBranch,
            onOpenCharacterProfile,
            onSaveMomentSummary,
            onIllustrateMoment: onIllustrate,
            onCloneSceneFromHere: isConcludedScene ? undefined : onCloneSceneFromHere,
            isCloneSceneFromHereDisabled,
            isLastAssistantMessage: message.id === lastAssistantMessageId,
            characterMap,
            chatMode,
            isGrouped: isGrouped(fullIndex),
            personaInfo,
            groupChatMode,
            chatCharacterIds: chatCharIds,
            expressionAvatarResolver,
            messageDepth,
            messageIndex: fullIndex,
            messageOrderIndex: fullIndex,
            multiSelectMode: isConcludedScene ? false : multiSelectMode,
            isSelected: selectedMessageIds.has(message.id),
            onToggleSelect: onToggleSelectMessage,
          };

          if (isRegenerating) {
            return (
              <RegeneratingMessageContent
                key={message.id}
                activeChatId={activeChatId}
                message={message}
                {...commonProps}
              />
            );
          }

          return <ChatMessage key={message.id} message={message} {...commonProps} />;
        })}

        {!isConcludedScene && !isStreaming && <CyoaChoices messages={messages} />}

        {activeOriginScene && onGoToScene && (
          <SceneInProgressCard
            sceneName={activeOriginScene.name}
            onGoToScene={() => onGoToScene(activeOriginScene.chatId)}
          />
        )}

        {transcriptWindow.hiddenAfterCount > 0 && (
          <div className="flex justify-center py-2">
            <button
              type="button"
              onClick={handleShowNewer}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)]/85 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]/80 backdrop-blur-md transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
            >
              <ChevronDown size="0.75rem" aria-hidden="true" />
              <span>Newer Messages</span>
            </button>
          </div>
        )}

        {isStreaming && !regenerateMessageId && (
          <StreamingIndicator
            activeChatId={activeChatId}
            characterMap={characterMap}
            chatCharIds={chatCharIds}
            chatMode={chatMode}
            groupChatMode={groupChatMode}
            personaInfo={personaInfo}
            expressionAvatarResolver={expressionAvatarResolver}
          />
        )}

        <div ref={messagesEndRef} />
      </div>

      {showJumpToLatest && (
        <div className="pointer-events-none sticky bottom-3 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={handleJumpToLatest}
            aria-label="Jump to latest messages"
            className={cn(
              "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-lg backdrop-blur-md transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]",
              isStreaming
                ? "border-[var(--primary)]/50 bg-[var(--card)]/95 text-[var(--foreground)] hover:border-[var(--primary)] hover:bg-[var(--accent)]"
                : "border-[var(--border)] bg-[var(--card)]/90 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            )}
          >
            <ArrowDown size="0.8rem" className={isStreaming ? "text-[var(--primary)]" : undefined} aria-hidden="true" />
            <span>{isStreaming ? "New reply · Jump to latest" : "Jump to latest"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
