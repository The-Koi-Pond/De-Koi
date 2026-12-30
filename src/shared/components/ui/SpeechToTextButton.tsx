import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, MicOff } from "lucide-react";
import { toast } from "sonner";
import { ttsApi } from "../../api/tts-api";
import { toUserMessage } from "../../lib/error-message";
import { cn } from "../../lib/utils";
import {
  canRecordAudio,
  loadSpeechConfig,
  openMicrophone,
  providerSpeechInputEnabled,
  startRecording,
  stopStream,
} from "../../lib/voice-recorder";

interface SpeechToTextButtonProps {
  disabled?: boolean;
  onTranscript: (text: string) => void;
  className?: string;
  iconSize?: number;
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  readonly results: {
    readonly length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type SpeechWindow = Window & {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
};

function getBrowserSpeechRecognitionCtor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as SpeechWindow;
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function SpeechToTextButton({
  disabled = false,
  onTranscript,
  className,
  iconSize = 16,
}: SpeechToTextButtonProps) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [providerEnabled, setProviderEnabled] = useState(false);

  const mountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<{ stop: () => Promise<Blob> } | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const activeModeRef = useRef<"provider" | "browser" | null>(null);

  const browserSupported = getBrowserSpeechRecognitionCtor() !== null;
  const supported = providerEnabled ? canRecordAudio() : browserSupported;

  useEffect(() => {
    mountedRef.current = true;
    void loadSpeechConfig().then((config) => {
      if (!mountedRef.current) return;
      setProviderEnabled(providerSpeechInputEnabled(config));
    });

    return () => {
      mountedRef.current = false;
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;
      stopStream(streamRef.current);
      streamRef.current = null;
      recorderRef.current = null;
      activeModeRef.current = null;
    };
  }, []);

  const stopProviderRecording = async () => {
    const recorder = recorderRef.current;
    const stream = streamRef.current;
    recorderRef.current = null;
    streamRef.current = null;
    activeModeRef.current = null;
    setListening(false);

    if (!recorder) {
      stopStream(stream);
      return;
    }

    setTranscribing(true);
    const controller = new AbortController();
    transcribeAbortRef.current = controller;

    try {
      const audio = await recorder.stop();
      stopStream(stream);
      if (!mountedRef.current || controller.signal.aborted) return;

      const text = await ttsApi.transcribe(audio, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;
      if (text.trim()) {
        onTranscriptRef.current(text.trim());
      }
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        toast.error(toUserMessage(error, "speechRecognition"));
      }
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null;
      }
      if (mountedRef.current) {
        setTranscribing(false);
      }
    }
  };

  const startProviderRecording = async () => {
    try {
      const stream = await openMicrophone();
      if (!mountedRef.current) {
        stopStream(stream);
        return;
      }
      const recorder = startRecording(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      activeModeRef.current = "provider";
      setListening(true);
    } catch (error) {
      stopStream(streamRef.current);
      streamRef.current = null;
      recorderRef.current = null;
      activeModeRef.current = null;
      if (mountedRef.current) {
        setListening(false);
        toast.error(toUserMessage(error, "speechRecognition"));
      }
    }
  };

  const startBrowserRecognition = () => {
    const Ctor = getBrowserSpeechRecognitionCtor();
    if (!Ctor) {
      toast.error("Speech-to-text is not supported in this browser.");
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onresult = (event) => {
        const parts: string[] = [];
        for (let index = 0; index < event.results.length; index += 1) {
          const item = event.results[index];
          const text = item?.[0]?.transcript?.trim();
          if (text) parts.push(text);
        }
        const transcript = parts.join(" ").trim();
        if (transcript) {
          onTranscriptRef.current(transcript);
        }
      };

      recognition.onerror = (event) => {
        if (event.error !== "aborted" && event.error !== "no-speech" && mountedRef.current) {
          toast.error(toUserMessage(new Error(event.error), "speechRecognition"));
        }
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
          activeModeRef.current = null;
        }
        if (mountedRef.current) {
          setListening(false);
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
          activeModeRef.current = null;
        }
        if (mountedRef.current) {
          setListening(false);
        }
      };

      recognitionRef.current = recognition;
      activeModeRef.current = "browser";
      setListening(true);
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      activeModeRef.current = null;
      setListening(false);
      toast.error(toUserMessage(error, "speechRecognition"));
    }
  };

  const handleClick = async () => {
    if (disabled || transcribing) return;

    if (listening) {
      if (activeModeRef.current === "provider") {
        await stopProviderRecording();
      } else {
        recognitionRef.current?.stop();
        setListening(false);
      }
      return;
    }

    const config = await loadSpeechConfig();
    if (!mountedRef.current) return;
    const useProvider = providerSpeechInputEnabled(config);
    setProviderEnabled(useProvider);

    if (useProvider) {
      await startProviderRecording();
    } else {
      startBrowserRecognition();
    }
  };

  const label = !supported
    ? "Speech-to-text is not supported in this browser"
    : transcribing
      ? "Transcribing speech..."
      : listening
        ? "Stop voice input"
        : "Start voice input";

  return (
    <button
      type="button"
      disabled={disabled || transcribing || !supported}
      onClick={() => void handleClick()}
      title={label}
      aria-label={label}
      aria-pressed={listening}
      aria-busy={transcribing}
      className={cn(
        "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-45 sm:h-8 sm:w-8",
        listening
          ? "bg-[var(--destructive)]/15 text-[var(--destructive)] ring-1 ring-[var(--destructive)]/40 hover:bg-[var(--destructive)]/25"
          : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
        className,
      )}
    >
      {transcribing ? (
        <Loader2 size={iconSize} className="animate-spin" aria-hidden="true" />
      ) : supported ? (
        <Mic size={iconSize} aria-hidden="true" />
      ) : (
        <MicOff size={iconSize} aria-hidden="true" />
      )}
    </button>
  );
}
