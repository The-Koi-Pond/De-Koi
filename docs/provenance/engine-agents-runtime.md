# Engine Agents Runtime Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, prompt-construction, batching, retry, tool-calling, chunking, and routing contracts for the 6 files under `src/engine/agents-runtime/` (Tier B batch `TB-5a`).

## Scope (6 files)

### Group A — Agent Executor (1 large file)

1. `src/engine/agents-runtime/executor/agent-executor.ts`

### Group B — Debug, Avatar Replacer, Knowledge Retrieval/Router & Pipeline (5 files)

2. `src/engine/agents-runtime/debug.ts`
3. `src/engine/agents-runtime/strip-avatar-paths.ts`
4. `src/engine/agents-runtime/knowledge/knowledge-retrieval.ts`
5. `src/engine/agents-runtime/knowledge/knowledge-router.ts`
6. `src/engine/agents-runtime/pipeline/agent-pipeline.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the exact symbols documented below.
- Must pass all existing specs under `src/engine/agents-runtime/` (`agent-context-profile.spec.ts`, `agent-executor.illustrator.spec.ts`, `agent-pipeline.spec.ts`) plus `src/engine/agents-runtime/provenance-tb5a.golden.spec.ts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`, `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.

---

## Detailed File Specifications

### 1. `src/engine/agents-runtime/debug.ts`

- Export `type AgentRuntimeDebugEntry = Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }`.
- Export `interface AgentRuntimeDebugLogger { enabled: boolean; debug: (...args: unknown[]) => void; info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void; isLevelEnabled: (_level: string) => boolean; emit: (entry: AgentRuntimeDebugEntry) => void }`.
- Export `createAgentRuntimeDebug(context: AgentContext): AgentRuntimeDebugLogger`:
  - `enabled = context.debugMode === true`. When false, `debug/info/warn/error/emit` are no-ops and `isLevelEnabled` returns `false`.
  - Compacts values before console or `context.debugSink` dispatch: strings capped at `4_000` chars with `\n\n[debug output truncated before UI dispatch: N more characters]`; arrays capped at `24` items (`[debug output truncated before UI dispatch: N more items]`); objects capped at `48` keys (`__truncated: "N more keys"`); nesting depth capped at `4` (`"[debug output truncated before UI dispatch: nested value]"`).
  - `emit` compacts `args`, `results`, `toolCall.arguments`, and `toolResult.result`, sets `timestamp: entry.timestamp ?? Date.now()`, and forwards to `context.debugSink?.(...)`.

### 2. `src/engine/agents-runtime/strip-avatar-paths.ts`

- Export `stripAvatarPathsReplacer(key: string, value: unknown): unknown`: returns `key === "avatarPath" ? undefined : value`.

### 3. `src/engine/agents-runtime/executor/agent-executor.ts`

