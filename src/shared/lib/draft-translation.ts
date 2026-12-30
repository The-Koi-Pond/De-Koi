import { toast } from "sonner";
import { toUserMessage } from "./error-message";

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

export async function translateDraftText(text: string, options: { signal?: AbortSignal } = {}): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    const { translateText } = await import("./translate-text");
    const translated = await translateText(trimmed, options);
    if (options.signal?.aborted) return null;
    return translated.trim() ? translated : null;
  } catch (error) {
    if (isAbortError(error, options.signal)) return null;
    toast.error(toUserMessage(error, "translateDraft"));
    return null;
  }
}
