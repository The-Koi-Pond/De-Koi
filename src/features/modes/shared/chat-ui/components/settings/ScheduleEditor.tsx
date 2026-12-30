import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "../../../../../../shared/lib/utils";
import {
  normalizeScheduleBlocks,
  type CharacterRoutineMap,
  type ConversationRoutine,
  type ScheduleBlock,
  type metadataCharacterSchedules,
} from "../../lib/chat-settings-metadata";
import {
  availabilityKeyForStatus,
  availabilityLabelForKey,
  summarizeCharacterAvailability,
  type AvailabilityKey,
} from "../../lib/schedule-availability-summary";

type CharacterScheduleMap = ReturnType<typeof metadataCharacterSchedules>;
type CharacterScheduleEntry = CharacterScheduleMap[string];

const SCHEDULE_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const SCHEDULE_STATUSES: readonly ScheduleBlock["status"][] = ["online", "idle", "dnd", "offline"];

const AVAILABILITY_BADGE_STYLES: Record<AvailabilityKey, string> = {
  available: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
  delayed: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
  busy: "bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-500/30",
  unavailable: "bg-[var(--muted)] text-[var(--muted-foreground)] ring-[var(--border)]",
};

const SOCIAL_ENERGY_STYLES: Record<ConversationRoutine["socialEnergy"]["level"], string> = {
  high: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
  medium: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
  low: "bg-[var(--muted)] text-[var(--muted-foreground)] ring-[var(--border)]",
};

interface SelfiePromptControlsProps {
  promptTemplate: string | null;
  positivePrompt: string | undefined;
  negativePrompt: string;
  onCommitPromptTemplate: (value: string | null) => void;
  onCommitPositivePrompt: (value: string) => void;
  onCommitNegativePrompt: (value: string) => void;
}

