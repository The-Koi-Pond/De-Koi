import { downloadPayloadFromApiValue, triggerDownload, type DownloadPayload } from "./download-payload";
import { invokeTauri } from "./tauri-client";

export interface CharacterExportOptions {
  includeMemories?: boolean;
}

function characterFallbackFilename(format: string): string {
  if (format === "charx") return "character.charx";
  if (format === "native") return "character.dekoi.json";
  return "character.json";
}

function singleEntityFallbackFilename(entity: "persona" | "lorebook", format: string): string {
  return format === "native" ? `${entity}.dekoi.json` : `${entity}.json`;
}

export const exportApi = {
  prompt: async (presetId: string): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(await invokeTauri("prompt_export", { presetId }), "preset.dekoi.json"),

  promptsBulk: async (ids: string[]): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(await invokeTauri("prompts_export_bulk", { ids }), "de-koi-presets.zip"),

  character: async (id: string, format = "native", options?: CharacterExportOptions): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(
      await invokeTauri("character_export", {
        id,
        format,
        ...(options?.includeMemories ? { includeMemories: true } : {}),
      }),
      characterFallbackFilename(format),
    ),

  characterPng: async (id: string): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(await invokeTauri("character_export_png", { id }), "character.png"),

  charactersBulk: async (
    ids: string[],
    format = "native",
    options?: CharacterExportOptions,
  ): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(
      await invokeTauri("characters_export_bulk", {
        ids,
        format,
        ...(options?.includeMemories ? { includeMemories: true } : {}),
      }),
      "de-koi-characters.zip",
    ),

  persona: async (id: string, format = "native"): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(
      await invokeTauri("persona_export", { id, format }),
      singleEntityFallbackFilename("persona", format),
    ),

  personasBulk: async (ids: string[], format = "native"): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(await invokeTauri("personas_export_bulk", { ids, format }), "de-koi-personas.zip"),

  lorebook: async (id: string, format = "native"): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(
      await invokeTauri("lorebook_export", { id, format }),
      singleEntityFallbackFilename("lorebook", format),
    ),

  lorebooksBulk: async (ids: string[], format = "native"): Promise<DownloadPayload> =>
    downloadPayloadFromApiValue(await invokeTauri("lorebooks_export_bulk", { ids, format }), "de-koi-lorebooks.zip"),

  download: (payload: DownloadPayload): void => {
    triggerDownload(payload);
  },

  triggerDownload,
};
