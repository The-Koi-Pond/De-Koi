import { importApi } from "../api/import-api";
import { confirmAction } from "./action-contracts";

export interface EmbeddedLorebookImportPreview {
  filename: string;
  success: boolean;
  name?: string;
  hasEmbeddedLorebook: boolean;
  embeddedLorebookEntries: number;
  error?: string;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countLorebookEntries(lorebook: unknown): number {
  if (!isObjectRecord(lorebook)) return 0;
  const { entries } = lorebook;
  if (Array.isArray(entries)) return entries.length;
  if (isObjectRecord(entries)) return Object.keys(entries).length;
  return 0;
}

export function hasLorebookEntries(lorebook: unknown): boolean {
  return countLorebookEntries(lorebook) > 0;
}

export function readEmbeddedLorebookFromCharacterPayload(payload: unknown): unknown {
  if (!isObjectRecord(payload)) return undefined;
  if ((payload.spec === "chara_card_v2" || payload.spec === "chara_card_v3") && isObjectRecord(payload.data)) {
    return payload.data.character_book;
  }
  return payload.character_book;
}

export async function confirmEmbeddedLorebookImport(
  characterName: string | null | undefined,
  embeddedLorebook: unknown,
): Promise<boolean> {
  const entryCount = countLorebookEntries(embeddedLorebook);
  if (entryCount === 0) return true;

  const trimmedName = characterName?.trim() || "";
  const displayName = trimmedName || "This character";
  return confirmAction({
    action: "import",
    resource: "embedded lorebook",
    name: trimmedName || undefined,
    message: `${displayName} includes an embedded lorebook with ${entryCount} entr${entryCount === 1 ? "y" : "ies"}.\n\nImport it as a standalone De-Koi lorebook too?`,
  });
}

export async function inspectCharacterFilesForEmbeddedLorebooks(
  files: File[],
): Promise<EmbeddedLorebookImportPreview[]> {
  if (files.length === 0) return [];
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  const result = await importApi.stCharacterInspect<{
    success: boolean;
    results: EmbeddedLorebookImportPreview[];
  }>(form);
  return Array.isArray(result?.results)
    ? result.results.filter((item) => item.success && item.hasEmbeddedLorebook)
    : [];
}
