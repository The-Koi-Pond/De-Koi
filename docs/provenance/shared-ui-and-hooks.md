# Shared UI Primitives and Hooks Clean-Room Specification (`#1580`)

This specification defines the complete behavioral, accessibility, portal/z-index, responsive, and API contracts for the 22 remaining legacy UI primitives and hooks under `src/shared/components/` and `src/shared/hooks/`.

## Scope (22 files)

### Group A — Core Overlays, Media & Controls (11 files)

1. `src/shared/components/ui/Modal.tsx`
2. `src/shared/components/ui/ContextMenu.tsx`
3. `src/shared/components/ui/HelpTooltip.tsx`
4. `src/shared/components/ui/AppDialogRenderer.tsx`
5. `src/shared/components/ui/AvatarImage.tsx`
6. `src/shared/components/ui/ExportFormatDialog.tsx`
7. `src/shared/components/ui/DraftNumberInput.tsx`
8. `src/shared/components/ui/ExpandedTextarea.tsx`
9. `src/shared/components/ui/DekiWorkingWindow.tsx`
10. `src/shared/components/ui/TrackerPanelIcon.tsx`
11. `src/shared/components/mobile-shell-actions.tsx`

### Group B — Pickers, Image Generation, Speech & Shared Hooks (11 files)

12. `src/shared/components/ui/ImagePromptReviewModal.tsx`
13. `src/shared/components/ui/ImagePromptReviewHost.tsx`
14. `src/shared/components/ui/AvatarGenerationModal.tsx`
15. `src/shared/components/ui/GifPicker.tsx`
16. `src/shared/components/ui/CustomEmojiTagButton.tsx`
17. `src/shared/components/ui/SpeechToTextButton.tsx`
18. `src/shared/hooks/use-idle-detection.ts`
19. `src/shared/hooks/use-translate.ts`
20. `src/shared/hooks/use-tts.ts`
21. `src/shared/hooks/use-is-mobile.ts`
22. `src/shared/hooks/use-page-activity.ts`

## Global Constraints

- **Mutation wrapper rule:** Always import `useMutation` from `./use-mutation` (never from `@tanstack/react-query`).
- **Minimum font size rule:** Never use font sizes below `0.5625rem` (`9px`).
- **Strict `knip` hygiene:** Export only symbols specified below; keep `ImagePromptReviewHost.tsx` lazily importing `ImagePromptReviewModal.tsx` via `React.lazy`.
- **Tests in worktree:** Rebuilt files must satisfy all existing specs in `src/shared/components/ui/*.spec.tsx` and `src/shared/hooks/*.spec.tsx`.

## Portals, Z-Index, and Mobile (`390x844`) Contract

- `Modal`: `fixed inset-0 z-[90]`, `role="dialog"`, `aria-modal="true"`, `data-component="Modal"`, CSS class hooks `mari-modal`, `mari-modal-backdrop`, `mari-modal-panel`. Mobile safe-area padding `max-md:pt-[max(0.75rem,env(safe-area-inset-top))] max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))]`, panel width `max-w-[calc(100vw-1.5rem)]`, height `max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,52rem)]`. Registers with `useEscapeOverlay(() => { onClose(); return true; }, open)` so Escape closes ONLY the topmost overlay (critical for `phone-escape-overlays.spec.ts`). Traps Tab via `keepTabInside`.
- `ContextMenu`: `createPortal(..., document.body)`, `position: "fixed"`, `zIndex: 9999`, `role="menu"`, clamped to viewport (`4px` inset), registers with `useEscapeOverlay`.
- `HelpTooltip`: trigger uses `max-md:h-11 max-md:w-11` touch target on mobile; tooltip renders in `createPortal(..., document.body)` with `fixed z-[9999]`, `role="tooltip"`, clamped to viewport (`8px` inset).
- `ExpandedTextarea`: `createPortal(..., document.body)`, `fixed inset-0 z-[100]`, `max-md:pt-[env(safe-area-inset-top)]`, hides `"Collapse"` text on `max-md:hidden`.
- `GifPicker`: `createPortal(..., document.body)`, `fixed z-[9999]`, `max-w-[calc(100vw-1rem)]`; centers horizontally when `window.innerWidth < 480`, aligns right edge to `anchorRef` on wider viewports, pins `bottom` above `containerRef` or `anchorRef` top edge (`pad = 8`).
- `DekiWorkingWindow`: `fixed bottom-4 left-1/2 z-[10000] w-[calc(100vw-2rem)] max-w-64 -translate-x-1/2 sm:bottom-5 sm:left-auto sm:right-5 sm:w-64 sm:translate-x-0`.
- `SpeechToTextButton`: `h-11 w-11 sm:h-8 sm:w-8` for mobile touch ergonomics.
- `CustomEmojiTagButton`: tag button always visible on mobile (`max-md:opacity-100`).

