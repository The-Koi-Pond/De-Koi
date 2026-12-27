import type { ReactNode } from "react";
import { AudioLines, Volume2 } from "lucide-react";
import {
  TRANCE_AMBIENCES,
  TRANCE_BACKDROPS,
  TRANCE_BUTTON_WORDS,
  TRANCE_PACES,
  TRANCE_VIEW_MODES,
  TRANCE_VOICE_MODES,
  type TranceAmbience,
  type TranceBackdrop,
  type TranceButtonWords,
  type TrancePace,
  type TranceViewMode,
  type TranceVoiceMode,
} from "../../../../shared/stores/ui/model";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { cn } from "../../../../shared/lib/utils";
import { keepScreenOnSupport } from "../hooks/use-keep-screen-on";
import { useTranceVoiceSetup } from "../hooks/use-trance-voice";
import { SOUNDSCAPE_NAMES } from "../lib/trance-ambience";

const VIEW_MODE_LABELS: Record<TranceViewMode, { label: string; detail: string }> = {
  progressive: {
    label: "Progressive",
    detail: "Each beat fades in below while earlier beats stay softly dimmed above.",
  },
  full: { label: "Full script", detail: "Show the entire script at once and scroll at your own pace." },
  focus: { label: "Focus", detail: "One beat at a time on a quiet screen (best for Trance or eyes-closed listening)." },
};

const BACKDROP_LABELS: Record<TranceBackdrop, { label: string; detail: string }> = {
  drift: { label: "Drift", detail: "Soft colour clouds wandering slowly behind the words." },
  breathe: { label: "Breathe", detail: "A glow that swells and settles at a slow breathing pace." },
  spiral: { label: "Spiral", detail: "A faint spiral turning very slowly." },
  plain: { label: "Plain", detail: "Just the words on a dark screen." },
};

const AMBIENCE_DETAILS: Record<TranceAmbience, string> = {
  auto: "Picked from the session's own words: rain if it talks about rain, waves for the sea, wind, chimes, or soft synth chords.",
  rain: "Steady rain, with drops landing here and there.",
  ocean: "Slow waves rolling in and drawing back.",
  wind: "Wind rising and falling, a little different in each ear.",
  chimes: "Wind chimes now and then over a quiet hush.",
  pad: "Slow, warm synth chords that melt into each other.",
  binaural: "A slow 6 Hz pulse made by two close tones, one in each ear. Use headphones.",
  off: "Quiet. Only the voice, if it reads to you.",
};

function ambienceLabel(kind: TranceAmbience): string {
  if (kind === "auto") return "Picked for you";
  if (kind === "off") return "Off";
  return SOUNDSCAPE_NAMES[kind];
}

const VOICE_LABELS: Record<TranceVoiceMode, { label: string; detail: string }> = {
  off: { label: "Off", detail: "Read it yourself, one line at a time." },
  "read-along": { label: "Read along", detail: "Each line is spoken as it appears. You still press to go on." },
  "eyes-closed": {
    label: "Eyes closed",
    detail: "Each line is spoken and the next one follows by itself, so you can close your eyes and listen.",
  },
};

const PACE_LABELS: Record<TrancePace, { label: string; detail: string }> = {
  press: { label: "I press", detail: "Each line waits until you press the button (or Space)." },
  auto: {
    label: "On its own",
    detail: "Each line moves on by itself at a slow reading pace. You can pause, or press to skip ahead.",
  },
};

const BUTTON_WORD_LABELS: Record<TranceButtonWords, { label: string; detail: string }> = {
  quiet: { label: "Quiet", detail: "The button just says “Go on” or “Okay”, never how you should feel." },
  affirming: {
    label: "Affirming",
    detail: "The button says “Yes…”, “Feels nice” and so on, so each press is a small yes.",
  },
};

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm transition-colors",
        selected
          ? "border-[var(--primary)] bg-[var(--primary)]/15 font-semibold text-[var(--foreground)]"
          : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
      )}
    >
      {children}
    </button>
  );
}

