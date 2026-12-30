import { create } from "zustand";
import type { ChatImage } from "../types/gallery";

interface GalleryState {
  pinnedImages: ChatImage[];
  illustratingChatIds: string[];
  pinImage: (image: ChatImage) => void;
  unpinImage: (imageId: string) => void;
  startIllustrating: (chatId: string) => boolean;
  finishIllustrating: (chatId: string) => void;
  runIllustration: <T>(chatId: string, task: () => Promise<T> | T) => Promise<T>;
}

export const useGalleryStore = create<GalleryState>()((set, get) => ({
  pinnedImages: [],
  illustratingChatIds: [],

  pinImage: (image) =>
    set((state) => {
      if (state.pinnedImages.some((item) => item.id === image.id)) return state;
      return { pinnedImages: [...state.pinnedImages, image] };
    }),

  unpinImage: (imageId) =>
    set((state) => ({
      pinnedImages: state.pinnedImages.filter((item) => item.id !== imageId),
    })),

  startIllustrating: (chatId) => {
    const id = chatId.trim();
    if (!id) return false;
    if (get().illustratingChatIds.includes(id)) return false;
    set((state) => ({
      illustratingChatIds: [...state.illustratingChatIds, id],
    }));
    return true;
  },

  finishIllustrating: (chatId) => {
    const id = chatId.trim();
    if (!id) return;
    set((state) => ({
      illustratingChatIds: state.illustratingChatIds.filter((existing) => existing !== id),
    }));
  },

  runIllustration: async <T>(chatId: string, task: () => Promise<T> | T): Promise<T> => {
    const id = chatId.trim();
    if (!id) {
      throw new Error("Cannot start illustration without a chat id.");
    }
    if (!get().startIllustrating(id)) {
      throw new Error("Illustration is already generating for this chat.");
    }
    try {
      return await task();
    } finally {
      get().finishIllustrating(id);
    }
  },
}));
