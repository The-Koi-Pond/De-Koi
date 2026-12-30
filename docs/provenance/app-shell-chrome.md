# Clean-Room Spec: App Shell Chrome, Providers & Startup (`src/app/`)

Issue: `#1580` (Batch TA-3b)

## Scope

Rebuild the following 11 files under `src/app/` from this specification alone without copying legacy source text:

1. `src/app/AppExperience.tsx`
2. `src/app/providers/CustomThemeInjector.tsx`
3. `src/app/providers/extension-runtime.ts`
4. `src/app/startup/range-slider-sync.ts`
5. `src/app/shell/detail-route-registry.tsx`
6. `src/app/shell/WindowTitleBar.tsx`
7. `src/app/shell/AppFindOverlay.tsx`
8. `src/app/shell/TopBar.tsx`
9. `src/app/shell/MobileTabBar.tsx`
10. `src/app/shell/ModalRenderer.tsx`
11. `src/app/shell/RightPanel.tsx`

## Global Constraints

- Follow repository ESLint, Prettier, TypeScript (`tsc -b`), `knip`, and architecture-boundary rules.
- Never import `useMutation` directly from `@tanstack/react-query` (use `src/shared/hooks/use-mutation` if needed).
- Preserve all CSS classes referenced by `src/styles/globals/03-base-shell.css` and `04-surfaces-components.css` (`mari-window-titlebar`, `mari-window-titlebar-slim`, `mari-window-controls`, `mari-window-control`, `mari-window-control-mac`, `mari-window-control-{close,minimize,maximize}`, `mari-titlebar-content`, `mari-title-drag-region`, `mari-titlebar-action`, `mari-titlebar-action-active`, `mari-title-home-button`, `mari-title-icon`, `mari-window-actions`, `mari-window-actions-divider`, `mari-topbar`, `mari-mobile-tab-bar`, `mari-right-panel-content`, `mari-right-panel-header`, `de-koi-body`, `de-koi-icon-target`, `de-koi-people-switch`, `de-koi-people-switch-tab`, `de-koi-display-title`).
- Preserve mobile (`390x844`) and desktop layering, z-indices, safe-area offsets, and touch targets (`min-h-11` in mobile tools sheet).
- Preserve every existing unit test contract in `AppFindOverlay.spec.tsx`, `CustomThemeInjector.spec.tsx`, `extension-runtime.spec.ts`, `MobileTabBar.spec.tsx`, `RightPanel.spec.tsx`, `TopBar.spec.tsx`, `WindowTitleBar.spec.tsx`, and `titlebar-navigation-css.spec.ts`.

---

## 1. `src/app/AppExperience.tsx`

Exports: `export function AppExperience()`.

### Behavior

- Selects `theme`, `followSystemTheme`, `setTheme`, `fontSize`, `language`, `visualTheme`, and `fontFamily` from `useUIStore` (`../shared/stores/ui.store`).
- Runs startup hooks `useChatSwitchEffects()` (`./startup/chat-switch-effects`) and `useRemoteRuntimeStartupHealthCheck()` (`./startup/remote-runtime-health`).
- Installs `installRangeSliderSync()` (`./startup/range-slider-sync`) in a mount effect and returns its cleanup function.
- **System theme sync**: when `followSystemTheme` is true and `typeof window.matchMedia === "function"`, queries `window.matchMedia("(prefers-color-scheme: light)")`, immediately calls `setTheme(query.matches ? "light" : "dark")`, listens to `"change"` events to keep syncing, and removes the listener on cleanup.
- **DOM attribute & style sync**:
  - Sets `document.documentElement.dataset.theme = theme` and `document.documentElement.style.colorScheme = theme`.
  - Sets `document.documentElement.dataset.visualTheme = visualTheme` when `visualTheme && visualTheme !== "default"`; otherwise deletes `document.documentElement.dataset.visualTheme`.
  - Sets `document.documentElement.style.fontSize = `${fontSize}px``.
  - Sets `document.documentElement.lang = language`.
  - Normalizes `fontFamily` by trimming and stripping one pair of matching outer single or double quotes. If non-empty, sets `--font-user` on `document.documentElement.style` to a double-quoted CSS string with internal backslashes and double quotes escaped; otherwise removes `--font-user`.
- **Custom font loading**:
  - Fetches `fontsApi.list<CustomFontFace[]>()` (`../shared/api/settings-assets-api`) on mount and whenever `window` receives a `"marinara-fonts-updated"` event.
  - Each font record has `{ filename: string; family: string; url?: string; absolutePath?: string; weight?: string; style?: string; unicodeRange?: string | null }`.
  - Resolves source URL via `(await resolveFontFileUrl(font.filename, font.absolutePath).catch(() => "")) || font.url` (`../shared/api/local-file-api`). Skips entries missing a resolved source or family.
  - Determines `@font-face` `format(...)` from `font.filename`: `.woff2` -> `"woff2"`, `.woff` -> `"woff"`, `.otf` -> `"opentype"`, otherwise `"truetype"`.
  - Emits `@font-face` rules with escaped `font-family`, `src: url(...) format(...)`, `font-weight: ${font.weight ?? "400"}`, `font-style: ${font.style ?? "normal"}`, `font-display: swap`, and optional `unicode-range: ${font.unicodeRange};`.
  - Writes combined CSS into `<style id="marinara-custom-fonts">` appended to `document.head` (reusing if already present).
  - Guards async updates with a `cancelled` flag and cleans up the window listener on unmount.
