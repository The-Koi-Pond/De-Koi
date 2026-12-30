# Clean-Room Spec: App Shell Core, Navigation & Startup Hooks (`TA-3c`)

Issue: `#1580` (Batch TA-3c — completes remaining unrebuilt files under `src/app/` outside `#1946` and `chat-sidebar/`).

## Scope (14 files)

1. `src/app/main.tsx`
2. `src/app/startup/LiveStorageSync.tsx`
3. `src/app/startup/remote-runtime-health.ts`
4. `src/app/startup/chat-switch-effects.ts`
5. `src/app/shell/AppShell.tsx`
6. `src/app/shell/UserStatusBar.tsx`
7. `src/app/shell/DekiSidebar.tsx`
8. `src/app/shell/PanelNavButtons.tsx`
9. `src/app/shell/ChatTitleControls.tsx`
10. `src/app/shell/HelpHub.tsx`
11. `src/app/shell/NavRail.tsx`
12. `src/app/shell/use-home-surface.ts`
13. `src/app/shell/useStartNewChat.ts`
14. `src/app/shell/chat-sidebar-character-avatars.ts`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, and `dependency-cruiser` rules.
- Never import `useMutation` directly from `@tanstack/react-query` (use `src/shared/hooks/use-mutation` if needed).
- Never use font sizes below `0.5625rem` (9px).
- CRITICAL bundle-size / lazy-loading rules in `AppShell.tsx`:
  - Keep ALL heavy surfaces lazy-loaded (`ModeSurface` via `loadModeSurface`, `BackgroundAutonomousPollingHost`, `DiscoverPanel`, `BotBrowserView`, `RightPanel`, `TrackerDataSidebar`, `OnboardingTutorial`, `SetupReadinessJourney`, `DekiSidebar`, `DekiSurface`, `ChatNotificationBubbles`, `AgentDebugPanel` from `../../features/catalog/agents/debug-shell`, `MusicFloatingWidget`, `MusicToolbarPlayer`).
  - Import `useLocalNotificationNavigation` from `../../features/shell/actions/chat-navigation` (NOT the package index) and `useClearAutonomousUnread` from `../../features/catalog/chats/autonomous-unread`.
  - Preload `RightPanel` and flip `backgroundAutonomousPollingReady` inside `requestIdleWork(...)`, and only mount `DekiSidebar` / load Deki sessions once Deki is actually used (`dekiUsed`).
- Preserve all tests under `src/app/` and Playwright E2E suites (`app.spec.ts`, `phone-escape-overlays.spec.ts`, `settings-scroll.spec.ts`, `flagship-workflows.spec.ts`, `issue-1217-notifications.spec.ts`, `sprite-editors-replay.spec.ts`).

## Portals / Z-Index / Mobile (`390x844`) Contract

- **App root (`AppShell`)**: `fixed left-0 right-0 top-0 flex h-[var(--mari-visual-viewport-height,100dvh)] flex-col overflow-hidden`, driven by `watchVisualViewportHeightVar(document.documentElement, window)`.
- **Chrome header**: `relative z-40`. Mobile home bar (`md:hidden`) shows Help button when `!activeChatId`.
- **Mobile overlay drawers (`< 768px`)**:
  - Backdrops sit at `z-[65]`; drawers (`ChatSidebarPanel`, `DekiSidebarPanel`, `TrackerDataSidebarMobile`, `RightPanelMobile`) sit at `z-[70]` with bottom clearance (`calc(4.5rem + env(safe-area-inset-bottom))` for left sidebars, `calc(3.5rem + env(safe-area-inset-bottom))` for right/tracker panels).
  - Active mobile overlay sets `inert` on inactive panels, `<header>`, and `<main>`, traps `Tab` focus inside the open panel, restores focus on close, pushes/pops browser history token `__marinaraMobilePanel`, and registers `useEscapeOverlay` for non-right panels (`RightPanel` owns its own Escape handler so inner dialogs/lightboxes receive Escape first!).
