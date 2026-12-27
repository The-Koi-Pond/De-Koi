# CharacterMakerModal Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/catalog/characters/components/CharacterMakerModal.tsx` (297 not-yet-team-owned lines at `fa056182e4`).
- **Target replacement:** Focused modules under `src/features/catalog/characters/components/character-maker/`, exporting only `CharacterMakerModal` from `src/features/catalog/characters/components/character-maker/index.ts`.
- **Caller to update:** `src/features/catalog/characters/shell.ts` (re-export `./components/character-maker` instead of `./components/CharacterMakerModal`).

## Public Contract

`CharacterMakerModal` accepts `{ open: boolean; onClose: () => void }`.

## Team-Owned Neighbors to Reuse

- Notifications & errors: `toast` from `sonner`, `toUserMessage` from `src/shared/lib/error-message`.
- Chrome: `Modal` from `src/shared/components/ui/Modal`, `DekiWorkingWindow` from `src/shared/components/ui/DekiWorkingWindow`.
- Queries & mutations:
  - `useConnections` from `src/features/catalog/connections/index`
  - `useCharacterGroups`, `useCreateCharacter`, `useUpdateGroup` from `src/features/catalog/characters/hooks/use-characters`
  - `useCreateLorebookEntry`, `useLorebooks` from `src/features/catalog/lorebooks/index`
- Stores: `useUIStore` (`openCharacterDetail`, `enableStreaming`) from `src/shared/stores/ui.store`.
- Generation & API: `generateCharacterMaker` from `src/engine/generation/makers`, `llmApi` from `src/shared/api/llm-api`.
- Domain types: `CharacterGroup` from `src/engine/contracts/types/character`, `Lorebook` from `src/engine/contracts/types/lorebook`.
- Existing character-maker siblings:
  - `CharacterMakerGeneratedPreview` from `src/features/catalog/characters/components/CharacterMakerGeneratedPreview`
  - `buildGeneratedCharacterPublicProfile`, `characterLorebookContent`, `mergeTags`, `nameKeywords`, `parseTagsInput`, `ConnectionRow`, `GeneratedCharacterData` from `src/features/catalog/characters/lib/character-maker-model`
- Icons (`lucide-react`): `AlertCircle`, `BookOpen`, `ChevronDown`, `Folder`, `Loader2`, `Sparkles`, `Wand2`.

## Form State and Defaults

- `prompt`: `""`
- `referenceTagsInput`: `""`
- `nameHint`: `""`
- `preserveNameSpelling`: `true`
- `declensionHint`: `""`
- `targetGroupId`: `""`
- `targetLorebookId`: `""`
- `connectionId`: auto-defaults to the first available connection ID when connections load and no selection has been made (via derived effective connection ID, avoiding `setState` during render).
- Generation state: `streaming` (`false`), `streamText` (`""`), `generated` (`GeneratedCharacterData | null`), `confirmedName` (`""`), `error` (`string | null`), `saving` (`false`), and an `AbortController` ref.

## Generation Stream Flow

When the user clicks **Generate Character**:

1. Return early if `!prompt.trim()` or no effective `connectionId`.
2. Reset `streaming = true`, `streamText = ""`, `generated = null`, `error = null`, and store a fresh `AbortController` in `abortRef`.
3. Parse `referenceTags = parseTagsInput(referenceTagsInput)`.
4. Iterate `generateCharacterMaker({ llm: llmApi }, { prompt, connectionId, streaming: enableStreaming, referenceTags, nameHint, preserveNameSpelling, declensionHint }, abort.signal)`:
   - `"token"`: append `event.data` to accumulated `fullText` and update `streamText`.
   - `"done"`: parse `JSON.parse(event.data)` into `GeneratedCharacterData`.
5. After the stream finishes:
   - If a valid payload was parsed, store it in `generated` and set `confirmedName` to `(parsed.name || nameHint).trim()`.
   - Otherwise set `error` to `"Generated text wasn't valid JSON. You can try again."`.
6. In `catch`: ignore `AbortError`; otherwise set `error` via `toUserMessage(err, { fallback: "Generation failed. Try again." })`.
7. In `finally`: set `streaming = false` and clear `abortRef.current = null`.

## Save Flow

When the user triggers save from `CharacterMakerGeneratedPreview`:

1. Compute `finalName = confirmedName.trim() || generated?.name?.trim()`. Return early if `!generated || !finalName`.
2. Set `saving = true`.
3. Compute `referenceTags = parseTagsInput(referenceTagsInput)`, `savedTags = mergeTags(generated.tags, referenceTags)`, and `publicProfile = buildGeneratedCharacterPublicProfile(generated, finalName)`.
4. Build the V2 character payload:
   - `data.name`: `finalName`
   - `data.description`, `personality`, `scenario`, `first_mes`, `mes_example`, `creator_notes`, `system_prompt`, `post_history_instructions`: generated fields defaulting to `""`
   - `data.tags`: `savedTags`
   - `data.creator`: `"AI Character Maker"`
   - `data.character_version`: `"1.0"`
   - `data.alternate_greetings`: `[]`
   - `data.character_book`: `null`
   - `data.extensions`: `talkativeness: 0.5`, `fav: false`, `world: ""`, `depth_prompt: { prompt: "", depth: 4, role: "system" }`, `backstory` (default `""`), `appearance` (default `""`), `publicProfile`, and `marinara.aiCharacterMaker` (`{ referenceTags, nameHint: nameHint.trim(), preserveNameSpelling, declensionHint: declensionHint.trim() }`).
5. Call `createCharacter.mutateAsync(characterData)` and read `charId = result?.id`.
6. Run optional follow-ups, collecting any failures into `followUpErrors` without failing the overall save:
   - **Target group (`charId && targetGroupId`):** find the group in `groups`, build deduplicated `characterIds = [...(group?.characterIds ?? []), charId]`, and call `updateGroup.mutateAsync({ id: targetGroupId, characterIds })`. On error, push `toUserMessage(err, { fallback: "couldn't add to group" })`.
   - **Target lorebook (`charId && targetLorebookId`):** call `createLorebookEntry.mutateAsync({ lorebookId: targetLorebookId, name: finalName, content: characterLorebookContent(generated, finalName), description: generated.description ?? generated.personality ?? "", keys: nameKeywords(finalName), secondaryKeys: savedTags, enabled: true, tag: "character", characterFilterMode: "include", characterFilterIds: [charId], additionalMatchingSources: ["character_name", "character_description", "character_tags"], order: 100 })`. On error, push `toUserMessage(err, { fallback: "couldn't add lorebook entry" })`.
7. Close the modal (`onClose()`), reset all form and generation fields back to their initial values (`preserveNameSpelling: true`), open the new character detail via `openCharacterDetail(charId)` if `charId` exists, and if `followUpErrors.length > 0`, emit `toast.warning(\`Character created, but \${followUpErrors.join("; ")}.\`)`.
8. On top-level error (character creation failure): set `error` via `toUserMessage(err, { fallback: "Couldn't save character. Try again." })`.
9. In `finally`, set `saving = false`.

## Modal Closing

- `handleClose` aborts `abortRef.current` if active, then calls `onClose()`. Also abort on unmount.

## UI Layout

- `<Modal open={open} onClose={handleClose} title="✦ AI Character Maker" width="max-w-xl">` with `<DekiWorkingWindow visible={streaming || saving} />`.
- **API Connection** select (`"No connections available"` when empty; `"{c.name} ({c.model})"`).
- **Character Concept** `<textarea rows={3}>`.
- **2-column options grid:**
  - **Reference Tags** text input
  - **Preferred Name** text input
  - **Preserve exact name spelling** checkbox
  - **Declension Note** text input
  - **Save to Group** select (`"No group"` + existing groups)
  - **Add to Lorebook** select (`"No lorebook entry"` + existing lorebooks)
- **Generate Character** button (`type="button"`, disabled when `streaming || !prompt.trim() || !effectiveConnectionId`), switching to `"Generating…"` with spinning `Loader2` while streaming.
- **Streaming preview** (when `streaming && streamText`): pulsing `Sparkles` header `"Generating…"` and scrollable monospace `<pre>` showing `streamText.slice(-500)`.
- **Error alert** (when `error` is non-null): destructive alert with `AlertCircle` and message.
- **Generated preview** (when `generated` is non-null): renders `<CharacterMakerGeneratedPreview>` with `generated`, `confirmedName`, `onConfirmedNameChange`, `saving`, and `onSave`.

## Implementation Notes

- Split cleanly into focused files (for example: `index.ts`, `CharacterMakerModal.tsx`, `CharacterMakerFormFields.tsx`, `character-maker-payload.ts`).
- Respect the `0.5625rem` (9px) minimum text size floor (`DESIGN.md`).
- Use `type="button"` on all non-submit buttons and stable module-level empty defaults instead of inline `[]`.
- Export only `CharacterMakerModal` from `character-maker/index.ts`.
