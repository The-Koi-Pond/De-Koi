# Mode Impact Map

Use this map to verify mode boundaries before editing concrete modes or shared lower layers.

> Note: Game mode was removed in October 2026 and must not be reintroduced. Legacy `game` patterns remain in `.dependency-cruiser.cjs` strictly as regression guards.

## Concrete Mode Owners

### Conversation (Chat)

- **Owner paths**: `src/engine/modes/chat`, `src/features/modes/conversation`
- **Owns**:
  - Texting-style one-on-one and group conversation surfaces, recent chat cards, and per-character bubble styles.
  - Autonomous messaging schedules, unprompted photos, voice notes, voice call port/session binding, delivery tags, and conversation summaries.
  - Conversation-specific character commands (`[spotify: ...]`, `[scene: ...]` trigger handoff via neutral contracts) and echo chamber / connection gate UI.
- **Forbidden**:
  - Importing `roleplay`, `fanfic`, or `trance` engine/UI modules.
  - Owning Roleplay scene lifecycle, campaigns, Continuity Director, encounters, Fanfic chapter layout, or Trance script playback.

### Roleplay

- **Owner paths**: `src/engine/modes/roleplay`, `src/features/modes/roleplay`
- **Owns**:
  - Roleplay scenes (planning, creation, conclusion, forking, reopening, origin pointers), starter staging, and scene background switching.
  - Campaigns (build, context projection, background tick runner, state rollback, swipe rejection), Continuity Director, World Tick ("Let time pass"), Coach, Flesh-it-out, and Combat Encounters.
  - Roleplay HUD panels, CYOA choices, scene sound, Roleplay tracker UI, and Roleplay sprite/visual-novel presentation.
- **Forbidden**:
  - Importing `chat`/`conversation`, `fanfic`, or `trance` engine/UI modules.
  - Owning Conversation autonomous schedules, texting voice notes, Fanfic outline/chapter rules, or Trance script controls.

### Fanfic

- **Owner paths**: `src/engine/modes/fanfic`, `src/features/modes/fanfic`
- **Owns**:
  - AO3-style fic requests, canon lookup/drafting from chats, living outlines, chapter layout (`chapter-refs.ts`), extra side chains (`N.x`), per-version history, and unfinished chapter recovery.
  - Automatic chapter polish, continuity/voice review passes, AO3-style chapter comment threads, "Write all remaining" batching (`batch.ts`), story ledger, fic-to-chat continuation/branching, linked chat tracking, and HTML/Markdown export.
- **Forbidden**:
  - Importing `chat`/`conversation`, `roleplay`, or `trance` engine/UI modules.
  - Pulling shared chat transcript UI (`modes/shared/chat-ui`) into Fanfic's reader/request flows or leaking Fanfic prompt/chapter rules into shared generation-core.

### Scripts (Trance)

- **Owner paths**: `src/engine/modes/trance`, `src/features/modes/trance`
- **Owns**:
  - Three direct-to-you script styles (Scene, Unwind, Trance), request normalization, quick start, "Help me choose" pitches, single-call script generation, and beat/legacy-phase parsing.
  - Progressive beat reveal player, Full script/Focus toggles, animated backdrop, offline Web Audio ambience, optional read-along TTS (skipping stage cues), shareable `.trance.json` import/export, always-visible "I need out" exit control, and after-check.
- **Forbidden**:
  - Importing `chat`/`conversation`, `roleplay`, or `fanfic` engine/UI modules.
  - Adding hidden agents, chat-style message lists, memory recall, or sibling mode orchestration.

## Allowed Shared Lower Layers

When multiple modes genuinely need the same primitive, place only the mode-neutral capability in one of these layers:

- **Engine lower layers**:
  - `src/engine/contracts` — shared schemas, metadata types, and constants.
  - `src/engine/shared` — pure deterministic helpers (`text/chat-transcript.ts`, `carry-on.ts`, `sound-cues.ts`, `expressions/detect-expression.ts`, `until-aborted.ts`, `voice-session/`, macros).
  - `src/engine/entities` and `src/engine/repositories` — neutral domain entity helpers and storage port abstractions.
  - `src/engine/generation-core` — provider-neutral prompt assembly primitives, lorebook scanning, regex transforms, and LLM DTOs.
  - `src/engine/generation` — generation lifecycle, streaming, replay, helper connection picker, and prompt preview/review.
- **Shared frontend primitives**:
  - `src/shared/components` (plus `src/shared/{hooks,lib,stores}`) — generic UI atoms, modals, and non-mode helpers.
- **Shared mode UI**:
  - `src/features/modes/shared/chat-ui` — shared transcript, input (with render slots), setup wizard, overlays, prompt peek, swipes, and read-aloud hooks (`use-message-speech.ts`). Must never import concrete modes.
  - `src/features/modes/shared/scene-ui` — shared scene bars, concluded-scene card, and origin banner used by Conversation and Roleplay. Must never import concrete modes.
- **Shared runtime UI**:
  - `src/features/runtime/visuals` — sprites, pinned images, weather effects, and visual display modes.
  - `src/features/runtime/generation` — `useGenerate` and runner reattach hooks.
  - `src/features/runtime/world-state` and `src/features/runtime/tracker` — world-state store, snapshot bridge, and tracker panels.
- **Router exception**:
  - `src/features/modes/router` composes lazy mode surfaces and Home choices only; never add mode business logic here.

## Impact Report Questions

Answer these before and after any mode or shared-mode edit:

1. Which single mode owns the behavior being changed?
2. Does the diff touch any shared lower layer (`modes/shared/*`, `features/runtime/*`, `engine/shared/*`, `engine/generation*`, `engine/contracts`)?
3. If a shared layer changed, how does each consuming mode behave (Conversation, Roleplay, Fanfic, Trance), and were unaffected modes kept untouched?
4. Are any new mode-specific flags or branches leaking into shared components instead of using props/slots or mode-owned wrappers?
5. Do `pnpm check:architecture` and `pnpm typecheck` confirm zero cross-mode or upward-layer imports?
