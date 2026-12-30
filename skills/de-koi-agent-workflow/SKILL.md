---
name: de-koi-agent-workflow
description: "De-Koi workflow overlay for routing lanes, proof gates, bugfixes, reviews, and PR shipping."
---

# De-Koi Agent Workflow

This skill is De-Koi's repo-local workflow overlay, adapted from `cha1latte/chai-agent-workflow-pack`. It gives coding
agents a consistent way to route work, size proof to risk, avoid wasted budget, and ship clean pull requests without
overriding De-Koi's own architecture and domain rules.

## Priority Hierarchy

When instructions overlap, apply them in this order:

1. Direct user instructions, explicit scope limits, and approval gates.
2. `AGENTS.md` hard rules, workflow budget rules, and verification requirements.
3. Domain owner skills: `de-koi-architecture-guard`, `de-koi-mode-separation`, `de-koi-bugfix-discipline`,
   `de-koi-getting-started`, and `skills/de-koi-secrets-detection.md`.
4. This skill (`de-koi-agent-workflow`), its lane cards under `references/workflows/`, and its templates under
   `references/templates/`.

## Companion Skills and Reference Index

- Architecture boundaries and HTTP pipeline: `skills/de-koi-architecture-guard/SKILL.md`
- Mode isolation (`chat`, `roleplay`, `fanfic`, `trance`): `skills/de-koi-mode-separation/SKILL.md`
- Root-cause bugfix loop and receipts: `skills/de-koi-bugfix-discipline/SKILL.md`
- Local onboarding and dev setup: `skills/de-koi-getting-started/SKILL.md`
- Repo overrides vs upstream workflow pack: `references/de-koi-overrides.md`
- Proof packs for risky bug classes: `references/bug-class-proof-packs.md`
- Templates, automation scripts, and self-review checklist: `references/proof-templates.md`
- Upstream provenance map: `references/source-map.md`

### Lane Cards

Pick the matching card under `references/workflows/` and keep one slice in one lane at a time:

- `references/workflows/bugfix.md` — fixing bugs, regressions, and failing checks.
- `references/workflows/feature-build.md` — scoping, building, and verifying new features or UX changes.
- `references/workflows/investigate.md` — read-only or pre-patch diagnosis across layers.
- `references/workflows/issue-submission.md` — drafting or filing GitHub bug reports and feature requests.
- `references/workflows/refactor-handoff.md` — behavior-preserving extractions and slice handoffs.
- `references/workflows/review-and-pr.md` — code reviews, PR creation, check monitoring, and thread ledgers.
- `references/workflows/durable-notes.md` — placing durable notes, issues, and repo docs in one canonical home.

## Scaled Repo Boundary Gate

Before editing code, name the owning lane up front: `src/engine`, `src/features`, `src/shared/api`, `src-tauri`,
`docs/workflow`, or `cross-boundary` (naming the primary owning lane inside the detail).

- **Required architecture guard**: Load `skills/de-koi-architecture-guard/SKILL.md` before any edit touching imports,
  file layout, `src/shared/api`, runtime adapters, Tauri/HTTP boundaries, Rust capabilities, storage, providers,
  import/export, or cross-feature behavior.
- **Cheap gate (narrow, low-risk local fixes)**: State only the core claim, likely owner lane, risk level, and proof
  target. Expand the gate only if a hypothesis fails or a risk boundary appears.
- **Full contract lane gate (risky or cross-boundary work)**: Complete `references/templates/contract-lane-gate.template.json`
  (or the `contractLaneGate` section of a `scratch/` automation ledger) before claiming readiness, proving the fix
  lands in the owning lane rather than a consumer-only workaround.

## Core Loop

1. Route the request to one lane card and assess risk.
2. Inspect the live files, contracts, and runtime path before proposing edits.
3. Prove the failing path or boundary first when practical; otherwise state the closest proof and its gap.
4. Implement the root-cause fix inside the owning lane while keeping unrelated dirty-tree changes intact.
5. Run the cheapest proof that actually proves the claim plus the matching lane verification command.
6. Report outcome first, followed by files changed, impact areas reviewed, verification, and remaining risk.

## Credit-Aware Defaults

Protect coding quality by keeping full reasoning rigor on edits, reviews, risky debugging, and architecture decisions.
Save budget by eliminating unnecessary overhead:

- **Local by default for ordinary bugfixes**: Fix and verify locally. Do not commit, push, open a draft PR, poll CI,
  mark ready, or merge unless the user explicitly asks to ship (for example "ship it", "open a PR", "push this", or
  "ready for review").
- **Fast local path**: Narrow, low-risk, machine-provable fixes skip the full automation ledger and close with a short
  claim/proof/validation/files/risk/vault receipt. Escalate to the full ledger as soon as work becomes nontrivial,
  PR-affecting, cross-boundary, storage/import/export/prompt/provider/security-sensitive, browser-proof-dependent, or
  uncertain.
- **Proof ladder**: Use the cheapest proof that establishes the claim:
  1. Static inspection and type/architecture checks (`pnpm typecheck`, `pnpm check:architecture`, `cargo check`).
  2. Existing targeted tests (`vitest run <file>`, `cargo test`).
  3. Temporary uncommitted local tests or harnesses (kept outside git; cite command output, do not commit by reflex).
  4. Route/module repros or jsdom component tests (`// @vitest-environment jsdom` for `.ts` specs needing DOM).
  5. Browser/Playwright proof only when visual layout, interaction, routing, responsive behavior, screenshots,
     console/network behavior, or browser-only behavior is part of the claim.
- **Durable-test rationale gate**: Session proof is not automatic permission to commit new test files. Add committed
  tests only when a maintainer asks for them, when guarding a known regression, when the invariant is risky and easy to
  break silently, or when a nearby narrow test pattern is cheaper than repeated manual checks. State the
  `Durable test rationale` (invariant, why existing proof is insufficient, why the test is narrow) before adding one.

## Risky-Work Claim-Boundary Proof and Negative Controls

For work touching storage, import/export, prompt/generation/hidden commands, stream/runtime contracts, cache/media
mutations, metadata/memory/state shapes, auth/credentials, destructive actions, or legacy compatibility:

- Select the matching pack in `references/bug-class-proof-packs.md`.
- Record explicit claim boundaries (`coreClaim`, `riskType`, `entrypoints`, `currentPathsOrFormats`, and
  `legacyPathsOrFormats` when applicable) using `references/templates/risk-claim-matrix.template.json` or a `scratch/`
  automation ledger.
- Prove both **positive rows** (intended path succeeds) and **negative/contradiction rows** (should-not-match,
  rejected, or failing path does not fabricate success), plus **legacy/default rows** for compatibility/storage work.
- Ground app-owned facts with local `measured`, `derived`, `artifact-derived`, or `harness-proven` evidence.
- Include exact `userActionCopy` (source, destination, files/folders, and action) whenever user data is at risk.
- Validate risky ledgers with `node .agents/automation/scripts/proof-health.mjs <ledger>`.

## Communication Rules

- Lead with the outcome and stay brief unless precision around proof, risk, approval gates, or external text requires
  more detail.
- Clearly separate measured/verified facts from suspicions, hypotheses, and untested gaps.
- Treat CI/typecheck proof and live browser/Tauri runtime proof as distinct; state explicitly which one you have.
- Never post external GitHub text (issues, PR comments, review replies) without explicit approval unless the active
  request already authorizes it.
- Never self-name AI, tool, or provider authorship in branches, commits, PR titles/bodies, issues, trailers, or release
  notes (enforced by `pnpm check:workflow-names`).

## Tool Capability Fallback

- Prefer canonical De-Koi helpers under `.agents/automation/scripts/` and `pnpm` scripts (using `rtk` for verbose shell
  output when available).
- If a wrapper (`rtk`), GitHub CLI (`gh`), or sandboxed network call fails or obscures an error, rerun the direct
  command or use the script's offline JSON capture flags (such as `pr-health.mjs --pr-json ... --threads-json ...`) and
  note the fallback in your report.

## Code Smell Guard

Reject and fix rather than ship:

- Fake success, silent `catch` blocks, broad defaults that hide failures, or UI-only guards over broken contracts.
- React, Zustand, `@tauri-apps/api`, feature internals, or concrete `src/shared/api` imports inside `src/engine`.
- Raw `invokeTauri` or raw remote-runtime `fetch` calls inside `src/features`.
- Cross-mode coupling or shared orchestration/prompt semantics across `chat`, `roleplay`, `fanfic`, and `trance`.
- Tracked files under `scratch/` or temporary proof screenshots committed to `docs/pr-evidence/`.
