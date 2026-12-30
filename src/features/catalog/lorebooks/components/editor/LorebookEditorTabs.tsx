import { FileText, Settings2 } from "lucide-react";
import { cn } from "../../../../../shared/lib/utils";

export type LorebookEditorTabId = "overview" | "entries";

interface LorebookEditorTabsProps {
  activeTab: LorebookEditorTabId;
  entriesCount: number;
  onChange: (tab: LorebookEditorTabId) => void;
}

const TABS: Array<{ id: LorebookEditorTabId; label: string; icon: typeof Settings2 }> = [
  { id: "overview", label: "Overview", icon: Settings2 },
  { id: "entries", label: "Entries", icon: FileText },
];

export function LorebookEditorTabs({ activeTab, entriesCount, onChange }: LorebookEditorTabsProps) {
  return (
    <nav
      aria-label="Lorebook editor sections"
      className="flex w-44 shrink-0 flex-col gap-1 border-r border-[var(--border)] p-3 @max-5xl:w-full @max-5xl:flex-row @max-5xl:overflow-x-auto @max-5xl:border-b @max-5xl:border-r-0 @max-5xl:px-4 @max-5xl:py-2"
    >
      {TABS.map(({ id, label, icon: Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => onChange(id)}
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-all",
              active
                ? "bg-gradient-to-r from-amber-400/15 to-orange-500/15 text-amber-300 ring-1 ring-amber-400/35"
                : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            )}
          >
            <span className="flex items-center gap-2">
              <Icon size="0.875rem" />
              <span>{label}</span>
            </span>
            {id === "entries" && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold",
                  active ? "bg-amber-400/20 text-amber-200" : "bg-[var(--secondary)] text-[var(--muted-foreground)]",
                )}
              >
                {entriesCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
