# Developer Documentation and Technical Guides — Content & Verification Contract

Clean-room specification for replacing the 12 legacy documentation files in `docs/`:

Static developer portal (`docs/developer/`):

1. `docs/developer/docs.css`
2. `docs/developer/shared.js`
3. `docs/developer/index.html`
4. `docs/developer/getting-started.html`
5. `docs/developer/run-build.html`
6. `docs/developer/architecture.html`
7. `docs/developer/modules.html`
8. `docs/developer/extensions.html`
9. `docs/developer/impact-areas.html`

Standalone technical guides (`docs/`): 10. `docs/card-css-theming-guide.md` 11. `docs/profile-export-format-v2.md` 12. `docs/token-budget-estimates.md`

Every file must be freshly authored in clear, plain, up-to-date De-Koi prose (no AI attribution, no references to a "refactor branch", and accurate to the current `main` tree).

---

## 1. Automated Verification Contract (`scripts/check-docs.mjs`)

All 9 files in `docs/developer/` MUST satisfy every check enforced by `pnpm check:docs`:

1. **Required files:** All 7 HTML files (`index.html`, `getting-started.html`, `run-build.html`, `architecture.html`, `modules.html`, `extensions.html`, `impact-areas.html`), `docs.css`, and `shared.js` must exist.
2. **Navigation links on every HTML page:** Each of the 7 HTML pages must include `href="..."` links to all 7 sibling pages:
   - `./index.html`
   - `./getting-started.html`
   - `./run-build.html`
   - `./architecture.html`
   - `./modules.html`
   - `./extensions.html`
   - `./impact-areas.html`
     Mark the active page with `aria-current="page"`.
3. **Resolvable local assets:** Every non-HTTP/non-hash/non-mailto `href` and `src` in the HTML files must resolve to an existing file on disk (including `./docs.css`, `./shared.js`, `./samples/extensions/soft-reading-mode.css`, and `./samples/extensions/local-ui-memory.json`).
4. **Mermaid diagrams:** Across all 7 HTML pages combined, there must be **at least 6** elements matching `class="mermaid"` (recommended: 10+ across `index`, `getting-started`, `run-build`, `architecture`, `modules`, `impact-areas`).
5. **Required commands in `docs/developer/run-build.html`:** Must contain the exact strings:
   - `pnpm install`
   - `pnpm tauri dev`
   - `pnpm tauri build`
   - `pnpm docs:dev`
6. **Forbidden stale guidance (must NOT appear anywhere in `docs/developer/*.html`):**
   - `This repository is an active refactor branch.`
   - `Use the \`refactor\` branch copy of this documentation`
   - `Pre-Alpha Platform Builds</strong> from GitHub Actions on the\n          <code>refactor</code> branch`
   - `Engine --> API`
   - `Final-shape Tauri command wrappers live here once real commands exist.`
7. **Formatting & line endings:** All files must pass `pnpm format:check` (Prettier) and `pnpm check:line-endings` (LF).

---

## 2. Static Portal Assets (`docs/developer/docs.css` & `docs/developer/shared.js`)

### 2.1 `docs/developer/docs.css`

- Clean, readable light-mode documentation stylesheet with sticky left sidebar (`220px–280px`) and main content column (`max-width: ~1120px`), collapsing into a stacked top nav below `820px`.
- Warm paper / pond-sage palette (off-white surface, muted slate/ink text, deep teal accent, soft amber callout box, dark code block container).
- Styled elements: `.shell`, `.sidebar`, `.brand`, `.nav` (with `aria-current="page"` highlight), `.content`, `.eyebrow`, `.lead`, `.grid` (responsive card grid), `.panel`, `.callout`, `code`/`kbd`, `pre`, `pre.mermaid` (light bordered container), `table`/`th`/`td`, and `.footer`.

### 2.2 `docs/developer/shared.js`

- ES module importing Mermaid v10 from jsDelivr (`https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.esm.min.mjs`).
- Initializes Mermaid with `startOnLoad: true`, `securityLevel: "strict"`, `theme: "base"`, and light theme variables matching `docs.css` (surface background, teal borders/primary fills, dark ink text, muted line color).

---

## 3. Developer Portal HTML Pages (`docs/developer/*.html`)

All 7 pages share the same accessible HTML5 layout: `<link rel="stylesheet" href="./docs.css" />`, `.shell` containing `<aside class="sidebar">` (brand + 7-link `<nav aria-label="Documentation">`), `<main class="content">`, and `<script type="module" src="./shared.js"></script>`.

### 3.1 `docs/developer/index.html` — Overview