- **Overlays inside `<main>`**: `MountOnceWhenOpened` overlays sit at `z-20` when open (`z-10 pointer-events-none opacity-0` when closed); `SetupReadinessJourney` shell overlay sits at `z-[90]`.
- **Desktop tracker panel**: `fixed z-30 hidden md:block`, anchored below top bar or `[data-tracker-panel-anchor="roleplay-hud"]`, with `--tracker-chat-avoid-*` / `--tracker-chat-scroll-avoid-*` / `--tracker-panel-hud-clear-*` CSS vars applied to main surface wrapper.
- **Pop-up menus (`UserStatusBar`)**: `absolute bottom-full z-50 mb-1`, registered on `useEscapeOverlay` so Escape closes only the menu and returns focus to opener; keyboard arrows/Home/End navigate menu items; click-outside dismisses.

---

## Module Contracts

### 1. `src/app/main.tsx`

- Imports `../styles/globals.css`, creates `QueryClient` with `queries: { networkMode: "offlineFirst", staleTime: 30_000, retry: shouldRetryApiQuery, retryDelay: apiQueryRetryDelay, refetchOnWindowFocus: false }` and `mutations: { networkMode: "offlineFirst" }`.
- Calls `installGlobalErrorDiagnostics()`, `registerPreloadErrorRecovery()`, `markPerformanceMilestone("app.boot")`.
- Renders `<React.StrictMode><GlobalErrorBoundary><QueryClientProvider client={queryClient}><App /></QueryClientProvider></GlobalErrorBoundary></React.StrictMode>` into `#root` with React 19 root error callbacks (`onCaughtError`, `onUncaughtError`, `onRecoverableError`) forwarding to `reportReactRootError`.

### 2. `src/app/startup/LiveStorageSync.tsx`

- Export `LiveStorageSync()` returning `null`.
- Subscribes to `remoteRuntimeUrl` and `queryClient`. If `storageEventsAvailable()` throws or returns false, does nothing.
- Loops while not aborted calling `readStorageEvents`:
  - On `{ type: "ready" }`: resets failure counter; if already connected once before, refreshes `["messages", "chats"]`.
  - On changed collections: defers transcript collections (`isTranscriptCollection`) while `useChatStore.getState().isStreaming` is true; flushes deferred collections when `isStreaming` becomes false.
  - Refresh maps collections via `queryPrefixesForCollections`: if `null`, invalidates all queries; else invalidates each prefix.
  - Reconnects with `reconnectDelayMs(failures)` via abortable timeout; aborts and unsubscribes on unmount.

### 3. `src/app/startup/remote-runtime-health.ts`

- Export `useRemoteRuntimeStartupHealthCheck()`: schedules a `setTimeout(..., 0)` with an `AbortController` checking `useUIStore.getState().remoteRuntimeUrl.trim() || sameOriginRemoteRuntimeUrl()`.
- Calls `checkRemoteRuntimeHealth(url, { signal })`: if `"ok"` and came from `sameOriginCandidate`, persists `setRemoteRuntimeUrl(sameOriginCandidate)`. If `"unconfigured"` or came from `sameOriginCandidate`, returns silently. Otherwise records diagnostic (`recordClientDiagnostic`) and calls `toast.warning(result.message)` (and similarly on catch with `toUserMessage`). Cleans up timeout & aborts on unmount.

### 4. `src/app/startup/chat-switch-effects.ts`

- Export `useChatSwitchEffects()`: subscribes to `useChatStore` `activeChatId` changes; whenever `activeChatId !== previousChatId`, resets `useAgentStore.getState().reset()`, clears `useTrackerStateStore.getState().setTrackerState(null)`, and calls `useRoleplayEncounterStore.getState().leaveChat(activeChatId)`.

### 5. `src/app/shell/use-home-surface.ts`

- Export `useIsHomeSurface(dekiOpen: boolean, { panelsBesidePage = false } = {}): boolean`: returns `true` iff `!dekiOpen && !activeChatId` and none of `characterDetailId`, `lorebookDetailId`, `presetDetailId`, `connectionDetailId`, `agentDetailId`, `toolDetailId`, `personaDetailId`, `regexDetailId`, `characterLibraryOpen`, `botBrowserOpen`, or `(rightPanelOpen && !panelsBesidePage)` are truthy.

### 6. `src/app/shell/useStartNewChat.ts`

