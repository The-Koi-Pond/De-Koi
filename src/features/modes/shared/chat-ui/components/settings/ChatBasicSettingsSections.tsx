import { AlertTriangle, Check, Eye, FileText, Pencil, Plug, SlidersHorizontal } from "lucide-react";

import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { ChatSettingsSection as Section } from "./ChatSettingsSections";

interface TextConnectionOption {
  id: string;
  name: string;
  model?: string;
  capabilities?: { vision?: boolean };
}

interface PromptPresetOption {
  id: string;
  name: string;
}

interface ChatBasicSettingsSectionsProps {
  chat: Chat;
  isConversation: boolean;
  sceneSystemPrompt: string;
  editingName: boolean;
  nameVal: string;
  textConnectionsList: TextConnectionOption[];
  visionConnectionId: string | null;
  presets: PromptPresetOption[] | undefined;
  currentPromptPresetHasVariables: boolean;
  showLorebookMarkerWarning: boolean;
  onNameValChange: (value: string) => void;
  onEditName: () => void;
  onSaveName: () => void;
  onConnectionChange: (connectionId: string | null) => void;
  onVisionConnectionChange: (connectionId: string | null) => void;
  onPresetChange: (presetId: string | null) => void;
  onEditPresetChoices: () => void;
}

export function ChatBasicSettingsSections({
  chat,
  isConversation,
  sceneSystemPrompt,
  editingName,
  nameVal,
  textConnectionsList,
  visionConnectionId,
  presets,
  currentPromptPresetHasVariables,
  showLorebookMarkerWarning,
  onNameValChange,
  onEditName,
  onSaveName,
  onConnectionChange,
  onVisionConnectionChange,
  onPresetChange,
  onEditPresetChoices,
}: ChatBasicSettingsSectionsProps) {
  const isRandomConnection = chat.connectionId === "random";

  return (
    <>
      <Section
        label="Connection"
        icon={<Plug size="0.875rem" />}
        help="Choose which LLM connection generates replies in this chat."
      >
        <div className="space-y-1.5">
          <select
            aria-label="Chat connection"
            value={chat.connectionId ?? ""}
            onChange={(event) => onConnectionChange(event.target.value || null)}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
          >
            <option value="">Default (global)</option>
            <option value="random">🎲 Random</option>
            {textConnectionsList.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name}
                {connection.model ? ` (${connection.model})` : ""}
              </option>
            ))}
          </select>
          {isRandomConnection && (
            <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
              Random rotates across connections marked for the random pool on each reply.
            </p>
          )}
        </div>
      </Section>

      {!isConversation && !sceneSystemPrompt && (
        <Section
          id="chat-settings-prompt-preset"
          label="Prompt Preset"
          icon={<FileText size="0.875rem" />}
          help="Select the prompt preset that structures system instructions and world info for this chat."
        >
          <div className="space-y-2">
            <select
              aria-label="Prompt preset"
              value={chat.promptPresetId ?? ""}
              onChange={(event) => onPresetChange(event.target.value || null)}
              className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
            >
              <option value="">Default</option>
              {(presets ?? []).map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>

            {currentPromptPresetHasVariables && chat.promptPresetId && (
              <button
                type="button"
                onClick={onEditPresetChoices}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
              >
                <SlidersHorizontal size="0.75rem" />
                Edit Preset Variables
              </button>
            )}

            {showLorebookMarkerWarning && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2.5 py-2 text-[0.6875rem] leading-relaxed text-amber-800 dark:text-amber-200">
                <AlertTriangle size="0.8125rem" className="mt-0.5 shrink-0" />
                <span>
                  This preset has no lorebook marker. Active lorebooks may not be injected where you expect unless a
                  lorebook section is added to the preset.
                </span>
              </div>
            )}
          </div>
        </Section>
      )}

      <Section
        label="Vision / Image Input Connection"
        icon={<Eye size="0.875rem" />}
        help="Optional connection used to inspect attached images when your main chat model cannot see images."
      >
        <select
          aria-label="Vision connection"
          value={visionConnectionId ?? ""}
          onChange={(event) => onVisionConnectionChange(event.target.value || null)}
          className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
        >
          <option value="">Use chat connection</option>
          {textConnectionsList.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {connection.name}
              {connection.model ? ` (${connection.model})` : ""}
              {connection.capabilities?.vision ? " (vision-capable)" : ""}
            </option>
          ))}
        </select>
      </Section>

      <Section label="Chat Name" icon={<Pencil size="0.875rem" />}>
        {editingName ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              aria-label="Chat name"
              value={nameVal}
              onChange={(event) => onNameValChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onSaveName();
                }
              }}
              className="min-w-0 flex-1 rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--primary)]/50"
            />
            <button
              type="button"
              onClick={onSaveName}
              aria-label="Save chat name"
              title="Save name"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90"
            >
              <Check size="0.8125rem" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onEditName}
            className="flex w-full items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <span className="min-w-0 flex-1 truncate">{chat.name}</span>
            <Pencil size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" />
          </button>
        )}
      </Section>
    </>
  );
}
