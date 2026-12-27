import { useCallback, useEffect, useRef, useState } from "react";
import {
  Brain,
  Check,
  Clock,
  Compass,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Flag,
  GitBranch,
  Languages,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
  Volume2,
} from "lucide-react";
import { cn, copyToClipboard } from "../../../../../../shared/lib/utils";
import type { MessageSpeech } from "../../hooks/use-message-speech";
import type { SaveMomentDestination, SaveMomentSource } from "../../lib/save-moment";
import { IllustrateMomentAction, SaveMomentAction } from "../SaveMomentAction";

interface MessageActionBarProps {
  surface: "roleplay" | "conversation";
  messageId: string;
  contentToCopy: string;
  isUser: boolean;
  showActions: boolean;
  multiSelectMode: boolean;
  isStreaming: boolean;
  guideGenerations: boolean;
  isConversationStart: boolean;
  isHiddenFromAI: boolean;
  hasTranslation: boolean;
  isTranslating: boolean;
  generationDurationLabel: string | null;
  hasGenerationReplay: boolean;
  hasThinking: boolean;
  isCloneSceneFromHereDisabled?: boolean;
  saveMomentSource: SaveMomentSource;
  saveMomentDestinations?: readonly SaveMomentDestination[];
  speech: MessageSpeech;
  onTranslate: () => void;
  onEditStart?: () => void;
  onRegenerate?: () => void;
  onToggleConversationStart?: () => void;
  onToggleHiddenFromAI?: () => void;
  onPeekPrompt?: () => void;
  onOpenGenerationReplay?: () => void;
  onOpenThinking?: () => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
  onCloneSceneFromHere?: (messageId: string) => void;
  onSaveMomentDestination?: (destinationId: string, source: SaveMomentSource) => void | Promise<void>;
  onDelete?: () => void;
}

const ICON_SIZE = "0.8125rem";

