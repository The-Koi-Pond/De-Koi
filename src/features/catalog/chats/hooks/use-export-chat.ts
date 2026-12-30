import { toast } from "sonner";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { getExportErrorMessage } from "../../../shared/lib/export-feedback";
import { loadChatsForExport } from "../lib/chat-export-loader";
import {
  chatExportFilename,
  formatChatJsonl,
  formatChatText,
  type ChatTranscriptExportFormat,
} from "../lib/chat-transcript-export";
import { downloadTextFile } from "../lib/download";

interface ExportChatInput {
  chatId: string;
  format: ChatTranscriptExportFormat;
}

export function useExportChat() {
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: async ({ chatId, format }: ExportChatInput) => {
      const [loaded] = await loadChatsForExport(storageApi, [chatId], 1);
      if (!loaded) throw new Error("Chat was not found.");
      const filename = chatExportFilename(loaded.chat, format);
      const contents =
        format === "text"
          ? formatChatText(loaded.chat, loaded.messages, loaded.names)
          : formatChatJsonl(loaded.chat, loaded.messages, loaded.names);
      const mimeType = format === "text" ? "text/plain;charset=utf-8" : "application/x-ndjson;charset=utf-8";
      const result = await downloadTextFile(contents, filename, mimeType);
      return { result, format, filename };
    },
    onSuccess: ({ result, format }) => {
      if (result !== "cancelled") {
        toast.success(format === "text" ? "Chat exported as text." : "Chat exported as JSONL.");
      }
    },
    onError: (error) => {
      toast.error(getExportErrorMessage(error, "Couldn't export that chat. Try again."));
    },
  });
}
