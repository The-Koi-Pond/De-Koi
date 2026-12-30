---
name: de-koi-architecture-guard
description: "Protect De-Koi's layered Tauri desktop and hostable Rust runtime architecture across React features, the React-free engine, typed shared API adapters, HTTP dispatch, and Rust capability crates. Load before edits affecting imports, file layout, shared APIs, runtime adapters, Tauri or HTTP boundaries, Rust capabilities, storage, providers, import/export, or cross-feature behavior."
---

# De-Koi Architecture Guard

Use this skill before any architecture-sensitive change in De-Koi. It protects layer direction, explicit runtime boundaries, clean module ownership, and maintainable file sizes across TypeScript and Rust.

## Core Architecture Principles

- **Own behavior in the right layer**: product rules and mode orchestration live in `src/engine`, React UI lives in `src/features`, typed runtime wrappers live in `src/shared/api`, and privileged or hostable capabilities live in `src-tauri`.
- **Keep `src/engine` React-free and host-independent**: engine modules depend on capability ports from `src/engine/capabilities`, never on React, Zustand, `@tauri-apps/api`, or concrete `src/shared/api` adapters. Feature, runtime, or app-edge code binds those ports to `src/shared/api` wrappers.
- **Flow UI dependencies strictly downward**: feature packages follow `shell -> modes -> runtime -> catalog`. Never import upward across feature layers or sideways across concrete sibling modes.
- **Route all runtime calls through focused wrappers**: app and feature code calls focused modules under `src/shared/api`, never raw `@tauri-apps/api`, `tauri-client.ts`, transport-only `remote-runtime.ts` helpers, or raw remote-runtime `fetch`.
- **Keep remote-capable behavior on one explicit HTTP pipeline**:
  `src/shared/api` wrapper -> `tauri-client.ts` / `remote-runtime.ts` allowlist -> `/api/invoke` or dedicated `http_server.rs` route -> `http_dispatch.rs` -> focused Rust crate or command module.
- **Import from public owner entrypoints**: cross-package imports must target curated public files (`index.ts`, `shell.ts`, `query-keys.ts`, `types.ts`), never another package's private `components`, `hooks`, `stores`, `state`, `lib`, `api`, or `encounter` folders.

## Before Editing Checklist

1. Name the primary owner/lane: UI feature (`catalog`, `runtime`, `modes`, or `shell`), TypeScript engine layer, shared API adapter, embedded Tauri command, hostable HTTP dispatch, Rust capability crate, or docs/tooling.
2. Check the current layout and rules in `references/repo-layout.md` and `references/dependency-boundaries.md`.
3. Consult `docs/uml/Refactor` when modifying cross-layer boundaries, hotspots, or runtime contracts.
4. If adding or changing a Tauri command that should work over `de-koi-server`, plan all five links in the pipeline together (`src/shared/api/*`, `src/shared/api/remote-runtime.ts`, `src-tauri/src/lib.rs`, `src-tauri/src/http_dispatch.rs` or `http_server.rs`, and the focused Rust module). If a command is desktop-only, list it explicitly in `NON_REMOTE_COMMANDS` in `src-tauri/src/http_dispatch.rs`.
5. State the matching proof command up front, starting with `pnpm check:architecture`.

## File-Splitting Discipline

- Keep Rust command facades (such as `src-tauri/src/commands/storage/imports.rs` and `sidecar.rs`) thin; delegate parsing, normalization, coordination, and filesystem work to focused submodules or crates.
- Split growing React surfaces into focused subcomponents, hooks, and pure `lib/` helpers rather than turning one file into a catch-all controller.
- Keep `src/shared/api` files narrow and typed. When orchestration, retries, or domain state accumulate in an adapter, move that logic to `src/engine` or the owning feature.
- Prefer direct imports from the real owner over convenience barrel files that hide circular imports or expose private internals.

## Stop Conditions

Stop and redesign or raise the boundary decision before editing if any of the following occur:

- An engine module seems to need React hooks, Zustand stores, `@tauri-apps/api`, or a concrete `src/shared/api` import.
- A lower UI layer (`catalog`, `runtime`, or `modes/shared`) needs to import from a higher layer or concrete mode.
- Two sibling modes (`chat`/`conversation`, `roleplay`, `fanfic`, `trance`) need to import each other's internals.
- A feature wants to bypass `src/shared/api` with raw `invokeTauri` or direct `fetch` to `de-koi-server`.
- A remote-capable feature would require silent browser fallbacks or exposing raw host filesystem paths instead of managed asset/storage APIs.
- A single Rust command facade or service module is absorbing unrelated parsers or crossing `scripts/check-rust-structure.mjs` limits.

## Verification

Run the checks that match the touched boundary:

- Architecture, import graph, runtime boundaries, remote dispatch, and Rust structure: `pnpm check:architecture`
- Frontend types and bundling: `pnpm typecheck` and `pnpm build`
- Rust commands, HTTP server/dispatch, and crates: `cargo check --manifest-path src-tauri/Cargo.toml --workspace`
- Docs and skills updates: `pnpm check:docs`

## References

- `references/repo-layout.md` — directory map, engine layers, Rust crate layout, hostable runtime flow, and UI feature owners.
- `references/dependency-boundaries.md` — allowed vs forbidden imports, placement checklist, file splitting, and public entrypoint rules.
- `docs/uml/Refactor` — PlantUML architecture diagrams for boundary and hotspot decisions.
