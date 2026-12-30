# Settings Surfaces (`SettingsSurfaces.tsx`) — Behavior, Test & Mobile Contract

Clean-room specification for replacing `src/features/shell/settings/components/settings/SettingsSurfaces.tsx` (`1,307` Marinara lines).
You may extract internal helper sub-components into sibling files inside `src/features/shell/settings/components/settings/` (e.g., `TrackerPanelAppearanceDrawer.tsx`, `BackgroundPicker.tsx`) while keeping all 6 exported tab surfaces and the 5 searchable destination `id` markers in `SettingsSurfaces.tsx`.

---

## 1. Exports & Static Test Contracts

`SettingsSurfaces.tsx` MUST export these 6 React components (no required props):

1. `export function GeneralSettings()`
2. `export function AppearanceSettings()`
3. `export function ThemesSettings()`
4. `export function ExtensionsSettings()`
5. `export function ImportSettings()`
6. `export function AdvancedSettings()`

### Static test assertions (MUST pass unmodified)

- `src/features/shell/settings/lib/settings-destinations.spec.ts` reads `SettingsSurfaces.tsx` directly and requires these exact `id` attributes inside `SettingsSurfaces.tsx`:
  - `id="settings-destination-image-settings"` (inside `GeneralSettings`)
  - `id="settings-destination-fonts"` (inside `AppearanceSettings`)
  - `id="settings-destination-themes"` (inside `ThemesSettings`)
  - `id="settings-destination-extensions"` (inside `ExtensionsSettings`)
  - `id="settings-destination-admin-access"` (inside `AdvancedSettings`)
- `src/features/shell/settings/lib/settings-information-architecture.spec.ts` slices `SettingsSurfaces.tsx` starting from `"export function AdvancedSettings"` to EOF and asserts that `AdvancedSettings` does NOT contain the strings:
  - `"Quick replies"`, `"Group consecutive messages"`, `"Clear Selected Data"`, `"Create Managed Backup"`, `"Export Profile"`.
  - Place `export function AdvancedSettings` as the LAST export in `SettingsSurfaces.tsx` and keep those strings out of it.

### Portals / Z-Index / Mobile (`390x844`) Contract

- All cards, grids, inputs, sliders, color inputs, and action rows must stay inside container width (`min-w-0`, responsive `sm:` / `max-sm:flex-col` grids, `flex-wrap`) with zero horizontal overflow at `390x844`.
- Dialogs (`ExtensionRemovalDialog`, `ExtensionActivationDialog`) render cleanly without being clipped by parent `overflow` or trapped behind headers.
- All scroll-target destinations include `scroll-mt-4` so destination jumping does not hide the section heading under sticky headers.
- Every font-size utility stays `>= 0.5625rem` (`pnpm check:text-size`).
- Use `useMutation` from `../../../../../shared/hooks/use-mutation` (NEVER directly from `@tanstack/react-query`, per ESLint rule `marinara/app-mutation-wrapper`).
- Use proper UTF-8 symbols (`°C`, `°F`, `…`, `→`, `—`) — no mojibake.

---

## 2. `GeneralSettings`

Renders intro caption (`General application settings.`), `<ChatBehaviorSettings />`, and the following controls bound to `useUIStore`:

