import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Brain, X } from "lucide-react";
import type { MessageExtra } from "../../../../../../engine/contracts/types/chat";
import { GenerationReplayDetailsModal } from "../GenerationReplayDetailsModal";
import { ImagePromptPanel } from "../ImagePromptPanel";

type GenerationReplay = NonNullable<MessageExtra["generationReplay"]>;

interface MessageOverlaysProps {
  showThinking: boolean;
  thinking: string | null;
  onCloseThinking: () => void;
  showGenerationReplay: boolean;
  generationReplay: GenerationReplay | null;
  onCloseGenerationReplay: () => void;
  lightboxSrc: string | null;
  lightboxPrompt: string | null;
  onCloseLightbox: () => void;
}

export function MessageOverlays({
  showThinking,
  thinking,
  onCloseThinking,
  showGenerationReplay,
  generationReplay,
  onCloseGenerationReplay,
  lightboxSrc,
  lightboxPrompt,
  onCloseLightbox,
}: MessageOverlaysProps) {
  useEffect(() => {
    if (!showThinking && !lightboxSrc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lightboxSrc) onCloseLightbox();
      else if (showThinking) onCloseThinking();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxSrc, onCloseLightbox, onCloseThinking, showThinking]);

  const portalTarget = typeof document !== "undefined" ? document.body : null;

  return (
    <>
      {showThinking &&
        thinking &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            onClick={onCloseThinking}
            role="dialog"
            aria-modal="true"
            aria-label="Model Thoughts"
          >
            <div
              className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                  <Brain size="1rem" className="text-[var(--primary)]" aria-hidden="true" />
                  <span>Model Thoughts</span>
                </div>
                <button
                  type="button"
                  onClick={onCloseThinking}
                  aria-label="Close thoughts"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="1rem" aria-hidden="true" />
                </button>
              </div>
              <div className="overflow-y-auto px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-[var(--muted-foreground)]">
                {thinking}
              </div>
            </div>
          </div>,
          portalTarget,
        )}

      {generationReplay && (
        <GenerationReplayDetailsModal
          open={showGenerationReplay}
          replay={generationReplay}
          onClose={onCloseGenerationReplay}
        />
      )}

      {lightboxSrc &&
        portalTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/85 p-4 backdrop-blur-sm"
            onClick={onCloseLightbox}
            role="dialog"
            aria-modal="true"
            aria-label="Image preview"
          >
            <button
              type="button"
              onClick={onCloseLightbox}
              aria-label="Close image"
              className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white/90 transition-colors hover:bg-black/80"
            >
              <X size="1.125rem" aria-hidden="true" />
            </button>
            <img
              src={lightboxSrc}
              alt=""
              className="max-h-[82vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
            {lightboxPrompt && (
              <div className="w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
                <ImagePromptPanel prompt={lightboxPrompt} />
              </div>
            )}
          </div>,
          portalTarget,
        )}
    </>
  );
}
