import { Loader2, RotateCcw, Save, Sliders } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import type { Chat, ChatMode } from "../../../../../../engine/contracts/types/chat";
import { reasoningEffortSentAs } from "../../../../../../engine/generation/provider-visible-parameters";
import {
  connectionUsesOwnSamplingSettings,
  inheritedGenerationParameterLayers,
  resolveRecommendedGenerationProfile,
} from "../../../../../../engine/generation/recommended-generation-profile";
import {
  CHAT_PARAMETER_DEFAULTS,
  EDITABLE_GENERATION_PARAMETER_KEYS,
  GenerationParametersFields,
  getEditableGenerationParameterOverrides,
  getEditableGenerationParameters,
  parseEditableGenerationParameters,
  parseGenerationParameterRecord,
  ROLEPLAY_PARAMETER_DEFAULTS,
  serviceTierOptionsForProvider,
  type EditableGenerationParameters,
} from "../../../../../../shared/components/ui/generation-parameters";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { cn } from "../../../../../../shared/lib/utils";
import type { useUpdateChatMetadata } from "../../../../../catalog/chats/index";
import {
  isSyntheticConnection,
  useSaveConnectionDefaults,
  type ConnectionSummary,
} from "../../../../../catalog/connections/index";
import { ChatSettingsSectionHeader } from "./ChatSettingsSections";

const EDITABLE_KEY_SET = new Set<string>(EDITABLE_GENERATION_PARAMETER_KEYS);

function extractNonEditableParameters(raw: unknown): Record<string, unknown> {
  const record = parseGenerationParameterRecord(raw);
  if (!record) return {};
  const retained: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!EDITABLE_KEY_SET.has(key)) retained[key] = value;
  }
  return retained;
}

interface AdvancedParametersSectionProps {
  chat: Chat;
  metadata: Record<string, unknown>;
  updateMeta: ReturnType<typeof useUpdateChatMetadata>;
  mode: ChatMode;
  connectionId: string | null;
  connections: ConnectionSummary[];
  promptPresetParameters?: unknown;
  inheritedGenerationParametersPending?: boolean;
}