1. **Language select**: `language` / `setLanguage` over `APP_LANGUAGE_OPTIONS`, with `HelpTooltip` and note that English is the only bundled language for now.
2. **Enable streaming responses**: `<ToggleSetting>` bound to `enableStreaming` / `setEnableStreaming`.
3. **Streaming speed slider**: range `1..100` step `1` bound to `streamingSpeed` / `setStreamingSpeed`, displaying numeric value + `Slow`/`Fast` labels; dimmed (`opacity-40 pointer-events-none`) when `!enableStreaming`.
4. **Send on Enter**: two toggle pill buttons (`Roleplay` → `enterToSendRP`/`setEnterToSendRP`; `Conversations` → `enterToSendConvo`/`setEnterToSendConvo`).
5. **Confirm before deleting**: `<ToggleSetting>` (`confirmBeforeDelete`/`setConfirmBeforeDelete`).
6. **Messages per page**: `<DraftNumberInput>` `min={1} max={500}` clamping `[1, 500]` to `messagesPerPage`/`setMessagesPerPage`.
7. **Quote style**: 2-column toggle cards from `QUOTE_FORMATS` (`straight`: `"Hello", it's me.`; `typographic`: `“Hello,” it’s me.`) with `aria-pressed`, bound to `quoteFormat`/`setQuoteFormat`.
8. **Trim incomplete model endings**: `<ToggleSetting>` (`trimIncompleteModelOutput`/`setTrimIncompleteModelOutput`).
9. **Speech-to-text microphone**: `<ToggleSetting>` (`speechToTextEnabled`/`setSpeechToTextEnabled`).
10. **Intuitive swipe navigation**: `<ToggleSetting>` (`intuitiveSwipeNavigation`/`setIntuitiveSwipeNavigation`), plus indented sub-toggle **Reroll past the newest swipe** (`intuitiveSwipeRerollLatest`/`setIntuitiveSwipeRerollLatest`, disabled/dimmed when `!intuitiveSwipeNavigation`).
11. **Up Arrow edits last message**: `<ToggleSetting>` (`editLastMessageOnArrowUp`/`setEditLastMessageOnArrowUp`).
12. **Double-click edits messages**: `<ToggleSetting>` (`editMessagesOnDoubleClick`/`setEditMessagesOnDoubleClick`).
13. **Image Generation card** (`id="settings-destination-image-settings"`):
    - `<ToggleSetting>` **Expose image prompts before sending** (`reviewImagePromptsBeforeSend`).
    - `<ToggleSetting>` **Include card appearances** (`imagePromptIncludeAppearances`).
    - **Prompt wording** select (`descriptive` → "Proper descriptions", `tags` → "Tags", `imagePromptFormat`).
    - **Image style profile** editor using `findImageStyleProfile` & `normalizeImageStyleProfileSettings` from `engine/generation/image-style-profiles`:
      - Profile `<select>` (`imageStyleProfiles.defaultProfileId` → `setImageStyleProfileId`), **Duplicate selected profile** (`+` icon, creates `custom-<base36 timestamp>`, `baseStyle: "custom"`, `builtIn: false`, selects it), and **Reset image style profiles** (`RotateCcw` icon, calls `normalizeImageStyleProfileSettings(null)`).
      - Editable fields (disabled when `selectedProfile.builtIn === true`): Mode (`natural`/`tagged`/`danbooru`/`hybrid`), Dedupe (`light`/`normal`/`strict`), Profile name, Style text, Positive tags, Negative tags, and 6 subject tag inputs (`portrait`, `selfie`, `background`, `illustration`, `sprite`, `avatar`).
    - Three `ImageDimensionRow` controls (`Backgrounds`, `Portraits`, `Selfies`) with `<DraftNumberInput>` width & height (`IMAGE_DIMENSION_MIN..IMAGE_DIMENSION_MAX`, `aria-label="${label} width"` / `"${label} height"`), committing to `setImageBackgroundDimensions`, `setImagePortraitDimensions`, `setImageSelfieDimensions`.

---

## 3. `AppearanceSettings` (plus `TrackerPanelAppearanceDrawer` & `BackgroundPicker`)

Renders `<ChatPresentationSettings />` and:

1. **Visual Style**: 3 selectable cards (`default`: "Default (De-Koi)", `pond`: "Pond (new look)", `sillytavern`: "SillyTavern") updating `visualTheme` / `setVisualTheme`.
2. **Color Scheme**: `<select>` with `system` ("Match system" → `setFollowSystemTheme(true)`), `dark`, `light` (calls `setFollowSystemTheme(false)` + `setTheme`).
3. **Font** (`id="settings-destination-fonts"`):
   - Uses `useQuery(["custom-fonts"], () => fontsApi.list<CustomFontFace[]>(), { staleTime: Infinity })`, deduplicated by trimmed non-empty `family`.
   - `<select>` with `""` ("Default (Inter)") + custom font families (`fontFamily` / `setFontFamily`).
   - Empty hint mentioning `data/fonts/`.
   - Uses `fontManagementMode(fontsApi.folderCapability())`:
     - `"folder"`: button **Open Fonts Folder** calling `fontsApi.openFolder()` with `toast.error` fallback.
     - `"upload"`: hidden `<input type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2">` + **Upload Font** button invoking `fontsApi.upload(file)` via `useMutation` (`meta: { handlesOwnErrors: true }`), on success toasting, calling `setFontFamily(data.family)`, invalidating `["custom-fonts"]`, and dispatching `window.dispatchEvent(new Event("marinara-fonts-updated"))`; note `TTF, OTF, WOFF, or WOFF2 · 10 MiB maximum`.
     - Otherwise: `role="alert"` destructive text about undetectable font storage availability.
