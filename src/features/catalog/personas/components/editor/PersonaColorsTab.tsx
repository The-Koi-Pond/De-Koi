import { useState, type CSSProperties } from "react";
import { Loader2, Pipette, User } from "lucide-react";
import { toast } from "sonner";

import { ColorPicker } from "../../../../../shared/components/ui/color-picker";
import { extractColorsFromImage } from "../../../../../shared/lib/avatar-color-extraction";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import type { PersonaFormData } from "../../lib/persona-editor-model";
import { PersonaEditorSectionHeader } from "./PersonaEditorSectionHeader";

interface PersonaColorsTabProps {
  formData: PersonaFormData;
  updateField: <K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => void;
  avatarUrl: string | null;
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
  return { color: nameColor || "rgb(212, 212, 212)" };
}

export function PersonaColorsTab({ formData, updateField, avatarUrl }: PersonaColorsTabProps) {
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const handleExtractColors = async () => {
    if (!avatarUrl || extracting) return;
    setExtracting(true);
    setExtractError(null);
    try {
      const [nameColor, , boxColor] = await extractColorsFromImage(avatarUrl);
      updateField("nameColor", nameColor);
      updateField("boxColor", boxColor);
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
      <PersonaEditorSectionHeader
        title="Persona Colors"
        subtitle="Customize how your persona's name and message bubbles look in chat."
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
          <p aria-live="polite" className="text-xs text-[var(--destructive)]">
            {extractError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
        <p className="mb-3 text-[0.6875rem] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
          Preview
        </p>
        <div className="flex flex-row-reverse items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-sm">
            <User size="1rem" aria-hidden="true" />
          </div>
          <div className="flex min-w-0 max-w-[82%] flex-col items-end gap-1">
            <span className="text-xs font-semibold" style={getPreviewNameStyle(formData.nameColor)}>
              {formData.name || "You"}
            </span>
            <div
              className="rounded-2xl rounded-tr-sm border border-[var(--border)]/50 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--foreground)]"
              style={{ backgroundColor: formData.boxColor || "rgba(255, 255, 255, 0.12)" }}
            >
              Hey! Just checking how my name and message bubble look in the conversation.
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <ColorPicker
          label="Name Display Color"
          gradient
          value={formData.nameColor}
          onChange={(value) => updateField("nameColor", value)}
          helpText="Solid color or gradient used for your persona's display name."
        />

        <ColorPicker
          label="Message Box Color"
          value={formData.boxColor}
          onChange={(value) => updateField("boxColor", value)}
          helpText="Background tint applied to your persona's message bubbles."
        />
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-4 text-xs text-[var(--muted-foreground)]">
        <h4 className="mb-1 font-semibold text-[var(--foreground)]">How colors work</h4>
        <p className="leading-relaxed">
          Colors are saved per persona and applied to your messages whenever this persona is active. Leave a color blank
          to inherit your current theme&apos;s defaults.
        </p>
      </div>
    </div>
  );
}
