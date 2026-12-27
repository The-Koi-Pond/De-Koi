import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Info, Loader2, ScrollText, Settings2, Sparkles, X } from "lucide-react";
import type { ChatSummaryEntry, ChatSummaryPromptTemplate } from "../../../../../../engine/contracts/types/chat";
import {
  appendChatSummaryEntryToMetadata,
  compileChatSummaryEntries,
  estimateChatSummaryTokens,
  normalizeChatSummaryMetadata,
} from "../../../../../../engine/shared/text/chat-summary-entries";
import { useIsMobile } from "../../../../../../shared/hooks/use-is-mobile";
import { cn } from "../../../../../../shared/lib/utils";
import { useUIStore, type SummaryPopoverSourceMode } from "../../../../../../shared/stores/ui.store";
import {
  useBulkSetMessagesHiddenFromAI,
  useChat,
  useGenerateSummary,
  useUpdateChatMetadata,
} from "../../../../../catalog/chats/index";
import { SummaryEntriesList } from "./SummaryEntriesList";
import { SummarySettingsPanel } from "./SummarySettingsPanel";
import {
  clampSummaryContextSize,
  EMPTY_CHAT_METADATA,
  formatTokenCount,
  MAX_SUMMARY_MESSAGES,
  normalizeRangeBounds,
  readSummaryPromptTemplates,
  SUMMARY_TOKEN_WARNING_THRESHOLD,
} from "./summary-popover-helpers";

interface SummaryPopoverProps {
  chatId: string;
  summary: string | null;
  contextSize: number;
  totalMessageCount: number;
  onContextSizeChange: (size: number) => void;
  onClose: () => void;
}

