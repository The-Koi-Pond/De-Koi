# Engine Shared, Core & Generation-Core Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, parsing, security, and type contracts for the 26 legacy modules across `src/engine/shared/` (14 files), `src/engine/core/` (3 files), and `src/engine/generation-core/` (9 files).

## Scope (26 files)

### Group A — `src/engine/shared/` & `src/engine/core/` (17 files)

1. `src/engine/core/clock.ts`
2. `src/engine/core/ids.ts`
3. `src/engine/core/json.ts`
4. `src/engine/shared/macros/macro-engine.ts`
5. `src/engine/shared/parsing-jsonish.ts`
6. `src/engine/shared/regex/lorebook-keyword-matching.ts`
7. `src/engine/shared/regex/regex-replacement.ts`
8. `src/engine/shared/regex/regex-safety.ts`
9. `src/engine/shared/scoring/agent-cost.ts`
10. `src/engine/shared/text/chat-summary-entries.ts`
11. `src/engine/shared/text/chat-transcript.ts`
12. `src/engine/shared/text/newlines.ts`
13. `src/engine/shared/text/prompt-comments.ts`
14. `src/engine/shared/text/xml-wrapper.ts`
15. `src/engine/shared/time/timezone.ts`
16. `src/engine/shared/tracker-state/player-stats.ts`
17. `src/engine/shared/tracker-state/tracker-state-text.ts`

### Group B — `src/engine/generation-core/` (9 files)

18. `src/engine/generation-core/llm/base-provider.ts`
19. `src/engine/generation-core/llm/inline-thinking.ts`
20. `src/engine/generation-core/lorebooks/embeddings.ts`
21. `src/engine/generation-core/lorebooks/keyword-scanner.ts`
22. `src/engine/generation-core/lorebooks/prompt-injector.ts`
23. `src/engine/generation-core/lorebooks/regex-timeout.ts`
24. `src/engine/generation-core/prompt/format-engine.ts`
25. `src/engine/generation-core/prompt/merger.ts`
26. `src/engine/generation-core/regex/regex-application.ts`

## Global Constraints

- Strict `knip` hygiene: export only the exact public API specified below and verified by consumers.
- Must pass ALL existing tests under `src/engine/shared/`, `src/engine/generation-core/`, `tests/unit/`, and `src/engine/shared/provenance-tb3a.golden.spec.ts`.
- Preserve all security/ReDoS/resource bounds verbatim (`regex-safety.ts`, `regex-timeout.ts`, `macro-engine.ts` billion-laughs and roll/random caps).

---

## Detailed File Specifications

### Group A (`src/engine/core/` & `src/engine/shared/`)

