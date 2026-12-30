import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Brain, Check, Eye, EyeOff, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import type { ConversationAvatarOverride } from "../../../../engine/contracts/types/character";
import type {
  CharacterWebResearchRequest,
  Message,
  MessageAttachment,
  MessageExtra,
  MessageSwipe,
} from "../../../../engine/contracts/types/chat";
import { formatTextQuotes, type QuoteFormat } from "../../../../shared/lib/dialogue-quotes";
import { applyInlineMarkdown, renderMarkdownBlocks, stabilizeStreamingMarkdown } from "../../../../shared/lib/markdown";
import { applyTextareaQuoteFormat } from "../../../../shared/lib/textarea-quotes";
import { cn, type AvatarCropValue } from "../../../../shared/lib/utils";
import { useChatStore } from "../../../../shared/stores/chat.store";
import type { ConversationMessageStyle } from "../../../../shared/stores/ui.store";
import {
  CharacterWebResearchCard,
  CharacterWebResearchSources,
  GenerationInterruptedStatus,
  GenerationReplayDetailsModal,
  ImagePromptPanel,
  MessageAttachmentImagePreview,
  MessageMemoryIndicators,
  MessageReasoningPanel,
  ResolvedAvatarImage,
  SLOW_REPLY_HINT,
  SwipeJumpControl,
  useReplyWait,
  type CharacterMap,
  type MessageSelectionToggle,
  type MessageSpeech,
  type PeekPromptOptions,
  type PersonaInfo,
  type RegenerateOptions,
  type SaveMomentSource,
} from "../../shared/chat-ui";
import type { BubbleGroupPosition } from "./conversation-view/types";
import { VoiceNotePlayer } from "./VoiceNotePlayer";

export const MESSAGE_EDIT_GESTURE_IGNORE_SELECTOR =
  "button, a, textarea, input, select, label, [role='button'], [contenteditable='true'], .mari-message-actions";

const DIRECT_IMAGE_URL_RE = /^https?:\/\/\S+\.(?:gif|png|jpe?g|webp)(?:\?[^\s]*)?$/i;
const MENTION_TOKEN_RE = /(@[\p{L}\p{N}_.-]+)/gu;

export type ConversationMessageExtra = Partial<MessageExtra> & Record<string, unknown>;

export const EMPTY_MESSAGE_EXTRA: ConversationMessageExtra = Object.freeze({});

export interface ConversationMessageProps {
  message: Message & {
    swipes?: Array<{ id?: string; content: string; characterId?: string | null; extra?: MessageSwipe["extra"] }>;
  };
  originalContent?: string;
  contentParts?: string[];
  visiblePartCount?: number;
  isStreaming?: boolean;
  isGrouped?: boolean;
  bubbleGroupPosition?: BubbleGroupPosition;
  actionsActive?: boolean;
  onActiveActionMessageChange?: (messageId: string | null) => void;
  isLastAssistantMessage?: boolean;
  characterMap?: CharacterMap;
  personaInfo?: PersonaInfo;
  chatCharacterIds?: string[];
  messageIndex?: number;
  messageOrderIndex?: number;
  multiSelectMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (toggle: MessageSelectionToggle) => void;
  messageStyle?: ConversationMessageStyle;
  typingLabel?: string;
  hideActions?: boolean;
  forceShowActions?: boolean;
  noHoverGroup?: boolean;
  forceCanRegenerate?: boolean;
  regenerateButtonTitle?: string;
  blockExternalImages?: boolean;
  showInlineReasoning?: boolean;
  onDelete?: (messageId: string) => void;
  onRegenerate?: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onEdit?: (messageId: string, content: string) => void | Promise<void>;
  onEditAndResend?: (messageId: string, content: string) => Promise<void>;
  onSetActiveSwipe?: (messageId: string, index: number) => void;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
  onToggleHiddenFromAI?: (messageId: string, current: boolean) => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onOpenCharacterProfile?: (characterId: string, anchorRect: DOMRect) => void;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
}

export interface ConversationAvatarRender {
  mode: "default" | "hide" | "emoji" | "image";
  src?: string | null;
  emoji?: string;
}

