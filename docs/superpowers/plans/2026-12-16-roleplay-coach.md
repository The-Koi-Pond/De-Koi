# Roleplay Scene Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Coach button in roleplays that shows one card of writing advice for the human, from one model call.

**Architecture:** A React-free engine service (`src/engine/modes/roleplay/coach`) loads what's on the page, asks one
structured model call for advice, and returns it. A shared API wrapper binds it to the runtime's storage and model.
The roleplay surface owns the card and the button; the shared message box only gains two generic slots so it never
imports roleplay code.

**Tech Stack:** TypeScript, React 19, zod, Vitest, existing `generateStructured` and `pickHelperConnection`.

**Spec:** `docs/superpowers/specs/2026-12-16-roleplay-coach-design.md`

## Global Constraints

- Engine code must not import React, Zustand, Tauri, feature code or concrete `src/shared/api` adapters.
- `src/features/modes/shared/**` must not import `src/features/modes/roleplay/**`.
- The coach never reads `metadata.roleplayCampaign` (no campaign spoilers).
- The card is never saved to the chat or sent to the character model.
- Advice never drafts the user's reply and never scolds about content; it aims for depth, not less heat.
- Model: Helper Models route `coach`, else the chat's own connection.
- No AI authorship in commit messages or branch names (AGENTS.md).

## Review Focus

1. A roleplay with no user messages yet: the coach should still answer (advise on how to open), not error.
2. A campaign chat: the prompt must not contain any campaign plan text.
3. A very long last user message or draft: the input is capped so the call doesn't blow the context.
4. The model returns junk or nothing: the card shows a plain error with Try again, and nothing is written anywhere.
5. Switching chats while a request is in flight: the old chat's advice must not appear on the new chat.

---

### Task 1: Coach source and prompt (engine, pure)

**Files:**

- Create: `src/engine/modes/roleplay/coach/coach-source.ts`
- Create: `src/engine/modes/roleplay/coach/coach-prompt.ts`
- Test: `src/engine/modes/roleplay/coach/coach-prompt.spec.ts`

**Interfaces:**

- Produces:
  - `interface CoachSource { chatId: string; chatConnectionId: string | null; personaName: string; personaDescription: string; characters: Array<{ name: string; description: string }>; transcript: Array<{ role: "user" | "assistant" | "narrator"; content: string }>; openThreads: string[] }`
  - `loadCoachSource(storage: StorageGateway, chatId: string): Promise<CoachSource>` — wraps
    `loadContinuityDirectorSource(storage, chatId, { transcriptLimit: 16 })`, adds card/persona descriptions
    (`data.description || row.description`, each capped at 600 chars), `openThreads` = the story items'
    `unresolvedHooks`, deduped, max 8. Never touches `chat.metadata`.
  - `interface CoachAdvice { verdict: "rut" | "good"; whatISee: string; askYourself: string; tieItBack: string | null; tryNext: string }`
  - `coachSystemPrompt(): string`
  - `coachUserPrompt(source: CoachSource, input: { draft: string; previous: CoachAdvice | null }): string`
  - `COACH_LIMITS = { transcriptChars: 9000, draftChars: 2000, messageChars: 1500 }`

- [ ] **Step 1: Write failing tests** in `coach-prompt.spec.ts`:
  - `marks the user's own turns` — user turns render as `YOU (Chai):`, others with the speaker role; output contains
    the persona name and each character name.
  - `reviews the draft when there is one` — with `draft: "I nod."` the prompt contains `UNSENT DRAFT` and `I nod.`;
    with `draft: ""` it contains `Review the user's latest sent reply` instead.
  - `asks for a different angle` — with `previous` set, the prompt contains `different angle` and the previous
    `tryNext` text.
  - `caps long text` — a 5000-char draft yields a prompt where the draft section is ≤ `COACH_LIMITS.draftChars` + 1;
    the transcript section keeps the newest messages when over `transcriptChars`.
  - `handles an empty scene` — empty transcript yields a prompt containing `The scene hasn't started`.
  - `system prompt rules` — `coachSystemPrompt()` contains `Never write the user's reply`, `depth, not less heat`, and
    `never lecture`.

