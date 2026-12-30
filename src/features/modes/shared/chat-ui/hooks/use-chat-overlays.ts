import { useCallback, useEffect, useRef, useState } from "react";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../../../../shared/lib/discovery-navigation";
import { useChatStore } from "../../../../../shared/stores/chat.store";

const DISCOVERY_REVEAL_TIMEOUT_MS = 1000;
const SETUP_IDLE_TIMEOUT_MS = 350;
const SETUP_FALLBACK_DELAY_MS = 48;

const SETTINGS_SECTION_DESTINATIONS: Record<string, string | null> = {
  "chat-settings": null,
  "chat-settings-prompt-preset": "chat-settings-prompt-preset",
  "chat-settings-continuity": "chat-settings-continuity",
  "chat-settings-agents": "chat-settings-agents",
  "chat-settings-workflow-profile": "chat-settings-workflow-profile",
  "roleplay-context": "chat-settings-continuity",
};

type WindowWithIdleCallback = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export function useChatOverlays(activeChatId: string | null) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [spriteArrangeMode, setSpriteArrangeMode] = useState(false);
  const [newChatSetupChatId, setNewChatSetupChatId] = useState<string | null>(null);
  const [pendingDiscoverySection, setPendingDiscoverySection] = useState<string | null>(null);

  const newChatSetupIntent = useChatStore((state) => state.newChatSetupIntent);
  const shouldOpenSettings = useChatStore((state) => state.shouldOpenSettings);
  const shouldOpenWizard = useChatStore((state) => state.shouldOpenWizard);

  const cancelPendingSetupRef = useRef<(() => void) | null>(null);

  const cancelPendingSetup = useCallback(() => {
    const cancel = cancelPendingSetupRef.current;
    cancelPendingSetupRef.current = null;
    cancel?.();
  }, []);

  // Reset per-chat overlay state whenever the active chat changes.
  useEffect(() => {
    cancelPendingSetup();
    setSpriteArrangeMode(false);
    setNewChatSetupChatId(null);
    setWizardOpen(false);
    setPendingDiscoverySection(null);
  }, [activeChatId, cancelPendingSetup]);

  // Cancel any deferred setup schedule on unmount.
  useEffect(() => cancelPendingSetup, [cancelPendingSetup]);

  // Handle discovery navigation events targeting Chat Settings sections.
  useEffect(() => {
    function handleDiscoveryEvent(event: Event) {
      const detail = (event as CustomEvent<DiscoveryAppEventDetail | undefined>).detail;
      if (!detail || detail.type !== "open-chat-destination") return;
      if (!Object.prototype.hasOwnProperty.call(SETTINGS_SECTION_DESTINATIONS, detail.destination)) return;

      cancelPendingSetup();
      setNewChatSetupChatId(null);
      setWizardOpen(false);
      setSettingsOpen(true);
      setPendingDiscoverySection(SETTINGS_SECTION_DESTINATIONS[detail.destination] ?? null);
    }

    window.addEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
    return () => window.removeEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
  }, [cancelPendingSetup]);

  // Scroll the requested settings section into view once the lazy drawer renders it.
  useEffect(() => {
    if (!settingsOpen || !pendingDiscoverySection) return;

    const revealSection = () => {
      const element = document.getElementById(pendingDiscoverySection);
      if (!element) return false;
      element.scrollIntoView({ block: "start", behavior: "smooth" });
      return true;
    };

    if (revealSection()) return;

    let timeoutId: number | null = null;
    const observer = new MutationObserver(() => {
      if (revealSection()) {
        observer.disconnect();
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    timeoutId = window.setTimeout(() => {
      timeoutId = null;
      observer.disconnect();
    }, DISCOVERY_REVEAL_TIMEOUT_MS);

    return () => {
      observer.disconnect();
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [settingsOpen, pendingDiscoverySection]);

  // Defer opening fresh-chat setup overlays until the transcript frame settles.
  useEffect(() => {
    if (!activeChatId) return;

    const store = useChatStore.getState();
    let pending: { openSettings: boolean; openWizard: boolean; shortcutMode: boolean } | null = null;

    if (newChatSetupIntent?.chatId === activeChatId) {
      const consumed = store.consumeNewChatSetupIntent(activeChatId);
      if (consumed) {
        pending = {
          openSettings: consumed.openSettings,
          openWizard: consumed.openWizard,
          shortcutMode: consumed.shortcutMode,
        };
      }
    } else if (!newChatSetupIntent && (shouldOpenSettings || shouldOpenWizard)) {
      const shortcutMode = store.shouldOpenWizardInShortcutMode;
      pending = {
        openSettings: shouldOpenSettings,
        openWizard: shouldOpenWizard,
        shortcutMode,
      };
      store.setShouldOpenSettings(false);
      store.setShouldOpenWizard(false);
      store.setShouldOpenWizardInShortcutMode(false);
    }

    if (!pending) return;

    cancelPendingSetup();
    if (pending.openWizard) {
      setNewChatSetupChatId(activeChatId);
    }

    let cancelled = false;
    let frameId: number | null = null;
    let idleId: number | null = null;
    let timeoutId: number | null = null;
    const win = window as WindowWithIdleCallback;

    const cleanup = () => {
      cancelled = true;
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      if (idleId !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleId);
        idleId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    cancelPendingSetupRef.current = cleanup;

    const openDeferred = () => {
      if (cancelled) return;
      if (cancelPendingSetupRef.current === cleanup) {
        cancelPendingSetupRef.current = null;
      }
      if (pending.openWizard) {
        if (pending.shortcutMode) {
          useChatStore.getState().setShouldOpenWizardInShortcutMode(true);
        }
        setSettingsOpen(false);
        setPendingDiscoverySection(null);
        setWizardOpen(true);
      } else if (pending.openSettings) {
        setSettingsOpen(true);
      }
    };

    frameId = window.requestAnimationFrame(() => {
      frameId = null;
      if (cancelled) return;
      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(
          () => {
            idleId = null;
            openDeferred();
          },
          { timeout: SETUP_IDLE_TIMEOUT_MS },
        );
      } else {
        timeoutId = window.setTimeout(() => {
          timeoutId = null;
          openDeferred();
        }, SETUP_FALLBACK_DELAY_MS);
      }
    });
  }, [activeChatId, cancelPendingSetup, newChatSetupIntent, shouldOpenSettings, shouldOpenWizard]);

  const openSettings = useCallback(() => {
    cancelPendingSetup();
    setNewChatSetupChatId(null);
    const store = useChatStore.getState();
    if (activeChatId && store.newChatSetupIntent?.chatId === activeChatId) {
      store.consumeNewChatSetupIntent(activeChatId);
    }
    setWizardOpen(false);
    setSettingsOpen(true);
  }, [activeChatId, cancelPendingSetup]);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setPendingDiscoverySection(null);
  }, []);

  const openFiles = useCallback(() => setFilesOpen(true), []);
  const closeFiles = useCallback(() => setFilesOpen(false), []);
  const openGallery = useCallback(() => setGalleryOpen(true), []);
  const closeGallery = useCallback(() => setGalleryOpen(false), []);
  const toggleSpriteArrange = useCallback(() => setSpriteArrangeMode((current) => !current), []);
  const clearNewChatSetup = useCallback(() => setNewChatSetupChatId(null), []);

  const finishWizard = useCallback(() => {
    cancelPendingSetup();
    setWizardOpen(false);
    setNewChatSetupChatId(null);
  }, [cancelPendingSetup]);

  const resumeSetup = useCallback(() => {
    cancelPendingSetup();
    setSettingsOpen(false);
    setPendingDiscoverySection(null);
    setWizardOpen(true);
  }, [cancelPendingSetup]);

  return {
    settingsOpen,
    filesOpen,
    galleryOpen,
    wizardOpen,
    spriteArrangeMode,
    newChatSetupChatId,
    pendingDiscoverySection,
    setWizardOpen,
    clearNewChatSetup,
    finishWizard,
    resumeSetup,
    openSettings,
    openFiles,
    openGallery,
    closeSettings,
    closeFiles,
    closeGallery,
    toggleSpriteArrange,
  };
}
