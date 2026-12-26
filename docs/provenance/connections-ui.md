# Connections UI: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Connections UI surface (`CreateConnectionModal`, `ConnectionsPanel`, `ConnectionEditor`, and the `shell.ts` barrel) under `src/features/shell/connections/`. It is the only input the builder uses. It describes behavior, contracts, and edge cases — never copy code from the old files.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/shell/connections/components/ConnectionEditor.tsx`
- `src/features/shell/connections/components/ConnectionsPanel.tsx`
- `src/features/shell/connections/components/CreateConnectionModal.tsx`
- `src/features/shell/connections/shell.ts`

Place the rebuilt modules into focused subfolders under `src/features/shell/connections/components/`:

- `components/create/CreateConnectionModal.tsx`
- `components/panel/` (split into focused files, e.g., `ConnectionsPanel.tsx`, `ConnectionRow.tsx`, `ConnectionFolderRow.tsx`, `DefaultConnectionCards.tsx`, `MoveToFolderModal.tsx`)
- `components/editor/` (split into focused files, e.g., `ConnectionEditor.tsx`, `ConnectionEditorHeader.tsx`, `ModelPickerField.tsx`, `ComfyWorkflowSection.tsx`, `ImageGenerationDefaultsPanel.tsx`, `LocalAuthHelpCards.tsx`, `ConnectionTestsSection.tsx`, `connection-editor-helpers.ts`)

Delete the 3 old component files (`components/ConnectionEditor.tsx`, `components/ConnectionsPanel.tsx`, `components/CreateConnectionModal.tsx`) in the same change, rewrite `src/features/shell/connections/shell.ts` to re-export from the new paths, and update import paths in the existing unit tests under `src/features/shell/connections/components/` (and `src/features/shell/action-visibility-contract.spec.ts` if needed).

Verify `node scripts/code-provenance.mjs --fast src/features/shell/connections/components/create src/features/shell/connections/components/panel src/features/shell/connections/components/editor src/features/shell/connections/shell.ts` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `e0a70a02b4` (`--fast`):

