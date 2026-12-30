# Runner & Deki Engine Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, security, protocol, and type contracts for the 9 production files in Tier B batch `TB-3b`: 2 files under `src/engine/deki/` and 7 files under `src/runner/`.

## Scope (9 files)

### Group A — Deki Engine & Runner Security/Networking Core (5 files)

1. `src/engine/deki/deki-entry.ts`
2. `src/engine/deki/deki-history.ts`
3. `src/runner/web-push.ts`
4. `src/runner/caller-context.ts`
5. `src/runner/access.ts`

### Group B — Runner Server, Push Store, Node Globals & Autonomous Scheduler (4 files)

6. `src/runner/push-store.ts`
7. `src/runner/node-globals.ts`
8. `src/runner/autonomous.ts`
9. `src/runner/server.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the exact symbols documented below.
- Security-critical invariants in `web-push.ts` (SSRF IP/DNS blocking + pinned HTTPS socket + redirect denial), `caller-context.ts` (`x-de-koi-runner-caller-admin: 0` + stripping `x-admin-secret` for non-admins + scrubbing `adminSecret` on deferred callbacks), `access.ts` (fail-closed `503` on non-OK/network/malformed verdict, exact 9 forwarded access headers), and `server.ts` (CSRF header enforcement, local sidecar admin gate) MUST be preserved verbatim in behavior.
- Must pass all existing specs under `src/runner/` and `src/engine/deki/` plus `src/runner/provenance-tb3b.golden.spec.ts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`, `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.

---

## Detailed File Specifications

### 1. `src/engine/deki/deki-entry.ts`

- Exported types: `DekiWorkspaceToolName`, `DekiChatAccessMode`, `DekiChatAccessScope`, `DekiChatAccessWindow`, `DekiChatAccessGrant`, `DekiWorkspaceTraceItem`, `DekiWorkspaceRowChange`, `DekiWorkspacePendingApproval`, `DekiWorkspaceHistoryEntry`, `DekiWorkspaceHistoryItem`, `DekiWorkspaceStatus`, `DekiWorkspacePromptEvent`, `DekiWorkspaceAbortResult`, `DekiWorkspaceApprovalDecisionResult`, `DekiMessage`, `DekiAttachment`, `DekiPersonaContext`, `DekiWebResearchGrant`, `DekiEntryRequest`, `DekiActionEntity`, `DekiEntryAction`, `DekiActionApplication`, `DekiEntryResponse`, `DekiGatewayResponse`, `DekiGateway`, `DekiEntryRunOptions`.
- Export `DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT = 200`.
- Export `runDekiEntry(input, gateway, options = {})`:
  - Clones/normalizes request (`userMessage.trim()`, `messages.slice()`, nullable fields defaulted to `null`/`[]`).
  - Calls `gateway.promptEvents(request, onEvent)` when both `options.onEvent` and `gateway.promptEvents` exist, else `gateway.prompt(request)`.
  - Throws `"Deki-senpai returned an empty response. Try again or select a different connection."` when trimmed `content` is empty.
  - Returns `{ ...response, content, action: normalizeDekiEntryAction(response.action), usage: response.usage ?? null, pendingApprovals: Array.isArray(response.pendingApprovals) ? response.pendingApprovals : [] }`.
- Export `dekiApprovalHistoryEntry(approval)`: maps `DekiWorkspacePendingApproval` -> `DekiWorkspaceHistoryEntry` with `status: "dry-run"`, `journalPath: null`, `createdAt: approval.requestedAt`.
- Export `validateDekiRecordActionPayload(entity, payload, { requireCompleteCard })`:
  - For `personas`: allowed keys `{ name, comment, description, personality, scenario, backstory, appearance, tags }`; when `requireCompleteCard`, requires non-empty strings for `name, description, personality, scenario, backstory, appearance`. Error strings: `"persona card contains unsupported field(s): ..."`, `"persona card requires ..."`.
  - For `characters`: if `!requireCompleteCard && !("data" in payload)` and payload has any allowed character data key, wraps as `{ data: payload }`. Outer allowed `{ data }`; `data` allowed `{ name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt, post_history_instructions, tags, creator, character_version, alternate_greetings, extensions, character_book }`; extensions allowed `{ talkativeness, fav, world, depth_prompt, publicProfile, backstory, appearance, marinara }`. When `requireCompleteCard`: requires `data`, non-empty `name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt`, array `tags`, and `extensions` object with non-empty `backstory` & `appearance`. When `!requireCompleteCard`: if `tags` present must be array; if `extensions` present must be object with known keys.
  - Other `DekiActionEntity` values return `null`.
