# Security Policy

## Supported Versions

Security fixes are maintained for the active `main` branch and the latest published release.

| Version / Channel         | Supported |
| ------------------------- | --------- |
| `main` branch             | Yes       |
| Latest published release  | Yes       |
| Older releases            | No        |
| Unsigned pre-alpha builds | No        |

## Reporting a Vulnerability

Do not open a public GitHub issue, discussion, or pull request for a suspected security vulnerability.

Report vulnerabilities privately through one of these channels:

1. **GitHub Security Advisories (preferred):** Use the repository's **Security -> Advisories -> Report a vulnerability** form when enabled.
2. **Direct maintainer contact:** Reach out privately to `@Romuromylus` (primary security contact). If unavailable, contact the organization owners (`@cha1latte`, `@Decidetto`, `@munimunigamer`, or `@Xelvanis`) as backup contacts.

Include clear reproduction steps, affected files or endpoints, impact assessment, and any proof-of-concept payloads (with real credentials redacted).

## Response Expectations

- **Acknowledgement:** Within 7 days of receiving a report.
- **Assessment and remediation plan:** Within 30 days, including severity triage and expected fix timeline.
- **Credit:** Reporters are credited in release notes once a fix ships, unless anonymity is requested.

## Scope

### In Scope

- Path traversal or unauthorized reads/writes outside managed application data roots.
- Arbitrary code or command execution triggered by untrusted character cards, lorebooks, themes, imports, or model output.
- Archive decompression bugs, zip-slip paths, or zip-bomb resource exhaustion during imports and backups.
- Secret, API key, or OAuth token leakage across logs, exports, error messages, or unauthenticated routes.
- Server-side request forgery (SSRF) or unsafe URL fetching in backend or hostable server paths.
- Cross-site scripting (XSS) or prompt injection that crosses trust or privilege boundaries.

### Out of Scope

- Attacks requiring pre-existing compromise of the user's local machine or operating system account.
- Vulnerabilities isolated to third-party LLM providers, external websites, or upstream services outside De-Koi's control.
- Self-inflicted denial of service (for example, pasting oversized local input into your own browser session).
- Automated scanner output without a concrete exploit path or demonstrated security impact.

## Dependencies and Advisory Waivers

- Routine non-major dependency updates are tracked via Dependabot across npm, Cargo, GitHub Actions, and Docker.
- Transitive JavaScript advisories in production dependencies are pinned through `pnpm.overrides` so `pnpm audit --prod` remains clean.
- **Active dev-only advisory waiver:** `extract-zip@2.0.1` (`GHSA-7pqw-9j4j-h8q3`, `GHSA-jmr9-qjv8-65gv`) is currently reachable only in development tooling through `@puppeteer/browsers` (pulled in by `@lhci/cli`, `impeccable`, and `@size-limit/preset-app`). It is not bundled in shipped De-Koi desktop, web, or server runtimes and will be removed as soon as upstream releases a patched dependency or the tooling dependency is dropped.
