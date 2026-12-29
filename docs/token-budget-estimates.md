# Token Budget Estimates

This note records De-Koi's current approach to prompt token estimation, why tokenizer-backed estimators are not bundled yet, and the contract any future provider-aware tokenizer implementation must meet.

## Current Behavior

De-Koi uses a deterministic heuristic of roughly **4 UTF-16 characters per token** across prompt-budgeting paths, including:

- **Lorebook injection:** Deciding how many triggered lorebook entries fit within the configured budget.
- **Knowledge retrieval:** Budgeting retrieved document chunks before assembling context.
- **Agent load costs:** Estimating context usage when loading agent prompts and supporting state.

The heuristic runs synchronously inside `src/engine`, requires no network calls or external data files, and behaves identically across desktop, mobile, and hosted server builds.

## Why Tokenizer-Backed Estimators Are Not Bundled Yet

De-Koi intentionally defers shipping local model tokenizers for four reasons:

1. **Inconsistent portable local assets:** Newer GPT, Claude, and Gemini model families do not share a single portable, cleanly redistributable local tokenizer package that guarantees parity with server-side counting.
2. **False precision:** Presenting numbers from one local tokenizer (such as a single BPE vocabulary) as exact counts for unrelated model families misleads users — the result looks exact while still being an approximation.
3. **App size and offline distribution cost:** Bundling multiple tokenizer vocabularies and native or WASM runtimes noticeably increases desktop installer, mobile package, and container image sizes for all users, even when they only use one provider or rely on remote APIs.
4. **Engine boundary constraints:** Token budgeting lives inside `src/engine`, which must remain React-free, host-independent, and decoupled from provider-specific SDKs.

## Requirements for Future Provider-Aware Tokenizer Support (Design Note)

> **Status:** Design contract for future work only. No local tokenizer assets are bundled today.

If De-Koi adds provider-aware token counting in the future, the implementation must satisfy all of the following requirements:

### 1. Provider and Model-Family Awareness

The estimator contract must route by provider and model family across all supported De-Koi connection types:

- OpenAI
- Anthropic
- Gemini
- Mistral
- Cohere
- OpenRouter
- NanoGPT
- xAI
- Custom OpenAI-compatible endpoints
- Local sidecar connections

Routing must recognize that aggregators (such as OpenRouter or NanoGPT) and custom endpoints can serve multiple underlying model families, and must never assume a single global tokenizer applies to every connection.

### 2. Asset Provenance Checklist

Before bundling or downloading any tokenizer vocabulary or runtime asset, record and verify:

- **Upstream source:** Canonical repository or release URL.
- **Version, checksum, and update cadence:** Pinned release identifier, cryptographic checksum, and how model-family updates will be tracked.
- **License and redistribution:** Confirmed compatibility with De-Koi's license and distribution channels.
- **Coverage scope:** Whether the asset covers a whole model family or only specific model revisions.
- **Delivery model:** Whether the asset is bundled, downloaded on demand, or user-supplied.

### 3. Deterministic, React-Free Fallback

- When a connection targets an unknown model, an unsupported family, or an unavailable offline asset, the estimator must deterministically fall back to the `~4 UTF-16 characters per token` heuristic inside `src/engine`.
- Fallback counts must be clearly labeled as **estimates** in UI and diagnostics.
- Budget enforcement must never silently substitute an unrelated provider's tokenizer when the active model's tokenizer is unavailable.

### 4. Unicode and Boundary Regression Coverage

Any tokenizer or heuristic update must ship with automated regression tests covering:

- Plain ASCII prose
- Combining marks (accented/decomposed characters)
- Variation-selector emoji
- ZWJ (Zero-Width Joiner) emoji sequences
- CJK text
- Right-to-left (RTL) scripts
- Mixed-script strings
- Code blocks and punctuation-heavy text
- Long whitespace runs
- Prompt separators and structural delimiters
- Model boundary / special-token-like strings

Crucially, token estimation must remain strictly read-only with respect to prompt content — swapping or updating an estimator must never mutate assembled prompt text or cause mid-code-point / broken trimming behavior.

### 5. One Shared Conservative Budgeting Contract

Lorebook injection, knowledge retrieval, and agent load budgeting must all call a single shared estimator contract owned by `src/engine`. Budgeting decisions should keep conservative margins when falling back to heuristic estimates so assembled prompts do not silently overflow provider context limits.

### 6. App-Size Measurement and Distribution Preference

- Measure frontend bundle, desktop installer, mobile package, and container image size impact before adopting any tokenizer dependency.
- Prefer optional on-demand or user-supplied tokenizer downloads over inflating default offline bundles for every user.
