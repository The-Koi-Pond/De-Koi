# Repository Tooling, Configs, Security Policy & Pre-Alpha Workflow — Behavior Contract

Clean-room specification for replacing 20 legacy repository tooling, configuration, policy, and manual workflow files:

**Group A — Build, Lint, Architecture & Test Tooling (10 files):**

1. `.dependency-cruiser.cjs`
2. `eslint.config.js`
3. `scripts/check-docs.mjs`
4. `scripts/run-vite.mjs`
5. `scripts/check-rust-structure.mjs`
6. `scripts/run-tauri.mjs`
7. `tsconfig.json`
8. `tsconfig.node.json`
9. `lighthouserc.cjs`
10. `playwright.config.ts`

**Group B — Repo Policy, Ignore Lists, HTML Entry & Workflows (10 files):** 11. `deny.toml` 12. `SECURITY.md` 13. `.github/agents/chai-workflow.md` 14. `.github/dependabot.yml` 15. `.github/workflows/prealpha-platform-builds.yml` 16. `.gitignore` 17. `.dockerignore` 18. `.prettierignore` 19. `.prettierrc.json` 20. `index.html`

All files must preserve exact automated gate behavior (`pnpm check:deterministic`, `pnpm format:check`, `pnpm build`, `pnpm typecheck`, `pnpm test:scripts`, `cargo deny`). No AI/tool authorship attribution or personal emails.

---

## Group A — Build, Lint, Architecture & Test Tooling

### 1. `.dependency-cruiser.cjs`

CommonJS config exporting `{ forbidden, options }`:

- Dynamically scans `src/features/{catalog,runtime,shell}/*` and `src/features/modes/*` (expanding `src/features/modes/shared/*` subdirectories instead of `modes/shared` itself), sorted alphabetically, to generate per-package `no-cross-package-private-imports-<pkg>` error rules blocking imports from `^src/(app|shared|engine|features/(?!<escapedPkg>/))` into `^src/features/<escapedPkg>/(components|hooks|stores|state|lib|api|encounter)/`.
- Core `forbidden` error rules:
  - `no-circular`: `to: { circular: true }`.
  - `shared-must-not-import-features`: `^src/shared/` → `^src/features/`.
  - `shared-must-not-import-app`: `^src/shared/` → `^src/app/`.
  - `engine-must-not-import-tauri-adapters`: `^src/engine/` → `^src/shared/api/`.
  - `engine-must-not-import-tauri-runtime`: `^src/engine/` → `^node_modules/@tauri-apps/api/`.
  - `engine-must-not-import-react`: `^src/engine/` → `^node_modules/(react|react-dom)/`.
  - `engine-must-not-import-zustand`: `^src/engine/` → `^node_modules/zustand/`.
  - `catalog-must-not-import-higher-feature-layers`: `^src/features/catalog/` → `^src/features/(runtime|modes|shell)/`.
  - `runtime-must-not-import-higher-feature-layers`: `^src/features/runtime/` → `^src/features/(modes|shell)/`.
  - `modes-must-not-import-shell`: `^src/features/modes/` → `^src/features/shell/`.
  - Mode isolation rules (bidirectional across `chat`/`conversation`, `roleplay`, `game`, `fanfic`, `trance`, including `game-assets` for `fanfic` and `trance`):
    - `chat-mode-must-not-import-roleplay-game-or-fanfic`
    - `roleplay-mode-must-not-import-chat-game-or-fanfic`
    - `game-mode-must-not-import-chat-roleplay-or-fanfic`
    - `fanfic-mode-must-not-import-chat-roleplay-or-game`
    - `trance-mode-must-not-import-other-modes`
  - `shared-mode-ui-must-not-import-concrete-modes`: `^src/features/modes/shared/` → `^src/features/modes/(conversation|roleplay|game|fanfic|trance)/`.
- `options`: `doNotFollow: { path: "node_modules" }`, `tsConfig: { fileName: "tsconfig.json" }`, `tsPreCompilationDeps: true`, `combinedDependencies: true`, `exclude: { path: "(^dist/|^node_modules/|\\.d\\.ts$)" }`, `reporterOptions: { dot: { collapsePattern: "node_modules/[^/]+" } }`.

### 2. `eslint.config.js`

