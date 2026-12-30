import { useState } from "react";
import { Maximize2 } from "lucide-react";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import { ExpandedTextarea } from "../../../../shared/components/ui/ExpandedTextarea";
import { cn } from "../../../../shared/lib/utils";
import type { CharacterFieldGenerationField } from "../lib/character-field-generation";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterFieldGenerationButton } from "./CharacterFieldGenerationButton";

interface CharacterTextareaTabProps {
  title: string;
  subtitle?: string;
  value: string;
  placeholder?: string;
  rows?: number;
  onChange: (value: string) => void;
  generationField?: CharacterFieldGenerationField;
  formData?: CharacterData;
  characterComment?: string;
  monospace?: boolean;
}

export function CharacterTextareaTab({
  title,
  subtitle,
  value,
  placeholder,
  rows = 8,
  onChange,
  generationField,
  formData,
  characterComment,
  monospace = false,
}: CharacterTextareaTabProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <CharacterEditorSectionHeader title={title} subtitle={subtitle} />
        <div className="flex shrink-0 items-center gap-1">
          {generationField && formData && (
            <CharacterFieldGenerationButton
              field={generationField}
              data={formData}
              comment={characterComment}
              onApply={(generated) => {
                if (typeof generated === "string") onChange(generated);
              }}
            />
          )}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title="Expand editor"
            aria-label={`Expand ${title.toLowerCase()} editor`}
          >
            <Maximize2 size="0.875rem" aria-hidden="true" />
          </button>
        </div>
      </div>

      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={rows}
        className={cn(
          "w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20",
          monospace && "font-mono text-xs",
        )}
      />
      <p className="mt-1.5 text-right text-[0.625rem] text-[var(--muted-foreground)]">{value.length} characters</p>

      <ExpandedTextarea
        open={expanded}
        onClose={() => setExpanded(false)}
        title={title}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
      />
    </div>
  );
}
