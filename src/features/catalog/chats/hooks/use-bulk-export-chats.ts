import { toast } from "sonner";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { getExportErrorMessage } from "../../../shared/lib/export-feedback";
import { listChatIdsForExport, loadChatsForExport } from "../lib/chat-export-loader";
import type { BulkChatExportFormat } from "../lib/chat-transcript-export";
import { downloadBlobFile, downloadTextFile } from "../lib/download";

interface BulkExportChatsInput {
  scope: "selected" | "all";
  format: BulkChatExportFormat;
  chatIds?: string[];
}

export function useBulkExportChats() {
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: async (input: BulkExportChatsInput) => {
      const chatIds = input.scope === "all" ? await listChatIdsForExport(storageApi) : (input.chatIds ?? []);
      const loaded = await loadChatsForExport(storageApi, chatIds);
      const dateStamp = new Date().toISOString().slice(0, 10);

      if (input.format === "jsonl" || input.format === "text") {
        const [{ buildChatTranscriptZipFiles }, { createStoredZip }] = await Promise.all([
          import("../lib/chat-transcript-export"),
          import("../../../../shared/lib/zip"),
        ]);
        const files = buildChatTranscriptZipFiles(loaded, input.format);
        const blob = createStoredZip(files);
        const result = await downloadBlobFile(blob, `chat-transcripts-${input.format}-${dateStamp}.zip`);
        return { result, count: loaded.length };
      }

      const payload = {
        format: "marinara-chat-bulk",
        version: 1,
        exportedAt: new Date().toISOString(),
        count: loaded.length,
        chats: loaded.map(({ chat, messages }) => ({
          ...chat,
          messages,
        })),
      };
      const result = await downloadTextFile(
        JSON.stringify(payload, null, 2),
        `marinara-chats-${dateStamp}.json`,
        "application/json;charset=utf-8",
      );
      return { result, count: loaded.length };
    },
    onSuccess: ({ result, count }) => {
      if (result !== "cancelled") {
        toast.success(`Exported ${count} chat${count === 1 ? "" : "s"}.`);
      }
    },
    onError: (error) => {
      toast.error(getExportErrorMessage(error, "Couldn't export chats. Try again."));
    },
  });
}
