import { useId } from "react";
import { ChevronRight, RotateCcw } from "lucide-react";
import {
  COMFYUI_SAMPLER_OPTIONS,
  COMFYUI_SCHEDULER_OPTIONS,
  NOVELAI_NOISE_SCHEDULE_OPTIONS,
  NOVELAI_SAMPLER_OPTIONS,
  SD_WEBUI_SAMPLER_OPTIONS,
  SD_WEBUI_SCHEDULER_OPTIONS,
  createDefaultImageGenerationProfile,
} from "../../../../../engine/contracts/constants/image-generation-defaults";
import type {
  Automatic1111Defaults,
  ComfyUiDefaults,
  ImageDefaultsService,
  ImageGenerationDefaultsProfile,
  ImagePromptWording,
  NovelAiDefaults,
} from "../../../../../engine/contracts/types/image-generation-defaults";
import { DraftNumberInput } from "../../../../../shared/components/ui/DraftNumberInput";
import { cn } from "../../../../../shared/lib/utils";

interface ImageGenerationDefaultsPanelProps {
  service: ImageDefaultsService;
  profile: ImageGenerationDefaultsProfile;
  expanded: boolean;
  onToggleExpanded: () => void;
  onChange: (next: ImageGenerationDefaultsProfile) => void;
}

const SERVICE_PANEL_TITLE: Record<ImageDefaultsService, string> = {
  automatic1111: "AUTOMATIC1111 / Forge setup",
  comfyui: "ComfyUI generation setup",
  novelai: "NovelAI generation setup",
};

const INPUT_CLASS =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]";

