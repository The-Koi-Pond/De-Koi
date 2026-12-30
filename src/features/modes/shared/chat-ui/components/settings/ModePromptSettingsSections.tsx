import { Clapperboard, Feather, Maximize2 } from "lucide-react";
import { useRef } from "react";

import { ExpandedTextarea } from "../../../../../../shared/components/ui/ExpandedTextarea";
import { buildModePromptMetadataPatch } from "../../lib/chat-settings-actions";
import { ChatSettingsSection as Section } from "./ChatSettingsSections";

const NARRATOR_STYLE_MAX_LENGTH = 2000;

interface ModePromptSettingsSectionsProps {
  isRoleplayMode: boolean;
  sceneSystemPrompt: string;
  narratorStyleDraft: string;
  narratorStyleInstructions: string;
  narratorStyleExpanded: boolean;
  scenePromptDraft: string;
  scenePromptExpanded: boolean;
  onNarratorStyleDraftChange: (value: string) => void;
  onNarratorStyleExpandedChange: (open: boolean) => void;
  onScenePromptDraftChange: (value: string) => void;
  onScenePromptExpandedChange: (open: boolean) => void;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function ModePromptSettingsSections({
  isRoleplayMode,
  sceneSystemPrompt,
  narratorStyleDraft,
  narratorStyleInstructions,
  narratorStyleExpanded,
  scenePromptDraft,
  scenePromptExpanded,
  onNarratorStyleDraftChange,
  onNarratorStyleExpandedChange,
  onScenePromptDraftChange,
  onScenePromptExpandedChange,
  onMetadataPatch,
}: ModePromptSettingsSectionsProps) {
  const latestNarratorDraftRef = useRef(narratorStyleDraft);
  latestNarratorDraftRef.current = narratorStyleDraft;
  const latestSceneDraftRef = useRef(scenePromptDraft);
  latestSceneDraftRef.current = scenePromptDraft;

  const commitNarratorStyle = (draft = latestNarratorDraftRef.current) => {
    const patch = buildModePromptMetadataPatch({
      field: "narratorStyleInstructions",
      draft,
      stored: narratorStyleInstructions,
    });
    if (patch) onMetadataPatch(patch);
  };

  const commitScenePrompt = (draft = latestSceneDraftRef.current) => {
    const patch = buildModePromptMetadataPatch({
      field: "sceneSystemPrompt",
      draft,
      stored: sceneSystemPrompt,
    });
    if (patch) onMetadataPatch(patch);
  };

  return (
    <>
      {isRoleplayMode && (
        <>
          <Section
            label="Narrator Style"
            icon={<Feather size="0.875rem" />}
            help="Optional instructions for prose voice, tense, pacing, or formatting in this roleplay."
          >
            <div className="space-y-2">
              <div className="relative">
                <textarea
                  rows={4}
                  maxLength={NARRATOR_STYLE_MAX_LENGTH}
                  aria-label="Narrator Style"
                  value={narratorStyleDraft}
                  onChange={(event) => {
                    const next = event.target.value.slice(0, NARRATOR_STYLE_MAX_LENGTH);
                    latestNarratorDraftRef.current = next;
                    onNarratorStyleDraftChange(next);
                  }}
                  onBlur={() => commitNarratorStyle()}
                  placeholder="Describe preferred prose style, POV, pacing, or formatting..."
                  className="w-full resize-y rounded-lg bg-[var(--secondary)] px-3 py-2 pr-8 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow placeholder:text-[var(--muted-foreground)]/60 focus:ring-[var(--primary)]/40"
                />
                <button
                  type="button"
                  onClick={() => onNarratorStyleExpandedChange(true)}
                  title="Expand narrator style editor"
                  aria-label="Expand narrator style editor"
                  className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <Maximize2 size="0.75rem" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                <span className="tabular-nums">
                  {narratorStyleDraft.length} / {NARRATOR_STYLE_MAX_LENGTH}
                </span>
                {(narratorStyleDraft.trim().length > 0 || narratorStyleInstructions.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      latestNarratorDraftRef.current = "";
                      onNarratorStyleDraftChange("");
                      if (narratorStyleInstructions) {
                        onMetadataPatch({ narratorStyleInstructions: null });
                      }
                    }}
                    className="rounded-md px-2 py-0.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </Section>

          <ExpandedTextarea
            open={narratorStyleExpanded}
            onClose={() => {
              onNarratorStyleExpandedChange(false);
              commitNarratorStyle(latestNarratorDraftRef.current);
            }}
            title="Narrator Style"
            value={narratorStyleDraft}
            onChange={(value) => {
              const next = value.slice(0, NARRATOR_STYLE_MAX_LENGTH);
              latestNarratorDraftRef.current = next;
              onNarratorStyleDraftChange(next);
            }}
            placeholder="Describe preferred prose style, POV, pacing, or formatting..."
          />
        </>
      )}

      {sceneSystemPrompt && (
        <>
          <Section
            label="Scene Instructions"
            icon={<Clapperboard size="0.875rem" />}
            help="System instructions scoped specifically to this active scene."
          >
            <div className="relative">
              <textarea
                rows={4}
                aria-label="Scene Instructions"
                value={scenePromptDraft}
                onChange={(event) => {
                  const next = event.target.value;
                  latestSceneDraftRef.current = next;
                  onScenePromptDraftChange(next);
                }}
                onBlur={() => commitScenePrompt()}
                placeholder="Enter scene-specific instructions..."
                className="w-full resize-y rounded-lg bg-[var(--secondary)] px-3 py-2 pr-8 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow placeholder:text-[var(--muted-foreground)]/60 focus:ring-[var(--primary)]/40"
              />
              <button
                type="button"
                onClick={() => onScenePromptExpandedChange(true)}
                title="Expand scene instructions editor"
                aria-label="Expand scene instructions editor"
                className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <Maximize2 size="0.75rem" />
              </button>
            </div>
          </Section>

          <ExpandedTextarea
            open={scenePromptExpanded}
            onClose={() => {
              onScenePromptExpandedChange(false);
              commitScenePrompt(latestSceneDraftRef.current);
            }}
            title="Scene Instructions"
            value={scenePromptDraft}
            onChange={(value) => {
              latestSceneDraftRef.current = value;
              onScenePromptDraftChange(value);
            }}
            placeholder="Enter scene-specific instructions..."
          />
        </>
      )}
    </>
  );
}