export interface ConversationMessageRenderContext {
  message: ConversationMessageProps["message"];
  extra: ConversationMessageExtra;
  isUser: boolean;
  isGrouped: boolean;
  bubbleGroupPosition: BubbleGroupPosition;
  isStreaming: boolean;
  messageStyle: ConversationMessageStyle;
  isBubbleStyle: boolean;
  cardCssId: string | undefined;
  displayName: string;
  nameColor: string | null;
  avatarRender: ConversationAvatarRender;
  avatarFilePath: string | null;
  avatarFilename: string | null;
  avatarCrop: AvatarCropValue | null;
  canOpenCharacterProfile: boolean;
  onOpenCharacterProfile?: (characterId: string, anchorRect: DOMRect) => void;
  timeLabel: string;
  genLabel: string | null;
  generationDurationLabel: string | null;
  generationDurationTitle: string;
  messageIndex?: number;
  showMessageNumbers: boolean;
  chatFontSize: number;
  quoteFormat: QuoteFormat;
  blockExternalImages: boolean;
  renderedContent: string;
  editInitialContent: string;
  visibleParts?: string[];
  typingLabel?: string;
  voiceNoteAttachment: MessageAttachment | null;
  imageAttachments: Array<{ attachment: MessageAttachment; index: number }>;
  canRegenerateAttachment: (attachment: MessageAttachment) => boolean;
  onRegenerateAttachment: (attachment: MessageAttachment, index: number) => void;
  onRemoveAttachment: (index: number) => void;
  regeneratingAttachmentKey: string | null;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (nextContent: string) => Promise<void>;
  onEditAndResend?: (nextContent: string) => Promise<void>;
  isHiddenFromAI: boolean;
  isHiddenCollapsed: boolean;
  hiddenFromAIHeader: ReactNode;
  onToggleHiddenFromAI?: (messageId: string, current: boolean) => void;
  hideActions: boolean;
  showActions: boolean;
  forceShowActions: boolean;
  noHoverGroup: boolean;
  copied: boolean;
  handleCopy: () => void;
  speech: MessageSpeech;
  translatedText: string | null;
  isTranslating: boolean;
  onTranslate: (content: string) => void;
  onCancelTranslation: () => void;
  canRegenerate: boolean;
  onRegenerate?: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  regenerateButtonTitle: string;
  regenerateGuidedClass: string | undefined;
  hasSwipes: boolean;
  onSetActiveSwipe?: (messageId: string, index: number) => void;
  onCreateNextSwipe?: () => void;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
  activePromptSnapshot: Message["extra"]["generationPromptSnapshot"] | null;
  generationReplay: NonNullable<MessageExtra["generationReplay"]> | null;
  showGenerationReplay: boolean;
  onShowGenerationReplay: () => void;
  onCloseGenerationReplay: () => void;
  thinking: string | null;
  showInlineReasoning: boolean;
  showThinking: boolean;
  onShowThinking: () => void;
  onCloseThinking: () => void;
  webResearchRequest: CharacterWebResearchRequest | null;
  webResearchSources: Array<{ title: string; url: string }> | null;
  generationInterrupted: MessageExtra["generationInterrupted"] | null;
  lightboxSrc: string | null;
  lightboxPrompt: string | null;
  onOpenLightbox: (src: string, prompt: string | null) => void;
  onCloseLightbox: () => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  branchPending: boolean;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
  onDelete?: (messageId: string) => void;
  multiSelectMode: boolean;
  isSelected: boolean;
  onToggleSelect?: (shiftKey: boolean) => void;
  reactorName: (by: string) => string;
  handleMessageClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
  handleMessageKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  handleMessageDoubleClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
}