export function ImageGenerationDefaultsPanel({
  service,
  profile,
  expanded,
  onToggleExpanded,
  onChange,
}: ImageGenerationDefaultsPanelProps) {
  const idPrefix = useId();
  const samplerListId = `${idPrefix}-sampler-list`;
  const schedulerListId = `${idPrefix}-scheduler-list`;

  const updateA1111 = (patch: Partial<Automatic1111Defaults>) => {
    const base = profile.automatic1111 ?? createDefaultImageGenerationProfile("automatic1111").automatic1111!;
    onChange({ ...profile, automatic1111: { ...base, ...patch } });
  };

  const updateComfy = (patch: Partial<ComfyUiDefaults>) => {
    const base = profile.comfyui ?? createDefaultImageGenerationProfile("comfyui").comfyui!;
    onChange({ ...profile, comfyui: { ...base, ...patch } });
  };

  const updateNovelAi = (patch: Partial<NovelAiDefaults>) => {
    const base = profile.novelai ?? createDefaultImageGenerationProfile("novelai").novelai!;
    onChange({ ...profile, novelai: { ...base, ...patch } });
  };

  const a1111 = profile.automatic1111 ?? createDefaultImageGenerationProfile("automatic1111").automatic1111!;
  const comfy = profile.comfyui ?? createDefaultImageGenerationProfile("comfyui").comfyui!;
  const novelai = profile.novelai ?? createDefaultImageGenerationProfile("novelai").novelai!;

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold text-[var(--foreground)]"
        >
          <ChevronRight
            size="0.875rem"
            aria-hidden="true"
            className={cn("shrink-0 text-[var(--muted-foreground)] transition-transform", expanded && "rotate-90")}
          />
          <span className="truncate">{SERVICE_PANEL_TITLE[service]}</span>
        </button>

        {expanded && (
          <button
            type="button"
            onClick={() => onChange(createDefaultImageGenerationProfile(service))}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <RotateCcw size="0.6875rem" aria-hidden="true" />
            Reset
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-[var(--border)]/60 p-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Seed (-1 = random)</span>
              <DraftNumberInput
                value={profile.seed}
                min={-1}
                max={4_294_967_295}
                integer
                onCommit={(seed) => onChange({ ...profile, seed })}
                className={INPUT_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Style Profile ID</span>
              <input
                type="text"
                value={profile.styleProfileId ?? ""}
                placeholder="Default"
                onChange={(event) => {
                  const trimmed = event.target.value.trim();
                  onChange({ ...profile, styleProfileId: trimmed ? trimmed : null });
                }}
                className={INPUT_CLASS}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Selfie prompt wording</span>
              <select
                value={profile.promptWording ?? ""}
                onChange={(event) => {
                  const next = event.target.value as "" | ImagePromptWording;
                  if (!next) {
                    const { promptWording: _omitted, ...rest } = profile;
                    onChange(rest);
                  } else {
                    onChange({ ...profile, promptWording: next });
                  }
                }}
                className={INPUT_CLASS}
              >
                <option value="">Follow app setting</option>
                <option value="tags">Tags (booru / anime style)</option>
                <option value="descriptive">Descriptive sentences</option>
              </select>
            </label>
          </div>

          {service === "automatic1111" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Steps</span>
                  <DraftNumberInput
                    value={a1111.steps}
                    min={1}
                    max={150}
                    integer
                    onCommit={(steps) => updateA1111({ steps })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">CFG Scale</span>
                  <DraftNumberInput
                    value={a1111.cfgScale}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(cfgScale) => updateA1111({ cfgScale })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    CLIP Skip (0 = default)
                  </span>
                  <DraftNumberInput
                    value={a1111.clipSkip ?? 0}
                    min={0}
                    max={12}
                    integer
                    onCommit={(clip) => updateA1111({ clipSkip: clip > 0 ? clip : null })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Denoising Strength
                  </span>
                  <DraftNumberInput
                    value={a1111.denoisingStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(denoisingStrength) => updateA1111({ denoisingStrength })}
                    className={INPUT_CLASS}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Sampler</span>
                  <input
                    type="text"
                    list={samplerListId}
                    value={a1111.sampler}
                    onChange={(event) => updateA1111({ sampler: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={samplerListId}>
                    {SD_WEBUI_SAMPLER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Scheduler</span>
                  <input
                    type="text"
                    list={schedulerListId}
                    value={a1111.scheduler}
                    onChange={(event) => updateA1111({ scheduler: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={schedulerListId}>
                    {SD_WEBUI_SCHEDULER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Prompt Prefix</span>
                <input
                  type="text"
                  value={a1111.promptPrefix}
                  onChange={(event) => updateA1111({ promptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                  Negative Prompt Prefix
                </span>
                <input
                  type="text"
                  value={a1111.negativePromptPrefix}
                  onChange={(event) => updateA1111({ negativePromptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={a1111.restoreFaces}
                  onChange={(event) => updateA1111({ restoreFaces: event.target.checked })}
                  className="rounded border-[var(--border)]"
                />
                <span>Restore faces</span>
              </label>
            </div>
          )}

          {service === "comfyui" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Steps</span>
                  <DraftNumberInput
                    value={comfy.steps}
                    min={1}
                    max={150}
                    integer
                    onCommit={(steps) => updateComfy({ steps })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">CFG Scale</span>
                  <DraftNumberInput
                    value={comfy.cfgScale}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(cfgScale) => updateComfy({ cfgScale })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Denoising Strength
                  </span>
                  <DraftNumberInput
                    value={comfy.denoisingStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(denoisingStrength) => updateComfy({ denoisingStrength })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    CLIP Skip (0 = default)
                  </span>
                  <DraftNumberInput
                    value={comfy.clipSkip ?? 0}
                    min={0}
                    max={12}
                    integer
                    onCommit={(clip) => updateComfy({ clipSkip: clip > 0 ? clip : null })}
                    className={INPUT_CLASS}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Sampler</span>
                  <input
                    type="text"
                    list={samplerListId}
                    value={comfy.sampler}
                    onChange={(event) => updateComfy({ sampler: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={samplerListId}>
                    {COMFYUI_SAMPLER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Scheduler</span>
                  <input
                    type="text"
                    list={schedulerListId}
                    value={comfy.scheduler}
                    onChange={(event) => updateComfy({ scheduler: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={schedulerListId}>
                    {COMFYUI_SCHEDULER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Prompt Prefix</span>
                <input
                  type="text"
                  value={comfy.promptPrefix}
                  onChange={(event) => updateComfy({ promptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                  Negative Prompt Prefix
                </span>
                <input
                  type="text"
                  value={comfy.negativePromptPrefix}
                  onChange={(event) => updateComfy({ negativePromptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={comfy.uploadPlaceholderOnMissingReference}
                  onChange={(event) => updateComfy({ uploadPlaceholderOnMissingReference: event.target.checked })}
                  className="rounded border-[var(--border)]"
                />
                <span>Upload placeholder image when reference image is missing</span>
              </label>
            </div>
          )}

          {service === "novelai" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Steps</span>
                  <DraftNumberInput
                    value={novelai.steps}
                    min={1}
                    max={150}
                    integer
                    onCommit={(steps) => updateNovelAi({ steps })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Prompt Guidance</span>
                  <DraftNumberInput
                    value={novelai.promptGuidance}
                    min={0}
                    max={30}
                    integer={false}
                    onCommit={(promptGuidance) => updateNovelAi({ promptGuidance })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Guidance Rescale</span>
                  <DraftNumberInput
                    value={novelai.promptGuidanceRescale}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(promptGuidanceRescale) => updateNovelAi({ promptGuidanceRescale })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Undesired Content Preset
                  </span>
                  <DraftNumberInput
                    value={novelai.undesiredContentPreset}
                    min={0}
                    max={4}
                    integer
                    onCommit={(undesiredContentPreset) => updateNovelAi({ undesiredContentPreset })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Reference Strength
                  </span>
                  <DraftNumberInput
                    value={novelai.referenceStrength}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(referenceStrength) => updateNovelAi({ referenceStrength })}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                    Reference Fidelity
                  </span>
                  <DraftNumberInput
                    value={novelai.referenceFidelity}
                    min={0}
                    max={1}
                    integer={false}
                    onCommit={(referenceFidelity) => updateNovelAi({ referenceFidelity })}
                    className={INPUT_CLASS}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Sampler</span>
                  <input
                    type="text"
                    list={samplerListId}
                    value={novelai.sampler}
                    onChange={(event) => updateNovelAi({ sampler: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={samplerListId}>
                    {NOVELAI_SAMPLER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Noise Schedule</span>
                  <input
                    type="text"
                    list={schedulerListId}
                    value={novelai.noiseSchedule}
                    onChange={(event) => updateNovelAi({ noiseSchedule: event.target.value })}
                    className={INPUT_CLASS}
                  />
                  <datalist id={schedulerListId}>
                    {NOVELAI_NOISE_SCHEDULE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} label={opt.label} />
                    ))}
                  </datalist>
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Prompt Prefix</span>
                <input
                  type="text"
                  value={novelai.promptPrefix}
                  onChange={(event) => updateNovelAi({ promptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                  Negative Prompt Prefix
                </span>
                <input
                  type="text"
                  value={novelai.negativePromptPrefix}
                  onChange={(event) => updateNovelAi({ negativePromptPrefix: event.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
