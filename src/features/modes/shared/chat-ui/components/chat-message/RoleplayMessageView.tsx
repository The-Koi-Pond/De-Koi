import type { CSSProperties, MouseEvent, ReactNode, RefObject } from "react";
import { Check, Loader2 } from "lucide-react";
import type { Message, MessageAttachment } from "../../../../../../engine/contracts/types/chat";
import type { QuoteFormat } from "../../../../../../shared/lib/dialogue-quotes";
import { cn, type AvatarCropValue } from "../../../../../../shared/lib/utils";
import type { RoleplayAvatarStyle } from "../../../../../../shared/stores/ui.store";
import type { MessageSpeech } from "../../hooks/use-message-speech";
import type { SaveMomentDestination, SaveMomentSource } from "../../lib/save-moment";
import type { RegenerateOptions } from "../../types";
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
import {
  CompactAvatarChip,
  getNameColorStyle,
  getRoleplayCompactAvatarSizeStyle,
  MergedCyclingName,
  RoleplayPanelAvatar,
  type MergedAvatarEntry,
} from "./MessageAvatars";

export interface SharedMessageViewProps {
  msgRef: RefObject<HTMLDivElement | null>;
  message: Message;
  isUser: boolean;
  isGrouped: boolean;
  isMerged: boolean;
  isStreaming: boolean;
  isConversationStart: boolean;
  isHiddenFromAI: boolean;
  isHiddenCollapsed: boolean;
  editing: boolean;
  showActions: boolean;
  showMessageNumbers: boolean;
  showInlineReasoning: boolean;
  multiSelectMode: boolean;
  isSelected: boolean;
  guideGenerations: boolean;
  messageIndex?: number;
  displayName: string;
  nameColor?: string | null;
  mergedNames: string[];
  mergedDisplayName: string;
  mergedNameColors: string[];
  mergedAvatars: MergedAvatarEntry[];
  setIdentityBlockRef: (node: HTMLElement | null) => void;
  setAvatarRef: (index: number) => (node: HTMLImageElement | null) => void;
  setAvatarTailRef: (index: number) => (node: HTMLImageElement | null) => void;
  avatarUrl: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: AvatarCropValue | null;
  timeLabel: string;
  genLabel: string | null;
  generationDurationLabel: string | null;
  hasGenerationReplay: boolean;
  thinking: string | null;
  hiddenFromAIHeader: ReactNode;
  contentStyle: CSSProperties;
  isHtmlContent: boolean;
  renderedContent: ReactNode;
  contentToCopy: string;
  quoteFormat: QuoteFormat;
  translationText: string | null;
  isTranslating: boolean;
  attachments: MessageAttachment[];
  saveMomentSource: SaveMomentSource;
  saveMomentDestinations?: readonly SaveMomentDestination[];
  isCloneSceneFromHereDisabled?: boolean;
  speech: MessageSpeech;
  onMessageClick: (e: MouseEvent<HTMLDivElement>) => void;
  onMessageDoubleClick: (e: MouseEvent<HTMLDivElement>) => void;
  onToggleCheckbox: (e: MouseEvent<HTMLButtonElement>) => void;
  onAvatarClick: () => void;
  onOpenProfile?: (anchorRect: DOMRect) => void;
  onOpenLightbox: (src: string, prompt: string | null) => void;
  onTranslate: () => void;
  onCancelTranslation: () => void;
  onEditStart?: () => void;
  onSaveEdit: (nextContent: string) => void | Promise<void>;
  onCancelEdit: () => void;
  onEdit?: (messageId: string, content: string) => void | Promise<void>;
  onRegenerate?: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onRegenerateClick?: () => void;
  onSetActiveSwipe?: (messageId: string, index: number) => void;
  onCreateNextSwipe?: () => void;
  onToggleConversationStart?: () => void;
  onToggleHiddenFromAI?: () => void;
  onPeekPrompt?: () => void;
  onOpenGenerationReplay: () => void;
  onOpenThinking: () => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
  onCloneSceneFromHere?: (messageId: string) => void;
  onSaveMomentDestination?: (destinationId: string, source: SaveMomentSource) => void | Promise<void>;
  onDelete?: () => void;
}

interface RoleplayMessageViewProps extends SharedMessageViewProps {
  roleplayAvatarStyle: RoleplayAvatarStyle;
  roleplayAvatarScale: number;
  roleplayBubbleBg: string;
}

