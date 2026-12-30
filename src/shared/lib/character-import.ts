import { importApi } from "../api/import-api";
import { showConfirmDialog } from "./app-dialogs";

export interface EmbeddedLorebookImportPreview {
  filename: string;
  name?: string | null;
  embeddedLorebookEntries: number;
}

interface CharacterInspectItem {
  filename?: string;
  success?: boolean;
  name?: string | null;
  hasEmbeddedLorebook?: boolean;
  embeddedLorebookEntries?: number;
}

interface CharacterInspectResponse {
  results?: CharacterInspectItem[];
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
  lorebook: unknown,
): Promise<boolean> {
  const entryCount = countLorebookEntries(lorebook);
  if (entryCount === 0) return false;

  const displayName = characterName?.trim() || "This character";
  return showConfirmDialog({
    title: "Import Embedded Lorebook",
    message: `${displayName} includes an embedded lorebook with ${entryCount} entr${entryCount === 1 ? "y" : "ies"}.\n\nImport it as a standalone De-Koi lorebook too?`,
    confirmLabel: "Import Lorebook",
    cancelLabel: "Skip Lorebook",
  });
}

export async function inspectCharacterFilesForEmbeddedLorebooks(
  files: File[],
): Promise<EmbeddedLorebookImportPreview[]> {
  if (files.length === 0) return [];
  const response = await importApi.stCharacterInspect<CharacterInspectResponse>(files);
  if (!Array.isArray(response?.results)) return [];

  const previews: EmbeddedLorebookImportPreview[] = [];
  for (const item of response.results) {
    const entries = typeof item.embeddedLorebookEntries === "number" ? item.embeddedLorebookEntries : 0;
    if (item.success === false || entries <= 0) continue;
    previews.push({
      filename: typeof item.filename === "string" ? item.filename : "",
      name: typeof item.name === "string" ? item.name : null,
      embeddedLorebookEntries: entries,
    });
  }
  return previews;
}
