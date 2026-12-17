import { GraduationCap, Loader2, Pencil, RefreshCw, X } from "lucide-react";
import { useState } from "react";

import { COACH_LIMITS } from "../../../../engine/modes/roleplay/coach/coach-prompt";
import type { CoachVerdict } from "../../../../engine/modes/roleplay/coach/coach-service";
import { cn } from "../../../../shared/lib/utils";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "../../shared/chat-ui/index";

export type RoleplayCoachCardState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; note: string; verdict: CoachVerdict | null }
  | { status: "error"; message: string };

const VERDICT_CHIP: Record<CoachVerdict, { label: string; tone: string }> = {
  nothing: { label: "Nothing to fix", tone: "border-emerald-400/40 bg-emerald-500/15" },
  tweak: { label: "Small tweak", tone: "border-amber-400/40 bg-amber-500/15" },
  fix: { label: "Worth fixing", tone: "border-red-400/40 bg-red-500/15" },
};

const QUIET_BUTTON =
  "rounded-lg px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40";

const BRIEF_PLACEHOLDER =
  "e.g. Critique like Ernest Hemingway. Help me write better sex scenes. I just want to have more fun. Keep it as realistic as possible.";

/** The box where the player tells this chat's coach what they want from it. */
function CoachBriefEditor({
  brief,
  saving,
  onSave,
  onCancel,
}: {
  brief: string;
  saving: boolean;
  onSave: (brief: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(brief);
  return (
    <form
      className="mt-2 space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text);
      }}
    >
      <label className="block text-[var(--muted-foreground)]" htmlFor="roleplay-coach-brief">
        What do you want from your coach in this chat?
      </label>
      <textarea
        id="roleplay-coach-brief"
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={COACH_LIMITS.briefChars}
        rows={2}
        placeholder={BRIEF_PLACEHOLDER}
        className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)]/60 px-2 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70"
      />
      <div className="flex items-center justify-end gap-1.5">
        <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-[var(--primary)] px-2.5 py-1 font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save and ask again"}
        </button>
      </div>
    </form>
  );
}

/**
 * The scene coach's few sentences, above the roleplay message box. The note is only shown here: it is
 * never saved to the chat or sent to the character's model. The brief is saved per chat.
 */
export function RoleplayCoachCard({
  state,
  brief,
  savingBrief,
  onAnother,
  onRetry,
  onClose,
  onSaveBrief,
}: {
  state: RoleplayCoachCardState;
  brief: string;
  savingBrief: boolean;
  onAnother: () => void;
  onRetry: () => void;
  onClose: () => void;
  onSaveBrief: (brief: string) => void;
}) {
  const [editingBrief, setEditingBrief] = useState(false);
  if (state.status === "idle") return null;

  return (
    <section
      aria-label="Scene coach"
      className="relative mb-1.5 max-h-[45dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)]/95 py-2 pl-3 pr-8 text-xs text-[var(--card-foreground)] shadow-sm backdrop-blur"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close coach"
        title="Close"
        className={cn(QUIET_BUTTON, "absolute right-1.5 top-1.5 p-1")}
      >
        <X size="0.875rem" aria-hidden="true" />
      </button>

      {/* One live region for loading and the note (the error is its own alert), so each change is read once. */}
      <div aria-live="polite" className="flex gap-2">
        <GraduationCap size="0.875rem" className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
        {state.status === "loading" && (
          <p className="flex items-center gap-1.5 text-[var(--muted-foreground)]">
            <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
            Reading the scene…
          </p>
        )}
        {state.status === "ready" && (
          <div className="space-y-1.5 leading-relaxed" data-coach-note="">
            {state.verdict && (
              <span
                data-coach-verdict={state.verdict}
                className={cn(
                  "inline-block rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--foreground)]",
                  VERDICT_CHIP[state.verdict].tone,
                )}
              >
                {VERDICT_CHIP[state.verdict].label}
              </span>
            )}
            {state.note.split(/\n{2,}/).map((paragraph, index) => (
              <p key={index} className="whitespace-pre-line">
                {paragraph}
              </p>
            ))}
          </div>
        )}
        {state.status === "error" && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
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
      </div>

      {state.status !== "loading" &&
        (editingBrief ? (
          <CoachBriefEditor
            brief={brief}
            saving={savingBrief}
            onCancel={() => setEditingBrief(false)}
            onSave={(next) => {
              setEditingBrief(false);
              onSaveBrief(next);
            }}
          />
        ) : (
          <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-5">
            {state.status === "ready" && (
              <button
                type="button"
                onClick={onAnother}
                data-coach-another
                className={cn(QUIET_BUTTON, "inline-flex items-center gap-1")}
              >
                <RefreshCw size="0.75rem" aria-hidden="true" />
                Another take
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingBrief(true)}
              data-coach-brief
              title={brief ? `Your brief: ${brief}` : "Tell your coach what you want help with"}
              className={cn(QUIET_BUTTON, "inline-flex min-w-0 max-w-full items-center gap-1")}
            >
              <Pencil size="0.75rem" className="shrink-0" aria-hidden="true" />
              <span className="truncate">{brief ? `Brief: ${brief}` : "Tell your coach what you want"}</span>
            </button>
          </div>
        ))}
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