---

## Detailed File Specifications

### 1. `Modal.tsx`

- Export `Modal` (`{ open: boolean; onClose: () => void; title: string; children: ReactNode; width?: string; onExited?: () => void }`, default `width = "max-w-md"`).
- Uses CSS transitions (150ms ease-out opacity/scale/translateY) with separate `mounted` and `animating: "enter" | "exit" | null` state:
  - When `open` turns true, sets `mounted = true`, cancels any prior `requestAnimationFrame`, and on next animation frame sets `animating = "enter"`.
  - When `open` turns false while `mounted`, sets `animating = "exit"`.
  - `onTransitionEnd` on the outer dialog unmounts (`setMounted(false); setAnimating(null); onExited?.()`) once per exit (`exitHandledRef`).
- Focus management:
  - Captures `document.activeElement` when `open` becomes true and restores focus when `open` turns false or on unmount (only if `previousFocus.isConnected`).
  - Focuses the header close button (`aria-label={\`Close ${title}\`}`) when `open && mounted`.
  - `onKeyDown` calls `keepTabInside(event, panelRef.current)` from `../../lib/focus-trap`.
- Registers `useEscapeOverlay(() => { onClose(); return true; }, open)`.
- Clicking backdrop overlay (`e.target === overlayRef.current`) calls `onClose()`.
- Header renders `<h2 id={titleId}>{title}</h2>` referenced by `aria-labelledby={titleId}`.

### 2. `ContextMenu.tsx`

- Export `interface ContextMenuItem { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean; destructive?: boolean }` and `ContextMenu` (`{ x: number; y: number; items: ContextMenuItem[]; onClose: () => void }`).
- Portal to `document.body`, `role="menu"`, clamps `left`/`top` within `[4, innerWidth/innerHeight - size - 4]`.
- Registers `useEscapeOverlay(() => { onClose(); return true; })`.
- Focuses first non-disabled `[role="menuitem"]` on mount; restores previous focus on unmount unless focus moved elsewhere (`active && active !== document.body && !menu?.contains(active)`).
- Keyboard handling:
  - `Tab`: calls `onClose()`.
  - `Escape`: `preventDefault()`, `stopPropagation()`, calls `onClose()`.
  - `ArrowDown` / `ArrowUp` / `Home` / `End`: cycles/jumps among enabled `[role="menuitem"]` buttons with `preventDefault()`, `stopPropagation()`, `.focus({ preventScroll: true })`.
- Outside dismissal registered after one `requestAnimationFrame`: `document` `mousedown` (outside menu), `window` `scroll` (capture `true`), `window` `resize`.
- Menu item buttons have `role="menuitem"`, `disabled={item.disabled}`, call `item.onSelect(); onClose();` on click.

### 3. `HelpTooltip.tsx`

- Export `HelpTooltip` (`{ text: string; size?: string | number; side?: "top" | "bottom" | "left" | "right"; className?: string; wide?: boolean }`, defaults `size = "0.75rem"`, `side = "top"`) and `LabelWithHelp` (`{ label: string; help: string; className?: string }`).
- Accessible label `Help: <first sentence truncated to 120 chars with ...>` (`aria-label`), `aria-expanded={show}`, `aria-controls` & `aria-describedby` set to `tooltipId` when open.
- Passive-open tracking (`openedPassivelyRef`): hovering (`onMouseEnter`) or focusing (`onFocus`) opens the tooltip passively so an immediate click keeps it open instead of toggling it shut; subsequent clicks toggle it.
- `onPointerDown` calls `preventDefault()` and `stopPropagation()`; `onClick` stops propagation and prevents default.
- Closes on `onMouseLeave`, `onBlur`, Escape key, or outside `pointerdown`.
- Computes portal coordinates in `useLayoutEffect` based on `side` (`top`, `bottom`, `left`, `right`) clamped to `pad = 8` inside viewport, initially `visibility: "hidden"` until `ready: true`.

