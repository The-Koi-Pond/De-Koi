# Repository Skills (`skills/de-koi-*`) — Content & Verification Contract

Clean-room specification for replacing all 29 legacy files under `skills/de-koi-*` (`848` Marinara lines):

**Group A — Core Architecture, Mode, Bugfix, Onboarding & Secrets Skills (12 files):**

1. `skills/de-koi-architecture-guard/SKILL.md`
2. `skills/de-koi-architecture-guard/references/repo-layout.md`
3. `skills/de-koi-architecture-guard/references/dependency-boundaries.md`
4. `skills/de-koi-mode-separation/SKILL.md`
5. `skills/de-koi-mode-separation/agents/openai.yaml`
6. `skills/de-koi-mode-separation/references/mode-impact-map.md`
7. `skills/de-koi-bugfix-discipline/SKILL.md`
8. `skills/de-koi-bugfix-discipline/references/impact-brief-template.md`
9. `skills/de-koi-getting-started/SKILL.md`
10. `skills/de-koi-getting-started/agents/openai.yaml`
11. `skills/de-koi-getting-started/references/onboarding-flow.md`
12. `skills/de-koi-secrets-detection.md`

**Group B — Agent Workflow Skill, Cards & Templates (17 files):** 13. `skills/de-koi-agent-workflow/SKILL.md` 14. `skills/de-koi-agent-workflow/agents/openai.yaml` 15. `skills/de-koi-agent-workflow/references/de-koi-overrides.md` 16. `skills/de-koi-agent-workflow/references/proof-templates.md` 17. `skills/de-koi-agent-workflow/references/source-map.md` 18. `skills/de-koi-agent-workflow/references/workflows/bugfix.md` 19. `skills/de-koi-agent-workflow/references/workflows/durable-notes.md` 20. `skills/de-koi-agent-workflow/references/workflows/feature-build.md` 21. `skills/de-koi-agent-workflow/references/workflows/investigate.md` 22. `skills/de-koi-agent-workflow/references/workflows/issue-submission.md` 23. `skills/de-koi-agent-workflow/references/workflows/refactor-handoff.md` 24. `skills/de-koi-agent-workflow/references/workflows/review-and-pr.md` 25. `skills/de-koi-agent-workflow/references/templates/bugfix-verification.template.json` 26. `skills/de-koi-agent-workflow/references/templates/risk-claim-matrix.template.json` 27. `skills/de-koi-agent-workflow/references/templates/reviewer-thread-ledger.template.json` 28. `skills/de-koi-agent-workflow/references/templates/pr-proof-block.md` 29. `skills/de-koi-agent-workflow/references/templates/status-snippets.md`

---

## 1. Automated Verification Contract (`pnpm check:docs` & `pnpm check:agent-workflow`)

- Every one of the 5 core `SKILL.md` files (`de-koi-architecture-guard`, `de-koi-mode-separation`, `de-koi-bugfix-discipline`, `de-koi-getting-started`, `de-koi-agent-workflow`) MUST begin with YAML frontmatter declaring `name:` (exact folder name) and `description:` (single-line quoted string, **>= 40 characters**).
- None of the files may contain any of the 5 forbidden stale guidance snippets checked by `scripts/check-docs.mjs` (never write `This repository is an active refactor branch.`, `Use the \`refactor\` branch copy of this documentation`, `Engine --> API`, or `Final-shape Tauri command wrappers live here once real commands exist.`).
- All JSON template files must be valid JSON and keep exact top-level schema keys compatible with `.agents/automation/scripts/automation-ledger.mjs` and `proof-health.mjs`.
- All files must pass `pnpm format:check` (Prettier) and `pnpm check:line-endings` (LF).
- Note: Do NOT touch `skills/de-koi-agent-workflow/references/bug-class-proof-packs.md` or `templates/contract-lane-gate.template.json` (already team-owned).

---

## 2. Group A Content Requirements

### `de-koi-architecture-guard` (`SKILL.md`, `references/repo-layout.md`, `references/dependency-boundaries.md`)

