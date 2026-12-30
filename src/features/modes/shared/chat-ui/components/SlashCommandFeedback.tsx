import { Terminal, X } from "lucide-react";

import { cn } from "../../../../../shared/lib/utils";

interface SlashCommandFeedbackProps {
  feedback: string | null;
  onDismiss: () => void;
  className?: string;
}

const COMMAND_SPLIT_RE = /\s(?:\u2014|-)\s/;

function parseFeedback(raw: string): { title: string; bodyLines: string[] } {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmptyIdx === -1) {
    return { title: "Slash command", bodyLines: [] };
  }
  const titleLine = lines[firstNonEmptyIdx]!.trim().replace(/:+$/, "").trim() || "Slash command";
  return {
    title: titleLine,
    bodyLines: lines.slice(firstNonEmptyIdx + 1),
  };
}

export function SlashCommandFeedback({ feedback, onDismiss, className }: SlashCommandFeedbackProps) {
  if (!feedback || !feedback.trim()) return null;

  const { title, bodyLines } = parseFeedback(feedback);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "rounded-xl border border-[var(--border)] bg-[var(--card)]/95 text-xs text-[var(--card-foreground)] shadow-lg backdrop-blur-md",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-[var(--foreground)]">
          <Terminal size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="truncate">{title}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          title="Dismiss"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <X size="0.875rem" aria-hidden="true" />
        </button>
      </div>

      {bodyLines.length > 0 && (
        <div className="max-h-60 space-y-1.5 overflow-y-auto px-3 py-2.5 leading-relaxed">
          {bodyLines.map((rawLine, idx) => {
            const trimmed = rawLine.trim();

            if (!trimmed) {
              return <div key={idx} className="h-1.5" aria-hidden="true" />;
            }

            if (/^Tip:/i.test(trimmed)) {
              return (
                <div
                  key={idx}
                  className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[0.75rem] text-amber-300"
                >
                  {trimmed}
                </div>
              );
            }

            if (trimmed.endsWith(":") && !trimmed.startsWith("/") && !trimmed.startsWith("{{")) {
              return (
                <div
                  key={idx}
                  className="pt-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]"
                >
                  {trimmed.slice(0, -1)}
                </div>
              );
            }

            if (trimmed.startsWith("/") || trimmed.startsWith("{{")) {
              const splitMatch = COMMAND_SPLIT_RE.exec(trimmed);
              if (splitMatch) {
                const commandPart = trimmed.slice(0, splitMatch.index).trim();
                const detailPart = trimmed.slice(splitMatch.index + splitMatch[0].length).trim();
                return (
                  <div key={idx} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <code className="rounded bg-[var(--secondary)] px-1.5 py-0.5 font-mono text-[0.75rem] text-[var(--primary)]">
                      {commandPart}
                    </code>
                    <span className="text-[var(--muted-foreground)]">{detailPart}</span>
                  </div>
                );
              }
              return (
                <div key={idx}>
                  <code className="rounded bg-[var(--secondary)] px-1.5 py-0.5 font-mono text-[0.75rem] text-[var(--primary)]">
                    {trimmed}
                  </code>
                </div>
              );
            }

            return (
              <p key={idx} className="whitespace-pre-wrap text-[var(--foreground)]/90">
                {trimmed}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
