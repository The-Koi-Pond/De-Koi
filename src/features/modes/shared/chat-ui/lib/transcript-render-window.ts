export const TRANSCRIPT_RENDER_WINDOW_STEP = 80;

const DEFAULT_MAX_MOUNTED_MESSAGES = 160;

export type TranscriptRenderWindow<T> = {
  messages: T[] | undefined;
  startIndex: number;
  endIndex: number;
  latestStartIndex: number;
  hiddenBeforeCount: number;
  hiddenAfterCount: number;
};

export function getTranscriptRenderWindow<T>(
  messages: T[] | undefined,
  options?: {
    startIndex?: number | null;
    maxMountedMessages?: number;
  },
): TranscriptRenderWindow<T> {
  if (!messages) {
    return {
      messages: undefined,
      startIndex: 0,
      endIndex: 0,
      latestStartIndex: 0,
      hiddenBeforeCount: 0,
      hiddenAfterCount: 0,
    };
  }

  const maxMounted = Math.max(1, Math.floor(options?.maxMountedMessages ?? DEFAULT_MAX_MOUNTED_MESSAGES));
  const total = messages.length;
  const latestStartIndex = Math.max(0, total - maxMounted);
  const requestedStart = options?.startIndex;
  const startIndex =
    typeof requestedStart === "number" && Number.isFinite(requestedStart)
      ? Math.max(0, Math.min(latestStartIndex, Math.floor(requestedStart)))
      : latestStartIndex;
  const endIndex = Math.min(total, startIndex + maxMounted);
  const visible = startIndex === 0 && endIndex === total ? messages : messages.slice(startIndex, endIndex);

  return {
    messages: visible,
    startIndex,
    endIndex,
    latestStartIndex,
    hiddenBeforeCount: startIndex,
    hiddenAfterCount: Math.max(0, total - endIndex),
  };
}