### 4. `AppDialogRenderer.tsx`

- Export `AppDialogRenderer`.
- Subscribes to `useDialogStore((state) => state.dialog)` and uses `dismissActiveDialog`, `resolveActiveDialog` from `../../lib/app-dialogs`.
- Returns `null` when `!dialog`.
- Default title by kind: `title` if provided, else `"Notice"` (`alert`), `"Input Required"` (`prompt`), `"Confirm Action"` (`confirm` / `confirm-option`).
- Renders `<Modal open onClose={dismissActiveDialog} title={...} width="max-w-sm">`:
  - `prompt`: controlled input initialized from `dialog.defaultValue ?? ""`, auto-focused and selected via `setTimeout(..., 0)`, form submit calls `resolveActiveDialog(promptValue)`, Cancel (`dialog.cancelLabel ?? "Cancel"`) calls `dismissActiveDialog`, Confirm (`dialog.confirmLabel ?? "Confirm"`).
  - `confirm`: Cancel + Confirm (`resolveActiveDialog(true)`).
  - `confirm-option`: checkbox (`dialog.optionLabel`, optional `dialog.optionDescription`, initialized from `dialog.defaultChecked ?? false`) + Cancel + Confirm (`resolveActiveDialog({ confirmed: true, optionChecked })`).
  - `alert`: single button (`dialog.confirmLabel ?? "OK"`) calling `resolveActiveDialog(undefined)`.
- Destructive tone (`dialog.tone === "destructive"`) styles confirm button with `bg-[var(--destructive)]`.

### 5. `AvatarImage.tsx`

- Export `type AvatarImageSizeHint = 64 | 96 | 128 | 256`, `ResolvedAvatarImage` (`forwardRef<HTMLImageElement, ResolvedAvatarImageProps>`), and `AvatarImage`.
- **LRU cache (`resolvedAvatarSrcCache`, limit 128):** caches resolved URLs (including sentinel for missing) keyed by `JSON.stringify([src ?? "", avatarFilename ?? "", avatarFilePath ?? "", effectiveThumbnailSize ?? "full", upgradeToFullResolution ? "upgrade" : "preview"])`.
- Managed avatar resolution:
  - `hasManagedAvatar = Boolean(avatarFilename?.trim() || avatarFilePath?.trim())`.
  - `effectiveThumbnailSize = thumbnailSize && canGenerateAvatarThumbnail(avatarFilename, avatarFilePath, src) ? thumbnailSize : undefined`.
  - Never treats filesystem paths (`C:/...`, `//...`, `/Users/...`, `/home/...`, `/var/...`, `/data/...`, `/tmp/...`, `/opt/...`, `/private/...`) as `fallbackSrc` when `hasManagedAvatar` is true.
  - Uses `avatarFileUrlFromPath` (`syncFullSrc`) and `avatarThumbnailFileUrlFromPath` (`previewSrc`) synchronously when available; otherwise resolves asynchronously via `resolveAvatarThumbnailFileUrl` and/or `resolveAvatarFileUrl` (waiting for `IntersectionObserver` `rootMargin: "240px"` + `requestIdleCallback` timeout 600ms / 80ms fallback when `effectiveThumbnailSize` is set and element ref exists).
  - When `effectiveThumbnailSize` resolves a thumbnail URL and `!upgradeToFullResolution`, stops there without fetching full resolution.
  - Calls `onResolvedSrc?.(next)` on resolution.
- Crop handling:
  - Uses `normalizeAvatarCropValue`, `isLegacyAvatarCrop`, `getAvatarCropStyle` from `../../lib/utils`.
  - For modern source-rect `AvatarCrop` (`srcX`, `srcY`, `srcWidth`, `srcHeight`), computes pixel-exact `position: "absolute"`, `width`, `height`, `left`, `top`, `objectFit: "fill"` relative to `image.parentElement.getBoundingClientRect()` and `image.naturalWidth/naturalHeight` in `useLayoutEffect`, `ResizeObserver`, and `onLoad`. Hides image (`visibility: "hidden"`) while source-rect crop style is pending so uncropped flashes never appear.
- `loading` defaults to `"eager"` for `data:`/`blob:` URLs, `"lazy"` otherwise. Sets `fetchPriority="low"` when `effectiveThumbnailSize && imageSrc === previewSrc`.
- `AvatarImage` wraps `ResolvedAvatarImage` in `<span className={cn("relative block h-full w-full overflow-hidden", className)} style={style}>` and forwards `imageClassName` / `imageStyle`.

