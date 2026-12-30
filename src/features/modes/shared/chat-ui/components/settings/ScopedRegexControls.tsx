import { useMemo } from "react";

import { boolish } from "../../../../../../engine/generation/runtime-records";
import { cn } from "../../../../../../shared/lib/utils";
import { regexScriptTargetCharacterIds, type RegexScriptRow } from "../../../../../catalog/regex-scripts/index";
import type { ScopedRegexModeValue } from "../../lib/chat-settings-metadata";

const MODE_OPTIONS: ReadonlyArray<{ value: ScopedRegexModeValue; label: string }> = [
  { value: "disabled", label: "Disabled" },
  { value: "exclusive", label: "Exclusive" },
  { value: "chat", label: "Chat" },
];

const SCOPED_REGEX_EXPLANATIONS: Record<ScopedRegexModeValue, string> = {
  disabled: "Character-scoped regex scripts are disabled for this chat.",
  exclusive: "Each character's scoped regex scripts apply only to their own messages.",
  chat: "Character-scoped regex scripts apply across all messages in this chat.",
};

export function ScopedRegexModeSelector({
  mode,
  onChange,
}: {
  mode: ScopedRegexModeValue;
  onChange: (mode: ScopedRegexModeValue) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div
        role="group"
        aria-label="Scoped regex mode"
        className="grid grid-cols-3 overflow-hidden rounded-lg ring-1 ring-[var(--border)]"
      >
        {MODE_OPTIONS.map((option, index) => {
          const active = mode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={cn(
                "px-2 py-1.5 text-[0.6875rem] font-medium transition-colors",
                index > 0 && "border-l border-[var(--border)]",
                active
                  ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                  : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <p className="text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
        {SCOPED_REGEX_EXPLANATIONS[mode]}
      </p>
    </div>
  );
}

export function ScopedRegexCharacterGroups({
  scripts,
  charInfoMap,
  onToggle,
}: {
  scripts: RegexScriptRow[];
  charInfoMap: Map<string, { name: string; comment?: string | null }>;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, RegexScriptRow[]>();
    for (const script of scripts) {
      const targetIds = regexScriptTargetCharacterIds(script);
      for (const characterId of targetIds) {
        const list = map.get(characterId);
        if (list) list.push(script);
        else map.set(characterId, [script]);
      }
    }
    return Array.from(map.entries()).map(([characterId, rows]) => ({
      characterId,
      name: charInfoMap.get(characterId)?.name || "Unknown character",
      rows,
    }));
  }, [charInfoMap, scripts]);

  if (groups.length === 0) {
    return (
      <p className="mt-2.5 text-[0.6875rem] text-[var(--muted-foreground)]">
        No character-scoped regex scripts apply to the characters in this chat.
      </p>
    );
  }

  return (
    <div className="mt-2.5 space-y-2">
      {groups.map((group) => (
        <div
          key={group.characterId}
          className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50"
        >
          <div className="border-b border-[var(--border)]/70 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-[var(--foreground)]">
            {group.name}
          </div>
          <div className="divide-y divide-[var(--border)]/50">
            {group.rows.map((script) => {
              const enabled = boolish(script.enabled, false);
              return (
                <button
                  key={`${group.characterId}:${script.id}`}
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() => onToggle(script.id, !enabled)}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]/60"
                >
                  <span className="min-w-0 flex-1 truncate text-[var(--foreground)]">
                    {script.name || "Untitled script"}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-medium",
                      enabled
                        ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                        : "bg-[var(--muted)] text-[var(--muted-foreground)]",
                    )}
                  >
                    {enabled ? "On" : "Off"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardCssModeSelector({
  mode,
  onChange,
}: {
  mode: "disabled" | "exclusive" | "chat";
  onChange: (mode: "disabled" | "exclusive" | "chat") => void;
}) {
  return (
    <div
      role="group"
      aria-label="Card CSS mode"
      className="grid grid-cols-3 overflow-hidden rounded-lg ring-1 ring-[var(--border)]"
    >
      {MODE_OPTIONS.map((option, index) => {
        const active = mode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "px-2 py-1.5 text-[0.6875rem] font-medium transition-colors",
              index > 0 && "border-l border-[var(--border)]",
              active
                ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
