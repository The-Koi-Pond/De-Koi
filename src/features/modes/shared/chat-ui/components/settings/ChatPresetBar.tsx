import { CopyPlus, Download, Pencil, Save, Star, Trash2, Upload } from "lucide-react";
import { useRef, type ChangeEvent, type RefObject } from "react";

import type { ChatPreset } from "../../../../../../engine/contracts/types/chat-preset";
import { boolish } from "../../../../../../engine/generation/runtime-records";
import { HelpTooltip } from "../../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../../shared/lib/utils";

interface ChatPresetBarProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  isConversation: boolean;
  presetList: ChatPreset[];
  selectedChatPreset: ChatPreset | null;
  selectedChatPresetIsActive: boolean;
  selectedChatPresetIsDefault: boolean;
  renamingPreset: boolean;
  renamePresetVal: string;
  defaultTogglePending: boolean;
  onImportFile: (event: ChangeEvent<HTMLInputElement>) => void;
  onRenamePresetValChange: (value: string) => void;
  onCommitRenamePreset: () => void;
  onCancelRenamePreset: () => void;
  onSelectPreset: (presetId: string) => void;
  onToggleDefaultPreset: () => void;
  onSaveIntoPreset: () => void;
  onStartRenamePreset: () => void;
  onSaveAsPreset: () => void;
  onImportClick: () => void;
  onExportPreset: () => void;
  onDeletePreset: () => void;
}

export function ChatPresetBar({
  fileInputRef,
  isConversation,
  presetList,
  selectedChatPreset,
  selectedChatPresetIsActive,
  selectedChatPresetIsDefault,
  renamingPreset,
  renamePresetVal,
  defaultTogglePending,
  onImportFile,
  onRenamePresetValChange,
  onCommitRenamePreset,
  onCancelRenamePreset,
  onSelectPreset,
  onToggleDefaultPreset,
  onSaveIntoPreset,
  onStartRenamePreset,
  onSaveAsPreset,
  onImportClick,
  onExportPreset,
  onDeletePreset,
}: ChatPresetBarProps) {
  const renameCancelledRef = useRef(false);

  const helpText = isConversation
    ? "Save and reuse conversation settings (connection, autonomous messaging, memory, and parameters) as presets for texting chats."
    : "Save and reuse roleplay chat settings (connection, prompt preset, agents, memory, and parameters) as presets.";

  const canModifySelected = Boolean(selectedChatPreset && !selectedChatPresetIsDefault);

  return (
    <div className="space-y-2 border-b border-[var(--border)] bg-[var(--secondary)]/35 px-4 py-2.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={onImportFile}
        className="hidden"
      />

      <div className="flex items-center gap-1.5">
        {renamingPreset ? (
          <input
            type="text"
            autoFocus
            value={renamePresetVal}
            aria-label="Rename chat preset"
            onChange={(event) => onRenamePresetValChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                renameCancelledRef.current = false;
                onCommitRenamePreset();
              } else if (event.key === "Escape") {
                event.preventDefault();
                renameCancelledRef.current = true;
                onCancelRenamePreset();
              }
            }}
            onBlur={() => {
              if (renameCancelledRef.current) {
                renameCancelledRef.current = false;
                return;
              }
              onCommitRenamePreset();
            }}
            className="min-w-0 flex-1 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--primary)]/50"
          />
        ) : (
          <select
            aria-label="Chat settings preset"
            value={selectedChatPreset?.id ?? ""}
            onChange={(event) => onSelectPreset(event.target.value)}
            className="min-w-0 flex-1 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] transition-shadow focus:ring-[var(--primary)]/40"
          >
            {presetList.length === 0 && <option value="">No presets</option>}
            {presetList.map((preset) => {
              const isDefault = boolish(preset.isDefault ?? preset.default, false);
              return (
                <option key={preset.id} value={preset.id}>
                  {isDefault ? "Default" : preset.name}
                </option>
              );
            })}
          </select>
        )}

        <button
          type="button"
          onClick={onToggleDefaultPreset}
          disabled={!selectedChatPreset || defaultTogglePending}
          aria-pressed={selectedChatPresetIsActive}
          aria-label={selectedChatPresetIsActive ? "Active default preset for new chats" : "Set as default preset"}
          title={selectedChatPresetIsActive ? "Default preset for new chats" : "Set as default for new chats"}
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            selectedChatPresetIsActive
              ? "bg-amber-400/15 text-amber-400 ring-amber-400/40"
              : "bg-[var(--background)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
          )}
        >
          <Star size="0.8125rem" className={selectedChatPresetIsActive ? "fill-current" : undefined} />
        </button>

        <HelpTooltip text={helpText} side="left" />
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onSaveIntoPreset}
          disabled={!canModifySelected}
          title={
            selectedChatPresetIsDefault
              ? "The built-in Default preset cannot be overwritten"
              : "Save current chat settings into this preset"
          }
          className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--background)] px-2 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Save size="0.75rem" />
          <span>Save</span>
        </button>

        <button
          type="button"
          onClick={onStartRenamePreset}
          disabled={!canModifySelected}
          title={selectedChatPresetIsDefault ? "The built-in Default preset cannot be renamed" : "Rename preset"}
          aria-label="Rename preset"
          className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Pencil size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={onSaveAsPreset}
          title="Save current chat settings as a new preset"
          aria-label="Save as new preset"
          className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--background)] px-2 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
        >
          <CopyPlus size="0.75rem" />
          <span>Save as</span>
        </button>

        <div className="mx-0.5 h-4 w-px bg-[var(--border)]" aria-hidden="true" />

        <button
          type="button"
          onClick={onImportClick}
          aria-label="Import preset"
          className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          title="Import preset (.json)"
        >
          <Download size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={onExportPreset}
          disabled={!selectedChatPreset}
          aria-label="Export preset"
          className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-40"
          title="Export preset (.json)"
        >
          <Upload size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={onDeletePreset}
          disabled={!canModifySelected}
          title={selectedChatPresetIsDefault ? "The built-in Default preset cannot be deleted" : "Delete preset"}
          aria-label="Delete preset"
          className="ml-auto flex h-7 w-7 items-center justify-center rounded-md bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 size="0.75rem" />
        </button>
      </div>
    </div>
  );
}
