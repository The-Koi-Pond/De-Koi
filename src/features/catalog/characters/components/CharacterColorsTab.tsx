import { useState, type CSSProperties } from "react";
import { Loader2, Pipette, User } from "lucide-react";
import { toast } from "sonner";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import type { TrackerCardColorConfig } from "../../../../engine/contracts/types/persona";
import { ColorPicker } from "../../../../shared/components/ui/color-picker";
import { TrackerCardColorControls } from "../../../../shared/components/ui/tracker-card-color-controls";
import { extractColorsFromImage } from "../../../../shared/lib/avatar-color-extraction";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { serializeTrackerCardColorConfig } from "../../../../shared/lib/tracker-card-colors";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { ConversationAvatarControl, parseConversationAvatarOverride } from "./ConversationAvatarControl";

interface CharacterColorsTabProps {
  formData: CharacterData;
  updateExtension: (key: string, value: unknown) => void;
  avatarUrl: string | null;
  characterId: string | null;
}

function asColorString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function getPreviewNameStyle(nameColor: string): CSSProperties {
  if (nameColor.includes("gradient(")) {
    return {
      backgroundImage: nameColor,
      WebkitBackgroundClip: "text",
      backgroundClip: "text",
      color: "transparent",
    };
  }
  return { color: nameColor || "rgb(192, 132, 252)" };
}

export function CharacterColorsTab({ formData, updateExtension, avatarUrl, characterId }: CharacterColorsTabProps) {
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const nameColor = asColorString(formData.extensions.nameColor);
  const dialogueColor = asColorString(formData.extensions.dialogueColor);
  const boxColor = asColorString(formData.extensions.boxColor);
  const trackerCardColors = formData.extensions.trackerCardColors as TrackerCardColorConfig | string | null | undefined;
  const conversationAvatar = parseConversationAvatarOverride(formData.extensions.conversationAvatar);

  const handleExtractColors = async () => {
    if (!avatarUrl || extracting) return;
    setExtracting(true);
    setExtractError(null);
    try {
      const [extractedNameColor, extractedDialogueColor, extractedBoxColor] = await extractColorsFromImage(avatarUrl);
      updateExtension("nameColor", extractedNameColor);
      updateExtension("dialogueColor", extractedDialogueColor);
      updateExtension("boxColor", extractedBoxColor);
    } catch (error) {
      const message = toUserMessage(error, { fallback: "Avatar color extraction failed. Try again." });
      setExtractError(message);
      toast.error(message);
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="space-y-6">
      <CharacterEditorSectionHeader
        title="Character Colors"
        subtitle="Customize how this character's name, message bubbles, tracker card, and conversation avatar appear."
      />

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void handleExtractColors()}
          disabled={!avatarUrl || extracting}
          className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {extracting ? (
            <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <Pipette size="0.875rem" aria-hidden="true" />
          )}
          <span>
            {extracting ? "Extracting..." : avatarUrl ? "Extract Colors from Avatar" : "Upload an avatar first"}
          </span>
        </button>

        {extractError && (
          <p role="alert" className="text-xs text-[var(--destructive)]">
            {extractError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
        <p className="mb-3 text-[0.6875rem] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
          Preview
        </p>
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-400 to-fuchsia-500 text-white shadow-sm">
            <User size="1rem" aria-hidden="true" />
          </div>
          <div className="flex min-w-0 max-w-[82%] flex-col items-start gap-1">
            <span className="text-xs font-semibold" style={getPreviewNameStyle(nameColor)}>
              {formData.name || "Character"}
            </span>
            <div
              className="rounded-2xl rounded-tl-sm border border-[var(--border)]/50 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--foreground)]"
              style={{ backgroundColor: boxColor || "rgba(255, 255, 255, 0.08)" }}
            >
              Hey there. Just checking how my name and message bubble look in chat.
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <ColorPicker
          label="Name Display Color"
          gradient
          value={nameColor}
          onChange={(value) => updateExtension("nameColor", value)}
          helpText="Solid color or gradient used for this character's display name."
        />

        <ColorPicker
          label="Message Box Color"
          value={boxColor}
          onChange={(value) => updateExtension("boxColor", value)}
          helpText="Background tint applied to this character's message bubbles."
        />
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-4 text-xs text-[var(--muted-foreground)]">
        <h4 className="mb-1 font-semibold text-[var(--foreground)]">How colors work</h4>
        <p className="leading-relaxed">
          Colors are saved on this character card and applied in conversation and roleplay views. Leave a color blank to
          inherit the active theme&apos;s defaults.
        </p>
      </div>

      <TrackerCardColorControls
        value={trackerCardColors}
        onChange={(next) => updateExtension("trackerCardColors", serializeTrackerCardColorConfig(next))}
        chatColors={{ nameColor, dialogueColor, boxColor }}
        entityLabel="Character"
      />

      <ConversationAvatarControl
        characterId={characterId}
        value={conversationAvatar ?? null}
        onChange={(next) => updateExtension("conversationAvatar", next)}
      />
    </div>
  );
}
