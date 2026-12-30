---
name: de-koi-mode-separation
description: "Enforce strict ownership and isolation across De-Koi's sibling product modes (Conversation/Chat, Roleplay, Fanfic, and Trance/Scripts) while keeping shared lower layers neutral and preventing legacy Game mode reintroduction. Use before edits touching any mode UI, mode engine folder, mode router, or shared chat/scene UI."
---

# De-Koi Mode Separation

De-Koi ships four distinct product modes: **Conversation** (`chat`), **Roleplay** (`roleplay`), **Fanfic** (`fanfic`), and **Scripts** (`trance`). Each mode owns its own workflow, prompts, state transitions, and UI surface.

**Historical guard**: Game mode was removed in October 2026 and must not be reintroduced. Do not add new `game` mode routes, UI surfaces, engine orchestration, or mode-switch branches.

## Mode Owners

- **Conversation / Chat**: `src/engine/modes/chat` + `src/features/modes/conversation`
- **Roleplay**: `src/engine/modes/roleplay` + `src/features/modes/roleplay`
- **Fanfic**: `src/engine/modes/fanfic` + `src/features/modes/fanfic`
- **Scripts / Trance**: `src/engine/modes/trance` + `src/features/modes/trance`
- **Mode Router (composition only)**: `src/features/modes/router` — the sole React package allowed to lazy-compose concrete mode surfaces and render Home mode choices. It owns no mode business rules.

## Before Editing

1. Identify the single owning mode (or confirm the change belongs in a lower shared layer).
2. Read `references/mode-impact-map.md` to confirm what belongs inside that mode vs what is forbidden.
3. Check whether any touched shared file (`features/modes/shared/*`, `features/runtime/*`, `engine/shared/*`, `engine/generation-core/*`, `engine/generation/*`) is consumed by other modes.
4. Confirm you are not introducing cross-mode imports or mode-specific conditionals into neutral shared layers.

## Sharing Rules

- **Share lower-layer primitives only**: reusable UI widgets, neutral transcript readers, generation pipeline mechanics, visual overlays, and world-state/tracker plumbing belong in allowed lower layers (`engine/{contracts,shared,entities,repositories,generation-core,generation}`, `shared/components`, `features/modes/shared/{chat-ui,scene-ui}`, `features/runtime/{visuals,generation,world-state,tracker}`).
- **Never share mode semantics across siblings**: do not share prompt phrasing, turn/scene orchestration, autonomous scheduling, campaign/director logic, fic chapter/outline workflows, trance script pacing, or mode-specific memory semantics between sibling modes.
- **Cross-mode bridges stay narrow and data-driven**: flows like carrying a chat into Roleplay, drafting a Fanfic from a chat, or opening a Script from a chat must read neutral transcript helpers (such as `src/engine/shared/text/chat-transcript.ts` or `src/engine/shared/carry-on.ts`) and persisted chat metadata rather than importing a sibling mode's internals.
- **Use extension slots for mode-specific UI**: when `modes/shared/chat-ui` needs a mode-specific control (such as Roleplay's Coach or Flesh-it-out actions), pass render props or callbacks from the concrete mode instead of branching on mode internals inside shared UI.

## After Editing

1. Run `pnpm check:architecture` to verify `.dependency-cruiser.cjs` cross-mode and `modes/shared` isolation rules pass.
2. Run `pnpm typecheck` (and `pnpm build:runner` if shared generation or Fanfic runner paths changed).
3. Review every mode impacted by any shared-layer change and report the reviewed sibling modes explicitly.

## Rejection Rules

Reject and redesign any change that:

- Imports one concrete mode (`chat`/`conversation`, `roleplay`, `fanfic`, `trance`) from another concrete mode.
- Imports a concrete mode from `src/features/modes/shared/*`, `src/features/runtime/*`, or `src/features/catalog/*`.
- Moves mode-specific prompt logic, memory policy, or turn orchestration into `engine/generation-core`, `engine/shared`, or `modes/shared/chat-ui`.
- Copies a sibling mode's orchestration file instead of extracting a neutral primitive into a lower layer.
- Reintroduces removed Game mode code, UI toggles, or routes.

## References

- `references/mode-impact-map.md` — per-mode owners, responsibilities, forbidden responsibilities, allowed shared layers, and impact review questions.
