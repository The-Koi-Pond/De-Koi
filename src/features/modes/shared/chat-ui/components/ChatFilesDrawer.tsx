import { useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileText, GitBranch, Loader2, Pencil, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";

import type { Chat } from "../../../../../engine/contracts/types/chat";
import { FANFIC_SOURCE_MODES } from "../../../../../engine/modes/fanfic/from-chat";
import { importApi } from "../../../../../shared/api/import-api";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import { showPromptDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import {
  chatKeys,
  confirmChatDeletion,
  useChatGroup,
  useDeleteChat,
  useDeleteChatGroup,
  useExportChat,
  useUpdateChatMetadata,
} from "../../../../catalog/chats/index";
import { MakeFromThisOptions } from "./MakeFromThis";

interface ChatFilesDrawerProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
}

function getBranchDisplayName(branch: Chat): string {
  const custom = branch.metadata?.branchName;
  if (typeof custom === "string" && custom.trim()) return custom.trim();
  return branch.name?.trim() || "Untitled branch";
}

function MakeFromChatSection({ chat }: { chat: Chat }) {
  if (!FANFIC_SOURCE_MODES.has(chat.mode)) return null;

  return (
    <section className="space-y-2 border-b border-[var(--border)]/60 pb-4">
      <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
        Make From This Chat
      </h3>
      <MakeFromThisOptions
        source={{
          id: chat.id,
          mode: chat.mode,
          characterIds: chat.characterIds,
          linked: Boolean(chat.connectedChatId),
        }}
      />
    </section>
  );
}

export function ChatFilesDrawer({ chat, open, onClose }: ChatFilesDrawerProps) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const groupId = chat.groupId ?? null;
  const { data: groupChats, isLoading: isLoadingGroup } = useChatGroup(open ? groupId : null);

  const exportChat = useExportChat();
  const updateMetadata = useUpdateChatMetadata();
  const deleteChat = useDeleteChat();
  const deleteChatGroup = useDeleteChatGroup();

  useEscapeOverlay(() => {
    if (deleteChatGroup.isPending) return true;
    onClose();
    return true;
  }, open);

  if (!open) return null;

  const chatFiles = groupChats ?? [];

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setImporting(true);
    try {
      const data = await importApi.stChatIntoGroup<{ chatId?: string; groupId?: string }>(chat.id, file);
      const newGroupId = data?.groupId ?? groupId;

      await Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.list() }),
        qc.invalidateQueries({ queryKey: chatKeys.detail(chat.id) }),
        ...(newGroupId ? [qc.invalidateQueries({ queryKey: chatKeys.group(newGroupId) })] : []),
      ]);

      if (newGroupId) {
        await qc.refetchQueries({ queryKey: chatKeys.group(newGroupId) });
      }

      if (data?.chatId) {
        setActiveChatId(data.chatId);
      }

      toast.success("Chat imported into group.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Failed to import chat file." }));
    } finally {
      setImporting(false);
    }
  };

  const handleRenameBranch = async (branch: Chat) => {
    const currentLabel = getBranchDisplayName(branch);
    const nextName = await showPromptDialog({
      title: "Rename Branch",
      message: "Enter a name for this branch:",
      defaultValue: currentLabel,
      placeholder: "Branch name",
      confirmLabel: "Save",
    });
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === currentLabel) return;
    try {
      await updateMetadata.mutateAsync({ id: branch.id, branchName: trimmed });
      toast.success("Branch renamed.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Failed to rename branch." }));
    }
  };

  const handleDeleteBranch = async (branch: Chat) => {
    const { confirmed, deleteMemories } = await confirmChatDeletion(1);
    if (!confirmed) return;

    const remaining = chatFiles.filter((item) => item.id !== branch.id);
    try {
      await deleteChat.mutateAsync({ id: branch.id, groupId, deleteMemories });
      if (branch.id === chat.id) {
        setActiveChatId(remaining[0]?.id ?? null);
        if (remaining.length === 0) onClose();
      }
      toast.success("Branch deleted.");
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Failed to delete branch." }));
    }
  };

  const handleDeleteEntireGroup = async () => {
    if (!groupId) return;
    const count = Math.max(chatFiles.length, 1);
    const { confirmed, deleteMemories } = await confirmChatDeletion(count);
    if (!confirmed) return;

    deleteChatGroup.mutate(
      { groupId, deleteMemories },
      {
        onSuccess: () => {
          setActiveChatId(null);
          onClose();
          toast.success("Chat group deleted.");
        },
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Failed to delete chat group." }));
        },
      },
    );
  };

  return (
    <>
      <div
        className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
        onClick={() => {
          if (!deleteChatGroup.isPending) onClose();
        }}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Chat Files"
        className="absolute right-0 top-0 z-50 flex h-full w-80 flex-col border-l border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl max-md:w-full max-md:pt-[env(safe-area-inset-top)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText size="1rem" className="text-[var(--primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--foreground)]">Chat Files</h2>
          </div>
          <button
            type="button"
            disabled={deleteChatGroup.isPending}
            onClick={onClose}
            aria-label="Close Chat Files"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-40"
          >
            <X size="1rem" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <section className="space-y-2 border-b border-[var(--border)]/60 pb-4">
            <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              Export Chat
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={exportChat.isPending}
                onClick={() => exportChat.mutate({ chatId: chat.id, format: "jsonl" })}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
              >
                <Upload size="0.875rem" aria-hidden="true" />
                <span>JSONL</span>
              </button>
              <button
                type="button"
                disabled={exportChat.isPending}
                onClick={() => exportChat.mutate({ chatId: chat.id, format: "text" })}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
              >
                <Upload size="0.875rem" aria-hidden="true" />
                <span>Text</span>
              </button>
            </div>
          </section>

          <MakeFromChatSection chat={chat} />

          <section className="space-y-2 border-b border-[var(--border)]/60 pb-4">
            <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              Import Chat
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              accept=".jsonl"
              onChange={(event) => void handleImportFile(event)}
              className="hidden"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
            >
              {importing ? (
                <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size="0.875rem" aria-hidden="true" />
              )}
              <span>{importing ? "Importing..." : "Import .jsonl into group"}</span>
            </button>
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                <GitBranch size="0.8125rem" aria-hidden="true" />
                <span>Branch Files</span>
              </h3>
              {groupId && <span className="text-[0.6875rem] text-[var(--muted-foreground)]">{chatFiles.length}</span>}
            </div>

            {!groupId ? (
              <p className="rounded-xl border border-[var(--border)]/60 bg-[var(--secondary)]/30 p-3 text-xs leading-relaxed text-[var(--muted-foreground)]">
                This chat is not part of a branch group yet. Branch from any message or import a{" "}
                <code className="font-mono">.jsonl</code> transcript to create grouped chat files.
              </p>
            ) : isLoadingGroup ? (
              <div className="flex items-center justify-center py-6 text-xs text-[var(--muted-foreground)]">
                <Loader2 size="1rem" className="mr-2 animate-spin" aria-hidden="true" />
                Loading branches...
              </div>
            ) : (
              <div className="space-y-2">
                <div className="space-y-1.5">
                  {chatFiles.map((branch) => {
                    const isActive = branch.id === chat.id;
                    const displayName = getBranchDisplayName(branch);
                    return (
                      <div
                        key={branch.id}
                        className={cn(
                          "group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors",
                          isActive
                            ? "border-[var(--primary)]/40 bg-[var(--primary)]/10"
                            : "border-[var(--border)] bg-[var(--secondary)]/30 hover:bg-[var(--accent)]/60",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveChatId(branch.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[var(--foreground)]">{displayName}</span>
                            {isActive && (
                              <span className="shrink-0 rounded bg-[var(--primary)]/20 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--primary)]">
                                Active
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100">
                          <button
                            type="button"
                            onClick={() => void handleRenameBranch(branch)}
                            aria-label={`Rename ${displayName}`}
                            title="Rename branch"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                          >
                            <Pencil size="0.8125rem" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteBranch(branch)}
                            disabled={deleteChat.isPending}
                            aria-label={`Delete ${displayName}`}
                            title="Delete branch"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-red-500/15 hover:text-red-400 disabled:opacity-40"
                          >
                            <Trash2 size="0.8125rem" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {chatFiles.length > 0 && (
                  <button
                    type="button"
                    disabled={deleteChatGroup.isPending}
                    onClick={() => void handleDeleteEntireGroup()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/20 disabled:opacity-50"
                  >
                    {deleteChatGroup.isPending ? (
                      <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 size="0.875rem" aria-hidden="true" />
                    )}
                    <span>Delete Entire Group</span>
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </aside>
    </>
  );
}
