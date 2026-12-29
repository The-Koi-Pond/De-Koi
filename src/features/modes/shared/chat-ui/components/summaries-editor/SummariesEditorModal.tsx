import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Info, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, DaySummaryEntry, WeekSummaryEntry } from "../../../../../../engine/contracts/types/chat";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { chatKeys, useBackfillConversationSummaries, useUpdateChatSummaries } from "../../../../../catalog/chats/index";
import { applySaveMomentSummaryDraft, type SaveMomentSummaryDraft } from "../../lib/save-moment";
import {
  buildSummaryEntries,
  computeSummaryDelta,
  extractSummaryDrafts,
  formatBackfillNotice,
  hasSummaryDelta,
  type SummaryDrafts,
} from "./summaries-editor-helpers";
import { SummaryEntryAccordion } from "./SummaryEntryAccordion";

interface SummariesEditorModalProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
  saveMomentDraft?: SaveMomentSummaryDraft | null;
}

const EMPTY_DRAFTS: SummaryDrafts = { daySummaries: {}, weekSummaries: {} };

export function SummariesEditorModal({ chat, open, onClose, saveMomentDraft = null }: SummariesEditorModalProps) {
  const qc = useQueryClient();
  const updateSummaries = useUpdateChatSummaries();
  const backfillSummaries = useBackfillConversationSummaries();
  const { reset: resetUpdateSummaries } = updateSummaries;
  const { reset: resetBackfillSummaries } = backfillSummaries;

  const chatRef = useRef(chat);
  chatRef.current = chat;
  const openRef = useRef(open);
  openRef.current = open;

  const snapshotRef = useRef<SummaryDrafts>(EMPTY_DRAFTS);
  const userEditedRef = useRef(false);
  const userToggledExpandedRef = useRef(false);
  const [drafts, setDrafts] = useState<SummaryDrafts>(EMPTY_DRAFTS);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [backfillNotice, setBackfillNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    userEditedRef.current = false;
    userToggledExpandedRef.current = false;
    setBackfillNotice(null);
    resetUpdateSummaries();
    resetBackfillSummaries();

    const initializeDrafts = (fromRefetch: boolean) => {
      if (fromRefetch && userEditedRef.current) return;
      const latestChat = qc.getQueryData<Chat>(chatKeys.detail(chat.id));
      const fresh = extractSummaryDrafts(latestChat, chatRef.current);
      snapshotRef.current = fresh;

      if (saveMomentDraft) {
        const nextDrafts = applySaveMomentSummaryDraft(fresh, saveMomentDraft);
        setDrafts(nextDrafts);
        if (!fromRefetch || !userToggledExpandedRef.current) {
          setExpandedIds(new Set([`day:${saveMomentDraft.dateKey}`]));
        }
      } else {
        setDrafts(fresh);
        if (!fromRefetch || !userToggledExpandedRef.current) {
          setExpandedIds(new Set());
        }
      }
    };

    initializeDrafts(false);

    void qc
      .refetchQueries({ queryKey: chatKeys.detail(chat.id), exact: true })
      .then(() => {
        if (cancelled) return;
        initializeDrafts(true);
      })
      .catch(() => {
        // Keep the initial snapshot if refetching fails.
      });

    return () => {
      cancelled = true;
    };
  }, [open, chat.id, saveMomentDraft, qc, resetUpdateSummaries, resetBackfillSummaries]);

  const entries = useMemo(() => buildSummaryEntries(drafts), [drafts]);
  const totalTokens = useMemo(() => entries.reduce((sum, item) => sum + item.tokens, 0), [entries]);
  const delta = useMemo(() => computeSummaryDelta(drafts, snapshotRef.current), [drafts]);
  const isDirty = hasSummaryDelta(delta);

  const allExpanded = entries.length > 0 && entries.every((item) => expandedIds.has(item.id));

  if (!open) return null;

  const updateEntry = (
    kind: "week" | "day",
    key: string,
    updater: (entry: DaySummaryEntry | WeekSummaryEntry) => DaySummaryEntry | WeekSummaryEntry,
  ) => {
    userEditedRef.current = true;
    setDrafts((current) => {
      if (kind === "week") {
        const existing = current.weekSummaries[key] ?? { summary: "", keyDetails: [] };
        return {
          ...current,
          weekSummaries: {
            ...current.weekSummaries,
            [key]: updater(existing),
          },
        };
      }
      const existing = current.daySummaries[key] ?? { summary: "", keyDetails: [] };
      return {
        ...current,
        daySummaries: {
          ...current.daySummaries,
          [key]: updater(existing),
        },
      };
    });
  };

  const handleToggleEntry = (id: string) => {
    userToggledExpandedRef.current = true;
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    userToggledExpandedRef.current = true;
    if (allExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(entries.map((item) => item.id)));
    }
  };

  const handleBackfill = () => {
    if (isDirty || backfillSummaries.isPending) return;
    const targetChatId = chat.id;
    setBackfillNotice(null);
    backfillSummaries.mutate(
      { chatId: targetChatId, maxMissingDays: 14 },
      {
        onSuccess: (result) => {
          void qc
            .refetchQueries({ queryKey: chatKeys.detail(targetChatId), exact: true })
            .catch(() => undefined)
            .finally(() => {
              if (!openRef.current || chatRef.current.id !== targetChatId) return;
              const latestChat = qc.getQueryData<Chat>(chatKeys.detail(targetChatId));
              const fresh = extractSummaryDrafts(latestChat, chatRef.current);
              snapshotRef.current = fresh;
              setDrafts(fresh);
              setBackfillNotice(formatBackfillNotice(result));
            });
        },
      },
    );
  };

  const handleSave = () => {
    if (!isDirty || updateSummaries.isPending) return;
    updateSummaries.mutate(
      { id: chat.id, ...delta },
      {
        onSuccess: () => onClose(),
      },
    );
  };

  const backfillErrorMessage = backfillSummaries.isError
    ? toUserMessage(backfillSummaries.error, {
        fallback: "Backfill didn't finish. Check this chat's connection, then try again.",
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Automatic Summarization"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <CalendarClock size="1.125rem" className="shrink-0 text-[var(--primary)]" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--foreground)]">Automatic Summarization</h2>
              <p className="text-xs text-[var(--muted-foreground)]">
                {entries.length} {entries.length === 1 ? "summary" : "summaries"} · ~{totalTokens.toLocaleString()}{" "}
                {totalTokens === 1 ? "token" : "tokens"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close automatic summarization editor"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="1rem" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
          {saveMomentDraft && (
            <div className="flex items-start gap-2.5 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3.5 py-2.5 text-xs text-[var(--foreground)]">
              <Sparkles size="0.9375rem" className="mt-0.5 shrink-0 text-[var(--primary)]" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">Save Moment draft added to {saveMomentDraft.dateKey}</p>
                <p className="break-all text-[0.6875rem] text-[var(--muted-foreground)]">
                  Source chat {saveMomentDraft.source.chatId} · message {saveMomentDraft.source.messageId}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-lg bg-[var(--secondary)]/60 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
            <Info size="0.875rem" className="mt-0.5 shrink-0" />
            <p>
              Completed weeks are consolidated into a single weekly summary. Individual days inside a consolidated week
              are folded into their week entry.
            </p>
          </div>

          {/* Missing Summaries card */}
          <div className="rounded-lg border border-[var(--border)] bg-[var(--background)]/40 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--foreground)]">Missing Summaries</p>
                <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
                  Scan past days for unsummarized conversation history and generate missing entries.
                </p>
              </div>
              <button
                type="button"
                onClick={handleBackfill}
                disabled={isDirty || backfillSummaries.isPending}
                title={isDirty ? "Save your edits before backfilling" : undefined}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw size="0.75rem" className={backfillSummaries.isPending ? "animate-spin" : undefined} />
                {backfillSummaries.isPending ? "Checking…" : "Backfill"}
              </button>
            </div>
            {backfillNotice && (
              <p className="mt-2 text-xs text-[var(--muted-foreground)]" role="status">
                {backfillNotice}
              </p>
            )}
            {backfillErrorMessage && (
              <p className="mt-2 text-xs text-[var(--destructive)]" role="alert">
                {backfillErrorMessage}
              </p>
            )}
          </div>

          {entries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">
              No summaries yet — come back after your first day of chatting has ended.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleToggleExpandAll}
                  className="rounded-md px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  {allExpanded ? "Collapse all" : "Expand all"}
                </button>
              </div>

              <div className="space-y-2">
                {entries.map((item) => (
                  <SummaryEntryAccordion
                    key={item.id}
                    item={item}
                    isOpen={expandedIds.has(item.id)}
                    onToggle={() => handleToggleEntry(item.id)}
                    onSummaryChange={(nextSummary) =>
                      updateEntry(item.kind, item.key, (entry) => ({
                        ...entry,
                        summary: nextSummary,
                      }))
                    }
                    onKeyDetailChange={(index, nextValue) =>
                      updateEntry(item.kind, item.key, (entry) => ({
                        ...entry,
                        keyDetails: entry.keyDetails.map((detail, idx) => (idx === index ? nextValue : detail)),
                      }))
                    }
                    onKeyDetailDelete={(index) =>
                      updateEntry(item.kind, item.key, (entry) => ({
                        ...entry,
                        keyDetails: entry.keyDetails.filter((_, idx) => idx !== index),
                      }))
                    }
                    onKeyDetailAdd={() =>
                      updateEntry(item.kind, item.key, (entry) => ({
                        ...entry,
                        keyDetails: [...entry.keyDetails, ""],
                      }))
                    }
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
          <div className="min-w-0 text-xs text-[var(--destructive)]" role="alert">
            {updateSummaries.isError ? "Save failed — try again." : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={updateSummaries.isPending}
              className="rounded-lg px-3.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!isDirty || updateSummaries.isPending}
              className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--primary)]/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {updateSummaries.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
