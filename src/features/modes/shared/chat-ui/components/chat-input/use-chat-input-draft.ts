import { useCallback, useEffect, useRef, useState } from "react";
import { formatTextQuotes } from "../../../../../../shared/lib/dialogue-quotes";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../../../../../shared/lib/discovery-navigation";
import { applyTextareaQuoteFormat } from "../../../../../../shared/lib/textarea-quotes";
import { useChatStore } from "../../../../../../shared/stores/chat.store";
import type { QuoteFormat } from "../../../../../../shared/stores/ui.store";
import { GENERATION_GUIDE_USED_EVENT, type GenerationGuideUsedDetail } from "../../lib/generation-guide-events";

interface UseChatInputDraftOptions {
  activeChatId: string | null;
  quoteFormat: QuoteFormat;
  setInputDraft: (chatId: string, text: string) => void;
  clearInputDraft: (chatId: string) => void;
  setCurrentInput: (text: string) => void;
  onSlashQueryChange: (trimmed: string) => void;
}

const DRAFT_SAVE_DEBOUNCE_MS = 300;

export function useChatInputDraft({
  activeChatId,
  quoteFormat,
  setInputDraft,
  clearInputDraft,
  setCurrentInput,
  onSlashQueryChange,
}: UseChatInputDraftOptions) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [hasInput, setHasInput] = useState(false);

  const saveTimerRef = useRef<number | null>(null);
  const resizeRafRef = useRef<number | null>(null);
  const activeChatIdRef = useRef<string | null>(activeChatId);
  activeChatIdRef.current = activeChatId;
  const prevChatIdRef = useRef<string | null>(activeChatId);

  const cancelPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const cancelPendingResize = useCallback(() => {
    if (resizeRafRef.current !== null) {
      window.cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
  }, []);

  const scheduleResize = useCallback(() => {
    cancelPendingResize();
    resizeRafRef.current = window.requestAnimationFrame(() => {
      resizeRafRef.current = null;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    });
  }, [cancelPendingResize]);

  const resetTextareaHeight = useCallback(() => {
    cancelPendingResize();
    const el = textareaRef.current;
    if (el) el.style.height = "";
  }, [cancelPendingResize]);

  const syncInputState = useCallback(
    (value: string) => {
      setHasInput(value.trim().length > 0);
      setCurrentInput(value);
    },
    [setCurrentInput],
  );

  const flushDraft = useCallback(
    (chatId: string | null, text: string) => {
      cancelPendingSave();
      if (!chatId) return;
      if (text) setInputDraft(chatId, text);
      else clearInputDraft(chatId);
    },
    [cancelPendingSave, clearInputDraft, setInputDraft],
  );

  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const formatted = applyTextareaQuoteFormat(el, quoteFormat);
    syncInputState(formatted);
    scheduleResize();
    onSlashQueryChange(formatted.trim());

    cancelPendingSave();
    const chatId = activeChatIdRef.current;
    if (chatId) {
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        if (formatted) setInputDraft(chatId, formatted);
        else clearInputDraft(chatId);
      }, DRAFT_SAVE_DEBOUNCE_MS);
    }
  }, [
    cancelPendingSave,
    clearInputDraft,
    onSlashQueryChange,
    quoteFormat,
    scheduleResize,
    setInputDraft,
    syncInputState,
  ]);

  const getDraft = useCallback(() => textareaRef.current?.value ?? "", []);

  const setDraft = useCallback(
    (text: string) => {
      const el = textareaRef.current;
      const formatted = formatTextQuotes(text, quoteFormat);
      if (el) {
        el.value = formatted;
        el.focus();
      }
      syncInputState(formatted);
      flushDraft(activeChatIdRef.current, formatted);
      if (formatted) scheduleResize();
      else resetTextareaHeight();
      onSlashQueryChange(formatted.trim());
    },
    [flushDraft, onSlashQueryChange, quoteFormat, resetTextareaHeight, scheduleResize, syncInputState],
  );

  const clearDraft = useCallback(
    (chatId?: string | null) => {
      cancelPendingSave();
      const targetChatId = chatId ?? activeChatIdRef.current;
      const el = textareaRef.current;
      if (el) {
        el.value = "";
      }
      resetTextareaHeight();
      syncInputState("");
      onSlashQueryChange("");
      if (targetChatId) clearInputDraft(targetChatId);
    },
    [cancelPendingSave, clearInputDraft, onSlashQueryChange, resetTextareaHeight, syncInputState],
  );

  const restoreVisibleDraft = useCallback(
    (text: string, height?: string) => {
      cancelPendingSave();
      const el = textareaRef.current;
      if (el) {
        el.value = text;
        el.style.height = height ?? "";
      }
      syncInputState(text);
      if (!height && text) scheduleResize();
      else if (!text) resetTextareaHeight();
      onSlashQueryChange(text.trim());
    },
    [cancelPendingSave, onSlashQueryChange, resetTextareaHeight, scheduleResize, syncInputState],
  );

  const insertTextAtCursor = useCallback(
    (text: string, options?: { padWithSpace?: boolean }) => {
      const el = textareaRef.current;
      if (!el) return;
      const current = el.value;
      const start = el.selectionStart ?? current.length;
      const end = el.selectionEnd ?? current.length;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const needsLeadingSpace = options?.padWithSpace && before.length > 0 && !/\s$/.test(before);
      const insertion = needsLeadingSpace ? ` ${text}` : text;
      el.value = `${before}${insertion}${after}`;
      const cursor = before.length + insertion.length;
      el.setSelectionRange(cursor, cursor);
      handleInput();
      el.focus();
    },
    [handleInput],
  );

  // Flush previous chat draft and restore new chat draft when activeChatId changes.
  useEffect(() => {
    const prevChatId = prevChatIdRef.current;
    if (prevChatId && prevChatId !== activeChatId) {
      flushDraft(prevChatId, textareaRef.current?.value ?? "");
    }
    prevChatIdRef.current = activeChatId;

    const restored = activeChatId ? (useChatStore.getState().inputDrafts.get(activeChatId) ?? "") : "";
    const el = textareaRef.current;
    if (el) {
      el.value = restored;
    }
    syncInputState(restored);
    onSlashQueryChange(restored.trim());
    if (restored) scheduleResize();
    else resetTextareaHeight();
  }, [activeChatId, flushDraft, onSlashQueryChange, resetTextareaHeight, scheduleResize, syncInputState]);

  // Flush pending draft on pagehide and unmount.
  useEffect(() => {
    const textarea = textareaRef.current;
    const handlePageHide = () => {
      cancelPendingResize();
      flushDraft(activeChatIdRef.current, textarea?.value ?? "");
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      cancelPendingResize();
      flushDraft(activeChatIdRef.current, textarea?.value ?? "");
    };
  }, [cancelPendingResize, flushDraft]);

  // Discovery action: open slash commands popover.
  useEffect(() => {
    const handleDiscoveryEvent = (event: Event) => {
      const detail = (event as CustomEvent<DiscoveryAppEventDetail>).detail;
      if (detail?.type !== "open-chat-destination" || detail.destination !== "slash-commands") return;
      const el = textareaRef.current;
      if (!el) return;
      if (!el.value.trim()) {
        el.value = "/";
        handleInput();
      }
      el.focus();
    };
    window.addEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
    return () => window.removeEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
  }, [handleInput]);

  // Clear draft if a guided regenerate consumed the current input text.
  useEffect(() => {
    const handleGuideUsed = (event: Event) => {
      const detail = (event as CustomEvent<GenerationGuideUsedDetail>).detail;
      const chatId = activeChatIdRef.current;
      if (!detail || !chatId || detail.chatId !== chatId) return;
      const el = textareaRef.current;
      if (!el || el.value.trim() !== detail.text) return;
      clearDraft(chatId);
    };
    window.addEventListener(GENERATION_GUIDE_USED_EVENT, handleGuideUsed);
    return () => window.removeEventListener(GENERATION_GUIDE_USED_EVENT, handleGuideUsed);
  }, [clearDraft]);

  return {
    textareaRef,
    hasInput,
    handleInput,
    getDraft,
    setDraft,
    clearDraft,
    restoreVisibleDraft,
    insertTextAtCursor,
  };
}
