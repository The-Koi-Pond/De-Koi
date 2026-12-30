# Durable Notes Workflow Card

Use this card when deciding whether an observation, decision, bug, or follow-up should be recorded durably and where it
belongs.

## Exactly-One Classification Rule

Every piece of knowledge gets **exactly one** canonical home—or stays ephemeral in `scratch/` if it only matters for
the current session. Never copy the same decision into a PR body, an issue, a repo doc, and a skill file at the same
time; store it in its single owner and link to it from everywhere else.

## Capture Triggers

Create or update a durable record only when at least one trigger applies:

- A bug, regression, or edge case is discovered outside the current slice and will not be fixed right now.
- An architecture boundary, mode rule, or runtime contract changes permanently.
- A durable feature area is added, moved, or deleted (requires updating `AGENTS.md` Current Map).
- A user-discoverable feature, mode, panel, setting, or workflow is added or materially changed (requires updating
  `src/features/shell/discovery/`).
- A recurring contributor gotcha or verification failure would otherwise waste future sessions.
- The user explicitly asks to save a note, decision, or follow-up item.

## Placement Rules: GitHub vs Repo Docs vs Scratch

- **GitHub Issue (`The-Koi-Pond/De-Koi`)**: Unfixed bugs, reproducible regressions, feature requests, and deferred
  cleanup or debt items. Draft via `issue-submission.md` and get explicit approval before creating.
- **GitHub PR Description / Review Threads**: Slice rationale, architecture impact, verification commands, proof links,
  and reviewer thread dispositions tied to one specific change.
- **Tracked Repo Docs (`AGENTS.md`, `docs/developer/`, `docs/`, `skills/`)**: Stable repository conventions, developer
  onboarding/run/build docs, architecture/schema docs, and agent workflow rules. Remember that De-Koi has no root
  `CHANGELOG.md`.
- **Untracked `scratch/`**: Session automation ledgers, raw JSON captures, debug notes, temporary repro harnesses, and
  local screenshots. Never commit anything under `scratch/` (`pnpm check:scratch`).

## Bug Ownership Identity Lookup

When recording ownership, attribution, or whether a local contributor authored a branch or issue:

- Inspect local git identity (`git config user.name`, `git config user.email`) and GitHub authentication status
  (`gh auth status`) when relevant instead of guessing.
- Attribute issues and commits strictly to measured repository or GitHub facts.
- Never invent blame, speculate about maintainer intent, or add AI/tool authorship names to notes, issues, PRs, or
  commits.

## Hygiene and Safety

- Never place API keys, OAuth tokens, provider secrets, private chat transcripts, or user data in repo docs, commit
  messages, issues, or PRs.
- Strip machine-local absolute file paths (such as user home directories or local worktree paths) before publishing any
  external text or updating tracked docs.
- Run `pnpm check:docs` whenever editing `AGENTS.md`, `docs/developer/`, or `skills/` files.
