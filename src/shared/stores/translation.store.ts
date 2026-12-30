import { create } from "zustand";

type TranslationProvider = "ai" | "deeplx" | "deepl" | "google";

interface TranslationConfig {
  provider: TranslationProvider;
  targetLanguage: string;
  connectionId?: string;
  deeplApiKey?: string;
  deeplxUrl?: string;
}

interface SeedMessage {
  id: string;
  extra?: string | Record<string, unknown> | null;
}

interface TranslationState {
  config: TranslationConfig;
  translations: Record<string, string>;
  translating: Record<string, boolean>;
  setConfig: (config: TranslationConfig) => void;
  setTranslation: (messageId: string, text: string) => void;
  removeTranslation: (messageId: string) => void;
  setTranslating: (messageId: string, val: boolean) => void;
  clearAll: () => void;
  seedFromMessages: (messages: SeedMessage[]) => void;
}

export const useTranslationStore = create<TranslationState>()((set) => ({
  config: { provider: "google", targetLanguage: "en" },
  translations: {},
  translating: {},

  setConfig: (config) => set({ config }),

  setTranslation: (messageId, text) =>
    set((state) => ({
      translations: { ...state.translations, [messageId]: text },
    })),

  removeTranslation: (messageId) =>
    set((state) => {
      const { [messageId]: _removed, ...rest } = state.translations;
      return { translations: rest };
    }),

  setTranslating: (messageId, val) =>
    set((state) => ({
      translating: { ...state.translating, [messageId]: val },
    })),

  clearAll: () => set({ translations: {}, translating: {} }),

  seedFromMessages: (messages) =>
    set((state) => {
      const seeded: Record<string, string> = {};
      for (const msg of messages) {
        if (!msg.extra) continue;
        let extra: Record<string, unknown> | null = null;
        if (typeof msg.extra === "string") {
          try {
            const parsed: unknown = JSON.parse(msg.extra);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              extra = parsed as Record<string, unknown>;
            }
          } catch {
            continue;
          }
        } else if (typeof msg.extra === "object" && !Array.isArray(msg.extra)) {
          extra = msg.extra;
        }

        const translation = extra?.translation;
        if (typeof translation === "string" && translation.length > 0) {
          seeded[msg.id] = translation;
        }
      }

      if (Object.keys(seeded).length === 0) return state;
      return { translations: { ...seeded, ...state.translations } };
    }),
}));
