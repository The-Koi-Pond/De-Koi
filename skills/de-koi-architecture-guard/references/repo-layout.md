# De-Koi Repository Layout

Quick orientation map for architecture-sensitive edits. For interactive diagrams and deeper module guides, open:

- `docs/developer/architecture.html`
- `docs/developer/modules.html`
- `docs/developer/impact-areas.html`
- `docs/uml/Refactor`

## TypeScript Source Tree

- `src/app`: React bootstrap (`App.tsx`, `main.tsx`), app-wide `providers/` (theme, extensions), `shell/` (desktop chrome, sidebars, nav rail, panel composition, detail routes), and `startup/` (boot-only sync effects).
- `src/features/catalog`: Resource data, query keys, storage-facing types, and library/editor surfaces (`agents`, `characters`, `chat-presets`, `chats`, `connections`, `gallery`, `knowledge`, `library-folders`, `lorebooks`, `memory-maintenance`, `personas`, `presets`, `regex-scripts`, `sprites`).
- `src/features/runtime`: Shared runtime systems used by modes and shell (`generation`, `tracker`, `visuals`, `world-state`).
- `src/features/modes`: Concrete user modes (`conversation`, `roleplay`, `fanfic`, `trance`), shared mode UI (`shared/chat-ui`, `shared/scene-ui`), and the sole lazy mode composition point (`router`).
- `src/features/shell`: App-level panels, modals, settings, and tools (`bot-browser`, `connections`, `deki`, `diagnostics`, `discovery`, `imports`, `music`, `notifications`, `onboarding`, `plugins`, `settings`).
- `src/shared`: Frontend-only shared primitives (`components`, `hooks`, `lib`, `stores`, `types/generated`).
- `src/shared/api`: Typed wrappers for embedded Tauri commands and the configured hostable Rust HTTP runtime (`tauri-client.ts`, `remote-runtime.ts`, `storage-api.ts`, `llm-api.ts`, `deki-api.ts`, `import-api.ts`, `export-api.ts`, `profile-api.ts`, `image-generation-api.ts`, `visual-assets-api.ts`, `avatar-api.ts`, `tts-api.ts`, `music-api.ts`, `local-sidecar-api.ts`, `generation-runner-api.ts`, and focused feature wrappers).
- `src/engine`: React-free product engine and mode orchestration.
- `src/runner`: Hosted Node generation runner bundle (`vite.runner.config.ts`) supervised by `de-koi-server` for background chat replies, fanfic batching, and server-side autonomous polling.

## Engine Layers

Engine dependencies flow downward from concrete modes toward core contracts and capability ports:

1. `src/engine/contracts` and `src/engine/core` — domain types, Zod schemas, constants, IDs, clock, `Result`, and JSON primitives.
2. `src/engine/capabilities` — TypeScript port interfaces for storage, LLM, assets, voice, events, and integrations (no concrete implementations).
3. `src/engine/shared` — pure deterministic helpers reused across domains (text, transcripts, expressions, carry-on, sound cues, macros, tracker helpers, music metadata, voice-session state machine).
4. `src/engine/entities` — domain entity helpers and normalizers where entity-level invariants live.
5. `src/engine/repositories` — engine-side persistence abstractions over storage capability ports.
6. `src/engine/generation-core` — provider-neutral prompt assembly, lorebook scanning, regex transforms, context fitting, and LLM DTOs.
7. `src/engine/agents-runtime` — agent execution, tool wiring, knowledge routing, and memory pipeline behavior.
8. `src/engine/generation` — generation lifecycle, streaming orchestration, replay records, helper connection selection, story continuity, and prompt preview/review (plus `src/engine/deki` for the Deki-senpai entry contract).
9. `src/engine/modes/{chat,roleplay,fanfic,trance}` — mode-owned product rules and orchestration; sibling modes never import each other.

## Rust Layout (`src-tauri`)