ESM flat config using `@eslint/js`, `eslint-plugin-boundaries`, `eslint-plugin-import-x`, `eslint-plugin-react-hooks`, and `typescript-eslint`:

- `linterOptions: { reportUnusedDisableDirectives: false }`.
- Ignores: `dist/**`, `packages/*/dist/**`, `node_modules/**`, `src-tauri/**`, `docs/**`, `public/**`, `coverage/**`, `playwright-report/**`, `test-results/**`.
- Base TS/TSX block (`src/**/*.{ts,tsx}`): TS parser (latest, module, JSX), plugins `@typescript-eslint`, `boundaries`, `import-x`, `react-hooks`, TypeScript import resolver (`tsconfig.json`), `boundaries/elements` (`app`, `features`, `engine`, `shared`), `react-hooks/rules-of-hooks: "error"`, `react-hooks/exhaustive-deps: "warn"`, and `no-restricted-imports` blocking `@/features/*/{components,hooks,stores}/*`.
- Scoped `no-restricted-imports` blocks:
  - `src/shared/**/*.{ts,tsx}`: block `@/features/*` / relative `features/*` and `@/app/*` / relative `app/*`.
  - `src/engine/**/*.{ts,tsx}`: block `react`, `react-dom`, `zustand`, `@tauri-apps/api`, `@tauri-apps/api/*`, `@/shared/api/*`, and `../../shared/api/*`, `../../../shared/api/*`.
  - `src/engine/modes/{chat,roleplay,game}/**/*.{ts,tsx}`: block cross-mode imports among `chat`, `roleplay`, `game`.
- `js.configs.recommended.rules` on `src/**/*.{js,jsx,mjs,cjs,ts,tsx}`.
- `tseslint.configs.recommended.slice(1)` scoped to `src/**/*.{ts,tsx}`.
- Pragmatic TS relaxations on `src/**/*.{ts,tsx}`: `@typescript-eslint/no-empty-object-type: "off"`, `@typescript-eslint/no-explicit-any: "off"`, `@typescript-eslint/no-unused-vars: ["warn", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_", ignoreRestSiblings: true, varsIgnorePattern: "^_" }]`, `no-empty-pattern: "off"`, `no-undef: "off"`.
- Mutation wrapper guard (`src/**/*.{ts,tsx}` ignoring `src/shared/hooks/use-mutation.ts` and `src/**/*.{spec,test}.{ts,tsx}`): `@typescript-eslint/no-restricted-imports` blocking `useMutation` from `@tanstack/react-query` so callers use `src/shared/hooks/use-mutation`.

### 3. `scripts/check-docs.mjs`

ESM verification script run by `pnpm check:docs`:

- Verifies all required docs exist on disk: `AGENTS.md`, `README.md`, `package.json`, `src/shared/README.md`, `src/shared/api/README.md`, all 7 HTML files + `docs.css` + `shared.js` in `docs/developer/`, `docs/database-schema.md`, `docs/legacy-database-schema.md`, all 5 core skill files (`skills/de-koi-{architecture-guard,mode-separation,bugfix-discipline,getting-started,agent-workflow}/SKILL.md`), plus recursively collected `skills/**` matching `/SKILL.md`, `/agents/openai.yaml`, or `/references/*.md`.
- Runs `scripts/generate-storage-schema.mjs --check` and `scripts/generate-legacy-storage-schema.mjs --check --skip-missing` via `execFile` (`windowsHide: true`).
- For every HTML file in `docs/developer/`:
  - Asserts all 7 sibling nav links (`./index.html`, `./getting-started.html`, `./run-build.html`, `./architecture.html`, `./modules.html`, `./extensions.html`, `./impact-areas.html`) appear in `href="..."`.
  - Resolves every non-HTTP/non-hash/non-mailto `href` and `src` relative to the HTML file's directory and asserts it exists via `access`.