| File                                                                  | Not owned | Of lines |
| --------------------------------------------------------------------- | --------: | -------: |
| `src/features/shell/connections/components/ConnectionEditor.tsx`      |     1,818 |    2,472 |
| `src/features/shell/connections/components/ConnectionsPanel.tsx`      |       379 |      787 |
| `src/features/shell/connections/components/CreateConnectionModal.tsx` |        90 |      121 |
| `src/features/shell/connections/shell.ts`                             |         3 |        3 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- `src/features/catalog/connections` (`isSyntheticConnection`, `useConnection`, `useConnections`, `useCreateConnection`, `useUpdateConnection`, `useDuplicateConnection`, `useDeleteConnection`, `useUploadConnectionImage`, `useTestConnection`, `useTestMessage`, `useTestImageGeneration`, `useDiagnoseClaudeSubscription`, `useFetchModels`, `useSaveConnectionDefaults`, `useConnectionFolders`, `useCreateConnectionFolder`, `useUpdateConnectionFolder`, `useDeleteConnectionFolder`, `useReorderConnectionFolders`, `useMoveConnection`, type `ClaudeSubscriptionDiagnosis`)
- `src/features/catalog/presets` (`usePresets`)
- `src/features/shell/connections/components/LocalSidecarCard.tsx` (`LocalSidecarCard`)
- `src/features/shell/connections/components/HelperModelsCard.tsx` (`HelperModelsCard`)
- `src/features/shell/connections/components/OpenRouterLoginCard.tsx` (`OpenRouterLoginCard`)
- `src/features/shell/connections/components/GoogleAiPlanAuthCard.tsx` (`GoogleAiPlanAuthCard`)
- `src/features/shell/connections/components/connection-folder-reorder.ts` (`useConnectionFolderReorder`)
- `src/features/shell/connections/components/connection-delete-block.ts` (`connectionDeleteBlockFromError`, `formatConnectionDeleteBlockMessage`, `formatConnectionForceDeleteFailureMessage`)
- `src/features/shell/connections/lib/provider-hints.ts` (`PROVIDER_HINTS`, `defaultConnectionName`, `nextScreenNote`)
- `src/features/shell/connections/lib/connection-api-key-hint.ts` (`connectionApiKeyHint`)
- `src/features/shell/connections/lib/connection-model-selection.ts` (`mergeConnectionModels`, `selectConnectionModel`)
- `src/features/shell/connections/lib/use-openrouter-starter-connection.ts` (`useOpenRouterStarterConnection`)
- `src/features/shell/onboarding/shell` (`hasUsableLanguageConnection`, `SetupJourneyContextBanner`, `restoreSetupJourneyFocus`)
- `src/features/shell/settings/index` (`TTSConfigCard`)
- `src/shared/stores/ui.store` (`useUIStore`)
- `src/shared/stores/chat.store` (`useChatStore`)
- `src/shared/stores/setup-journey.store` (`useSetupJourneyStore`)
- `src/shared/components/ui/Modal` (`Modal`)
- `src/shared/components/ui/DraftNumberInput` (`DraftNumberInput`)
- `src/shared/components/ui/HelpTooltip` (`HelpTooltip`)
- `src/shared/components/ui/generation-parameters` (`GenerationParametersFields`, `ROLEPLAY_PARAMETER_DEFAULTS`, `getEditableGenerationParameters`, `parseEditableGenerationParameters`, `serviceTierOptionsForProvider`, type `EditableGenerationParameters`)
- `src/shared/api/local-file-api` (`resolveEntityImageUrl`)
- `src/shared/api/remote-runtime` (`hasEmbeddedTauriRuntime`)
- `src/shared/lib/app-dialogs` (`showConfirmDialog`)
- `src/shared/lib/error-message` (`toUserMessage`)
- `src/shared/lib/utils` (`cn`)
- `src/engine/contracts/constants/providers` (`PROVIDERS`, `isTauriRuntimeProvider`)
- `src/engine/contracts/constants/model-lists` (`MODEL_LISTS`, `IMAGE_GENERATION_SOURCES`, `inferImageSource`, `normalizeOpenAIChatGPTModel`)
- `src/engine/contracts/constants/image-generation-defaults` (`IMAGE_DEFAULTS_STORAGE_KEY`, `COMFYUI_SAMPLER_OPTIONS`, `COMFYUI_SCHEDULER_OPTIONS`, `NOVELAI_NOISE_SCHEDULE_OPTIONS`, `NOVELAI_SAMPLER_OPTIONS`, `SD_WEBUI_SAMPLER_OPTIONS`, `SD_WEBUI_SCHEDULER_OPTIONS`, `createDefaultImageGenerationProfile`, `imageSourceToDefaultsService`, `normalizeImageGenerationProfile`, `sanitizeImageGenerationProfile`)
- `src/engine/contracts/types/connection` (`APIProvider`, `ConnectionFolder`)
- `src/engine/contracts/types/image-generation-defaults` (`ImageDefaultsService`, `ImageGenerationDefaultsProfile`)
- `src/engine/generation/runtime-records` (`boolish`)
- `src/engine/generation/provider-visible-parameters` (`reasoningEffortSentAs`)
- `src/engine/generation/recommended-generation-profile` (`connectionUsesOwnSamplingSettings`)
- `sonner` (`toast`), `lucide-react` icons

Do **not** import `framer-motion` anywhere in this module (folder reordering uses pointer-based `useConnectionFolderReorder`).

## Public Contracts

`src/features/shell/connections/shell.ts` must re-export:

- `CreateConnectionModal`
- `ConnectionsPanel`, `ConnectionFolderRow`, `DefaultChatConnectionCard`, `DefaultAgentConnectionCard`
- `ConnectionEditor`

Existing callers in `src/app/shell/` (`ModalRenderer.tsx`, `right-panel-loaders.ts`, `detail-route-registry.tsx`) import these from `features/shell/connections/shell`.

---

## 1. CreateConnectionModal