export function RoleplayMessageView({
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
  setAvatarTailRef,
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
  roleplayAvatarStyle,
  roleplayAvatarScale,
  roleplayBubbleBg,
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
}: RoleplayMessageViewProps) {
  const showCompactAvatar = roleplayAvatarStyle === "circles" || roleplayAvatarStyle === "rectangles";
  const showPanelAvatar = roleplayAvatarStyle === "panel" && !isGrouped;
  const compactSizeStyle = showCompactAvatar ? getRoleplayCompactAvatarSizeStyle(roleplayAvatarStyle) : undefined;
  const showMsgNumber = messageIndex != null && (showActions || showMessageNumbers);
  const canOpenProfile = !isUser && !isMerged && Boolean(message.characterId && onOpenProfile);

  const renderName = () => {
    if (isGrouped) return null;
    if (isMerged) {
      return (
        <MergedCyclingName
          names={mergedNames}
          displayName={mergedDisplayName}
          colors={mergedNameColors}
          setIdentityBlockRef={setIdentityBlockRef}
          className="text-sm"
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
          className="mari-message-name rpg-char-name cursor-pointer text-sm font-semibold hover:underline"
          style={getNameColorStyle(nameColor)}
        >
          {displayName}
        </button>
      );
    }
    return (
      <span
        className={cn("mari-message-name text-sm font-semibold", !isUser && "rpg-char-name")}
        style={getNameColorStyle(nameColor)}
      >
        {displayName}
      </span>
    );
  };

  const bubbleInner = (
    <div className="min-w-0 flex-1 px-4 py-3">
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
            <div className="mt-2 flex items-center gap-2 border-t border-[var(--border)]/40 pt-2 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
              <span>Translating…</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelTranslation();
                }}
                className="ml-auto rounded px-1.5 py-0.5 text-[var(--foreground)] hover:bg-[var(--accent)]"
              >
                Cancel
              </button>
            </div>
          )}

          {!isTranslating && translationText && (
            <div className="mt-2 border-t border-[var(--border)]/40 pt-2 text-sm leading-relaxed whitespace-pre-wrap text-[var(--muted-foreground)]">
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
  );

  return (
    <div
      ref={msgRef}
      data-message-id={message.id}
      data-message-role={message.role}
      data-card-css="true"
      data-grouped={isGrouped ? "true" : undefined}
      onClick={onMessageClick}
      onDoubleClick={onMessageDoubleClick}
      style={{ "--roleplay-avatar-scale": roleplayAvatarScale } as CSSProperties}
      className={cn(
        "mari-message group/msg relative flex items-start gap-2.5 px-3 py-1.5",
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
            "mt-2 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors",
            isSelected
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--border)] bg-[var(--background)]",
          )}
        >
          {isSelected && <Check size="0.75rem" aria-hidden="true" />}
        </button>
      )}

      {showCompactAvatar && (
        <div className="flex shrink-0 flex-col items-center gap-1">
          {!isGrouped ? (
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
              shape={roleplayAvatarStyle === "rectangles" ? "rectangle" : "circle"}
              sizeStyle={compactSizeStyle}
              className={roleplayAvatarStyle === "circles" ? "rpg-avatar-glow" : undefined}
              onAvatarClick={onAvatarClick}
            />
          ) : (
            <div style={{ width: compactSizeStyle?.width }} aria-hidden="true" />
          )}
          {showMsgNumber && (
            <span className="text-[0.625rem] tabular-nums text-[var(--muted-foreground)]/70">#{messageIndex}</span>
          )}
        </div>
      )}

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
            "mari-message-meta mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs",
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
          {roleplayAvatarStyle === "panel" && showMsgNumber && (
            <span className="text-[0.625rem] tabular-nums text-[var(--muted-foreground)]/70">#{messageIndex}</span>
          )}
        </div>

        <div
          style={{ backgroundColor: roleplayBubbleBg }}
          className={cn(
            "relative max-w-full overflow-hidden rounded-2xl border border-[var(--border)]/50 shadow-sm",
            isStreaming && "rpg-streaming",
            showPanelAvatar ? (isUser ? "flex flex-row-reverse" : "flex") : "w-fit max-w-full",
            editing && "w-full",
          )}
        >
          {showPanelAvatar && (
            <RoleplayPanelAvatar
              isUser={isUser}
              isMerged={isMerged}
              displayName={displayName}
              avatarUrl={avatarUrl}
              avatarFilePath={avatarFilePath}
              avatarFilename={avatarFilename}
              mergedAvatars={mergedAvatars}
              setAvatarRef={setAvatarRef}
              setAvatarTailRef={setAvatarTailRef}
              roleplayBubbleBg={roleplayBubbleBg}
              onAvatarClick={onAvatarClick}
            />
          )}
          {bubbleInner}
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
          surface="roleplay"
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
          onToggleHiddenFromAI={onToggleHiddenFromAI}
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
