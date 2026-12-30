import { isRecord } from "../../../../engine/shared/value-readers";
import type { CardLintTarget } from "./card-lint-target";

export type TagImportMode = "all" | "existing" | "none";

export type CharacterImportMode = "new" | "update";

export interface ImportResultRow {
  filename: string;
  success: boolean;
  message: string;
  lint?: CardLintTarget | null;
}

export interface CharacterImportRow {
  id: string;
  data?: unknown;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
}

interface CharacterImportUpdatePatch {
  id: string;
  data: Record<string, unknown>;
  comment: string;
  avatarPath: string | null;
  avatarFilePath: string | null;
  avatarFilename: string | null;
  skipVersionSnapshot: true;
}

interface CharacterImportVersionSnapshot {
  characterId: string;
  data: Record<string, unknown>;
  comment: string;
  avatarPath: string | null;
  avatarFilePath: string | null;
  avatarFilename: string | null;
  version: string;
  source: "import";
  reason: string;
}

export interface CharacterImportUpdatePlan {
  importedId: string;
  patch: CharacterImportUpdatePatch;
  snapshot: CharacterImportVersionSnapshot;
}

export class CharacterImportPartialSuccessError extends Error {
  readonly causeError?: unknown;

  constructor(message: string, causeError?: unknown) {
    super(message);
    this.name = "CharacterImportPartialSuccessError";
    this.causeError = causeError;
  }
}

export const TAG_IMPORT_OPTIONS: ReadonlyArray<{
  value: TagImportMode;
  label: string;
  description: string;
}> = [
  {
    value: "all",
    label: "All tags",
    description: "Keep every tag from the imported card.",
  },
  {
    value: "existing",
    label: "Existing only",
    description: "Only keep tags already used in your library.",
  },
  {
    value: "none",
    label: "No tags",
    description: "Import the character without any source tags.",
  },
];

function parseCardDataObject(raw: unknown): Record<string, unknown> | null {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return isRecord(candidate) ? candidate : null;
}

export function characterImportDisplayName(character: CharacterImportRow): string {
  const data = parseCardDataObject(character.data);
  const name = typeof data?.name === "string" && data.name.trim() ? data.name.trim() : "Unnamed";
  const comment = typeof character.comment === "string" ? character.comment.trim() : "";
  return comment ? `${name} (${comment})` : name;
}

export function buildCharacterImportUpdatePlan(
  target: CharacterImportRow,
  imported: CharacterImportRow,
  sourceFilename: string,
): CharacterImportUpdatePlan {
  const targetId = typeof target.id === "string" ? target.id.trim() : "";
  if (!targetId) {
    throw new Error("Target character id is required to update an existing character.");
  }

  const importedId = typeof imported.id === "string" ? imported.id.trim() : "";
  if (!importedId) {
    throw new Error("Imported character id is missing.");
  }

  const importedData = parseCardDataObject(imported.data);
  if (!importedData) {
    throw new Error("Imported character card data is missing or invalid.");
  }

  if (typeof importedData.name !== "string" || importedData.name.trim().length === 0) {
    throw new Error("Imported character card is missing a valid name.");
  }

  if (typeof importedData.description !== "string") {
    throw new Error("Imported character card is missing a valid description.");
  }

  const targetData = parseCardDataObject(target.data) ?? {};
  const targetVersion =
    typeof targetData.character_version === "string" && targetData.character_version.trim()
      ? targetData.character_version.trim()
      : "1.0";

  const hasImportedAvatar = Boolean(imported.avatarPath || imported.avatarFilePath || imported.avatarFilename);
  const avatarPath = hasImportedAvatar ? (imported.avatarPath ?? null) : (target.avatarPath ?? null);
  const avatarFilePath = hasImportedAvatar ? (imported.avatarFilePath ?? null) : (target.avatarFilePath ?? null);
  const avatarFilename = hasImportedAvatar ? (imported.avatarFilename ?? null) : (target.avatarFilename ?? null);

  const normalizedFilename = sourceFilename.trim() || "imported file";

  return {
    importedId,
    patch: {
      id: targetId,
      data: importedData,
      comment: typeof imported.comment === "string" ? imported.comment : (target.comment ?? ""),
      avatarPath,
      avatarFilePath,
      avatarFilename,
      skipVersionSnapshot: true,
    },
    snapshot: {
      characterId: targetId,
      data: targetData,
      comment: typeof target.comment === "string" ? target.comment : "",
      avatarPath: target.avatarPath ?? null,
      avatarFilePath: target.avatarFilePath ?? null,
      avatarFilename: target.avatarFilename ?? null,
      version: targetVersion,
      source: "import",
      reason: `Before import update from ${normalizedFilename}`,
    },
  };
}
