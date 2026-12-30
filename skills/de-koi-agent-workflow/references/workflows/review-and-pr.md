# Review and PR Workflow Card

Use this card when reviewing local changes, reviewing a PR, or preparing and shipping a pull request to
`The-Koi-Pond/De-Koi`.

## Review Framing

Match review depth to what the user asked for:

- **Quick check**: Fast pass over a small local diff for obvious bugs, architecture or mode boundary leaks, and missing
  lane checks.
- **Code review**: Thorough inspection of root cause, edge and negative cases, layer/import boundaries, embedded vs
  remote-runtime parity, security/redaction, and verification gaps.
- **Formal team review**: Structured PR review separating blocking findings from non-blocking notes, with exact file
  paths, line references, reproduction/failure reasoning, and explicit readiness verdict.

## PR Shipping Gates

Do not commit, push, open a PR, or mark ready unless the user explicitly requested shipping. When shipping:

1. **Clean working tree and worktree**: Keep unrelated dirty changes untouched; ensure no files under `scratch/` are
   tracked (`pnpm check:scratch`).
2. **Target branch and remote**: Target `The-Koi-Pond/De-Koi` branch `main`. If an SSH push fails, use
   `gh`-authenticated HTTPS (`gh auth setup-git` then HTTPS `git push` to `origin`). Never force-push without approval.
3. **No AI/tool authorship self-naming**: Use task, owner, or problem names only in branch names, commit subjects, PR
   titles/bodies, trailers, and labels (checked by `pnpm check:workflow-names`).
4. **Full baseline validation**: Run full `pnpm check` (plus `pnpm format:check`, and `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check` when Rust files changed) before pushing or marking ready.
5. **Durable-test rationale**: If the PR adds committed test artifacts, include `Durable test rationale` in the PR
   validation notes (regression or risky invariant, why existing proof is insufficient, why the test is narrow).
6. **PR template and closing keywords**: Use `.github/pull_request_template.md` headings (`Linked issue` with
   `Closes #<n>` when applicable, `Why this change`, `What changed`, `Architecture impact`, `Validation`,
   `Feature Discoverability`, `Docs and release impact`, and `UI evidence`). Keep checkboxes honest—leave human-only
   verification boxes unchecked until verified.
7. **Evidence links**: For UI/runtime changes, attach screenshots or recordings to GitHub/gist and record URLs via
   `publish-evidence.mjs --url <url>`. Never cite local `scratch/` paths as reviewer proof and never commit temporary
   screenshots under `docs/pr-evidence/`.
8. **Draft default**: Open PRs as draft by default unless the user explicitly requested ready-for-review.

## After-Push Thread Ledger and Check Monitoring

- Check PR health using:
  `node .agents/automation/scripts/pr-health.mjs <pr-number> [--ledger scratch/<ledger>.json] [--for-ready]`
  (or use `--pr-json` and `--threads-json` when `gh` is blocked in the shell).
- Record every inline review comment in a `scratch/` ledger matching `../templates/reviewer-thread-ledger.template.json`
  with classification (`fix`, `defer`, or `pushback`), disposition, commit SHA or reason, and drafted reply text.
- Keep `postedStatus` as `"not posted"` until the user approves posting review replies (unless explicitly authorized).
- Never claim a PR is ready while CI checks are failing/pending, unresolved review threads remain, `pr-health.mjs`
  reports blockers, or a risky PR lacks a passing `proof-health.mjs` ledger.

## Maintainer Self-Review Checklist

- [ ] Diff is tightly scoped to one slice with no unrelated edits or tracked `scratch/` files.
- [ ] Root cause is fixed in the owning lane; no fake success, silent catches, or UI-only masks.
- [ ] Architecture, mode separation, and remote-runtime parity checks pass.
- [ ] Risky claims have positive rows, contradiction/negative rows, legacy/default rows where needed, and a passing `contractLaneGate`.
- [ ] PR template headings, `Feature Discoverability`, `Docs and release impact`, and `UI evidence` are accurate.
- [ ] Full `pnpm check` and formatting checks pass cleanly.
