import { HelpCircle, Loader2 } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { MUSIC_DJ_MINI_PLAYER_MODULE_ID } from "../../engine/contracts/constants/core-modules";
import type { DekiMessage } from "../../engine/deki/deki-entry";
import type { DekiSession } from "../../engine/deki/deki-history";
import {
  subscribeAutomaticMemoryCaptureCompletions,
  subscribeAutomaticMemoryCaptureStatuses,
} from "../../engine/generation/automatic-memory-capture-events";
import { useClearAutonomousUnread } from "../../features/catalog/chats/autonomous-unread";
import { chatKeys, useChatSummaries } from "../../features/catalog/chats/sidebar";
import { useLocalNotificationNavigation } from "../../features/shell/actions/chat-navigation";
import { useIsCoreModuleEnabled } from "../../features/shell/plugins/shell";
import { onDesktopWindowCloseRequested } from "../../shared/api/window-controls-api";
import { TopBarActionsProvider } from "../../shared/components/mobile-shell-actions";
import { ImagePromptReviewHost } from "../../shared/components/ui/ImagePromptReviewHost";
import { useEscapeOverlay } from "../../shared/hooks/use-escape-overlay";
import { useIdleDetection } from "../../shared/hooks/use-idle-detection";
import { usePageActivity } from "../../shared/hooks/use-page-activity";
import {
  hasPendingAppCloseWork,
  registerBrowserBeforeUnloadGuard,
  registerEditorDirtyAppCloseGuard,
  registerEphemeralAttachmentDraftAppCloseGuard,
  requestGuardedAppClose,
} from "../../shared/lib/app-close-guard";
import { parseChatMetadata } from "../../shared/lib/chat-display";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../shared/lib/discovery-navigation";
import { listenDraftPersistenceFailures } from "../../shared/lib/draft-persistence-events";
import { toUserMessage } from "../../shared/lib/error-message";
import { HELP_REQUEST_EVENT } from "../../shared/lib/help-events";
import { markPerformanceMilestoneOnce } from "../../shared/lib/performance-diagnostics";
import { cn } from "../../shared/lib/utils";
import { watchVisualViewportHeightVar } from "../../shared/lib/visual-viewport";
import { useChatStore } from "../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../shared/stores/setup-journey.store";
import {
  getTrackerPanelWidthForProfile,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUIStore,
} from "../../shared/stores/ui.store";
import { AutomaticMemoryMaintenanceStartup } from "../startup/AutomaticMemoryMaintenanceStartup";
import { LiveStorageSync } from "../startup/LiveStorageSync";
import { PhoneNotificationsStartup } from "../startup/PhoneNotificationsStartup";
import { autonomousUnreadClearKey } from "./app-shell-autonomous-unread";
import {
  discoveryActionReplacesCenterSurface,
  getAppShellCenterSurfaceState,
  getAutomaticMemoryCaptureToast,
  getSetupJourneyHost,
  shouldBeginSetupJourney,
} from "./app-shell-center-surfaces";
import { subscribeContinuityDirectorRefreshCacheInvalidation } from "./app-shell-continuity-director";
import { getDekiSessionSelectAction } from "./app-shell-deki-session";
import { dekiSessionsApi } from "./app-shell-deki-sessions";
import {
  closeDiscoverHistory,
  useCloseDiscoverWhenChatOpens,
  useDiscoverHistoryLifecycle,
} from "./app-shell-discover-history";
import {
  getAppShellLeftSidebarState,
  setAppShellLeftSidebarPanel,
  shouldCloseFirstRunPhoneDrawer,
  type AppShellLeftSidebarPanel,
} from "./app-shell-left-sidebar";
import {
  showLorebookKeeperReviewsForOpenedChat,
  subscribeLorebookKeeperSettlementEffects,
} from "./app-shell-lorebook-keeper";
import {
  showCardEvolutionReviewsForOpenedChat,
  subscribePostReplyRecoveryEffects,
} from "./app-shell-post-reply-recoveries";
import {
  getAppShellSideLayout,
  getColumnContent,
  shouldAutoCloseSidePanel,
  type AppShellColumnContent,
} from "./app-shell-side-layout";
import { isTrackerPanelAvailableForChatMode } from "./app-shell-tracker-panel";
import { AppFindOverlay } from "./AppFindOverlay";
import { ChatSidebar, type ChatSidebarTab } from "./chat-sidebar";
import { ColumnCollapseButton } from "./ColumnCollapseButton";
import { getDetailRouteView } from "./detail-route-registry";
import { requestIdleWork } from "./idle-work";
import { MobileTabBar } from "./MobileTabBar";
import { loadModeSurface } from "./mode-surface-loader";
import { NavRail } from "./NavRail";
import { preloadRightPanelPanel } from "./right-panel-loaders";
import { shouldUseLowPowerShellMode, syncShellRootAttributes } from "./shell-performance";
import { TopBar } from "./TopBar";
import { UserStatusBar } from "./UserStatusBar";
import { useStartNewChat } from "./useStartNewChat";
import { WindowTitleBar } from "./WindowTitleBar";

const ModeSurface = lazy(loadModeSurface);
const BackgroundAutonomousPollingHost = lazy(() =>
  import("../../features/modes/conversation/background-autonomous").then((m) => ({
    default: m.BackgroundAutonomousPollingHost,
  })),
);
const DiscoverPanel = lazy(() =>
  import("../../features/shell/discovery/shell").then((m) => ({ default: m.DiscoverPanel })),
);
const BotBrowserView = lazy(() =>
  import("../../features/shell/bot-browser/shell").then((m) => ({ default: m.BotBrowserView })),
);
const RightPanel = lazy(() => import("./RightPanel").then((m) => ({ default: m.RightPanel })));
const TrackerDataSidebar = lazy(() =>
  import("../../features/runtime/tracker/shell").then((m) => ({ default: m.TrackerDataSidebar })),
);
const OnboardingTutorial = lazy(() =>
  import("../../features/shell/onboarding/shell").then((m) => ({ default: m.OnboardingTutorial })),
);
const SetupReadinessJourney = lazy(() =>
  import("../../features/shell/onboarding/shell").then((m) => ({ default: m.SetupReadinessJourney })),
);
const DekiSidebar = lazy(() => import("./DekiSidebar").then((m) => ({ default: m.DekiSidebar })));
const DekiSurface = lazy(() => import("../../features/shell/deki/shell").then((m) => ({ default: m.DekiSurface })));
const ChatNotificationBubbles = lazy(() =>
  import("../../features/shell/notifications/shell").then((m) => ({ default: m.ChatNotificationBubbles })),
);
const AgentDebugPanel = lazy(() =>
  import("../../features/catalog/agents/debug-shell").then((m) => ({ default: m.AgentDebugPanel })),
);
const MusicFloatingWidget = lazy(() =>
  import("../../features/shell/music/shell").then((m) => ({ default: m.MusicFloatingWidget })),
);
const MusicToolbarPlayer = lazy(() =>
  import("../../features/shell/music/shell").then((m) => ({ default: m.MusicToolbarPlayer })),
);

const MOBILE_BREAKPOINT_PX = 768;
const MOBILE_PANEL_HISTORY_TOKEN = "__marinaraMobilePanel";
const CENTER_COMPACT_ENTER_PX = 560;
const CENTER_COMPACT_HYSTERESIS_PX = 80;
const RESIZE_STEP_PX = 16;
const RESIZE_STEP_SHIFT_PX = 48;
const TRACKER_EDGE_GAP_PX = 12;
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute("inert") && element.offsetParent !== null,
  );
}

