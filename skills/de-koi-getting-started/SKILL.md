---
name: de-koi-getting-started
description: "Guide new contributors and coding agents through onboarding in De-Koi by serving local developer docs, giving a layered repo tour, running the Tauri desktop app or hostable server, walking through manual workflow tests, and capturing structured bug reports before making code edits."
---

# De-Koi Getting Started

Use this skill when someone asks "how do I get started?", "walk me through De-Koi", "how do I run and test this repo?", or otherwise asks for contributor or agent onboarding.

## Onboarding Flow

Follow these steps in order:

1. **Start the local developer docs**:
   - Run `pnpm docs:dev` (never `pnpm docs`, which collides with package documentation behavior).
   - Give the user `http://127.0.0.1:4174/` so they can browse Overview, Getting Started, Run and Build, Architecture, Modules, Extensions, and Impact Areas.
2. **Give a concise layered repo tour**:
   - `src/app`: React bootstrap, providers, shell chrome, sidebars, and startup sync.
   - `src/features`: UI feature layers flowing downward (`shell -> modes -> runtime -> catalog`).
   - `src/engine`: React-free product rules and mode orchestration (`chat`, `roleplay`, `fanfic`, `trance`), accepting capability ports from `src/engine/capabilities`.
   - `src/shared/api`: Typed frontend wrappers that bind engine ports and feature calls to embedded Tauri or the hostable Rust HTTP runtime.
   - `src-tauri`: Embedded Tauri host, hostable `de-koi-server` binary, HTTP server/dispatch, command modules, and focused Rust capability crates.
3. **Install and run the app**:
   - Run `pnpm install` then `pnpm tauri dev` (Vite serves on strict port `1420`).
   - When testing hosted or remote-runtime behavior, also show `cargo run --manifest-path src-tauri/Cargo.toml --bin de-koi-server` (default `http://127.0.0.1:8787`).
4. **Guide a real manual testing pass**:
   - Walk through the core workflows in `references/onboarding-flow.md`: Conversation, Roleplay, Fanfic, Trance/Scripts, Deki-senpai, Settings/Connections/Providers, Imports/Exports, and optional Remote Runtime.
5. **Capture bugs cleanly**:
   - Record any failure using the structured bug report template in `references/onboarding-flow.md` and map it to its real architectural owner before proposing edits.

## Stop Condition

Do **not** edit source code during an onboarding request. Complete the docs setup, repo tour, app run, and workflow testing first. Switch to editing only after the user gives a concrete bug report or explicit feature request — then load `skills/de-koi-bugfix-discipline/SKILL.md` and `skills/de-koi-architecture-guard/SKILL.md` (plus `skills/de-koi-mode-separation/SKILL.md` for mode work).

## References

- `references/onboarding-flow.md` — full command list, Linux WebKit fallbacks, remote runtime setup, first manual testing checklist, bug report template, and owner mapping.
- `docs/developer/getting-started.html` and `docs/developer/run-build.html` — interactive developer docs served at `http://127.0.0.1:4174/`.
