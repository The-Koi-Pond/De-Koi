import { CheckSquare, ListChecks, Loader2, MessageCircleHeart, Plus, Square, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { dekiSessionMessageCount, type DekiSession } from "../../engine/deki/deki-history";
import { showConfirmDialog } from "../../shared/lib/app-dialogs";
import { cn } from "../../shared/lib/utils";
import { ColumnCollapseButton } from "./ColumnCollapseButton";
import {
  getDekiBatchDeleteCopy,
  getSelectedDekiSessionIds,
  toggleDekiSessionSelection,
} from "./deki-sidebar-selection";

const NARROW_VIEWPORT_WIDTH_PX = 768;

export interface DekiSidebarProps {
  sessions: readonly DekiSession[];
  activeSessionId: string | null;
  unreadSessionIds: ReadonlySet<string>;
  loading: boolean;
  error: string | null;
  creatingSession?: boolean;
  deletingSessionId?: string | null;
  onSelectSession: (sessionId: string) => void | Promise<void>;
  onCreateSession: () => void | Promise<void>;
  onDeleteSession: (sessionId: string) => void | Promise<void>;
  onDeleteSessions: (sessionIds: readonly string[]) => void | Promise<void>;
  onRetry?: () => void;
  onRequestClose: () => void;
  onCollapse?: () => void;
}

function formatSessionMeta(session: DekiSession): string {
  const count = dekiSessionMessageCount(session);
  if (count === null) return "Deki chat";
  if (count === 0) return "New chat";
  return `${count} ${count === 1 ? "message" : "messages"}`;
}

export function DekiSidebar({
  sessions,
  activeSessionId,
  unreadSessionIds,
  loading,
  error,
  creatingSession = false,
  deletingSessionId = null,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  onDeleteSessions,
  onRetry,
  onRequestClose,
  onCollapse,
}: DekiSidebarProps) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  const orderedSessionIds = useMemo(() => sessions.map((session) => session.id), [sessions]);
  const selectedSessionIds = useMemo(
    () => getSelectedDekiSessionIds(selectedIds, orderedSessionIds),
    [orderedSessionIds, selectedIds],
  );

  useEffect(() => {
    if (sessions.length <= 1 && selectionMode) {
      setSelectionMode(false);
      setSelectedIds(new Set());
    }
  }, [selectionMode, sessions.length]);

  const closeIfNarrow = () => {
    if (typeof window !== "undefined" && window.innerWidth < NARROW_VIEWPORT_WIDTH_PX) {
      onRequestClose();
    }
  };

  const handleOpenSession = (sessionId: string) => {
    if (selectionMode) {
      setSelectedIds((current) => toggleDekiSessionSelection(current, sessionId));
      return;
    }
    void onSelectSession(sessionId);
    closeIfNarrow();
  };

  const handleCreateSession = () => {
    void onCreateSession();
    closeIfNarrow();
  };

  const handleDeleteSingle = async (session: DekiSession) => {
    const copy = getDekiBatchDeleteCopy(1);
    const confirmed = await showConfirmDialog({
      title: copy.title,
      message: `Delete "${session.title || "New Deki Chat"}"?`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    await onDeleteSession(session.id);
  };

  const handleDeleteSelected = async () => {
    if (selectedSessionIds.length === 0 || batchDeleting) return;
    const copy = getDekiBatchDeleteCopy(selectedSessionIds.length);
    const confirmed = await showConfirmDialog({
      title: copy.title,
      message: copy.message,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    setBatchDeleting(true);
    try {
      await onDeleteSessions(selectedSessionIds);
      setSelectedIds(new Set());
      setSelectionMode(false);
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleRowKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, sessionId: string) => {
    if (event.repeat) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    handleOpenSession(sessionId);
  };

  return (
    <nav data-component="DekiSidebar" aria-label="Deki-senpai chats" className="flex h-full flex-col">
      <div
        className={cn(
          "mari-sidebar-header flex h-12 shrink-0 items-center justify-between gap-2 px-3",
          onCollapse && "pl-0",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 self-stretch">
          {onCollapse && <ColumnCollapseButton onCollapse={onCollapse} />}
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/15 text-[var(--primary)]">
              <MessageCircleHeart size="0.9rem" aria-hidden />
            </div>
            <h2 className="de-koi-display-title truncate text-sm font-semibold text-[var(--foreground)]">
              Deki-senpai
            </h2>
          </div>
        </div>
        {!onCollapse && (
          <button
            type="button"
            onClick={onRequestClose}
            aria-label="Close Deki chats"
            title="Close Deki chats"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--sidebar-accent)] hover:text-[var(--foreground)] active:scale-90"
          >
            <X size="1rem" aria-hidden />
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--sidebar-border)] px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          Chat History
        </span>
        <div className="flex items-center gap-1">
          {sessions.length > 1 && (
            <button
              type="button"
              onClick={() => {
                setSelectionMode((prev) => {
                  if (prev) setSelectedIds(new Set());
                  return !prev;
                });
              }}
              aria-label={selectionMode ? "Exit selection mode" : "Select Deki chats"}
              aria-pressed={selectionMode}
              title={selectionMode ? "Cancel selection" : "Select chats"}
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
                selectionMode
                  ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <ListChecks size="0.875rem" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={handleCreateSession}
            disabled={creatingSession}
            aria-label="New Deki chat"
            title="New Deki chat"
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {creatingSession ? (
              <Loader2 size="0.75rem" className="animate-spin" aria-hidden />
            ) : (
              <Plus size="0.8rem" aria-hidden />
            )}
            <span>New</span>
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && sessions.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--muted-foreground)]">
            <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden />
            <span>Loading Deki chats...</span>
          </div>
        ) : error && sessions.length === 0 ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3 text-center text-xs">
            <p className="text-[var(--muted-foreground)]">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
              >
                Try again
              </button>
            )}
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-[var(--muted-foreground)]">
            No Deki-senpai chats yet. Start one to ask questions or get help.
          </div>
        ) : (
          <ul className="space-y-1">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              const isUnread = unreadSessionIds.has(session.id);
              const isSelected = selectedIds.has(session.id);
              const isDeleting = deletingSessionId === session.id;
              const title = session.title?.trim() || "New Deki Chat";

              return (
                <li key={session.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    data-deki-session-id={session.id}
                    data-deki-session-unread={isUnread ? "true" : "false"}
                    aria-current={!selectionMode && isActive ? "true" : undefined}
                    onClick={() => handleOpenSession(session.id)}
                    onKeyDown={(event) => handleRowKeyDown(event, session.id)}
                    className={cn(
                      "group relative flex items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]",
                      isActive && !selectionMode
                        ? "bg-[var(--accent)] text-[var(--foreground)]"
                        : "text-[var(--foreground)]/85 hover:bg-[var(--accent)]/55",
                      isSelected && selectionMode && "bg-[var(--primary)]/12 ring-1 ring-[var(--primary)]/35",
                    )}
                  >
                    {selectionMode && (
                      <span className="shrink-0 text-[var(--primary)]" aria-hidden>
                        {isSelected ? (
                          <CheckSquare size="0.95rem" />
                        ) : (
                          <Square size="0.95rem" className="text-[var(--muted-foreground)]" />
                        )}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {isUnread && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]"
                            aria-label="Unread reply"
                          />
                        )}
                        <span className="truncate text-xs font-medium">{title}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[var(--muted-foreground)]">
                        {formatSessionMeta(session)}
                      </div>
                    </div>

                    {!selectionMode && (
                      <button
                        type="button"
                        disabled={isDeleting}
                        aria-label={`Delete ${title}`}
                        title="Delete"
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleDeleteSingle(session);
                        }}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] opacity-0 transition-opacity hover:bg-rose-500/15 hover:text-rose-400 focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100 disabled:opacity-40"
                      >
                        {isDeleting ? (
                          <Loader2 size="0.8rem" className="animate-spin" aria-hidden />
                        ) : (
                          <Trash2 size="0.8rem" aria-hidden />
                        )}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {selectionMode && (
        <div className="mari-sidebar-footer flex shrink-0 items-center justify-between gap-2 border-t border-[var(--sidebar-border)] px-3 py-2 text-xs">
          <span className="font-medium text-[var(--muted-foreground)]">{selectedSessionIds.length} selected</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectionMode(false);
                setSelectedIds(new Set());
              }}
              className="rounded-lg border border-[var(--border)] px-2.5 py-1 font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedSessionIds.length === 0 || batchDeleting}
              aria-label="Delete selected Deki chats"
              onClick={() => void handleDeleteSelected()}
              className="rounded-lg bg-rose-600 px-2.5 py-1 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </nav>
  );
}