export function AdvancedParametersSection({
  chat,
  metadata,
  updateMeta,
  mode,
  connectionId,
  connections,
  promptPresetParameters,
  inheritedGenerationParametersPending = false,
}: AdvancedParametersSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const saveConnectionDefaults = useSaveConnectionDefaults();

  const activeConnection = useMemo(
    () => (connectionId && connectionId !== "random" ? (connections.find((c) => c.id === connectionId) ?? null) : null),
    [connectionId, connections],
  );
  const canSaveConnectionDefault = Boolean(activeConnection && !isSyntheticConnection(activeConnection));

  const recommendedProfile = useMemo(
    () =>
      resolveRecommendedGenerationProfile({
        mode,
        provider: activeConnection?.provider,
        model: activeConnection?.model,
        capabilities: activeConnection?.capabilities as Record<string, unknown> | undefined,
        maxContext: activeConnection?.maxContext,
        baseUrl: activeConnection?.baseUrl,
      }),
    [activeConnection, mode],
  );

  const baseDefaults = useMemo<EditableGenerationParameters>(() => {
    const modeDefaults = mode === "roleplay" ? ROLEPLAY_PARAMETER_DEFAULTS : CHAT_PARAMETER_DEFAULTS;
    return {
      ...modeDefaults,
      reasoningEffort: null,
      verbosity: null,
    };
  }, [mode]);

  const usesOwnSampling = connectionUsesOwnSamplingSettings(activeConnection);

  const inheritedDefaults = useMemo(() => {
    const layers = inheritedGenerationParameterLayers(
      activeConnection,
      promptPresetParameters,
      recommendedProfile.parameters,
    );
    return layers.reduce<EditableGenerationParameters>(
      (acc, layer) => getEditableGenerationParameters(acc, layer),
      baseDefaults,
    );
  }, [activeConnection, baseDefaults, promptPresetParameters, recommendedProfile.parameters]);

  const connectionDefaults = useMemo(
    () => getEditableGenerationParameters(baseDefaults, activeConnection?.defaultParameters),
    [activeConnection?.defaultParameters, baseDefaults],
  );

  const nonEditableChatParams = useMemo(
    () => extractNonEditableParameters(metadata.chatParameters),
    [metadata.chatParameters],
  );

  const effectiveParams = useMemo(
    () => getEditableGenerationParameters(inheritedDefaults, metadata.chatParameters),
    [inheritedDefaults, metadata.chatParameters],
  );

  const connectionSaveParams = useMemo(() => {
    const chatOverrides = getEditableGenerationParameterOverrides(inheritedDefaults, effectiveParams);
    return getEditableGenerationParameters(connectionDefaults, chatOverrides);
  }, [connectionDefaults, effectiveParams, inheritedDefaults]);

  const hasInheritedCustomValues = useMemo(
    () =>
      parseEditableGenerationParameters(activeConnection?.defaultParameters) !== null ||
      parseEditableGenerationParameters(promptPresetParameters) !== null,
    [activeConnection?.defaultParameters, promptPresetParameters],
  );

  const hasChatEditableOverrides = useMemo(
    () => parseEditableGenerationParameters(metadata.chatParameters) !== null,
    [metadata.chatParameters],
  );

  const isCustomMode =
    hasInheritedCustomValues || metadata.generationProfileMode === "custom" || hasChatEditableOverrides;

  const serviceTierOptions = useMemo(
    () => serviceTierOptionsForProvider(activeConnection?.provider),
    [activeConnection?.provider],
  );

  const reasoningSentAs = useMemo(
    () =>
      activeConnection
        ? (effort: string) =>
            reasoningEffortSentAs({ provider: activeConnection.provider, model: activeConnection.model }, effort)
        : undefined,
    [activeConnection],
  );

  const handleUseRecommended = () => {
    const nextChatParameters = Object.keys(nonEditableChatParams).length > 0 ? nonEditableChatParams : null;
    updateMeta.mutate({
      id: chat.id,
      generationProfileMode: "recommended",
      chatParameters: nextChatParameters,
    });
  };

  const handleUseCustom = () => {
    updateMeta.mutate({
      id: chat.id,
      generationProfileMode: "custom",
      chatParameters: { ...nonEditableChatParams, ...effectiveParams },
    });
  };

  const handleFieldsChange = (next: EditableGenerationParameters) => {
    const overrides = getEditableGenerationParameterOverrides(inheritedDefaults, next);
    const merged: Record<string, unknown> = { ...nonEditableChatParams, ...(overrides ?? {}) };
    updateMeta.mutate({
      id: chat.id,
      generationProfileMode: "custom",
      chatParameters: Object.keys(merged).length > 0 ? merged : null,
    });
  };

  const handleSaveAsConnectionDefault = () => {
    if (!activeConnection || isSyntheticConnection(activeConnection)) return;
    saveConnectionDefaults.mutate(
      { id: activeConnection.id, params: connectionSaveParams },
      {
        onSuccess: () => {
          toast.success(`Saved parameters as defaults for ${activeConnection.name}.`);
        },
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't save connection defaults." }));
        },
      },
    );
  };

  const rationaleDetails = [
    recommendedProfile.rationale,
    usesOwnSampling
      ? "This connection uses its own sampling settings, so recommended sampling values are not applied."
      : null,
    hasInheritedCustomValues
      ? "Custom values are inherited from the connection or prompt preset; remove them there to use the recommendation unchanged."
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="border-b border-[var(--border)] px-4 py-1">
      <ChatSettingsSectionHeader
        label="Advanced Parameters"
        icon={<Sliders size="0.875rem" />}
        help="Sampling, output length, reasoning effort, and custom provider parameters for this chat."
        expanded={expanded}
        onToggle={() => setExpanded((current) => !current)}
      />

      {expanded && (
        <div className="space-y-3 pb-3 pt-1">
          {inheritedGenerationParametersPending ? (
            <div className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] px-3 py-3 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" />
              <span>Loading inherited parameters...</span>
            </div>
          ) : (
            <>
              <div
                role="group"
                aria-label="Generation profile"
                className="grid grid-cols-2 overflow-hidden rounded-lg ring-1 ring-[var(--border)]"
              >
                <button
                  type="button"
                  aria-pressed={!isCustomMode}
                  onClick={handleUseRecommended}
                  className={cn(
                    "px-2.5 py-1.5 text-[0.6875rem] font-medium transition-colors",
                    !isCustomMode
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                  )}
                >
                  {hasInheritedCustomValues ? "Clear Chat Overrides" : "Recommended"}
                </button>
                <button
                  type="button"
                  aria-pressed={isCustomMode}
                  onClick={handleUseCustom}
                  className={cn(
                    "border-l border-[var(--border)] px-2.5 py-1.5 text-[0.6875rem] font-medium transition-colors",
                    isCustomMode
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                  )}
                >
                  Custom
                </button>
              </div>

              <div className="rounded-lg bg-[var(--secondary)]/60 px-3 py-2 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                <span className="font-mono font-semibold text-[var(--foreground)]">{recommendedProfile.profileId}</span>
                <span> — {rationaleDetails}</span>
              </div>

              <GenerationParametersFields
                value={effectiveParams}
                onChange={handleFieldsChange}
                serviceTierOptions={serviceTierOptions}
                reasoningSentAs={reasoningSentAs}
              />

              <div className="flex flex-col gap-1.5 pt-1">
                {canSaveConnectionDefault && (
                  <button
                    type="button"
                    disabled={saveConnectionDefaults.isPending}
                    onClick={handleSaveAsConnectionDefault}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save size="0.75rem" />
                    {saveConnectionDefaults.isPending ? "Saving..." : "Save as Connection Default"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleUseRecommended}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <RotateCcw size="0.75rem" />
                  {hasInheritedCustomValues ? "Clear Chat Overrides" : "Use Recommended"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
