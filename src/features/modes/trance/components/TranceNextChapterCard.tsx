import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Loader2, Plus, SlidersHorizontal, Square } from "lucide-react";

import {
  TRANCE_CATEGORIES,
  TRANCE_ENDINGS,
  TRANCE_FEATURES,
  TRANCE_MOODS,
  TRANCE_SEXUAL_FEATURES,
  TRANCE_STYLES,
  TRANCE_TYPES,
  type TranceCategory,
  type TranceEnding,
  type TranceFeature,
  type TranceLength,
  type TranceMood,
  type TranceRequest,
  type TranceStyle,
  type TranceType,
} from "../../../../engine/contracts/types/trance";
import {
  TRANCE_CATEGORY_LABELS,
  TRANCE_CHAPTER_NOTES_LIMIT,
  TRANCE_CHAPTER_TITLE_LIMIT,
  TRANCE_ENDING_LABELS,
  TRANCE_FEATURE_LABELS,
  TRANCE_LENGTH_LABELS,
  TRANCE_MOOD_LABELS,
  TRANCE_NOTE_LIMIT,
  TRANCE_STYLE_LABELS,
  TRANCE_TYPE_LABELS,
  tranceFeaturesForType,
  tranceTagSummary,
} from "../../../../engine/modes/trance/request";
import type { GenerateTranceChapterInput } from "../../../../engine/modes/trance/script";
import { cn } from "../../../../shared/lib/utils";

const LENGTH_OPTIONS: readonly TranceLength[] = [5, 10, 20];

const inputClass =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)]/45 px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:border-[var(--primary)]/60 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/25";

function Chip({
  selected,
  disabled,
  onClick,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        selected
          ? "border-[var(--primary)] bg-[var(--primary)]/15 font-semibold text-[var(--foreground)]"
          : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
      )}
    >
      {children}
    </button>
  );
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-[var(--foreground)]">{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {children}
      </div>
    </div>
  );
}

/**
 * Compact panel to request the next chapter of a Script: optional title, optional direction notes,
 * and collapsible per-chapter settings tweaks (initialized from the previous chapter's settings).
 */
