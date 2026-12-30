import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Modal } from "./Modal";

export type ImagePromptReviewItem = {
  id: string;
  kind: "background" | "illustration" | "portrait" | "sprite" | "avatar" | "selfie";
  title: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
};

export type ImagePromptOverride = {
  id: string;
  prompt: string;
  negativePrompt?: string;
};

interface ImagePromptReviewModalProps {
  open: boolean;
  items: ImagePromptReviewItem[];
  isSubmitting?: boolean;
  onCancel: () => void;
  onConfirm: (overrides: ImagePromptOverride[]) => void;
  onExited?: () => void;
}

const KIND_LABELS: Record<ImagePromptReviewItem["kind"], string> = {
  background: "Background",
  illustration: "Illustration",
  portrait: "Portrait",
  sprite: "Sprite",
  avatar: "Avatar",
  selfie: "Selfie",
};

function buildInitialDrafts(items: ImagePromptReviewItem[]): {
  prompts: Record<string, string>;
  negatives: Record<string, string>;
} {
  const prompts: Record<string, string> = {};
  const negatives: Record<string, string> = {};
  for (const item of items) {
    prompts[item.id] = item.prompt;
    negatives[item.id] = item.negativePrompt ?? "";
  }
  return { prompts, negatives };
}

export function ImagePromptReviewModal({
  open,
  items,
  isSubmitting = false,
  onCancel,
  onConfirm,
  onExited,
}: ImagePromptReviewModalProps) {
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>(() => buildInitialDrafts(items).prompts);
  const [negativeDrafts, setNegativeDrafts] = useState<Record<string, string>>(
    () => buildInitialDrafts(items).negatives,
  );

  useEffect(() => {
    if (!open) return;
    const initial = buildInitialDrafts(items);
    setPromptDrafts(initial.prompts);
    setNegativeDrafts(initial.negatives);
  }, [open, items]);

  const hasEmptyPrompt = items.some((item) => !(promptDrafts[item.id] ?? item.prompt).trim());
  const canConfirm = !isSubmitting && items.length > 0 && !hasEmptyPrompt;

  const handleClose = () => {
    if (isSubmitting) return;
    onCancel();
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    const overrides: ImagePromptOverride[] = items.map((item) => {
      const prompt = (promptDrafts[item.id] ?? item.prompt).trim();
      const negativeDraft = (negativeDrafts[item.id] ?? item.negativePrompt ?? "").trim();
      if (item.negativePrompt != null || negativeDraft.length > 0) {
        return { id: item.id, prompt, negativePrompt: negativeDraft };
      }
      return { id: item.id, prompt };
    });
    onConfirm(overrides);
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={items.length === 1 ? "Review Image Prompt" : "Review Image Prompts"}
      width="max-w-4xl"
      onExited={onExited}
    >
      <div className="space-y-4">
        <p className="text-xs text-[var(--muted-foreground)]">
          Inspect or adjust the compiled image prompt before sending it to your image provider.
        </p>

        <div className="max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
          {items.map((item) => {
            const promptValue = promptDrafts[item.id] ?? item.prompt;
            const negativeValue = negativeDrafts[item.id] ?? item.negativePrompt ?? "";
            const showNegative = item.negativePrompt != null || negativeValue.trim().length > 0;
            const promptTrimmedLength = promptValue.trim().length;

            return (
              <div
                key={item.id}
                className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/35 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-[var(--foreground)]">{item.title}</span>
                    <span className="rounded-md bg-[var(--secondary)] px-1.5 py-0.5 text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                      {KIND_LABELS[item.kind]}
                    </span>
                    <span className="rounded-md bg-[var(--secondary)] px-1.5 py-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                      {item.width}×{item.height}
                    </span>
                  </div>
                  <span className="rounded-md bg-[var(--card)] px-1.5 py-0.5 text-[0.6875rem] tabular-nums text-[var(--muted-foreground)]">
                    {promptTrimmedLength} chars
                  </span>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`image-prompt-${item.id}`}
                    className="block text-xs font-medium text-[var(--foreground)]"
                  >
                    Prompt
                  </label>
                  <textarea
                    id={`image-prompt-${item.id}`}
                    value={promptValue}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      setPromptDrafts((prev) => ({
                        ...prev,
                        [item.id]: event.target.value,
                      }))
                    }
                    rows={4}
                    className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-60"
                  />
                </div>

                {showNegative && (
                  <div className="space-y-1">
                    <label
                      htmlFor={`image-negative-prompt-${item.id}`}
                      className="block text-xs font-medium text-[var(--muted-foreground)]"
                    >
                      Negative prompt
                    </label>
                    <textarea
                      id={`image-negative-prompt-${item.id}`}
                      value={negativeValue}
                      disabled={isSubmitting}
                      onChange={(event) =>
                        setNegativeDrafts((prev) => ({
                          ...prev,
                          [item.id]: event.target.value,
                        }))
                      }
                      rows={2}
                      className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {hasEmptyPrompt && (
          <p role="alert" className="text-xs text-[var(--destructive)]">
            Every image request needs a prompt.
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleClose}
            className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--secondary)]/80 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting && <Loader2 size="0.875rem" className="animate-spin" />}
            Generate
          </button>
        </div>
      </div>
    </Modal>
  );
}