- Export `normalizeDekiEntryAction(value)`:
  - Handles `"none"` (`capability` in `read_only | workspace_agent`, fallback reason `"Deki-senpai returned a plain response with no pending UI approval action."`), `"apply_lorebook_redraft"` (requires object `lorebook` and >= 1 object entry), `"create_record"` (valid `DekiActionEntity`, complete card validation passes), `"start_campaign"` (`ask` trimmed max 2000 chars, `heat` default `"fade"`, `length` default `"medium"`, `blind === true`, `limits` max 8, `characters`/`lorebooks` max 6, optional `focus`), `"request_web_research"` (`scope.type === "query"`, non-empty `query`, optional `allowedDomains` max 10, non-empty `reason`, optional `sources` max 6), `"edit_record"` (normalizes flat character patch into `{ data: patch }`, validates with `requireCompleteCard: false`), `"request_chat_access"` (valid scope `specific_chats | character | latest_character | mode`, window defaults to `{ messageCount: 50 }`, explicit `null` -> `200`, finite number clamped `[1, 200]`).
  - Falls back to `{ type: "none", capability: "read_only", reason: "Deki-senpai returned a plain response with no pending UI approval action." }`.

### 2. `src/engine/deki/deki-history.ts`

- Export `DEKI_CHAT_ID = "deki"`, `EMPTY_DEKI_COMPACTION = { compactedSummary: null, compactedAt: null, compactedThroughMessageId: null }`.
- Exported types: `DekiCompactionState`, `DekiCompactionConnection`, `DekiSession`, `DekiSessionsState`.
- Export `dekiSessionMessageCount(session)`: if `session.messages.length > 0 || session.messageCount === undefined` returns `session.messages.length`, else `session.messageCount`.
- Export `isDekiResetCommand(value)`: `value.trim().toLowerCase() === "/reset"`.
- Export `createDekiSession({ id, title?, messages = [], compaction = EMPTY_DEKI_COMPACTION, now = new Date().toISOString() })`: title defaults `"New Deki Chat"`, `updatedAt: messages.at(-1)?.createdAt ?? now`.
- Export `getActiveDekiSession(state)`: finds `state.activeSessionId` or falls back to `state.sessions[0]!`.
- Export `dekiContextMessages(messages, compaction)`: slices after `compactedThroughMessageId` if found, else returns `messages`.
- Export `compactDekiHistory({ messages, compaction, connection, llm })`:
  - Token estimate: `ceil(trimmed.length / 4)` per text (`0` if empty), `+ 8` per message, `+ 512` overhead; default `maxContext = 128_000`.
  - Triggers when `estimate >= floor(maxContext * 0.8)` AND `messages.length - compactedThroughIndex > 18` (`COMPACTION_TAIL_MIN_MESSAGES (16) + 2`).
  - Preserves recent tail of at least 16 messages and up to 48 messages / `max(1024, floor(maxContext * 0.25))` tokens.
  - Formats older uncompacted messages (`"Deki-senpai: ..."` / `"User: ..."`), caps at `clamp(floor(maxContext * 2.4), 12_000, 96_000)` chars (keeping 35% head + `"\n\n[Transcript middle omitted during compaction input trimming.]\n\n"` + 60% tail).
  - Calls `llm.complete` (`temperature: 0.2, maxTokens: 2048`), strips leading thinking blocks (`extractLeadingThinkingBlocks`) and outer markdown fence; if empty returns `{ compacted: false, compaction }`, else `{ compacted: true, compaction: { compactedSummary, compactedAt, compactedThroughMessageId } }`.

