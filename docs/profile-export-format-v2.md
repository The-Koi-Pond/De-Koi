# Profile Export Format v2

This document specifies De-Koi's Profile Export Format v2 contract for scalable, verifiable profile archives.

## Format Overview and Compatibility

De-Koi maintains two profile export formats for different sizes and workflows:

- **Plain JSON profile export (v1):** Remains on the backward-compatible `marinara_profile` v1 JSON format (`de-koi-profile.json`). Very large profiles exceed the single-file JSON cap (256 MiB) and direct users to Profile ZIP instead.
- **Profile ZIP export (v2):** Uses the v2 package format (`de-koi-profile.zip`) — a root `manifest.json`, chunked JSONL record files per table, and an indexed managed-assets directory — consistently across Settings, the Tauri export command, and remote HTTP downloads.

On import, De-Koi automatically detects v2 ZIP packages while preserving full import support for v1 JSON files and v1 ZIP archives (`marinara-profile.json`). Every v2 import runs preflight validation before mutating any local data, stages managed assets safely, and commits through the rollback-aware storage transaction so any failure leaves existing records and assets untouched.

## Archive Layout

```text
de-koi-profile.zip
├── manifest.json
├── tables/
│   ├── characters/
│   │   └── 000001.jsonl
│   ├── chats/
│   │   └── 000001.jsonl
│   ├── messages/
│   │   ├── 000001.jsonl
│   │   └── 000002.jsonl
│   └── <tableName>/
│       └── 000001.jsonl
└── assets/
    ├── index.json
    └── <managed-asset-relative-path>
```

- Every entry path in the archive uses forward slashes (`/`), contains no `.` or `..` segments, is non-directory, and must be declared by `manifest.json` or `assets/index.json`.
- Unmanaged files outside De-Koi's managed asset directories are excluded from export.
- Sensitive credentials (such as connection API keys and custom-tool webhook URLs) are stripped during export.

## Manifest Contract (`manifest.json`)

The root `manifest.json` describes the package contract, every exported table in canonical storage order, and the managed asset index.

### Top-Level Manifest Fields

| Field           | Type     | Description                                                                                |
| --------------- | -------- | ------------------------------------------------------------------------------------------ |
| `type`          | `string` | Must be `"marinara_profile"`.                                                              |
| `version`       | `number` | Must be `2`.                                                                               |
| `exportedAt`    | `string` | ISO-8601 UTC timestamp recording when the archive was written.                             |
| `appVersion`    | `string` | Optional De-Koi package version that produced the export.                                  |
| `compatibility` | `object` | Reader compatibility contract (currently `{ "minimumReaderVersion": 2 }`).                 |
| `tables`        | `array`  | Ordered list of table descriptors matching De-Koi's canonical profile collection contract. |
| `assets`        | `object` | Optional asset manifest pointing to `index` (`assets/index.json`) with size and SHA-256.   |

### Table Descriptor Fields (`tables[]`)

| Field                   | Type     | Description                                                                                    |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `name`                  | `string` | Canonical collection/table name.                                                               |
| `recordCount`           | `number` | Total number of records in the table (must equal the sum of `files[].recordCount`).            |
| `files`                 | `array`  | Lexically ordered chunk file descriptors (`path`, `recordCount`, `bytes`, lowercase `sha256`). |
| `bytes`                 | `number` | Total uncompressed bytes across all chunk files (must equal the sum of `files[].bytes`).       |
| `schemaVersion`         | `number` | Table contract version (currently `1`).                                                        |
| `destructiveImportMode` | `string` | Replacement semantics for the table (currently `"replace-present-collection"`).                |

### Example `manifest.json`

```json
{
  "type": "marinara_profile",
  "version": 2,
  "exportedAt": "2026-07-13T00:00:00Z",
  "appVersion": "1.15.0",
  "compatibility": {
    "minimumReaderVersion": 2
  },
  "tables": [
    {
      "name": "chats",
      "recordCount": 42,
      "files": [
        {
          "path": "tables/chats/000001.jsonl",
          "recordCount": 42,
          "bytes": 18432,
          "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        }
      ],
      "bytes": 18432,
      "schemaVersion": 1,
      "destructiveImportMode": "replace-present-collection"
    }
  ],
  "assets": {
    "index": {
      "path": "assets/index.json",
      "recordCount": 1,
      "bytes": 128,
      "sha256": "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
    }
  }
}
```

## JSONL Chunking Expectations

Each table's records are serialized as newline-delimited JSON (JSONL):

- **Deterministic chunk paths:** Files are named `tables/<tableName>/000001.jsonl`, `tables/<tableName>/000002.jsonl`, and so on in strict lexical order.
- **Line format:** Every record is a single JSON object terminated by `\n` (LF). Blank lines and non-object JSON values are rejected.
- **Empty tables:** Tables with zero records declare `"files": []`, `"recordCount": 0`, and `"bytes": 0`.
- **Chunk sizing:** Writers split chunks before exceeding 10,000 records or 16 MiB uncompressed bytes per chunk (a single record larger than the byte target is written in its own singleton chunk).
- **Primary chunking targets:** High-volume collections benefit most from chunked streaming — in particular `messages`, `chats`, `chat-memory`, `conversation-notes`, `gallery`, and future bulky media metadata. Smaller tables typically fit inside a single `000001.jsonl` file.

## Importer Requirements

Any reader or import path handling Profile Export Format v2 must uphold these guarantees:

1. **Preserve v1 compatibility:** Continue supporting v1 JSON files and v1 ZIP archives containing `marinara-profile.json`. Once an archive is identified as v2, the v2 reader must validate it strictly and never silently fall back to v1 parsing.
2. **Preflight before mutation:** Parse and validate `manifest.json`, enforce path safety and uncompressed size budgets, check that the ZIP contains the exact set of declared entries (no missing or undeclared files, no duplicate or case-colliding paths), and verify record counts, byte sizes, JSONL validity, and lowercase SHA-256 digests before touching local storage.
3. **Preview counts and destructive scope:** Present per-table record counts, asset counts, and explicit destructive replacement scopes (`destructiveScopes`, covering declared tables and managed assets) before committing the import.
4. **Normalize through the existing storage boundary:** Pass loaded records through the same normalization and validation rules used by De-Koi's storage/import boundary so invalid records reject the entire import cleanly.
5. **Actionable chunk errors:** When a chunk fails validation or JSONL parsing, report the error with both the table name and chunk filename (along with the failing phase) so corrupted or truncated exports are easy to diagnose.
6. **Atomic, rollback-safe commit:** Stage managed assets before committing collection replacements through the rollback-aware storage transaction. If normalization, storage replacement, or asset installation fails, roll back cleanly and avoid partial destructive writes.

## Unpacked Folder Import (Future Work)

The v2 layout is intentionally directory-friendly: an unpacked folder containing a valid root `manifest.json`, `tables/<tableName>/*.jsonl`, and `assets/` follows the same preflight, integrity, preview, and atomic commit rules as a ZIP archive. Direct unpacked-folder import remains future work; active import and export transports currently operate on v2 ZIP packages.

## Out of Scope

Profile Export Format v2 intentionally does not cover:

- Partial or record-level merge imports (v2 uses whole-collection replacement per declared table).
- Direct import of legacy SQLite database files (`.db`, `.sqlite`, `.sqlite3`), which must be exported to JSON or ZIP from the legacy app first.
- Encrypted archives or exporting raw provider API keys and webhook secrets.
- Incremental backup sync or live multi-device replication.
- Unpacked directory transport in the current UI and API surface.