1. **`core/clock.ts`**: Export `interface Clock { now(): Date; nowIso(): string; nowMs(): number }` and `systemClock: Clock`.
2. **`core/ids.ts`**: Export `createId(prefix?: string): string` using `crypto.randomUUID()` when available (fallback `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`), prefixed with `${prefix}_` if `prefix` is truthy.
3. **`core/json.ts`**: Export `parseJsonObject(value: unknown): Record<string, unknown>` (plain object or JSON string -> plain object, else `{}`) and `parseJsonArray<T = unknown>(value: unknown): T[]` (array or JSON string -> array, else `[]`).
4. **`shared/macros/macro-engine.ts`**:
   - Export `MacroContext`, `ResolveMacroOptions`, `SupportedMacroDefinition`, `SUPPORTED_MACROS`, `hasDeferredCharacterMacros(template)`, `resolveDeferredCharacterMacros(template, profile, baseContext?)`, `resolveMacros(template, ctx, options?)`, `humanizeIdleDuration(since, now)`.
   - Deferred tokens: `\x1eMARINARA_DEFERRED_CHARACTER_<NAME>\x1f` (`CHAR`, `DESCRIPTION`, `PERSONALITY`, `BACKSTORY`, `APPEARANCE`, `SCENARIO`, `EXAMPLE`, `SYSTEM_PROMPT`, `POST_HISTORY`) and `\x1eMARINARA_DEFERRED_CHARACTER_IF:<encodeURIComponent(JSON.stringify({condition,truthy,falsy}))>\x1f`.
   - Resource bounds: `MAX_CHARACTER_FIELD_RESOLUTION_DEPTH = 4`, `MAX_VARIABLE_EXPANSION_DEPTH = 8`, `MAX_TOTAL_VARIABLE_SIZE = 1_000_000`, `MAX_DICE_ROLL_COUNT = 10_000`, `MAX_DICE_SIDES = 1_000_000`, `MAX_RANDOM_RANGE = 1_000_000`.
   - Supports: `{{// ...}}` comments stripped first; multi-character `[` ... `]` line-delimited bracketed blocks expanded per `characterProfiles` when >1 profile and character macros present; `{{#if ...}}...{{else}}...{{/if}}` (nested, straight & typographic quotes, `==`, `=`, `!=`, `is`, `is not`, `contains`, `includes`, `not contains`, `not includes`, truthy where `false|0|no|off|null|undefined` are falsy); `{{noop}}`, `{{banned ...}}`; character field macros (`description`, `personality`, `backstory`, `appearance`, `scenario`, `example`, `charSysInfo`, `charPostHistory`, `mesExamples`, `mesExamplesRaw`); `{{user}}`/`{{userName}}`, `{{persona}}` + `{{personaDescription|Personality|Backstory|Appearance|Scenario}}`, `{{char}}`/`{{charName}}`, `{{characters}}`, `{{group}}`/`{{groupNotMuted}}`, `{{notChar}}`, `{{input}}`, `{{model}}`, `{{chatId}}`, `{{lastMessage}}`, `{{lastUserMessage}}`, `{{lastCharMessage}}`, `{{idle_duration}}`, `{{agent::TYPE}}`; zoned time (`{{date}}`, `{{isodate}}`, `{{time}}`, `{{datetime}}`, `{{isotime}}`, `{{weekday}}`); random (`{{random}}`, `{{pick::...}}` deterministic FNV-1a + Murmur-style hash per `${chatId}\u001f${body}\u001f${occurrence}`, `{{random:a,b,c}}`, `{{random::A@2::B@0.5}}` weighted, `{{random:X:Y}}`); dice (`{{roll:XdY±Z}}` / `{{roll N}}`); left-to-right variables (`getvar`, `setvar`, `addvar`, `incvar`, `decvar` supporting `[\w.-]+`); `{{uppercase}}...{{/uppercase}}`, `{{lowercase}}...{{/lowercase}}`, `{{newline}}`/`{{\n}}`, `{{trim}}`/`{{trimStart}}`/`{{trimEnd}}`, catch-all `{{word}}` from `ctx.variables` leaving unknown macros intact, and final `.trim()` unless `options.trimResult === false`.
   - `humanizeIdleDuration(since, now)`: invalid/null -> `"just now"`; `<45s` `"a few seconds"`, `<90s` `"a minute"`, `<45m` `"N minutes"`, `<90m` `"an hour"`, `<22h` `"N hours"`, `<36h` `"a day"`, `<26d` `"N days"`, `<45d` `"a month"`, `<320d` `"N months"`, `<548d` `"a year"`, else `"N years"`.
5. **`shared/parsing-jsonish.ts`**:
   - Export `parseGameJsonish(raw: string): unknown`.
   - Tries direct `JSON.parse` -> stripped markdown fences -> balanced `{...}` candidate extraction + repair (escape control chars inside strings, strip `//` and `/* */` comments outside strings, insert missing commas between `["}\]]\s*\n\s*"key":`, remove trailing commas) -> raw candidate fallback; unwraps up to 2 nested JSON-encoded string layers.
