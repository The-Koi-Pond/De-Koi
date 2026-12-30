# Shared API Wrappers & Remote Runtime Clean-Room Specification (`#1580`)

This specification defines the behavioral, transport, error-handling, caching/invalidation, and type contracts for the 33 shared API wrapper modules under `src/shared/api/`.

## Scope (33 files)

### Group A — Core Transport, Storage, LLM, Profile, Import & Asset Resolution (10 files)

1. `src/shared/api/api-errors.ts`
2. `src/shared/api/remote-runtime.ts`
3. `src/shared/api/tauri-client.ts`
4. `src/shared/api/storage-api.ts`
5. `src/shared/api/llm-api.ts`
6. `src/shared/api/profile-api.ts`
7. `src/shared/api/import-api.ts`
8. `src/shared/api/generation-runner-api.ts`
9. `src/shared/api/file-save-api.ts`
10. `src/shared/api/managed-asset-resolvers.ts`

### Group B — Payload, Window, Asset & Command Wrappers (23 files)

11. `src/shared/api/file-payload.ts`
12. `src/shared/api/download-payload.ts`
13. `src/shared/api/window-controls-api.ts`
14. `src/shared/api/visual-assets-api.ts`
15. `src/shared/api/image-generation-api.ts`
16. `src/shared/api/chat-command-api.ts`
17. `src/shared/api/integration-utility-api.ts`
18. `src/shared/api/agent-api.ts`
19. `src/shared/api/character-api.ts`
20. `src/shared/api/settings-assets-api.ts`
21. `src/shared/api/export-api.ts`
22. `src/shared/api/integration-gateway.ts`
23. `src/shared/api/tracker-snapshot-api/index.ts`
24. `src/shared/api/connection-command-api.ts`
25. `src/shared/api/avatar-api.ts`
26. `src/shared/api/lorebook-folder-api.ts`
27. `src/shared/api/persona-api.ts`
28. `src/shared/api/lorebook-command-api.ts`
29. `src/shared/api/custom-tool-api.ts`
30. `src/shared/api/url-binary-api.ts`
31. `src/shared/api/storage-commands-api.ts`
32. `src/shared/api/bot-browser-command-api.ts`
33. `src/shared/api/admin-api.ts`

## Global Constraints

- Strict `knip` hygiene: export only the exact public API specified below and verified by consumers.
- Must pass ALL existing tests under `src/shared/api/` (43 test files) + `src/shared/api/provenance-tb2b.golden.spec.ts` + `node scripts/check-remote-runtime-dispatch.mjs` + `node scripts/check-storage-contracts.mjs`.
- Keep lazy dynamic imports in `window-controls-api.ts` (`await import("@tauri-apps/api/window")`) and `llm-api.ts` (`import("../../engine/generation/direct-call-parameters")` and `import("./storage-api")`) so Vite code-splitting and size budgets stay intact.

---

## Detailed File Specifications

### 1. `api-errors.ts`

- Export `class ApiError extends Error` (`message`, `public status = 0`, `public details?: unknown`, `this.name = "ApiError"`, `get payload() { return this.details; }`).
- Export `isDuplicateCreateError(error, entity, id)`: checks `error instanceof Error && error.name === "ApiError" && (error as ApiError).status === 400 && error.message.trim() === `${entity}/${id} already exists``.
- Export `parseRetryAfterMs(value)`: trims; parses finite seconds (`Math.max(0, Math.ceil(seconds * 1000))`) or HTTP date (`Date.parse`, `Math.max(0, retryAt - Date.now())`), else `null`.
- Export `getApiErrorRetryAfterMs(error)`: reads finite `error.details.retryAfterMs` on `ApiError` (`Math.max(0, retryAfterMs)`), else `null`.

### 2. `remote-runtime.ts`