- Export `isNewChatJourneyPending(intent)` (`!!intent && !intent.completed && !intent.dismissed`) and `useStartNewChat()` returning callback `(mode: ChatMode) => void` that returns early if journey is pending, closes open details if `hasAnyDetailOpen()`, calls `setupJourney.begin(mode)`, and sets `pendingNewChatMode(mode)`.

### 7. `src/app/shell/chat-sidebar-character-avatars.ts`

- Export types `ChatSidebarCharacterAvatarSummary`, `ChatSidebarCharacterAvatar`, and `buildChatSidebarCharacterLookup(characters)` returning a `Map<string, ChatSidebarCharacterAvatar>` with trimmed `name` (fallback `"Unknown"`), `avatarUrl` (`avatarFileUrlFromPath(filename, filePath) ?? avatarPath ?? null`), `hasAvatarSource`, `avatarCrop` (`extensions.avatarCrop ?? null`), and `conversationStatus` (`extensions.conversationStatus` if string).

### 8. `src/app/shell/ChatTitleControls.tsx`

- Export `ChatTitleControls({ dekiOpen?, leftSidebarPanel = "chats", onLeftSidebarPanelChange?, onOpenDeki?, onGoHome?, className?, hideDekiOnNarrow?, hideHome?, hideDeki?, showDivider = true })`.
- Stops mouseDown/doubleClick propagation so titlebar drag doesn't trigger.
- Renders Chats toggle (`data-tour="sidebar-toggle"`, `title`/`aria-label`: `"Close chats"` / `"Open chats"`, `aria-pressed`), optional Home button (`title`/`aria-label="Home"`, clears `activeChatId`, calls `closeAllDetails()` and `onGoHome?.()`), optional Deki-senpai toggle (`title`/`aria-label="Deki-senpai"`, `aria-pressed`), and optional divider span. Uses `getToggledAppShellLeftSidebarPanel`.

### 9. `src/app/shell/PanelNavButtons.tsx`

- Export `PanelNavButtons({ className? })`: renders `<nav data-tour="panel-buttons" aria-label="Panel navigation" className="mari-panel-nav hidden md:flex ...">` over `SHELL_PANEL_ITEMS`, preloading panel chunks on focus/pointerEnter/mouseDown/click, toggling `openRightPanel` / `closeRightPanel`, showing active indicator bar, and showing amber dot + `"${label} (${failedAgentCount} failed)"` on `"agents"` when `failedAgentCount > 0`.

### 10. `src/app/shell/NavRail.tsx`

- Export `NavRail({ dekiOpen, columnPanelOpen, leftSidebarPanel, onLeftSidebarPanelChange, onGoHome })`.
- Renders `<nav className="pond-rail" aria-label="Main navigation" data-component="NavRail" data-tour="panel-buttons">` with:
  - Deki-senpai logo button (`theme === "light" ? "/de-koi-logo.svg" : "/de-koi-logo-dark.svg"`), toggling `"deki"` list (or closing column panel to show `"deki"`).
  - Home button (`aria-current="page"` when `useIsHomeSurface(dekiOpen, { panelsBesidePage: true })`).
  - Chats toggle button (`data-tour="sidebar-toggle"`, `"Close chats"` / `"Open chats"`).
  - Divider, `LIBRARY` panel buttons (`group === "library"`), divider, `TOOLS` panel buttons (`group === "tools"` excluding `"help"` and `"settings"`). Uses Pond icons from `pond-icons.tsx`, preloads panels, shows `.pond-rail-badge` on `"agents"` when `failedAgentCount > 0`.

### 11. `src/app/shell/UserStatusBar.tsx`

- Export `UserStatusBar({ variant: "sidebar" | "strip", discover?: { open: boolean; onToggle: () => void } })`.
- Supports presence options `"active"` (`"Active"`), `"idle"` (`"Idle"`), `"dnd"` (`"Do Not Disturb"`), plus custom activity text input (`maxLength={120}`, `placeholder="What are you doing?"`, `aria-label="Custom activity"`).
- In `"strip"` variant (`data-component="UserStatusStrip"`): shows active persona avatar button (`title="Switch persona"`, `aria-haspopup="menu"`, `aria-expanded`, lazy-loads `usePersonaSummaries` when menu opens, switches via `useActivatePersona` with error toast, includes `"Manage personas…"` menu item opening `"personas"` right panel), status menu button (`title="Change activity status"`, `aria-haspopup="menu"`, `aria-expanded`), auto-sizing activity input, and corner buttons for Discover (when `discover` passed), Settings, and Help.
- In `"sidebar"` variant: compact status button + flex-1 activity input.
- Menus use `useEscapeOverlay`, arrow/Home/End/Tab focus management, focus restoration on close, and mousedown click-outside dismissal.

