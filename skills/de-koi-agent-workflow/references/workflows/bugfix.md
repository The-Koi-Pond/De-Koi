# Bugfix Workflow Card

Use this card when fixing a bug, regression, broken check, or unexpected runtime behavior in De-Koi. Pair it with
`skills/de-koi-bugfix-discipline/SKILL.md` for root-cause discipline and `skills/de-koi-architecture-guard/SKILL.md`
whenever architecture-sensitive boundaries are involved.

## Core Loop

1. State the failing behavior in one concrete sentence and name the core claim.
2. Establish the cheapest deterministic reproduction before editing (existing test, temporary uncommitted local
   harness, route/module repro, jsdom component check, or browser/Tauri repro when visual/runtime behavior is the
   claim).
3. Trace the real owner boundary (`src/engine`, `src/features`, `src/shared/api`, `src-tauri`, or `cross-boundary`)
   rather than patching a symptom in a consumer.
4. Implement the narrow root-cause fix without fake success, silent catches, broad defaults, or UI-only masks over
   broken contracts.
5. Re-run the reproduction and the matching lane check (`pnpm typecheck`, `pnpm build`, `pnpm check:architecture`,
   `cargo check --manifest-path src-tauri/Cargo.toml`, or targeted Vitest).
6. Remove any temporary `[DEBUG-*]` logs and uncommitted repro harnesses before reporting.

## Local-by-Default vs PR Gate

- Ordinary bugfix requests ("fix X", "why is Y broken") stay **local by default**: repair and verify in the working
  tree, then report the receipt.
- Do not commit, push, open a draft PR, poll CI, mark ready, or merge until the user explicitly requests shipping.
- Escalate from the matching lane check to full `pnpm check` when transitioning to a PR, touching risky cross-lane
  boundaries, or preparing a ready-for-review handoff.

## Fast/Cheap Tiering

Choose the lightest tier that honestly matches the risk:

- **Tiny local bug path**: Use for narrow, low-risk, machine-provable fixes inside a single lane.
  - Pre-edit gate: state only core claim, likely owner lane, risk level, and proof target.
  - Skip the full automation ledger.
  - Close with the compact receipt (`Claim / Proof / Validation / Files / Risk / Vault`).
- **Full ledger path**: Escalate immediately when the bug is nontrivial, PR-affecting, cross-boundary,
  storage/import/export/prompt/provider/security-sensitive, dependent on browser evidence, or uncertain.
  - Initialize a `scratch/` ledger with `.agents/automation/scripts/automation-ledger.mjs` (or mirror
    `../templates/bugfix-verification.template.json`).
  - Complete `contractLaneGate` (`../templates/contract-lane-gate.template.json`) and `claimBoundary`/`proofRows`.
  - Validate with `node .agents/automation/scripts/proof-health.mjs <ledger>`.

## Proof Rule

For risky or boundary fixes, pick the matching pack in `../bug-class-proof-packs.md`:

- Prove at least one **positive row** (the intended path works).
- Prove at least one **contradiction / negative-control row** (invalid, empty, unauthorized, or near-miss input fails
  honestly without faking success).
- Prove **legacy/default rows** whenever storage, migration, compatibility, or upgrade formats are involved.
- Apply the `Durable test rationale` gate before committing any new test file: state the regression or risky invariant,
  why existing proof is insufficient, and why the test is narrow.

## Common Evidence by Bug Class

- **Storage / import / export**: Empty selection, omitted vs explicit empty fields, partial failure/rollback, path
  traversal or reserved filenames, current + legacy fixtures, exact user-visible error/success copy, and Tauri vs HTTP
  parity when remote-capable.
- **Prompt / generation / hidden commands**: Advertised vs parsed vs executed command parity, mode gating across
  `chat`/`roleplay`/`fanfic`/`trance`, unsupported-provider error path, failing executor does not emit success copy,
  and assembled prompt/request snapshot or harness output.
- **Stream / runtime contracts**: Producer/consumer event parity, legacy stream variant parsing, embedded Tauri vs
  remote HTTP contract parity, and failing producer row proving the consumer does not invent success.
- **Cache / file cleanup / media mutations**: Success-before-cleanup ordering, failed mutation leaving originals
  intact, unchanged asset preserved, out-of-root path rejected, and no orphaned duplicates on retry.
- **Metadata / schedule / memory / state shape**: Unknown fields preserved on round-trip, sibling identity untouched,
  legacy/default rows still load, partial updates mutate only named fields, and normalized imports keep stable IDs.
- **UI / visual / layout regressions**: Real browser or jsdom evidence matching the claim, with screenshots kept in
  `scratch/` locally and attached via GitHub/gist URLs if shipping a PR.