- Export constants: `ADMIN_SECRET_STORAGE_KEY = "marinara-admin-secret"`, `LEGACY_ADMIN_SECRET_STORAGE_KEY = "marinara_admin_secret"`, `REMOTE_FINITE_REQUEST_TIMEOUT_MS = 30_000`, `REMOTE_LLM_STREAM_IDLE_TIMEOUT_MS = 120_000`, `REMOTE_RUNTIME_NOT_CONFIGURED_MESSAGE = "No De-Koi server address is set. Enter it in Settings → Advanced → Remote Runtime URL."`.
- Export types: `RuntimeTarget` (`{ baseUrl: string; authorization?: string }`), `RemoteRuntimeHealthCheck` (where `health` has `{ ok: boolean; runtime?: string; writable?: boolean }` — note `runtime` MUST be optional `runtime?: string` to match diagnostics/onboarding health snapshots).
- Maintain complete `REMOTE_COMMANDS` set (must pass `scripts/check-remote-runtime-dispatch.mjs`, matching every remote Tauri command invoked across the codebase) and `PRIVILEGED_REMOTE_COMMANDS` set (`profile_import`, `backup_create`, `backup_list`, `backup_delete`, `backup_download`, `import_list_directory`, `import_st_bulk_scan`, `import_st_bulk_run`, `admin_expunge_command`, `admin_clear_all_command`, `update_apply`, plus all `local_sidecar_*` commands).
- Privileged invocation check (`remoteInvokeRequiresAdmin`): `PRIVILEGED_REMOTE_COMMANDS`, `tts_update_config`, `storage_create`/`storage_update` when `args.entity === "connections"`, `llm_complete` when `requestUsesLocalSidecar(args.request)`, `llm_embed`/`lorebook_vectorize` when `requestUsesLocalSidecar(args.body)`, `connection_test`/`connection_test_message`/`connection_models` when `args.id === LOCAL_SIDECAR_CONNECTION_ID`, `llm_list_models` when `args.connectionId === LOCAL_SIDECAR_CONNECTION_ID`.
- Export functions:
  - `hasEmbeddedTauriRuntime()`, `sameOriginRemoteRuntimeUrl()`, `unconfiguredRemoteRuntimeHealth()`, `remoteRuntimeNotConfiguredError()`.
  - `remoteRuntimeGeneration()`: subscribes once to `useUIStore` and increments counter whenever `remoteRuntimeUrl` changes.
  - `remoteRuntimeTarget()`: reads `useUIStore.getState().remoteRuntimeUrl.trim() || sameOriginRemoteRuntimeUrl()`, parses URL, extracts username/password into Basic Auth header (`encodeBasicAuth` using `decodeURIComponent`), strips trailing slashes/search/hash; throws `ApiError(..., 400, { code: "invalid_remote_runtime_url" })` on invalid URL.
  - `isRemoteCommand(command)`, `remoteHeaders(target, extra?)` (always includes `"X-Marinara-CSRF": "1"` and `Authorization` if present), `remotePrivilegedHeaders(target, extra?)` (adds `X-Admin-Secret` if set), `remoteFetchInit(init)` (`cache: "no-store"`).
  - `readAdminSecretStorage()` (migrates from `LEGACY_ADMIN_SECRET_STORAGE_KEY` to `ADMIN_SECRET_STORAGE_KEY`), `writeAdminSecretStorage(secret)` (trims, removes legacy key).
  - `isRemoteRuntimeUnreachable(error)`, `fetchRemoteRuntime(url, init)` (maps non-abort fetch failure to `ApiError(..., 503, { code: "remote_runtime_unreachable", ... })`).
  - `checkRemoteRuntimeHealth(rawUrl, options?)`: checks `/health?probe=1` for `ok === true` and `runtime` in `{"de-koi-server", "marinara-server"}`, checks `writable === true`, then probes `POST /api/invoke` (`storage_list` on `chats` limit 1; 429 still returns `status: "ok"` with rate-limit message); supports finite deadline timeout (`504`, `remote_runtime_timeout`).
  - `readRemoteError(response)`: parses `retry-after`, reads JSON body or stripped text preview (500 chars), maps known refusal codes (`rate_limited`, `request_body_too_large`, `admin_access_required`, `admin_access_invalid`, `csrf_origin_not_trusted`, `csrf_referer_not_trusted`, `csrf_cross_site`, `remote_auth_required`) and old `deki-sessions` error to user-actionable copy.
  - `invokeRemote<T>(command, args?, options?)`: POSTs `{ command, args: args ?? null }` to `/api/invoke` with finite deadline (default 30s, `timeoutMs: null` disables).
  - `streamRemoteJsonEvents(path, body, options?)`, `streamRemoteFormEvents(path, body, options?)`: SSE `data:` frame parser (`\r\n` normalized, multi-line `data:` joined with `\n`); throws `ApiError(..., 500)` on `type === "error"` events.
  - `streamRemoteLlm(streamId, request, target, signal?)`: POSTs `{ streamId, request }` to `/api/llm/stream` (attaching admin secret if sidecar), applies 120s idle timeout per `reader.read()` (`504`, `remote_runtime_stream_timeout` with `partialOutput`), normalizes chunks (`data.code`, `text`), throws `502` (`llm_stream_incomplete`) if stream closes before `done`/`error`.
  - `cancelRemoteLlmStream(streamId, target, options?)`: POSTs `/api/llm/stream/<encoded>/cancel` wrapped in `ignoreLlmStreamCancelFailure`.

