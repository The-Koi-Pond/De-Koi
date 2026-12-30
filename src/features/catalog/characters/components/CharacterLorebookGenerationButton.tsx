import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { createLorebookEntrySchema, createLorebookSchema } from "../../../../engine/contracts/schemas/lorebook.schema";
import type { CharacterData } from "../../../../engine/contracts/types/character";
import type { Lorebook, LorebookScope } from "../../../../engine/contracts/types/lorebook";
import { generateLorebookMaker } from "../../../../engine/generation/makers";
import { isRecord } from "../../../../engine/shared/value-readers";
import { connectionCatalogApi } from "../../../../shared/api/connection-catalog-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { DekiWorkingWindow } from "../../../../shared/components/ui/DekiWorkingWindow";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { lorebookKeys } from "../../lorebooks/index";
import { buildCharacterLorebookPrompt, characterLorebookName } from "../lib/character-lorebook-generation";
import { characterKeys } from "../query-keys";

const DEFAULT_CHARACTER_LOREBOOK_SCOPE: LorebookScope = { mode: "all", chatIds: [] };

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean) : [];
}

interface CharacterLorebookGenerationButtonProps {
  characterId: string | null | undefined;
  data: CharacterData;
  className?: string;
}

export function CharacterLorebookGenerationButton({
  characterId,
  data,
  className,
}: CharacterLorebookGenerationButtonProps) {
  const qc = useQueryClient();
  const openLorebookDetail = useUIStore((state) => state.openLorebookDetail);
  const [generating, setGenerating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const normalizedCharacterId = characterId?.trim() || null;

  const handleGenerate = async () => {
    if (!normalizedCharacterId || generating) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);

    try {
      const connectionId = await connectionCatalogApi.resolveDefaultTextConnectionId();
      const prompt = buildCharacterLorebookPrompt(data);
      let donePayload = "";

      for await (const event of generateLorebookMaker(
        { llm: llmApi },
        { prompt, connectionId, streaming: true, entryCount: 10 },
        controller.signal,
      )) {
        if (controller.signal.aborted) return;
        if (event.type === "error") {
          throw new Error(event.data || "Lorebook generation failed.");
        }
        if (event.type === "done") {
          donePayload = event.data;
        }
      }

      if (controller.signal.aborted) return;

      let parsed: Record<string, unknown> = {};
      try {
        const rawParsed = JSON.parse(donePayload);
        if (isRecord(rawParsed)) parsed = rawParsed;
      } catch {
        parsed = {};
      }

      const rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
      if (rawEntries.length === 0) {
        throw new Error("No lorebook entries were generated.");
      }

      const lorebookPayload = createLorebookSchema.parse({
        name: readString(parsed.lorebook_name) || characterLorebookName(data),
        description: readString(parsed.lorebook_description),
        category: "character",
        characterId: normalizedCharacterId,
        scope: DEFAULT_CHARACTER_LOREBOOK_SCOPE,
        enabled: true,
        generatedBy: "lorebook-maker",
      });

      const createdLorebook = await storageApi.create<Lorebook>("lorebooks", lorebookPayload);
      let createdCount = 0;

      for (let index = 0; index < rawEntries.length; index += 1) {
        const entry = rawEntries[index];
        if (!isRecord(entry)) continue;
        const name = readString(entry.name) || `Entry ${index + 1}`;
        const content = readString(entry.content);
        if (!content) continue;
        const keys = readStringArray(entry.keys);
        const secondaryKeys = [...readStringArray(entry.secondaryKeys), ...readStringArray(entry.secondary_keys)];
        const parsedEntry = createLorebookEntrySchema.parse({
          lorebookId: createdLorebook.id,
          name: name.slice(0, 200),
          content,
          keys,
          secondaryKeys,
          tag: readString(entry.tag),
          constant: entry.constant === true,
          order:
            typeof entry.order === "number" && Number.isFinite(entry.order)
              ? Math.trunc(entry.order)
              : (index + 1) * 100,
          enabled: entry.enabled !== false,
        });
        await storageApi.create("lorebook-entries", parsedEntry);
        createdCount += 1;
      }

      await Promise.all([
        qc.invalidateQueries({ queryKey: lorebookKeys.all }),
        qc.invalidateQueries({ queryKey: lorebookKeys.entries(createdLorebook.id) }),
        qc.invalidateQueries({ queryKey: characterKeys.all }),
        qc.invalidateQueries({ queryKey: characterKeys.detail(normalizedCharacterId) }),
      ]);

      toast.success(`Generated lorebook with ${createdCount} entr${createdCount === 1 ? "y" : "ies"}.`);
      openLorebookDetail(createdLorebook.id);
    } catch (error) {
      if (isAbortError(error)) return;
      toast.error(
        toUserMessage(error, {
          fallback: "Couldn't generate a lorebook for this character. Check your text connection and try again.",
        }),
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setGenerating(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleGenerate()}
        disabled={!normalizedCharacterId || generating}
        title="Generate a character lorebook with AI"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-xl border border-[var(--primary)]/35 bg-[var(--primary)]/10 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/20 disabled:cursor-not-allowed disabled:opacity-45",
          className,
        )}
      >
        {generating ? (
          <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles size="0.8125rem" aria-hidden="true" />
        )}
        <span>{generating ? "Generating Lorebook…" : "Generate Lorebook"}</span>
      </button>

      <DekiWorkingWindow visible={generating} />
    </>
  );
}