- Introduces De-Koi as a Tauri v2 desktop app paired with a hostable Rust HTTP runtime (`de-koi-server`) and hosted Node generation runner (`src/runner`).
- Explains the 3 core ownership planes: React UI (`src/app`, `src/features`, `src/shared`), React-free TypeScript product engine (`src/engine`), and privileged Rust capabilities (`src-tauri`).
- Card grid linking to all 6 sub-pages (`getting-started`, `run-build`, `architecture`, `modules`, `impact-areas`, `extensions`).
- Current tech stack summary table (React 19 / TS 5 / Vite 7 / Tailwind 4 / lucide-react / sonner / DOMPurify; TanStack Query / Zustand; React-free engine / Zod / `src/runner`; Tauri 2 / Rust / Axum / tower-http / reqwest-rustls / tokio / serde / image / zip / pdf-extract).
- Architecture highlights: shell/feature split, engine split, standalone Deki-senpai path (`features/shell/deki` → `engine/deki` → `shared/api/deki-api` → Rust `deki_prompt`), and native capability crates backing both embedded Tauri and hostable HTTP dispatch.
- Core shape Mermaid flowchart showing `UI --> API`, `UI --> Engine`, `Engine --> Ports`, `API --> Commands`, `Commands --> Crates`, and `Ports -. implemented by .-> API` (never `Engine --> API`).
- Guiding principles: one owner per behavior, mode separation (conversation/roleplay/fanfic/trance), explicit public imports, and root-cause fixes.
- Footer noting static file viewing and `pnpm docs:dev`.

### 3.2 `docs/developer/getting-started.html` — Getting Started

- Onboarding workflow for coding agents and developers:
  1. Start docs via `pnpm docs:dev` (`http://127.0.0.1:4174/`).
  2. Tour the layered repository structure.
  3. Install & run (`pnpm install`, `pnpm tauri dev`, and `de-koi-server` when testing remote runtime).
  4. Walk through manual testing paths.
  5. Move into root-cause bug fixing only once a concrete bug or feature request exists.
- Mermaid repo tour diagram (`User → UI → Engine/API → Ports/Rust → Data`) + table covering `src/app`, `src/features`, `src/engine`, `src/engine/capabilities`, `src/shared/api`, and `src-tauri`.
- Manual testing checklist cards for: Chat, Roleplay, Fanfic & Trance, Deki-senpai, Settings & Imports, and Remote Runtime (`http://127.0.0.1:8787` via Settings > Advanced > Remote Runtime URL).
- Bug capture template (`Workflow`, `Steps`, `Expected`, `Actual`, `Mode or feature`, `Data used`, `Screenshot or console error`).
- Bug-fixing flow Mermaid diagram + reference to `skills/de-koi-getting-started/SKILL.md`.

### 3.3 `docs/developer/run-build.html` — Run and Build

- Prerequisites table (Node.js & pnpm, Rust stable toolchain, OS Tauri prerequisites) + Arch/CachyOS `pacman` setup command.
- Core commands (all 4 required strings present): `pnpm install`, `pnpm tauri dev` (note strict Vite port `1420`), `pnpm dev` (web shell only), `pnpm build`, `pnpm tauri build` (`productName` / window title `De-Koi`), `pnpm docs:dev` (`http://127.0.0.1:4174/`, noting not to use `pnpm docs`).
- Linux WebKit rendering fallbacks (`WEBKIT_DISABLE_DMABUF_RENDERER=1`, `GDK_BACKEND=x11`, and Firefox + `de-koi-server` fallback).
- Tauri performance monitoring section covering CrabNebula DevTools (`devtools` feature enabled in dev), WebView Performance panel, span-to-owner table (`ipc::request::run`, `ipc::request::deserialize_arg`, `ipc::request::respond` / `wry::eval`, long WebView frame tasks), and recommended profiling passes.
- Manual Pre-Alpha Platform Builds section (dispatched from `main`, unsigned pre-releases with `make_latest=false`, throwaway data warning) with tables for Desktop/Server targets (Windows x64, macOS excluded, Linux x64, Raspberry Pi bare-metal ARM64 via `scripts/pi-bare-metal-package.sh` / `scripts/pi-bare-metal-update.sh`) and Mobile targets (Android arm64 debug APK `com.de_koi.prealpha`, iOS deferred).
- Hostable Remote Rust Runtime section (`cargo run --manifest-path src-tauri/Cargo.toml --bin de-koi-server`, default `http://127.0.0.1:8787`, `/health`, `/api/sidecar/v1/embeddings`, Managed Local Sidecar status for `sidecar:local`, env vars `DE_KOI_SERVER_ADDR`, `DE_KOI_DATA_DIR`, `LOG_PRESET=prompt-connections`, `LOG_DISABLE_REQUEST_LOGGING=true`, `DE_KOI_RUNNER_SCRIPT` autonomous runner, non-loopback fail-closed access controls `BASIC_AUTH_USER`/`BASIC_AUTH_PASS`/`IP_ALLOWLIST`/`ALLOW_UNAUTHENTICATED_PRIVATE_NETWORK`/`CORS_ORIGINS`/`CSRF_TRUSTED_ORIGINS`, and shared API HTTP pipeline callout).
- Docker & Docker Compose section (`docker compose up --build`, `de-koi-server-data` volume vs throwaway `DE_KOI_HOST_DATA_DIR`, `/data/data` layout, `127.0.0.1` default binding, direct `docker build`/`docker run`).
- Verification commands table (`pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm test:prompt-snapshots:update`, `pnpm test:ui`, `pnpm test:ui:run`, `cargo check --manifest-path src-tauri/Cargo.toml --workspace`, `pnpm check:docs`, `pnpm check`).
- Mermaid sequence diagram illustrating `pnpm tauri dev`, Vite `:1420`, Rust Tauri host, optional `de-koi-server`, and React webview.

