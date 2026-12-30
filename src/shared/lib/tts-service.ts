import { ttsApi, type TtsAudioKind } from "../api/tts-api";
import { getOrCreateCachedTTSAudioBlob } from "./tts-audio-cache";

type TTSState = "idle" | "loading" | "playing" | "paused" | "error";
type TTSStateListener = (state: TTSState, activeId: string | null) => void;

interface TTSGenerateOptions {
  speaker?: string;
  tone?: string;
  voice?: string;
  kind?: TtsAudioKind;
  durationSeconds?: number;
  signal?: AbortSignal;
}

interface TTSSpeakOptions extends TTSGenerateOptions {
  cacheKey?: string;
  cacheAliases?: readonly string[];
  playbackRate?: number;
  throwOnError?: boolean;
}

interface TTSSpeakSequencePart {
  text: string;
  speaker?: string;
  tone?: string;
  voice?: string;
  kind?: TtsAudioKind;
  durationSeconds?: number;
  cacheKey?: string;
  cacheAliases?: readonly string[];
  pauseBeforeMs?: number;
}

interface TTSSpeakSequenceOptions {
  playbackRate?: number;
  lookahead?: number;
  throwOnError?: boolean;
  signal?: AbortSignal;
  onPartStart?: (index: number) => void;
  onPartAudible?: (index: number) => void;
  onSoundEffectsFailed?: (error: Error) => void;
}

type FetchOutcome = { ok: true; blob: Blob } | { ok: false; error: unknown };

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error ?? "TTS playback failed"));
}

function waitWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

class TTSService {
  private state: TTSState = "idle";
  private activeId: string | null = null;
  private lastError: string | null = null;
  private seq = 0;
  private controller: AbortController | null = null;
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private isHeld = false;
  private holdWaiters = new Set<() => void>();
  private listeners = new Set<TTSStateListener>();
  private lastSequence: {
    parts: readonly TTSSpeakSequencePart[];
    id: string;
    options?: TTSSpeakSequenceOptions;
  } | null = null;

  subscribe(listener: TTSStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): TTSState {
    return this.state;
  }

