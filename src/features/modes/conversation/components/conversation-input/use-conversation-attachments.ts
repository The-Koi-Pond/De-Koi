import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { prepareImageAttachment } from "../../../../../shared/lib/chat-attachment-images";
import {
  ephemeralAttachmentDrafts,
  type EphemeralAttachmentDraft,
} from "../../../../../shared/lib/ephemeral-attachment-drafts";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { blobToDataUrl, loadUrlBlob } from "../../../../../shared/lib/url-blob";
import { attachmentTooLargeMessage, attachmentUnreadableMessage } from "../../../shared/chat-ui/index";
import {
  isImageFile,
  MAX_ATTACHMENT_BYTES,
  normalizeDataUrlMime,
  resolveTextAttachmentMime,
} from "./conversation-input-helpers";

const ATTACHMENT_SCOPE = "conversation" as const;

export function useConversationAttachments(activeChatId: string | null) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<EphemeralAttachmentDraft[]>(() =>
    activeChatId ? ephemeralAttachmentDrafts.read("conversation", activeChatId) : [],
  );
  const [pendingReadCount, setPendingReadCount] = useState<number>(() =>
    activeChatId ? ephemeralAttachmentDrafts.pendingReads(ATTACHMENT_SCOPE, activeChatId) : 0,
  );
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!activeChatId) {
      setAttachments([]);
      setPendingReadCount(0);
      return;
    }

    const syncFromOwner = () => {
      setAttachments(ephemeralAttachmentDrafts.read("conversation", activeChatId));
      setPendingReadCount(ephemeralAttachmentDrafts.pendingReads(ATTACHMENT_SCOPE, activeChatId));
    };

    syncFromOwner();
    return ephemeralAttachmentDrafts.subscribe((mode, chatId) => {
      if (mode === ATTACHMENT_SCOPE && chatId === activeChatId) {
        syncFromOwner();
      }
    });
  }, [activeChatId]);

  const addFiles = useCallback(
    async (fileList: FileList | readonly File[]) => {
      const targetChatId = activeChatId;
      if (!targetChatId) return;

      const files = Array.from(fileList);
      if (files.length === 0) return;

      await Promise.all(
        files.map(async (file) => {
          if (file.size > MAX_ATTACHMENT_BYTES) {
            toast.error(attachmentTooLargeMessage(file.name));
            return;
          }

          const image = isImageFile(file);
          const textMime = image ? null : resolveTextAttachmentMime(file);
          if (!image && !textMime) {
            toast.error(attachmentUnreadableMessage(file.name));
            return;
          }

          ephemeralAttachmentDrafts.adjustPendingReads(ATTACHMENT_SCOPE, targetChatId, 1);
          try {
            if (image) {
              const prepared = await prepareImageAttachment(file, file.name || "image");
              ephemeralAttachmentDrafts.append(ATTACHMENT_SCOPE, targetChatId, {
                type: prepared.type,
                data: prepared.data,
                name: prepared.name,
              });
            } else if (textMime) {
              const rawDataUrl = await blobToDataUrl(file);
              ephemeralAttachmentDrafts.append(ATTACHMENT_SCOPE, targetChatId, {
                type: textMime,
                data: normalizeDataUrlMime(rawDataUrl, textMime),
                name: file.name || "attachment.txt",
              });
            }
          } catch {
            toast.error(attachmentUnreadableMessage(file.name));
          } finally {
            ephemeralAttachmentDrafts.adjustPendingReads(ATTACHMENT_SCOPE, targetChatId, -1);
          }
        }),
      );
    },
    [activeChatId],
  );

  const addGifUrl = useCallback(
    async (gifUrl: string) => {
      const targetChatId = activeChatId;
      if (!targetChatId) return;

      ephemeralAttachmentDrafts.adjustPendingReads(ATTACHMENT_SCOPE, targetChatId, 1);
      try {
        const blob = await loadUrlBlob(gifUrl, { errorMessage: "Couldn't load that GIF." });
        const prepared = await prepareImageAttachment(blob, "reaction.gif");
        ephemeralAttachmentDrafts.append(ATTACHMENT_SCOPE, targetChatId, {
          type: prepared.type,
          data: prepared.data,
          name: prepared.name,
        });
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't attach that GIF. Try again." }));
      } finally {
        ephemeralAttachmentDrafts.adjustPendingReads(ATTACHMENT_SCOPE, targetChatId, -1);
      }
    },
    [activeChatId],
  );

  const removeAttachment = useCallback(
    (index: number) => {
      if (!activeChatId) return;
      const current = ephemeralAttachmentDrafts.read("conversation", activeChatId);
      const next = current.filter((_, i) => i !== index);
      ephemeralAttachmentDrafts.replace(ATTACHMENT_SCOPE, activeChatId, next);
    },
    [activeChatId],
  );

  const clearAttachments = useCallback(
    (chatId?: string) => {
      const target = chatId ?? activeChatId;
      if (!target) return;
      ephemeralAttachmentDrafts.clear(ATTACHMENT_SCOPE, target);
    },
    [activeChatId],
  );

  const restoreAttachments = useCallback((chatId: string, saved: readonly EphemeralAttachmentDraft[]) => {
    if (saved.length === 0) return;
    ephemeralAttachmentDrafts.replace(ATTACHMENT_SCOPE, chatId, saved);
  }, []);

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.files && event.target.files.length > 0) {
        void addFiles(event.target.files);
      }
      event.target.value = "";
    },
    [addFiles],
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragging(false);
      if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
        void addFiles(event.dataTransfer.files);
      }
    },
    [addFiles],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return;

      const files: File[] = [];
      if (clipboard.items) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind === "file") {
            const file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      }
      if (files.length === 0 && clipboard.files && clipboard.files.length > 0) {
        files.push(...Array.from(clipboard.files));
      }

      if (files.length > 0) {
        event.preventDefault();
        void addFiles(files);
      }
    },
    [addFiles],
  );

  return {
    attachments,
    isReadingAttachments: pendingReadCount > 0,
    isDragging,
    fileInputRef,
    addGifUrl,
    removeAttachment,
    clearAttachments,
    restoreAttachments,
    handleFileInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
  };
}