### 3.4 `docs/developer/architecture.html` — Architecture

- Explains physical feature layering (`shell -> modes -> runtime -> catalog`) enforced by `.dependency-cruiser.cjs`.
- High-level Source Shape Mermaid flowchart across `src/app`, `src/features`, `src/shared`, `src/engine`, and `src-tauri` (no `Engine --> API`).
- Feature Dependency Direction Mermaid diagram + layer ownership table (`catalog`, `runtime`, `modes`, `shell`).
- Public Entrypoints & Private Folders table (`index.ts`, `shell.ts`, `query-keys.ts`, `types.ts`, private folders `components`/`hooks`/`stores`/`state`/`lib`/`api`/`encounter`, `features/modes/router/shell.ts`, `features/modes/shared/scene-ui/`).
- Feature Owners table covering catalog packages (`chats`, `characters`, `personas`, `sprites`, `connections`, `agents`/`gallery`/`knowledge`/`lorebooks`/`presets`/`chat-presets`), runtime packages (`generation`, `world-state`, `visuals`, `tracker`), mode packages (`shared/chat-ui`, `conversation`, `roleplay`, `fanfic`, `trance`, `router`), and `features/shell/*`.
- Mode Boundary Mermaid diagram + table (`engine/modes/{chat,roleplay,fanfic,trance}` and `features/modes/router`).
- Engine Layers Mermaid diagram + table (`contracts`, `core`, `capabilities`, `shared`, `generation-core`, `agents-runtime`, `generation`, `deki`, `modes`).
- Runtime & Rust Boundary Mermaid diagram + table (frontend `src/shared/api` adapters, Tauri host `lib.rs`/`app.rs`/`state.rs`, hostable runtime `de-koi-server`/`http_server.rs`/`http_dispatch.rs`/`runner_supervisor.rs`/`src/runner/*`, `commands/storage.rs` facades, `commands/storage/*` implementations, and `src-tauri/crates/*`).
- Dependency Guard summary table (no cycles, shared lower, engine framework/host-independent, downward feature layers, concrete mode isolation, shared mode UI below concrete modes, private feature internals).
- Runtime Host Scope prose + Mermaid diagram (embedded Tauri vs `remote-runtime.ts` → `de-koi-server`).
- Checklist for adding or moving code (`pnpm check:architecture`, `pnpm check:docs`).

### 3.5 `docs/developer/modules.html` — Modules

- Top-level source folders table (`src/app`, `src/features`, `src/shared`, `src/engine`, `src-tauri`).
- Detailed Feature Modules table listing every catalog, runtime, mode, and shell package with its purpose and primary dependencies.
- App & Shared Modules table (`src/app/{shell,providers,startup}`, `src/shared/{components,hooks,lib,stores,types/generated}`).
- Engine Modules table (`contracts`, `core`, `capabilities`, `shared`, `generation-core`, `agents-runtime`, `generation`, `deki`, `modes/{chat,roleplay,fanfic,trance}`, plus `src/runner`).
- Rust Modules Mermaid diagram (`src-tauri/src` host & server → `commands` → crates `core`, `security`, `storage`, `assets`, `llm`, `integrations`, `sidecar`).
- Shared API Modules table summarizing all key adapters in `src/shared/api`.
- Rust Command Modules table grouping `src-tauri/src/commands/storage/*` by capability area (`admin`/`agents`/`custom_tools`, `bot_browser`/`game_state_snapshots`, `characters`/`chats`/`prompts`/`knowledge`, media/assets, `exports`/`imports`/`profile`, `generation`/`llm`/`http`/`sidecar`/`translation`, `integrations`, `deki`).

