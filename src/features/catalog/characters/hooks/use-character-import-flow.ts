import { useCallback, useMemo, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { isRecord } from "../../../../engine/shared/value-readers";
import { importApi } from "../../../../shared/api/import-api";
import { storageApi } from "../../../../shared/api/storage-api";
import {
  inspectCharacterFilesForEmbeddedLorebooks,
  type EmbeddedLorebookImportPreview,
} from "../../../../shared/lib/character-import";
import { getErrorMessage } from "../../../../shared/lib/error-message";
import { importRegexScriptsForCharacter } from "../../../../shared/lib/regex-script-import";
import { generateClientId } from "../../../../shared/lib/utils";
import { lorebookKeys } from "../../lorebooks/query-keys";
import { cardLintTarget } from "../lib/card-lint-target";
import { classifyCharacterImportFiles } from "../lib/character-import-file-classifier";
import {
  buildCharacterImportUpdatePlan,
  CharacterImportPartialSuccessError,
  type CharacterImportMode,
  type CharacterImportRow,
  type ImportResultRow,
  type TagImportMode,
} from "../lib/character-import-model";
import { cacheCharacterListRecordFromResult, invalidateCharacterCollectionQueries } from "../lib/character-query-cache";
import { extractDroppedCharacterImportFiles } from "../lib/import-drop";
import { useCharacterSummaries, useUpdateCharacter } from "./use-characters";

type PendingLorebookChoice = {
  files: File[];
  previews: EmbeddedLorebookImportPreview[];
};

type SingleImportApiResult = {
  filename?: string;
  success?: boolean;
  name?: string;
  characterId?: string;
  character?: CharacterImportRow;
  lorebook?: unknown;
  lorebookId?: string;
  error?: string;
};

type BatchImportApiResult = {
  success?: boolean;
  error?: string;
  results?: SingleImportApiResult[];
};

function readImportedCharacterId(result: SingleImportApiResult | undefined): string | null {
  if (!result) return null;
  if (typeof result.characterId === "string" && result.characterId.trim()) return result.characterId.trim();
  if (isRecord(result.character) && typeof result.character.id === "string" && result.character.id.trim()) {
    return result.character.id.trim();
  }
  return null;
}

function hasImportedLorebook(result: SingleImportApiResult | undefined): boolean {
  if (!result) return false;
  return Boolean(result.lorebook || (typeof result.lorebookId === "string" && result.lorebookId.trim()));
}

function importedDisplayName(result: SingleImportApiResult, fallbackFilename: string): string {
  if (typeof result.name === "string" && result.name.trim()) return result.name.trim();
  if (isRecord(result.character) && isRecord(result.character.data)) {
    const name = result.character.data.name;
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return fallbackFilename;
}

export function useCharacterImportFlow(open: boolean) {
  const qc = useQueryClient();
  const { data: characterSummaries } = useCharacterSummaries(open);
  const updateCharacter = useUpdateCharacter();

  const characters = useMemo<CharacterImportRow[]>(() => characterSummaries ?? [], [characterSummaries]);

  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [results, setResults] = useState<ImportResultRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [pendingLorebookChoice, setPendingLorebookChoice] = useState<PendingLorebookChoice | null>(null);
  const [tagImportMode, setTagImportMode] = useState<TagImportMode>("all");
  const [importMode, setImportMode] = useState<CharacterImportMode>("new");
  const [targetCharacterId, setTargetCharacterId] = useState("");

  const reset = useCallback(() => {
    setStatus("idle");
    setResults([]);
    setDragOver(false);
    setDropError(null);
    setPendingLorebookChoice(null);
    setImportMode("new");
    setTargetCharacterId("");
  }, []);

  const applyImportedCharacterUpdate = useCallback(
    async (
      importedResult: SingleImportApiResult,
      sourceFilename: string,
    ): Promise<{ updatedCharacter: unknown; name: string }> => {
      const importedId = readImportedCharacterId(importedResult);
      if (!importedId) {
        throw new Error(importedResult.error || "Imported file did not produce a character.");
      }

      const [targetRecord, importedRecord] = await Promise.all([
        storageApi.get<CharacterImportRow>("characters", targetCharacterId),
        importedResult.character && isRecord(importedResult.character.data)
          ? Promise.resolve(importedResult.character)
          : storageApi.get<CharacterImportRow>("characters", importedId),
      ]);

      if (!targetRecord) {
        throw new Error("Selected target character could not be found.");
      }
      if (!importedRecord) {
        throw new Error("Temporary imported character could not be loaded.");
      }

      const plan = buildCharacterImportUpdatePlan(targetRecord, importedRecord, sourceFilename);
      const snapshotId = generateClientId();
      await storageApi.create("character-versions", { id: snapshotId, ...plan.snapshot });

      let updatedCharacter: unknown;
      try {
        updatedCharacter = await updateCharacter.mutateAsync(plan.patch);
      } catch (updateError) {
        await storageApi.delete("character-versions", snapshotId).catch(() => undefined);
        throw updateError;
      }

      try {
        await storageApi.delete("characters", plan.importedId);
      } catch (cleanupError) {
        throw new CharacterImportPartialSuccessError(
          `Updated character, but couldn't remove the temporary imported copy (${getErrorMessage(cleanupError, "cleanup failed")}).`,
          cleanupError,
        );
      }

      const name =
        typeof plan.patch.data.name === "string" && plan.patch.data.name.trim()
          ? plan.patch.data.name.trim()
          : sourceFilename;

      return { updatedCharacter, name };
    },
    [targetCharacterId, updateCharacter],
  );

  const importStBatch = useCallback(
    async (stCharacterFiles: File[], importEmbeddedLorebook?: boolean): Promise<SingleImportApiResult[]> => {
      const form = new FormData();
      for (const file of stCharacterFiles) {
        form.append("files", file, file.name);
      }
      form.append(
        "fileTimestamps",
        JSON.stringify(stCharacterFiles.map((file) => ({ name: file.name, lastModified: file.lastModified }))),
      );
      if (importEmbeddedLorebook !== undefined) {
        form.append("importEmbeddedLorebook", String(importEmbeddedLorebook));
      }
      form.append("tagImportMode", tagImportMode);

      const response = await importApi.stCharacterBatch<BatchImportApiResult>(form);
      if (Array.isArray(response?.results) && response.results.length > 0) {
        return response.results;
      }
      return stCharacterFiles.map((file) => ({
        filename: file.name,
        success: false,
        error: response?.error || "Import failed.",
      }));
    },
    [tagImportMode],
  );

  const handleFiles = useCallback(
    async (files: File[], importEmbeddedLorebook?: boolean) => {
      if (files.length === 0) return;

      setDropError(null);
      setPendingLorebookChoice(null);

      if (importMode === "update") {
        if (!targetCharacterId) {
          setDropError("Choose a character to update before importing.");
          return;
        }
        if (files.length !== 1) {
          setDropError("Choose a single file when updating an existing character.");
          return;
        }
      }

      setStatus("loading");
      setResults([]);

      try {
        const classified = await classifyCharacterImportFiles(files);

        if (importMode !== "update" && classified.stCharacterFiles.length > 0 && importEmbeddedLorebook === undefined) {
          const previews = await inspectCharacterFilesForEmbeddedLorebooks(classified.stCharacterFiles);
          if (previews.length > 0) {
            setPendingLorebookChoice({ files, previews });
            setStatus("idle");
            return;
          }
        }

        const nextResults: ImportResultRow[] = [...classified.invalidResults];
        let importedAnyLorebook = false;
        let shouldInvalidateCollections = false;

        if (importMode === "update") {
          const sourceFile = files[0]!;
          if (classified.invalidResults.length === 0) {
            try {
              let rawResult: SingleImportApiResult;
              if (classified.stCharacterFiles.length > 0) {
                const batchResults = await importStBatch(classified.stCharacterFiles, false);
                rawResult = batchResults[0] ?? { filename: sourceFile.name, success: false, error: "Import failed." };
              } else if (classified.marinaraPayloads.length > 0) {
                const { file, payload } = classified.marinaraPayloads[0]!;
                rawResult = await importApi.marinara<SingleImportApiResult>({
                  ...payload,
                  timestampOverrides: { createdAt: file.lastModified, updatedAt: file.lastModified },
                });
              } else if (classified.marinaraPackages.length > 0) {
                const file = classified.marinaraPackages[0]!;
                rawResult = await importApi.marinaraFile<SingleImportApiResult>({
                  file,
                  fields: {
                    timestampOverrides: JSON.stringify({
                      createdAt: file.lastModified,
                      updatedAt: file.lastModified,
                    }),
                  },
                });
              } else {
                rawResult = { filename: sourceFile.name, success: false, error: "Unsupported file." };
              }

              if (!rawResult.success) {
                nextResults.push({
                  filename: sourceFile.name,
                  success: false,
                  message: rawResult.error || "Import failed.",
                });
              } else {
                const { updatedCharacter, name } = await applyImportedCharacterUpdate(rawResult, sourceFile.name);
                if (!cacheCharacterListRecordFromResult(qc, { character: updatedCharacter })) {
                  shouldInvalidateCollections = true;
                }
                if (hasImportedLorebook(rawResult)) importedAnyLorebook = true;
                nextResults.push({
                  filename: sourceFile.name,
                  success: true,
                  message: `Updated "${name}" (previous version saved).`,
                  lint: cardLintTarget(updatedCharacter, targetCharacterId),
                });
              }
            } catch (error) {
              const isPartial = error instanceof CharacterImportPartialSuccessError;
              shouldInvalidateCollections = true;
              nextResults.push({
                filename: sourceFile.name,
                success: isPartial,
                message: isPartial
                  ? error.message
                  : getErrorMessage(error, "Couldn't update the selected character. Try again."),
              });
            }
          }
        } else {
          if (classified.stCharacterFiles.length > 0) {
            try {
              const batchResults = await importStBatch(classified.stCharacterFiles, importEmbeddedLorebook);
              for (let index = 0; index < batchResults.length; index += 1) {
                const item = batchResults[index]!;
                const filename = item.filename || classified.stCharacterFiles[index]?.name || "character";
                if (!item.success) {
                  nextResults.push({
                    filename,
                    success: false,
                    message: item.error || "Import failed.",
                  });
                  continue;
                }

                const characterId = readImportedCharacterId(item);
                if (characterId && item.character) {
                  await importRegexScriptsForCharacter({ characterId, character: item.character }).catch(() => 0);
                }
                if (!cacheCharacterListRecordFromResult(qc, item)) {
                  shouldInvalidateCollections = true;
                }
                if (hasImportedLorebook(item)) importedAnyLorebook = true;

                nextResults.push({
                  filename,
                  success: true,
                  message: `Imported "${importedDisplayName(item, filename)}"`,
                  lint: cardLintTarget(item.character, characterId),
                });
              }
            } catch (error) {
              const message = getErrorMessage(error, "Couldn't import character files. Try again.");
              for (const file of classified.stCharacterFiles) {
                nextResults.push({ filename: file.name, success: false, message });
              }
            }
          }

          for (const { file, payload } of classified.marinaraPayloads) {
            try {
              const item = await importApi.marinara<SingleImportApiResult>({
                ...payload,
                timestampOverrides: {
                  createdAt: file.lastModified,
                  updatedAt: file.lastModified,
                },
              });
              if (!item.success) {
                nextResults.push({
                  filename: file.name,
                  success: false,
                  message: item.error || "Import failed.",
                });
                continue;
              }

              const characterId = readImportedCharacterId(item);
              if (!cacheCharacterListRecordFromResult(qc, item)) {
                shouldInvalidateCollections = true;
              }
              if (hasImportedLorebook(item)) importedAnyLorebook = true;

              nextResults.push({
                filename: file.name,
                success: true,
                message: `Imported "${importedDisplayName(item, file.name)}"`,
                lint: cardLintTarget(item.character, characterId),
              });
            } catch (error) {
              nextResults.push({
                filename: file.name,
                success: false,
                message: getErrorMessage(error, "Import failed."),
              });
            }
          }

          for (const file of classified.marinaraPackages) {
            try {
              const item = await importApi.marinaraFile<SingleImportApiResult>({
                file,
                fields: {
                  timestampOverrides: JSON.stringify({
                    createdAt: file.lastModified,
                    updatedAt: file.lastModified,
                  }),
                },
              });
              if (!item.success) {
                nextResults.push({
                  filename: file.name,
                  success: false,
                  message: item.error || "Import failed.",
                });
                continue;
              }

              const characterId = readImportedCharacterId(item);
              if (!cacheCharacterListRecordFromResult(qc, item)) {
                shouldInvalidateCollections = true;
              }
              if (hasImportedLorebook(item)) importedAnyLorebook = true;

              nextResults.push({
                filename: file.name,
                success: true,
                message: `Imported "${importedDisplayName(item, file.name)}"`,
                lint: cardLintTarget(item.character, characterId),
              });
            } catch (error) {
              nextResults.push({
                filename: file.name,
                success: false,
                message: getErrorMessage(error, "Import failed."),
              });
            }
          }
        }

        if (shouldInvalidateCollections || nextResults.some((row) => row.success)) {
          invalidateCharacterCollectionQueries(qc);
        }
        if (importedAnyLorebook) {
          void qc.invalidateQueries({ queryKey: lorebookKeys.all });
        }

        setResults(nextResults);
        setStatus("done");
      } catch (error) {
        setDropError(getErrorMessage(error, "Couldn't inspect or import those files. Try again."));
        setStatus("idle");
      }
    },
    [applyImportedCharacterUpdate, importMode, importStBatch, qc, targetCharacterId],
  );

  const handleDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragOver(false);
      const extracted = extractDroppedCharacterImportFiles(event.dataTransfer);
      if (extracted.error) {
        setDropError(extracted.error);
        return;
      }
      setDropError(null);
      void handleFiles(extracted.files);
    },
    [handleFiles],
  );

  return {
    characters,
    status,
    results,
    dragOver,
    dropError,
    pendingLorebookChoice,
    tagImportMode,
    setTagImportMode,
    importMode,
    setImportMode,
    targetCharacterId,
    setTargetCharacterId,
    handleFiles,
    handleDrop,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    reset,
  };
}
