# LorebookMakerModal Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/catalog/lorebooks/components/dialogs/LorebookMakerModal.tsx` (317 not-yet-team-owned lines at `d05e5519d7`).
- **Target replacement:** Focused modules under `src/features/catalog/lorebooks/components/dialogs/lorebook-maker/`, exporting only `LorebookMakerModal` from `src/features/catalog/lorebooks/components/dialogs/lorebook-maker/index.ts`.
- **Caller to update:** `src/features/catalog/lorebooks/shell.ts` (re-export `./components/dialogs/lorebook-maker` instead of `./components/dialogs/LorebookMakerModal`).

## Public Contract

`LorebookMakerModal` accepts `{ open: boolean; onClose: () => void }`.

## Team-Owned Neighbors to Reuse

- Shell & chrome: `Modal` from `src/shared/components/ui/Modal`, `DekiWorkingWindow` from `src/shared/components/ui/DekiWorkingWindow`.
- Queries & mutations: `useQueryClient` from `@tanstack/react-query`, `useConnections` from `src/features/catalog/connections/index`, `useLorebooks`, `useCreateLorebook`, and `lorebookKeys` from `src/features/catalog/lorebooks/hooks/use-lorebooks`.
- Stores: `useUIStore` (`openLorebookDetail`, `enableStreaming`) from `src/shared/stores/ui.store`.
- Schemas & types: `createLorebookEntrySchema`, `lorebookCategorySchema` from `src/engine/contracts/schemas/lorebook.schema`; `Lorebook` from `src/engine/contracts/types/lorebook`.
- Generation & APIs: `generateLorebookMaker` from `src/engine/generation/makers`, `llmApi` from `src/shared/api/llm-api`, `storageApi` from `src/shared/api/storage-api`, `toUserMessage` from `src/shared/lib/error-message`.
- Icons (`lucide-react`): `AlertCircle`, `BookOpen`, `CheckCircle`, `ChevronDown`, `Loader2`, `Plus`, `Wand2`.

## Form State and Defaults

- `prompt`: string, initially `""`.
- `connectionId`: string, auto-defaults to the first available connection ID when connections load and no selection has been made.
- `targetLorebookId`: string, initially `"__new__"` (meaning create a new lorebook rather than appending to an existing one).
- `entryCount`: number, initially `10`, clamped to `[1, 200]` (falling back to `10` if parsing yields `NaN`/0).
- Generation state: `streaming` (boolean), `streamText` (string), `batchProgress` (`{ batch: number; totalBatches: number; entriesSoFar: number } | null`), `generated` (parsed generated lorebook payload or `null`), `error` (`string | null`), `saved` (boolean), `saving` (boolean), and an `AbortController` ref.

## Generation Stream Flow

When the user clicks **Generate Lorebook**:

1. Return early if `!prompt.trim()` or no active `connectionId`.
2. Reset `streaming = true`, `streamText = ""`, `generated = null`, `error = null`, `saved = false`, `batchProgress = null`, and create a new `AbortController` in `abortRef`.
3. Iterate `generateLorebookMaker({ llm: llmApi, storage: storageApi }, { prompt, connectionId, entryCount, streaming: enableStreaming, ...(targetLorebookId !== "__new__" ? { lorebookId: targetLorebookId } : {}) }, abort.signal)`:
   - `"token"`: append token text to accumulated `fullText` and update `streamText`.
   - `"batch_start"`: update `batchProgress` with `{ batch, totalBatches, entriesSoFar }`; if `batch > 1`, append `"\n\n── Batch <batch>/<totalBatches> ──\n\n"` to `fullText` and update `streamText`.
   - `"batch_done"`: update `batchProgress` with `{ batch, totalBatches, entriesSoFar: totalEntriesSoFar }`.
   - `"batch_warning"`: set `error` to the warning message.
   - `"saved"`: set `saved = true` and invalidate `lorebookKeys.all`.
   - `"done"`: parse `event.data` as the generated lorebook payload (parsing JSON string or accepting object); if that fails, fall back to extracting a fenced ` ```json ... ``` ` block or raw `fullText` and parsing as JSON.
   - `"error"`: set `error` to the error string.