- **Render**:
  - Renders a React fragment containing:
    1. `<CoreModuleRuntimeProvider />` (from `../features/shell/plugins/shell`)
    2. `<CustomThemeInjector />` (from `./providers/CustomThemeInjector`)
    3. `<AppShell />` (from `./shell/AppShell`)
    4. `<ModalRenderer />` (from `./shell/ModalRenderer`)
    5. `<AppDialogRenderer />` (from `../shared/components/ui/AppDialogRenderer`)
    6. `<Toaster />` from `sonner` with:
       - `position="top-center"`
       - `theme={theme}`
       - `closeButton`
       - `mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 3.75rem)" }}`
       - `toastOptions={{ style: { background: "var(--card)", border: "1px solid var(--border)", color: "var(--foreground)", userSelect: "text", WebkitUserSelect: "text" } }}`

---

## 2. `src/app/providers/CustomThemeInjector.tsx`

Exports: `export function CustomThemeInjector()`. Returns `null`.

### Dependencies

- `useExtensions`, `useThemes` from `../../features/shell/settings/customization`
- `stripDangerousCss` from `../../shared/lib/chat-css`
- `extensionHasRunnableJavaScript` from `../../shared/lib/extension-import`
- `executeCustomExtensionJavaScript` from `./extension-runtime`
- `isInjectableExtensionCss`, `isInjectableThemeCss` from `../../engine/contracts/customization-content`
- `EXTENSION_CONSENT_CHANGED_EVENT`, `extensionConsentEventAffects`, `extensionConsentFingerprint`, `extensionDeviceConsentStore` from `../../shared/lib/extension-device-consent`
- `currentRuntimeConsentScope` from `../../shared/api/customization-api`
- `extensionCompatibilityAllowsActivation` from `../../engine/contracts/extension-compatibility`
- Types: `InstalledExtension`, `Theme`.

### Behavior

- Uses stable empty-array constants (`EMPTY_EXTENSIONS`, `EMPTY_THEMES`) when query data is undefined so effects do not thrash.
- `activeTheme`: first entry in custom themes that is a truthy object with truthy `isActive`, or `null`.
- Helper `extensionCanRun(ext)`: calls `extensionCompatibilityAllowsActivation(ext)` in a try/catch returning `false` on error.
- **Consent change subscription**: listens on `globalThis` for `EXTENSION_CONSENT_CHANGED_EVENT`. When `extensionConsentEventAffects(event, currentRuntimeConsentScope(), installedExtensions.map(e => e.id))` is true, increments a `consentRevision` counter.
- **Async consent verification**: on `[installedExtensions, consentRevision]`, computes per-extension device-local consent for each enabled, compatible extension by awaiting `extensionConsentFingerprint(ext)` and reading `extensionDeviceConsentStore.read(runtimeScope, ext.id, fingerprint)`. Stores `{ extensions: installedExtensions, runtimeScope, activation }` (only when not cancelled). Logs errors via `console.error("[Extensions] Device activation could not be verified:", error)`.
- **Theme CSS injection**:
  - Style element id: `"marinara-custom-theme"`.
  - If `!activeTheme || !isInjectableThemeCss(activeTheme.css)`, removes any existing element and returns.
  - Otherwise creates/reuses `<style id="marinara-custom-theme">` in `document.head`, sets `textContent = stripDangerousCss(activeTheme.css)`, and removes it on cleanup.
- **Extension CSS injection**:
  - Prefix: `"marinara-ext-"`.
  - Immediately removes any existing `style[id^="marinara-ext-"]` nodes.
  - Guards on `verifiedActivation.extensions === installedExtensions && verifiedActivation.runtimeScope === currentRuntimeConsentScope()` so mutated/updated extensions never inject before async fingerprint verification completes.
  - For each extension that is truthy, `enabled`, `extensionCanRun(ext)`, `verifiedActivation.activation[ext.id]?.css`, and `isInjectableExtensionCss(ext.css)`, creates `<style id="marinara-ext-${ext.id}">` in `document.head` with `stripDangerousCss(ext.css)`.
  - Cleanup removes all `style[id^="marinara-ext-"]`.
- **Extension JS execution**:
  - Prefix: `"marinara-ext-js-"`.
  - Removes any `[id^="marinara-ext-js-"]` nodes.
  - Applies the same `verifiedActivation` reference & `runtimeScope` guard.
  - For each extension that is truthy, `enabled`, `extensionCanRun(ext)`, `verifiedActivation.activation[ext.id]?.javascript`, and `extensionHasRunnableJavaScript(ext)`, calls `executeCustomExtensionJavaScript(ext)` in a try/catch (logging `[Extension:${ext.name}] Failed to execute:`) and stores `running.cleanup`.
  - Cleanup invokes all collected cleanup functions.

