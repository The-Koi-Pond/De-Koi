import { useEffect, useState } from "react";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import type { ChatSummaryPromptTemplate } from "../../../../../../engine/contracts/types/chat";
import { cn, generateClientId } from "../../../../../../shared/lib/utils";
import type { SummaryPopoverSourceMode } from "../../../../../../shared/stores/ui.store";
import {
  clampRangeBoundary,
  clampSummaryContextSize,
  formatSourceSummaryLine,
  MAX_SUMMARY_MESSAGES,
  MIN_SUMMARY_MESSAGES,
} from "./summary-popover-helpers";

const SOURCE_MODES: ReadonlyArray<{ id: SummaryPopoverSourceMode; label: string }> = [
  { id: "all", label: "All" },
  { id: "last", label: "Last" },
  { id: "range", label: "Range" },
];

interface SummarySettingsPanelProps {
  sourceMode: SummaryPopoverSourceMode;
  persistedContextSize: number;
  rangeStart: number;
  rangeEnd: number;
  selectedRangeCount: number;
  totalMessageCount: number;
  hideSummarizedMessages: boolean;
  collapseHiddenMessages: boolean;
  promptTemplates: ChatSummaryPromptTemplate[];
  activePromptTemplateId: string;
  onSourceModeChange: (mode: SummaryPopoverSourceMode) => void;
  onContextSizeCommit: (size: number) => void;
  onRangeCommit: (start: number, end: number) => void;
  onHideSummarizedChange: (checked: boolean) => void;
  onCollapseHiddenChange: (checked: boolean) => void;
  onSavePromptTemplates: (nextTemplates: ChatSummaryPromptTemplate[], nextActiveTemplateId: string | null) => void;
}