export function SummaryPopover({
  chatId,
  summary,
  contextSize,
  totalMessageCount,
  onContextSizeChange,
  onClose,
}: SummaryPopoverProps) {
  const isMobile = useIsMobile();
  const panelRef = useRef<HTMLDivElement>(null);

  const summaryPopoverSettings = useUIStore((state) => state.summaryPopoverSettings);
  const setSummaryPopoverSettings = useUIStore((state) => state.setSummaryPopoverSettings);

  const { data: chat } = useChat(chatId);
  const generateSummary = useGenerateSummary();
  const updateMeta = useUpdateChatMetadata();
  const bulkSetMessagesHiddenFromAI = useBulkSetMessagesHiddenFromAI(chatId);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => summary ?? "");
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(summary ?? "");
    }
  }, [editing, summary]);

  useEffect(() => {
    let frameId = 0;
    let listening = false;
    const handleMouseDown = (event: MouseEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    frameId = window.requestAnimationFrame(() => {
      listening = true;
      document.addEventListener("mousedown", handleMouseDown);
    });
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(frameId);
      if (listening) {
        document.removeEventListener("mousedown", handleMouseDown);
      }
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const chatMetadata = (chat?.metadata as Record<string, unknown> | undefined) ?? EMPTY_CHAT_METADATA;

  const summaryEntries = useMemo(() => normalizeChatSummaryMetadata(chatMetadata).entries, [chatMetadata]);

  const promptTemplates = useMemo(
    () => readSummaryPromptTemplates(chatMetadata.summaryPromptTemplates),
    [chatMetadata],
  );

  const activeSummaryPromptTemplateId = useMemo(() => {
    const rawId =
      typeof chatMetadata.activeSummaryPromptTemplateId === "string"
        ? chatMetadata.activeSummaryPromptTemplateId.trim()
        : "";
    if (!rawId) return "";
    return promptTemplates.some((tpl) => tpl.id === rawId) ? rawId : "";
  }, [chatMetadata.activeSummaryPromptTemplateId, promptTemplates]);

  const sourceMode = summaryPopoverSettings.sourceMode;
  const persistedContextSize = clampSummaryContextSize(summaryPopoverSettings.contextSize ?? contextSize);
  const defaultRangeEnd = Math.max(1, totalMessageCount);
  const rangeBounds = normalizeRangeBounds(
    summaryPopoverSettings.rangeStart ?? 1,
    summaryPopoverSettings.rangeEnd ?? defaultRangeEnd,
    totalMessageCount,
  );
  const selectedRangeCount = rangeBounds.count;
  const rangeTooLarge = sourceMode === "range" && selectedRangeCount > MAX_SUMMARY_MESSAGES;

  const disabledCount = useMemo(() => summaryEntries.filter((entry) => !entry.enabled).length, [summaryEntries]);
  const enabledTokenEstimate = useMemo(
    () => summaryEntries.reduce((total, entry) => (entry.enabled ? total + entry.tokenEstimate : total), 0),
    [summaryEntries],
  );
  const highTokenWarning = enabledTokenEstimate > SUMMARY_TOKEN_WARNING_THRESHOLD;

  const handleSourceModeChange = (nextMode: SummaryPopoverSourceMode) => {
    setErrorText(null);
    setSummaryPopoverSettings({ sourceMode: nextMode });
  };

  const handleContextSizeCommit = (clamped: number) => {
    setSummaryPopoverSettings({ contextSize: clamped });
    onContextSizeChange(clamped);
  };

  const handleRangeCommit = (start: number, end: number) => {
    setErrorText(null);
    setSummaryPopoverSettings({ rangeStart: start, rangeEnd: end });
  };

  const handleSavePromptTemplates = (
    nextTemplates: ChatSummaryPromptTemplate[],
    nextActiveTemplateId: string | null,
  ) => {
    updateMeta.mutate({
      id: chatId,
      summaryPromptTemplates: nextTemplates,
      activeSummaryPromptTemplateId: nextActiveTemplateId,
    });
  };

  const handleGenerate = () => {
    setErrorText(null);
    setEditingEntryId(null);

    if ((sourceMode === "all" || sourceMode === "range") && totalMessageCount <= 0) {
      setErrorText("No messages available to summarize.");
      return;
    }
    if (rangeTooLarge) {
      setErrorText("Choose 200 messages or fewer.");
      return;
    }

    const input =
      sourceMode === "last"
        ? {
            chatId,
            sourceMode,
            contextSize: persistedContextSize,
            promptTemplateId: activeSummaryPromptTemplateId || null,
          }
        : sourceMode === "range"
          ? {
              chatId,
              sourceMode,
              rangeStartIndex: rangeBounds.start,
              rangeEndIndex: rangeBounds.end,
              promptTemplateId: activeSummaryPromptTemplateId || null,
            }
          : {
              chatId,
              sourceMode,
              promptTemplateId: activeSummaryPromptTemplateId || null,
            };

    generateSummary.mutate(input, {
      onSuccess: (data) => {
        setDraft(data.summary);
        setEditing(false);
        if (summaryPopoverSettings.hideSummarizedMessages && data.messageIds.length > 0) {
          bulkSetMessagesHiddenFromAI.mutate({ messageIds: data.messageIds, hidden: true });
        }
      },
      onError: (error) => {
        setErrorText(error instanceof Error ? error.message : "Failed to generate summary.");
      },
    });
  };

  const toggleEntry = (entryId: string) => {
    const nextEntries = summaryEntries.map((entry) =>
      entry.id === entryId ? { ...entry, enabled: !entry.enabled } : entry,
    );
    const compiled = compileChatSummaryEntries(nextEntries);
    updateMeta.mutate({ id: chatId, summary: compiled, summaryEntries: nextEntries });
  };

  const deleteEntry = (entryId: string) => {
    const nextEntries = summaryEntries.filter((entry) => entry.id !== entryId);
    const compiled = compileChatSummaryEntries(nextEntries);
    updateMeta.mutate({ id: chatId, summary: compiled, summaryEntries: nextEntries });
  };

  const handleStartEditEntry = (entry: ChatSummaryEntry) => {
    setEditingEntryId(entry.id);
    setDraft(entry.content);
    setEditing(true);
  };

  const handleStartManualEdit = () => {
    setEditingEntryId(null);
    setDraft(summary ?? "");
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setDraft(summary ?? "");
    setEditingEntryId(null);
    setEditing(false);
  };

  const handleSaveEdit = () => {
    const trimmed = draft.trim();
    if (editingEntryId) {
      const now = new Date().toISOString();
      const nextEntries = trimmed
        ? summaryEntries.map((entry) =>
            entry.id === editingEntryId
              ? {
                  ...entry,
                  content: trimmed,
                  tokenEstimate: estimateChatSummaryTokens(trimmed),
                  updatedAt: now,
                }
              : entry,
          )
        : summaryEntries.filter((entry) => entry.id !== editingEntryId);
      const compiled = compileChatSummaryEntries(nextEntries);
      updateMeta.mutate({ id: chatId, summary: compiled, summaryEntries: nextEntries });
      setDraft(compiled ?? "");
    } else if (!trimmed) {
      updateMeta.mutate({ id: chatId, summary: null, summaryEntries: [] });
      setDraft("");
    } else {
      const appended = appendChatSummaryEntryToMetadata(chatMetadata, {
        content: trimmed,
        origin: "manual",
        sourceMode: "last",
        title: "Manual summary",
      });
      updateMeta.mutate({ id: chatId, summary: appended.summary, summaryEntries: appended.entries });
      setDraft(appended.summary ?? trimmed);
    }

    setEditingEntryId(null);
    setEditing(false);
  };

  const cardContent = (
    <div
      ref={panelRef}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={isMobile ? (event) => event.stopPropagation() : undefined}
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl",
        isMobile ? "max-h-[85vh] w-full max-w-sm overflow-y-auto" : "w-96",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <ScrollText size="0.9rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-[var(--foreground)]">Chat Summary</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title="Summary settings"
            aria-label="Summary settings"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((prev) => !prev)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              settingsOpen && "border-[var(--primary)]/40 bg-[var(--primary)]/15 text-[var(--primary)]",
            )}
          >
            <Settings2 size="0.85rem" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={generateSummary.isPending}
            onClick={handleGenerate}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-[var(--primary)]/90 disabled:opacity-50"
          >
            {generateSummary.isPending ? (
              <>
                <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles size="0.75rem" aria-hidden="true" />
                Generate
              </>
            )}
          </button>

          <button
            type="button"
            aria-label="Close summary"
            title="Close"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.85rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      {settingsOpen && (
        <SummarySettingsPanel
          sourceMode={sourceMode}
          persistedContextSize={persistedContextSize}
          rangeStart={rangeBounds.start}
          rangeEnd={rangeBounds.end}
          selectedRangeCount={selectedRangeCount}
          totalMessageCount={totalMessageCount}
          hideSummarizedMessages={summaryPopoverSettings.hideSummarizedMessages}
          collapseHiddenMessages={summaryPopoverSettings.collapseHiddenMessages}
          promptTemplates={promptTemplates}
          activePromptTemplateId={activeSummaryPromptTemplateId}
          onSourceModeChange={handleSourceModeChange}
          onContextSizeCommit={handleContextSizeCommit}
          onRangeCommit={handleRangeCommit}
          onHideSummarizedChange={(checked) => setSummaryPopoverSettings({ hideSummarizedMessages: checked })}
          onCollapseHiddenChange={(checked) => setSummaryPopoverSettings({ collapseHiddenMessages: checked })}
          onSavePromptTemplates={handleSavePromptTemplates}
        />
      )}

      {errorText && (
        <div
          role="alert"
          className="border-b border-[var(--destructive)]/30 bg-[var(--destructive)]/10 px-3.5 py-2 text-xs text-[var(--destructive)]"
        >
          {errorText}
        </div>
      )}

      {bulkSetMessagesHiddenFromAI.isSuccess && summaryPopoverSettings.hideSummarizedMessages && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-600 dark:text-amber-400">
          Summarized messages hidden from AI.
        </div>
      )}

      {summaryEntries.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--secondary)]/20 px-3.5 py-1.5 text-[11px] text-[var(--muted-foreground)]">
          <span>
            {summaryEntries.length} {summaryEntries.length === 1 ? "summary entry" : "summary entries"}
            {disabledCount > 0 ? `, ${disabledCount} disabled` : ""}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 font-medium",
              highTokenWarning && "text-amber-600 dark:text-amber-400",
            )}
          >
            {highTokenWarning && <AlertTriangle size="0.75rem" aria-hidden="true" />}~
            {formatTokenCount(enabledTokenEstimate)} tokens
          </span>
        </div>
      )}

      <SummaryEntriesList
        entries={summaryEntries}
        draft={draft}
        editing={editing}
        onDraftChange={setDraft}
        onToggleEntry={toggleEntry}
        onDeleteEntry={deleteEntry}
        onStartEditEntry={handleStartEditEntry}
        onStartManualEdit={handleStartManualEdit}
        onCancelEdit={handleCancelEdit}
        onSaveEdit={handleSaveEdit}
      />

      <div className="flex items-start gap-1.5 border-t border-[var(--border)] bg-[var(--secondary)]/20 px-3.5 py-2 text-[11px] text-[var(--muted-foreground)]">
        <Info size="0.75rem" className="mt-0.5 shrink-0" aria-hidden="true" />
        <p>
          Enabled summary entries are included in AI context. Hidden messages stay visible to you but are excluded from
          future prompts.
        </p>
      </div>
    </div>
  );

  if (isMobile) {
    return createPortal(
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
        {cardContent}
      </div>,
      document.body,
    );
  }

  return <div className="absolute right-0 top-full z-[100] mt-1">{cardContent}</div>;
}
