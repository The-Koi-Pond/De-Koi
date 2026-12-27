import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { prepareImageAttachment } from "../../../../../../shared/lib/chat-attachment-images";
import {
  ephemeralAttachmentDrafts,
  type EphemeralAttachmentDraft,
} from "../../../../../../shared/lib/ephemeral-attachment-drafts";
import { blobToDataUrl } from "../../../../../../shared/lib/url-blob";
import { attachmentTooLargeMessage, attachmentUnreadableMessage } from "../../lib/chat-input-errors";
import {
  inferTextMimeType,
  isImageFile,
  isSupportedTextFile,
  MAX_ATTACHMENT_BYTES,
  type ChatInputMode,
} from "./chat-input-helpers";

interface UseChatInputAttachmentsOptions {
  mode: ChatInputMode;
  activeChatId: string | null;
}

export function useChatInputAttachments({ mode, activeChatId }: UseChatInputAttachmentsOptions) {
  const [attachments, setAttachments] = useState<EphemeralAttachmentDraft[]>(() =>
    activeChatId ? ephemeralAttachmentDrafts.read(mode, activeChatId) : [],
  );
  const [isReadingAttachments, setIsReadingAttachments] = useState(() =>
    activeChatId ? ephemeralAttachmentDrafts.pendingReads(mode, activeChatId) > 0 : false,
  );
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<EphemeralAttachmentDraft[]>(attachments);
  attachmentsRef.current = attachments;
  const activeChatIdRef = useRef<string | null>(activeChatId);
  activeChatIdRef.current = activeChatId;
  const prevChatRef = useRef<{ mode: ChatInputMode; chatId: string | null }>({ mode, chatId: activeChatId });

  useEffect(() => {
    const prev = prevChatRef.current;
    if (prev.chatId && (prev.chatId !== activeChatId || prev.mode !== mode)) {
      ephemeralAttachmentDrafts.replace(prev.mode, prev.chatId, attachmentsRef.current);
    }
    prevChatRef.current = { mode, chatId: activeChatId };

    if (!activeChatId) {
      setAttachments([]);
      setIsReadingAttachments(false);
      return;
    }

    const restored = ephemeralAttachmentDrafts.read(mode, activeChatId);
    attachmentsRef.current = restored;
    setAttachments(restored);
    setIsReadingAttachments(ephemeralAttachmentDrafts.pendingReads(mode, activeChatId) > 0);
  }, [activeChatId, mode]);

  useEffect(() => {
    return () => {
      const current = prevChatRef.current;
      if (current.chatId) {
        ephemeralAttachmentDrafts.replace(current.mode, current.chatId, attachmentsRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return ephemeralAttachmentDrafts.subscribe((changedMode, changedChatId) => {
      if (changedMode !== mode || changedChatId !== activeChatIdRef.current) return;
      const next = ephemeralAttachmentDrafts.read(mode, changedChatId);
      attachmentsRef.current = next;
      setAttachments(next);
      setIsReadingAttachments(ephemeralAttachmentDrafts.pendingReads(mode, changedChatId) > 0);
    });
  }, [mode]);

  const addFiles = useCallback(
    (incoming: FileList | readonly File[]) => {
      const originChatId = activeChatIdRef.current;
      if (!originChatId) return;

      const files = Array.from(incoming);
      for (const file of files) {
        const displayName = file.name || "attachment";
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toast.error(attachmentTooLargeMessage(file.name));
          continue;
        }

        const isImg = isImageFile(file);
        const isTxt = !isImg && isSupportedTextFile(file);
        if (!isImg && !isTxt) {
          toast.error(
            `Unsupported file type: "${displayName}". Attach an image or text file (.txt, .md, .json, .jsonl, .csv, .log, .xml, .yaml, .yml).`,
          );
          continue;
        }

        ephemeralAttachmentDrafts.adjustPendingReads(mode, originChatId, 1);
        void (async () => {
          try {
            if (isImg) {
              const prepared = await prepareImageAttachment(file, displayName);
              ephemeralAttachmentDrafts.append(mode, originChatId, {
                type: prepared.type,
                data: prepared.data,
                name: prepared.name,
              });
            } else {
              const data = await blobToDataUrl(file, "Failed to read file");
              ephemeralAttachmentDrafts.append(mode, originChatId, {
                type: inferTextMimeType(file),
                data,
                name: displayName,
              });
            }
          } catch {
            toast.error(attachmentUnreadableMessage(displayName));
          } finally {
            ephemeralAttachmentDrafts.adjustPendingReads(mode, originChatId, -1);
          }
        })();
      }
    },
    [mode],
  );

  const removeAttachment = useCallback(
    (index: number) => {
      const chatId = activeChatIdRef.current;
      const next = attachmentsRef.current.filter((_, idx) => idx !== index);
      attachmentsRef.current = next;
      setAttachments(next);
      if (chatId) {
        ephemeralAttachmentDrafts.replace(mode, chatId, next);
      }
    },
    [mode],
  );

  const replaceAttachments = useCallback(
    (chatId: string, next: readonly EphemeralAttachmentDraft[]) => {
      ephemeralAttachmentDrafts.replace(mode, chatId, next);
      if (chatId === activeChatIdRef.current) {
        const copied = next.map((item) => ({ ...item }));
        attachmentsRef.current = copied;
        setAttachments(copied);
      }
    },
    [mode],
  );

  const clearAttachments = useCallback(
    (chatId?: string | null) => {
      const targetChatId = chatId ?? activeChatIdRef.current;
      if (targetChatId) {
        ephemeralAttachmentDrafts.clear(mode, targetChatId);
      }
      if (!targetChatId || targetChatId === activeChatIdRef.current) {
        attachmentsRef.current = [];
        setAttachments([]);
      }
    },
    [mode],
  );

  const getAttachments = useCallback((): EphemeralAttachmentDraft[] => {
    return attachmentsRef.current.map((item) => ({ ...item }));
  }, []);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.files?.length) {
        addFiles(event.target.files);
      }
      event.target.value = "";
    },
    [addFiles],
  );

  const handleDragOver = useCallback((event: DragEvent) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((event: DragEvent) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setIsDragging(false);
      if (event.dataTransfer?.files?.length) {
        addFiles(event.dataTransfer.files);
      }
    },
    [addFiles],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = event.clipboardData?.items;
      if (!items?.length) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        addFiles(files);
      }
    },
    [addFiles],
  );

  return {
    attachments,
    isReadingAttachments,
    isDragging,
    fileInputRef,
    getAttachments,
    removeAttachment,
    replaceAttachments,
    clearAttachments,
    openFilePicker,
    handleFileInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
  };
}
