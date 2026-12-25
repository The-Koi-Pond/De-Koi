import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Globe, Key, Loader2, Play, RefreshCw, Square, Volume2 } from "lucide-react";
import { toast } from "sonner";
import {
  ELEVENLABS_TTS_LANGUAGE_OPTIONS,
  TTS_API_KEY_MASK,
  type TTSAudioFormat,
  type TTSConfig,
  type TTSSource,
  type TTSVoiceAssignment,
  type TTSVoiceMode,
} from "../../../../../engine/contracts/types/tts";
import { useCharacterSummaries } from "../../../../catalog/characters/index";
import { LabelWithHelp } from "../../../../../shared/components/ui/HelpTooltip";
import { useTTSConfig, useTTSVoices, useUpdateTTSConfig } from "../../../../../shared/hooks/use-tts";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { clientSidePlaybackRate } from "../../../../../shared/lib/tts-dialogue";
import { ttsService } from "../../../../../shared/lib/tts-service";
import { cn } from "../../../../../shared/lib/utils";
import { CharacterVoicesSection } from "./CharacterVoicesSection";
import { NpcDefaultVoicesSection } from "./NpcDefaultVoicesSection";
import { FieldRow, ToggleRow, TTS_INPUT_CLASS } from "./TTSFieldPrimitives";
import {
  buildCharacterOptions,
  DEFAULT_REQUEST_TIMEOUT_MS,
  ELEVENLABS_SUGGESTED_MODELS,
  formatVoiceOptionLabel,
  haveSameStringSet,
  matchesElevenLabsGender,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
  normalizeRequestTimeoutMs,
  TTS_SOURCE_DEFAULTS,
  TTS_SOURCE_OPTIONS,
  urlOriginKey,
  type TTSSaveStatus,
  type TTSVoiceOption,
} from "./tts-config-helpers";

const BASE_URL_HELP: Record<TTSSource, string> = {
  openai:
    "Base URL for an OpenAI-compatible audio/speech endpoint (for example, https://api.openai.com/v1 or a local server).",
  elevenlabs: "ElevenLabs API origin. Keep https://api.elevenlabs.io unless you route requests through a custom proxy.",
  pockettts: "Local PocketTTS server URL, typically http://localhost:8000.",
};

