import { describe, expect, it } from "vitest";
import {
  getAgentRunIntervalMeta,
  getCadenceInputValue,
  parseCadenceInputValue,
  stepCadenceValue,
} from "./agent-cadence";
import { chatBackgroundMetadataToUrl, chatBackgroundUrlToMetadata } from "./backgrounds";
import { getCharacterLookupAliasCandidates, getCharacterTitle, parseCharacterDisplayData } from "./character-display";
import { hasLorebookEntries, readEmbeddedLorebookFromCharacterPayload } from "./character-import";
import {
  getChatDisplayName,
  getConnectedChatDisplayName,
  normalizeChatCharacterIds,
  parseChatMetadata,
} from "./chat-display";
import { slugifyCustomName, validateDimensionsForKind } from "./custom-emoji";
import { formatTextQuotes, normalizeQuoteFormat, stripSurroundingDialogueQuotes } from "./dialogue-quotes";
import { describeGalleryUploadFailures, runGalleryUploadBatch } from "./gallery-upload";
import { getFiniteNumberInputValue } from "./number-input";
import { isSendShortcut, sendShortcutHint } from "./send-shortcuts";
import { normalizeTemperatureUnit } from "./temperature-units";
import {
  cn,
  generateClientId,
  getAvatarCropStyle,
  isLegacyAvatarCrop,
  normalizeAvatarCropValue,
  parseAvatarCropJson,
} from "./utils";
import { createStoredZip } from "./zip";

describe("TB-1b golden black-box contracts", () => {
  it("creates valid stored ZIP archives with deduplicated names", async () => {
    const blob = createStoredZip([
      { name: "folder\\note.txt", data: "hello" },
      { name: "folder/note.txt", data: new Uint8Array([1, 2, 3]) },
    ]);
    expect(blob.type).toBe("application/zip");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain("folder/note.txt");
    expect(decoded).toContain("folder/note-2.txt");
  });

  it("extracts character display data and alias candidates", () => {
    const info = parseCharacterDisplayData({
      data: JSON.stringify({ name: "  Lyra  " }),
      comment: "The Silver Bard - Wandering Poet aka Songbird / Lyr",
    });
    expect(info).toEqual({ name: "Lyra", comment: "The Silver Bard - Wandering Poet aka Songbird / Lyr" });
    expect(getCharacterTitle(info)).toBe("The Silver Bard - Wandering Poet aka Songbird / Lyr");
    const aliases = getCharacterLookupAliasCandidates(info).map((c) => c.text);
    expect(aliases).toContain("The Silver Bard");
    expect(aliases).toContain("Songbird");
    expect(aliases).toContain("Lyr");
  });

  it("handles avatar crop parsing, validation, and CSS styles", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
    expect(generateClientId().length).toBeGreaterThan(8);

    const crop = parseAvatarCropJson(JSON.stringify({ srcX: 0.25, srcY: 0, srcWidth: 0.5, srcHeight: 0.5 }));
    expect(crop).toEqual({ srcX: 0.25, srcY: 0, srcWidth: 0.5, srcHeight: 0.5 });
    expect(crop && isLegacyAvatarCrop(crop)).toBe(false);
    expect(getAvatarCropStyle(crop)).toEqual({
      position: "absolute",
      width: "200%",
      height: "200%",
      left: "-50%",
      top: "0%",
      maxWidth: "none",
      maxHeight: "none",
      objectFit: "fill",
    });

    const legacy = normalizeAvatarCropValue({ zoom: 1.5, offsetX: 10, offsetY: -5, fullImage: true });
    expect(legacy && isLegacyAvatarCrop(legacy)).toBe(true);
    expect(getAvatarCropStyle(legacy)).toEqual({
      objectFit: "contain",
      transform: "scale(1.5) translate(10%, -5%)",
    });
    expect(parseAvatarCropJson("bad-json")).toBeNull();
  });

  it("formats quotes, strips dialogue quotes, and normalizes quote format", () => {
    expect(normalizeQuoteFormat("typographic")).toBe("typographic");
    expect(normalizeQuoteFormat("other")).toBe("straight");
    expect(formatTextQuotes('He said "hi" in `code "raw"`', "typographic")).toBe(
      'He said \u201chi\u201d in `code "raw"`',
    );
    expect(stripSurroundingDialogueQuotes("\u300cHello\u300d")).toBe("Hello");
  });

  it("handles agent cadence, custom emoji, character import, gallery upload, and small helpers", async () => {
    expect(getAgentRunIntervalMeta("illustrator")?.defaultValue).toBe(5);
    expect(getAgentRunIntervalMeta("my-custom", false)?.defaultValue).toBe(1);
    expect(getAgentRunIntervalMeta("unknown-built-in", true)).toBeNull();
    expect(getCadenceInputValue(1)).toBe("Every run");
    expect(parseCadenceInputValue("every", 5, 100)).toBe(1);
    expect(stepCadenceValue(1, -1, 100)).toBe(1);

    expect(slugifyCustomName("  Happy Cat!! 2026 ")).toBe("happy_cat_2026");
    expect(validateDimensionsForKind(128, 128, "emoji")).toEqual({ ok: true });
    const tooBigEmoji = validateDimensionsForKind(300, 300, "emoji");
    expect(tooBigEmoji.ok).toBe(false);
    if (!tooBigEmoji.ok) expect(tooBigEmoji.reason).toContain("sticker");

    const v2 = { spec: "chara_card_v2", data: { character_book: { entries: [{ id: 1 }] } } };
    expect(hasLorebookEntries(readEmbeddedLorebookFromCharacterPayload(v2))).toBe(true);
    expect(hasLorebookEntries(null)).toBe(false);

    const f1 = new File(["a"], "a.png");
    const f2 = new File(["b"], "b.png");
    const partial = await runGalleryUploadBatch([f1, f2], async (f) => {
      if (f.name === "b.png") throw new Error("too large");
      return f.name;
    });
    expect(partial.uploaded).toEqual(["a.png"]);
    expect(describeGalleryUploadFailures(partial.failures)).toBe("b.png — too large.");

    expect(chatBackgroundMetadataToUrl("https://example.com/bg.png")).toBe("https://example.com/bg.png");
    expect(chatBackgroundUrlToMetadata(null)).toBeNull();

    expect(isSendShortcut({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false }, true)).toBe(true);
    expect(isSendShortcut({ key: "Enter", shiftKey: true, ctrlKey: false, metaKey: false }, true)).toBe(false);
    expect(sendShortcutHint(false, { finePointer: true, apple: true })).toBe("⌘+Enter");
    expect(sendShortcutHint(false, { finePointer: true, apple: false })).toBe("Ctrl+Enter");

    expect(normalizeChatCharacterIds('["a","b"]')).toEqual(["a", "b"]);
    expect(parseChatMetadata('{"branchName":"Side"}')).toEqual({ branchName: "Side" });
    expect(getChatDisplayName({ name: "Main", metadata: { branchName: "Side" } })).toBe("Side");
    expect(getConnectedChatDisplayName({ name: "Main", metadata: { branchName: "New Branch" } })).toBe("Main");

    expect(getFiniteNumberInputValue(NaN, 10, { min: 0, max: 20 })).toBe(10);
    expect(getFiniteNumberInputValue(-5, 10, { min: 0, max: 20 })).toBe(0);
    expect(normalizeTemperatureUnit("fahrenheit")).toBe("fahrenheit");
    expect(normalizeTemperatureUnit("kelvin")).toBe("celsius");
  });
});
