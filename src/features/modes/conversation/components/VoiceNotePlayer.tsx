import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { resolveVoiceNoteFileUrl } from "../../../../shared/api/local-file-api";
import { cn } from "../../../../shared/lib/utils";

interface VoiceNotePlayerProps {
  chatId: string;
  filename?: string | null;
  url?: string | null;
  transcript?: string | null;
  className?: string;
}

function formatAudioSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function VoiceNotePlayer({ chatId, filename, url, transcript, className }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showTranscript, setShowTranscript] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setResolvedUrl(null);
    setLoadError(false);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);

    resolveVoiceNoteFileUrl(chatId, filename, url)
      .then((nextUrl) => {
        if (cancelled) return;
        if (nextUrl) {
          setResolvedUrl(nextUrl);
        } else {
          setLoadError(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [chatId, filename, url]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !resolvedUrl || loadError) return;
    if (playing) {
      audio.pause();
    } else {
      void audio.play().catch(() => {
        setPlaying(false);
        setLoadError(true);
      });
    }
  };

  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const trimmedTranscript = transcript?.trim() ?? "";

  return (
    <div
      className={cn(
        "flex max-w-xs flex-col gap-1.5 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/85 px-3 py-2 text-[var(--foreground)] shadow-sm",
        className,
      )}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!resolvedUrl || loadError}
          aria-label={playing ? "Pause voice message" : "Play voice message"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {playing ? (
            <Pause size="0.875rem" aria-hidden="true" />
          ) : (
            <Play size="0.875rem" className="translate-x-px" aria-hidden="true" />
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--muted)]"
            role="progressbar"
            aria-label="Voice message playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={Math.round(currentTime)}
          >
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-100"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-[var(--muted-foreground)]">
            {loadError ? (
              <span>Voice message unavailable</span>
            ) : (
              <span className="tabular-nums">
                {formatAudioSeconds(currentTime)}
                {duration > 0 ? ` / ${formatAudioSeconds(duration)}` : ""}
              </span>
            )}

            {trimmedTranscript && (
              <button
                type="button"
                aria-expanded={showTranscript}
                onClick={() => setShowTranscript((open) => !open)}
                className="shrink-0 font-medium text-[var(--muted-foreground)] underline decoration-[var(--border)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
              >
                {showTranscript ? "Hide transcript" : "Show transcript"}
              </button>
            )}
          </div>
        </div>
      </div>

      {showTranscript && trimmedTranscript && (
        <p className="border-t border-[var(--border)]/60 pt-1.5 text-xs leading-relaxed whitespace-pre-wrap text-[var(--muted-foreground)]">
          {trimmedTranscript}
        </p>
      )}

      <audio
        ref={audioRef}
        src={resolvedUrl ?? undefined}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration);
          }
        }}
        onDurationChange={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration);
          }
        }}
        onTimeUpdate={(event) => {
          setCurrentTime(event.currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaying(false);
          setLoadError(true);
        }}
      />
    </div>
  );
}
