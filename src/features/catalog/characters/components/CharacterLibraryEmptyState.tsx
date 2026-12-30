import { User } from "lucide-react";

import { cn } from "../../../../shared/lib/utils";

interface CharacterLibraryEmptyStateProps {
  title: string;
  description?: string;
  tone?: "default" | "error";
  action?: {
    label: string;
    onClick: () => void;
  };
}

export function CharacterLibraryEmptyState({
  title,
  description,
  tone = "default",
  action,
}: CharacterLibraryEmptyStateProps) {
  const isError = tone === "error";

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border px-6 py-10 text-center",
        isError
          ? "border-[var(--destructive)]/30 bg-[var(--destructive)]/8"
          : "border-[var(--border)] bg-[var(--card)]/70",
      )}
    >
      {!isError && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--primary)]/12 text-[var(--primary)]">
          <User size="1.25rem" aria-hidden="true" />
        </div>
      )}
      <h3 className={cn("text-sm font-semibold", isError ? "text-[var(--destructive)]" : "text-[var(--foreground)]")}>
        {title}
      </h3>
      {description && (
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--muted-foreground)]">{description}</p>
      )}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={cn(
            "mt-4 rounded-xl px-3.5 py-2 text-xs font-medium transition-all",
            isError
              ? "bg-[var(--secondary)] text-[var(--secondary-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)]"
              : "bg-[var(--primary)] text-[var(--primary-foreground)] hover:brightness-110",
          )}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
