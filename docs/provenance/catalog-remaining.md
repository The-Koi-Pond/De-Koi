# Clean-Room Spec: Remaining Catalog Hooks, Models & Panels (`TA-7`)

Issue: `#1580` (Batch TA-7 — completes remaining unrebuilt source files across `chats/`, `agents/`, `gallery/`, `connections/`, and `regex-scripts/`, excluding already-rebuilt `agent-editor/`, `tool-editor/`, `global-gallery/`, `regex-script-editor/`, and `connections-ui`).

## Scope (42 files across 2 builder groups)

### Group A — `src/features/catalog/chats/` (18 files)

1. `src/features/catalog/chats/query-keys.ts`
2. `src/features/catalog/chats/chat-query-options.ts`
3. `src/features/catalog/chats/hooks/chat-cache.ts`
4. `src/features/catalog/chats/hooks/use-chat-summaries.ts`
5. `src/features/catalog/chats/hooks/use-chat-lifecycle.ts`
6. `src/features/catalog/chats/hooks/use-chat-folders.ts`
7. `src/features/catalog/chats/hooks/use-chats.ts`
8. `src/features/catalog/chats/hooks/use-bulk-export-chats.ts`
9. `src/features/catalog/chats/hooks/use-export-chat.ts`
10. `src/features/catalog/chats/hooks/use-clear-autonomous-unread.ts`
11. `src/features/catalog/chats/lib/chat-summary-projection.ts`
12. `src/features/catalog/chats/lib/chat-summary-source.ts`
13. `src/features/catalog/chats/lib/timeline-message.ts`
14. `src/features/catalog/chats/lib/recent-message-content-edits.ts`
15. `src/features/catalog/chats/lib/chat-character-update.ts`
16. `src/features/catalog/chats/lib/chat-transcript-export.ts`
17. `src/features/catalog/chats/lib/chat-export-loader.ts`
18. `src/features/catalog/chats/index.ts`

### Group B — `agents/`, `gallery/`, `connections/`, `regex-scripts/` (24 files)

