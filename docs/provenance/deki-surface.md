# Deki Surface: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Deki-senpai assistant chat surface (`DekiSurface`) previously implemented in `src/features/shell/deki/components/DekiSurface.tsx`. It is the only input the builder uses. It describes behavior, session/history/preferences lifecycle, concurrent-session execution, detached run polling, action cards (record create/edit/lorebook redraft with diff preview, campaign, web research approval, scoped chat access approval), workspace live activity & data approvals, pond hero scene, composer & context menus, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/shell/deki/components/DekiSurface.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/shell/deki/components/deki-surface/` (for example: `index.ts`, `DekiSurface.tsx`, `deki-surface-helpers.ts`, `DekiActionCard.tsx`, `DekiChatAccessCard.tsx`, `DekiWebResearchCard.tsx`, `DekiCampaignCard.tsx`, `DekiPondScene.tsx`, `DekiContextMenu.tsx`).

Only export `DekiSurface` from `src/features/shell/deki/components/deki-surface/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/shell/deki/shell.ts` to export `DekiSurface` from `./components/deki-surface`
- `src/features/shell/deki/components/DekiSurface.spec.tsx` to import `DekiSurface` from `./deki-surface`
- `src/features/shell/deki/components/DekiSurface.workspace.spec.tsx` to import `DekiSurface` from `./deki-surface`

Verify `node scripts/code-provenance.mjs --fast src/features/shell/deki/components/deki-surface` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `55f019a9a3` (`--fast`):

| File                                                 | Not owned | Of lines |
| ---------------------------------------------------- | --------: | -------: |
| `src/features/shell/deki/components/DekiSurface.tsx` |       579 |    1,994 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Stylesheet:
  - `src/styles/globals/08-deki-pond.css` (side-effect import)
- Sibling Deki components & helpers:
  - `../lib/deki-send` (`dekiRuntimeSessionId`, `runDetachedDekiSend`, type `DetachedDekiSendInput`, type `DetachedDekiSendResult`)
  - `../lib/deki-workspace-activity` (`EMPTY_DEKI_LIVE_ACTIVITY`, `reduceDekiLiveActivity`, type `DekiLiveActivity`)
  - `../lib/deki-scene` (`DEKI_HAPPY_HOP_MS`, `getDekiSceneMood`, type `DekiSceneMood`)
  - `../lib/deki-action-diff` (`createDekiActionDiffRows`, type `DekiActionDiffRow`)
  - `../lib/deki-diff-presentation` (`orderDekiDiffRowsForReading`)
  - `../DekiDiffRows` (`DekiActionDiffRowView`)
  - `../DekiDataApprovalCard` (`DekiDataApprovalCard`, type `DekiApprovalAvailability`)
  - `../DekiWorkspaceActivity` (`DekiLiveActivityPanel`, `DekiTraceDisclosure`)
- Engine & contracts:
  - `src/engine/deki/deki-entry` (`DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT`, `dekiApprovalHistoryEntry`, types `DekiActionEntity`, `DekiAttachment`, `DekiChatAccessGrant`, `DekiChatAccessMode`, `DekiChatAccessScope`, `DekiChatAccessWindow`, `DekiEntryAction`, `DekiMessage`, `DekiWebResearchGrant`, `DekiWorkspaceHistoryEntry`, `DekiWorkspacePendingApproval`)
  - `src/engine/deki/deki-history` (`EMPTY_DEKI_COMPACTION`, `DEKI_CHAT_ID`, `isDekiResetCommand`, type `DekiCompactionState`)
  - `src/engine/contracts/types/chat` (type `Message`)