- `src-tauri/src`: Tauri host bootstrap (`lib.rs`, `app.rs`, `state.rs`), hosted runner supervisor (`runner_supervisor.rs`), and the hostable server binary (`bin/de-koi-server.rs`).
- `src-tauri/src/commands/`: Command registration facades (`storage.rs`) and focused implementation modules under `commands/storage/` (`admin`, `agents`, `avatars`, `backgrounds`, `bot_browser/`, `canonical_memory`, `characters`, `chats`, `custom_tools`, `deki.rs` + `deki/`, `exports`, `fonts`, `game_state_snapshots`, `generation`, `http`, `images/`, `imports/`, `integrations/`, `knowledge`, `knowledge_edges`, `llm`, `media_uploads`, `profile/`, `prompts`, `sidecar`, `sprites`, `translation`).
- `src-tauri/src/http_server.rs` and `src-tauri/src/http_dispatch.rs`: Hostable HTTP routes (such as `/health`, `/api/invoke`, `/api/llm/stream`, `/api/deki/prompt/stream`, managed asset routes, and OAuth callbacks) and explicit JSON command dispatch reusing the same Rust implementations as Tauri desktop commands.
- `src-tauri/crates/`: Focused workspace capability crates:
  - `core` — shared IDs, path utilities, and error types.
  - `security` — path-safety policy, network policy, and redaction/sanitization guards.
  - `storage` — local JSON/record persistence and atomic writes.
  - `assets` — managed media, thumbnails, avatars, backgrounds, sprites, and voice notes.
  - `llm` — external provider transport, streaming, and model discovery.
  - `integrations` — music (Spotify/YouTube), TTS, translation, and external helper gateways.
  - `sidecar` — managed local `llama-server` process, GGUF downloads, embeddings, and `sidecar:local` connection support.

## Hostable Runtime Flow

```text
React feature / app edge
  -> binds engine/capabilities ports to src/shared/api wrappers
  -> src/shared/api/*
       -> tauri-client.ts
            |-- embedded Tauri desktop -> src-tauri/src/lib.rs -> commands/storage/* -> crates/*
            `-- remote runtime active  -> remote-runtime.ts (REMOTE_COMMANDS allowlist)
                                            -> http_server.rs (/api/invoke or SSE route)
                                            -> http_dispatch.rs -> commands/storage/* -> crates/*
```

- Desktop-only commands stay out of `REMOTE_COMMANDS` and must be listed explicitly in `NON_REMOTE_COMMANDS` inside `src-tauri/src/http_dispatch.rs`.
- `scripts/check-remote-runtime-dispatch.mjs` verifies parity across `src-tauri/src/lib.rs`, `src-tauri/src/http_dispatch.rs`, and `src/shared/api/remote-runtime.ts`.

## UI Feature Owners And Curated Entrypoints

Cross-package callers import only curated public entrypoints at a feature package root:

- `index.ts` — primary public API for hooks, components, and types used by higher layers or peers.
- `shell.ts` — app-shell lazy composition surface for panels, modals, detail routes, and top-level views.
- `query-keys.ts` — TanStack Query key ownership for catalog resources.
- `types.ts` — shared view-model and DTO types owned by the package.

Key UI owner examples:

- `catalog/chats`: chat records, messages, branches, swipes, memories, and query keys (rendering belongs in `modes/shared/chat-ui`).
- `catalog/characters`, `catalog/personas`, `catalog/sprites`: library hooks, editors, and shared sprite hooks/editors.
- `catalog/connections`, `catalog/lorebooks`, `catalog/presets`, `catalog/agents`, `catalog/knowledge`, `catalog/regex-scripts`, `catalog/memory-maintenance`: resource owners and reusable catalog editors.
- `runtime/generation`, `runtime/world-state`, `runtime/visuals`, `runtime/tracker`: shared generation hook (`useGenerate`), world-state store/bridge, visual overlays, and tracker UI.
- `modes/router`: `ModeSurface` and Home mode choices (the only React package allowed to compose concrete modes).
- `shell/*`: settings, connections management UI, Deki-senpai, discovery, plugins, imports, bot browser, onboarding, notifications, diagnostics, and music controls.
