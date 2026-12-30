import type { TTSConfig } from "../../engine/contracts/types/tts";
import { ttsApi } from "../api/tts-api";

export const VOICE_NEEDS_HTTPS_MESSAGE =
  "Microphone access requires HTTPS or localhost. Open De-Koi over HTTPS (or in the desktop app) and try again.";

export interface UtteranceOptions {
  guarded?: () => boolean;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: (quietForMs: number) => void;
  speechThreshold?: number;
  silenceMs?: number;
  maxWaitMs?: number;
  maxUtteranceMs?: number;
}

const SPEECH_CONFIG_CACHE_TTL_MS = 30_000;
const METER_INTERVAL_MS = 50;
const DEFAULT_SPEECH_THRESHOLD = 0.035;
const DEFAULT_SILENCE_MS = 1_200;
const DEFAULT_MAX_WAIT_MS = 15_000;
const DEFAULT_MAX_UTTERANCE_MS = 60_000;

const UNGUARDED_REQUIRED_FRAMES = 4;
const GUARDED_WINDOW_SIZE = 6;
const GUARDED_REQUIRED_FRAMES = 4;
const GUARDED_LEVEL_MULTIPLIER = 2;

const PREFERRED_RECORDING_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

let cachedSpeechConfig: { config: TTSConfig | null; fetchedAt: number } | null = null;
let inFlightSpeechConfig: Promise<TTSConfig | null> | null = null;

function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof globalThis === "undefined") return null;
  const globalAudio = globalThis as typeof globalThis & {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return globalAudio.AudioContext ?? globalAudio.webkitAudioContext ?? null;
}

function pickRecordingMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  return PREFERRED_RECORDING_MIME_TYPES.find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

export async function loadSpeechConfig(force = false): Promise<TTSConfig | null> {
  const now = Date.now();
  if (!force && cachedSpeechConfig && now - cachedSpeechConfig.fetchedAt < SPEECH_CONFIG_CACHE_TTL_MS) {
    return cachedSpeechConfig.config;
  }
  if (!force && inFlightSpeechConfig) {
    return inFlightSpeechConfig;
  }

  const request = ttsApi
    .config()
    .then((config) => {
      cachedSpeechConfig = { config, fetchedAt: Date.now() };
      return config;
    })
    .catch(() => {
      cachedSpeechConfig = { config: null, fetchedAt: Date.now() };
      return null;
    })
    .finally(() => {
      if (inFlightSpeechConfig === request) {
        inFlightSpeechConfig = null;
      }
    });

  inFlightSpeechConfig = request;
  return request;
}

export function providerSpeechInputEnabled(config: TTSConfig | null | undefined): boolean {
  if (!config?.speechInputProvider) return false;
  return config.source === "openai" || config.source === "elevenlabs";
}

export function canRecordAudio(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

export async function openMicrophone(): Promise<MediaStream> {
  if (typeof navigator === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") {
    if (typeof window !== "undefined" && !window.isSecureContext) {
      throw new Error(VOICE_NEEDS_HTTPS_MESSAGE);
    }
    throw new Error("Audio recording is not supported in this browser.");
  }

  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

export function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function startRecording(stream: MediaStream): { stop: () => Promise<Blob> } {
  const mimeType = pickRecordingMimeType();
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  let stopPromise: Promise<Blob> | null = null;
  const buildBlob = () => new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });

  recorder.start();

  return {
    stop: () => {
      if (stopPromise) return stopPromise;
      if (recorder.state === "inactive") {
        stopPromise = Promise.resolve(buildBlob());
        return stopPromise;
      }
      stopPromise = new Promise<Blob>((resolve, reject) => {
        recorder.addEventListener("stop", () => resolve(buildBlob()), { once: true });
        recorder.addEventListener("error", () => reject(new Error("Audio recording failed.")), { once: true });
        try {
          recorder.stop();
        } catch {
          resolve(buildBlob());
        }
      });
      return stopPromise;
    },
  };
}