export function TTSConfigCard() {
  const { data: savedConfig, isLoading } = useTTSConfig();
  const updateConfig = useUpdateTTSConfig();
  const { data: characterSummaries } = useCharacterSummaries();

  const savedSource: TTSSource = savedConfig?.source ?? "openai";
  const {
    data: voicesData,
    isFetching: fetchingVoices,
    refetch: refetchVoices,
    isError: voicesError,
  } = useTTSVoices(
    savedSource,
    savedConfig?.baseUrl ?? TTS_SOURCE_DEFAULTS[savedSource].baseUrl,
    savedConfig?.voicesPath ?? "",
    savedConfig?.enabled ?? false,
  );

  const [expanded, setExpanded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [source, setSource] = useState<TTSSource>("openai");
  const [baseUrl, setBaseUrl] = useState(TTS_SOURCE_DEFAULTS.openai.baseUrl);
  const [voicesPath, setVoicesPath] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(TTS_SOURCE_DEFAULTS.openai.model);
  const [voice, setVoice] = useState(TTS_SOURCE_DEFAULTS.openai.voice);
  const [audioFormat, setAudioFormat] = useState<TTSAudioFormat>("mp3");
  const [narratorVoiceEnabled, setNarratorVoiceEnabled] = useState(false);
  const [narratorVoice, setNarratorVoice] = useState("");
  const [voiceMode, setVoiceMode] = useState<TTSVoiceMode>("single");
  const [voiceAssignments, setVoiceAssignments] = useState<TTSVoiceAssignment[]>([]);
  const [npcDefaultVoicesEnabled, setNpcDefaultVoicesEnabled] = useState(false);
  const [npcDefaultMaleVoices, setNpcDefaultMaleVoices] = useState<string[]>([]);
  const [npcDefaultFemaleVoices, setNpcDefaultFemaleVoices] = useState<string[]>([]);
  const [requestTimeoutMs, setRequestTimeoutMs] = useState(DEFAULT_REQUEST_TIMEOUT_MS);
  const [requestTimeoutInput, setRequestTimeoutInput] = useState(String(DEFAULT_REQUEST_TIMEOUT_MS));
  const [speed, setSpeed] = useState(1);
  const [elevenLabsStability, setElevenLabsStability] = useState(0.5);
  const [elevenLabsLanguageCode, setElevenLabsLanguageCode] = useState("");
  const [autoplayRP, setAutoplayRP] = useState(false);
  const [autoplayConvo, setAutoplayConvo] = useState(false);
  const [autoplayGame, setAutoplayGame] = useState(false);
  const [autoplayStreaming, setAutoplayStreaming] = useState(false);
  const [dialogueOnly, setDialogueOnly] = useState(false);
  const [fanficSoundEffects, setFanficSoundEffects] = useState(false);
  const [speechInputProvider, setSpeechInputProvider] = useState(false);
  const [voiceCallThinkingSounds, setVoiceCallThinkingSounds] = useState(true);
  const [sttModel, setSttModel] = useState("");

  const [saveStatus, setSaveStatus] = useState<TTSSaveStatus>("idle");
  const [ttsState, setTtsState] = useState(() => ttsService.getState());
  const [previewError, setPreviewError] = useState<string | null>(null);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSavePayloadRef = useRef<TTSConfig | null>(null);
  const inFlightSaveCountRef = useRef(0);
  const saveSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const updateConfigRef = useRef(updateConfig);
  updateConfigRef.current = updateConfig;

  useEffect(() => {
    if (!savedConfig) return;
    if (saveTimerRef.current !== null || inFlightSaveCountRef.current > 0) return;
    const nextSource: TTSSource = savedConfig.source ?? "openai";
    const defaults = TTS_SOURCE_DEFAULTS[nextSource];

    setEnabled(savedConfig.enabled ?? false);
    setSource(nextSource);
    setBaseUrl(savedConfig.baseUrl ?? defaults.baseUrl);
    setVoicesPath(savedConfig.voicesPath ?? "");
    setApiKey(savedConfig.apiKey ?? "");
    setModel(savedConfig.model ?? defaults.model);
    setVoice(savedConfig.voice ?? defaults.voice);
    setAudioFormat(savedConfig.audioFormat ?? "mp3");
    setNarratorVoiceEnabled(savedConfig.narratorVoiceEnabled ?? false);
    setNarratorVoice(savedConfig.narratorVoice ?? "");
    setVoiceMode(savedConfig.voiceMode ?? "single");
    setVoiceAssignments(savedConfig.voiceAssignments ?? []);
    setNpcDefaultVoicesEnabled(savedConfig.npcDefaultVoicesEnabled ?? false);
    setNpcDefaultMaleVoices(savedConfig.npcDefaultMaleVoices ?? []);
    setNpcDefaultFemaleVoices(savedConfig.npcDefaultFemaleVoices ?? []);
    const normalizedTimeout = normalizeRequestTimeoutMs(savedConfig.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    setRequestTimeoutMs(normalizedTimeout);
    setRequestTimeoutInput(String(normalizedTimeout));
    setSpeed(savedConfig.speed ?? 1);
    setElevenLabsStability(savedConfig.elevenLabsStability ?? 0.5);
    setElevenLabsLanguageCode(savedConfig.elevenLabsLanguageCode ?? "");
    setAutoplayRP(savedConfig.autoplayRP ?? false);
    setAutoplayConvo(savedConfig.autoplayConvo ?? false);
    setAutoplayGame(savedConfig.autoplayGame ?? false);
    setAutoplayStreaming(savedConfig.autoplayStreaming ?? false);
    setDialogueOnly(savedConfig.dialogueOnly ?? false);
    setFanficSoundEffects(savedConfig.fanficSoundEffects ?? false);
    setSpeechInputProvider(savedConfig.speechInputProvider ?? false);
    setVoiceCallThinkingSounds(savedConfig.voiceCallThinkingSounds ?? true);
    setSttModel(savedConfig.sttModel ?? "");
    if (savedResetTimerRef.current === null) {
      setSaveStatus("idle");
    }
  }, [savedConfig]);

  useEffect(() => {
    return ttsService.subscribe((nextState) => {
      setTtsState(nextState);
      if (nextState === "error") {
        setPreviewError(ttsService.getLastError() ?? "TTS preview failed.");
      }
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        const pending = pendingSavePayloadRef.current;
        pendingSavePayloadRef.current = null;
        if (pending) {
          void Promise.resolve(updateConfigRef.current.mutateAsync(pending)).catch(() => undefined);
        }
      }
      if (savedResetTimerRef.current) {
        clearTimeout(savedResetTimerRef.current);
        savedResetTimerRef.current = null;
      }
    };
  }, []);

  // Ignore cached voices from a previous provider while a source switch is still saving.
  const activeVoicesData = source === savedSource ? voicesData : undefined;
  const voices = useMemo(() => activeVoicesData?.voices ?? [], [activeVoicesData]);
  const voiceOptions: TTSVoiceOption[] = useMemo(
    () => activeVoicesData?.voiceOptions ?? voices.map((id) => ({ id, name: id })),
    [activeVoicesData, voices],
  );
  const voicesFromProvider = activeVoicesData?.fromProvider ?? false;
  const voicesProviderError = activeVoicesData?.providerError;

  const characterOptions = useMemo(() => buildCharacterOptions(characterSummaries), [characterSummaries]);

  if (isLoading) return null;

  const selectedSource = TTS_SOURCE_DEFAULTS[source];
  const configuredAssignmentCount = voiceAssignments.filter((item) => item.characterId && item.voice).length;
  const voiceLabel =
    voiceMode === "per-character"
      ? configuredAssignmentCount > 0
        ? `Per character · ${configuredAssignmentCount} custom`
        : "Per character"
      : voice || (source === "elevenlabs" ? "No voice selected" : selectedSource.voice);
  const builtInSuffix = source === "openai" && !voicesFromProvider ? " (built-in voices)" : "";
  const headerSubtitle = enabled
    ? `${selectedSource.label} · ${model || selectedSource.model} · ${voiceLabel}${builtInSuffix}`
    : selectedSource.idleText;

  const buildPayload = (overrides: Partial<TTSConfig> = {}): TTSConfig => ({
    enabled,
    source,
    baseUrl,
    voicesPath,
    apiKey: apiKey === TTS_API_KEY_MASK ? TTS_API_KEY_MASK : apiKey,
    model,
    voice,
    audioFormat,
    narratorVoiceEnabled,
    narratorVoice,
    voiceMode,
    voiceAssignments,
    npcDefaultVoicesEnabled,
    npcDefaultMaleVoices,
    npcDefaultFemaleVoices,
    requestTimeoutMs: normalizeRequestTimeoutMs(requestTimeoutMs),
    speed,
    elevenLabsStability,
    elevenLabsLanguageCode,
    autoplayRP,
    autoplayConvo,
    autoplayGame,
    autoplayStreaming,
    dialogueOnly,
    dialogueScope: "all",
    dialogueCharacterName: "",
    fanficSoundEffects,
    speechInputProvider,
    voiceCallThinkingSounds,
    sttModel,
    ...overrides,
  });

  const saveNow = async (payload: TTSConfig): Promise<void> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSavePayloadRef.current = null;
    if (savedResetTimerRef.current) {
      clearTimeout(savedResetTimerRef.current);
      savedResetTimerRef.current = null;
    }

    const seq = ++saveSeqRef.current;
    inFlightSaveCountRef.current += 1;
    setSaveStatus("saving");
    try {
      await updateConfig.mutateAsync(payload);
    } finally {
      inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
    }
    if (!mountedRef.current || seq !== saveSeqRef.current) return;
    setSaveStatus("saved");
    savedResetTimerRef.current = setTimeout(() => {
      savedResetTimerRef.current = null;
      if (mountedRef.current) {
        setSaveStatus((current) => (current === "saved" ? "idle" : current));
      }
    }, 2_000);
  };

  const scheduleSave = (overrides: Partial<TTSConfig> = {}) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (savedResetTimerRef.current) {
      clearTimeout(savedResetTimerRef.current);
      savedResetTimerRef.current = null;
    }
    setSaveStatus("idle");
    setPreviewError(null);
    const payload = buildPayload(overrides);
    pendingSavePayloadRef.current = payload;
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      pendingSavePayloadRef.current = null;
      void saveNow(payload).catch(() => {
        if (!mountedRef.current) return;
        setSaveStatus("error");
        toast.error("Couldn't save the voice settings. Try again.");
      });
    }, 600);
  };

  const handleSourceChange = (nextSource: TTSSource) => {
    const defaults = TTS_SOURCE_DEFAULTS[nextSource];
    const nextApiKey = "";

    setSource(nextSource);
    setBaseUrl(defaults.baseUrl);
    setVoicesPath("");
    setApiKey(nextApiKey);
    setModel(defaults.model);
    setVoice(defaults.voice);
    setAudioFormat("mp3");
    setNarratorVoiceEnabled(false);
    setNarratorVoice(defaults.voice);
    setVoiceMode("single");
    setVoiceAssignments([]);
    setNpcDefaultVoicesEnabled(false);
    setNpcDefaultMaleVoices([]);
    setNpcDefaultFemaleVoices([]);
    setElevenLabsLanguageCode("");

    scheduleSave({
      source: nextSource,
      baseUrl: defaults.baseUrl,
      voicesPath: "",
      apiKey: nextApiKey,
      model: defaults.model,
      voice: defaults.voice,
      audioFormat: "mp3",
      narratorVoiceEnabled: false,
      narratorVoice: defaults.voice,
      voiceMode: "single",
      voiceAssignments: [],
      npcDefaultVoicesEnabled: false,
      npcDefaultMaleVoices: [],
      npcDefaultFemaleVoices: [],
      elevenLabsLanguageCode: "",
    });
  };

  const handleNarratorToggle = (checked: boolean) => {
    const nextNarratorVoice = narratorVoice.trim() || voice.trim();
    if (checked && !nextNarratorVoice) {
      setNarratorVoiceEnabled(false);
      scheduleSave({ narratorVoiceEnabled: false });
      return;
    }

    setNarratorVoiceEnabled(checked);
    if (checked && nextNarratorVoice !== narratorVoice) {
      setNarratorVoice(nextNarratorVoice);
      scheduleSave({ narratorVoiceEnabled: true, narratorVoice: nextNarratorVoice });
      return;
    }
    scheduleSave({ narratorVoiceEnabled: checked });
  };

  const handleNpcDefaultToggle = (checked: boolean) => {
    setNpcDefaultVoicesEnabled(checked);
    if (!checked) {
      scheduleSave({ npcDefaultVoicesEnabled: false });
      return;
    }

    const defaultMaleIds = voiceOptions
      .filter((option) => matchesElevenLabsGender(option, "male"))
      .map((option) => option.id);
    const defaultFemaleIds = voiceOptions
      .filter((option) => matchesElevenLabsGender(option, "female"))
      .map((option) => option.id);

    const isUnpartitioned =
      npcDefaultMaleVoices.length > 0 && haveSameStringSet(npcDefaultMaleVoices, npcDefaultFemaleVoices);
    const nextMale = npcDefaultMaleVoices.length === 0 || isUnpartitioned ? defaultMaleIds : npcDefaultMaleVoices;
    const nextFemale =
      npcDefaultFemaleVoices.length === 0 || isUnpartitioned ? defaultFemaleIds : npcDefaultFemaleVoices;

    setNpcDefaultMaleVoices(nextMale);
    setNpcDefaultFemaleVoices(nextFemale);
    scheduleSave({
      npcDefaultVoicesEnabled: true,
      npcDefaultMaleVoices: nextMale,
      npcDefaultFemaleVoices: nextFemale,
    });
  };

  const handleToggleNpcVoice = (gender: "male" | "female", voiceId: string) => {
    const current = gender === "male" ? npcDefaultMaleVoices : npcDefaultFemaleVoices;
    const next = current.includes(voiceId) ? current.filter((id) => id !== voiceId) : [...current, voiceId];
    if (gender === "male") {
      setNpcDefaultMaleVoices(next);
      scheduleSave({ npcDefaultMaleVoices: next });
    } else {
      setNpcDefaultFemaleVoices(next);
      scheduleSave({ npcDefaultFemaleVoices: next });
    }
  };

  const previewVoice =
    voiceMode === "per-character" ? (voiceAssignments.find((item) => item.voice)?.voice ?? voice) : voice;
  const isStoppingPreview = ttsState === "playing" || ttsState === "loading";
  const previewDisabled = !enabled || (!isStoppingPreview && source === "elevenlabs" && !previewVoice);
  const previewTitle = isStoppingPreview
    ? "Stop preview"
    : source === "elevenlabs" && !previewVoice
      ? "Select an ElevenLabs voice first"
      : !enabled
        ? "Enable TTS first"
        : "Preview voice";

  const handlePreview = async () => {
    if (ttsState === "playing" || ttsState === "loading") {
      ttsService.stop();
      return;
    }

    setPreviewError(null);
    if (source === "elevenlabs" && !previewVoice) {
      toast.error("Select an ElevenLabs voice before previewing.");
      return;
    }

    const payload = buildPayload();
    try {
      await saveNow(payload);
    } catch {
      const message = "Failed to save TTS settings before preview.";
      setSaveStatus("error");
      setPreviewError(message);
      toast.error(message);
      return;
    }

    try {
      await ttsService.speak("Hello! This is a preview of the text to speech voice.", "tts-preview", {
        throwOnError: true,
        voice: previewVoice,
        playbackRate: clientSidePlaybackRate(payload),
      });
    } catch (error) {
      const message = toUserMessage(error, { fallback: "TTS preview failed. Try again." });
      setPreviewError(message);
      toast.error(message);
    }
  };

  return (
    <div className="rounded-xl border border-rose-500/20 bg-gradient-to-br from-rose-500/[0.04] to-orange-500/[0.04]">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-500">
            <Volume2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">Text to Speech</h3>
            <p className="truncate text-xs text-[var(--muted-foreground)]">{headerSubtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label
            title={enabled ? "Disable TTS" : "Enable TTS"}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)]"
          >
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => {
                const nextEnabled = event.target.checked;
                setEnabled(nextEnabled);
                scheduleSave({ enabled: nextEnabled });
              }}
              className="h-3.5 w-3.5 rounded accent-[var(--primary)]"
            />
            <span>{enabled ? "On" : "Off"}</span>
          </label>

          <button
            type="button"
            title={expanded ? "Collapse" : "Expand"}
            onClick={() => setExpanded((current) => !current)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-rose-500/15 px-4 py-4">
          {source === "pockettts" && (
            <datalist id="pockettts-voices">
              {voiceOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {formatVoiceOptionLabel(option)}
                </option>
              ))}
            </datalist>
          )}

          {/* 1. Source */}
          <FieldRow
            htmlFor="tts-source"
            label={<LabelWithHelp label="Source" help="Choose which Text-to-Speech provider De-Koi should use." />}
          >
            <select
              id="tts-source"
              value={source}
              onChange={(event) => handleSourceChange(event.target.value as TTSSource)}
              className={TTS_INPUT_CLASS}
            >
              {TTS_SOURCE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FieldRow>

          {/* 2. Base URL */}
          <FieldRow htmlFor="tts-base-url" label={<LabelWithHelp label="Base URL" help={BASE_URL_HELP[source]} />}>
            <div className="relative">
              <Globe className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]" />
              <input
                id="tts-base-url"
                type="text"
                value={baseUrl}
                placeholder={selectedSource.baseUrl}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  const savedOrigin = urlOriginKey(savedConfig?.baseUrl ?? selectedSource.baseUrl);
                  const nextOrigin = urlOriginKey(nextValue);
                  const clearMaskedKey =
                    apiKey === TTS_API_KEY_MASK && savedOrigin !== null && nextOrigin !== savedOrigin;
                  setBaseUrl(nextValue);
                  if (clearMaskedKey) {
                    setApiKey("");
                    scheduleSave({ baseUrl: nextValue, apiKey: "" });
                  } else {
                    scheduleSave({ baseUrl: nextValue });
                  }
                }}
                className={cn(TTS_INPUT_CLASS, "pl-8 font-mono")}
              />
            </div>
          </FieldRow>

          {/* 3. Voice Lookup Path (OpenAI-compatible only) */}
          {source === "openai" && (
            <FieldRow
              htmlFor="tts-voices-path"
              label={
                <LabelWithHelp
                  label="Voice Lookup Path"
                  help="Optional path appended to Base URL when listing available voices. Leave empty to use /audio/voices."
                />
              }
            >
              <input
                id="tts-voices-path"
                type="text"
                value={voicesPath}
                placeholder="/audio/voices"
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setVoicesPath(nextValue);
                  scheduleSave({ voicesPath: nextValue });
                }}
                className={cn(TTS_INPUT_CLASS, "font-mono")}
              />
            </FieldRow>
          )}

          {/* 4. API Key */}
          <FieldRow
            htmlFor="tts-api-key"
            label={
              <LabelWithHelp
                label="API Key"
                help="API key sent to your TTS provider. Leave the masked value untouched to keep your saved key."
              />
            }
          >
            <div className="relative">
              <Key className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]" />
              <input
                id="tts-api-key"
                type="password"
                value={apiKey}
                placeholder="Enter API key"
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setApiKey(nextValue);
                  scheduleSave({ apiKey: nextValue });
                }}
                className={cn(TTS_INPUT_CLASS, "pl-8")}
              />
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              Stored encrypted at rest. Leave {TTS_API_KEY_MASK} as-is to keep your current key, or clear the field to
              remove it.
            </p>
          </FieldRow>

          {/* 5. Model */}
          <FieldRow
            htmlFor="tts-model"
            label={<LabelWithHelp label="Model" help="Speech synthesis model identifier for this provider." />}
          >
            <input
              id="tts-model"
              type="text"
              value={model}
              placeholder={selectedSource.model}
              list={source === "elevenlabs" ? "elevenlabs-tts-models" : undefined}
              onChange={(event) => {
                const nextValue = event.target.value;
                setModel(nextValue);
                scheduleSave({ model: nextValue });
              }}
              className={TTS_INPUT_CLASS}
            />
            {source === "elevenlabs" && (
              <>
                <datalist id="elevenlabs-tts-models">
                  {ELEVENLABS_SUGGESTED_MODELS.map((suggested) => (
                    <option key={suggested} value={suggested} />
                  ))}
                </datalist>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Use eleven_v3 or eleven_multilingual_v2 for standard speech. Avoid ttv voice-design models here;
                  NanoGPT routes Elevenlabs-V3 through OpenAI-compatible mode instead.
                </p>
              </>
            )}
          </FieldRow>

          {/* 6. Audio Format (non-ElevenLabs only) */}
          {source !== "elevenlabs" && (
            <FieldRow
              htmlFor="tts-audio-format"
              label={
                <LabelWithHelp label="Audio Format" help="Audio container format requested from the TTS server." />
              }
            >
              <select
                id="tts-audio-format"
                value={audioFormat}
                onChange={(event) => {
                  const nextFormat = event.target.value as TTSAudioFormat;
                  setAudioFormat(nextFormat);
                  scheduleSave({ audioFormat: nextFormat });
                }}
                className={TTS_INPUT_CLASS}
              >
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
              </select>
            </FieldRow>
          )}

          {/* 7. Request Timeout */}
          <FieldRow
            htmlFor="tts-request-timeout"
            label={
              <LabelWithHelp
                label="Request Timeout"
                help="Maximum time in milliseconds to wait for each generated TTS audio chunk."
              />
            }
          >
            <input
              id="tts-request-timeout"
              type="number"
              min={MIN_REQUEST_TIMEOUT_MS}
              max={MAX_REQUEST_TIMEOUT_MS}
              step={1000}
              value={requestTimeoutInput}
              onChange={(event) => {
                const raw = event.target.value;
                setRequestTimeoutInput(raw);
                if (raw.trim() === "") return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) return;
                const normalized = normalizeRequestTimeoutMs(parsed);
                setRequestTimeoutMs(normalized);
                scheduleSave({ requestTimeoutMs: normalized });
              }}
              onBlur={() => {
                const parsed = requestTimeoutInput.trim() === "" ? Number.NaN : Number(requestTimeoutInput);
                const normalized = normalizeRequestTimeoutMs(parsed);
                setRequestTimeoutInput(String(normalized));
                if (normalized !== requestTimeoutMs) {
                  setRequestTimeoutMs(normalized);
                  scheduleSave({ requestTimeoutMs: normalized });
                }
              }}
              className={TTS_INPUT_CLASS}
            />
            <p className="text-xs text-[var(--muted-foreground)]">
              Default {DEFAULT_REQUEST_TIMEOUT_MS} ms (1 minute); max {MAX_REQUEST_TIMEOUT_MS} ms (30 minutes).
            </p>
          </FieldRow>

          {/* 8. Voice Option */}
          <FieldRow
            htmlFor="tts-voice-mode"
            label={
              <LabelWithHelp
                label="Voice Option"
                help="Use one voice for every speaker or assign individual voices per character."
              />
            }
          >
            <select
              id="tts-voice-mode"
              value={voiceMode}
              onChange={(event) => {
                const nextMode = event.target.value as TTSVoiceMode;
                setVoiceMode(nextMode);
                scheduleSave({ voiceMode: nextMode });
              }}
              className={TTS_INPUT_CLASS}
            >
              <option value="single">One voice for all characters</option>
              <option value="per-character">Selected per character</option>
            </select>
          </FieldRow>

          {/* 9. All Characters Voice (single mode only) */}
          {voiceMode === "single" && (
            <FieldRow
              htmlFor="tts-voice"
              label={<LabelWithHelp label="All Characters Voice" help="Default voice used when speaking messages." />}
            >
              <div className="flex items-center gap-2">
                {source === "pockettts" ? (
                  <input
                    id="tts-voice"
                    type="text"
                    list="pockettts-voices"
                    value={voice}
                    placeholder="alba or a voice URL/path"
                    onChange={(event) => {
                      const nextVoice = event.target.value;
                      setVoice(nextVoice);
                      scheduleSave({ voice: nextVoice });
                    }}
                    className={cn(TTS_INPUT_CLASS, "min-w-0 flex-1")}
                  />
                ) : (
                  <select
                    id="tts-voice"
                    value={voice}
                    disabled={fetchingVoices || voiceOptions.length === 0}
                    onChange={(event) => {
                      const nextVoice = event.target.value;
                      setVoice(nextVoice);
                      scheduleSave({ voice: nextVoice });
                    }}
                    className={cn(TTS_INPUT_CLASS, "min-w-0 flex-1")}
                  >
                    {fetchingVoices && <option value="">Loading voices…</option>}
                    {!fetchingVoices && voicesError && <option value="">Could not load voices</option>}
                    {!fetchingVoices && !voicesError && voiceOptions.length === 0 && (
                      <option value="">
                        {source === "elevenlabs"
                          ? "Enter API key, save, and refresh to load voices"
                          : "Save config and refresh to load voices"}
                      </option>
                    )}
                    {!fetchingVoices && voiceOptions.length > 0 && source === "elevenlabs" && (
                      <option value="">Select an ElevenLabs voice</option>
                    )}
                    {voiceOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {formatVoiceOptionLabel(option)}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  title="Refresh voices from provider"
                  disabled={fetchingVoices || !savedConfig?.enabled}
                  onClick={() => void refetchVoices()}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", fetchingVoices && "animate-spin")} />
                </button>
              </div>

              {voicesProviderError && !fetchingVoices && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Provider voice lookup failed: {voicesProviderError}. Showing fallback voices.
                </p>
              )}

              {!voicesFromProvider && source === "openai" && voices.length > 0 && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  Showing built-in OpenAI voices. Save and refresh to fetch custom provider voices.
                </p>
              )}

              {!voicesFromProvider && source === "elevenlabs" && !fetchingVoices && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  Enter your ElevenLabs API key, enable TTS, and refresh to load your provider voices.
                </p>
              )}

              {!voicesFromProvider && source === "pockettts" && voices.length > 0 && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  Showing built-in PocketTTS voices. You can also type a custom voice URL or local path.
                </p>
              )}
            </FieldRow>
          )}

          {/* 10. Voice Input */}
          <FieldRow
            label={
              <LabelWithHelp
                label="Voice Input"
                help="Use this provider for speech-to-text transcription instead of browser speech recognition."
              />
            }
          >
            <div className="space-y-2">
              <ToggleRow
                label="Transcribe my voice with this provider"
                checked={speechInputProvider && source !== "pockettts"}
                disabled={source === "pockettts"}
                onChange={(checked) => {
                  setSpeechInputProvider(checked);
                  scheduleSave({ speechInputProvider: checked });
                }}
              />
              {source === "pockettts" && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  PocketTTS can only speak and does not support voice transcription.
                </p>
              )}
              {speechInputProvider && source !== "pockettts" && (
                <input
                  type="text"
                  aria-label="Speech-to-text model"
                  value={sttModel}
                  placeholder={source === "elevenlabs" ? "scribe_v1 (default)" : "whisper-1 (default)"}
                  onChange={(event) => {
                    const nextModel = event.target.value;
                    setSttModel(nextModel);
                    scheduleSave({ sttModel: nextModel });
                  }}
                  className={TTS_INPUT_CLASS}
                />
              )}
            </div>
          </FieldRow>

          {/* 11. Voice Call Sounds */}
          <FieldRow
            label={
              <LabelWithHelp
                label="Voice Call Sounds"
                help="Play short thinking sounds while a character prepares a reply during voice calls."
              />
            }
          >
            <ToggleRow
              label="Thinking sounds on voice calls"
              checked={voiceCallThinkingSounds}
              onChange={(checked) => {
                setVoiceCallThinkingSounds(checked);
                scheduleSave({ voiceCallThinkingSounds: checked });
              }}
            />
          </FieldRow>

          {/* 12. Narrator Voice */}
          <FieldRow
            label={
              <LabelWithHelp
                label="Narrator Voice"
                help="Use a separate narrator voice for non-dialogue narration or Fanfic chapters."
              />
            }
          >
            <div className="space-y-2">
              <ToggleRow
                label={
                  voiceMode === "single" ? "Split quoted dialogue from narration" : "Use a narrator voice for Fanfic"
                }
                checked={narratorVoiceEnabled}
                onChange={handleNarratorToggle}
              />

              {narratorVoiceEnabled &&
                (source === "pockettts" ? (
                  <input
                    type="text"
                    list="pockettts-voices"
                    aria-label="Narrator voice selection"
                    value={narratorVoice}
                    placeholder="alba or a voice URL/path"
                    onChange={(event) => {
                      const nextVoice = event.target.value;
                      setNarratorVoice(nextVoice);
                      scheduleSave({ narratorVoice: nextVoice.trim() });
                    }}
                    className={TTS_INPUT_CLASS}
                  />
                ) : (
                  <select
                    aria-label="Narrator voice selection"
                    value={narratorVoice}
                    disabled={fetchingVoices || voiceOptions.length === 0}
                    onChange={(event) => {
                      const nextVoice = event.target.value;
                      setNarratorVoice(nextVoice);
                      scheduleSave({ narratorVoice: nextVoice.trim() });
                    }}
                    className={TTS_INPUT_CLASS}
                  >
                    {fetchingVoices && <option value="">Loading voices…</option>}
                    {!fetchingVoices && voiceOptions.length === 0 && <option value="">No voices available</option>}
                    {!fetchingVoices && voiceOptions.length > 0 && source === "elevenlabs" && (
                      <option value="">Select narrator voice</option>
                    )}
                    {voiceOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {formatVoiceOptionLabel(option)}
                      </option>
                    ))}
                  </select>
                ))}
            </div>
          </FieldRow>

          {/* 13. Character Voices (per-character mode only) */}
          {voiceMode === "per-character" && (
            <CharacterVoicesSection
              source={source}
              voice={voice}
              voiceOptions={voiceOptions}
              fetchingVoices={fetchingVoices}
              voicesProviderError={voicesProviderError}
              characterOptions={characterOptions}
              voiceAssignments={voiceAssignments}
              onChangeAssignments={(nextAssignments) => {
                setVoiceAssignments(nextAssignments);
                scheduleSave({ voiceAssignments: nextAssignments });
              }}
            />
          )}

          {/* 14. Random NPC Voices (ElevenLabs only) */}
          {source === "elevenlabs" && (
            <NpcDefaultVoicesSection
              enabled={npcDefaultVoicesEnabled}
              maleVoices={npcDefaultMaleVoices}
              femaleVoices={npcDefaultFemaleVoices}
              voiceOptions={voiceOptions}
              voicesFromProvider={voicesFromProvider}
              onToggleEnabled={handleNpcDefaultToggle}
              onToggleVoice={handleToggleNpcVoice}
            />
          )}

          {/* 15. Speed */}
          <FieldRow htmlFor="tts-speed" label={`Speed — ${speed.toFixed(2)}×`}>
            <input
              id="tts-speed"
              type="range"
              min={0.25}
              max={4.0}
              step={0.05}
              value={speed}
              onChange={(event) => {
                const nextSpeed = Number(event.target.value);
                setSpeed(nextSpeed);
                scheduleSave({ speed: nextSpeed });
              }}
              className="w-full accent-[var(--primary)]"
            />
            <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
              <span>0.25×</span>
              <span>1.0×</span>
              <span>4.0×</span>
            </div>
          </FieldRow>

          {/* 16. Language (ElevenLabs only) */}
          {source === "elevenlabs" && (
            <FieldRow
              htmlFor="tts-elevenlabs-language"
              label={
                <LabelWithHelp label="Language" help="Optional ISO language code override for ElevenLabs synthesis." />
              }
            >
              <select
                id="tts-elevenlabs-language"
                value={elevenLabsLanguageCode}
                onChange={(event) => {
                  const nextCode = event.target.value;
                  setElevenLabsLanguageCode(nextCode);
                  scheduleSave({ elevenLabsLanguageCode: nextCode });
                }}
                className={TTS_INPUT_CLASS}
              >
                {ELEVENLABS_TTS_LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.code || "auto"} value={option.code}>
                    {option.code ? `${option.label} (${option.code})` : option.label}
                  </option>
                ))}
              </select>
              {elevenLabsLanguageCode && (
                <p className="text-xs text-[var(--muted-foreground)]">
                  ElevenLabs may reject requests if the chosen model does not support this language code.
                </p>
              )}
            </FieldRow>
          )}

          {/* 17. Stability (ElevenLabs only) */}
          {source === "elevenlabs" && (
            <FieldRow
              htmlFor="tts-elevenlabs-stability"
              label={`Stability — ${Math.round(elevenLabsStability * 100)}%`}
            >
              <input
                id="tts-elevenlabs-stability"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={elevenLabsStability}
                onChange={(event) => {
                  const nextStability = Number(event.target.value);
                  setElevenLabsStability(nextStability);
                  scheduleSave({ elevenLabsStability: nextStability });
                }}
                className="w-full accent-[var(--primary)]"
              />
              <div className="flex justify-between text-xs text-[var(--muted-foreground)]">
                <span>Creative</span>
                <span>Natural</span>
                <span>Robust</span>
              </div>
            </FieldRow>
          )}

          {/* 18. Auto-play */}
          <FieldRow label="Auto-play">
            <div className="space-y-2">
              <ToggleRow
                label="Roleplay messages"
                checked={autoplayRP}
                onChange={(checked) => {
                  setAutoplayRP(checked);
                  scheduleSave({ autoplayRP: checked });
                }}
              />
              <ToggleRow
                label="Conversation messages"
                checked={autoplayConvo}
                onChange={(checked) => {
                  setAutoplayConvo(checked);
                  scheduleSave({ autoplayConvo: checked });
                }}
              />
              <ToggleRow
                label="Game narration"
                checked={autoplayGame}
                onChange={(checked) => {
                  setAutoplayGame(checked);
                  scheduleSave({ autoplayGame: checked });
                }}
              />
              <ToggleRow
                label="Stream as the model generates"
                checked={autoplayStreaming}
                onChange={(checked) => {
                  setAutoplayStreaming(checked);
                  scheduleSave({ autoplayStreaming: checked });
                }}
              />
              <ToggleRow
                label="Only read dialogues"
                checked={dialogueOnly}
                onChange={(checked) => {
                  setDialogueOnly(checked);
                  scheduleSave({
                    dialogueOnly: checked,
                    dialogueScope: "all",
                    dialogueCharacterName: "",
                  });
                }}
              />
            </div>
          </FieldRow>

          {/* 19. Fanfic Sound Effects (ElevenLabs only) */}
          {source === "elevenlabs" && (
            <FieldRow label="Fanfic Sound Effects">
              <ToggleRow
                label="Play sound effects in Fanfic read-aloud"
                checked={fanficSoundEffects}
                onChange={(checked) => {
                  setFanficSoundEffects(checked);
                  scheduleSave({ fanficSoundEffects: checked });
                }}
              />
            </FieldRow>
          )}

          {/* 20. Actions footer & error banner */}
          <div className="flex items-center justify-between gap-3 border-t border-rose-500/15 pt-3">
            <button
              type="button"
              title={previewTitle}
              disabled={previewDisabled}
              onClick={() => void handlePreview()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {ttsState === "loading" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Loading…</span>
                </>
              ) : ttsState === "playing" ? (
                <>
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Preview</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-1.5 text-xs">
              {saveStatus === "saving" && (
                <span className="inline-flex items-center gap-1 text-[var(--muted-foreground)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving…</span>
                </span>
              )}
              {saveStatus === "saved" && (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  <span>Saved</span>
                </span>
              )}
              {saveStatus === "error" && <span className="text-[var(--destructive)]">Save failed</span>}
            </div>
          </div>

          {previewError && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--destructive)]/30 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]"
            >
              {previewError}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
