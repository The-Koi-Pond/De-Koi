# Bot Browser Rust Backend: Behavior Spec

Status: draft 2026-12-21 (Part 1 ready; Parts 2–4 added ahead of S-02..S-04). Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Rust backend behind `bot_browser_get` and `bot_browser_post`, reached via `pub(crate) async fn bot_browser_call(state: &AppState, method: &str, rest: &[&str], route: &ParsedPath, body: Value) -> AppResult<Value>`. It is the only input the builder uses. It describes behavior, contracts, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src-tauri/src/commands/storage/bot_browser.rs`

## Neighbors (team-owned; import and reuse, do not reimplement)

- `super::{http_binary, http_json, now_millis, percent_encode_component, ParsedPath}`
- `super::connection_secrets::{decrypt_secret, encrypt_secret}`
- `crate::state::AppState`, `crate::error::{AppError, AppResult}`
- `reqwest`, `serde_json::{json, Map, Value}`, `base64::{engine::general_purpose, Engine}`

---

## Part 1: Core Transport, URL Allowlist, Image Sniffing, Query/Percent Decoding, Secrets, Chub & Wyvern

### Core HTTP & Pooling (`core.rs`)

- Shared pooled `reqwest::Client` map keyed by `timeout_secs: u64` inside a `OnceLock<Mutex<HashMap<u64, reqwest::Client>>>`.
- Client builder configures `.timeout(Duration::from_secs(timeout_secs))` and `.redirect(reqwest::redirect::Policy::limited(10))`.
- If a client build fails for a given timeout, it must NOT cache the failure so a later healthy build succeeds.
- Lock poisoning returns `AppError::new("http_client_error", ...)`.
- Every request sets a desktop browser `User-Agent` header plus any non-empty custom `(name, value)` headers.
- `json_get(url, headers)` (30s timeout) and `json_post(url, body, headers)` (30s timeout):
  - Transport failures return `AppError::new("upstream_request_failed", error.to_string())`.
  - Non-2xx status returns `AppError::with_details("upstream_request_failed", format!("Upstream returned {status}"), json!({ "body": <first 500 chars> }))`.
  - JSON decode failures return `AppError::new("upstream_json_error", error.to_string())`.

### Strict HTTPS Allowlist & Image Binary (`core.rs`)

- `parse_allowed_https_url(url, allowed_hosts: &[(&str, bool)]) -> AppResult<reqwest::Url>`:
  - Invalid URL → `AppError::invalid_input("Invalid upstream URL")`.
  - Scheme != `"https"` → `AppError::invalid_input("Only HTTPS upstream URLs are allowed")`.
  - Missing host → `AppError::invalid_input("Upstream URL is missing a host")`.
  - Host must match an `(allowed_host, include_subdomains)` entry: exact match `host == allowed_host`, or when `include_subdomains` is true, `host.ends_with(&format!(".{allowed_host}"))`. Otherwise → `AppError::invalid_input("Unsupported upstream asset host")`.
- `detect_image_mime(bytes: &[u8]) -> Option<&'static str>`:
  - PNG (`\x89PNG\r\n\x1a\n`) → `"image/png"`
  - JPEG (`0xFF 0xD8 0xFF`) → `"image/jpeg"`
  - WEBP (`len >= 12`, `bytes[0..4] == b"RIFF"` and `bytes[8..12] == b"WEBP"`) → `"image/webp"`
  - GIF (`GIF87a` or `GIF89a`) → `"image/gif"`
  - Otherwise `None`.
- `image_binary(url, fallback_mime, allowed_hosts)` (60s timeout, `Accept: image/*,*/*`):
  - Validates URL via `parse_allowed_https_url`.
  - Non-2xx → `AppError::new("upstream_request_failed", format!("Upstream returned {status}"))`.
  - Body read error → `AppError::new("upstream_body_error", ...)`.
  - If response `Content-Type` does not start with `"image/"` (case-insensitive) AND `detect_image_mime(&bytes)` is `None` → `AppError::new("unsupported_media_type", "Upstream response was not an image")`.
  - Returns `json!({ "base64": <standard base64>, "mimeType": <content_type if starts with image/, else detected.unwrap_or(fallback_mime)> })`.

### Query, Path & Percent Helpers (`core.rs`)