### 3. `tauri-client.ts`

- Export `hasEmbeddedTauriIpc()` (checks `window.__TAURI_INTERNALS__`) and `invokeTauri<T>(command, args?, options?)`.
- Routes to `invokeRemote` when `remoteRuntimeTarget() && isRemoteCommand(command)` (measured via `measurePerformanceAsync({ category: "ipc", name: command, details: { runtime: "remote" } })`).
- If `!hasEmbeddedTauriIpc()`, throws `remoteRuntimeNotConfiguredError()` for remote commands or `new ApiError("This only works in the De-Koi desktop app.", 400)`.
- Otherwise calls Tauri `invoke` wrapped in `measurePerformanceAsync` and normalizes errors (`not_found -> 404`, `invalid_input | invalid_image -> 400`, `connection_in_use -> 409`, `sprite_generation_timeout -> 504`, else `500`).

### 4. `storage-api.ts`

- Export `storageApi: StorageGateway`, `chatTranscriptStorageApi: ChatTranscriptPort`, `chatMetadataStorageApi: ChatMetadataPort`.
- Normalizes read records using `getStorageCollectionMetadata(entity).readJsonFields` (parsing JSON strings for array/object fields; for `array` fields and `object` fields with `fallback: "null"`, normalizes only when `field.name in record` falling back to `[]` or `null`; for `object` fields with `fallback: "empty-object"`, ALWAYS initializes missing/non-object fields to `{}` even when `field.name` is absent from the raw record — e.g. `chats.metadata` must always be `{}` when omitted by the backend).
- Normalizes `promptFull` (`prompt_preset_bundle`) across `preset`, `sections`, `groups`, `choiceBlocks`.
- Invalidates remote managed asset object URLs using `getStorageCollectionMetadata(entity).writeInvalidation` / `deleteInvalidation` (typed with `import type { StorageManagedAssetKind } from "@/engine/capabilities/storage-collections"` so `StorageManagedAssetKind` remains referenced for `knip`) on `create`/`update`/`delete` (using `{ timeoutMs: null }`).
- Collapses excess blank lines (`collapseExcessBlankLines`) in `updateChatMessage` (content + swipes) and `updateChatMessageContentIfUnchanged`.
- Validates `messageExtraRecord` (throws `ApiError("Message extra must be a JSON object", 400)` on invalid extra), fills `chatMessageDefaults` (`displayText: null, isGenerated: role !== "user", tokenCount: null, generationInfo: null`, default swipe, clamped `activeSwipeIndex`).
- Implements `resolveImageAttachmentDataUrl` (inline `data:image/`, gallery lookup via `storageApi.get("gallery", galleryId)`, direct URL, and `resolveGalleryFileUrl`), conditional updates (`updateChatIfUnchanged`, `updateAppSettingsIfUnchanged` validating response shape and matching IDs), memory/story worker lease delegation (`story:${workerId}` prefix for story consolidation), canonical memory, background jobs, tracker snapshots, lorebook entries, and `chatTranscriptStorageApi` / `chatMetadataStorageApi` facade ports.

### 5. `llm-api.ts`

- Export `llmApi: LlmGateway` (`complete`, `completeRich`, `embed`, `stream`, `listModels`).
- Lazily loads `withInheritedConnectionParameters` and `storageApi` on first non-resolved stored connection call (`!parametersResolved && connectionId && connectionId !== "random" && connectionId !== LOCAL_SIDECAR_CONNECTION_ID`), logging warning and continuing unchanged if lookup fails.
- `completeRich`: 300s timeout (`LLM_COMPLETE_TIMEOUT_MS = 300_000`); only cancels on abort when `options.cancelOnAbort` is true (sends `cancelId` and invokes `llm_stream_cancel` on abort).
- `embed`: invokes `llm_embed`, filters finite numbers per embedding, returns `null` if any vector is empty.
- `stream`: supports remote (`streamRemoteLlm` + `cancelRemoteLlmStream`) and Tauri `Channel` (`llm_stream_channel` + `llm_stream_cancel`), installs `pagehide`/`beforeunload` active-stream cancellation once, normalizes error chunks (`streamErrorChunk`), and waits up to 250ms (`TAURI_STREAM_TERMINAL_CLEANUP_GRACE_MS`) after terminal event before cancelling native stream.

