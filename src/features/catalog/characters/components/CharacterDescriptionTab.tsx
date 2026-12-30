import { useState } from "react";
import { Maximize2 } from "lucide-react";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import { ExpandedTextarea } from "../../../../shared/components/ui/ExpandedTextarea";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterFieldGenerationButton } from "./CharacterFieldGenerationButton";

interface CharacterDescriptionTabProps {
  formData: CharacterData;
  characterComment: string;
  updateField: <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => void;
}

export function CharacterDescriptionTab({ formData, characterComment, updateField }: CharacterDescriptionTabProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <CharacterEditorSectionHeader
          title="Description"
          subtitle="Main character description sent in prompts. Include identity, habits, background, and defining details."
        />
        <div className="flex shrink-0 items-center gap-1">
          <CharacterFieldGenerationButton
            field="description"
            data={formData}
            comment={characterComment}
            onApply={(value) => {
              if (typeof value === "string") updateField("description", value);
            }}
          />
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title="Expand editor"
            aria-label="Expand description editor"
          >
            <Maximize2 size="0.875rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <textarea
        value={formData.description}
        onChange={(event) => updateField("description", event.target.value)}
        placeholder="Describe who this character is, how they act, and what shapes their choices…"
        rows={12}
        className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
      />
      <p className="mt-1.5 text-right text-[0.625rem] text-[var(--muted-foreground)]">
        {formData.description.length} characters
      </p>

      <ExpandedTextarea
        open={expanded}
        onClose={() => setExpanded(false)}
        title="Description"
        value={formData.description}
        onChange={(value) => updateField("description", value)}
        placeholder="Describe who this character is, how they act, and what shapes their choices…"
      />
    </div>
  );
}