---

## 3. `src/app/providers/extension-runtime.ts`

### Exports

- `export type ExtensionRuntimeDeps`:
  - `console?: Pick<Console, "error" | "warn">`
  - `createObjectUrl?: (blob: Blob) => string`
  - `importModule?: (url: string) => Promise<unknown>`
  - `now?: () => number`
  - `random?: () => number`
  - `revokeObjectUrl?: (url: string) => void`
  - `storage?: Pick<StorageGateway, "list" | "get" | "create" | "update" | "delete">`
- `export type RunningExtensionScript = { cleanup: () => void; execution: Promise<void> }`
- `export function executeCustomExtensionJavaScript(ext: RunnableExtension, deps?: ExtensionRuntimeDeps): RunningExtensionScript`
  - Where `RunnableExtension` picks `"id" | "name" | "js" | "storageNamespaceId" | "source" | "manifestVersion" | "permissions"` from `InstalledExtension` with `js: string`.

### Behavior

- Maintains a shared registry on `globalThis.__marinaraExtensionApis` (`Map<string, unknown>`).
- Generates a unique `apiKey = `${ext.id}-${now()}-${random().toString(36).slice(2)}``.
- Builds the `extensionAPI` object with:
  - `extensionId: ext.id`
  - `extensionName: ext.name`
  - `addStyle(css: string)`: appends `<style id="marinara-ext-js-style-${ext.id}-${now()}">` with `textContent = css` to `document.head`, registers `() => style.remove()` for cleanup, returns the style element.
  - `addElement(parent: Element | string, tag: string, attrs?: Record<string, string>)`: resolves `parent` via `document.querySelector` if string (returning `null` if missing), creates element, applies `innerHTML` / `textContent` / `setAttribute`, appends to target, registers `() => el.remove()`, returns element.
  - `storage`: `createExtensionStorageApi(extensionStorage, ext.storageNamespaceId ?? ext.id)` (`./extension-storage-api`, defaulting `extensionStorage` to `storageApi`).
  - `on(target: EventTarget, event: string, handler: EventListenerOrEventListenerObject)`: calls `addEventListener`, registers `removeEventListener`.
  - `setInterval(fn: () => void, ms: number)`: calls `window.setInterval`, registers `window.clearInterval`, returns timer id.
  - `setTimeout(fn: () => void, ms: number)`: calls `window.setTimeout`, registers `window.clearTimeout`, returns timer id.
  - `observe(target: Element | string, callback: MutationCallback, options?: MutationObserverInit)`: resolves target (returns `null` if missing), creates `MutationObserver`, observes with `options || { childList: true, subtree: true }`, registers `observer.disconnect()`, returns observer.
  - `onCleanup(fn: () => void)`: invokes `fn()` immediately if already disposed, otherwise pushes to cleanup list.
- **Package permission gating**: if `ext.source === "package" || ext.manifestVersion != null`:
  - Checks `new Set(ext.permissions ?? [])`.
  - Deletes `addStyle` if `"ui:styles"` is absent.
  - Deletes `storage` if `"storage:plugin-memory"` is absent.
  - Deletes `addElement`, `on`, `setInterval`, `setTimeout`, `observe`, `onCleanup` if `"runtime:dom"` is absent.
  - Legacy extensions (`source: "file"` with no `manifestVersion`) keep the full helper surface.
- **Module execution**:
  - Sanitizes `ext.name` for `sourceURL` (non-alphanumeric/`_-` collapsed to `-`, trimmed of leading/trailing `-`, sliced to 80 chars, fallback `"extension"`).
  - Builds ES module source that reads `const marinara = globalThis.__marinaraExtensionApis?.get(<JSON apiKey>);`, throws if falsy, wraps `ext.js` inside `const executeExtension = function(marinara) {\n${ext.js}\n};`, executes `executeExtension.call(globalThis, marinara);`, includes `export {};` and `//# sourceURL=marinara-extension-${sourceName}.js`.
  - Wraps in `new Blob([moduleSource], { type: "text/javascript" })`, creates object URL via `deps.createObjectUrl ?? URL.createObjectURL.bind(URL)`, stores `extensionAPI` in `globalThis.__marinaraExtensionApis` under `apiKey`.
  - Starts `importModule(objectUrl)` (default `import(/* @vite-ignore */ url)`).
  - On catch: if not `disposed`, logs `[Extension:${ext.name}] Failed to execute:` via `logger.error` and runs cleanups.
  - In finally: revokes object URL (if not already revoked) and deletes `apiKey` from `__marinaraExtensionApis`.
- **`cleanup()`**: marks `disposed = true`, revokes object URL if still active, deletes `apiKey` from `__marinaraExtensionApis` immediately (even before module import settles), and splices & runs every registered cleanup in try/catch (logging `logger.warn` on cleanup error).

