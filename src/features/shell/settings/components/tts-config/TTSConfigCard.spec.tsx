import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TTS_API_KEY_MASK, type TTSConfig, type TTSVoicesResponse } from "../../../../../engine/contracts/types/tts";
import { TTSConfigCard } from "./TTSConfigCard";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
  matchesElevenLabsGender,
  normalizeRequestTimeoutMs,
} from "./tts-config-helpers";

const mocks = vi.hoisted(() => ({
  config: null as TTSConfig | undefined | null,
  isLoading: false,
  mutateAsync: vi.fn(),
  voicesData: undefined as TTSVoicesResponse | undefined,
  isFetchingVoices: false,
  voicesError: false,
  refetchVoices: vi.fn(),
  characters: [] as Array<{ id: string; data?: { name?: string }; comment?: string | null }>,
  toastError: vi.fn(),
  ttsState: "idle" as "idle" | "loading" | "playing" | "paused" | "error",
  ttsLastError: null as string | null,
  ttsListeners: new Set<
    (state: "idle" | "loading" | "playing" | "paused" | "error", activeId: string | null) => void
  >(),
  speak: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("../../../../../shared/hooks/use-tts", () => ({
  useTTSConfig: () => ({ data: mocks.config, isLoading: mocks.isLoading }),
  useUpdateTTSConfig: () => ({ mutateAsync: mocks.mutateAsync }),
  useTTSVoices: () => ({
    data: mocks.voicesData,
    isFetching: mocks.isFetchingVoices,
    refetch: mocks.refetchVoices,
    isError: mocks.voicesError,
  }),
}));

vi.mock("../../../../catalog/characters/index", () => ({
  useCharacterSummaries: () => ({ data: mocks.characters }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: vi.fn(),
  },
}));

vi.mock("../../../../../shared/lib/tts-service", () => ({
  ttsService: {
    getState: () => mocks.ttsState,
    getLastError: () => mocks.ttsLastError,
    subscribe: (
      listener: (state: "idle" | "loading" | "playing" | "paused" | "error", activeId: string | null) => void,
    ) => {
      mocks.ttsListeners.add(listener);
      return () => mocks.ttsListeners.delete(listener);
    },
    speak: mocks.speak,
    stop: mocks.stop,
  },
}));

function makeConfig(overrides: Partial<TTSConfig> = {}): TTSConfig {
  return {
    enabled: true,
    source: "openai",
    baseUrl: "https://api.openai.com/v1",
    voicesPath: "",
    apiKey: TTS_API_KEY_MASK,
    model: "tts-1",
    voice: "alloy",
    audioFormat: "mp3",
    narratorVoiceEnabled: false,
    narratorVoice: "",
    voiceMode: "single",
    voiceAssignments: [],
    npcDefaultVoicesEnabled: false,
    npcDefaultMaleVoices: [],
    npcDefaultFemaleVoices: [],
    requestTimeoutMs: 60_000,
    speed: 1,
    elevenLabsStability: 0.5,
    elevenLabsLanguageCode: "",
    autoplayRP: false,
    autoplayConvo: false,
    autoplayGame: false,
    autoplayStreaming: false,
    dialogueOnly: false,
    dialogueScope: "all",
    dialogueCharacterName: "",
    fanficSoundEffects: false,
    speechInputProvider: false,
    voiceCallThinkingSounds: true,
    sttModel: "",
    ...overrides,
  };
}

function setControlValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("tts-config helpers", () => {
  it("normalizes and clamps request timeout values", () => {
    expect(normalizeRequestTimeoutMs(Number.NaN)).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(normalizeRequestTimeoutMs(Number.POSITIVE_INFINITY)).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(normalizeRequestTimeoutMs(250)).toBe(MIN_REQUEST_TIMEOUT_MS);
    expect(normalizeRequestTimeoutMs(9_999_999)).toBe(MAX_REQUEST_TIMEOUT_MS);
    expect(normalizeRequestTimeoutMs(12_345.6)).toBe(12_346);
  });

  it("matches ElevenLabs voice gender from metadata markers and falls back to default name sets", () => {
    expect(matchesElevenLabsGender({ id: "v1", name: "Custom A", labels: { gender: "female" } }, "female")).toBe(true);
    expect(matchesElevenLabsGender({ id: "v1", name: "Custom A", labels: { gender: "female" } }, "male")).toBe(false);
    expect(
      matchesElevenLabsGender({ id: "v2", name: "Custom B", description: "Deep masculine narrator" }, "male"),
    ).toBe(true);
    expect(matchesElevenLabsGender({ id: "v3", name: "Rachel" }, "female")).toBe(true);
    expect(matchesElevenLabsGender({ id: "v4", name: "Adam" }, "male")).toBe(true);
    expect(matchesElevenLabsGender({ id: "v5", name: "River" }, "male")).toBe(true);
    expect(matchesElevenLabsGender({ id: "v5", name: "River" }, "female")).toBe(true);
  });
});

describe("TTSConfigCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.config = makeConfig();
    mocks.isLoading = false;
    mocks.mutateAsync.mockResolvedValue(undefined);
    mocks.voicesData = {
      voices: ["alloy", "nova"],
      voiceOptions: [
        { id: "alloy", name: "Alloy" },
        { id: "nova", name: "Nova" },
      ],
      fromProvider: true,
      source: "openai",
    };
    mocks.isFetchingVoices = false;
    mocks.voicesError = false;
    mocks.characters = [
      { id: "char-1", data: { name: "Alice" } },
      { id: "char-2", data: { name: "Bob" }, comment: "Knight" },
    ];
    mocks.ttsState = "idle";
    mocks.ttsLastError = null;
    mocks.ttsListeners.clear();
    mocks.speak.mockResolvedValue(undefined);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderCard() {
    act(() => root.render(<TTSConfigCard />));
  }

  function renderExpanded() {
    renderCard();
    const expandButton = container.querySelector<HTMLButtonElement>('button[title="Expand"]');
    if (!expandButton) throw new Error("Missing expand button");
    act(() => expandButton.click());
  }

  function findToggle(label: string): HTMLInputElement {
    const row = Array.from(container.querySelectorAll("label")).find((item) => item.textContent === label);
    const input = row?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input) throw new Error(`Missing toggle: ${label}`);
    return input;
  }

  it("renders null while loading, starts collapsed, and expands on click", () => {
    mocks.isLoading = true;
    renderCard();
    expect(container.innerHTML).toBe("");

    mocks.isLoading = false;
    renderCard();
    expect(container.textContent).toContain("Text to Speech");
    expect(container.querySelector("#tts-source")).toBeNull();

    const expandButton = container.querySelector<HTMLButtonElement>('button[title="Expand"]');
    expect(expandButton).not.toBeNull();
    act(() => expandButton!.click());
    expect(container.querySelector("#tts-source")).not.toBeNull();
  });

  it("resets defaults and clears masked API key when switching source", () => {
    vi.useFakeTimers();
    try {
      mocks.config = makeConfig({
        source: "openai",
        apiKey: TTS_API_KEY_MASK,
        voiceMode: "per-character",
        voiceAssignments: [{ characterId: "char-1", characterName: "Alice", voice: "alloy", deliveryTag: "" }],
      });
      renderExpanded();

      const sourceSelect = container.querySelector<HTMLSelectElement>("#tts-source")!;
      act(() => setControlValue(sourceSelect, "elevenlabs"));
      act(() => vi.advanceTimersByTime(600));

      const saved = mocks.mutateAsync.mock.calls.at(-1)?.[0] as TTSConfig | undefined;
      expect(saved).toEqual(
        expect.objectContaining({
          source: "elevenlabs",
          baseUrl: "https://api.elevenlabs.io",
          model: "eleven_multilingual_v2",
          voice: "",
          apiKey: "",
          voiceMode: "single",
          voiceAssignments: [],
          audioFormat: "mp3",
          narratorVoiceEnabled: false,
          narratorVoice: "",
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("clamps request timeout on change and debounces auto-save by 600ms with error toast on failure", async () => {
    vi.useFakeTimers();
    try {
      mocks.mutateAsync.mockRejectedValueOnce(new Error("network down"));
      renderExpanded();

      const timeoutInput = container.querySelector<HTMLInputElement>("#tts-request-timeout")!;
      act(() => setControlValue(timeoutInput, "500"));

      act(() => vi.advanceTimersByTime(599));
      expect(mocks.mutateAsync).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(1);
        await Promise.resolve();
      });

      expect(mocks.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ requestTimeoutMs: MIN_REQUEST_TIMEOUT_MS }),
      );
      expect(mocks.toastError).toHaveBeenCalledWith("Couldn't save the voice settings. Try again.");
      expect(container.textContent).toContain("Save failed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles preview flow: saves first, speaks with playbackRate, stops while playing, blocks ElevenLabs without voice, and surfaces preview errors", async () => {
    mocks.config = makeConfig({
      source: "openai",
      baseUrl: "http://localhost:8880/v1",
      speed: 1.5,
      voice: "alloy",
    });
    renderExpanded();

    const previewBtn = container.querySelector<HTMLButtonElement>('button[title="Preview voice"]')!;
    await act(async () => {
      previewBtn.click();
      await Promise.resolve();
    });

    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);
    expect(mocks.speak).toHaveBeenCalledWith("Hello! This is a preview of the text to speech voice.", "tts-preview", {
      throwOnError: true,
      voice: "alloy",
      playbackRate: 1.5,
    });

    // Clicking while playing stops playback
    act(() => {
      mocks.ttsState = "playing";
      mocks.ttsListeners.forEach((listener) => listener("playing", "tts-preview"));
    });
    const stopBtn = container.querySelector<HTMLButtonElement>('button[title="Stop preview"]')!;
    act(() => stopBtn.click());
    expect(mocks.stop).toHaveBeenCalledTimes(1);

    // Preview error is shown in banner and toast
    act(() => {
      mocks.ttsState = "idle";
      mocks.ttsListeners.forEach((listener) => listener("idle", null));
    });
    mocks.speak.mockRejectedValueOnce(new Error("boom"));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[title="Preview voice"]')!.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("TTS preview failed. Try again.");
    expect(mocks.toastError).toHaveBeenCalledWith("TTS preview failed. Try again.");

    // ElevenLabs without voice disables preview
    mocks.config = makeConfig({ source: "elevenlabs", voice: "" });
    renderCard();
    const disabledPreview = container.querySelector<HTMLButtonElement>(
      'button[title="Select an ElevenLabs voice first"]',
    );
    expect(disabledPreview?.disabled).toBe(true);
  });

  it("manages per-character voice assignments: add, disable already-assigned character, and remove", () => {
    mocks.config = makeConfig({ voiceMode: "per-character", voiceAssignments: [] });
    renderExpanded();

    expect(container.textContent).toContain("Add a character voice to route TTS by speaker.");

    const addButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Add character voice"),
    )!;
    act(() => addButton.click());
    act(() => addButton.click());

    expect(addButton.disabled).toBe(true);

    const charSelects = container.querySelectorAll<HTMLSelectElement>('select[aria-label^="Character "]');
    expect(charSelects).toHaveLength(2);
    const secondRowAliceOption = Array.from(charSelects[1]!.options).find((opt) => opt.value === "char-1");
    expect(secondRowAliceOption?.disabled).toBe(true);

    const removeButtons = container.querySelectorAll<HTMLButtonElement>('button[title="Remove character voice"]');
    expect(removeButtons).toHaveLength(2);
    act(() => removeButtons[0]!.click());
    expect(container.querySelectorAll('select[aria-label^="Character "]')).toHaveLength(1);
    expect(addButton.disabled).toBe(false);
  });

  it("populates ElevenLabs NPC default voice pools from gender metadata/name fallback and resets unpartitioned pools on enable", () => {
    vi.useFakeTimers();
    try {
      mocks.voicesData = {
        voices: ["v-rachel", "v-adam", "v-custom-f"],
        voiceOptions: [
          { id: "v-rachel", name: "Rachel" },
          { id: "v-adam", name: "Adam" },
          { id: "v-custom-f", name: "Mystery", labels: { gender: "female" } },
        ],
        fromProvider: true,
        source: "elevenlabs",
      };
      mocks.config = makeConfig({
        source: "elevenlabs",
        baseUrl: "https://api.elevenlabs.io",
        voice: "v-rachel",
        npcDefaultVoicesEnabled: false,
        // Unpartitioned: identical non-empty sets
        npcDefaultMaleVoices: ["v-rachel", "v-adam"],
        npcDefaultFemaleVoices: ["v-adam", "v-rachel"],
      });
      renderExpanded();

      act(() => findToggle("Use default voices for random NPCs").click());
      act(() => vi.advanceTimersByTime(600));

      const saved = mocks.mutateAsync.mock.calls.at(-1)?.[0] as TTSConfig | undefined;
      expect(saved?.npcDefaultVoicesEnabled).toBe(true);
      expect(saved?.npcDefaultMaleVoices).toEqual(["v-adam"]);
      expect(saved?.npcDefaultFemaleVoices).toEqual(["v-rachel", "v-custom-f"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("disables Voice Input toggle and shows explanatory note for PocketTTS", () => {
    mocks.config = makeConfig({
      source: "pockettts",
      baseUrl: "http://localhost:8000",
      model: "pocket-tts",
      voice: "alba",
      speechInputProvider: true,
    });
    renderExpanded();

    const voiceInputToggle = findToggle("Transcribe my voice with this provider");
    expect(voiceInputToggle.disabled).toBe(true);
    expect(voiceInputToggle.checked).toBe(false);
    expect(container.textContent).toContain("PocketTTS can only speak");
  });

  it("clears raw API keys on provider switch, clears masked keys on Base URL origin change, hides stale provider voices, and allows stopping a loading preview", () => {
    vi.useFakeTimers();
    try {
      mocks.config = makeConfig({
        source: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: TTS_API_KEY_MASK,
      });
      renderExpanded();

      // Changing Base URL to a different origin clears masked API key immediately.
      const baseUrlInput = container.querySelector<HTMLInputElement>("#tts-base-url")!;
      act(() => setControlValue(baseUrlInput, "https://other.example/v1"));
      const apiKeyInput = container.querySelector<HTMLInputElement>("#tts-api-key")!;
      expect(apiKeyInput.value).toBe("");

      // Typing a fresh API key then switching providers clears it and hides stale OpenAI voices.
      act(() => setControlValue(apiKeyInput, "sk-raw-openai-key"));
      const sourceSelect = container.querySelector<HTMLSelectElement>("#tts-source")!;
      act(() => setControlValue(sourceSelect, "elevenlabs"));
      expect(apiKeyInput.value).toBe("");
      const voiceSelect = container.querySelector<HTMLSelectElement>("#tts-voice")!;
      expect(Array.from(voiceSelect.options).map((option) => option.value)).not.toContain("alloy");

      act(() => vi.advanceTimersByTime(600));
      const saved = mocks.mutateAsync.mock.calls.at(-1)?.[0] as TTSConfig | undefined;
      expect(saved?.apiKey).toBe("");

      // Preview stays enabled while loading so users can stop it.
      act(() => {
        mocks.ttsState = "loading";
        mocks.ttsListeners.forEach((listener) => listener("loading", "tts-preview"));
      });
      const stopLoadingBtn = container.querySelector<HTMLButtonElement>('button[title="Stop preview"]')!;
      expect(stopLoadingBtn.disabled).toBe(false);
      act(() => stopLoadingBtn.click());
      expect(mocks.stop).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
