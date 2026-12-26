import { AlertTriangle, CalendarClock, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { metadataNumber } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";

const ROLLOVER_HOURS = [
  { value: 0, label: "12 AM (midnight)" },
  { value: 1, label: "1 AM" },
  { value: 2, label: "2 AM" },
  { value: 3, label: "3 AM" },
  { value: 4, label: "4 AM" },
  { value: 5, label: "5 AM" },
  { value: 6, label: "6 AM" },
  { value: 7, label: "7 AM" },
  { value: 8, label: "8 AM" },
  { value: 9, label: "9 AM" },
  { value: 10, label: "10 AM" },
  { value: 11, label: "11 AM" },
] as const;

function hasRecordKeys(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value as Record<string, unknown>).length > 0
  );
}

interface AutomaticSummarizationSectionProps {
  chatId: string;
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
  onOpenSummaries: () => void;
}

export function AutomaticSummarizationSection({
  chatId,
  metadata,
  onMetadataPatch,
  onOpenSummaries,
}: AutomaticSummarizationSectionProps) {
  const [rolloverTouchedThisSession, setRolloverTouchedThisSession] = useState(false);

  useEffect(() => {
    setRolloverTouchedThisSession(false);
  }, [chatId]);

  const dayRolloverHour = Math.max(0, Math.min(11, Math.trunc(metadataNumber(metadata.dayRolloverHour, 4))));
  const summaryTailMessages = Math.max(0, Math.min(50, Math.trunc(metadataNumber(metadata.summaryTailMessages, 10))));
  const hasExistingSummaries = hasRecordKeys(metadata.daySummaries) || hasRecordKeys(metadata.weekSummaries);

  return (
    <Section
      label="Automatic Summarization"
      icon={<CalendarClock size="0.875rem" />}
      help="Configure daily and weekly conversation summaries and how many recent messages stay unsummarized."
    >
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={onOpenSummaries}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
        >
          <Pencil size="0.75rem" />
          Edit Summaries
        </button>

        <label className="block space-y-1">
          <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Day Rollover Hour</span>
          <select
            value={dayRolloverHour}
            onChange={(event) => {
              const parsed = parseInt(event.target.value, 10);
              if (!Number.isFinite(parsed)) return;
              setRolloverTouchedThisSession(true);
              onMetadataPatch({ dayRolloverHour: Math.max(0, Math.min(11, parsed)) });
            }}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
          >
            {ROLLOVER_HOURS.map((hour) => (
              <option key={hour.value} value={hour.value}>
                {hour.label}
              </option>
            ))}
          </select>
        </label>

        {rolloverTouchedThisSession && hasExistingSummaries && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-400/10 px-3 py-2 text-[0.625rem] leading-relaxed text-amber-200 ring-1 ring-amber-400/25">
            <AlertTriangle size="0.75rem" className="mt-0.5 shrink-0" />
            <span>
              Changing the rollover hour with existing summaries can briefly duplicate messages around the boundary
              until the next rollover completes.
            </span>
          </div>
        )}

        <label className="flex items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2">
          <div className="min-w-0">
            <span className="block text-xs font-medium text-[var(--foreground)]">Recent Message Tail</span>
            <span className="block text-[0.625rem] text-[var(--muted-foreground)]">Messages kept verbatim (0–50)</span>
          </div>
          <input
            type="number"
            min={0}
            max={50}
            value={summaryTailMessages}
            onChange={(event) => {
              const parsed = parseInt(event.target.value, 10);
              if (!Number.isFinite(parsed)) return;
              onMetadataPatch({ summaryTailMessages: Math.max(0, Math.min(50, parsed)) });
            }}
            className="w-16 shrink-0 rounded-md bg-[var(--background)] px-2 py-1 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
          />
        </label>
      </div>
    </Section>
  );
}
