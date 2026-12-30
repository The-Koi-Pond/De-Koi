---
name: de-koi-bugfix-discipline
description: "Guide feedback-loop-first diagnosis, root-cause bug fixing, disciplined verification, and clean commits in De-Koi. Use for regressions, failing checks, runtime bugs, storage/import/export defects, provider failures, generation bugs, or mode issues before editing code."
---

# De-Koi Bugfix Discipline

Diagnose before patching. Every fix in De-Koi starts with a clear failing behavior, the cheapest deterministic reproduction loop, and a root-cause repair in the real owner.

## 1. State The Failing Behavior First

Before editing any file, write one concrete sentence describing:

- **What fails** (observable symptom or broken contract)
- **Where it happens** (mode, route, command, or module)
- **What should happen instead**

Also name the cheap pre-edit gate: core claim, likely owner/lane, risk level, and proof target. Use `references/impact-brief-template.md` for narrow local fixes (Tiny Local Receipt) or cross-boundary work (Before/After Impact Brief).

## 2. Build The Cheapest Deterministic Repro Loop

Climb the proof ladder only as far as needed to prove the bug before editing and prove the fix after:

1. **Existing test**: run the narrowest existing Vitest or Cargo test that covers the broken path.
2. **Temporary uncommitted harness**: write a small local script or throwaway spec (kept uncommitted) to trigger the exact failure deterministically.
3. **Route or module repro**: run a focused jsdom/component test, HTTP `/api/invoke` probe against `de-koi-server`, or direct Rust command/unit check.
4. **Browser or Tauri proof**: use Playwright or `pnpm tauri dev` when layout, interaction, routing, console/network errors, IPC, or WebView-only behavior is the actual claim.
5. **Manual verification script**: fall back to an explicit step-by-step manual script only for genuinely non-automatable checks (such as live third-party provider accounts or OS-specific hardware/audio paths), and state the gap plainly.

Never guess and patch without either reproducing the failing path or stating the closest proof and its gap.

## 3. Rank Falsifiable Hypotheses (Nontrivial Bugs)

When the root cause is not immediately obvious from reading the owner code:

1. List 2 to 4 ranked, falsifiable hypotheses spanning the real pipeline (UI -> engine -> shared API -> Tauri/HTTP dispatch -> Rust crate).
2. Test the highest-signal, cheapest-to-falsify hypothesis first.
3. Discard or update hypotheses based on measured evidence, not intuition.
4. Only start editing once evidence points to the broken contract and true owner.

## 4. Temporary Debug Log Discipline

If temporary instrumentation is needed to inspect runtime state:

- Prefix every temporary log line with `[DEBUG-<short-id>]` (for example, `[DEBUG-rp42]`) so it is trivial to find and strip.
- Never log secrets, API keys, auth headers, private chat transcripts, or unredacted user data.
- Remove every `[DEBUG-<short-id>]` statement before finalizing and verify none remain in your diff.

## 5. Fix Root Causes — No Patch Layering

Fix the contract at its real owner. Reject all of the following anti-patterns:

- **Fake success**: returning `ok`, empty arrays, or synthetic defaults when an operation actually failed.
- **Silent catches**: swallowing errors with empty `catch {}` blocks or hiding real failures from callers/users.
- **Broad defaults**: papering over malformed persisted data or missing required fields instead of normalizing at the real schema/storage owner.
- **UI-only masks**: hiding, disabling, or redacting only in a React component when the engine, shared API, or Rust command still produces bad state or unsafe output.
- **Cross-layer shortcuts**: bypassing `src/shared/api`, importing concrete modes across siblings, or mutating storage outside the owner to "quickly fix" a symptom.

## 6. Commit And Test Discipline

- Keep ordinary bugfixes local until explicitly asked to commit, push, or open a PR.
- Keep commits small and single-cause: one bug fix per commit, without unrelated refactors or format-only churn mixed in.
- Never include AI/tool/provider authorship names in branch names, commit subjects, PR bodies, or trailers.
- Do not commit throwaway repro scripts or broad fixture suites by reflex. Only add a durable test when a maintainer asks for tests, the fix guards a known regression or risky invariant, or a nearby narrow test pattern makes it cheaper than repeated manual proof — and state the `Durable test rationale` first.

## 7. Matching Verification Commands

Run the checks that match the touched lane (and re-run your reproduction after the final edit):

- TypeScript, React UI, shared API, or engine: `pnpm typecheck`
- Frontend imports, bundling, or build output: `pnpm build`
- Rust commands, capabilities, provider transport, or hostable runtime: `cargo check --manifest-path src-tauri/Cargo.toml` (or `--workspace` for crate changes)
- Docs, skills, or agent guidance: `pnpm check:docs`
- Architecture, imports, runtime boundaries, or remote dispatch: `pnpm check:architecture`
- PR/shipping boundary or cross-lane high-risk change: full `pnpm check`

## References

- `references/impact-brief-template.md` — Before/After Impact Brief, Tiny Local Receipt, Root Cause Checklist, and good vs bad commit examples.
