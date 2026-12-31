import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AudioLines, LifeBuoy, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import type {
  TranceAfter,
  TranceBeat,
  TranceEnding,
  TranceFinish,
  TrancePhase,
  TranceScript,
  TranceStyle,
} from "../../../../engine/contracts/types/trance";
import {
  beatSpokenText,
  isPauseOnlyBeat,
  parseBeatSegments,
  scriptBeats,
  scriptHasExits,
} from "../../../../engine/modes/trance/beats";
import { TRANCE_NOTE_LIMIT } from "../../../../engine/modes/trance/request";
import { TRANCE_STOP_LINE, tranceButtonLabel, type TranceButtonStyle } from "../../../../engine/modes/trance/session";
import { cn } from "../../../../shared/lib/utils";
import type {
  TranceAmbience,
  TranceBackdrop as TranceBackdropKind,
  TrancePace,
  TranceViewMode,
  TranceVoiceMode,
} from "../../../../shared/stores/ui/model";
import { useTranceAmbience } from "../hooks/use-trance-ambience";
import { useKeepScreenOn, type KeepScreenOnProblem } from "../hooks/use-keep-screen-on";
import { useTranceVoice } from "../hooks/use-trance-voice";
import { SOUNDSCAPE_NAMES, tranceSoundscapeFor } from "../lib/trance-ambience";
import { TranceBackdrop, type TranceShade } from "./TranceBackdrop";
import type { TranceCharacterColors } from "../lib/trance-colors";

type Track = "main" | "gentle" | "calm" | "stop" | "realert";

interface PlayerLine {
  text: string;
  button: string;
  /** Main session beats only: the part of a Trance-style session the beat is in. */
  phase?: TrancePhase;
}

const PAUSE_AFTER_MS: Record<TrancePhase | "exit", number> = {
  pretalk: 900,
  induction: 1400,
  deepener: 1800,
  suggestions: 1600,
  wake: 900,
  sleep: 2200,
  exit: 1100,
};

const FADE_MS = 900;
const LEAVE_MS = 900;
const LINE_IN_DELAY_MS = 450;

const SCREEN_PROBLEM_TEXT: Record<KeepScreenOnProblem, string> = {
  insecure: "Your screen may turn off by itself: browsers only keep it on over https. Give it a longer screen timeout.",
  unsupported: "Your screen may turn off by itself: this browser can't keep it on. Give it a longer screen timeout.",
  refused: "Your screen may turn off by itself: the device wouldn't keep it on (battery saver?).",
};

const READ_BASE_MS = 1200;
const READ_MS_PER_WORD = 350;

function tranceReadingMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return READ_BASE_MS + words * READ_MS_PER_WORD;
}

const CONTROLS_INTRO_MS = 6000;
const CONTROLS_NEAR_PX = 160;

const VIEW_MODE_LABELS: Record<TranceViewMode, string> = {
  progressive: "Progressive",
  full: "Full script",
  focus: "Focus",
};

function usePointerNear(ref: { current: HTMLElement | null }, radius: number): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const buttons = ref.current ? [...ref.current.querySelectorAll("button")] : [];
      setNear(
        buttons.some((button) => {
          const rect = button.getBoundingClientRect();
          const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
          const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
          return Math.hypot(dx, dy) <= radius;
        }),
      );
    };
    window.addEventListener("pointermove", onPointer);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [radius, ref]);
  return near;
}

function exitLines(lines: readonly string[], lastWord: string, style: TranceButtonStyle): PlayerLine[] {
  let previous: string | null = null;
  return lines.map((text, index) => {
    const button = index === lines.length - 1 ? lastWord : tranceButtonLabel("exit", text, previous, style);
    previous = button;
    return { text, button };
  });
}

function mainBeats(
  beats: readonly TranceBeat[],
  ending: TranceEnding,
  style: TranceButtonStyle,
  hasNextChapter = false,
): PlayerLine[] {
  let previous: string | null = null;
  return beats.map((beat, index) => {
    const last = index === beats.length - 1;
    const button = last
      ? hasNextChapter
        ? "Next chapter"
        : ending === "wake"
          ? "I'm awake"
          : ending === "sleep"
            ? "Goodnight"
            : "Done"
      : tranceButtonLabel(beat.phase ?? "suggestions", beat.text, previous, style);
    previous = button;
    return { text: beat.text, button, phase: beat.phase };
  });
}