export function formatGenerationDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, durationMs) / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (seconds === 60) {
    return `${minutes + 1}m 00s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function readGenerationDurationMs(generationInfo: unknown): number | null {
  if (!generationInfo || typeof generationInfo !== "object" || Array.isArray(generationInfo)) return null;
  const record = generationInfo as Record<string, unknown>;
  const durationMs = record.durationMs ?? record.duration_ms;
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    return durationMs;
  }
  const durationSec = record.duration;
  if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
    return durationSec * 1000;
  }
  return null;
}

export function resolveConversationAvatar(
  info:
    | {
        conversationAvatar?: ConversationAvatarOverride;
        conversationAvatarSrc?: string | null;
      }
    | undefined,
  fallbackUrl: string | null,
): ConversationAvatarRender {
  const override = info?.conversationAvatar;
  if (!override || override.mode === "default") {
    return { mode: "default", src: fallbackUrl };
  }
  if (override.mode === "hide") {
    return { mode: "hide" };
  }
  if (override.mode === "emoji") {
    const emoji = override.value?.trim();
    return emoji ? { mode: "emoji", emoji } : { mode: "default", src: fallbackUrl };
  }
  if (override.mode === "sprite" || override.mode === "gallery") {
    const src = info?.conversationAvatarSrc;
    return src ? { mode: "image", src } : { mode: "default", src: fallbackUrl };
  }
  return { mode: "default", src: fallbackUrl };
}

export function HiddenFromAIConversationButton({
  isHiddenFromAI,
  collapseHiddenMessages,
  isHiddenCollapsed,
  onToggleExpand,
}: {
  isHiddenFromAI: boolean;
  collapseHiddenMessages: boolean;
  isHiddenCollapsed: boolean;
  onToggleExpand: () => void;
}) {
  if (!isHiddenFromAI) return null;

  if (!collapseHiddenMessages) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-[0.625rem] font-medium text-amber-500"
        title="Hidden from AI"
      >
        <EyeOff size="0.65rem" aria-hidden="true" />
        <span>Hidden from AI</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onToggleExpand();
      }}
      aria-label={isHiddenCollapsed ? "Expand hidden from AI message" : "Collapse hidden from AI message"}
      aria-expanded={!isHiddenCollapsed}
      className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[0.625rem] font-medium text-amber-500 transition-colors hover:bg-amber-500/20"
    >
      {isHiddenCollapsed ? <Eye size="0.65rem" aria-hidden="true" /> : <EyeOff size="0.65rem" aria-hidden="true" />}
      <span>{isHiddenCollapsed ? "Hidden from AI · Show" : "Hidden from AI · Hide"}</span>
    </button>
  );
}

export function MsgAction({
  icon,
  onClick,
  title,
  className,
  disabled,
  tabIndex,
}: {
  icon: ReactNode;
  onClick: () => void;
  title: string;
  className?: string;
  disabled?: boolean;
  tabIndex?: number;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      title={title}
      aria-label={title}
      disabled={disabled}
      tabIndex={tabIndex}
      className={cn(
        "rounded p-1 text-foreground/70 transition-colors hover:bg-foreground/20 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
    >
      {icon}
    </button>
  );
}

export function MessageSelectCheckbox({ isSelected }: { isSelected: boolean }) {
  return (
    <span
      className={cn(
        "flex h-4 w-4 items-center justify-center rounded border transition-colors",
        isSelected
          ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
          : "border-[var(--border)] bg-[var(--background)]",
      )}
    >
      {isSelected && <Check size="0.7rem" aria-hidden="true" />}
    </span>
  );
}

function ConversationMessageEditForm({
  initialContent,
  quoteFormat,
  isUser,
  onCancel,
  onSave,
  onSaveAndResend,
}: {
  initialContent: string;
  quoteFormat: QuoteFormat;
  isUser: boolean;
  onCancel: () => void;
  onSave: (nextContent: string) => Promise<void>;
  onSaveAndResend?: (nextContent: string) => Promise<void>;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [submitting, setSubmitting] = useState<"save" | "resend" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formattedInitial = formatTextQuotes(initialContent, quoteFormat);

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 56)}px`;
  };

  useLayoutEffect(() => {
    autoResize();
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const length = el.value.length;
    el.setSelectionRange(length, length);
  }, []);

  const submit = async (mode: "save" | "resend") => {
    const el = textareaRef.current;
    if (!el || submitting) return;
    const formatted = applyTextareaQuoteFormat(el, quoteFormat);
    setSubmitting(mode);
    setError(null);
    try {
      if (mode === "resend" && onSaveAndResend) {
        await onSaveAndResend(formatted);
      } else {
        await onSave(formatted);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save edit.");
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="w-full min-w-[14rem] space-y-2" onClick={(event) => event.stopPropagation()}>
      <textarea
        ref={textareaRef}
        defaultValue={formattedInitial}
        disabled={submitting !== null}
        aria-label="Edit message"
        className="w-full resize-none overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]/95 px-3 py-2 text-inherit leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)]/40"
        onInput={(event) => {
          applyTextareaQuoteFormat(event.currentTarget, quoteFormat);
          autoResize();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && submitting === null) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
            return;
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            void submit("save");
          }
        }}
      />
      {error && <p className="text-xs text-[var(--destructive)]">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting !== null}
          className="rounded-md border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] disabled:opacity-50"
        >
          cancel
        </button>
        <button
          type="button"
          onClick={() => void submit("save")}
          disabled={submitting !== null}
          className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {submitting === "save" ? "saving…" : "save"}
        </button>
        {isUser && onSaveAndResend && (
          <button
            type="button"
            onClick={() => void submit("resend")}
            disabled={submitting !== null}
            className="rounded-md border border-[var(--primary)]/50 bg-[var(--primary)]/15 px-2.5 py-1 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:opacity-50"
          >
            {submitting === "resend" ? "resending…" : "save & resend"}
          </button>
        )}
      </div>
    </div>
  );
}