### 3. `src/runner/web-push.ts`

- Exported types: `PushSubscription`, `VapidKeys`, `PushDnsLookup`, `PushResult` (`"sent" | "gone" | "failed"`).
- Export `isAllowedPushEndpointUrl(endpoint)`: requires valid `https:` URL, no username/password, non-empty host, rejects `localhost`, `*.localhost`, `*.local`, `*.internal`, and any private/reserved IPv4 (`0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, >=224`) or IPv6 (`::`, `::1`, IPv4-mapped `::ffff:w.x.y.z`, IPv4-translated `::ffff:0:w.x.y.z`, NAT64 `64:ff9b::/96` & `64:ff9b:1::/48`, 6to4 `2002::/16`, Teredo `2001:0::/32`, discard `100::/64`, site-local `fec0::/10`, ULA `fc00::/7`, link-local `fe80::/10`, multicast `ff00::/8`, doc `2001:db8::/32`, and any `::...` all-zero-high-6-hextets).
- Export `b64url(bytes)`, `fromB64url(value)` (strips whitespace), `generateVapidKeys(subject)` (`prime256v1`).
- Export `encryptPushPayload(payload, subscription, testValues?)`: RFC 8291 `aes128gcm` single record (`RECORD_SIZE = 4096`), validates `uaPublic.length === 65` & `authSecret.length === 16`, throws `"Invalid push subscription keys"` or `"Push payload too large"` (`payload.length + 1 + 16 > 4096`), derives `prkKey = HMAC(authSecret, ecdhSecret)`, `ikm = HMAC(prkKey, "WebPush: info\0" || uaPublic || asPublic || 0x01)`, `prk = HMAC(salt, ikm)`, `cek = HMAC(prk, "Content-Encoding: aes128gcm\0\x01")[0..16]`, `nonce = HMAC(prk, "Content-Encoding: nonce\0\x01")[0..12]`, encrypts `payload || 0x02` with `aes-128-gcm`, prefixes `salt(16) || rs(u32be 4096) || idlen(u8 65) || asPublic(65)`.
- Export `vapidAuthorization(endpoint, keys, now = Date.now())`: ES256 JWT (`typ: "JWT", alg: "ES256"`, `aud: origin, exp: floor(now/1000) + 43200, sub: keys.subject`) signed with `ieee-p1363`, returns `vapid t=<jwt>, k=<publicKey>`.
- Export `sendPush(subscription, payload, keys, fetchImpl = fetch, lookupImpl = ...)`:
  - Validates public HTTPS endpoint + resolves DNS via `lookupImpl` (rejecting empty results or any private/reserved address).
  - When `fetchImpl === fetch` and pinned IP exists, uses `node:https` `request` with pinned `lookup` callback, SNI `servername`, `10_000`ms timeout, and rejects 3xx redirects (`"Push subscription endpoint redirects are not allowed"`).
  - Otherwise calls `fetchImpl` with `method: "POST"`, `redirect: "error"`, `AbortSignal.timeout(10_000)`, headers `Authorization`, `Content-Encoding: aes128gcm`, `Content-Type: application/octet-stream`, `TTL: "86400"`, `Urgency: "high"`.
  - Returns `{ result: status === 404 || status === 410 ? "gone" : ok ? "sent" : "failed", status }`.

### 4. `src/runner/caller-context.ts`

- Export `RUNNER_CALLER_ADMIN_HEADER = "x-de-koi-runner-caller-admin"`.
- Export interface `RunnerCallerContext { runtimeOrigin: string; callerIsAdmin: boolean; adminSecret: string | null }`.
- Uses `AsyncLocalStorage<RunnerCallerContext>` and wraps `globalThis.fetch` idempotently (keyed by `Symbol.for("de-koi.runner.callerContextFetch")`).
- For requests whose URL origin equals `context.runtimeOrigin`:
  - If `!context.callerIsAdmin`: sets `x-de-koi-runner-caller-admin: 0` and deletes `x-admin-secret`.
  - Else if `context.adminSecret` and header not already set: sets `x-admin-secret: context.adminSecret`.
