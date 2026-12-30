import { useState } from "react";
import { Download, Loader2, Paintbrush, Pin, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";

import type { Chat } from "../../../../../engine/contracts/types/chat";
import { ImageUploadDropzone } from "../../../../../shared/components/ui/ImageUploadDropzone";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { describeGalleryUploadFailures } from "../../../../../shared/lib/gallery-upload";
import { cn } from "../../../../../shared/lib/utils";
import { useGalleryStore } from "../../../../../shared/stores/gallery.store";
import type { ChatImage } from "../../../../../shared/types/gallery";
import {
  useDeleteGalleryImage,
  useGalleryImages,
  useRegenerateGalleryImage,
  useUploadGalleryImage,
} from "../../../../catalog/gallery/index";
import type { SaveMomentSource } from "../lib/save-moment";
import { ImagePromptPanel } from "./ImagePromptPanel";

interface ChatGalleryProps {
  chat: Chat;
  onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>;
}

function formatImageMeta(image: ChatImage): string | null {
  const parts: string[] = [];
  if (image.model?.trim()) parts.push(image.model.trim());
  else if (image.provider?.trim()) parts.push(image.provider.trim());
  if (image.width && image.height) parts.push(`${image.width}×${image.height}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function ChatGallery({ chat, onIllustrate }: ChatGalleryProps) {
  const { data: images = [], isLoading } = useGalleryImages(chat);
  const uploadMutation = useUploadGalleryImage(chat.id);
  const deleteMutation = useDeleteGalleryImage(chat.id);
  const regenerateMutation = useRegenerateGalleryImage(chat);

  const pinImage = useGalleryStore((s) => s.pinImage);
  const isIllustrating = useGalleryStore((s) => s.illustratingChatIds.includes(chat.id));
  const runIllustration = useGalleryStore((s) => s.runIllustration);

  const [lightboxImage, setLightboxImage] = useState<ChatImage | null>(null);
  const [confirmDeleteImage, setConfirmDeleteImage] = useState<ChatImage | null>(null);
  const [illustrateNotice, setIllustrateNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  useEscapeOverlay(
    () => {
      if (confirmDeleteImage) {
        setConfirmDeleteImage(null);
        return true;
      }
      if (lightboxImage) {
        setLightboxImage(null);
        return true;
      }
      return false;
    },
    Boolean(confirmDeleteImage || lightboxImage),
  );

  const handleIllustrate = async () => {
    if (!onIllustrate || isIllustrating) return;
    setIllustrateNotice({ tone: "info", text: "Generating illustration..." });
    try {
      await runIllustration(chat.id, () => onIllustrate());
      setIllustrateNotice(null);
    } catch (error) {
      const message = toUserMessage(error, { fallback: "Could not generate illustration." });
      setIllustrateNotice({ tone: "error", text: message });
    }
  };

  const handleFilesSelected = async (files: File[]) => {
    try {
      const result = await uploadMutation.mutateAsync(files);
      if (result.failures.length > 0) {
        toast.warning(describeGalleryUploadFailures(result.failures));
      } else if (result.uploaded.length > 0) {
        toast.success(
          result.uploaded.length === 1 ? "Image uploaded to gallery." : `${result.uploaded.length} images uploaded.`,
        );
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Failed to upload gallery image." }));
    }
  };

  const handleRegenerate = (image: ChatImage) => {
    if (!image.prompt?.trim() || regenerateMutation.isPending) return;
    regenerateMutation.mutate(image, {
      onSuccess: (created) => {
        toast.success("Image regenerated.");
        if (lightboxImage?.id === image.id && created) {
          setLightboxImage(created);
        }
      },
      onError: (error) => {
        toast.error(toUserMessage(error, { fallback: "Failed to regenerate image." }));
      },
    });
  };

  const handleConfirmDelete = () => {
    if (!confirmDeleteImage) return;
    const target = confirmDeleteImage;
    deleteMutation.mutate(target.id, {
      onSuccess: () => {
        if (lightboxImage?.id === target.id) setLightboxImage(null);
        setConfirmDeleteImage(null);
        toast.success("Image deleted.");
      },
      onError: (error) => {
        toast.error(toUserMessage(error, { fallback: "Failed to delete image." }));
      },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {onIllustrate && (
        <div className="space-y-1.5">
          <button
            type="button"
            disabled={isIllustrating}
            aria-label="Illustrate chat gallery"
            onClick={() => void handleIllustrate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          >
            {isIllustrating ? (
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Paintbrush size="0.875rem" aria-hidden="true" />
            )}
            <span>{isIllustrating ? "Illustrating..." : "Illustrate"}</span>
          </button>
          {illustrateNotice && (
            <p
              role={illustrateNotice.tone === "error" ? "alert" : "status"}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-[0.6875rem]",
                illustrateNotice.tone === "error"
                  ? "border border-red-500/30 bg-red-500/10 text-red-300"
                  : "border border-[var(--border)] bg-[var(--secondary)]/50 text-[var(--muted-foreground)]",
              )}
            >
              {illustrateNotice.text}
            </p>
          )}
        </div>
      )}

      <ImageUploadDropzone
        label="Upload images"
        icon={<Upload size="0.875rem" aria-hidden="true" />}
        pending={uploadMutation.isPending}
        onFilesSelected={(files) => void handleFilesSelected(files)}
        className="w-full py-3"
      />

      {isLoading ? (
        <div className="flex items-center justify-center py-8 text-xs text-[var(--muted-foreground)]">
          <Loader2 size="1rem" className="mr-2 animate-spin" aria-hidden="true" />
          Loading gallery...
        </div>
      ) : images.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)]/60 bg-[var(--secondary)]/30 px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">
          No gallery images yet.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {images.map((img) => {
            const hasPrompt = Boolean(img.prompt?.trim());
            const isRegeneratingThis = regenerateMutation.isPending && regenerateMutation.variables?.id === img.id;

            return (
              <div
                key={img.id}
                className="group relative aspect-square overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40"
              >
                <button
                  type="button"
                  onClick={() => setLightboxImage(img)}
                  aria-label="Open gallery image"
                  className="h-full w-full focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
                >
                  <img
                    src={img.url}
                    alt={img.prompt?.trim() || "Gallery image"}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                </button>

                <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-end gap-1 bg-gradient-to-b from-black/70 to-transparent p-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      pinImage(img);
                      toast.success("Pinned image.");
                    }}
                    aria-label="Pin image"
                    title="Pin image"
                    className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-white/90 transition-colors hover:bg-black/80"
                  >
                    <Pin size="0.8125rem" aria-hidden="true" />
                  </button>
                  {hasPrompt && (
                    <button
                      type="button"
                      disabled={regenerateMutation.isPending}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleRegenerate(img);
                      }}
                      aria-label="Regenerate image"
                      title="Regenerate image"
                      className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-white/90 transition-colors hover:bg-black/80 disabled:opacity-40"
                    >
                      {isRegeneratingThis ? (
                        <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw size="0.8125rem" aria-hidden="true" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setConfirmDeleteImage(img);
                    }}
                    aria-label="Delete image"
                    title="Delete image"
                    className="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-red-300 transition-colors hover:bg-red-600/80 hover:text-white"
                  >
                    <Trash2 size="0.8125rem" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Gallery image viewer"
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/85 p-4 backdrop-blur-sm max-md:pt-[env(safe-area-inset-top)]"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="flex max-h-[90vh] w-[min(92vw,64rem)] flex-col items-center gap-3"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex w-full items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  pinImage(lightboxImage);
                  toast.success("Pinned image.");
                }}
                aria-label="Pin image"
                title="Pin image"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-black/80"
              >
                <Pin size="0.8125rem" aria-hidden="true" />
                <span>Pin</span>
              </button>
              {lightboxImage.prompt?.trim() && (
                <button
                  type="button"
                  disabled={regenerateMutation.isPending}
                  onClick={() => handleRegenerate(lightboxImage)}
                  aria-label="Regenerate image"
                  title="Regenerate image"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-black/80 disabled:opacity-40"
                >
                  {regenerateMutation.isPending ? (
                    <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size="0.8125rem" aria-hidden="true" />
                  )}
                  <span>Regenerate</span>
                </button>
              )}
              <a
                href={lightboxImage.url}
                download={lightboxImage.filename || `gallery-${lightboxImage.id}.png`}
                aria-label="Download image"
                title="Download image"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-black/80"
              >
                <Download size="0.8125rem" aria-hidden="true" />
                <span>Download</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image viewer"
                title="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-black/60 text-white transition-colors hover:bg-black/80"
              >
                <X size="1rem" aria-hidden="true" />
              </button>
            </div>

            <img
              src={lightboxImage.url}
              alt={lightboxImage.prompt?.trim() || "Gallery image"}
              className="max-h-[68vh] max-w-full rounded-xl object-contain shadow-2xl"
            />

            <ImagePromptPanel
              prompt={lightboxImage.prompt}
              meta={formatImageMeta(lightboxImage)}
              className="w-full max-w-2xl"
            />
          </div>
        </div>
      )}

      {confirmDeleteImage && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Delete image"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm max-md:pt-[env(safe-area-inset-top)]"
          onClick={() => {
            if (!deleteMutation.isPending) setConfirmDeleteImage(null);
          }}
        >
          <div
            className="w-full max-w-xs space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-[var(--card-foreground)] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">Delete image?</h3>
              <p className="text-xs text-[var(--muted-foreground)]">
                This permanently removes the image from this chat&apos;s gallery.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => setConfirmDeleteImage(null)}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-50"
              >
                {deleteMutation.isPending && <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
