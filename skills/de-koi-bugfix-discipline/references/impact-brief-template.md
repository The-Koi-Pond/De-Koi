# Bugfix Impact Brief & Receipt Templates

Use the template that matches the scope of the bug. Keep entries concise, factual, and grounded in measured output.

## Before Editing (Cross-Boundary Or Nontrivial Fix)

```text
Failing behavior: <1 sentence: what fails, where, and expected behavior>
Owner: <UI feature | engine layer | shared/api | Tauri command | HTTP dispatch | Rust crate>
Expected impact area: <screens, modes, commands, or stored records touched>
Dependent callers: <features, hooks, engine services, or Rust consumers>
Affected modes: <Conversation | Roleplay | Fanfic | Trance | shared | none>
Rust/TS boundary touched: <yes (list commands/DTOs/routes) | no>
Repro loop: <cheapest deterministic command or repro step>
Checks planned: <matching typecheck/build/cargo/architecture/docs commands>
```

## After Editing (Final Report)

```text
Behavior changed: <concrete user-visible or contract change>
Primary files/modules touched: <exact paths>
Impact/dependent areas reviewed: <callers, sibling modes, embedded + remote runtime checked>
Verification: <exact commands run and observed pass/fail results>
Remaining risk: <untested edges, live-provider gaps, or none>
```

## Tiny Local Receipt (Narrow, Low-Risk Local Fix)

Use this compact receipt for narrow, low-risk, machine-provable local bugfixes:

```text
Claim: <what was broken and what now holds>
Proof: <exact before/after repro result or focused test output>
Validation: <matching lane check run, e.g. pnpm typecheck>
Files: <touched file paths>
Risk: <low + any remaining edge or caveat>
Vault: <none | durable note / issue update if applicable>
```

## Root Cause Checklist

Confirm every item before closing a bugfix:

- [ ] Failing behavior was stated in one sentence and reproduced before editing (or the closest proof and its gap were documented).
- [ ] The fix lives in the true owner rather than masking a broken contract in a consumer or UI component.
- [ ] No fake success, silent `catch`, broad fallback default, or cross-layer import shortcut was introduced.
- [ ] Every temporary `[DEBUG-<short-id>]` log line and throwaway local harness was removed or kept untracked.
- [ ] Sibling modes and remote runtime (`de-koi-server` / `remote-runtime.ts` / `http_dispatch.rs`) were checked when shared layers or commands changed.
- [ ] Matching lane verification commands passed after the final edit.
- [ ] Any committed test has a clear `Durable test rationale` and targets a narrow public interface.

## Good Vs Bad Commit Examples

Good commits name the problem or owner clearly and stay scoped to one root cause:

- `fix(roleplay): preserve origin link when concluding a branched scene`
- `fix(storage): normalize legacy string booleans on generic lorebook writes`
- `fix(remote-runtime): allowlist deki workspace approval commands in HTTP dispatch`
- `fix(fanfic): keep chapter auto-polish chained in hosted runner batches`

Bad commits are vague, bundle unrelated work, mask symptoms, or leak tool authorship:

- `fix bug` (no owner, no behavior)
- `misc fixes and formatting` (bundles unrelated changes and format noise)
- `workaround crash in UI with try/catch` (masks a broken contract in the wrong layer)
- `codex: fix import issue` (violates the no-AI-authorship naming rule)