function prefersLessMotion(): boolean {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function useFadeIn<T extends HTMLElement>(key: string, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  const ref = useRef<T | null>(null);
  const settings = useRef({ keyframes, options });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof element.animate !== "function" || prefersLessMotion()) return;
    const animation = element.animate(settings.current.keyframes, settings.current.options);
    return () => animation.cancel();
  }, [key]);
  return ref;
}

const LINE_IN: Keyframe[] = [
  { opacity: 0, transform: "translateY(0.35em)" },
  { opacity: 1, transform: "translateY(0)" },
];
const LINE_IN_OPTIONS: KeyframeAnimationOptions = {
  duration: FADE_MS,
  delay: LINE_IN_DELAY_MS,
  easing: "ease-out",
  fill: "backwards",
};
const PROGRESSIVE_IN_OPTIONS: KeyframeAnimationOptions = {
  duration: 450,
  easing: "ease-out",
  fill: "backwards",
};
const EARLIER_IN: Keyframe[] = [{ opacity: 0 }];
const EARLIER_IN_OPTIONS: KeyframeAnimationOptions = { duration: LEAVE_MS, easing: "ease-in-out" };
const LINE_OUT: Keyframe[] = [
  { opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0)" },
  { opacity: 0.12, offset: 0.5 },
  { opacity: 0, transform: "translateY(-0.5em) scale(0.92)", filter: "blur(4px)" },
];

/** Renders a beat's text with parenthetical stage cues visually dimmed and italicized. */
function BeatText({ text }: { text: string }) {
  const segments = parseBeatSegments(text);
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === "cue" ? (
          <span key={index} data-cue="true" className="italic opacity-60">
            {segment.text}
          </span>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

function LeavingLine({ text, style, onDone }: { text: string; style?: CSSProperties; onDone: () => void }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const animation = element.animate(LINE_OUT, { duration: LEAVE_MS, easing: "ease-out", fill: "forwards" });
    animation.onfinish = () => done.current();
    return () => animation.cancel();
  }, []);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <p
        ref={ref}
        data-testid="trance-leaving-line"
        className="trance-line max-w-3xl whitespace-pre-line text-[clamp(1.6rem,4.6vmin,3.25rem)] font-medium leading-snug"
        style={style}
      >
        <BeatText text={text} />
      </p>
    </div>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function AfterCheck({
  finishedBy,
  realerted,
  saving,
  error,
  onRealert,
  onSave,
}: {
  finishedBy: TranceFinish;
  realerted: boolean;
  saving: boolean;
  error: string | null;
  onRealert: () => void;
  onSave: (after: Omit<TranceAfter, "finishedBy" | "at" | "seconds">) => void;
}) {
  const [rating, setRating] = useState<number | null>(null);
  const [awake, setAwake] = useState<boolean | null>(realerted ? true : null);
  const [note, setNote] = useState("");
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-6 text-[var(--foreground)]">
      <h2 className="text-center text-lg font-bold">
        {finishedBy === "completed" ? "Welcome back." : "You're out. Take your time."}
      </h2>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">How do you feel now?</span>
        <div role="group" aria-label="How you feel, 1 to 10" className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
          {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={rating === value}
              onClick={() => setRating(rating === value ? null : value)}
              className={cn(
                "rounded-lg border py-2 text-sm",
                rating === value
                  ? "border-[var(--primary)] bg-[var(--primary)]/20 font-bold"
                  : "border-[var(--border)] bg-[var(--secondary)]/40",
              )}
            >
              {value}
            </button>
          ))}
        </div>
        <span className="flex justify-between text-xs text-[var(--muted-foreground)]">
          <span>Rough</span>
          <span>Wonderful</span>
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Fully awake?</span>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={awake === true}
            onClick={() => setAwake(true)}
            className={cn(
              "flex-1 rounded-lg border py-2 text-sm",
              awake === true ? "border-[var(--primary)] bg-[var(--primary)]/20 font-bold" : "border-[var(--border)]",
            )}
          >
            Yes
          </button>
          <button
            type="button"
            onClick={onRealert}
            className="flex-1 rounded-lg border border-[var(--border)] py-2 text-sm"
          >
            Not quite, wake me up more
          </button>
        </div>
      </div>
      <textarea
        className="min-h-[4.5rem] w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--secondary)]/45 px-3 py-2 text-sm"
        placeholder="What worked, what didn't? (optional)"
        aria-label="Notes about this session"
        maxLength={TRANCE_NOTE_LIMIT}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-[var(--destructive)]">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={saving}
        onClick={() => onSave({ rating, fullyAwake: realerted ? false : awake, note })}
        className="rounded-lg bg-[var(--primary)] py-2.5 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
      >
        Done
      </button>
    </div>
  );
}