---

## 4. `src/app/startup/range-slider-sync.ts`

Exports: `export function installRangeSliderSync(): () => void`.

### Behavior

- Computes clamped percentage `0..100` for an `HTMLInputElement` (`min = Number(input.min || 0)`, `max = Number(input.max || 100)`, `value = Number(input.value || 0)`, `span = max - min`; if `Number.isFinite(span) && span > 0`, `((value - min) / span) * 100`, else `0`) and sets `input.style.setProperty("--range-progress", `${clamped}%`)`.
- Captures `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")` once at module evaluation time.
- **Idempotent value-setter patch**:
  - Marks our patched setter function with a module-private `Symbol`.
  - If the currently installed setter already carries the symbol, leaves it alone and returns a no-op disposer.
  - Otherwise defines `HTMLInputElement.prototype.value` with a wrapper setter that calls the native setter and, when `this.type === "range"`, updates `--range-progress`.
  - Disposer restores the native descriptor only if the current setter is still our patched setter.
- On `installRangeSliderSync()`:
  - Syncs all existing `input[type="range"]` in `document`.
  - Installs a `MutationObserver` on `document.body` (`{ childList: true, subtree: true }`) that syncs any added range input or range inputs inside added `Element` subtrees.
  - Registers capture-phase listeners on `document` for `"input"`, `"change"`, `"focusin"`, and `"pointerover"` that sync `event.target` when it is an `HTMLInputElement` with `type === "range"`.
  - Installs the value setter patch.
  - Returns a cleanup function that disconnects the observer, removes all four capture listeners, and disposes the value setter patch.

---

## 5. `src/app/shell/detail-route-registry.tsx`

### Exports

- `export type DetailRouteState`:
  ```ts
  export type DetailRouteState = {
    characterDetailId: string | null;
    characterLibraryOpen: boolean;
    lorebookDetailId: string | null;
    presetDetailId: string | null;
    connectionDetailId: string | null;
    agentDetailId: string | null;
    toolDetailId: string | null;
    personaDetailId: string | null;
    regexDetailId: string | null;
  };
  ```
- `export function getDetailRouteView(state: DetailRouteState): ReactNode | null`

### Behavior

- Lazily imports 9 detail views via `React.lazy` from their feature `shell` entrypoints:
  - `CharacterEditor`, `CharacterLibraryView` from `../../features/catalog/characters/shell`
  - `LorebookEditor` from `../../features/catalog/lorebooks/shell`
  - `PresetEditor` from `../../features/catalog/presets/shell`
  - `ConnectionEditor` from `../../features/shell/connections/shell`
  - `AgentEditor`, `ToolEditor` from `../../features/catalog/agents/shell`
  - `PersonaEditor` from `../../features/catalog/personas/shell`
  - `RegexScriptEditor` from `../../features/catalog/regex-scripts/shell`
- Evaluates routes in exact priority order and renders the first active view (or `null` if none):
  1. `regexDetailId` -> `<RegexScriptEditor />`
  2. `personaDetailId` -> `<PersonaEditor />`
  3. `toolDetailId` -> `<ToolEditor />`
  4. `agentDetailId` -> `<AgentEditor />`
  5. `connectionDetailId` -> `<ConnectionEditor />`
  6. `presetDetailId` -> `<PresetEditor />`
  7. `characterDetailId` -> `<CharacterEditor />`
  8. `characterLibraryOpen` -> `<CharacterLibraryView />`
  9. `lorebookDetailId` -> `<LorebookEditor />`

---

## 6. `src/app/shell/WindowTitleBar.tsx`

Exports: `export function WindowTitleBar(props)`.

### Props

- `dekiOpen?: boolean` (default `false`)
- `onOpenDeki?: () => void`
- `onGoHome?: () => void`
- `leftSidebarPanel?: AppShellLeftSidebarPanel` (default `"chats"`)
- `onLeftSidebarPanelChange?: (panel: AppShellLeftSidebarPanel) => void`
- `titlebarAccessory?: ReactNode`
- `navInRail?: boolean` (default `false`)

### Behavior

- Infers desktop platform (`"darwin" | "windows" | "linux"`) once via `useMemo` from `navigator.platform` and `navigator.userAgent` (defaults to `"windows"` when `navigator` is undefined; checks `mac`/`mac os`, then `linux`/`x11`).
- Calls `hasDesktopWindowControls()` (`../../shared/api/window-controls-api`) via `useMemo`.
- Tracks `{ fullscreen, maximized }` (`DesktopWindowVisualState`). When `hasWindowControls` is true, fetches initial state via `getDesktopWindowVisualState()` (falling back to `{ fullscreen: false, maximized: false }` on error) and subscribes to `onDesktopWindowVisualStateChanged`, cleaning up the unlisten handle safely even if unmounted before the promise resolves.
- Window actions (`"close" | "minimize" | "maximize" | "fullscreen"`):
  - `"minimize"` -> `minimizeDesktopWindow()`
  - `"maximize"` -> `toggleDesktopWindowMaximize().then(setWindowVisualState)`
  - `"fullscreen"` -> `toggleDesktopWindowFullscreen().then(setWindowVisualState)`
  - `"close"` -> `requestGuardedAppClose()` (`../../shared/lib/app-close-guard`)
  - On rejection, refreshes visual state and shows `toast.error(toUserMessage(error, { fallback: "That window action didn't work. Try again." }))`.
