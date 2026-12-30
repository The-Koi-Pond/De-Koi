import { useState } from "react";
import { Maximize2, Plus, Trash2 } from "lucide-react";

import type { CharacterData } from "../../../../engine/contracts/types/character";
import { ExpandedTextarea } from "../../../../shared/components/ui/ExpandedTextarea";
import type { SaveEnhancedOpeningAlternateInput } from "../lib/enhanced-opening-generation";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterFieldGenerationButton } from "./CharacterFieldGenerationButton";
import { EnhancedOpeningGenerator } from "./EnhancedOpeningGenerator";

interface CharacterDialogueTabProps {
  formData: CharacterData;
  characterComment: string;
  updateField: <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => void;
  onSaveEnhancedOpeningAlternate: (input: SaveEnhancedOpeningAlternateInput) => Promise<void>;
}

type ExpandedDialogueTarget = "first_mes" | "mes_example" | { kind: "alternate"; index: number } | null;

export function CharacterDialogueTab({
  formData,
  characterComment,
  updateField,
  onSaveEnhancedOpeningAlternate,
}: CharacterDialogueTabProps) {
  const [expanded, setExpanded] = useState<ExpandedDialogueTarget>(null);

  const handleAddGreeting = () => {
    updateField("alternate_greetings", [...formData.alternate_greetings, ""]);
  };

  const handleUpdateGreeting = (index: number, value: string) => {
    updateField(
      "alternate_greetings",
      formData.alternate_greetings.map((greeting, currentIndex) => (currentIndex === index ? value : greeting)),
    );
  };

  const handleDeleteGreeting = (index: number) => {
    updateField(
      "alternate_greetings",
      formData.alternate_greetings.filter((_, currentIndex) => currentIndex !== index),
    );
    if (expanded && typeof expanded === "object" && expanded.index === index) {
      setExpanded(null);
    }
  };

  const expandedAlternateIndex = expanded && typeof expanded === "object" ? expanded.index : null;
  const expandedAlternateValue =
    expandedAlternateIndex !== null ? (formData.alternate_greetings[expandedAlternateIndex] ?? "") : "";

  return (
    <div className="space-y-6">
      <CharacterEditorSectionHeader
        title="Dialogue"
        subtitle="Opening messages and example exchanges that establish voice, pacing, and formatting."
      />

      {/* First Message */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label htmlFor="character-first-mes" className="text-sm font-semibold text-[var(--foreground)]">
              First Message
            </label>
            <p className="text-xs text-[var(--muted-foreground)]">
              Sent as the character&apos;s opening turn when starting a new roleplay chat.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CharacterFieldGenerationButton
              field="first_mes"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (typeof value === "string") updateField("first_mes", value);
              }}
            />
            <button
              type="button"
              onClick={() => setExpanded("first_mes")}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand first message editor"
            >
              <Maximize2 size="0.875rem" aria-hidden="true" />
            </button>
          </div>
        </div>

        <textarea
          id="character-first-mes"
          rows={8}
          value={formData.first_mes}
          onChange={(event) => updateField("first_mes", event.target.value)}
          placeholder="Write the character's opening message…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />
        <p className="text-right text-[0.625rem] text-[var(--muted-foreground)]">
          {formData.first_mes.length} characters
        </p>
      </section>

      <EnhancedOpeningGenerator
        data={formData}
        comment={characterComment}
        onSaveAlternate={onSaveEnhancedOpeningAlternate}
      />

      {/* Alternate Greetings */}
      <section className="space-y-3 border-t border-[var(--border)] pt-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">Alternate Greetings</h3>
            <p className="text-xs text-[var(--muted-foreground)]">
              Extra opening messages you can swipe between at the start of a chat.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddGreeting}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--primary)]/15 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25"
          >
            <Plus size="0.75rem" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>

        {formData.alternate_greetings.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-5 text-center text-xs italic text-[var(--muted-foreground)]">
            No alternate greetings yet. Click Add to write another opening scenario.
          </p>
        ) : (
          <div className="space-y-3">
            {formData.alternate_greetings.map((greeting, index) => (
              <div key={index} className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--muted-foreground)]">
                    Alternate Greeting #{index + 1}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setExpanded({ kind: "alternate", index })}
                      className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                      title="Expand editor"
                      aria-label={`Expand alternate greeting ${index + 1} editor`}
                    >
                      <Maximize2 size="0.8125rem" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteGreeting(index)}
                      className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                      title="Delete alternate greeting"
                      aria-label={`Delete alternate greeting ${index + 1}`}
                    >
                      <Trash2 size="0.8125rem" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={greeting}
                  onChange={(event) => handleUpdateGreeting(index, event.target.value)}
                  placeholder={`Write alternate greeting #${index + 1}…`}
                  aria-label={`Alternate greeting ${index + 1}`}
                  className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Example Dialogue */}
      <section className="space-y-2 border-t border-[var(--border)] pt-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label htmlFor="character-mes-example" className="text-sm font-semibold text-[var(--foreground)]">
              Example Dialogue
            </label>
            <p className="text-xs text-[var(--muted-foreground)]">
              Separate sample conversations with{" "}
              <code className="rounded bg-[var(--secondary)] px-1">&lt;START&gt;</code> using{" "}
              <code className="rounded bg-[var(--secondary)] px-1">{"{{user}}"}</code> and{" "}
              <code className="rounded bg-[var(--secondary)] px-1">{"{{char}}"}</code>.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CharacterFieldGenerationButton
              field="mes_example"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (typeof value === "string") updateField("mes_example", value);
              }}
            />
            <button
              type="button"
              onClick={() => setExpanded("mes_example")}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand example dialogue editor"
            >
              <Maximize2 size="0.875rem" aria-hidden="true" />
            </button>
          </div>
        </div>

        <textarea
          id="character-mes-example"
          rows={10}
          value={formData.mes_example}
          onChange={(event) => updateField("mes_example", event.target.value)}
          placeholder={"<START>\n{{user}}: How are you?\n{{char}}: *glances up* Still standing."}
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 font-mono text-xs leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />
        <p className="text-right text-[0.625rem] text-[var(--muted-foreground)]">
          {formData.mes_example.length} characters
        </p>
      </section>

      <ExpandedTextarea
        open={expanded === "first_mes"}
        onClose={() => setExpanded(null)}
        title="First Message"
        value={formData.first_mes}
        onChange={(value) => updateField("first_mes", value)}
        placeholder="Write the character's opening message…"
      />

      <ExpandedTextarea
        open={expanded === "mes_example"}
        onClose={() => setExpanded(null)}
        title="Example Dialogue"
        value={formData.mes_example}
        onChange={(value) => updateField("mes_example", value)}
        placeholder={"<START>\n{{user}}: How are you?\n{{char}}: *glances up* Still standing."}
      />

      {expandedAlternateIndex !== null && (
        <ExpandedTextarea
          open
          onClose={() => setExpanded(null)}
          title={`Alternate Greeting #${expandedAlternateIndex + 1}`}
          value={expandedAlternateValue}
          onChange={(value) => handleUpdateGreeting(expandedAlternateIndex, value)}
          placeholder={`Write alternate greeting #${expandedAlternateIndex + 1}…`}
        />
      )}
    </div>
  );
}
