import { lazy, Suspense, useEffect, useState } from "react";
import { Folder, FolderOpen, GitBranch, Loader2, Trash2 } from "lucide-react";

import type { ChatFolder } from "../../../engine/contracts/types/chat";
import type { ChatListItem } from "../../../features/catalog/chats/sidebar";
import { Modal } from "../../../shared/components/ui/Modal";
import { parseChatMetadata } from "../../../shared/lib/chat-display";
import { extractChatTags } from "./chat-sidebar-helpers";

const TagInput = lazy(() =>
  import("../../../shared/components/ui/TagInput").then((module) => ({ default: module.TagInput })),
);

export interface DeleteBranchTarget {
  chat: ChatListItem;
  branchCount: number;
}

export interface ChatSidebarModalsProps {
  tagEditChat: ChatListItem | null;
  allTags: readonly string[];
  onCloseTagEdit: () => void;
  onSaveTags: (chatId: string, tags: string[]) => void;

  deleteBranchTarget: DeleteBranchTarget | null;
  onCloseDeleteBranch: () => void;
  onDeleteSingleBranch: (chat: ChatListItem) => void;
  onDeleteEntireGroup: (chat: ChatListItem) => void;

  batchMoveOpen: boolean;
  selectedCount: number;
  modeFolders: readonly ChatFolder[];
  onCloseBatchMove: () => void;
  onBatchMoveToFolder: (folderId: string | null) => void;
}

export function ChatSidebarModals({
  tagEditChat,
  allTags,
  onCloseTagEdit,
  onSaveTags,
  deleteBranchTarget,
  onCloseDeleteBranch,
  onDeleteSingleBranch,
  onDeleteEntireGroup,
  batchMoveOpen,
  selectedCount,
  modeFolders,
  onCloseBatchMove,
  onBatchMoveToFolder,
}: ChatSidebarModalsProps) {
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [tagInputValue, setTagInputValue] = useState("");

  useEffect(() => {
    if (!tagEditChat) return;
    setDraftTags(extractChatTags(parseChatMetadata(tagEditChat.metadata)));
    setTagInputValue("");
  }, [tagEditChat]);

  const handleSaveTags = () => {
    if (!tagEditChat) return;
    const pending = tagInputValue
      .split(/[,.\n]/)
      .map((item) => item.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const seen = new Set(draftTags.map((tag) => tag.toLowerCase()));
    const merged = [...draftTags];
    for (const tag of pending) {
      const key = tag.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(tag);
      }
    }
    onSaveTags(tagEditChat.id, merged);
    onCloseTagEdit();
  };

  return (
    <>
      <Modal open={tagEditChat !== null} onClose={onCloseTagEdit} title="Edit Tags" width="max-w-sm">
        {tagEditChat && (
          <div className="space-y-4">
            <p className="truncate text-xs text-[var(--muted-foreground)]">{tagEditChat.name || "Untitled chat"}</p>
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-4 text-xs text-[var(--muted-foreground)]">
                  <Loader2 size="0.875rem" className="mr-2 animate-spin" />
                  Loading tag editor…
                </div>
              }
            >
              <TagInput
                tags={draftTags}
                inputValue={tagInputValue}
                onInputChange={setTagInputValue}
                onTagsChange={setDraftTags}
                suggestions={allTags}
                placeholder="Add tags (comma or Enter)..."
                inputAriaLabel="Add chat tags"
                separatorPattern={/[,.\n]/}
                showClearAll={false}
              />
            </Suspense>
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDraftTags([]);
                  setTagInputValue("");
                }}
                disabled={draftTags.length === 0 && !tagInputValue.trim()}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleSaveTags}
                className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:brightness-110"
              >
                Save tags
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={deleteBranchTarget !== null} onClose={onCloseDeleteBranch} title="Delete Chat" width="max-w-sm">
        {deleteBranchTarget && (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
              <span className="font-semibold text-[var(--foreground)]">
                {deleteBranchTarget.chat.name || "Untitled chat"}
              </span>{" "}
              is part of a branch group with {deleteBranchTarget.branchCount} branches. Choose what to delete:
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = deleteBranchTarget.chat;
                  onCloseDeleteBranch();
                  onDeleteSingleBranch(target);
                }}
                className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <Trash2 size="0.8125rem" aria-hidden="true" />
                Delete This Chat Only
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deleteBranchTarget.chat;
                  onCloseDeleteBranch();
                  onDeleteEntireGroup(target);
                }}
                className="flex items-center justify-center gap-2 rounded-lg bg-[var(--destructive)]/15 px-3 py-2 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/25"
              >
                <GitBranch size="0.8125rem" aria-hidden="true" />
                Delete Entire Group
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={batchMoveOpen} onClose={onCloseBatchMove} title="Move to Folder" width="max-w-sm">
        <div className="space-y-2">
          <p className="text-xs text-[var(--muted-foreground)]">
            Move {selectedCount} selected {selectedCount === 1 ? "chat" : "chats"} to:
          </p>
          <div className="max-h-64 space-y-1 overflow-y-auto pt-1">
            <button
              type="button"
              onClick={() => {
                onBatchMoveToFolder(null);
                onCloseBatchMove();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              <FolderOpen size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
              <span>Unfiled</span>
            </button>
            {modeFolders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  onBatchMoveToFolder(folder.id);
                  onCloseBatchMove();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <Folder
                  size="0.875rem"
                  className="shrink-0 text-[var(--muted-foreground)]"
                  style={folder.color ? { color: folder.color } : undefined}
                  aria-hidden="true"
                />
                <span className="truncate">{folder.name}</span>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
}
