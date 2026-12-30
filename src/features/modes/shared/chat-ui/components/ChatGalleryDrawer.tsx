import { Images, X } from "lucide-react";

import type { Chat } from "../../../../../engine/contracts/types/chat";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import type { SaveMomentSource } from "../lib/save-moment";
import { ChatGallery } from "./ChatGallery";

interface ChatGalleryDrawerProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
  onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>;
}

export function ChatGalleryDrawer({ chat, open, onClose, onIllustrate }: ChatGalleryDrawerProps) {
  useEscapeOverlay(() => {
    onClose();
    return true;
  }, open);

  if (!open) return null;

  return (
    <>
      <div className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[1px]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Gallery"
        className="absolute right-0 top-0 z-50 flex h-full w-80 flex-col border-l border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl max-md:w-full max-md:pt-[env(safe-area-inset-top)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Images size="1rem" className="text-[var(--primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--foreground)]">Gallery</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Gallery"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="1rem" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <ChatGallery chat={chat} onIllustrate={onIllustrate} />
        </div>
      </aside>
    </>
  );
}
