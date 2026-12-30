# Proof Templates and Automation Index

Use this index to pick the right proof pack, template, automation helper, and self-review check for a De-Koi slice.

## Proof Packs and Templates

- `references/bug-class-proof-packs.md` — adjacent invariants, cheap proof rows, wrong fixes to avoid, and likely
  validation commands for five risky bug classes (storage/import/export, prompt/generation/hidden commands,
  stream/runtime contracts, cache/file cleanup/media mutations, and metadata/schedule/memory/state shape).
- `references/templates/contract-lane-gate.template.json` — required owner-lane contract gate for risky or
  cross-boundary work (`brokenContract`, `producer`, `consumer`, `impliedContract`, `actualEnforcement`,
  `primaryOwnerLane`, `primaryOwnerDetail`, `consumerOnlyLanes`, `wrongLaneFixToAvoid`, `regressionProof`).
- `references/templates/bugfix-verification.template.json` — structured bugfix verification record covering claim,
  scope, before/after reproduction, risk matrix, manual blockers, and PR status.
- `references/templates/risk-claim-matrix.template.json` — claim-boundary matrix capturing entrypoints, current and
  legacy paths/formats, positive and negative rows, grounded facts, user-action copy, and manual blockers.
- `references/templates/reviewer-thread-ledger.template.json` — structured tracking of inline PR review threads,
  classifications (`fix`, `defer`, `pushback`), approved reply drafts, and human-resolution status.
- `references/templates/pr-proof-block.md` — paste-ready PR proof summary block for validation notes.
- `references/templates/status-snippets.md` — concise status and closeout report snippets for chat updates.

## Manual Verification Script Shape

When a claim requires human or interactive verification (desktop Tauri packaging, live provider auth, hardware audio,
or visual inspection), include a short repeatable script:

1. **Setup**: Branch/commit, run mode (Tauri desktop, web shell, remote runtime, or Docker), and required fixture or
   setting.
2. **Steps**: Exact numbered clicks, inputs, or commands.
3. **Expected result**: Concrete observable state, copy, or persistence outcome.
4. **Negative / edge check**: At least one invalid, empty, canceled, or sibling-mode check that confirms no silent
   fallback or spillover.
5. **Cleanup**: How to reset temporary fixtures or settings after verification.

## Final Report Shape

Every code-changing task closes with a concise, outcome-first summary covering:

- **Outcome / Claim**: What behavior changed and whether the core claim is proven.
- **Files touched**: Primary files and modules modified, grouped by owner lane.
- **Impact areas reviewed**: Adjacent callers, sibling modes, embedded vs remote runtime paths, or docs checked.
- **Proof & validation**: Exact commands, tests, or harnesses run and their observed results (distinguishing CI/test
  proof from browser/Tauri runtime proof).
- **Debt**: `none`, `intentional` (tracked follow-up), `pre-existing` (untouched outside slice), or `introduced`
  (explain why and where it is tracked).
- **Mud risk**: `low`, `medium`, or `high` — likelihood that the touched boundary or coupling could create future
  regressions, with a one-line reason.
- **Remaining risk / blockers**: Untested paths, manual verification items, or open decisions.

## Canonical Automation Helpers

All workflow helpers live under `.agents/automation/scripts/` and read/write ledgers under untracked `scratch/`:

- `node .agents/automation/scripts/automation-ledger.mjs <init|start|set|append|event|finish|validate> <file> ...`
- `node .agents/automation/scripts/proof-health.mjs <ledger> [--json]`
- `node .agents/automation/scripts/pr-health.mjs <pr-number> [--repo The-Koi-Pond/De-Koi] [--ledger <path>] [--for-ready] [--pr-json <path>] [--threads-json <path>]`
- `node .agents/automation/scripts/publish-evidence.mjs --url <github-or-gist-url> [--ledger <path>]`

Run `pnpm check:agent-workflow` whenever modifying workflow scripts, templates, or proof-health rules to verify all
proof-health fixtures, risk classification rules, `scratch/` cleanliness, and PR-health pagination guards.

## Maintainer Self-Review Checklist

Before handing off a local fix or marking a PR ready:

- [ ] Root cause is fixed in the owning lane (`src/engine`, `src/features`, `src/shared/api`, or `src-tauri`), not masked in a consumer.
- [ ] Architecture and mode boundaries hold (`pnpm check:architecture` passes when imports, wrappers, or Rust layout changed; no cross-mode spillover among `chat`, `roleplay`, `fanfic`, and `trance`).
- [ ] Risky or boundary changes include positive rows, contradiction/negative rows, legacy/default rows where relevant, and a complete `contractLaneGate`.
- [ ] Any committed test file includes a stated `Durable test rationale`; throwaway repro harnesses remain uncommitted.
- [ ] No files under `scratch/` are tracked, no temporary screenshots are committed under `docs/pr-evidence/`, and no secrets or local paths appear in external text.
- [ ] Branch name, commits, PR title/body, and issues contain zero AI/tool authorship labels (`pnpm check:workflow-names`).
- [ ] `Feature Discoverability` (`src/features/shell/discovery/`) and `Docs and release impact` match the actual change.
- [ ] Matching validation checks passed locally, and full `pnpm check` passed before PR push or ready-for-review.