- `percent_decode(value, plus_as_space)`: decodes `%XX` hex pairs into raw bytes (leaving malformed `%` literal), optionally converting `+` to space, then `String::from_utf8_lossy`.
- `percent_decode_query_component(value)` (`plus_as_space = true`) and `percent_decode_path_component(value)` (`plus_as_space = false`).
- `query_param(route, key, fallback)` and `query_param_opt(route, key)`: reads from `route.query` with query percent-decoding.
- `truthy_query(route, key)`: case-insensitive `"1" | "true" | "yes"`.
- `query_string_owned(params)`: skips empty values, percent-encodes keys & values via `percent_encode_component`, joins with `"&"`.
- `decoded_path(path: &[&str])`: path-decodes each segment and joins with `"/"`.
- `encode_path_preserving_slashes(path)`: splits on `'/'`, encodes each segment via `percent_encode_component`, rejoins with `"/"`.
- `now_millis_u64()`: `now_millis().min(u64::MAX as u128) as u64`.

### Encrypted Provider Secrets (`core.rs`)

Stored in collection `"app-settings"` under key `key`:

- `store_provider_secret(state, key, value)`: upserts `json!({ "encryptedValue": encrypt_secret(state, value)? })`.
- `provider_secret(state, key)`:
  - Missing record → `Ok(String::new())`.
  - If non-empty trimmed `"encryptedValue"` exists: decrypts via `decrypt_secret`; if legacy plaintext `"value"` key is also present, re-saves via `store_provider_secret` to strip plaintext; returns decrypted secret.
  - Else if non-empty trimmed legacy `"value"` exists: migrates immediately by calling `store_provider_secret` and returns it.
  - Otherwise (blank/missing) → `Ok(String::new())`.
- `store_setting_value(state, key, value)` and `clear_setting(state, key)` (deletes from `"app-settings"`).

### Chub Routes (`chub.rs`)

1. `GET ["chub", "search"]`:
   - Calls `http_json("https://api.chub.ai/search?<query>")` with params:
     - `search` (`q`, default `""`), `first="48"`, `page` (default `"1"`), `nsfw` (default `"true"`), `nsfl` (same as `nsfw`), `include_forks="true"`, `venus="false"`, `min_tokens` (default `"50"`).
     - `sort` (default `"download_count"`, omitted when `"default"`).
     - Optional passthroughs: `asc`, `max_days_ago`, `special_mode`, `username`, `max_tokens`, `tags` → `topics`, `excludeTags` → `excludetopics`.
     - Boolean flags (included as `"true"` only when query param equals `"true"`): `require_images`, `require_lore`, `require_expressions`, `require_alternate_greetings`.
2. `GET ["chub", "character", path @ ..]` (non-empty): `http_json("https://gateway.chub.ai/api/characters/{full_path}?full=true&nocache={now_millis()}")` (`api.chub.ai` answers character reads with a 403 "Blocked" page).
3. `GET ["chub", "avatar", path @ ..]` (non-empty): tries `http_binary("https://avatars.charhub.io/avatars/{full_path}/avatar.webp", "image/webp")`, falling back on error to `.../chara_card_v2.png` (`"image/png"`).
4. `GET ["chub", "download", path @ ..]` (non-empty): `http_binary("https://avatars.charhub.io/avatars/{full_path}/chara_card_v2.png", "image/png")`.

### Wyvern Routes (`wyvern.rs`)

- Base API: `https://api.wyvern.chat`, image base: `https://imagedelivery.net`.

1. `GET ["wyvern", "search"]`:
   - `limit` (default `"48"`), `page` (default `"1"`), optional `tags`, optional `rating`.
   - If `q` is empty: adds `sort` (default `"popular"`) and `order` (default `"DESC"`); else adds `q`.
   - `json_get("https://api.wyvern.chat/exploreSearch/characters?<query>", [Accept: application/json])`.
2. `GET ["wyvern", "character", id]`: `json_get("https://api.wyvern.chat/characters/{percent_encode(decode_path(id))}", [Accept: application/json])`.
3. `GET ["wyvern", "search-users"]`: requires non-empty `q` (else `AppError::invalid_input("Missing query")`), `page` (default `"1"`), `limit` (default `"10"`), calls `exploreSearch/users`.
4. `GET ["wyvern", "characters", "user", uid]`: `json_get("https://api.wyvern.chat/characters/user/{percent_encode(decode_path(uid))}", [Accept: application/json])`.
5. `GET ["wyvern", "avatar", path @ ..]` (non-empty):
   - `raw = decoded_path(path)`.
   - If `raw` starts with `http://` or `https://` → use `raw`; else if contains `"imagedelivery.net"` → `format!("https://{raw}")`; else `format!("https://imagedelivery.net/{raw}")`.
   - Fetches via `image_binary(&url, "image/webp", &[("imagedelivery.net", true)])`.

---

## Part 2: JannyAI Provider (`janny.rs`)

### Constants & Storage Keys

