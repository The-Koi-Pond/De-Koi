import { useEffect, useRef, useState } from "react";

export interface DelayedLoadingOptions {
  /** Wait before showing the loading indicator so fast loads never flash. Defaults to 250ms. */
  delayMs?: number;
  /** Once shown, keep the indicator visible at least this long to prevent strobing. Defaults to 350ms. */
  minDwellMs?: number;
}

const DEFAULT_DELAY_MS = 250;
const DEFAULT_MIN_DWELL_MS = 350;

/**
 * Prevents loading-indicator "strobe flashes" on fast responses:
 * - Waits `delayMs` before revealing the loader (if loading finishes sooner, it never appears).
 * - Once visible, holds the loader for at least `minDwellMs` so it never flickers on and off.
 */
export function useDelayedLoading(isLoading: boolean, options?: DelayedLoadingOptions): boolean {
  const delayMs = options?.delayMs ?? DEFAULT_DELAY_MS;
  const minDwellMs = options?.minDwellMs ?? DEFAULT_MIN_DWELL_MS;

  const [visible, setVisible] = useState(false);
  const shownAtRef = useRef<number | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearShowTimer = () => {
      if (showTimerRef.current !== null) {
        clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };
    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    if (isLoading) {
      clearHideTimer();
      if (shownAtRef.current !== null) {
        return;
      }
      if (delayMs <= 0) {
        shownAtRef.current = Date.now();
        setVisible(true);
        return;
      }
      clearShowTimer();
      showTimerRef.current = setTimeout(() => {
        showTimerRef.current = null;
        shownAtRef.current = Date.now();
        setVisible(true);
      }, delayMs);
      return;
    }

    clearShowTimer();
    if (shownAtRef.current === null) {
      return;
    }

    const elapsed = Date.now() - shownAtRef.current;
    const remaining = minDwellMs - elapsed;
    if (remaining <= 0) {
      shownAtRef.current = null;
      setVisible(false);
      return;
    }

    clearHideTimer();
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      shownAtRef.current = null;
      setVisible(false);
    }, remaining);
  }, [delayMs, isLoading, minDwellMs]);

  useEffect(() => {
    return () => {
      if (showTimerRef.current !== null) clearTimeout(showTimerRef.current);
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    };
  }, []);

  return visible;
}