### 12. `src/app/shell/DekiSidebar.tsx`

- Export `DekiSidebar(props)`: renders `<nav data-component="DekiSidebar" aria-label="Deki-senpai chats">` with header (`ColumnCollapseButton` when `onCollapse` provided, else close `X` button `"Close Deki chats"`), `"Chat History"` toolbar with multi-select toggle (shown when `sessions.length > 1`) and `"New Deki chat"` button, session list (`data-deki-session-id`, `data-deki-session-unread`, unread dot, keyboard Enter/Space row activation without repeat, hover/focus/mobile Delete button confirming via `showConfirmDialog`), and multi-select footer with `"{n} selected"`, `"Cancel"`, and `"Delete"` (`"Delete selected Deki chats"`) using `deki-sidebar-selection.ts` helpers. Closes on narrow viewport (`< 768px`) when opening/creating a session.

### 13. `src/app/shell/HelpHub.tsx`

- Export `HelpHub()`: renders action cards (`"Get started"`, `"Find a feature"`, `"Health diagnostics"`, `"Report a bug"`, `"Show me around"`, plus optional `"FAQ and docs"` and `"Contact support"` when configured in `SUPPORT_LINKS`), `"Chat commands"` `<dl>` listing `listSlashCommandHelp()`, and `"About De-Koi {APP_VERSION}"` section crediting Marinara Engine with links (`Source`, `License`, `Notices`) and `"Credits"` button opening `"credits"` modal.

### 14. `src/app/shell/AppShell.tsx`

- Export `AppShell()` implementing the full Discord-like / Pond-rail 3-column layout and mobile overlay shell:
  - Runs startup/background hooks: `useLocalNotificationNavigation`, `useIdleDetection`, `usePageActivity`, performance milestone `"shell.ready"`, draft persistence failure toast listener, desktop/browser close guards (`registerEditorDirtyAppCloseGuard`, `registerEphemeralAttachmentDraftAppCloseGuard` for `"conversation"` & `"roleplay"`, `registerBrowserBeforeUnloadGuard`, `onDesktopWindowCloseRequested`), automatic memory capture toast & status cache invalidation, continuity director & lorebook keeper & post-reply recovery subscriptions, shell root attributes (`syncShellRootAttributes`), autonomous unread clearing (`autonomousUnreadClearKey` + `useClearAutonomousUnread`), `?` & `HELP_REQUEST_EVENT` shortcuts, `DISCOVERY_APP_EVENT` handler (`open-deki`, `open-help`, `open-discover`, `go-home`, `open-mode-setup`, `open-chat-list`, `show-active-chat`, `open-chat-destination`), and Discover history lifecycle (`useDiscoverHistoryLifecycle`, `useCloseDiscoverWhenChatOpens`).
  - Manages left sidebar panel (`"chats" | "deki" | null`), first-run phone drawer auto-close (`shouldCloseFirstRunPhoneDrawer`), Pond rail layout (`getAppShellSideLayout`, column collapse/unfold via `foldedColumnRef`, Settings drawer overlay + scrim), auto-closing side panel on narrow desktop resize (`shouldAutoCloseSidePanel`), center compact overflow detection with `ResizeObserver` + 80px hysteresis, synchronized mouse & keyboard (ArrowLeft/Right/Home/End, Shift for 48px step) panel resizers, Deki session CRUD + unread tracking, desktop & mobile tracker sidebar positioning/CSS variables, `MountOnceWhenOpened` overlays for BotBrowser / DekiSurface / DiscoverPanel, `ModeSurface` / `detailView` / `SetupReadinessJourney`, `ChatNotificationBubbles`, `OnboardingTutorial`, `AgentDebugPanel`, `MusicFloatingWidget` / `MusicToolbarPlayer`, desktop `UserStatusBar variant="strip"`, and `MobileTabBar`.