function ConversationStreamingPending({ chatId, typingLabel }: { chatId: string; typingLabel?: string }) {
  const phase = useChatStore((state) => state.generationPhaseByChatId.get(chatId) ?? null);
  const startedAt = useChatStore((state) => state.generationPhaseStartedAtByChatId.get(chatId) ?? null);
  const label = phase ?? typingLabel ?? null;
  const wait = useReplyWait(label ? startedAt : null);

  return (
    <>
      <div
        className="mari-streaming-pending mari-message-typing inline-flex items-center gap-2 py-0.5"
        role="status"
        aria-label={label ?? "Assistant response is starting"}
      >
        <span className="mari-streaming-pending-glow" aria-hidden="true" />
        <span className="mari-streaming-pending-line" aria-hidden="true" />
        {label && (
          <span className="mari-streaming-pending-phase" aria-hidden="true">
            {label}
            {wait.elapsed && <span className="tabular-nums"> · {wait.elapsed}</span>}
          </span>
        )}
      </div>
      {wait.slow && (
        <p className="mari-streaming-pending-hint mt-1 text-xs text-[var(--muted-foreground)]" aria-live="polite">
          {SLOW_REPLY_HINT}
        </p>
      )}
    </>
  );
}

function highlightMentionsInNodes(nodes: ReactNode[], keyPrefix: string): ReactNode[] {
  const result: ReactNode[] = [];
  let keyCounter = 0;

  for (const node of nodes) {
    if (typeof node !== "string" || !node.includes("@")) {
      result.push(node);
      continue;
    }

    let lastIndex = 0;
    let match: RegExpExecArray | null;
    MENTION_TOKEN_RE.lastIndex = 0;
    while ((match = MENTION_TOKEN_RE.exec(node)) !== null) {
      const start = match.index;
      const prevChar = start > 0 ? node[start - 1] : "";
      if (prevChar && /[\p{L}\p{N}._%+-]/u.test(prevChar)) {
        continue;
      }
      if (start > lastIndex) {
        result.push(node.slice(lastIndex, start));
      }
      result.push(
        <span
          key={`${keyPrefix}m${keyCounter++}`}
          className="mari-mention rounded bg-[var(--primary)]/15 px-1 font-medium text-[var(--primary)]"
        >
          {match[1]}
        </span>,
      );
      lastIndex = start + match[0].length;
    }

    if (lastIndex < node.length) {
      result.push(node.slice(lastIndex));
    }
  }

  return result;
}

function renderConversationTextSegment({
  text,
  keyBase,
  isStreaming,
  blockExternalImages,
  onOpenLightbox,
}: {
  text: string;
  keyBase: string;
  isStreaming: boolean;
  blockExternalImages: boolean;
  onOpenLightbox: (src: string, prompt: string | null) => void;
}): ReactNode {
  const trimmed = text.trim();
  if (!isStreaming && DIRECT_IMAGE_URL_RE.test(trimmed)) {
    if (blockExternalImages) {
      return (
        <a
          href={trimmed}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="text-blue-400 underline hover:text-blue-300"
        >
          [External image]
        </a>
      );
    }
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpenLightbox(trimmed, null);
        }}
        className="my-1 block cursor-zoom-in overflow-hidden rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
        aria-label="Open image"
      >
        <img
          src={trimmed}
          alt="Shared image"
          className="max-h-64 max-w-full rounded-lg object-contain sm:max-w-sm"
          loading="lazy"
          decoding="async"
        />
      </button>
    );
  }

  const stabilized = isStreaming ? stabilizeStreamingMarkdown(text) : text;
  return renderMarkdownBlocks(
    stabilized,
    (segment, kp) => highlightMentionsInNodes(applyInlineMarkdown(segment, kp, 0, { blockExternalImages }), kp),
    keyBase,
    { blockExternalImages },
  );
}

function bubbleCornerClasses(position: BubbleGroupPosition, isUser: boolean): string {
  if (position === "single") return "rounded-2xl";
  if (isUser) {
    if (position === "first") return "rounded-2xl rounded-br-md";
    if (position === "middle") return "rounded-2xl rounded-r-md";
    return "rounded-2xl rounded-tr-md";
  }
  if (position === "first") return "rounded-2xl rounded-bl-md";
  if (position === "middle") return "rounded-2xl rounded-l-md";
  return "rounded-2xl rounded-tl-md";
}

