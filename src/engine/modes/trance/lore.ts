// ──────────────────────────────────────────────
// Scripts / Trance mode: bounded linked-lorebook context for script and pitch prompts
// ──────────────────────────────────────────────
import type { StorageGateway } from "../../capabilities/storage";
import type { TranceRequest } from "../../contracts/types/trance";
import { scanActiveLorebooks, type LorebookActivationCharacterContext } from "../../generation/active-lorebook-scanner";
import type { JsonRecord } from "../../generation/runtime-records";

const TRANCE_LORE_CHAR_LIMIT = 2400;

export interface TranceLoreInput {
  storage: StorageGateway;
  chat: JsonRecord;
  character?: LorebookActivationCharacterContext;
  characters?: readonly LorebookActivationCharacterContext[];
  scanParts: ReadonlyArray<string | undefined | null>;
}

/** Builds the scan text from request fields so linked lorebook keywords can trigger without chat turns. */
export function tranceLoreScanParts(request: Pick<TranceRequest, "idea" | "basis" | "moodNote" | "pitch">): string[] {
  return [request.idea, request.basis, request.moodNote, request.pitch?.title, request.pitch?.summary]
    .map((part) => (part ?? "").trim())
    .filter(Boolean);
}

/**
 * Scans active lorebooks linked to the character(s)/chat against the request text and returns a bounded
 * markdown list. Degrades gracefully to "" if no entries match or if storage/lorebook lookup fails.
 */
export async function loadTranceLoreContext(input: TranceLoreInput): Promise<string> {
  const scanText = input.scanParts
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join("\n");
  const characters = input.characters?.length ? [...input.characters] : input.character ? [input.character] : [];
  try {
    const result = await scanActiveLorebooks({
      storage: input.storage,
      chat: input.chat,
      characters,
      persona: null,
      storedMessages: scanText ? [{ role: "user", content: scanText }] : [],
      ignoreTiming: true,
    });
    const entries = result.processedLore.includedEntries;
    if (entries.length === 0) return "";
    const lines: string[] = [];
    let used = 0;
    for (const activated of entries) {
      const content = activated.entry.content.trim();
      if (!content) continue;
      const name = activated.entry.name.trim();
      const block = name ? `- ${name}: ${content}` : `- ${content}`;
      if (used + block.length > TRANCE_LORE_CHAR_LIMIT) {
        if (lines.length === 0) {
          lines.push(`${block.slice(0, TRANCE_LORE_CHAR_LIMIT).trimEnd()}…`);
        }
        break;
      }
      lines.push(block);
      used += block.length + 1;
    }
    return lines.join("\n");
  } catch {
    return "";
  }
}