- Export `runWithRunnerCallerContext<T>(context, fn)` and `bindDeferredRunnerCallerContext(callback)` (captures `runtimeOrigin` and `callerIsAdmin` with `adminSecret: null`).

### 5. `src/runner/access.ts`

- Export `RUNNER_AUTHORIZE_PATH = "/internal/runner/authorize"`.
- Export types: `RunnerAccessRequest`, `RunnerAccessVerdict`, `RunnerAccessCheck`.
- Export `runnerAccessRequest(req)`: extracts `peer = req.socket.remoteAddress ?? ""`, `method = req.method ?? "GET"`, and `[lowercaseName, value]` pairs from `req.rawHeaders` filtered to the exact 9 headers: `authorization`, `x-forwarded-for`, `forwarded`, `x-real-ip`, `origin`, `referer`, `sec-fetch-site`, `x-marinara-csrf`, `x-admin-secret`.
- Export `checkRunnerAccess(runtimeUrl, runtimeAuth, access, fetchImpl = fetch)`: POSTs JSON `access` to `RUNNER_AUTHORIZE_PATH` on `runtimeUrl` (stripping URL credentials, sending `authorization` header if `runtimeAuth` provided, 5s timeout). Fails closed (`{ allowed: false, status: 503, message }`) on non-OK HTTP, network/JSON error, or malformed verdict; returns `{ allowed: true, ...(typeof isAdmin === "boolean" ? { isAdmin } : {}) }` or `{ allowed: false, status, message }`.

### 6. `src/runner/push-store.ts`

- Export interface `StoredSubscription extends PushSubscription { label: string; createdAt: string }`.
- Export `class PushStore`:
  - `static forEnv(env)`: uses `DE_KOI_RUNNER_DATA_DIR` or `<DE_KOI_DATA_DIR || cwd/runner-data>/runner/push.json`.
  - Loads JSON v1 file or initializes fresh VAPID keys (`"mailto:notifications@de-koi.invalid"`) and writes atomically (`<file>.<pid>.tmp`, mode `0o600`, `renameSync`).
  - Getters `publicKey`, `count`.
  - `subscribe(subscription, label)`: validates via `isAllowedPushEndpointUrl` + string `p256dh`/`auth` (throws `"Invalid push subscription"`), deduplicates by endpoint, caps label at 80 chars, keeps last `20` subscriptions, persists.
  - `unsubscribe(endpoint)`: removes by endpoint, persists only if removed, returns boolean.
  - `notifyAll(payload, fetchImpl = fetch)` and `notifyOne(endpoint, payload, fetchImpl = fetch)`: delivers via `sendPush`, forgets `"gone"` subscriptions, returns `{ sent, gone, failed }` / `PushResult | "missing"`.

### 7. `src/runner/node-globals.ts`

- Side-effect bootstrap module:
  - Installs in-memory `localStorage` and `sessionStorage` on `globalThis` if absent (standard `Storage` methods: `length`, `clear`, `getItem`, `key`, `removeItem`, `setItem`).
  - Calls `registerHostRegexRunner` using `vm.runInNewContext("new RegExp(source, flags).test(text)", { source, flags, text }, { timeout: timeoutMs })`.
  - Calls `registerDeferredWorkerContextWrapper(bindDeferredRunnerCallerContext)`.

### 8. `src/runner/autonomous.ts`