function resolvePartPosition(
  partIndex: number,
  partCount: number,
  basePosition: BubbleGroupPosition,
): BubbleGroupPosition {
  if (partCount <= 1) return basePosition;
  if (partIndex === 0) {
    return basePosition === "middle" || basePosition === "last" ? "middle" : "first";
  }
  if (partIndex === partCount - 1) {
    return basePosition === "first" || basePosition === "middle" ? "middle" : "last";
  }
  return "middle";
}

export function ConversationMessageBodyContent({ context }: { context: ConversationMessageRenderContext }) {
  if (context.isHiddenCollapsed) {
    return null;
  }

  const contentStyle = { fontSize: `${context.chatFontSize}px` };

  const renderEditForm = () => (
    <ConversationMessageEditForm
      initialContent={context.editInitialContent}
      quoteFormat={context.quoteFormat}
      isUser={context.isUser}
      onCancel={context.onCancelEdit}
      onSave={context.onSaveEdit}
      onSaveAndResend={context.onEditAndResend}
    />
  );

  const renderSupplementalBlocks = () => (
    <>
      {context.showInlineReasoning && !context.isUser && <MessageReasoningPanel reasoning={context.thinking} />}
      {!context.isUser && context.webResearchRequest && (
        <CharacterWebResearchCard
          chatId={context.message.chatId}
          messageId={context.message.id}
          request={context.webResearchRequest}
          onRegenerate={context.onRegenerate}
        />
      )}
      {!context.isUser && context.generationInterrupted && (
        <GenerationInterruptedStatus
          interruption={context.generationInterrupted}
          messageId={context.message.id}
          forCharacterId={context.message.characterId}
          onRegenerate={context.onRegenerate}
        />
      )}
      {!context.isUser && context.webResearchSources && (
        <CharacterWebResearchSources sources={context.webResearchSources} />
      )}
    </>
  );

  if (context.editing) {
    return (
      <div
        className={cn(
          "mari-message-content w-full",
          context.isBubbleStyle &&
            "texting-bubble rounded-2xl border border-[var(--border)] bg-[var(--card)] px-3 py-2",
        )}
        style={contentStyle}
      >
        {renderEditForm()}
      </div>
    );
  }

  if (!context.isStreaming && context.voiceNoteAttachment) {
    return (
      <div className="mari-message-content max-w-full" style={contentStyle}>
        <VoiceNotePlayer
          chatId={context.message.chatId}
          filename={context.voiceNoteAttachment.filename ?? context.voiceNoteAttachment.name ?? null}
          url={context.voiceNoteAttachment.url ?? null}
          transcript={context.renderedContent}
        />
        {renderSupplementalBlocks()}
      </div>
    );
  }

  if (context.isStreaming && !context.renderedContent.trim()) {
    return (
      <div
        className={cn(
          "mari-message-content break-words",
          context.isBubbleStyle &&
            cn(
              "texting-bubble px-3.5 py-2",
              bubbleCornerClasses(context.bubbleGroupPosition, context.isUser),
              context.isUser ? "texting-bubble-user" : "texting-bubble-other",
            ),
        )}
        style={contentStyle}
      >
        <ConversationStreamingPending chatId={context.message.chatId} typingLabel={context.typingLabel} />
      </div>
    );
  }

  const parts =
    context.visibleParts && context.visibleParts.length > 1 ? context.visibleParts : [context.renderedContent];

  if (context.isBubbleStyle) {
    return (
      <>
        <div className={cn("flex max-w-full flex-col gap-1", context.isUser ? "items-end" : "items-start")}>
          {parts.map((part, idx) => {
            const partPos = resolvePartPosition(idx, parts.length, context.bubbleGroupPosition);
            const isLastPart = idx === parts.length - 1;
            const rendered = renderConversationTextSegment({
              text: part,
              keyBase: `${context.message.id}-p${idx}`,
              isStreaming: context.isStreaming && isLastPart,
              blockExternalImages: context.blockExternalImages,
              onOpenLightbox: context.onOpenLightbox,
            });
            return (
              <div
                key={`${context.message.id}-part-${idx}`}
                className={cn(
                  "mari-message-content texting-bubble max-w-full break-words whitespace-pre-wrap px-3.5 py-2 leading-relaxed",
                  bubbleCornerClasses(partPos, context.isUser),
                  context.isUser ? "texting-bubble-user" : "texting-bubble-other",
                )}
                style={contentStyle}
              >
                {context.isStreaming && isLastPart ? <div className="mari-streaming-reveal">{rendered}</div> : rendered}
              </div>
            );
          })}
        </div>
        {renderSupplementalBlocks()}
      </>
    );
  }

  return (
    <>
      <div
        className={cn(
          "mari-message-content break-words whitespace-pre-wrap leading-relaxed",
          parts.length > 1 && "space-y-1.5",
        )}
        style={contentStyle}
      >
        {parts.map((part, idx) => {
          const isLastPart = idx === parts.length - 1;
          const rendered = renderConversationTextSegment({
            text: part,
            keyBase: `${context.message.id}-p${idx}`,
            isStreaming: context.isStreaming && isLastPart,
            blockExternalImages: context.blockExternalImages,
            onOpenLightbox: context.onOpenLightbox,
          });
          if (parts.length === 1) {
            return context.isStreaming ? (
              <div key="single" className="mari-streaming-reveal">
                {rendered}
              </div>
            ) : (
              rendered
            );
          }
          return (
            <div key={`${context.message.id}-part-${idx}`}>
              {context.isStreaming && isLastPart ? <div className="mari-streaming-reveal">{rendered}</div> : rendered}
            </div>
          );
        })}
      </div>
      {renderSupplementalBlocks()}
    </>
  );
}

