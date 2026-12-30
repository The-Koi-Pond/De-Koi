# De-Koi Onboarding Flow

Step-by-step reference for getting a contributor or agent oriented, running De-Koi locally, and transitioning cleanly into real bugfixes or features.

## 1. Serve Local Developer Docs

Start the static developer docs server from the repo root:

```bash
pnpm docs:dev
```

Open `http://127.0.0.1:4174/` in a browser (or open `docs/developer/index.html` directly).

- **Never run `pnpm docs`**: it collides with pnpm/npm package documentation behavior and is intentionally absent from `package.json`.

## 2. Layered Repo Map

Explain ownership from top to bottom:

- `src/app` — React bootstrap, app providers (theme/extensions), desktop chrome, nav rail/sidebars, and startup sync.
- `src/features/shell` — Settings, connections management UI, Deki-senpai, discovery, plugins, imports, bot browser, onboarding, notifications, diagnostics, and music controls.
- `src/features/modes` — Concrete user modes (`conversation`, `roleplay`, `fanfic`, `trance`), shared mode UI (`shared/chat-ui`, `shared/scene-ui`), and lazy composition (`router`).
- `src/features/runtime` — Shared runtime UI (`generation`, `visuals`, `world-state`, `tracker`).
- `src/features/catalog` — Resource hooks, query keys, and library editors (`chats`, `characters`, `personas`, `sprites`, `lorebooks`, `presets`, `connections`, `agents`, `knowledge`, `regex-scripts`, `memory-maintenance`, `gallery`).
- `src/shared` — Generic UI components, frontend hooks, pure display helpers, shared UI stores, and `src/shared/api` runtime adapters.
- `src/engine` — React-free product rules, mode orchestration (`modes/{chat,roleplay,fanfic,trance}`), generation pipeline, and capability ports (`engine/capabilities`).
- `src-tauri` — Embedded Tauri host, hostable `de-koi-server` binary, HTTP server/dispatch, command implementations, and focused Rust crates (`core`, `security`, `storage`, `assets`, `llm`, `integrations`, `sidecar`).

## 3. Run, Check, And Remote-Runtime Commands

### Install & Desktop Dev

```bash
pnpm install
pnpm tauri dev
```

- Vite runs on strict port `1420`; free port `1420` first if another process is using it.
- Web shell only (no embedded Tauri host): `pnpm dev`
- Production frontend build: `pnpm build`
- Desktop bundle build: `pnpm tauri build`
- Linux WebKit fallbacks (if the window opens blank or glitches):
  - `WEBKIT_DISABLE_DMABUF_RENDERER=1 pnpm tauri dev`
  - `GDK_BACKEND=x11 WEBKIT_DISABLE_DMABUF_RENDERER=1 pnpm tauri dev`

### Remote Rust Runtime (`de-koi-server`)

Run the standalone Rust HTTP runtime on `http://127.0.0.1:8787`:

```bash
cargo run --manifest-path src-tauri/Cargo.toml --bin de-koi-server
curl http://127.0.0.1:8787/health
```

To point a desktop or browser client at it, open **Settings > Advanced > Remote Runtime URL** and set `http://127.0.0.1:8787`.

### Core Verification Commands

- TypeScript / UI / engine: `pnpm typecheck`
- Frontend bundling: `pnpm build`
- Unit tests: `pnpm test`
- Rust workspace: `cargo check --manifest-path src-tauri/Cargo.toml --workspace`
- Architecture & import guards: `pnpm check:architecture`
- Docs & skills: `pnpm check:docs`
- Full PR baseline (including unused-code check): `pnpm check`

## 4. First Manual Testing Checklist

Walk through these workflows with real or throwaway test data:

- **Settings, Connections & Providers**: Create a provider connection (or configure the Local Model sidecar), run Test Connection, list models, and confirm errors display clearly without leaking keys.
- **Conversation**: Select a connection, character, and persona; send a message, regenerate, swipe/branch, upload an attachment, and test summaries.
- **Roleplay**: Start a scene, test choices/sprites/backgrounds, fork or conclude a scene, and verify scene memory writes back cleanly.
- **Fanfic**: Submit a fic request, inspect or edit the outline, generate and revise a chapter, and export as HTML or Markdown.
- **Scripts (Trance)**: Start a session with a character guide, step through Progressive beat reveal, toggle Focus/Full script, and test the always-visible "I need out" exit control.
- **Deki-senpai**: Open Deki-senpai from the shell, pick a connection, ask a question about the app or library, and confirm read-only tools and dry-run approval cards behave as expected.
- **Imports & Exports**: Import a character card or lorebook, upload an avatar or background, and export a profile or entity cleanly.
- **Remote Runtime (optional)**: Start `de-koi-server`, set Remote Runtime URL to `http://127.0.0.1:8787`, and retest storage reads/writes, imports, connection tests, model listing, and streamed generation.

## 5. Bug Report Shape And Owner Mapping

When a manual pass hits a failure, capture it with this shape:

```text
Workflow:
Steps:
Expected:
Actual:
Mode or feature:
Data used:
Screenshot or console error:
```

Map the symptom to its real owner before opening code:

- **Layout, click handling, form state, or rendering** -> `src/features/<layer>/<package>` or `src/app/shell`
- **Prompt assembly, mode rules, state transitions, or replay** -> `src/engine/<layer>` or `src/engine/modes/<mode>`
- **Frontend IPC / remote HTTP call shaping or allowlist** -> `src/shared/api/*` and `src/shared/api/remote-runtime.ts`
- **Persistence, file safety, imports/exports, provider HTTP, sidecar, or `/api/invoke` dispatch** -> `src-tauri/src/commands/storage/*`, `src-tauri/src/http_dispatch.rs`, `src-tauri/src/http_server.rs`, or `src-tauri/crates/*`

## 6. Transition Into Fixing Mode

Once onboarding surfaces a concrete bug or feature request:

1. Stop onboarding and switch lanes.
2. Load `skills/de-koi-bugfix-discipline/SKILL.md` for diagnosis, cheapest repro loop, and root-cause repair.
3. Load `skills/de-koi-architecture-guard/SKILL.md` before edits affecting imports, shared APIs, runtime dispatch, or Rust capabilities.
4. Load `skills/de-koi-mode-separation/SKILL.md` if the change touches any mode or shared mode UI.
