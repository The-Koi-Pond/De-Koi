# Dependency Boundaries And Placement Rules

These rules are enforced automatically by `.dependency-cruiser.cjs`, `scripts/check-frontend-runtime-boundaries.mjs`, `scripts/check-remote-runtime-dispatch.mjs`, and `scripts/check-rust-structure.mjs` via `pnpm check:architecture`.

## Allowed Import Direction

- `src/app` -> `src/features/*`, `src/shared/*`, `src/engine/*`
- `src/features/shell/*` -> `src/features/modes/*` (public entrypoints), `src/features/runtime/*`, `src/features/catalog/*`, `src/shared/*`, `src/engine/*`
- `src/features/modes/router` -> concrete mode public entrypoints (`conversation`, `roleplay`, `fanfic`, `trance`), `src/features/modes/shared/*`, `src/features/runtime/*`, `src/features/catalog/*`, `src/shared/*`, `src/engine/*`
- Concrete modes (`conversation`, `roleplay`, `fanfic`, `trance`) -> `src/features/modes/shared/*`, `src/features/runtime/*`, `src/features/catalog/*`, `src/shared/*`, their own `src/engine/modes/<mode>`, and lower `src/engine/*` layers
- `src/features/modes/shared/*` -> `src/features/runtime/*`, `src/features/catalog/*`, `src/shared/*`, lower `src/engine/*` layers
- `src/features/runtime/*` -> `src/features/catalog/*`, `src/shared/*`, `src/engine/*`
- `src/features/catalog/*` -> `src/shared/*`, `src/engine/*`
- `src/engine/*` -> lower `src/engine/*` layers only (acyclic; capability interfaces from `src/engine/capabilities`)
- `src/shared/api/*` -> `tauri-client.ts`, `remote-runtime.ts`, `@tauri-apps/api`, `src/engine/contracts`, `src/shared/types/generated`

## Forbidden Imports

- **No circular dependencies**: every module graph across `src/` must remain acyclic.
- **No upward feature imports**:
  - `src/features/catalog/*` must not import `runtime`, `modes`, or `shell`.
  - `src/features/runtime/*` must not import `modes` or `shell`.
  - `src/features/modes/*` must not import `shell`.
  - `src/features/modes/shared/*` must not import concrete modes (`conversation`, `roleplay`, `fanfic`, `trance`).
- **No cross-mode imports**:
  - `src/engine/modes/{chat,roleplay,fanfic,trance}` and `src/features/modes/{conversation,roleplay,fanfic,trance}` must never import sibling concrete modes.
- **No React, UI store, or concrete runtime imports inside `src/engine`**:
  - `src/engine/*` must not import `react`, `react-dom`, `zustand`, `@tauri-apps/api`, or `src/shared/api/*`.
- **No upward imports from `src/shared`**:
  - `src/shared/*` must not import `src/features/*` or `src/app/*`.
- **No cross-package private folder imports**:
  - Outside a feature package's own root, never import from another package's `components/`, `hooks/`, `stores/`, `state/`, `lib/`, `api/`, or `encounter/` directories.
- **No raw transport imports in `src/app` or `src/features`**:
  - Never import `@tauri-apps/api` or `src/shared/api/tauri-client.ts` directly.
  - Never namespace-import `src/shared/api/remote-runtime.ts` or import its transport-only helpers (`invokeRemote`, `streamRemoteJsonEvents`, `streamRemoteLlm`, `remoteFetchInit`, `remoteHeaders`, `remotePrivilegedHeaders`).
  - Never call `de-koi-server` with raw `fetch` from feature or engine code; add or extend a focused wrapper under `src/shared/api`.

## Placement Decision Checklist

Ask these questions in order before creating or moving code:

1. **Does it require OS, filesystem, secrets, SQLite/storage files, local process control, or external HTTP transport?**
   Place it in `src-tauri/crates/*` (reusable capability) and expose a thin command in `src-tauri/src/commands/storage/*`, registered in `lib.rs` and wired into `http_dispatch.rs` or `http_server.rs` when remote-capable.
2. **Is it a typed frontend bridge to a Tauri command or remote HTTP route?**
   Place it in a focused wrapper under `src/shared/api/`. Keep domain decisions out of it.
3. **Is it product logic, prompt shaping, normalization, state transition, or orchestration independent of React?**
   Place it in `src/engine/`. If it is mode-specific, put it in `src/engine/modes/<mode>`. If multiple modes share the rule, place only the neutral primitive in `src/engine/shared` or `src/engine/generation-core`.
4. **Is it a generic UI atom, non-domain hook, pure display helper, or cross-feature UI/session store?**
   Place it in `src/shared/{components,hooks,lib,stores}`.
5. **Is it a resource hook, query key, or library editor?**
   Place it in `src/features/catalog/<resource>`.
6. **Is it a shared runtime system (generation hook, visuals overlay, world state, tracker)?**
   Place it in `src/features/runtime/<system>`.
7. **Is it shared UI used by multiple modes without knowing concrete mode rules?**
   Place it in `src/features/modes/shared/{chat-ui,scene-ui}`.
8. **Is it concrete mode UI?**
   Place it in `src/features/modes/{conversation,roleplay,fanfic,trance}`.
9. **Is it an app-level panel, settings flow, onboarding, discovery, plugin host, or standalone shell tool?**
   Place it in `src/features/shell/<tool>` (or `src/app/shell` for chrome composition only).

## File-Splitting Guidance

- **Rust command facades**: keep top-level command files thin (for example, `src-tauri/src/commands/storage/imports.rs` is capped at 80 lines and must not contain parsing, `serde_json::from_*`, or `std::fs::*`). Delegate into focused submodules (`service.rs`, `normalization.rs`, provider-specific files, etc.).
- **TypeScript engine modules**: split request/types, prompt builders, pure state transitions, and service orchestration into small single-purpose files so unit tests can target pure logic directly.
- **React features**: keep view components focused on rendering; move state coordination into `hooks/`, pure transforms into `lib/`, and modal/panel sections into `components/`.
- **Avoid premature splitting**: do not create single-use micro-files that add indirection without clarifying ownership. Split when responsibilities diverge or a file becomes hard to review as one unit.

## Public Entrypoints Vs Convenience Barrels

- **Curated public entrypoints are intentional contracts**: expose only what outside packages actually need through `index.ts`, `shell.ts`, `query-keys.ts`, or `types.ts`.
- **Do not create catch-all re-export barrels**: avoid `export * from "./..."` across unrelated internals, because catch-all barrels blur ownership, inflate bundles, and trigger circular dependency failures.
- **Import directly inside a package**: within the same feature package or engine module, import the direct sibling file rather than looping back through the package's own `index.ts`.
