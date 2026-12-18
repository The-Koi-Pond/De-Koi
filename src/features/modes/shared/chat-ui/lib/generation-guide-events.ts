/** Sent once a guided regenerate starts: the message box's text became that request's guide. */
export const GENERATION_GUIDE_USED_EVENT = "marinara:generation-guide-used";

export interface GenerationGuideUsedDetail {
  chatId: string;
  /** The box's text as it was used (trimmed), so a box edited since is left alone. */
  text: string;
}

export function dispatchGenerationGuideUsed(detail: GenerationGuideUsedDetail): void {
  window.dispatchEvent(new CustomEvent<GenerationGuideUsedDetail>(GENERATION_GUIDE_USED_EVENT, { detail }));
}