function guideNameStyle(colors: TranceCharacterColors): CSSProperties {
  if (!colors.name) return { color: colors.words };
  if (!colors.name.includes("gradient(")) return { color: colors.name };
  return {
    backgroundImage: colors.name,
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    WebkitTextFillColor: "transparent",
    color: "transparent",
  };
}

export function TrancePlayer({
  script,
  ending,
  saving,
  saveError,
  onFinish,
  onClose,
  chapterLabel,
  hasNextChapter = false,
  onNextChapter,
  style,
  viewMode: controlledViewMode = "progressive",
  onViewModeChange,
  onVoiceModeChange,
  backdrop = "plain",
  voiceMode = "off",
  pace = "press",
  buttonWords = "quiet",
  characterId = null,
  characterName = "",
  colors = null,
  ambience = "off",
  ambienceVolume = 0.5,
}: {
  script: TranceScript;
  ending: TranceEnding;
  saving: boolean;
  saveError: string | null;
  onFinish: (after: TranceAfter) => void;
  /** Called when closing a non-trance script directly (no hypnosis exit/after-check). */
  onClose?: () => void;
  /** Optional chapter indicator shown in the top controls bar (e.g. "Chapter 2 of 3"). */
  chapterLabel?: string;
  /** True when another chapter follows this one in the same Script. */
  hasNextChapter?: boolean;
  /** Advances straight into the next chapter when the listener finishes this one. */
  onNextChapter?: () => void;
  style?: TranceStyle;
  viewMode?: TranceViewMode;
  onViewModeChange?: (mode: TranceViewMode) => void;
  onVoiceModeChange?: (mode: TranceVoiceMode) => void;
  backdrop?: TranceBackdropKind;
  voiceMode?: TranceVoiceMode;
  pace?: TrancePace;
  buttonWords?: TranceButtonStyle;
  characterId?: string | null;
  characterName?: string;
  colors?: TranceCharacterColors | null;
  ambience?: TranceAmbience;
  ambienceVolume?: number;
}) {
  const [localViewMode, setLocalViewMode] = useState<TranceViewMode>(controlledViewMode);
  useEffect(() => {
    setLocalViewMode(controlledViewMode);
  }, [controlledViewMode]);
  const activeViewMode = onViewModeChange ? controlledViewMode : localViewMode;
  const setViewMode = useCallback(
    (next: TranceViewMode) => {
      setLocalViewMode(next);
      onViewModeChange?.(next);
    },
    [onViewModeChange],
  );

  // Trance-style scripts and legacy line-based scripts keep the hypnosis exit menu & after-check.
  const isLegacyLineScript = (!script.beats || script.beats.length === 0) && script.lines.length > 0;
  const useHypnosisExits = scriptHasExits(script) || style === "trance" || isLegacyLineScript;

  const [track, setTrack] = useState<Track>("main");
  const [index, setIndex] = useState(0);
  const [finishedBy, setFinishedBy] = useState<TranceFinish | null>(null);
  const [sleeping, setSleeping] = useState(false);
  const [realerted, setRealerted] = useState(false);
  const startedAt = useRef(Date.now());
  const endedAt = useRef<number | null>(null);
  const [exitMenuOpen, setExitMenuOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const activeBeatRef = useRef<HTMLParagraphElement | null>(null);
  const [paused, setPaused] = useState(false);
  const isFullView = activeViewMode === "full" && track === "main";
  const voice = useTranceVoice({
    enabled: voiceMode !== "off" && !muted && !isFullView,
    characterId,
    characterName,
  });
  const eyesClosed = voiceMode === "eyes-closed" && voice.active && !voice.error && !isFullView;
  const movesOnItsOwn = (pace === "auto" || eyesClosed) && !isFullView;
  const handsFree = movesOnItsOwn && !paused;
  const speechCarries = voice.active && !voice.error && !isFullView;
  const movedOnItsOwn = useRef(false);
  useEffect(() => {
    if (movesOnItsOwn || speechCarries) movedOnItsOwn.current = true;
  }, [movesOnItsOwn, speechCarries]);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const pointerNear = usePointerNear(controlsRef, CONTROLS_NEAR_PX);
  const [intro, setIntro] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setIntro(false), CONTROLS_INTRO_MS);
    return () => clearTimeout(timer);
  }, []);

  const canContinueToNextChapter = hasNextChapter && !!onNextChapter && !useHypnosisExits && ending !== "sleep";

  const tracks = useMemo<Record<Track, PlayerLine[]>>(() => {
    const stop: PlayerLine[] = [{ text: TRANCE_STOP_LINE, button: "I'm back" }];
    const exit = (items: readonly string[], lastWord: string) =>
      items.length ? exitLines(items, lastWord, buttonWords) : stop;
    return {
      main: mainBeats(scriptBeats(script), ending, buttonWords, canContinueToNextChapter),
      gentle: exit(script.exits.gentle, "I'm awake"),
      calm: exit(script.exits.calm, "I'm okay"),
      stop,
      realert: exit(script.exits.gentle, "I'm awake"),
    };
  }, [buttonWords, canContinueToNextChapter, ending, script]);
  const lines = tracks[track];
  const line = lines[Math.min(index, lines.length - 1)]!;
  const previousLine = index > 0 ? lines[index - 1] : null;
  const showingAfter = finishedBy !== null && !sleeping && track !== "realert" && useHypnosisExits;
  const lineKey = `${track}:${index}`;
  const fadeRef = useFadeIn<HTMLParagraphElement>(lineKey, LINE_IN, LINE_IN_OPTIONS);
  const progressiveFadeRef = useFadeIn<HTMLParagraphElement>(lineKey, LINE_IN, PROGRESSIVE_IN_OPTIONS);
  const earlierRef = useFadeIn<HTMLParagraphElement>(lineKey, EARLIER_IN, EARLIER_IN_OPTIONS);
  const [shownLine, setShownLine] = useState({ key: lineKey, text: line.text });
  const [leavingLine, setLeavingLine] = useState<{ key: string; text: string } | null>(null);
  if (shownLine.key !== lineKey) {
    setShownLine({ key: lineKey, text: line.text });
    const canFade = typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.animate === "function";
    setLeavingLine(activeViewMode === "focus" && canFade && !prefersLessMotion() ? shownLine : null);
  }
  const clearLeaving = useCallback(() => setLeavingLine(null), []);
  const screenProblem = useKeepScreenOn(handsFree && !showingAfter && !sleeping);
  const soundscape = useMemo(() => tranceSoundscapeFor(ambience, script), [ambience, script]);
  const [soundOff, setSoundOff] = useState(false);
  const ambienceMode = soundOff || showingAfter || track === "stop" ? "off" : sleeping ? "sleep" : "on";
  const sound = useTranceAmbience({ soundscape, volume: ambienceVolume, mode: ambienceMode });

  const startTrack = useCallback((next: Track) => {
    setExitMenuOpen(false);
    setTrack(next);
    setIndex(0);
  }, []);

  const finishDirect = useCallback(
    (how: TranceFinish) => {
      endedAt.current = Date.now();
      onFinish({
        finishedBy: how,
        rating: null,
        fullyAwake: null,
        note: "",
        seconds: Math.round(((endedAt.current ?? Date.now()) - startedAt.current) / 1000),
        pace: movedOnItsOwn.current ? "auto" : "press",
        ...(how === "completed" ? { lines: tracks.main.length } : {}),
        at: new Date().toISOString(),
      });
    },
    [onFinish, tracks.main.length],
  );

  const advance = useCallback(() => {
    if (index < lines.length - 1) {
      setIndex(index + 1);
      return;
    }
    if (track === "main") {
      endedAt.current = Date.now();
      if (canContinueToNextChapter) {
        onNextChapter?.();
        return;
      }
      if (ending === "sleep") {
        setFinishedBy("completed");
        setSleeping(true);
        return;
      }
      if (!useHypnosisExits) {
        finishDirect("completed");
        return;
      }
      setFinishedBy("completed");
      return;
    }
    if (track === "realert") {
      setRealerted(true);
      setTrack("main");
      return;
    }
    endedAt.current = Date.now();
    setFinishedBy(track === "gentle" ? "gentle" : track === "calm" ? "calm" : "stop");
  }, [canContinueToNextChapter, ending, finishDirect, index, lines.length, onNextChapter, track, useHypnosisExits]);

  const leaveVia = useCallback(
    (exit: "gentle" | "calm" | "stop") => {
      startTrack(exit);
    },
    [startTrack],
  );

  const shade = useMemo<TranceShade>(() => {
    if (track === "realert") return { kind: "wake", progress: lines.length > 1 ? index / (lines.length - 1) : 1 };
    if (track !== "main") return { kind: "exit" };
    const phase = line.phase ?? "suggestions";
    if (phase === "pretalk" || phase === "induction") return { kind: "down" };
    if (phase === "deepener" || phase === "suggestions") return { kind: "deep" };
    if (phase === "sleep") return { kind: "sleep" };
    const first = lines.findIndex((item) => item.phase === "wake");
    const count = lines.length - first;
    return { kind: "wake", progress: count > 1 ? (index - first) / (count - 1) : 1 };
  }, [index, line.phase, lines, track]);

  const advanceRef = useRef(advance);
  useEffect(() => {
    advanceRef.current = advance;
  }, [advance]);

  // Speak spoken text only (stripping parenthetical cues); pause-only beats skip TTS and mark done for hands-free.
  const { speak, stop: stopVoice, active: voiceOn } = voice;
  const speakRun = useRef(0);
  const [spokenRun, setSpokenRun] = useState<number | null>(null);
  useEffect(() => {
    speakRun.current += 1;
    if (showingAfter || sleeping || exitMenuOpen || !voiceOn || isFullView) {
      stopVoice();
      return;
    }
    const run = speakRun.current;
    const spoken = beatSpokenText(line.text);
    if (!spoken || isPauseOnlyBeat(line.text)) {
      stopVoice();
      setSpokenRun(run);
      return;
    }
    const upcoming = lines
      .slice(index + 1)
      .map((item) => beatSpokenText(item.text))
      .filter(Boolean);
    speak(spoken, upcoming, () => setSpokenRun(run));
  }, [exitMenuOpen, index, isFullView, line, lines, showingAfter, sleeping, speak, stopVoice, track, voiceOn]);

  useEffect(() => {
    if (!handsFree || showingAfter || sleeping || exitMenuOpen) return;
    if (speechCarries && spokenRun !== speakRun.current) return;
    const pause = PAUSE_AFTER_MS[track === "main" ? (line.phase ?? "induction") : "exit"];
    const waitMs = speechCarries ? pause : tranceReadingMs(line.text) + pause;
    const timer = setTimeout(() => advanceRef.current(), waitMs);
    return () => clearTimeout(timer);
  }, [exitMenuOpen, handsFree, line, showingAfter, sleeping, speechCarries, spokenRun, track]);

  useEffect(() => {
    if (showingAfter || sleeping) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (useHypnosisExits) setExitMenuOpen((open) => !open);
        else if (onClose) onClose();
        else finishDirect("stop");
        return;
      }
      if (exitMenuOpen || isFullView) return;
      if (event.key === " " || event.key === "Enter" || event.key === "1") {
        if (event.target instanceof HTMLButtonElement && event.key !== "1") return;
        event.preventDefault();
        advance();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, exitMenuOpen, finishDirect, isFullView, onClose, showingAfter, sleeping, useHypnosisExits]);

  useEffect(() => {
    if (!showingAfter && !sleeping && !exitMenuOpen && !isFullView) buttonRef.current?.focus({ preventScroll: true });
  }, [exitMenuOpen, index, isFullView, showingAfter, sleeping, track]);

  // Keep the newly revealed beat centered in progressive mode.
  useEffect(() => {
    if (activeViewMode !== "progressive" || track !== "main" || showingAfter || sleeping) return;
    activeBeatRef.current?.scrollIntoView?.({
      behavior: prefersLessMotion() ? "auto" : "smooth",
      block: "center",
    });
  }, [activeViewMode, index, showingAfter, sleeping, track]);

  if (sleeping) {
    return (
      <div className="flex min-h-full flex-1 flex-col items-center justify-end bg-black p-6">
        <button
          type="button"
          onClick={() => {
            if (!useHypnosisExits) {
              finishDirect("completed");
              return;
            }
            setSleeping(false);
          }}
          className="rounded-full border border-white/10 px-4 py-2 text-xs text-white/30 hover:text-white/60"
        >
          I'm back
        </button>
      </div>
    );
  }

  if (showingAfter && finishedBy) {
    return (
      <div className="flex min-h-full flex-1 flex-col overflow-y-auto bg-[var(--background)]">
        <AfterCheck
          finishedBy={finishedBy}
          realerted={realerted}
          saving={saving}
          error={saveError}
          onRealert={() => startTrack("realert")}
          onSave={(after) =>
            onFinish({
              ...after,
              finishedBy,
              seconds: Math.round(((endedAt.current ?? Date.now()) - startedAt.current) / 1000),
              pace: movedOnItsOwn.current ? "auto" : "press",
              ...(finishedBy === "completed" ? { lines: tracks.main.length } : {}),
              at: new Date().toISOString(),
            })
          }
        />
      </div>
    );
  }

  const inExit = track !== "main";
  const controlsBright = intro || pointerNear || exitMenuOpen;
  return (
    <div className="relative isolate flex min-h-full flex-1 flex-col bg-[#0d0b1a] text-[#ece8ff]">
      <TranceBackdrop kind={backdrop} shade={shade} guide={colors?.palettes ?? null} />
      <div
        ref={controlsRef}
        data-testid="trance-controls"
        data-bright={controlsBright ? "true" : "false"}
        className={cn(
          "relative z-10 flex min-h-[3.75rem] flex-wrap items-center gap-2 p-3 transition-opacity duration-700 focus-within:opacity-100",
          controlsBright ? "opacity-100" : "opacity-25",
        )}
      >
        {!inExit && chapterLabel && (
          <span className="rounded-full border border-[#ece8ff]/20 px-2.5 py-1 text-xs font-medium text-[#ece8ff]/80">
            {chapterLabel}
          </span>
        )}
        {!inExit && (
          <div
            role="group"
            aria-label="Reading view"
            className="inline-flex rounded-full border border-[#ece8ff]/20 p-0.5"
          >
            {(["progressive", "full", "focus"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={activeViewMode === mode}
                onClick={() => {
                  setViewMode(mode);
                  if (mode !== "full") buttonRef.current?.focus({ preventScroll: true });
                }}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs transition-colors",
                  activeViewMode === mode
                    ? "bg-[#ece8ff]/20 font-semibold text-[#ece8ff]"
                    : "text-[#ece8ff]/65 hover:text-[#ece8ff]",
                )}
              >
                {VIEW_MODE_LABELS[mode]}
              </button>
            ))}
          </div>
        )}
        {movesOnItsOwn && (
          <button
            type="button"
            onClick={() => {
              setPaused(!paused);
              buttonRef.current?.focus({ preventScroll: true });
            }}
            aria-pressed={paused}
            aria-label={paused ? "Carry on by itself" : "Pause"}
            title={paused ? "Carry on by itself" : "Pause"}
            className="rounded-full border border-[#ece8ff]/20 p-2 text-[#ece8ff]/70 hover:text-[#ece8ff]"
          >
            {paused ? <Play size="1rem" aria-hidden="true" /> : <Pause size="1rem" aria-hidden="true" />}
          </button>
        )}
        {soundscape && (
          <button
            type="button"
            onClick={() => {
              setSoundOff(!soundOff);
              buttonRef.current?.focus({ preventScroll: true });
            }}
            aria-pressed={!soundOff}
            aria-label={`${SOUNDSCAPE_NAMES[soundscape]} sound: ${soundOff ? "off" : "on"}`}
            title={soundOff ? "Turn the sound back on" : "Turn the sound off"}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border border-[#ece8ff]/20 px-3 py-1.5 text-sm text-[#ece8ff]/70 hover:text-[#ece8ff]",
              soundOff && "line-through decoration-[#ece8ff]/50",
            )}
          >
            <AudioLines size="1rem" aria-hidden="true" />
            {SOUNDSCAPE_NAMES[soundscape]}
          </button>
        )}
        {!isFullView && (voiceMode !== "off" ? voice.active || muted : !!onVoiceModeChange) && (
          <button
            type="button"
            onClick={() => {
              if (voiceMode === "off") {
                setMuted(false);
                onVoiceModeChange?.("read-along");
              } else {
                setMuted(!muted);
              }
              buttonRef.current?.focus({ preventScroll: true });
            }}
            aria-pressed={voiceMode !== "off" && !muted}
            aria-label={voiceMode === "off" ? "Read aloud" : muted ? "Turn the voice back on" : "Mute the voice"}
            title={voiceMode === "off" ? "Read aloud" : muted ? "Turn the voice back on" : "Mute the voice"}
            className="rounded-full border border-[#ece8ff]/20 p-2 text-[#ece8ff]/70 hover:text-[#ece8ff]"
          >
            {voiceMode === "off" || muted ? (
              <VolumeX size="1rem" aria-hidden="true" />
            ) : (
              <Volume2 size="1rem" aria-hidden="true" />
            )}
          </button>
        )}
        {useHypnosisExits ? (
          track !== "stop" && (
            <button
              type="button"
              onClick={() => setExitMenuOpen((open) => !open)}
              aria-expanded={exitMenuOpen}
              className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-[#ece8ff]/20 px-3 py-1.5 text-sm text-[#ece8ff]/70 hover:text-[#ece8ff]"
            >
              <LifeBuoy size="1rem" aria-hidden="true" />I need out
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => (onClose ? onClose() : finishDirect("stop"))}
            className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-[#ece8ff]/20 px-3 py-1.5 text-sm text-[#ece8ff]/70 hover:text-[#ece8ff]"
          >
            <X size="1rem" aria-hidden="true" />
            Done
          </button>
        )}
      </div>

      {useHypnosisExits && exitMenuOpen && (
        <div
          role="menu"
          aria-label="Ways out"
          className="absolute right-3 top-14 z-20 flex w-64 flex-col gap-1 rounded-xl border border-[#ece8ff]/15 bg-[#1b1733] p-2 shadow-xl"
        >
          {!inExit && (
            <button
              type="button"
              role="menuitem"
              onClick={() => leaveVia("gentle")}
              className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#ece8ff]/10"
            >
              Wake me gently
              <span className="block text-xs text-[#ece8ff]/50">A short count up and out.</span>
            </button>
          )}
          {track !== "calm" && (
            <button
              type="button"
              role="menuitem"
              onClick={() => leaveVia("calm")}
              className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#ece8ff]/10"
            >
              Something's upsetting me
              <span className="block text-xs text-[#ece8ff]/50">Calm and safe first, then out.</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => leaveVia("stop")}
            className="rounded-lg px-3 py-2 text-left text-sm hover:bg-[#ece8ff]/10"
          >
            Just stop
            <span className="block text-xs text-[#ece8ff]/50">Straight back to the room.</span>
          </button>
        </div>
      )}

      {screenProblem && controlsBright && (
        <p
          role="status"
          className="relative z-10 mx-auto max-w-md rounded-full bg-black/40 px-4 py-1.5 text-center text-xs text-[#ece8ff]/80"
        >
          {SCREEN_PROBLEM_TEXT[screenProblem]}
        </p>
      )}

      {sound.waitingForTap && !soundOff && (
        <p
          role="status"
          className="relative z-10 mx-auto max-w-md rounded-full bg-black/40 px-4 py-1.5 text-center text-xs text-[#ece8ff]/80"
        >
          The sound starts when you tap or press a key.
        </p>
      )}

      {voice.error && !isFullView && (
        <p
          role="status"
          className="relative z-10 mx-auto max-w-md rounded-full bg-black/40 px-4 py-1.5 text-center text-xs text-[#ece8ff]/80"
        >
          The voice stopped ({voice.error}).{" "}
          {handsFree ? "The words carry on by themselves." : "Read on and press to go on."}
        </p>
      )}

      {isFullView ? (
        <div
          data-testid="trance-full-view"
          className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 overflow-y-auto px-6 pb-10 pt-2 text-left"
        >
          {colors && characterName && (
            <span
              data-testid="trance-guide-name"
              className="text-sm font-semibold tracking-wide opacity-90"
              style={guideNameStyle(colors)}
            >
              {characterName}
            </span>
          )}
          {lines.map((item, beatIndex) => (
            <p
              key={beatIndex}
              className="whitespace-pre-line text-[clamp(1.05rem,2.4vmin,1.35rem)] leading-relaxed"
              style={colors ? { color: colors.words } : undefined}
            >
              <BeatText text={item.text} />
            </p>
          ))}
          <div className="mt-4 flex flex-wrap justify-center gap-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            {canContinueToNextChapter && (
              <button
                type="button"
                onClick={() => onNextChapter?.()}
                className="min-w-[10rem] rounded-full bg-[#ece8ff]/20 px-8 py-3 text-base font-medium text-[#ece8ff] hover:bg-[#ece8ff]/30"
                style={colors ? { color: colors.words, backgroundColor: `${colors.words}2e` } : undefined}
              >
                Next chapter
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (ending === "sleep") {
                  endedAt.current = Date.now();
                  setFinishedBy("completed");
                  setSleeping(true);
                } else if (useHypnosisExits) {
                  endedAt.current = Date.now();
                  setFinishedBy("completed");
                } else {
                  finishDirect("completed");
                }
              }}
              className="min-w-[10rem] rounded-full bg-[#ece8ff]/10 px-8 py-3 text-base text-[#ece8ff] hover:bg-[#ece8ff]/20"
              style={colors ? { color: colors.words, backgroundColor: `${colors.words}1f` } : undefined}
            >
              {ending === "wake" ? "I'm awake" : ending === "sleep" ? "Goodnight" : "Done"}
            </button>
          </div>
        </div>
      ) : activeViewMode === "progressive" && !inExit ? (
        <>
          <div
            data-testid="trance-progressive-view"
            className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col overflow-y-auto px-6 pb-6 pt-4 text-left"
          >
            <div className="mt-auto flex flex-col gap-5">
              {colors && characterName && (
                <span
                  data-testid="trance-guide-name"
                  className="text-sm font-semibold tracking-wide opacity-90"
                  style={guideNameStyle(colors)}
                >
                  {characterName}
                </span>
              )}
              {lines.slice(0, index).map((item, beatIndex) => (
                <p
                  key={beatIndex}
                  data-testid="trance-earlier-beat"
                  className="whitespace-pre-line text-[clamp(1rem,2.2vmin,1.25rem)] leading-relaxed opacity-35 transition-opacity duration-500"
                  style={colors ? { color: colors.words } : undefined}
                >
                  <BeatText text={item.text} />
                </p>
              ))}
              <p
                key={lineKey}
                ref={(node) => {
                  progressiveFadeRef.current = node;
                  activeBeatRef.current = node;
                }}
                aria-live="polite"
                className="trance-line whitespace-pre-line text-[clamp(1.25rem,3vmin,1.875rem)] font-medium leading-relaxed"
                style={colors ? { color: colors.words } : undefined}
              >
                <BeatText text={line.text} />
              </p>
            </div>
          </div>

          <div className="relative z-10 flex justify-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <button
              ref={buttonRef}
              type="button"
              onClick={advance}
              className={cn(
                "min-w-[12rem] rounded-full bg-[#ece8ff]/10 px-8 py-3 text-[clamp(1rem,2.6vmin,1.375rem)] text-[#ece8ff] transition-[background-color,opacity] duration-700 hover:bg-[#ece8ff]/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a993ff]",
                handsFree && "opacity-30 hover:opacity-100",
              )}
              style={
                colors
                  ? { color: colors.words, backgroundColor: `${colors.words}1f`, outlineColor: colors.words }
                  : undefined
              }
            >
              {line.button}
            </button>
          </div>
        </>
      ) : (
        <>
          <div
            data-testid="trance-focus-view"
            className="relative z-10 flex flex-1 flex-col items-center justify-center gap-6 px-6 pb-6 text-center"
          >
            <p
              ref={earlierRef}
              aria-hidden="true"
              className={cn(
                "max-w-3xl whitespace-pre-line text-[clamp(1rem,2.4vmin,1.5rem)] leading-snug",
                colors ? "opacity-30" : "text-[#ece8ff]/25",
              )}
              style={colors ? { color: colors.words } : undefined}
            >
              {previousLine ? <BeatText text={previousLine.text} /> : ""}
            </p>
            <div className="flex w-full flex-col items-center gap-2">
              {colors && characterName && (
                <span
                  data-testid="trance-guide-name"
                  className="text-[clamp(0.875rem,2vmin,1.125rem)] font-semibold tracking-wide opacity-90"
                  style={guideNameStyle(colors)}
                >
                  {characterName}
                </span>
              )}
              <div className="relative flex w-full justify-center">
                {leavingLine && (
                  <LeavingLine
                    key={leavingLine.key}
                    text={leavingLine.text}
                    style={colors ? { color: colors.words } : undefined}
                    onDone={clearLeaving}
                  />
                )}
                <p
                  key={lineKey}
                  ref={fadeRef}
                  aria-live="polite"
                  className="trance-line max-w-3xl whitespace-pre-line text-[clamp(1.6rem,4.6vmin,3.25rem)] font-medium leading-snug"
                  style={colors ? { color: colors.words } : undefined}
                >
                  <BeatText text={line.text} />
                </p>
              </div>
            </div>
          </div>

          <div className="relative z-10 flex justify-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <button
              ref={buttonRef}
              type="button"
              onClick={advance}
              className={cn(
                "min-w-[12rem] rounded-full bg-[#ece8ff]/10 px-8 py-3 text-[clamp(1rem,2.6vmin,1.375rem)] text-[#ece8ff] transition-[background-color,opacity] duration-700 hover:bg-[#ece8ff]/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a993ff]",
                handsFree && "opacity-30 hover:opacity-100",
              )}
              style={
                colors
                  ? { color: colors.words, backgroundColor: `${colors.words}1f`, outlineColor: colors.words }
                  : undefined
              }
            >
              {line.button}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
