import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Wrench } from "lucide-react";
import {
  cardLintFieldLabel,
  fixCardLintFinding,
  lintCharacterCard,
  type CardLintFinding,
} from "../../../../engine/entities/character-card-lint";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUpdateCharacter } from "../hooks/use-characters";
import type { CardLintTarget } from "../lib/card-lint-target";

const MAX_PREVIEW_EDITS = 3;

export function CardLintReview({ characterId, name, data: initialData }: CardLintTarget) {
  const updateCharacter = useUpdateCharacter();
  const [data, setData] = useState<Record<string, unknown>>(initialData);
  const [fixedCount, setFixedCount] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fixError, setFixError] = useState<unknown>(null);

  useEffect(() => {
    setData(initialData);
    setFixedCount(0);
    setBusyId(null);
    setFixError(null);
  }, [characterId, initialData]);

  const findings = useMemo(() => lintCharacterCard(data), [data]);

  const handleFix = async (finding: CardLintFinding) => {
    if (busyId !== null) return;
    setBusyId(finding.id);
    setFixError(null);

    try {
      const patch = fixCardLintFinding(data, finding);
      await updateCharacter.mutateAsync({
        id: characterId,
        data: patch,
        versionSource: "card check",
        versionReason: `Before fixing: ${finding.title} (${cardLintFieldLabel(finding.field)})`,
      });
      setData((current) => ({ ...current, ...patch }));
      setFixedCount((count) => count + 1);
    } catch (error) {
      setFixError(error);
    } finally {
      setBusyId(null);
    }
  };

  if (findings.length === 0) {
    if (fixedCount === 0) return null;
    return (
      <div
        role="status"
        className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400"
      >
        <CheckCircle2 size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{name}: all fixed. The card from before each fix is in the character&apos;s Versions.</span>
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/35 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-xs font-semibold text-[var(--foreground)]">{name}</h3>
        <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[0.625rem] font-medium text-amber-400">
          {findings.length} {findings.length === 1 ? "issue" : "issues"}
        </span>
      </div>

      {fixError !== null && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
        >
          <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {toUserMessage(fixError, { fallback: "Couldn't save the fix." })} The card is unchanged, so try the fix
            again.
          </span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {findings.map((finding) => {
          const fieldLabel = cardLintFieldLabel(finding.field);
          const previewEdits = finding.edits.slice(0, MAX_PREVIEW_EDITS);
          const overflowCount = finding.edits.length - previewEdits.length;
          const isFixingThis = busyId === finding.id;

          return (
            <div
              key={finding.id}
              className="flex flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-[var(--foreground)]">{finding.title}</span>
                    <span className="rounded bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                      {fieldLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">{finding.why}</p>
                </div>

                <button
                  type="button"
                  disabled={busyId !== null}
                  aria-label={`Fix it: ${finding.title} in ${fieldLabel}`}
                  onClick={() => void handleFix(finding)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isFixingThis ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Wrench size="0.75rem" aria-hidden="true" />
                  )}
                  <span>Fix it</span>
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                {previewEdits.map((edit, index) => (
                  <div
                    key={`${finding.id}-edit-${index}`}
                    className="grid grid-cols-1 gap-1 rounded-md border border-[var(--border)]/70 bg-[var(--secondary)]/50 p-2 text-[0.6875rem]"
                  >
                    <div className="flex gap-2">
                      <span className="w-10 shrink-0 font-medium text-red-400">Now</span>
                      <span className="min-w-0 break-words font-mono text-[var(--muted-foreground)]">
                        {edit.before}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <span className="w-10 shrink-0 font-medium text-emerald-400">After</span>
                      <span className="min-w-0 break-words font-mono text-[var(--foreground)]">
                        {edit.after ? (
                          edit.after
                        ) : (
                          <em className="font-sans text-[var(--muted-foreground)]">(line removed)</em>
                        )}
                      </span>
                    </div>
                  </div>
                ))}

                {overflowCount > 0 && (
                  <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
                    …and {overflowCount} more {overflowCount === 1 ? "line" : "lines"} like these
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