### 6. `ExportFormatDialog.tsx`

- Export `type ExportFormatChoice = "native" | "compatible" | "zip" | "compatible-png" | "v3" | "charx"` and `ExportFormatDialog`.
- Props: `{ open: boolean; title: string; description?: string; nativeDescription?: string; compatibleDescription?: string; zipDescription?: string; pngDescription?: string; showZipOption?: boolean; showPngOption?: boolean; showCardV3Options?: boolean; onClose: () => void; onSelect: (format: ExportFormatChoice) => void; option?: { checked: boolean; label: string; description?: string; onCheckedChange: (checked: boolean) => void } }`.
- Wraps `Modal` (`width="max-w-lg"`).
- Always renders `"De-Koi Native"` (`"native"`) and `"Compatible JSON"` (`"compatible"`), plus conditional `"Profile ZIP"` (`"zip"`), `"Compatible PNG Card"` (`"compatible-png"`), and when `showCardV3Options`: `"Character Card V3"` (`"v3"`) and `"CHARX Package"` (`"charx"`).
- Optional checkbox block (`option`), grid switches to `sm:grid-cols-3` when >= 3 options else `sm:grid-cols-2`, footer `"Cancel"` button.

### 7. `DraftNumberInput.tsx`

- Export `DraftNumberInput` (`{ value: number; onCommit: (value: number) => void; className?: string; min?: number; max?: number; integer?: boolean; selectOnFocus?: boolean; "aria-label"?: string }`, defaults `integer = true`, `selectOnFocus = false`).
- Maintains string `draft` synced with `value` prop.
- On blur (or Enter key triggering `e.currentTarget.blur()`), parses via `parseInt(draft, 10)` or `parseFloat(draft)`; if `!Number.isNaN(parsed)` and within `[min, max]`, calls `onCommit(parsed)` and normalizes `draft` to `String(parsed)`; otherwise resets `draft` to `String(value)`.

### 8. `ExpandedTextarea.tsx`

- Export `ExpandedTextarea` (`{ open: boolean; onClose: () => void; title: string; value: string; onChange: (value: string) => void; placeholder?: string }`).
- Fullscreen portal (`z-[100]`). Keeps local draft `local`, syncs on `open`/`value`, commits `onChange(local); onClose();` on Collapse or Escape (when not in `magicRewriteMode`).
- Supports toggling `MagicRewritePanel` (`./MagicRewritePanel`): `"Rewrite"` button enters rewrite mode (header title becomes `"Magic Rewrite"`), `"Back"` cancels rewrite mode, `"Apply"` applies `magicRewriteResult` into `local` + calls `onChange` + returns to textarea and focuses it.
- Shows `{local.length} characters` counter.

### 9. `DekiWorkingWindow.tsx`

- Export `DekiWorkingWindow` (`{ visible: boolean; className?: string }`).
- Floating `role="status"` `aria-live="polite"` toast-like card showing `/deki.svg` (`alt="Deki-senpai"`, hidden if `onError` fires) and `"Deki-senpai is working..."`.
- Dismissible via close `X` button (`title="Close"`); resets `dismissed` and `imageFailed` whenever `visible` becomes `true`.

### 10. `TrackerPanelIcon.tsx`

- Export `TrackerPanelIcon` (`Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "height" | "src" | "width"> & { size?: number | string; strokeWidth?: number }`, default `size = "1em"`).
- Renders `<img src="/icons/tracker-panel-rpg-icon.svg" alt="" aria-hidden="true" draggable={false} style={{ height: iconSize, width: iconSize, ...style }} ... />`.

### 11. `mobile-shell-actions.tsx`

- Re-export `SHELL_ACCENT_STYLES` from `./shell-navigation`.
- Export `TopBarActionsProvider`, `useTopBarActions` (React context `{ rightSlot: ReactNode; setRightSlot: (slot: ReactNode) => void }`).
- Export `createMobileToolsPanels(items: readonly ShellNavItem[])` validating each `destination` via `isShellPanelDestination` (throwing `Invalid mobile tools panel destination: ${destination}` if invalid) and mapping `{ ...item, panel: destination }`.
- Export `TOOLS_PANELS = createMobileToolsPanels(SHELL_PANEL_ITEMS)`.

### 12. `ImagePromptReviewModal.tsx`

