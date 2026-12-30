# Source Map and Provenance

This directory (`skills/de-koi-agent-workflow/`) adapts `cha1latte/chai-agent-workflow-pack` at commit
`2dfc66070c476abffd0be520b6094319999ccdb5` to De-Koi's repository layout, architecture boundaries, and verification
tooling.

## Derived Workflow Cards (`references/workflows/`)

Adapted from the upstream pack's lane cards for De-Koi's local-by-default rules, verification commands, and templates:

- `references/workflows/bugfix.md` — local-by-default bugfix loop, fast/cheap vs full-ledger tiering, and bug-class
  proof rules.
- `references/workflows/durable-notes.md` — single-home placement across GitHub issues, PRs, repo docs, and untracked
  `scratch/`.
- `references/workflows/feature-build.md` — Small/Medium/Big sizing, architecture and UX risk gates, and discoverability
  rules.
- `references/workflows/investigate.md` — evidence-first cross-layer trace and pre-patch handoff.
- `references/workflows/issue-submission.md` — visible-facts intake mapped to `.github/ISSUE_TEMPLATE/*` and approval
  gates.
- `references/workflows/refactor-handoff.md` — safe extraction queue, blocker classification, and architecture-checked
  handoffs.
- `references/workflows/review-and-pr.md` — review framing, PR shipping gates, `.github/pull_request_template.md`, and
  after-push thread ledgers.

## Aligned Templates and Proof Packs

- `references/templates/bugfix-verification.template.json` — bugfix verification schema aligned with De-Koi ledgers.
- `references/templates/risk-claim-matrix.template.json` — claim-boundary matrix aligned with `proof-health.mjs`.
- `references/templates/reviewer-thread-ledger.template.json` — review-thread disposition ledger aligned with
  `pr-health.mjs` and `proof-health.mjs`.
- `references/templates/pr-proof-block.md` — concise PR proof block for validation notes.
- `references/templates/status-snippets.md` — compact chat and report closeout snippets.
- `references/templates/contract-lane-gate.template.json` — De-Koi team-owned contract lane gate schema.
- `references/bug-class-proof-packs.md` — De-Koi team-owned bug-class invariant packs.

## Rewritten Core Documents

Authored specifically for De-Koi rather than copied verbatim from the upstream pack:

- `SKILL.md` — De-Koi priority hierarchy, scaled boundary gate, credit-aware defaults, proof ladder, and code smell
  guard.
- `agents/openai.yaml` — De-Koi agent interface metadata.
- `references/de-koi-overrides.md` — explicit mapping of upstream pack assumptions to De-Koi reality.
- `references/proof-templates.md` — index of templates, `.agents/automation/scripts/*` commands, and self-review
  checklist.
- `references/source-map.md` — this provenance map.

## Omitted Upstream Pack Components

- Pack-distribution scripts, cross-repo sync installers, and external template-scaffolding CLIs from the upstream pack
  are omitted. De-Koi maintains its own repo-local automation scripts under `.agents/automation/scripts/` and tests them
  with `pnpm check:agent-workflow`.

## Local De-Koi Assumptions

- Canonical repository and PR target: `The-Koi-Pond/De-Koi` (`main`).
- Layered runtime: React-free `src/engine`, UI features in `src/features`, runtime wrappers in `src/shared/api`, and
  privileged Tauri/HTTP Rust capabilities in `src-tauri`.
- Four isolated product modes: `chat` (Conversation), `roleplay`, `fanfic`, and `trance`.
- No root `CHANGELOG.md`; user-visible discoverability is tracked in `src/features/shell/discovery/`.
- All local ledgers, captures, and temporary proof assets stay untracked in `scratch/`.
- Baseline verification commands: `pnpm typecheck`, `pnpm build`, `pnpm check:architecture`, `pnpm check:docs`,
  `pnpm check:agent-workflow`, `cargo check --manifest-path src-tauri/Cargo.toml`, and `pnpm check`.
