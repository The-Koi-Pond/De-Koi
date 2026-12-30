import type { StorageGateway } from "../capabilities/storage";
import type { LorebookActivationTrace } from "../contracts/types/lorebook";
import {
  lorebookActivatedEntryForEvent,
  scanActiveLorebooks,
  type BudgetSkippedLorebookEntry,
  type LorebookSemanticScanStatus,
} from "./active-lorebook-scanner";
import { loadChatMessages, requireRecord } from "./context";
import { resolveVisibleTrackerStateAnchor } from "./generate-route-utils";
import { loadCharacters, loadPersona } from "./prompt-assembly";
import { hiddenFromAi, isRecord, oldestFirst, readString, type JsonRecord } from "./runtime-records";
import { selectTrackerSnapshotForGeneration } from "./tracker-snapshots";

export interface ActiveLorebookScanResult {
  entries: Array<ReturnType<typeof lorebookActivatedEntryForEvent>>;
  totalTokens: number;
  budgetSkippedEntries: BudgetSkippedLorebookEntry[];
  activationTrace: LorebookActivationTrace;
  semanticStatus: LorebookSemanticScanStatus;
}

export async function scanActiveLorebookEntries(
  storage: StorageGateway,
  chatId: string,
  options: { includeTestScanTrigger?: boolean } = {},
): Promise<ActiveLorebookScanResult> {
  const chat = requireRecord(await storage.get<unknown>("chats", chatId), "Chat");
  const [rawMessages, characters, persona] = await Promise.all([
    loadChatMessages(storage, chatId),
    loadCharacters(storage, chat),
    loadPersona(storage, chat),
  ]);

  const orderedMessages = oldestFirst(rawMessages.filter(isRecord));
  const mode = readString(chat.mode || chat.chatMode, "roleplay");

  let effectiveChat: JsonRecord = chat;
  if (mode === "game") {
    const visibleAnchor = resolveVisibleTrackerStateAnchor(orderedMessages);
    if (visibleAnchor) {
      const snapshot = await selectTrackerSnapshotForGeneration(storage, chatId, {
        preferLatestVisible: true,
        visibleAnchor,
      });
      if (snapshot) {
        effectiveChat = { ...chat, gameState: snapshot };
      }
    }
  }

  let scanMessages = orderedMessages;
  for (let index = orderedMessages.length - 1; index >= 0; index -= 1) {
    const message = orderedMessages[index]!;
    if (hiddenFromAi(message)) continue;
    const role = readString(message.role).trim().toLowerCase();
    if ((role === "assistant" || role === "narrator") && index > 0) {
      scanMessages = orderedMessages.slice(0, index);
    }
    break;
  }

  const generationTriggers = [...(options.includeTestScanTrigger ? ["test_scan"] : []), mode || "roleplay", "chat"];

  const scan = await scanActiveLorebooks({
    storage,
    chat: effectiveChat,
    characters,
    persona,
    storedMessages: scanMessages,
    generationTriggers,
    embeddingSource: null,
    ignoreTiming: true,
  });

  const entries = scan.processedLore.includedEntries.map(lorebookActivatedEntryForEvent);
  const totalChars = entries.reduce((sum, entry) => sum + entry.content.length, 0);

  return {
    entries,
    totalTokens: Math.ceil(totalChars / 4),
    budgetSkippedEntries: scan.budgetSkippedLorebookEntries,
    activationTrace: scan.activationTrace ?? { entries: [] },
    semanticStatus: scan.semanticStatus,
  };
}