export function ConversationMessageTranslation({ context }: { context: ConversationMessageRenderContext }) {
  if (context.isHiddenCollapsed || context.editing) return null;

  if (context.isTranslating) {
    return (
      <div className="mt-1.5 flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
        <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
        <span>Translating…</span>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            context.onCancelTranslation();
          }}
          className="rounded px-1.5 py-0.5 transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (!context.translatedText) return null;

  return (
    <div className="mt-1.5 rounded-lg border border-[var(--border)]/60 bg-[var(--secondary)]/45 px-3 py-1.5 text-sm leading-relaxed whitespace-pre-wrap text-[var(--muted-foreground)]">
      {context.translatedText}
    </div>
  );
}

export function ConversationMessageAttachments({
  context,
  className,
}: {
  context: ConversationMessageRenderContext;
  className?: string;
}) {
  if (
    context.editing ||
    context.isHiddenCollapsed ||
    context.imageAttachments.length === 0 ||
    DIRECT_IMAGE_URL_RE.test(context.renderedContent.trim())
  ) {
    return null;
  }

  return (
    <div className={className}>
      {context.imageAttachments.map(({ attachment, index }) => {
        const attachmentKey = `${attachment.galleryId ?? attachment.filename ?? attachment.url ?? "img"}-${index}`;
        const canRegenerate = context.canRegenerateAttachment(attachment);
        const isRegeneratingThis = context.regeneratingAttachmentKey === attachmentKey;

        return (
          <MessageAttachmentImagePreview
            key={attachmentKey}
            attachment={attachment}
            className="group/att relative inline-block overflow-hidden rounded-lg border border-[var(--border)]/60 bg-black/10"
            buttonClassName="block cursor-zoom-in overflow-hidden focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
            imageClassName="max-h-64 max-w-full rounded-lg object-contain sm:max-w-sm"
            onOpen={(src, event) => {
              event.stopPropagation();
              context.onOpenLightbox(src, attachment.prompt ?? null);
            }}
          >
            <div className="absolute top-1.5 right-1.5 flex items-center gap-1 transition-opacity sm:opacity-0 sm:group-hover/att:opacity-100 sm:group-focus-within/att:opacity-100">
              {canRegenerate && (
                <button
                  type="button"
                  aria-label="Regenerate image"
                  title="Regenerate image"
                  disabled={isRegeneratingThis}
                  onClick={(event) => {
                    event.stopPropagation();
                    context.onRegenerateAttachment(attachment, index);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/90 transition-colors hover:bg-black/90 disabled:opacity-50"
                >
                  {isRegeneratingThis ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size="0.75rem" aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="button"
                aria-label="Remove image"
                title="Remove image"
                disabled={isRegeneratingThis}
                onClick={(event) => {
                  event.stopPropagation();
                  context.onRemoveAttachment(index);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/90 transition-colors hover:bg-red-600/90 disabled:opacity-50"
              >
                <X size="0.75rem" aria-hidden="true" />
              </button>
            </div>
          </MessageAttachmentImagePreview>
        );
      })}
    </div>
  );
}

export function ConversationMessageSwipeControl({
  context,
  variant,
}: {
  context: ConversationMessageRenderContext;
  variant: "bubble" | "line";
}) {
  if (context.hideActions || !context.hasSwipes || !context.onSetActiveSwipe) return null;

  return (
    <SwipeJumpControl
      className={cn("text-xs text-[var(--muted-foreground)]", variant === "line" ? "mt-1.5" : "mt-0.5")}
      activeSwipeIndex={context.message.activeSwipeIndex}
      swipeCount={context.message.swipeCount ?? 1}
      onSetActiveSwipe={(index) => context.onSetActiveSwipe?.(context.message.id, index)}
      onCreateNextSwipe={context.onCreateNextSwipe}
    />
  );
}

export function ConversationMessageAvatarColumn({ context }: { context: ConversationMessageRenderContext }) {
  if (context.avatarRender.mode === "hide") return null;
  if (context.isBubbleStyle && context.isUser) return null;

  const sizeClass = context.isBubbleStyle ? "h-8 w-8" : "h-9 w-9";
  if (context.isGrouped) {
    return <div className={cn("shrink-0", sizeClass)} aria-hidden="true" />;
  }

  const initial = (context.displayName.trim()[0] ?? "?").toUpperCase();
  const hasImage =
    (context.avatarRender.mode === "image" && Boolean(context.avatarRender.src)) ||
    (context.avatarRender.mode === "default" &&
      Boolean(context.avatarRender.src || context.avatarFilePath || context.avatarFilename));

  const renderAvatarVisual = () => {
    if (context.avatarRender.mode === "emoji") {
      return (
        <span
          className={cn(
            "flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--secondary)] text-base leading-none",
            sizeClass,
          )}
          aria-hidden="true"
        >
          {context.avatarRender.emoji}
        </span>
      );
    }

    if (context.avatarRender.mode === "image" && context.avatarRender.src) {
      return (
        <span className={cn("relative block overflow-hidden rounded-full bg-[var(--secondary)]", sizeClass)}>
          <img
            src={context.avatarRender.src}
            alt={context.displayName}
            className="h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
        </span>
      );
    }

    if (hasImage) {
      return (
        <span className={cn("relative block overflow-hidden rounded-full bg-[var(--secondary)]", sizeClass)}>
          <ResolvedAvatarImage
            src={context.avatarRender.src}
            avatarFilePath={context.avatarFilePath}
            avatarFilename={context.avatarFilename}
            alt={context.displayName}
            crop={context.avatarCrop}
            thumbnailSize={128}
            className="h-full w-full object-cover"
          />
        </span>
      );
    }

    return (
      <span
        className={cn(
          "flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)]",
          sizeClass,
        )}
        aria-hidden="true"
      >
        {initial}
      </span>
    );
  };

  if (context.canOpenCharacterProfile && context.message.characterId && context.onOpenCharacterProfile) {
    const characterId = context.message.characterId;
    return (
      <div className="shrink-0">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            context.onOpenCharacterProfile?.(characterId, event.currentTarget.getBoundingClientRect());
          }}
          aria-label={`Open ${context.displayName} profile`}
          className="block rounded-full transition-transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
        >
          {renderAvatarVisual()}
        </button>
      </div>
    );
  }

  return <div className="shrink-0">{renderAvatarVisual()}</div>;
}

export function ConversationMessageMeta({ context }: { context: ConversationMessageRenderContext }) {
  const showName = !context.isGrouped && !(context.isBubbleStyle && context.isUser);
  const showNumber = context.showMessageNumbers && context.messageIndex != null;
  const nameStyle = context.nameColor ? { color: context.nameColor } : undefined;

  const renderName = () => {
    if (!showName) return null;
    if (context.canOpenCharacterProfile && context.message.characterId && context.onOpenCharacterProfile) {
      const characterId = context.message.characterId;
      return (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            context.onOpenCharacterProfile?.(characterId, event.currentTarget.getBoundingClientRect());
          }}
          aria-label={`Open ${context.displayName} profile`}
          className="mari-message-name cursor-pointer text-xs font-semibold text-[var(--foreground)] hover:underline"
          style={nameStyle}
        >
          {context.displayName}
        </button>
      );
    }

    return (
      <span className="mari-message-name text-xs font-semibold text-[var(--foreground)]" style={nameStyle}>
        {context.displayName}
      </span>
    );
  };

  return (
    <div
      className={cn(
        "mari-message-meta mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs",
        context.isBubbleStyle && context.isUser && "justify-end",
      )}
    >
      {renderName()}
      {context.timeLabel && (
        <span className="mari-message-timestamp text-[0.6875rem] text-[var(--muted-foreground)]/80">
          {context.timeLabel}
        </span>
      )}
      {context.genLabel && (
        <span className="text-[0.6875rem] text-[var(--muted-foreground)]/75">{context.genLabel}</span>
      )}
      <MessageMemoryIndicators isUser={context.isUser} memoryCapture={context.extra.memoryCapture ?? null} />
      {showNumber && (
        <span className="text-[0.625rem] tabular-nums text-[var(--muted-foreground)]/70">#{context.messageIndex}</span>
      )}
      {context.hiddenFromAIHeader}
    </div>
  );
}

export function ConversationMessageSystem({ context }: { context: ConversationMessageRenderContext }) {
  return (
    <div
      className={cn(
        "mari-message mari-message-system group relative my-2 flex items-center justify-center gap-2 px-4 py-1 text-center text-xs text-[var(--muted-foreground)]",
        context.multiSelectMode && context.isSelected && "rounded-lg bg-[var(--destructive)]/10",
      )}
      data-message-id={context.message.id}
      data-message-role={context.message.role}
      onClick={context.handleMessageClick}
      onKeyDown={context.handleMessageKeyDown}
    >
      {context.multiSelectMode && (
        <button
          type="button"
          role="checkbox"
          aria-checked={context.isSelected}
          aria-label={context.isSelected ? "Deselect message" : "Select message"}
          className="border-0 bg-transparent p-0 text-inherit"
          onClick={(event) => {
            event.stopPropagation();
            context.onToggleSelect?.(event.shiftKey);
          }}
        >
          <MessageSelectCheckbox isSelected={context.isSelected} />
        </button>
      )}
      <span className="max-w-xl whitespace-pre-wrap rounded-full border border-[var(--border)]/60 bg-[var(--card)]/70 px-3 py-1">
        {context.renderedContent}
      </span>
      {!context.hideActions && context.onDelete && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            context.onDelete?.(context.message.id);
          }}
          title="Delete"
          aria-label="Delete"
          className="rounded p-1 text-[var(--muted-foreground)] opacity-0 transition-opacity hover:text-[var(--destructive)] group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Trash2 size="0.75rem" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function ConversationMessageOverlays({ context }: { context: ConversationMessageRenderContext }) {
  const { showThinking, lightboxSrc, onCloseLightbox, onCloseThinking } = context;

  useEffect(() => {
    if (!showThinking && !lightboxSrc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lightboxSrc) onCloseLightbox();
      else if (showThinking) onCloseThinking();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxSrc, onCloseLightbox, onCloseThinking, showThinking]);

  const portalTarget = typeof document !== "undefined" ? document.body : null;

  return (
    <>
      {context.showThinking &&
        context.thinking &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs max-md:pt-[env(safe-area-inset-top)]"
            onClick={context.onCloseThinking}
            role="dialog"
            aria-modal="true"
            aria-label="Model Thoughts"
          >
            <div
              className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                  <Brain size="1rem" className="text-[var(--primary)]" aria-hidden="true" />
                  <span>Model Thoughts</span>
                </div>
                <button
                  type="button"
                  onClick={context.onCloseThinking}
                  aria-label="Close thoughts"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="1rem" aria-hidden="true" />
                </button>
              </div>
              <div className="overflow-y-auto px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-[var(--muted-foreground)]">
                {context.thinking}
              </div>
            </div>
          </div>,
          portalTarget,
        )}

      {context.generationReplay && (
        <GenerationReplayDetailsModal
          open={context.showGenerationReplay}
          replay={context.generationReplay}
          onClose={context.onCloseGenerationReplay}
        />
      )}

      {context.lightboxSrc &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/85 p-4 backdrop-blur-sm max-md:pt-[env(safe-area-inset-top)]"
            onClick={context.onCloseLightbox}
            role="dialog"
            aria-modal="true"
            aria-label="Image preview"
          >
            <button
              type="button"
              onClick={context.onCloseLightbox}
              aria-label="Close image"
              className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white/90 transition-colors hover:bg-black/80"
            >
              <X size="1.125rem" aria-hidden="true" />
            </button>
            <img
              src={context.lightboxSrc}
              alt=""
              className="max-h-[82vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            />
            {context.lightboxPrompt && (
              <div className="w-full max-w-2xl" onClick={(event) => event.stopPropagation()}>
                <ImagePromptPanel prompt={context.lightboxPrompt} />
              </div>
            )}
          </div>,
          portalTarget,
        )}
    </>
  );
}
