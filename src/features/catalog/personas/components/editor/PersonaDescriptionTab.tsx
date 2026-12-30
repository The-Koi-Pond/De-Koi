import { useState } from "react";
import { Maximize2, Plus, Trash2 } from "lucide-react";

import { AvatarCropWidget } from "../../../../../shared/components/ui/avatar-crop";
import { ExpandedTextarea } from "../../../../../shared/components/ui/ExpandedTextarea";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { TagInput } from "../../../../../shared/components/ui/TagInput";
import { cn, generateClientId } from "../../../../../shared/lib/utils";
import type { AltDescriptionEntry, PersonaFormData } from "../../lib/persona-editor-model";

interface PersonaDescriptionTabProps {
  formData: PersonaFormData;
  updateField: <K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => void;
  avatarPreview: string | null;
}

export function PersonaDescriptionTab({ formData, updateField, avatarPreview }: PersonaDescriptionTabProps) {
  const [newTag, setNewTag] = useState("");
  const [expandedField, setExpandedField] = useState<"description" | string | null>(null);

  const handleAddExtension = () => {
    const next: AltDescriptionEntry = {
      id: generateClientId(),
      label: "Extension",
      content: "",
      active: true,
    };
    updateField("altDescriptions", [...formData.altDescriptions, next]);
  };

  const handleUpdateExtension = (id: string, patch: Partial<AltDescriptionEntry>) => {
    updateField(
      "altDescriptions",
      formData.altDescriptions.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  };

  const handleRemoveExtension = (id: string) => {
    updateField(
      "altDescriptions",
      formData.altDescriptions.filter((entry) => entry.id !== id),
    );
    if (expandedField === id) {
      setExpandedField(null);
    }
  };

  return (
    <div className="space-y-6">
      {avatarPreview && (
        <AvatarCropWidget
          src={avatarPreview}
          alt={formData.name}
          crop={formData.avatarCrop}
          onChange={(next) => updateField("avatarCrop", next)}
        />
      )}

      <div>
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Description</h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              Sent in every prompt so characters know who you are.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExpandedField("description")}
            className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            title="Expand editor"
            aria-label="Expand description editor"
          >
            <Maximize2 size="0.875rem" aria-hidden="true" />
          </button>
        </div>
        <textarea
          value={formData.description}
          onChange={(event) => updateField("description", event.target.value)}
          placeholder="Describe your persona's identity, role, and key details…"
          rows={12}
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-emerald-400/40 focus:ring-1 focus:ring-emerald-400/20"
        />
        <p className="mt-1.5 text-right text-[0.625rem] text-[var(--muted-foreground)]">
          {formData.description.length} characters
        </p>
      </div>

      <TagInput
        label="Tags"
        tone="emerald"
        help={<HelpTooltip text="Tags help you organize and filter personas in the sidebar." />}
        tags={formData.tags}
        inputValue={newTag}
        onInputChange={setNewTag}
        onTagsChange={(tags) => updateField("tags", tags)}
        inputAriaLabel="Add persona tag"
      />

      <div className="space-y-3 border-t border-[var(--border)] pt-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Description Extensions</h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              Optional extra notes you can toggle on or off without rewriting your main description.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddExtension}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-400 transition-colors hover:bg-emerald-500/25"
          >
            <Plus size="0.75rem" aria-hidden="true" />
            Add
          </button>
        </div>

        {formData.altDescriptions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-5 text-center text-xs italic text-[var(--muted-foreground)]">
            No description extensions yet. Add one for alternate outfits, AUs, or situational notes.
          </p>
        ) : (
          <div className="space-y-3">
            {formData.altDescriptions.map((description) => {
              const displayLabel = description.label || "description extension";
              return (
                <div
                  key={description.id}
                  className={cn(
                    "rounded-xl border bg-[var(--card)]/70 p-3.5 transition-all",
                    description.active
                      ? "border-emerald-400/30 ring-1 ring-emerald-400/10"
                      : "border-[var(--border)] opacity-60",
                  )}
                >
                  <div className="mb-2.5 flex items-center gap-2">
                    <label className="inline-flex shrink-0 cursor-pointer items-center">
                      <input
                        type="checkbox"
                        checked={description.active}
                        onChange={(event) => handleUpdateExtension(description.id, { active: event.target.checked })}
                        aria-label={`${description.active ? "Disable" : "Enable"} ${displayLabel}`}
                        className="h-4 w-4 accent-emerald-500"
                      />
                    </label>
                    <input
                      type="text"
                      value={description.label}
                      onChange={(event) => handleUpdateExtension(description.id, { label: event.target.value })}
                      placeholder="Extension label"
                      aria-label="Extension label"
                      className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs font-medium outline-none transition-colors hover:border-[var(--border)] focus:border-emerald-400/40 focus:bg-[var(--secondary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setExpandedField(description.id)}
                      className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                      title="Expand editor"
                      aria-label={`Expand ${displayLabel} editor`}
                    >
                      <Maximize2 size="0.8125rem" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveExtension(description.id)}
                      className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                      title="Remove extension"
                      aria-label={`Remove ${displayLabel}`}
                    >
                      <Trash2 size="0.8125rem" aria-hidden="true" />
                    </button>
                  </div>

                  <textarea
                    value={description.content}
                    onChange={(event) => handleUpdateExtension(description.id, { content: event.target.value })}
                    placeholder="Write extra details included when this extension is enabled…"
                    rows={4}
                    className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3 text-xs leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-emerald-400/40 focus:ring-1 focus:ring-emerald-400/20"
                  />
                  <p className="mt-1 text-right text-[0.625rem] text-[var(--muted-foreground)]">
                    {description.content.length} characters
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ExpandedTextarea
        open={expandedField === "description"}
        onClose={() => setExpandedField(null)}
        title="Description"
        value={formData.description}
        onChange={(value) => updateField("description", value)}
        placeholder="Describe your persona's identity, role, and key details…"
      />

      {formData.altDescriptions.map((description) => (
        <ExpandedTextarea
          key={description.id}
          open={expandedField === description.id}
          onClose={() => setExpandedField(null)}
          title={description.label || "Description Extension"}
          value={description.content}
          onChange={(value) => handleUpdateExtension(description.id, { content: value })}
          placeholder="Write extra details included when this extension is enabled…"
        />
      ))}
    </div>
  );
}