4. **Google Fonts**: text input + **Add** button (Enter triggers download) calling `fontsApi.downloadGoogle(family.trim())` via `useMutation` (`meta: { handlesOwnErrors: true }`), toasting, clearing input, invalidating `["custom-fonts"]`, dispatching `"marinara-fonts-updated"`, plus external link to `https://fonts.google.com`.
5. **Display Size**: `<select>` (`12` Tiny, `14` Small, `16` Medium, `17` Default, `19` Large, `22` Huge) → `fontSize`/`setFontSize`.
6. **Chat Font Size**: range `12..48` step `1` showing `${chatFontSize}px` → `chatFontSize`/`setChatFontSize`.
7. **Text Appearance**:
   - Chat Text Color: `<input type="color">` + hex text `<input>` synced via draft state (default display `#c3c2c2`, commits valid 6-digit `#rrggbb`, reverts on blur).
   - Roleplay Messages Background Opacity: range `0..100` step `5` showing `${chatFontOpacity}%`.
   - Reset button resetting `chatFontColor` to `""`, draft to `"#c3c2c2"`, `chatFontOpacity` to `90`.
   - Text Outline / Stroke: width range `0..5` step `0.5` (`${textStrokeWidth}px`) + stroke color picker + Reset button (`0.5`, `"#000000"`).
8. **Tracker Panel Drawer** (`TrackerPanelAppearanceDrawer`):
   - Collapsible section (open by default) with `<TrackerPanelIcon>`, enable/disable `role="switch"` (`trackerPanelEnabled` — enabling also expands drawer), and collapse button (`aria-expanded`, `aria-controls`).
   - `<fieldset disabled={!trackerPanelEnabled}>` containing:
     - `<ToggleSetting>` **Replace tracker HUD icons** (`trackerPanelHideHudWidgets`)
     - `<ToggleSetting>` **Use expression sprites for tracker portraits** (`trackerPanelUseExpressionSprites`)
     - **Desktop size** 3-way segmented control (`compact`/`standard`/`expanded` with `<TrackerSizeTierIcon>`, `aria-pressed`, showing px width from `getTrackerPanelWidthForProfile`)
     - **Thought display mode** 2-way control (`inline` "Docked" with `Dock` icon, `floating` "Floating" with `MessageCircle` icon, `aria-pressed`)
     - `<ToggleSetting>` **Always show Docked thoughts** (`trackerPanelDockedThoughtsAlwaysVisible`)
     - **Temperature unit** `role="switch"` toggling `TEMPERATURE_UNITS` (`°C` / `°F`, `trackerTemperatureUnit`)
     - **Card order** (`TrackerPanelCardOrderSetting`): collapsible list (auto-expanded when custom order) showing all `TRACKER_DATA_PANEL_SECTIONS` (`world`, `persona`, `characters`, `quests`, `custom`) with Move up / Move down buttons and Reset button (`RotateCcw`).
9. **`<TrackerCardColorSettings />`**
10. **Roleplay Avatars**:
    - 4 selectable style cards (`none`, `circles`, `rectangles`, `panel`) with miniature visual previews updating `roleplayAvatarStyle`.
    - Live scale preview box + two sliders: **Message avatar scale** (`0.75..2.5` step `0.05`, disabled when `roleplayAvatarStyle === "none"`) and **Default sprite scale** (`0.5..1.75` step `0.05`), displaying percentage.
11. **Effects**: `<ToggleSetting>` for `weatherEffects` + `<RoleplaySceneSoundSettings />`.
12. **Conversation Theme (Gradient)**:
    - Dark / Light scheme switcher tabs (initializes from current `theme`), live 135deg linear gradient preview, `from` and `to` color + hex text inputs synced with `activeGradientScheme`, and per-scheme Reset button (Dark `#0a0a0e` → `#1c2133`, Light `#f2eff7` → `#eae6f0`).
