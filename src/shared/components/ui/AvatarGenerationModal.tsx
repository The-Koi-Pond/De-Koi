import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { imageGenerationApi } from "../../api/image-generation-api";
import { toUserMessage } from "../../lib/error-message";
import { urlToDataUrl } from "../../lib/url-blob";
import { useUIStore } from "../../stores/ui.store";
import { isDefaultImageGenerationConnection, type ImageGenerationConnectionOption } from "../../types/image-generation";
import { ImagePromptReviewModal, type ImagePromptOverride, type ImagePromptReviewItem } from "./ImagePromptReviewModal";
import { Modal } from "./Modal";

interface AvatarGenerationModalProps {
  open: boolean;
  title: string;
  entityName: string;
  defaultAppearance?: string;
  defaultAvatarUrl?: string | null;
  imageConnections: ImageGenerationConnectionOption[];
  onClose: () => void;
  onUseAvatar: (avatarDataUrl: string) => Promise<void> | void;
}

interface PendingReviewState {
  items: ImagePromptReviewItem[];
  resolve: (overrides: ImagePromptOverride[] | null) => void;
}

interface AvatarPreviewResponse {
  items?: ImagePromptReviewItem[];
}

interface AvatarGenerateResponse {
  image?: string;
  base64?: string;
  mimeType?: string;
  prompt?: string;
}

function defaultConnectionIdFor(connections: ImageGenerationConnectionOption[]): string {
  return connections.find(isDefaultImageGenerationConnection)?.id ?? connections[0]?.id ?? "";
}

