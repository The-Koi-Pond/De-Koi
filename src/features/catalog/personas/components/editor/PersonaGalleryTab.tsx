import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Download, Image as ImageIcon, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";

import { galleryThumbnailPath, resolveManagedAssetThumbnailFileUrl } from "../../../../../shared/api/local-file-api";
import { CustomEmojiTagButton } from "../../../../../shared/components/ui/CustomEmojiTagButton";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { ImageUploadDropzone } from "../../../../../shared/components/ui/ImageUploadDropzone";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { keepTabInside } from "../../../../../shared/lib/focus-trap";
import { describeGalleryUploadFailures } from "../../../../../shared/lib/gallery-upload";
import {
  useDeletePersonaGalleryImage,
  usePersonaGalleryImages,
  useTagPersonaGalleryImage,
  useUploadPersonaGalleryImage,
  type PersonaGalleryImage,
} from "../../hooks/use-personas";

interface PersonaGalleryTabProps {
  personaId: string;
  personaName?: string;
}

function PersonaGalleryThumbnail({ image }: { image: PersonaGalleryImage }) {
  const [src, setSrc] = useState<string>(image.url);

  useEffect(() => {
    let cancelled = false;
    setSrc(image.url);

    const thumbPath = galleryThumbnailPath(image.filename, image.filePath);
    if (!thumbPath) return;

    void resolveManagedAssetThumbnailFileUrl("gallery", thumbPath, 256)
      .then((resolved) => {
        if (!cancelled && resolved) {
          setSrc(resolved);
        }
      })
      .catch(() => {
        // Keep image.url fallback.
      });

    return () => {
      cancelled = true;
    };
  }, [image.filePath, image.filename, image.url]);

  return (
    <img
      src={src}
      alt={image.prompt || image.filename || "Persona gallery image"}
      loading="lazy"
      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
    />
  );
}

function PersonaGalleryLightbox({ image, onClose }: { image: PersonaGalleryImage; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEscapeOverlay(() => {
    onClose();
    return true;
  }, true);

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    return () => {
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) {
        previous.focus();
      }
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    keepTabInside(event, dialogRef.current);
  };

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Persona image preview"
      onKeyDown={handleKeyDown}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm max-md:pt-[env(safe-area-inset-top)]"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="relative flex max-h-[90dvh] max-w-[92vw] flex-col items-center gap-3"
      >
        <div className="flex w-full items-center justify-end gap-2">
          <a
            href={image.url}
            download={image.filename || `persona-image-${image.id}.png`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            title="Download image"
          >
            <Download size="0.875rem" aria-hidden="true" />
            <span>Download</span>
          </a>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            title="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X size="1rem" aria-hidden="true" />
          </button>
        </div>

        <img
          src={image.url}
          alt={image.prompt || image.filename || "Persona gallery image"}
          className="max-h-[calc(90dvh-4rem)] max-w-[92vw] rounded-xl object-contain shadow-2xl"
        />
      </div>
    </div>,
    document.body,
  );
}

export function PersonaGalleryTab({ personaId, personaName }: PersonaGalleryTabProps) {
  const { data: images = [], isLoading } = usePersonaGalleryImages(personaId);
  const upload = useUploadPersonaGalleryImage(personaId);
  const remove = useDeletePersonaGalleryImage(personaId);
  const tag = useTagPersonaGalleryImage(personaId);

  const [lightboxImage, setLightboxImage] = useState<PersonaGalleryImage | null>(null);

  const handleFilesSelected = (files: File[]) => {
    upload.mutate(files, {
      onSuccess: ({ failures }) => {
        if (failures.length > 0) {
          toast.warning(describeGalleryUploadFailures(failures));
        }
      },
      onError: (error) => {
        toast.error(toUserMessage(error, { fallback: "Couldn't upload persona images. Try again." }));
      },
    });
  };

  const handleDeleteImage = async (image: PersonaGalleryImage) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Persona Image",
      message: "Are you sure you want to delete this persona image? This cannot be undone.",
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    remove.mutate(image.id, {
      onSuccess: () => {
        setLightboxImage((current) => (current?.id === image.id ? null : current));
      },
      onError: (error) => {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete persona image. Try again." }));
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold">Persona Gallery</h3>
        <HelpTooltip
          wide
          text="Store reference art or custom images for this persona. You can also tag images as custom emoji (<=256x256px) or stickers (<=512x512px)."
        />
      </div>

      <ImageUploadDropzone
        label="Upload Persona Images"
        pending={upload.isPending}
        pendingLabel="Uploading…"
        dragLabel="Drop persona images to upload"
        icon={<Upload size="1rem" aria-hidden="true" />}
        onFilesSelected={handleFilesSelected}
        className="w-full"
      />

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="shimmer aspect-square rounded-xl" />
          ))}
        </div>
      ) : images.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-[var(--border)] px-4 py-10 text-center">
          <ImageIcon size="1.5rem" className="text-[var(--muted-foreground)]/60" aria-hidden="true" />
          <p className="text-xs font-medium text-[var(--foreground)]">No persona images yet</p>
          <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
            Upload reference art, outfits, or custom emoji for {personaName || "this persona"}.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {images.map((image) => {
            const createdDate = image.createdAt ? new Date(image.createdAt).toLocaleDateString() : "";
            return (
              <div
                key={image.id}
                className="group relative aspect-square overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--secondary)]"
              >
                <button
                  type="button"
                  onClick={() => setLightboxImage(image)}
                  aria-label={`View ${image.filename || "persona image"}`}
                  className="block h-full w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                >
                  <PersonaGalleryThumbnail image={image} />
                </button>

                <CustomEmojiTagButton image={image} onApply={(patch) => tag.mutate({ imageId: image.id, patch })} />

                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2 pb-1.5 pt-5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                  <span className="truncate text-[0.625rem] text-white/85">{createdDate}</span>
                  <div className="pointer-events-auto flex shrink-0 items-center gap-1">
                    <a
                      href={image.url}
                      download={image.filename || `persona-image-${image.id}.png`}
                      onClick={(event) => event.stopPropagation()}
                      title="Download image"
                      aria-label="Download image"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white transition-colors hover:bg-black/80"
                    >
                      <Download size="0.75rem" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleDeleteImage(image);
                      }}
                      title="Delete image"
                      aria-label="Delete image"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white transition-colors hover:bg-[var(--destructive)]"
                    >
                      <Trash2 size="0.75rem" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxImage && <PersonaGalleryLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />}
    </div>
  );
}