export function TranceNextChapterCard({
  nextNumber,
  previousRequest,
  writing,
  disabled,
  error,
  onWrite,
  onStop,
}: {
  nextNumber: number;
  previousRequest: TranceRequest;
  writing: boolean;
  disabled?: boolean;
  error: string | null;
  onWrite: (input: GenerateTranceChapterInput, onSuccess: () => void) => void;
  onStop: () => void;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  const [style, setStyle] = useState<TranceStyle>(previousRequest.style);
  const [type, setType] = useState<TranceType>(previousRequest.type);
  const [category, setCategory] = useState<TranceCategory>(previousRequest.category);
  const [features, setFeatures] = useState<TranceFeature[]>(previousRequest.features);
  const [minutes, setMinutes] = useState<TranceLength>(previousRequest.minutes === 30 ? 20 : previousRequest.minutes);
  const [ending, setEnding] = useState<TranceEnding>(previousRequest.ending);
  const [moods, setMoods] = useState<TranceMood[]>(previousRequest.moods);
  const [moodNote, setMoodNote] = useState(previousRequest.moodNote);

  // Sync default settings when a new chapter lands so the next chapter inherits the latest chapter's tone/style.
  useEffect(() => {
    setStyle(previousRequest.style);
    setType(previousRequest.type);
    setCategory(previousRequest.category);
    setFeatures(previousRequest.features);
    setMinutes(previousRequest.minutes === 30 ? 20 : previousRequest.minutes);
    setEnding(previousRequest.ending);
    setMoods(previousRequest.moods);
    setMoodNote(previousRequest.moodNote);
  }, [previousRequest]);

  const draftRequest: TranceRequest = {
    ...previousRequest,
    style,
    type,
    category,
    features: style === "trance" ? tranceFeaturesForType(type, features) : [],
    minutes,
    ending,
    moods,
    moodNote,
    pitch: null,
  };

  const toggleFeature = (feature: TranceFeature) => {
    setFeatures((current) =>
      current.includes(feature) ? current.filter((item) => item !== feature) : [...current, feature],
    );
  };

  const toggleMood = (mood: TranceMood) => {
    setMoods((current) => (current.includes(mood) ? current.filter((item) => item !== mood) : [...current, mood]));
  };

  const handleStyleChange = (nextStyle: TranceStyle) => {
    setStyle(nextStyle);
    if (nextStyle === "trance" && ending === "wrap") setEnding("wake");
    if (nextStyle !== "trance" && ending === "wake") setEnding("wrap");
  };

  const handleTypeChange = (nextType: TranceType) => {
    setType(nextType);
    setFeatures((current) => tranceFeaturesForType(nextType, current));
  };

  const submit = () => {
    onWrite(
      {
        title: title.trim(),
        notes: notes.trim(),
        request: draftRequest,
      },
      () => {
        setTitle("");
        setNotes("");
        setShowSettings(false);
      },
    );
  };

  return (
    <section className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-left shadow-sm">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[var(--foreground)]">Request Chapter {nextNumber}</h3>
          <p className="mt-0.5 text-xs leading-snug text-[var(--muted-foreground)]">
            Continues from Chapter {nextNumber - 1}, keeping its voice, setting, and momentum.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <input
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={TRANCE_CHAPTER_TITLE_LIMIT}
          disabled={writing || disabled}
          placeholder={`Chapter ${nextNumber} title (optional)`}
          aria-label={`Chapter ${nextNumber} title`}
          className={inputClass}
        />
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={TRANCE_CHAPTER_NOTES_LIMIT}
          disabled={writing || disabled}
          rows={3}
          placeholder="What should happen next? Leave blank to continue naturally, or steer the scene, mood, or pacing."
          aria-label={`Direction for Chapter ${nextNumber}`}
          className={cn(inputClass, "min-h-[4.5rem] resize-y")}
        />

        <div>
          <button
            type="button"
            disabled={writing || disabled}
            aria-expanded={showSettings}
            onClick={() => setShowSettings((open) => !open)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
          >
            <SlidersHorizontal size="0.8rem" aria-hidden="true" />
            <span>
              {showSettings
                ? "Hide chapter settings"
                : `Adjust settings (${tranceTagSummary(draftRequest)} · ${TRANCE_LENGTH_LABELS[draftRequest.minutes]} · ${TRANCE_ENDING_LABELS[draftRequest.ending]})`}
            </span>
            <ChevronDown
              size="0.8rem"
              aria-hidden="true"
              className={cn("transition-transform", showSettings && "rotate-180")}
            />
          </button>

          {showSettings && (
            <div className="mt-2.5 flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/25 p-3">
              <ChipRow label="Style">
                {TRANCE_STYLES.map((item) => (
                  <Chip key={item} selected={style === item} onClick={() => handleStyleChange(item)}>
                    {TRANCE_STYLE_LABELS[item]}
                  </Chip>
                ))}
              </ChipRow>

              <ChipRow label="Tone">
                {TRANCE_TYPES.map((item) => (
                  <Chip key={item} selected={type === item} onClick={() => handleTypeChange(item)}>
                    {TRANCE_TYPE_LABELS[item]}
                  </Chip>
                ))}
              </ChipRow>

              <ChipRow label="Length">
                {LENGTH_OPTIONS.map((item) => (
                  <Chip key={item} selected={minutes === item} onClick={() => setMinutes(item)}>
                    {TRANCE_LENGTH_LABELS[item]}
                  </Chip>
                ))}
              </ChipRow>

              <ChipRow label="Ending">
                {TRANCE_ENDINGS.filter((item) => style === "trance" || item !== "wake").map((item) => (
                  <Chip key={item} selected={ending === item} onClick={() => setEnding(item)}>
                    {TRANCE_ENDING_LABELS[item]}
                  </Chip>
                ))}
              </ChipRow>

              {style === "trance" && (
                <>
                  <ChipRow label="Category">
                    {TRANCE_CATEGORIES.map((item) => (
                      <Chip key={item} selected={category === item} onClick={() => setCategory(item)}>
                        {TRANCE_CATEGORY_LABELS[item]}
                      </Chip>
                    ))}
                  </ChipRow>
                  <ChipRow label="Techniques">
                    {TRANCE_FEATURES.map((item) => {
                      const blocked = type === "gentle" && TRANCE_SEXUAL_FEATURES.includes(item);
                      return (
                        <Chip
                          key={item}
                          selected={!blocked && features.includes(item)}
                          disabled={blocked}
                          onClick={() => toggleFeature(item)}
                        >
                          {TRANCE_FEATURE_LABELS[item]}
                        </Chip>
                      );
                    })}
                  </ChipRow>
                </>
              )}

              <ChipRow label="How you feel (optional)">
                {TRANCE_MOODS.map((item) => (
                  <Chip key={item} selected={moods.includes(item)} onClick={() => toggleMood(item)}>
                    {TRANCE_MOOD_LABELS[item]}
                  </Chip>
                ))}
              </ChipRow>

              <input
                type="text"
                value={moodNote}
                onChange={(event) => setMoodNote(event.target.value)}
                maxLength={TRANCE_NOTE_LIMIT}
                placeholder="How you feel in your own words (optional)"
                aria-label="Mood note for this chapter"
                className={inputClass}
              />
            </div>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-[var(--destructive)]">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {writing ? (
            <>
              <span role="status" className="inline-flex items-center gap-1.5 text-sm text-[var(--foreground)]">
                <Loader2 size="0.95rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
                Writing Chapter {nextNumber}…
              </span>
              <button
                type="button"
                onClick={onStop}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
              >
                <Square size="0.7rem" aria-hidden="true" />
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={submit}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-5 py-2 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
            >
              <Plus size="0.95rem" aria-hidden="true" />
              Write Chapter {nextNumber}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