- Counts `class="mermaid"` matches across all HTML files and fails if `< 6`.
- Checks `docs/developer/run-build.html` contains `pnpm install`, `pnpm tauri dev`, `pnpm tauri build`, `pnpm docs:dev`.
- Checks `AGENTS.md` contains `pnpm check:docs`.
- Checks each of the 5 core `SKILL.md` files has YAML frontmatter declaring `name` and `description` (`description.length >= 40`).
- Scans all `.md` and `.html` required docs against the 5 forbidden stale guidance snippets (`This repository is an active refactor branch.`, `Use the \`refactor\` branch copy of this documentation`, `Pre-Alpha Platform Builds</strong> from GitHub Actions on the\n <code>refactor</code> branch`, `Engine --> API`, `Final-shape Tauri command wrappers live here once real commands exist.`).
- Checks `src/shared/api/README.md` contains `Engine code must not import this folder`.
- Checks `package.json`: `scripts["docs:dev"] === "node scripts/run-vite.mjs docs/developer --host 127.0.0.1 --port 4174"` and `scripts.docs` is NOT defined.
- Prints `Checked <count> docs and repo guidance files.` on success.

### 4. `scripts/run-vite.mjs`

ESM wrapper that launches local `node_modules/vite/bin/vite.js` using a Vite-compatible Node runtime (`>= 20.19` or `>= 22.12` or `> 22`):

- If `process.versions.node` satisfies the floor, runs `process.execPath` directly.
- Otherwise checks `DE_KOI_NODE`, `MARINARA_NODE`, and standard Homebrew/macOS Node 24/22 paths, querying `-p process.versions.node`.
- Falls back to `npx`/`npx.cmd -y node@22 <viteBin>` (`shell: true` on `win32`).
- Forwards `process.argv.slice(2)`, `stdio: "inherit"`, propagates exit code or signal.

### 5. `scripts/check-rust-structure.mjs`

ESM guard verifying logical line-count caps and forbidden regex patterns on 4 Rust import files:

- `src-tauri/src/commands/storage/imports.rs`: max `80` lines; forbids `/\bfn\s+(normalize|parse|restore|import_marinara|import_st_preset)/`, `/\bserde_json::from_/`, `/\bstd::fs::/`.
- `src-tauri/src/commands/storage/imports/service.rs`: max `550` lines.
- `src-tauri/src/commands/storage/imports/marinara.rs`: max `750` lines.
- `src-tauri/src/commands/storage/imports/normalization.rs`: max `450` lines.
- Strips a single trailing `\r?\n` before counting lines. Prints all failures and exits `1`, or logs `Rust structure check passed.` on success.

### 6. `scripts/run-tauri.mjs`

ESM wrapper launching local `node_modules/@tauri-apps/cli/tauri.js`:

- Prepends `$CARGO_HOME/bin` (default `~/.cargo/bin`) to PATH (preserving case-insensitive PATH key on Windows) if present.
- When `argv[2] === "dev"`:
  - Checks `DE_KOI_TAURI_AUTO_DEVTOOLS === "1"` or legacy `MARINARA_TAURI_AUTO_DEVTOOLS === "1"`. If requested, sets `DE_KOI_TAURI_AUTO_DEVTOOLS="1"`, injects `--features devtools` before any `--` separator unless `devtools` is already specified via `--features` / `-f` / `--features=`, and on Windows appends `--remote-debugging-port=9222` to `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (if not already present) and logs info.
  - Logs platform Web Inspector hint on Linux (`WebKitGTK`) and macOS (`Safari Web Inspector`).
- Fails with clear message if local `@tauri-apps/cli` is missing; spawns with `shell: false`, `stdio: "inherit"`, propagating exit code/signal.

### 7. `tsconfig.json` & 8. `tsconfig.node.json`

- `tsconfig.json`: `target: "ES2022"`, `useDefineForClassFields: true`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `module: "ESNext"`, `skipLibCheck: true`, `moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, `resolveJsonModule: true`, `isolatedModules: true`, `noEmit: true`, `tsBuildInfoFile: "./node_modules/.tmp/tsconfig.tsbuildinfo"`, `jsx: "react-jsx"`, `paths: { "@/*": ["./src/*"] }`, `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`, `include: ["src"]`, `references: [{ "path": "./tsconfig.node.json" }]`.
- `tsconfig.node.json`: `composite: true`, `skipLibCheck: true`, `module: "ESNext"`, `moduleResolution: "bundler"`, `allowSyntheticDefaultImports: true`, `types: ["node"]`, `outDir: "./node_modules/.tmp/tsconfig-node"`, `tsBuildInfoFile: "./node_modules/.tmp/tsconfig.node.tsbuildinfo"`, `include: ["vite.config.ts", "vite.runner.config.ts"]`.

### 9. `lighthouserc.cjs`