13. **`<ConversationSoundSetting />`**
14. **Chat Background Picker** (`BackgroundPicker`) & **Background Blur**:
    - Selecting/clearing calls `setChatBackgroundRaw(url)` and, when `activeChatId` is present, immediately calls `updateMeta.mutate({ id: activeChatId, background: chatBackgroundUrlToMetadata(url) })`.
    - Remove button shown when `chatBackground` is set.
    - `BackgroundPicker`: `<ImageUploadDropzone>` multi-file upload via `Promise.allSettled(files.map(f => backgroundsApi.upload(f)))` (invalidates `["backgrounds"]` & `["background-tags"]`, selects last uploaded URL, toasts count & errors), lists backgrounds from `backgroundsApi.list()` (filtering out `type === "folder"` and `isDirectory === true`, resolving thumbnails via `resolveManagedAssetThumbnailFileUrl("background", filename, 256)` with `backgroundFileUrlFromPath` / `resolveManagedLocalAssetUrl` fallback and `displayableAssetSrc`), click toggles select/deselect, shows Built-in vs Library badge, inline rename form (`backgroundsApi.rename`, updates `selected` if renamed item was active), delete button (`backgroundsApi.delete`, clears selection if deleted item was active), and tag editor (`backgroundsApi.updateTags` with `<datalist>` suggestions from `backgroundsApi.tags()`, sanitizing tags to lowercase `[a-z0-9 _-]`).
    - Background Blur slider (`0..24` step `1`, `${chatBackgroundBlur}px`, `chatBackgroundBlur`/`setChatBackgroundBlur`).

---

## 4. `ThemesSettings`

Root container has `id="settings-destination-themes"` (in list view). Uses `useThemes`, `useCreateTheme`, `useUpdateTheme`, `useDeleteTheme`, `useSetActiveTheme`.

- **List View:**
  - Safe-mode recovery link (`href="?safe-mode=customizations"` — "Open customization safe mode").
  - **Create Theme** (opens editor with starter `:root` CSS comment template) and **Import File** (`.css,.json`, uses `parseThemeImportText` + `storageApi.list<Theme>("themes")` + `findImportedThemeDuplicate` to skip duplicates or call `createTheme.mutateAsync` without auto-activating).
  - **Default Theme** button calling `setActiveTheme.mutate(null)` (checked when no valid active custom theme).
  - Installed themes list: validates each with `isInjectableThemeCss(t.css)` (disables activation and labels "Invalid or empty CSS" when invalid), activates via `setActiveTheme.mutate(t.id)`, plus Edit, Export (via `saveTextFileToUserSelectedLocation` as sanitized `<name>.json`), and Delete (`deleteTheme.mutateAsync`) buttons.
  - Loading / empty state messages + tip box.
- **Editor View (`editorOpen === true`):**
  - Header with close (`X`), title (`Edit Theme` / `New Theme`), **Preview** toggle (default `false`, renders `<ThemePreview css={themeCss} enabled={previewEnabled} />`), and **Save** button (uses `buildThemeSaveInput(themeName, themeCss)`: updates existing theme, or creates + activates new theme).
  - Theme name input, monospace CSS `<textarea spellCheck={false}>`, `<ThemePreview>`, and collapsible `<details>` CSS Variable Reference.

---

## 5. `ExtensionsSettings`

Root container has `id="settings-destination-extensions"`. Uses `useExtensions`, `useCreateExtension`, `useUpdateExtension`, `useDeleteExtension`, `useExtensionRetainedData`, `usePurgeRetainedExtensionData`, `useReconnectExtensionData`, `useExtensionDeviceActivation`.

- **Import Extension (`.json, .css, or .js`)**: reads text, calls `buildImportedExtensionInput(file.name, text, installedAt)` and `createExtension.mutateAsync`. For CSS-only extensions with non-empty CSS and non-incompatible `extensionCompatibilityStatus(created.compatibility?.deKoi)`, computes `extensionConsentFingerprint(created)` and grants device-local CSS-only consent via `extensionDeviceConsentStore.grant(currentRuntimeConsentScope(), created.id, fingerprint, { css: true, javascript: false })`. Shows appropriate toast (noting JS extensions install disabled for review).
- **Installed Extensions list**: computes `hasValidCss = isInjectableExtensionCss(ext.css)`, `hasValidJavaScript = extensionHasRunnableJavaScript(ext)`, `hasRunnableContent = hasValidCss || hasValidJavaScript`, `isEffectivelyEnabled = ext.enabled && hasRunnableContent`.
  - Power toggle button (`updateExtension.mutate({ id, enabled: !ext.enabled })`), disabled if `!hasRunnableContent && !ext.enabled`.
  - Displays name, optional description, package metadata (`packageId`, `v${packageVersion}`, permission count), and warnings for inactive/invalid CSS.
  - Remove button opens `<ExtensionRemovalDialog>` (`retain` or `purge` policy → `deleteExtension.mutateAsync`).
  - **Device access** button (disabled if `!hasRunnableContent`) opens `<ExtensionActivationDialog>` with `deviceActivation.compatibility`, `canActivate`, `consent`, activating (`updateExtension.mutate` if needed + `deviceActivation.grant`) or revoking (`deviceActivation.revoke`).