export function SummarySettingsPanel({
  sourceMode,
  persistedContextSize,
  rangeStart,
  rangeEnd,
  selectedRangeCount,
  totalMessageCount,
  hideSummarizedMessages,
  collapseHiddenMessages,
  promptTemplates,
  activePromptTemplateId,
  onSourceModeChange,
  onContextSizeCommit,
  onRangeCommit,
  onHideSummarizedChange,
  onCollapseHiddenChange,
  onSavePromptTemplates,
}: SummarySettingsPanelProps) {
  const [contextInput, setContextInput] = useState(() => String(persistedContextSize));
  const [contextFocused, setContextFocused] = useState(false);

  const [rangeStartInput, setRangeStartInput] = useState(() => String(rangeStart));
  const [rangeEndInput, setRangeEndInput] = useState(() => String(rangeEnd));
  const [rangeStartFocused, setRangeStartFocused] = useState(false);
  const [rangeEndFocused, setRangeEndFocused] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState("");
  const [templatePrompt, setTemplatePrompt] = useState("");

  useEffect(() => {
    if (!contextFocused) {
      setContextInput(String(persistedContextSize));
    }
  }, [contextFocused, persistedContextSize]);

  useEffect(() => {
    if (!rangeStartFocused) {
      setRangeStartInput(String(rangeStart));
    }
  }, [rangeStartFocused, rangeStart]);

  useEffect(() => {
    if (!rangeEndFocused) {
      setRangeEndInput(String(rangeEnd));
    }
  }, [rangeEndFocused, rangeEnd]);

  const activeTemplate = promptTemplates.find((tpl) => tpl.id === activePromptTemplateId) ?? null;
  const maxRangeValue = Math.max(1, totalMessageCount);
  const rangeTooLarge = sourceMode === "range" && selectedRangeCount > MAX_SUMMARY_MESSAGES;

  const commitContextSize = () => {
    setContextFocused(false);
    const parsed = Number.parseInt(contextInput, 10);
    const clamped = clampSummaryContextSize(Number.isFinite(parsed) ? parsed : persistedContextSize);
    setContextInput(String(clamped));
    onContextSizeCommit(clamped);
  };

  const commitRange = () => {
    const parsedStart = Number.parseInt(rangeStartInput, 10);
    const parsedEnd = Number.parseInt(rangeEndInput, 10);
    const clampedStart = clampRangeBoundary(Number.isFinite(parsedStart) ? parsedStart : rangeStart, totalMessageCount);
    const clampedEnd = clampRangeBoundary(Number.isFinite(parsedEnd) ? parsedEnd : rangeEnd, totalMessageCount);
    setRangeStartInput(String(clampedStart));
    setRangeEndInput(String(clampedEnd));
    onRangeCommit(clampedStart, clampedEnd);
  };

  const openNewTemplateEditor = () => {
    setEditingTemplateId(null);
    setTemplateName("");
    setTemplatePrompt("");
    setEditorOpen(true);
  };

  const openEditTemplateEditor = (template: ChatSummaryPromptTemplate) => {
    setEditingTemplateId(template.id);
    setTemplateName(template.name);
    setTemplatePrompt(template.prompt);
    setEditorOpen(true);
  };

  const closeTemplateEditor = () => {
    setEditorOpen(false);
    setEditingTemplateId(null);
    setTemplateName("");
    setTemplatePrompt("");
  };

  const handleSaveTemplate = () => {
    const trimmedName = templateName.trim();
    const trimmedPrompt = templatePrompt.trim();
    if (!trimmedName || !trimmedPrompt) return;

    if (editingTemplateId) {
      const nextTemplates = promptTemplates.map((tpl) =>
        tpl.id === editingTemplateId ? { ...tpl, name: trimmedName, prompt: trimmedPrompt } : tpl,
      );
      onSavePromptTemplates(nextTemplates, editingTemplateId);
    } else {
      const created: ChatSummaryPromptTemplate = {
        id: generateClientId(),
        name: trimmedName,
        prompt: trimmedPrompt,
      };
      onSavePromptTemplates([...promptTemplates, created], created.id);
    }
    closeTemplateEditor();
  };

  const handleDuplicateTemplate = (template: ChatSummaryPromptTemplate) => {
    const duplicated: ChatSummaryPromptTemplate = {
      id: generateClientId(),
      name: `${template.name} Copy`,
      prompt: template.prompt,
    };
    const nextTemplates = [...promptTemplates, duplicated];
    onSavePromptTemplates(nextTemplates, duplicated.id);
    openEditTemplateEditor(duplicated);
  };

  const handleDeleteTemplate = (templateId: string) => {
    const nextTemplates = promptTemplates.filter((tpl) => tpl.id !== templateId);
    const nextActiveId = activePromptTemplateId === templateId ? null : activePromptTemplateId || null;
    onSavePromptTemplates(nextTemplates, nextActiveId);
    if (editingTemplateId === templateId) {
      closeTemplateEditor();
    }
  };

  const sourceSummary = formatSourceSummaryLine({
    sourceMode,
    totalMessageCount,
    contextSize: persistedContextSize,
    rangeStart,
    rangeEnd,
  });

  return (
    <div className="space-y-3 border-b border-[var(--border)] bg-[var(--secondary)]/30 px-3.5 py-3 text-xs">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--foreground)]">Source</span>
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--background)]/70 p-0.5">
            {SOURCE_MODES.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={sourceMode === option.id}
                onClick={() => onSourceModeChange(option.id)}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                  sourceMode === option.id
                    ? "bg-[var(--primary)] text-white"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {sourceMode === "last" && (
          <label className="flex items-center justify-between gap-2 text-[var(--muted-foreground)]">
            <span>Recent messages</span>
            <input
              type="number"
              aria-label="Recent messages"
              min={MIN_SUMMARY_MESSAGES}
              max={MAX_SUMMARY_MESSAGES}
              value={contextInput}
              onFocus={() => setContextFocused(true)}
              onChange={(event) => setContextInput(event.target.value)}
              onBlur={commitContextSize}
              className="w-20 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
            />
          </label>
        )}

        {sourceMode === "range" && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-[var(--muted-foreground)]">
                <span>Start</span>
                <input
                  type="number"
                  aria-label="Start"
                  min={1}
                  max={maxRangeValue}
                  value={rangeStartInput}
                  onFocus={() => setRangeStartFocused(true)}
                  onChange={(event) => setRangeStartInput(event.target.value)}
                  onBlur={() => {
                    setRangeStartFocused(false);
                    commitRange();
                  }}
                  className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-[var(--muted-foreground)]">
                <span>End</span>
                <input
                  type="number"
                  aria-label="End"
                  min={1}
                  max={maxRangeValue}
                  value={rangeEndInput}
                  onFocus={() => setRangeEndFocused(true)}
                  onChange={(event) => setRangeEndInput(event.target.value)}
                  onBlur={() => {
                    setRangeEndFocused(false);
                    commitRange();
                  }}
                  className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
                />
              </label>
            </div>
            {rangeTooLarge && (
              <p className="text-[11px] font-medium text-[var(--destructive)]">Choose 200 messages or fewer.</p>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--foreground)]">Prompt template</span>
          <button
            type="button"
            onClick={openNewTemplateEditor}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <Plus size="0.7rem" aria-hidden="true" />
            New
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Prompt template"
            value={activePromptTemplateId}
            onChange={(event) => onSavePromptTemplates(promptTemplates, event.target.value || null)}
            className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
          >
            <option value="">Default chat-summary prompt</option>
            {promptTemplates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
          {activeTemplate && (
            <button
              type="button"
              aria-label="Edit selected prompt template"
              title="Edit selected prompt template"
              onClick={() => openEditTemplateEditor(activeTemplate)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <Pencil size="0.75rem" aria-hidden="true" />
            </button>
          )}
        </div>

        {editorOpen && (
          <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2.5">
            <input
              type="text"
              placeholder="Template name"
              aria-label="Template name"
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
            />
            <textarea
              rows={4}
              placeholder="Prompt instructions..."
              aria-label="Prompt instructions"
              value={templatePrompt}
              onChange={(event) => setTemplatePrompt(event.target.value)}
              className="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-xs text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={closeTemplateEditor}
                className="rounded-md px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!templateName.trim() || !templatePrompt.trim()}
                onClick={handleSaveTemplate}
                className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[var(--primary)]/90 disabled:opacity-40"
              >
                Save
              </button>
            </div>
          </div>
        )}

        {promptTemplates.length > 0 && (
          <ul className="space-y-1">
            {promptTemplates.map((template) => {
              const selected = template.id === activePromptTemplateId;
              return (
                <li
                  key={template.id}
                  className={cn(
                    "flex items-center justify-between gap-1.5 rounded-md border px-2 py-1",
                    selected
                      ? "border-[var(--primary)]/40 bg-[var(--primary)]/10"
                      : "border-[var(--border)]/70 bg-[var(--background)]/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSavePromptTemplates(promptTemplates, template.id)}
                    className="min-w-0 flex-1 truncate text-left text-[11px] font-medium text-[var(--foreground)]"
                  >
                    {template.name}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={`Duplicate ${template.name}`}
                      title={`Duplicate ${template.name}`}
                      onClick={() => handleDuplicateTemplate(template)}
                      className="flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                    >
                      <Copy size="0.7rem" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Edit ${template.name}`}
                      title={`Edit ${template.name}`}
                      onClick={() => openEditTemplateEditor(template)}
                      className="flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                    >
                      <Pencil size="0.7rem" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${template.name}`}
                      title={`Delete ${template.name}`}
                      onClick={() => handleDeleteTemplate(template.id)}
                      className="flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                    >
                      <Trash2 size="0.7rem" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--foreground)]">
          <input
            type="checkbox"
            checked={hideSummarizedMessages}
            onChange={(event) => onHideSummarizedChange(event.target.checked)}
            className="rounded border-[var(--border)]"
          />
          <span>Hide summarized messages from AI</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--foreground)]">
          <input
            type="checkbox"
            checked={collapseHiddenMessages}
            onChange={(event) => onCollapseHiddenChange(event.target.checked)}
            className="rounded border-[var(--border)]"
          />
          <span>Collapse hidden messages</span>
        </label>
      </div>

      <p className="text-[11px] text-[var(--muted-foreground)]">{sourceSummary}</p>
    </div>
  );
}
