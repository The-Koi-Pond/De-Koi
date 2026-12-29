import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
  IMAGE_DEFAULTS_STORAGE_KEY,
  createDefaultImageGenerationProfile,
  imageSourceToDefaultsService,
  sanitizeImageGenerationProfile,
} from "../../../../../engine/contracts/constants/image-generation-defaults";
import { IMAGE_GENERATION_SOURCES, MODEL_LISTS } from "../../../../../engine/contracts/constants/model-lists";
import { PROVIDERS, isTauriRuntimeProvider } from "../../../../../engine/contracts/constants/providers";
import type { APIProvider } from "../../../../../engine/contracts/types/connection";
import { reasoningEffortSentAs } from "../../../../../engine/generation/provider-visible-parameters";
import { parseRecord } from "../../../../../engine/generation/runtime-records";
import { DraftNumberInput } from "../../../../../shared/components/ui/DraftNumberInput";
import {
  GenerationParametersFields,
  serviceTierOptionsForProvider,
} from "../../../../../shared/components/ui/generation-parameters";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useSetupJourneyStore } from "../../../../../shared/stores/setup-journey.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  isSyntheticConnection,
  useConnection,
  useConnections,
  useDeleteConnection,
  useDiagnoseClaudeSubscription,
  useFetchModels,
  useSaveConnectionDefaults,
  useTestConnection,
  useTestImageGeneration,
  useTestMessage,
  useUpdateConnection,
  type ClaudeSubscriptionDiagnosis,
  type ConnectionTestResult,
} from "../../../../catalog/connections";
import { usePresets } from "../../../../catalog/presets";
import { restoreSetupJourneyFocus } from "../../../onboarding/shell";
import { connectionApiKeyHint } from "../../lib/connection-api-key-hint";
import type { ConnectionModelMetadata } from "../../lib/connection-model-selection";
import { OpenRouterLoginCard } from "../OpenRouterLoginCard";
import {
  connectionDeleteBlockFromError,
  formatConnectionDeleteBlockMessage,
  formatConnectionForceDeleteFailureMessage,
} from "../connection-delete-block";
import { ComfyWorkflowSection } from "./ComfyWorkflowSection";
import { ConnectionEditorHeader } from "./ConnectionEditorHeader";
import { ConnectionTestsSection, type ImageTestState, type MessageTestState } from "./ConnectionTestsSection";
import { ImageGenerationDefaultsPanel } from "./ImageGenerationDefaultsPanel";
import { LocalAuthHelpCards } from "./LocalAuthHelpCards";
import { ModelPickerField } from "./ModelPickerField";
import {
  API_KEY_EXTERNAL_LINKS,
  clampInt,
  formatTokenCount,
  getLocalAuthFlags,
  hydrateConnectionDraft,
  isLocalAuthProviderRecord,
  isWindowsEmbeddedRuntime,
  type ConnectionDraft,
} from "./connection-editor-helpers";

const INPUT_CLASS =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-60";

