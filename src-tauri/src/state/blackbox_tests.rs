use super::AppState;
use crate::storage_commands::media_uploads::file_path_asset_url;
use marinara_storage::FileStorage;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_BB_ID: AtomicU64 = AtomicU64::new(1);

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temp_dir(label: &str) -> TempDirGuard {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock after epoch")
        .as_nanos();
    let seq = NEXT_BB_ID.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("dekoi-state-bb-{label}-{nonce}-{seq}"));
    fs::create_dir_all(&path).expect("temp dir should create");
    TempDirGuard(path)
}

#[test]
fn bb_state_init_background_lookup_caches_and_locks() {
    let root = temp_dir("init-lookup");
    let bundled = temp_dir("bundled");
    let bundled_bg_dir = bundled.0.join("backgrounds");
    fs::create_dir_all(&bundled_bg_dir).unwrap();
    fs::write(bundled_bg_dir.join("pond.webp"), b"bundled-bg").unwrap();

    let missing_root = root.0.join("does-not-exist");
    let state = AppState::from_data_dir_with_resource_dir(
        root.0.join("app-data"),
        vec![missing_root, bundled.0.clone()],
        Some(bundled.0.clone()),
    )
    .expect("AppState should initialize");

    // Non-existent default roots are filtered out.
    assert_eq!(state.default_data_roots, vec![bundled.0.clone()]);
    assert_eq!(state.resource_dir, Some(bundled.0.clone()));

    // Bundled background resolves when managed copy does not exist.
    let expected_bundled = fs::canonicalize(bundled_bg_dir.join("pond.webp")).unwrap();
    let resolved = state.background_path("pond.webp").unwrap();
    assert_eq!(resolved, expected_bundled);
    assert_eq!(
        state.bundled_background_path("pond.webp").unwrap(),
        Some(expected_bundled)
    );

    // Managed background overrides bundled background.
    let managed_bg = state.data_dir.join("backgrounds").join("pond.webp");
    fs::write(&managed_bg, b"managed-bg").unwrap();
    assert_eq!(
        state.background_path("pond.webp").unwrap(),
        fs::canonicalize(&managed_bg).unwrap()
    );

    // Missing background returns managed target path; traversal is rejected.
    assert_eq!(
        state.background_path("missing.webp").unwrap(),
        PathBuf::from(
            state
                .backgrounds
                .absolute_path_string("missing.webp")
                .unwrap()
        )
    );
    assert!(state.bundled_background_path("../escape.webp").is_err());

    // Caches and serialization locks work cleanly.
    {
        let _vec_guard = state.semantic_vectors().expect("vector cache lock");
        let _emb_guard = state.query_embeddings().expect("embedding cache lock");
    }
    let job_val = state.with_background_jobs_lock(|| Ok(42)).unwrap();
    assert_eq!(job_val, 42);
    let msg_val = state.with_message_mutations_lock(|| Ok("ok")).unwrap();
    assert_eq!(msg_val, "ok");

    // server_default_roots always returns at least the manifest default-data path.
    assert!(!AppState::server_default_roots().is_empty());
}