- `JANNY_SEARCH_URL = "https://search.jannyai.com/multi-search"`
- `JANNY_IMAGE_BASE = "https://image.jannyai.com/bot-avatars"`
- `JANNY_SITE_BASE = "https://jannyai.com"`
- `JANNY_FALLBACK_TOKEN = "88a6463b66e04fb07ba87ee3db06af337f492ce511d93df6e2d2968cb2ff2b30"`
- `JANNY_TOKEN_KEY = "bot-browser-janny-token"` (stored as plain JSON `{ value, isFallback, fetchedAt }` in `"app-settings"`, not encrypted since it is a public Meilisearch key)
- TTLs: fallback `60_000 ms` (1 min), scraped `5 * 60_000 ms` (5 min).

### Routes

1. `GET ["janny", "token"]`: reads `force` via `truthy_query`; returns `{ "token": <token> }`.
2. `GET ["janny", "search"]`: builds Meilisearch payload from query params (`q`, `page` default 1, `limit` default 80, `min_tokens` default 29, `max_tokens` default 100000, `sort` default `"newest"`, `nsfw` default `"true"`, `showLowQuality` default `"false"`, optional CSV `tagIds` joined with `" AND "` as `tagIds = <id>`).
   - Filters always include `totalToken >= {min}` and `totalToken <= {max}`, plus `isNsfw = false` if `nsfw != "true"`, `isLowQuality = false` if `showLowQuality != "true"`.
   - Sort mapping: `"oldest"` → `["createdAtStamp:asc"]`, `"tokens_desc"` → `["totalToken:desc"]`, `"tokens_asc"` → `["totalToken:asc"]`, `"relevant"` → omit `sort`, default → `["createdAtStamp:desc"]`.
   - Index `"janny-characters"`, facets `["isLowQuality", "isNsfw", "tagIds", "totalToken"]`, `attributesToCrop: ["description:300"]`, `cropMarker: "..."`, `attributesToHighlight: ["name", "description"]`, `highlightPreTag: "__ais-highlight__"`, `highlightPostTag: "__/ais-highlight__"`.
3. `POST ["janny", "search"]`: extracts optional non-empty trimmed `body.token`; uses `body.payload` if present else `body`.
4. `GET ["janny", "character", char_id]`: reads `slug` (default `"character"`), fetches `/characters/{encode(char_id)}_{encode(slug)}`.
   - Rejects challenge HTML (`len < 1000` or contains `"Just a moment"`, `"cf-challenge"`, `"challenge-platform"`, or missing `"astro-island"`) with `AppError::not_found(...)`.
   - Extracts `props` attribute from `<astro-island>` preferring `component-export="CharacterButtons"`, else first island whose `props` contains `"character"`.
   - HTML-unescapes (`&quot;`, `&amp;`, `&lt;`, `&gt;`, `&#39;`), parses JSON, decodes Astro tuple format (`[0, x]` → recurse `x`; `[1, arr]` → map array; other `[n, x]` → `x`) for `props.character`.
   - Extracts `creatorUsername` from `"Creator:"` followed by `<a ...>...</a>` (HTML-unescaped, tags stripped, trimmed, leading `@` stripped).
   - If `tagIds` is empty/missing or `creatorId` is missing, backfills from `janny_search` using `character.name` (matching `hit.id == char_id`).
   - Returns `{ "character": character, "success": true }`.
5. `GET ["janny", "avatar", path @ ..]` (non-empty): `image_binary("{JANNY_IMAGE_BASE}/{encode_path_preserving_slashes(&decoded_path(path))}", "image/webp", &[("image.jannyai.com", false)])`.

### Token Scraping & Retry

- `janny_search`: sends POST to `JANNY_SEARCH_URL` with Meilisearch + browser CORS headers (`Authorization: Bearer {token}`, `Origin`, `Referer`, `x-meilisearch-client`, `Sec-Fetch-*`, `sec-ch-ua*`). On 401/403 with no explicit token on first attempt, clears cached token, force-refreshes, and retries once. On 403 with `cf-mitigated` header, clears token and returns `AppError::new("upstream_blocked", ...)`. On final 401/403, clears token.
- `scrape_janny_token`: fetches `/characters/search` (falling back to `https://corsproxy.io/?url=...`), locates `client-config.*.js` directly or via `SearchPage.*.js` (`/_astro/<file>`), extracts first 64-char ASCII hex token, else falls back to `(JANNY_FALLBACK_TOKEN, true)`.

---

## Part 3: CharacterTavern Provider (`chartavern.rs`)

### Constants & Storage Keys

