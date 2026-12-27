# RoleplayHUDActionsMenu Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/modes/roleplay/components/RoleplayHUDActionsMenu.tsx` (328 not-yet-team-owned lines at `5450c1e3d0`).
- **Target replacement:** Focused modules under `src/features/modes/roleplay/components/roleplay-hud-actions-menu/`, exporting only `RoleplayHUDActionsMenu` from `src/features/modes/roleplay/components/roleplay-hud-actions-menu/index.ts`.
- **Caller to update:** `src/features/modes/roleplay/components/RoleplayHUDActionsGroup.tsx` (lazy import updated from `./RoleplayHUDActionsMenu` to `./roleplay-hud-actions-menu`).

## Public Contract

`RoleplayHUDActionsMenu` accepts:

| Prop                      | Type                                                                                | Required | Notes                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `chatId`                  | `string`                                                                            | Yes      | Active roleplay chat identifier.                                                                       |
| `injectionSourceMessages` | `Message[]`                                                                         | No       | Forwarded to `ContextInjectionPanel` on the Injections tab.                                            |
| `isAgentProcessing`       | `boolean`                                                                           | Yes      | Shows the `"Agents thinking..."` banner when true.                                                     |
| `isGenerationBusy`        | `boolean`                                                                           | No       | Defaults to `isAgentProcessing`; disables re-run, retry, and episode-close actions while true.         |
| `thoughtBubbles`          | `Array<{ agentId: string; agentName: string; content: string; timestamp: number }>` | Yes      | Recent agent thought bubbles shown on the Activity tab.                                                |
| `clearThoughtBubbles`     | `() => void`                                                                        | Yes      | Clears all thought bubbles.                                                                            |
| `dismissThoughtBubble`    | `(index: number) => void`                                                           | Yes      | Dismisses one thought bubble by index.                                                                 |
| `customAgentRuns`         | `AgentRunRow[]`                                                                     | Yes      | Saved custom agent outputs for the chat.                                                               |
| `customAgentRunsLoading`  | `boolean`                                                                           | Yes      | Loading flag for custom agent runs.                                                                    |
| `agentConfigs`            | `AgentConfigRow[]`                                                                  | No       | Configured agents (used for custom-agent filtering and `ContextInjectionPanel`).                       |
| `enabledAgentTypes`       | `Set<string>`                                                                       | No       | Active agent types/IDs for this chat; when omitted or empty, all custom agent configs count as active. |
| `showEcho`                | `boolean`                                                                           | Yes      | Whether to show the Echo Chamber toggle in the footer.                                                 |
| `echoChamberOpen`         | `boolean`                                                                           | Yes      | Current Echo Chamber open state.                                                                       |
| `toggleEchoChamber`       | `(chatId?: string \| null) => void`                                                 | Yes      | Toggles Echo Chamber for the active chat.                                                              |
| `echoMessageCount`        | `number`                                                                            | Yes      | Badge count displayed on the Echo Chamber button when greater than 0.                                  |
| `clearTrackerState`       | `() => void`                                                                        | Yes      | Clears world/tracker state.                                                                            |
| `onRetriggerTrackers`     | `() => void`                                                                        | No       | Re-runs tracker agents.                                                                                |
| `onRetryFailedAgents`     | `() => void`                                                                        | No       | Retries all failed background agents.                                                                  |
| `onRetryAgent`            | `(agentType: string) => void`                                                       | No       | Retries or re-runs a single agent by type.                                                             |
| `failedAgentTypes`        | `string[]`                                                                          | No       | List of failed agent types.                                                                            |
| `failedAgentFailures`     | `AgentFailure[]`                                                                    | No       | Detailed failure records for failed agents.                                                            |
| `onClose`                 | `() => void`                                                                        | Yes      | Closes the actions popover after an action is triggered.                                               |
| `showInjectionsTab`       | `boolean`                                                                           | No       | Enables the `"Injections"` tab alongside `"Activity"`.                                                 |

## Team-Owned Neighbors to Reuse

- Notifications & errors: `toast` from `sonner`, `toUserMessage` from `src/shared/lib/error-message`.
- APIs & mutations: `storyContinuityApi` from `src/shared/api/story-continuity-api`; `isCustomAgentConfig`, `useUpdateAgentRunData`, `AgentConfigRow`, `AgentRunRow` from `src/features/catalog/agents/index`.
- Failure formatting: `formatAgentFailureDetail`, `formatAgentFailureTitle`, `toAgentFailure`, `AgentFailure` from `src/shared/lib/agent-failures`.
- Child views: `ContinuityIssueChecklist` from `src/features/catalog/agents/activity`, `ContextInjectionPanel` from `src/features/modes/roleplay/components/ContextInjectionPanel`.
- Contract types: `Message` from `src/engine/contracts/types/chat`.
- Icons (`lucide-react`): `AlertTriangle`, `BookMarked`, `Check`, `ChevronDown`, `Code2`, `MessageCircle`, `Pencil`, `RefreshCw`, `Sparkles`, `Trash2`, `X`.