#[test]
fn bb_worker_leases_lifecycle_and_deferred_release() {
    let root = temp_dir("leases");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // 1. Memory maintenance lease: acquire, block takeover, renew, assert, deferred release.
    let lease_a = state
        .acquire_memory_maintenance_worker("worker-a", None)
        .unwrap()
        .expect("worker-a should acquire maintenance lease");
    assert!(state
        .acquire_memory_maintenance_worker("worker-b", None)
        .unwrap()
        .is_none());
    state.assert_memory_maintenance_lease(&lease_a).unwrap();
    assert_eq!(
        state
            .assert_memory_maintenance_lease("wrong-lease")
            .unwrap_err()
            .code,
        "memory_maintenance_lease_lost"
    );
    assert_eq!(
        state
            .acquire_memory_maintenance_worker("worker-a", Some(&lease_a))
            .unwrap()
            .as_deref(),
        Some(lease_a.as_str())
    );
    assert!(!state
        .release_memory_maintenance_worker("worker-b", &lease_a)
        .unwrap());

    // Release during active op defers removal until op finishes.
    let inside = state
        .with_memory_maintenance_lease(&lease_a, || {
            assert!(state
                .release_memory_maintenance_worker("worker-a", &lease_a)
                .unwrap());
            assert!(state
                .acquire_memory_maintenance_worker("worker-b", None)
                .unwrap()
                .is_none());
            Ok("ran")
        })
        .unwrap();
    assert_eq!(inside, "ran");
    // Now worker-b can take over.
    let lease_b = state
        .acquire_memory_maintenance_worker("worker-b", None)
        .unwrap()
        .expect("worker-b should acquire after deferred release");
    assert!(state
        .release_memory_maintenance_worker("worker-b", &lease_b)
        .unwrap());

    // 2. Memory capture lease: acquire, block, with_lease, release.
    let cap_a = state
        .acquire_memory_capture_worker("cap-a", None)
        .unwrap()
        .expect("cap-a should acquire");
    assert!(state
        .acquire_memory_capture_worker("cap-b", None)
        .unwrap()
        .is_none());
    assert_eq!(
        state
            .with_memory_capture_lease("wrong", || Ok(()))
            .unwrap_err()
            .code,
        "memory_capture_lease_lost"
    );
    state.with_memory_capture_lease(&cap_a, || Ok(())).unwrap();
    assert!(state
        .release_memory_capture_worker("cap-a", &cap_a)
        .unwrap());

    // 3. Background worker leases: per-queue isolation, deferred release blocks renewal & new ops.
    let bg_q1 = state
        .acquire_background_worker("queue-1", "w1", None)
        .unwrap()
        .expect("w1 acquires queue-1");
    let bg_q2 = state
        .acquire_background_worker("queue-2", "w2", None)
        .unwrap()
        .expect("w2 acquires queue-2 independently");
    assert!(state
        .acquire_background_worker("queue-1", "w2", None)
        .unwrap()
        .is_none());

    state
        .with_background_worker_lease("queue-1", &bg_q1, || {
            assert!(state
                .release_background_worker("queue-1", "w1", &bg_q1)
                .unwrap());
            // Renewal and new op rejected while release_requested is set.
            assert!(state
                .acquire_background_worker("queue-1", "w1", Some(&bg_q1))
                .unwrap()
                .is_none());
            assert_eq!(
                state
                    .with_background_worker_lease("queue-1", &bg_q1, || Ok(()))
                    .unwrap_err()
                    .code,
                "background_worker_lease_lost"
            );
            // Takeover still blocked until active op finishes.
            assert!(state
                .acquire_background_worker("queue-1", "w2", None)
                .unwrap()
                .is_none());
            Ok(())
        })
        .unwrap();

    // After active op exits, queue-1 is released and w2 can acquire it.
    let bg_q1_w2 = state
        .acquire_background_worker("queue-1", "w2", None)
        .unwrap()
        .expect("w2 acquires queue-1 after op finished");
    assert!(state
        .release_background_worker("queue-1", "w2", &bg_q1_w2)
        .unwrap());
    assert!(state
        .release_background_worker("queue-2", "w2", &bg_q2)
        .unwrap());
}

#[test]
fn bb_llm_stream_cancellation_registry_and_pending_cancel() {
    let root = temp_dir("llm-cancel");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // Active stream cancellation.
    let rx = state.register_llm_stream("stream-1").unwrap();
    assert!(!*rx.borrow());
    assert!(state.cancel_llm_stream("stream-1").unwrap());
    assert!(*rx.borrow());
    state.unregister_llm_stream("stream-1");

    // Cancel arriving before register marks newly registered stream immediately cancelled.
    assert!(!state.cancel_llm_stream("stream-early").unwrap());
    let early_rx = state.register_llm_stream("stream-early").unwrap();
    assert!(*early_rx.borrow());
    state.unregister_llm_stream("stream-early");

    // Unregistering an unknown stream is a safe no-op.
    state.unregister_llm_stream("never-registered");
}