- Catalog, modes, shared APIs & stores:
  - `src/shared/api/llm-api` (`llmApi`)
  - `src/shared/api/deki-api` (`dekiApi`, `dekiRuntimeErrorCode`, type `DekiPreferences`)
  - `src/shared/api/connection-catalog-api` (`connectionCatalogApi`)
  - `src/features/catalog/connections/index` (`useConnections`)
  - `src/features/catalog/personas/index` (`PersonaAvatarImage`, `usePersonaSummaries`)
  - `src/features/modes/conversation/message-shell` (`ConversationMessage`)
  - `src/features/modes/shared/chat-ui/types` (types `CharacterMap`, `PersonaInfo`)
  - `src/features/modes/shared/chat-ui/index` (`CampaignBuildButton`)
  - `src/shared/lib/connection-filters` (`filterLanguageGenerationConnections`)
  - `src/shared/lib/send-shortcuts` (`isSendShortcut`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/utils` (`cn`, `normalizeAvatarCropValue`)
  - `src/shared/stores/ui.store` (`useUIStore`)
- External packages: `react`, `@tanstack/react-query` (`useQueryClient`, type `QueryClient`), `lucide-react` icons.

## Public Contract

Export `DekiSurface` from `src/features/shell/deki/components/deki-surface/index.ts`.

Props:

- `sessionId: string | null`
- `onCreateSession?: () => void | Promise<void>`
- `onSessionsChanged?: () => void | Promise<void>`
- `onAssistantMessagePersisted?: (assistant: DekiMessage) => void`

## Constants & Copy

- Avatar URLs by theme: light `"/deki-avatar.svg"`, dark `"/deki-avatar-dark.svg"`.
- Character ID: `"__deki_shell__"`, character name: `"Deki-senpai"`, status: `"online"`.
- Welcome message (`id: "deki-welcome"`, shown when `historyLoaded && messages.length === 0`):
  - `"Howdy, welcome to De-Koi!\n\nThe pond is calm, and I'm Deki-senpai. Feeling a little lost? It's not a skill issue yet! Ask me anything about how the app works, or have me edit it to fit what you need. Am I not the best? 😎"`
- No connections setup prompt copy:
  - `"Oh, whoops! Looks like you're trying to talk to Deki-senpai without having a model connection set up yet. I'm afraid I need the sweet GPU juice to run. Let me take you to the Connections tab first…"` with button `"Take me there!"` (calls `openRightPanel("connections")`).
- No connection selected error:
  - `'No connection set for Deki-senpai! Click the "chains" icon in the input box to select one.'`
- Input placeholder: `"Message Deki-senpai"`.
- Loading state copy: `"Restoring Deki-senpai..."`.
- Client attachment limits:
  - Text files: slice first 64 KiB (`64 * 1024`), appending `"\n\n[Attachment truncated in the browser after 65536 bytes.]"` if larger.
  - Image files (`file.type.startsWith("image/")` or extension in `{ avif, gif, jpeg, jpg, png, webp }`): max 5 MiB (`5 * 1024 * 1024`); if larger, send with empty `content: ""` so the backend reports the size limit; otherwise read as data URL (normalizing MIME from extension if `file.type` is empty).

## Session, History, Preferences & Concurrent Runs

- **Session key:** `sessionId ?? "__active-deki-session__"`.
- **History load state:** track `{ sessionKey, generation, completed }`. When `sessionId` changes, synchronously reset `completed: false` and increment `generation` (so `historyLoaded` is immediately false on render and `data-state` on `.deki-hero` is `"loading"`, avoiding stale flash of welcome/compact state).
- **Load history effect:** clear `messages`, `compaction`, `chatAccessGrants`, call `dekiApi.history.get(sessionId)`, normalize `request_chat_access` messages, derive `chatAccessGrants` from applied non-declined `request_chat_access` messages, clear `sendError`, and call `refreshWorkspaceApprovals(sessionId)`. Ignore stale responses if unmounted or `sessionId` changed.
- **Preferences lifecycle:**
  - On mount, load `dekiApi.preferences.get()` and initialize `selectedConnectionId` / `selectedPersonaId` unless the user already manually changed them (`connectionSelectionTouchedRef` / `personaSelectionTouchedRef`), then mark `preferencesLoaded = true`.
  - When `preferencesLoaded` and selection differs from last persisted values, save via `dekiApi.preferences.save({ selectedConnectionId, selectedPersonaId })`.
  - Filter connections with `filterLanguageGenerationConnections`, sorted alphabetically by `name || id`.
  - Clear `selectedConnectionId` if it no longer exists in `connections`.
  - If `preferencesLoaded`, `rawConnections !== undefined`, no `selectedConnectionId`, and user hasn't explicitly touched the connection picker, default to `connectionCatalogApi.selectDefaultTextConnectionId(rawConnections)`.
  - Sort personas alphabetically by `name`; clear `selectedPersonaId` if removed.
- **Concurrent sessions (`sendingSessionKeys`):**
  - Track sending per session key (`ReadonlySet<string>`), NOT a single boolean, so switching to another session while session A is still generating lets session B stay interactive and preserves session A's in-flight run.
  - `isVisibleSession(targetSessionId)` checks `mountedRef.current && sessionIdRef.current === (targetSessionId ?? null)`. Only update visible `messages`/`compaction`/`sendError`/happy-hop when the callback's session is still the visible session; always call `onSessionsChanged?.()` and `onAssistantMessagePersisted?.(assistant)`.
- **Detached server runs (`detachedRunKeys`):**
  - When `refreshWorkspaceApprovals` sees `status.active && !sendingSessionKeysRef.current.has(key)`, mark `key` in `detachedRunKeys`.
  - While `detachedRun` is true for the current session (`!sending && detachedRunKeys.has(currentSessionRunKey)`):
    - Render `<DekiLiveActivityPanel activity={{ ...EMPTY_DEKI_LIVE_ACTIVITY, narration: "Still working on your last message..." }} stopping={...} onStop={stopDeki} />`.
    - Poll `dekiApi.workspace.status(dekiRuntimeSessionId(sessionId))` every 3,000 ms; when `!status.active`, clear `detachedRunKeys` & `stoppingSessionKeys`, call `onSessionsChanged?.()`, and trigger a history reload (increment `generation`, set `completed: false`).
- **Live activity & Stop (`runLiveDekiSend`, `stopDeki`):**
  - Assign a unique `runId` per session key in `liveRunIdsRef` so events from an older run are ignored.
  - Reduce workspace events via `reduceDekiLiveActivity` into `liveActivities[key]`.
  - In `finally`, always refresh workspace approvals (even on abort/error so dry-run approvals stay reachable), and clean up `liveActivities[key]` + `stoppingSessionKeys[key]` if `runId` matches.
  - `stopDeki`: set session stopping, call `dekiApi.workspace.abort(dekiRuntimeSessionId(targetSessionId))`; if `!result.aborted`, clear stopping and show `"This step can't be stopped. Deki-senpai will finish shortly."` if visible.
  - Error formatting: if `dekiRuntimeErrorCode(error) === "deki_workspace_aborted"`, show `"Stopped. Deki-senpai didn't finish that reply."`; else `toUserMessage(error, context)`.

## Hero Pond Scene & Background

- Outer `<section className="mari-chat-area relative flex h-full flex-col overflow-hidden" style={gradientStyle} aria-busy={!historyLoaded || sending}>`.
- `gradientStyle`: reads `convoGradient[theme]` from `useUIStore`; if it matches the default dark (`#0a0a0e` -> `#1c2133`) or default light (`#f2eff7` -> `#eae6f0`) gradient, uses `{ background: "var(--convo-background, var(--secondary))" }`, else `linear-gradient(135deg, from, to)`.
- Hero wrapper `<div className="deki-hero ..." data-state={dekiHeroState}>` where `dekiHeroState` is `"loading"` when `!historyLoaded`, `"compact"` when `messages.length > 0`, and `"welcome"` when `historyLoaded && messages.length === 0`.
- `DekiPondScene`: uses `getDekiSceneMood({ sending, justReplied })` (`--deki-hop` CSS variable set to `${DEKI_HAPPY_HOP_MS}ms`). Triggers `justReplied` for `DEKI_HAPPY_HOP_MS` only when a saved assistant reply lands on the currently visible session (cleared on session switch or unmount). Renders `/deki.svg`, `/deki-lily-pad.svg` (left/right), water layers, ripples, and thinking bubbles when `mood === "thinking"`.

## Message List, Retry, Edit & Workspace Approvals

- Messages rendered via `<ConversationMessage />` (converting `DekiMessage` via `toConversationMessage` with `chatId: DEKI_CHAT_ID`, `characterId: role === "assistant" ? DEKI_CHARACTER_ID : null`), with day separators (`Today`, `Yesterday`, or formatted date) and 5-minute same-sender grouping.
- Welcome message has `hideActions={true}` and no `onRegenerate`/`onEdit`.
- Non-welcome messages support:
  - `forceCanRegenerate={message.role === "user"}`, `regenerateButtonTitle={message.role === "user" ? "Resend" : undefined}`.
  - `onRegenerate`: finds the target user turn (the message itself if `user`, or the nearest preceding `user` message if `assistant`), retains messages up to/including the user message (or before the assistant message), calls `dekiApi.history.replaceMessages`, then `runLiveDekiSend` with `existingUser`.
  - `onEdit`: calls `dekiApi.history.updateMessage({ sessionId, messageId, content })`, updates local messages, calls `onSessionsChanged?.()`.
  - `blockExternalImages={true}`.
- Below each message:
  - `<DekiActionCard />` (when `message.action` is present and `type !== "none"`).
  - `<DekiTraceDisclosure trace={message.workspaceTrace} />` for assistant messages.
  - For each `entry` in `message.workspaceHistory` (skipping `status === "unknown" || status === "malformed"`): `<DekiDataApprovalCard />` wired to `decideDataApproval(owner, entry, approve)`.
- Below all messages:
  - `unclaimedApprovals`: pending approvals from `currentApprovals.pending` whose `id` does not appear in any message's `workspaceHistory`, rendered via `<DekiDataApprovalCard />` with `dakiApprovalHistoryEntry(approval)` and `decideDataApproval(null, entry, approve)`.
  - `decideDataApproval`: calls `dekiApi.workspace.approve` or `.reject`, maps `"not_found"` to `"timed_out"`, maps runtime error codes (`deki_workspace_state_changed`, `deki_workspace_approval_blocked`, `deki_workspace_apply_failed`, `deki_workspace_partial_apply`) to clear user messages, updates message history entry via `dekiApi.history.updateWorkspaceHistoryEntry` when `message` is present and status changed, invalidates affected creative library + entity queries (`characters`, `character-groups`, `personas`, `persona-groups`, `lorebooks`, `presets`, `extensions`, `agents`), and refreshes workspace approvals.
  - Detached run activity panel, or live activity panel / `"Deki-senpai is thinking..."` fallback while `sending`, and `sendError` banner.

## Action Cards

1. **Record Create / Edit / Lorebook Redraft (`create_record`, `edit_record`, `apply_lorebook_redraft`):**
   - For unapplied `edit_record`, fetch current record via `dekiApi.actions.currentRecord(action)` (showing loading state or warning if missing/errored).
   - Render summary rows (`actionPreviewRows`), diff preview (`createDekiActionDiffRows`, ordered with `orderDekiDiffRowsForReading`, rendered with `<DekiActionDiffRowView />`), rationale, error banner, and `"Apply"` button (or `"Applied"` badge once applied).
   - Applying calls `dekiApi.actions.apply(action, { actionId: message.id, messageId: message.id, sessionId })`, updates `messages`/`compaction`, and invalidates creative library + entity queries.
2. **Campaign (`start_campaign`):**
   - Displays title, subtitle `"De-Koi plans it and runs it as a Roleplay; you just play"`, `action.campaign.ask`, and `<CampaignBuildButton request={action.campaign} />`.
3. **Web Research (`request_web_research`):**
   - Displays title, subtitle, `action.reason`, preview rows (Query, Sources, Domains), and `"Not now"` / `"Search web"` buttons (or `"Approved"` / `"Declined"` badge once handled).
   - Both approve and decline persist `actionApplication` via `replaceMessages` + `markActionApplied`; approve also calls `runLiveDekiSend` with `webResearchGrants: [grant]` and the original user turn.
4. **Scoped Chat Access (`request_chat_access`):**
   - Normalizes `window` (`messageCount` clamped `[1, DEKI_CHAT_ACCESS_MAX_MESSAGE_COUNT]`, default `50`; `null` → max).
   - Offers Scope `<select aria-label="Chat access scope">` (Deki's suggestion + all/latest character chat options when character-scoped, deduplicated) and Window `<select aria-label="Chat access window">` (Deki's suggestion + 10/25/50/100/max, deduplicated).
   - Buttons: `"Not now"` (`aria-label="Decline chat access"`) and `"Grant access"` (or `"Granted"` / `"Declined"` badge once handled).
   - Declining saves `resultId: "chat-access-declined"`. Granting creates a `DekiChatAccessGrant`, persists `action` + `actionApplication`, adds to `chatAccessGrants`, and calls `runLiveDekiSend` with the resume prompt (`"The user approved the requested scoped chat access.\nResume the original task now using the approved chat context.\nDo not greet the user, ask what to work on, or repeat the access request.\nOriginal user request:\n" + originalUserMessage`).

## Composer, Reset Command & Context Menus

- Reset command (`isDekiResetCommand(userMessage)`): clears draft/attachments/error, calls `onCreateSession()` if provided else `dekiApi.history.reset(sessionId)` + `onSessionsChanged?.()`, resets `messages` and `compaction`.
- Prompting guard: if `!hasModelConnections`, opens the inline connection setup prompt; if `!selectedConnection`, shows `DEKI_NO_CONNECTION_SELECTED_ERROR` and opens the Connections menu.
- Send (`isSendShortcut(event, true)` or Send button): optimistically clears draft/attachments, calls `runLiveDekiSend`; on error restores `submittedDraft` and `currentAttachments` and displays `sendFailureMessage`.
- Input bar buttons (all `type="button"`):
  - Attach (`+`, `aria-label="Attach files"`), Connection switcher (`Link`, `aria-label` `"Quick Connection Switcher"` or `"Set up a model connection"`), Desktop Persona switcher (`hidden sm:flex`, `aria-label="Quick Persona Switcher"`, shows `<PersonaAvatarImage />` or `CircleUser`), Mobile switcher (`sm:hidden`, `aria-label="Quick Switcher"`), auto-resizing `<textarea>` (max 160px), Send button (`aria-label="Send"`).
- `DekiContextMenu`: renders Connections list (`"No connection selected"` + connections with provider badge) and/or Personas list (`"No persona selected"` + personas with `<PersonaAvatarImage thumbnailSize={64} />` or initial fallback + optional `comment`) based on `mode: "connections" | "personas" | "both"`.
