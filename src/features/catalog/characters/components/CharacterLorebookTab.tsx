import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import type { CharacterBookEntry, CharacterData } from "../../../../engine/contracts/types/character";
import { isRecord } from "../../../../engine/shared/value-readers";
import { characterApi } from "../../../../shared/api/character-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { LorebookAssignmentSection } from "../../lorebooks/assignment";
import { lorebookKeys, useLorebook } from "../../lorebooks/index";
import { characterKeys } from "../query-keys";
import { CharacterEditorSectionHeader } from "./CharacterEditorSectionHeader";
import { CharacterLorebookGenerationButton } from "./CharacterLorebookGenerationButton";

interface CharacterLorebookTabProps {
  characterId: string | null;
  formData: CharacterData;
}

function readStoredLinkedLorebookId(data: CharacterData): string | null {
  const extensions = isRecord(data.extensions) ? data.extensions : null;
  const importMetadata = extensions && isRecord(extensions.importMetadata) ? extensions.importMetadata : null;
  const embedded = importMetadata && isRecord(importMetadata.embeddedLorebook) ? importMetadata.embeddedLorebook : null;
  const lorebookId = typeof embedded?.lorebookId === "string" ? embedded.lorebookId.trim() : "";
  return lorebookId || null;
}

function normalizeBookEntries(raw: unknown): CharacterBookEntry[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is CharacterBookEntry => isRecord(item)) as CharacterBookEntry[];
  }
  if (isRecord(raw)) {
    return Object.values(raw).filter((item): item is CharacterBookEntry => isRecord(item)) as CharacterBookEntry[];
  }
  return [];
}

export function CharacterLorebookTab({ characterId, formData }: CharacterLorebookTabProps) {
  const qc = useQueryClient();
  const openLorebookDetail = useUIStore((state) => state.openLorebookDetail);

  const [importing, setImporting] = useState(false);
  const [recentLinkedLorebookId, setRecentLinkedLorebookId] = useState<string | null>(null);

  useEffect(() => {
    setRecentLinkedLorebookId(null);
  }, [characterId]);

  const storedLinkedLorebookId = readStoredLinkedLorebookId(formData);
  const candidateLinkedLorebookId = recentLinkedLorebookId ?? storedLinkedLorebookId;
  const linkedLorebookQuery = useLorebook(candidateLinkedLorebookId);
  const verifiedLinkedLorebookId = linkedLorebookQuery.data?.id ?? null;

  const embeddedBook = formData.character_book;
  const embeddedEntries = embeddedBook ? normalizeBookEntries(embeddedBook.entries) : [];

  const handleImportEmbeddedLorebook = async () => {
    if (!characterId || importing) return;
    setImporting(true);
    try {
      const result = await characterApi.importEmbeddedLorebook(characterId);
      if (result.lorebookId) {
        setRecentLinkedLorebookId(result.lorebookId);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: lorebookKeys.all }),
        qc.invalidateQueries({ queryKey: characterKeys.detail(characterId) }),
      ]);
      toast.success(
        result.reimported
          ? `Reimported embedded lorebook (${result.entriesImported} ${result.entriesImported === 1 ? "entry" : "entries"}).`
          : `Imported embedded lorebook (${result.entriesImported} ${result.entriesImported === 1 ? "entry" : "entries"}).`,
      );
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import embedded lorebook. Try again." }));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CharacterEditorSectionHeader
          title="Lorebook"
          subtitle="Assign standalone lorebooks, generate a new lorebook with AI, or import an embedded card book."
        />
        <CharacterLorebookGenerationButton characterId={characterId} data={formData} />
      </div>

      <LorebookAssignmentSection
        ownerType="character"
        ownerId={characterId}
        ownerName={formData.name || "this character"}
      />

      {embeddedBook && (
        <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <BookOpen size="0.9375rem" className="shrink-0 text-amber-400" aria-hidden="true" />
                <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">
                  {embeddedBook.name?.trim() || "Embedded Lorebook"}
                </h3>
                <span className="shrink-0 rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                  {embeddedEntries.length} {embeddedEntries.length === 1 ? "entry" : "entries"}
                </span>
              </div>
              {embeddedBook.description?.trim() && (
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">
                  {embeddedBook.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {verifiedLinkedLorebookId && (
                <button
                  type="button"
                  onClick={() => openLorebookDetail(verifiedLinkedLorebookId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                >
                  <ExternalLink size="0.75rem" aria-hidden="true" />
                  <span>Edit Linked Lorebook</span>
                </button>
              )}
              <button
                type="button"
                disabled={!characterId || importing}
                onClick={() => void handleImportEmbeddedLorebook()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)]/15 px-3 py-1.5 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : verifiedLinkedLorebookId ? (
                  <RefreshCw size="0.75rem" aria-hidden="true" />
                ) : (
                  <Download size="0.75rem" aria-hidden="true" />
                )}
                <span>{verifiedLinkedLorebookId ? "Reimport Embedded Lorebook" : "Import Embedded Lorebook"}</span>
              </button>
            </div>
          </div>

          {embeddedEntries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--border)] px-4 py-5 text-center text-xs italic text-[var(--muted-foreground)]">
              This embedded lorebook has no entries.
            </p>
          ) : (
            <div className="space-y-2">
              {embeddedEntries.map((entry, index) => {
                const title = entry.name?.trim() || entry.comment?.trim() || `Entry #${index + 1}`;
                const keys = Array.isArray(entry.keys)
                  ? entry.keys.filter((key): key is string => typeof key === "string" && key.trim().length > 0)
                  : [];

                return (
                  <article
                    key={`${entry.id ?? index}-${index}`}
                    className="rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/45 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--foreground)]">{title}</span>
                      <div className="flex items-center gap-1.5">
                        {entry.constant && (
                          <span className="rounded-full bg-purple-500/15 px-2 py-0.5 text-[0.625rem] font-medium text-purple-300">
                            Constant
                          </span>
                        )}
                        <span className="rounded-full bg-[var(--card)] px-2 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
                          {entry.enabled === false ? "Disabled" : "Enabled"}
                        </span>
                      </div>
                    </div>

                    {keys.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {keys.map((key) => (
                          <span
                            key={key}
                            className="rounded bg-[var(--card)] px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]/60"
                          >
                            {key}
                          </span>
                        ))}
                      </div>
                    )}

                    {entry.content && (
                      <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted-foreground)]">
                        {entry.content}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
