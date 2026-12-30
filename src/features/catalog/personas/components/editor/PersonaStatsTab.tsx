import { Plus, X } from "lucide-react";

import {
  DEFAULT_PERSONA_STATS,
  DEFAULT_RPG_STATS,
  type PersonaFormData,
  type PersonaRPGStats,
  type PersonaStatsData,
} from "../../lib/persona-editor-model";
import { PersonaEditorSectionHeader } from "./PersonaEditorSectionHeader";

interface PersonaStatsTabProps {
  formData: PersonaFormData;
  updateField: <K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => void;
}

export function PersonaStatsTab({ formData, updateField }: PersonaStatsTabProps) {
  const parsed: PersonaStatsData = formData.personaStats ?? DEFAULT_PERSONA_STATS;
  const rpgStats: PersonaRPGStats = parsed.rpgStats ?? DEFAULT_RPG_STATS;

  const updateStats = (patch: Partial<PersonaStatsData>) => {
    updateField("personaStats", {
      ...parsed,
      ...patch,
    });
  };

  const updateRpgStats = (patch: Partial<PersonaRPGStats>) => {
    updateStats({
      rpgStats: {
        ...rpgStats,
        ...patch,
      },
    });
  };

  const handleAddBar = () => {
    updateStats({
      bars: [...parsed.bars, { name: "New Stat", value: 100, max: 100, color: "#8b5cf6" }],
    });
  };

  const handleUpdateBar = (index: number, patch: Partial<PersonaStatsData["bars"][number]>) => {
    updateStats({
      bars: parsed.bars.map((bar, currentIndex) => (currentIndex === index ? { ...bar, ...patch } : bar)),
    });
  };

  const handleRemoveBar = (index: number) => {
    updateStats({
      bars: parsed.bars.filter((_, currentIndex) => currentIndex !== index),
    });
  };

  const handleAddAttribute = () => {
    updateRpgStats({
      attributes: [...rpgStats.attributes, { name: "NEW", value: 10 }],
    });
  };

  const handleUpdateAttribute = (index: number, patch: Partial<PersonaRPGStats["attributes"][number]>) => {
    updateRpgStats({
      attributes: rpgStats.attributes.map((attribute, currentIndex) =>
        currentIndex === index ? { ...attribute, ...patch } : attribute,
      ),
    });
  };

  const handleRemoveAttribute = (index: number) => {
    updateRpgStats({
      attributes: rpgStats.attributes.filter((_, currentIndex) => currentIndex !== index),
    });
  };

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <PersonaEditorSectionHeader
          title="Persona Status Bars"
          subtitle="Track custom needs, resources, or meters for this persona during roleplay."
        />

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5 transition-colors hover:bg-[var(--accent)]/40">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">Enable Persona Stats</div>
            <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              Show status bars for this persona when status tracking is active in a chat.
            </p>
          </div>
          <input
            type="checkbox"
            checked={parsed.enabled}
            onChange={(event) => updateStats({ enabled: event.target.checked })}
            className="h-4 w-4 shrink-0 accent-emerald-500"
          />
        </label>

        {parsed.enabled && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Status Bars
              </h4>
              <button
                type="button"
                onClick={handleAddBar}
                className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-400 transition-colors hover:bg-emerald-500/25"
              >
                <Plus size="0.75rem" aria-hidden="true" />
                Add
              </button>
            </div>

            <div className="space-y-2">
              {parsed.bars.map((bar, index) => (
                <div
                  key={index}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-2.5 sm:flex-nowrap"
                >
                  <input
                    type="color"
                    value={bar.color}
                    onChange={(event) => handleUpdateBar(index, { color: event.target.value })}
                    aria-label={`${bar.name || "Status bar"} color`}
                    className="h-8 w-8 shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-0.5"
                  />
                  <input
                    type="text"
                    value={bar.name}
                    onChange={(event) => handleUpdateBar(index, { name: event.target.value })}
                    placeholder="Stat name"
                    aria-label="Stat name"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs outline-none focus:border-emerald-400/40"
                  />
                  <label className="flex shrink-0 items-center gap-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                    <span>Max</span>
                    <input
                      type="number"
                      min={1}
                      value={bar.max}
                      onChange={(event) =>
                        handleUpdateBar(index, { max: Math.max(1, parseInt(event.target.value, 10) || 1) })
                      }
                      aria-label={`${bar.name || "Status bar"} max value`}
                      className="w-20 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-emerald-400/40"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleRemoveBar(index)}
                    className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                    title="Remove status bar"
                    aria-label={`Remove ${bar.name || "status bar"}`}
                  >
                    <X size="0.875rem" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-4 text-xs text-[var(--muted-foreground)]">
              <h5 className="mb-1 font-semibold text-[var(--foreground)]">How persona stats work</h5>
              <p className="leading-relaxed">
                Status bars define default meters for this persona. When a chat starts with this persona active, these
                bars are seeded at their starting values and can change during play.
              </p>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4 border-t border-[var(--border)] pt-6">
        <PersonaEditorSectionHeader
          title="RPG Attributes"
          subtitle="Define hit points and ability scores for dice rolls and RPG scenarios."
        />

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5 transition-colors hover:bg-[var(--accent)]/40">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">Enable RPG Attributes</div>
            <p className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              Attach hit points and numeric attributes to this persona for tabletop-style sessions.
            </p>
          </div>
          <input
            type="checkbox"
            checked={rpgStats.enabled}
            onChange={(event) => updateRpgStats({ enabled: event.target.checked })}
            className="h-4 w-4 shrink-0 accent-emerald-500"
          />
        </label>

        {rpgStats.enabled && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3.5">
              <div>
                <div className="text-xs font-semibold text-[var(--foreground)]">Hit Points</div>
                <p className="text-[0.6875rem] text-[var(--muted-foreground)]">Maximum HP for this persona.</p>
              </div>
              <label className="flex items-center gap-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
                <span>Max HP</span>
                <input
                  type="number"
                  min={1}
                  value={rpgStats.hp.max}
                  onChange={(event) => {
                    const max = Math.max(1, parseInt(event.target.value, 10) || 1);
                    updateRpgStats({ hp: { ...rpgStats.hp, max } });
                  }}
                  aria-label="Maximum hit points"
                  className="w-24 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-emerald-400/40"
                />
              </label>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Attributes
                </h4>
                <button
                  type="button"
                  onClick={handleAddAttribute}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-400 transition-colors hover:bg-emerald-500/25"
                >
                  <Plus size="0.75rem" aria-hidden="true" />
                  Add
                </button>
              </div>

              <div className="space-y-2">
                {rpgStats.attributes.map((attribute, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-2.5"
                  >
                    <input
                      type="text"
                      value={attribute.name}
                      onChange={(event) => handleUpdateAttribute(index, { name: event.target.value })}
                      placeholder="Attribute"
                      aria-label="Attribute name"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium outline-none focus:border-emerald-400/40"
                    />
                    <input
                      type="number"
                      value={attribute.value}
                      onChange={(event) =>
                        handleUpdateAttribute(index, { value: parseInt(event.target.value, 10) || 0 })
                      }
                      aria-label={`${attribute.name || "Attribute"} value`}
                      className="w-20 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs outline-none focus:border-emerald-400/40"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveAttribute(index)}
                      className="shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                      title="Remove attribute"
                      aria-label={`Remove ${attribute.name || "attribute"}`}
                    >
                      <X size="0.875rem" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-4 text-xs text-[var(--muted-foreground)]">
              <h5 className="mb-1 font-semibold text-[var(--foreground)]">How RPG attributes work</h5>
              <p className="leading-relaxed">
                Attributes and HP provide structured numbers that RPG trackers and dice systems can read for skill
                checks and combat encounters.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