- Export `interface AgentExecConfig { id: string; type: string; name: string; phase: string; promptTemplate: string; connectionId: string | null; settings: Record<string, unknown>; toolContext?: AgentToolContext }`.
- Export `interface AgentToolContext { tools: LLMToolDefinition[]; executeToolCall: (call: LLMToolCall) => Promise<string> }`.
- Export `shouldRunAgentIndividually(config: Pick<AgentExecConfig, "type">): boolean`: returns `true` for `"expression"`, `"echo-chamber"`, `"illustrator"`, `"quest"`, `"lorebook-keeper"`.
- Export `executeAgent(config, context, provider, model, toolContext?)`:
  - Template: `config.promptTemplate || getDefaultAgentPrompt(config.type)`; if missing returns error result `"No prompt template configured"`.
  - Specialized prompt builders:
    - `"expression"`: compact system `<role>` + `<agents>` + `<available_sprites>` (marks `characterId === memory._personaId` with `" [active user persona]"`, uses `expressionChoices` else `expressions`) + user message with `<recent_context>` (up to 2 messages before latest assistant, 1200 chars each), `<latest_user_message>` (1200 chars), `<assistant_response>` (6000 chars).
    - `"echo-chamber"`: compact system `<role>` + `<agents>` + user message with `<recent_context_for_continuity>` (up to `min(contextSize ?? 6, 6)` messages, 1200 chars each), `<current_response speaker="...">` (6000 chars).
    - `"knowledge-retrieval"`: system `<role>` + `<agents>` + `buildAgentExtras` + user `<conversation_messages>` (up to `contextSize`, 2000 chars each).
    - `"music-dj"`: standard messages plus `<music_dj_constraints>` appended to system message if `context.memory._musicDjConstraints` exists (note: `buildAgentExtras` also includes `<music_dj_constraints>` for `"music-dj"`).
    - Standard agents: system `<role>` + `<lore>` (character/persona XML fields filtered by `loreFieldsForAgentTypes(agentTypes)`, including optional `<persona_stats>` and `<rpg_stats>`) + `<agents>` + `buildAgentExtras` (`<current_game_state>` with `compactQuestTrackerStateForAgentContext` + `stripAvatarPathsReplacer`, `<available_sprites>`, `<background_generation enabled="true">`, `<manual_illustration_request>` + `<user_illustration_guidance>`, `<visual_references>`, `<music_dj_constraints>`, `<existing_entries>`, `<chat_summary>`, `<source_material>`, `<entry_catalog>`, `<chunk_info>`, `<previous_extractions>`, `<connected_devices>`, `<previous_cyoa_choices>`).
  - Multi-turn history (`buildAgentMessages`): slices `recentMessages` to `contextSize` (`clamp(1..200, default DEFAULT_AGENT_CONTEXT_SIZE)`), strips HTML tags and slices to 2000 chars; for non-text agents appends `<committed_tracker_state>` JSON (using `stripAvatarPathsReplacer` and compacting quest progress when `"quest"` is in `contextAgentTypes`) to the last 3 assistant messages that have `gameState`; merges consecutive same-role messages with `"\n\n"`; appends final user message with `<assistant_response>` (raw trimmed for `"editor"`, HTML-stripped for others), `<pre_generation_injections>`, `<parallel_agent_results>`, `<agent_results>`, and terminal instruction `"Now return the requested format(s)."` (always appended for `"echo-chamber"` or when finalParts non-empty).
  - Options: `temperature` from finite `config.settings.temperature`; `maxTokens` normalized `[MIN_AGENT_MAX_TOKENS, MAX_AGENT_MAX_TOKENS]` default `DEFAULT_AGENT_MAX_TOKENS`, capped by `provider.maxTokensOverrideValue` when non-null; `stream: context.streaming !== false` (accumulates `onToken`); passes `reasoningEffort` string if set and `signal: context.signal`.
  - Tool loop (`toolContext.tools.length > 0`): up to `5` tool rounds; logs & emits redacted tool calls/results (`token|secret|password|api_key|authorization|cookie|credential` -> `[REDACTED]`, Bearer/key patterns scrubbed, truncated 400 chars); rethrows AbortError/cancellation, turns other tool errors into `{"error": "..."}` tool messages; if 5 rounds exhausted makes one final call without tools.
  - Empty response -> error `"${config.name} returned an empty response."`.
  - Response parsing: resolves `AgentResultType` from `config.settings.resultType` (if valid) else `AGENT_RESULT_TYPE_MAP[config.type] ?? "context_injection"`. Text-only types (`"context_injection"`, `"director_event"`, unless in `JSON_AGENTS`) strip leaked `<committed_tracker_state>` and `<assistant_response>` tags and return `{ text }`. JSON agents extract JSON (raw -> outer/inner markdown fence -> first `{...}`/`[...]`) and repair outside-string `//`/`/* */` comments, trailing commas, and `...` ellipses; fallback coercions for `"world-state"` (`worldStatePatchFromAgentData`) and `"echo-chamber"` (bullet/line `Name: reaction` -> `{ reactions }`).
  - Invalid-JSON retry: for JSON agents when parse fails and `!signal?.aborted`, retries ONCE with a strict-JSON user reminder message, accumulating `totalTokens`. If still invalid -> error `"${config.name} returned malformed JSON: <error>"`.
  - Manual Illustrator prompt repair: when `config.type === "illustrator"`, `context.memory._illustratorManualRequest === true`, not aborted, no parse error, and parsed data lacks usable `shouldGenerate` (truthy boolean/number/string across `shouldGenerate|should_generate|generateImage|generate_image|createImage|create_image|generate`) + non-empty prompt (`prompt|imagePrompt|image_prompt|positivePrompt|positive_prompt|promptText|prompt_text`), retries ONCE with a repair prompt and accepts the repaired response if it has a usable prompt (else keeps original parsed result).
