import { Terminal } from "lucide-react";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { conversationCommandPromptEnabled } from "../../../../../../engine/modes/chat/commands/activation";
import { cn } from "../../../../../../shared/lib/utils";
import { metadataString } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { SelfiePromptControls } from "../settings/ScheduleEditor";
import { ToggleRow } from "./ToggleRow";

const SELFIE_RESOLUTIONS = ["512x512", "512x768", "768x768", "768x1024", "1024x1024"] as const;

interface CommandsSectionProps {
  chat: Chat;
  metadata: Record<string, unknown>;
  imageConnectionsList: Array<{ id: string; name: string }>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function CommandsSection({ chat, metadata, imageConnectionsList, onMetadataPatch }: CommandsSectionProps) {
  const commandsEnabled = conversationCommandPromptEnabled(chat);
  const imageGenConnectionId = metadataString(metadata.imageGenConnectionId);
  const selfieResolution = metadataString(metadata.selfieResolution, "512x768");
  const selfieUseAvatarReferences = metadata.selfieUseAvatarReferences === true;

  return (
    <Section
      label="Commands"
      icon={<Terminal size="0.875rem" />}
      help="Allow characters to use conversation commands such as sending selfies."
    >
      <div className="space-y-3">
        <ToggleRow
          label="Commands"
          description="Enable in-chat character commands like selfies, notes, and actions."
          checked={commandsEnabled}
          onToggle={() => onMetadataPatch({ characterCommands: !commandsEnabled })}
        />

        <div className="space-y-1.5">
          <label
            htmlFor="chat-settings-selfie-connection"
            className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]"
          >
            Selfie Connection
          </label>
          <select
            id="chat-settings-selfie-connection"
            value={imageGenConnectionId}
            onChange={(event) => onMetadataPatch({ imageGenConnectionId: event.target.value || null })}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
          >
            <option value="">None (selfies disabled)</option>
            {imageConnectionsList.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name}
              </option>
            ))}
          </select>
        </div>

        {imageGenConnectionId && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Resolution</span>
              <div className="flex flex-wrap gap-1">
                {SELFIE_RESOLUTIONS.map((resolution) => (
                  <button
                    key={resolution}
                    type="button"
                    onClick={() => onMetadataPatch({ selfieResolution: resolution })}
                    className={cn(
                      "rounded-md px-2 py-1 text-[0.625rem] font-medium transition-colors",
                      selfieResolution === resolution
                        ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                        : "bg-[var(--secondary)] text-[var(--muted-foreground)] hover:bg-[var(--accent)]",
                    )}
                  >
                    {resolution}
                  </button>
                ))}
              </div>
            </div>

            <ToggleRow
              label="Make selfies look like the character"
              description="Pass character avatar references to the image model when supported."
              checked={selfieUseAvatarReferences}
              onToggle={() => onMetadataPatch({ selfieUseAvatarReferences: !selfieUseAvatarReferences })}
            />

            <SelfiePromptControls
              promptTemplate={typeof metadata.selfiePrompt === "string" ? metadata.selfiePrompt : null}
              positivePrompt={
                typeof metadata.selfiePositivePrompt === "string" ? metadata.selfiePositivePrompt : undefined
              }
              negativePrompt={typeof metadata.selfieNegativePrompt === "string" ? metadata.selfieNegativePrompt : ""}
              onCommitPromptTemplate={(value) => onMetadataPatch({ selfiePrompt: value })}
              onCommitPositivePrompt={(value) => onMetadataPatch({ selfiePositivePrompt: value })}
              onCommitNegativePrompt={(value) => onMetadataPatch({ selfieNegativePrompt: value })}
            />
          </div>
        )}
      </div>
    </Section>
  );
}