  getActiveId(): string | null {
    return this.activeId;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  private setState(state: TTSState, activeId: string | null): void {
    this.state = state;
    this.activeId = activeId;
    for (const listener of this.listeners) {
      listener(state, activeId);
    }
  }

  private releaseHoldWaiters(): void {
    const waiters = Array.from(this.holdWaiters);
    this.holdWaiters.clear();
    for (const resolve of waiters) {
      resolve();
    }
  }

  private waitWhileHeld(seq: number): Promise<void> {
    if (!this.isHeld || seq !== this.seq) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.holdWaiters.add(resolve);
    });
  }

  private cleanupAudio(): void {
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      try {
        this.audio.pause();
      } catch {
        // Ignore pause errors on detached audio elements.
      }
      this.audio = null;
    }
    if (this.objectUrl) {
      try {
        URL.revokeObjectURL(this.objectUrl);
      } catch {
        // Ignore revoke errors in non-browser test environments.
      }
      this.objectUrl = null;
    }
  }

  generateAudio(text: string, options?: TTSGenerateOptions): Promise<Blob> {
    const input = {
      text,
      ...(options?.speaker ? { speaker: options.speaker } : {}),
      ...(options?.tone ? { tone: options.tone } : {}),
      ...(options?.voice ? { voice: options.voice } : {}),
      ...(options?.kind ? { kind: options.kind } : {}),
      ...(options?.durationSeconds !== undefined ? { durationSeconds: options.durationSeconds } : {}),
    };
    return ttsApi.speak(input, options?.signal);
  }

  speak(text: string, id: string, options?: TTSSpeakOptions): Promise<void> {
    return this.speakSequence(
      [
        {
          text,
          speaker: options?.speaker,
          tone: options?.tone,
          voice: options?.voice,
          kind: options?.kind,
          durationSeconds: options?.durationSeconds,
          cacheKey: options?.cacheKey,
          cacheAliases: options?.cacheAliases,
        },
      ],
      id,
      {
        playbackRate: options?.playbackRate,
        throwOnError: options?.throwOnError,
        signal: options?.signal,
      },
    );
  }

  async speakSequence(
    parts: readonly TTSSpeakSequencePart[],
    id: string,
    options?: TTSSpeakSequenceOptions,
  ): Promise<void> {
    if (options?.signal?.aborted) return;

    const playable = parts.map((part, index) => ({ index, part })).filter(({ part }) => part.text.trim().length > 0);
    if (playable.length === 0) return;

    this.seq += 1;
    const seq = this.seq;
    this.controller?.abort();
    this.cleanupAudio();
    this.isHeld = false;
    this.releaseHoldWaiters();

    const controller = new AbortController();
    this.controller = controller;
    this.lastError = null;
    this.lastSequence = { parts: [...parts], id, options };

    const onExternalAbort = () => {
      if (this.seq === seq) {
        this.stop(id);
      }
    };
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    this.setState("loading", id);

    const lookahead = Math.max(0, Math.floor(options?.lookahead ?? 0));
    const prefetches = new Map<number, Promise<FetchOutcome>>();
    let soundEffectsDisabled = false;

    const fetchPartBlob = (part: TTSSpeakSequencePart): Promise<Blob> => {
      const requestOptions: TTSGenerateOptions = {
        speaker: part.speaker,
        tone: part.tone,
        voice: part.voice,
        kind: part.kind,
        durationSeconds: part.durationSeconds,
      };
      if (part.cacheKey) {
        return getOrCreateCachedTTSAudioBlob(
          part.cacheKey,
          (sharedSignal) => this.generateAudio(part.text, { ...requestOptions, signal: sharedSignal }),
          part.cacheAliases,
          controller.signal,
        );
      }
      return this.generateAudio(part.text, { ...requestOptions, signal: controller.signal });
    };

    const ensureFetch = (playableIndex: number): Promise<FetchOutcome> => {
      const existing = prefetches.get(playableIndex);
      if (existing) return existing;
      const item = playable[playableIndex]!;
      const outcomePromise = fetchPartBlob(item.part).then(
        (blob): FetchOutcome => ({ ok: true, blob }),
        (error: unknown): FetchOutcome => ({ ok: false, error }),
      );
      prefetches.set(playableIndex, outcomePromise);
      return outcomePromise;
    };

    const prefetchAhead = (currentPlayableIndex: number): void => {
      if (lookahead <= 0) return;
      let queued = 0;
      for (
        let nextIndex = currentPlayableIndex + 1;
        nextIndex < playable.length && queued < lookahead;
        nextIndex += 1
      ) {
        const candidate = playable[nextIndex]!;
        if (candidate.part.kind === "sound_effect" && soundEffectsDisabled) continue;
        void ensureFetch(nextIndex);
        queued += 1;
      }
    };

    try {
      for (let playableIndex = 0; playableIndex < playable.length; playableIndex += 1) {
        if (seq !== this.seq || controller.signal.aborted) return;

        const { index: originalIndex, part } = playable[playableIndex]!;
        const isSoundEffect = part.kind === "sound_effect";
        if (isSoundEffect && soundEffectsDisabled) {
          continue;
        }

        const fetchPromise = ensureFetch(playableIndex);
        const pauseBeforeMs = playableIndex > 0 ? Math.max(0, part.pauseBeforeMs ?? 0) : 0;

        let outcome: FetchOutcome;
        if (pauseBeforeMs > 0) {
          const [resolvedOutcome] = await Promise.all([fetchPromise, waitWithSignal(pauseBeforeMs, controller.signal)]);
          outcome = resolvedOutcome;
        } else {
          outcome = await fetchPromise;
        }

        if (seq !== this.seq || controller.signal.aborted) return;

        if (!outcome.ok) {
          if (isAbortError(outcome.error) || controller.signal.aborted) return;
          if (isSoundEffect) {
            if (!soundEffectsDisabled) {
              soundEffectsDisabled = true;
              options?.onSoundEffectsFailed?.(toError(outcome.error));
            }
            continue;
          }
          throw outcome.error;
        }

        while (this.isHeld) {
          await this.waitWhileHeld(seq);
          if (seq !== this.seq || controller.signal.aborted) return;
        }

        this.cleanupAudio();
        const objectUrl = URL.createObjectURL(outcome.blob);
        this.objectUrl = objectUrl;
        const audio = new Audio(objectUrl);
        this.audio = audio;

        const rate = isSoundEffect ? 1 : options?.playbackRate;
        if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
          audio.playbackRate = rate;
        }

        this.setState("playing", id);
        options?.onPartStart?.(originalIndex);
        prefetchAhead(playableIndex);

        try {
          await audio.play();
        } catch (error) {
          if (seq !== this.seq || controller.signal.aborted || isAbortError(error)) return;
          throw error;
        }

        if (seq !== this.seq || controller.signal.aborted) return;
        options?.onPartAudible?.(originalIndex);

        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            audio.onended = null;
            audio.onerror = null;
            resolve();
          };
          audio.onended = () => {
            controller.signal.removeEventListener("abort", onAbort);
            resolve();
          };
          audio.onerror = () => {
            controller.signal.removeEventListener("abort", onAbort);
            reject(new Error("Audio playback failed."));
          };
          if (controller.signal.aborted) {
            onAbort();
          } else {
            controller.signal.addEventListener("abort", onAbort, { once: true });
          }
        });

        this.cleanupAudio();
      }

      if (seq === this.seq) {
        this.controller = null;
        this.setState("idle", null);
      }
    } catch (error) {
      if (seq !== this.seq || controller.signal.aborted || isAbortError(error)) {
        return;
      }
      const err = toError(error);
      this.cleanupAudio();
      this.controller = null;
      this.lastError = err.message;
      this.setState("error", null);
      if (options?.throwOnError) {
        throw err;
      }
    } finally {
      options?.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  stop(id?: string): void {
    if (id !== undefined && this.activeId !== id) return;
    this.seq += 1;
    this.controller?.abort();
    this.controller = null;
    this.isHeld = false;
    this.releaseHoldWaiters();
    this.cleanupAudio();
    this.lastSequence = null;
    if (this.state !== "idle" || this.activeId !== null) {
      this.setState("idle", null);
    }
  }

  pause(id?: string): void {
    if (id !== undefined && this.activeId !== id) return;
    if (this.state !== "playing" && this.state !== "loading") return;
    this.isHeld = true;
    if (this.audio) {
      try {
        this.audio.pause();
      } catch {
        // Ignore pause errors on audio elements.
      }
    }
    this.setState("paused", this.activeId);
  }

  resume(id?: string): void {
    if (id !== undefined && this.activeId !== id) return;
    if (this.state !== "paused") return;
    this.isHeld = false;
    if (this.audio) {
      this.setState("playing", this.activeId);
      void Promise.resolve(this.audio.play()).catch(() => undefined);
    } else {
      this.setState("loading", this.activeId);
    }
    this.releaseHoldWaiters();
  }

  restart(): void {
    const last = this.lastSequence;
    if (!last) return;
    void this.speakSequence(last.parts, last.id, last.options);
  }
}

export const ttsService = new TTSService();