Signature: `export function CreateConnectionModal({ open, onClose }: { open: boolean; onClose: () => void })`.

- Renders inside `<Modal open={open} onClose={onClose} title="Create Connection" width="max-w-lg">`.
- Intro text: `"A connection links De-Koi to an AI service so your characters can reply."` with a `Link` icon badge.
- Local state: `name` (`""`), `provider` (`APIProvider | null`, starts `null` — never pre-select OpenAI).
- **Name (optional)** input: `autoFocus`, placeholder is `(provider && PROVIDERS[provider]?.name) || "My connection"`. Pressing `Enter` when `provider` is selected submits.
- **Where does your AI come from?** provider grid (`grid-cols-2 sm:grid-cols-3 md:grid-cols-4`):
  - Lists entries from `PROVIDERS` filtered by `isTauriRuntimeProvider(key)`.
  - Each button has `type="button"`, `aria-pressed={provider === key}`, displays `info.name`.
  - For `key === "custom"`, also displays subtitle `"A server address someone gave you"`.
- Helper paragraph below the grid:
  - When `!provider`: `"Pick one. Got a link and a key from someone? Pick Custom."`
  - When `provider` is selected: optional `PROVIDER_HINTS[provider]` prefix plus:
    - If `provider === "xai"`: `"Creates an xAI connection prefilled with Grok 4.3 and https://api.x.ai/v1."`
    - Otherwise: `nextScreenNote(provider)`.
- Sticky footer with **Cancel** (closes modal and resets state) and **Create** (disabled when `createConnection.isPending || !provider`).
- On submit (`handleCreate`):
  - Computes `connectionName = defaultConnectionName(providerDef?.name ?? provider, name)`.
  - `defaultModel = provider === "custom" ? undefined : MODEL_LISTS[provider]?.[0]`.
  - Calls `createConnection.mutateAsync({ name: connectionName, provider, baseUrl: providerDef?.defaultBaseUrl ?? "", apiKey: "", model: defaultModel?.id ?? "", maxContext: defaultModel?.context || 128000 })`.
  - On success: calls `onClose()`, resets local state, and if result has `id`, calls `useUIStore`'s `openConnectionDetail(id)`.
  - On error: `toast.error(toUserMessage(error, { fallback: "Couldn't create connection. Try again." }))`.

---

## 2. ConnectionsPanel & Subcomponents

### ConnectionRowData shape

`{ id: string; name: string; provider: string; model: string; imagePath?: string | null; imageFilename?: string | null; useForRandom?: string | boolean | null; isDefault?: string | boolean | null; default?: string | boolean | null; defaultForAgents?: string | boolean | null; folderId?: string | null }`.

### Default Summary Cards

- `export function DefaultChatConnectionCard({ connectionsList })`:
  - Finds first connection where `provider !== "image_generation"` and `boolish(isDefault, false) || boolish(default, false)`.
  - Title `"Default for Chats"`, subtitle `"{name} • {model || 'No model set'}"` or `"No default chat connection set"`.
  - When present, renders a button (`title="Open default chat connection"`) calling `openConnectionDetail(id)`.
  - When absent, shows helper text: `Open a text connection and turn on <strong>Use as default chat connection</strong>.`
- `export function DefaultAgentConnectionCard({ connectionsList })`:
  - Finds first connection where `provider !== "image_generation"` and `boolish(defaultForAgents, false)`.
  - Title `"Default for Agents"`, subtitle `"{name} • {model || 'No model set'}"` or `"No default agent connection set"`.
  - Button `title="Open default agent connection"` when present; helper text `Open a text connection and turn on <strong>Use as default agent connection</strong>.` when absent.
- `DefaultIllustratorConnectionCard({ connectionsList })` (internal):
  - Finds first connection where `provider === "image_generation"` and `boolish(defaultForAgents, false)`.
  - Title `"Default for Illustrator"`, subtitle `"{name} • {model || 'Image generation'}"` or `"No default Illustrator connection set"`.
  - Button `title="Open default Illustrator connection"` when present.

### ConnectionFolderRow

