import { RefreshCw, X } from "lucide-react";
import type { MessageAttachment } from "../../../../../../engine/contracts/types/chat";
import { useUpdateMessageExtra } from "../../../../../catalog/chats/index";
import { isImageMessageAttachment } from "../../lib/message-attachments";
import type { SaveMomentSource } from "../../lib/save-moment";
import { MessageAttachmentImagePreview } from "../MessageAttachmentImagePreview";
import { IMAGE_URL_RE } from "./chat-message-html";

interface MessageAttachmentsListProps {
  chatId: string;
  messageId: string;
  messageContent: string;
  editing: boolean;
  attachments: MessageAttachment[];
  saveMomentSource: SaveMomentSource;
  onOpenLightbox: (src: string, prompt: string | null) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
}

export function MessageAttachmentsList({
  chatId,
  messageId,
  messageContent,
  editing,
  attachments,
  saveMomentSource,
  onOpenLightbox,
  onIllustrateMoment,
}: MessageAttachmentsListProps) {
  const updateMessageExtra = useUpdateMessageExtra(chatId);

  if (editing || attachments.length === 0 || IMAGE_URL_RE.test(messageContent.trim())) {
    return null;
  }

  const imageAttachments = attachments
    .map((attachment, index) => ({ attachment, index }))
    .filter(({ attachment }) => isImageMessageAttachment(attachment));

  if (imageAttachments.length === 0) return null;

  const removeAttachmentAt = async (removeIndex: number) => {
    const remaining = attachments.filter((_, idx) => idx !== removeIndex);
    await updateMessageExtra.mutateAsync({
      messageId,
      extra: { attachments: remaining },
    });
  };

  const handleRegenerateAttachment = async (removeIndex: number) => {
    if (!onIllustrateMoment) return;
    await removeAttachmentAt(removeIndex);
    await onIllustrateMoment(saveMomentSource);
  };

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {imageAttachments.map(({ attachment, index }) => (
        <MessageAttachmentImagePreview
          key={`${attachment.galleryId ?? attachment.filename ?? attachment.url ?? "img"}-${index}`}
          attachment={attachment}
          className="group/att relative inline-block overflow-hidden rounded-lg border border-[var(--border)]/60 bg-black/10"
          buttonClassName="block cursor-zoom-in overflow-hidden focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          imageClassName="max-h-64 max-w-full rounded-lg object-contain sm:max-w-sm"
          onOpen={(src, event) => {
            event.stopPropagation();
            onOpenLightbox(src, attachment.prompt ?? null);
          }}
        >
          <div className="pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover/att:pointer-events-auto group-hover/att:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
            {onIllustrateMoment && (
              <button
                type="button"
                aria-label="Regenerate image"
                title="Regenerate image"
                onClick={(event) => {
                  event.stopPropagation();
                  void handleRegenerateAttachment(index);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/90 transition-colors hover:bg-black/90"
              >
                <RefreshCw size="0.75rem" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              aria-label="Remove image"
              title="Remove image"
              onClick={(event) => {
                event.stopPropagation();
                void removeAttachmentAt(index);
              }}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/90 transition-colors hover:bg-red-600/90"
            >
              <X size="0.75rem" aria-hidden="true" />
            </button>
          </div>
        </MessageAttachmentImagePreview>
      ))}
    </div>
  );
}