- **`SKILL.md`**: Frontmatter `name: de-koi-architecture-guard` + rich description. Protects layered Tauri + hostable Rust runtime architecture: UI feature layers (`shell -> modes -> runtime -> catalog`), React-free `src/engine` receiving capability ports from `src/engine/capabilities` (implemented at feature/app edge via `src/shared/api`), explicit HTTP pipeline (`shared/api` -> `tauri-client.ts` / `remote-runtime.ts` allowlist -> `/api/invoke` or dedicated `http_server.rs` route -> `http_dispatch.rs` -> focused Rust crate/module), file-splitting discipline, direct owner imports, and stop conditions. References `references/repo-layout.md`, `references/dependency-boundaries.md`, and `docs/uml/Refactor`.
- **`references/repo-layout.md`**: Quick directory map pointing to `docs/developer/{architecture,modules,impact-areas}.html` and `docs/uml/Refactor`. Covers TypeScript (`src/app`, `src/features/{catalog,runtime,modes,shell}`, `src/shared`, `src/shared/api`, `src/engine`), 8 Engine Layers (`contracts`/`core` -> `capabilities` -> `shared` -> `entities` -> `repositories` -> `generation-core` -> `agents-runtime` -> `generation` -> `modes/{chat,roleplay,fanfic,trance}`), Rust (`src-tauri/src`, `commands/`, `http_dispatch.rs`/`http_server.rs`, `crates/{core,security,storage,assets,llm,integrations,sidecar}`), hostable runtime flow diagram, and UI feature owners (using curated public entrypoints `index.ts`, `shell.ts`, `query-keys.ts`, `types.ts`).
- **`references/dependency-boundaries.md`**: Allowed vs Forbidden import rules (`shell -> modes -> runtime -> catalog`, no `src/engine` imports of React/Zustand/`@tauri-apps/api`/`src/shared/api`, no cross-mode imports among `chat`/`roleplay`/`fanfic`/`trance`, no `src/shared` importing `src/features`/`src/app`, no cross-package private folder imports, no raw feature `tauri-client`/`fetch` calls), placement decision checklist, file-splitting guidance, and public-entrypoint vs convenience-barrel rules.

### `de-koi-mode-separation` (`SKILL.md`, `agents/openai.yaml`, `references/mode-impact-map.md`)

- **`SKILL.md`**: Frontmatter `name: de-koi-mode-separation`. Enforces strict isolation among sibling product modes (`chat`/conversation, `roleplay`, `fanfic`, `trance`; Game mode was removed in October 2026 and must not be reintroduced). Covers mode owners, before/after edit checks, sharing rules (share lower-layer primitives only, never orchestration/prompts/memory semantics), and rejection rules.
- **`agents/openai.yaml`**: `interface` with `display_name: "De-Koi Mode Separation"`, concise `short_description`, and `default_prompt`.
- **`references/mode-impact-map.md`**: Owner paths, responsibilities, and forbidden responsibilities for Chat, Roleplay, Fanfic, and Trance, allowed shared lower layers (`engine/{contracts,shared,entities,repositories,generation-core,generation}`, `shared/components`, `features/modes/shared/{chat-ui,scene-ui}`, `features/runtime/{visuals,generation,world-state,tracker}`), and impact report questions.

### `de-koi-bugfix-discipline` (`SKILL.md`, `references/impact-brief-template.md`)

- **`SKILL.md`**: Frontmatter `name: de-koi-bugfix-discipline`. Feedback-loop-first diagnosis & root-cause repair: 1-sentence failing behavior, cheapest deterministic repro loop (existing test -> temporary uncommitted harness -> route/module repro -> browser/Tauri proof -> manual script), ranked falsifiable hypotheses for nontrivial bugs, temporary `[DEBUG-<short-id>]` log cleanup, no patch layering (no fake success, silent catches, broad defaults, UI-only masks, cross-layer shortcuts), commit discipline, and matching verification commands (`pnpm typecheck`, `pnpm build`, `cargo check --manifest-path src-tauri/Cargo.toml`, `pnpm check:docs`).
- **`references/impact-brief-template.md`**: Concise templates for Before Editing, After Editing, Tiny Local Receipt (`Claim / Proof / Validation / Files / Risk / Vault`), Root Cause Checklist, and good vs bad commit examples.

### `de-koi-getting-started` (`SKILL.md`, `agents/openai.yaml`, `references/onboarding-flow.md`)

- **`SKILL.md`**: Frontmatter `name: de-koi-getting-started`. Turns onboarding requests into a practical session: start docs via `pnpm docs:dev` (`http://127.0.0.1:4174/`), layered repo tour, `pnpm install` + `pnpm tauri dev`, manual workflow testing across modes/settings/imports/providers, structured bug reporting, and stop condition (no code edits during onboarding without a concrete bug/feature).
- **`agents/openai.yaml`**: `interface` with `display_name: "De-Koi Getting Started"`, `short_description`, `default_prompt`.
- **`references/onboarding-flow.md`**: Step-by-step onboarding reference covering `pnpm docs:dev` (never `pnpm docs`), layered repo map, run/check/remote-runtime (`de-koi-server` at `http://127.0.0.1:8787`) commands, first manual testing checklist, bug report shape + owner mapping, and transition into fixing mode.

### `skills/de-koi-secrets-detection.md`

- Reference patterns for scanning hardcoded credentials across Cloud Providers (AWS access/temp/secret, GCP), AI Providers (OpenAI, Anthropic, DeepSeek), Payment/SaaS (Stripe live, Slack), Version Control (GitHub PAT/OAuth), Auth Tokens (JWT, PEM private keys), Database connection strings (PostgreSQL/MySQL/MongoDB non-local), and Generic High-Entropy vars; Ignore lists (files, placeholder values, local hosts, public keys, integrity hashes); and Severity tiers (Blocking / High / Medium).

---

## 3. Group B Content Requirements (`skills/de-koi-agent-workflow/`)

