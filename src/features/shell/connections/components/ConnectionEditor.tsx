// ──────────────────────────────────────────────
// Full-Page Connection Editor
// Click a connection → opens this editor (like presets/characters)
// ──────────────────────────────────────────────
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ChangeEvent } from "react";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useSetupJourneyStore } from "../../../../shared/stores/setup-journey.store";
import { restoreSetupJourneyFocus } from "../../onboarding/shell";
import { toast } from "sonner";
import {
  useConnection,
  useConnections,
  useUpdateConnection,
  useDeleteConnection,
  useTestConnection,
  useTestMessage,
  useTestImageGeneration,
  useDiagnoseClaudeSubscription,
  useFetchModels,
  useSaveConnectionDefaults,
  type ClaudeSubscriptionDiagnosis,
} from "../../../catalog/connections";
import { usePresets } from "../../../catalog/presets";
import {
  ArrowLeft,
  Save,
  Trash2,
  Link,
  Wifi,
  MessageSquare,
  FileText,
  Search,
  Tag,
  Check,
  X,
  Loader2,
  AlertCircle,
  Zap,
  Globe,
  Key,
  Server,
  Bot,
  ChevronDown,
  ExternalLink,
  ImageIcon,
  RotateCcw,
  SlidersHorizontal,
  Download,
} from "lucide-react";
import { cn } from "../../../../shared/lib/utils";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import {
  connectionDeleteBlockFromError,
  formatConnectionDeleteBlockMessage,
  formatConnectionForceDeleteFailureMessage,
} from "./connection-delete-block";
import { DraftNumberInput } from "../../../../shared/components/ui/DraftNumberInput";
import { HelpTooltip } from "../../../../shared/components/ui/HelpTooltip";
import {
  GenerationParametersFields,
  ROLEPLAY_PARAMETER_DEFAULTS,
  getEditableGenerationParameters,
  parseEditableGenerationParameters,
  serviceTierOptionsForProvider,
  type EditableGenerationParameters,
} from "../../../../shared/components/ui/generation-parameters";
import { reasoningEffortSentAs } from "../../../../engine/generation/provider-visible-parameters";
import { connectionUsesOwnSamplingSettings } from "../../../../engine/generation/recommended-generation-profile";
import {
  IMAGE_DEFAULTS_STORAGE_KEY,
  COMFYUI_SAMPLER_OPTIONS,
  COMFYUI_SCHEDULER_OPTIONS,
  NOVELAI_NOISE_SCHEDULE_OPTIONS,
  NOVELAI_SAMPLER_OPTIONS,
  SD_WEBUI_SAMPLER_OPTIONS,
  SD_WEBUI_SCHEDULER_OPTIONS,
  createDefaultImageGenerationProfile,
  imageSourceToDefaultsService,
  normalizeImageGenerationProfile,
  sanitizeImageGenerationProfile,
} from "../../../../engine/contracts/constants/image-generation-defaults";
import {
  MODEL_LISTS,
  IMAGE_GENERATION_SOURCES,
  inferImageSource,
  normalizeOpenAIChatGPTModel,
} from "../../../../engine/contracts/constants/model-lists";
import { PROVIDERS, isTauriRuntimeProvider } from "../../../../engine/contracts/constants/providers";
import { connectionApiKeyHint } from "../lib/connection-api-key-hint";
import { OpenRouterLoginCard } from "./OpenRouterLoginCard";
import type { APIProvider } from "../../../../engine/contracts/types/connection";
import type {
  ImageDefaultsService,
  ImageGenerationDefaultsProfile,
} from "../../../../engine/contracts/types/image-generation-defaults";
import { mergeConnectionModels, selectConnectionModel } from "../lib/connection-model-selection";
import { GoogleAiPlanAuthCard } from "./GoogleAiPlanAuthCard";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { hasEmbeddedTauriRuntime } from "../../../../shared/api/remote-runtime";

/** Links where users can obtain API keys for each provider */
const API_KEY_LINKS: Partial<Record<APIProvider, { label: string; url: string }>> = {
  openai: { label: "Get your OpenAI API key", url: "https://platform.openai.com/api-keys" },
  anthropic: { label: "Get your Anthropic API key", url: "https://console.anthropic.com/settings/keys" },
  google: { label: "Get your Google AI API key", url: "https://aistudio.google.com/apikey" },
  mistral: { label: "Get your Mistral API key", url: "https://console.mistral.ai/api-keys" },
  cohere: { label: "Get your Cohere API key", url: "https://dashboard.cohere.com/api-keys" },
  openrouter: { label: "Get your OpenRouter API key", url: "https://openrouter.ai/keys" },
  nanogpt: { label: "Get your NanoGPT API key", url: "https://nano-gpt.com/api" },
  xai: { label: "Get your xAI API key", url: "https://console.x.ai" },
};

const DEFAULT_CACHING_AT_DEPTH = 5;
const MAX_CACHING_AT_DEPTH = 100;
const DEFAULT_MAX_PARALLEL_JOBS = 1;
const MAX_PARALLEL_JOBS = 16;
const SELECTED_PROVIDER_OPTION_CLASS =
  "bg-[color-mix(in_srgb,var(--primary)_24%,var(--card))] text-[var(--primary)] ring-1 ring-[color-mix(in_srgb,var(--primary)_62%,transparent)]";
const LEGACY_LOCAL_SIDECAR_CONNECTION_ID = "__local_sidecar__";

const OPENAI_CHATGPT_SETUP_STEPS = [
  { label: "Install Codex CLI on the same host as De-Koi", command: "npm i -g @openai/codex" },
  { label: "Sign in to ChatGPT once", command: "codex login" },
  { label: "Codex creates a local auth.json credential file that De-Koi reads automatically." },
  { label: "API Key and Base URL are not required - leave them blank." },
] as const;

const CLAUDE_SUBSCRIPTION_SETUP_STEPS = [
  { label: "Install Claude Code", command: "npm i -g @anthropic-ai/claude-code" },
  { label: "Sign in once", command: "claude login" },
  { label: "API Key and Base URL are not required - leave them blank." },
] as const;

const CODEX_IMAGEGEN_SETUP_STEPS = [
  { label: "Codex CLI must be installed on the De-Koi server host or container." },
  { label: "Sign in once on that host", command: "codex login" },
  { label: "Pi/Docker installs must mount CODEX_HOME into the server container." },
  { label: "API Key and Base URL are not required - leave them blank." },
] as const;

type RemoteModel = {
  id: string;
  name: string;
  context?: number;
  maxOutput?: number;
  fallback?: boolean;
  fromProvider?: boolean;
  providerError?: string;
};

type ModelLookupResponse = {
  models: RemoteModel[];
  fromProvider?: boolean;
  fallback?: boolean;
  providerError?: string;
};

function normalizeCachingAtDepth(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return DEFAULT_CACHING_AT_DEPTH;
  return Math.min(MAX_CACHING_AT_DEPTH, Math.floor(value));
}

function normalizeMaxParallelJobs(value: unknown): number {
  const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric < 1) return DEFAULT_MAX_PARALLEL_JOBS;
  return Math.min(MAX_PARALLEL_JOBS, Math.floor(numeric));
}

// ═══════════════════════════════════════════════
//  Main Editor
// ═══════════════════════════════════════════════