- Export types: `PresenceStatus = "active" | "idle" | "dnd"`, `AutonomousSchedulerDeps`.
- Export `startAutonomousScheduler(deps): () => void`:
  - First poll after `20_000`ms, subsequent polls every `30_000`ms.
  - Skips poll when `deps.presence() === "dnd"`.
  - Lists conversation chats (`storageApi.list("chats", { filters: { mode: "conversation" } })`) with `metadata.autonomousMessages === true`.
  - Per-chat exponential failure backoff (`min(30m, 30s * 2^failures)`, `failures <= 10`), reset early if chat `lastActivityAt ?? updatedAt` changed or on successful save.
  - Calls `checkConversationAutonomous(storageApi, { chatId, userStatus })` and `getConversationBusyDelay`, locks chat via `markGenerationInProgress` + `pending` set, waits `max(0, delay.delayMs)`, starts job (`{ chatId, connectionId: null, forCharacterId: characterId, textsFirst: true, streaming: true }`), awaits `deps.waitForJob(job)`.
  - On saved reply: clears backoff, calls `recordAssistantActivity(chatId, characterId)`, `chatCommandApi.markAutonomousUnread(chatId, { characterId })`, and `deps.onTexted(chat, { id: characterId, name }, { media: sentMediaFromEvents(job.events) })`.
  - In `finally`: if attempted and not saved calls `recordAssistantActivity(chatId)` (without characterId), calls `clearGenerationInProgress(chatId, lockedAt)`, deletes from `pending`.

### 9. `src/runner/server.ts`

- Export `createRunnerServer(config, registry = new JobRegistry(), features = { push: null, textingFirst: false }, checkAccess = ...): http.Server` and `startRunner(env = process.env): http.Server`.
- Calls `configureRuntime(config.runtimeUrl)` and prunes finished jobs every `60_000`ms (`server.on("close", registry.pruneEvery(60_000))`).
- Routes:
  - `GET /runner/health` (unauthenticated): `200 { ok: true, version: 1, running, push, textingFirst }`.
  - All other routes call `authorize(req)` via `checkAccess(runnerAccessRequest(req))`: enforces `x-marinara-csrf: 1` on `POST` (`403 "Missing CSRF header"`), builds `RunnerCallerContext` with `callerIsAdmin = verdict.isAdmin === true` and `adminSecret` only when admin.
  - `POST /runner/presence`: updates `status` (`active | dnd | idle`) and `visibleAt` when `body.visible === true`.
  - `GET /runner/push/public-key`, `POST /runner/push/subscribe`, `POST /runner/push/unsubscribe`, `POST /runner/push/test` (`503` when `features.push === null`; `400` on invalid subscribe).
  - `POST /runner/generate`: requires object `body.input` (`400`) and non-empty `input.chatId` (`400`); rejects `LOCAL_SIDECAR_CONNECTION_ID` in `connectionId` or `agentConnectionOverrides` for non-admin callers (`403`); returns `409` with `{ error, jobId }` if chat already running; starts job inside `runWithRunnerCallerContext(callerContext, ...)`, streams events into registry, chains fanfic next job (`nextRunnerJobInput`) and unwatched server-side fanfic steps (`FanficStepQueue` + `FANFIC_STEPS_ON_SERVER_EVENT`), pushes error events with extracted `code`, sends push notifications when unwatched & no screen watching within `90_000`ms; returns `202 { jobId }`.
  - `GET /runner/jobs`: optional `?chatId=...`, returns `200 { jobs: registry.list(chatId).map(jobSummary) }` exposing only the 10 listed scalar input keys (`fanficKind`, `continueMessageId`, `regenerateMessageId`, `replacesVersion`, `parentChapter`, `fanficBatch`, `fanficPlanAfterPolish`, `notes`, `forCharacterId`, `impersonate`).
  - `POST /runner/jobs/:id/cancel`: aborts job controller (`404` if missing), returns `200 { status }`.
  - `POST /runner/jobs/:id/stream`: SSE (`text/event-stream`, 15s `: keep-alive`, replays from `body.from`, emits `runner_end` when finished unless client closed).
  - Request body limit `8 * 1024 * 1024` bytes (`413`), invalid JSON (`400`), unknown route (`404`).
- `startRunner(env)`: reads `DE_KOI_RUNTIME_URL` (default `http://de-koi-server:8787`), `DE_KOI_RUNNER_ADDR` (default `0.0.0.0:8790`), `BASIC_AUTH_USER`/`BASIC_AUTH_PASS`, `DE_KOI_RUNNER_TEXTING_FIRST !== "0"`, initializes `PushStore.forEnv(env)` (catching errors and disabling push), and listens on `host:port`.