/** How the session looks and sounds on this device: the backdrop, the sound underneath and read-aloud. */
export function TranceSessionOptions({
  characterId,
  characterName,
}: {
  characterId: string | null;
  characterName: string;
}) {
  const viewMode = useUIStore((state) => state.tranceViewMode);
  const setViewMode = useUIStore((state) => state.setTranceViewMode);
  const backdrop = useUIStore((state) => state.tranceBackdrop);
  const setBackdrop = useUIStore((state) => state.setTranceBackdrop);
  const voiceMode = useUIStore((state) => state.tranceVoice);
  const setVoiceMode = useUIStore((state) => state.setTranceVoice);
  const pace = useUIStore((state) => state.trancePace);
  const setPace = useUIStore((state) => state.setTrancePace);
  const buttonWords = useUIStore((state) => state.tranceButtonWords);
  const setButtonWords = useUIStore((state) => state.setTranceButtonWords);
  const ambience = useUIStore((state) => state.tranceAmbience);
  const setAmbience = useUIStore((state) => state.setTranceAmbience);
  const ambienceVolume = useUIStore((state) => state.tranceAmbienceVolume);
  const setAmbienceVolume = useUIStore((state) => state.setTranceAmbienceVolume);
  const setup = useTranceVoiceSetup(characterId, characterName);
  const eyesClosed = setup.available && voiceMode === "eyes-closed";
  const screenProblem = pace === "auto" || eyesClosed ? keepScreenOnSupport() : null;

  return (
    // Folded by default: the quick start promises "No choices", and five settings before Start broke that (#1787). The
    // defaults work; everything stays one tap away.
    <details className="group w-full rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-left">
      <summary className="cursor-pointer list-none text-sm font-bold text-[var(--foreground)]">
        Reading options{" "}
        <span className="font-normal text-[var(--muted-foreground)]">(optional: view, background, sound, voice)</span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-[var(--foreground)]">Reading view</span>
          <div role="group" aria-label="Reading view" className="flex flex-wrap gap-1.5">
            {TRANCE_VIEW_MODES.map((kind) => (
              <Choice key={kind} selected={viewMode === kind} onClick={() => setViewMode(kind)}>
                {VIEW_MODE_LABELS[kind].label}
              </Choice>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">{VIEW_MODE_LABELS[viewMode].detail}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-[var(--foreground)]">Background</span>
          <div role="group" aria-label="Background" className="flex flex-wrap gap-1.5">
            {TRANCE_BACKDROPS.map((kind) => (
              <Choice key={kind} selected={backdrop === kind} onClick={() => setBackdrop(kind)}>
                {BACKDROP_LABELS[kind].label}
              </Choice>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">{BACKDROP_LABELS[backdrop].detail}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-[var(--foreground)]">
            <AudioLines size="0.875rem" aria-hidden="true" />
            Sound
          </span>
          <div role="group" aria-label="Sound" className="flex flex-wrap gap-1.5">
            {TRANCE_AMBIENCES.map((kind) => (
              <Choice key={kind} selected={ambience === kind} onClick={() => setAmbience(kind)}>
                {ambienceLabel(kind)}
              </Choice>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            {AMBIENCE_DETAILS[ambience]}
            {ambience !== "off" && " Made on this device, so it's free and works offline."}
          </p>
          {ambience !== "off" && (
            <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              Volume
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(ambienceVolume * 100)}
                onChange={(event) => setAmbienceVolume(Number(event.target.value) / 100)}
                aria-label="Sound volume"
                className="w-40 accent-[var(--primary)]"
              />
            </label>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-[var(--foreground)]">Moving on</span>
          <div role="group" aria-label="Moving on" className="flex flex-wrap gap-1.5">
            {TRANCE_PACES.map((kind) => (
              <Choice key={kind} selected={pace === kind} onClick={() => setPace(kind)}>
                {PACE_LABELS[kind].label}
              </Choice>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">
            {eyesClosed
              ? "With eyes closed, each line moves on by itself after it's spoken, whichever you pick."
              : PACE_LABELS[pace].detail}
            {screenProblem === "insecure" &&
              " Browsers only keep the screen on over https, so give your screen a longer timeout first."}
            {screenProblem === "unsupported" &&
              " This browser can't keep the screen on, so give your screen a longer timeout first."}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-[var(--foreground)]">Button words</span>
          <div role="group" aria-label="Button words" className="flex flex-wrap gap-1.5">
            {TRANCE_BUTTON_WORDS.map((kind) => (
              <Choice key={kind} selected={buttonWords === kind} onClick={() => setButtonWords(kind)}>
                {BUTTON_WORD_LABELS[kind].label}
              </Choice>
            ))}
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">{BUTTON_WORD_LABELS[buttonWords].detail}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-[var(--foreground)]">
            <Volume2 size="0.875rem" aria-hidden="true" />
            Read it to me
          </span>
          {setup.available ? (
            <>
              <div role="group" aria-label="Read it to me" className="flex flex-wrap gap-1.5">
                {TRANCE_VOICE_MODES.map((mode) => (
                  <Choice key={mode} selected={voiceMode === mode} onClick={() => setVoiceMode(mode)}>
                    {VOICE_LABELS[mode].label}
                  </Choice>
                ))}
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                {VOICE_LABELS[voiceMode].detail}
                {voiceMode !== "off" &&
                  (setup.ownVoice
                    ? ` In ${characterName}'s own voice.`
                    : ` In your default Text to Speech voice (give ${characterName} their own in Connections → Text to Speech).`)}
              </p>
            </>
          ) : setup.isLoading ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-[var(--muted-foreground)]">
                Sessions can be read aloud, even with your eyes closed, once a Text to Speech voice (like ElevenLabs) is
                set up.
              </p>
              <button
                type="button"
                onClick={() => useUIStore.getState().openRightPanel("connections")}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--foreground)]"
              >
                Set up a voice
              </button>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
