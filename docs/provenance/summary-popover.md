# Summary Popover: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the chat summary popover (`SummaryPopover`, shown from the scroll icon in Conversation and Roleplay headers) previously implemented in `src/features/modes/shared/chat-ui/components/SummaryPopover.tsx`. It is the only input the builder uses. It describes source mode settings (`all` / `last` / `range`), prompt template CRUD, AI summary generation with optional message-hiding, rolling summary entry management, manual editing, mobile portal vs desktop popover layout, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/shared/chat-ui/components/SummaryPopover.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/shared/chat-ui/components/summary-popover/` (for example: `index.ts`, `SummaryPopover.tsx`, `summary-popover-helpers.ts`, `SummarySettingsPanel.tsx`, `SummaryEntriesList.tsx`).

Only export `SummaryPopover` from `src/features/modes/shared/chat-ui/components/summary-popover/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/modes/shared/chat-ui/index.ts` to export `SummaryPopover` from `./components/summary-popover` (replacing `export * from "./components/SummaryPopover"`)

Verify `node scripts/code-provenance.mjs --fast src/features/modes/shared/chat-ui/components/summary-popover` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `85ff3de9b1` (`--fast`):

| File                                                              | Not owned | Of lines |
| ----------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/shared/chat-ui/components/SummaryPopover.tsx` |       393 |      730 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Catalog & engine:
  - `src/features/catalog/chats/index` (`useBulkSetMessagesHiddenFromAI`, `useChat`, `useGenerateSummary`, `useUpdateChatMetadata`)
  - `src/engine/shared/text/chat-summary-entries` (`appendChatSummaryEntryToMetadata`, `compileChatSummaryEntries`, `estimateChatSummaryTokens`, `normalizeChatSummaryMetadata`)
  - `src/engine/contracts/types/chat` (types `ChatSummaryEntry`, `ChatSummaryPromptTemplate`)
- Shared hooks, stores & utilities:
  - `src/shared/stores/ui.store` (`useUIStore`, type `SummaryPopoverSourceMode`)
  - `src/shared/hooks/use-is-mobile` (`useIsMobile`)
  - `src/shared/lib/utils` (`cn`, `generateClientId`)
- External packages: `react`, `react-dom` (`createPortal`), `lucide-react` icons.

## Public Contract

Export `SummaryPopover` from `src/features/modes/shared/chat-ui/components/summary-popover/index.ts`.

Props:

- `chatId: string`
- `summary: string | null`
- `contextSize: number`
- `totalMessageCount: number`
- `onContextSizeChange: (size: number) => void`
- `onClose: () => void`

## Constants & Formatting

- `MIN_SUMMARY_MESSAGES = 5`, `MAX_SUMMARY_MESSAGES = 200`, `SUMMARY_TOKEN_WARNING_THRESHOLD = 1800`.
- Clamp context size to `[5, 200]` rounded.
- `formatTokenCount(tokens)`: `>= 1000` formats as `<n>k` (rounded to 1 decimal, dropping `.0`), else `String(tokens)`.
- `summaryEntryMetaLine(entry)`: joins source label (`"Full chat (N messages)"` / `"Full chat"`, `"Messages A-B"`, `"N message(s)"`, or `"Agent"`) and `"~<tokens> tokens"` with `" | "`.

## Dismissal & Layout

- Close on outside `mousedown` (registered on `requestAnimationFrame` so the opening click does not immediately dismiss) and on `Escape` keydown.
- Desktop (`!isMobile`): `absolute right-0 top-full z-[100] mt-1`, card width `w-96`.
- Mobile (`isMobile`): rendered via `createPortal(..., document.body)` as a centered fixed overlay (`fixed inset-0 z-[9999]`) with a clickable dark backdrop (`onClick={onClose}`) and scrollable card (`max-w-sm`).
- Stop `onMouseDown` propagation on the panel root.

## Header & Settings Panel (`settingsOpen`)

- **Header:** `ScrollText` icon + `"Chat Summary"`, Settings toggle (`Settings2`, `title="Summary settings"`), `"Generate"` / `"Generating..."` button (`Sparkles` / `Loader2`, disabled while `generateSummary.isPending`), and Close (`X`) button.
- **Settings panel (toggled by `Settings2`):**
  - **Source mode segmented control (`all` / `last` / `range`):** persists via `setSummaryPopoverSettings({ sourceMode })` and clears `errorText`.
    - `last`: numeric input (`min=5`, `max=200`) synced to `persistedContextSize` when unfocused; on blur clamps, persists via `setSummaryPopoverSettings({ contextSize })`, and calls `onContextSizeChange(clamped)`.
    - `range`: two numeric inputs (`Start`, `End`, `min=1`, `max=Math.max(1, totalMessageCount)`) persisted on blur; shows destructive warning `"Choose 200 messages or fewer."` when `selectedRangeCount > 200`.
  - **Prompt templates:**
    - Validated from `chatMetadata.summaryPromptTemplates` (non-empty string `id`, `name`, `prompt`) and `activeSummaryPromptTemplateId`.
    - `<select>` with `"Default chat-summary prompt"` (`""`) plus each saved template; changing persists via `updateMeta.mutate({ id: chatId, summaryPromptTemplates, activeSummaryPromptTemplateId })`.
    - `"New"` button opens inline template editor (`Template name` input + 4-row prompt textarea + `Cancel` / `Save`).
    - When a template is selected, shows edit button (`aria-label="Edit selected prompt template"`).
    - Lists saved templates with click-to-select, duplicate (`"${name} Copy"`, selects & opens editor), edit, and delete (clears `activeSummaryPromptTemplateId` if deleting the active one).
  - **Checkboxes (persisted in `useUIStore.summaryPopoverSettings`):**
    - `"Hide summarized messages from AI"` (`hideSummarizedMessages`)
    - `"Collapse hidden messages"` (`collapseHiddenMessages`)
  - **Source summary line:** `"Full chat: N message(s)"`, `"Messages A-B of N"`, `"Last K of N messages"`, or `"No messages yet"`.

## Generation, Entries & Manual Editing

- **Generate (`handleGenerate`):**
  - Clears `errorText` and `editingEntryId`.
  - Validates `totalMessageCount > 0` (for `all` and `range`) and `!rangeTooLarge` (for `range`).
  - Calls `generateSummary.mutate(...)` with `{ chatId, sourceMode, promptTemplateId: activeSummaryPromptTemplateId || null }` plus `contextSize` / `rangeStartIndex` / `rangeEndIndex` as applicable.
  - On success: updates `draft` to `data.summary`, exits edit mode, and if `hideSummarizedMessages && data.messageIds.length > 0` calls `bulkSetMessagesHiddenFromAI.mutate({ messageIds: data.messageIds, hidden: true })`.
  - On error: sets `errorText`.
- **Status banners:**
  - `errorText` destructive banner.
  - When `bulkSetMessagesHiddenFromAI.isSuccess && hideSummarizedMessages`: amber `"Summarized messages hidden from AI."` notice.
  - When `summaryEntries.length > 0`: summary bar showing `"{N} summary entry/entries"` (+ `", {D} disabled"` if any) and `"~<tokens> tokens"` (highlighted amber with `AlertTriangle` when `enabledTokenEstimate > 1800`).
- **Entry list & editing:**
  - When not editing:
    - Lists `summaryEntries` (from `normalizeChatSummaryMetadata(chatMetadata).entries`) with enable/disable checkbox button (`toggleEntry`), clickable title + meta line (opens edit mode for that `editingEntryId`), and delete (`X`) button (`deleteEntry`). Both `toggleEntry` and `deleteEntry` compile via `compileChatSummaryEntries` and save via `updateMeta.mutate`.
    - Below entries: clickable `draft` preview (or italic `"No summary yet. Click to write one, or press Generate."`) that enters manual edit mode.
  - When editing:
    - Auto-focused 6-row textarea + `"Cancel"` (resets `draft` to `summary ?? ""`, clears `editingEntryId`, exits edit) and `"Save"` button:
      - If `editingEntryId` is set: updates that entry's `content`, `tokenEstimate` (`estimateChatSummaryTokens`), and `updatedAt` (or removes it if empty), compiles, and saves.
      - Else if trimmed `draft` is empty: clears `summary: null, summaryEntries: []`.
      - Else: appends a manual entry via `appendChatSummaryEntryToMetadata(chatMetadata, { content, origin: "manual", sourceMode: "last", title: "Manual summary" })` and saves.
- **Footer:** `Info` icon + explanatory note about enabled entries and hidden messages.
- **Button hygiene:** Every non-submit `<button>` must have `type="button"`.