- **Retained extension data** section (when `retainedData.length > 0`): lists retained records with package ID, version, row count, kept date, **Reconnect** button (when a matching installed `packageId` exists, calling `reconnectData.mutate`), and **Delete data** button (`purgeRetainedData.mutate`).
- JSON format tip box.

---

## 6. `ImportSettings` (plus `ImportButton`)

- Renders `<ProfileImportSection />`.
- **Import De-Koi/Legacy File (`.dekoi.json / .marinara / .json`)**: peeks first 4 bytes for ZIP magic (`0x50 0x4b`). If ZIP, calls `importApi.marinaraFile` with `timestampOverrides` from `file.lastModified`; otherwise parses JSON and calls `importApi.marinara`. On success invalidates all queries and toasts; on error toasts via `toUserMessage`.
- **Import from SillyTavern Folder**: button calling `openModal("st-bulk-import")`.
- Four `<ImportButton>` controls:
  - `Import Character (JSON/PNG)` (`.json,.png`, `/import/st-character`, `mode="auto"`): enforces `MAX_CHARACTER_IMPORT_UPLOAD_BYTES` (`CHARACTER_IMPORT_SIZE_ERROR`), runs `inspectCharacterFilesForEmbeddedLorebooks([file])` and prompts via `showConfirmDialog` for `importEmbeddedLorebook`, calls `importApi.stCharacterJson` or `importApi.stCharacterFile`, and triggers `offerCardLintReview(data)` on success.
  - `Import Chat (JSONL)` (`.jsonl`, `/import/st-chat`, `mode="file"`): invalidates `chatKeys.list()` and calls `setActiveChatId(data.chatId)` when present.
  - `Import Preset (JSON)` (`.json`, `/import/st-preset`, `mode="json"`): attaches `__filename` fallback name and calls `importApi.stPreset`.
  - `Import Lorebook (JSON)` (`.json`, `/import/st-lorebook`, `mode="json"`): attaches `__filename` fallback name and calls `importApi.stLorebook`.

---

## 7. `AdvancedSettings` (MUST be the last export in `SettingsSurfaces.tsx`)

- **Admin Access** (`id="settings-destination-admin-access"`): password input initialized from `readAdminSecretStorage()` + **Save** button calling `writeAdminSecretStorage(trimmed)`, toasting, and invalidating `["backups"]` when non-empty.
- **Runtime** section:
  - **Refresh App** button calling `forceRefreshSpa()` with loading state & `HelpTooltip`.
  - **App Updates** card: **Check for Updates** (`updatesApi.check()`) and **Open Release** (`canOpenUpdateRelease` / `openUpdateRelease(updateInfo, openExternalUrl)`), showing current build identity (`formatUpdateIdentity`), latest release identity, and `manualUpdateHint`.
  - **Remote Runtime URL** card (`remoteRuntimeSectionRef`): URL input bound to `remoteRuntimeUrl`/`setRemoteRuntimeUrl`, health status pill with tone dot (`remoteRuntimeHealthDotTone`: ok/checking/warning/error/idle) and message.
    - Runs `checkRemoteRuntimeHealth(url, { signal })` with abort cancellation when visible via `IntersectionObserver` (threshold `0.25`, or immediately when `IntersectionObserver` is unavailable), resetting via `initialRemoteRuntimeHealth` when URL is blank.
    - If `setupIntent && !setupIntent.completed && remoteRuntimeHealth.status === "ok" && remoteRuntimeHealth.health.writable !== false`, resumes setup journey (`useSetupJourneyStore.getState().resume()`), closes right panel (`useUIStore.getState().closeRightPanel()`), and restores focus (`restoreSetupJourneyFocus("runtime")`).
- **`<PromptOverridesEditor />`**
- **Debug mode**: `<ToggleSetting>` (`debugMode`/`setDebugMode`).
- Must NOT contain any backup/export/data-erasure or chat behavior/presentation sections (owned by `PrivacyDataSettings`, `ChatBehaviorSettings`, `ChatPresentationSettings`).