## Tabs and Active View Rules

- Two possible tabs: `"activity"` (`"Activity"`, always available) and `"injections"` (`"Injections"`, included only when `showInjectionsTab` is true).
- Render the segmented tab switcher only when more than one tab is available (`showInjectionsTab` is true).
- If `showInjectionsTab` transitions to false while `"injections"` is selected, reset the active tab to `"activity"`.
- Tracker footer actions (`Close Story Episode`, `Clear Trackers`, `Re-run Trackers`) are shown only when the active tab is `"activity"`.

## Custom Agent Filtering and Identity Rules

- **Active config check:** When `enabledAgentTypes` is provided and has `size > 0`, a config is active if `enabledAgentTypes.has(config.type)` or `enabledAgentTypes.has(config.id)`. Otherwise all configs are treated as active.
- **Settings parsing:** Parse `config.settings` JSON safely; fall back to an empty object on malformed JSON or non-object results.
- **Runnable custom agents:** All configs where `isCustomAgentConfig(config)` and the active config check pass.
- **Active injectable custom agent:** True if any active custom config has `settings.injectAsSection === true`.
- **Latest injectable custom runs:** Collect the `type` of every active custom config with `settings.injectAsSection === true`, then scan `customAgentRuns` in order and keep only the first occurrence per `agentType`.
- **Unique agent count:** Compute the unique count across `thoughtBubbles` (by `agentId`) and `customAgentRuns` (by `agentType.trim() || agentId.trim() || id.trim() || "custom-agent"`).

## Activity Tab Behavior

1. **Processing banner:** When `isAgentProcessing` is true, display a compact row with a pulsing `Sparkles` icon and `"Agents thinking..."`.
2. **Empty state:** Consider activity present when any of `isAgentProcessing`, `thoughtBubbles.length > 0`, `customAgentRuns.length > 0`, `customAgentRunsLoading`, or `(Boolean(onRetryAgent) && runnableCustomAgents.length > 0)` is true. When none are true, show centered `"No agent activity yet"`.
3. **Thought bubbles:** When `thoughtBubbles.length > 0`:
   - Header showing `"{uniqueAgentCount} agent triggered"` (pluralized `"agents"` when count !== 1) and a `"Clear all"` button invoking `clearThoughtBubbles`.
   - Card list keyed by `${bubble.agentId}-${bubble.timestamp}`, each with a top-right `X` dismiss button invoking `dismissThoughtBubble(index)` and the agent's name. If `bubble.agentId === "continuity"`, render `<ContinuityIssueChecklist content={bubble.content} compact />`; otherwise render the bubble content in a `whitespace-pre-wrap` paragraph.
4. **Custom outputs section:** When `customAgentRuns.length > 0 || customAgentRunsLoading`, render a non-collapsible custom runs section titled `"Custom outputs"` (`countMode="all"`), passing `onRetryAgent`, `retryBusy={isGenerationBusy}`, and `onClose`.
5. **Custom agents re-run section:** When `onRetryAgent` is provided and `runnableCustomAgents.length > 0`, render a `"Custom agents"` section with the agent count and one button per runnable custom agent. Clicking an agent button calls `onRetryAgent(agent.type)` and `onClose()`. Buttons disable while `isGenerationBusy` and spin their `RefreshCw` icon with tooltip `"Agents are busy"` vs `"Re-run <agent.name>"`.

## Injections Tab Behavior

Rendered only when `activeTab === "injections" && showInjectionsTab`:

1. Render `<ContextInjectionPanel>` with `chatId`, `messages={injectionSourceMessages}`, `isAgentProcessing`, `isGenerationBusy`, `agentConfigs`, and `enabledAgentTypes`.
2. When `hasActiveCustomPromptAgent` is true, render a **collapsible** (initially collapsed) custom runs section titled `"Custom prompt sections"`, `runs={injectableCustomRuns}`, `loading={customAgentRunsLoading}`, `emptyText="No saved prompt-section output yet."`, `countMode="latest"`, `onRetryAgent`, `retryBusy={isGenerationBusy}`, and `onClose`. When expanded and not loading with at least one run, show a helper caption: `"Showing the latest saved output per custom agent with Add as Prompt Section enabled."`.

## Custom Agent Run Item Preview and Inline Editor

Each item in a custom runs section displays:

- Header with `run.agentName`, uppercase `run.resultType` badge (underscores replaced with spaces), and formatted local time (`HH:MM` via `toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })`, omitted if `createdAt` is invalid).
- Right-aligned action buttons:
  - Optional re-run button when `onRetryAgent` and `run.agentType` are truthy: invokes `onRetryAgent(run.agentType)` and `onClose?.()`, disabled while `retryBusy`, `aria-label="Re-run <run.agentName>"`, `title` set to `"Agents are busy"` when busy else `"Re-run <run.agentName>"`.
  - Edit toggle button (`Pencil` when viewing, `X` when editing; `title` `"Edit output"` / `"Close editor"`), clearing any validation error when toggled.
- **Edit mode detection:** `"text"` when `run.resultData` is a string or an object whose `text` property is a string; otherwise `"json"`.
- **Viewing preview:** `<pre>` displaying trimmed string (or trimmed `resultData.text`), pretty-printed JSON for objects, or `"Empty output"` when blank.
- **Editing flow:**
  - Keep local `draft` synchronized with the formatted initial value whenever `editing` is false.
  - Render a monospace `<textarea spellCheck={false}>`, inline error text if present, a mode badge (`"JSON"` or `"Text"`), and a `"Save"` button (`"Saving..."` while `updateRun.isPending`).
  - On save:
    - In `"text"` mode: save `draft` directly if original `resultData` was a string or non-object; if original was an object, merge `{ ...original, text: draft }`.
    - In `"json"` mode: parse `draft` with `JSON.parse`; on syntax error, set the inline error message and abort saving.
    - Call `await updateRun.mutateAsync({ id: run.id, chatId: run.chatId, resultData: parsedValue })` and exit edit mode on success.

## Footer Actions

Rendered when `showEcho || showTrackerActions || showRetryFailedAction` is true, where `showRetryFailedAction = Boolean((onRetryFailedAgents || onRetryAgent) && failedAgentTypes && failedAgentTypes.length > 0)`:

1. **Failed agents block:** When `showRetryFailedAction` is true and `displayedFailures.length > 0` (using `failedAgentFailures` when non-empty, otherwise mapping `failedAgentTypes` through `toAgentFailure({ agentType })`), render an amber `"Failed agents"` list. Each row shows `formatAgentFailureTitle(failure)`, `formatAgentFailureDetail(failure)`, `title={failure.error ?? undefined}`, and an optional per-agent retry button (when `onRetryAgent` is provided) that calls `onRetryAgent(failure.agentType)` and `onClose()`, disabled while `isGenerationBusy`.
2. **Echo Chamber toggle:** When `showEcho` is true, render a full-width button calling `toggleEchoChamber(chatId)` with label `"Echo Chamber On"` / `"Echo Chamber Off"` and a pill badge for `echoMessageCount` when `echoMessageCount > 0`.
3. **Close Story Episode (Activity tab only):** Full-width button (`"Close Story Episode"`, `"Closing episode…"` while pending), disabled when `closingEpisode || isGenerationBusy`. Calls `await storyContinuityApi.closeEpisode(chatId)`, shows `toast.success("Episode queued for consolidation.")`, and calls `onClose()`. On failure, shows `toast.error(toUserMessage(error, { fallback: "Couldn't close this episode. Try again." }))`.
4. **Clear Trackers (Activity tab only):** Full-width button calling `clearTrackerState()` and `onClose()`.
5. **Re-run Trackers (Activity tab only, when `onRetriggerTrackers` is provided):** Full-width button (`"Re-run Trackers"`, `"Running..."` while `isGenerationBusy`), disabled while `isGenerationBusy`, calling `onRetriggerTrackers()` and `onClose()`.
6. **Retry Failed Agents (when `showRetryFailedAction && onRetryFailedAgents`):** Full-width amber button (`"Retry Failed Agents (<count>)"`, `"Busy..."` while `isGenerationBusy`), disabled while `isGenerationBusy`, calling `onRetryFailedAgents()` and `onClose()`.

## Implementation Notes

- Split cleanly into focused files (for example: `index.ts`, `RoleplayHUDActionsMenu.tsx`, `custom-agent-menu-helpers.ts`, `CustomAgentRunsSection.tsx`, `CustomAgentRunItem.tsx`, `CustomAgentsRetrySection.tsx`, `ActionsMenuFooter.tsx`).
- Use `type="button"` on all non-submit buttons and stable module-level empty defaults (`EMPTY_AGENT_CONFIGS`, `EMPTY_FAILED_TYPES`) instead of inline `[]`.
- Export only `RoleplayHUDActionsMenu` from `roleplay-hud-actions-menu/index.ts`.