export function SelfiePromptControls({
  promptTemplate,
  positivePrompt,
  negativePrompt,
  onCommitPromptTemplate,
  onCommitPositivePrompt,
  onCommitNegativePrompt,
}: SelfiePromptControlsProps) {
  const [templateDraft, setTemplateDraft] = useState(promptTemplate ?? "");
  const [positiveDraft, setPositiveDraft] = useState(positivePrompt ?? "");
  const [negativeDraft, setNegativeDraft] = useState(negativePrompt);

  useEffect(() => {
    setTemplateDraft(promptTemplate ?? "");
  }, [promptTemplate]);

  useEffect(() => {
    setPositiveDraft(positivePrompt ?? "");
  }, [positivePrompt]);

  useEffect(() => {
    setNegativeDraft(negativePrompt);
  }, [negativePrompt]);

  const commitTemplate = () => {
    const trimmed = templateDraft.trim();
    const next = trimmed.length > 0 ? trimmed : null;
    if (next !== promptTemplate) {
      onCommitPromptTemplate(next);
    }
  };

  const commitPositive = () => {
    const trimmed = positiveDraft.trim();
    if (trimmed !== (positivePrompt ?? "")) {
      onCommitPositivePrompt(trimmed);
    }
  };

  const commitNegative = () => {
    const trimmed = negativeDraft.trim();
    if (trimmed !== negativePrompt) {
      onCommitNegativePrompt(trimmed);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 p-3">
      <div className="space-y-1">
        <span className="block text-xs font-medium text-[var(--foreground)]">Selfie prompt</span>
        <p className="de-koi-caption">Saved for this chat. Leave blank to use the default selfie prompt template.</p>
        <textarea
          rows={3}
          aria-label="Selfie prompt template"
          value={templateDraft}
          onChange={(event) => setTemplateDraft(event.target.value)}
          onBlur={commitTemplate}
          placeholder="Optional custom selfie prompt template..."
          className="w-full resize-y rounded-lg bg-[var(--background)] px-2.5 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow placeholder:text-[var(--muted-foreground)]/60 focus:ring-[var(--primary)]/40"
        />
      </div>

      <label className="block space-y-1">
        <span className="block text-xs font-medium text-[var(--foreground)]">Positive tags</span>
        <input
          type="text"
          value={positiveDraft}
          onChange={(event) => setPositiveDraft(event.target.value)}
          onBlur={commitPositive}
          placeholder="e.g. candid phone photo, natural lighting"
          className="w-full rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow placeholder:text-[var(--muted-foreground)]/60 focus:ring-[var(--primary)]/40"
        />
      </label>

      <label className="block space-y-1">
        <span className="block text-xs font-medium text-[var(--foreground)]">Negative prompt</span>
        <input
          type="text"
          value={negativeDraft}
          onChange={(event) => setNegativeDraft(event.target.value)}
          onBlur={commitNegative}
          placeholder="e.g. blurry, watermark, low quality"
          className="w-full rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow placeholder:text-[var(--muted-foreground)]/60 focus:ring-[var(--primary)]/40"
        />
      </label>
    </div>
  );
}

interface LegacyScheduleEditorProps {
  characterSchedules: CharacterScheduleMap;
  charIds: string[];
  charNameMap: Map<string, string>;
  onSave: (updated: CharacterScheduleMap) => void;
}

function LegacyScheduleEditor({ characterSchedules, charIds, charNameMap, onSave }: LegacyScheduleEditorProps) {
  const [selectedDayByChar, setSelectedDayByChar] = useState<Record<string, string>>({});

  const updateCharacterSchedule = (
    charId: string,
    updater: (current: CharacterScheduleEntry) => CharacterScheduleEntry,
  ) => {
    const current = characterSchedules[charId];
    if (!current) return;
    onSave({
      ...characterSchedules,
      [charId]: updater(current),
    });
  };

  return (
    <div className="space-y-3 pt-2">
      {charIds.map((charId) => {
        const schedule = characterSchedules[charId];
        if (!schedule) return null;
        const name = charNameMap.get(charId) ?? "Character";
        const normalizedDays = Object.fromEntries(
          Object.entries(schedule.days).map(([day, blocks]) => [day, normalizeScheduleBlocks(blocks)]),
        );
        const summary = summarizeCharacterAvailability({ ...schedule, days: normalizedDays });
        const activeDay = selectedDayByChar[charId] ?? SCHEDULE_DAYS[0];
        const dayBlocks = schedule.days[activeDay] ?? [];

        const updateBlocksForDay = (nextBlocks: ScheduleBlock[]) => {
          updateCharacterSchedule(charId, (current) => ({
            ...current,
            days: {
              ...current.days,
              [activeDay]: nextBlocks,
            },
          }));
        };

        return (
          <div
            key={charId}
            className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)]/70 p-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="block truncate text-xs font-semibold text-[var(--foreground)]">{name}</span>
                <p className="de-koi-caption">{summary.current.message}</p>
              </div>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1",
                  AVAILABILITY_BADGE_STYLES[summary.current.key],
                )}
              >
                {summary.current.label}
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {summary.days.map((daySummary) => (
                <button
                  key={daySummary.day}
                  type="button"
                  onClick={() => setSelectedDayByChar((prev) => ({ ...prev, [charId]: daySummary.day }))}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium ring-1 transition-colors",
                    activeDay === daySummary.day
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)] ring-[var(--primary)]"
                      : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
                  )}
                >
                  {daySummary.day.slice(0, 3)} ({daySummary.blocks.length})
                </button>
              ))}
            </div>

            <details className="rounded-md bg-[var(--secondary)]/50 px-2.5 py-2 ring-1 ring-[var(--border)]">
              <summary className="cursor-pointer text-xs font-medium text-[var(--foreground)]">
                Advanced time blocks
              </summary>

              <div className="mt-2.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="block text-xs text-[var(--muted-foreground)]">Inactivity (min)</span>
                    <input
                      type="number"
                      min={15}
                      max={360}
                      value={schedule.inactivityThresholdMinutes}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (!Number.isFinite(parsed)) return;
                        updateCharacterSchedule(charId, (current) => ({
                          ...current,
                          inactivityThresholdMinutes: Math.max(15, Math.min(360, Math.trunc(parsed))),
                        }));
                      }}
                      className="w-full rounded-md bg-[var(--background)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="block text-xs text-[var(--muted-foreground)]">Talkativeness</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={schedule.talkativeness}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (!Number.isFinite(parsed)) return;
                        updateCharacterSchedule(charId, (current) => ({
                          ...current,
                          talkativeness: Math.max(0, Math.min(100, Math.trunc(parsed))),
                        }));
                      }}
                      className="w-full rounded-md bg-[var(--background)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="block text-xs text-[var(--muted-foreground)]">Idle delay (min)</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={schedule.idleResponseDelayMinutes ?? 0}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (!Number.isFinite(parsed)) return;
                        updateCharacterSchedule(charId, (current) => ({
                          ...current,
                          idleResponseDelayMinutes: Math.max(0, Math.min(120, Math.trunc(parsed))),
                        }));
                      }}
                      className="w-full rounded-md bg-[var(--background)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="block text-xs text-[var(--muted-foreground)]">DND delay (min)</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={schedule.dndResponseDelayMinutes ?? 0}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (!Number.isFinite(parsed)) return;
                        updateCharacterSchedule(charId, (current) => ({
                          ...current,
                          dndResponseDelayMinutes: Math.max(0, Math.min(120, Math.trunc(parsed))),
                        }));
                      }}
                      className="w-full rounded-md bg-[var(--background)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--foreground)]">{activeDay}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateBlocksForDay([...dayBlocks, { time: "09:00-17:00", activity: "Busy", status: "idle" }])
                      }
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)]"
                    >
                      <Plus size="0.75rem" />
                      Add block
                    </button>
                  </div>

                  {dayBlocks.length === 0 ? (
                    <p className="de-koi-caption">No blocks set for {activeDay}.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {dayBlocks.map((block, index) => (
                        <div
                          key={`${activeDay}-${index}`}
                          className="space-y-1.5 rounded-md bg-[var(--background)] p-2 ring-1 ring-[var(--border)]"
                        >
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              aria-label="Block time range"
                              value={block.time}
                              onChange={(event) => {
                                const next = dayBlocks.map((item, idx) =>
                                  idx === index ? { ...item, time: event.target.value } : item,
                                );
                                updateBlocksForDay(next);
                              }}
                              placeholder="09:00-17:00"
                              className="w-28 rounded bg-[var(--secondary)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                            />
                            <select
                              aria-label="Block status"
                              value={block.status}
                              onChange={(event) => {
                                const next = dayBlocks.map((item, idx) =>
                                  idx === index
                                    ? { ...item, status: event.target.value as ScheduleBlock["status"] }
                                    : item,
                                );
                                updateBlocksForDay(next);
                              }}
                              className="min-w-0 flex-1 rounded bg-[var(--secondary)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                            >
                              {SCHEDULE_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {availabilityLabelForKey(availabilityKeyForStatus(status))} ({status})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              aria-label="Remove time block"
                              onClick={() => updateBlocksForDay(dayBlocks.filter((_, idx) => idx !== index))}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                            >
                              <Trash2 size="0.75rem" />
                            </button>
                          </div>
                          <input
                            type="text"
                            aria-label="Block activity"
                            value={block.activity}
                            onChange={(event) => {
                              const next = dayBlocks.map((item, idx) =>
                                idx === index ? { ...item, activity: event.target.value } : item,
                              );
                              updateBlocksForDay(next);
                            }}
                            placeholder="Activity description"
                            className="w-full rounded bg-[var(--secondary)] px-2 py-1 text-xs outline-none ring-1 ring-[var(--border)]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </details>
          </div>
        );
      })}
    </div>
  );
}

