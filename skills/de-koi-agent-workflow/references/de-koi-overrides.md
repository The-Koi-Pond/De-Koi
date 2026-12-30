# De-Koi Workflow Overrides

This reference maps generic assumptions from `cha1latte/chai-agent-workflow-pack` to De-Koi's concrete repository
layout, scripts, and governance rules.

## Architecture Documentation

- Treat `AGENTS.md` and `skills/de-koi-architecture-guard/SKILL.md` as the primary architecture authority.
- Consult `docs/developer/architecture.html`, `docs/developer/modules.html`, `docs/developer/impact-areas.html`,
  `docs/uml/Refactor`, and `src/shared/api/README.md` for layer ownership and boundary context.
- Preview developer docs locally with `pnpm docs:dev` (served on `http://127.0.0.1:4174/`); never add or invoke a
  `pnpm docs` script.

## Release Notes and Changelog Policy

- De-Koi does **not** maintain a root `CHANGELOG.md`.
- Track user-facing and developer-facing impact through:
  - `src/features/shell/discovery/` when adding or materially changing a user-discoverable feature, mode, panel,
    setting, import path, agent, media tool, or advanced workflow (checked by `pnpm check:discovery`).
  - `AGENTS.md` Current Map when adding, moving, or removing a durable feature area.
  - `README.md`, `CONTRIBUTING.md`, `docs/developer/`, or repo `skills/` when documentation changes.
  - The PR description's `Docs and release impact` and `Feature Discoverability` sections.

## Transient Notes vs Durable Records

- Keep ephemeral automation ledgers, captured JSON snapshots, local repro harnesses, and temporary screenshots strictly
  under untracked `scratch/`.
- Never commit `scratch/` files; both `pnpm check:scratch` and `pnpm check:agent-workflow` fail if anything under
  `scratch/` is tracked by git.
- Put durable bug reports, feature proposals, and follow-up debt in GitHub Issues; put slice rationale and verification
  evidence in PR bodies; put permanent repo guidance in `docs/`, `AGENTS.md`, or `skills/`.

## Canonical Automation Scripts and Direct Fallbacks

De-Koi's workflow helpers live under `.agents/automation/scripts/` and are verified by `pnpm check:agent-workflow`:

- `node .agents/automation/scripts/automation-ledger.mjs` — create, update, trace, and validate `scratch/` ledgers.
- `node .agents/automation/scripts/proof-health.mjs <ledger> [--json]` — validate risky claim boundaries, contract lane
  gates, proof rows, grounded facts, and manual blockers.
- `node .agents/automation/scripts/pr-health.mjs <pr-number> [--repo The-Koi-Pond/De-Koi] [--ledger <path>] [--for-ready]`
  — check mergeability, CI checks, paginated unresolved review threads, PR template headings, evidence links, and proof
  health.
- `node .agents/automation/scripts/publish-evidence.mjs --url <github-or-gist-url> [--ledger <path>]` — record
  reviewer-visible proof URLs in a ledger without committing screenshots.
- `node .agents/automation/scripts/risk-classifier.mjs` — shared risk classification used by `proof-health.mjs` and
  `pr-health.mjs`.

When `gh` CLI calls are blocked by shell/sandbox restrictions, capture the PR and review-thread JSON directly and pass
`--pr-json <path>` and `--threads-json <path>` to `pr-health.mjs`, or run the equivalent direct `gh` commands listed in
`fallbackCommands` / `offlineCaptureCommands`.

## Branch, Remote, and PR Target

- The canonical repository and PR base branch is `The-Koi-Pond/De-Koi` targeting `main`.
- Keep the primary checkout clean on `main` and do branch work in a dedicated worktree.
- For shipping, prefer `gh`-authenticated HTTPS publishing (`gh auth setup-git` then HTTPS `git push` to `origin`) if
  an SSH push fails.
- Never self-name AI, tool, or provider authorship in branch names, commit subjects, PR titles/bodies, issues, trailers,
  or release notes (`pnpm check:workflow-names`).

## GitHub Templates

- Bug reports: `.github/ISSUE_TEMPLATE/issue_report.md`
- Feature requests: `.github/ISSUE_TEMPLATE/feature_request.md`
- Pull requests: `.github/pull_request_template.md`

`pr-health.mjs` enforces the required PR template headings (`Linked issue`, `Why this change`, `What changed`,
`Validation`, `Docs and release impact`, and `UI evidence`) and verifies that checked validation boxes match real
evidence in the PR body or CI rollup. Keep `Architecture impact` and `Feature Discoverability` completed as well.

## UI UX Risk and Runtime Proof Naming

- Classify visible UI changes by UX risk (layout, responsive, theme, empty/error states, and multi-mode surfaces across
  `chat`, `roleplay`, `fanfic`, and `trance`).
- Name the exact runtime tested: Tauri desktop (`pnpm tauri dev`), web shell (`pnpm dev`), hosted/remote runtime
  (`de-koi-server` HTTP path), or Playwright/jsdom harness. Never imply desktop or remote-runtime verification from a
  web-only check.
- Keep local screenshots in `scratch/`. For PR handoff, attach screenshots or recordings to GitHub or a gist and record
  their URLs via `publish-evidence.mjs --url ...`. Do not commit temporary PR screenshots under `docs/pr-evidence/`;
  `--allow-committed-evidence` is reserved strictly for intentional repository documentation assets.

## Issue Intake Duplicate Check

- Before drafting or submitting a GitHub issue, search open and recently closed issues in `The-Koi-Pond/De-Koi` for
  duplicates, regressions of prior fixes, or parent tracking issues.
- Record any matching issue numbers in `Additional context` (or recommend commenting on the existing issue instead of
  opening a duplicate).