#[test]
fn bb_startup_migrations_repair_data_and_mark_once() {
    let root = temp_dir("migrations");
    let data_dir = root.0.join("app");
    fs::create_dir_all(&data_dir).unwrap();

    // Prepare external source files for local media migration.
    let ext_dir = temp_dir("ext-media");
    let src_avatar = ext_dir.0.join("hero.png");
    let src_bg = ext_dir.0.join("scene.png");
    // Minimal 1x1 PNG bytes so avatar optimization succeeds or safely skips.
    let png_1x1: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];
    fs::write(&src_avatar, png_1x1).unwrap();
    fs::write(&src_bg, png_1x1).unwrap();

    // Seed raw storage BEFORE AppState::from_data_dir runs startup migrations.
    {
        let raw = FileStorage::new(data_dir.join("data")).unwrap();
        raw.replace_all(
            "characters",
            vec![json!({
                "id": "char-1",
                "name": "Hero",
                "data": "{\"name\":\"Hero\"}",
                "avatarPath": src_avatar.to_string_lossy().to_string(),
                "avatar": src_avatar.to_string_lossy().to_string()
            })],
        )
        .unwrap();
        raw.replace_all(
            "game-state-snapshots",
            vec![
                json!({ "id": "snap-bad", "chatId": "chat-root", "personaStats": "not-json" }),
                json!({ "id": "snap-str", "chatId": "chat-root", "personaStats": "[{\"k\":1}]" }),
            ],
        )
        .unwrap();
        raw.replace_all(
            "chats",
            vec![
                json!({
                    "id": "chat-root",
                    "name": "Root",
                    "mode": "roleplay",
                    "metadata": { "background": file_path_asset_url(&src_bg) },
                    "characterIds": ["char-1"]
                }),
                json!({
                    "id": "chat-branch",
                    "name": "Branch",
                    "mode": "roleplay",
                    "groupId": "chat-root",
                    "metadata": {},
                    "characterIds": ["char-1"]
                }),
            ],
        )
        .unwrap();
        raw.replace_all(
            "agents",
            vec![json!({ "id": "ag-1", "name": "Summarizer", "type": "summary" })],
        )
        .unwrap();
        raw.replace_all(
            "agent-runs",
            vec![json!({ "id": "run-1", "agentConfigId": "ag-1", "chatId": "chat-root", "status": "completed" })],
        )
        .unwrap();
        raw.flush().unwrap();
    }

    // Legacy chat gallery file under gallery/<chatId>/legacy.png.
    let legacy_gal_dir = data_dir.join("gallery").join("chat-root");
    fs::create_dir_all(&legacy_gal_dir).unwrap();
    fs::write(legacy_gal_dir.join("pic.png"), png_1x1).unwrap();

    // Boot AppState -> runs all startup migrations.
    let state = AppState::from_data_dir(data_dir.clone(), Vec::new()).unwrap();

    // 1. Character data parsed to object & avatar copied into managed avatars/characters.
    let ch = state.storage.get("characters", "char-1").unwrap().unwrap();
    assert!(ch["data"].is_object());
    assert_eq!(ch["data"]["name"], "Hero");
    let avatar_fp = PathBuf::from(ch["avatarFilePath"].as_str().unwrap());
    assert!(avatar_fp.is_file());
    assert!(avatar_fp.starts_with(data_dir.join("avatars").join("characters")));
    assert_eq!(
        ch["avatarPath"].as_str().unwrap(),
        file_path_asset_url(&avatar_fp)
    );
    assert_eq!(ch["avatar"], ch["avatarPath"]);

    // 2. Snapshot personaStats repaired.
    let bad_snap = state
        .storage
        .get("game-state-snapshots", "snap-bad")
        .unwrap()
        .unwrap();
    assert!(bad_snap["personaStats"].is_null());
    let str_snap = state
        .storage
        .get("game-state-snapshots", "snap-str")
        .unwrap()
        .unwrap();
    assert_eq!(str_snap["personaStats"], json!([{ "k": 1 }]));

    // 3. Chat background copied into managed backgrounds/ and root chat enrolled in groupId.
    let root_chat = state.storage.get("chats", "chat-root").unwrap().unwrap();
    assert_eq!(root_chat["groupId"], "chat-root");
    let bg_name = root_chat["metadata"]["background"].as_str().unwrap();
    assert!(!bg_name.contains('/'));
    assert!(data_dir.join("backgrounds").join(bg_name).is_file());

    // 4. Legacy chat gallery file recovered to flat gallery/ and legacy subdir removed.
    let gallery = state.storage.list("gallery").unwrap();
    assert_eq!(gallery.len(), 1);
    assert_eq!(gallery[0]["chatId"], "chat-root");
    assert_eq!(gallery[0]["legacyFilePath"], "chat-root/pic.png");
    assert!(Path::new(gallery[0]["filePath"].as_str().unwrap()).is_file());
    assert!(!legacy_gal_dir.exists());

    // 5. Legacy agent-run row enriched from agents config.
    let run = state.storage.get("agent-runs", "run-1").unwrap().unwrap();
    assert_eq!(run["agentType"], "summary");
    assert_eq!(run["agentName"], "Summarizer");

    // 6. Startup migration flags recorded in app-settings.
    let flags = state
        .storage
        .get("app-settings", "startup-migrations")
        .unwrap()
        .expect("startup-migrations settings row should exist");
    assert_eq!(flags["value"]["storageJsonFieldsV1"], true);
    assert_eq!(flags["value"]["localMediaReferencesV1"], true);
    assert_eq!(flags["value"]["legacyChatGroupRootsV1"], true);
    assert_eq!(flags["value"]["legacyChatGalleryFilesV1"], true);
    assert_eq!(flags["value"]["agentRunRowsV1"], true);
}

