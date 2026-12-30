import { useEffect } from "react";
import { useUIStore } from "../stores/ui.store";

const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

export function useIdleDetection(): void {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let lastActivityAt = Date.now();

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const scheduleIdleTimer = () => {
      clearIdleTimer();
      if (useUIStore.getState().userStatusManual === "dnd") return;
      const elapsed = Date.now() - lastActivityAt;
      const remaining = Math.max(0, IDLE_TIMEOUT_MS - elapsed);
      idleTimer = setTimeout(() => {
        idleTimer = null;
        const state = useUIStore.getState();
        if (state.userStatusManual === "dnd") {
          state.setUserStatus("dnd");
          return;
        }
        state.setUserStatus("idle");
      }, remaining);
    };

    const markActive = () => {
      const state = useUIStore.getState();
      if (state.userStatusManual === "dnd") {
        clearIdleTimer();
        state.setUserStatus("dnd");
        return;
      }
      lastActivityAt = Date.now();
      state.setUserStatus("active");
      scheduleIdleTimer();
    };

    const handleActivity = () => {
      markActive();
    };

    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        markActive();
      }
    };

    const handleBlur = () => {
      if (useUIStore.getState().userStatusManual === "dnd") {
        clearIdleTimer();
        return;
      }
      scheduleIdleTimer();
    };

    const handleVisibilityChange = () => {
      const state = useUIStore.getState();
      if (state.userStatusManual === "dnd") {
        clearIdleTimer();
        state.setUserStatus("dnd");
        return;
      }
      if (document.visibilityState === "visible") {
        markActive();
      } else {
        scheduleIdleTimer();
      }
    };

    const initial = useUIStore.getState();
    if (initial.userStatusManual === "dnd") {
      initial.setUserStatus("dnd");
    } else if (document.visibilityState === "visible") {
      markActive();
    } else {
      scheduleIdleTimer();
    }

    const unsubscribe = useUIStore.subscribe((state, prev) => {
      if (state.userStatusManual === prev.userStatusManual) return;
      if (state.userStatusManual === "dnd") {
        clearIdleTimer();
        state.setUserStatus("dnd");
      } else {
        markActive();
      }
    });

    const passiveOptions: AddEventListenerOptions = { passive: true };
    const scrollOptions: AddEventListenerOptions = { capture: true, passive: true };

    window.addEventListener("pointerdown", handleActivity, passiveOptions);
    window.addEventListener("keydown", handleActivity, passiveOptions);
    window.addEventListener("touchstart", handleActivity, passiveOptions);
    window.addEventListener("wheel", handleActivity, passiveOptions);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("scroll", handleActivity, scrollOptions);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearIdleTimer();
      unsubscribe();
      window.removeEventListener("pointerdown", handleActivity, passiveOptions);
      window.removeEventListener("keydown", handleActivity, passiveOptions);
      window.removeEventListener("touchstart", handleActivity, passiveOptions);
      window.removeEventListener("wheel", handleActivity, passiveOptions);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("scroll", handleActivity, scrollOptions);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);
}
