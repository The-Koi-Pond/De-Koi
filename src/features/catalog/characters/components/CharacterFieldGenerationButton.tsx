import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import type {
  CharacterData,
  CharacterMusicFavoriteSong,
  DepthPrompt,
} from "../../../../engine/contracts/types/character";
import { connectionCatalogApi } from "../../../../shared/api/connection-catalog-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { useEscapeOverlay } from "../../../../shared/hooks/use-escape-overlay";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { keepTabInside } from "../../../../shared/lib/focus-trap";
import { cn } from "../../../../shared/lib/utils";
import {
  CHARACTER_FIELD_LABELS,
  generateCharacterField,
  type CharacterFieldGenerationField,
  type CharacterFieldGenerationValue,
} from "../lib/character-field-generation";
import { parseFavoriteSongsText, parseMusicTextList, serializeFavoriteSongsText } from "../lib/character-music-profile";

type PreviewDraft =
  | { kind: "depth_prompt"; prompt: string; depth: number; role: DepthPrompt["role"] }
  | { kind: "string_array"; text: string }
  | { kind: "songs"; text: string }
  | { kind: "string"; text: string };

function isDepthPromptValue(value: CharacterFieldGenerationValue): value is DepthPrompt {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "prompt" in value;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");
}

function previewDraftFromValue(
  field: CharacterFieldGenerationField,
  value: CharacterFieldGenerationValue,
): PreviewDraft {
  if (field === "depth_prompt" && isDepthPromptValue(value)) {
    return {
      kind: "depth_prompt",
      prompt: value.prompt,
      depth: value.depth,
      role: value.role,
    };
  }
  if (field === "music_favorite_songs" && Array.isArray(value)) {
    return {
      kind: "songs",
      text: serializeFavoriteSongsText(value as CharacterMusicFavoriteSong[]),
    };
  }
  if (
    (field === "tags" || field === "music_favorite_artists" || field === "music_favorite_genres") &&
    Array.isArray(value)
  ) {
    return {
      kind: "string_array",
      text: (value as string[]).join(", "),
    };
  }
  return {
    kind: "string",
    text: typeof value === "string" ? value : "",
  };
}

function valueFromPreviewDraft(draft: PreviewDraft): CharacterFieldGenerationValue {
  if (draft.kind === "depth_prompt") {
    const clampedDepth = Number.isFinite(draft.depth) ? Math.max(0, Math.min(100, Math.trunc(draft.depth))) : 4;
    return {
      prompt: draft.prompt.trim(),
      depth: clampedDepth,
      role: draft.role,
    };
  }
  if (draft.kind === "songs") {
    return parseFavoriteSongsText(draft.text);
  }
  if (draft.kind === "string_array") {
    return parseMusicTextList(draft.text);
  }
  return draft.text;
}

interface CharacterFieldGenerationButtonProps {
  field: CharacterFieldGenerationField;
  data: CharacterData;
  comment?: string | null;
  mode?: "preview" | "direct";
  onApply: (value: CharacterFieldGenerationValue) => void;
  className?: string;
}

