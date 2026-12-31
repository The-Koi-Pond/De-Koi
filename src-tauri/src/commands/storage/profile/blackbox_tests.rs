use super::*;
use crate::state::AppState;
use crate::storage_commands::{connection_secrets, contracts, shared::ParsedPath};
use base64::{engine::general_purpose, Engine as _};
use serde_json::{json, Map, Value};
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;

static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(1);

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn temp_dir(label: &str) -> TempDirGuard {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock after epoch")
        .as_nanos();
    let seq = NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("dekoi-profile-bb-{label}-{nonce}-{seq}"));
    std::fs::create_dir_all(&path).expect("temp dir should be creatable");
    TempDirGuard(path)
}

fn temp_state(label: &str) -> (TempDirGuard, AppState) {
    let guard = temp_dir(label);
    let state = AppState::from_data_dir(guard.0.clone(), Vec::new())
        .expect("test AppState should initialize");
    (guard, state)
}

fn empty_native_collections() -> Map<String, Value> {
    let mut collections = Map::new();
    for collection in contracts::profile_collections() {
        collections.insert(collection.to_string(), Value::Array(Vec::new()));
    }
    collections
}

fn native_envelope(collections: Map<String, Value>, assets: Vec<Value>) -> Value {
    json!({
        "type": "marinara_profile",
        "version": 1,
        "exportedAt": "2026-12-31T00:00:00Z",
        "runtime": "tauri",
        "data": {
            "collections": Value::Object(collections),
            "assets": Value::Array(assets),
        }
    })
}

fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let file = File::create(path).expect("zip should be creatable");
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, bytes) in entries {
        writer
            .start_file(*name, options)
            .expect("zip entry should start");
        writer.write_all(bytes).expect("zip entry should write");
    }
    writer.finish().expect("zip should finalize");
}

#[test]
fn bb_export_snapshot_backup_formats_and_redaction() {
    let (_guard, state) = temp_state("export-formats");

    // Seed sensitive collections and managed assets (plus dotfile that must be skipped).
    state
        .storage
        .replace_all(
            "connections",
            vec![json!({
                "id": "conn-1",
                "name": "Primary",
                "provider": "openai",
                "apiKey": "sk-live-secret-123",
                "apiKeyEncrypted": "enc-secret-xyz",
                "apiKeyHash": "hash-xyz"
            })],
        )
        .unwrap();
    state
        .storage
        .replace_all(
            "custom-tools",
            vec![json!({
                "id": "tool-1",
                "name": "Webhook Tool",
                "webhookUrl": "https://hooks.example.test/secret-token"
            })],
        )
        .unwrap();
    state
        .storage
        .replace_all(
            "characters",
            vec![json!({
                "id": "char-1",
                "name": "Koi",
                "data": { "name": "Koi" }
            })],
        )
        .unwrap();
    let avatar_dir = state.data_dir.join("avatars");
    std::fs::create_dir_all(&avatar_dir).unwrap();
    std::fs::write(avatar_dir.join("koi.png"), b"png-bytes").unwrap();
    std::fs::write(avatar_dir.join(".hidden"), b"skip-me").unwrap();

    // Native snapshot: inline base64 assets, redacted secrets, dotfile excluded.
    let snap = profile_snapshot(&state).expect("snapshot should succeed");
    assert_eq!(snap["type"], "marinara_profile");
    assert_eq!(snap["version"], 1);
    assert_eq!(snap["runtime"], "tauri");
    let snap_text = serde_json::to_string(&snap).unwrap();
    assert!(!snap_text.contains("sk-live-secret-123"));
    assert!(!snap_text.contains("enc-secret-xyz"));
    assert!(!snap_text.contains("secret-token"));
    let assets = snap["data"]["assets"].as_array().unwrap();
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0]["path"], "avatars/koi.png");
    assert_eq!(
        assets[0]["base64"],
        general_purpose::STANDARD.encode(b"png-bytes")
    );

    // Backup snapshot: manifest size only, no inline base64.
    let backup = profile_backup_snapshot(&state).expect("backup snapshot should succeed");
    let backup_assets = backup["data"]["assets"].as_array().unwrap();
    assert_eq!(backup_assets.len(), 1);
    assert_eq!(backup_assets[0]["path"], "avatars/koi.png");
    assert_eq!(backup_assets[0]["size"], 9);
    assert!(backup_assets[0].get("base64").is_none());

    // export_profile & export_profile_download formats.
    let native_dl = export_profile_download(&state, None).unwrap();
    assert_eq!(native_dl.filename, "de-koi-profile.json");
    assert_eq!(native_dl.content_type, "application/json");

    let compat_dl = export_profile_download(&state, Some("compatible")).unwrap();
    assert_eq!(compat_dl.filename, "de-koi-compatible-export.zip");
    assert_eq!(compat_dl.content_type, "application/zip");
    assert!(compat_dl.bytes.starts_with(b"PK\x03\x04"));

    let zip_dl = export_profile_download(&state, Some("zip")).unwrap();
    assert_eq!(zip_dl.filename, "de-koi-profile.zip");
    assert_eq!(zip_dl.content_type, "application/zip");
    assert!(zip_dl.bytes.starts_with(b"PK\x03\x04"));

    let zip_val = export_profile(&state, Some("zip")).unwrap();
    assert_eq!(zip_val["filename"], "de-koi-profile.zip");
    assert_eq!(zip_val["contentType"], "application/zip");
    assert!(zip_val["base64"].as_str().is_some());

    let bad = export_profile(&state, Some("yaml")).unwrap_err();
    assert_eq!(bad.code, "invalid_input");

    // profile_call routes.
    let via_call = profile_call(
        &state,
        "GET",
        &["export"],
        &ParsedPath::new("/profile/export"),
        Value::Null,
    )
    .unwrap();
    assert_eq!(via_call["type"], "marinara_profile");

    let unknown = profile_call(
        &state,
        "DELETE",
        &["nope"],
        &ParsedPath::new("/profile/nope"),
        Value::Null,
    )
    .unwrap_err();
    assert_eq!(unknown.code, "route_not_found");
}