- Drag region handlers:
  - `onMouseDown`: if `hasWindowControls && event.button === 0 && event.detail <= 1`, calls `startDesktopWindowDrag().catch(() => {})`.
  - `onDoubleClick`: invokes `runWindowAction("maximize")`.
- `goHome`: calls `setActiveChatId(null)`, `closeAllDetails()`, `closeRightPanel()`, and `onGoHome?.()`.
- Uses `useIsHomeSurface(dekiOpen)` (`./use-home-surface`) to highlight the Home button (`aria-current={isHomeSurface ? "page" : undefined}`).
- **Early return**: if `navInRail && !hasWindowControls && !titlebarAccessory`, returns `null`.
- **Native window controls**:
  - Only rendered when `hasWindowControls` is true.
  - Wrapped in `<div className={cn("mari-window-controls flex h-full shrink-0 items-center", platform === "darwin" ? "order-first gap-2 pl-2 pr-3" : "order-last gap-1 pl-3 pr-2")} aria-label="Window controls">` stopping `mouseDown` and `doubleClick` propagation.
  - Action order: macOS (`darwin`) renders `["close", "minimize", "fullscreen"]` on the left; Windows/Linux renders `["minimize", "maximize", "close"]` on the right.
  - Labels:
    - `"fullscreen"`: `"Exit Full Screen"` when fullscreen else `"Enter Full Screen"`
    - `"maximize"`: `"Restore"` when maximized else `"Maximize"`
    - `"minimize"`: `"Minimize"`, `"close"`: `"Close"`
  - Each button has `aria-label={`${label} window`}`, `title={label}`, `className` with `mari-window-control mari-window-control-${action === "fullscreen" ? "maximize" : action}` and `mari-window-control-mac` on darwin.
  - Icons: `Minus` for minimize, `Square` when expanded or `Maximize2` otherwise for maximize/fullscreen, `X` for close.
- **Header layout**:
  - `<header data-component="WindowTitleBar" className={cn("mari-window-titlebar relative z-40 flex shrink-0 items-center overflow-visible", navInRail && "mari-window-titlebar-slim")}>` with drag/double-click handlers.
  - When `platform === "darwin" && hasWindowControls`, renders window controls first.
  - When `!navInRail`, renders `<ChatTitleControls className="pl-2.5 pr-0" dekiOpen={dekiOpen} leftSidebarPanel={leftSidebarPanel} onLeftSidebarPanelChange={onLeftSidebarPanelChange} onOpenDeki={onOpenDeki} onGoHome={onGoHome} hideHome />`.
  - `.mari-titlebar-content` (`flex h-full min-w-0 flex-1 items-center`):
    - `.mari-title-drag-region` (`flex h-full min-w-0 flex-1 items-center justify-start pl-0.5 pr-3`) with drag/double-click handlers:
      - When `!navInRail`, renders icon-only Home button (`aria-label="Home"`, `title="Home"`, `className` including `mari-titlebar-action mari-title-home-button de-koi-icon-target` and `mari-titlebar-action-active` when active, `<Home className="mari-title-icon" size="0.95rem" aria-hidden />`, active indicator underline bar, NO text content and NO `/favicon.png` image, stops mouseDown/doubleClick propagation).
      - When `titlebarAccessory` is provided, renders `<div className="ml-2 hidden min-w-0 md:flex">{titlebarAccessory}</div>` inside `.mari-title-drag-region` (NOT inside `.mari-window-actions`).
    - When `!navInRail`, renders `.mari-window-actions` (`flex h-full shrink-0 items-center gap-2`, stopping mouseDown/doubleClick propagation) containing `<PanelNavButtons />` and `<span className="mari-window-actions-divider" aria-hidden />`.
  - When `platform !== "darwin" && hasWindowControls`, renders window controls last.

---

## 7. `src/app/shell/AppFindOverlay.tsx`

Exports: `export function AppFindOverlay()`.

### Behavior

- Listens on `window` for `"keydown"` in capture phase (`true`):
  - `(event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f"`: calls `event.preventDefault()`, seeds `query` from current window text selection if non-empty, `<= 120` chars, and single-line (no `\n`), opens overlay, and on `requestAnimationFrame` focuses & selects the find input.
  - When `open`:
    - `event.key === "Escape"`: calls `event.preventDefault()`, `event.stopPropagation()`, closes overlay, and clears active highlight attribute.
    - `event.key === "Enter" && event.target === inputRef.current`: calls `event.preventDefault()` and steps to next match (or previous with `event.shiftKey`). Does NOT intercept Enter in any other input/textarea.
