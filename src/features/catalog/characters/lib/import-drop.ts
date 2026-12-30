export const CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE =
  "Unsupported file type. Use a .json, .png, .charx, or .marinara character file.";

export interface DroppedCharacterImportFiles {
  files: File[];
  error: string | null;
}

const SUPPORTED_CHARACTER_IMPORT_EXT_RE = /\.(?:json|png|charx|marinara)$/i;

type FileSystemEntryLike = {
  isDirectory?: boolean;
};

type WebkitDataTransferItem = DataTransferItem & {
  webkitGetAsEntry?: () => FileSystemEntryLike | null;
};

export function isSupportedCharacterImportFilename(filename: string): boolean {
  return SUPPORTED_CHARACTER_IMPORT_EXT_RE.test(filename.trim());
}

export function extractDroppedCharacterImportFiles(
  dataTransfer: DataTransfer | null | undefined,
): DroppedCharacterImportFiles {
  if (!dataTransfer) {
    return { files: [], error: "No files were dropped." };
  }

  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const files: File[] = [];
    let hasDirectory = false;
    let hasNonFile = false;

    for (const item of Array.from(items)) {
      if (item.kind !== "file") {
        hasNonFile = true;
        continue;
      }

      const entry = (item as WebkitDataTransferItem).webkitGetAsEntry?.();
      if (entry?.isDirectory) {
        hasDirectory = true;
        continue;
      }

      const file = item.getAsFile();
      if (file) {
        files.push(file);
      }
    }

    if (hasDirectory) {
      return {
        files: [],
        error: "Folders cannot be dropped here. Drop individual .json, .png, .charx, or .marinara files instead.",
      };
    }

    if (files.length > 0) {
      return { files, error: null };
    }

    if (hasNonFile) {
      return { files: [], error: CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE };
    }
  }

  const fallbackFiles = Array.from(dataTransfer.files ?? []);
  if (fallbackFiles.length > 0) {
    return { files: fallbackFiles, error: null };
  }

  return { files: [], error: "No files were dropped." };
}