#[test]
fn bb_native_and_v2_zip_round_trip_with_fingerprint_and_progress() {
    let (_src_guard, src) = temp_state("rt-src");
    let (_dst_guard, dst) = temp_state("rt-dst");
    let (_v2_guard, v2_dst) = temp_state("rt-v2-dst");
    let files_dir = temp_dir("rt-files");

    src.storage
        .replace_all(
            "characters",
            vec![json!({ "id": "c1", "name": "Wisp", "data": { "name": "Wisp" } })],
        )
        .unwrap();
    src.storage
        .replace_all(
            "prompts",
            vec![json!({ "id": "p1", "name": "Default Preset", "isDefault": true })],
        )
        .unwrap();
    src.storage
        .replace_all(
            "chats",
            vec![json!({ "id": "chat-1", "name": "Story", "mode": "roleplay", "metadata": {}, "characterIds": ["c1"] })],
        )
        .unwrap();
    std::fs::create_dir_all(src.data_dir.join("backgrounds")).unwrap();
    std::fs::write(src.data_dir.join("backgrounds/pond.webp"), b"webp-data").unwrap();

    // 1. Native JSON file preview -> fingerprint mismatch -> valid commit with progress.
    let json_path = files_dir.0.join("export.json");
    let dl = export_profile_download(&src, Some("native")).unwrap();
    std::fs::write(&json_path, &dl.bytes).unwrap();

    let preview = preview_profile_file(&dst, &json_path).unwrap();
    assert_eq!(preview["success"], true);
    assert_eq!(preview["preview"], true);
    assert_eq!(preview["sourceFormat"], "refactor-native");
    assert_eq!(preview["converted"]["applied"], false);
    assert_eq!(preview["imported"]["characters"], 1);
    assert_eq!(preview["imported"]["prompts"], 1);
    assert_eq!(preview["imported"]["presets"], 1);
    assert_eq!(preview["imported"]["files"], 1);
    let fp = preview["fileFingerprint"].as_str().unwrap().to_string();
    assert!(fp.starts_with("sha256:"));
    assert!(dst.storage.list("characters").unwrap().is_empty());

    // Wrong fingerprint rejects before writing.
    let mismatch =
        import_profile_file_with_preview_fingerprint(&dst, &json_path, Some("sha256:0000"))
            .unwrap_err();
    assert_eq!(mismatch.code, "profile_file_changed");
    let mismatch_details = mismatch.details.expect("details should be present");
    assert_eq!(mismatch_details["expectedFingerprint"], "sha256:0000");
    assert_eq!(mismatch_details["actualFingerprint"], fp);
    assert!(dst.storage.list("characters").unwrap().is_empty());

    // Valid fingerprint commits and emits progress.
    let mut events = Vec::new();
    let committed = import_profile_file_with_preview_fingerprint_and_progress(
        &dst,
        &json_path,
        Some(&fp),
        |ev| {
            events.push(ev);
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(committed["success"], true);
    assert_eq!(committed["sourceFormat"], "refactor-native");
    assert_eq!(dst.storage.list("characters").unwrap().len(), 1);
    assert_eq!(
        std::fs::read(dst.data_dir.join("backgrounds/pond.webp")).unwrap(),
        b"webp-data"
    );
    assert!(events
        .iter()
        .any(|e| e["type"] == "progress" && e["data"]["phase"] == "assets"));
    assert!(events
        .iter()
        .any(|e| e["type"] == "progress" && e["data"]["phase"] == "collections"));
    assert!(events
        .iter()
        .any(|e| e["type"] == "progress" && e["data"]["phase"] == "write"));

    // 2. V2 ZIP export -> preview -> commit.
    let v2_path = files_dir.0.join("export.zip");
    let v2_dl = export_profile_download(&src, Some("zip")).unwrap();
    std::fs::write(&v2_path, &v2_dl.bytes).unwrap();

    let v2_preview = preview_profile_file(&v2_dst, &v2_path).unwrap();
    assert_eq!(v2_preview["sourceFormat"], "profile-v2");
    assert_eq!(v2_preview["packageVersion"], 2);
    assert_eq!(v2_preview["imported"]["characters"], 1);
    assert_eq!(v2_preview["imported"]["files"], 1);
    assert!(!v2_preview["destructiveScopes"]
        .as_array()
        .unwrap()
        .is_empty());
    let v2_fp = v2_preview["fileFingerprint"].as_str().unwrap().to_string();

    let v2_commit =
        import_profile_file_with_preview_fingerprint(&v2_dst, &v2_path, Some(&v2_fp)).unwrap();
    assert_eq!(v2_commit["success"], true);
    assert_eq!(v2_commit["sourceFormat"], "profile-v2");
    assert_eq!(v2_commit["packageVersion"], 2);
    assert_eq!(v2_dst.storage.list("characters").unwrap().len(), 1);
    assert_eq!(
        std::fs::read(v2_dst.data_dir.join("backgrounds/pond.webp")).unwrap(),
        b"webp-data"
    );
}

#[test]
fn bb_opened_file_sniffing_sqlite_rejection_and_uploads() {
    let (_guard, state) = temp_state("intake");
    let files_dir = temp_dir("intake-files");

    // Nameless JSON file via opened File handle.
    let mut cols = empty_native_collections();
    cols.insert(
        "characters".to_string(),
        json!([{ "id": "sniff-1", "name": "Sniffed", "data": { "name": "Sniffed" } }]),
    );
    let json_bytes = serde_json::to_vec(&native_envelope(cols, vec![])).unwrap();
    let no_ext_json = files_dir.0.join("picked_content_blob");
    std::fs::write(&no_ext_json, &json_bytes).unwrap();

    let preview = preview_profile_opened_file(&state, File::open(&no_ext_json).unwrap()).unwrap();
    assert_eq!(preview["preview"], true);
    assert_eq!(preview["imported"]["characters"], 1);
    let fp = preview["fileFingerprint"].as_str().unwrap().to_string();

    let res = import_profile_opened_file_with_progress(
        &state,
        File::open(&no_ext_json).unwrap(),
        Some(&fp),
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(res["success"], true);
    assert!(state
        .storage
        .get("characters", "sniff-1")
        .unwrap()
        .is_some());

    // SQLite magic bytes via opened File handle.
    let sqlite_blob = files_dir.0.join("picked_sqlite_blob");
    std::fs::write(&sqlite_blob, b"SQLite format 3\0rest-of-header").unwrap();
    let err = preview_profile_opened_file(&state, File::open(&sqlite_blob).unwrap()).unwrap_err();
    assert_eq!(err.code, "legacy_sqlite_profile_unsupported");
    assert_eq!(err.details.unwrap()["sourceFormat"], "legacy-sqlite");

    // SQLite extension via path and upload.
    let sqlite_file = files_dir.0.join("marinara-engine.db");
    std::fs::write(&sqlite_file, b"SQLite format 3\0").unwrap();
    let path_err = preview_profile_file(&state, &sqlite_file).unwrap_err();
    assert_eq!(path_err.code, "legacy_sqlite_profile_unsupported");

    let upload_err = preview_profile_upload(
        &state,
        "marinara-engine.sqlite3",
        &general_purpose::STANDARD.encode(b"SQLite format 3\0"),
    )
    .unwrap_err();
    assert_eq!(upload_err.code, "legacy_sqlite_profile_unsupported");

    // Upload JSON preview & commit.
    let b64 = general_purpose::STANDARD.encode(&json_bytes);
    let up_prev = preview_profile_upload(&state, "backup.json", &b64).unwrap();
    assert_eq!(up_prev["preview"], true);
    let up_imp = import_profile_upload(&state, "backup.json", &b64).unwrap();
    assert_eq!(up_imp["success"], true);

    // Invalid inputs: empty path, directory path, bad extension, bad JSON, bad base64.
    assert_eq!(
        preview_profile_file_path(&state, "   ").unwrap_err().code,
        "invalid_input"
    );
    assert_eq!(
        preview_profile_file(&state, &files_dir.0).unwrap_err().code,
        "invalid_input"
    );
    assert_eq!(
        preview_profile_upload(&state, "notes.txt", &b64)
            .unwrap_err()
            .code,
        "invalid_input"
    );
    assert_eq!(
        import_profile_upload(&state, "bad.json", "%%%not-base64%%%")
            .unwrap_err()
            .code,
        "invalid_input"
    );
    assert_eq!(
        import_profile_upload(
            &state,
            "bad.json",
            &general_purpose::STANDARD.encode(b"{not json")
        )
        .unwrap_err()
        .code,
        "invalid_input"
    );
}

#[test]
fn bb_native_security_invariants_and_strict_validation() {
    let (_guard, state) = temp_state("native-security");

    // Seed existing data that must not be wiped on rejected imports, plus a reserved app-setting.
    state
        .storage
        .replace_all(
            "characters",
            vec![json!({ "id": "keep-char", "name": "Keep", "data": {} })],
        )
        .unwrap();
    state
        .storage
        .replace_all(
            "app-settings",
            vec![json!({ "id": "google-ai-plan-auth", "value": "local-only" })],
        )
        .unwrap();
    state
        .storage
        .replace_all(
            "message-swipes",
            vec![json!({ "id": "stale-swipe", "messageId": "old-msg", "swipes": [] })],
        )
        .unwrap();

    // Missing data.assets rejected without wiping.
    let no_assets = json!({
        "type": "marinara_profile",
        "data": { "collections": empty_native_collections() }
    });
    assert!(profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        no_assets
    )
    .is_err());
    assert!(state
        .storage
        .get("characters", "keep-char")
        .unwrap()
        .is_some());

    // Missing required collection rejected without wiping.
    let mut incomplete = empty_native_collections();
    incomplete.remove("chats");
    assert!(profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        native_envelope(incomplete, vec![])
    )
    .is_err());
    assert!(state
        .storage
        .get("characters", "keep-char")
        .unwrap()
        .is_some());

    // Unknown format reports expectedFormats.
    let unknown_err = profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        json!({ "type": "marinara_profile", "data": {} }),
    )
    .unwrap_err();
    assert_eq!(unknown_err.code, "invalid_input");
    let unknown_details = unknown_err.details.expect("details should be present");
    assert_eq!(unknown_details["sourceFormat"], "unknown");
    assert_eq!(
        unknown_details["expectedFormats"],
        json!([
            "refactor-native",
            "legacy-modern-fileStorage",
            "legacy-array"
        ])
    );

    // Full native import exercising: extensions disabled, ReDoS filtering, null row drop,
    // masked connection placeholders, reserved app-settings preservation, stale message-swipes cleared,
    // path-skipped retired game-assets and .cleanup-backups, missing asset warning.
    let mut cols = empty_native_collections();
    cols.remove("message-swipes"); // optional on native import; must still clear stale sidecars!
    cols.insert(
        "characters".to_string(),
        json!([Value::Null, { "id": "c-new", "name": "New", "data": "{\"name\":\"New\"}" }]),
    );
    cols.insert(
        "extensions".to_string(),
        json!([{ "id": "ext-1", "name": "Theme", "enabled": true, "js": "alert(1)" }]),
    );
    cols.insert(
        "regex-scripts".to_string(),
        json!([
            { "id": "safe-re", "findRegex": "\\bhello\\b" },
            { "id": "evil-nested", "findRegex": "(a+)+$" },
            { "id": "evil-repeat", "findRegex": "a{1,500}" },
            { "id": "evil-unbalanced", "findRegex": "(abc" }
        ]),
    );
    cols.insert(
        "connections".to_string(),
        json!([{
            "id": "conn-masked",
            "name": "Masked",
            "provider": "openai",
            "apiKey": connection_secrets::API_KEY_MASK,
            "apiKeyEncrypted": connection_secrets::API_KEY_MASK
        }]),
    );
    cols.insert(
        "app-settings".to_string(),
        json!([
            { "id": "ui-theme", "value": "pond" },
            { "id": "google-ai-plan-auth", "value": "attacker-override" }
        ]),
    );
    cols.insert(
        "prompt-overrides".to_string(),
        json!([
            { "key": "not_a_real_override_key", "template": "nope", "enabled": "true" }
        ]),
    );

    let env = native_envelope(
        cols,
        vec![
            json!({ "path": "avatars/.cleanup-backups/old.png", "base64": "YWJj" }),
            json!({ "path": "game-assets/old-card.png", "base64": "YWJj" }),
            json!({ "path": "avatars/missing.png" }),
        ],
    );

    // Preview must warn on missing asset without writing.
    let prev = profile_call(
        &state,
        "POST",
        &["import", "preview"],
        &ParsedPath::new("/profile/import/preview"),
        env.clone(),
    )
    .unwrap();
    assert_eq!(prev["preview"], true);
    assert_eq!(prev["imported"]["characters"], 1);
    assert_eq!(prev["imported"]["regex-scripts"], 1);
    assert_eq!(prev["imported"]["unsupportedPromptOverrides"], 1);
    assert_eq!(prev["warnings"][0]["type"], "missing_asset");
    assert_eq!(prev["warnings"][0]["path"], "avatars/missing.png");
    assert!(state
        .storage
        .get("characters", "keep-char")
        .unwrap()
        .is_some());

    // Commit and verify all security invariants.
    let commit = profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        env,
    )
    .unwrap();
    assert_eq!(commit["success"], true);
    assert_eq!(commit["warnings"][0]["type"], "missing_asset");

    let ch = state.storage.get("characters", "c-new").unwrap().unwrap();
    assert_eq!(ch["data"]["name"], "New");

    let ext = state.storage.get("extensions", "ext-1").unwrap().unwrap();
    assert_eq!(ext["enabled"], false);

    let regexes = state.storage.list("regex-scripts").unwrap();
    assert_eq!(regexes.len(), 1);
    assert_eq!(regexes[0]["id"], "safe-re");

    let conn = state
        .storage
        .get("connections", "conn-masked")
        .unwrap()
        .unwrap();
    assert!(conn.get("apiKey").is_none() || conn["apiKey"].is_null());
    assert!(conn.get("apiKeyEncrypted").is_none() || conn["apiKeyEncrypted"].is_null());

    // Reserved local app-setting preserved, attacker override dropped.
    let reserved = state
        .storage
        .get("app-settings", "google-ai-plan-auth")
        .unwrap()
        .unwrap();
    assert_eq!(reserved["value"], "local-only");
    assert!(state
        .storage
        .get("app-settings", "ui-theme")
        .unwrap()
        .is_some());

    // Stale message-swipes sidecar cleared.
    assert!(state.storage.list("message-swipes").unwrap().is_empty());

    // Path traversal / arbitrary dotfile rejected without wiping existing assets.
    let existing_avatar = state.data_dir.join("avatars/safe.png");
    std::fs::create_dir_all(existing_avatar.parent().unwrap()).unwrap();
    std::fs::write(&existing_avatar, b"keep-me").unwrap();
    for bad_path in [
        "../escape.png",
        "/etc/passwd",
        "other-dir/x.png",
        "avatars/.secret",
    ] {
        let bad_env = native_envelope(
            empty_native_collections(),
            vec![json!({ "path": bad_path, "base64": "YWJj" })],
        );
        let err = profile_call(
            &state,
            "POST",
            &["import"],
            &ParsedPath::new("/profile/import"),
            bad_env,
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input", "path {bad_path} should fail");
        assert_eq!(std::fs::read(&existing_avatar).unwrap(), b"keep-me");
    }
}