`export function ConnectionFolderRow({ folder, entries, renderConnectionRow, isDropTarget, isDragging, folderLandsAt, draggedConnectionId, onGripPointerDown, onToggleCollapse, onRename, onDelete, onConnectionDragOver, onConnectionDragLeave, onConnectionDrop })`:

- Outer container has `data-connection-folder-id={folder.id}` and HTML drag handlers (`onDragOver`, `onDragLeave`, `onDrop`).
- Visual states: `isDragging` dims opacity, `isDropTarget` highlights background/ring, `folderLandsAt === "before" | "after"` shows top/bottom inset primary indicator.
- Header row (`onClick={() => onToggleCollapse(folder)}`) has:
  - Drag grip (`onPointerDown={(e) => onGripPointerDown?.(e, folder.id)}`, `touch-none cursor-grab`).
  - `ChevronRight` rotated 90° when `!folder.collapsed`.
  - Color dot (`folder.color || "#6b7280"`).
  - Folder name (or inline `<input autoFocus>` while renaming: `Enter` or `onBlur` calls `onRename(folder.id, renameValue)` and exits rename; `Escape` cancels and restores `folder.name`; click stops propagation).
  - Entry count badge when `entries.length > 0`.
  - Rename button (`title="Rename folder"`, `data-de-koi-action-group="connection-folder"`, `group-focus-within:opacity-100`, stops propagation).
  - Delete button (`title="Delete folder"`, `data-de-koi-action-group="connection-folder"`, `group-focus-within:opacity-100`, stops propagation).
- When `!folder.collapsed && entries.length > 0`, renders indented list of `entries.map(c => renderConnectionRow(c))`.

### ConnectionRow (internal)

- Draggable (`draggable={showMoveButton}`) when at least one folder exists; clicking the row opens `openConnectionDetail(conn.id)`.
- Left icon/picture button (`title={conn.imagePath ? "Replace connection picture" : "Upload connection picture"}`, matching `aria-label`, stops propagation):
  - Resolves custom image via `resolveEntityImageUrl("connections", conn.imagePath, conn.imageFilename)` (cancelled on unmount/change).
  - Falls back to provider-specific gradient badge with `Link` icon. Shows camera hover overlay and active check badge when `isSelected` (`activeChat?.connectionId === conn.id`).
- Middle text: `conn.name` (truncated, `title={conn.name}`) and `{conn.provider} • {conn.model || "No model set"}`.
- Right action toolbar (`data-de-koi-action-group="connection"`, `group-focus-within:opacity-100`, visible on hover/focus/mobile):
  - **Random pool toggle** (`Shuffle` icon, `title={inRandomPool ? "In random pool (click to remove)" : "Add to random pool"}`): calls `updateConnection.mutate({ id: conn.id, useForRandom: !inRandomPool })`.
  - **Move to folder** (only when `showMoveButton`, `title="Move to folder"`): opens move modal.
  - **Duplicate** (`title="Duplicate"`): calls `duplicateConnection.mutate(conn.id)` and opens detail on success if `data?.id`.
  - **Delete** (`title="Delete"`): confirms via `showConfirmDialog({ title: "Delete Connection", message: 'Delete "{conn.name}"? This cannot be undone.', confirmLabel: "Delete", tone: "destructive" })`, then calls `deleteConnection.mutate(conn.id)`.

### ConnectionsPanel layout & interactions

- Filters out synthetic connections (`!isSyntheticConnection(c)`) for display.
- **Setup journey banner:** When `setupIntent && !setupIntent.completed`, renders `<SetupJourneyContextBanner owner="connection" mode={setupIntent.mode} ready={hasUsableLanguageConnection(connections)} onReturn={...} />` where `onReturn` closes connection detail and right panel.
- Hidden `<input type="file" accept="image/*" />` for connection picture uploads: validates `file.type.startsWith("image/")`, reads via `FileReader.readAsDataURL`, calls `uploadConnectionImage.mutateAsync({ id, image, filename })`, shows success/error toast.
- **First run (`noConnectionsYet = !isLoading && (!connections || connections.length === 0)`):**
  - Renders `<OpenRouterLoginCard variant="hero" prepare={openRouterStarter.prepare} onCancel={() => void openRouterStarter.cancel()} />` whenever `noConnectionsYet || openRouterStarter.active`.
  - When `noConnectionsYet`: shows empty-state card (`"Connect a language model"`, `"Add your first connection"` button opening `"create-connection"` modal) and `<LocalSidecarCard />`. Also shows optional LinkAPI suggestion banner (`https://linkapi.ai/`, `"Explore LinkAPI"`, `"Don't show again"` calling `dismissLinkApiBanner`) when `!linkApiBannerDismissed`.
