import { GraduationCap, Loader2, RefreshCw, X } from "lucide-react";

import type { CoachAdvice } from "../../../../engine/modes/roleplay/coach/coach-prompt";
import { cn } from "../../../../shared/lib/utils";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "../../shared/chat-ui/index";

export type RoleplayCoachCardState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; advice: CoachAdvice }
  | { status: "error"; message: string };

const QUIET_BUTTON =
  "rounded-lg px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40";

function Row({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt className="font-semibold text-[var(--card-foreground)]">{label}</dt>
      <dd className="leading-snug text-[var(--card-foreground)]/85">{text}</dd>
    </div>
  );
}

/**
 * The scene coach's advice, above the roleplay message box. It is only shown here: it is never
 * saved to the chat or sent to the character's model.
 */
export function RoleplayCoachCard({
  state,
  onAnother,
  onRetry,
  onClose,
}: {
  state: RoleplayCoachCardState;
  onAnother: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  if (state.status === "idle") return null;
  const title =
    state.status === "ready" && state.advice.verdict === "good" ? "Scene coach — this is working" : "Scene coach";

  return (
    <section
      aria-labelledby="roleplay-coach-title"
      className="mb-1.5 max-h-[45dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)]/95 px-3 py-2 text-xs text-[var(--card-foreground)] shadow-sm backdrop-blur"
    >
      <div className="mb-1 flex items-center gap-2">
        <GraduationCap size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
        <p id="roleplay-coach-title" className="flex-1 text-xs font-semibold">
          {title}
        </p>
        {state.status === "ready" && (
          <button
            type="button"
            onClick={onAnother}
            data-coach-another
            className={cn(QUIET_BUTTON, "inline-flex items-center gap-1")}
          >
            <RefreshCw size="0.75rem" aria-hidden="true" />
            Another angle
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close coach"
          title="Close"
          className={cn(QUIET_BUTTON, "p-1")}
        >
          <X size="0.875rem" aria-hidden="true" />
        </button>
      </div>

      {/* One live region for loading and advice (the error is its own alert), so each change is read once. */}
      <div aria-live="polite">
        {state.status === "loading" && (
          <p className="flex items-center gap-1.5 text-[var(--muted-foreground)]">
            <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            Reading the scene…
          </p>
        )}
        {state.status === "ready" && (
          <dl className="space-y-1.5">
            <Row label="What I see" text={state.advice.whatISee} />
            <Row label="Ask yourself" text={state.advice.askYourself} />
            {state.advice.tieItBack && <Row label="Tie it back" text={state.advice.tieItBack} />}
            <Row label="Try next" text={state.advice.tryNext} />
          </dl>
        )}
      </div>

      {state.status === "error" && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="min-w-[12rem] flex-1 leading-snug">
            {state.message}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-[var(--primary)] px-2.5 py-1 font-semibold text-[var(--primary-foreground)]"
          >
            Try again
          </button>
        </div>
      )}
    </section>
  );
}

/** The Coach button beside the roleplay message box's other input buttons. */
export function RoleplayCoachButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy}
      aria-label={busy ? "Coach is reading the scene" : "Coach"}
      title={busy ? "Coach is reading the scene" : "Coach"}
      className={cn(
        CHAT_INPUT_ICON_BUTTON_CLASS,
        busy ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
      )}
    >
      {busy ? <Loader2 size="1rem" className="animate-spin" /> : <GraduationCap size="1rem" />}
    </button>
  );
}