### 6. `profile-api.ts`

- Export `type ProfileExportFormat = "native" | "compatible" | "zip"`, `type ProfileImportProgressEvent`, `type ManagedBackup`, `profileApi`, and `backupApi`.
- `profileApi`: `exportProfile` (remote `GET /api/profile/export?format=...` with `content-disposition` parsing or Tauri `profile_export`), `importProfile` (`profile_import`, `timeoutMs: null`), `previewProfileFile` / `importProfileFile` / `importProfileFileWithProgress` (throws `400` `remote_local_path_unsupported` on remote runtime; uses Tauri `Channel` on `profile_import_file_events`), `previewProfileUpload` / `importProfileUpload` / `importProfileUploadWithProgress` (remote FormData POST / SSE `/api/profile/import/events`, Tauri base64 upload), invalidating all 6 managed asset kinds on import.
- `backupApi`: `createBackup` (`backup_create`, `timeoutMs: null`), `listBackups` (`backup_list`), `deleteBackup` (`backup_delete`), `downloadBackup` (`backup_download`, `timeoutMs: null`, fallback `"de-koi-backup.zip"`).

### 7. `import-api.ts`

- Export `interface ImportFilePayload` and `importApi` (`marinara`, `marinaraFile`, `stCharacterJson`, `stCharacterFile`, `stCharacterBatch`, `stCharacterInspect`, `stChat`, `stChatIntoGroup`, `stPreset`, `stLorebook`, `stBulkScan`, `stBulkRun`, `stBulkRunEvents`, `listDirectory`, `pickDirectory`).
- Enforces `MAX_FILE_SIZES.CHARACTER_IMPORT` / `CHAT_JSONL`, invalidates appropriate managed asset kinds on success (`stBulkRunEvents` invalidates only when `"done"` was observed without failure or abort), supports both remote SSE (`/api/import/st-bulk/run`, privileged) and Tauri `Channel` (`import_st_bulk_run_events`).

### 8. `generation-runner-api.ts`

- Export `interface RunnerJobSummary`, `interface RunnerHealth`, `generationRunnerAvailable()`, `generationRunnerHealth()` (60s cache per `baseUrl`, returns `{ ok: false, push: false, textingFirst: false }` on desktop/errors), and `generationRunnerApi` (`start` turning 409 with `details.jobId` into `{ jobId, alreadyRunning: true }`, `follow` with up to `RESUME_ATTEMPTS = 11` exponential backoff retries capped at 15s on network/unreachable cuts until `runner_end`, `cancel`, `list`).

### 9. `file-save-api.ts`

- Export types `SaveFileResult`, `SaveTextFileResult`, `SaveFileOptions`, `SaveTextFileOptions`, `SaveDownloadPayloadOptions`, and functions `canUseEmbeddedNativeTextFileSave`, `saveFileToUserSelectedLocation`, `saveTextFileToUserSelectedLocation`, `saveDownloadPayloadToUserSelectedLocation`.
- Embedded Tauri: `local_file_save_pick`, 1 MiB chunked base64 writes via `local_file_save` (`append`, `complete`), cleans up via `local_file_save_cleanup` on error (throwing `AggregateError` if cleanup also fails).
- Browser: uses `window.showSaveFilePicker` when present (`AbortError -> "cancelled"`, closes writable in `finally` with `AggregateError` if both write & close fail), else falls back to `triggerDownload` returning `"downloaded"`.

### 10. `managed-asset-resolvers.ts`

- Export `backgroundFileUrlFromPath`, `avatarFileUrlFromPath`, `resolveFontFileUrl`, `resolveAvatarFileUrl`, `resolveGalleryFileUrl`, `resolveVoiceNoteFileUrl`, `galleryThumbnailPath`, `resolveSpriteFileUrl`, `resolveManagedLocalAssetThumbnailUrl`, `resolveManagedLocalAssetUrl`, `resolveEntityImageUrl`, and re-export `resolveManagedAssetThumbnailFileUrl`.