export function ConnectionEditor() {
  const connectionDetailId = useUIStore((s) => s.connectionDetailId);
  const closeConnectionDetail = useUIStore((s) => s.closeConnectionDetail);

  const { data: conn, isLoading } = useConnection(connectionDetailId);
  const updateConnection = useUpdateConnection();
  const deleteConnection = useDeleteConnection();
  const testConnection = useTestConnection();
  const testMessage = useTestMessage();
  const testImageGeneration = useTestImageGeneration();
  const diagnoseClaudeSubscription = useDiagnoseClaudeSubscription();
  const fetchModels = useFetchModels();
  const saveConnectionDefaults = useSaveConnectionDefaults();
  const { data: allConnections } = useConnections();
  const { data: allPresets } = usePresets();

  const [dirty, setDirty] = useState(false);
  const setEditorDirty = useUIStore((s) => s.setEditorDirty);
  useEffect(() => {
    setEditorDirty(dirty);
  }, [dirty, setEditorDirty]);
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  // After a save, offer the connection test right under the header: it used to sit at the very bottom, so people saved,
  // saw a tiny "Saved", and had no proof the server answered (#1778).
  const [offerTestAfterSave, setOfferTestAfterSave] = useState(false);
  // The provider was already picked in Create Connection, so the editor shows it as one line until "Change" (#1781).
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  useEffect(() => {
    setOfferTestAfterSave(false);
    setShowProviderPicker(false);
  }, [connectionDetailId]);

  // Local editable state
  const [localName, setLocalName] = useState("");
  const [localProvider, setLocalProvider] = useState<APIProvider>("openai");
  const [localBaseUrl, setLocalBaseUrl] = useState("");
  const [localApiKey, setLocalApiKey] = useState("");
  const [localModel, setLocalModel] = useState("");
  const [localMaxContext, setLocalMaxContext] = useState(128000);
  const [localMaxParallelJobs, setLocalMaxParallelJobs] = useState(DEFAULT_MAX_PARALLEL_JOBS);
  const [localEnableCaching, setLocalEnableCaching] = useState(false);
  const [localCachingAtDepth, setLocalCachingAtDepth] = useState(DEFAULT_CACHING_AT_DEPTH);
  const [localClaudeFastMode, setLocalClaudeFastMode] = useState(false);
  const [localIsDefault, setLocalIsDefault] = useState(false);
  const [localDefaultForAgents, setLocalDefaultForAgents] = useState(false);
  const [localEmbeddingModel, setLocalEmbeddingModel] = useState("");
  const [localEmbeddingBaseUrl, setLocalEmbeddingBaseUrl] = useState("");
  const [localEmbeddingConnectionId, setLocalEmbeddingConnectionId] = useState("");
  const [localPromptPresetId, setLocalPromptPresetId] = useState("");
  const [localOpenrouterProvider, setLocalOpenrouterProvider] = useState("");
  const [localImageGenerationSource, setLocalImageGenerationSource] = useState("");
  const [localComfyuiWorkflow, setLocalComfyuiWorkflow] = useState("");
  const [localImageEndpointId, setLocalImageEndpointId] = useState("");
  const [localImageService, setLocalImageService] = useState<string | null>(null);
  const [localMaxTokensOverride, setLocalMaxTokensOverride] = useState<number | null>(null);
  const [localDefaultParametersEnabled, setLocalDefaultParametersEnabled] = useState(false);
  const [localUseOwnSamplingSettings, setLocalUseOwnSamplingSettings] = useState(false);
  const [localDefaultParameters, setLocalDefaultParameters] =
    useState<EditableGenerationParameters>(ROLEPLAY_PARAMETER_DEFAULTS);
  const [localImageDefaults, setLocalImageDefaults] = useState<ImageGenerationDefaultsProfile | null>(null);
  const [imageDefaultsExpanded, setImageDefaultsExpanded] = useState(false);

  // Test results
  const [testResult, setTestResult] = useState<{
    success: boolean;
    warning?: boolean;
    message: string;
    latencyMs: number;
  } | null>(null);
  const [msgResult, setMsgResult] = useState<{
    success: boolean;
    response: string;
    latencyMs: number;
    error?: string;
  } | null>(null);
  const [imgTestResult, setImgTestResult] = useState<{
    success: boolean;
    base64: string | null;
    mimeType: string | null;
    latencyMs: number;
    prompt: string;
    error?: string;
  } | null>(null);
  const [claudeDiagResult, setClaudeDiagResult] = useState<ClaudeSubscriptionDiagnosis | null>(null);

  // Model search
  const [modelSearch, setModelSearch] = useState("");
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const modelTriggerRef = useRef<HTMLDivElement>(null);
  const modelSearchInputRef = useRef<HTMLInputElement>(null);
  const comfyWorkflowTextareaRef = useRef<HTMLTextAreaElement>(null);
  const comfyWorkflowFileInputRef = useRef<HTMLInputElement>(null);
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number; maxH: number } | null>(
    null,
  );

  useLayoutEffect(() => {
    if (!showModelDropdown || !modelTriggerRef.current) {
      setDropdownRect(null);
      return;
    }

    const update = () => {
      if (!modelTriggerRef.current) return;
      const rect = modelTriggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      // Flip above trigger if there's more space above
      const openAbove = spaceBelow < 120 && spaceAbove > spaceBelow;
      const maxH = Math.min(320, openAbove ? spaceAbove : spaceBelow);
      setDropdownRect({
        top: openAbove ? rect.top - maxH - 4 : rect.bottom + 4,
        left: rect.left,
        width: rect.width,
        maxH,
      });
    };

    // On a phone the field often sits near the bottom, so the list flipped up over Base URL (#1782). Scroll the field
    // up first when there isn't room for a usable list below it.
    const triggerRect = modelTriggerRef.current.getBoundingClientRect();
    if (window.innerHeight - triggerRect.bottom < 240) {
      modelTriggerRef.current.scrollIntoView?.({ block: "start" });
    }
    update();

    // Recalculate on scroll/resize so the dropdown tracks the trigger
    const scrollParent =
      modelTriggerRef.current.closest(".overflow-y-auto, .overflow-auto, .overflow-y-scroll, .overflow-scroll") ??
      window;
    scrollParent.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      scrollParent.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [showModelDropdown]);

  // Remote models fetched from provider API
  const [remoteModels, setRemoteModels] = useState<RemoteModel[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Populate from the stored connection record.
  useEffect(() => {
    if (!conn) return;
    const c = conn as Record<string, unknown>;
    setLocalName((c.name as string) ?? "");
    setLocalProvider((c.provider as APIProvider) ?? "openai");
    setLocalBaseUrl((c.baseUrl as string) ?? "");
    setLocalApiKey(""); // never pre-fill (it's masked)
    const provider = (c.provider as APIProvider) ?? "openai";
    const model = (c.model as string) ?? "";
    setLocalModel(provider === "openai_chatgpt" ? normalizeOpenAIChatGPTModel(model) : model);
    setLocalMaxContext(Number(c.maxContext) || 128000);
    setLocalMaxParallelJobs(normalizeMaxParallelJobs(c.maxParallelJobs));
    setLocalEnableCaching(c.enableCaching === "true" || c.enableCaching === true);
    setLocalCachingAtDepth(normalizeCachingAtDepth(c.cachingAtDepth));
    setLocalClaudeFastMode(c.claudeFastMode === "true" || c.claudeFastMode === true);
    setLocalIsDefault(c.isDefault === "true" || c.isDefault === true || c.default === "true" || c.default === true);
    setLocalDefaultForAgents(c.defaultForAgents === "true" || c.defaultForAgents === true);
    setLocalEmbeddingModel((c.embeddingModel as string) ?? "");
    setLocalEmbeddingBaseUrl((c.embeddingBaseUrl as string) ?? "");
    setLocalEmbeddingConnectionId((c.embeddingConnectionId as string) ?? "");
    setLocalPromptPresetId((c.promptPresetId as string) ?? "");
    setLocalOpenrouterProvider((c.openrouterProvider as string) ?? "");
    const imageGenerationSource =
      (c.provider as APIProvider) === "image_generation"
        ? ((c.imageGenerationSource as string) ??
          (c.imageService as string) ??
          inferImageSource((c.model as string) ?? "", (c.baseUrl as string) ?? ""))
        : "";
    const imageService = ((c.imageService as string | null) ?? (c.imageGenerationSource as string | null)) || null;
    const defaultsService = imageSourceToDefaultsService(imageService || imageGenerationSource);
    const storedImageDefaults = defaultsService
      ? getStoredImageGenerationDefaults(c.defaultParameters, defaultsService)
      : null;
    setLocalImageGenerationSource(imageGenerationSource);
    setLocalComfyuiWorkflow((c.comfyuiWorkflow as string) ?? "");
    setLocalImageEndpointId((c.imageEndpointId as string) ?? "");
    setLocalImageService(imageService);
    setLocalMaxTokensOverride(typeof c.maxTokensOverride === "number" ? (c.maxTokensOverride as number) : null);
    setLocalDefaultParametersEnabled(!!parseEditableGenerationParameters(c.defaultParameters));
    setLocalUseOwnSamplingSettings(connectionUsesOwnSamplingSettings(c));
    setLocalDefaultParameters(getEditableGenerationParameters(ROLEPLAY_PARAMETER_DEFAULTS, c.defaultParameters));
    setLocalImageDefaults(
      defaultsService ? (storedImageDefaults ?? createDefaultImageGenerationProfile(defaultsService)) : null,
    );
    setImageDefaultsExpanded(!!storedImageDefaults);
    setDirty(false);
    setSaveError(null);
    setTestResult(null);
    setMsgResult(null);
    setImgTestResult(null);
    setClaudeDiagResult(null);
  }, [conn]);

  const comfyWorkflowValidation = useMemo(() => {
    const wf = localComfyuiWorkflow;
    if (!wf.trim()) return null;
    try {
      JSON.parse(wf);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Extract character offset. "at position 123", "at line 5 column 12"
      let charPos: number | null = null;
      const byPos = msg.match(/at position (\d+)/);
      if (byPos) {
        charPos = parseInt(byPos[1]!, 10);
      } else {
        const byLineCol = msg.match(/at line (\d+) column[^\d]*(\d+)/i);
        if (byLineCol) {
          const targetLine = parseInt(byLineCol[1]!, 10) - 1;
          const targetCol = parseInt(byLineCol[2]!, 10) - 1;
          const lines = wf.split("\n");
          let offset = 0;
          for (let i = 0; i < Math.min(targetLine, lines.length); i++) offset += lines[i]!.length + 1;
          charPos = offset + targetCol;
        }
      }
      const lineNum = charPos !== null ? wf.slice(0, charPos).split("\n").length : null;
      const labelMsg = lineNum !== null ? `Invalid JSON on line ${lineNum}` : "Invalid JSON";
      const label = labelMsg + ": " + msg.split("\n")[0];
      return { parseError: true as const, label, charPos };
    }
    const KNOWN_SUBS = [
      { token: "%prompt%", label: "%prompt%", critical: true },
      { token: "%negative_prompt%", label: "%negative_prompt%", critical: false },
      { token: "%width%", label: "%width%", critical: false },
      { token: "%height%", label: "%height%", critical: false },
      { token: "%seed%", label: "%seed%", critical: false },
      { token: "%model%", label: "%model%", critical: false },
      { token: "%reference_image%", label: "%reference_image%", critical: false },
      { token: "%reference_image_name%", label: "%reference_image_name%", critical: false },
      { token: "%reference_image_name_01%", label: "%reference_image_name_01%", critical: false },
    ];
    const missing = KNOWN_SUBS.filter(({ token }) => !wf.includes(token));
    return { parseError: false as const, missing };
  }, [localComfyuiWorkflow]);

  const effectiveImageGenerationSource = useMemo(() => {
    if (localProvider !== "image_generation") return "";
    return localImageGenerationSource || localImageService || inferImageSource(localModel, localBaseUrl);
  }, [localProvider, localImageGenerationSource, localImageService, localModel, localBaseUrl]);

  const selectedImageService =
    localProvider === "image_generation"
      ? localImageGenerationSource || localImageService || effectiveImageGenerationSource
      : "";
  const selectedImageDefaultsService = imageSourceToDefaultsService(selectedImageService);

  useEffect(() => {
    if (localProvider !== "image_generation" || !selectedImageDefaultsService) {
      setLocalImageDefaults(null);
      return;
    }
    setLocalImageDefaults((current) =>
      current?.service === selectedImageDefaultsService
        ? sanitizeImageGenerationProfile(current, selectedImageDefaultsService)
        : createDefaultImageGenerationProfile(selectedImageDefaultsService),
    );
  }, [localProvider, selectedImageDefaultsService]);

  // Model list for current provider
  const providerModels = useMemo(() => {
    return MODEL_LISTS[localProvider] ?? [];
  }, [localProvider]);

  // Merge known models with remote models (remote first, deduped)
  const allModels = useMemo(() => {
    return mergeConnectionModels(remoteModels, providerModels);
  }, [providerModels, remoteModels]);

  const filteredModels = useMemo(() => {
    if (!modelSearch.trim()) return allModels;
    const q = modelSearch.toLowerCase();
    return allModels.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  }, [allModels, modelSearch]);

  const selectedModelInfo = useMemo(() => {
    return allModels.find((m) => m.id === localModel) ?? null;
  }, [allModels, localModel]);

  // Clear remote models when provider changes
  useEffect(() => {
    setRemoteModels([]);
    setFetchError(null);
  }, [localProvider]);

  const isClaudeSubscriptionProvider = localProvider === "claude_subscription";
  const isGoogleAiPlanProvider = localProvider === "google_ai_plan";
  const usesLocalChatGptAuth = localProvider === "openai_chatgpt";
  const usesCodexSubscriptionImagegen =
    localProvider === "image_generation" && selectedImageService === "codex_subscription";
  const usesLocalAuthProvider =
    usesLocalChatGptAuth || isClaudeSubscriptionProvider || isGoogleAiPlanProvider || usesCodexSubscriptionImagegen;
  const hasSavedApiKey = (conn as { hasApiKey?: unknown } | undefined)?.hasApiKey === true;
  const apiKeyHint = connectionApiKeyHint({
    localAuth: isClaudeSubscriptionProvider
      ? "claude"
      : usesLocalChatGptAuth
        ? "chatgpt"
        : usesCodexSubscriptionImagegen
          ? "codex-image"
          : null,
    hasSavedKey: hasSavedApiKey,
  });
  const showsConnectionTest = !usesCodexSubscriptionImagegen;
  const embeddingConnectionOptions = useMemo(
    () =>
      ((allConnections ?? []) as Record<string, unknown>[]).filter(
        (c) =>
          c.id !== connectionDetailId &&
          c.id !== LEGACY_LOCAL_SIDECAR_CONNECTION_ID &&
          c.provider !== "image_generation" &&
          c.provider !== "openai_chatgpt" &&
          c.provider !== "claude_subscription" &&
          c.provider !== "google_ai_plan",
      ),
    [allConnections, connectionDetailId],
  );
  const selectedEmbeddingConnectionId =
    localEmbeddingConnectionId &&
    localEmbeddingConnectionId !== LEGACY_LOCAL_SIDECAR_CONNECTION_ID &&
    (allConnections === undefined || embeddingConnectionOptions.some((c) => c.id === localEmbeddingConnectionId))
      ? localEmbeddingConnectionId
      : "";

  useEffect(() => {
    if (
      localEmbeddingConnectionId &&
      allConnections !== undefined &&
      !embeddingConnectionOptions.some((c) => c.id === localEmbeddingConnectionId)
    ) {
      setLocalEmbeddingConnectionId("");
      setDirty(true);
    }
  }, [allConnections, embeddingConnectionOptions, localEmbeddingConnectionId]);

  const handleClose = useCallback(() => {
    if (dirty) {
      setShowUnsavedWarning(true);
      return;
    }
    closeConnectionDetail();
  }, [dirty, closeConnectionDetail]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!connectionDetailId) return false;
    setSaveError(null);
    const payload: Record<string, unknown> = {
      id: connectionDetailId,
      name: localName,
      provider: localProvider,
      baseUrl: usesLocalAuthProvider ? "" : localBaseUrl,
      model: localModel,
      maxContext: localMaxContext,
      maxParallelJobs: localMaxParallelJobs,
      enableCaching: localEnableCaching,
      cachingAtDepth: localCachingAtDepth,
      claudeFastMode: localProvider === "claude_subscription" ? localClaudeFastMode : false,
      ...(localProvider !== "image_generation" ? { isDefault: localIsDefault } : {}),
      defaultForAgents: localDefaultForAgents,
      embeddingModel: usesLocalAuthProvider ? "" : localEmbeddingModel,
      embeddingBaseUrl: usesLocalAuthProvider ? "" : localEmbeddingBaseUrl,
      embeddingConnectionId: selectedEmbeddingConnectionId || null,
      promptPresetId: localProvider !== "image_generation" ? localPromptPresetId || null : null,
      openrouterProvider: localOpenrouterProvider || null,
      imageGenerationSource:
        localProvider === "image_generation" ? localImageGenerationSource || localImageService || null : null,
      comfyuiWorkflow: localComfyuiWorkflow || null,
      imageEndpointId: localProvider === "image_generation" ? localImageEndpointId || null : null,
      imageService:
        localProvider === "image_generation" ? localImageGenerationSource || localImageService || null : null,
      maxTokensOverride: localMaxTokensOverride ?? null,
      useOwnSamplingSettings: localProvider !== "image_generation" ? localUseOwnSamplingSettings : false,
    };
    if (usesLocalAuthProvider) {
      payload.apiKey = "";
    } else if (localApiKey.trim()) {
      payload.apiKey = localApiKey;
    }
    try {
      await updateConnection.mutateAsync(payload as { id: string } & Record<string, unknown>);
      if (localProvider !== "image_generation") {
        await saveConnectionDefaults.mutateAsync({
          id: connectionDetailId,
          params: localDefaultParametersEnabled ? (localDefaultParameters as unknown as Record<string, unknown>) : null,
        });
      } else {
        const nextImageDefaults =
          selectedImageDefaultsService && localImageDefaults
            ? sanitizeImageGenerationProfile(localImageDefaults, selectedImageDefaultsService)
            : null;
        await saveConnectionDefaults.mutateAsync({
          id: connectionDetailId,
          params: buildImageDefaultParameters(
            (conn as Record<string, unknown> | null)?.defaultParameters,
            nextImageDefaults,
          ),
        });
      }
      setDirty(false);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1500);
      setOfferTestAfterSave(true);
      setTestResult(null);
      const setup = useSetupJourneyStore.getState();
      if (setup.intent && !setup.intent.completed && !showsConnectionTest) {
        setup.markConnectionSavedWithoutTest(connectionDetailId);
        closeConnectionDetail();
        useUIStore.getState().closeRightPanel();
        restoreSetupJourneyFocus("connection");
      }
      return true;
    } catch (err) {
      setSaveError(toUserMessage(err, { fallback: "Couldn't save connection. Try again." }));
      return false;
    }
  }, [
    connectionDetailId,
    localName,
    localProvider,
    usesLocalAuthProvider,
    localBaseUrl,
    localApiKey,
    localModel,
    localMaxContext,
    localMaxParallelJobs,
    localEnableCaching,
    localCachingAtDepth,
    localClaudeFastMode,
    localIsDefault,
    localDefaultForAgents,
    localEmbeddingModel,
    localEmbeddingBaseUrl,
    selectedEmbeddingConnectionId,
    localPromptPresetId,
    localOpenrouterProvider,
    localImageGenerationSource,
    localComfyuiWorkflow,
    localImageEndpointId,
    localImageService,
    localMaxTokensOverride,
    localUseOwnSamplingSettings,
    localDefaultParametersEnabled,
    localDefaultParameters,
    selectedImageDefaultsService,
    localImageDefaults,
    updateConnection,
    saveConnectionDefaults,
    conn,
    showsConnectionTest,
    closeConnectionDetail,
  ]);

  const handleDelete = useCallback(async () => {
    if (!connectionDetailId) return;
    setSaveError(null);
    if (
      !(await showConfirmDialog({
        title: "Delete Connection",
        message: "Delete this connection?",
        confirmLabel: "Delete",
        tone: "destructive",
      }))
    ) {
      return;
    }

    try {
      await deleteConnection.mutateAsync(connectionDetailId);
      toast.success("Connection deleted.");
      closeConnectionDetail();
      return;
    } catch (err) {
      const block = connectionDeleteBlockFromError(err);
      if (!block) {
        const message = toUserMessage(err, { fallback: "Delete failed. Try again." });
        setSaveError(message);
        toast.error(message);
        return;
      }

      const force = await showConfirmDialog({
        title: "Connection Still Attached",
        message: formatConnectionDeleteBlockMessage(block.chats, 6, block.agents),
        confirmLabel: "Delete anyway",
        cancelLabel: "Keep connection",
        tone: "destructive",
      });
      if (!force) {
        toast("Connection was not deleted.");
        return;
      }
    }

    try {
      await deleteConnection.mutateAsync({ id: connectionDetailId, force: true });
      toast.success("Connection deleted. Attached chats were disconnected.");
      closeConnectionDetail();
    } catch (err) {
      const message = formatConnectionForceDeleteFailureMessage(err);
      setSaveError(message);
      toast.error(message);
    }
  }, [connectionDetailId, deleteConnection, closeConnectionDetail]);

  const handleTestConnection = useCallback(async () => {
    if (!connectionDetailId) return;
    // Save first if dirty, and wait for it to complete
    if (dirty && !(await handleSave())) {
      return;
    }
    setTestResult(null);
    testConnection.mutate(connectionDetailId, {
      onSuccess: (data) => {
        setTestResult(data);
        if (data.success) {
          const setup = useSetupJourneyStore.getState();
          if (setup.intent && !setup.intent.completed) {
            setup.markConnectionTested(connectionDetailId);
            closeConnectionDetail();
            useUIStore.getState().closeRightPanel();
            restoreSetupJourneyFocus("connection");
          }
        }
      },
      onError: (err) =>
        setTestResult({
          success: false,
          message: toUserMessage(err, { fallback: "Failed. Try again." }),
          latencyMs: 0,
        }),
    });
  }, [connectionDetailId, dirty, handleSave, testConnection, closeConnectionDetail]);

  const handleTestMessage = useCallback(async () => {
    if (!connectionDetailId) return;
    if (dirty && !(await handleSave())) {
      return;
    }
    setMsgResult(null);
    testMessage.mutate(connectionDetailId, {
      onSuccess: (data) =>
        setMsgResult(data as { success: boolean; response: string; latencyMs: number; error?: string }),
      onError: (err) =>
        setMsgResult({
          success: false,
          response: "",
          latencyMs: 0,
          error: toUserMessage(err, { fallback: "Failed. Try again." }),
        }),
    });
  }, [connectionDetailId, dirty, handleSave, testMessage]);

  const handleDiagnoseClaudeSubscription = useCallback(async () => {
    if (!connectionDetailId) return;
    if (dirty && !(await handleSave())) {
      return;
    }
    setClaudeDiagResult(null);
    diagnoseClaudeSubscription.mutate(connectionDetailId, {
      onSuccess: (data) => setClaudeDiagResult(data),
      onError: (err) =>
        setClaudeDiagResult({
          success: false,
          requestedModel: localModel,
          modelsBilled: [],
          modelUsageDetail: [],
          fastModeState: null,
          downgraded: false,
          response: toUserMessage(err, { fallback: "Failed. Try again." }),
          latencyMs: 0,
        }),
    });
  }, [connectionDetailId, dirty, handleSave, diagnoseClaudeSubscription, localModel]);

  const handleTestImage = useCallback(async () => {
    if (!connectionDetailId) return;
    if (dirty && !(await handleSave())) {
      return;
    }
    setImgTestResult(null);
    testImageGeneration.mutate(connectionDetailId, {
      onSuccess: (data) =>
        setImgTestResult(
          data as {
            success: boolean;
            base64: string | null;
            mimeType: string | null;
            latencyMs: number;
            prompt: string;
            error?: string;
          },
        ),
      onError: (err) =>
        setImgTestResult({
          success: false,
          base64: null,
          mimeType: null,
          latencyMs: 0,
          prompt: "",
          error: toUserMessage(err, { fallback: "Failed. Try again." }),
        }),
    });
  }, [connectionDetailId, dirty, handleSave, testImageGeneration]);

  const handleFetchModels = useCallback(async () => {
    if (!connectionDetailId) return;
    setFetchError(null);
    // Save first if dirty so native provider calls use the latest baseUrl/apiKey/provider.
    if (dirty && !(await handleSave())) {
      return;
    }
    fetchModels.mutate(connectionDetailId, {
      onSuccess: (data) => {
        const result = data as ModelLookupResponse;
        const fallback = result.fallback === true;
        setRemoteModels(
          result.models.map((model) => ({
            ...model,
            fallback: model.fallback ?? fallback,
            fromProvider: model.fromProvider ?? result.fromProvider,
            providerError: model.providerError ?? result.providerError,
          })),
        );
        const lookupLabel = localProvider === "openai_chatgpt" ? "ChatGPT model lookup" : "Provider lookup";
        setFetchError(
          result.providerError ? `${lookupLabel} failed: ${result.providerError}. Showing fallback models.` : null,
        );
        setShowModelDropdown(true);
        requestAnimationFrame(() => {
          modelSearchInputRef.current?.focus();
          modelSearchInputRef.current?.select();
        });
      },
      onError: (err) => {
        setFetchError(toUserMessage(err, { fallback: "Couldn't fetch models. Try again." }));
      },
    });
  }, [connectionDetailId, dirty, handleSave, fetchModels, localProvider]);

  const selectModel = useCallback((model: { id: string; context?: number | null; maxOutput?: number | null }) => {
    const selection = selectConnectionModel(model);
    setLocalModel(selection.modelId);
    if (selection.maxContext !== null) setLocalMaxContext(selection.maxContext);
    setLocalMaxTokensOverride(selection.maxTokensOverride);
    setShowModelDropdown(false);
    setModelSearch(selection.searchQuery);
    setDirty(true);
  }, []);

  const markDirty = useCallback(() => setDirty(true), []);

  const handleJumpToJsonError = useCallback(() => {
    const ta = comfyWorkflowTextareaRef.current;
    if (!ta || !comfyWorkflowValidation || !comfyWorkflowValidation.parseError) return;
    const pos = comfyWorkflowValidation.charPos ?? 0;
    ta.focus();
    ta.setSelectionRange(pos, pos);
  }, [comfyWorkflowValidation]);

  const handleImportComfyWorkflowFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;

      const isJsonFile = file.type === "application/json" || file.name.trim().toLowerCase().endsWith(".json");
      if (!isJsonFile) {
        toast.error("Choose a .json workflow file.");
        return;
      }

      try {
        const workflowText = await file.text();
        JSON.parse(workflowText);
        setLocalComfyuiWorkflow(workflowText);
        markDirty();
        toast.success(`Imported ${file.name}`);
      } catch (error) {
        toast.error(error instanceof Error ? `Invalid workflow JSON: ${error.message}` : "Invalid workflow JSON.");
      }
    },
    [markDirty],
  );

  const providerDef = PROVIDERS[localProvider];
  const providerEntries = useMemo(
    () =>
      (Object.entries(PROVIDERS) as [APIProvider, (typeof PROVIDERS)[APIProvider]][]).filter(
        ([key]) => isTauriRuntimeProvider(key) || key === localProvider,
      ),
    [localProvider],
  );
  const isImageGenerationProvider = localProvider === "image_generation";
  const showsWindowsFirewallNote =
    hasEmbeddedTauriRuntime() && typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);

  if (!connectionDetailId) return null;

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="shimmer h-8 w-48 rounded-xl" />
          <div className="shimmer h-4 w-32 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!conn) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-sm text-[var(--muted-foreground)]">Connection not found</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* ── Header ── */}
      <div className="flex h-12 flex-shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--card)] px-4">
        <button
          onClick={handleClose}
          className="shrink-0 rounded-xl p-2 transition-all hover:bg-[var(--accent)] active:scale-95"
        >
          <ArrowLeft size="1.125rem" />
        </button>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-500 text-white shadow-sm">
          <Link size="1.125rem" />
        </div>
        <input
          value={localName}
          onChange={(e) => {
            setLocalName(e.target.value);
            markDirty();
          }}
          className="min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none placeholder:text-[var(--muted-foreground)]"
          placeholder="Connection name…"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          {saveError && (
            <span className="mr-2 flex items-center gap-1 text-[0.625rem] font-medium text-red-400">
              <AlertCircle size="0.6875rem" /> <span className="max-md:hidden">Save failed</span>
            </span>
          )}
          {savedFlash && !dirty && (
            <span className="mr-2 flex items-center gap-1 text-[0.625rem] font-medium text-emerald-400">
              <Check size="0.6875rem" /> <span>Saved</span>
            </span>
          )}
          {dirty && !saveError && (
            <span className="mr-2 text-[0.625rem] font-medium text-amber-400 max-md:hidden">Unsaved</span>
          )}
          <button
            onClick={handleSave}
            disabled={updateConnection.isPending || saveConnectionDefaults.isPending}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-400 to-blue-500 px-4 py-2 text-xs font-medium text-white shadow-md transition-all hover:shadow-lg active:scale-[0.98] disabled:opacity-50"
          >
            <Save size="0.8125rem" /> <span>Save</span>
          </button>
          <button
            onClick={handleDelete}
            aria-label="Delete connection"
            title="Delete connection"
            className="rounded-xl p-2 transition-all hover:bg-[var(--destructive)]/15 active:scale-95"
          >
            <Trash2 size="0.9375rem" className="text-[var(--destructive)]" />
          </button>
        </div>
      </div>

      {/* Unsaved warning */}
      {showUnsavedWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-500/10 px-4 py-2 text-xs text-amber-400">
          <span>You have unsaved changes.</span>
          <div className="flex gap-2">
            <button
              onClick={() => setShowUnsavedWarning(false)}
              className="rounded-lg px-3 py-1 hover:bg-[var(--accent)]"
            >
              Keep editing
            </button>
            <button
              onClick={() => closeConnectionDetail()}
              className="rounded-lg px-3 py-1 text-[var(--destructive)] hover:bg-[var(--destructive)]/15"
            >
              Discard
            </button>
            <button
              onClick={async () => {
                if (await handleSave()) {
                  closeConnectionDetail();
                }
              }}
              className="rounded-lg bg-amber-500/20 px-3 py-1 hover:bg-amber-500/30"
            >
              Save & close
            </button>
          </div>
        </div>
      )}

      {/* Save error banner */}
      {saveError && (
        <div className="flex items-center gap-2 bg-red-500/10 px-4 py-2 text-xs text-red-400">
          <AlertCircle size="0.8125rem" />
          <span className="flex-1">{saveError}</span>
          <button onClick={() => setSaveError(null)} className="rounded-lg px-2 py-0.5 hover:bg-red-500/20">
            <X size="0.75rem" />
          </button>
        </div>
      )}

      {/* Test offer after a save */}
      {offerTestAfterSave && !dirty && showsConnectionTest && localProvider !== "image_generation" && (
        <div role="status" className="flex flex-wrap items-center gap-2 bg-sky-500/10 px-4 py-2 text-xs text-sky-400">
          {testConnection.isPending ? (
            <Loader2 size="0.8125rem" className="animate-spin" />
          ) : testResult?.success ? (
            <Wifi size="0.8125rem" className="text-emerald-400" />
          ) : testResult && !testResult.success ? (
            <AlertCircle size="0.8125rem" className="text-red-400" />
          ) : (
            <Check size="0.8125rem" />
          )}
          <span className="min-w-0 flex-1">
            {testConnection.isPending
              ? "Checking that the server answers…"
              : testResult?.success
                ? "Connected. The server answered."
                : testResult && !testResult.success
                  ? `Saved, but the server didn't answer: ${testResult.message}`
                  : "Saved. Check that the server answers before you start."}
          </span>
          {!testResult?.success && (
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testConnection.isPending}
              className="flex items-center gap-1.5 rounded-lg bg-sky-400/15 px-3 py-1.5 font-medium hover:bg-sky-400/25 disabled:opacity-50"
            >
              <Wifi size="0.75rem" /> {testResult && !testResult.success ? "Test again" : "Test connection"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOfferTestAfterSave(false)}
            aria-label="Hide connection check"
            className="rounded-lg p-1.5 hover:bg-sky-400/15"
          >
            <X size="0.75rem" />
          </button>
        </div>
      )}

      {/* ── Body ── */}
      <div className="flex-1 overflow-y-auto p-6 max-md:p-4">
        <div className="mx-auto max-w-2xl space-y-6">
          {/* ── Connection Name ── */}
          <FieldGroup
            label="Connection Name"
            icon={<Tag size="0.875rem" className="text-sky-400" />}
            help="A friendly name to identify this connection. Use something descriptive like 'Claude Sonnet — RP' or 'GPT-4o Main'."
          >
            <input
              value={localName}
              onChange={(e) => {
                setLocalName(e.target.value);
                markDirty();
              }}
              className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              placeholder="e.g. Claude Sonnet — RP"
            />
          </FieldGroup>

          {/* ── Provider ── */}
          <FieldGroup
            label="Provider"
            icon={<Globe size="0.875rem" className="text-sky-400" />}
            help="The AI service you want to connect to. Each provider has its own models, pricing, and features. OpenAI and Anthropic are the most popular."
          >
            {!showProviderPicker ? (
              <div className="flex items-center gap-2 rounded-xl bg-[var(--secondary)] px-3 py-2.5 ring-1 ring-[var(--border)]">
                <span className="min-w-0 flex-1 text-sm font-medium">{providerDef?.name ?? localProvider}</span>
                <button
                  type="button"
                  onClick={() => setShowProviderPicker(true)}
                  aria-label="Change provider"
                  className="rounded-lg px-2.5 py-1 text-xs font-medium text-sky-400 hover:bg-sky-400/10"
                >
                  Change
                </button>
              </div>
            ) : (
              /* Columns follow the editor pane's own width, not the window's: beside the chat list and Connections panel the
                pane is narrow even on a wide screen, and long names wrap instead of being cut off. */
              <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
                {providerEntries.map(([key, info]) => (
                  <button
                    key={key}
                    onClick={() => {
                      const defaultModel = MODEL_LISTS[key]?.[0];
                      setLocalProvider(key);
                      // Auto-fill base URL
                      setLocalBaseUrl(info.defaultBaseUrl);
                      if (key === "openai_chatgpt" || key === "claude_subscription" || key === "google_ai_plan") {
                        setLocalApiKey("");
                      }
                      if (key === "openai_chatgpt" || key === "google_ai_plan") {
                        setLocalEmbeddingModel("");
                        setLocalEmbeddingBaseUrl("");
                      }
                      // Clear model when switching providers, except xAI where
                      // we can seed the newest supported Grok model.
                      setLocalModel(key === "xai" ? (defaultModel?.id ?? "grok-4.3") : "");
                      if (key === "xai" && defaultModel?.context) {
                        setLocalMaxContext(defaultModel.context);
                      }
                      setShowProviderPicker(false);
                      markDirty();
                    }}
                    className={cn(
                      "rounded-xl px-3 py-2.5 text-xs leading-tight font-medium break-words transition-all",
                      localProvider === key
                        ? SELECTED_PROVIDER_OPTION_CLASS
                        : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                    )}
                  >
                    {info.name}
                  </button>
                ))}
              </div>
            )}
          </FieldGroup>

          {isClaudeSubscriptionProvider && <ClaudeSubscriptionAuthHelp />}
          {usesLocalChatGptAuth && <OpenAiChatGptAuthHelp />}
          {isGoogleAiPlanProvider && <GoogleAiPlanAuthCard />}
          {usesCodexSubscriptionImagegen && <CodexImagegenAuthHelp />}

          {/* ── API Key ── */}
          <FieldGroup
            label="API Key"
            icon={<Key size="0.875rem" className="text-sky-400" />}
            help={
              usesLocalAuthProvider
                ? "This provider uses your local subscription login instead of a provider API key."
                : "Your authentication key from the AI provider. You can get one from their website. It's like a password that lets De-Koi talk to the AI service."
            }
          >
            {localProvider === "openrouter" && connectionDetailId && (
              <div className="mb-2">
                <OpenRouterLoginCard
                  variant="inline"
                  hasSavedKey={hasSavedApiKey}
                  prepare={async () => {
                    // The login saves into the stored connection, so unsaved edits (like switching to OpenRouter) go first.
                    if (dirty && !(await handleSave())) return null;
                    return connectionDetailId;
                  }}
                />
                <p className="mt-2 text-xs text-[var(--muted-foreground)]">Or paste a key:</p>
              </div>
            )}
            <input
              value={usesLocalAuthProvider ? "" : localApiKey}
              onChange={(e) => {
                setLocalApiKey(e.target.value);
                markDirty();
              }}
              type="password"
              disabled={usesLocalAuthProvider}
              className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-70"
              placeholder={apiKeyHint.placeholder}
            />
            <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">{apiKeyHint.note}</p>
            {!usesLocalAuthProvider && API_KEY_LINKS[localProvider] && (
              <a
                href={API_KEY_LINKS[localProvider]!.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-flex items-center gap-1 text-[0.6875rem] font-medium text-sky-400 transition-colors hover:text-sky-300"
              >
                <ExternalLink size="0.625rem" />
                {API_KEY_LINKS[localProvider]!.label}
              </a>
            )}
            {localProvider === "custom" && (
              <p className="mt-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                For local models (Ollama, LM Studio, KoboldCpp, etc.) you can leave this empty — just set the Base URL
                below.
              </p>
            )}
          </FieldGroup>

          {/* ── OpenRouter Provider Preference ── */}
          {localProvider === "openrouter" && (
            <FieldGroup
              label="Preferred Provider"
              icon={<Server size="0.875rem" className="text-sky-400" />}
              help="Choose which backend provider OpenRouter should route your requests to. Leave empty to let OpenRouter choose automatically based on price and availability."
            >
              <input
                value={localOpenrouterProvider}
                onChange={(e) => {
                  setLocalOpenrouterProvider(e.target.value);
                  markDirty();
                }}
                className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                placeholder="e.g. Anthropic, Google, Amazon Bedrock…"
              />
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Forces OpenRouter to route through a specific provider. The provider name must match exactly as shown on{" "}
                <a
                  href="https://openrouter.ai/models"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:underline"
                >
                  openrouter.ai/models
                </a>
                . Leave empty for automatic routing.
              </p>
            </FieldGroup>
          )}

          {/* ── Base URL ── */}
          <FieldGroup
            label="Base URL"
            icon={<Globe size="0.875rem" className="text-sky-400" />}
            help={
              usesLocalAuthProvider
                ? "This provider selects its endpoint automatically from your local subscription tooling."
                : "The API endpoint URL. Usually auto-filled for known providers. Only change this if you're using a proxy, local server, or custom endpoint."
            }
          >
            <input
              value={usesLocalAuthProvider ? "" : localBaseUrl}
              onChange={(e) => {
                setLocalBaseUrl(e.target.value);
                markDirty();
              }}
              disabled={usesLocalAuthProvider}
              className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm font-mono ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-70"
              placeholder={
                isClaudeSubscriptionProvider
                  ? "Not used - Claude Code selects the endpoint automatically"
                  : usesLocalChatGptAuth
                    ? "Not used - ChatGPT Codex endpoint is selected automatically"
                    : usesCodexSubscriptionImagegen
                      ? "Not used - local Codex CLI handles image generation"
                      : providerDef?.defaultBaseUrl || "https://api.example.com/v1"
              }
            />
            {isClaudeSubscriptionProvider ? (
              <p className="mt-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                De-Koi sends requests through the local Claude Code command using your Claude subscription login.
              </p>
            ) : usesLocalChatGptAuth ? (
              <p className="mt-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                De-Koi sends requests to the ChatGPT Codex endpoint automatically using your local Codex auth; this
                endpoint field stays locked.
              </p>
            ) : usesCodexSubscriptionImagegen ? (
              <p className="mt-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                De-Koi starts the local Codex CLI and imports the generated image from Codex output storage.
              </p>
            ) : providerDef?.defaultBaseUrl && !localBaseUrl ? (
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Default: {providerDef.defaultBaseUrl}
              </p>
            ) : null}
            {localProvider === "custom" && (
              <p className="mt-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                Local model examples: Ollama →{" "}
                <code className="rounded bg-[var(--secondary)] px-1">http://localhost:11434/v1</code> · LM Studio →{" "}
                <code className="rounded bg-[var(--secondary)] px-1">http://localhost:1234/v1</code> · KoboldCpp →{" "}
                <code className="rounded bg-[var(--secondary)] px-1">http://localhost:5001/v1</code>
              </p>
            )}
            {!usesLocalAuthProvider && (
              <p className="mt-1.5 flex items-start gap-1 text-[0.625rem] text-amber-400/80">
                <AlertCircle size="0.625rem" className="mt-px shrink-0" />
                <span>
                  Only use URLs from providers you trust. A malicious endpoint could intercept your messages and API
                  keys.
                </span>
              </p>
            )}
            {/* Only the desktop app on Windows talks to a local server through Windows' own firewall; on a phone or a
                hosted install this note is noise (#1781). */}
            {localProvider === "custom" && showsWindowsFirewallNote && (
              <p className="mt-1.5 flex items-start gap-1 text-[0.625rem] text-sky-400/80">
                <AlertCircle size="0.625rem" className="mt-px shrink-0" />
                <span>
                  <strong>Windows users:</strong> If your proxy or local server isn't detected, Windows Defender
                  Firewall may be blocking the connection. Open{" "}
                  <em>Windows Security → Firewall & network protection → Allow an app through firewall</em> and add
                  Node.js or your proxy application.
                </span>
              </p>
            )}
          </FieldGroup>

          {/* ── Image Service (only for image_generation provider) ── */}
          {localProvider === "image_generation" && (
            <FieldGroup
              label="Service"
              icon={<Globe size="0.875rem" className="text-sky-400" />}
              help="Pick the backend type once, then point Base URL to any host or port. Provider-specific features such as ComfyUI workflow JSON and checkpoint fetching use this selection."
            >
              <div className="grid grid-cols-2 gap-1.5">
                {IMAGE_GENERATION_SOURCES.map((src) => {
                  const isActive = selectedImageService === src.id;
                  return (
                    <button
                      key={src.id}
                      onClick={() => {
                        const previousSource = IMAGE_GENERATION_SOURCES.find(
                          (candidate) => candidate.id === selectedImageService,
                        );
                        const shouldSeedBaseUrl = !localBaseUrl || localBaseUrl === previousSource?.defaultBaseUrl;
                        setLocalImageGenerationSource(src.id);
                        setLocalImageService(src.id);
                        if (src.id === "codex_subscription") {
                          setLocalModel("codex_subscription");
                        }
                        if (shouldSeedBaseUrl) {
                          setLocalBaseUrl(src.defaultBaseUrl);
                        }
                        markDirty();
                      }}
                      className={cn(
                        "flex flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left text-[0.6875rem] transition-all",
                        isActive
                          ? SELECTED_PROVIDER_OPTION_CLASS
                          : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium">{src.name}</span>
                        {isActive && <Check size="0.625rem" />}
                      </div>
                      <span className="text-[0.5625rem] opacity-70">{src.description}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[0.625rem] text-[var(--muted-foreground)]">
                Pick the backend type once, then point Base URL to any host or port. Provider-specific features like
                ComfyUI workflow JSON and checkpoint fetching use this selection, not the default localhost URL.
              </p>
            </FieldGroup>
          )}

          {localProvider === "image_generation" && selectedImageService === "runpod_comfyui" && (
            <FieldGroup
              label="RunPod Endpoint ID"
              icon={<Server size="0.875rem" className="text-sky-400" />}
              help="The RunPod serverless endpoint ID that will receive the ComfyUI workflow."
            >
              <input
                value={localImageEndpointId}
                onChange={(e) => {
                  setLocalImageEndpointId(e.target.value);
                  markDirty();
                }}
                className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm font-mono ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                placeholder="abc123def456"
              />
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                De-Koi calls <code>/run</code> and polls <code>/status</code> on this endpoint using the Base URL above.
              </p>
            </FieldGroup>
          )}

          {/* ── Model Selection ── */}
          <FieldGroup
            label="Model"
            icon={<Server size="0.875rem" className="text-sky-400" />}
            help="The specific AI model to use. You can pick from the list or type a custom model ID directly."
          >
            {/* Standard model dropdown + manual input (used for all providers including image_generation) */}
            <div ref={modelTriggerRef} className="relative">
              <div
                onClick={() => setShowModelDropdown(!showModelDropdown)}
                className={cn(
                  "relative flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--secondary)] px-3 py-2.5 ring-1 ring-[var(--border)] transition-all hover:ring-[var(--ring)]",
                  showModelDropdown && "z-50 ring-sky-400/50",
                )}
              >
                <Search size="0.8125rem" className="shrink-0 text-[var(--muted-foreground)]" />
                {showModelDropdown ? (
                  <input
                    ref={modelSearchInputRef}
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    className="flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--muted-foreground)]"
                    placeholder="Search models…"
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span className={cn("flex-1 text-sm", !localModel && "text-[var(--muted-foreground)]")}>
                    {localModel
                      ? selectedModelInfo
                        ? `${selectedModelInfo.name} (${selectedModelInfo.id})`
                        : localModel
                      : "Select a model…"}
                  </span>
                )}
                <ChevronDown
                  size="0.875rem"
                  className={cn(
                    "shrink-0 text-[var(--muted-foreground)] transition-transform",
                    showModelDropdown && "rotate-180",
                  )}
                />
              </div>

              {showModelDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => {
                      setShowModelDropdown(false);
                      setModelSearch("");
                    }}
                    onWheel={(e) => {
                      // Let scroll pass through to parent
                      e.currentTarget.style.pointerEvents = "none";
                      requestAnimationFrame(() => {
                        (e.currentTarget as HTMLElement).style.pointerEvents = "";
                      });
                    }}
                    onTouchMove={(e) => {
                      // Let touch-scroll pass through to parent
                      e.currentTarget.style.pointerEvents = "none";
                      requestAnimationFrame(() => {
                        (e.currentTarget as HTMLElement).style.pointerEvents = "";
                      });
                    }}
                  />
                  <div
                    className="fixed z-50 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
                    style={
                      dropdownRect
                        ? {
                            top: dropdownRect.top,
                            left: dropdownRect.left,
                            width: dropdownRect.width,
                            maxHeight: dropdownRect.maxH,
                          }
                        : undefined
                    }
                  >
                    {/* Fetch from API button */}
                    <div className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--card)] p-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleFetchModels();
                        }}
                        disabled={fetchModels.isPending}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-400/10 px-3 py-2 text-xs font-medium text-sky-400 transition-all hover:bg-sky-400/20 active:scale-[0.98] disabled:opacity-50"
                      >
                        {fetchModels.isPending ? (
                          <Loader2 size="0.75rem" className="animate-spin" />
                        ) : (
                          <Globe size="0.75rem" />
                        )}
                        {fetchModels.isPending
                          ? "Fetching…"
                          : usesLocalChatGptAuth
                            ? "Fetch ChatGPT Models"
                            : "Fetch Models from API"}
                      </button>
                      {fetchError && <p className="mt-1.5 text-[0.625rem] text-[var(--destructive)]">{fetchError}</p>}
                      {remoteModels.length > 0 && !fetchError && (
                        <p className="mt-1 text-[0.625rem] text-emerald-400">
                          {remoteModels.length} model{remoteModels.length !== 1 ? "s" : ""} available from{" "}
                          {usesLocalChatGptAuth ? "ChatGPT" : "API"}
                        </p>
                      )}
                    </div>

                    {localProvider === "custom" ? (
                      <div className="p-3">
                        {/* The list filters by the search box only. It used to fall back to the model box, so a
                            pre-filled model hid everything the server listed (#1782). */}
                        {remoteModels.length > 0 ? (
                          (() => {
                            const q = modelSearch.trim().toLowerCase();
                            const shown = q
                              ? remoteModels.filter(
                                  (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
                                )
                              : remoteModels;
                            return shown.length === 0 ? (
                              <p className="text-xs text-[var(--muted-foreground)]">
                                None of the server&apos;s models match &ldquo;{modelSearch.trim()}&rdquo;.
                              </p>
                            ) : (
                              <div className="max-h-48 overflow-y-auto">
                                {shown.map((m) => (
                                  <button
                                    key={m.id}
                                    onClick={() => selectModel(m)}
                                    className={cn(
                                      "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--accent)]",
                                      localModel === m.id && "bg-sky-400/5",
                                    )}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="text-sm font-medium">{m.name}</span>
                                        {localModel === m.id && <Check size="0.75rem" className="text-sky-400" />}
                                      </div>
                                      <span className="text-[0.625rem] text-[var(--muted-foreground)]">{m.id}</span>
                                    </div>
                                    <span className="shrink-0 rounded-md bg-sky-400/10 px-1.5 py-0.5 text-[0.5625rem] font-medium text-sky-400">
                                      {m.fallback ? "Fallback" : "API"}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            );
                          })()
                        ) : (
                          <p className="text-xs text-[var(--muted-foreground)]">
                            {modelSearch.trim()
                              ? "No models loaded yet, so there's nothing to search. Tap Fetch Models from API above, or type the exact name below."
                              : "Tap Fetch Models from API above to see what this server has, or type the exact name below."}
                          </p>
                        )}
                        <label className="mt-3 block text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                          Exact model name
                          <input
                            value={localModel}
                            onChange={(e) => {
                              setLocalModel(e.target.value);
                              markDirty();
                            }}
                            className="mt-1 w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm font-normal text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-sky-400/50"
                            placeholder="the name your server uses"
                          />
                        </label>
                        <button
                          onClick={() => {
                            setShowModelDropdown(false);
                            setModelSearch("");
                          }}
                          className="mt-2 w-full rounded-lg bg-sky-400/10 px-3 py-1.5 text-xs font-medium text-sky-400 hover:bg-sky-400/20"
                        >
                          Done
                        </button>
                      </div>
                    ) : filteredModels.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[var(--muted-foreground)]">
                        No models found. Try a different search or type the model ID below.
                        <input
                          value={localModel}
                          onChange={(e) => {
                            setLocalModel(e.target.value);
                            markDirty();
                          }}
                          className="mt-2 w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-sky-400/50"
                          placeholder="Custom model ID…"
                        />
                      </div>
                    ) : (
                      filteredModels.map((m) => (
                        <button
                          key={m.id}
                          onClick={() => selectModel(m)}
                          className={cn(
                            "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--accent)]",
                            localModel === m.id && "bg-sky-400/5",
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium">{m.name}</span>
                              {m.isRemote && (
                                <span className="rounded-md bg-sky-400/10 px-1.5 py-0.5 text-[0.5625rem] font-medium text-sky-400">
                                  {m.fallback ? "Fallback" : "API"}
                                </span>
                              )}
                              {localModel === m.id && <Check size="0.75rem" className="text-sky-400" />}
                            </div>
                            <span className="text-[0.625rem] text-[var(--muted-foreground)]">{m.id}</span>
                          </div>
                          <div className="shrink-0 text-right">
                            {m.context !== null && (
                              <div className="text-[0.625rem] font-medium text-sky-400">{formatContext(m.context)}</div>
                            )}
                            {m.maxOutput !== null && (
                              <div className="text-[0.5625rem] text-[var(--muted-foreground)]">
                                {formatContext(m.maxOutput)} out
                              </div>
                            )}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Manual model ID input below dropdown */}
            {localProvider !== "custom" && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  value={localModel}
                  onChange={(e) => {
                    setLocalModel(e.target.value);
                    markDirty();
                  }}
                  className="flex-1 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs ring-1 ring-[var(--border)] focus:outline-none focus:ring-[var(--ring)]"
                  placeholder="Or type model ID directly…"
                />
              </div>
            )}

            {/* Context display */}
            {selectedModelInfo && (
              <div className="mt-2 flex items-center gap-4 rounded-lg bg-sky-400/5 px-3 py-2 text-[0.6875rem]">
                <span className="text-[var(--muted-foreground)]">
                  Context:{" "}
                  <strong className="text-sky-400">
                    {selectedModelInfo.context === null ? "Unknown" : formatContext(selectedModelInfo.context)}
                  </strong>
                </span>
                <span className="text-[var(--muted-foreground)]">
                  Max Output:{" "}
                  <strong className="text-sky-400">
                    {selectedModelInfo.maxOutput === null ? "Unknown" : formatContext(selectedModelInfo.maxOutput)}
                  </strong>
                </span>
              </div>
            )}
          </FieldGroup>

          {/* ── ComfyUI Workflow ── */}
          {localProvider === "image_generation" &&
            (selectedImageService === "comfyui" || selectedImageService === "runpod_comfyui") && (
              <FieldGroup
                label={selectedImageService === "runpod_comfyui" ? "ComfyUI Workflow" : "ComfyUI Workflow (Optional)"}
                icon={<Zap size="0.875rem" className="text-sky-400" />}
                help={
                  selectedImageService === "runpod_comfyui"
                    ? "RunPod requires a ComfyUI workflow JSON in API format. Use placeholders like %prompt%, %negative_prompt%, %width%, %height%, %seed%, %model%, %steps%, %cfg%, %sampler%, %scheduler%, %denoise%, %reference_image%, %reference_image_name%, and indexed names such as %reference_image_name_02%."
                    : "Paste a custom ComfyUI workflow JSON (API format). Use placeholders like %prompt%, %negative_prompt%, %width%, %height%, %seed%, %model%, %steps%, %cfg%, %sampler%, %scheduler%, %denoise%, %reference_image%, %reference_image_name%, and indexed names such as %reference_image_name_02%. Leave empty to use the built-in default txt2img workflow."
                }
              >
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <input
                    ref={comfyWorkflowFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={handleImportComfyWorkflowFile}
                  />
                  <button
                    type="button"
                    onClick={() => comfyWorkflowFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] active:scale-[0.98]"
                  >
                    <Download size="0.8125rem" />
                    Import JSON
                  </button>
                </div>
                <textarea
                  ref={comfyWorkflowTextareaRef}
                  value={localComfyuiWorkflow}
                  onChange={(e) => {
                    setLocalComfyuiWorkflow(e.target.value);
                    markDirty();
                  }}
                  placeholder='Paste workflow JSON here (exported from ComfyUI via "Save (API Format)")…'
                  className={cn(
                    "w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-xs font-mono outline-none ring-1 transition-shadow placeholder:text-[var(--muted-foreground)]/50 min-h-[120px] max-h-[300px] resize-y",
                    comfyWorkflowValidation?.parseError
                      ? "ring-red-400/60 focus:ring-red-400"
                      : "ring-[var(--border)] focus:ring-sky-400/50",
                  )}
                />
                {comfyWorkflowValidation?.parseError && (
                  <p className="mt-1 flex items-start gap-1 text-[0.625rem] text-red-400">
                    <AlertCircle size="0.625rem" className="mt-px shrink-0" />
                    {comfyWorkflowValidation.charPos !== null ? (
                      <button
                        onClick={handleJumpToJsonError}
                        className="underline decoration-dotted cursor-pointer text-left hover:text-red-300"
                      >
                        {comfyWorkflowValidation.label}
                      </button>
                    ) : (
                      comfyWorkflowValidation.label
                    )}
                  </p>
                )}
                {comfyWorkflowValidation &&
                  !comfyWorkflowValidation.parseError &&
                  comfyWorkflowValidation.missing.length > 0 && (
                    <p className="mt-1 flex items-start gap-1 text-[0.625rem] text-amber-400">
                      <AlertCircle size="0.625rem" className="mt-px shrink-0" />
                      <span>
                        {comfyWorkflowValidation.missing.some((m) => m.critical) && (
                          <>
                            <strong>%prompt%</strong> placeholder not found — prompts won&apos;t be injected.{" "}
                          </>
                        )}
                        {comfyWorkflowValidation.missing.some((m) => !m.critical) && (
                          <>
                            Unused:{" "}
                            {comfyWorkflowValidation.missing
                              .filter((m) => !m.critical)
                              .map((m) => m.label)
                              .join(", ")}
                            .
                          </>
                        )}
                      </span>
                    </p>
                  )}
                <p className="text-[0.5625rem] text-[var(--muted-foreground)] mt-1">
                  Export your workflow from ComfyUI using <strong>Save (API Format)</strong> in the menu. Placeholders
                  like <code>%prompt%</code>, <code>%steps%</code>, <code>%sampler%</code>,{" "}
                  <code>%reference_image%</code>, <code>%reference_image_name%</code>, and indexed reference names like{" "}
                  <code>%reference_image_name_02%</code> will be replaced at generation time.
                </p>
              </FieldGroup>
            )}

          {localProvider === "image_generation" && selectedImageDefaultsService && localImageDefaults && (
            <ImageGenerationDefaultsPanel
              service={selectedImageDefaultsService}
              value={localImageDefaults}
              expanded={imageDefaultsExpanded}
              onExpandedChange={setImageDefaultsExpanded}
              onChange={(next) => {
                setLocalImageDefaults(sanitizeImageGenerationProfile(next, selectedImageDefaultsService));
                markDirty();
              }}
              onReset={() => {
                setLocalImageDefaults(createDefaultImageGenerationProfile(selectedImageDefaultsService));
                markDirty();
              }}
            />
          )}

          {/* ── Max Context ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Max Context Window"
              icon={<Zap size="0.875rem" className="text-sky-400" />}
              help="The maximum number of tokens this model can process at once (your messages + its reply). This is auto-set when you pick a model from the list."
            >
              <div className="flex items-center gap-3">
                <DraftNumberInput
                  value={localMaxContext}
                  min={0}
                  selectOnFocus
                  onCommit={(nextValue) => {
                    setLocalMaxContext(nextValue);
                    markDirty();
                  }}
                  className="w-40 rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
                <span className="text-xs text-[var(--muted-foreground)]">{formatContext(localMaxContext)} tokens</span>
              </div>
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                This is auto-set when selecting a model from the list. Override manually if needed.
              </p>
            </FieldGroup>
          )}

          {/* ── Max Output Tokens Override ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Max Output Tokens Override"
              icon={<Zap size="0.875rem" className="text-amber-400" />}
              help="Hard cap on max_tokens for the API response (limiting output size). Use this for providers that enforce a lower limit than what the engine calculates (e.g. DeepSeek caps at 8192). Leave empty to let the engine decide."
            >
              <div className="flex items-center gap-3">
                <DraftNumberInput
                  value={localMaxTokensOverride ?? 0}
                  min={0}
                  selectOnFocus
                  onCommit={(nextValue) => {
                    setLocalMaxTokensOverride(nextValue > 0 ? nextValue : null);
                    markDirty();
                  }}
                  className="w-40 rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
                <span className="text-xs text-[var(--muted-foreground)]">
                  {localMaxTokensOverride ? `${localMaxTokensOverride.toLocaleString()} tokens max` : "No override"}
                </span>
              </div>
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Set to 0 or leave empty to disable. When set, no request to this connection will exceed this token limit
                — including batched agent calls.
              </p>
            </FieldGroup>
          )}

          {/* ── Agent Parallel Jobs ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Max Parallel Agent Jobs"
              icon={<SlidersHorizontal size="0.875rem" className="text-fuchsia-400" />}
              help="How many agent LLM requests De-Koi may run at once for this connection. Higher values can speed up agent-heavy chats on providers that tolerate parallel calls."
            >
              <div className="flex items-center gap-3">
                <DraftNumberInput
                  value={localMaxParallelJobs}
                  min={1}
                  max={MAX_PARALLEL_JOBS}
                  selectOnFocus
                  onCommit={(nextValue) => {
                    setLocalMaxParallelJobs(normalizeMaxParallelJobs(nextValue));
                    markDirty();
                  }}
                  className="w-24 rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
                <span className="text-xs text-[var(--muted-foreground)]">
                  {localMaxParallelJobs === 1 ? "One agent job at a time" : `${localMaxParallelJobs} agent jobs`}
                </span>
              </div>
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Agent batches for the same connection can be split across this many parallel jobs. Set to 1 for the
                safest provider behavior.
              </p>
            </FieldGroup>
          )}

          {/* ── Prompt Preset Override ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Prompt Preset Override"
              icon={<FileText size="0.875rem" className="text-violet-400" />}
              help="Optional. When roleplay or visual novel chats use this connection, De-Koi assembles this prompt preset instead of the chat's selected prompt preset. Conversation and game mode keep their built-in prompt flows."
            >
              <select
                value={localPromptPresetId}
                onChange={(e) => {
                  setLocalPromptPresetId(e.target.value);
                  markDirty();
                }}
                className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              >
                <option value="">Use chat&apos;s prompt preset</option>
                {(allPresets ?? []).map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Use this for models that need a different prompt structure. If this preset has variables, De-Koi uses
                the preset&apos;s saved defaults unless the chat already uses the same preset.
              </p>
            </FieldGroup>
          )}

          {/* ── Default Chat Parameters ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Generation Profile"
              icon={<Zap size="0.875rem" className="text-purple-400" />}
              help="Recommended adapts automatically to the chat mode and model. Custom keeps explicit defaults for chats that use this connection."
            >
              <label className="flex cursor-pointer items-center gap-3 rounded-xl p-2 transition-colors hover:bg-[var(--secondary)]/50">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={localDefaultParametersEnabled}
                    onChange={(e) => {
                      setLocalDefaultParametersEnabled(e.target.checked);
                      markDirty();
                    }}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-purple-400/70" />
                  <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                </div>
                <span className="text-sm">Custom defaults</span>
              </label>

              {localDefaultParametersEnabled ? (
                <div className="rounded-xl bg-[var(--secondary)]/40 p-3 ring-1 ring-[var(--border)]">
                  <GenerationParametersFields
                    value={localDefaultParameters}
                    onChange={(next) => {
                      setLocalDefaultParameters(next);
                      markDirty();
                    }}
                    serviceTierOptions={serviceTierOptionsForProvider(localProvider)}
                    reasoningSentAs={(effort) =>
                      reasoningEffortSentAs({ provider: localProvider, model: localModel }, effort)
                    }
                  />
                </div>
              ) : (
                <p className="rounded-xl bg-[var(--secondary)]/40 px-3 py-2 text-[0.625rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                  Recommended is automatic. De-Koi chooses stable settings for the chat mode and model.
                </p>
              )}

              <label className="mt-2 flex cursor-pointer items-center gap-3 rounded-xl p-2 transition-colors hover:bg-[var(--secondary)]/50">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={localUseOwnSamplingSettings}
                    onChange={(e) => {
                      setLocalUseOwnSamplingSettings(e.target.checked);
                      markDirty();
                    }}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-purple-400/70" />
                  <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                </div>
                <span className="text-sm">Use my own sampling settings</span>
              </label>
              <p className="px-2 text-[0.625rem] text-[var(--muted-foreground)]">
                Off: De-Koi&apos;s recommended settings for this model replace the connection and preset values. On:
                your connection and preset values are used.
              </p>
            </FieldGroup>
          )}

          {/* ── Claude Subscription Fast Mode ── */}
          {localProvider === "claude_subscription" && (
            <FieldGroup
              label="Claude Fast Mode"
              icon={<Zap size="0.875rem" className="text-amber-400" />}
              help="When enabled, De-Koi asks Claude Code to use its fast-mode routing for this subscription connection. When disabled, De-Koi explicitly forces fast mode off so a persisted Claude CLI preference cannot silently downgrade the selected model."
            >
              <label className="flex cursor-pointer select-none items-center gap-3 px-2 py-1">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={localClaudeFastMode}
                    onChange={(e) => {
                      setLocalClaudeFastMode(e.target.checked);
                      markDirty();
                    }}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-amber-400/70" />
                  <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                </div>
                <span className="text-sm">Allow fast mode</span>
              </label>
            </FieldGroup>
          )}

          {/* ── Prompt Caching (Anthropic + OpenRouter Claude) ── */}
          {(localProvider === "anthropic" || localProvider === "openrouter") && (
            <FieldGroup
              label="Prompt Caching"
              icon={<Zap size="0.875rem" className="text-amber-400" />}
              help={
                localProvider === "anthropic"
                  ? "Enables Anthropic prompt caching, which caches your system prompt and conversation history between requests. Reduces latency and costs for multi-turn conversations. Cache lasts 5 minutes and is refreshed on each use."
                  : "For OpenRouter Claude models, sends the cache_control flag needed for Anthropic prompt caching. Most non-Claude OpenRouter models cache automatically and do not need this toggle."
              }
            >
              <label className="flex items-center gap-3 cursor-pointer rounded-xl p-2 transition-colors hover:bg-[var(--secondary)]/50">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={localEnableCaching}
                    onChange={(e) => {
                      setLocalEnableCaching(e.target.checked);
                      markDirty();
                    }}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-amber-400/70" />
                  <div className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                </div>
                <span className="text-sm">Enable prompt caching</span>
              </label>
              <p className="text-[0.625rem] text-[var(--muted-foreground)] px-2">
                {localProvider === "anthropic"
                  ? "Caches the system prompt explicitly and uses automatic caching for conversation history. Read tokens cost 90% less than regular input tokens. Cache writes cost 25% more on first use."
                  : "On OpenRouter, this currently targets Claude models by adding top-level cache_control. Cache reads are much cheaper than normal prompt tokens, while the first cache write costs more."}
              </p>
              {localProvider === "anthropic" && localEnableCaching && (
                <label className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-[var(--secondary)]/40 px-3 py-2 ring-1 ring-[var(--border)]">
                  <div className="min-w-0">
                    <span className="block text-sm font-medium">Cache depth</span>
                    <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
                      Messages back from the newest turn.
                    </span>
                  </div>
                  <DraftNumberInput
                    value={localCachingAtDepth}
                    min={0}
                    max={MAX_CACHING_AT_DEPTH}
                    onCommit={(value) => {
                      setLocalCachingAtDepth(normalizeCachingAtDepth(value));
                      markDirty();
                    }}
                    className="h-8 w-16 rounded-lg bg-[var(--background)] px-2 text-right text-sm outline-none ring-1 ring-[var(--border)] transition-shadow focus:ring-[var(--primary)]/40"
                    selectOnFocus
                  />
                </label>
              )}
            </FieldGroup>
          )}

          {/* ── Default for Agents ── */}
          {localProvider !== "image_generation" && (
            <FieldGroup
              label="Default for Chats"
              icon={<MessageSquare size="0.875rem" className="text-violet-400" />}
              help="Used by new chats and normal generation features when no chat or preset has an explicit connection."
            >
              <label className="flex cursor-pointer select-none items-center gap-3 px-2 py-1">
                <div className="relative">
                  <input
                    type="checkbox"
                    checked={localIsDefault}
                    onChange={(e) => {
                      setLocalIsDefault(e.target.checked);
                      markDirty();
                    }}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-violet-400/70" />
                  <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
                </div>
                <span className="text-sm">Use as default chat connection</span>
              </label>
              <p className="px-2 text-[0.625rem] text-[var(--muted-foreground)]">
                This is separate from agent and Illustrator defaults. Only one connection can be the chat default.
              </p>
            </FieldGroup>
          )}

          <FieldGroup
            label={isImageGenerationProvider ? "Default for Illustrator" : "Default for Agents"}
            icon={<Bot size="0.875rem" className="text-teal-400" />}
            help={
              isImageGenerationProvider
                ? "When enabled, the Illustrator agent will use this image generation connection by default whenever it does not have a specific Image Generation Connection assigned."
                : "When enabled, all agents that don't have a specific connection override will use this connection instead of the chat's active connection."
            }
          >
            <label className="flex items-center gap-3 cursor-pointer select-none px-2 py-1">
              <div className="relative">
                <input
                  type="checkbox"
                  checked={localDefaultForAgents}
                  onChange={(e) => {
                    setLocalDefaultForAgents(e.target.checked);
                    markDirty();
                  }}
                  className="peer sr-only"
                />
                <div className="h-5 w-9 rounded-full bg-[var(--border)] transition-colors peer-checked:bg-teal-400/70" />
                <div className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
              </div>
              <span className="text-sm">
                {isImageGenerationProvider
                  ? "Use as default Illustrator agent connection"
                  : "Use as default agent connection"}
              </span>
            </label>
            {isImageGenerationProvider && (
              <p className="px-2 text-[0.625rem] text-[var(--muted-foreground)]">
                Only one image generation connection should be marked as the default for the Illustrator agent.
              </p>
            )}
          </FieldGroup>

          {/* ── Embedding Model (for semantic retrieval) ── */}
          {usesLocalAuthProvider ? (
            <FieldGroup
              label="Embedding Connection"
              icon={<Server size="0.875rem" className="text-violet-400" />}
              help="Local subscription providers cannot create embeddings through their chat login. Choose a separate embedding-capable connection if this chat should use semantic lorebook matching."
            >
              <select
                value={selectedEmbeddingConnectionId}
                onChange={(e) => {
                  setLocalEmbeddingConnectionId(e.target.value);
                  markDirty();
                }}
                className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              >
                <option value="">No semantic embeddings</option>
                {embeddingConnectionOptions.map((c) => (
                  <option key={c.id as string} value={c.id as string}>
                    {c.name as string}
                    {c.embeddingModel ? ` (${c.embeddingModel})` : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Embedding model and endpoint settings come from the selected connection. Local subscription auth remains
                only for chat generation.
              </p>
            </FieldGroup>
          ) : localProvider !== "image_generation" ? (
            <FieldGroup
              label="Embedding Model"
              icon={<Server size="0.875rem" className="text-violet-400" />}
              help="Optional. The model used for semantic embeddings. Leave empty to use local lexical Memory Recall and keyword-only lorebook/knowledge routing. Examples: text-embedding-3-small, text-embedding-ada-002."
            >
              <input
                value={localEmbeddingModel}
                onChange={(e) => {
                  setLocalEmbeddingModel(e.target.value);
                  markDirty();
                }}
                className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm font-mono ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                placeholder="e.g. text-embedding-3-small"
              />
              <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                Used for semantic lorebook search and Character Memory recall, so relevant details can match by meaning
                instead of exact keywords.
              </p>

              {/* Embedding Base URL Override */}
              <div className="mt-3 pt-3 border-t border-[var(--border)]">
                <label className="block text-xs font-medium text-[var(--muted-foreground)] mb-1.5">
                  Embedding Endpoint URL
                </label>
                <input
                  value={localEmbeddingBaseUrl}
                  onChange={(e) => {
                    setLocalEmbeddingBaseUrl(e.target.value);
                    markDirty();
                  }}
                  className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm font-mono ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                  placeholder="e.g. http://localhost:5002/v1"
                />
                <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                  Optional. A separate base URL for your embedding backend. Useful when running two instances of
                  llama.cpp on different ports — one for chat, one for embeddings. Leave empty to use the
                  connection&apos;s main URL.
                </p>
              </div>

              {/* Embedding Connection Override */}
              <div className="mt-3 pt-3 border-t border-[var(--border)]">
                <label className="block text-xs font-medium text-[var(--muted-foreground)] mb-1.5">
                  Embedding Connection
                </label>
                <select
                  value={selectedEmbeddingConnectionId}
                  onChange={(e) => {
                    setLocalEmbeddingConnectionId(e.target.value);
                    markDirty();
                  }}
                  className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2.5 text-sm ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                >
                  <option value="">Same as this connection</option>
                  {embeddingConnectionOptions.map((c) => (
                    <option key={c.id as string} value={c.id as string}>
                      {c.name as string}
                      {c.embeddingModel ? ` (${c.embeddingModel})` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[0.625rem] text-[var(--muted-foreground)]">
                  Use a different connection&apos;s API key and base URL for embeddings. The embedding model name above
                  will still be used unless the chosen connection has its own embedding model configured.
                </p>
              </div>
            </FieldGroup>
          ) : null}

          {/* ── Test Section ── */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-4">
            <h3 className="text-sm font-semibold">Connection Tests</h3>
            <div className="flex gap-2">
              {showsConnectionTest && (
                <button
                  onClick={handleTestConnection}
                  disabled={testConnection.isPending}
                  className="flex items-center gap-1.5 rounded-xl bg-sky-400/10 px-4 py-2.5 text-xs font-medium text-sky-400 ring-1 ring-sky-400/20 transition-all hover:bg-sky-400/20 active:scale-[0.98] disabled:opacity-50"
                >
                  {testConnection.isPending ? (
                    <Loader2 size="0.8125rem" className="animate-spin" />
                  ) : (
                    <Wifi size="0.8125rem" />
                  )}
                  Test Connection
                </button>
              )}
              {localProvider !== "image_generation" && (
                <button
                  onClick={handleTestMessage}
                  disabled={testMessage.isPending || !localModel}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-400/10 px-4 py-2.5 text-xs font-medium text-emerald-400 ring-1 ring-emerald-400/20 transition-all hover:bg-emerald-400/20 active:scale-[0.98] disabled:opacity-50"
                >
                  {testMessage.isPending ? (
                    <Loader2 size="0.8125rem" className="animate-spin" />
                  ) : (
                    <MessageSquare size="0.8125rem" />
                  )}
                  Send Test Message
                </button>
              )}
              {localProvider === "image_generation" && (
                <button
                  onClick={handleTestImage}
                  disabled={testImageGeneration.isPending}
                  className="flex items-center gap-1.5 rounded-xl bg-violet-400/10 px-4 py-2.5 text-xs font-medium text-violet-400 ring-1 ring-violet-400/20 transition-all hover:bg-violet-400/20 active:scale-[0.98] disabled:opacity-50"
                  title={dirty ? "Save first to test image generation" : undefined}
                >
                  {testImageGeneration.isPending ? (
                    <Loader2 size="0.8125rem" className="animate-spin" />
                  ) : (
                    <ImageIcon size="0.8125rem" />
                  )}
                  Test Image
                </button>
              )}
              {isClaudeSubscriptionProvider && (
                <button
                  onClick={handleDiagnoseClaudeSubscription}
                  disabled={diagnoseClaudeSubscription.isPending || !localModel}
                  className="flex items-center gap-1.5 rounded-xl bg-amber-400/10 px-4 py-2.5 text-xs font-medium text-amber-400 ring-1 ring-amber-400/20 transition-all hover:bg-amber-400/20 active:scale-[0.98] disabled:opacity-50"
                  title="Run a real Claude Code request and report the model usage metadata it returns."
                >
                  {diagnoseClaudeSubscription.isPending ? (
                    <Loader2 size="0.8125rem" className="animate-spin" />
                  ) : (
                    <AlertCircle size="0.8125rem" />
                  )}
                  Diagnose Routing
                </button>
              )}
            </div>

            <p className="text-[0.625rem] text-[var(--muted-foreground)]">
              {usesCodexSubscriptionImagegen ? (
                <>
                  Codex Subscription image connections use <strong>Test Image</strong> to verify the server Codex CLI,
                  local Codex login, and image generation path.
                </>
              ) : (
                <>
                  <strong>Test Connection</strong>{" "}
                  {isClaudeSubscriptionProvider
                    ? "verifies your local Claude Code command is available."
                    : usesLocalChatGptAuth
                      ? "verifies your local Codex ChatGPT login and refreshes the saved session when needed."
                      : localProvider === "nanogpt"
                        ? "checks NanoGPT's model list only. Use Send Test Message to verify generation auth and account balance."
                        : "verifies your API key works."}
                </>
              )}
              {usesLocalChatGptAuth && (
                <>
                  {" "}
                  <strong>Fetch ChatGPT Models</strong> checks the live ChatGPT model catalog for this account.
                </>
              )}
              {localProvider !== "image_generation" && (
                <>
                  {" "}
                  <strong>Send Test Message</strong> sends "hi" to the model and shows the response.
                </>
              )}
              {isClaudeSubscriptionProvider && (
                <>
                  {" "}
                  <strong>Diagnose Routing</strong> runs a real Claude Code prompt and reports model usage metadata.
                </>
              )}
              {localProvider === "image_generation" && (
                <>
                  {" "}
                  <strong>Test Image</strong> generates a 512×512 test image (requires saving first).
                </>
              )}
            </p>

            {/* Connection test result */}
            {testResult && showsConnectionTest && (
              <TestResultCard
                label="Connection Test"
                success={testResult.success}
                warning={testResult.warning}
                latencyMs={testResult.latencyMs}
              >
                {testResult.message}
              </TestResultCard>
            )}

            {/* Message test result */}
            {msgResult && (
              <TestResultCard label="Test Message" success={msgResult.success} latencyMs={msgResult.latencyMs}>
                {msgResult.success ? (
                  <div className="mt-1.5 rounded-lg bg-[var(--secondary)] p-2.5 text-xs leading-relaxed">
                    {msgResult.response}
                  </div>
                ) : (
                  <span className="text-[var(--destructive)]">{msgResult.error || "No response received"}</span>
                )}
              </TestResultCard>
            )}

            {/* Image test result */}
            {imgTestResult && (
              <TestResultCard label="Test Image" success={imgTestResult.success} latencyMs={imgTestResult.latencyMs}>
                {imgTestResult.success && imgTestResult.base64 && imgTestResult.mimeType ? (
                  <img
                    src={`data:${imgTestResult.mimeType};base64,${imgTestResult.base64}`}
                    title={imgTestResult.prompt}
                    alt={imgTestResult.prompt}
                    className="mt-2 max-w-full rounded-lg"
                    style={{ maxHeight: 300 }}
                  />
                ) : (
                  <span className="text-[var(--destructive)]">{imgTestResult.error || "No image returned"}</span>
                )}
              </TestResultCard>
            )}

            {claudeDiagResult && (
              <TestResultCard
                label="Model Routing Diagnosis"
                success={claudeDiagResult.success}
                latencyMs={claudeDiagResult.latencyMs}
              >
                <div className="space-y-2 text-xs leading-relaxed">
                  <div>
                    Requested <strong>{claudeDiagResult.requestedModel || "unknown"}</strong>
                    {claudeDiagResult.modelsBilled.length > 0 ? (
                      <>
                        {" "}
                        and Claude reported <strong>{claudeDiagResult.modelsBilled.join(", ")}</strong>.
                      </>
                    ) : (
                      " and Claude did not return modelUsage metadata."
                    )}
                  </div>
                  {claudeDiagResult.fastModeState && (
                    <div className="text-[0.6875rem] text-[var(--muted-foreground)]">
                      Fast mode state: <code>{claudeDiagResult.fastModeState}</code>
                    </div>
                  )}
                  {claudeDiagResult.downgraded && (
                    <div className="rounded-lg bg-[var(--destructive)]/10 p-2 text-[0.6875rem] text-[var(--destructive)] ring-1 ring-[var(--destructive)]/25">
                      The usage metadata does not include the requested model. Claude Code may be routing differently
                      than this connection expects.
                    </div>
                  )}
                  {claudeDiagResult.response && (
                    <div className="rounded-lg bg-[var(--secondary)] p-2 text-[0.6875rem] text-[var(--muted-foreground)]">
                      {claudeDiagResult.response}
                    </div>
                  )}
                </div>
              </TestResultCard>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════
//  Helpers
// ═══════════════════════════════════════════════

function FieldGroup({
  label,
  icon,
  help,
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        {icon}
        <h3 className="text-xs font-semibold text-[var(--foreground)]">{label}</h3>
        {help && <HelpTooltip text={help} />}
      </div>
      {children}
    </div>
  );
}

function OpenAiChatGptAuthHelp() {
  return (
    <div className="rounded-xl border border-sky-400/25 bg-sky-400/5 p-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
      <div className="flex items-start gap-2">
        <AlertCircle size="0.8125rem" className="mt-0.5 shrink-0 text-sky-300" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sky-200">
            Routes chat through your local Codex ChatGPT login so it uses your ChatGPT account instead of an OpenAI API
            key.
          </p>
          <p className="mt-1 text-sky-200/90">Prerequisites on the De-Koi host:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            {OPENAI_CHATGPT_SETUP_STEPS.map((step) => {
              return (
                <li key={step.label}>
                  {"command" in step ? (
                    <>
                      {step.label}:{" "}
                      <code className="rounded bg-[var(--secondary)] px-1 py-0.5 text-[0.625rem]">{step.command}</code>
                    </>
                  ) : (
                    step.label
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-2">
            De-Koi reads the local Codex <code className="rounded bg-[var(--secondary)] px-1">auth.json</code>{" "}
            credential file and refreshes the ChatGPT session when possible. Embeddings are not available on this
            provider; configure a separate connection for embedding work.
          </p>
          <p className="mt-2">
            Use <strong>Test Connection</strong> to verify the local login, <strong>Fetch ChatGPT Models</strong> to
            confirm model access, and <strong>Send Test Message</strong> to prove generation for the selected model.
            Claude's routing diagnosis does not have a direct ChatGPT equivalent.
          </p>
        </div>
      </div>
    </div>
  );
}

function ClaudeSubscriptionAuthHelp() {
  return (
    <div className="rounded-xl border border-sky-400/25 bg-sky-400/5 p-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
      <div className="flex items-start gap-2">
        <AlertCircle size="0.8125rem" className="mt-0.5 shrink-0 text-sky-300" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sky-200">
            Routes chat through your local Claude Code login so it bills against your Anthropic subscription instead of
            an API key.
          </p>
          <p className="mt-1 text-sky-200/90">Prerequisites on the De-Koi host:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            {CLAUDE_SUBSCRIPTION_SETUP_STEPS.map((step) => {
              return (
                <li key={step.label}>
                  {"command" in step ? (
                    <>
                      {step.label}:{" "}
                      <code className="rounded bg-[var(--secondary)] px-1 py-0.5 text-[0.625rem]">{step.command}</code>
                    </>
                  ) : (
                    step.label
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-2">
            De-Koi reads the local <code className="rounded bg-[var(--secondary)] px-1 py-0.5">claude</code> session and
            lets the Claude Code tooling choose its endpoint. Embeddings need a separate connection.
          </p>
        </div>
      </div>
    </div>
  );
}

function CodexImagegenAuthHelp() {
  return (
    <div className="rounded-xl border border-sky-400/25 bg-sky-400/5 p-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
      <div className="flex items-start gap-2">
        <AlertCircle size="0.8125rem" className="mt-0.5 shrink-0 text-sky-300" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sky-200">
            Generates images through the Codex CLI on the De-Koi server, then imports the generated file back into the
            gallery. This uses your logged-in Codex subscription instead of an image API key.
          </p>
          <p className="mt-1 text-sky-200/90">Prerequisites on the De-Koi server:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            {CODEX_IMAGEGEN_SETUP_STEPS.map((step) => {
              return (
                <li key={step.label}>
                  {"command" in step ? (
                    <>
                      {step.label}:{" "}
                      <code className="rounded bg-[var(--secondary)] px-1 py-0.5 text-[0.625rem]">{step.command}</code>
                    </>
                  ) : (
                    step.label
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-2">
            For Pi Docker installs, update to a De-Koi server image that includes Codex CLI, run{" "}
            <code className="rounded bg-[var(--secondary)] px-1 py-0.5">codex login</code> as the Pi user, and keep{" "}
            <code className="rounded bg-[var(--secondary)] px-1 py-0.5">CODEX_HOME=/root/.codex</code> mounted from the
            host Codex directory.
          </p>
        </div>
      </div>
    </div>
  );
}
function TestResultCard({
  label,
  success,
  warning = false,
  latencyMs,
  children,
}: {
  label: string;
  success: boolean;
  warning?: boolean;
  latencyMs: number;
  children: React.ReactNode;
}) {
  const tone = warning ? "warning" : success ? "success" : "error";
  const isSuccess = tone === "success";
  const isWarning = tone === "warning";
  const statusLabel = isWarning ? "Warning" : isSuccess ? "Success" : "Failed";

  return (
    <div
      className={cn(
        "rounded-lg border p-3",
        isWarning
          ? "border-amber-400/25 bg-amber-400/5"
          : isSuccess
            ? "border-emerald-400/20 bg-emerald-400/5"
            : "border-[var(--destructive)]/20 bg-[var(--destructive)]/5",
      )}
    >
      <div className="flex items-center gap-2 text-xs font-medium">
        {isSuccess ? (
          <Check size="0.8125rem" className="text-emerald-400" />
        ) : (
          <AlertCircle size="0.8125rem" className={isWarning ? "text-amber-300" : "text-[var(--destructive)]"} />
        )}
        <span className={isWarning ? "text-amber-300" : isSuccess ? "text-emerald-400" : "text-[var(--destructive)]"}>
          {label}: {statusLabel}
        </span>
        <span className="ml-auto text-[0.625rem] text-[var(--muted-foreground)]">{latencyMs}ms</span>
      </div>
      <div className="mt-1 text-[0.6875rem] text-[var(--foreground)]">{children}</div>
    </div>
  );
}

function ImageGenerationDefaultsPanel({
  service,
  value,
  expanded,
  onExpandedChange,
  onChange,
  onReset,
}: {
  service: ImageDefaultsService;
  value: ImageGenerationDefaultsProfile;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (next: ImageGenerationDefaultsProfile) => void;
  onReset: () => void;
}) {
  const updateSeed = (seed: number) => {
    onChange({ ...value, seed });
  };

  const updateStyleProfileId = (styleProfileId: string) => {
    onChange({ ...value, styleProfileId: styleProfileId.trim() || null });
  };

  const updatePromptWording = (promptWording: string) => {
    const { promptWording: _previous, ...rest } = value;
    onChange(promptWording === "tags" || promptWording === "descriptive" ? { ...rest, promptWording } : rest);
  };

  const automatic1111 = value.automatic1111 ?? createDefaultImageGenerationProfile("automatic1111").automatic1111!;
  const comfyui = value.comfyui ?? createDefaultImageGenerationProfile("comfyui").comfyui!;
  const novelai = value.novelai ?? createDefaultImageGenerationProfile("novelai").novelai!;

  const updateAutomatic1111 = (patch: Partial<typeof automatic1111>) => {
    onChange({
      ...value,
      service: "automatic1111",
      automatic1111: { ...automatic1111, ...patch },
    });
  };

  const updateComfyUi = (patch: Partial<typeof comfyui>) => {
    onChange({
      ...value,
      service: "comfyui",
      comfyui: { ...comfyui, ...patch },
    });
  };

  const updateNovelAi = (patch: Partial<typeof novelai>) => {
    onChange({
      ...value,
      service: "novelai",
      novelai: { ...novelai, ...patch },
    });
  };

  return (
    <FieldGroup
      label="Local Image Defaults"
      icon={<SlidersHorizontal size="0.875rem" className="text-sky-400" />}
      help="Connection-scoped defaults for local Stable Diffusion backends. These only apply when this image generation connection is selected for a generation."
    >
      <div className="rounded-xl bg-[var(--secondary)]/40 ring-1 ring-[var(--border)]">
        <button
          type="button"
          onClick={() => onExpandedChange(!expanded)}
          className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--accent)]"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--foreground)]">
              {service === "comfyui"
                ? "ComfyUI generation setup"
                : service === "novelai"
                  ? "NovelAI generation setup"
                  : "AUTOMATIC1111 / Forge setup"}
            </div>
            <p className="mt-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
              Prompt prefixes, sampler, scheduler, steps, guidance, seed, clip skip, and denoise.
            </p>
          </div>
          <ChevronDown
            size="0.875rem"
            className={cn("shrink-0 text-[var(--muted-foreground)] transition-transform", expanded && "rotate-180")}
          />
        </button>

        {expanded && (
          <div className="space-y-4 border-t border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[0.625rem] text-[var(--muted-foreground)]">
                Seed -1 keeps generation random. Any non-negative seed is reused exactly for this connection.
              </p>
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--card)] px-2.5 py-1.5 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <RotateCcw size="0.6875rem" />
                Reset
              </button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <NumberSetting label="Seed" value={value.seed} min={-1} max={4_294_967_295} onCommit={updateSeed} />
              <InlineTextSetting
                label="Style Profile ID"
                value={value.styleProfileId ?? ""}
                onChange={updateStyleProfileId}
                placeholder="Global default"
              />
              <label className="block">
                <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                  Selfie prompt wording
                </span>
                <select
                  value={value.promptWording ?? ""}
                  onChange={(event) => updatePromptWording(event.target.value)}
                  className="mt-1 w-full rounded-lg bg-[var(--card)] px-3 py-2 text-xs ring-1 ring-[var(--border)] focus:outline-none focus:ring-sky-400/50"
                >
                  <option value="">Use the app setting</option>
                  <option value="tags">Tags (anime / Illustrious / Pony models)</option>
                  <option value="descriptive">Descriptive sentences</option>
                </select>
                <span className="mt-1 block text-[0.625rem] text-[var(--muted-foreground)]">
                  Tag-trained models draw long sentences as text in the picture.
                </span>
              </label>
              {service === "automatic1111" ? (
                <>
                  <NumberSetting
                    label="Steps"
                    value={automatic1111.steps}
                    min={1}
                    max={150}
                    onCommit={(steps) => updateAutomatic1111({ steps })}
                  />
                  <NumberSetting
                    label="CFG Scale"
                    value={automatic1111.cfgScale}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(cfgScale) => updateAutomatic1111({ cfgScale })}
                  />
                  <NumberSetting
                    label="Clip Skip"
                    value={automatic1111.clipSkip ?? 0}
                    min={0}
                    max={12}
                    onCommit={(clipSkip) => updateAutomatic1111({ clipSkip: clipSkip > 0 ? clipSkip : null })}
                  />
                  <NumberSetting
                    label="Img2Img Denoise"
                    value={automatic1111.denoisingStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(denoisingStrength) => updateAutomatic1111({ denoisingStrength })}
                  />
                </>
              ) : service === "comfyui" ? (
                <>
                  <NumberSetting
                    label="Steps"
                    value={comfyui.steps}
                    min={1}
                    max={150}
                    onCommit={(steps) => updateComfyUi({ steps })}
                  />
                  <NumberSetting
                    label="CFG Scale"
                    value={comfyui.cfgScale}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(cfgScale) => updateComfyUi({ cfgScale })}
                  />
                  <NumberSetting
                    label="Denoise"
                    value={comfyui.denoisingStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(denoisingStrength) => updateComfyUi({ denoisingStrength })}
                  />
                  <NumberSetting
                    label="Clip Skip"
                    value={comfyui.clipSkip ?? 0}
                    min={0}
                    max={12}
                    onCommit={(clipSkip) => updateComfyUi({ clipSkip: clipSkip > 0 ? clipSkip : null })}
                  />
                </>
              ) : (
                <>
                  <NumberSetting
                    label="Steps"
                    value={novelai.steps}
                    min={1}
                    max={150}
                    onCommit={(steps) => updateNovelAi({ steps })}
                  />
                  <NumberSetting
                    label="Prompt Guidance"
                    value={novelai.promptGuidance}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(promptGuidance) => updateNovelAi({ promptGuidance })}
                  />
                  <NumberSetting
                    label="Guidance Rescale"
                    value={novelai.promptGuidanceRescale}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(promptGuidanceRescale) => updateNovelAi({ promptGuidanceRescale })}
                  />
                  <NumberSetting
                    label="UC Preset"
                    value={novelai.undesiredContentPreset}
                    min={0}
                    max={4}
                    onCommit={(undesiredContentPreset) => updateNovelAi({ undesiredContentPreset })}
                  />
                  <NumberSetting
                    label="Reference Strength"
                    value={novelai.referenceStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(referenceStrength) => updateNovelAi({ referenceStrength })}
                  />
                  <NumberSetting
                    label="Reference Fidelity"
                    value={novelai.referenceFidelity}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(referenceFidelity) => updateNovelAi({ referenceFidelity })}
                  />
                </>
              )}
            </div>

            {service === "automatic1111" ? (
              <>
                <TextSetting
                  label="Prompt Prefix"
                  value={automatic1111.promptPrefix}
                  onChange={(promptPrefix) => updateAutomatic1111({ promptPrefix })}
                  placeholder="e.g. masterpiece, high quality"
                />
                <TextSetting
                  label="Negative Prefix"
                  value={automatic1111.negativePromptPrefix}
                  onChange={(negativePromptPrefix) => updateAutomatic1111({ negativePromptPrefix })}
                  placeholder="e.g. low quality, blurry"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChoiceSetting
                    label="Sampler"
                    value={automatic1111.sampler}
                    options={SD_WEBUI_SAMPLER_OPTIONS}
                    onChange={(sampler) => updateAutomatic1111({ sampler })}
                  />
                  <ChoiceSetting
                    label="Scheduler"
                    value={automatic1111.scheduler}
                    options={SD_WEBUI_SCHEDULER_OPTIONS}
                    onChange={(scheduler) => updateAutomatic1111({ scheduler })}
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-[var(--card)] px-3 py-2 ring-1 ring-[var(--border)]">
                  <input
                    type="checkbox"
                    checked={automatic1111.restoreFaces}
                    onChange={(event) => updateAutomatic1111({ restoreFaces: event.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span className="text-xs text-[var(--foreground)]">Restore faces</span>
                </label>
              </>
            ) : service === "comfyui" ? (
              <>
                <TextSetting
                  label="Prompt Prefix"
                  value={comfyui.promptPrefix}
                  onChange={(promptPrefix) => updateComfyUi({ promptPrefix })}
                  placeholder="e.g. masterpiece, high quality"
                />
                <TextSetting
                  label="Negative Prefix"
                  value={comfyui.negativePromptPrefix}
                  onChange={(negativePromptPrefix) => updateComfyUi({ negativePromptPrefix })}
                  placeholder="e.g. low quality, blurry"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChoiceSetting
                    label="Sampler"
                    value={comfyui.sampler}
                    options={COMFYUI_SAMPLER_OPTIONS}
                    onChange={(sampler) => updateComfyUi({ sampler })}
                  />
                  <ChoiceSetting
                    label="Scheduler"
                    value={comfyui.scheduler}
                    options={COMFYUI_SCHEDULER_OPTIONS}
                    onChange={(scheduler) => updateComfyUi({ scheduler })}
                  />
                </div>
                <p className="text-[0.5625rem] text-[var(--muted-foreground)]">
                  Custom ComfyUI workflows can use %steps%, %cfg%, %sampler%, %scheduler%, %denoise%, and %clip_skip%
                  placeholders, plus %reference_image%, %reference_image_name%, and indexed reference filenames such as
                  %reference_image_name_02%.
                </p>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-[var(--card)] px-3 py-2 ring-1 ring-[var(--border)]">
                  <input
                    type="checkbox"
                    checked={comfyui.uploadPlaceholderOnMissingReference}
                    onChange={(event) => updateComfyUi({ uploadPlaceholderOnMissingReference: event.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                  <span className="text-xs text-[var(--foreground)]">Upload placeholder reference when missing</span>
                </label>
              </>
            ) : (
              <>
                <TextSetting
                  label="Prompt Prefix"
                  value={novelai.promptPrefix}
                  onChange={(promptPrefix) => updateNovelAi({ promptPrefix })}
                  placeholder="e.g. masterpiece, best quality"
                />
                <TextSetting
                  label="Negative Prefix"
                  value={novelai.negativePromptPrefix}
                  onChange={(negativePromptPrefix) => updateNovelAi({ negativePromptPrefix })}
                  placeholder="e.g. low quality, blurry"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <ChoiceSetting
                    label="Sampler"
                    value={novelai.sampler}
                    options={NOVELAI_SAMPLER_OPTIONS}
                    onChange={(sampler) => updateNovelAi({ sampler })}
                  />
                  <ChoiceSetting
                    label="Noise Schedule"
                    value={novelai.noiseSchedule}
                    options={NOVELAI_NOISE_SCHEDULE_OPTIONS}
                    onChange={(noiseSchedule) => updateNovelAi({ noiseSchedule })}
                  />
                </div>
                <p className="text-[0.5625rem] text-[var(--muted-foreground)]">
                  These values are sent with native NovelAI requests and embedded in generated PNG metadata for
                  troubleshooting.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </FieldGroup>
  );
}

function InlineTextSetting({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg bg-[var(--card)] px-3 py-2 text-xs ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:ring-sky-400/50"
      />
    </label>
  );
}

function TextSetting({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        placeholder={placeholder}
        className="mt-1 w-full resize-y rounded-lg bg-[var(--card)] px-3 py-2 text-xs ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:ring-sky-400/50"
      />
    </label>
  );
}

function ChoiceSetting({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const listId = `image-default-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <label className="block">
      <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">{label}</span>
      <input
        list={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg bg-[var(--card)] px-3 py-2 text-xs ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/60 focus:outline-none focus:ring-sky-400/50"
        placeholder="Backend default"
      />
      <datalist id={listId}>
        {options.map((option) => (
          <option key={`${label}-${option.value}`} value={option.value}>
            {option.label}
          </option>
        ))}
      </datalist>
    </label>
  );
}

function NumberSetting({
  label,
  value,
  min,
  max,
  integer = true,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  integer?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, integer ? Math.trunc(parsed) : parsed));
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <label className="block">
      <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">{label}</span>
      <input
        value={draft}
        type="number"
        min={min}
        max={max}
        step={integer ? 1 : 0.05}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        className="mt-1 w-full rounded-lg bg-[var(--card)] px-3 py-2 text-xs ring-1 ring-[var(--border)] focus:outline-none focus:ring-sky-400/50"
      />
    </label>
  );
}

function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(0)}K`;
  return String(tokens);
}

function getStoredImageGenerationDefaults(
  raw: unknown,
  service: ImageDefaultsService,
): ImageGenerationDefaultsProfile | null {
  const root = parseDefaultParametersRoot(raw);
  if (!root[IMAGE_DEFAULTS_STORAGE_KEY]) return null;
  return normalizeImageGenerationProfile(root[IMAGE_DEFAULTS_STORAGE_KEY], service).profile;
}

function buildImageDefaultParameters(
  raw: unknown,
  imageDefaults: ImageGenerationDefaultsProfile | null,
): Record<string, unknown> | null {
  const root = parseDefaultParametersRoot(raw);
  if (imageDefaults) {
    root[IMAGE_DEFAULTS_STORAGE_KEY] = imageDefaults;
  } else {
    delete root[IMAGE_DEFAULTS_STORAGE_KEY];
  }
  return Object.keys(root).length > 0 ? root : null;
}

function parseDefaultParametersRoot(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  let parsed: unknown = raw;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return {};
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? { ...(parsed as Record<string, unknown>) }
    : {};
}
