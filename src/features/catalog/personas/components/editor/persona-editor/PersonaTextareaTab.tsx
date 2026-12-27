import { useState } from "react";
import { Maximize2 } from "lucide-react";
import { ExpandedTextarea } from "../../../../../../shared/components/ui/ExpandedTextarea";

interface PersonaTextareaTabProps {
  title: string;
  subtitle: string;
  value: string;
  placeholder: string;
  rows: number;
  onChange: (value: string) => void;
}

export function PersonaTextareaTab({ title, subtitle, value, placeholder, rows, onChange }: PersonaTextareaTabProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          title="Expand editor"
          aria-label={`Expand ${title.toLowerCase()} editor`}
        >
          <Maximize2 size="0.875rem" />
        </button>
      </div>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-emerald-400/40 focus:ring-1 focus:ring-emerald-400/20"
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
