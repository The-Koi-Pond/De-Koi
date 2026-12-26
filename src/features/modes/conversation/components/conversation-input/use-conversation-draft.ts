import { useCallback, useEffect, useRef, useState } from "react";
import { formatTextQuotes, type QuoteFormat } from "../../../../../shared/lib/dialogue-quotes";
import { applyTextareaQuoteFormat } from "../../../../../shared/lib/textarea-quotes";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { GENERATION_GUIDE_USED_EVENT, type GenerationGuideUsedDetail } from "../../../shared/chat-ui/index";
import { insertTranscriptAtSelection } from "./conversation-input-helpers";

const DRAFT_SAVE_DEBOUNCE_MS = 300;
const MAX_TEXTAREA_HEIGHT_PX = 160;

export function useConversationDraft({
  activeChatId,
  quoteFormat,
}: {
  activeChatId: string | null;
  quoteFormat: QuoteFormat;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const prevChatIdRef = useRef<string | null>(activeChatId);

  const [hasInput, setHasInput] = useState<boolean>(() => {
    if (!activeChatId) return false;
    const saved = useChatStore.getState().inputDrafts.get(activeChatId) ?? "";
    return saved.trim().length > 0;
  });

  const cancelPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const persistDraftNow = useCallback((chatId: string | null, value: string) => {
    if (!chatId) return;
    const { setInputDraft, clearInputDraft } = useChatStore.getState();
    if (value.length > 0) {
      setInputDraft(chatId, value);
    } else {
      clearInputDraft(chatId);
    }
  }, []);

  const resizeTextarea = useCallback(() => {
    if (resizeFrameRef.current !== null) {
      cancelAnimationFrame(resizeFrameRef.current);
    }
    resizeFrameRef.current = requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
    });
  }, []);

  const scheduleDraftSave = useCallback(
    (chatId: string | null, value: string) => {
      cancelPendingSave();
      if (!chatId) return;
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        persistDraftNow(chatId, value);
      }, DRAFT_SAVE_DEBOUNCE_MS);
    },
    [cancelPendingSave, persistDraftNow],
  );

  const syncInputState = useCallback(
    (value: string, options?: { saveImmediate?: boolean }) => {
      setHasInput(value.trim().length > 0);
      resizeTextarea();
      if (options?.saveImmediate) {
        cancelPendingSave();
        persistDraftNow(activeChatId, value);
      } else {
        scheduleDraftSave(activeChatId, value);
      }
    },
    [activeChatId, cancelPendingSave, persistDraftNow, resizeTextarea, scheduleDraftSave],
  );

  const clearTextarea = useCallback(
    (chatId?: string | null) => {
      cancelPendingSave();
      const el = textareaRef.current;
      if (el) {
        el.value = "";
        el.style.height = "auto";
      }
      setHasInput(false);
      const targetId = chatId ?? activeChatId;
      if (targetId) {
        useChatStore.getState().clearInputDraft(targetId);
      }
    },
    [activeChatId, cancelPendingSave],
  );

  const setTextareaValue = useCallback(
    (value: string, options?: { cursor?: number; focus?: boolean; saveImmediate?: boolean }) => {
      const el = textareaRef.current;
      if (el) {
        el.value = value;
        if (options?.cursor !== undefined) {
          el.setSelectionRange(options.cursor, options.cursor);
        }
        if (options?.focus) {
          el.focus();
        }
      }
      syncInputState(value, { saveImmediate: options?.saveImmediate });
    },
    [syncInputState],
  );

  const getDraftValue = useCallback(() => textareaRef.current?.value ?? "", []);

  const handleTextareaInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return { value: "", cursor: 0 };
    const formatted = applyTextareaQuoteFormat(el, quoteFormat);
    syncInputState(formatted);
    return { value: formatted, cursor: el.selectionStart ?? formatted.length };
  }, [quoteFormat, syncInputState]);

  const insertAtSelection = useCallback(
    (snippet: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const nextValue = `${el.value.slice(0, start)}${snippet}${el.value.slice(end)}`;
      const nextCursor = start + snippet.length;
      setTextareaValue(nextValue, { cursor: nextCursor, focus: true });
    },
    [setTextareaValue],
  );

  const insertTranscript = useCallback(
    (transcript: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const { nextValue, nextCursor } = insertTranscriptAtSelection(el.value, start, end, transcript);
      const formatted = formatTextQuotes(nextValue, quoteFormat);
      setTextareaValue(formatted, { cursor: Math.min(nextCursor, formatted.length), focus: true });
    },
    [quoteFormat, setTextareaValue],
  );

  // Flush previous chat's draft and restore new chat's draft on activeChatId change.
  useEffect(() => {
    const previousChatId = prevChatIdRef.current;
    if (previousChatId && previousChatId !== activeChatId) {
      cancelPendingSave();
      persistDraftNow(previousChatId, textareaRef.current?.value ?? "");
    }
    prevChatIdRef.current = activeChatId;

    const restored = activeChatId ? (useChatStore.getState().inputDrafts.get(activeChatId) ?? "") : "";
    const el = textareaRef.current;
    if (el) {
      el.value = restored;
      el.style.height = "auto";
    }
    setHasInput(restored.trim().length > 0);
    if (restored) {
      resizeTextarea();
    }
  }, [activeChatId, cancelPendingSave, persistDraftNow, resizeTextarea]);

  // Flush draft on unmount and on window pagehide.
  useEffect(() => {
    const flushCurrent = () => {
      cancelPendingSave();
      persistDraftNow(prevChatIdRef.current, textareaRef.current?.value ?? "");
    };

    window.addEventListener("pagehide", flushCurrent);
    return () => {
      window.removeEventListener("pagehide", flushCurrent);
      flushCurrent();
      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
    };
  }, [cancelPendingSave, persistDraftNow]);

  // Clear textarea when the current draft was consumed as a generation guide.
  useEffect(() => {
    if (!activeChatId) return;
    const handleGuideUsed = (event: Event) => {
      const detail = (event as CustomEvent<GenerationGuideUsedDetail>).detail;
      if (!detail || detail.chatId !== activeChatId) return;
      const current = textareaRef.current?.value.trim() ?? "";
      if (current === detail.text) {
        clearTextarea(activeChatId);
      }
    };

    window.addEventListener(GENERATION_GUIDE_USED_EVENT, handleGuideUsed);
    return () => window.removeEventListener(GENERATION_GUIDE_USED_EVENT, handleGuideUsed);
  }, [activeChatId, clearTextarea]);

  return {
    textareaRef,
    hasInput,
    getDraftValue,
    clearTextarea,
    setTextareaValue,
    handleTextareaInput,
    insertAtSelection,
    insertTranscript,
  };
}