### 3.6 `docs/developer/extensions.html` — Extension Developer Guide

- Explains local CSS/JS extensions imported under Settings > Extensions and the public `marinara` runtime object.
- Import formats table (`.css`, `.js`, `.json`) including device-local activation and fingerprint rules (JS installs disabled; profile/remote imports never auto-activate).
- Package Manifest section (`manifestVersion: 1`, `id`, `name`, `description`, `version`, `compatibility.deKoi` semver range, `permissions`, `ui.slots`, `entrypoints`) with JSON example and security callout (trusted page-level code; manifest permissions scope `marinara` helpers, not a browser sandbox; activation invalidates on code/style/identity/version/permission change).
- Runtime API section documenting permission-gated helper groups (`ui:styles` → `addStyle`, `runtime:dom` → DOM/timer/observer/cleanup helpers, `storage:plugin-memory` → `storage`) and complete `marinara` API table (`extensionId`, `extensionName`, `addStyle`, `addElement`, `storage`, `on`, `setInterval`/`setTimeout`, `observe`, `onCleanup`).
- Storage Scope section detailing `plugin-memory` namespace enforcement (`<extensionId>:<encoded key>`), retain-vs-purge on uninstall, exact-match reconnection requirements, and a short JS usage example.
- Cleanup guidance (`onCleanup` vs automatic runtime teardown).
- Downloadable sample cards linking to `./samples/extensions/soft-reading-mode.css` and `./samples/extensions/local-ui-memory.json`.
- Security expectations list + Customization Recovery (`?safe-mode=customizations`, sandboxed theme preview) and Managed Fonts (embedded folder vs remote runtime validated TTF/OTF/WOFF/WOFF2 upload up to 10 MiB).
- Footer pointing to `src/app/providers/extension-runtime.ts`, `src/app/providers/extension-storage-api.ts`, and Settings > Extensions.

### 3.7 `docs/developer/impact-areas.html` — Impact Areas

- Impact Brief template (`Owner`, `Behavior changed`, `Expected impact area`, `Dependent callers`, `Affected modes`, `Rust/TS boundary touched`, `Checks planned`).
- Seven domain impact sections, each with a Mermaid flowchart + Touching/Review/Verify table:
  1. Chat & Generation
  2. Roleplay
  3. Fanfic & Trance
  4. Deki-senpai
  5. Storage, Imports, & Assets
  6. Provider & Integration Transport
  7. Hostable Rust Runtime (also includes Decision row on keeping non-equivalent native features desktop-only)
- Shared Change Risk card grid covering `engine/contracts`, `engine/generation-core`, `src/shared/api`, Hostable runtime, `engine/deki`, and `src/shared/components`.

---

## 4. Standalone Technical Guides (`docs/*.md`)

### 4.1 `docs/card-css-theming-guide.md`

Accurate user/creator guide for De-Koi's Character Card CSS support:

- **Quick Start:** Embedding `<style>` in Creator Notes (Character Editor > Advanced); note that `mari-` class prefixes are preserved for compatibility with Marinara cards.
- **How It Works:** Extracts `<style>` blocks, sanitizes, scopes to chat area, injects; documents **Chat Settings > Card Theming** modes (**Disabled**, **Exclusive**, **Chat**).
- **Mode-Specific CSS (`@chat-mode`):** `@chat-mode roleplay { ... }` and `@chat-mode conversation { ... }`; rules outside blocks apply globally; `@media` works inside blocks; legacy `@chat-mode game` blocks from Marinara cards are ignored because De-Koi has no Game mode.
- **Roleplay Mode Selectors:** `[data-card-css]`, `:root`/`body` (auto-rewritten to scope), custom classes from regex HTML, `.mari-message`, `.mari-message-narrator`, `.mari-message-assistant`, `.mari-message-user`, `[data-grouped]`.
- **Conversation Mode Selectors:** `[data-card-css]`, `.mari-message-body`, `.mari-message-meta`, `.mari-message-name`, `.mari-message-timestamp`, `.mari-message-content`, `.mari-message-avatar` / `.mari-message-avatar > div`, `p`, `span`, `.mari-typing-indicator`, `[data-grouped]`. Include a concise bubble styling example.
- **Typing Indicator:** In-bubble (regeneration) vs standalone row; selectors `.mari-typing-indicator`, `.mari-typing-dots` (`.mari-typing-dots span`), `.mari-typing-text`; `data-typing-name` attribute for `content: attr(data-typing-name)`; scoping distinction `[data-card-css].mari-typing-indicator` (no space) vs descendants (with space); Exclusive-mode group chat split (characters with typing CSS get their own alphabetically sorted rows).
- **Avatar & Editing/Multi-Paragraph Notes:** Reshaping `.mari-message-avatar > div` (`40px` circle default), pairing with Colors tab **Conversation Avatar** setting (emoji/sprite/gallery/hide, Conversation mode only); card CSS disabled during message edit; multi-paragraph replies wrap inside a single `.mari-message-body`.
- **Sanitizer Restrictions Table:** External `url(https://...)` blocked (only safe `url(data:...)`), `@font-face` external URLs stripped (base64 font `data:` URIs allowed with `font/*`, `application/font*`, `application/x-font*` and namespaced `mc-font-*` family rewriting), `@import` blocked, `:has()` blocked, `content` strips `<`/`>` and caps at 200 chars while permitting `attr()`/`counter()`, `position: fixed` rewritten to `position: absolute`, `!important` stripped, app theme tokens (`--background`, `--primary`, etc.) stripped.
- **Exclusive vs Chat Scope Guidance**, **Practical Creator Tips** (9 concise tips covering Exclusive-first, `@chat-mode`, light/dark `rgba()`, subtle animations, documented selectors, mobile `@media`, layering, typing state, avatar), **AI Assistant Prompt Template** for generating compliant card CSS + testing checklist, and a **Complete Multi-Mode Example**.

### 4.2 `docs/profile-export-format-v2.md`

Concise contract specification for De-Koi's Profile Export Format v2:

- Explains that plain JSON profile export stays on backward-compatible v1 while Profile ZIP uses v2 (manifest + chunked JSONL record files) across Settings, the Tauri command, and remote HTTP download; v2 import auto-detects v2 ZIPs while preserving v1 JSON/ZIP support, preflights/validates before mutation, stages managed assets, and commits through the rollback-aware storage transaction.
- Archive layout diagram (`manifest.json`, `tables/<tableName>/000001.jsonl`, `assets/index.json`).
- Manifest fields (`type: "marinara_profile"`, `version: 2`, `exportedAt`, `appVersion`, `tables`, `assets`, `compatibility`) and table descriptor fields (`name`, `recordCount`, `files`, `bytes`, `schemaVersion`, `destructiveImportMode`).
- JSONL chunking expectations (deterministic sorted filenames; first chunking targets `messages`, `chats`, `chat-memory`, `conversation-notes`, `gallery`, and future bulky media metadata; small tables may use a single chunk).
- Importer requirements (preserve v1 `marinara-profile.json`, preflight manifest, display counts and destructive scope before commit, normalize through existing storage/import boundary, report chunk failures with table + filename, avoid partial destructive writes).
- Unpacked folder import note (same preflight/commit rules when a folder contains a valid root `manifest.json`; currently remains future work while active transport accepts v2 ZIP packages) and Out of Scope summary.

### 4.3 `docs/token-budget-estimates.md`

Design record for De-Koi's token estimation strategy:

- States that De-Koi currently uses a deterministic heuristic (~4 UTF-16 characters per token) in prompt-budget paths (lorebook injection, knowledge retrieval, agent load costs).
- Documents the decision not to bundle tokenizer-backed estimators yet (inconsistent portable local assets across newer GPT/Claude/Gemini families, false precision from pretending one tokenizer fits all, app size / offline distribution cost, requirement to stay React-free and provider-independent in `src/engine`).
- Lists requirements for future provider-aware tokenizer support (design note only):
  - Provider/model-family awareness across OpenAI, Anthropic, Gemini, Mistral, Cohere, OpenRouter, NanoGPT, xAI, custom OpenAI-compatible, and local sidecar connections.
  - Asset provenance checklist before bundling/downloading (upstream source, version/checksum/update cadence, license/redistribution, model-family vs revision coverage, bundled vs on-demand vs user-supplied).
  - Deterministic React-free fallback to the heuristic (clearly labeled as an estimate, never mixing an unrelated tokenizer into enforcement).
  - Unicode & boundary regression coverage (ASCII, combining marks, variation-selector emoji, ZWJ emoji sequences, CJK, RTL, mixed scripts, code blocks, long whitespace, prompt separators, model boundary strings; ensuring prompt assembly text/trimming stays unaffected).
  - Conservative lorebook/knowledge/agent budgeting through one shared engine-owned estimator contract.
  - App-size measurement and preference for optional/user-supplied downloads over large default bundles.