- **Populated state (`!noConnectionsYet`):**
  - Renders `"Add Connection"` button opening `"create-connection"` modal.
  - Loading shimmer while `isLoading`.
  - Sorted folders (`sortOrder` ascending) with pointer drag-to-reorder (`useConnectionFolderReorder`) and HTML drag-and-drop for connections (`MIME: "application/x-de-koi-connection-id"` + `"text/plain"`).
  - Unfiled connections drop zone (`data-connection-folder-root`) accepting drops to move a connection to `folderId: null`.
  - When `activeChat` exists, shows subtle hint `"Click to edit · Set active connection in Chat Settings"`.
  - `"New Folder"` button creating a folder with unique name `"New Folder"`, `"New Folder 2"`, etc.
  - `"Defaults and extras"` heading followed by: `LocalSidecarCard`, `TTSConfigCard`, `DefaultChatConnectionCard`, `DefaultAgentConnectionCard`, `DefaultIllustratorConnectionCard`, `HelperModelsCard`.
- **Folder operations:**
  - Toggle collapse updates `{ id, collapsed: !folder.collapsed }`.
  - Rename trims input and ignores empty strings.
  - Delete confirms via `showConfirmDialog` (`Delete folder "{name}"? Connections inside will move back to Unfiled.`).
- **Move to Folder modal** (`title="Move to Folder"`, `width="max-w-xs"`): lists `"Unfiled"` (`folderId: null`) plus each sorted folder; clicking moves connection and closes modal.

---

## 3. ConnectionEditor

Signature: `export function ConnectionEditor()` (no props; reads `connectionDetailId` from `useUIStore`).

- Returns `null` if `!connectionDetailId`.
- Shows loading shimmer while `isLoading`; shows `"Connection not found"` if `!conn`.
- Syncs `dirty` to `useUIStore.setEditorDirty(dirty)`.
- Resets `offerTestAfterSave` and `showProviderPicker` whenever `connectionDetailId` changes.

### Hydration & Normalization

When `conn` loads/updates:

- Populates all local draft fields from `conn`:
  - `name`, `provider` (default `"openai"`), `baseUrl`, `apiKey` (always `""`, never pre-filled), `model` (normalized with `normalizeOpenAIChatGPTModel` when `provider === "openai_chatgpt"`), `maxContext` (default `128000`), `maxParallelJobs` (clamped integer `1..16`, default `1`), `enableCaching` (`boolish`), `cachingAtDepth` (clamped integer `0..100`, default `5`), `claudeFastMode` (`boolish`), `isDefault` (`isDefault` or `default`, `boolish`), `defaultForAgents` (`boolish`), `embeddingModel`, `embeddingBaseUrl`, `embeddingConnectionId`, `promptPresetId`, `openrouterProvider`.
  - Image fields: `imageGenerationSource` (when `provider === "image_generation"`, fallback to `imageService` or `inferImageSource(model, baseUrl)`), `imageService`, `comfyuiWorkflow`, `imageEndpointId`.
  - Generation defaults: `maxTokensOverride` (number or `null`), `defaultParametersEnabled` (`Boolean(parseEditableGenerationParameters(defaultParameters))`), `useOwnSamplingSettings` (`connectionUsesOwnSamplingSettings(c)`), `defaultParameters` (`getEditableGenerationParameters(ROLEPLAY_PARAMETER_DEFAULTS, defaultParameters)`).
  - Local image defaults: if `imageSourceToDefaultsService(imageService || imageGenerationSource)` is non-null, reads `defaultParameters[IMAGE_DEFAULTS_STORAGE_KEY]` via `normalizeImageGenerationProfile`, falls back to `createDefaultImageGenerationProfile(service)`, and sets `imageDefaultsExpanded` to `true` only if stored image defaults existed.
  - Clears `dirty`, `saveError`, and all test/diagnostic results.