CommonJS Lighthouse CI config (must satisfy `scripts/lighthouse-config.test.mjs`):

- `collect`: `startServerCommand: "pnpm preview --host 127.0.0.1 --port 4173"`, `startServerReadyPattern: "Local:"`, `url: ["http://127.0.0.1:4173/"]`, `numberOfRuns: 3`, `settings: { preset: "desktop" }`.
- `assert.assertions`: `categories:performance` error `minScore: 0.7`, `categories:accessibility` warn `minScore: 0.8`, `categories:best-practices` warn `minScore: 0.8`, `resource-summary:script:size` error `maxNumericValue: 1800000`, `resource-summary:stylesheet:size` error `maxNumericValue: 260000`.
- `upload`: `target: "temporary-public-storage"`.

### 10. `playwright.config.ts`

- Default preview port `4175`, overridable via `PLAYWRIGHT_PORT` (validated as integer `1..65535`).
- `testDir: "./tests/e2e"`, `fullyParallel: true`, `forbidOnly: !!process.env.CI`, `retries: process.env.CI ? 1 : 0`, `workers: process.env.CI ? 1 : undefined`, `reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list"`.
- `use: { baseURL: previewUrl, trace: "on-first-retry" }`.
- `webServer`: `pnpm preview --host 127.0.0.1 --port ${previewPort} --strictPort`, `url: previewUrl`, `reuseExistingServer: false`.
- `projects`: single `chromium` project using `devices["Desktop Chrome"]`.

---

## Group B — Repo Policy, Ignore Lists, HTML Entry & Workflows

### 11. `deny.toml`

`cargo-deny` v2 configuration (verified by `scripts/check-rust-advisory-boundaries.mjs` & `cargo deny`):

- `[graph]`: `all-features = true`.
- `[advisories]`: `version = 2`, `yanked = "warn"`, `unmaintained = "workspace"`, `ignore = ["RUSTSEC-2026-0543", "RUSTSEC-2026-0724"]` (documenting temporary waivers for `chrono` unmaintained `#1719` and Linux-only `zbus 5` in Tauri plugins).
- `[bans]`: `multiple-versions = "warn"`, `wildcards = "allow"`, `highlight = "all"`.
- `[sources]`: `unknown-registry = "deny"`, `unknown-git = "deny"`, `allow-registry = ["https://github.com/rust-lang/crates.io-index"]`, `allow-git = []`.
- `[licenses]`: `version = 2`, `confidence-threshold = 0.8`, `unused-allowed-license = "allow"`, `private = { ignore = true }`, `allow` list: `0BSD`, `Apache-2.0`, `Apache-2.0 WITH LLVM-exception`, `BSD-2-Clause`, `BSD-3-Clause`, `CDLA-Permissive-2.0`, `ISC`, `MIT`, `MIT-0`, `MPL-2.0`, `Unicode-3.0`, `Unlicense`, `Zlib`.

### 12. `SECURITY.md`

Freshly authored De-Koi security policy preserving all factual commitments:

- Supported versions: `main` and latest release supported; older builds and unsigned pre-alpha builds unsupported.
- Private reporting channels (no public issues/discussions/PRs): GitHub Security Advisories (preferred when available) or direct maintainer contact (`@Romuromylus` primary; org owners `@cha1latte`, `@Decidetto`, `@munimunigamer`, `@Xelvanis` as backup).
- Expected response timelines: acknowledgement within 7 days, assessment & fix plan within 30 days, release-note credit unless reporter requests anonymity.
- In-scope vulnerability classes (path traversal, untrusted-content code/command execution, archive decompression/zip-bomb issues, secret leakage, SSRF/unsafe URL fetching, XSS/privilege-crossing prompt injection) and out-of-scope classes (local machine compromise, third-party LLM provider bugs, self-only DoS, scanner-only reports without impact).
- Dependencies & advisory waivers: Dependabot updates, `pnpm.overrides` pinning, clean `pnpm audit --prod`, and current dev-only waiver for `extract-zip@2.0.1` (`GHSA-7pqw-9j4j-h8q3`, `GHSA-jmr9-qjv8-65gv`) via `@puppeteer/browsers` (`@lhci/cli`, `impeccable`, `@size-limit/preset-app`), removed once fixed upstream or dropped.