19. `src/features/catalog/agents/hooks/use-agents.ts`
20. `src/features/catalog/agents/hooks/use-custom-tools.ts`
21. `src/features/catalog/agents/lib/agent-import-export.ts`
22. `src/features/catalog/agents/lib/agent-lorebook-writer-settings.ts`
23. `src/features/catalog/agents/components/AgentDebugPanel.tsx`
24. `src/features/catalog/agents/components/AgentsPanel.tsx`
25. `src/features/catalog/agents/components/ContinuityIssueChecklist.tsx`
26. `src/features/catalog/agents/components/AgentThoughtBubbles.tsx`
27. `src/features/catalog/agents/index.ts`
28. `src/features/catalog/agents/shell.ts`
29. `src/features/catalog/gallery/query-keys.ts`
30. `src/features/catalog/gallery/hooks/use-global-gallery.ts`
31. `src/features/catalog/gallery/hooks/use-gallery.ts`
32. `src/features/catalog/gallery/index.ts`
33. `src/features/catalog/connections/query-keys.ts`
34. `src/features/catalog/connections/types.ts`
35. `src/features/catalog/connections/hooks/use-connections.ts`
36. `src/features/catalog/connections/hooks/use-connection-folders.ts`
37. `src/features/catalog/connections/index.ts`
38. `src/features/catalog/regex-scripts/hooks/use-regex-scripts.ts`
39. `src/features/catalog/regex-scripts/regex-application.ts`
40. `src/features/catalog/regex-scripts/lib/regex-script-import.ts`
41. `src/features/catalog/regex-scripts/components/RegexScriptsSection.tsx`
42. `src/features/catalog/regex-scripts/index.ts`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip` (no unused exports), and `dependency-cruiser` rules.
- CRITICAL: Always import `useMutation` from `src/shared/hooks/use-mutation`, NEVER directly from `@tanstack/react-query`.
- CRITICAL: Never use font sizes below `0.5625rem` (9px).
- CRITICAL bundle-size lazy-loading constraints (enforced by size budgets & tests):
  - `use-chats.ts` & `use-chat-lifecycle.ts`: dynamically import `../../../../engine/contracts/schemas/chat.schema`, `../../../../engine/modes/chat/core/summaries/auto-summary.service`, `../../../../engine/modes/chat/core/summaries/summary-connection`, and `../../../../engine/contracts/constants/agent-prompts` on use — never top-level static imports.
  - `use-bulk-export-chats.ts`: dynamically import `../lib/chat-transcript-export` and `../../../../shared/lib/zip` on use.
  - `use-connections.ts` & `use-connection-folders.ts`: dynamically import `../../../../engine/contracts/schemas/connection.schema` on use.
- Preserve every unit test contract across `src/features/catalog/{chats,agents,gallery,connections,regex-scripts}` and cross-feature callers (`st-bulk-import-invalidations.spec.ts`, etc.).

## Portals / Z-Index / Mobile (`390x844`) Contract

- **`AgentThoughtBubbles`**: fixed bottom-right floating panel (`fixed bottom-20 right-4 z-50 w-72 max-w-[calc(100vw-2rem)]`) with `usePresence` enter/exit transitions (`motionStyle`). Stays mounted while exit animation finishes.
- **`AgentDebugPanel`**: fixed bottom-right floating panel (`fixed bottom-96 right-4 z-50 w-80 max-w-[calc(100vw-2rem)]`) stacked above `AgentThoughtBubbles` so the two overlays never collide; starts collapsed; only mounts when `debugMode` is true and (`debugLog.length > 0` or `lastResults.size > 0`).
- **`AgentsPanel`**: action buttons on agent/tool rows reveal on desktop hover/focus (`opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`) and switch to static visible layout on mobile (`max-md:static max-md:translate-y-0 max-md:opacity-100`) with zero horizontal overflow at `390x844`.
- **`RegexScriptsSection`**: collapsible section header (`aria-expanded`), drag-handle reorderable rows, inline action buttons visible on mobile without clipping or horizontal overflow.

---

## Group A: `src/features/catalog/chats/`

### 1. `query-keys.ts`

Export `chatKeys`:

- `all: ["chats"] as const`
- `list: () => [...chatKeys.all, "list"] as const`
- `summaries: () => [...chatKeys.list(), "summaries"] as const`
- `recentSummaries: (limit: number) => [...chatKeys.summaries(), "recent", limit] as const`
- `detail: (id: string) => [...chatKeys.all, "detail", id] as const`
- `messages: (chatId: string) => [...chatKeys.all, "messages", chatId] as const`
- `messageCount: (chatId: string) => [...chatKeys.all, "messageCount", chatId] as const`
- `memories: (chatId: string) => [...chatKeys.all, "memories", chatId] as const`
- `inheritedMemories: (chatId: string) => [...chatKeys.memories(chatId), "inherited"] as const`
- `memoryCaptureLog: (chatId: string) => [...chatKeys.memories(chatId), "capture-log"] as const`
- `notes: (chatId: string) => [...chatKeys.all, "notes", chatId] as const`
- `group: (groupId: string) => [...chatKeys.all, "group", groupId] as const`

### 2. `lib/chat-summary-projection.ts`

- `CHAT_SUMMARY_FIELDS` (`as const`): `["id", "name", "mode", "characterIds", "groupId", "personaId", "promptPresetId", "connectionId", "folderId", "sortOrder", "connectedChatId", "createdAt", "updatedAt", "metadata"]`.
- `CHAT_SUMMARY_METADATA_FIELDS` (`as const`): `["autonomousMessages", "autonomousUnreadAt", "autonomousUnreadCharacterIds", "autonomousUnreadCount", "branchName", "gameId", "pinned", "tags"]`.

### 3. `lib/timeline-message.ts`

- Exports `timelineMessageProjection(options = {})`, `sanitizeTimelineMessageRecord(record)`, `sanitizeTimelineMessage(message)`.
- `timelineMessageProjection` merges `fields` (`id`, `chatId`, `role`, `content`, `characterId`, `name`, `displayName`, `characterName`, `activeSwipeIndex`, `swipeCount`, `swipePreviews`, `rowid`, `extra`, `createdAt`) and `fieldSelections.extra` (`generationInterrupted`, `reactions`, `roleplayQualityCorrection`, `memoryCapture`, `characterWebResearchRequest`, `characterWebResearchSources`, `displayText`, `isGenerated`, `tokenCount`, `generationInfo`, `thinking`, `reasoning`, `reasoning_content`, `spriteExpressions`, `cyoaChoices`, `contextInjections`, `chatSummaryFingerprint`, `generationReplay`, `generationPromptSnapshot`, `attachments`, `personaSnapshot`, `hiddenFromUser`, `hiddenFromAI`, `hiddenFromAi`, `isConversationStart`, `generationError`, `translation`, `fanficVersion`, `fanficExtra`, `fanficPolish`).
- `sanitizeTimelineMessageRecord` strips top-level `swipes`, parses `extra` (object or JSON string), strips `generationPromptSnapshotsBySwipe`, `dialogueAttributions`, `dialogueAttribution`, `speakerAttributions`, `speakerAttribution` from `extra`.
- `sanitizeTimelineMessage` returns non-objects/arrays as-is, else delegates to `sanitizeTimelineMessageRecord`.

### 4. `lib/recent-message-content-edits.ts`

- Exports `rememberRecentMessageContentEdit(chatId, messageId, content, activeSwipeIndex?)`, `forgetRecentMessageContentEdit(chatId, messageId)`, `preserveRecentMessageContentEdit(chatId, message)`.
- In-memory TTL map (`5 * 60 * 1000` ms), pruning expired entries on read/write.
- `preserveRecentMessageContentEdit` overrides `message.content` with the remembered edit if `chatId` matches, `activeSwipeIndex` is null or equals `message.activeSwipeIndex ?? 0`, and content differs.

### 5. `chat-query-options.ts`

- Export `DEFAULT_CHAT_MESSAGE_PAGE_SIZE = 20`.
- Export `chatDetailQueryOptions(chatId)`: `queryOptions` using `chatKeys.detail(chatId)`, calls `storageApi.get<Chat>("chats", chatId, { fields: [...CHAT_SUMMARY_FIELDS] })`, throws `new ApiError("Chat not found", 404)` if falsy, `staleTime: 60_000`, `refetchOnWindowFocus: false`.
- Export `chatMessagesInfiniteQueryOptions(chatId, pageSize = DEFAULT_CHAT_MESSAGE_PAGE_SIZE)`: `infiniteQueryOptions` using `chatKeys.messages(chatId)`, throws `DOMException("The operation was aborted.", "AbortError")` if `signal?.aborted`, calls `storageApi.listChatMessages` with `timelineMessageProjection({ ...(pageSize > 0 ? { limit: pageSize } : {}), ...(pageParam ? { before: pageParam } : {}) })`, filters with `withoutPendingMessageDeletes(chatId, messages)` and maps through `preserveRecentMessageContentEdit(chatId, sanitizeTimelineMessage(m))`. `getNextPageParam` returns `undefined` if `pageSize <= 0 || lastPage.length < pageSize || !lastPage[0]`, else `${createdAt}|${id}` (or `createdAt` if no `id`). `staleTime: 60_000`, `refetchOnWindowFocus: false`.

### 6. `hooks/chat-cache.ts`

- Exports `ChatCacheRecord`, `upsertChatCacheRows`, `syncChatBranchCacheRows`, `applyChatFieldPatch`, `applyChatMetadataPatch`, `setChatCacheRecord`, `upsertChatCacheRecord`, `syncBranchedChatCacheRecord`, `cancelChatCacheQueries`.
- `upsertChatCacheRows(rows, chat)`: returns unchanged if `!Array.isArray(rows)` or empty trimmed `id`; updates in-place if found else prepends `[chat, ...rows]`.
- `syncChatBranchCacheRows(rows, sourceChatId, newChat)`: if `newChat.groupId` is a non-empty string, sets `groupId` on matching `sourceChatId` row, then upserts `newChat`.
- `setChatCacheRecord(qc, id, updater)`: updates `chatKeys.detail(id)`, all `chatKeys.list()` queries, all `[...chatKeys.all, "group"]` queries, and `useChatStore.getState().activeChat` if its `id === id`.
- `upsertChatCacheRecord(qc, chat)`: sets `detail(id)`, updates `list()` and all `summaries()` queries (truncating `recentSummaries(limit)` caches back to `limit` items), and updates `group(groupId)` if present.
- `syncBranchedChatCacheRecord(qc, sourceChatId, newChat)`: sets `detail(newChatId)`, updates `list()` + `summaries()` (respecting recent limit) via `syncChatBranchCacheRows`, and when `newChat` has a non-empty `groupId`, updates `detail(sourceChatId)`, `group(groupId)` (ensuring both `newChat` and the grouped `sourceChat` appear in the group list, inserting `sourceChat` immediately after `newChat` if it wasn't already present), and `useChatStore.getState().activeChat` if matching `sourceChatId`.
- `cancelChatCacheQueries(qc, id)`: fires non-awaited `qc.cancelQueries` on `detail(id)`, `list()`, and `[...chatKeys.all, "group"]` swallowing rejection.

### 7. `hooks/use-chat-summaries.ts`

- Exports `ChatListItem` (`Pick<Chat, Exclude<(typeof CHAT_SUMMARY_FIELDS)[number], "metadata">> & { metadata: Partial<Pick<Chat["metadata"], (typeof CHAT_SUMMARY_METADATA_FIELDS)[number]>> }`), `CHAT_SUMMARY_SESSION_STALE_TIME_MS = 5 * 60_000`, `useChatSummaries()`, `useRecentChatSummaries(limit = 3)`.
- Uses `filters: { ownerChatId: null }`, `fields: [...CHAT_SUMMARY_FIELDS]`, `fieldSelections: { metadata: [...CHAT_SUMMARY_METADATA_FIELDS] }`, session policy (`staleTime: 5 * 60_000`, `gcTime: 30 * 60_000`, `refetchOnMount: false`, `refetchOnWindowFocus: false`, `refetchOnReconnect: false`), error wakeup `refetchInterval` (`5_000` when `shouldRetryApiQuery(0, error, { maxRetries: 1 })`), `retry` (`maxRetries: 10`), `retryDelay` (`baseDelayMs: 750, maxDelayMs: 5_000`).
- `useChatSummaries` marks `markPerformanceMilestoneOnce("chat.summary-list.ready", { rowCount: rows.length })`.
- `useRecentChatSummaries` passes `orderBy: "updatedAt"`, `descending: true`, `limit`.

### 8. `hooks/use-chat-lifecycle.ts`

- Exports `DeleteChatInput`, `useCreateChat()`, `useDeleteChat()`, `useDeleteChats()`, `useDeleteChatGroup()`, `useUpdateChatMetadata()`.
- `useCreateChat`: lazy-imports `createChatSchema` from `chat.schema`, creates chat, calls `upsertChatCacheRecord(qc, chat)`, invalidates `list()`, `summaries()`, and `group(groupId)` when set.
- `useDeleteChat`: accepts `string | { id, groupId?, deleteMemories? }`; optimistically removes chat from `list()`, `summaries()`, and `group(groupId)`; on success invalidates `["character-memories"]` & `["character-memory-chat-rows"]` and warns via toast if `memoryCleanup.requested && !memoryCleanup.completed`, calls `clearChatActivity` for deleted chat IDs; on error skips rollback if `ApiError` has `details.code === "remote_runtime_timeout"`, otherwise restores snapshots; on settled invalidates `list()`, `summaries()`, and `group(groupId)`.
- `useDeleteChats`: calls `chatCommandApi.deleteMany(ids, { deleteMemories })`; optimistically removes from `list()`, `summaries()`, `[...chatKeys.all, "group"]`; handles memory cleanup + `clearChatActivity`; settles by invalidating all three (no rollback on partial batch failure).
- `useDeleteChatGroup`: calls `chatCommandApi.groupDelete(groupId, { deleteMemories })`; optimistically removes group chats from `list()` / `summaries()` and sets `group(groupId)` to `[]`; rolls back on error; handles memory cleanup + `clearChatActivity`.
- `useUpdateChatMetadata`: calls `storageApi.patchChatMetadata(id, metadata)`; optimistically patches caches via `setChatCacheRecord` + `applyChatMetadataPatch` with rollback on error; on success updates detail + caches and invalidates `lorebookKeys.active(id)` when metadata patch contains any of `activeLorebookIds`, `lorebookTokenBudget`, `lorebookKeeperTargetLorebookId`, `gameLorebookKeeperEnabled`, `gameLorebookKeeperLorebookId`.

### 9. `hooks/use-chat-folders.ts`

- Uses internal `folderKeys = { all: ["chat-folders"], list: () => ["chat-folders", "list"] }`.
- Exports `useChatFolders()` (`staleTime: 2 * 60_000`), `useCreateFolder()`, `useUpdateFolder()` (optimistic via `optimisticallyUpdateFolder` / `rollbackOptimisticFolderUpdate`, `meta: { handlesOwnErrors: true }`, error toast `"Couldn't update that folder. Your previous folder state was restored."`, invalidates on settled when `qc.isMutating({ mutationKey }) <= 1`), `useDeleteFolder()` (invalidates folders + `chatKeys.list()`), `useReorderFolders()` (`chatFolderApi.reorder`), `useMoveChat()` (`storageApi.update("chats", chatId, { folderId })`, invalidates `chatKeys.list()`).

### 10. `lib/chat-character-update.ts`

- Exports `CharacterMembershipChatUpdate`, `completeCharacterTitleUpdate(update, currentChatRecord, loadCharacterName)`.
- Only retitles when `"characterIds" in update`, `!("name" in update)`, and `update.characterIds` is present.
- Checks whether `currentChat` has an automatic title: `currentChat.name` must be a string; either trimmed name is empty, or all previous character IDs (`normalizeChatCharacterIds(currentChat.characterIds)`) resolve to non-empty names and `currentName === deriveChatTitle(mode, previousNames)`.
- If automatic and every new character ID resolves to a non-empty name, returns `{ ...update, name: deriveChatTitle(mode, names) }`; otherwise returns `update` unchanged.

### 11. `lib/chat-summary-source.ts`

- Exports `ChatSummarySourceMode`, `ChatSummarySourceSelectionInput`, `ChatSummarySourceSelection`, `selectChatSummarySourceMessages(messages, input)`.
- Sorts chronologically by `createdAt`, then `id`, then original index.
- Mode defaults to `"range"` if both `rangeStartIndex` and `rangeEndIndex` are integers, else `"last"`.
- For `"range"`: normalizes `[min, max]` (clamped low >= 1); throws `"Summary range is outside this chat's message history."` if invalid or `rangeHigh > orderedMessages.length`; throws `"Summary ranges cannot include more than 200 messages."` if span > 200.
- Slices `"all"` (all), `"range"` (`slice(rangeLow - 1, rangeHigh)`), or `"last"` (`slice(-input.limit)`), then filters out messages where `extra.hiddenFromAI === true || extra.hiddenFromAi === true` or blank `content`.

### 12. `lib/chat-transcript-export.ts`

- Exports `ChatTranscriptExportFormat` (`"jsonl" | "text"`), `BulkChatExportFormat` (`"jsonl" | "text" | "native"`), `ChatExportNames`, `chatExportFilename(chat, format)`, `formatChatText(chat, messages, names?)`, `formatChatJsonl(chat, messages, names?)`, `buildChatTranscriptZipFiles(chats, format)`.
- `chatExportFilename`: uses `metadata.branchName` -> `chat.name` -> `chat.id`, sanitizes non-`[a-zA-Z0-9._-]` to `_`, trims leading/trailing `_`, fallback `chat-${chat.id}`, appends `.txt` or `.jsonl`.
- `formatChatJsonl`: SillyTavern-compatible JSONL ending in `\n`:
  - Header row: `user_name`, `character_name`, `create_date` (`YYYY-MM-DD@HHhMMmSSs` UTC), `chat_metadata` (`note_prompt` + `note_depth` default 4 when `authorNotes` non-empty, plus `deKoi: { format: "de-koi-chat-transcript-jsonl", version: 2, mode: chat.mode }`).
  - Message rows: `name` (user persona snapshot -> `names.user` -> `"You"`; `"System"`; character name -> `"Narrator"` -> `"Assistant"`), `is_user`, `is_system` (`role === "system" || hiddenFromAI`), `send_date`, `mes`, `extra` (`reasoning` from `thinking` if non-empty, `type: "narrator" | "comment"`, `hiddenFromAI`), `role`, `characterId`, plus `swipe_id`, `swipes`, `swipe_info` when `message.swipes` array has >1 item.
- `formatChatText`: header lines (`Chat`, `Mode`, `Created`, `Updated`, optional `Group`, optional `Branch`), blank line, then `${speaker} [${createdAt}]\n${content}` joined by `\n\n`.
- `buildChatTranscriptZipFiles`: prepends `manifest.json` (`format: "marinara-chat-transcripts"`, `version: 1`, chat summaries with `messageCount`) followed by each formatted chat file.

### 13. `lib/chat-export-loader.ts`

- Exports `LoadedChatExport`, `listChatIdsForExport(storage)` (queries `chats` with `fields: ["id"]`, `filters: { ownerChatId: null }`), and `loadChatsForExport(storage, chatIds, concurrency = 4)` (dedupes trimmed IDs, throws `"Choose at least one chat to export."` if empty, loads chats/messages/character & persona names concurrently preserving input order, throws `"Chat was not found."` if missing).

### 14. `hooks/use-export-chat.ts` & `15. hooks/use-bulk-export-chats.ts`

- `useExportChat`: `meta: { handlesOwnErrors: true }`, loads single chat via `loadChatsForExport`, downloads `.txt` or `.jsonl` via `downloadTextFile`, toasts success unless `"cancelled"`, error toast via `getExportErrorMessage`.
- `useBulkExportChats`: `meta: { handlesOwnErrors: true }`, supports `scope: "selected" | "all"` and `format: "native" | "jsonl" | "text"`. For `jsonl`/`text` lazy-imports `chat-transcript-export` and `zip` and downloads `chat-transcripts-${format}-YYYY-MM-DD.zip`; for `native` downloads `marinara-chats-YYYY-MM-DD.json` (`format: "marinara-chat-bulk"`, `version: 1`, `exportedAt`, `count`, `chats`). Toasts count unless `"cancelled"`.

### 16. `hooks/use-clear-autonomous-unread.ts`

- Export `useClearAutonomousUnread()`: calls `chatCommandApi.clearAutonomousUnread<Chat>(chatId)`, updates `chatKeys.detail(chatId)` if data returned, invalidates `chatKeys.list()`.

### 17. `hooks/use-chats.ts`

- Re-exports `chatKeys`, `useCreateChat`, `useDeleteChat`, `useDeleteChatGroup`, `useUpdateChatMetadata`, `useChatSummaries`, `useRecentChatSummaries`, and type `ChatListItem`.
- Exports types `InheritedCharacterMemory`, `RepairChatMemoriesResult`, `GenerateSummaryInput`, `GenerateSummaryResult`.
- Exports hooks:
  - `useChat(id)`, `useChatMessages(chatId, pageSize?, enabled?)` (marks `chat.message-page.ready` milestone on first page), `useChatMessageCount(chatId)` (`staleTime: 30_000`, `refetchOnWindowFocus: false`).
  - Memories: `useChatMemories(chatId, enabled?)`, `useCreateChatMemory(chatId)`, `useInheritedCharacterMemories(chatId, enabled?)` (reads chat `characterIds`/`metadata`, filters via `activeCharacterIds`, loads characters with `effectiveCharacterMemoryPersistence === "character"`, queries `canonicalMemoryApi.query({ scope: { kind: "character", id }, statuses: ["active", "pinned"] })`), `useUpdateChatMemory`, `useSoftDeleteChatMemory`, `useRestoreChatMemory`, `usePinChatMemory`, `useCorrectChatMemory`, `useClearChatMemories`, `useRepairChatMemories`, `useExportChatMemories` (`memory-recall.marinara.json`), `useImportChatMemories` (validates <= 25 MB, valid JSON, `type === "marinara_memory_recall" && version === 1 && Array.isArray(data.chunks)`).
  - Notes & groups: `useChatNotes`, `useDeleteChatNote`, `useClearChatNotes`, `useChatGroup`.
  - `useUpdateChat`: snapshots pre-optimistic chat per `vars` object in a `WeakMap` so `completeCharacterTitleUpdate` sees pre-patch roster, optimistically patches via `setChatCacheRecord` + `applyChatFieldPatch` with error rollback, updates detail/group cache and invalidates `lorebookKeys.active(id)` when `characterIds`/`personaId`/`promptPresetId`/`connectionId` changed.
  - `useUpdateChatSummaries` (lazy `summariesPatchSchema`), `useBackfillConversationSummaries` (lazy `auto-summary.service`), `useGenerateSummary` (selects messages via `selectChatSummarySourceMessages`, lazy-loads `summary-connection` and `agent-prompts`, calls `llmApi.complete` with `temperature: 0.2, maxTokens: 700`, appends via `appendChatSummaryEntryToMetadata`, patches chat metadata, invalidates `detail(chatId)`).
  - `useCreateMessage`: lazy `createMessageSchema`, optimistic append + count +1, replaces optimistic ID on success (preserving recent content edit + sanitizing timeline message), invalidates `messageCount`, `list`, `lorebookKeys.active(chatId)`.
  - `useDeleteMessage` & `useDeleteMessages`: validates `chatId` and non-empty deduped IDs, verifies `deleted >= expectedCount`, coordinates with `markMessagesDeleting` / `finishMessagesDeleting` / `withoutPendingMessageDeletes` / `forgetRecentMessageContentEdit`, optimistically removes messages + decrements count, rolls back on error respecting still-pending deletes, debounces settled refresh (75ms timer skipped while other deletes are pending) invalidating `messages`, `messageCount`, and `lorebookKeys.active(chatId)`.
  - `useUpdateMessage`: non-blocking cancel, remembers recent content edit, optimistically updates content, updates cache on success, forgets edit + rolls back on error, invalidates `lorebookKeys.active(chatId)` on settled unless streaming this chat.
  - `useUpdateMessageExtra`: `meta: { handlesOwnErrors: true }`, merges `extra` optimistically, toasts error on failure + rolls back, awaits invalidating `messages` + `lorebookKeys.active(chatId)` on settled.
  - `useBulkSetMessagesHiddenFromAI`: patches `{ hiddenFromAI: hidden, hiddenFromAi: hidden }` per message belonging to `chatId` with optimistic update + rollback.
  - `useBranchChat`: `chatCommandApi.branch`, syncs via `syncBranchedChatCacheRecord`, invalidates `list`, `detail(chatId)`, and `group(newChat.groupId)`.
  - `useSetActiveSwipe`: optimistic swipe preview update replacing swipe-scoped extra keys (`displayText`, `isGenerated`, `tokenCount`, `generationInfo`, `thinking`, `spriteExpressions`, `cyoaChoices`, `contextInjections`, `chatSummaryFingerprint`, `cachedPrompt`, `generationReplay`, `generationPromptSnapshot`, `attachments`, `reasoning`, `reasoning_content`, `fanficVersion`), guards `onSuccess`/`onError` against newer swipe changes by checking `current.activeSwipeIndex !== index`.
  - `useDeleteSwipe`, `useConnectChat`, `useDisconnectChat`.

### 18. `index.ts`

Re-exports `*` from `./query-keys`, `./hooks/use-chat-folders`, `./hooks/use-chats`, `./lib/timeline-message`, `./lib/memory-capture-log`, `./hooks/use-memory-capture-log`, types `Chat`, `ChatMode`, and named exports `useExportChat`, `preserveRecentMessageContentEdit`, `withoutPendingMessageDeletes`, `confirmChatDeletion`.

---

## Group B: `agents/`, `gallery/`, `connections/`, `regex-scripts/`

### 19. `agents/hooks/use-agents.ts`

- Exports `agentKeys` (`all: ["agents"]`, `customRuns: (chatId) => ["agents", "runs", "custom", chatId]`), `AgentConfigRow` (`description: string`, `settings: string`, `phase: string`, `connectionId: string | null`, `promptTemplate: string`, `createdAt: string`, `updatedAt: string`), `AgentRunRow` (`id: string`, `agentConfigId: string`, `agentType: string`, `agentName: string`, `chatId: string`, `messageId: string`, `resultType: string`, `resultData: unknown`, `tokensUsed: number`, `durationMs: number`, `success: boolean`, `error: string | null`, `createdAt: string`), `normalizeAgentRunRow(raw, configsById?)`, `agentCreditLabel`, `agentEnabledFlag(value, fallback = true)`, `isBuiltInOrLegacyAgentType` (includes `BUILT_IN_AGENTS` IDs plus legacy `"spotify"`, `"narrative-craft"`, `"prose-guardian"`, `"director"`, `"secret-plot-driver"`), `isCustomAgentConfig`, `useAgentConfigs(enabled = true)`, `useCustomAgentRuns(chatId, enabled = true)`, `useUpdateAgent()`, `useUploadAgentImage()`, `useSetAgentEnabledByType()` (via `useEnabledToggleMutation`), `useCreateAgent()`, `useUpdateAgentRunData()`, `useDeleteAgent()`.
- `useAgentConfigs(enabled = true)`: MUST set `staleTime: 5 * 60_000` so switching presets or remounting consumers does not trigger redundant `storage.list("agents")` refetches (verified by `PresetSections.replay.spec.tsx`).
- `useCustomAgentRuns(chatId, enabled = true)`: MUST set `staleTime: 15_000`, and if `queryClient.getQueryData<AgentConfigRow[]>(agentKeys.all)` is absent, fetch `storageApi.list<AgentConfigRow>("agents")` in parallel with `agentApi.listRunsForChat`.
- `normalizeAgentRunRow` handles camelCase & snake_case DB fields, resolves `agentType` from `agentType` / `agent_type` / config / `builtin:` prefix / non-resultType `raw.type`, parses stringified `resultData`, returns `null` if missing `id`, `agentType`, or `chatId`.
- `useUpdateAgent` unwraps `{ id, data: { ... } }` when `data` is the sole key, then parses via `updateAgentConfigSchema`.
- `useUpdateAgentRunData` sends `{ resultData }` directly to `storageApi.update("agent-runs", id, { resultData })`.
- All mutation `onSuccess` callbacks (`useUpdateAgent`, `useUploadAgentImage`, `useCreateAgent`, `useUpdateAgentRunData`, `useDeleteAgent`) call `qc.invalidateQueries(...)` inside a block `{ ... }` without returning its Promise.

### 20. `agents/hooks/use-custom-tools.ts`

- Exports `CustomToolRow`, `CustomToolCapabilities`, `isCustomToolSelectable(tool, capabilities?)` (enabled flag true AND non-empty `staticResult` for `"static"` or non-empty `webhookUrl` for `"webhook"`), `useCustomTools()`, `useCustomToolCapabilities()`, `useCreateCustomTool()`, `useUpdateCustomTool()`, `useSetCustomToolEnabled()` (`useEnabledToggleMutation`), `useDeleteCustomTool()`.

### 21. `agents/lib/agent-import-export.ts`

- Exports `AGENT_FOLDER_EXPORT_KIND = "marinara.agent-folder"`, `AGENT_MANIFEST_KIND = "marinara.agent"`, `createCustomAgentType(name)` (returns `custom-${slug}-${crypto.randomUUID()}` using the FULL UUID without stripping hyphens or truncating), `agentExportFilename(agent)` (always `${nameSlug}-${typeSlug}.json`), `buildAgentExportEnvelope(agent, exportedAt?)`, `normalizeAgentImportPayloads(value, existingTypes?)`, `normalizeAgentImportPayload(value, existingTypes?)`.
- Only custom agent types matching `/^custom-[a-z0-9][a-z0-9-]*$/` can be exported/imported; `buildAgentExportEnvelope` parses `settings` defensively (falling back to `{}` on null/empty/non-object/invalid JSON), passes `credit: agent.credit ?? ""` and `phase: agent.phase` directly to `createAgentConfigSchema.parse` (so non-string credit like a number fails validation), strips `connectionId: null` and `imagePath: null`, and returns the folder envelope.
- `normalizeAgentImportPayloads` supports folder envelope (`kind: "marinara.agent-folder"`, `version: 1`, `agents: [{ path, manifest }]`) and single manifest (`kind: "marinara.agent"`, `version: 1`, `config`); normalizes phase aliases (`pre`/`before_generation` -> `pre_generation`, `during_generation` -> `parallel`, `post`/`after_generation` -> `post_processing`); rejects duplicate types against `existingTypes` (mutating `usedTypes` set as it validates).

### 22. `agents/lib/agent-lorebook-writer-settings.ts`

- Exports `LOREBOOK_WRITE_TOOL_NAME = "save_lorebook_entry"`, `AgentLorebookWriterEditorState`, `AgentLorebookWriterSaveState`, `normalizeAgentLorebookWriterEditorState(settings, fallbackEnabledTools)` (strips `save_lorebook_entry` from `enabledTools`, parses booleanish `lorebookWriteEnabled` accepting booleans and `"true"`/`"1"`/`"yes"`/`"on"`/`"false"`/`"0"`/`"no"`/`"off"`, reads target ID from `writableLorebookId` / `targetLorebookId` / `writableLorebookIds[0]`), and `buildAgentLorebookWriterSaveState(args)` (only adds `save_lorebook_entry` when `isEditingCustomAgent && lorebookWriteEnabled`, and sets `writerSettings` to `{ lorebookWriteEnabled: true, writableLorebookId, writableLorebookIds: [writableLorebookId] }` ONLY when `writableLorebookId` is non-empty, else `{}`).

### 23. `agents/components/AgentDebugPanel.tsx`

- Export `AgentDebugPanel()`: returns `null` when `!debugMode || (debugLog.length === 0 && lastResults.size === 0)`.
- Collapsible (default collapsed) floating panel (`fixed bottom-96 right-4 z-50 w-80 max-w-[calc(100vw-2rem)]`) grouping `debugLog` into setup, results, tool calls/results (showing denied/failed state), detail events, and fallback `lastResults` when log has none. Includes collapse toggle and clear (`clearDebugLog`) button.

### 24. `agents/components/AgentsPanel.tsx`

- Export `AgentsPanel()`:
  - Search bar (`"Search agents and tools..."`), import JSON button (`title="Import custom agent"`), `"New"` button (`openAgentDetail("__new__")`).
  - Multi-file JSON import using `normalizeAgentImportPayloads` + duplicate staged type check + `commitAgentImportBatch`, displaying inline dismissible failure panel and accurate error/warning/success toasts (invalidating `agentKeys.all` when rollback leaves kept agents).
  - Agent avatar image upload button per agent card (`resolveEntityImageUrl`, validates `file.type.startsWith("image/")`, `FileReader.readAsDataURL` -> `useUploadAgentImage`).
  - Collapsible sections: `"Writer Agents"`, `"Tracker Agents"`, `"Misc Agents"` (from `BUILT_IN_AGENTS`), `"Custom Agents"` (sorted by name), and `"Custom Tools"` (with `+` create button, edit, and confirmed delete via `showConfirmDialog`).
  - Per-agent enable/disable toggle using `useSetAgentEnabledByType` (`pendingEnabledById` for optimistic busy state).

### 25. `agents/components/ContinuityIssueChecklist.tsx`

- Export `ContinuityIssueChecklist({ content, compact = false })`: splits lines, resets all selected on `content` change, returns `null` if empty, lets user toggle each line (`aria-pressed`), displays `"{selectedCount} of {issues.length} selected"`, `"Hide unselected"` (enabled when `0 < selectedCount < issues.length && !selectedOnly`), and `"Review all"` when filtered.

### 26. `agents/components/AgentThoughtBubbles.tsx`

- Export `AgentThoughtBubbles({ enabledAgentTypes?: Set<string> })`: filters store `thoughtBubbles` by `enabledAgentTypes`, renders collapsible floating panel (`fixed bottom-20 right-4 z-50 w-72 max-w-[calc(100vw-2rem)]`) with `usePresence` exit animations, renders `ContinuityIssueChecklist` when `bubble.agentId === "continuity"` else paragraph text, dismisses individual or visible bubbles.

### 27–28. `agents/index.ts` & `agents/shell.ts`

- `index.ts`: `export *` from `./hooks/use-agents` and `./hooks/use-custom-tools`.
- `shell.ts`: `export *` from `./components/AgentDebugPanel`, `./components/agent-editor`, `./components/AgentsPanel`, `./components/tool-editor`.

### 29–32. `gallery/` (`query-keys.ts`, `use-global-gallery.ts`, `use-gallery.ts`, `index.ts`)

- `query-keys.ts`: `galleryKeys` (`all: ["gallery"]`, `images: (chatId) => ["gallery", "images", chatId]`) and `globalGalleryKeys` (`all: ["global-gallery"]`, `images: ["global-gallery", "images"]`, `folders: ["gallery-folders"]`).
- `use-global-gallery.ts`: exports `GlobalGalleryImage`, `GalleryFolder`, `GLOBAL_GALLERY_PAGE_SIZE = 48`, `fetchGlobalGalleryPage(before?)` (cursor `${last.createdAt}|${last.id}` when full page returned), `useGlobalGalleryImages()` (`useInfiniteQuery` flattening pages via `select`, `staleTime: 5 * 60_000`), `useUploadGlobalGalleryImages()` (`runGalleryUploadBatch`, invalidates on settled), `useDeleteGlobalGalleryImage()`, `useMoveGlobalGalleryImage()`, `useTagGlobalGalleryImage()`, `useGalleryFolders()` (sorts ascending by `createdAt`), `useCreateGalleryFolder()`, `useRenameGalleryFolder()`, `useDeleteGalleryFolder()` (invalidates both folders and images).
- `use-gallery.ts`: exports `useGalleryImages(chat)` (resolves `resolveGalleryFileUrl`, sorts descending by `createdAt`, `retry: false`), `useUploadGalleryImage(chatId)`, `useRegenerateGalleryImage(chat)` (validates chat, prompt, connection ID from `imageGenConnectionId || illustrationImageConnectionId`, generates via `imageGenerationApi.generate`, normalizes via `normalizeGeneratedImageResult`, saves to `gallery` collection), `useDeleteGalleryImage(chatId)`.
- `index.ts`: re-exports `./query-keys`, `./cache`, `./hooks/use-gallery`, `./hooks/use-global-gallery`.

### 33–37. `connections/` (`query-keys.ts`, `types.ts`, `use-connections.ts`, `use-connection-folders.ts`, `index.ts`)

- `query-keys.ts`: `connectionKeys` (`all: ["connections"]`, `list: () => ["connections", "list"]`, `detail: (id) => ["connections", "detail", id]`).
- `types.ts`: exports `ConnectionRow` and `ConnectionTestResult`.
- `use-connections.ts`: re-exports `connectionKeys`; exports `ClaudeSubscriptionDiagnosis`, `ConnectionSummary`, `isSyntheticConnection(conn)`, `assertStoredConnectionId(id)` (rejects `LOCAL_SIDECAR_CONNECTION_ID` with `"Local Model is a runtime-only connection option and cannot be modified as a stored connection."`), `useConnections(enabled = true)` (`connectionCatalogApi.listAvailable`, `staleTime: 60_000`, `refetchInterval: 60_000`, `refetchIntervalInBackground: false`, `refetchOnWindowFocus: true`), `useConnection(id)` (disabled for synthetic ID), `useCreateConnection()` (lazy `createConnectionSchema`), `useUpdateConnection()` (lazy `updateConnectionSchema`), `useRefreshConnection()`, `useDuplicateConnection()`, `useDeleteConnection()` (accepts `string | { id, force? }`; invalidates `chatKeys.all` and `["agents"]` on cleared/object variables and on settled when `force` is true), `useTestConnection()`, `useTestMessage()`, `useTestImageGeneration()`, `useDiagnoseClaudeSubscription()`, `useFetchModels()`, `useSaveConnectionDefaults()`, `useUploadConnectionImage()`.
- `use-connection-folders.ts`: internal `connectionFolderKeys = ["connection-folders", "list"]`; exports `useConnectionFolders()`, `useCreateConnectionFolder()`, `useUpdateConnectionFolder()` (optimistic folder update/rollback with error toast), `useDeleteConnectionFolder()` (invalidates folders + `connectionKeys.list()`), `useReorderConnectionFolders()`, `useMoveConnection()` (lazy `updateConnectionSchema`, guards `assertStoredConnectionId`).
- `index.ts`: re-exports `./query-keys`, `./types`, `./hooks/use-connection-folders`, `./hooks/use-connections`, `./hooks/use-helper-runs`, `./components/HelperRunNote`.

### 38–42. `regex-scripts/` (`use-regex-scripts.ts`, `regex-application.ts`, `regex-script-import.ts`, `RegexScriptsSection.tsx`, `index.ts`)

- `use-regex-scripts.ts`: exports `RegexScriptRow` (`placement: string[]`, `targetCharacterIds?: string[]`, `enabled: boolean | string`, `promptOnly: boolean | string`, `applyMode?: string`, `createdAt: string`, `updatedAt: string`), `useRegexScripts(characterIds?)` (queryKey `characterIds ? [...regexKeys.all, ...characterIds] : regexKeys.all`, filters via `filterRegexScriptsByCharacterIds` inside `queryFn`, `staleTime: 30 * 60_000`, `gcTime: 60 * 60_000`, `refetchOnWindowFocus: false`), `useCreateRegexScript()`, `useUpdateRegexScript()`, `useSetRegexScriptEnabled()` (`useEnabledToggleMutation`), `useReorderRegexScripts()` (`reorderRegexScriptsSchema` + `regexScriptApi.reorder`, updates cache + invalidates), `useDeleteRegexScript()`. CRITICAL: `onSuccess` callbacks in `useCreateRegexScript`, `useUpdateRegexScript`, `useReorderRegexScripts`, `useDeleteRegexScript` MUST fire `qc.invalidateQueries(...)` WITHOUT returning its Promise so mutations resolve immediately instead of awaiting the background refetch.
- `regex-application.ts`: exports `ScopedRegexMode = "disabled" | "exclusive" | "chat"`, `readScopedRegexMode(value)`, and `useApplyRegex(characterIds?)` returning `{ applyToAIOutput, applyToUserDisplay, applyToUserInput, applyPromptOnly }`. Uses `regexScriptSurfaces`, `applyRegexScriptReplacement`, `regexScriptTargetCharacterIds`; skips `userDisplay` when `surfaces.savedMessage` is true; respects `minDepth`/`maxDepth`, macro resolution, invalid regex catch, and scoped mode filtering (`disabled`: global only; `exclusive`: matching `characterId` only; `chat`: all loaded).
- `regex-script-import.ts`: exports `RegexScriptImportWriteResult`, `parseRegexScriptImportPayloads(parsed)` (accepts single object or array, throws `"No regex scripts found in file"` on empty array, supports ST `scriptName`, `/pattern/flags` delimited regexes, numeric placements `1 -> user_input`, `2 -> ai_output`, `disabled` fallback, `markdownOnly`/`promptOnly`/`applyMode`), `formatRegexScriptImportResult`, `reconcileRegexScriptImportPendingSignatures`, `writeRegexScriptImportPayloads` (deduplicates via normalized signature against existing + pending scripts, throws error summarizing created/skipped/failed/unattempted counts on write failure).
- `RegexScriptsSection.tsx`: export `RegexScriptsSection({ title?, description?, defaultOpen?, className? })`. Collapsible uppercase section header with create (`openRegexDetail("__new__")`) and JSON import input; drag-handle reordering via `useReorderRegexScripts`; displays placement badges (`"AI"` / `"User"`), target scope (`"Global"`, `"1 char"`, `"N chars"`), `/findRegex/flags`, enable toggle, edit, and confirmed delete.
- `index.ts`: re-exports `./hooks/use-regex-scripts`, `./lib/regex-script-filter`, `./regex-application`.
