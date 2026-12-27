# Summaries Editor Modal: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the automatic day/week summaries editor modal (`SummariesEditorModal`) previously implemented in `src/features/modes/shared/chat-ui/components/SummariesEditorModal.tsx`. It is the only input the builder uses. It describes draft initialization with fresh chat refetch, `saveMomentDraft` merging, weekly/day consolidation ordering, delta-only saving, missing-summaries backfill, auto-sizing textareas, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/shared/chat-ui/components/SummariesEditorModal.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/shared/chat-ui/components/summaries-editor/` (for example: `index.ts`, `SummariesEditorModal.tsx`, `summaries-editor-helpers.ts`, `SummaryEntryAccordion.tsx`, `AutoSizingTextarea.tsx`).

Only export `SummariesEditorModal` from `src/features/modes/shared/chat-ui/components/summaries-editor/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/modes/shared/chat-ui/components/chat-settings/ChatSettingsDrawer.tsx` to import `SummariesEditorModal` from `../summaries-editor`
- `src/features/modes/shared/chat-ui/components/ChatCommonOverlays.tsx` to lazy-import `SummariesEditorModal` from `./summaries-editor`

Verify `node scripts/code-provenance.mjs --fast src/features/modes/shared/chat-ui/components/summaries-editor` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `d47c42fb49` (`--fast`):

| File                                                                    | Not owned | Of lines |
| ----------------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/shared/chat-ui/components/SummariesEditorModal.tsx` |       352 |      372 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling chat-ui helper:
  - `src/features/modes/shared/chat-ui/lib/save-moment` (`applySaveMomentSummaryDraft`, type `SaveMomentSummaryDraft`)
- Catalog & engine:
  - `src/features/catalog/chats/index` (`chatKeys`, `useBackfillConversationSummaries`, `useUpdateChatSummaries`)
  - `src/engine/contracts/types/chat` (types `Chat`, `ChatMetadata`, `DaySummaryEntry`, `WeekSummaryEntry`)
- Shared utilities:
  - `src/shared/lib/utils` (`cn`)
  - `src/shared/lib/error-message` (`toUserMessage`)
- External packages: `react`, `@tanstack/react-query` (`useQueryClient`), `lucide-react` icons.

## Public Contract

Export `SummariesEditorModal` from `src/features/modes/shared/chat-ui/components/summaries-editor/index.ts`.

Props:

- `chat: Chat`
- `open: boolean`
- `onClose: () => void`
- `saveMomentDraft?: SaveMomentSummaryDraft | null`

Returns `null` when `!open`.

## Draft Lifecycle, Ordering & Delta Calculation

- **Date key format:** `"DD.MM.YYYY"`.
  - `weekRangeLabel(mondayKey)`: computes Sunday (`monday + 6 days`) and returns `"Week of <mondayKey> – <sundayKey>"`.
- **On open (`open` becomes true, or `saveMomentDraft` changes while open):**
  - Refetch `chatKeys.detail(chat.id)` via `qc.refetchQueries`, then read latest `Chat` from `qc.getQueryData<Chat>(chatKeys.detail(chat.id))` (parsing `metadata` if string, falling back to `chat.metadata`).
  - Deep-clone `daySummaries` and `weekSummaries` as `fresh` (`snapshotRef.current = fresh`).
  - If `saveMomentDraft` is provided, apply `applySaveMomentSummaryDraft(fresh, saveMomentDraft)` to produce `nextDrafts`, and auto-expand `day:${saveMomentDraft.dateKey}`; otherwise collapse all (`new Set()`).
  - Clear `backfillNotice` and reset both `updateSummaries` and `backfillSummaries` mutations.
  - Guard against unmount/close races with a `cancelled` flag.
- **Entry ordering:**
  1. Consolidated weeks from `drafts.weekSummaries`, sorted chronologically ascending by Monday date key (`kind: "week"`, label `weekRangeLabel(wk)`).
  2. Non-consolidated days from `drafts.daySummaries` whose date key does **not** fall within the 7-day span (`monday..monday+6`) of any week in `weekSummaries`, sorted chronologically ascending (`kind: "day"`, label `dk`).
- **Token estimate:** `Math.ceil(text.length / 4)` where entry text is `[entry.summary, ...entry.keyDetails].join("\n")`; displayed with `.toLocaleString()`.
- **Dirty & delta:** `computeDelta(current, snapshot)` includes only entries whose serialized value differs from `snapshot`. `isDirty` is true iff `delta.daySummaries` or `delta.weekSummaries` is non-empty.

## Backfill & Save Flows

- **Backfill (`handleBackfill`):**
  - Disabled when `isDirty` (tooltip `"Save your edits before backfilling"`) or `backfillSummaries.isPending`.
  - Calls `backfillSummaries.mutate({ chatId: chat.id, maxMissingDays: 14 })`.
  - On success: refetches `chatKeys.detail(chat.id)`, reloads `drafts` and `snapshotRef.current` from latest metadata, and sets `backfillNotice`:
    - If `added === 0 && failed === 0 && remaining === 0`: `"No missing summaries found."`
    - Otherwise joins non-empty parts with `" · "`: `added > 0 ? "Added N summary/summaries" : "No summaries added"`, optional `"R older day remains / days remain"`, optional `"F failed"`.
  - On error: displays `toUserMessage(backfillSummaries.error, { fallback: "Backfill didn't finish. Check this chat's connection, then try again." })`.
- **Save (`handleSave`):**
  - Calls `updateSummaries.mutate({ id: chat.id, ...delta }, { onSuccess: () => onClose() })`.
  - Shows `"Save failed — try again."` in footer if `updateSummaries.isError`.

## Layout & Interactions

- Backdrop overlay (`fixed inset-0 z-[100]`, click closes) with centered modal (`max-w-3xl`, `max-h-[85vh]`, stops click propagation).
- **Header:** `CalendarClock` icon, `"Automatic Summarization"`, entry & token count summary, Close (`X`) button.
- **Body:**
  - Optional `saveMomentDraft` callout banner showing `dateKey`, `source.chatId`, and `source.messageId`.
  - Info note explaining weekly consolidation.
  - Missing Summaries card with `"Backfill"` / `"Checking…"` button and notice/error line.
  - Empty state when `entries.length === 0`: `"No summaries yet — come back after your first day of chatting has ended."`
  - When `entries.length > 0`: `"Expand all"` / `"Collapse all"` toggle button, followed by collapsible accordion rows:
    - Header button (`aria-expanded={isOpen}`) showing chevron, `entry.label`, `week`/`day` pill badge (`max-md:hidden`), and `~N token(s)`.
    - Expanded body: `"Summary"` `<AutoSizingTextarea />`, `"Key Details"` list of `<AutoSizingTextarea />` rows each with a Delete (`Trash2`, `title="Delete key detail"`) button (or italic `"No key details."` when empty), and `"+ Add key detail"` button.
- **Footer:** save error slot, `"Cancel"` button (disabled while saving), and `"Save"` / `"Saving…"` button (disabled when `!isDirty || updateSummaries.isPending`).
- **Button hygiene:** Every non-submit `<button>` must have `type="button"`.