function setElementInert(element: HTMLElement | null, inert: boolean) {
  if (!element) return;
  if (inert) {
    element.setAttribute("inert", "");
    element.setAttribute("aria-hidden", "true");
  } else {
    element.removeAttribute("inert");
    element.removeAttribute("aria-hidden");
  }
}

function readPondRailWidthPx(): number {
  if (typeof window === "undefined") return 46;
  const rootFontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue("--pond-rail-width").trim();
  if (!raw) return Math.round(2.875 * rootFontSize);
  if (raw.endsWith("rem")) return Math.round((Number.parseFloat(raw) || 2.875) * rootFontSize);
  if (raw.endsWith("px")) return Math.round(Number.parseFloat(raw) || 46);
  return Math.round(2.875 * rootFontSize);
}

function ShellSurfaceFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-medium text-[var(--muted-foreground)] shadow-sm">
        <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden />
        <span>Loading...</span>
      </div>
    </div>
  );
}

function MountOnceWhenOpened({ open, children, label }: { open: boolean; children: ReactNode; label: string }) {
  const [everOpened, setEverOpened] = useState(open);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setEverOpened(true);
  }, [open]);

  useEffect(() => {
    setElementInert(hostRef.current, !open);
  }, [everOpened, open]);

  if (!everOpened) return null;

  return (
    <div
      ref={hostRef}
      data-overlay-surface={label}
      className={cn(
        "absolute inset-0 flex min-h-0 flex-col bg-[var(--background)] transition-opacity duration-150",
        open ? "z-20 opacity-100" : "pointer-events-none z-10 opacity-0",
      )}
    >
      <Suspense fallback={<ShellSurfaceFallback />}>{children}</Suspense>
    </div>
  );
}

type MobileOverlayKind = "tools-sheet" | "right-panel" | "tracker" | "chats" | "deki" | null;

interface DesktopTrackerLayout {
  top: number;
  maxHeight: number;
  sideOffset: number;
  width: number;
  hudClearPx: number;
  chatAvoidPx: number;
}

