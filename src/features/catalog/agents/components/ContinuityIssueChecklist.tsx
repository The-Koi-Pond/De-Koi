import { useEffect, useMemo, useState } from "react";
import { CheckSquare, Square } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";

export function ContinuityIssueChecklist({ content, compact = false }: { content: string; compact?: boolean }) {
  const issues = useMemo(
    () =>
      content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    [content],
  );

  const [selectedIndexes, setSelectedIndexes] = useState<Set<number>>(() => new Set(issues.map((_, idx) => idx)));
  const [selectedOnly, setSelectedOnly] = useState(false);

  useEffect(() => {
    setSelectedIndexes(new Set(issues.map((_, idx) => idx)));
    setSelectedOnly(false);
  }, [content, issues]);

  if (issues.length === 0) return null;

  const selectedCount = selectedIndexes.size;
  const canHideUnselected = selectedCount > 0 && selectedCount < issues.length && !selectedOnly;

  const toggleIndex = (index: number) => {
    setSelectedIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const visibleEntries = issues
    .map((line, index) => ({ line, index, selected: selectedIndexes.has(index) }))
    .filter((entry) => !selectedOnly || entry.selected);

  return (
    <div className={cn("space-y-1.5", compact ? "text-[0.6875rem]" : "text-xs")}>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
        <span>
          {selectedCount} of {issues.length} selected
        </span>
        {selectedOnly ? (
          <button
            type="button"
            onClick={() => setSelectedOnly(false)}
            className="rounded px-1.5 py-0.5 font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/10"
          >
            Review all
          </button>
        ) : (
          <button
            type="button"
            disabled={!canHideUnselected}
            onClick={() => setSelectedOnly(true)}
            className="rounded px-1.5 py-0.5 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Hide unselected
          </button>
        )}
      </div>

      <ul className={cn("space-y-1", compact && "space-y-0.5")}>
        {visibleEntries.map(({ line, index, selected }) => (
          <li key={`${index}-${line}`}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => toggleIndex(index)}
              className={cn(
                "flex w-full items-start gap-1.5 rounded-md border text-left transition-colors",
                compact ? "px-1.5 py-1" : "px-2 py-1.5",
                selected
                  ? "border-[var(--primary)]/35 bg-[var(--primary)]/8 text-[var(--foreground)]"
                  : "border-[var(--border)]/50 bg-transparent text-[var(--muted-foreground)] opacity-70 hover:opacity-100",
              )}
            >
              {selected ? (
                <CheckSquare size="0.75rem" className="mt-0.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
              ) : (
                <Square size="0.75rem" className="mt-0.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-snug">{line}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