### 13. `.github/agents/chai-workflow.md`

Freshly authored De-Koi Agent Workflow Overlay preserving priority hierarchy (`CONTRIBUTING.md`/`AGENTS.md` > user request > overlay > defaults), universal operating rules (read first, narrow diffs, reproduce, keep ordinary bugfixes local until explicit ship, durable-test rationale criteria, no AI authorship self-naming in branches/commits/PRs), Bugfix Lane, Feature Lane (Small/Medium/Large + UI proof order), Issue Filing Lane (exact templates), Review & PR Lane (`pnpm check`, draft default, human checkboxes, maintainer self-review), Risky Work Lane (risk categories, claim-boundary proof fields, reference to `skills/de-koi-agent-workflow/references/bug-class-proof-packs.md`), and Done Report Shape (`Done / Files / Verification / Manual / Risk`).

### 14. `.github/dependabot.yml`

Dependabot v2 configuration grouping routine non-major dependency updates into one weekly Monday `11:00` `America/New_York` PR (`open-pull-requests-limit: 1`, `cooldown.default-days: 7`) across 4 ecosystems (`npm` at `/`, `cargo` at `/src-tauri`, `github-actions` at `/` ignoring `dtolnay/rust-toolchain`, and `docker` at `/`), all ignoring `version-update:semver-major`.

### 15. `.github/workflows/prealpha-platform-builds.yml`

Manual-only (`workflow_dispatch` with optional `extra_release_notes` string input) workflow named `Pre-Alpha Platform Builds`:

- Concurrency group `prealpha-platform-builds-${{ github.ref }}`, `cancel-in-progress: false`.
- Env constants: `NODE_VERSION: "22"`, `PNPM_VERSION: "10.33.2"`, `PREALPHA_CONFIG: src-tauri/tauri.prealpha.conf.json`, `PREALPHA_PRODUCT_NAME: De-Koi Pre-Alpha`, `PREALPHA_ANDROID_APPLICATION_ID: com.de_koi.prealpha`, `PREALPHA_ANDROID_APP_NAME: De-Koi Pre-Alpha`, `PREALPHA_ANDROID_RUST_TARGET: aarch64-linux-android`, `PREALPHA_ANDROID_TAURI_TARGET: aarch64`.
- Jobs:
  1. `main-only` (`ubuntu-latest`, `permissions: {}`): fails unless `GITHUB_REF_NAME == "main"`.
  2. `create-prealpha-release` (needs `main-only`, `contents: write`): computes version from `package.json`, `tag_name` (`prealpha-de-koi-v<version>-run<run>-attempt<attempt>-<short7>`), `release_name`, creates a **draft** GitHub **pre-release** with `make_latest: 'false'` and clear breakage/throwaway-data/unsigned/AGPLv3/Marinara-fork-notice warning body + optional operator notes, outputting `release_id`, `tag_name`, `release_url`.
  3. `build-desktop` (needs `create-prealpha-release`, matrix `windows-x64`/`windows-latest`/`x86_64-pc-windows-msvc` and `linux-x64`/`ubuntu-22.04`/`x86_64-unknown-linux-gnu`, `fail-fast: false`): checkout v7, pnpm v6.1.1, setup-node v7, rust-toolchain stable, rust-cache v2 (`src-tauri`), Linux apt deps, `pnpm install --frozen-lockfile`, `tauri-apps/tauri-action@v1` uploading unsigned bundles with `includeUpdaterJson: false`, `assetNamePattern: "De-Koi-PreAlpha-${{ matrix.asset_slug }}_[version]_[arch][setup][ext]"`, `args: "--ci --no-sign --config ${{ env.PREALPHA_CONFIG }} --target ${{ matrix.rust_target }}"`.
  4. `build-android` (needs `create-prealpha-release`, `ubuntu-22.04`): checkout v7, pnpm, node 22, Temurin Java 17 (gradle cache), Android SDK v4, Android NDK r27 (`nttld/setup-ndk@v1`), Rust stable with `aarch64-linux-android`, rust-cache, `pnpm install --frozen-lockfile`, `pnpm tauri android build --debug --apk --ci --target aarch64` with `DE_KOI_ANDROID_APPLICATION_ID`/`DE_KOI_ANDROID_APP_NAME`, collects `.apk`/`.aab` into `release-assets/De-Koi-PreAlpha-android-arm64-debug-*`, uploads workflow artifact (14 days) and `gh release upload --clobber`.
  5. `build-pi-bare-metal` (needs `create-prealpha-release`, `ubuntu-24.04-arm`): checkout v7, pnpm, node 22, rust stable, rust-cache, `pnpm install --frozen-lockfile`, `pnpm build`, `cargo build --manifest-path src-tauri/Cargo.toml --release --bin de-koi-server --no-default-features --features server` with `DE_KOI_SOURCE_COMMIT`, packages via `bash scripts/pi-bare-metal-package.sh` (verifying tarball + `.sha256`), uploads workflow artifact + `gh release upload --clobber`.
  6. `publish-prealpha-release` (needs all 4 prior jobs, `contents: write`): updates draft release to `draft: false, prerelease: true, make_latest: 'false'` and logs `release_url`.