#[test]
fn bb_soft_fail_game_mode_removal_and_corrupt_storage_rejection() {
    // 1. Soft-fail: blocking `backups` with a plain file must not stop AppState from starting.
    let soft = temp_dir("soft-fail");
    let soft_data = soft.0.join("app");
    fs::create_dir_all(&soft_data).unwrap();
    {
        let raw = FileStorage::new(soft_data.join("data")).unwrap();
        raw.replace_all(
            "chats",
            vec![json!({ "id": "gm-1", "name": "Old Game", "mode": "game", "metadata": {}, "characterIds": [] })],
        )
        .unwrap();
        raw.flush().unwrap();
    }
    fs::write(soft_data.join("backups"), b"not a directory").unwrap();

    let state = AppState::from_data_dir(soft_data.clone(), Vec::new())
        .expect("blocked game-mode backup must not prevent startup");
    // Game chat preserved because backup failed; flag remains unset.
    assert!(state.storage.get("chats", "gm-1").unwrap().is_some());
    let flags = state
        .storage
        .get("app-settings", "startup-migrations")
        .unwrap()
        .unwrap();
    assert_ne!(flags["value"]["removeGameModeV1"], json!(true));

    // 2. Hard-fail: corrupt collection + corrupt backup fails startup cleanly.
    let corrupt = temp_dir("corrupt");
    let cols = corrupt.0.join("data").join("collections");
    fs::create_dir_all(&cols).unwrap();
    fs::write(cols.join("messages.json"), b"{ bad json").unwrap();
    fs::write(cols.join("messages.json.bak"), b"{ bad backup").unwrap();
    assert!(AppState::from_data_dir(corrupt.0.clone(), Vec::new()).is_err());
}
