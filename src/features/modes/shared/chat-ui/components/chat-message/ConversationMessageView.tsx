import { Check, Loader2 } from "lucide-react";
import { cn } from "../../../../../../shared/lib/utils";
import { CharacterWebResearchCard, CharacterWebResearchSources } from "../CharacterWebResearchCard";
import { GenerationInterruptedStatus } from "../GenerationInterruptedStatus";
import { MessageMemoryIndicators } from "../MessageMemoryIndicators";
import { MessageReasoningPanel } from "../MessageReasoningPanel";
import { RoleplayQualityCorrectionNotice } from "../RoleplayQualityCorrectionNotice";
import { StreamingPendingIndicator } from "../StreamingPendingIndicator";
import { SwipeJumpControl } from "../SwipeJumpControl";
import { EditTextarea } from "./EditTextarea";
import { MessageActionBar } from "./MessageActionBar";
import { MessageAttachmentsList } from "./MessageAttachmentsList";
import { CompactAvatarChip, getNameColorStyle, MergedCyclingName } from "./MessageAvatars";
import type { SharedMessageViewProps } from "./RoleplayMessageView";

export function ConversationMessageView({
  msgRef,
  message,
  isUser,
  isGrouped,
  isMerged,
  isStreaming,
  isConversationStart,
  isHiddenFromAI,
  isHiddenCollapsed,
  editing,
  showActions,
  showMessageNumbers,
  showInlineReasoning,
  multiSelectMode,
  isSelected,
  guideGenerations,
  messageIndex,
  displayName,
  nameColor,
  mergedNames,
  mergedDisplayName,
  mergedNameColors,
  mergedAvatars,
  setIdentityBlockRef,
  setAvatarRef,
  avatarUrl,
  avatarFilePath,
  avatarFilename,
  avatarCrop,
  timeLabel,
  genLabel,
  generationDurationLabel,
  hasGenerationReplay,
  thinking,
  hiddenFromAIHeader,
  contentStyle,
  isHtmlContent,
  renderedContent,
  contentToCopy,
  quoteFormat,
  translationText,
  isTranslating,
  attachments,
  saveMomentSource,
  saveMomentDestinations,
  isCloneSceneFromHereDisabled,
  speech,
  onMessageClick,
  onMessageDoubleClick,
  onToggleCheckbox,
  onAvatarClick,
  onOpenProfile,
  onOpenLightbox,
  onTranslate,
  onCancelTranslation,
  onEditStart,
  onSaveEdit,
  onCancelEdit,
  onEdit,
  onRegenerate,
  onRegenerateClick,
  onSetActiveSwipe,
  onCreateNextSwipe,
  onToggleConversationStart,
  onPeekPrompt,
  onOpenGenerationReplay,
  onOpenThinking,
  onBranch,
  onSaveMomentSummary,
  onIllustrateMoment,
  onCloneSceneFromHere,
  onSaveMomentDestination,
  onDelete,
}: SharedMessageViewProps) {
  const showMsgNumber = messageIndex != null && (showActions || showMessageNumbers);
  const canOpenProfile = !isUser && !isMerged && Boolean(message.characterId && onOpenProfile);

  const renderName = () => {
    if (isUser || isGrouped) return null;
    if (isMerged) {
      return (
        <MergedCyclingName
          names={mergedNames}
          displayName={mergedDisplayName}
          colors={mergedNameColors}
          setIdentityBlockRef={setIdentityBlockRef}
          className="text-xs"
        />
      );
    }
    if (canOpenProfile) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenProfile?.(e.currentTarget.getBoundingClientRect());
          }}
          aria-label={`Open ${displayName} profile`}
          className="mari-message-name cursor-pointer text-xs font-semibold text-[var(--foreground)] hover:underline"
          style={getNameColorStyle(nameColor)}
        >
          {displayName}
        </button>
      );
    }
    return (
      <span
        className="mari-message-name text-xs font-semibold text-[var(--foreground)]"
        style={getNameColorStyle(nameColor)}
      >
        {displayName}
      </span>
    );
  };

  return (
    <div
      ref={msgRef}
      data-message-id={message.id}
      data-message-role={message.role}
      data-card-css="true"
      data-grouped={isGrouped ? "true" : undefined}
      onClick={onMessageClick}
      onDoubleClick={onMessageDoubleClick}
      className={cn(
        "mari-message group/msg relative flex items-start gap-2 px-3 py-1",
        isUser ? "mari-message-user flex-row-reverse" : "mari-message-assistant",
        multiSelectMode && "cursor-pointer",
        multiSelectMode && isSelected && "rounded-xl bg-[var(--primary)]/10",
      )}
    >
      {multiSelectMode && (
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          aria-label={isSelected ? "Deselect message" : "Select message"}
          onClick={onToggleCheckbox}
          className={cn(
            "mt-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors",
            isSelected
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--border)] bg-[var(--background)]",
          )}
        >
          {isSelected && <Check size="0.75rem" aria-hidden="true" />}
        </button>
      )}

      <div className={cn("shrink-0 pt-0.5", isGrouped && "invisible")}>
        <CompactAvatarChip
          isUser={isUser}
          isMerged={isMerged}
          displayName={displayName}
          avatarUrl={avatarUrl}
          avatarFilePath={avatarFilePath}
          avatarFilename={avatarFilename}
          avatarCrop={avatarCrop}
          mergedAvatars={mergedAvatars}
          setAvatarRef={setAvatarRef}
          shape="circle"
          className="h-8 w-8"
          onAvatarClick={onAvatarClick}
        />
      </div>

      <div className={cn("mari-message-body flex min-w-0 flex-1 flex-col", isUser ? "items-end" : "items-start")}>
        {isConversationStart && (
          <div className="mb-2 flex w-full items-center gap-2 text-[0.6875rem] font-medium text-[var(--primary)]">
            <span className="h-px flex-1 bg-[var(--primary)]/30" />
            <span>New Start</span>
            <span className="h-px flex-1 bg-[var(--primary)]/30" />
          </div>
        )}

        <div
          className={cn(
            "mari-message-meta mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs",
            isUser && "justify-end",
          )}
        >
          {hiddenFromAIHeader}
          {renderName()}
          {timeLabel && (
            <span className="mari-message-timestamp text-[0.6875rem] text-[var(--muted-foreground)]/80">
              {timeLabel}
            </span>
          )}
          {genLabel && <span className="text-[0.6875rem] text-[var(--muted-foreground)]/75">{genLabel}</span>}
          <MessageMemoryIndicators isUser={isUser} memoryCapture={message.extra?.memoryCapture ?? null} />
          {showMsgNumber && (
            <span className="text-[0.625rem] tabular-nums text-[var(--muted-foreground)]/70">#{messageIndex}</span>
          )}
        </div>

        <div
          className={cn(
            "texting-bubble max-w-[85%] rounded-2xl px-3.5 py-2",
            isUser ? "texting-bubble-user" : "texting-bubble-other",
            editing && "w-full max-w-full",
          )}
        >
          {!isHiddenCollapsed && (
            <>
              {editing ? (
                <EditTextarea
                  initialContent={message.content}
                  quoteFormat={quoteFormat}
                  onSave={onSaveEdit}
                  onCancel={onCancelEdit}
                />
              ) : (
                <div
                  className={cn("mari-message-content break-words", !isHtmlContent && "whitespace-pre-wrap")}
                  style={contentStyle}
                >
                  {isStreaming && !message.content ? (
                    <StreamingPendingIndicator chatId={message.chatId} />
                  ) : isStreaming ? (
                    <div className="mari-streaming-reveal">{renderedContent}</div>
                  ) : (
                    renderedContent
                  )}
                </div>
              )}

              {isTranslating && (
                <div className="mt-2 flex items-center gap-2 border-t border-current/15 pt-1.5 text-xs opacity-80">
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  <span>Translating…</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelTranslation();
                    }}
                    className="ml-auto rounded px-1.5 py-0.5 hover:bg-black/10"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {!isTranslating && translationText && (
                <div className="mt-2 border-t border-current/15 pt-1.5 text-sm leading-relaxed whitespace-pre-wrap opacity-85">
                  {translationText}
                </div>
              )}

              <MessageAttachmentsList
                chatId={message.chatId}
                messageId={message.id}
                messageContent={message.content}
                editing={editing}
                attachments={attachments}
                saveMomentSource={saveMomentSource}
                onOpenLightbox={onOpenLightbox}
                onIllustrateMoment={onIllustrateMoment}
              />
            </>
          )}
        </div>

        {(message.swipeCount ?? 0) > 1 && onSetActiveSwipe && (
          <SwipeJumpControl
            className="mt-1.5 text-xs text-[var(--muted-foreground)]"
            activeSwipeIndex={message.activeSwipeIndex}
            swipeCount={message.swipeCount ?? 0}
            onSetActiveSwipe={(idx) => onSetActiveSwipe(message.id, idx)}
            onCreateNextSwipe={onCreateNextSwipe}
          />
        )}

        <MessageActionBar
          surface="conversation"
          messageId={message.id}
          contentToCopy={contentToCopy}
          isUser={isUser}
          showActions={showActions}
          multiSelectMode={multiSelectMode}
          isStreaming={isStreaming}
          guideGenerations={guideGenerations}
          isConversationStart={isConversationStart}
          isHiddenFromAI={isHiddenFromAI}
          hasTranslation={Boolean(translationText)}
          isTranslating={isTranslating}
          generationDurationLabel={generationDurationLabel}
          hasGenerationReplay={hasGenerationReplay}
          hasThinking={Boolean(thinking)}
          isCloneSceneFromHereDisabled={isCloneSceneFromHereDisabled}
          saveMomentSource={saveMomentSource}
          saveMomentDestinations={saveMomentDestinations}
          speech={speech}
          onTranslate={onTranslate}
          onEditStart={onEditStart}
          onRegenerate={onRegenerateClick}
          onToggleConversationStart={onToggleConversationStart}
          onPeekPrompt={onPeekPrompt}
          onOpenGenerationReplay={onOpenGenerationReplay}
          onOpenThinking={onOpenThinking}
          onBranch={onBranch}
          onSaveMomentSummary={onSaveMomentSummary}
          onIllustrateMoment={onIllustrateMoment}
          onCloneSceneFromHere={onCloneSceneFromHere}
          onSaveMomentDestination={onSaveMomentDestination}
          onDelete={onDelete}
        />

        {showInlineReasoning && !isUser && <MessageReasoningPanel reasoning={thinking} />}
        {!isUser && message.extra?.characterWebResearchRequest && (
          <CharacterWebResearchCard
            chatId={message.chatId}
            messageId={message.id}
            request={message.extra.characterWebResearchRequest}
            onRegenerate={onRegenerate}
          />
        )}
        {!isUser && (
          <GenerationInterruptedStatus
            interruption={message.extra?.generationInterrupted}
            messageId={message.id}
            forCharacterId={message.characterId}
            onRegenerate={onRegenerate}
          />
        )}
        {!isUser && (
          <RoleplayQualityCorrectionNotice
            correction={message.extra?.roleplayQualityCorrection}
            content={message.content}
            messageId={message.id}
            onEdit={onEdit}
          />
        )}
        {!isUser && <CharacterWebResearchSources sources={message.extra?.characterWebResearchSources} />}
      </div>
    </div>
  );
}
