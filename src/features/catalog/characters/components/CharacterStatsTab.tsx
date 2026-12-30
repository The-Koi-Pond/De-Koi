import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Plus, Wand2, X } from "lucide-react";

import type { CharacterData, RPGStatsConfig } from "../../../../engine/contracts/types/character";
import { connectionCatalogApi } from "../../../../shared/api/connection-catalog-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { generateClientId } from "../../../../shared/lib/utils";
import { DEFAULT_RPG_STATS } from "../lib/character-editor-model";
import { generateCharacterRpgStatsConfig } from "../lib/character-rpg-stats-generation";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";

interface CharacterStatsTabProps {
  formData: CharacterData;
  characterComment: string;
  updateExtension: (key: string, value: unknown) => void;
}

function normalizeRpgStats(raw: unknown): RPGStatsConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      enabled: DEFAULT_RPG_STATS.enabled,
      attributes: DEFAULT_RPG_STATS.attributes.map((attribute) => ({ ...attribute })),
      hp: { ...DEFAULT_RPG_STATS.hp },
    };
  }
  const record = raw as Record<string, unknown>;
  const rawHp =
    record.hp && typeof record.hp === "object" && !Array.isArray(record.hp)
      ? (record.hp as Record<string, unknown>)
      : null;
  const maxHp =
    typeof rawHp?.max === "number" && Number.isFinite(rawHp.max) && rawHp.max >= 1
      ? Math.trunc(rawHp.max)
      : DEFAULT_RPG_STATS.hp.max;
  const hpValue = typeof rawHp?.value === "number" && Number.isFinite(rawHp.value) ? Math.trunc(rawHp.value) : maxHp;
  const attributes = Array.isArray(record.attributes)
    ? record.attributes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          name: typeof item.name === "string" ? item.name : "",
          value: typeof item.value === "number" && Number.isFinite(item.value) ? Math.trunc(item.value) : 10,
        }))
    : DEFAULT_RPG_STATS.attributes.map((attribute) => ({ ...attribute }));

  return {
    enabled: record.enabled === true,
    attributes,
    hp: { value: hpValue, max: maxHp },
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function CharacterStatsTab({ formData, characterComment, updateExtension }: CharacterStatsTabProps) {
  const rpgStats = normalizeRpgStats(formData.extensions.rpgStats);
  const [attributeIds, setAttributeIds] = useState<string[]>(() => rpgStats.attributes.map(() => generateClientId()));
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setAttributeIds((current) => {
      if (current.length === rpgStats.attributes.length) return current;
      if (current.length < rpgStats.attributes.length) {
        return [
          ...current,
          ...Array.from({ length: rpgStats.attributes.length - current.length }, () => generateClientId()),
        ];
      }
      return current.slice(0, rpgStats.attributes.length);
    });
  }, [rpgStats.attributes.length]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const updateRpgStats = (patch: Partial<RPGStatsConfig>) => {
    updateExtension("rpgStats", {
      ...rpgStats,
      ...patch,
    });
  };

  const handleAddAttribute = () => {
    setAttributeIds((current) => [...current, generateClientId()]);
    updateRpgStats({
      attributes: [...rpgStats.attributes, { name: "NEW", value: 10 }],
    });
  };

  const handleUpdateAttribute = (index: number, patch: Partial<RPGStatsConfig["attributes"][number]>) => {
    updateRpgStats({
      attributes: rpgStats.attributes.map((attribute, currentIndex) =>
        currentIndex === index ? { ...attribute, ...patch } : attribute,
      ),
    });
  };

  const handleRemoveAttribute = (index: number) => {
    setAttributeIds((current) => current.filter((_, currentIndex) => currentIndex !== index));
    updateRpgStats({
      attributes: rpgStats.attributes.filter((_, currentIndex) => currentIndex !== index),
    });
  };

  const handleGenerateStats = async () => {
    if (generating) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setGenerating(true);
    setGenerateError(null);

    try {
      const connectionId = await connectionCatalogApi.resolveDefaultTextConnectionId();
      if (controller.signal.aborted) return;

      const generated = await generateCharacterRpgStatsConfig({
        data: formData,
        comment: characterComment,
        connectionId,
        llm: llmApi,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setAttributeIds(generated.attributes.map(() => generateClientId()));
      updateExtension("rpgStats", generated);
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      setGenerateError(toUserMessage(error, { fallback: "Couldn't generate RPG stats. Try again." }));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setGenerating(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      <CharacterEditorSectionHeader
        title="RPG Stats"
        subtitle="Define hit points and numeric attributes for dice rolls and tabletop-style roleplay."
      />

      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3.5 transition-colors hover:bg-[var(--accent)]/40">
        <div>
          <span className="block text-xs font-semibold text-[var(--foreground)]">Enable RPG Stats</span>
          <span className="mt-0.5 block text-[0.6875rem] text-[var(--muted-foreground)]">
            Attach hit points and ability scores to this character for RPG trackers and checks.
          </span>
        </div>
        <input
          type="checkbox"
          checked={rpgStats.enabled}
          onChange={(event) => updateRpgStats({ enabled: event.target.checked })}
          className="h-4 w-4 shrink-0 accent-[var(--primary)]"
        />
      </label>

      {rpgStats.enabled && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3.5">
            <div>
              <div className="text-xs font-semibold text-[var(--foreground)]">Hit Points</div>
              <p className="text-[0.6875rem] text-[var(--muted-foreground)]">Starting maximum HP for this character.</p>
            </div>
            <label className="flex items-center gap-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
              <span>Max HP</span>
              <input
                type="number"
                min={1}
                value={rpgStats.hp.max}
                onChange={(event) => {
                  const parsed = Number.parseInt(event.target.value, 10);
                  const max = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
                  updateRpgStats({ hp: { value: max, max } });
                }}
                aria-label="Maximum hit points"
                className="w-24 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]/40"
              />
            </label>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Attributes
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleGenerateStats()}
                  disabled={generating}
                  aria-label="Generate RPG stats"
                  title="Generate RPG stats with AI"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 size="0.75rem" aria-hidden="true" />
                  )}
                  <span>{generating ? "Generating…" : "Generate"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddAttribute}
                  className="inline-flex items-center gap-1 rounded-xl bg-[var(--primary)]/15 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25"
                >
                  <Plus size="0.75rem" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            {generateError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
              >
                <AlertCircle size="0.875rem" className="shrink-0" aria-hidden="true" />
                <span>{generateError}</span>
              </div>
            )}

            <div className="space-y-2">
              {rpgStats.attributes.map((attribute, index) => (
                <div
                  key={attributeIds[index] ?? `attr-${index}`}
                  className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-2.5"
                >
                  <input
                    type="text"
                    value={attribute.name}
                    onChange={(event) => handleUpdateAttribute(index, { name: event.target.value })}
                    placeholder="Attribute"
                    aria-label="Attribute name"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium outline-none focus:border-[var(--primary)]/40"
                  />
                  <input
                    type="number"
                    value={attribute.value}
                    onChange={(event) => {
                      const parsed = Number.parseInt(event.target.value, 10);
                      handleUpdateAttribute(index, { value: Number.isFinite(parsed) ? parsed : 0 });
                    }}
                    aria-label={`${attribute.name || "Attribute"} value`}
                    className="w-20 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1.5 text-xs outline-none focus:border-[var(--primary)]/40"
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
            <h4 className="mb-1 font-semibold text-[var(--foreground)]">How stats work</h4>
            <p className="leading-relaxed">
              Attributes and HP seed this character&apos;s starting RPG values when a session begins. Trackers and dice
              systems can read and update them during play without altering the saved card.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
