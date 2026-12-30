const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

const utf8Decoder = new TextDecoder("utf-8");
const latin1Decoder = new TextDecoder("latin1");

function hasValidPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function decodeCardTextPayload(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      // Fall through to base64 decoding.
    }
  }

  try {
    const binary = atob(trimmed.replace(/\s+/g, ""));
    const decodedBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      decodedBytes[i] = binary.charCodeAt(i);
    }
    const decodedText = utf8Decoder.decode(decodedBytes);
    return JSON.parse(decodedText) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractTextChunk(chunkData: Uint8Array): { keyword: string; text: string } | null {
  const nullIndex = chunkData.indexOf(0);
  if (nullIndex === -1) return null;
  const keyword = latin1Decoder.decode(chunkData.subarray(0, nullIndex)).toLowerCase();
  const text = utf8Decoder.decode(chunkData.subarray(nullIndex + 1));
  return { keyword, text };
}

function extractInternationalTextChunk(chunkData: Uint8Array): { keyword: string; text: string } | null {
  const firstNull = chunkData.indexOf(0);
  if (firstNull === -1 || firstNull + 2 >= chunkData.length) return null;

  const compressionFlag = chunkData[firstNull + 1];
  if (compressionFlag !== 0) return null;

  const languageNull = chunkData.indexOf(0, firstNull + 3);
  if (languageNull === -1) return null;

  const translatedNull = chunkData.indexOf(0, languageNull + 1);
  if (translatedNull === -1) return null;

  const keyword = latin1Decoder.decode(chunkData.subarray(0, firstNull)).toLowerCase();
  const text = utf8Decoder.decode(chunkData.subarray(translatedNull + 1));
  return { keyword, text };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read PNG as data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read PNG as data URL"));
    reader.readAsDataURL(file);
  });
}

export async function parsePngCharacterCard(
  file: File,
): Promise<{ json: Record<string, unknown>; imageDataUrl: string }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!hasValidPngSignature(bytes)) {
    throw new Error("Not a valid PNG file");
  }

  const view = new DataView(buffer);
  let ccv3Json: Record<string, unknown> | null = null;
  let charaJson: Record<string, unknown> | null = null;
  let offset = PNG_SIGNATURE.length;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    if (offset + 12 + length > bytes.length) break;

    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    if (type === "IEND") break;

    if (type === "tEXt" || type === "iTXt") {
      const chunkData = bytes.subarray(offset + 8, offset + 8 + length);
      const extracted = type === "tEXt" ? extractTextChunk(chunkData) : extractInternationalTextChunk(chunkData);
      if (extracted && (extracted.keyword === "ccv3" || extracted.keyword === "chara")) {
        const parsed = decodeCardTextPayload(extracted.text);
        if (parsed !== null) {
          if (extracted.keyword === "ccv3") {
            ccv3Json = parsed;
          } else if (charaJson === null) {
            charaJson = parsed;
          }
        }
      }
    }

    offset += 12 + length;
  }

  const json = ccv3Json ?? charaJson;
  if (json === null) {
    throw new Error("No character data found in PNG — this doesn't appear to be a SillyTavern character card");
  }

  const imageDataUrl = await readFileAsDataUrl(file);
  return { json, imageDataUrl };
}