4. After the stream ends:
   - If a valid payload was parsed, store it in `generated`; if `targetLorebookId !== "__new__"`, also set `saved = true`.
   - Otherwise set `error` to `"Generated text wasn't valid JSON. You can try again."`.
5. In `catch`: ignore `AbortError` (`err.name === "AbortError"`); otherwise set `error` via `toUserMessage(err, { fallback: "Generation failed. Try again." })`.
6. In `finally`: set `streaming = false`, `batchProgress = null`, and clear `abortRef.current = null`.

## Saving as a New Lorebook

When the user clicks **Create Lorebook & Save Entries**:

1. Return early if `generated` is null.
2. Set `saving = true`, `error = null`.
3. Normalize `generated.category` via `lorebookCategorySchema.safeParse` (falling back to `"world"`).
4. Call `createLorebook.mutateAsync({ name: generated.lorebook_name || "AI Generated Lorebook", description: generated.lorebook_description || "", category, generatedBy: "lorebook-maker" })`.
5. If the created lorebook has an `id` and `generated.entries?.length`:
   - Map each entry to `{ lorebookId, name: entry.name ?? "Untitled", content: entry.content ?? "", keys: entry.keys ?? [], secondaryKeys: entry.secondary_keys ?? [], tag: entry.tag ?? "", constant: entry.constant ?? false, order: entry.order ?? 100 }`.
   - Validate each mapped entry with `createLorebookEntrySchema.parse`.
   - Create all entries in parallel via `storageApi.create("lorebook-entries", entry)`.
   - Invalidate `lorebookKeys.entries(lbId)`.
6. Set `saved = true`, call `onClose()`, reset `prompt`, `streamText`, `generated`, `error`, and `saved`, and call `openLorebookDetail(lbId)` if `lbId` exists.
7. On failure, set `error` via `toUserMessage(err, { fallback: "Couldn't save lorebook. Try again." })`.
8. In `finally`, set `saving = false`.

## Modal Closing

- `handleClose` aborts `abortRef.current` if an active generation is running, then invokes `onClose()`.

## UI Layout

- `<Modal open={open} onClose={handleClose} title="✦ AI Lorebook Maker" width="max-w-lg">` containing `<DekiWorkingWindow visible={streaming || saving} />`.
- **Form controls:**
  - **API Connection** select (`"No connections available"` when empty; `"{c.name} ({c.model})"` options).
  - **Target Lorebook** select (`"✦ Create new lorebook"` with value `"__new__"`, followed by existing lorebooks).
  - **Entries** numeric input (`min={1}`, `max={200}`) beside **World / Topic** `<textarea rows={3}>`.
  - **Generate Lorebook** button (`type="button"`, disabled when `streaming || !prompt.trim() || !effectiveConnectionId`), switching to `"Generating…"` with spinning `Loader2` while streaming.
- **Stream preview** (shown when `(streaming || streamText) && !generated`):
  - Optional amber batch progress banner (`"Batch X/Y"` plus `" · N entries so far"` when `entriesSoFar > 0`).
  - Scrollable monospace `<pre>` displaying `streamText` with pulsing `"▋"` cursor while `streaming`.
- **Error alert** (when `error` is non-null): red alert box with `AlertCircle` and error text.
- **Generated preview** (when `generated` is non-null):
  - Title (`generated.lorebook_name || "Generated Lorebook"`), `BookOpen` icon, optional category pill, optional description.
  - Count line (`"{N} entries generated"`) and scrollable list of entries showing `name`, first 3 `keys` joined by `", "`, and optional `tag` badge.
  - When `!saved && targetLorebookId === "__new__"`: **Create Lorebook & Save Entries** button (`type="button"`, `"Saving…"` while `saving`).
  - When `saved`: emerald success banner `"Entries saved successfully!"`.

## Implementation Notes

- Split cleanly into focused modules (for example: `index.ts`, `LorebookMakerModal.tsx`, `lorebook-maker-helpers.ts`, `LorebookMakerPreview.tsx`).
- Respect the `0.5625rem` (9px) minimum text size floor (`DESIGN.md`).
- Use `type="button"` on all buttons and stable module-level empty defaults instead of inline `[]`.
- Export only `LorebookMakerModal` from `lorebook-maker/index.ts`.