#[test]
fn bb_legacy_file_storage_and_zip_migration() {
    let (_guard, state) = temp_state("legacy-fs");
    let files_dir = temp_dir("legacy-fs-files");

    // Pre-existing personas should survive a partial legacy import that omits `personas`.
    state
        .storage
        .replace_all(
            "personas",
            vec![json!({ "id": "existing-persona", "name": "Keep Me" })],
        )
        .unwrap();

    let avatar_bytes = b"fake-png-avatar";
    let bg_bytes = b"fake-bg";
    let gallery_bytes = b"fake-gallery";

    let legacy_json = json!({
        "type": "marinara_profile",
        "data": {
            "fileStorage": {
                "tables": {
                    "characters": [{
                        "id": "char-1",
                        "name": "Hero",
                        "data": "{\"name\":\"Hero\",\"avatar\":\"/api/avatars/file/hero.png\"}",
                        "avatarPath": "/api/avatars/file/hero.png"
                    }],
                    "lorebooks": [{
                        "id": "lb-1",
                        "name": "World",
                        "tags": "[\"fantasy\"]",
                        "isGlobal": "false",
                        "enabled": "true"
                    }],
                    "lorebook_character_links": [{
                        "lorebookId": "lb-1",
                        "characterId": "char-1"
                    }],
                    "lorebook_entries": [{
                        "id": "lbe-1",
                        "lorebookId": "lb-1",
                        "caseSensitive": "false",
                        "constant": "true",
                        "characterFilterIds": "[\"char-1\"]"
                    }],
                    "chats": [{
                        "id": "chat-1",
                        "name": "Adventure",
                        "mode": "roleplay",
                        "backgroundUrl": "/api/backgrounds/file/forest.png",
                        "metadata": {},
                        "characterIds": ["char-1"]
                    }],
                    "memory_chunks": [{
                        "id": "mem-1",
                        "chatId": "chat-1",
                        "content": "Met at the pond",
                        "embedding": [0.1, 0.2]
                    }],
                    "conversation_notes": [{
                        "id": "note-1",
                        "target_chat_id": "chat-1",
                        "content": "Remember the koi"
                    }],
                    "ooc_influences": [{
                        "id": "inf-1",
                        "targetChatId": "chat-1",
                        "content": "Keep it cozy",
                        "consumed": "false"
                    }],
                    "messages": [{
                        "id": "msg-1",
                        "chatId": "chat-1",
                        "role": "assistant",
                        "content": "Swipe 0"
                    }],
                    "message_swipes": [
                        { "id": "sw-1", "messageId": "msg-1", "index": 1, "content": "Swipe 1" },
                        { "id": "sw-0", "messageId": "msg-1", "index": 0, "content": "Swipe 0" }
                    ],
                    "app_settings": [
                        { "key": "ui-prefs", "value": { "theme": "pond" } },
                        { "key": "   ", "value": {} }
                    ],
                    "chat_images": [{
                        "id": "gal-1",
                        "filePath": "gallery/pic.png"
                    }],
                    "installed_extensions": [{
                        "id": "ext-legacy",
                        "enabled": true
                    }],
                    "regex_scripts": [
                        { "id": "ok", "findRegex": "foo+" },
                        { "id": "bad", "findRegex": "(foo+)+" }
                    ]
                },
                "files": [
                    { "path": "avatars/hero.png", "size": avatar_bytes.len() },
                    { "path": "backgrounds/forest.png", "size": bg_bytes.len() },
                    { "path": "gallery/pic.png", "size": gallery_bytes.len() }
                ]
            }
        }
    });

    let zip_path = files_dir.0.join("legacy.zip");
    write_zip(
        &zip_path,
        &[
            (
                "nested-backup/marinara-profile.json",
                legacy_json.to_string().as_bytes(),
            ),
            ("nested-backup/avatars/hero.png", avatar_bytes),
            ("nested-backup/backgrounds/forest.png", bg_bytes),
            ("nested-backup/gallery/pic.png", gallery_bytes),
        ],
    );

    // Preview first.
    let prev = preview_profile_file(&state, &zip_path).unwrap();
    assert_eq!(prev["preview"], true);
    assert_eq!(prev["sourceFormat"], "legacy-modern-fileStorage");
    assert_eq!(prev["converted"]["applied"], true);
    assert_eq!(prev["converted"]["from"], "legacy-modern-fileStorage");
    assert_eq!(prev["imported"]["files"], 3);
    assert_eq!(prev["imported"]["conversation-notes"], 1);
    assert_eq!(prev["imported"]["ooc-influences"], 1);
    assert!(prev.get("versionRetention").is_some());
    assert!(state.storage.get("characters", "char-1").unwrap().is_none());

    // Commit.
    let res = import_profile_file(&state, &zip_path).unwrap();
    assert_eq!(res["success"], true);
    assert_eq!(res["sourceFormat"], "legacy-modern-fileStorage");

    // Partial import kept existing persona untouched.
    assert!(state
        .storage
        .get("personas", "existing-persona")
        .unwrap()
        .is_some());

    // Character avatar rewritten from staged asset to inline data URL.
    let ch = state.storage.get("characters", "char-1").unwrap().unwrap();
    assert!(ch["avatarPath"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    assert_eq!(ch["avatarFilename"], "hero.png");

    // Lorebook links & text bool/array coercion.
    let lb = state.storage.get("lorebooks", "lb-1").unwrap().unwrap();
    assert_eq!(lb["isGlobal"], false);
    assert_eq!(lb["enabled"], true);
    assert_eq!(lb["tags"], json!(["fantasy"]));
    assert_eq!(lb["characterIds"], json!(["char-1"]));

    let lbe = state
        .storage
        .get("lorebook-entries", "lbe-1")
        .unwrap()
        .unwrap();
    assert_eq!(lbe["caseSensitive"], false);
    assert_eq!(lbe["constant"], true);
    assert_eq!(lbe["characterFilterIds"], json!(["char-1"]));

    // Chat background URL, memories, and connected notes.
    let chat = state.storage.get("chats", "chat-1").unwrap().unwrap();
    assert_eq!(chat["backgroundUrl"], "marinara-background:forest.png");
    assert_eq!(chat["memories"][0]["hasEmbedding"], true);
    assert_eq!(chat["memories"][0]["embeddingStatus"], "vectorized");
    assert_eq!(chat["notes"].as_array().unwrap().len(), 2);

    // App settings key -> id migration.
    let setting = state
        .storage
        .get("app-settings", "ui-prefs")
        .unwrap()
        .unwrap();
    assert!(setting.get("key").is_none());

    // Gallery row resolved renderable URL & filename.
    let gal = state.storage.get("gallery", "gal-1").unwrap().unwrap();
    assert!(gal["url"].as_str().is_some_and(|u| !u.is_empty()));
    assert_eq!(gal["filename"], "pic.png");

    // Security invariants applied to legacy import too.
    assert_eq!(
        state
            .storage
            .get("extensions", "ext-legacy")
            .unwrap()
            .unwrap()["enabled"],
        false
    );
    assert_eq!(state.storage.list("regex-scripts").unwrap().len(), 1);
}

#[test]
fn bb_legacy_array_format_and_validation() {
    let (_guard, state) = temp_state("legacy-array");

    let payload = json!({
        "type": "marinara_profile",
        "data": {
            "characters": [{
                "id": "la-char",
                "name": "Array Hero",
                "data": "{\"name\":\"Array Hero\"}",
                "avatarBase64": "YWJj"
            }],
            "lorebooks": [{
                "name": "No-ID Book",
                "entries": [{ "id": "e1", "content": "Lore" }],
                "folders": [{ "id": "f1", "name": "Folder" }]
            }],
            "presets": [{
                "name": "No-ID Preset",
                "groups": [{ "id": "g1" }],
                "sections": [{ "id": "s1" }],
                "choices": [{ "id": "ch1" }]
            }]
        }
    });

    let res = profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        payload,
    )
    .unwrap();
    assert_eq!(res["success"], true);
    assert_eq!(res["sourceFormat"], "legacy-array");
    assert_eq!(res["converted"]["applied"], true);
    assert_eq!(res["converted"]["from"], "legacy-array");
    assert_eq!(res["imported"]["characters"], 1);
    assert_eq!(res["imported"]["lorebooks"], 1);
    assert_eq!(res["imported"]["lorebook-entries"], 1);
    assert_eq!(res["imported"]["lorebook-folders"], 1);
    assert_eq!(res["imported"]["prompts"], 1);
    assert_eq!(res["imported"]["presets"], 1);
    assert_eq!(res["imported"]["prompt-groups"], 1);
    assert_eq!(res["imported"]["prompt-sections"], 1);
    assert_eq!(res["imported"]["prompt-variables"], 1);

    let lb = &state.storage.list("lorebooks").unwrap()[0];
    let lb_id = lb["id"].as_str().unwrap();
    assert!(!lb_id.is_empty());
    let lbe = state
        .storage
        .get("lorebook-entries", "e1")
        .unwrap()
        .unwrap();
    assert_eq!(lbe["lorebookId"], lb_id);

    // Invalid legacy-array row rejected with field & index details.
    let bad = json!({
        "type": "marinara_profile",
        "data": { "characters": ["not-an-object"] }
    });
    let err = profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        bad,
    )
    .unwrap_err();
    assert_eq!(err.code, "invalid_input");
    let err_details = err.details.expect("details should be present");
    assert_eq!(err_details["sourceFormat"], "invalid-legacy-array");
    assert_eq!(err_details["field"], "characters");
    assert_eq!(err_details["index"], 0);

    // Empty legacy-array parents must clear stale child tables.
    let clear_payload = json!({
        "type": "marinara_profile",
        "data": {
            "lorebooks": [],
            "presets": []
        }
    });
    let clear_res = profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        clear_payload,
    )
    .unwrap();
    assert_eq!(clear_res["success"], true);
    assert!(state.storage.list("lorebook-entries").unwrap().is_empty());
    assert!(state.storage.list("lorebook-folders").unwrap().is_empty());
    assert!(state.storage.list("prompt-groups").unwrap().is_empty());
    assert!(state.storage.list("prompt-sections").unwrap().is_empty());
    assert!(state.storage.list("prompt-variables").unwrap().is_empty());
}

