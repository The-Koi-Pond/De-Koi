import {
  Brain,
  Copy,
  Eye,
  EyeOff,
  GitBranch,
  Loader2,
  Languages,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn } from "../../../../shared/lib/utils";
import { buildSaveMomentSource, IllustrateMomentAction, SaveMomentAction } from "../../shared/chat-ui";
import { MsgAction, type ConversationMessageRenderContext } from "./ConversationMessageShared";
import { ConversationReactAction } from "./ConversationMessageReactions";

export function ConversationMessageActions({
  context,
  className,
  translationContent,
  showUserThinking = false,
}: {
  context: ConversationMessageRenderContext;
  className: string;
  translationContent: string;
  showUserThinking?: boolean;
}) {
  if (context.hideActions) return null;

  const visible = context.showActions || context.forceShowActions;
  const { speech } = context;
  const tabIdx = visible ? undefined : -1;
  const saveMomentSource = buildSaveMomentSource({
    chatId: context.message.chatId,
    messageId: context.message.id,
    role: context.message.role,
    speakerName: context.displayName,
    createdAt: context.message.createdAt,
    content: translationContent,
  });

  return (
    <div
      data-de-koi-action-group="message"
      className={cn(
        "mari-message-actions absolute -top-3 flex items-center gap-0.5 rounded-md border border-[var(--border)] bg-[var(--card)]/90 px-1 py-0.5 shadow-sm backdrop-blur-sm transition-[opacity,visibility] duration-150 delay-150 group-hover:delay-0 group-focus-within:delay-0 dark:border-white/20 dark:bg-black/40",
        className,
        visible
          ? "visible pointer-events-auto opacity-100 delay-0"
          : "invisible pointer-events-none opacity-0 group-hover:visible group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:opacity-100",
      )}
    >
      <MsgAction
        icon={context.copied ? "✓" : <Copy size="0.75rem" />}
        onClick={context.handleCopy}
        title="Copy"
        tabIndex={tabIdx}
      />
      {speech.enabled && (
        <>
          {speech.speakingThis && !speech.loadingThis && (
            <>
              <MsgAction
                icon={speech.pausedThis ? <Play size="0.75rem" /> : <Pause size="0.75rem" />}
                onClick={speech.pauseOrResume}
                title={speech.pausedThis ? "Resume speaking" : "Pause speaking"}
                className="text-sky-400"
                tabIndex={tabIdx}
              />
              <MsgAction
                icon={<RotateCcw size="0.75rem" />}
                onClick={speech.restart}
                title="Restart speaking"
                className="text-sky-400"
                tabIndex={tabIdx}
              />
            </>
          )}
          <MsgAction
            icon={
              speech.loadingThis ? (
                <Loader2 size="0.75rem" className="animate-spin" />
              ) : speech.speakingThis || speech.streamingActive ? (
                <VolumeX size="0.75rem" />
              ) : (
                <Volume2 size="0.75rem" />
              )
            }
            onClick={speech.toggle}
            title={
              speech.streamingActive
                ? "Stop streaming narration"
                : !speech.hasContent
                  ? "No dialogue to speak"
                  : speech.loadingThis
                    ? "Loading…"
                    : speech.speakingThis
                      ? "Stop speaking"
                      : "Speak"
            }
            className={speech.speakingThis || speech.streamingActive ? "text-sky-400" : undefined}
            disabled={!speech.streamingActive && (!speech.hasContent || (speech.busy && !speech.speakingThis))}
            tabIndex={tabIdx}
          />
        </>
      )}
      <SaveMomentAction
        source={saveMomentSource}
        onCreateSummaryDraft={context.onSaveMomentSummary}
        buttonClassName="rounded p-1 text-foreground/70 transition-colors hover:bg-foreground/20 hover:text-foreground"
        iconSize="0.75rem"
        tabIndex={tabIdx}
      />
      {context.onIllustrateMoment && (
        <IllustrateMomentAction
          source={saveMomentSource}
          onIllustrateMoment={context.onIllustrateMoment}
          buttonClassName="rounded p-1 text-foreground/70 transition-colors hover:bg-foreground/20 hover:text-foreground"
          iconSize="0.75rem"
          tabIndex={tabIdx}
        />
      )}
      <MsgAction
        icon={<Languages size="0.75rem" />}
        onClick={() => context.onTranslate(translationContent)}
        title={context.translatedText ? "Hide translation" : "Translate"}
        className={context.translatedText ? "text-blue-400" : undefined}
        tabIndex={tabIdx}
      />
      {context.generationDurationLabel && (
        <MsgAction
          icon={<Timer size="0.75rem" />}
          onClick={() => undefined}
          title={context.generationDurationTitle}
          tabIndex={tabIdx}
        />
      )}
      {!context.isUser && !context.isStreaming && <ConversationReactAction context={context} tabIndex={tabIdx} />}
      <MsgAction icon={<Pencil size="0.75rem" />} onClick={context.onStartEdit} title="Edit" tabIndex={tabIdx} />
      {context.canRegenerate && context.onRegenerate && (
        <MsgAction
          icon={<RefreshCw size="0.75rem" />}
          onClick={() => context.onRegenerate?.(context.message.id)}
          title={context.regenerateButtonTitle}
          className={context.regenerateGuidedClass}
          tabIndex={tabIdx}
        />
      )}
      {!context.isUser && context.onPeekPrompt && (
        <MsgAction
          icon={<Eye size="0.75rem" />}
          onClick={() =>
            context.onPeekPrompt?.({
              forCharacterId: context.message.characterId ?? null,
              messageId: context.message.id,
              promptSnapshot: context.activePromptSnapshot,
            })
          }
          title="Peek prompt"
          tabIndex={tabIdx}
        />
      )}
      {context.onToggleHiddenFromAI && (
        <MsgAction
          icon={context.isHiddenFromAI ? <Eye size="0.75rem" /> : <EyeOff size="0.75rem" />}
          onClick={() => context.onToggleHiddenFromAI?.(context.message.id, context.isHiddenFromAI)}
          title={context.isHiddenFromAI ? "Unhide from AI" : "Hide from AI"}
          className={context.isHiddenFromAI ? "text-amber-500" : undefined}
          tabIndex={tabIdx}
        />
      )}
      {context.generationReplay && (
        <MsgAction
          icon={<ScrollText size="0.75rem" />}
          onClick={context.onShowGenerationReplay}
          title="Stored guidance"
          tabIndex={tabIdx}
        />
      )}
      {context.thinking && (!context.isUser || showUserThinking) && (
        <MsgAction
          icon={<Brain size="0.75rem" />}
          onClick={context.onShowThinking}
          title="View thoughts"
          tabIndex={tabIdx}
        />
      )}
      {context.onBranch && (
        <MsgAction
          icon={
            context.branchPending ? <Loader2 size="0.75rem" className="animate-spin" /> : <GitBranch size="0.75rem" />
          }
          onClick={() => context.onBranch?.(context.message.id)}
          title={context.branchPending ? "Creating branch…" : "Branch from here"}
          tabIndex={tabIdx}
          disabled={context.branchPending}
        />
      )}
      {context.onDelete && (
        <MsgAction
          icon={<Trash2 size="0.75rem" />}
          onClick={() => context.onDelete?.(context.message.id)}
          title="Delete"
          className="hover:text-[var(--destructive)]"
          tabIndex={tabIdx}
        />
      )}
    </div>
  );
}
