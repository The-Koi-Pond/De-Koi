import { SLOW_REPLY_HINT, useReplyWait } from "../../../shared/chat-ui/index";
import { conversationTypingLabel } from "../../lib/conversation-streaming-draft";

export function DelayedStatusRow({ name, status }: { name: string; status: string }) {
  const verb = name.includes(",") || name.includes(" & ") ? "are" : "is";
  const text =
    status === "dnd"
      ? `${name} ${verb} busy - they'll respond when they're back`
      : `${name} ${verb} away - they'll respond in a moment`;

  return (
    <div className="flex items-center gap-2 px-4 py-1.5 text-xs text-[var(--muted-foreground)]">
      <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function TypingIndicatorRow({
  names,
  recordingVoiceNote,
  cardCssId,
}: {
  names: string;
  recordingVoiceNote: boolean;
  cardCssId?: string;
}) {
  const label = conversationTypingLabel(names, recordingVoiceNote);
  return (
    <div
      className="mari-typing-indicator flex items-center gap-2 px-4 py-1.5 text-xs text-[var(--muted-foreground)]"
      data-card-css={cardCssId}
      data-typing-name={names}
      data-typing-activity={recordingVoiceNote ? "voice-note" : "typing"}
    >
      <span className="mari-typing-dots flex items-center gap-1" aria-hidden="true">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:150ms]" />
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:300ms]" />
      </span>
      <span className="mari-typing-text">{label}</span>
    </div>
  );
}

export function TypingWaitNote({ startedAt }: { startedAt: number | null }) {
  const { elapsed, slow } = useReplyWait(startedAt);
  if (!elapsed && !slow) return null;

  return (
    <div className="px-4 pb-1 text-[11px] text-[var(--muted-foreground)]">
      {elapsed && <span className="tabular-nums opacity-80">Waiting {elapsed}</span>}
      {slow && (
        <span className={elapsed ? "ml-1.5" : undefined} role="status">
          {SLOW_REPLY_HINT}
        </span>
      )}
    </div>
  );
}