### Header & Banners

- **Header bar:**
  - Back button (`ArrowLeft`): if `dirty`, opens unsaved warning banner; else calls `closeConnectionDetail()`.
  - `Link` icon badge + editable connection name `<input placeholder="Connection name…" />`.
  - Status indicators: `"Save failed"` (hidden on mobile), `"Saved"` (1.5 s flash when `!dirty`), `"Unsaved"` (hidden on mobile when `dirty && !saveError`).
  - **Save** button (disabled while `updateConnection.isPending || saveConnectionDefaults.isPending`).
  - **Delete** button (`aria-label="Delete connection"`, `title="Delete connection"`).
- **Unsaved warning banner:** `"You have unsaved changes."` with **Keep editing**, **Discard**, and **Save & close**.
- **Save error banner:** displays `saveError` with dismiss button.
- **Post-save connection test banner:** shown when `offerTestAfterSave && !dirty && showsConnectionTest && localProvider !== "image_generation"` (`role="status"`). Shows idle/pending/success/failure status, **Test connection** / **Test again** button (hidden on success), and dismiss button (`aria-label="Hide connection check"`).

### Local-Auth Providers

`isClaudeSubscriptionProvider = provider === "claude_subscription"`, `isGoogleAiPlanProvider = provider === "google_ai_plan"`, `usesLocalChatGptAuth = provider === "openai_chatgpt"`, `usesCodexSubscriptionImagegen = provider === "image_generation" && selectedImageService === "codex_subscription"`.
`usesLocalAuthProvider` is the OR of those four. `showsConnectionTest = !usesCodexSubscriptionImagegen`.

### Body Sections (in order)

1. **Connection Name:** text input (`placeholder="e.g. Claude Sonnet — RP"`).
2. **Provider:**
   - Collapsed by default as a single row showing `providerDef?.name ?? localProvider` and a **Change** button (`aria-label="Change provider"`).
   - Expanded shows responsive grid of `PROVIDERS` filtered by `isTauriRuntimeProvider(key) || key === localProvider`.
   - Selecting a provider: sets `localProvider`, auto-fills `localBaseUrl` from `info.defaultBaseUrl`, clears `localApiKey` for `openai_chatgpt`/`claude_subscription`/`google_ai_plan`, clears `embeddingModel`/`embeddingBaseUrl` for `openai_chatgpt`/`google_ai_plan`, sets `localModel` to `MODEL_LISTS.xai[0].id ?? "grok-4.3"` (and its context) for `xai` or `""` for all others, collapses the picker, and marks dirty.
3. **Local-auth help cards** (conditional):
   - `claude_subscription`: Claude Code prerequisites (`npm i -g @anthropic-ai/claude-code`, `claude login`).
   - `openai_chatgpt`: Codex CLI prerequisites (`npm i -g @openai/codex`, `codex login`, `auth.json` note).
   - `google_ai_plan`: `<GoogleAiPlanAuthCard />`.
   - `codex_subscription` imagegen: Codex CLI server prerequisites (`codex login`, `CODEX_HOME=/root/.codex` for Pi/Docker).
4. **API Key:**
   - When `localProvider === "openrouter" && connectionDetailId`: renders `<OpenRouterLoginCard variant="inline" hasSavedKey={hasSavedApiKey} prepare={...} />` (saves dirty changes first) and `"Or paste a key:"`.
   - Password input disabled when `usesLocalAuthProvider`; placeholder and note come from `connectionApiKeyHint(...)`.
   - External key link for `openai`, `anthropic`, `google`, `mistral`, `cohere`, `openrouter`, `nanogpt`, `xai` (when not local auth).
   - Local server note when `localProvider === "custom"`.
