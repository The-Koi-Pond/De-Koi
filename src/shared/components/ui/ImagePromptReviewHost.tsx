import { lazy, Suspense, useEffect } from "react";
import { create } from "zustand";
import type { ImagePromptOverride, ImagePromptReviewItem } from "./ImagePromptReviewModal";

const LazyImagePromptReviewModal = lazy(() =>
  import("./ImagePromptReviewModal").then((module) => ({
    default: module.ImagePromptReviewModal,
  })),
);

interface PromptReviewRequest {
  id: number;
  items: ImagePromptReviewItem[];
  resolve: (overrides: ImagePromptOverride[] | null) => void;
}

interface ImagePromptReviewHostState {
  request: PromptReviewRequest | null;
  open: boolean;
  pendingResult: ImagePromptOverride[] | null;
  startRequest: (request: PromptReviewRequest) => void;
  closeWithResult: (requestId: number, result: ImagePromptOverride[] | null) => void;
  finishExited: (requestId: number) => void;
  cancelActiveOnUnmount: () => void;
}

let nextRequestId = 1;

const useImagePromptReviewStore = create<ImagePromptReviewHostState>((set, get) => ({
  request: null,
  open: false,
  pendingResult: null,
  startRequest: (nextRequest) => {
    const previous = get().request;
    if (previous) {
      previous.resolve(null);
    }
    set({ request: nextRequest, open: true, pendingResult: null });
  },
  closeWithResult: (requestId, result) => {
    const current = get().request;
    if (!current || current.id !== requestId) return;
    set({ open: false, pendingResult: result });
  },
  finishExited: (requestId) => {
    const { request, pendingResult } = get();
    if (!request || request.id !== requestId) return;
    set({ request: null, open: false, pendingResult: null });
    request.resolve(pendingResult);
  },
  cancelActiveOnUnmount: () => {
    const current = get().request;
    if (!current) return;
    set({ request: null, open: false, pendingResult: null });
    current.resolve(null);
  },
}));

export function requestImagePromptReview(items: ImagePromptReviewItem[]): Promise<ImagePromptOverride[] | null> {
  return new Promise((resolve) => {
    const id = nextRequestId++;
    useImagePromptReviewStore.getState().startRequest({ id, items, resolve });
  });
}

export function ImagePromptReviewHost() {
  const request = useImagePromptReviewStore((state) => state.request);
  const open = useImagePromptReviewStore((state) => state.open);
  const closeWithResult = useImagePromptReviewStore((state) => state.closeWithResult);
  const finishExited = useImagePromptReviewStore((state) => state.finishExited);

  useEffect(() => {
    return () => {
      useImagePromptReviewStore.getState().cancelActiveOnUnmount();
    };
  }, []);

  if (!request) return null;

  return (
    <Suspense fallback={null}>
      <LazyImagePromptReviewModal
        open={open}
        items={request.items}
        onCancel={() => closeWithResult(request.id, null)}
        onConfirm={(overrides) => closeWithResult(request.id, overrides)}
        onExited={() => finishExited(request.id)}
      />
    </Suspense>
  );
}