export function CharacterFieldGenerationButton({
  field,
  data,
  comment,
  mode = "preview",
  onApply,
  className,
}: CharacterFieldGenerationButtonProps) {
  const [generating, setGenerating] = useState(false);
  const [previewDraft, setPreviewDraft] = useState<PreviewDraft | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const label = CHARACTER_FIELD_LABELS[field];

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const closePreview = () => {
    setPreviewDraft(null);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previous?.isConnected) previous.focus();
  };

  const isPreviewOpen = previewDraft !== null;

  useEscapeOverlay(() => {
    closePreview();
    return true;
  }, isPreviewOpen);

  useEffect(() => {
    if (!isPreviewOpen) return;
    const focusable = dialogRef.current?.querySelector<HTMLElement>("textarea, input, select, button");
    focusable?.focus();
  }, [isPreviewOpen]);

  const handleGenerate = async () => {
    if (generating) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);

    try {
      const connectionId = await connectionCatalogApi.resolveDefaultTextConnectionId();
      const generated = await generateCharacterField({
        field,
        data,
        comment,
        connectionId,
        llm: llmApi,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (mode === "direct") {
        onApply(generated);
        toast.success(`Generated ${label}.`);
      } else {
        setPreviewDraft(previewDraftFromValue(field, generated));
      }
    } catch (error) {
      if (isAbortError(error)) return;
      toast.error(
        toUserMessage(error, {
          fallback: `Couldn't generate ${label.toLowerCase()}. Check your text connection and try again.`,
        }),
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setGenerating(false);
    }
  };

  const handleApplyPreview = () => {
    if (!previewDraft) return;
    const value = valueFromPreviewDraft(previewDraft);
    onApply(value);
    closePreview();
    toast.success(`Applied generated ${label}.`);
  };

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    keepTabInside(event, dialogRef.current);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleGenerate()}
        disabled={generating}
        title={`Generate ${label} with AI`}
        aria-label={`Generate ${label}`}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/40 hover:bg-[var(--accent)] hover:text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      >
        {generating ? (
          <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles size="0.75rem" aria-hidden="true" />
        )}
        <span>{generating ? "Generating…" : "Generate"}</span>
      </button>

      {previewDraft &&
        createPortal(
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onKeyDown={handleDialogKeyDown}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                closePreview();
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm max-md:pt-[max(1.5rem,env(safe-area-inset-top))]"
          >
            <div
              onClick={(event) => event.stopPropagation()}
              className="flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <h3 id={titleId} className="flex items-center gap-1.5 text-sm font-semibold text-[var(--foreground)]">
                  <Sparkles size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
                  <span>Generated {label}</span>
                </h3>
                <button
                  type="button"
                  onClick={closePreview}
                  aria-label="Close generated preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="1rem" aria-hidden="true" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                <p className="text-xs text-[var(--muted-foreground)]">
                  Review or edit the generated {label.toLowerCase()} before applying it to this character.
                </p>

                {previewDraft.kind === "depth_prompt" ? (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor={`${titleId}-prompt`} className="mb-1 block text-xs font-medium">
                        Prompt
                      </label>
                      <textarea
                        id={`${titleId}-prompt`}
                        rows={6}
                        value={previewDraft.prompt}
                        onChange={(event) => setPreviewDraft({ ...previewDraft, prompt: event.target.value })}
                        className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor={`${titleId}-depth`} className="mb-1 block text-xs font-medium">
                          Depth (0–100)
                        </label>
                        <input
                          id={`${titleId}-depth`}
                          type="number"
                          min={0}
                          max={100}
                          value={previewDraft.depth}
                          onChange={(event) => setPreviewDraft({ ...previewDraft, depth: Number(event.target.value) })}
                          className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                        />
                      </div>
                      <div>
                        <label htmlFor={`${titleId}-role`} className="mb-1 block text-xs font-medium">
                          Role
                        </label>
                        <select
                          id={`${titleId}-role`}
                          value={previewDraft.role}
                          onChange={(event) =>
                            setPreviewDraft({
                              ...previewDraft,
                              role: event.target.value as DepthPrompt["role"],
                            })
                          }
                          className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]"
                        >
                          <option value="system">System</option>
                          <option value="user">User</option>
                          <option value="assistant">Assistant</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ) : previewDraft.kind === "string_array" ? (
                  <div>
                    <label htmlFor={`${titleId}-array`} className="mb-1 block text-xs font-medium">
                      Comma-separated values
                    </label>
                    <textarea
                      id={`${titleId}-array`}
                      rows={4}
                      value={previewDraft.text}
                      onChange={(event) => setPreviewDraft({ kind: "string_array", text: event.target.value })}
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                ) : previewDraft.kind === "songs" ? (
                  <div>
                    <label htmlFor={`${titleId}-songs`} className="mb-1 block text-xs font-medium">
                      Songs (one per line: Title - Artist)
                    </label>
                    <textarea
                      id={`${titleId}-songs`}
                      rows={6}
                      value={previewDraft.text}
                      onChange={(event) => setPreviewDraft({ kind: "songs", text: event.target.value })}
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                ) : (
                  <textarea
                    aria-label={`Generated ${label}`}
                    rows={10}
                    value={previewDraft.text}
                    onChange={(event) => setPreviewDraft({ kind: "string", text: event.target.value })}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed outline-none focus:border-[var(--primary)]"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3">
                <button
                  type="button"
                  onClick={closePreview}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyPreview}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
                >
                  <Check size="0.75rem" aria-hidden="true" />
                  <span>Apply</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
