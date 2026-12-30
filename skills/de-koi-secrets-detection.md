# De-Koi Secrets Detection Reference

Reference patterns, ignore rules, and severity tiers for scanning diffs, tracked files, logs, and PR artifacts for hardcoded credentials before committing or publishing.

## Detection Patterns By Category

### Cloud Providers

- **AWS Access Key ID (long-lived)**: `\bAKIA[0-9A-Z]{16}\b`
- **AWS Temporary Session Key ID**: `\bASIA[0-9A-Z]{16}\b`
- **AWS Secret Access Key**: `(?i)(?:aws_secret_access_key|aws_secret_key|secret_access_key)\s*[:=]\s*["']?[A-Za-z0-9/+=]{40}["']?`
- **GCP API Key**: `\bAIza[0-9A-Za-z_-]{35}\b`
- **GCP Service Account JSON**: `"type"\s*:\s*"service_account"` paired with `"private_key"\s*:\s*"-----BEGIN PRIVATE KEY-----`

### AI Providers

- **OpenAI API Key (project / service / legacy)**: `\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b`
- **Anthropic API Key**: `\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,}\b`
- **DeepSeek API Key**: `(?i)deepseek[\s\S]{0,80}\bsk-[a-f0-9]{24,}\b`

### Payment & SaaS

- **Stripe Live Secret / Restricted Key**: `\b(?:sk|rk)_live_[0-9a-zA-Z]{24,}\b`
- **Slack Bot / User / App / Refresh Tokens**: `\bxox[baprs]-[0-9A-Za-z-]{10,}\b`
- **Slack Incoming Webhook**: `https://hooks\.slack\.com/services/T[0-9A-Z]{8,}/B[0-9A-Z]{8,}/[0-9A-Za-z]{20,}`

### Version Control

- **GitHub Classic Personal Access Token**: `\bghp_[A-Za-z0-9]{36}\b`
- **GitHub Fine-Grained PAT**: `\bgithub_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}\b`
- **GitHub OAuth / User / Server / Refresh Tokens**: `\bgh[ousr]_[A-Za-z0-9]{36}\b`

### Auth Tokens & Private Keys

- **JSON Web Token (JWT)**: `\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b`
- **PEM Private Keys**: `-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----`

### Database Connection Strings (Non-Local)

Flag embedded credentials in remote database URLs (ignoring local hosts listed below):

- **PostgreSQL**: `\bpostgres(?:ql)?://[^/\s:@]+:[^/\s@]+@(?!localhost\b|127\.0\.0\.1\b|::1\b|\[::1\]|0\.0\.0\.0\b|host\.docker\.internal\b)[^\s"']+`
- **MySQL**: `\bmysql://[^/\s:@]+:[^/\s@]+@(?!localhost\b|127\.0\.0\.1\b|::1\b|\[::1\]|0\.0\.0\.0\b|host\.docker\.internal\b)[^\s"']+`
- **MongoDB**: `\bmongodb(?:\+srv)?://[^/\s:@]+:[^/\s@]+@(?!localhost\b|127\.0\.0\.1\b|::1\b|\[::1\]|0\.0\.0\.0\b|host\.docker\.internal\b)[^\s"']+`

### Generic High-Entropy Secret Assignments

Inspect assignments where the identifier implies a secret and the literal is a long, high-entropy string (20+ chars with mixed character classes and no obvious placeholder marker):

- Pattern: `(?i)\b(?:api[_-]?key|api[_-]?secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|secret[_-]?key|password|passwd|bearer)\b\s*[:=]\s*["'][A-Za-z0-9/+_=.-]{20,}["']`

## Ignore Lists (Expected False Positives)

Do not block on verified safe matches from these categories:

- **Files**:
  - Lockfiles and generated metadata: `pnpm-lock.yaml`, `Cargo.lock`
  - Documented example templates: `.env.example`, `.env.sample`
  - Binary/media assets and screenshots: `docs/screenshots/**`, `public/fonts/**`, `*.png`, `*.jpg`, `*.woff2`
  - Explicit synthetic unit-test fixtures clearly marked as synthetic (for example, redaction tests using dummy tokens)
  - Pattern documentation files (including `skills/de-koi-secrets-detection.md`)
- **Placeholder values**:
  - `YOUR_API_KEY`, `REPLACE_ME`, `CHANGE_ME`, `changeme`, `example`, `dummy`, `placeholder`, `<redacted>`, `sk-test-...`, `sk_test_...`, `test-key`, `xxx...`, `000000...`
- **Local hosts**:
  - `localhost`, `127.0.0.1`, `::1`, `[::1]`, `0.0.0.0`, `host.docker.internal`
- **Public keys & public identifiers**:
  - Minisign public keys in `src-tauri/tauri.release.conf.json` (`untrusted comment: minisign public key`)
  - SSH `.pub` files and public PKCE OAuth client IDs (such as Spotify PKCE Client IDs when paired with no client secret)
- **Integrity & content hashes**:
  - Subresource integrity hashes (`sha256-`, `sha384-`, `sha512-`), checksums, Git commit SHAs (40 hex chars), and standard UUIDs

## Severity Tiers

### Blocking (Must Remove And Rotate Before Commit Or Push)

- Any live cloud, AI provider, Stripe live, Slack, or GitHub credential in tracked code, config, tests, logs, or PR evidence.
- Any real PEM private key or GCP service account private key.
- Any non-local PostgreSQL, MySQL, or MongoDB connection string containing a real password.
- Any real bearer token, session cookie, or production JWT committed to the repo or pasted into an issue/PR.

### High (Block Until Verified Safe Or Redacted)

- Unclassified high-entropy string literals assigned to secret-like variables (`API_KEY`, `SECRET`, `TOKEN`, `CLIENT_SECRET`, `PASSWORD`) in source or config files.
- Hardcoded `Authorization:` headers in scripts, tests, or captured HTTP fixtures.
- Unredacted provider error responses or request dumps in logs, screenshots, or PR evidence files.

### Medium (Review And Clean Up)

- Token-like test strings that omit an explicit synthetic prefix (`test-`, `fake-`, `example-`) and look plausibly real to automated scanners.
- Weak or hardcoded fallback secrets in local-only dev scripts or Docker examples that could be copied into production configs.
- Debug logging statements that serialize full request headers or connection objects instead of sanitized summaries.