- **`SKILL.md`**: Frontmatter `name: de-koi-agent-workflow`. De-Koi's repo-local workflow overlay (adapted from `cha1latte/chai-agent-workflow-pack`) keeping `AGENTS.md` and owner skills authoritative. Covers priority hierarchy, companion skills & lane card index, scaled repo boundary gate, core loop, credit-aware defaults (ordinary bugfixes stay local until explicit ship request; proof ladder before browser automation; durable-test rationale criteria), risky-work claim-boundary proof & negative controls (referencing `references/bug-class-proof-packs.md`), communication rules, tool capability fallback, and code smell guard.
- **`agents/openai.yaml`**: `interface` with `display_name: "De-Koi Agent Workflow"`, `short_description`, `default_prompt`.
- **`references/de-koi-overrides.md`**: Maps workflow-pack assumptions to De-Koi reality (architecture docs, no root `CHANGELOG.md`, transient notes vs GitHub issues/PRs, `.agents/automation/scripts/*` canonical helpers with direct fallbacks, `The-Koi-Pond/De-Koi:main` branch/PR target, `.github/ISSUE_TEMPLATE/{issue_report,feature_request}.md`, `.github/pull_request_template.md`, UI UX risk & runtime proof naming, issue intake duplicate check).
- **`references/proof-templates.md`**: Index of `bug-class-proof-packs.md` and `templates/*`, manual verification script shape, final report shape (including Debt & Mud-risk classification), canonical `.agents/automation/scripts/*` paths & `pnpm check:agent-workflow`, and maintainer self-review checklist.
- **`references/source-map.md`**: Provenance map from `cha1latte/chai-agent-workflow-pack` (`2dfc66070c476abffd0be520b6094319999ccdb5`) showing derived workflow cards, imported templates, rewritten core docs, omitted pack-distribution scripts, and local De-Koi assumptions.
- **7 workflow cards (`references/workflows/*.md`)**:
  - `bugfix.md`: Core loop, local-by-default vs PR gate, fast/cheap tiering (tiny local path vs full ledger), proof rule (`../bug-class-proof-packs.md`), common evidence by bug class.
  - `durable-notes.md`: Exactly-one classification, capture triggers, GitHub issues/PRs vs repo docs placement, bug ownership identity lookup (`git config` / `gh auth status`), no secrets/local paths.
  - `feature-build.md`: Small/Medium/Big sizing, scaled architecture gate, UX risk tiers & proof ladder, code smell guard, docs/release-notes policy.
  - `investigate.md`: Evidence-first symptom capture, cross-layer trace, root cause/hypothesis & blast radius before patching, lane handoff.
  - `issue-submission.md`: Bug vs feature routing, visible-facts-only intake, screenshot attachment gate, `.github/ISSUE_TEMPLATE/*` + live labels gate, draft-vs-post approval rule.
  - `refactor-handoff.md`: Refactor operating rules, safe extraction queue (one pure helper cluster + focused proof per PR), blockers vs review notes, refactor proof shape.
  - `review-and-pr.md`: Code review / quick check / formal team review framing, PR shipping gates (dirty tree, `main` target, no AI/tool authorship self-naming, `pnpm check`, durable-test rationale, PR template + closing keywords, draft default), after-push thread ledger & check monitoring, maintainer self-review checklist.
- **5 templates (`references/templates/*`)**:
  - `bugfix-verification.template.json`: JSON object with exact keys `coreClaim`, `scope` (`inScope`, `outOfScope`, `intendedFiles`, `riskFlags`), `reproduction` (`steps`, `reproducedBeforeFix`, `beforeEvidence`), `riskClaimMatrix`, `verification` (`originalReproPassed`, `edgeRowsTested`, `negativeRowsTested`, `afterEvidence`, `baselineCommand`, `baselinePassed`), `manualBlockers` (`[{ item, blockingCoreClaim, reason }]`), `pr` (`url`, `evidencePublished`, `checks`, `automatedReview`).
  - `risk-claim-matrix.template.json`: JSON array with 1 object having exact keys `coreClaim`, `riskType`, `entrypoints`, `currentPathsOrFormats`, `legacyPathsOrFormats`, `positiveRowsTested`, `negativeRowsTested`, `groundTruthFacts`, `userActionCopy`, `manualBlockers`.
  - `reviewer-thread-ledger.template.json`: JSON array with 1 object having exact keys `threadId`, `source`, `finding`, `classification` (`"fix"`), `disposition`, `commitOrReason`, `approvedReplyText`, `postedStatus` (`"not posted"`), `humanResolutionRequired` (`false`).
  - `pr-proof-block.md`: Markdown proof template (`Core claim`, `Verification run`, `Evidence`, `Risk coverage: Positive rows / Negative controls / Untested/manual blockers`, `Manual verification requested`).
  - `status-snippets.md`: Compact chat/report shapes (`Status`, `Done`, `Claim`, `Verdict`, `Debt`, `Mud risk`, `PR`, `Decision`).