export function MessageActionBar({
  surface,
  messageId,
  contentToCopy,
  isUser,
  showActions,
  multiSelectMode,
  isStreaming,
  guideGenerations,
  isConversationStart,
  isHiddenFromAI,
  hasTranslation,
  isTranslating,
  generationDurationLabel,
  hasGenerationReplay,
  hasThinking,
  isCloneSceneFromHereDisabled,
  saveMomentSource,
  saveMomentDestinations,
  speech,
  onTranslate,
  onEditStart,
  onRegenerate,
  onToggleConversationStart,
  onToggleHiddenFromAI,
  onPeekPrompt,
  onOpenGenerationReplay,
  onOpenThinking,
  onBranch,
  onSaveMomentSummary,
  onIllustrateMoment,
  onCloneSceneFromHere,
  onSaveMomentDestination,
  onDelete,
}: MessageActionBarProps) {
  const [copied, setCopied] = useState(false);
  const [branchPending, setBranchPending] = useState(false);
  const branchPendingRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(contentToCopy);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1500);
  }, [contentToCopy]);

  const handleBranch = useCallback(async () => {
    if (!onBranch || branchPendingRef.current) return;
    branchPendingRef.current = true;
    setBranchPending(true);
    try {
      await onBranch(messageId);
    } finally {
      branchPendingRef.current = false;
      setBranchPending(false);
    }
  }, [messageId, onBranch]);

  if (multiSelectMode || isStreaming) return null;

  const btnClass =
    surface === "roleplay"
      ? "hit-slop inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors duration-100 hover:bg-white/10 hover:text-[var(--foreground)] active:scale-[0.95] disabled:pointer-events-none disabled:opacity-40"
      : "hit-slop inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors duration-100 hover:bg-[var(--accent)] hover:text-[var(--foreground)] active:scale-[0.95] disabled:pointer-events-none disabled:opacity-40";

  const stop = (fn?: () => void) => (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    fn?.();
  };

  return (
    <div
      className={cn(
        "mari-message-actions mt-1 flex flex-wrap items-center gap-0.5 transition-opacity duration-150 delay-150 group-hover/msg:delay-0 group-focus-within/msg:delay-0",
        isUser && "flex-row-reverse",
        showActions
          ? "opacity-100 delay-0"
          : "opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100",
      )}
    >
      <button
        type="button"
        onClick={stop(() => void handleCopy())}
        aria-label={copied ? "Copied" : "Copy message"}
        title={copied ? "Copied" : "Copy"}
        className={cn(btnClass, copied && "text-emerald-400")}
      >
        {copied ? <Check size={ICON_SIZE} aria-hidden="true" /> : <Copy size={ICON_SIZE} aria-hidden="true" />}
      </button>

      <SaveMomentAction
        source={saveMomentSource}
        onCreateSummaryDraft={onSaveMomentSummary}
        onCloneSceneFromHere={onCloneSceneFromHere}
        destinations={saveMomentDestinations}
        onDestinationSelect={onSaveMomentDestination}
        buttonClassName={btnClass}
        iconSize={ICON_SIZE}
        align={isUser ? "end" : "start"}
      />

      {onIllustrateMoment && (
        <IllustrateMomentAction
          source={saveMomentSource}
          onIllustrateMoment={onIllustrateMoment}
          buttonClassName={btnClass}
          iconSize={ICON_SIZE}
        />
      )}

      <button
        type="button"
        onClick={stop(onTranslate)}
        aria-label={hasTranslation ? "Hide translation" : "Translate message"}
        title={hasTranslation ? "Hide translation" : "Translate"}
        className={cn(btnClass, (hasTranslation || isTranslating) && "text-[var(--primary)]")}
      >
        {isTranslating ? (
          <Loader2 size={ICON_SIZE} className="animate-spin" aria-hidden="true" />
        ) : (
          <Languages size={ICON_SIZE} aria-hidden="true" />
        )}
      </button>

      {generationDurationLabel && (
        <button
          type="button"
          onClick={stop()}
          title={`Response generated in ${generationDurationLabel}`}
          aria-label={`Response generated in ${generationDurationLabel}`}
          className={cn(btnClass, "w-auto gap-1 px-1.5 text-[0.6875rem] tabular-nums")}
        >
          <Clock size="0.7rem" aria-hidden="true" />
          <span>{generationDurationLabel}</span>
        </button>
      )}

      {onEditStart && (
        <button type="button" onClick={stop(onEditStart)} aria-label="Edit message" title="Edit" className={btnClass}>
          <Pencil size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {onRegenerate && (
        <button
          type="button"
          onClick={stop(onRegenerate)}
          aria-label={guideGenerations ? "Guided regenerate" : "Regenerate"}
          title={guideGenerations ? "Guided regenerate" : "Regenerate"}
          className={cn(
            btnClass,
            guideGenerations && "bg-[var(--primary)]/15 text-[var(--primary)] hover:bg-[var(--primary)]/25",
          )}
        >
          <RotateCcw size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {onToggleConversationStart && (
        <button
          type="button"
          onClick={stop(onToggleConversationStart)}
          aria-label={isConversationStart ? "Clear new start" : "Mark as new start"}
          title={isConversationStart ? "Clear new start" : "Mark as new start"}
          className={cn(btnClass, isConversationStart && "text-[var(--primary)]")}
        >
          <Flag size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {surface === "roleplay" && onToggleHiddenFromAI && (
        <button
          type="button"
          onClick={stop(onToggleHiddenFromAI)}
          aria-label={isHiddenFromAI ? "Show to AI" : "Hide from AI"}
          title={isHiddenFromAI ? "Show to AI" : "Hide from AI"}
          className={cn(btnClass, isHiddenFromAI && "text-amber-400")}
        >
          {isHiddenFromAI ? (
            <Eye size={ICON_SIZE} aria-hidden="true" />
          ) : (
            <EyeOff size={ICON_SIZE} aria-hidden="true" />
          )}
        </button>
      )}

      {!isUser && onPeekPrompt && (
        <button
          type="button"
          onClick={stop(onPeekPrompt)}
          aria-label="Peek prompt"
          title="Peek prompt"
          className={btnClass}
        >
          <Terminal size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {hasGenerationReplay && onOpenGenerationReplay && (
        <button
          type="button"
          onClick={stop(onOpenGenerationReplay)}
          aria-label="Stored guidance"
          title="Stored guidance"
          className={btnClass}
        >
          <Compass size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {hasThinking && !isUser && onOpenThinking && (
        <button
          type="button"
          onClick={stop(onOpenThinking)}
          aria-label="View thoughts"
          title="View thoughts"
          className={btnClass}
        >
          <Brain size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {onBranch && (
        <button
          type="button"
          onClick={stop(() => void handleBranch())}
          disabled={branchPending}
          aria-label={branchPending ? "Creating branch…" : "Branch from here"}
          title={branchPending ? "Creating branch…" : "Branch from here"}
          className={cn(btnClass, branchPending && "cursor-wait text-[var(--primary)]")}
        >
          {branchPending ? (
            <Loader2 size={ICON_SIZE} className="animate-spin" aria-hidden="true" />
          ) : (
            <GitBranch size={ICON_SIZE} aria-hidden="true" />
          )}
        </button>
      )}

      {onCloneSceneFromHere && (
        <button
          type="button"
          onClick={stop(() => onCloneSceneFromHere(messageId))}
          disabled={isCloneSceneFromHereDisabled}
          aria-label="Clone scene from here"
          title="Clone scene from here"
          className={btnClass}
        >
          <CopyPlus size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {onDelete && (
        <button
          type="button"
          onClick={stop(onDelete)}
          aria-label="Delete message"
          title="Delete"
          className={cn(btnClass, "hover:text-red-400")}
        >
          <Trash2 size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}

      {speech.enabled && (
        <>
          {speech.speakingThis && !speech.loadingThis && (
            <>
              <button
                type="button"
                onClick={stop(speech.pauseOrResume)}
                aria-label={speech.pausedThis ? "Resume audio" : "Pause audio"}
                title={speech.pausedThis ? "Resume" : "Pause"}
                className={cn(btnClass, "text-[var(--primary)]")}
              >
                {speech.pausedThis ? (
                  <Play size={ICON_SIZE} aria-hidden="true" />
                ) : (
                  <Pause size={ICON_SIZE} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={stop(speech.restart)}
                aria-label="Restart audio"
                title="Restart"
                className={btnClass}
              >
                <RotateCcw size={ICON_SIZE} aria-hidden="true" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={stop(speech.toggle)}
            disabled={
              (speech.busy && !speech.speakingThis && !speech.streamingActive) ||
              (!speech.speakingThis && !speech.streamingActive && !speech.hasContent)
            }
            aria-label={
              speech.loadingThis
                ? "Loading audio"
                : speech.speakingThis || speech.streamingActive
                  ? "Stop audio"
                  : "Speak message"
            }
            title={
              speech.loadingThis ? "Loading audio" : speech.speakingThis || speech.streamingActive ? "Stop" : "Speak"
            }
            className={cn(btnClass, (speech.speakingThis || speech.streamingActive) && "text-[var(--primary)]")}
          >
            {speech.loadingThis ? (
              <Loader2 size={ICON_SIZE} className="animate-spin" aria-hidden="true" />
            ) : speech.speakingThis || speech.streamingActive ? (
              <Square size={ICON_SIZE} aria-hidden="true" />
            ) : (
              <Volume2 size={ICON_SIZE} aria-hidden="true" />
            )}
          </button>
        </>
      )}
    </div>
  );
}