### 11–33. Group B Wrappers

- **`file-payload.ts`**: Export `UploadFilePayload`, `FilePayloadOptions`, `MAX_IMAGE_UPLOAD_BYTES`, `IMAGE_UPLOAD_SIZE_ERROR`, `MAX_CHARACTER_IMPORT_UPLOAD_BYTES`, `CHARACTER_IMPORT_SIZE_ERROR`, `CHAT_IMPORT_SIZE_ERROR`, `FONT_UPLOAD_SIZE_ERROR`, `MAX_KNOWLEDGE_SOURCE_UPLOAD_BYTES`, `KNOWLEDGE_SOURCE_UPLOAD_SIZE_ERROR`, `bytesToBase64`, `fileToUploadPayload`, `dataUrlToUploadPayload`, `formDataToJson` (checks size limit BEFORE reading bytes; preserves duplicate keys as arrays).
- **`download-payload.ts`**: Export `DownloadPayload`, `downloadPayloadFromApiValue` (supports `base64`/`data`/`body`, `contentType`/`mimeType`, `filename`, `report` normalization, JSON fallback), `triggerDownload`.
- **`window-controls-api.ts`**: Export `DesktopWindowVisualState`, `hasDesktopWindowControls`, `getDesktopWindowVisualState`, `minimizeDesktopWindow`, `closeDesktopWindow({ force? })`, `startDesktopWindowDrag`, `toggleDesktopWindowMaximize`, `toggleDesktopWindowFullscreen`, `onDesktopWindowVisualStateChanged`, `onDesktopWindowCloseRequested`. Dynamically imports `@tauri-apps/api/window`.
- **`visual-assets-api.ts`**: Export `visualAssetsApi: VisualAssetGateway` (`listSprites`, `listBackgrounds`, `uploadNpcAvatar`, `uploadBackground`, `deleteBackground`, `resolveReferenceImage` with 6 MiB limit, inline/wrapped data URLs, raw base64 >80 chars, `blob:` fetch, and `urlBinaryApi.load`).
- **`image-generation-api.ts`**: Export `SpriteOwnerType`, `SpriteOwnerOptions`, `spriteApi` (resolving sprite URLs via `resolveSpriteFileUrl`, `timeoutMs: null` on `generateSheet`, `cleanup`, `cleanupSaved`), `imageGenerationApi` (`avatarPreview`, `avatarGenerate`, `generate`), `galleryApi` (`uploadCharacter`, `uploadCharacterDataUrl` resolving `url` via `resolveGalleryFileUrl`, `uploadPersona`, `uploadChat`, `uploadGlobal`).
- **`chat-command-api.ts`**: Export `ChatGroupDeleteResult`, `ChatsDeleteResult`, `ChatGroupDeleteOptions`, `chatCommandApi` (all 28 chat/memory/note/swipe/branch/connect command wrappers, normalizing `memoryListArgs` and stringifying `index` in `deleteSwipe`).
- **`integration-utility-api.ts`**: Export `GifSearchResponse`, `GifConfigResponse`, `gifsApi`, `knowledgeSourcesApi`, `connectionsUtilityApi`.
- **`agent-api.ts`**: Export `AgentCadenceStatus`, `AgentMemoryResponse`, `agentApi` (11 methods, invalidating `"entity-image"` on image uploads).
- **`character-api.ts`**: Export `EmbeddedLorebookImportResult`, `CharacterUpdatePatch`, `characterApi` (`update`, `restoreVersion`, `uploadAvatar`, `removeAvatar`, `importEmbeddedLorebook`).
- **`settings-assets-api.ts`**: Export `fontsApi` (including `folderCapability()` returning `"unsupported"` on remote runtime or mobile UA) and `backgroundsApi` (invalidating `"background"` on upload/delete/rename).
- **`export-api.ts`**: Export `CharacterExportOptions`, `exportApi` (`prompt`, `promptsBulk`, `character`, `characterPng`, `charactersBulk`, `persona`, `personasBulk`, `lorebook`, `lorebooksBulk`, `download`, `triggerDownload`).
- **`integration-gateway.ts`**: Export `integrationGateway: IntegrationGateway` (checking `DISCORD_MIRROR_MODULE_ID`, `MUSIC_DJ_MINI_PLAYER_MODULE_ID` / `LEGACY_SPOTIFY_MINI_PLAYER_MODULE_ID`, Spotify ready state, custom tools, image gen, voice notes via `resolveTTSVoiceForSpeaker`).
- **`tracker-snapshot-api/index.ts`**: Export `TrackerSnapshot`, `TrackerSnapshotTarget`, `TrackerSnapshotInput`, `trackerSnapshotApi` (`latest`, `get` clamping non-negative integer `swipeIndex`, `select`, `save`).
- **`connection-command-api.ts`**: Export `OpenRouterLoginMode`, `OpenRouterLoginStart`, `OpenRouterLoginStatus`, `GoogleAiPlanAuthStatus`, `GoogleAiPlanLoginStart`, `GoogleAiPlanLoginStatus`, `connectionCommandApi`.
- **`avatar-api.ts`**: Export `npcAvatarApi` (`upload`, invalidating `["avatar", "avatar-thumbnail"]`).
- **`lorebook-folder-api.ts`**: Export `lorebookFolderApi` (`reorder`).
- **`persona-api.ts`**: Export `personaApi` (`activate`, `uploadAvatar` invalidating `["avatar", "avatar-thumbnail"]`).
- **`lorebook-command-api.ts`**: Export `LorebookVectorizeInput`, `LorebookKeeperReviewTransitionStatus`, `LorebookKeeperReviewTransition`, `lorebookCommandApi`.
- **`custom-tool-api.ts`**: Export `customToolApi` (`capabilities`, `execute`).
- **`url-binary-api.ts`**: Export `urlBinaryApi` (`load`: `blob:` direct fetch, same-origin remote `/api/assets/` direct fetch with `remoteHeaders`, else `load_url_binary` IPC decoding base64 to `Blob`).
- **`storage-commands-api.ts`**: Export `storageCommandsApi` (`duplicate`).
- **`bot-browser-command-api.ts`**: Export `botBrowserPath` and `botBrowserCommandApi` (`get`, `post`).
- **`admin-api.ts`**: Export `ExpungeSuccessReceipt`, `ExpungeFailureReceipt`, `ExpungeError`, `getExpungeFailureReceipt`, `adminApi` (`expunge` deduping scopes and validating/normalizing receipts, `clearAll`).