- Export `executeAgentBatch(configs, context, provider, model)`:
  - Empty -> `[]`. Single -> `[executeAgent(...)]`.
  - Splits `shouldRunAgentIndividually` configs out and runs them via `executeAgent` in parallel with any remaining batch.
  - Batch system prompt wraps each task in `<agent_task id="${type}" name="${name}">` and requires `<result agent="${type}">...</result>` blocks; `batchContextSize = max(contextSizes)`, `temperature = min(finite temperatures)`, `batchMaxTokens = applyProviderMaxTokensOverride(min(sum(maxTokens), MAX_AGENT_MAX_TOKENS))`.
  - Extracts `<result agent="...">` blocks (case-insensitive, supports double/single/unquoted attributes, plus legacy `<result_TYPE>` / `<TYPE>` fallback); retries any missing or unparseable agent individually via `executeAgent`. On batch throw, returns error `AgentResult` for every config.

### 4. `src/engine/agents-runtime/knowledge/knowledge-retrieval.ts`

- Export `executeKnowledgeRetrieval(config, baseContext, provider, model, sourceMaterial): Promise<AgentResult>`:
  - Empty trimmed `sourceMaterial` -> immediate success `{ type: "context_injection", data: { text: "" }, tokensUsed: 0, durationMs: 0, success: true, error: null }`.
  - `contextBudget = (config.settings.sourceContextBudget as number) ?? 6000`, token estimate `Math.ceil(text.length / 4)`.
  - Single pass if `estimateTokens(trimmed) <= contextBudget`: calls `executeAgent` with `memory._sourceMaterial = trimmed`.
  - Multi-pass: splits on `\n\n+` into chunks up to `contextBudget` tokens; runs `executeAgent` per chunk with `_sourceMaterial`, `_chunkInfo: { current: i + 1, total }`, and on the last chunk `_previousExtractions` (excluding empty and `"No relevant information found."` extractions); sums `tokensUsed` & `durationMs`.
  - Consolidation safety: if `extractions.length === 0` -> `""`; if `extractions.length < chunks.length` -> joins all extractions with `"\n\n"`; if all chunks produced extractions -> checks whether EVERY content line (`length >= 12`) of every prior extraction appears (case-insensitive substring) in the last consolidated extraction. If yes, returns consolidated; if under-merged, deduplicates `[consolidated, ...priorExtractions]` and joins with `"\n\n"`.

### 5. `src/engine/agents-runtime/knowledge/knowledge-router.ts`

