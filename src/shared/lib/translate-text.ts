import { translationApi } from "../api/translation-api";
import { useTranslationStore } from "../stores/translation.store";

export async function translateText(text: string, options: { signal?: AbortSignal } = {}): Promise<string> {
  const config = useTranslationStore.getState().config;
  const result = await translationApi.translateText(
    {
      text,
      provider: config.provider,
      targetLanguage: config.targetLanguage,
      connectionId: config.connectionId,
      deeplApiKey: config.deeplApiKey,
      deeplxUrl: config.deeplxUrl,
    },
    options,
  );
  return result.translatedText;
}
