import { BookOpen, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { LIMITS } from "../../../../../../engine/contracts/constants/defaults";
import type { Lorebook } from "../../../../../../engine/contracts/types/lorebook";
import type { ActiveLorebookScopeReasonLabel } from "../../../../../../engine/generation-core/lorebooks/active-lorebook-scope";
import { metadataNumber } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section, PickerDropdown } from "../settings/ChatSettingsSections";

export interface ActiveLorebookItem {
  id: string;
  name: string;
  isPinned: boolean;
  reasons: ActiveLorebookScopeReasonLabel[];
}

interface LorebooksSectionProps {
  metadata: Record<string, unknown>;
  activeLorebookIds: string[];
  activeLorebooks: ActiveLorebookItem[];
  selectableLorebooks: Lorebook[];
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function LorebooksSection({
  metadata,
  activeLorebookIds,
  activeLorebooks,
  selectableLorebooks,
  onMetadataPatch,
}: LorebooksSectionProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [search, setSearch] = useState("");

  const tokenBudget = metadataNumber(metadata.lorebookTokenBudget, LIMITS.DEFAULT_LOREBOOK_TOKEN_BUDGET);
  const activeIdSet = useMemo(() => new Set(activeLorebookIds), [activeLorebookIds]);

  const pickerLorebooks = useMemo(() => {
    const query = search.trim().toLowerCase();
    return selectableLorebooks.filter((lb) => {
      if (activeIdSet.has(lb.id)) return false;
      if (!query) return true;
      return (lb.name ?? "").toLowerCase().includes(query);
    });
  }, [activeIdSet, search, selectableLorebooks]);

  const pinLorebook = (lorebookId: string) => {
    onMetadataPatch({ activeLorebookIds: Array.from(new Set([...activeLorebookIds, lorebookId])) });
  };

  const unpinLorebook = (lorebookId: string) => {
    onMetadataPatch({ activeLorebookIds: activeLorebookIds.filter((id) => id !== lorebookId) });
  };

  return (
    <Section
      id="chat-settings-lorebooks"
      label="Lorebooks"
      icon={<BookOpen size="0.875rem" />}
      count={activeLorebooks.length}
      help="World info and lorebooks active for this chat."
    >
      <div className="space-y-3">
        <label className="flex items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2">
          <span className="text-xs font-medium text-[var(--foreground)]">Lorebook Token Budget</span>
          <input
            type="number"
            min={0}
            value={tokenBudget}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (Number.isFinite(next) && next >= 0) {
                onMetadataPatch({ lorebookTokenBudget: Math.trunc(next) });
              }
            }}
            className="w-20 rounded-md bg-[var(--background)] px-2 py-1 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
          />
        </label>

        {activeLorebooks.length === 0 ? (
          <p className="text-xs text-[var(--muted-foreground)]">No active lorebooks.</p>
        ) : (
          <div className="space-y-1.5">
            {activeLorebooks.map((lb) => (
              <div key={lb.id} className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-[var(--foreground)]">{lb.name}</span>
                  {lb.reasons.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {lb.reasons.map((reason) => (
                        <span
                          key={reason}
                          className="rounded-full bg-[var(--background)] px-1.5 py-0.5 text-[0.5625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)]"
                        >
                          {reason}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {lb.isPinned ? (
                  <button
                    type="button"
                    title="Remove from chat"
                    aria-label={`Remove ${lb.name} from chat`}
                    onClick={() => unpinLorebook(lb.id)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                  >
                    <Trash2 size="0.75rem" />
                  </button>
                ) : (
                  <button
                    type="button"
                    title="Add to chat"
                    aria-label={`Add ${lb.name} to chat`}
                    onClick={() => pinLorebook(lb.id)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                  >
                    <Plus size="0.75rem" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {!showPicker ? (
          <button
            type="button"
            onClick={() => {
              setShowPicker(true);
              setSearch("");
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
          >
            <Plus size="0.75rem" /> Add Lorebook
          </button>
        ) : (
          <PickerDropdown
            search={search}
            onSearchChange={setSearch}
            onClose={() => setShowPicker(false)}
            placeholder="Search lorebooks…"
          >
            {pickerLorebooks.length === 0 ? (
              <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No lorebooks available.</p>
            ) : (
              pickerLorebooks.map((lb) => (
                <button
                  key={lb.id}
                  type="button"
                  onClick={() => {
                    pinLorebook(lb.id);
                    setShowPicker(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]"
                >
                  <span className="min-w-0 flex-1 truncate">{lb.name}</span>
                </button>
              ))
            )}
          </PickerDropdown>
        )}
      </div>
    </Section>
  );
}