- Export `type ImagePromptReviewItem = { id: string; kind: "background" | "illustration" | "portrait" | "sprite" | "avatar" | "selfie"; title: string; prompt: string; negativePrompt?: string; width: number; height: number }`, `type ImagePromptOverride = { id: string; prompt: string; negativePrompt?: string }`, and `ImagePromptReviewModal`.
- Props: `{ open: boolean; items: ImagePromptReviewItem[]; isSubmitting?: boolean; onCancel: () => void; onConfirm: (overrides: ImagePromptOverride[]) => void; onExited?: () => void }`.
- Wraps `Modal` (`width="max-w-4xl"`, title `"Review Image Prompt"` / `"Review Image Prompts"`, blocks close while `isSubmitting`).
- Editable prompt textarea (and optional negative prompt textarea when `item.negativePrompt != null || negativeValue.trim()`) per item with character count badge (`{value.trim().length} chars`).
- Disables `"Generate"` if any prompt trims to empty (shows `"Every image request needs a prompt."`). On confirm, returns trimmed overrides (`negativePrompt` included only when `item.negativePrompt != null || negativeDraft.length > 0`).

### 13. `ImagePromptReviewHost.tsx`

- Export `requestImagePromptReview(items: ImagePromptReviewItem[]): Promise<ImagePromptOverride[] | null>` and `ImagePromptReviewHost`.
- Internal Zustand store holds active `PromptReviewRequest`. Calling `requestImagePromptReview` resolves any superseded pending request with `null` before storing the new request.
- Lazily loads `ImagePromptReviewModal` via `React.lazy` + `<Suspense fallback={null}>`.
- On Cancel/Confirm, triggers close (`setOpen(false)`) and resolves the stored promise inside `onExited` so modal exit animation finishes cleanly before downstream callers continue.

### 14. `AvatarGenerationModal.tsx`

- Export `AvatarGenerationModal` (`{ open: boolean; title: string; entityName: string; defaultAppearance?: string; defaultAvatarUrl?: string | null; imageConnections: ImageGenerationConnectionOption[]; onClose: () => void; onUseAvatar: (avatarDataUrl: string) => Promise<void> | void }`).
- Reads `reviewImagePromptsBeforeSend`, `imagePortraitWidth`, `imagePortraitHeight`, `imageStyleProfiles` from `useUIStore`.
- Selects default image connection via `isDefaultImageGenerationConnection` or first connection.
- Resets local state when `open` turns true; cancels any pending prompt-review promise on unmount.
- Optionally converts `defaultAvatarUrl` to data URL via `urlToDataUrl(src, "Failed to read the current avatar reference.")` when `"Use current avatar as a reference"` is checked.
- If `reviewImagePromptsBeforeSend` is enabled, calls `imageGenerationApi.avatarPreview`, opens `ImagePromptReviewModal`, and aborts if user cancels.
- Calls `imageGenerationApi.avatarGenerate`, previews generated image and prompt, enables `"Use Avatar"` button which awaits `onUseAvatar(generatedAvatar)` and closes modal (toasting errors via `toUserMessage`).

### 15. `GifPicker.tsx`

- Export `GifPicker` (`{ open: boolean; onClose: () => void; onSelect: (gifUrl: string) => void; anchorRef?: React.RefObject<HTMLElement | null>; containerRef?: React.RefObject<HTMLElement | null> }`).
- Portal to `document.body` (`z-[9999]`), positioned above `containerRef`/`anchorRef` in `useLayoutEffect`.
- Closes on outside `mousedown` (ignoring `anchorRef`) and `Escape`.
- Uses `gifsApi.search`, `gifsApi.config`, `gifsApi.updateConfig`, `gifsApi.openApiKeyPage` from `../../api/integration-utility-api`.
- Loads trending (`""`) on open, debounces search by 350ms, supports infinite scroll when within 200px of bottom (`nextPos`).
- Detects GIPHY API key errors (`message.toLowerCase()` includes `"giphy api key"` or `"giphy_api_key"`): fetches `gifsApi.config()` once, shows inline password input form with `"Get key"`, optional `"Clear"` (`source === "stored"`), and `"Save"`, plus `"Environment key detected; a saved key overrides it."` when `envConfigured`.
- Renders 2-column masonry grid (`columns-2`) and `"Powered by GIPHY"` footer.

### 16. `CustomEmojiTagButton.tsx`