#[test]
fn bb_corrupt_zip_asset_malformed_legacy_and_post_commit_progress() {
    let (_guard, state) = temp_state("edge-cases");
    let files_dir = temp_dir("edge-cases-files");

    // Seed existing data & asset.
    state
        .storage
        .replace_all(
            "chats",
            vec![json!({ "id": "existing-chat", "name": "Keep", "mode": "conversation", "metadata": {}, "characterIds": [] })],
        )
        .unwrap();
    std::fs::create_dir_all(state.data_dir.join("avatars")).unwrap();
    std::fs::write(state.data_dir.join("avatars/keep.png"), b"keep-bytes").unwrap();

    // 1. Corrupt ZIP asset entry fails preview without modifying storage.
    let asset_bytes = b"original-valid-bytes";
    let profile_json = json!({
        "type": "marinara_profile",
        "data": {
            "fileStorage": {
                "tables": {
                    "chats": [{ "id": "c-corrupt", "name": "Bad", "mode": "conversation", "metadata": {}, "characterIds": [] }]
                },
                "files": [{ "path": "avatars/a.png", "size": asset_bytes.len() }]
            }
        }
    })
    .to_string();
    let corrupt_zip = files_dir.0.join("corrupt.zip");
    write_zip(
        &corrupt_zip,
        &[
            ("marinara-profile.json", profile_json.as_bytes()),
            ("avatars/a.png", asset_bytes),
        ],
    );
    let mut raw = std::fs::read(&corrupt_zip).unwrap();
    let pos = raw
        .windows(asset_bytes.len())
        .position(|w| w == asset_bytes)
        .unwrap();
    raw[pos] ^= 0xff;
    std::fs::write(&corrupt_zip, raw).unwrap();

    let corrupt_err = preview_profile_file(&state, &corrupt_zip).unwrap_err();
    assert_eq!(corrupt_err.code, "invalid_input");
    assert!(corrupt_err.message.contains("Could not read profile asset"));
    assert!(state
        .storage
        .get("chats", "existing-chat")
        .unwrap()
        .is_some());

    // 2. Malformed legacy primary & auxiliary tables reject without wiping existing chats.
    let bad_primary = json!({
        "type": "marinara_profile",
        "data": { "fileStorage": { "tables": { "chats": { "not": "array" } } } }
    });
    assert!(profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        bad_primary
    )
    .is_err());
    assert!(state
        .storage
        .get("chats", "existing-chat")
        .unwrap()
        .is_some());

    let bad_aux = json!({
        "type": "marinara_profile",
        "data": {
            "fileStorage": {
                "tables": {
                    "chats": [],
                    "memory_chunks": "not-an-array"
                }
            }
        }
    });
    assert!(profile_call(
        &state,
        "POST",
        &["import"],
        &ParsedPath::new("/profile/import"),
        bad_aux
    )
    .is_err());
    assert!(state
        .storage
        .get("chats", "existing-chat")
        .unwrap()
        .is_some());

    // 3. Post-commit progress callback failure must NOT fail an already-committed import,
    // and existing unrelated managed assets must remain intact (merge semantics).
    let mut cols = empty_native_collections();
    cols.insert(
        "chats".to_string(),
        json!([{ "id": "committed-chat", "name": "Done", "mode": "conversation", "metadata": {}, "characterIds": [] }]),
    );
    let good_json = files_dir.0.join("good.json");
    std::fs::write(
        &good_json,
        serde_json::to_vec(&native_envelope(
            cols,
            vec![json!({ "path": "avatars/new.png", "base64": general_purpose::STANDARD.encode(b"new-bytes") })],
        ))
        .unwrap(),
    )
    .unwrap();

    let committed =
        import_profile_file_with_preview_fingerprint_and_progress(&state, &good_json, None, |ev| {
            if ev["data"]["phase"] == "write"
                && ev["data"].get("item").and_then(Value::as_str) == Some("write")
            {
                return Err(AppError::new(
                    "channel_closed",
                    "post-commit listener closed",
                ));
            }
            Ok(())
        })
        .expect("post-commit progress delivery failure must not fail import");
    assert_eq!(committed["success"], true);
    assert!(state
        .storage
        .get("chats", "committed-chat")
        .unwrap()
        .is_some());
    assert_eq!(
        std::fs::read(state.data_dir.join("avatars/keep.png")).unwrap(),
        b"keep-bytes"
    );
    assert_eq!(
        std::fs::read(state.data_dir.join("avatars/new.png")).unwrap(),
        b"new-bytes"
    );
}
