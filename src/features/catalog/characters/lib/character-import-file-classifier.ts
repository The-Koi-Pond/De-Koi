import { isRecord } from "../../../../engine/shared/value-readers";
import { CHARACTER_IMPORT_SIZE_ERROR, MAX_CHARACTER_IMPORT_UPLOAD_BYTES } from "../../../../shared/api/file-payload";
import type { ImportResultRow } from "./character-import-model";
import { CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE, isSupportedCharacterImportFilename } from "./import-drop";

export interface ClassifiedCharacterImportFiles {
  stCharacterFiles: File[];
  marinaraPayloads: Array<{ file: File; payload: Record<string, unknown> }>;
  marinaraPackages: File[];
  invalidResults: ImportResultRow[];
}

async function hasZipMagicBytes(file: File): Promise<boolean> {
  if (file.size < 2) return false;
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return header.length >= 2 && header[0] === 0x50 && header[1] === 0x4b;
}

export async function classifyCharacterImportFiles(files: readonly File[]): Promise<ClassifiedCharacterImportFiles> {
  const stCharacterFiles: File[] = [];
  const marinaraPayloads: Array<{ file: File; payload: Record<string, unknown> }> = [];
  const marinaraPackages: File[] = [];
  const invalidResults: ImportResultRow[] = [];

  for (const file of files) {
    if (file.size > MAX_CHARACTER_IMPORT_UPLOAD_BYTES) {
      invalidResults.push({
        filename: file.name,
        success: false,
        message: CHARACTER_IMPORT_SIZE_ERROR,
      });
      continue;
    }

    const lowerName = file.name.trim().toLowerCase();
    if (lowerName.endsWith(".png") || lowerName.endsWith(".charx")) {
      stCharacterFiles.push(file);
      continue;
    }

    if (!isSupportedCharacterImportFilename(file.name)) {
      invalidResults.push({
        filename: file.name,
        success: false,
        message: CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE,
      });
      continue;
    }

    if (await hasZipMagicBytes(file)) {
      marinaraPackages.push(file);
      continue;
    }

    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (
        isRecord(parsed) &&
        parsed.version === 1 &&
        typeof parsed.type === "string" &&
        parsed.type.startsWith("marinara_")
      ) {
        marinaraPayloads.push({ file, payload: parsed });
      } else {
        stCharacterFiles.push(file);
      }
    } catch {
      stCharacterFiles.push(file);
    }
  }

  return {
    stCharacterFiles,
    marinaraPayloads,
    marinaraPackages,
    invalidResults,
  };
}