5. **Preferred Provider** (`localProvider === "openrouter"` only): text input for `openrouterProvider` with link to `https://openrouter.ai/models`.
6. **Base URL:**
   - Monospace input, disabled when `usesLocalAuthProvider` with provider-specific locked placeholders/notes.
   - Default URL note when empty; local examples (Ollama/LM Studio/KoboldCpp) for `custom`; trust warning when `!usesLocalAuthProvider`; Windows Defender Firewall note only when `localProvider === "custom" && hasEmbeddedTauriRuntime() && /windows/i.test(navigator.userAgent)`.
7. **Service** (`localProvider === "image_generation"` only):
   - 2-column grid over `IMAGE_GENERATION_SOURCES`. Selecting updates `imageGenerationSource` and `imageService`, sets `model = "codex_subscription"` if chosen, and seeds `baseUrl` if empty or still equal to the previous source's default URL.
8. **RunPod Endpoint ID** (`image_generation` + `runpod_comfyui` only): monospace input for `imageEndpointId`.
9. **Model:**
   - Clickable trigger displaying selected model (`"{name} ({id})"` if found, else `localModel`, else `"Select a model…"`) or search input when open.
   - Viewport-aware fixed popover (scrolls trigger into view if `< 240px` below, flips above if `< 120px` below and more room above, tracks scroll/resize, backdrop passes wheel/touch scroll through).
   - Sticky top bar with **Fetch Models from API** (or **Fetch ChatGPT Models** for `openai_chatgpt`): saves first if dirty, calls `fetchModels.mutate(id)`, merges remote models ahead of `MODEL_LISTS[provider]` via `mergeConnectionModels`, shows error/fallback message or available count, focuses search input.
   - Selecting a model uses `selectConnectionModel(model)` to set `localModel`, `localMaxContext` (when non-null), and `localMaxTokensOverride`, closes dropdown, resets search, marks dirty.
   - `custom` provider branch: filters ONLY `remoteModels` by `modelSearch` (never filters by `localModel`), shows helpful empty prompt if none fetched, includes an **"Exact model name"** input bound to `localModel` and a **"Done"** button.
   - Non-`custom` providers: filters `allModels`, shows API/Fallback badge and formatted context/maxOutput (`>=1M` as `X.XM`, `>=1K` as `XK`), plus fallback custom ID input when empty and a manual `"Or type model ID directly…"` input below the dropdown.
   - Selected model info pill showing Context and Max Output (`"Unknown"` when null).
10. **ComfyUI Workflow** (`image_generation` + `comfyui` or `runpod_comfyui`):
    - `"Import JSON"` button with hidden `.json` file input: validates JSON, sets `localComfyuiWorkflow`, marks dirty, toasts success/error.
    - Monospace textarea with live JSON validation:
      - On parse error: extracts line/character offset, shows clickable error button that focuses textarea and jumps cursor to `charPos`.
      - On valid JSON: checks for `%prompt%` (critical warning if missing) and optional placeholders (`%negative_prompt%`, `%width%`, `%height%`, `%seed%`, `%model%`, `%reference_image%`, `%reference_image_name%`, `%reference_image_name_01%`).
11. **Local Image Defaults** (`image_generation` + `automatic1111` / `comfyui` / `novelai`):
    - Collapsible panel (`"AUTOMATIC1111 / Forge setup"`, `"ComfyUI generation setup"`, or `"NovelAI generation setup"`).
    - Reset button restoring `createDefaultImageGenerationProfile(service)`.
    - Common fields: Seed (`-1..4294967295`), Style Profile ID (trimmed or `null`), Selfie prompt wording (`""` / `"tags"` / `"descriptive"`).
    - Service-specific numeric, text, choice (`<datalist>`), and checkbox fields matching `ImageGenerationDefaultsProfile` (Automatic1111: steps, cfgScale, clipSkip, denoisingStrength, promptPrefix, negativePromptPrefix, sampler, scheduler, restoreFaces; ComfyUI: steps, cfgScale, denoisingStrength, clipSkip, promptPrefix, negativePromptPrefix, sampler, scheduler, uploadPlaceholderOnMissingReference; NovelAI: steps, promptGuidance, promptGuidanceRescale, undesiredContentPreset, referenceStrength, referenceFidelity, promptPrefix, negativePromptPrefix, sampler, noiseSchedule).