interface ScheduleEditorProps {
  characterRoutines: CharacterRoutineMap;
  characterSchedules: CharacterScheduleMap;
  chatCharIds: string[];
  charNameMap: Map<string, string>;
  onSave: (updated: CharacterScheduleMap) => void;
}

export function ScheduleEditor({
  characterRoutines,
  characterSchedules,
  chatCharIds,
  charNameMap,
  onSave,
}: ScheduleEditorProps) {
  const routineCharIds = chatCharIds.filter((id) => Boolean(characterRoutines[id]));
  const legacyCharIds = chatCharIds.filter((id) => Boolean(characterSchedules[id]));

  if (routineCharIds.length === 0 && legacyCharIds.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      {routineCharIds.length > 0 && (
        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 p-3">
          <div className="space-y-0.5">
            <span className="block text-xs font-semibold text-[var(--foreground)]">Character Routines</span>
            <p className="de-koi-caption">
              Weekly rhythms that guide reply pacing, quiet hours, and when characters check in.
            </p>
          </div>

          <div className="space-y-2">
            {routineCharIds.map((charId) => {
              const routine = characterRoutines[charId];
              if (!routine) return null;
              const name = charNameMap.get(charId) ?? "Character";

              return (
                <div
                  key={charId}
                  className="space-y-2 rounded-lg bg-[var(--background)]/75 p-2.5 ring-1 ring-[var(--border)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-[var(--foreground)]">{name}</span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1",
                        SOCIAL_ENERGY_STYLES[routine.socialEnergy.level],
                      )}
                    >
                      Social energy: {routine.socialEnergy.level}
                    </span>
                  </div>

                  {routine.socialEnergy.reason && <p className="de-koi-caption">{routine.socialEnergy.reason}</p>}

                  <dl className="space-y-1.5 text-xs">
                    {routine.sleep && (
                      <div>
                        <dt className="font-medium text-[var(--muted-foreground)]">Sleep</dt>
                        <dd className="text-[var(--foreground)]">{routine.sleep}</dd>
                      </div>
                    )}

                    {routine.busy.length > 0 && (
                      <div>
                        <dt className="font-medium text-[var(--muted-foreground)]">Busy</dt>
                        <dd className="mt-1 space-y-1">
                          {routine.busy.map((period, index) => (
                            <div
                              key={`${period.when}-${index}`}
                              className="flex flex-wrap items-center justify-between gap-1.5 rounded-md bg-[var(--secondary)]/60 px-2 py-1"
                            >
                              <span className="text-[var(--foreground)]">
                                <span className="font-medium">{period.when}:</span> {period.summary}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium ring-1",
                                  AVAILABILITY_BADGE_STYLES[period.availability],
                                )}
                              >
                                {availabilityLabelForKey(period.availability)}
                              </span>
                            </div>
                          ))}
                        </dd>
                      </div>
                    )}

                    {routine.freeish.length > 0 && (
                      <div>
                        <dt className="font-medium text-[var(--muted-foreground)]">Free-ish</dt>
                        <dd className="text-[var(--foreground)]">{routine.freeish.join(" · ")}</dd>
                      </div>
                    )}

                    {routine.replyStyle && (
                      <div>
                        <dt className="font-medium text-[var(--muted-foreground)]">Reply style</dt>
                        <dd className="text-[var(--foreground)]">{routine.replyStyle}</dd>
                      </div>
                    )}

                    {routine.checkInStyle && (
                      <div>
                        <dt className="font-medium text-[var(--muted-foreground)]">Check-in style</dt>
                        <dd className="text-[var(--foreground)]">{routine.checkInStyle}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {legacyCharIds.length > 0 && (
        <details
          open={routineCharIds.length === 0}
          className="rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2"
        >
          <summary className="cursor-pointer text-xs font-medium text-[var(--foreground)]">
            Legacy schedule details
          </summary>
          <LegacyScheduleEditor
            characterSchedules={characterSchedules}
            charIds={legacyCharIds}
            charNameMap={charNameMap}
            onSave={onSave}
          />
        </details>
      )}
    </div>
  );
}