- [ ] **Step 2: Run** `pnpm vitest run src/engine/modes/roleplay/coach/coach-prompt.spec.ts` — expect FAIL (module
      missing).

- [ ] **Step 3: Implement** both files. The system prompt asks for JSON matching `CoachAdvice`, each field one or two
      plain sentences, `tieItBack` only from the given cards, persona, threads or transcript (else null), `verdict: "good"`
      when the user's writing is already doing the work (then `whatISee` names what's working).

- [ ] **Step 4: Run** the spec — expect PASS.

- [ ] **Step 5: Commit** `git commit -m "Add roleplay coach source and prompt"` (paths only).

### Task 2: Coach service and route

**Files:**

- Create: `src/engine/modes/roleplay/coach/coach-service.ts`
- Modify: `src/engine/generation/model-routing.ts` (add `"coach"` to `MODEL_ROUTE_TASKS`, label `"Scene coach"`)
- Modify: `src/features/shell/connections/components/HelperModelsCard.tsx` (`TASK_SCOPE.coach`:
  `"The Coach button in Roleplay: advice on your own writing. Your replies stay on the chat's model."`)
- Test: `src/engine/modes/roleplay/coach/coach-service.spec.ts`

**Interfaces:**

- Consumes: Task 1's `loadCoachSource`, `coachSystemPrompt`, `coachUserPrompt`, `CoachAdvice`.
- Produces:
  - `class RoleplayCoachError extends Error { code: "chat_not_found" | "not_roleplay" | "connection_unavailable" | "invalid_output" | "model_failed" }`
  - `askRoleplayCoach(capabilities: { storage: StorageGateway; llm: LlmGateway }, input: { chatId: string; draft?: string; previous?: CoachAdvice | null }, signal?: AbortSignal): Promise<CoachAdvice>`

- [ ] **Step 1: Write failing tests** using a harness shaped like `world-tick-service.spec.ts` (storage fakes `get`,
      `listChatMessages`, `queryMemories`, `queryKnowledgeEdges`, app settings for routing):
  - `returns parsed advice` — llm returns valid JSON; result equals it with strings trimmed.
  - `uses the chat's connection when no route is set` — the llm request's `connectionId` is `"writer"`.
  - `never sends campaign plans` — chat metadata has `roleplayCampaign: { secret: "THE TWIST" }`; no request message
    contains `THE TWIST`.
  - `rejects non-roleplay chats` — `mode: "conversation"` rejects with code `not_roleplay`.
  - `junk output` — llm returns `"nope"` twice; rejects with code `invalid_output`; storage `update`/`create` never
    called.
  - `writes nothing` — on success, storage `create`, `update` and `createChatMessage` were never called.

- [ ] **Step 2: Run** `pnpm vitest run src/engine/modes/roleplay/coach` — expect FAIL.

- [ ] **Step 3: Implement** `askRoleplayCoach`: load the source (map "Chat not found"/mode errors to codes), pick the
      connection with `pickHelperConnection(storage, "coach", source chat, { chatId, job: "", missing: "Pick a connection
for this chat first.", gone: "The coach's connection was deleted." })`, call `generateStructured` with
      `taskName: "roleplay-coach"`, `parameters: { temperature: 0.8, max_tokens: 700 }`, `maxRepairAttempts: 1`, a lenient
      zod schema (`tieItBack` may be null or empty → null). Add the route and its card text.

- [ ] **Step 4: Run** the specs plus `pnpm typecheck` — expect PASS.

- [ ] **Step 5: Commit** `"Add roleplay coach service and helper route"`.

### Task 3: Runtime wrapper

**Files:**

- Create: `src/shared/api/roleplay-coach-api.ts`