6. **`shared/regex/lorebook-keyword-matching.ts`**:
   - Export `KeywordMatchOptions`, `PreparedKeywordMatchOptions`, `PreparedKeywordMatcher`, `prepareKeywordMatcher`, `testPrimaryKeys`, `testPreparedPrimaryKeysAsync`, `testPreparedSecondaryKeysAsync`.
   - Guards `useRegex` patterns with `isPatternSafe(keyword)` falling back to literal match on unsafe or invalid regex; resets `regex.lastIndex = 0`; `matchWholeWords` escapes literals with `\b...\b`; secondary logic supports `and`/`or` (`anyMatched`), `and_all` (`allMatched`), `not` (`!anyMatched`), `not_all` (`!allMatched`), empty secondary list returns `true`.
7. **`shared/regex/regex-replacement.ts`**:
   - Export `applyRegexReplacement(text, regex, replacement, resolveReplacement?)`.
   - Supports JS `$` tokens (`$$`, `$&`, `` $` ``, `$'`, `$<name>`, `$1`..`$99` two-digit preferring valid capture) AND Perl case modifiers (`\U`, `\L`, `\E`, `\u`, `\l`, plus escaped `\\U`/`\\L`/`\\E`/`\\u`/`\\l` emitting literal `\X`).
8. **`shared/regex/regex-safety.ts`**:
   - Export `PatternSafetyOptions` (`maxLength = 1000`, `maxStarHeight = 1`, `maxRepetition = 100`) and `isPatternSafe(source, options?)`.
   - Rejects non-strings, >`maxLength`, trailing `\`, numeric (`\1`..`\9`) and named (`\k<...>`) backreferences, unclosed char classes / unbalanced parens, invalid or over-budget `{n,m}` (including unbounded `{n,}`), repeated groups containing alternation or lookarounds, star height > `maxStarHeight`, and adjacent overlapping unbounded quantifiers (`.*.*`, `a+.*`, `\w+\w+`, wildcard classes `[\s\S]`, `[\w\W]`, `[\d\D]`).
9. **`shared/scoring/agent-cost.ts`**:
   - Export `AgentCostInput`, `AgentLoadCost`, `AGENT_COST_HIGH_CALLS = 4`, `AGENT_COST_HIGH_TOKENS = 4000`, `estimateAgentLoadCost(enabled, defaultConnectionId)`.
   - `instructionTokens = sum(Math.ceil(promptTemplate.length / 4))`; `extraCalls` counts distinct `${phase}::${connectionId ?? defaultConnectionId ?? "default"}` excluding `BUILT_IN_AGENT_IDS.HTML`; `level = "high"` when `extraCalls >= 4 || instructionTokens >= 4000`.
10. **`shared/text/chat-summary-entries.ts`**:
    - Export `ChatSummaryEntryInput`, `ChatSummaryEntryNormalizeOptions`, `estimateChatSummaryTokens`, `compileChatSummaryEntries`, `normalizeChatSummaryMetadata`, `appendChatSummaryEntryToMetadata`.
    - Extracts nested JSON `{"summary": "..."}` via `parseGameJsonish`; sorts legacy first, then `rangeStartIndex`, then `createdAt`, then original index; deduplicates IDs; compiles enabled entries joined with `"\n\n"` and trims from the start to `64 * 1024` UTF-8 bytes without splitting surrogate pairs.
11. **`shared/text/chat-transcript.ts`**:
    - Export `TranscriptLine`, `TranscriptNames`, `chatTranscriptLines`, `fitTranscript`, `tranceSessionLines`, `fanficCanonChapterLines`.
12. **`shared/text/newlines.ts`**:
    - Export `collapseExcessBlankLines(text)` (`text.replace(/\n([ \t]*\n){2,}/g, "\n\n")`).
13. **`shared/text/prompt-comments.ts`**:
    - Export `stripPromptComments(text)` (`text.replace(/\{\{\s*\/\/[\s\S]*?\}\}/g, "")`) and `cleanPromptText(text)` (`collapseExcessBlankLines(stripPromptComments(text)).trim()`).
14. **`shared/text/xml-wrapper.ts`**:
    - Export `nameToXmlTag(name)` (`toLowerCase().replace(/[^a-z0-9\s_-]/g, "").trim().replace(/[\s-]+/g, "_").replace(/_+/g, "_")`).
15. **`shared/time/timezone.ts`**:
    - Export `normalizeUserTimeZone(value)` (max 100 chars, validates with `Intl.DateTimeFormat`), `formatZonedDate(date, timeZone?)` (`YYYY-MM-DD`), `formatZonedTime(date, timeZone?)` (`HH:MM`, normalizing `"24"` -> `"00"`), `formatZonedIsoDateTime(date, timeZone?)` (`YYYY-MM-DDTHH:MM:SS±HH:MM`), `getZonedWeekdayName(date, timeZone?)`, `startOfZonedDay(date, timeZone?)` (2-step DST-safe local midnight). Caches named-zone `Intl.DateTimeFormat` instances (max 64 entries).
16. **`shared/tracker-state/player-stats.ts`**:
    - Export `compactQuestProgressForContext`, `parseStat`, `parseInventoryItem`, `parseCustomTrackerField`, `mergeCustomTrackerFieldsFromAgent` (preserves manual `manual-*` fields and previous non-empty values when agent value is blank), `clonePlayerStats`, `applyQuestUpdatesToPlayerStats` (normalizes nested quest/objective wrappers, supports `create`/`update`/`complete`/`completed`/`fail`/`failed`, `autoRemoveFullyCompleted`).
17. **`shared/tracker-state/tracker-state-text.ts`**:
    - Export `TrackerStateTextField` (`"date" | "time" | "location" | "weather" | "temperature"`) and `coerceTrackerStateTextFields(fields)` (cycle-safe WeakSet, prioritizes known object keys `name`, `label`, `title`, `value`, `text`, `description`, `summary`, `current`, `location`, `weather`, `temperature`, `date`, `time`, `timeOfDay`, `condition`, `type`, or up to 3 scalar `key: value` pairs).

### Group B (`src/engine/generation-core/`)

18. **`generation-core/llm/base-provider.ts`**: Export `ChatMessage`, `ChatCompleteOptions`, `ChatCompleteResult`, `LLMToolDefinition`, `LLMToolCall`, `BaseLLMProvider`.
    - `ChatMessage`: `{ role: string; content: string; name?: string; tool_call_id?: string; tool_calls?: LLMToolCall[]; contextKind?: string; [key: string]: unknown }`.
    - `LLMToolCall`: `{ id?: string; name: string; arguments: string; function: { name: string; arguments: string }; [key: string]: unknown }` (`id` is optional; `name`, `arguments`, and `function: { name, arguments }` are required `string`s).
    - `ChatCompleteOptions`, `ChatCompleteResult`, and internal `LLMUsage` allow `[key: string]: unknown`.
19. **`generation-core/llm/inline-thinking.ts`**:
    - Export `InlineThinkingPart`, `CustomThinkingTagPair`, `InlineThinkingStreamParserOptions`, `normalizeCustomThinkingTags` (max 20 deduplicated pairs, supports object keys `open`/`openingTag`/`openTag`/`start`/`startTag` & `close`/`closingTag`/`closeTag`/`end`/`endTag` or `[open, close]` tuples), `createInlineThinkingStreamParser` (`push`, `flush`), and `extractLeadingThinkingBlocks(text, customTags?)`.
    - Built-in tag names: `thinking`, `thoughts`, `thought`, `reasoning`, `reason`, `think` across XML (`<think>...</think>`), pipe (`<|think|>...<|/think|>`), channel (`<|channel>thought...<channel|>`), bracket colon (`[thought: inline]`), and leading-zone-only bracket pair (`[thought]...[/thought]` — mid-text bracket pairs after visible non-whitespace content are kept as content!).
20. **`generation-core/lorebooks/embeddings.ts`**:
    - Export `LorebookEmbeddingOptions`, `SemanticLorebookMatch`, `semanticShortlistLorebookEntries(entries, query?, options?)` (cosine similarity, filters `enabled && !excludeFromVectorization`, defaults `topK = 40`, `threshold = 0`, returns `null` if no query embedding or no matches).
21. **`generation-core/lorebooks/keyword-scanner.ts`**:
    - Export `ScanMessage`, `ActivatedEntry` (`{ entry: LorebookEntry; rawContent?: string; matchedKeys: string[]; matchedLatestUserMessage?: boolean; injectionOrder: number; sticky?: boolean }`), `EntryTimingState`, `LorebookActivationTraceResult`, `TrackerStateForScanning`, `ScanOptions`, `updateTimingStatesForScan`, `lorebookEntryPassesContextFilters`, `entryInclusionGroups`, `hintForTraceReason`, `scanForActivatedEntriesWithTrace`, `scanForActivatedEntries`.
    - Full SillyTavern-compatible scanning: sticky bypass (still checks contextual filters/conditions/schedule), recursion gates (`excludeRecursion` / `delayUntilRecursion`), conditions (`equals`, `not_equals`, `contains`, `not_contains`, `gt`, `lt`), schedules (`activeTimes`, `activeDates`, `activeLocations`), timing (`delay`/`cooldown`), constant entries, per-entry `scanDepth` (`0` = all, `>0` = last N, else global), `additionalMatchingSourceText`, WeakMap-cached `PreparedKeywordMatcher` with `vmRegexExecutor`, `matchedLatestUserMessage`, secondary selective logic, probability rolls (0..100), semantic cosine fallback (`semanticThreshold = 0.3`), inclusion group selection (`sticky` wins -> `useGroupScoring` max non-bracket key count -> `groupOverride` highest order -> weighted random by `groupWeight ?? 100`), sorted by `injectionOrder`.
22. **`generation-core/lorebooks/prompt-injector.ts`**:
    - Export `PromptMessage`, `InjectAtDepthOptions`, `BudgetSkippedActivatedEntry`, `LorebookContentResolver`, `injectAtDepth`, `processActivatedEntries`.
    - `injectAtDepth`: inserts depth entries relative to `anchorIndex` clamped by `minIndex` with default `contextKind: "injection"`.
    - `processActivatedEntries`: caps by `maxEntries`, budgets at 4 chars/token prioritizing `constant` -> `matchedLatestUserMessage` -> `order` (first overflow sets `budgetExhausted = true`), splits `position <= 0` (`worldInfoBefore`), `position === 1` (`worldInfoAfter`), `position >= 2 && depth >= 0` (`depthEntries` sorted by depth then order).
23. **`generation-core/lorebooks/regex-timeout.ts`**:
    - Export `InterruptibleRegexRunner`, `registerHostRegexRunner(runner | null)`, `vmRegexExecutor`.
    - Rejects text > `100_000` chars or `!isPatternSafe(regex.source)`; uses disposable Web Worker (`50ms` execution timeout, `250ms` startup timeout) when `Worker` + `Blob` URL available, otherwise `hostRegexRunner` or bounded untimed fallback (`<= 4_000` chars), stripping `g`/`y` flags.
24. **`generation-core/prompt/format-engine.ts`**:
    - Export `wrapContent(content, sectionName, format, depth = 0)` (`none` -> trimmed; `xml` -> `<tag>\n    indented\n</tag>`; `markdown` -> `${"#".repeat(Math.min(depth + 2, 6))} ${heading}\n${trimmed}`) and `wrapGroup(childrenContent, groupName, format)` (markdown uses `# ${heading}`).
25. **`generation-core/prompt/merger.ts`**:
    - Export `promptContextSegments`, `mergePromptContextKind`, `canMergePromptMessages`, `mergeAdjacentMessages`, `squashLeadingSystemMessages`.
26. **`generation-core/regex/regex-application.ts`**:
    - Export `RegexMessageLike`, `applyRegexScriptsToPromptMessages(messages, scripts, options?)`.
    - Only mutates messages where `contextKind === "history"`; checks `enabled`, `regexScriptSurfaces(..., characterScoped).prompt`, target character IDs, placement (`user_input` / `ai_output`), depth (`totalMessages - 1 - index`) against `minDepth`/`maxDepth`, updates or drops `contextSegments` when content changes.

## Type Signature Alignment (`tracker-state-text.ts`)

- `coerceTrackerStateTextFields(fields: Partial<Record<TrackerStateTextField, unknown>>): Partial<Record<TrackerStateTextField, string | null>>` — parameter MUST be `Partial<Record<TrackerStateTextField, unknown>>` (NOT `Record<string, unknown>`) so interfaces without index signatures such as `TrackerState` can be passed directly.

## CI Replay & Summary Token Estimate Clarifications

- **`src/engine/shared/text/chat-summary-entries.ts`**: When normalizing a stored `ChatSummaryEntry`, preserve `tokenEstimate` as `Math.round(value.tokenEstimate)` whenever `typeof value.tokenEstimate === "number" && Number.isFinite(value.tokenEstimate) && value.tokenEstimate >= 0`; only fall back to `estimateChatSummaryTokens(content)` when `value.tokenEstimate` is absent or invalid.
- **`src/engine/shared/macros/macro-engine.ts`**: `SUPPORTED_MACROS` is rendered directly in the Macros Reference modal (verified by replay snapshot tests) and must contain these exact 41 entries in order:
  - **Identity**: `{{user}}` ("Current user or persona name"), `{{userName}}` ("Alias for {{user}}"), `{{persona}}` ("Active persona description, personality, backstory, appearance, and scenario joined by new lines"), `{{char}}` ("Current character name"), `{{charName}}` ("Alias for {{char}}"), `{{characters}}` ("All character names, comma-separated")
  - **Character**: `{{description}}` ("Current character description"), `{{personality}}` ("Current character personality"), `{{backstory}}` ("Current character backstory"), `{{appearance}}` ("Current character appearance"), `{{scenario}}` ("Current character scenario"), `{{example}}` ("Current character example dialogue"), `{{charSysInfo}}` ("Current character system prompt"), `{{charPostHistory}}` ("Current character post-history instructions")
  - **Context**: `{{input}}` ("Most recent user message"), `{{model}}` ("Current model name"), `{{chatId}}` ("Current chat ID"), `{{agent::TYPE}}` ("Cached output for an agent or tracker type")
  - **Time**: `{{date}}` ("Current real date in YYYY-MM-DD format"), `{{time}}` ("Current real time in HH:MM format"), `{{datetime}} / {{isotime}}` ("Current ISO timestamp"), `{{weekday}}` ("Current weekday name")
  - **Random**: `{{random}}` ("Random number from 0 to 100"), `{{random:X:Y}}` ("Random number between X and Y"), `{{random::A::B::C}}` ("Randomly choose one of the provided options"), `{{random::A@2::B@0.5}}` ("Weighted random choice; weights are relative and may be decimals"), `{{roll:XdY}}` ("Dice roll total such as 2d6")
  - **Variables**: `{{getvar::name}}` ("Read a dynamic variable"), `{{setvar::name::value}}` ("Set a dynamic variable"), `{{addvar::name::value}}` ("Append to a dynamic variable"), `{{incvar::name}} / {{decvar::name}}` ("Increment or decrement a numeric variable"), `{{NAME}}` ("Resolve a preset variable named NAME")
  - **Formatting**: `{{newline}} / {{\n}}` ("Insert a literal newline"), `{{trim}}` ("Trim the final output"), `{{trimStart}} / {{trimEnd}}` ("Trim whitespace at one edge of the output"), `{{uppercase}}...{{/uppercase}}` ("Uppercase a wrapped block"), `{{lowercase}}...{{/lowercase}}` ("Lowercase a wrapped block"), `{{#if char == "Name"}}...{{else}}...{{/if}}` ("Conditional block; supports ==, !=, contains, and straight or typographic quotes"), `{{noop}}` ("No-op placeholder removed from output"), `{{// comment}}` ("Inline author comment removed from output"), `{{banned "text"}}` ("Accepted but currently stripped from output")