export function createSpeechStartDetector(
  threshold = DEFAULT_SPEECH_THRESHOLD,
): (level: number, guarded: boolean) => boolean {
  let consecutiveLoud = 0;
  const guardedWindow: boolean[] = [];

  return (level: number, guarded: boolean): boolean => {
    if (guarded) {
      consecutiveLoud = 0;
      guardedWindow.push(level >= threshold * GUARDED_LEVEL_MULTIPLIER);
      if (guardedWindow.length > GUARDED_WINDOW_SIZE) {
        guardedWindow.shift();
      }
      let loudCount = 0;
      for (const loud of guardedWindow) {
        if (loud) loudCount += 1;
      }
      return loudCount >= GUARDED_REQUIRED_FRAMES;
    }

    guardedWindow.length = 0;
    if (level >= threshold) {
      consecutiveLoud += 1;
    } else {
      consecutiveLoud = 0;
    }
    return consecutiveLoud >= UNGUARDED_REQUIRED_FRAMES;
  };
}

export function recordUtterance(
  stream: MediaStream,
  signal: AbortSignal,
  options: UtteranceOptions = {},
): Promise<Blob | null> {
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  const AudioContextCtor = getAudioContextCtor();
  if (!AudioContextCtor) {
    return Promise.reject(new Error("Web Audio is not supported in this browser."));
  }

  const threshold = options.speechThreshold ?? DEFAULT_SPEECH_THRESHOLD;
  const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const maxUtteranceMs = options.maxUtteranceMs ?? DEFAULT_MAX_UTTERANCE_MS;

  return new Promise<Blob | null>((resolve, reject) => {
    const audioContext = new AudioContextCtor();
    const source = audioContext.createMediaStreamSource(stream);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    const recorder = startRecording(stream);
    const samples = new Float32Array(analyser.fftSize);
    const detectSpeechStart = createSpeechStartDetector(threshold);

    const startedAt = Date.now();
    let speaking = false;
    let speechStartedAt = 0;
    let lastLoudAt = 0;
    let settled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const cleanupAudio = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      signal.removeEventListener("abort", handleAbort);
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
      void audioContext.close().catch(() => undefined);
    };

    const finishWithNull = () => {
      if (settled) return;
      settled = true;
      cleanupAudio();
      void recorder.stop().catch(() => undefined);
      resolve(null);
    };

    const finishWithAudio = (quietForMs: number) => {
      if (settled) return;
      settled = true;
      cleanupAudio();
      options.onSpeechEnd?.(quietForMs);
      recorder
        .stop()
        .then((blob) => {
          if (signal.aborted) {
            reject(createAbortError());
            return;
          }
          resolve(blob);
        })
        .catch((error) => reject(error));
    };

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanupAudio();
      void recorder.stop().catch(() => undefined);
      reject(createAbortError());
    };

    signal.addEventListener("abort", handleAbort, { once: true });

    const sampleMeter = () => {
      if (settled) return;
      if (signal.aborted) {
        handleAbort();
        return;
      }

      analyser.getFloatTimeDomainData(samples);
      let sumSquares = 0;
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index] ?? 0;
        sumSquares += sample * sample;
      }
      const rms = Math.sqrt(sumSquares / samples.length);
      options.onLevel?.(rms);

      const now = Date.now();
      if (!speaking) {
        const guarded = Boolean(options.guarded?.());
        if (detectSpeechStart(rms, guarded)) {
          speaking = true;
          speechStartedAt = now;
          lastLoudAt = now;
          options.onSpeechStart?.();
          return;
        }
        if (now - startedAt >= maxWaitMs) {
          finishWithNull();
        }
        return;
      }

      if (rms >= threshold) {
        lastLoudAt = now;
      }
      const quietForMs = now - lastLoudAt;
      if (quietForMs >= silenceMs || now - speechStartedAt >= maxUtteranceMs) {
        finishWithAudio(quietForMs);
      }
    };

    timer = setInterval(sampleMeter, METER_INTERVAL_MS);
  });
}
