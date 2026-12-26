import { Maximize2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { ExpandedTextarea } from "../../../../../../shared/components/ui/ExpandedTextarea";
import { cn } from "../../../../../../shared/lib/utils";
import { metadataString } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { ToggleRow } from "./ToggleRow";

const RESPONSE_ORDER_DESCRIPTIONS: Record<"sequential" | "smart" | "manual", string> = {
  sequential: "Characters reply one after another in list order.",
  smart: "The AI chooses which character replies based on the conversation.",
  manual: "Characters only reply when you pick or trigger them.",
};

export function GroupChatSection({
  chat,
  metadata,
  onMetadataPatch,
}: {
  chat: Chat;
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const groupChatMode = metadata.groupChatMode === "individual" ? "individual" : "merged";
  const groupResponseOrder: "sequential" | "smart" | "manual" =
    metadata.groupResponseOrder === "sequential" || metadata.groupResponseOrder === "manual"
      ? metadata.groupResponseOrder
      : "smart";
  const groupSpeakerNamesInHistory = metadata.groupSpeakerNamesInHistory === true;
  const groupTurnPromptEnabled = metadata.groupTurnPromptEnabled !== false;
  const storedScenario = metadataString(metadata.groupScenarioText);

  const [scenarioDraft, setScenarioDraft] = useState(storedScenario);
  const [scenarioExpanded, setScenarioExpanded] = useState(false);

  useEffect(() => {
    setScenarioDraft(storedScenario);
  }, [chat.id, storedScenario]);

  const commitScenario = () => {
    if (scenarioDraft !== storedScenario) {
      onMetadataPatch({ groupScenarioText: scenarioDraft });
    }
  };

  return (
    <Section
      label="Group Chat"
      icon={<Users size="0.875rem" />}
      help="Control how multiple characters take turns and share a scenario in this roleplay."
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Mode</span>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                ["merged", "Merged (Narrator)"],
                ["individual", "Individual"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onMetadataPatch({ groupChatMode: value })}
                className={cn(
                  "rounded-md px-2 py-1.5 text-[0.625rem] font-medium transition-colors",
                  groupChatMode === value
                    ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/30"
                    : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {groupChatMode === "individual" && (
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Response Order</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ["sequential", "Sequential"],
                    ["smart", "Smart"],
                    ["manual", "Manual"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => onMetadataPatch({ groupResponseOrder: value })}
                    className={cn(
                      "rounded-md px-2 py-1.5 text-[0.625rem] font-medium transition-colors",
                      groupResponseOrder === value
                        ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/30"
                        : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)]",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[0.625rem] text-[var(--muted-foreground)]">
                {RESPONSE_ORDER_DESCRIPTIONS[groupResponseOrder]}
              </p>
            </div>

            <ToggleRow
              label="Name History Speakers"
              description="Prefix past assistant messages with each character's name."
              checked={groupSpeakerNamesInHistory}
              onToggle={() => onMetadataPatch({ groupSpeakerNamesInHistory: !groupSpeakerNamesInHistory })}
            />

            <ToggleRow
              label="Add Turn To Prompt"
              description="Remind the model which character is speaking on the current turn."
              checked={groupTurnPromptEnabled}
              onToggle={() => onMetadataPatch({ groupTurnPromptEnabled: !groupTurnPromptEnabled })}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Scenario Override</span>
          <div className="relative">
            <textarea
              value={scenarioDraft}
              onChange={(event) => setScenarioDraft(event.target.value)}
              onBlur={commitScenario}
              rows={3}
              placeholder="Optional shared scenario for this group chat..."
              className="w-full resize-y rounded-lg bg-[var(--secondary)] px-3 py-2 pr-8 text-xs leading-relaxed outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
            />
            <button
              type="button"
              onClick={() => setScenarioExpanded(true)}
              title="Expand editor"
              aria-label="Expand Group Scenario Override"
              className="absolute right-1.5 top-1.5 rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <Maximize2 size="0.75rem" />
            </button>
          </div>
        </div>
      </div>

      <ExpandedTextarea
        open={scenarioExpanded}
        onClose={() => {
          setScenarioExpanded(false);
          commitScenario();
        }}
        title="Group Scenario Override"
        value={scenarioDraft}
        onChange={setScenarioDraft}
        placeholder="Optional shared scenario for this group chat..."
      />
    </Section>
  );
}