## Runtime Contract Clarifications (Playwright & Integration Parity)

- `src/shared/api/storage-api.ts`:
  - `chatMessageDefaults(chatId, value)`: defaults `role` to `"user"` (not `"assistant"`), places default fields `{ displayText: null, isGenerated: role !== "user", tokenCount: null, generationInfo: null, ...messageExtraRecord(value.extra) }` inside `extra` (not top-level), and defaults `swipes` to `[{ content, extra }]`.
  - `patchChatMessageExtra(messageId, patch)`: fetches `storageApi.get("messages", messageId, { fields: ["extra"] })`, throws `ApiError(..., 404)` if missing, and merges `{ ...existingExtra, ...patch }` instead of overwriting `extra`.
  - `getWorldState(chatId)`: reads `const chat = await storageApi.get("chats", chatId)` and returns `(chat?.gameState) ?? null` (never invokes `tracker_snapshot_latest`).
  - `promptFull(presetId)`: normalizes `choiceBlocks` under entity `"prompt-variables"` (not `"prompt-groups"`).
- `src/shared/api/llm-api.ts`:
  - `embed(request)`: invokes `llm_embed` with `{ body: { input: request.texts, connectionId: request.connectionId ?? null, model: request.model ?? null } }` and parses `response.data?.map(item => item.embedding)`.
  - `stream` remote branch: skips yielding `event.type === "done"` (`if (event.type === "done") continue;`) and returns immediately after yielding `event.type === "error"`.
- `src/shared/api/generation-runner-api.ts`:
  - `start`, `cancel`, and `list` always use `remotePrivilegedHeaders(target, { "content-type": "application/json", ... })`.
  - `generationRunnerHealth()` checks `remoteRuntimeTarget()` directly without gating on `hasEmbeddedTauriRuntime()`.
- `src/shared/api/integration-gateway.ts`:
  - `music.isEnabled()`, `music.spotify.isReady()`, and `discord.mirrorMessage()`'s core-module check MUST catch errors, log a warning via `console.warn`, and return `false` (never throw when `music_settings`, `music_status`, or core-module settings are unavailable/unimplemented!).