12. **Max Context Window** (non-image): `DraftNumberInput` (`min={0}`) + formatted token readout.
13. **Max Output Tokens Override** (non-image): `DraftNumberInput` (`min={0}`, `0` saves `null`).
14. **Max Parallel Agent Jobs** (non-image): `DraftNumberInput` (`min={1}`, `max={16}`).
15. **Prompt Preset Override** (non-image): `<select>` with `"Use chat's prompt preset"` plus all presets from `usePresets()`.
16. **Generation Profile** (non-image):
    - `"Custom defaults"` toggle showing `<GenerationParametersFields>` (with `serviceTierOptionsForProvider(localProvider)` and `reasoningEffortSentAs`).
    - `"Use my own sampling settings"` toggle bound to `localUseOwnSamplingSettings`.
17. **Claude Fast Mode** (`claude_subscription` only): `"Allow fast mode"` toggle.
18. **Prompt Caching** (`anthropic` or `openrouter` only): `"Enable prompt caching"` toggle; when `anthropic && localEnableCaching`, shows `"Cache depth"` `DraftNumberInput` (`0..100`).
19. **Default for Chats** (non-image): `"Use as default chat connection"` toggle.
20. **Default for Agents / Default for Illustrator**: `"Use as default agent connection"` (or `"Use as default Illustrator agent connection"` for `image_generation`).
21. **Embeddings**:
    - If `usesLocalAuthProvider`: `"Embedding Connection"` `<select>` (`"No semantic embeddings"` + eligible connections, excluding self, `__local_sidecar__`, `image_generation`, and local-auth providers). Automatically clears stale/ineligible `localEmbeddingConnectionId` and marks dirty.
    - Else if non-image: `"Embedding Model"` input, `"Embedding Endpoint URL"` input, and `"Embedding Connection"` `<select>` (`"Same as this connection"` + eligible connections).
22. **Connection Tests** card:
    - Buttons: **Test Connection** (when `showsConnectionTest`), **Send Test Message** (non-image, disabled when `!localModel`), **Test Image** (`image_generation`), **Diagnose Routing** (`claude_subscription`, disabled when `!localModel`).
    - All test actions save first if `dirty` (aborting if save fails).
    - Successful **Test Connection** during an incomplete setup journey calls `setup.markConnectionTested(connectionDetailId)`, closes editor + right panel, and calls `restoreSetupJourneyFocus("connection")`.
    - Saving when `!showsConnectionTest` during an incomplete setup journey calls `setup.markConnectionSavedWithoutTest(connectionDetailId)`, closes editor + right panel, and calls `restoreSetupJourneyFocus("connection")`.
    - Renders `TestResultCard` results for connection test, message test, image test (base64 preview), and Claude routing diagnosis (requested model, billed models, fastModeState, downgraded warning, response).

### Save & Delete Behavior

- **Save:** sends full update payload via `updateConnection.mutateAsync` (omitting `apiKey` if blank and not local auth; sending `apiKey: ""` for local auth; clearing `baseUrl`, `embeddingModel`, `embeddingBaseUrl` for local auth), then persists defaults via `saveConnectionDefaults.mutateAsync` (either generation params / `null` for text, or merged `IMAGE_DEFAULTS_STORAGE_KEY` object for image).
- **Delete:** confirms via `showConfirmDialog`. If delete fails with an attached-entity block (`connectionDeleteBlockFromError`), prompts a second destructive confirmation (`"Connection Still Attached"`, `formatConnectionDeleteBlockMessage`, `"Delete anyway"` / `"Keep connection"`) and retries with `{ id, force: true }`, handling errors with `formatConnectionForceDeleteFailureMessage`.