**Interfaces:**

- Produces: `roleplayCoachApi.ask(chatId: string, input: { draft?: string; previous?: CoachAdvice | null }, signal?: AbortSignal): Promise<CoachAdvice>`, built like `roleplay-world-tick-api.ts` on `storageApi` and `llmApi`.

- [ ] **Step 1: Implement** the wrapper.
- [ ] **Step 2: Run** `pnpm check:architecture` — expect PASS.
- [ ] **Step 3: Commit** `"Add roleplay coach runtime wrapper"`.

### Task 4: Card, button and message-box slots

**Files:**

- Modify: `src/features/modes/shared/chat-ui/components/ChatInput.tsx` — two optional props:
  `aboveInput?: ReactNode` (rendered at the top of the container, above completions) and
  `renderInputAction?: (getDraft: () => string) => ReactNode` (rendered just before the send button).
- Create: `src/features/modes/roleplay/hooks/use-roleplay-coach.ts`
- Create: `src/features/modes/roleplay/components/RoleplayCoachCard.tsx`
- Modify: `src/features/modes/roleplay/components/ChatRoleplaySurface.tsx` — when `isRoleplay`, pass the card and
  the button through the new props.
- Test: `src/features/modes/roleplay/components/RoleplayCoachCard.spec.tsx`

**Interfaces:**

- Consumes: Task 3's `roleplayCoachApi.ask`; Task 1's `CoachAdvice` type.
- Produces:
  - `useRoleplayCoach(chatId: string | null): { state: { status: "idle" } | { status: "loading" } | { status: "ready"; advice: CoachAdvice } | { status: "error"; message: string }; ask(draft: string): void; another(): void; close(): void }` — `another` passes the current advice as `previous` and the last draft; results for a chat other than the current `chatId` are dropped; changing `chatId` resets to idle and aborts the in-flight call.
  - `RoleplayCoachCard({ state, onAnother, onRetry, onClose })` — renders nothing when idle. Ready: labelled rows
    "What I see", "Ask yourself", "Tie it back" (only when not null), "Try next"; a `good` verdict shows the title
    "Scene coach — this is working". Loading: "Reading the scene…". Error: the message and a "Try again" button.
  - `RoleplayCoachButton({ onClick, busy })` — icon button (lucide `GraduationCap`), `title`/`aria-label` "Coach",
    using the input's `CHAT_INPUT_ICON_BUTTON_*` classes.

- [ ] **Step 1: Write failing tests** in `RoleplayCoachCard.spec.tsx`:
  - `shows the four rows` — ready state renders the four labels and texts.
  - `hides Tie it back when null`.
  - `shows the good verdict title` for `verdict: "good"`.
  - `error shows Try again` and clicking it calls `onRetry`.
  - `renders nothing when idle`.
- [ ] **Step 2: Run** `pnpm vitest run src/features/modes/roleplay/components/RoleplayCoachCard.spec.tsx` — FAIL.
- [ ] **Step 3: Implement** the hook, card, button, ChatInput slots and surface wiring.
- [ ] **Step 4: Run** the spec, `pnpm typecheck`, `pnpm check:architecture`, `pnpm lint` — PASS.
- [ ] **Step 5: Commit** `"Add roleplay coach card and button"`.

### Task 5: Discovery and docs

**Files:**

- Modify: `src/features/shell/discovery/discovery-entries.json` (new entry `roleplay-scene-coach`, category matching
  the other roleplay entries, keywords: coach, tutor, writing help, roleplay tips, depth)
- Modify: `AGENTS.md` Current Map (one line for the coach paths)
- Run: `pnpm docs:readme-features`

- [ ] **Step 1: Edit** the entry and map line.
- [ ] **Step 2: Run** `pnpm docs:readme-features && pnpm check:discovery && pnpm check:docs` — PASS.
- [ ] **Step 3: Commit** `"Document the roleplay scene coach"`.