- Debounces DOM searches by `120ms` (`setTimeout`) whenever `open` or `query` changes; cancels pending timer on dependency change or unmount.
- DOM search (`collectMatches`):
  - Trims and lowercases query; returns `[]` if empty.
  - Uses `document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, ...)` accepting text nodes whose trimmed lowercase text includes the needle and whose nearest searchable ancestor element is visible (`display !== "none"`, `visibility !== "hidden"`, `opacity !== "0"`), not inside `[data-app-find-overlay]`, not inside `[inert]`, and not inside `script`, `style`, `noscript`, or `svg`.
  - Deduplicates matched ancestor elements in document order.
- Active match highlighting:
  - Marks the current match element with `data-marinara-find-active="true"`, removes it from the previous element on change/close/unmount, and scrolls it into view (`scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" })`).
  - Wraps navigation index around (`(activeIndex + direction + matches.length) % matches.length`).
- Render when `open` is false: `null`.
- Render when `open` is true:
  - Container `<div data-app-find-overlay className="fixed right-4 top-[4.6rem] z-[80] flex min-w-[18rem] max-w-[calc(100vw-2rem)] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--popover)]/95 p-1.5 text-xs text-[var(--foreground)] shadow-2xl backdrop-blur-xl">`.
  - Inline `<style>` highlighting `[data-marinara-find-active="true"]` with primary outline and tinted background.
  - `<Search>` icon, `<input ref={inputRef} value={query} onChange={...} placeholder="Find..." />`.
  - Match count span showing `${activeIndex + 1}/${matches.length}` when matches exist, `"0/0"` when query is non-empty with zero matches, or empty string when query is blank.
  - Previous match button (`title="Previous match"`, disabled when `matches.length === 0`, `<ChevronUp>`), Next match button (`title="Next match"`, disabled when `matches.length === 0`, `<ChevronDown>`), and Close button (`title="Close find"`, `<X>`).

---

## 8. `src/app/shell/TopBar.tsx`

Exports: `export function TopBar(props)`.

### Props

- `dekiOpen?: boolean` (default `false`)
- `onOpenDeki?: () => void`
- `onGoHome?: () => void`
- `onShowChatList?: () => void`
- `onOpenHelp?: () => void`

### Behavior

- Mobile-only chat header (`md:hidden`). Returns `null` when `activeChatId` is null/falsy.
- Reads `activeChatId`, `activeChat`, `setActiveChatId` from `useChatStore`; `closeRightPanel`, `setTrackerPanelOpen`, `closeAllDetails` from `useUIStore`.
- Loads chat via `useChat(activeChatId)` (`../../features/catalog/chats/index`), preferring `activeChat` when `activeChat.id === activeChatId`, else `queriedChat ?? null`.
- Normalizes character IDs via `normalizeChatCharacterIds(chat?.characterIds)` and loads summaries via `useChatSurfaceCharacterSummariesByIds(characterIds, characterIds.length > 0)`.
- Reads `rightSlot` from `useTopBarActions()` (`../../shared/components/mobile-shell-actions`).
- Resolves display name via `getConnectedChatDisplayName(chat)` (fallback `"Chat"`).
- When `chat?.mode === "conversation"` (`showStatus`):
  - Parses metadata via `parseChatMetadata(chat?.metadata)`.
  - Queries conversation settings via `useQuery({ queryKey: conversationSettingsKeys.settings, queryFn: conversationSettingsApi.settings.get, enabled: showStatus })` to read `statusMessagesEnabledByDefault === true`.
  - Computes per-character status detail via `resolveConversationStatusDisplay(extensions, chatMeta, statusMessagesEnabledByDefault)` and `getConversationCharacterStatusDetail(...)`.
  - Computes presence dot class via `presenceDotClass(status)` for valid statuses (`"online" | "idle" | "dnd" | "offline"`).
- **Popovers & dismissal**:
  - Tracks `charPopup: number | null` (multi-character avatar popup) and `statusPopupOpen: boolean` (single-character full status dialog).
  - Resets both when `activeChatId` changes, and closes `statusPopupOpen` when single-character status is no longer shown.
  - Listens on `document` for `"keydown"` Escape whenever either popover is open, closing both.
  - Renders a full-screen click-away backdrop (`fixed inset-0 z-40`) when either popover is open.
- **Back button** (`aria-label="Back"`, `title="Back"`, `h-10 w-10`): closes popovers, sets `activeChatId(null)`, calls `closeAllDetails()`, `closeRightPanel()`, `setTrackerPanelOpen(false)`, `onShowChatList?.()`, `onGoHome?.()`.
- **Avatars**:
  - If `characters && characters.length > 1`: stacked overlapping avatars (up to 3, spaced 20px apart, optional `+N` badge for > 3), each clickable button (`aria-label={c.data?.name ?? "Character"}`) toggling a `z-50` card showing character name and conversation status detail. Uses `CharacterAvatarImage` (`thumbnailSize={128}`, `upgradeToFullResolution`) when `avatarPath` exists, else initial letter fallback.
  - Else if `firstChar`: single `h-8 w-8 rounded-xl` avatar (or initial fallback) with optional presence dot.
  - Else: initial letter tile from `chatName || "?"`.
