import { useState } from "react";
import { Maximize2 } from "lucide-react";

import type { CharacterData, DepthPrompt } from "../../../../engine/contracts/types/character";
import { ExpandedTextarea } from "../../../../shared/components/ui/ExpandedTextarea";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterFieldGenerationButton } from "./CharacterFieldGenerationButton";

interface CharacterAdvancedTabProps {
  formData: CharacterData;
  characterComment: string;
  updateField: <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => void;
  updateExtension: (key: string, value: unknown) => void;
}

type ExpandedAdvancedField = "system_prompt" | "post_history_instructions" | "depth_prompt" | null;

function isDepthPromptValue(value: unknown): value is DepthPrompt {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { prompt?: unknown }).prompt === "string",
  );
}

export function CharacterAdvancedTab({
  formData,
  characterComment,
  updateField,
  updateExtension,
}: CharacterAdvancedTabProps) {
  const [expanded, setExpanded] = useState<ExpandedAdvancedField>(null);

  const depthPrompt: DepthPrompt = {
    prompt: typeof formData.extensions.depth_prompt?.prompt === "string" ? formData.extensions.depth_prompt.prompt : "",
    depth:
      typeof formData.extensions.depth_prompt?.depth === "number" &&
      Number.isFinite(formData.extensions.depth_prompt.depth)
        ? Math.max(0, Math.min(100, Math.trunc(formData.extensions.depth_prompt.depth)))
        : 4,
    role:
      formData.extensions.depth_prompt?.role === "user" ||
      formData.extensions.depth_prompt?.role === "assistant" ||
      formData.extensions.depth_prompt?.role === "system"
        ? formData.extensions.depth_prompt.role
        : "system",
  };

  const updateDepthPrompt = (patch: Partial<DepthPrompt>) => {
    updateExtension("depth_prompt", {
      ...depthPrompt,
      ...patch,
    });
  };

  return (
    <div className="space-y-6">
      <CharacterEditorSectionHeader
        title="Advanced"
        subtitle="Character-specific prompt overrides and depth-injected reminders."
      />

      {/* System Prompt */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label htmlFor="character-system-prompt" className="text-sm font-semibold text-[var(--foreground)]">
              System Prompt
            </label>
            <p className="text-xs text-[var(--muted-foreground)]">
              Optional character-specific instructions added to the main system prompt.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CharacterFieldGenerationButton
              field="system_prompt"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (typeof value === "string") updateField("system_prompt", value);
              }}
            />
            <button
              type="button"
              onClick={() => setExpanded("system_prompt")}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand system prompt editor"
            >
              <Maximize2 size="0.875rem" aria-hidden="true" />
            </button>
          </div>
        </div>
        <textarea
          id="character-system-prompt"
          rows={6}
          value={formData.system_prompt}
          onChange={(event) => updateField("system_prompt", event.target.value)}
          placeholder="Optional character-specific system instructions…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />
      </section>

      {/* Post-History Instructions */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label htmlFor="character-post-history" className="text-sm font-semibold text-[var(--foreground)]">
              Post-History Instructions
            </label>
            <p className="text-xs text-[var(--muted-foreground)]">
              Inserted right after chat history and before generation.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CharacterFieldGenerationButton
              field="post_history_instructions"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (typeof value === "string") updateField("post_history_instructions", value);
              }}
            />
            <button
              type="button"
              onClick={() => setExpanded("post_history_instructions")}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand post-history instructions editor"
            >
              <Maximize2 size="0.875rem" aria-hidden="true" />
            </button>
          </div>
        </div>
        <textarea
          id="character-post-history"
          rows={5}
          value={formData.post_history_instructions}
          onChange={(event) => updateField("post_history_instructions", event.target.value)}
          placeholder="Optional reminder placed after recent messages…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-4 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />
      </section>

      {/* Depth Prompt */}
      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/55 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label htmlFor="character-depth-prompt" className="text-sm font-semibold text-[var(--foreground)]">
              Depth Prompt
            </label>
            <p className="text-xs text-[var(--muted-foreground)]">
              Injected into chat history at a specific depth from the most recent message.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <CharacterFieldGenerationButton
              field="depth_prompt"
              data={formData}
              comment={characterComment}
              onApply={(value) => {
                if (isDepthPromptValue(value)) {
                  updateDepthPrompt({
                    prompt: value.prompt,
                    depth: Math.max(0, Math.min(100, Math.trunc(value.depth))),
                    role: value.role,
                  });
                } else if (typeof value === "string") {
                  updateDepthPrompt({ prompt: value });
                }
              }}
            />
            <button
              type="button"
              onClick={() => setExpanded("depth_prompt")}
              className="rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              title="Expand editor"
              aria-label="Expand depth prompt editor"
            >
              <Maximize2 size="0.875rem" aria-hidden="true" />
            </button>
          </div>
        </div>

        <textarea
          id="character-depth-prompt"
          rows={4}
          value={depthPrompt.prompt}
          onChange={(event) => updateDepthPrompt({ prompt: event.target.value })}
          placeholder="Persistent reminder injected at depth…"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--secondary)] p-3.5 text-sm leading-relaxed outline-none transition-colors placeholder:text-[var(--muted-foreground)]/40 focus:border-[var(--primary)]/40 focus:ring-1 focus:ring-[var(--primary)]/20"
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--muted-foreground)]">Depth (0–100)</span>
            <input
              type="number"
              min={0}
              max={100}
              value={depthPrompt.depth}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10);
                const nextDepth = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
                updateDepthPrompt({ depth: nextDepth });
              }}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]/40"
            />
          </label>

          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--muted-foreground)]">Role</span>
            <select
              value={depthPrompt.role}
              onChange={(event) => {
                const role = event.target.value;
                if (role === "system" || role === "user" || role === "assistant") {
                  updateDepthPrompt({ role });
                }
              }}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs outline-none focus:border-[var(--primary)]/40"
            >
              <option value="system">System</option>
              <option value="user">User</option>
              <option value="assistant">Assistant</option>
            </select>
          </label>
        </div>
      </section>

      <ExpandedTextarea
        open={expanded === "system_prompt"}
        onClose={() => setExpanded(null)}
        title="System Prompt"
        value={formData.system_prompt}
        onChange={(value) => updateField("system_prompt", value)}
        placeholder="Optional character-specific system instructions…"
      />

      <ExpandedTextarea
        open={expanded === "post_history_instructions"}
        onClose={() => setExpanded(null)}
        title="Post-History Instructions"
        value={formData.post_history_instructions}
        onChange={(value) => updateField("post_history_instructions", value)}
        placeholder="Optional reminder placed after recent messages…"
      />

      <ExpandedTextarea
        open={expanded === "depth_prompt"}
        onClose={() => setExpanded(null)}
        title="Depth Prompt"
        value={depthPrompt.prompt}
        onChange={(value) => updateDepthPrompt({ prompt: value })}
        placeholder="Persistent reminder injected at depth…"
      />
    </div>
  );
}
