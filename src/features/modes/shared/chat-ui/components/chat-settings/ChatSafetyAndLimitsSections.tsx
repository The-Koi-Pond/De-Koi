import { BrainCircuit, Globe, Link, MessageSquare, Mic, Palette, Scissors, ShieldCheck, Sparkles } from "lucide-react";
import { voiceNoteFrequency } from "../../../../../../engine/modes/chat/voice-notes/voice-notes";
import { metadataNumber, metadataString } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { MediaFrequencyControls } from "../settings/MediaFrequencyControls";
import { CardCssModeSelector } from "../settings/ScopedRegexControls";
import { DISCORD_WEBHOOK_REGEX } from "./chat-settings-helpers";
import { ToggleRow } from "./ToggleRow";

export function QualityCorrectionSection({
  isConversation,
  metadata,
  onMetadataPatch,
}: {
  isConversation: boolean;
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const automaticRoleplayQualityCorrection = metadata.automaticRoleplayQualityCorrection !== false;

  return (
    <Section
      label={isConversation ? "Texting Quality" : "Roleplay Quality"}
      icon={<ShieldCheck size="0.875rem" />}
      help={
        isConversation
          ? "Keeps the character from falling into the same sign-offs, jokes and nags."
          : "Quiet protection against repeated habits and high-confidence prose and strict-agency problems."
      }
    >
      <ToggleRow
        label={isConversation ? "Habit check" : "Automatic high-confidence correction"}
        description={
          isConversation
            ? "After each text, one small background model call looks for habits the character keeps repeating, so the next text drops them."
            : "After each reply, one small background model call looks for habits the replies keep repeating, so the next reply drops them. De-Koi corrects a reply only on strong local evidence and keeps the original whenever a correction is uncertain or fails."
        }
        checked={automaticRoleplayQualityCorrection}
        onToggle={() => onMetadataPatch({ automaticRoleplayQualityCorrection: !automaticRoleplayQualityCorrection })}
      />
    </Section>
  );
}

export function ManualRepliesSection({
  metadata,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const isManual = metadata.groupResponseOrder === "manual";

  return (
    <Section
      label="Manual Replies"
      icon={<MessageSquare size="0.875rem" />}
      help="Require mentioning a character before they reply in this conversation."
    >
      <ToggleRow
        label="Only Reply When Mentioned"
        description="Characters wait until they are explicitly mentioned or triggered."
        checked={isManual}
        onToggle={() => onMetadataPatch({ groupResponseOrder: isManual ? "smart" : "manual" })}
      />
    </Section>
  );
}

export function VoiceNotesSection({
  metadata,
  ttsEnabled,
  chatCharIds,
  charNameMap,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  ttsEnabled: boolean;
  chatCharIds: string[];
  charNameMap: Map<string, string>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  return (
    <Section
      label="Voice Notes"
      icon={<Mic size="0.875rem" />}
      help="Control how often characters send voice notes in this conversation."
    >
      <MediaFrequencyControls
        title="Voice notes"
        description="How often a character sends a voice note instead of plain text."
        unavailable={!ttsEnabled ? "Turn on Text to Speech in Settings before characters can send voice notes." : null}
        frequencyFor={(characterId) => voiceNoteFrequency(metadata, characterId)}
        stored={metadata.voiceNoteFrequency}
        chatCharIds={chatCharIds}
        charNameMap={charNameMap}
        onChange={(next) => onMetadataPatch({ voiceNoteFrequency: next })}
      />
    </Section>
  );
}

export function CrossChatAwarenessSection({
  metadata,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const enabled = metadata.crossChatAwareness !== false;

  return (
    <Section
      label="Cross-Chat Awareness"
      icon={<Sparkles size="0.875rem" />}
      help="Let characters share awareness of recent exchanges across other conversations."
    >
      <ToggleRow
        label="Cross-Chat Awareness"
        description="Allow characters to reference recent context from other chats."
        checked={enabled}
        onToggle={() => onMetadataPatch({ crossChatAwareness: !enabled })}
      />
    </Section>
  );
}

export function CardThemingSection({
  metadata,
  cardCssCharacters,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  cardCssCharacters: Array<{ id: string; name: string }>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const rawMode = metadata.cardCssMode;
  const cardCssMode: "disabled" | "exclusive" | "chat" =
    rawMode === "disabled" || rawMode === "exclusive" || rawMode === "chat" ? rawMode : "chat";

  return (
    <Section
      label="Card Theming"
      icon={<Palette size="0.875rem" />}
      count={cardCssMode !== "disabled" ? cardCssCharacters.length : 0}
      help="Control custom CSS embedded in character cards' creator notes."
    >
      <div className="space-y-2.5">
        <CardCssModeSelector mode={cardCssMode} onChange={(mode) => onMetadataPatch({ cardCssMode: mode })} />
        <p className="text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
          {cardCssMode === "disabled" && "Character card CSS is disabled for this chat."}
          {cardCssMode === "exclusive" && "Each character's card CSS applies only to their own messages."}
          {cardCssMode === "chat" && "Embedded card CSS applies across the entire chat area."}
        </p>
        {cardCssMode !== "disabled" && (
          <div className="flex flex-wrap gap-1">
            {cardCssCharacters.map((c) => (
              <span
                key={c.id}
                className="rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)]"
              >
                {c.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

export function DiscordMirrorSection({
  metadata,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const webhookUrl = metadataString(metadata.discordWebhookUrl);
  const isInvalid = webhookUrl.trim().length > 0 && !DISCORD_WEBHOOK_REGEX.test(webhookUrl.trim());

  return (
    <Section
      label="Discord Mirror"
      icon={<Link size="0.875rem" />}
      help="Mirror new messages from this chat to a Discord channel via webhook."
    >
      <div className="space-y-1.5">
        <input
          type="url"
          value={webhookUrl}
          onChange={(event) => onMetadataPatch({ discordWebhookUrl: event.target.value.trim() || undefined })}
          placeholder="https://discord.com/api/webhooks/..."
          className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
        />
        {isInvalid && <p className="text-[0.625rem] text-[var(--destructive)]">Invalid webhook URL format</p>}
      </div>
    </Section>
  );
}

export function ContextLimitSection({
  metadata,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const limit = metadataNumber(metadata.contextMessageLimit, 0);
  const active = limit > 0;

  return (
    <Section
      label="Context Limit"
      icon={<Scissors size="0.875rem" />}
      help="Cap how many recent messages are sent to the model each turn."
    >
      <div className="space-y-2.5">
        <ToggleRow
          label="Limit Context Messages"
          description="Only include the most recent messages in the prompt."
          checked={active}
          onToggle={() => onMetadataPatch({ contextMessageLimit: active ? null : 50 })}
        />

        {active && (
          <div className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] px-3 py-2">
            <input
              type="number"
              min={1}
              max={9999}
              value={limit}
              onChange={(event) => {
                const val = parseInt(event.target.value, 10);
                if (Number.isFinite(val) && val > 0) {
                  onMetadataPatch({ contextMessageLimit: Math.min(9999, val) });
                }
              }}
              className="w-20 rounded-md bg-[var(--background)] px-2 py-1 text-right text-xs outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]/40"
            />
            <span className="text-xs text-[var(--muted-foreground)]">messages</span>
          </div>
        )}
      </div>
    </Section>
  );
}

export function CharacterWebResearchSection({
  metadata,
  onMetadataPatch,
}: {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const enabled = metadata.characterWebAccessEnabled === true;
  const policyIsAlways = metadata.characterWebResearchPolicy === "always";
  const quietCharacterWebResearch = metadata.characterWebResearchPresentation !== "visible";

  return (
    <Section
      label="Character Web Research"
      icon={<Globe size="0.875rem" />}
      help="Control whether characters can look up public web information when needed."
    >
      <div className="space-y-2.5">
        <ToggleRow
          label="Character Web Research"
          description={
            policyIsAlways
              ? "Always allowed for this chat. Turn this off to revoke access."
              : "Let characters ask permission before searching the public web for one turn."
          }
          checked={enabled}
          onToggle={() =>
            onMetadataPatch({
              characterWebAccessEnabled: !enabled,
              characterWebResearchPolicy: "ask",
              characterWebResearchGrant: null,
            })
          }
        />

        {enabled && (
          <>
            <ToggleRow
              label="Keep web research in the background"
              description={
                quietCharacterWebResearch
                  ? "Show only the final answer. Permission prompts still appear when required."
                  : "Let characters narrate web research while it happens."
              }
              checked={quietCharacterWebResearch}
              onToggle={() =>
                onMetadataPatch({
                  characterWebResearchPresentation: quietCharacterWebResearch ? "visible" : "quiet",
                })
              }
            />

            {policyIsAlways && (
              <button
                type="button"
                onClick={() =>
                  onMetadataPatch({
                    characterWebResearchPolicy: "ask",
                    characterWebResearchGrant: null,
                  })
                }
                className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
              >
                Ask before each search
              </button>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

export function ReasoningSection({
  isConversation,
  isRoleplayMode,
  metadata,
  onMetadataPatch,
}: {
  isConversation: boolean;
  isRoleplayMode: boolean;
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const showInlineReasoning = metadata.showInlineReasoning === true;
  const excludePastReasoning = metadata.excludePastReasoning !== false;

  return (
    <Section
      label="Reasoning"
      icon={<BrainCircuit size="0.875rem" />}
      help="Control how model reasoning blocks are displayed and sent back in history."
    >
      <div className="space-y-2">
        {(isConversation || isRoleplayMode) && (
          <ToggleRow
            label="Show Model Reasoning"
            description="Display collapsible model thinking blocks inline on assistant messages."
            checked={showInlineReasoning}
            onToggle={() => onMetadataPatch({ showInlineReasoning: !showInlineReasoning })}
          />
        )}
        <ToggleRow
          label="Exclude Past Reasoning"
          description="Strip prior reasoning blocks from conversation history before sending to the model."
          checked={excludePastReasoning}
          onToggle={() => onMetadataPatch({ excludePastReasoning: !excludePastReasoning })}
        />
      </div>
    </Section>
  );
}