- **Title & single-character status**:
  - Truncated title span (`chatName || "Chat"`).
  - When `activity` is non-empty and `(!characters || characters.length <= 1)`:
    - Renders toggle button with `aria-label={`Show full status for ${firstCharacterName}`}`, `aria-expanded={statusPopupOpen}`, `aria-haspopup="dialog"`, `aria-controls="mobile-character-status-popover"`.
    - When `statusPopupOpen`, renders `<div id="mobile-character-status-popover" role="dialog" aria-label={`Full status for ${firstCharacterName}`} className="... z-50 ...">{activity}</div>`.
- **Right actions**: renders Help button (`aria-label="Help"`, `title="Help"`, `h-10 w-10`, `<HelpCircle>`) when `onOpenHelp` is provided, plus `rightSlot`.
- Header element: `<header data-component="TopBar" className="mari-topbar relative z-30 flex h-[3.25rem] flex-shrink-0 items-center gap-2 px-2 md:hidden">`.

---

## 9. `src/app/shell/MobileTabBar.tsx`

Exports: `export function MobileTabBar(props)`.

### Props

- `dekiOpen: boolean`
- `leftSidebarPanel: AppShellLeftSidebarPanel`
- `toolsSheetOpen: boolean`
- `toolsSheetRef: RefObject<HTMLDivElement | null>`
- `trackerPanelVisible: boolean`
- `onToolsSheetOpenChange: (open: boolean | ((open: boolean) => boolean)) => void`
- `onLeftSidebarPanelChange: (panel: AppShellLeftSidebarPanel) => void`
- `onToggleDeki: () => void`
- `onGoHome: () => void`
- `onOpenDiscover: () => void`

### Behavior

- Mobile-only bottom tab bar + tools bottom sheet (`md:hidden`). Returns `null` when `useChatStore((s) => s.activeChatId) !== null`.
- `closeAll()`: sets `toolsSheetOpen` false, `leftSidebarPanel` to `null`, calls `closeRightPanel()` and `closeAllDetails()`.
- **Tab active states**:
  - `isTools = rightPanelOpen || toolsSheetOpen`
  - `isChats = leftSidebarPanel === "chats" && !rightPanelOpen && !toolsSheetOpen && !trackerPanelVisible`
  - `isDeki = leftSidebarPanel === "deki" && !rightPanelOpen && !toolsSheetOpen && !trackerPanelVisible` (NOT driven by `dekiOpen`!).
- **Tab actions**:
  - `"Chats"`: toggles `leftSidebarPanel` `"chats"` via `closeAll()` then `onLeftSidebarPanelChange("chats")` if it was not already `"chats"`.
  - `"Deki-senpai"`: toggles `leftSidebarPanel` `"deki"` via `closeAll()` then `onLeftSidebarPanelChange("deki")` if it was not already `"deki"` (does not call `onGoHome`).
  - `"Tools"`: if `rightPanelOpen` closes right panel; else if `toolsSheetOpen` closes sheet; else closes left sidebar & details and opens tools sheet.
- **Tools bottom sheet** (rendered when `toolsSheetOpen`):
  - Scrim backdrop: `fixed inset-0 bg-black/50 backdrop-blur-sm md:hidden`, `style={{ zIndex: 65 }}`, clicking calls `closeAll()`.
  - Sheet dialog: `ref={toolsSheetRef}`, `role="dialog"`, `aria-modal="true"`, `aria-label="Tools panels"`, `tabIndex={-1}`, `style={{ zIndex: 70, bottom: "calc(3.5rem + env(safe-area-inset-bottom))", paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}`.
  - Renders two `<section>` groups in exact order: `"Library"` (`LIBRARY_NAV_ITEMS`) and `"Tools"` (`TOOLS_NAV_ITEMS`) from `../../shared/components/shell-navigation`.
  - Each grid button (`min-h-11`): preloads panel on focus/pointerEnter/pointerDown when `isShellPanelDestination(item.destination)`. Clicking `"discover"` runs `closeAll(); onOpenDiscover();`; clicking a panel destination toggles that right panel via `openPanel`. Highlights active destination with primary styling.
- **Bottom `<nav aria-label="Main navigation">`**:
  - Classes include `mari-mobile-tab-bar fixed bottom-0 left-0 right-0 ... pb-[env(safe-area-inset-bottom)] md:hidden`, inline styles `{ zIndex: 80, isolation: "isolate", transform: "translateZ(0)", willChange: "transform" }`.
  - Renders 3 tab buttons (`Chats`, `Deki-senpai`, `Tools`) with `aria-label={label}`, `aria-pressed={active}`, `className` using `de-koi-body` (14px semantic body role, NO `text-[0...` arbitrary tiny text classes!), icon (`MessageSquare`, `MessageCircleHeart`, `LayoutGrid`), active top pill indicator, and visible label text.