- `CT_SITE_BASE = "https://character-tavern.com"`
- `CT_CARDS_CDN = "https://cards.character-tavern.com"`
- `CT_CARDS_STORAGE = "https://ct-cards.storage.character-tavern.com"`
- `CT_IMAGE_HOSTS = &[("ct-cards.storage.character-tavern.com", false), ("cards.character-tavern.com", false)]`
- `CT_COOKIE_KEY = "bot-browser-chartavern-cookie"` (encrypted via `store_provider_secret` / `provider_secret`).

### Routes

1. `GET ["chartavern", "search"]`: calls `{CT_SITE_BASE}/search/cards/__data.json?{params}`:
   - `query` (`q`), `sort` (default `"most_popular"`), `page` (default `"1"`), `limit` (default `"60"`), optional `tags`.
   - `exclude_tags`: CSV from `excludeTags`, appending `"nsfw"` (case-insensitive dedupe) when `nsfw != "true"`.
   - `minimum_tokens` (`min_tokens` if `!= "0"`), `maximum_tokens` (`max_tokens` if `!= "0"`).
   - `hasLorebook="true"` and `isOC="true"` when truthy.
   - Extracts `searchResults` object from SvelteKit page data; for each hit in `hits[]`, copies `permanentTokens` into `totalTokens` if `totalTokens` is missing.
2. `GET ["chartavern", "character", author, slug]`: fetches `{CT_SITE_BASE}/character/{encode(author)}/{encode(slug)}/__data.json`, extracts `character` object, returns `{ "card": card }` (or `AppError::not_found`).
3. `GET ["chartavern", "download", path @ ..]` (non-empty): tries `ct_image_first_found` in order: `{CT_CARDS_STORAGE}/{encoded}.png?action=download`, then `{CT_CARDS_CDN}/{encoded}.png`.
4. `GET ["chartavern", "avatar", path @ ..]` (non-empty): tries `ct_image_first_found` in order: `{CT_CARDS_STORAGE}/{encoded}.png?width=320&quality=85&format=auto`, `{CT_CARDS_CDN}/cdn-cgi/image/format=auto,width=320,quality=85/{encoded}.png`, `{CT_CARDS_CDN}/{encoded}.png`.
5. `GET ["chartavern", "session"]`: returns `{ "active": !cookie.is_empty() }`.
6. `POST ["chartavern", "set-cookie"]`: requires non-empty `body.cookie`, strips optional `"session="` prefix, rejects empty / `len > 4096` / `;` / whitespace, stores encrypted `"session={value}"`, returns `{ "ok": true, "stored": true }`.
7. `GET ["chartavern", "validate"]`: if empty returns `{ "valid": false, "reason": "no cookies stored" }`; otherwise GETs `{CT_SITE_BASE}/search/cards/__data.json?query=test&limit=5` (15s timeout). Clears cookie on `set-cookie` containing `session=;` or `Max-Age=0`, or on HTTP 403. Checks `chartavern_page_has_user(&page)` (non-null `"user"` field); returns `{ "valid": true, "hasNsfw": false }` when recognized.
8. `POST ["chartavern", "logout"]`: clears `CT_COOKIE_KEY`, returns `{ "ok": true }`.

### SvelteKit `__data.json` & `devalue` Unflattening

- `parse_sveltekit_page_data(body)`: parses first non-empty line as JSON. `type == "data"` → Ok; `type == "redirect"` → `upstream_request_failed`; else → `upstream_request_failed` with `error` details.
- `devalue_unflatten(flat)`: hydrates root index `0` with depth cap `64` (negative index, out-of-bounds, or `depth > 64` → `Value::Null`). Arrays starting with `"Date"` return `items[1]`; `"Set"` maps `items[1..]` through child hydration; other string-tagged tuples return `Value::Null`; regular arrays and objects hydrate integer index values recursively.
- `ct_page_data`: attaches stored `Cookie` header if present; clears `CT_COOKIE_KEY` on HTTP 403 when a cookie was sent.

---

## Part 4: Pygmalion, DataCat & Router (`pygmalion.rs`, `datacat.rs`, `mod.rs`)

### Pygmalion (`pygmalion.rs`)

