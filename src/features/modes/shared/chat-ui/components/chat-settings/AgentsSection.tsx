import { useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Bot, Music2, PenTool, Plus, Sparkles, Trash2, Wrench } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { DEFAULT_AGENT_PROMPTS } from "../../../../../../engine/contracts/constants/agent-prompts";
import {
  BUILT_IN_AGENTS,
  enabledChatAgentIds,
  isBuiltInAgentHiddenFromChatSettingsPicker,
  type AgentPhase,
} from "../../../../../../engine/contracts/types/agent";
import type { Chat, ChatMode } from "../../../../../../engine/contracts/types/chat";
import type { Lorebook } from "../../../../../../engine/contracts/types/lorebook";
import {
  AGENT_COST_HIGH_CALLS,
  AGENT_COST_HIGH_TOKENS,
  estimateAgentLoadCost,
} from "../../../../../../engine/shared/scoring/agent-cost";
import { HelpTooltip } from "../../../../../../shared/components/ui/HelpTooltip";
import { showAlertDialog } from "../../../../../../shared/lib/app-dialogs";
import { cn } from "../../../../../../shared/lib/utils";
import { useAgentStore } from "../../../../../../shared/stores/agent.store";
import { isCustomAgentConfig, useAgentConfigs, type AgentConfigRow } from "../../../../../catalog/agents/index";
import { chatKeys, useUpdateChatMetadata } from "../../../../../catalog/chats/index";
import { useGenerate } from "../../../../../runtime/generation/index";
import { toggleChatAgent } from "../../lib/chat-settings-actions";
import type { DrawerCharacter } from "../../lib/chat-settings-character-search";
import { AgentCategorySection, ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { AgentSettingsModal } from "./AgentSettingsModal";
import type { DrawerAgentCategory, DrawerAgentItem } from "./chat-settings-helpers";
import { ExpressionSpritesCard } from "./ExpressionSpritesCard";
import { LorebookKeeperCard } from "./LorebookKeeperCard";
import { ToggleRow } from "./ToggleRow";

interface ActivePersonaSummary {
  id: string;
  name?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
}

interface AgentsSectionProps {
  chat: Chat;
  chatMode: ChatMode;
  isRoleplayMode: boolean;
  metadata: Record<string, unknown>;
  lorebooks: Lorebook[];
  chatCharacters: DrawerCharacter[];
  charactersLoading: boolean;
  activePersona: ActivePersonaSummary | null;
  spriteArrangeMode: boolean;
  onToggleSpriteArrange?: () => void;
  onResetSpritePlacements?: () => void;
  onSpriteSideChange?: (side: "left" | "right") => void;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
  onCloseDrawer: () => void;
}

export function AgentsSection({
  chat,
  chatMode,
  isRoleplayMode,
  metadata,
  lorebooks,
  chatCharacters,
  charactersLoading,
  activePersona,
  spriteArrangeMode,
  onToggleSpriteArrange,
  onResetSpritePlacements,
  onSpriteSideChange,
  onMetadataPatch,
  onCloseDrawer,
}: AgentsSectionProps) {
  const queryClient = useQueryClient();
  const updateMeta = useUpdateChatMetadata();
  const { data: agentConfigs } = useAgentConfigs();
  const { retryAgents } = useGenerate();
  const agentProcessing = useAgentStore((state) => state.isProcessing);

  const [modalState, setModalState] = useState<{ mode: "add" | "edit"; agent: DrawerAgentItem } | null>(null);

  const activeAgentIds = useMemo(() => enabledChatAgentIds(metadata, chatMode), [chatMode, metadata]);
  const activeAgentIdSet = useMemo(() => new Set(activeAgentIds), [activeAgentIds]);
  const agentsEnabled = activeAgentIds.length > 0;

  const agentConfigsByType = useMemo(() => {
    const map = new Map<string, AgentConfigRow>();
    for (const cfg of agentConfigs ?? []) {
      map.set(cfg.type, cfg);
    }
    return map;
  }, [agentConfigs]);

  const availableAgents = useMemo<DrawerAgentItem[]>(() => {
    const items: DrawerAgentItem[] = [];
    for (const builtIn of BUILT_IN_AGENTS) {
      if (isBuiltInAgentHiddenFromChatSettingsPicker(chatMode, builtIn.id)) continue;
      const cfg = agentConfigsByType.get(builtIn.id) ?? null;
      const promptTemplate = cfg?.promptTemplate || DEFAULT_AGENT_PROMPTS[builtIn.id] || "";
      items.push({
        id: builtIn.id,
        name: cfg?.name || builtIn.name,
        description: cfg?.description || builtIn.description,
        category: builtIn.category as DrawerAgentCategory,
        phase: builtIn.phase,
        builtIn: true,
        config: cfg,
        estimatedTokens: Math.ceil(promptTemplate.length / 4),
      });
    }
    for (const cfg of agentConfigs ?? []) {
      if (!isCustomAgentConfig(cfg)) continue;
      const promptTemplate = cfg.promptTemplate || "";
      items.push({
        id: cfg.type,
        name: cfg.name,
        description: cfg.description,
        category: "custom",
        phase: (cfg.phase as AgentPhase) || "post_processing",
        builtIn: false,
        config: cfg,
        estimatedTokens: Math.ceil(promptTemplate.length / 4),
      });
    }
    return items;
  }, [agentConfigs, agentConfigsByType, chatMode]);

  const agentLoadCost = useMemo(() => {
    const enabledItems = availableAgents
      .filter((a) => activeAgentIdSet.has(a.id))
      .map((a) => ({
        type: a.id,
        phase: a.phase,
        connectionId: a.config?.connectionId ?? null,
        promptTemplate: a.config?.promptTemplate || DEFAULT_AGENT_PROMPTS[a.id] || "",
      }));
    return estimateAgentLoadCost(enabledItems, chat.connectionId ?? null);
  }, [activeAgentIdSet, availableAgents, chat.connectionId]);

  const reviewWriterAgentOutputs = metadata.reviewWriterAgentOutputs === true;
  const showInjectionsPanel = metadata.showInjectionsPanel === true;
  const manualTrackers = metadata.manualTrackers === true;

  const handleRemoveAgent = async (agentId: string) => {
    await toggleChatAgent({
      agentId,
      chat,
      activeAgentIds,
      readLatestChat: () => queryClient.getQueryData<Chat>(chatKeys.detail(chat.id)),
      updateMeta,
      showMutationFailure: async ({ removing, message }) => {
        await showAlertDialog({
          title: removing ? "Could Not Remove Agent" : "Could Not Add Agent",
          message,
          tone: "destructive",
        });
      },
    });
  };

  const renderAgentRows = (category: DrawerAgentCategory) => {
    const items = availableAgents.filter((a) => a.category === category);
    const activeItems = items.filter((a) => activeAgentIdSet.has(a.id));
    const inactiveItems = items.filter((a) => !activeAgentIdSet.has(a.id));

    return (
      <div className="space-y-1.5">
        {activeItems.map((agent) => {
          const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setModalState({ mode: "edit", agent });
            }
          };
          return (
            <div
              key={agent.id}
              role="button"
              tabIndex={0}
              onClick={() => setModalState({ mode: "edit", agent })}
              onKeyDown={handleKeyDown}
              className="flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--primary)]/10 px-2.5 py-2 ring-1 ring-[var(--primary)]/25 transition-colors hover:bg-[var(--primary)]/15"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[0.6875rem] font-semibold text-[var(--foreground)]">{agent.name}</span>
                  <span className="shrink-0 rounded-full bg-[var(--background)] px-1.5 py-0.5 text-[0.5625rem] tabular-nums text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
                    ~{agent.estimatedTokens}
                  </span>
                </div>
                <p className="truncate text-[0.5625rem] text-[var(--muted-foreground)]">{agent.description}</p>
              </div>
              <button
                type="button"
                title={`Remove ${agent.name}`}
                aria-label={`Remove ${agent.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  void handleRemoveAgent(agent.id);
                }}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
              >
                <Trash2 size="0.75rem" />
              </button>
            </div>
          );
        })}

        {inactiveItems.map((agent) => (
          <button
            key={agent.id}
            type="button"
            onClick={() => setModalState({ mode: "add", agent })}
            className="flex w-full items-center gap-2 rounded-lg bg-[var(--secondary)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--accent)]"
          >
            <div className="min-w-0 flex-1">
              <span className="block truncate text-[0.6875rem] font-medium text-[var(--foreground)]">{agent.name}</span>
              <span className="block truncate text-[0.5625rem] text-[var(--muted-foreground)]">
                {agent.description}
              </span>
            </div>
            <Plus size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" />
          </button>
        ))}
      </div>
    );
  };

  const countActiveInCategory = (category: DrawerAgentCategory) =>
    availableAgents.filter((a) => a.category === category && activeAgentIdSet.has(a.id)).length;

  const hasCustomAgents = availableAgents.some((a) => a.category === "custom");

  return (
    <>
      <Section
        label="Agents"
        icon={<Bot size="0.875rem" />}
        count={activeAgentIds.length}
        help="Background helpers that track world state, sprites, lorebooks, music, and writing craft."
      >
        <div className="space-y-2.5">
          {activeAgentIds.includes("lorebook-keeper") && (
            <LorebookKeeperCard
              chatId={chat.id}
              metadata={metadata}
              lorebooks={lorebooks}
              agentProcessing={agentProcessing}
              onRetryBackfill={(chatId) =>
                void retryAgents(chatId, ["lorebook-keeper"], { lorebookKeeperBackfill: true })
              }
              onMetadataPatch={onMetadataPatch}
            />
          )}

          {activeAgentIds.includes("expression") && (
            <ExpressionSpritesCard
              metadata={metadata}
              chatCharacters={chatCharacters}
              charactersLoading={charactersLoading}
              activePersona={activePersona}
              spriteArrangeMode={spriteArrangeMode}
              onToggleSpriteArrange={onToggleSpriteArrange}
              onResetSpritePlacements={onResetSpritePlacements}
              onSpriteSideChange={onSpriteSideChange}
              onMetadataPatch={onMetadataPatch}
              onCloseDrawer={onCloseDrawer}
            />
          )}

          {agentsEnabled && isRoleplayMode && activeAgentIds.includes("music-dj") && (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2.5">
              <Music2 size="0.8125rem" className="mt-0.5 shrink-0 text-[var(--primary)]" />
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-[var(--foreground)]">Music Player</span>
                <p className="mt-0.5 text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
                  Music DJ picks scene-fitting tracks automatically when the Music Player module is enabled.
                </p>
              </div>
            </div>
          )}

          {agentsEnabled && isRoleplayMode && (
            <ToggleRow
              label="Manual Trackers"
              description="Run tracker agents only when you trigger them manually instead of after every turn."
              checked={manualTrackers}
              onToggle={() => onMetadataPatch({ manualTrackers: !manualTrackers })}
            />
          )}

          {activeAgentIds.length > 0 && (
            <div
              className={cn(
                "flex items-center gap-2 rounded-lg px-3 py-2 text-[0.625rem] ring-1",
                agentLoadCost.level === "high"
                  ? "bg-amber-400/10 text-amber-200 ring-amber-400/25"
                  : "bg-[var(--secondary)]/60 text-[var(--muted-foreground)] ring-[var(--border)]",
              )}
            >
              {agentLoadCost.level === "high" && <AlertTriangle size="0.75rem" className="shrink-0" />}
              <span className="min-w-0 flex-1">
                ~{agentLoadCost.instructionTokens.toLocaleString()} tokens of agent instructions · ~
                {agentLoadCost.extraCalls} extra {agentLoadCost.extraCalls === 1 ? "call" : "calls"}/turn
              </span>
              <HelpTooltip
                side="left"
                text={`Rough per-turn overhead estimate from agent instructions alone (excluding chat context). Highlighted when reaching ${AGENT_COST_HIGH_CALLS}+ extra calls or ${AGENT_COST_HIGH_TOKENS.toLocaleString()}+ instruction tokens.`}
              />
            </div>
          )}

          <AgentCategorySection
            label="Writer Agents"
            icon={<PenTool size="0.75rem" />}
            description="Guide prose, pacing, and narrative continuity."
            count={countActiveInCategory("writer")}
          >
            <div className="mb-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={reviewWriterAgentOutputs}
                onClick={() => onMetadataPatch({ reviewWriterAgentOutputs: !reviewWriterAgentOutputs })}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[0.5625rem] font-medium ring-1 transition-colors",
                  reviewWriterAgentOutputs
                    ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-[var(--primary)]/30"
                    : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
                )}
              >
                Review outputs
              </button>
              <button
                type="button"
                aria-pressed={showInjectionsPanel}
                onClick={() => onMetadataPatch({ showInjectionsPanel: !showInjectionsPanel })}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[0.5625rem] font-medium ring-1 transition-colors",
                  showInjectionsPanel
                    ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-[var(--primary)]/30"
                    : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
                )}
              >
                Injections tab
              </button>
            </div>
            {renderAgentRows("writer")}
          </AgentCategorySection>

          <AgentCategorySection
            label="Tracker Agents"
            icon={<Activity size="0.75rem" />}
            description="Track world state, quests, characters, and summaries."
            count={countActiveInCategory("tracker")}
          >
            {renderAgentRows("tracker")}
          </AgentCategorySection>

          <AgentCategorySection
            label="Misc Agents"
            icon={<Sparkles size="0.75rem" />}
            description="Sprites, illustrations, music, and extra utilities."
            count={countActiveInCategory("misc")}
          >
            {renderAgentRows("misc")}
          </AgentCategorySection>

          {hasCustomAgents && (
            <AgentCategorySection
              label="Custom Agents"
              icon={<Wrench size="0.75rem" />}
              description="Your own custom-built agents."
              count={countActiveInCategory("custom")}
            >
              {renderAgentRows("custom")}
            </AgentCategorySection>
          )}
        </div>
      </Section>

      <AgentSettingsModal
        open={!!modalState}
        mode={modalState?.mode ?? "add"}
        agent={modalState?.agent ?? null}
        activeAgentIds={activeAgentIds}
        onClose={() => setModalState(null)}
        onSaveActiveAgentIds={async (nextIds) => {
          await updateMeta.mutateAsync({ id: chat.id, activeAgentIds: nextIds });
        }}
      />
    </>
  );
}