---

## 10. `src/app/shell/ModalRenderer.tsx`

Exports: `export function ModalRenderer()`.

### Behavior

- Reads `modal` and `closeModal` from `useUIStore`. Returns `null` if `!modal?.type`.
- Lazy-loads modal components from feature `shell` barrels (except `CreditsModal` imported directly from `./CreditsModal`) and wraps rendered modal in `<Suspense fallback={null}>`.
- Supported `modal.type` mappings (all pass `open` and `onClose={closeModal}`):
  - `"create-character"` -> `CreateCharacterModal`
  - `"import-character"` -> `ImportCharacterModal`
  - `"card-lint"` -> `CardLintModal` (spreads `modal.props as Omit<CardLintModalProps, "open" | "onClose">`)
  - `"card-check"` -> `CardCheckModal` (spreads `modal.props as Omit<CardCheckModalProps, "open" | "onClose">`)
  - `"character-maker"` -> `CharacterMakerModal`
  - `"create-lorebook"` -> `CreateLorebookModal` (spreads `(modal.props ?? {}) as CreateLorebookModalDefaults`)
  - `"import-lorebook"` -> `ImportLorebookModal`
  - `"lorebook-maker"` -> `LorebookMakerModal`
  - `"lorebook-keeper-review"` -> `LorebookKeeperReviewModal`
  - `"save-moment-lore-draft"` -> `SaveMomentLoreDraftModal` (spreads `(modal.props ?? {}) as Omit<SaveMomentLoreDraftModalProps, "open" | "onClose">`)
  - `"create-preset"` -> `CreatePresetModal`
  - `"import-preset"` -> `ImportPresetModal`
  - `"import-persona"` -> `ImportPersonaModal`
  - `"persona-maker"` -> `PersonaMakerModal`
  - `"create-connection"` -> `CreateConnectionModal`
  - `"create-persona"` -> `CreatePersonaModal`
  - `"st-bulk-import"` -> `STBulkImportModal`
  - `"character-card-update"` -> `CharacterCardUpdateModal`
  - `"credits"` -> `CreditsModal`
  - default -> `null`

---

## 11. `src/app/shell/RightPanel.tsx`

Exports: `export function RightPanel({ onCollapse }: { onCollapse?: () => void } = {})`.

### Behavior

- Lazily constructs panel components from `RIGHT_PANEL_LOADERS` (`./right-panel-loaders`) for keys: `"bot-browser"`, `"characters"`, `"lorebooks"`, `"presets"`, `"connections"`, `"agents"`, `"personas"`, `"gallery"`, `"settings"`, `"help"`.
- Reads `rightPanel`, `closeRightPanel`, `rightPanelOpen` from `useUIStore`.
- **Escape key handling via `useEscapeOverlay(handler, open)`** (`../../shared/hooks/use-escape-overlay`):
  - Only active when `open` is true (does not consume Escape while closed).
  - Checks if `document.activeElement` is an editable element (`isContentEditable` or matches `input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select`).
  - If focused element is editable and outside `panelRef.current`, returns `false` (leaves Escape unhandled).
  - If focused element is editable and inside `panelRef.current`, blurs it and returns `true` (first Escape leaves the field; second Escape closes the panel).
  - Otherwise calls `close()` and returns `true`.
- **People panel switcher**:
  - When `panel` is in `PEOPLE_PANELS` (`"characters"` or `"personas"`), renders a `<div role="tablist" aria-label="Characters or personas" className="de-koi-people-switch min-w-0 flex-1">` in the header instead of the static icon+title.
  - Supports `ArrowLeft` / `ArrowRight` keyboard switching between `"characters"` and `"personas"`, preloading the target panel via `preloadRightPanelPanel`, calling `openRightPanel(next)`, and moving DOM focus to `#people-panel-tab-${next}`.
  - Each tab button has `id={`people-panel-tab-${option}`}`, `role="tab"`, `aria-selected={selected}`, `tabIndex={selected ? 0 : -1}`, `onPointerEnter` preloading, and `className="de-koi-people-switch-tab px-3"`.
- **Header & layout**:
  - `<section ref={panelRef} data-component="RightPanel" aria-label={title} className="mari-right-panel-content flex h-full flex-col">`.
  - Header `.mari-right-panel-header` (`h-12 flex-shrink-0 items-center bg-[var(--card)]/80 backdrop-blur-sm`):
    - If `onCollapse` is provided, renders `<ColumnCollapseButton onCollapse={onCollapse} />` on the left and omits the right close button.
    - If not a people panel, renders accent icon badge + `<h2 className="de-koi-display-title truncate text-sm font-semibold text-[var(--foreground)]">{title}</h2>`.
    - If `!onCollapse`, renders flush right close button (`aria-label={`Close ${title}`}`, `<X>`).
  - Scrollable body (`min-h-0 flex-1 overflow-y-auto`) wrapping `<ActivePanel />` inside `<Suspense fallback={...Loading...}>`.
