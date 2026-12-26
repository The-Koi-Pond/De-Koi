import { Brain, Database } from "lucide-react";
import { getEffectiveMemoryRecallEnabled, type Chat } from "../../../../../../engine/contracts/types/chat";
import { getEffectiveStoryConsolidationEnabled } from "../../../../../../engine/generation/story-projections";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import {
  MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION,
  MEMORY_EMBEDDING_UNAVAILABLE_TITLE,
  resolveMemoryEmbeddingGuidance,
} from "../../../../../runtime/generation/index";
import { metadataNumber } from "../../lib/chat-settings-metadata";
import { MEMORY_RECALL_SECTION_HELP, MEMORY_RECALL_TOGGLE_DESCRIPTION } from "../../lib/memory-recall-copy";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { ToggleRow } from "./ToggleRow";

interface MemoryRecallSectionProps {
  chat: Chat;
  metadata: Record<string, unknown>;
  isRoleplayMode: boolean;
  connections: readonly unknown[];
  connectionsLoading: boolean;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
  onOpenMemories: () => void;
  onCloseDrawer: () => void;
}

export function MemoryRecallSection({
  chat,
  metadata,
  isRoleplayMode,
  connections,
  connectionsLoading,
  onMetadataPatch,
  onOpenMemories,
  onCloseDrawer,
}: MemoryRecallSectionProps) {
  const effectiveValue = getEffectiveMemoryRecallEnabled(chat.mode, metadata);
  const storyEffective = getEffectiveStoryConsolidationEnabled(chat.mode, metadata);
  const memoryEmbeddingGuidanceIsDefinitive = !!chat.connectionId && chat.connectionId !== "random";
  const memoryEmbeddingGuidance = resolveMemoryEmbeddingGuidance(
    chat as unknown as Record<string, unknown>,
    connections,
  );
  const showEmbeddingAlert =
    effectiveValue && memoryEmbeddingGuidanceIsDefinitive && !connectionsLoading && !memoryEmbeddingGuidance.available;

  const readBehind = Math.max(0, Math.min(100, Math.trunc(metadataNumber(metadata.memoryRecallReadBehindMessages, 1))));

  return (
    <Section label="Memory Recall" icon={<Brain size="0.875rem" />} help={MEMORY_RECALL_SECTION_HELP}>
      <div className="space-y-2.5">
        <ToggleRow
          label="Enable Memory Recall"
          description={MEMORY_RECALL_TOGGLE_DESCRIPTION}
          checked={effectiveValue}
          onToggle={() => onMetadataPatch({ enableMemoryRecall: !effectiveValue })}
        />

        {isRoleplayMode && effectiveValue && (
          <ToggleRow
            label="Build Story Continuity"
            description="Consolidate long-running roleplay scenes into durable episodes and story arcs."
            checked={storyEffective}
            onToggle={() => onMetadataPatch({ enableStoryConsolidation: !storyEffective })}
          />
        )}

        {showEmbeddingAlert && (
          <div
            role="alert"
            className="space-y-2 rounded-lg bg-amber-400/10 px-3 py-2.5 text-[0.6875rem] text-amber-200 ring-1 ring-amber-400/25"
          >
            <p className="font-semibold">{MEMORY_EMBEDDING_UNAVAILABLE_TITLE}</p>
            <p className="leading-relaxed text-amber-100/90">{MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION}</p>
            <button
              type="button"
              onClick={() => {
                onCloseDrawer();
                const ui = useUIStore.getState();
                ui.openRightPanel("connections");
                if (memoryEmbeddingGuidance.connectionId) {
                  ui.openConnectionDetail(memoryEmbeddingGuidance.connectionId);
                }
              }}
              className="rounded-md bg-amber-400/20 px-2.5 py-1 text-[0.625rem] font-semibold text-amber-100 transition-colors hover:bg-amber-400/30"
            >
              Open Connections
            </button>
          </div>
        )}

        <label className="flex items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2">
          <div className="min-w-0">
            <span className="block text-xs font-medium text-[var(--foreground)]">Read Behind</span>
            <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
              Recent messages skipped before recalling memories (0–100)
            </span>
          </div>
          <input
            type="number"
            min={0}
            max={100}
            value={readBehind}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw.trim() === "") {
                onMetadataPatch({ memoryRecallReadBehindMessages: 1 });
                return;
              }
              const parsed = parseInt(raw, 10);
              if (Number.isFinite(parsed)) {
                onMetadataPatch({
                  memoryRecallReadBehindMessages: Math.max(0, Math.min(100, parsed)),
                });
              }
            }}
            className="w-16 shrink-0 rounded-md bg-[var(--background)] px-2 py-1 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
          />
        </label>

        <button
          type="button"
          onClick={onOpenMemories}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
        >
          <Database size="0.75rem" />
          Access memories for this chat
        </button>
      </div>
    </Section>
  );
}