### 16–20. `.gitignore`, `.dockerignore`, `.prettierignore`, `.prettierrc.json`, `index.html`

- `.gitignore`: logs (`logs`, `*.log`, `npm/yarn/pnpm/lerna-debug.log*`), `node_modules`, `dist`, `dist-ssr`, `*.local`, `*.tsbuildinfo`, `*.test.ts`, `*.test.tsx`, `.eslint-reports/`, `.pnpm-store/`, `.claude/settings.local.json`, `.env`, `.env.bak-*`, `.marinara-legacy-profile-import.json`, `.docker-marinara-data/`, `/scratch/`, `packages/`, Rust/Tauri (`target/`, `src-tauri/target/`, `src-tauri/.tauri/`, `src-tauri/gen/schemas/`), Android build/signing exclusions (keeping `src-tauri/gen/android` tracked while ignoring `.gradle/`, `app/src/main/assets/`, `**/build/`, `**/.cxx/`, `**/.externalNativeBuild/`, `**/captures/`, `**/local.properties`, `**/key.properties`, `**/keystore.properties`, `**/*.jks`, `**/*.keystore`, plus global `*.jks`, `*.keystore`, `*.p12`, `*.pfx`), local session dirs (`/.pi/`, `/.claude/`, `/mobile-rework/`), IDE/OS (`.vscode/*` keeping `extensions.json`/`settings.json`, `.idea`, `.DS_Store`, `*.suo`, `*.ntvs*`, `*.njsproj`, `*.sln`, `*.sw?`), `/.codex-cargo*/`, `*~[0-9]*`, `dist-runner/`, `/test-results/`.
- `.dockerignore`: `.git`, `.github`, `.codex`, `.headroom`, `.worktrees`, `.vscode`, `.idea`, `node_modules`, `dist`, `dist-ssr`, `logs`, `*.log`, `scratch`, `worktrees`, `src-tauri/target`, `target`, `src-tauri/.tauri`, Android build dirs, `.docker-marinara-data`, `.docker-de-koi-data`.
- `.prettierignore`: `dist`, `node_modules`, `src-tauri/target`, `coverage`, `playwright-report`, `test-results`, `public`, `pr-evidence`, `.agents`, `.claude`, `.playwright-mcp`, `scratch`, `.env`, `.marinara-legacy-profile-import.json`, `pnpm-lock.yaml`, plus all 14 single-line black-box fixture paths (`tracker-card-color-controls/test-fixtures/`, and `test-fixtures/*.json` under `weather-effects`, `regex-script-editor`, `tool-editor`, `global-gallery`, `color-picker`, `generation-parameters`, `agent-editor`, `preset-variables`, `preset-sections`, `preset-overview`, `preset-review`, `peek-prompt`, `avatar-crop`).
- `.prettierrc.json`: `arrowParens: "always"`, `endOfLine: "lf"`, `printWidth: 120`, `semi: true`, `singleQuote: false`, `tabWidth: 2`, `trailingComma: "all"`, `useTabs: false`.
- `index.html`: HTML5 shell with `UTF-8`, `/favicon.png` (64x64), `/favicon.svg`, `/icon-192.png` (apple-touch-icon 192x192), `/manifest.json`, `theme-color: #0a0a0f`, responsive viewport, `<meta name="darkreader-lock" />`, `<title>De-Koi</title>`, `<div id="root"></div>`, and `<script type="module" src="/src/app/main.tsx"></script>`.