- Export `interface KnowledgeRouterCandidateOptions extends LorebookEmbeddingOptions { semanticTopK?: unknown; scanMessages?: ScanMessage[]; scanOptions?: Pick<ScanOptions, "gameState" | "activeCharacterIds" | "activeCharacterTags" | "generationTriggers" | "additionalMatchingSourceText" | "random">; activatedEntries?: LorebookEntry[]; keywordScanEntries?: LorebookEntry[] }`.
- Export `executeKnowledgeRouter(config, baseContext, provider, model, entries, options = {}): Promise<AgentResult>`:
  - Empty `entries` -> immediate success `{ type: "context_injection", data: { text: "" }, tokensUsed: 0, ... }`.
  - Prepares candidates: runs `scanForActivatedEntries(..., { scanDepth: 0, ignoreTiming: true })` (or uses `options.activatedEntries`), builds query from optional `chatSummary` + last 10 `recentMessages` + optional `JSON.stringify(gameState, stripAvatarPathsReplacer)`, calls `semanticShortlistLorebookEntries(entries, query, { topK: normalizePositiveInteger(semanticTopK ?? config.settings.semanticTopK, 40), localEmbedder, embeddingSource })`. Falls back to merged `[activated, keywordScan, entries]` on error or `null` shortlist; merges semantic matches + keyword activated entries (or `entries` if empty).
  - Caps candidates at `MAX_ROUTER_CANDIDATES = 400` (logging/emitting `knowledge-router-truncated`).
  - Builds XML `<entry id="..." name="..." keys="...">summary</entry>` catalog (first 3 keys; `description` if non-empty else first `240` chars (`60 * 4`) of `content`, else `"(no description)"`; XML-escaped), passes in `memory._routerCatalog` to `executeAgent`.
  - If `!result.success`, logs/emits error and returns `result`.
  - Parses `{"entryIds": [...]}` (tolerating markdown fences & surrounding prose), trims & deduplicates IDs, restricts lookup to `candidates` map, joins selected entries as `` `### ${entry.name}\n${entry.content}` `` separated by `"\n\n"` (or `""` if none selected).

### 6. `src/engine/agents-runtime/pipeline/agent-pipeline.ts`

- Export `interface ResolvedAgent extends AgentExecConfig { provider: BaseLLMProvider; model: string; maxParallelJobs: number; toolContext?: AgentToolContext; knowledgeSourceMaterial?: string; knowledgeRouterEntries?: LorebookEntry[]; knowledgeRouterOptions?: KnowledgeRouterCandidateOptions }`.
- Export `interface AgentInjection { agentType: string; agentName?: string; text: string }`.
- Export `type AgentResultCallback = (result: AgentResult) => void`.
- Export `createAgentPipeline(agents, baseContext, onResult?)`:
  - Returns `{ preGenerate(agentTypeFilter?), runParallel(), postGenerate(mainResponse, options?), get results() }`.
  - Groups agents in each phase (`"pre_generation"`, `"parallel"`, `"post_processing"`) by `(connectionId ?? "default", model, postProcessingDataAccessKey, clamp(maxParallelJobs, 1, 16))`.
  - `postProcessingDataAccessKey`: `"turn-data:off"` outside `post_processing`; else `"pre:${0|1}:parallel:${0|1}"` based on `settings.includePreGenInjections === true` and `settings.includeParallelResults === true`.
  - Splits individual agents (`shouldRunAgentIndividually || type === "knowledge-retrieval" || type === "knowledge-router" || Boolean(toolContext?.tools.length)`) into single-agent groups; round-robin splits pure batchable groups across `min(maxParallelJobs, agents.length)` chunks.
  - Runs different connections in parallel and enforces per-connection concurrency cap (`max(maxParallelJobs)` in that connection's groups).
  - Strips `preGenInjections` / `parallelResults` from context unless the post-processing agent/group opted into them via `settings.includePreGenInjections` / `settings.includeParallelResults`.
  - `executeGroup`: runs batchable agents via `executeAgentBatch` and individual agents via `executeKnowledgeRetrieval` / `executeKnowledgeRouter` / `executeAgent`; safely wraps `onResult` callbacks in try/catch; converts rejected groups into error `AgentResult`s per agent.
  - `preGenerate`: collects successful `"context_injection"` and `"director_event"` results with non-empty text into `AgentInjection[]` (preserving `agentName` from matching `ResolvedAgent`).
  - `postGenerate`: merges `mainResponse`, `options.signal ?? baseContext.signal`, `options.preGenInjections ?? preGenerationInjections`, `options.parallelResults ?? parallelPhaseResults`, and optional `agentTypeFilter`.

## Export Hygiene Clarification

- `src/engine/agents-runtime/debug.ts`: keep `AgentRuntimeDebugEntry` internal (not exported) to satisfy `knip`.
