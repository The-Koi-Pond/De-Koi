import { useQueryClient } from "@tanstack/react-query";
import { Clock, Loader2, RefreshCw } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { unpromptedPhotoFrequency } from "../../../../../../engine/modes/chat/autonomous/unprompted-photos";
import { generateConversationSchedules as runGenerateConversationSchedules } from "../../../../../../engine/modes/chat/schedules/schedule.service";
import { llmApi } from "../../../../../../shared/api/llm-api";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { chatKeys } from "../../../../../catalog/chats/index";
import { metadataCharacterRoutines, metadataCharacterSchedules } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { MediaFrequencyControls } from "../settings/MediaFrequencyControls";
import { ScheduleEditor } from "../settings/ScheduleEditor";
import { ToggleRow } from "./ToggleRow";

interface AutonomousMessagingSectionProps {
  chat: Chat;
  metadata: Record<string, unknown>;
  chatCharIds: string[];
  charNameMap: Map<string, string>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function AutonomousMessagingSection({
  chat,
  metadata,
  chatCharIds,
  charNameMap,
  onMetadataPatch,
}: AutonomousMessagingSectionProps) {
  const queryClient = useQueryClient();
  const [isRegeneratingSchedules, setIsRegeneratingSchedules] = useState(false);
  const isRegeneratingSchedulesRef = useRef(false);

  const autonomousMessagesEnabled = metadata.autonomousMessages === true;
  const characterExchangesEnabled = metadata.characterExchanges === true;
  const statusBlurbsEnabled = metadata.conversationStatusMessagesEnabled === true;

  const characterSchedules = useMemo(
    () => metadataCharacterSchedules(metadata.characterSchedules),
    [metadata.characterSchedules],
  );
  const characterRoutines = useMemo(
    () => metadataCharacterRoutines(metadata.characterRoutines),
    [metadata.characterRoutines],
  );

  const hasGeneratedConversationSchedules = useMemo(
    () => chatCharIds.some((id) => Boolean(characterSchedules[id] || characterRoutines[id])),
    [characterRoutines, characterSchedules, chatCharIds],
  );

  const conversationSchedulesEnabled =
    metadata.conversationSchedulesEnabled === true ||
    (metadata.conversationSchedulesEnabled == null && hasGeneratedConversationSchedules);

  const generateConversationSchedules = async (forceRefresh: boolean) => {
    if (isRegeneratingSchedulesRef.current || chatCharIds.length === 0) return;
    isRegeneratingSchedulesRef.current = true;
    setIsRegeneratingSchedules(true);
    try {
      const result = await runGenerateConversationSchedules(
        { storage: storageApi, llm: llmApi },
        {
          chatId: chat.id,
          characterIds: chatCharIds,
          forceRefresh,
          scheduleGenerationPreferences: useUIStore.getState().scheduleGenerationPreferences,
        },
      );
      const count = Array.isArray(result)
        ? result.length
        : result && typeof result === "object"
          ? Object.keys(result).length
          : chatCharIds.length;
      toast.success(`Generated ${count} conversation schedule${count === 1 ? "" : "s"}.`);
      await queryClient.invalidateQueries({ queryKey: chatKeys.detail(chat.id) });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't generate the schedules. Try again." }));
    } finally {
      isRegeneratingSchedulesRef.current = false;
      setIsRegeneratingSchedules(false);
    }
  };

  const handleToggleSchedules = () => {
    const nextEnabled = !conversationSchedulesEnabled;
    onMetadataPatch({ conversationSchedulesEnabled: nextEnabled });
    if (nextEnabled && !hasGeneratedConversationSchedules) {
      void generateConversationSchedules(false);
    }
  };

  const handleRegenerateClick = () => {
    if (isRegeneratingSchedulesRef.current || chatCharIds.length === 0) return;
    if (!conversationSchedulesEnabled) {
      onMetadataPatch({ conversationSchedulesEnabled: true });
    }
    void generateConversationSchedules(true);
  };

  return (
    <Section
      label="Autonomous Messaging"
      icon={<Clock size="0.875rem" />}
      help="Let characters check in on their own, chat with each other, and follow daily availability schedules."
    >
      <div className="space-y-2.5">
        <ToggleRow
          label="Autonomous Messages"
          description="Allow characters to message you on their own between replies."
          checked={autonomousMessagesEnabled}
          onToggle={() => onMetadataPatch({ autonomousMessages: !autonomousMessagesEnabled })}
        />

        {autonomousMessagesEnabled && (
          <MediaFrequencyControls
            title="Photos when texting first"
            description="How often a character attaches a photo when starting a conversation."
            unavailable={
              !metadata.imageGenConnectionId
                ? "Needs a Selfie Connection (under Commands) before characters can send photos."
                : null
            }
            frequencyFor={(characterId) => unpromptedPhotoFrequency(metadata, characterId)}
            stored={metadata.unpromptedPhotoFrequency}
            chatCharIds={chatCharIds}
            charNameMap={charNameMap}
            onChange={(next) => onMetadataPatch({ unpromptedPhotoFrequency: next })}
          />
        )}

        {chatCharIds.length > 1 && (
          <ToggleRow
            label="Character Exchanges"
            description="Allow characters in this group conversation to talk with each other."
            checked={characterExchangesEnabled}
            onToggle={() => onMetadataPatch({ characterExchanges: !characterExchangesEnabled })}
          />
        )}

        <ToggleRow
          label="Schedules"
          description="Give characters daily routines that shape reply timing and check-ins."
          checked={conversationSchedulesEnabled}
          onToggle={handleToggleSchedules}
        />

        <ToggleRow
          label="Status Blurbs"
          description="Show short in-character status blurbs alongside availability."
          checked={statusBlurbsEnabled}
          onToggle={() => onMetadataPatch({ conversationStatusMessagesEnabled: !statusBlurbsEnabled })}
        />

        <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[0.6875rem] font-medium text-[var(--foreground)]">Character Schedules</span>
            <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
              {hasGeneratedConversationSchedules ? "Schedules generated" : "No schedules generated yet"}
            </span>
          </div>
          <button
            type="button"
            disabled={isRegeneratingSchedules || chatCharIds.length === 0}
            onClick={handleRegenerateClick}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--background)] px-2.5 py-1.5 text-[0.625rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRegeneratingSchedules ? (
              <Loader2 size="0.6875rem" className="animate-spin" />
            ) : (
              <RefreshCw size="0.6875rem" />
            )}
            {hasGeneratedConversationSchedules ? "Regenerate" : "Generate"}
          </button>
        </div>

        {conversationSchedulesEnabled && hasGeneratedConversationSchedules && (
          <ScheduleEditor
            characterRoutines={characterRoutines}
            characterSchedules={characterSchedules}
            chatCharIds={chatCharIds}
            charNameMap={charNameMap}
            onSave={(updated) => onMetadataPatch({ characterSchedules: updated })}
          />
        )}
      </div>
    </Section>
  );
}