- Export `CustomEmojiTagButton` (`{ image: { id: string; url: string; filename?: string | null; customKind?: CustomKind | null; customName?: string | null }; onApply: (patch: CustomTagPatch) => void }`).
- Uses `ContextMenu`, `showPromptDialog`, `readImageDimensions`, `slugifyCustomName`, `validateDimensionsForKind`, `toast`.
- Untapped menu: `"Make emoji"`, `"Make sticker"`. Tagged menu: `"Rename"`, `"Switch to sticker"` / `"Switch to emoji"`, destructive `"Remove emoji"` / `"Remove sticker"` (`{ customKind: null, customName: null }`).
- Measures dimensions before prompting; on invalid dimensions or read error, toasts error and flashes red overlay ring for 1300ms (cleaned up on unmount).
- Validates non-empty slug from `slugifyCustomName(raw)` (`toast.error("Enter a name using letters or numbers.")`).

### 17. `SpeechToTextButton.tsx`

- Export `SpeechToTextButton` (`{ disabled?: boolean; onTranscript: (text: string) => void; className?: string; iconSize?: number }`, default `iconSize = 16`).
- Checks browser `SpeechRecognition` / `webkitSpeechRecognition` AND loads `loadSpeechConfig()` to check `providerSpeechInputEnabled(config)` (switching to microphone recording + `ttsApi.transcribe(audio)` via `voice-recorder` helpers).
- Cleans up active recognition (`abort()`) and `MediaStream` (`stopStream`) on unmount.
- Shows `Loader2` when transcribing, `Mic` when supported, `MicOff` when unsupported; sets `aria-pressed={listening}`, `aria-busy={transcribing}`, and appropriate `title`/`aria-label`.

### 18. `use-idle-detection.ts`

- Export `useIdleDetection()`.
- Timeout: 10 minutes (`10 * 60 * 1000`).
- Listens to `pointerdown`, `keydown`, `touchstart`, `wheel` (passive) on `window`, `scroll` (capture, passive) on `document`, `blur`/`focus` on `window`, `visibilitychange` on `document`, and subscribes to `useUIStore` `userStatusManual` changes.
- Respects manual `"dnd"` (`userStatusManual === "dnd"` forces `userStatus = "dnd"` and clears idle timer).
- Marks `"active"` on real input, `"idle"` after 10 minutes away/inactive, cleans up all listeners and timer on unmount.

### 19. `use-translate.ts`

- Export `useTranslate()` returning `{ translations, translating, translateMessage: translate, translate, cancelTranslation }`.
- Tracks in-flight requests per `messageId` in module-level `activeMessageTranslations` Map + per-hook `ownedMessageIdsRef` (cancelling owned requests on unmount).
- Toggling `translate(messageId, content, chatId)` when a translation already exists removes it from `useTranslationStore` and clears `extra.translation` via `storageApi.get`/`update` when `chatId` is provided.
- Otherwise cancels prior request for `messageId`, creates `createTranslationRequest` calling `translationApi.translateText(...)`, stores result in `useTranslationStore`, persists `extra.translation` if `chatId` given (re-checking `request.signal.aborted` after persist so late cancellation clears it), toasts errors with `toUserMessage(error, "translateMessage")`.

### 20. `use-tts.ts`

- Export `useTTSConfig()`, `useCachedTTSConfig()`, `useUpdateTTSConfig()`, `useTTSVoices(source, baseUrl, voicesPath, enabled)`.
- **Must import `useMutation` from `./use-mutation`.**
- Query keys: `["tts", "config"]` (`staleTime: 60_000`; `useCachedTTSConfig` sets `enabled: false`) and `["tts", "voices", source, baseUrl, voicesPath]` (`enabled: enabled && Boolean(baseUrl)`, `staleTime: 5 * 60_000`, `retry: 1`).
- `useUpdateTTSConfig` calls `ttsApi.updateConfig(config)` and in `onSuccess` invalidates `["tts", "config"]` and `["tts", "voices"]` without returning a promise.

### 21. `use-is-mobile.ts`

- Export `useIsMobile(): boolean` tracking `window.matchMedia("(max-width: 767px)")` with SSR guard (`typeof window !== "undefined"`).

### 22. `use-page-activity.ts`

- Export `usePageActivity(): boolean` tracking `document.visibilityState === "visible"` (SSR fallback `true`) via `visibilitychange` on `document` and `pageshow` on `window`.