export function ConnectionEditor() {
  const connectionDetailId = useUIStore((state) => state.connectionDetailId);
  const closeConnectionDetail = useUIStore((state) => state.closeConnectionDetail);
  const closeRightPanel = useUIStore((state) => state.closeRightPanel);
  const setEditorDirty = useUIStore((state) => state.setEditorDirty);

  const setupIntent = useSetupJourneyStore((state) => state.intent);
  const markConnectionTested = useSetupJourneyStore((state) => state.markConnectionTested);
  const markConnectionSavedWithoutTest = useSetupJourneyStore((state) => state.markConnectionSavedWithoutTest);

  const { data: conn, isLoading } = useConnection(connectionDetailId);
  const { data: allConnections } = useConnections();
  const { data: presets } = usePresets();

  const updateConnection = useUpdateConnection();
  const saveConnectionDefaults = useSaveConnectionDefaults();
  const deleteConnection = useDeleteConnection();
  const fetchModels = useFetchModels();
  const testConnection = useTestConnection();
  const testMessage = useTestMessage();
  const testImageGeneration = useTestImageGeneration();
  const diagnoseClaude = useDiagnoseClaudeSubscription();

  const [draft, setDraft] = useState<ConnectionDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showUnsavedBanner, setShowUnsavedBanner] = useState(false);
  const [offerTestAfterSave, setOfferTestAfterSave] = useState(false);
  const [showProviderPicker, setShowProviderPicker] = useState(false);

  const [remoteModels, setRemoteModels] = useState<ConnectionModelMetadata[]>([]);
  const [fetchMessage, setFetchMessage] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [testConnectionResult, setTestConnectionResult] = useState<ConnectionTestResult | null>(null);
  const [testMessageResult, setTestMessageResult] = useState<MessageTestState | null>(null);
  const [testImageResult, setTestImageResult] = useState<ImageTestState | null>(null);
  const [diagnoseResult, setDiagnoseResult] = useState<(ClaudeSubscriptionDiagnosis & { error?: string }) | null>(null);

  const savedFlashTimerRef = useRef<number | null>(null);
  const lastHydratedConnRef = useRef<string | null>(null);
  const hydratedConnIdRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const connectionDetailIdRef = useRef<string | null>(connectionDetailId);
  connectionDetailIdRef.current = connectionDetailId;

  useEffect(() => {
    setEditorDirty(dirty);
    return () => setEditorDirty(false);
  }, [dirty, setEditorDirty]);

  useEffect(() => {
    setOfferTestAfterSave(false);
    setShowProviderPicker(false);
    setShowUnsavedBanner(false);
    setRemoteModels([]);
    setFetchMessage(null);
    setFetchError(null);
    setTestConnectionResult(null);
    setTestMessageResult(null);
    setTestImageResult(null);
    setDiagnoseResult(null);
  }, [connectionDetailId]);

  useEffect(() => {
    if (!conn) {
      lastHydratedConnRef.current = null;
      hydratedConnIdRef.current = null;
      return;
    }
    const connSignature = JSON.stringify(conn);
    const connId = typeof conn.id === "string" ? conn.id : null;
    const sameConnection = hydratedConnIdRef.current === connId;
    if (sameConnection && (lastHydratedConnRef.current === connSignature || dirtyRef.current)) return;
    lastHydratedConnRef.current = connSignature;
    hydratedConnIdRef.current = connId;
    setDraft(hydrateConnectionDraft(conn));
    setDirty(false);
    setSaveError(null);
    if (!sameConnection) {
      setTestConnectionResult(null);
      setTestMessageResult(null);
      setTestImageResult(null);
      setDiagnoseResult(null);
    }
  }, [conn]);

  useEffect(
    () => () => {
      if (savedFlashTimerRef.current !== null) {
        window.clearTimeout(savedFlashTimerRef.current);
      }
    },
    [],
  );

  const patchDraft = useCallback((patch: Partial<ConnectionDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
    setSaveError(null);
  }, []);

  const selectedImageService = draft ? draft.imageService || draft.imageGenerationSource : "";
  const localAuth = useMemo(
    () => (draft ? getLocalAuthFlags(draft.provider, selectedImageService) : getLocalAuthFlags("openai", "")),
    [draft, selectedImageService],
  );

  const eligibleEmbeddingConnections = useMemo(() => {
    const list = (allConnections ?? []) as Array<Record<string, unknown> & { id: string; synthetic?: boolean }>;
    return list.filter((item) => {
      if (!item.id || item.id === connectionDetailId) return false;
      if (isSyntheticConnection(item)) return false;
      const itemProvider = typeof item.provider === "string" ? item.provider : "";
      if (itemProvider === "image_generation") return false;
      const itemImageService = typeof item.imageService === "string" ? item.imageService : null;
      if (isLocalAuthProviderRecord(itemProvider, itemImageService)) return false;
      return true;
    });
  }, [allConnections, connectionDetailId]);

  // Clear stale/ineligible embeddingConnectionId when using a local-auth provider.
  useEffect(() => {
    if (!draft || !localAuth.usesLocalAuthProvider || !draft.embeddingConnectionId) return;
    const stillValid = eligibleEmbeddingConnections.some((item) => item.id === draft.embeddingConnectionId);
    if (!stillValid) {
      setDraft((prev) => (prev ? { ...prev, embeddingConnectionId: "" } : prev));
      setDirty(true);
    }
  }, [draft, eligibleEmbeddingConnections, localAuth.usesLocalAuthProvider]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!connectionDetailId || !draft) return false;
    setSaveError(null);

    const flags = getLocalAuthFlags(draft.provider, draft.imageService || draft.imageGenerationSource);
    const payload: Record<string, unknown> = {
      name: draft.name.trim() || PROVIDERS[draft.provider]?.name || draft.provider,
      provider: draft.provider,
      baseUrl: flags.usesLocalAuthProvider ? "" : draft.baseUrl.trim(),
      model: draft.model.trim(),
      maxContext: clampInt(draft.maxContext, 128000, 0, 10_000_000),
      maxParallelJobs: clampInt(draft.maxParallelJobs, 1, 1, 16),
      enableCaching: draft.enableCaching,
      cachingAtDepth: clampInt(draft.cachingAtDepth, 5, 0, 100),
      claudeFastMode: draft.claudeFastMode,
      isDefault: draft.isDefault,
      defaultForAgents: draft.defaultForAgents,
      embeddingModel: flags.usesLocalAuthProvider ? null : draft.embeddingModel.trim() || null,
      embeddingBaseUrl: flags.usesLocalAuthProvider ? null : draft.embeddingBaseUrl.trim() || null,
      embeddingConnectionId: draft.embeddingConnectionId || null,
      promptPresetId: draft.promptPresetId || null,
      openrouterProvider: draft.provider === "openrouter" ? draft.openrouterProvider.trim() || null : null,
      imageGenerationSource: draft.provider === "image_generation" ? draft.imageGenerationSource || null : null,
      imageService: draft.provider === "image_generation" ? draft.imageService || null : null,
      comfyuiWorkflow:
        draft.provider === "image_generation" &&
        (selectedImageService === "comfyui" || selectedImageService === "runpod_comfyui")
          ? draft.comfyuiWorkflow || null
          : null,
      imageEndpointId:
        draft.provider === "image_generation" && selectedImageService === "runpod_comfyui"
          ? draft.imageEndpointId.trim() || null
          : null,
      maxTokensOverride: draft.maxTokensOverride && draft.maxTokensOverride > 0 ? draft.maxTokensOverride : null,
      useOwnSamplingSettings: draft.useOwnSamplingSettings,
    };

    if (flags.usesLocalAuthProvider) {
      payload.apiKey = "";
    } else if (draft.apiKey.trim()) {
      payload.apiKey = draft.apiKey.trim();
    }

    try {
      await updateConnection.mutateAsync({ id: connectionDetailId, ...payload });

      if (draft.provider === "image_generation") {
        const defaultsService = imageSourceToDefaultsService(draft.imageService || draft.imageGenerationSource);
        if (defaultsService && draft.imageDefaultsProfile) {
          const existingRecord = parseRecord(conn?.defaultParameters);
          const sanitized = sanitizeImageGenerationProfile(draft.imageDefaultsProfile, defaultsService);
          await saveConnectionDefaults.mutateAsync({
            id: connectionDetailId,
            params: { ...existingRecord, [IMAGE_DEFAULTS_STORAGE_KEY]: sanitized },
          });
        }
      } else {
        await saveConnectionDefaults.mutateAsync({
          id: connectionDetailId,
          params: draft.defaultParametersEnabled
            ? (draft.defaultParameters as unknown as Record<string, unknown>)
            : null,
        });
      }

      setDraft((prev) => (prev ? { ...prev, apiKey: "" } : prev));
      setDirty(false);
      setShowUnsavedBanner(false);
      setJustSaved(true);
      if (savedFlashTimerRef.current !== null) window.clearTimeout(savedFlashTimerRef.current);
      savedFlashTimerRef.current = window.setTimeout(() => setJustSaved(false), 1500);

      if (!flags.showsConnectionTest && setupIntent && !setupIntent.completed) {
        markConnectionSavedWithoutTest(connectionDetailId);
        closeConnectionDetail();
        closeRightPanel();
        restoreSetupJourneyFocus("connection");
      } else if (flags.showsConnectionTest && draft.provider !== "image_generation") {
        setOfferTestAfterSave(true);
      }
      return true;
    } catch (error) {
      setSaveError(toUserMessage(error, { fallback: "Couldn't save connection changes." }));
      return false;
    }
  }, [
    closeConnectionDetail,
    closeRightPanel,
    conn?.defaultParameters,
    connectionDetailId,
    draft,
    markConnectionSavedWithoutTest,
    saveConnectionDefaults,
    selectedImageService,
    setupIntent,
    updateConnection,
  ]);

  const ensureSaved = useCallback(async (): Promise<boolean> => {
    if (!dirty) return true;
    return handleSave();
  }, [dirty, handleSave]);

  const handleSelectProvider = (nextProvider: APIProvider) => {
    const info = PROVIDERS[nextProvider];
    const clearKey =
      nextProvider === "openai_chatgpt" || nextProvider === "claude_subscription" || nextProvider === "google_ai_plan";
    const clearEmbeddingFields = nextProvider === "openai_chatgpt" || nextProvider === "google_ai_plan";
    const xaiFirst = nextProvider === "xai" ? MODEL_LISTS.xai?.[0] : undefined;

    patchDraft({
      provider: nextProvider,
      baseUrl: info?.defaultBaseUrl ?? "",
      apiKey: clearKey ? "" : (draft?.apiKey ?? ""),
      ...(clearEmbeddingFields ? { embeddingModel: "", embeddingBaseUrl: "" } : {}),
      model: nextProvider === "xai" ? (xaiFirst?.id ?? "grok-4.3") : "",
      ...(nextProvider === "xai" && xaiFirst?.context ? { maxContext: xaiFirst.context } : {}),
    });
    setShowProviderPicker(false);
    setRemoteModels([]);
    setFetchMessage(null);
    setFetchError(null);
  };

  const handleSelectImageSource = (sourceId: string) => {
    if (!draft) return;
    const prevSource = IMAGE_GENERATION_SOURCES.find((src) => src.id === selectedImageService);
    const nextSource = IMAGE_GENERATION_SOURCES.find((src) => src.id === sourceId);
    const shouldSeedBaseUrl = !draft.baseUrl.trim() || draft.baseUrl.trim() === (prevSource?.defaultBaseUrl ?? "");
    const nextDefaultsService = imageSourceToDefaultsService(sourceId);

    patchDraft({
      imageGenerationSource: sourceId,
      imageService: sourceId,
      ...(sourceId === "codex_subscription" ? { model: "codex_subscription" } : {}),
      ...(shouldSeedBaseUrl && nextSource ? { baseUrl: nextSource.defaultBaseUrl } : {}),
      imageDefaultsProfile: nextDefaultsService
        ? draft.imageDefaultsProfile?.service === nextDefaultsService
          ? draft.imageDefaultsProfile
          : createDefaultImageGenerationProfile(nextDefaultsService)
        : null,
    });
  };

  const handleFetchModels = async () => {
    if (!connectionDetailId) return;
    const targetId = connectionDetailId;
    setFetchError(null);
    setFetchMessage(null);
    if (!(await ensureSaved())) return;
    if (connectionDetailIdRef.current !== targetId) return;

    fetchModels.mutate(targetId, {
      onSuccess: (data) => {
        if (connectionDetailIdRef.current !== targetId) return;
        const list: ConnectionModelMetadata[] = (data?.models ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          context: item.context ?? null,
          maxOutput: item.maxOutput ?? null,
          fallback: item.fallback,
        }));
        setRemoteModels(list);
        if (data?.providerError) {
          setFetchMessage(data.providerError);
        } else if (data?.fallback) {
          setFetchMessage(`Loaded ${list.length} fallback models.`);
        } else {
          setFetchMessage(`Fetched ${list.length} models from provider.`);
        }
      },
      onError: (error) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setFetchError(toUserMessage(error, { fallback: "Couldn't fetch models from provider." }));
      },
    });
  };

  const handleTestConnection = async () => {
    if (!connectionDetailId) return;
    const targetId = connectionDetailId;
    if (!(await ensureSaved())) return;
    if (connectionDetailIdRef.current !== targetId) return;
    setTestConnectionResult(null);
    testConnection.mutate(targetId, {
      onSuccess: (result) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestConnectionResult(result);
        if (result.success && setupIntent && !setupIntent.completed) {
          markConnectionTested(targetId);
          closeConnectionDetail();
          closeRightPanel();
          restoreSetupJourneyFocus("connection");
        }
      },
      onError: (error) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestConnectionResult({
          success: false,
          message: toUserMessage(error, { fallback: "Connection test failed." }),
          latencyMs: 0,
        });
      },
    });
  };

  const handleTestMessage = async () => {
    if (!connectionDetailId) return;
    const targetId = connectionDetailId;
    if (!(await ensureSaved())) return;
    if (connectionDetailIdRef.current !== targetId) return;
    setTestMessageResult(null);
    testMessage.mutate(targetId, {
      onSuccess: (result) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestMessageResult({
          success: result.success,
          response: result.response,
          latencyMs: result.latencyMs,
        });
      },
      onError: (error) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestMessageResult({
          success: false,
          error: toUserMessage(error, { fallback: "Test message failed." }),
        });
      },
    });
  };

  const handleTestImage = async () => {
    if (!connectionDetailId) return;
    const targetId = connectionDetailId;
    if (!(await ensureSaved())) return;
    if (connectionDetailIdRef.current !== targetId) return;
    setTestImageResult(null);
    testImageGeneration.mutate(targetId, {
      onSuccess: (result) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestImageResult(result);
      },
      onError: (error) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setTestImageResult({
          success: false,
          error: toUserMessage(error, { fallback: "Test image generation failed." }),
        });
      },
    });
  };

  const handleDiagnoseRouting = async () => {
    if (!connectionDetailId) return;
    const targetId = connectionDetailId;
    if (!(await ensureSaved())) return;
    if (connectionDetailIdRef.current !== targetId) return;
    setDiagnoseResult(null);
    diagnoseClaude.mutate(targetId, {
      onSuccess: (result) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setDiagnoseResult(result);
      },
      onError: (error) => {
        if (connectionDetailIdRef.current !== targetId) return;
        setDiagnoseResult({
          success: false,
          requestedModel: draft?.model ?? "",
          modelsBilled: [],
          modelUsageDetail: [],
          fastModeState: null,
          downgraded: false,
          response: "",
          latencyMs: 0,
          error: toUserMessage(error, { fallback: "Couldn't diagnose Claude routing." }),
        });
      },
    });
  };

  const handleDelete = async () => {
    if (!connectionDetailId || !draft) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Connection",
      message: `Delete "${draft.name || "this connection"}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deleteConnection.mutateAsync(connectionDetailId);
      setDirty(false);
      closeConnectionDetail();
    } catch (error) {
      const block = connectionDeleteBlockFromError(error);
      if (!block) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete connection." }));
        return;
      }
      const forceConfirmed = await showConfirmDialog({
        title: "Connection Still Attached",
        message: formatConnectionDeleteBlockMessage(block.chats, 6, block.agents),
        confirmLabel: "Delete anyway",
        cancelLabel: "Keep connection",
        tone: "destructive",
      });
      if (!forceConfirmed) return;
      try {
        await deleteConnection.mutateAsync({ id: connectionDetailId, force: true });
        setDirty(false);
        closeConnectionDetail();
      } catch (forceError) {
        toast.error(formatConnectionForceDeleteFailureMessage(forceError));
      }
    }
  };

  if (!connectionDetailId) return null;

  if (isLoading) {
    return (
      <div className="flex h-full flex-col gap-3 p-6">
        <div className="h-10 animate-pulse rounded-xl bg-[var(--secondary)]/60" />
        <div className="h-32 animate-pulse rounded-xl bg-[var(--secondary)]/60" />
        <div className="h-32 animate-pulse rounded-xl bg-[var(--secondary)]/60" />
      </div>
    );
  }

  if (!conn || !draft) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-[var(--muted-foreground)]">
        Connection not found
      </div>
    );
  }

  const providerDef = PROVIDERS[draft.provider];
  const isImageProvider = draft.provider === "image_generation";
  const hasSavedApiKey = Boolean(conn.hasApiKey);
  const apiKeyHint = connectionApiKeyHint({ localAuth: localAuth.localAuthHint, hasSavedKey: hasSavedApiKey });
  const externalKeyLink = !localAuth.usesLocalAuthProvider ? API_KEY_EXTERNAL_LINKS[draft.provider] : undefined;
  const availableProviders = (Object.entries(PROVIDERS) as [APIProvider, (typeof PROVIDERS)[APIProvider]][]).filter(
    ([key]) => isTauriRuntimeProvider(key) || key === draft.provider,
  );
  const imageDefaultsService = isImageProvider
    ? imageSourceToDefaultsService(draft.imageService || draft.imageGenerationSource)
    : null;
  const isSaving = updateConnection.isPending || saveConnectionDefaults.isPending;

  const baseUrlLockedPlaceholder = localAuth.isClaudeSubscriptionProvider
    ? "Managed by local Claude Code session"
    : localAuth.usesLocalChatGptAuth
      ? "Managed by local Codex ChatGPT session"
      : localAuth.isGoogleAiPlanProvider
        ? "Managed by Google AI Ultra sign-in"
        : localAuth.usesCodexSubscriptionImagegen
          ? "Managed by local Codex CLI"
          : "";

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--background)]">
      <ConnectionEditorHeader
        name={draft.name}
        onNameChange={(name) => patchDraft({ name })}
        dirty={dirty}
        justSaved={justSaved}
        isSaving={isSaving}
        saveError={saveError}
        onDismissSaveError={() => setSaveError(null)}
        showUnsavedBanner={showUnsavedBanner}
        onBack={() => {
          if (dirty) {
            setShowUnsavedBanner(true);
          } else {
            closeConnectionDetail();
          }
        }}
        onKeepEditing={() => setShowUnsavedBanner(false)}
        onDiscard={() => {
          setDirty(false);
          setShowUnsavedBanner(false);
          closeConnectionDetail();
        }}
        onSave={() => void handleSave()}
        onSaveAndClose={async () => {
          const saved = await handleSave();
          if (saved) closeConnectionDetail();
        }}
        onDelete={() => void handleDelete()}
        showPostSaveTestBanner={offerTestAfterSave && !dirty && localAuth.showsConnectionTest && !isImageProvider}
        testConnectionPending={testConnection.isPending}
        testConnectionResult={testConnectionResult}
        onRunPostSaveTest={() => void handleTestConnection()}
        onDismissPostSaveTest={() => setOfferTestAfterSave(false)}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-5 pb-10">
          {/* 1. Connection Name */}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Connection Name</span>
            <input
              type="text"
              value={draft.name}
              onChange={(event) => patchDraft({ name: event.target.value })}
              placeholder="e.g. Claude Sonnet — RP"
              className={INPUT_CLASS}
            />
          </label>

          {/* 2. Provider */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-[var(--foreground)]">Provider</span>
            {!showProviderPicker ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2">
                <span className="text-sm font-medium text-[var(--foreground)]">
                  {providerDef?.name ?? draft.provider}
                </span>
                <button
                  type="button"
                  aria-label="Change provider"
                  onClick={() => setShowProviderPicker(true)}
                  className="rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
                {availableProviders.map(([key, info]) => {
                  const selected = draft.provider === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectProvider(key)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left text-xs font-medium leading-snug transition-colors",
                        selected
                          ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] ring-1 ring-[var(--primary)]"
                          : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--foreground)] hover:bg-[var(--accent)]",
                      )}
                    >
                      {info.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Local-auth help cards */}
          <LocalAuthHelpCards
            isClaudeSubscriptionProvider={localAuth.isClaudeSubscriptionProvider}
            usesLocalChatGptAuth={localAuth.usesLocalChatGptAuth}
            isGoogleAiPlanProvider={localAuth.isGoogleAiPlanProvider}
            usesCodexSubscriptionImagegen={localAuth.usesCodexSubscriptionImagegen}
          />

          {/* 4. API Key */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--foreground)]">API Key</span>
              {externalKeyLink && (
                <a
                  href={externalKeyLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-[var(--primary)] hover:underline"
                >
                  {externalKeyLink.label}
                  <ExternalLink size="0.6875rem" aria-hidden="true" />
                </a>
              )}
            </div>

            {draft.provider === "openrouter" && connectionDetailId && (
              <>
                <OpenRouterLoginCard
                  variant="inline"
                  hasSavedKey={hasSavedApiKey}
                  prepare={async () => {
                    const ok = await ensureSaved();
                    return ok ? connectionDetailId : null;
                  }}
                />
                <p className="text-xs text-[var(--muted-foreground)]">Or paste a key:</p>
              </>
            )}

            <input
              type="password"
              disabled={localAuth.usesLocalAuthProvider}
              value={draft.apiKey}
              onChange={(event) => patchDraft({ apiKey: event.target.value })}
              placeholder={apiKeyHint.placeholder}
              autoComplete="new-password"
              className={INPUT_CLASS}
            />
            <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
              {apiKeyHint.note}
              {draft.provider === "custom"
                ? " Local servers like Ollama or LM Studio usually don't need an API key."
                : ""}
            </p>
          </div>

          {/* 5. Preferred Provider (OpenRouter only) */}
          {draft.provider === "openrouter" && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--foreground)]">Preferred Provider</span>
                <a
                  href="https://openrouter.ai/models"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-[var(--primary)] hover:underline"
                >
                  OpenRouter models
                  <ExternalLink size="0.6875rem" aria-hidden="true" />
                </a>
              </div>
              <input
                type="text"
                value={draft.openrouterProvider}
                onChange={(event) => patchDraft({ openrouterProvider: event.target.value })}
                placeholder="e.g. anthropic, google, together (optional)"
                className={INPUT_CLASS}
              />
            </div>
          )}

          {/* 6. Base URL */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Base URL</span>
            <input
              type="text"
              disabled={localAuth.usesLocalAuthProvider}
              value={localAuth.usesLocalAuthProvider ? "" : draft.baseUrl}
              onChange={(event) => patchDraft({ baseUrl: event.target.value })}
              placeholder={
                localAuth.usesLocalAuthProvider
                  ? baseUrlLockedPlaceholder
                  : providerDef?.defaultBaseUrl || "https://api.example.com/v1"
              }
              spellCheck={false}
              className={cn(INPUT_CLASS, "font-mono text-xs")}
            />
            {localAuth.usesLocalAuthProvider ? (
              <p className="text-[0.6875rem] text-[var(--muted-foreground)]">{baseUrlLockedPlaceholder}.</p>
            ) : (
              <div className="space-y-1 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                {!draft.baseUrl.trim() && providerDef?.defaultBaseUrl && (
                  <p>
                    Leave blank to use the default: <code className="font-mono">{providerDef.defaultBaseUrl}</code>
                  </p>
                )}
                {draft.provider === "custom" && (
                  <p>
                    Examples: Ollama (<code className="font-mono">http://localhost:11434/v1</code>), LM Studio (
                    <code className="font-mono">http://localhost:1234/v1</code>), KoboldCpp (
                    <code className="font-mono">http://localhost:5001/v1</code>).
                  </p>
                )}
                <p>Only enter endpoints you trust — De-Koi sends your prompts and API key to this address.</p>
                {draft.provider === "custom" && isWindowsEmbeddedRuntime() && (
                  <p>
                    On Windows, Windows Defender Firewall may prompt you to allow local network access the first time
                    you connect to a LAN server.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 7. Service (image_generation only) */}
          {isImageProvider && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-[var(--foreground)]">Service</span>
              <div className="grid grid-cols-2 gap-2">
                {IMAGE_GENERATION_SOURCES.map((source) => {
                  const selected = selectedImageService === source.id;
                  return (
                    <button
                      key={source.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectImageSource(source.id)}
                      className={cn(
                        "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors",
                        selected
                          ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] ring-1 ring-[var(--primary)]"
                          : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--foreground)] hover:bg-[var(--accent)]",
                      )}
                    >
                      <span className="text-xs font-medium">{source.name}</span>
                      <span className="mt-0.5 text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                        {source.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 8. RunPod Endpoint ID */}
          {isImageProvider && selectedImageService === "runpod_comfyui" && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[var(--foreground)]">RunPod Endpoint ID</span>
              <input
                type="text"
                value={draft.imageEndpointId}
                onChange={(event) => patchDraft({ imageEndpointId: event.target.value })}
                placeholder="e.g. abc123def456"
                spellCheck={false}
                className={cn(INPUT_CLASS, "font-mono text-xs")}
              />
            </label>
          )}

          {/* 9. Model */}
          <ModelPickerField
            provider={draft.provider}
            model={draft.model}
            remoteModels={remoteModels}
            fetchPending={fetchModels.isPending}
            fetchMessage={fetchMessage}
            fetchError={fetchError}
            onFetchModels={handleFetchModels}
            onSelectModel={({ modelId, maxContext, maxTokensOverride }) => {
              patchDraft({
                model: modelId,
                ...(maxContext !== null ? { maxContext } : {}),
                maxTokensOverride,
              });
            }}
            onManualModelChange={(model) => patchDraft({ model })}
          />

          {/* 10. ComfyUI Workflow */}
          {isImageProvider && (selectedImageService === "comfyui" || selectedImageService === "runpod_comfyui") && (
            <ComfyWorkflowSection
              workflow={draft.comfyuiWorkflow}
              onChange={(comfyuiWorkflow) => patchDraft({ comfyuiWorkflow })}
            />
          )}

          {/* 11. Local Image Defaults */}
          {isImageProvider && imageDefaultsService && draft.imageDefaultsProfile && (
            <ImageGenerationDefaultsPanel
              service={imageDefaultsService}
              profile={draft.imageDefaultsProfile}
              expanded={draft.imageDefaultsExpanded}
              onToggleExpanded={() =>
                setDraft((prev) => (prev ? { ...prev, imageDefaultsExpanded: !prev.imageDefaultsExpanded } : prev))
              }
              onChange={(imageDefaultsProfile) => patchDraft({ imageDefaultsProfile })}
            />
          )}

          {/* 12-16. Non-image generation limits, preset, and profile */}
          {!isImageProvider && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--foreground)]">Max Context Window</span>
                  <DraftNumberInput
                    value={draft.maxContext}
                    min={0}
                    integer
                    onCommit={(maxContext) => patchDraft({ maxContext })}
                    className={INPUT_CLASS}
                  />
                  <span className="text-[0.6875rem] text-[var(--muted-foreground)]">
                    {formatTokenCount(draft.maxContext)} tokens
                  </span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--foreground)]">Max Output Tokens Override</span>
                  <DraftNumberInput
                    value={draft.maxTokensOverride ?? 0}
                    min={0}
                    integer
                    onCommit={(value) => patchDraft({ maxTokensOverride: value > 0 ? value : null })}
                    className={INPUT_CLASS}
                  />
                  <span className="text-[0.6875rem] text-[var(--muted-foreground)]">0 = no override</span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--foreground)]">Max Parallel Agent Jobs</span>
                  <DraftNumberInput
                    value={draft.maxParallelJobs}
                    min={1}
                    max={16}
                    integer
                    onCommit={(maxParallelJobs) => patchDraft({ maxParallelJobs })}
                    className={INPUT_CLASS}
                  />
                  <span className="text-[0.6875rem] text-[var(--muted-foreground)]">1–16 concurrent jobs</span>
                </label>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-[var(--foreground)]">Prompt Preset Override</span>
                <select
                  value={draft.promptPresetId}
                  onChange={(event) => patchDraft({ promptPresetId: event.target.value })}
                  className={INPUT_CLASS}
                >
                  <option value="">Use chat&apos;s prompt preset</option>
                  {(presets ?? []).map((preset: { id: string; name: string }) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3.5">
                <span className="block text-xs font-semibold text-[var(--foreground)]">Generation Profile</span>

                <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={draft.defaultParametersEnabled}
                    onChange={(event) => patchDraft({ defaultParametersEnabled: event.target.checked })}
                    className="rounded border-[var(--border)]"
                  />
                  <span>Custom defaults</span>
                </label>

                {draft.defaultParametersEnabled && (
                  <div className="pt-1">
                    <GenerationParametersFields
                      value={draft.defaultParameters}
                      onChange={(defaultParameters) => patchDraft({ defaultParameters })}
                      serviceTierOptions={serviceTierOptionsForProvider(draft.provider)}
                      reasoningSentAs={(effort) =>
                        reasoningEffortSentAs({ provider: draft.provider, model: draft.model }, effort)
                      }
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={draft.useOwnSamplingSettings}
                    onChange={(event) => patchDraft({ useOwnSamplingSettings: event.target.checked })}
                    className="rounded border-[var(--border)]"
                  />
                  <span>Use my own sampling settings</span>
                </label>
              </div>
            </>
          )}

          {/* 17. Claude Fast Mode */}
          {localAuth.isClaudeSubscriptionProvider && (
            <label className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 px-3.5 py-2.5 text-xs text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={draft.claudeFastMode}
                onChange={(event) => patchDraft({ claudeFastMode: event.target.checked })}
                className="rounded border-[var(--border)]"
              />
              <span>Allow fast mode</span>
            </label>
          )}

          {/* 18. Prompt Caching */}
          {(draft.provider === "anthropic" || draft.provider === "openrouter") && (
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3.5">
              <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={draft.enableCaching}
                  onChange={(event) => patchDraft({ enableCaching: event.target.checked })}
                  className="rounded border-[var(--border)]"
                />
                <span>Enable prompt caching</span>
              </label>

              {draft.provider === "anthropic" && draft.enableCaching && (
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Cache depth (0–100)
                  </span>
                  <DraftNumberInput
                    value={draft.cachingAtDepth}
                    min={0}
                    max={100}
                    integer
                    onCommit={(cachingAtDepth) => patchDraft({ cachingAtDepth })}
                    className={INPUT_CLASS}
                  />
                </label>
              )}
            </div>
          )}

          {/* 19 & 20. Default toggles */}
          <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3.5">
            {!isImageProvider && (
              <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={draft.isDefault}
                  onChange={(event) => patchDraft({ isDefault: event.target.checked })}
                  className="rounded border-[var(--border)]"
                />
                <span>Use as default chat connection</span>
              </label>
            )}

            <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={draft.defaultForAgents}
                onChange={(event) => patchDraft({ defaultForAgents: event.target.checked })}
                className="rounded border-[var(--border)]"
              />
              <span>
                {isImageProvider ? "Use as default Illustrator agent connection" : "Use as default agent connection"}
              </span>
            </label>
          </div>

          {/* 21. Embeddings */}
          {(!isImageProvider || localAuth.usesLocalAuthProvider) && (
            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3.5">
              <span className="block text-xs font-semibold text-[var(--foreground)]">Embeddings</span>

              {localAuth.usesLocalAuthProvider ? (
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-[var(--foreground)]">Embedding Connection</span>
                  <select
                    value={draft.embeddingConnectionId}
                    onChange={(event) => patchDraft({ embeddingConnectionId: event.target.value })}
                    className={INPUT_CLASS}
                  >
                    <option value="">No semantic embeddings</option>
                    {eligibleEmbeddingConnections.map((item) => (
                      <option key={item.id} value={item.id}>
                        {String(item.name ?? item.id)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[var(--foreground)]">Embedding Model</span>
                    <input
                      type="text"
                      value={draft.embeddingModel}
                      onChange={(event) => patchDraft({ embeddingModel: event.target.value })}
                      placeholder="e.g. text-embedding-3-small"
                      className={INPUT_CLASS}
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[var(--foreground)]">Embedding Endpoint URL</span>
                    <input
                      type="text"
                      value={draft.embeddingBaseUrl}
                      onChange={(event) => patchDraft({ embeddingBaseUrl: event.target.value })}
                      placeholder="Optional separate base URL"
                      spellCheck={false}
                      className={cn(INPUT_CLASS, "font-mono text-xs")}
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[var(--foreground)]">Embedding Connection</span>
                    <select
                      value={draft.embeddingConnectionId}
                      onChange={(event) => patchDraft({ embeddingConnectionId: event.target.value })}
                      className={INPUT_CLASS}
                    >
                      <option value="">Same as this connection</option>
                      {eligibleEmbeddingConnections.map((item) => (
                        <option key={item.id} value={item.id}>
                          {String(item.name ?? item.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
          )}

          {/* 22. Connection Tests */}
          <ConnectionTestsSection
            isImageProvider={isImageProvider}
            isClaudeSubscriptionProvider={localAuth.isClaudeSubscriptionProvider}
            showsConnectionTest={localAuth.showsConnectionTest}
            hasModel={Boolean(draft.model.trim())}
            testConnectionPending={testConnection.isPending}
            testMessagePending={testMessage.isPending}
            testImagePending={testImageGeneration.isPending}
            diagnosePending={diagnoseClaude.isPending}
            testConnectionResult={testConnectionResult}
            testMessageResult={testMessageResult}
            testImageResult={testImageResult}
            diagnoseResult={diagnoseResult}
            onTestConnection={() => void handleTestConnection()}
            onTestMessage={() => void handleTestMessage()}
            onTestImage={() => void handleTestImage()}
            onDiagnoseRouting={() => void handleDiagnoseRouting()}
          />
        </div>
      </div>
    </div>
  );
}
