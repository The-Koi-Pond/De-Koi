import { StickyNote, Trash2 } from "lucide-react";
import { useMemo } from "react";

import { showConfirmDialog } from "../../../../../../shared/lib/app-dialogs";
import { useChatNotes, useClearChatNotes, useDeleteChatNote } from "../../../../../catalog/chats/index";
import { ChatSettingsSection as Section } from "./ChatSettingsSections";
import { formatMemoryDate } from "./MemoryRecallMemoriesModal";

export function ConversationNotesSection({ chatId }: { chatId: string }) {
  const notesQuery = useChatNotes(chatId);
  const deleteNote = useDeleteChatNote(chatId);
  const clearNotes = useClearChatNotes(chatId);

  const notes = useMemo(() => notesQuery.data ?? [], [notesQuery.data]);
  const totalChars = useMemo(() => notes.reduce((sum, note) => sum + note.content.length, 0), [notes]);

  const handleDeleteNote = async (noteId: string) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Note",
      message: "Remove this conversation note? This cannot be undone.",
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    deleteNote.mutate(noteId);
  };

  const handleClearAll = async () => {
    if (notes.length === 0) return;
    const confirmed = await showConfirmDialog({
      title: "Clear Conversation Notes",
      message: `Delete all ${notes.length} conversation note${notes.length === 1 ? "" : "s"} for this chat? This cannot be undone.`,
      confirmLabel: "Clear all",
      tone: "destructive",
    });
    if (!confirmed) return;
    clearNotes.mutate();
  };

  return (
    <Section
      label="Conversation Notes"
      icon={<StickyNote size="0.875rem" />}
      count={notes.length}
      help="Notes saved from the linked conversation via <note>...</note> commands and injected as roleplay context."
    >
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-[var(--muted-foreground)]">
          <span className="tabular-nums">
            {notes.length} {notes.length === 1 ? "note" : "notes"} · {totalChars.toLocaleString()} chars
          </span>
          {notes.length > 0 && (
            <button
              type="button"
              disabled={clearNotes.isPending}
              onClick={() => void handleClearAll()}
              className="rounded-md px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-40"
            >
              Clear all
            </button>
          )}
        </div>

        {notesQuery.isLoading ? (
          <p className="text-xs text-[var(--muted-foreground)]">Loading conversation notes...</p>
        ) : notesQuery.isError ? (
          <p className="text-xs text-[var(--destructive)]">Couldn&apos;t load conversation notes.</p>
        ) : notes.length === 0 ? (
          <p className="rounded-lg bg-[var(--secondary)]/60 px-3 py-2 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
            No conversation notes yet. Characters in the linked conversation can save notes with{" "}
            <code className="rounded bg-[var(--background)] px-1 py-0.5 text-[0.625rem]">
              &lt;note&gt;...&lt;/note&gt;
            </code>
            .
          </p>
        ) : (
          <div className="space-y-1.5">
            {notes.map((note) => (
              <div
                key={note.id}
                className="flex items-start gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2 ring-1 ring-[var(--border)]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--foreground)]">
                    {note.content}
                  </p>
                  <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
                    {formatMemoryDate(note.createdAt)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={deleteNote.isPending}
                  onClick={() => void handleDeleteNote(note.id)}
                  title="Delete note"
                  aria-label="Delete note"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-40"
                >
                  <Trash2 size="0.75rem" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}