export function AppShell() {
  const queryClient = useQueryClient();
  const startNewChat = useStartNewChat();

  // ── Stores ──
  const sidebarOpen = useUIStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const sidebarWidth = useUIStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUIStore((s) => s.setSidebarWidth);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelWidth = useUIStore((s) => s.rightPanelWidth);
  const setRightPanelWidth = useUIStore((s) => s.setRightPanelWidth);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);
  const visualTheme = useUIStore((s) => s.visualTheme);
  const debugMode = useUIStore((s) => s.debugMode);
  const { data: musicPlayerModuleEnabled } = useIsCoreModuleEnabled(MUSIC_DJ_MINI_PLAYER_MODULE_ID);
  const onboardingTourOpen = useUIStore((s) => s.onboardingTourOpen);
  const trackerPanelEnabled = useUIStore((s) => s.trackerPanelEnabled);
  const trackerPanelOpen = useUIStore((s) => s.trackerPanelOpen);
  const setTrackerPanelOpen = useUIStore((s) => s.setTrackerPanelOpen);
  const trackerPanelSide = useUIStore((s) => s.trackerPanelSide);
  const trackerPanelSizeProfile = useUIStore((s) => s.trackerPanelSizeProfile);
  const setCenterCompact = useUIStore((s) => s.setCenterCompact);
  const botBrowserOpen = useUIStore((s) => s.botBrowserOpen);
  const characterDetailId = useUIStore((s) => s.characterDetailId);
  const characterLibraryOpen = useUIStore((s) => s.characterLibraryOpen);
  const lorebookDetailId = useUIStore((s) => s.lorebookDetailId);
  const presetDetailId = useUIStore((s) => s.presetDetailId);
  const connectionDetailId = useUIStore((s) => s.connectionDetailId);
  const agentDetailId = useUIStore((s) => s.agentDetailId);
  const toolDetailId = useUIStore((s) => s.toolDetailId);
  const personaDetailId = useUIStore((s) => s.personaDetailId);
  const regexDetailId = useUIStore((s) => s.regexDetailId);

  const activeChatId = useChatStore((s) => s.activeChatId);
  const activeChat = useChatStore((s) => s.activeChat);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const pendingNewChatMode = useChatStore((s) => s.pendingNewChatMode);
  const setPendingNewChatMode = useChatStore((s) => s.setPendingNewChatMode);
  const unreadCounts = useChatStore((s) => s.unreadCounts);
  const chatNotifications = useChatStore((s) => s.chatNotifications);
  const clearLocalUnread = useChatStore((s) => s.clearUnread);
  const setupJourneyIntent = useSetupJourneyStore((s) => s.intent);

  const { data: chatSummaries } = useChatSummaries();
  const clearAutonomousUnread = useClearAutonomousUnread();

  // ── Startup & presence hooks ──
  useLocalNotificationNavigation();
  useIdleDetection();
  const isPageActive = usePageActivity();

  // ── Viewport & layout state ──
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < MOBILE_BREAKPOINT_PX : false,
  );
  const [leftSidebarPanel, setLeftSidebarPanelState] = useState<AppShellLeftSidebarPanel>(() =>
    sidebarOpen ? "chats" : null,
  );
  const [chatSidebarTab, setChatSidebarTab] = useState<ChatSidebarTab>("conversation");
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [backgroundAutonomousPollingReady, setBackgroundAutonomousPollingReady] = useState(false);
  const [lowPowerShellMode, setLowPowerShellMode] = useState(() =>
    typeof window !== "undefined"
      ? shouldUseLowPowerShellMode({ hostname: window.location.hostname, updateSlow: false })
      : false,
  );

  // ── Deki-senpai state (loaded lazily once used) ──
  const [dekiOpen, setDekiOpen] = useState(false);
  const [dekiUsed, setDekiUsed] = useState(false);
  const [dekiSessions, setDekiSessions] = useState<DekiSession[]>([]);
  const [activeDekiSessionId, setActiveDekiSessionId] = useState<string | null>(null);
  const [dekiLoading, setDekiLoading] = useState(false);
  const [dekiError, setDekiError] = useState<string | null>(null);
  const [creatingDekiSession, setCreatingDekiSession] = useState(false);
  const [deletingDekiSessionId, setDeletingDekiSessionId] = useState<string | null>(null);
  const [unreadDekiSessionIds, setUnreadDekiSessionIds] = useState<Set<string>>(() => new Set());
  const pendingDekiSessionIdRef = useRef<string | null>(null);
  const dekiOpenRef = useRef(dekiOpen);
  dekiOpenRef.current = dekiOpen;
  const activeDekiSessionIdRef = useRef(activeDekiSessionId);
  activeDekiSessionIdRef.current = activeDekiSessionId;

  // ── Refs for DOM, focus, resizing, and folded Pond column ──
  const chromeHeaderRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const mainSurfaceWrapperRef = useRef<HTMLDivElement>(null);
  const toolsSheetRef = useRef<HTMLDivElement>(null);
  const chatSidebarMobileRef = useRef<HTMLDivElement>(null);
  const dekiSidebarMobileRef = useRef<HTMLDivElement>(null);
  const trackerSidebarMobileRef = useRef<HTMLDivElement>(null);
  const rightPanelMobileRef = useRef<HTMLDivElement>(null);
  const foldedColumnRef = useRef<AppShellColumnContent | null>(null);
  const firstRunDrawerEvaluatedRef = useRef(false);
  const lastAutonomousClearKeyRef = useRef<string | null>(null);
  const previousMobileFocusRef = useRef<HTMLElement | null>(null);
  const mobileHistoryPushedRef = useRef(false);
  const mobileOverlayRef = useRef<MobileOverlayKind>(null);
  const [hasFoldedColumn, setHasFoldedColumn] = useState(false);

  // ── Left sidebar panel setter synced with UI store ──
  const applyLeftSidebarPanel = useCallback(
    (requestedPanel: AppShellLeftSidebarPanel) => {
      if (requestedPanel === "deki") {
        setDekiUsed(true);
      }
      setAppShellLeftSidebarPanel(requestedPanel, {
        setChatSidebarOpen: setSidebarOpen,
        setPanel: setLeftSidebarPanelState,
      });
    },
    [setSidebarOpen],
  );

  // Keep local panel synced when external code toggles `sidebarOpen` (e.g., onboarding tour)
  useEffect(() => {
    setLeftSidebarPanelState((current) => {
      if (sidebarOpen && current !== "chats") return "chats";
      if (!sidebarOpen && current === "chats") return null;
      return current;
    });
  }, [sidebarOpen]);

  // ── Derived layout & surfaces ──
  const showNavRail = !isMobile && visualTheme === "pond";
  const sideLayout = useMemo(
    () =>
      getAppShellSideLayout({
        showNavRail,
        rightPanelOpen,
        rightPanel,
        leftSidebarPanel,
      }),
    [leftSidebarPanel, rightPanel, rightPanelOpen, showNavRail],
  );

  const leftSidebarState = useMemo(
    () => getAppShellLeftSidebarState({ requestedPanel: leftSidebarPanel }),
    [leftSidebarPanel],
  );

  const detailView = useMemo(
    () =>
      getDetailRouteView({
        characterDetailId,
        characterLibraryOpen,
        lorebookDetailId,
        presetDetailId,
        connectionDetailId,
        agentDetailId,
        toolDetailId,
        personaDetailId,
        regexDetailId,
      }),
    [
      agentDetailId,
      characterDetailId,
      characterLibraryOpen,
      connectionDetailId,
      lorebookDetailId,
      personaDetailId,
      presetDetailId,
      regexDetailId,
      toolDetailId,
    ],
  );
  const detailViewOpen = detailView !== null;

  const centerSurfaces = useMemo(
    () =>
      getAppShellCenterSurfaceState({
        botBrowserOpen,
        rightPanelOpen: sideLayout.pageReplacedBySidePanel,
        detailViewOpen,
        dekiOpen,
        activeDekiSessionId,
        discoverOpen,
      }),
    [activeDekiSessionId, botBrowserOpen, dekiOpen, detailViewOpen, discoverOpen, sideLayout.pageReplacedBySidePanel],
  );

  const resolvedChatSummary = useMemo(
    () => (activeChatId ? (chatSummaries?.find((chat) => chat.id === activeChatId) ?? null) : null),
    [activeChatId, chatSummaries],
  );
  const resolvedChat = activeChat?.id === activeChatId ? activeChat : resolvedChatSummary;
  const trackerAvailable =
    Boolean(activeChatId) &&
    trackerPanelEnabled &&
    centerSurfaces.mainSurfaceVisible &&
    !detailViewOpen &&
    isTrackerPanelAvailableForChatMode(resolvedChat?.mode);
  const trackerPanelVisible = trackerAvailable && trackerPanelOpen;

  const setupJourneyHost = useMemo(
    () =>
      getSetupJourneyHost({
        activeChatId,
        detailViewOpen,
        connectionEditorOpen: Boolean(connectionDetailId),
        mainSurfaceVisible: centerSurfaces.mainSurfaceVisible,
      }),
    [activeChatId, centerSurfaces.mainSurfaceVisible, connectionDetailId, detailViewOpen],
  );
  const hasActiveSetupJourney = Boolean(setupJourneyIntent && !setupJourneyIntent.completed);

  // Track last shown Pond column content so unfolding restores it
  useEffect(() => {
    if (!showNavRail) {
      foldedColumnRef.current = null;
      setHasFoldedColumn(false);
      return;
    }
    const content = getColumnContent(sideLayout, rightPanel, leftSidebarPanel);
    if (content) {
      foldedColumnRef.current = content;
      setHasFoldedColumn(false);
    }
  }, [leftSidebarPanel, rightPanel, showNavRail, sideLayout]);

  const foldLeftColumn = useCallback(() => {
    const content = getColumnContent(sideLayout, rightPanel, leftSidebarPanel);
    if (content) {
      foldedColumnRef.current = content;
      setHasFoldedColumn(true);
    }
    if (sideLayout.columnPanelOpen) {
      closeRightPanel();
    }
    if (leftSidebarPanel !== null) {
      applyLeftSidebarPanel(null);
    }
  }, [applyLeftSidebarPanel, closeRightPanel, leftSidebarPanel, rightPanel, sideLayout]);

  const unfoldLeftColumn = useCallback(() => {
    const target = foldedColumnRef.current ?? { list: "chats" as const };
    setHasFoldedColumn(false);
    if ("panel" in target) {
      preloadRightPanelPanel(target.panel);
      openRightPanel(target.panel);
      return;
    }
    applyLeftSidebarPanel(target.list);
  }, [applyLeftSidebarPanel, openRightPanel]);

  // ── Discover open / close & history lifecycle ──
  const openDiscover = useCallback(() => {
    setToolsSheetOpen(false);
    setDekiOpen(false);
    closeAllDetails();
    setDiscoverOpen(true);
  }, [closeAllDetails]);

  const closeDiscover = useCallback(() => {
    setDiscoverOpen(false);
    if (typeof window !== "undefined") {
      closeDiscoverHistory(window.history, window.location.href);
    }
  }, []);

  const toggleDiscover = useCallback(() => {
    if (discoverOpen) {
      closeDiscover();
    } else {
      openDiscover();
    }
  }, [closeDiscover, discoverOpen, openDiscover]);

  const handleDiscoverPopState = useCallback(() => {
    setDiscoverOpen(false);
  }, []);

  useDiscoverHistoryLifecycle(discoverOpen, handleDiscoverPopState);
  useCloseDiscoverWhenChatOpens(activeChatId, closeDiscover);

  // ── Deki sessions lazy loading & actions ──
  const loadDekiSessions = useCallback(async () => {
    setDekiLoading(true);
    setDekiError(null);
    try {
      const state = await dekiSessionsApi.list();
      setDekiSessions(state.sessions);
      setActiveDekiSessionId(state.activeSessionId || state.sessions[0]?.id || null);
    } catch (error) {
      setDekiError(toUserMessage(error, "dekiHistoryLoad"));
    } finally {
      setDekiLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!dekiUsed) return;
    void loadDekiSessions();
  }, [dekiUsed, loadDekiSessions]);

  const clearDekiUnread = useCallback((sessionId: string | null) => {
    if (!sessionId) return;
    setUnreadDekiSessionIds((current) => {
      if (!current.has(sessionId)) return current;
      const next = new Set(current);
      next.delete(sessionId);
      return next;
    });
  }, []);

  const handleSelectDekiSession = useCallback(
    async (sessionId: string) => {
      const action = getDekiSessionSelectAction({
        sessionId,
        activeSessionId: activeDekiSessionIdRef.current,
        dekiOpen: dekiOpenRef.current,
        pendingSessionId: pendingDekiSessionIdRef.current,
      });
      if (action === "ignore-pending") return;

      setDekiUsed(true);
      closeDiscover();
      closeAllDetails();
      if (!showNavRail) {
        closeRightPanel();
      }
      clearDekiUnread(sessionId);

      if (action === "open-active") {
        setDekiOpen(true);
        return;
      }

      pendingDekiSessionIdRef.current = sessionId;
      setActiveDekiSessionId(sessionId);
      setDekiOpen(true);
      try {
        const state = await dekiSessionsApi.select(sessionId);
        setDekiSessions(state.sessions);
        setActiveDekiSessionId(state.activeSessionId || sessionId);
      } catch (error) {
        toast.error(toUserMessage(error, "dekiHistoryLoad"));
      } finally {
        if (pendingDekiSessionIdRef.current === sessionId) {
          pendingDekiSessionIdRef.current = null;
        }
      }
    },
    [clearDekiUnread, closeAllDetails, closeDiscover, closeRightPanel, showNavRail],
  );

  const handleCreateDekiSession = useCallback(async () => {
    setDekiUsed(true);
    setCreatingDekiSession(true);
    try {
      const state = await dekiSessionsApi.create();
      setDekiSessions(state.sessions);
      setActiveDekiSessionId(state.activeSessionId || state.sessions[0]?.id || null);
      closeDiscover();
      closeAllDetails();
      if (!showNavRail) {
        closeRightPanel();
      }
      setDekiOpen(true);
    } catch (error) {
      toast.error(toUserMessage(error, "createDekiChat"));
    } finally {
      setCreatingDekiSession(false);
    }
  }, [closeAllDetails, closeDiscover, closeRightPanel, showNavRail]);

  const handleDeleteDekiSession = useCallback(async (sessionId: string) => {
    setDeletingDekiSessionId(sessionId);
    try {
      const state = await dekiSessionsApi.delete(sessionId);
      setDekiSessions(state.sessions);
      setActiveDekiSessionId(state.activeSessionId || state.sessions[0]?.id || null);
      setUnreadDekiSessionIds((current) => {
        if (!current.has(sessionId)) return current;
        const next = new Set(current);
        next.delete(sessionId);
        return next;
      });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Could not delete that Deki chat. Try again." }));
    } finally {
      setDeletingDekiSessionId(null);
    }
  }, []);

  const handleDeleteDekiSessions = useCallback(async (sessionIds: readonly string[]) => {
    if (sessionIds.length === 0) return;
    try {
      const state = await dekiSessionsApi.deleteMany(sessionIds);
      setDekiSessions(state.sessions);
      setActiveDekiSessionId(state.activeSessionId || state.sessions[0]?.id || null);
      setUnreadDekiSessionIds((current) => {
        const next = new Set(current);
        for (const id of sessionIds) next.delete(id);
        return next;
      });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Could not delete those Deki chats. Try again." }));
    }
  }, []);

  const handleDekiAssistantMessagePersisted = useCallback((_assistant: DekiMessage, sessionId: string | null) => {
    if (!sessionId) return;
    const viewingSession = dekiOpenRef.current && activeDekiSessionIdRef.current === sessionId;
    if (!viewingSession) {
      setUnreadDekiSessionIds((current) => {
        if (current.has(sessionId)) return current;
        const next = new Set(current);
        next.add(sessionId);
        return next;
      });
    }
  }, []);

  const handleOpenDeki = useCallback(() => {
    setDekiUsed(true);
    closeDiscover();
    closeAllDetails();
    if (!showNavRail) {
      closeRightPanel();
    }
    setDekiOpen(true);
    applyLeftSidebarPanel("deki");
    if (activeDekiSessionIdRef.current) {
      clearDekiUnread(activeDekiSessionIdRef.current);
    }
  }, [applyLeftSidebarPanel, clearDekiUnread, closeAllDetails, closeDiscover, closeRightPanel, showNavRail]);

  const handleGoHome = useCallback(() => {
    setDekiOpen(false);
    closeDiscover();
    setToolsSheetOpen(false);
    setTrackerPanelOpen(false);
  }, [closeDiscover, setTrackerPanelOpen]);

  const handleOpenHelp = useCallback(() => {
    preloadRightPanelPanel("help");
    setToolsSheetOpen(false);
    if (isMobile) {
      applyLeftSidebarPanel(null);
    }
    openRightPanel("help");
  }, [applyLeftSidebarPanel, isMobile, openRightPanel]);

  // ── Boot milestone, visual viewport, idle preloads, root attributes ──
  useEffect(() => {
    markPerformanceMilestoneOnce("shell.ready");
  }, []);

  useEffect(() => watchVisualViewportHeightVar(document.documentElement, window), []);

  useEffect(() => {
    return requestIdleWork(() => {
      void import("./RightPanel");
      setBackgroundAutonomousPollingReady(true);
    });
  }, []);

  useEffect(() => {
    syncShellRootAttributes(document.documentElement, { isPageActive, lowPowerShellMode });
  }, [isPageActive, lowPowerShellMode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const checkViewport = () => {
      const mobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
      setIsMobile(mobile);
      setLowPowerShellMode(shouldUseLowPowerShellMode({ hostname: window.location.hostname, updateSlow: false }));
      if (!mobile) {
        setToolsSheetOpen(false);
      }
    };
    checkViewport();
    window.addEventListener("resize", checkViewport);
    return () => window.removeEventListener("resize", checkViewport);
  }, []);

  // First-run phone drawer auto-close when user has zero chats
  useEffect(() => {
    if (firstRunDrawerEvaluatedRef.current) return;
    if (chatSummaries === undefined) return;
    firstRunDrawerEvaluatedRef.current = true;
    if (
      shouldCloseFirstRunPhoneDrawer({
        isMobile,
        chatCount: chatSummaries.length,
        panel: leftSidebarPanel,
      })
    ) {
      applyLeftSidebarPanel(null);
    }
  }, [applyLeftSidebarPanel, chatSummaries, isMobile, leftSidebarPanel]);

  // Auto-close side panel on narrow desktop resize
  useEffect(() => {
    if (isMobile) return;
    const handleResize = () => {
      if (window.innerWidth < MOBILE_BREAKPOINT_PX) return;
      const ui = useUIStore.getState();
      const layout = getAppShellSideLayout({
        showNavRail: ui.visualTheme === "pond",
        rightPanelOpen: ui.rightPanelOpen,
        rightPanel: ui.rightPanel,
        leftSidebarPanel,
      });
      const panelWidth = layout.columnPanelOpen ? ui.sidebarWidth : ui.rightPanelWidth;
      const railWidth = ui.visualTheme === "pond" ? readPondRailWidthPx() : 0;
      if (
        shouldAutoCloseSidePanel(layout, {
          rightPanelOpen: ui.rightPanelOpen,
          windowWidth: window.innerWidth,
          panelWidth,
          railWidth,
        })
      ) {
        ui.closeRightPanel();
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isMobile, leftSidebarPanel]);

  // Center compact overflow detection with ResizeObserver + 80px hysteresis
  useEffect(() => {
    const element = mainRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    let currentCompact = useUIStore.getState().centerCompact;
    const evaluate = (width: number) => {
      if (width <= 0) return;
      const nextCompact = currentCompact
        ? width < CENTER_COMPACT_ENTER_PX + CENTER_COMPACT_HYSTERESIS_PX
        : width < CENTER_COMPACT_ENTER_PX;
      if (nextCompact !== currentCompact) {
        currentCompact = nextCompact;
        setCenterCompact(nextCompact);
      }
    };

    evaluate(element.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        evaluate(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [setCenterCompact]);

  // ── Close guards & draft persistence failure toasts ──
  useEffect(() => {
    return listenDraftPersistenceFailures((detail) => {
      toast.warning(detail.message);
    });
  }, []);

  useEffect(() => {
    const cleanups = [
      registerEditorDirtyAppCloseGuard(() => useUIStore.getState().editorDirty),
      registerEphemeralAttachmentDraftAppCloseGuard("conversation"),
      registerEphemeralAttachmentDraftAppCloseGuard("roleplay"),
      registerBrowserBeforeUnloadGuard(window),
    ];

    let cancelled = false;
    let unlistenClose: (() => void) | undefined;
    void onDesktopWindowCloseRequested(
      async () => {
        await requestGuardedAppClose();
      },
      () => hasPendingAppCloseWork(),
    )
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
          return;
        }
        unlistenClose = unlisten;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlistenClose?.();
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  // ── Engine event subscriptions (memory capture, continuity director, lorebook keeper, post-reply recovery) ──
  useEffect(() => {
    const unsubCaptureCompletions = subscribeAutomaticMemoryCaptureCompletions((completion) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.memories(completion.chatId) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(completion.chatId) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.memoryCaptureLog(completion.chatId) });
      const notice = getAutomaticMemoryCaptureToast(
        useUIStore.getState().automaticMemoryCaptureNotifications,
        completion,
      );
      if (notice) {
        toast.info(notice.title, {
          description: notice.description,
          duration: notice.duration,
        });
      }
    });

    const unsubCaptureStatuses = subscribeAutomaticMemoryCaptureStatuses((status) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(status.chatId) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.memoryCaptureLog(status.chatId) });
    });

    const unsubContinuity = subscribeContinuityDirectorRefreshCacheInvalidation(queryClient);
    const unsubKeeper = subscribeLorebookKeeperSettlementEffects(queryClient);
    const unsubRecoveries = subscribePostReplyRecoveryEffects(queryClient);

    return () => {
      unsubCaptureCompletions();
      unsubCaptureStatuses();
      unsubContinuity();
      unsubKeeper();
      unsubRecoveries();
    };
  }, [queryClient]);

  useEffect(() => {
    if (!activeChatId) return;
    showLorebookKeeperReviewsForOpenedChat(activeChatId);
    showCardEvolutionReviewsForOpenedChat(activeChatId);
  }, [activeChatId]);

  // ── Bridge pendingNewChatMode to SetupReadinessJourney ──
  useEffect(() => {
    if (!shouldBeginSetupJourney(pendingNewChatMode, setupJourneyIntent)) return;
    if (!pendingNewChatMode) return;
    useSetupJourneyStore.getState().begin(pendingNewChatMode);
    setPendingNewChatMode(null);
  }, [pendingNewChatMode, setPendingNewChatMode, setupJourneyIntent]);

  // ── Autonomous unread clearing ──
  const activeChatMetadata = useMemo(() => parseChatMetadata(resolvedChat?.metadata), [resolvedChat?.metadata]);
  const hasLocalUnread = activeChatId ? (unreadCounts.get(activeChatId) ?? 0) > 0 : false;
  useEffect(() => {
    const clearKey = autonomousUnreadClearKey({
      activeChatId,
      isPageActive,
      isClearing: clearAutonomousUnread.isPending,
      metadata: activeChatMetadata,
      hasLocalUnread,
      lastClearKey: lastAutonomousClearKeyRef.current,
    });
    if (!clearKey || !activeChatId) return;

    lastAutonomousClearKeyRef.current = clearKey;
    clearLocalUnread(activeChatId);
    clearAutonomousUnread.mutate(activeChatId, {
      onError: () => {
        if (lastAutonomousClearKeyRef.current === clearKey) {
          lastAutonomousClearKeyRef.current = null;
        }
      },
    });
  }, [activeChatId, activeChatMetadata, clearAutonomousUnread, clearLocalUnread, hasLocalUnread, isPageActive]);

  // ── Global `?` help shortcut & HELP_REQUEST_EVENT ──
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      event.preventDefault();
      handleOpenHelp();
    };
    const handleHelpEvent = () => {
      handleOpenHelp();
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener(HELP_REQUEST_EVENT, handleHelpEvent);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener(HELP_REQUEST_EVENT, handleHelpEvent);
    };
  }, [handleOpenHelp]);

  // ── DISCOVERY_APP_EVENT handler ──
  useEffect(() => {
    const handleDiscoveryEvent = (event: Event) => {
      const detail = (event as CustomEvent<DiscoveryAppEventDetail>).detail;
      if (!detail || typeof detail.type !== "string") return;

      if (discoveryActionReplacesCenterSurface(detail.type)) {
        closeDiscover();
      }

      switch (detail.type) {
        case "open-deki":
          handleOpenDeki();
          break;
        case "open-help":
          handleOpenHelp();
          break;
        case "open-discover":
          openDiscover();
          break;
        case "go-home":
          handleGoHome();
          break;
        case "open-mode-setup":
          closeAllDetails();
          setDekiOpen(false);
          closeDiscover();
          setActiveChatId(null);
          startNewChat(detail.mode);
          break;
        case "open-chat-list":
          setDekiOpen(false);
          applyLeftSidebarPanel("chats");
          break;
        case "show-active-chat":
          closeAllDetails();
          closeRightPanel();
          setDekiOpen(false);
          closeDiscover();
          break;
        case "open-chat-destination":
          closeAllDetails();
          setDekiOpen(false);
          closeDiscover();
          break;
      }
    };

    window.addEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
    return () => window.removeEventListener(DISCOVERY_APP_EVENT, handleDiscoveryEvent);
  }, [
    applyLeftSidebarPanel,
    closeAllDetails,
    closeDiscover,
    closeRightPanel,
    handleGoHome,
    handleOpenDeki,
    handleOpenHelp,
    openDiscover,
    setActiveChatId,
    startNewChat,
  ]);

  // ── Mobile overlay orchestration (inert, Tab trap, focus restore, history token, Escape) ──
  const activeMobileOverlay: MobileOverlayKind = !isMobile
    ? null
    : toolsSheetOpen
      ? "tools-sheet"
      : rightPanelOpen
        ? "right-panel"
        : trackerPanelVisible
          ? "tracker"
          : leftSidebarState.dekiSidebarOpen
            ? "deki"
            : leftSidebarState.chatSidebarOpen
              ? "chats"
              : null;

  const getMobileOverlayContainer = useCallback((kind: MobileOverlayKind): HTMLElement | null => {
    switch (kind) {
      case "tools-sheet":
        return toolsSheetRef.current;
      case "right-panel":
        return rightPanelMobileRef.current;
      case "tracker":
        return trackerSidebarMobileRef.current;
      case "deki":
        return dekiSidebarMobileRef.current;
      case "chats":
        return chatSidebarMobileRef.current;
      default:
        return null;
    }
  }, []);

  const syncMobileOverlayInert = useCallback(() => {
    const active = mobileOverlayRef.current;
    const hasOverlay = active !== null;
    setElementInert(chromeHeaderRef.current, hasOverlay);
    setElementInert(mainRef.current, hasOverlay);
    setElementInert(toolsSheetRef.current, hasOverlay && active !== "tools-sheet");
    setElementInert(rightPanelMobileRef.current, hasOverlay && active !== "right-panel");
    setElementInert(trackerSidebarMobileRef.current, hasOverlay && active !== "tracker");
    setElementInert(dekiSidebarMobileRef.current, hasOverlay && active !== "deki");
    setElementInert(chatSidebarMobileRef.current, hasOverlay && active !== "chats");
  }, []);

  const closeActiveMobileOverlay = useCallback(
    (kind: MobileOverlayKind) => {
      switch (kind) {
        case "tools-sheet":
          setToolsSheetOpen(false);
          break;
        case "right-panel":
          closeRightPanel();
          break;
        case "tracker":
          setTrackerPanelOpen(false);
          break;
        case "chats":
        case "deki":
          applyLeftSidebarPanel(null);
          break;
      }
    },
    [applyLeftSidebarPanel, closeRightPanel, setTrackerPanelOpen],
  );

  // Register Escape only for non-right-panel mobile overlays (RightPanel owns its own Escape handler)
  const nonRightMobileOverlay =
    activeMobileOverlay !== null && activeMobileOverlay !== "right-panel" ? activeMobileOverlay : null;

  useEscapeOverlay(
    useCallback(() => {
      if (!nonRightMobileOverlay) return false;
      closeActiveMobileOverlay(nonRightMobileOverlay);
      return true;
    }, [closeActiveMobileOverlay, nonRightMobileOverlay]),
    nonRightMobileOverlay !== null,
  );

  useEffect(() => {
    const previous = mobileOverlayRef.current;
    mobileOverlayRef.current = activeMobileOverlay;
    syncMobileOverlayInert();

    if (activeMobileOverlay && !previous) {
      if (document.activeElement instanceof HTMLElement) {
        previousMobileFocusRef.current = document.activeElement;
      }
      if (!mobileHistoryPushedRef.current && typeof window !== "undefined") {
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? (window.history.state as Record<string, unknown>)
            : {};
        if (!currentState[MOBILE_PANEL_HISTORY_TOKEN]) {
          window.history.pushState({ ...currentState, [MOBILE_PANEL_HISTORY_TOKEN]: true }, "", window.location.href);
          mobileHistoryPushedRef.current = true;
        }
      }
    }

    if (activeMobileOverlay) {
      const frame = window.requestAnimationFrame(() => {
        const container = getMobileOverlayContainer(activeMobileOverlay);
        if (!container) return;
        if (container.contains(document.activeElement)) return;
        const focusables = getFocusableElements(container);
        (focusables[0] ?? container).focus();
      });

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Tab") return;
        const container = getMobileOverlayContainer(activeMobileOverlay);
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const activeEl = document.activeElement;
        if (event.shiftKey) {
          if (activeEl === first || !container.contains(activeEl)) {
            event.preventDefault();
            last.focus();
          }
        } else if (activeEl === last || !container.contains(activeEl)) {
          event.preventDefault();
          first.focus();
        }
      };

      const handlePopState = () => {
        mobileHistoryPushedRef.current = false;
        closeActiveMobileOverlay(activeMobileOverlay);
      };

      document.addEventListener("keydown", handleKeyDown);
      window.addEventListener("popstate", handlePopState);
      return () => {
        window.cancelAnimationFrame(frame);
        document.removeEventListener("keydown", handleKeyDown);
        window.removeEventListener("popstate", handlePopState);
      };
    }

    if (!activeMobileOverlay && previous) {
      if (mobileHistoryPushedRef.current && typeof window !== "undefined") {
        mobileHistoryPushedRef.current = false;
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? { ...(window.history.state as Record<string, unknown>) }
            : null;
        if (currentState && currentState[MOBILE_PANEL_HISTORY_TOKEN]) {
          delete currentState[MOBILE_PANEL_HISTORY_TOKEN];
          window.history.replaceState(currentState, "", window.location.href);
        }
      }
      const restoreTarget = previousMobileFocusRef.current;
      previousMobileFocusRef.current = null;
      if (restoreTarget && restoreTarget.isConnected) {
        window.requestAnimationFrame(() => restoreTarget.focus());
      }
    }
    return undefined;
  }, [activeMobileOverlay, closeActiveMobileOverlay, getMobileOverlayContainer, syncMobileOverlayInert]);

  // ── Desktop panel resizers (mouse + keyboard) ──
  const startSidebarResize = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = useUIStore.getState().sidebarWidth;
      const handleMove = (moveEvent: MouseEvent) => {
        setSidebarWidth(startWidth + (moveEvent.clientX - startX));
      };
      const handleUp = () => {
        window.removeEventListener("mousemove", handleMove);
        window.removeEventListener("mouseup", handleUp);
      };
      window.addEventListener("mousemove", handleMove);
      window.addEventListener("mouseup", handleUp);
    },
    [setSidebarWidth],
  );

  const handleSidebarResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? RESIZE_STEP_SHIFT_PX : RESIZE_STEP_PX;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setSidebarWidth(sidebarWidth + step);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setSidebarWidth(sidebarWidth - step);
      } else if (event.key === "Home") {
        event.preventDefault();
        setSidebarWidth(SIDEBAR_WIDTH_MIN);
      } else if (event.key === "End") {
        event.preventDefault();
        setSidebarWidth(SIDEBAR_WIDTH_MAX);
      }
    },
    [setSidebarWidth, sidebarWidth],
  );

  const startRightPanelResize = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = useUIStore.getState().rightPanelWidth;
      const handleMove = (moveEvent: MouseEvent) => {
        setRightPanelWidth(startWidth + (startX - moveEvent.clientX));
      };
      const handleUp = () => {
        window.removeEventListener("mousemove", handleMove);
        window.removeEventListener("mouseup", handleUp);
      };
      window.addEventListener("mousemove", handleMove);
      window.addEventListener("mouseup", handleUp);
    },
    [setRightPanelWidth],
  );

  const handleRightPanelResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? RESIZE_STEP_SHIFT_PX : RESIZE_STEP_PX;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setRightPanelWidth(rightPanelWidth + step);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setRightPanelWidth(rightPanelWidth - step);
      } else if (event.key === "Home") {
        event.preventDefault();
        setRightPanelWidth(RIGHT_PANEL_WIDTH_MIN);
      } else if (event.key === "End") {
        event.preventDefault();
        setRightPanelWidth(RIGHT_PANEL_WIDTH_MAX);
      }
    },
    [rightPanelWidth, setRightPanelWidth],
  );

  // ── Desktop tracker panel positioning & main surface CSS variables ──
  const [desktopTrackerLayout, setDesktopTrackerLayout] = useState<DesktopTrackerLayout | null>(null);

  useLayoutEffect(() => {
    if (isMobile || !trackerPanelVisible) {
      setDesktopTrackerLayout(null);
      return;
    }

    const computeLayout = () => {
      const mainEl = mainRef.current;
      if (!mainEl) return;
      const mainRect = mainEl.getBoundingClientRect();
      const anchor = mainEl.querySelector<HTMLElement>('[data-tracker-panel-anchor="roleplay-hud"]');
      const chromeBottom = chromeHeaderRef.current?.getBoundingClientRect().bottom ?? mainRect.top;
      const top = Math.max(
        chromeBottom + TRACKER_EDGE_GAP_PX,
        anchor ? anchor.getBoundingClientRect().bottom + 8 : mainRect.top + TRACKER_EDGE_GAP_PX,
      );
      const bottomLimit = Math.min(window.innerHeight - TRACKER_EDGE_GAP_PX, mainRect.bottom - TRACKER_EDGE_GAP_PX);
      const maxHeight = Math.max(220, Math.round(bottomLimit - top));
      const desiredWidth = getTrackerPanelWidthForProfile(trackerPanelSizeProfile);
      const width = Math.min(desiredWidth, Math.max(240, Math.round(mainRect.width - TRACKER_EDGE_GAP_PX * 2)));
      const sideOffset =
        trackerPanelSide === "left"
          ? Math.round(mainRect.left + TRACKER_EDGE_GAP_PX)
          : Math.round(window.innerWidth - mainRect.right + TRACKER_EDGE_GAP_PX);
      const avoidPx = Math.round(width + TRACKER_EDGE_GAP_PX * 2);
      const hudClearPx = anchor ? 0 : avoidPx;

      setDesktopTrackerLayout({
        top: Math.round(top),
        maxHeight,
        sideOffset,
        width,
        hudClearPx,
        chatAvoidPx: avoidPx,
      });
    };

    computeLayout();
    const observer = new ResizeObserver(computeLayout);
    if (mainRef.current) observer.observe(mainRef.current);
    window.addEventListener("resize", computeLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", computeLayout);
    };
  }, [
    isMobile,
    leftSidebarPanel,
    rightPanelOpen,
    rightPanelWidth,
    showNavRail,
    sidebarWidth,
    trackerPanelSide,
    trackerPanelSizeProfile,
    trackerPanelVisible,
  ]);

  const mainSurfaceStyle = useMemo<CSSProperties>(() => {
    if (!desktopTrackerLayout) return {};
    const isLeft = trackerPanelSide === "left";
    const avoidValue = `${desktopTrackerLayout.chatAvoidPx}px`;
    const hudClearValue = `${desktopTrackerLayout.hudClearPx}px`;
    return {
      "--tracker-chat-avoid-left": isLeft ? avoidValue : "0px",
      "--tracker-chat-avoid-right": isLeft ? "0px" : avoidValue,
      "--tracker-chat-scroll-avoid-left": isLeft ? avoidValue : "0px",
      "--tracker-chat-scroll-avoid-right": isLeft ? "0px" : avoidValue,
      "--tracker-panel-hud-clear-left": isLeft ? hudClearValue : "0px",
      "--tracker-panel-hud-clear-right": isLeft ? "0px" : hudClearValue,
    } as CSSProperties;
  }, [desktopTrackerLayout, trackerPanelSide]);

  const setupJourneyNode = hasActiveSetupJourney ? (
    <Suspense fallback={null}>
      <SetupReadinessJourney />
    </Suspense>
  ) : null;

  const showSetupShellOverlay = hasActiveSetupJourney && setupJourneyHost === "shell" && !setupJourneyIntent?.dismissed;

  const dekiSidebarElement = dekiUsed ? (
    <Suspense fallback={<ShellSurfaceFallback />}>
      <DekiSidebar
        sessions={dekiSessions}
        activeSessionId={activeDekiSessionId}
        unreadSessionIds={unreadDekiSessionIds}
        loading={dekiLoading}
        error={dekiError}
        creatingSession={creatingDekiSession}
        deletingSessionId={deletingDekiSessionId}
        onSelectSession={handleSelectDekiSession}
        onCreateSession={handleCreateDekiSession}
        onDeleteSession={handleDeleteDekiSession}
        onDeleteSessions={handleDeleteDekiSessions}
        onRetry={() => void loadDekiSessions()}
        onRequestClose={() => applyLeftSidebarPanel(null)}
        onCollapse={showNavRail ? foldLeftColumn : undefined}
      />
    </Suspense>
  ) : null;

  return (
    <TopBarActionsProvider>
      <div
        data-component="AppShell"
        className="mari-app fixed left-0 right-0 top-0 flex h-[var(--mari-visual-viewport-height,100dvh)] flex-col overflow-hidden"
      >
        <LiveStorageSync />
        <AutomaticMemoryMaintenanceStartup />
        <PhoneNotificationsStartup />
        <AppFindOverlay />
        <ImagePromptReviewHost />
        {backgroundAutonomousPollingReady && (
          <Suspense fallback={null}>
            <BackgroundAutonomousPollingHost />
          </Suspense>
        )}

        {/* ── Chrome header ── */}
        <div ref={chromeHeaderRef} className="mari-app-chrome relative z-40 shrink-0">
          <WindowTitleBar
            dekiOpen={dekiOpen}
            leftSidebarPanel={leftSidebarPanel}
            onLeftSidebarPanelChange={applyLeftSidebarPanel}
            onOpenDeki={handleOpenDeki}
            onGoHome={handleGoHome}
            navInRail={showNavRail}
            titlebarAccessory={
              musicPlayerModuleEnabled ? (
                <Suspense fallback={null}>
                  <MusicToolbarPlayer />
                </Suspense>
              ) : null
            }
          />

          {activeChatId ? (
            <TopBar
              dekiOpen={dekiOpen}
              onOpenDeki={handleOpenDeki}
              onGoHome={handleGoHome}
              onShowChatList={() => applyLeftSidebarPanel("chats")}
              onOpenHelp={handleOpenHelp}
            />
          ) : (
            <header
              data-component="MobileHomeBar"
              className="mari-topbar flex h-11 items-center justify-end px-2 md:hidden"
            >
              <button
                type="button"
                onClick={handleOpenHelp}
                aria-label="Help"
                title="Help"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] active:scale-90"
              >
                <HelpCircle size="1.05rem" aria-hidden />
              </button>
            </header>
          )}
        </div>

        {/* ── Main 3-column body ── */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* Pond desktop navigation rail */}
          {showNavRail && (
            <NavRail
              dekiOpen={dekiOpen}
              columnPanelOpen={sideLayout.columnPanelOpen}
              leftSidebarPanel={leftSidebarPanel}
              onLeftSidebarPanelChange={applyLeftSidebarPanel}
              onGoHome={handleGoHome}
            />
          )}

          {/* Unfold tab when Pond's left column is folded away */}
          {showNavRail && !sideLayout.leftColumnOpen && hasFoldedColumn && (
            <div className="relative z-30 flex h-12 shrink-0 items-center self-start">
              <ColumnCollapseButton direction="unfold" onCollapse={unfoldLeftColumn} />
            </div>
          )}

          {/* Desktop left column (Chats / Deki / Pond library panel) */}
          {!isMobile && sideLayout.leftColumnOpen && (
            <>
              <aside
                data-component="DesktopLeftColumn"
                style={{ width: `${sidebarWidth}px` }}
                className={cn(
                  "mari-sidebar relative z-20 hidden h-full shrink-0 flex-col overflow-hidden md:flex",
                  sideLayout.columnPanelOpen && "pond-column-panel",
                )}
              >
                {sideLayout.columnPanelOpen ? (
                  <Suspense fallback={<ShellSurfaceFallback />}>
                    <RightPanel onCollapse={foldLeftColumn} />
                  </Suspense>
                ) : leftSidebarState.dekiSidebarOpen ? (
                  dekiSidebarElement
                ) : (
                  <ChatSidebar
                    activeTab={chatSidebarTab}
                    onActiveTabChange={setChatSidebarTab}
                    onRequestClose={() => applyLeftSidebarPanel(null)}
                    onCollapse={showNavRail ? foldLeftColumn : undefined}
                    statusInStrip={showNavRail}
                  />
                )}
              </aside>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize left sidebar"
                aria-valuemin={SIDEBAR_WIDTH_MIN}
                aria-valuemax={SIDEBAR_WIDTH_MAX}
                aria-valuenow={sidebarWidth}
                tabIndex={0}
                onMouseDown={startSidebarResize}
                onKeyDown={handleSidebarResizeKeyDown}
                className="mari-resizer hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[var(--primary)]/40 focus-visible:bg-[var(--primary)] md:block"
              />
            </>
          )}

          {/* Center main workspace */}
          <main
            ref={mainRef}
            aria-label="Main content"
            data-tour="chat-area"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <div
              ref={mainSurfaceWrapperRef}
              style={mainSurfaceStyle}
              className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              {detailView ? (
                <Suspense fallback={<ShellSurfaceFallback />}>{detailView}</Suspense>
              ) : (
                <Suspense fallback={<ShellSurfaceFallback />}>
                  <ModeSurface
                    onOpenDiscover={openDiscover}
                    readinessSurface={setupJourneyHost === "home" ? setupJourneyNode : null}
                  />
                </Suspense>
              )}
            </div>

            <MountOnceWhenOpened open={botBrowserOpen} label="bot-browser">
              <BotBrowserView />
            </MountOnceWhenOpened>

            <MountOnceWhenOpened open={centerSurfaces.dekiSurfaceVisible} label="deki">
              {dekiUsed ? (
                <DekiSurface
                  sessionId={activeDekiSessionId}
                  onCreateSession={handleCreateDekiSession}
                  onSessionsChanged={loadDekiSessions}
                  onAssistantMessagePersisted={handleDekiAssistantMessagePersisted}
                />
              ) : null}
            </MountOnceWhenOpened>

            <MountOnceWhenOpened open={centerSurfaces.discoverSurfaceVisible} label="discover">
              <DiscoverPanel onClose={closeDiscover} />
            </MountOnceWhenOpened>

            {showSetupShellOverlay && (
              <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
                <div className="max-h-full w-full max-w-xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-2xl">
                  {setupJourneyNode}
                </div>
              </div>
            )}

            {chatNotifications.size > 0 && (
              <Suspense fallback={null}>
                <ChatNotificationBubbles />
              </Suspense>
            )}
          </main>

          {/* Desktop right column */}
          {!isMobile && sideLayout.rightColumnOpen && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize right panel"
                aria-valuemin={RIGHT_PANEL_WIDTH_MIN}
                aria-valuemax={RIGHT_PANEL_WIDTH_MAX}
                aria-valuenow={rightPanelWidth}
                tabIndex={0}
                onMouseDown={startRightPanelResize}
                onKeyDown={handleRightPanelResizeKeyDown}
                className="mari-resizer hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[var(--primary)]/40 focus-visible:bg-[var(--primary)] md:block"
              />
              <aside
                data-component="DesktopRightPanel"
                style={{ width: `${rightPanelWidth}px` }}
                className="mari-right-panel relative z-20 hidden h-full shrink-0 flex-col overflow-hidden md:flex"
              >
                <Suspense fallback={<ShellSurfaceFallback />}>
                  <RightPanel />
                </Suspense>
              </aside>
            </>
          )}

          {/* Pond Settings drawer overlay */}
          {sideLayout.settingsDrawerOpen && (
            <>
              <div className="pond-settings-scrim" onClick={closeRightPanel} aria-hidden="true" />
              <aside
                data-component="PondSettingsDrawer"
                aria-label="Settings"
                className="pond-settings-drawer flex flex-col overflow-hidden"
              >
                <Suspense fallback={<ShellSurfaceFallback />}>
                  <RightPanel />
                </Suspense>
              </aside>
            </>
          )}
        </div>

        {/* Pond desktop bottom status strip */}
        {showNavRail && <UserStatusBar variant="strip" discover={{ open: discoverOpen, onToggle: toggleDiscover }} />}

        {/* Desktop floating tracker sidebar */}
        {!isMobile && trackerPanelVisible && desktopTrackerLayout && (
          <aside
            data-component="TrackerDataSidebarDesktop"
            aria-label="Tracker data"
            className="mari-tracker-panel fixed z-30 hidden overflow-hidden rounded-2xl border border-[var(--border)] md:block"
            style={{
              top: `${desktopTrackerLayout.top}px`,
              maxHeight: `${desktopTrackerLayout.maxHeight}px`,
              width: `${desktopTrackerLayout.width}px`,
              ...(trackerPanelSide === "left"
                ? { left: `${desktopTrackerLayout.sideOffset}px` }
                : { right: `${desktopTrackerLayout.sideOffset}px` }),
            }}
          >
            <div
              className="mari-tracker-panel-scroll overflow-y-auto"
              style={{ maxHeight: `${desktopTrackerLayout.maxHeight}px` }}
            >
              <Suspense fallback={<ShellSurfaceFallback />}>
                <TrackerDataSidebar />
              </Suspense>
            </div>
          </aside>
        )}

        {/* ── Mobile overlay drawers (< 768px) ── */}
        {isMobile && leftSidebarState.chatSidebarOpen && (
          <>
            <div
              className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-sm md:hidden"
              onClick={() => applyLeftSidebarPanel(null)}
              aria-hidden="true"
            />
            <div
              ref={chatSidebarMobileRef}
              data-component="ChatSidebarPanel"
              role="dialog"
              aria-modal="true"
              aria-label="Chats"
              tabIndex={-1}
              className="mari-sidebar fixed left-0 top-0 z-[70] flex w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden border-r border-[var(--sidebar-border)] shadow-2xl md:hidden"
              style={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
            >
              <ChatSidebar
                activeTab={chatSidebarTab}
                onActiveTabChange={setChatSidebarTab}
                onRequestClose={() => applyLeftSidebarPanel(null)}
                statusInStrip={false}
              />
            </div>
          </>
        )}

        {isMobile && leftSidebarState.dekiSidebarOpen && (
          <>
            <div
              className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-sm md:hidden"
              onClick={() => applyLeftSidebarPanel(null)}
              aria-hidden="true"
            />
            <div
              ref={dekiSidebarMobileRef}
              data-component="DekiSidebarPanel"
              role="dialog"
              aria-modal="true"
              aria-label="Deki-senpai chats"
              tabIndex={-1}
              className="mari-sidebar fixed left-0 top-0 z-[70] flex w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden border-r border-[var(--sidebar-border)] shadow-2xl md:hidden"
              style={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
            >
              {dekiSidebarElement}
            </div>
          </>
        )}

        {isMobile && trackerPanelVisible && (
          <>
            <div
              className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-sm md:hidden"
              onClick={() => setTrackerPanelOpen(false)}
              aria-hidden="true"
            />
            <div
              ref={trackerSidebarMobileRef}
              data-component="TrackerDataSidebarMobile"
              role="dialog"
              aria-modal="true"
              aria-label="Tracker data"
              tabIndex={-1}
              className="mari-tracker-panel fixed right-0 top-0 z-[70] flex w-[min(24rem,100vw)] flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--card)] shadow-2xl md:hidden"
              style={{ bottom: "calc(3.5rem + env(safe-area-inset-bottom))" }}
            >
              <Suspense fallback={<ShellSurfaceFallback />}>
                <TrackerDataSidebar fillHeight />
              </Suspense>
            </div>
          </>
        )}

        {isMobile && rightPanelOpen && (
          <>
            <div
              className="fixed inset-0 z-[65] bg-black/50 backdrop-blur-sm md:hidden"
              onClick={closeRightPanel}
              aria-hidden="true"
            />
            <div
              ref={rightPanelMobileRef}
              data-component="RightPanelMobile"
              role="dialog"
              aria-modal="true"
              aria-label="Settings and tools panel"
              tabIndex={-1}
              className="mari-right-panel fixed right-0 top-0 z-[70] flex w-[min(28rem,100vw)] flex-col overflow-hidden border-l border-[var(--sidebar-border)] bg-[var(--sidebar)] shadow-2xl md:hidden"
              style={{ bottom: "calc(3.5rem + env(safe-area-inset-bottom))" }}
            >
              <Suspense fallback={<ShellSurfaceFallback />}>
                <RightPanel />
              </Suspense>
            </div>
          </>
        )}

        {/* Mobile bottom tab bar */}
        <MobileTabBar
          dekiOpen={dekiOpen}
          leftSidebarPanel={leftSidebarPanel}
          toolsSheetOpen={toolsSheetOpen}
          toolsSheetRef={toolsSheetRef}
          trackerPanelVisible={trackerPanelVisible}
          onToolsSheetOpenChange={setToolsSheetOpen}
          onLeftSidebarPanelChange={applyLeftSidebarPanel}
          onToggleDeki={handleOpenDeki}
          onGoHome={handleGoHome}
          onOpenDiscover={openDiscover}
        />

        {/* Optional floating surfaces */}
        {musicPlayerModuleEnabled && (
          <Suspense fallback={null}>
            <MusicFloatingWidget />
          </Suspense>
        )}

        {debugMode && (
          <Suspense fallback={null}>
            <AgentDebugPanel />
          </Suspense>
        )}

        {onboardingTourOpen && (
          <Suspense fallback={null}>
            <OnboardingTutorial onShellInertResync={syncMobileOverlayInert} />
          </Suspense>
        )}
      </div>
    </TopBarActionsProvider>
  );
}
