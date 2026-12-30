# Refactor Handoff Workflow Card

Use this card when restructuring modules, splitting large files, tightening architecture boundaries, or handing off an
incremental refactor queue in De-Koi.

## Refactor Operating Rules

- Load `skills/de-koi-architecture-guard/SKILL.md` before moving files, changing exports, or altering layer boundaries.
- Keep refactors **strictly behavior-preserving**. Do not mix feature additions, speculative API redesigns, or
  format-only sweeps into a structural refactor slice.
- Preserve public feature entrypoints (`index.ts`, `shell.ts`, `query-keys.ts`, `types.ts`) and keep `src/engine`
  React-free and decoupled from `src/shared/api`.
- Maintain strict separation across sibling modes (`chat`, `roleplay`, `fanfic`, `trance`) and preserve embedded Tauri
  plus hosted/remote HTTP runtime parity.

## Safe Extraction Queue

Break multi-step refactors into a small, ordered queue where each slice is independently reviewable and safe to revert:

1. **One pure helper cluster per slice/PR**: Extract deterministic, side-effect-free logic first with focused proof.
2. **Adapter / boundary cleanup**: Consolidate raw calls behind focused `src/shared/api` wrappers or capability ports.
3. **Component / hook decomposition**: Split large UI files only after underlying state and helper boundaries are
   stable.
4. **Dead-code removal**: Verify with `pnpm check:unused` (`knip`) once callers are migrated.

Never bundle unrelated extraction queue items into one diff just because you noticed them along the way.

## Blockers vs Review Notes

Separate handoff findings clearly into two buckets:

- **Blockers (must fix before merge or next slice)**:
  - Layer or import-direction violations (`pnpm check:architecture` failures).
  - Circular dependencies, accidental cross-mode imports, or `src/engine` importing React/Tauri/`src/shared/api`.
  - Broken embedded vs remote-runtime dispatch or missing `http_dispatch.rs` allowlist parity.
  - Typecheck, build, Rust check, or behavioral regression failures.
- **Review notes (non-blocking follow-ups)**:
  - Next queued helper extractions or file splits.
  - Minor naming improvements or optional dead-code cleanup deferred to a later slice.
  - Pre-existing debt observed outside the touched files.

## Refactor Proof Shape

Every refactor slice and handoff note must state:

- **Invariant preserved**: The exact external behavior, contract, or UI flow that must remain unchanged.
- **Ownership movement**: Old paths -> new owner paths, and any updated curated entrypoints.
- **Verification run**: Exact commands executed (`pnpm check:architecture`, `pnpm typecheck`, `pnpm build`,
  `cargo check --manifest-path src-tauri/Cargo.toml` if Rust touched, targeted Vitest, and `pnpm check` at PR
  boundary).
- **Queue handoff**: Completed queue item, remaining queue items in order, exact starting files for the next slice, and
  any remaining risk or manual check.