export function AvatarGenerationModal({
  open,
  title,
  entityName,
  defaultAppearance = "",
  defaultAvatarUrl = null,
  imageConnections,
  onClose,
  onUseAvatar,
}: AvatarGenerationModalProps) {
  const reviewImagePromptsBeforeSend = useUIStore((state) => state.reviewImagePromptsBeforeSend);
  const imagePortraitWidth = useUIStore((state) => state.imagePortraitWidth);
  const imagePortraitHeight = useUIStore((state) => state.imagePortraitHeight);
  const imageStyleProfiles = useUIStore((state) => state.imageStyleProfiles);

  const [connectionId, setConnectionId] = useState<string>(() => defaultConnectionIdFor(imageConnections));
  const [appearance, setAppearance] = useState<string>(defaultAppearance);
  const [useReference, setUseReference] = useState<boolean>(Boolean(defaultAvatarUrl));
  const [isGenerating, setIsGenerating] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [generatedAvatar, setGeneratedAvatar] = useState<string | null>(null);
  const [generatedPrompt, setGeneratedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingReview, setPendingReview] = useState<PendingReviewState | null>(null);

  const pendingReviewRef = useRef<PendingReviewState | null>(null);
  pendingReviewRef.current = pendingReview;
  const runIdRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    if (pendingReviewRef.current) {
      pendingReviewRef.current.resolve(null);
      setPendingReview(null);
    }
    runIdRef.current += 1;
    setConnectionId(defaultConnectionIdFor(imageConnections));
    setAppearance(defaultAppearance);
    setUseReference(Boolean(defaultAvatarUrl));
    setIsGenerating(false);
    setIsApplying(false);
    setGeneratedAvatar(null);
    setGeneratedPrompt(null);
    setError(null);
  }, [open, defaultAppearance, defaultAvatarUrl, imageConnections]);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      if (pendingReviewRef.current) {
        pendingReviewRef.current.resolve(null);
        pendingReviewRef.current = null;
      }
    };
  }, []);

  const cancelPendingReview = () => {
    if (pendingReviewRef.current) {
      pendingReviewRef.current.resolve(null);
      setPendingReview(null);
    }
  };

  const handleClose = () => {
    if (isApplying) return;
    runIdRef.current += 1;
    cancelPendingReview();
    onClose();
  };

  const requestPromptReview = (items: ImagePromptReviewItem[]): Promise<ImagePromptOverride[] | null> => {
    return new Promise((resolve) => {
      setPendingReview({
        items,
        resolve: (overrides) => {
          setPendingReview(null);
          resolve(overrides);
        },
      });
    });
  };

  const handleGenerate = async () => {
    if (!connectionId || isGenerating || isApplying) return;
    const currentRunId = ++runIdRef.current;
    setError(null);
    setIsGenerating(true);

    try {
      let referenceImage: string | undefined;
      if (useReference && defaultAvatarUrl) {
        referenceImage = await urlToDataUrl(defaultAvatarUrl, "Failed to read the current avatar reference.");
      }

      if (runIdRef.current !== currentRunId) return;

      const baseBody: Record<string, unknown> = {
        connectionId,
        name: entityName.trim() || "Character",
        appearance: appearance.trim(),
        width: imagePortraitWidth,
        height: imagePortraitHeight,
        styleProfiles: imageStyleProfiles,
        ...(referenceImage ? { referenceImage } : {}),
      };

      let promptOverrides: ImagePromptOverride[] | undefined;
      if (reviewImagePromptsBeforeSend) {
        const preview = await imageGenerationApi.avatarPreview<AvatarPreviewResponse>(baseBody);
        if (runIdRef.current !== currentRunId) return;
        const previewItems = preview?.items ?? [];
        if (previewItems.length > 0) {
          const overrides = await requestPromptReview(previewItems);
          if (runIdRef.current !== currentRunId) return;
          if (!overrides) return;
          promptOverrides = overrides;
        }
      }

      const generateBody: Record<string, unknown> = promptOverrides ? { ...baseBody, promptOverrides } : baseBody;

      const result = await imageGenerationApi.avatarGenerate<AvatarGenerateResponse>(generateBody);
      if (runIdRef.current !== currentRunId) return;

      const dataUrl =
        result?.image || (result?.base64 ? `data:${result.mimeType || "image/png"};base64,${result.base64}` : "");

      if (!dataUrl) {
        throw new Error("Image generation did not return an image.");
      }

      setGeneratedAvatar(dataUrl);
      setGeneratedPrompt(result?.prompt ?? null);
    } catch (err) {
      if (runIdRef.current !== currentRunId) return;
      const message = toUserMessage(err, { fallback: "Couldn't generate the avatar. Try again." });
      setError(message);
      toast.error(message);
    } finally {
      if (runIdRef.current === currentRunId) {
        setIsGenerating(false);
      }
    }
  };

  const handleUseAvatar = async () => {
    if (!generatedAvatar || isApplying) return;
    setIsApplying(true);
    try {
      await onUseAvatar(generatedAvatar);
      onClose();
    } catch (err) {
      toast.error(toUserMessage(err, { fallback: "Couldn't save the generated avatar. Try again." }));
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} title={title} width="max-w-xl">
        <div className="space-y-4">
          {imageConnections.length === 0 ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 p-3 text-xs text-[var(--muted-foreground)]">
              Add an image generation connection in Settings → Connections to generate avatars.
            </div>
          ) : (
            <div className="space-y-1">
              <label htmlFor="avatar-gen-connection" className="block text-xs font-medium text-[var(--foreground)]">
                Image connection
              </label>
              <select
                id="avatar-gen-connection"
                value={connectionId}
                disabled={isGenerating || isApplying}
                onChange={(event) => setConnectionId(event.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-60"
              >
                {imageConnections.map((conn) => (
                  <option key={conn.id} value={conn.id}>
                    {conn.name}
                    {conn.model ? ` (${conn.model})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="avatar-gen-appearance" className="block text-xs font-medium text-[var(--foreground)]">
              Appearance description
            </label>
            <textarea
              id="avatar-gen-appearance"
              value={appearance}
              disabled={isGenerating || isApplying}
              onChange={(event) => setAppearance(event.target.value)}
              rows={4}
              placeholder="Describe hair, eyes, clothing, expression, and lighting..."
              className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-60"
            />
          </div>

          {defaultAvatarUrl && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--foreground)]">
              <input
                type="checkbox"
                checked={useReference}
                disabled={isGenerating || isApplying}
                onChange={(event) => setUseReference(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
              />
              <span>Use current avatar as a reference</span>
            </label>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2 text-xs text-[var(--destructive)]"
            >
              {error}
            </div>
          )}

          {generatedAvatar && (
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/35 p-3">
              <div className="flex justify-center">
                <img
                  src={generatedAvatar}
                  alt={`Generated avatar for ${entityName || "character"}`}
                  className="max-h-72 rounded-lg border border-[var(--border)] object-contain"
                />
              </div>
              {generatedPrompt && (
                <p className="line-clamp-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                  {generatedPrompt}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
            <button
              type="button"
              disabled={isApplying}
              onClick={handleClose}
              className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--secondary)]/80 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!connectionId || isGenerating || isApplying}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--secondary)]/80 disabled:opacity-50"
            >
              {isGenerating ? <Loader2 size="0.875rem" className="animate-spin" /> : <Sparkles size="0.875rem" />}
              {generatedAvatar ? "Regenerate" : "Generate"}
            </button>
            <button
              type="button"
              disabled={!generatedAvatar || isGenerating || isApplying}
              onClick={() => void handleUseAvatar()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {isApplying ? <Loader2 size="0.875rem" className="animate-spin" /> : <Check size="0.875rem" />}
              Use Avatar
            </button>
          </div>
        </div>
      </Modal>

      <ImagePromptReviewModal
        open={open && pendingReview !== null}
        items={pendingReview?.items ?? []}
        isSubmitting={false}
        onCancel={() => pendingReview?.resolve(null)}
        onConfirm={(overrides) => pendingReview?.resolve(overrides)}
      />
    </>
  );
}