- `PYGMALION_API_BASE = "https://server.pygmalion.chat/galatea.v1.PublicCharacterService"`
- `PYGMALION_ORIGIN = "https://pygmalion.chat"`
- `PYGMALION_ASSETS_BASE = "https://assets.pygmalion.chat"`
- `PYGMALION_TOKEN_KEY = "bot-browser-pygmalion-token"` (encrypted).
- Routes:
  1. `GET ["pygmalion", "search"]`: builds Connect JSON message `{ query, orderBy (default "downloads"), orderDescending (default true), pageSize (default 48), page (default 0), optional tagsNamesInclude (from tagsInclude CSV), optional tagsNamesExclude (from tagsExclude CSV) }`. If token is stored AND `truthy_query(route, "includeSensitive")`, sets `includeSensitive: true` and uses authenticated POST; else uses public GET (`?connect=v1&encoding=json&message=...`).
  2. `GET ["pygmalion", "character"]`: requires non-empty `id` (`characterMetaId`), optional `versionId` (`characterVersionId`). Calls the `Character` method (the old `CharacterById` now 404s): authenticated POST if token stored, else public GET.
  3. `GET ["pygmalion", "avatar", path @ ..]` (non-empty): uses `raw` if starts with `http://`/`https://`, else `{PYGMALION_ASSETS_BASE}/{encode_path_preserving_slashes(&raw)}`; fetches via `image_binary(..., "image/webp", &[("assets.pygmalion.chat", false)])`.
  4. `GET ["pygmalion", "session"]`: `{ "active": active, "hasToken": active }`.
  5. `POST ["pygmalion", "set-token"]`: requires non-empty `body.token`, strips optional `"Bearer "` / `"bearer "`, rejects empty / `len > 8192` / whitespace, stores encrypted, returns `{ "ok": true, "stored": true }`.
  6. `GET ["pygmalion", "validate"]`: if empty → `{ "valid": false, "reason": "no token stored" }`; POSTs `CharacterSearch` with `pageSize: 1, includeSensitive: true` (15s timeout); clears token on 401/403.
  7. `POST ["pygmalion", "logout"]`: clears `PYGMALION_TOKEN_KEY`, returns `{ "ok": true }`.
- Authenticated POST clears `PYGMALION_TOKEN_KEY` on 401/403 before returning `upstream_json`.

### DataCat (`datacat.rs`)

- `DATACAT_API_BASE = "https://datacat.run"`
- `DATACAT_IMAGE_BASE = "https://ella.janitorai.com/bot-avatars"`
- `DATACAT_SESSION_KEY = "bot-browser-datacat-session-token"` (encrypted).
- `DATACAT_DEFAULT_MIN_TOTAL_TOKENS = "889"`.
- Session token: reads encrypted `DATACAT_SESSION_KEY`, or mints via `POST /api/liberator/identify` with `{ "deviceToken": new_id() }` and stores encrypted. On 401 on first attempt in `datacat_json_get`, clears, re-mints, stores, and retries once.
- Routes:
  1. `GET ["datacat", "recent"]`: `/api/characters/recent-public` with `limit` (80), `offset` (0), `summary=1`, `minTotalTokens` (`min_tokens` default 889), optional CSV `tagIds`, optional trimmed `q` → `search`.
  2. `GET ["datacat", "fresh"]`: `/api/characters/fresh` with `summary=1`, `sortBy` (`"score"`), `limit24` (`"80"`), `limitWeek` (`"20"`). On `upstream_json_error`, falls back to `/api/characters/recent-public` and converts via `datacat_recent_as_fresh_response` (requires `success == true` and array `characters`, else `upstream_response_error`; populates `windows.last24h` + top-level `last24h`, marks `thisWeek` unavailable, includes `fallback: { source: "recent-public", reason, partial: true, unavailableWindows: ["thisWeek"] }`).
  3. `GET ["datacat", "tags"]`: `/api/tags/faceted` with `mode=recent`, `minTotalTokens`, optional CSV `activeTagIds`.
  4. `GET ["datacat", "character", id]`: `/api/characters/{encode(decode_path(id))}`.
  5. `GET ["datacat", "download", id]`: `/api/characters/{encode(decode_path(id))}/download?t={now_millis()}`.
  6. `GET ["datacat", "creator", id]`: `/api/creators/{encode(decode_path(id))}`.
  7. `GET ["datacat", "creator", id, "characters"]`: `/api/creators/{encode(decode_path(id))}/characters` with `limit` (24), `offset` (0), `sortBy` (`"chat_count"`).
  8. `GET ["datacat", "avatar", path @ ..]` (non-empty): uses `raw` if starts with `http://`/`https://`, else `{DATACAT_IMAGE_BASE}/{encode_path_preserving_slashes(&raw)}`; fetches via `image_binary(..., "image/webp", &[("ella.janitorai.com", false)])`.

### Router (`mod.rs`)

- `pub(crate) async fn bot_browser_call(state, method, rest, route, body) -> AppResult<Value>` dispatches all routes above and returns `AppError::new("route_not_found", format!("Unknown bot-browser route: {method} /{}", rest.join("/")))` for unmatched routes.
