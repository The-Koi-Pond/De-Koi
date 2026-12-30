# Investigate Workflow Card

Use this card when diagnosing an unclear failure, tracing a cross-layer regression, or answering "why does X happen?"
before deciding whether or where to edit code. If the user asks for a read-only investigation, keep the workspace
strictly read-only.

## Evidence-First Symptom Capture

Start from verified facts rather than guesses:

- Record the exact observed symptom, error message, or unexpected state.
- Record expected behavior and whether this is a regression (and last known good state if known).
- Record the exact run mode: Tauri desktop (`pnpm tauri dev`), web shell (`pnpm dev`), hosted/remote runtime
  (`de-koi-server`), or Docker container.
- Capture minimal reproduction inputs (mode, provider, fixture shape, settings) and confirm whether the failure
  reproduces locally.

## Cross-Layer Trace

Trace the actual execution path end-to-end instead of stopping at the first layer that displays an error:

1. **UI surface (`src/features`)**: Event handler, React Query hook, Zustand store, and rendered error/loading state.
2. **Runtime adapter (`src/shared/api`)**: Focused wrapper, argument serialization, Tauri vs remote-runtime dispatch
   path, and response/error normalization.
3. **Engine (`src/engine`)**: Mode orchestrator (`chat`, `roleplay`, `fanfic`, `trance`), prompt assembly, generation
   pipeline, or capability port invocation.
4. **Rust boundary (`src-tauri/src`)**: Tauri command wrapper (`commands/`), HTTP route (`http_server.rs`,
   `http_dispatch.rs`), and focused capability crate (`src-tauri/crates/*`).
5. **External/data boundary**: SQLite storage rows, managed asset files, legacy import shapes, or provider responses.

Identify the exact contract mismatch: what the producer emits vs what the consumer assumes.

## Root Cause, Hypotheses, and Blast Radius Before Patching

- For nontrivial problems, list 2-4 ranked falsifiable hypotheses and run the cheapest experiment to eliminate them.
- Clearly label what is **measured/observed** versus what remains a **hypothesis** or **untested gap**.
- Before proposing any edit, document:
  - **Primary owner lane**: Where the broken contract actually lives (`src/engine`, `src/features`, `src/shared/api`,
    `src-tauri`, or `cross-boundary`).
  - **Wrong-lane fix to avoid**: What consumer-only guard or mask would hide the root cause.
  - **Blast radius**: Affected sibling modes, embedded vs remote runtime paths, legacy stored data, and dependent
    callers.

## Lane Handoff

End every investigation with a crisp handoff into the right next lane (or stop if read-only):

- Confirmed defect ready to repair -> `bugfix.md` (with failing repro, owning lane, and proof pack if risky).
- Confirmed defect or gap deferred for tracking -> `issue-submission.md` (visible facts only, duplicate check first).
- Missing product capability rather than a defect -> `feature-build.md` (with sizing and boundary notes).
- Structural coupling or architecture debt -> `refactor-handoff.md` (with safe extraction queue).
