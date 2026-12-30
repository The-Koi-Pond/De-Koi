# Feature Build Workflow Card

Use this card when designing, implementing, and verifying a new feature, user-facing setting, workflow, or capability in
De-Koi.

## Sizing: Small, Medium, or Big

Classify scope before writing code:

- **Small**: Localized to one owner lane, no new cross-layer contracts, no persisted schema changes, low UX risk.
  - Gate: state core claim, owner lane, risk level, and proof target; implement and run matching lane checks.
- **Medium**: Multiple files in one feature/engine area, a new `src/shared/api` wrapper, or non-trivial stateful UI.
  - Gate: verify dependency boundaries, confirm remote-runtime parity if applicable, pick the UX proof tier, and run
    matching lane checks plus `pnpm check:architecture`.
- **Big**: Cross-layer slice (`src/engine` + `src/shared/api` + `src-tauri` + `src/features`), new mode capability,
  persisted storage/schema change, or new discoverable surface.
  - Gate: load `skills/de-koi-architecture-guard/SKILL.md` (and `skills/de-koi-mode-separation/SKILL.md` if touching
    mode behavior), inspect `docs/uml/Refactor` and `docs/developer/architecture.html`, define the contract lane gate
    and discoverability plan up front, and split into focused slices if needed.

## Scaled Architecture Gate

Every feature change must preserve De-Koi's layered architecture:

- Product logic lives in React-free `src/engine` and accesses runtime/IO only via capability ports in
  `src/engine/capabilities`.
- React UI lives in `src/features` (`shell -> modes -> runtime -> catalog`) and calls focused `src/shared/api` wrappers
  instead of raw `invokeTauri` or raw remote-runtime `fetch`.
- Remote-capable commands follow the explicit HTTP pipeline (`src/shared/api` -> `tauri-client.ts` /
  `remote-runtime.ts` allowlist -> `/api/invoke` or `http_server.rs` route -> `http_dispatch.rs` -> focused Rust
  crate/module).
- Sibling modes (`chat`, `roleplay`, `fanfic`, `trance`) stay isolated; share only lower-layer primitives, never
  cross-mode orchestration or prompt semantics.

## UX Risk Tiers and Proof Ladder

Match verification effort to UX risk:

- **Low UX risk** (internal helper, non-visual state, minor copy): `pnpm typecheck` plus focused unit or module proof.
- **Medium UX risk** (forms, validation, error/empty states, stateful panels): component/jsdom tests or focused
  interactive harness proving happy path, empty/error states, and cancel/reset behavior.
- **High UX risk** (new views, layout changes, themes/responsive surfaces, multi-step flows): real browser/Playwright
  verification across relevant states and themes (plus desktop/remote-runtime check when relevant). Keep local
  screenshots in `scratch/` and attach them via GitHub/gist links when opening a PR.

Apply the `Durable test rationale` rule before committing new tests: prefer small owner-local tests for risky
invariants or regressions rather than broad snapshot or e2e suites.

## Code Smell Guard

- Keep modules focused; split growing files by clear responsibility rather than turning one component or hook into a
  catch-all.
- Do not introduce silent catch blocks, fake optimistic success on failed writes, broad fallback defaults, or duplicate
  sources of truth.
- Keep out-of-scope cleanups out of the feature diff.

## Docs, Discoverability, and Release-Notes Policy

- De-Koi has **no root `CHANGELOG.md`**.
- Update `src/features/shell/discovery/` whenever adding or materially changing a user-discoverable feature, workflow,
  setting, mode, panel, import path, agent, media tool, or advanced control (`pnpm check:discovery`).
- Update `AGENTS.md` Current Map when adding, moving, or removing a durable feature area.
- Update `README.md`, `CONTRIBUTING.md`, `docs/developer/`, or repo skills only when those docs are genuinely affected,
  then verify with `pnpm check:docs`.
