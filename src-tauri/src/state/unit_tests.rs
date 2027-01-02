use super::leases::{LlmStreamRegistry, MAX_PENDING_LLM_STREAM_CANCELS, PENDING_LLM_CANCEL_TTL};
use super::migrations::{
    migrate_local_media_references, migrate_media_file, read_startup_migration_flags,
    recover_legacy_chat_gallery_files, resolve_local_media_path, run_startup_migration_once,
};
use super::AppState;
use crate::storage_commands::character_version_retention::{
    force_character_version_prune_cleanup_failure_for_data_dir,
    force_character_version_prune_source_change_for_data_dir,
};
use crate::storage_commands::media_uploads::file_path_asset_url;
use crate::storage_commands::message_swipes;
use base64::{engine::general_purpose, Engine as _};
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use marinara_core::AppError;
use marinara_storage::FileStorage;
use serde_json::json;
use std::fs;
use std::io::Cursor;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Barrier};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(1);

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
    let seq = NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("dekoi-state-unit-{label}-{nonce}-{seq}"));
    fs::create_dir_all(&path).expect("temp dir should create");
    TempDirGuard(path)
}

fn png_bytes(width: u32, height: u32) -> Vec<u8> {
    let image = RgbaImage::from_pixel(width, height, Rgba([40, 120, 210, 255]));
    let mut cursor = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(image)
        .write_to(&mut cursor, ImageFormat::Png)
        .expect("test png should encode");
    cursor.into_inner()
}

fn file_url_for(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let encoded: String = raw
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'/' | b':' | b'-' | b'_' | b'.') {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    if encoded.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

/// Creates a directory symlink (Unix) or NTFS directory junction (Windows, no admin required).
fn create_dir_link(link: &Path, target: &Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args([
                "/C",
                "mklink",
                "/J",
                &link.to_string_lossy(),
                &target.to_string_lossy(),
            ])
            .output()
            .is_ok_and(|out| out.status.success())
    }
}

// ---------------------------------------------------------------------------
// 1. Worker leases
// ---------------------------------------------------------------------------

#[test]
fn maintenance_and_capture_active_ops_allow_renewal_even_past_expiry() {
    let root = temp_dir("lease-active-renew");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // Memory maintenance: active op keeps lease renewable even if TTL expired, and blocks takeover.
    let maint = state
        .acquire_memory_maintenance_worker("w1", None)
        .unwrap()
        .unwrap();
    state
        .with_memory_maintenance_lease(&maint, || {
            state.leases.force_expire_memory_maintenance();
            assert!(state
                .acquire_memory_maintenance_worker("w2", None)
                .unwrap()
                .is_none());
            // Renewal succeeds while active_operations > 0, and clears release_requested.
            assert!(state
                .release_memory_maintenance_worker("w1", &maint)
                .unwrap());
            assert_eq!(
                state
                    .acquire_memory_maintenance_worker("w1", Some(&maint))
                    .unwrap()
                    .as_deref(),
                Some(maint.as_str())
            );
            Ok(())
        })
        .unwrap();
    // Because renewal cleared release_requested, lease is still active after op ends.
    assert!(state.leases.has_memory_maintenance_lease());
    assert_eq!(state.leases.memory_maintenance_active_ops(), 0);
    assert!(state
        .release_memory_maintenance_worker("w1", &maint)
        .unwrap());

    // Memory capture: active op keeps lease renewable even if TTL expired, and blocks takeover.
    let cap = state
        .acquire_memory_capture_worker("c1", None)
        .unwrap()
        .unwrap();
    state
        .with_memory_capture_lease(&cap, || {
            state.leases.force_expire_memory_capture();
            assert!(state
                .acquire_memory_capture_worker("c2", None)
                .unwrap()
                .is_none());
            assert_eq!(
                state
                    .acquire_memory_capture_worker("c1", Some(&cap))
                    .unwrap()
                    .as_deref(),
                Some(cap.as_str())
            );
            Ok(())
        })
        .unwrap();
    assert_eq!(state.leases.memory_capture_active_ops(), 0);
    assert!(state.release_memory_capture_worker("c1", &cap).unwrap());
}

#[test]
fn expired_idle_leases_can_be_taken_over_and_cannot_be_renewed() {
    let root = temp_dir("lease-expired-takeover");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // Memory maintenance
    let maint_a = state
        .acquire_memory_maintenance_worker("w-a", None)
        .unwrap()
        .unwrap();
    state.leases.force_expire_memory_maintenance();
    assert!(state
        .acquire_memory_maintenance_worker("w-a", Some(&maint_a))
        .unwrap()
        .is_none());
    assert_eq!(
        state
            .assert_memory_maintenance_lease(&maint_a)
            .unwrap_err()
            .code,
        "memory_maintenance_lease_lost"
    );
    let maint_b = state
        .acquire_memory_maintenance_worker("w-b", None)
        .unwrap()
        .expect("w-b should take over expired maintenance lease");
    assert_ne!(maint_a, maint_b);

    // Memory capture
    let cap_a = state
        .acquire_memory_capture_worker("c-a", None)
        .unwrap()
        .unwrap();
    state.leases.force_expire_memory_capture();
    assert!(state
        .acquire_memory_capture_worker("c-a", Some(&cap_a))
        .unwrap()
        .is_none());
    assert_eq!(
        state
            .with_memory_capture_lease(&cap_a, || Ok(()))
            .unwrap_err()
            .code,
        "memory_capture_lease_lost"
    );
    let cap_b = state
        .acquire_memory_capture_worker("c-b", None)
        .unwrap()
        .expect("c-b should take over expired capture lease");
    assert_ne!(cap_a, cap_b);

    // Background worker
    let bg_a = state
        .acquire_background_worker("q1", "b-a", None)
        .unwrap()
        .unwrap();
    state.leases.force_expire_background_worker("q1");
    assert!(state
        .acquire_background_worker("q1", "b-a", Some(&bg_a))
        .unwrap()
        .is_none());
    assert_eq!(
        state
            .with_background_worker_lease("q1", &bg_a, || Ok(()))
            .unwrap_err()
            .code,
        "background_worker_lease_lost"
    );
    let bg_b = state
        .acquire_background_worker("q1", "b-b", None)
        .unwrap()
        .expect("b-b should take over expired background worker lease");
    assert_ne!(bg_a, bg_b);
}

#[test]
fn panic_inside_with_lease_restores_active_ops_and_honors_deferred_release() {
    let root = temp_dir("lease-panic-raii");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // 1. Memory maintenance panic recovery
    let maint = state
        .acquire_memory_maintenance_worker("w1", None)
        .unwrap()
        .unwrap();
    let result = catch_unwind(AssertUnwindSafe(|| {
        let _ = state.with_memory_maintenance_lease(&maint, || -> marinara_core::AppResult<()> {
            assert_eq!(state.leases.memory_maintenance_active_ops(), 1);
            assert!(state
                .release_memory_maintenance_worker("w1", &maint)
                .unwrap());
            panic!("simulated maintenance op panic");
        });
    }));
    assert!(result.is_err());
    assert_eq!(state.leases.memory_maintenance_active_ops(), 0);
    assert!(!state.leases.has_memory_maintenance_lease());
    assert!(state
        .acquire_memory_maintenance_worker("w2", None)
        .unwrap()
        .is_some());

    // 2. Memory capture panic recovery
    let cap = state
        .acquire_memory_capture_worker("c1", None)
        .unwrap()
        .unwrap();
    let result = catch_unwind(AssertUnwindSafe(|| {
        let _ = state.with_memory_capture_lease(&cap, || -> marinara_core::AppResult<()> {
            assert_eq!(state.leases.memory_capture_active_ops(), 1);
            assert!(state.release_memory_capture_worker("c1", &cap).unwrap());
            panic!("simulated capture op panic");
        });
    }));
    assert!(result.is_err());
    assert_eq!(state.leases.memory_capture_active_ops(), 0);
    assert!(!state.leases.has_memory_capture_lease());
    assert!(state
        .acquire_memory_capture_worker("c2", None)
        .unwrap()
        .is_some());

    // 3. Background worker panic recovery
    let bg = state
        .acquire_background_worker("queue-x", "b1", None)
        .unwrap()
        .unwrap();
    let result = catch_unwind(AssertUnwindSafe(|| {
        let _ = state.with_background_worker_lease(
            "queue-x",
            &bg,
            || -> marinara_core::AppResult<()> {
                assert_eq!(state.leases.background_worker_active_ops("queue-x"), 1);
                assert!(state
                    .release_background_worker("queue-x", "b1", &bg)
                    .unwrap());
                panic!("simulated background worker panic");
            },
        );
    }));
    assert!(result.is_err());
    assert_eq!(state.leases.background_worker_active_ops("queue-x"), 0);
    assert!(!state.leases.has_background_worker_lease("queue-x"));
    assert!(state
        .acquire_background_worker("queue-x", "b2", None)
        .unwrap()
        .is_some());
}

#[test]
fn background_worker_deferred_release_blocks_renewal_and_new_ops_until_finished() {
    let root = temp_dir("lease-bg-deferred");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    let lease = state
        .acquire_background_worker("q-deferred", "w1", None)
        .unwrap()
        .unwrap();

    state
        .with_background_worker_lease("q-deferred", &lease, || {
            assert!(state
                .release_background_worker("q-deferred", "w1", &lease)
                .unwrap());
            // Renewal rejected while release_requested is set
            assert!(state
                .acquire_background_worker("q-deferred", "w1", Some(&lease))
                .unwrap()
                .is_none());
            // Nested / new op rejected
            let err = state
                .with_background_worker_lease("q-deferred", &lease, || Ok(()))
                .unwrap_err();
            assert_eq!(err.code, "background_worker_lease_lost");
            // Takeover still blocked until active op exits
            assert!(state
                .acquire_background_worker("q-deferred", "w2", None)
                .unwrap()
                .is_none());
            Ok(())
        })
        .unwrap();

    assert!(!state.leases.has_background_worker_lease("q-deferred"));
    assert!(state
        .acquire_background_worker("q-deferred", "w2", None)
        .unwrap()
        .is_some());
}

#[test]
fn queue_lease_renewal_nested_active_ops_and_err_return_deferred_release() {
    let root = temp_dir("lease-nested-and-err");
    let state = AppState::from_data_dir(root.0.clone(), Vec::new()).unwrap();

    // 1. Valid renewal of background worker lease (including while active past expiry).
    let bg = state
        .acquire_background_worker("q-renew", "w1", None)
        .unwrap()
        .unwrap();
    assert_eq!(
        state
            .acquire_background_worker("q-renew", "w1", Some(&bg))
            .unwrap()
            .as_deref(),
        Some(bg.as_str())
    );
    // Wrong worker cannot renew.
    assert!(state
        .acquire_background_worker("q-renew", "w2", Some(&bg))
        .unwrap()
        .is_none());

    // 2. Nested active_operations >= 2: lease stays active after inner op exits and clears only
    //    when the outermost op finishes.
    state
        .with_background_worker_lease("q-renew", &bg, || {
            assert_eq!(state.leases.background_worker_active_ops("q-renew"), 1);
            state.with_background_worker_lease("q-renew", &bg, || {
                assert_eq!(state.leases.background_worker_active_ops("q-renew"), 2);
                assert!(state
                    .release_background_worker("q-renew", "w1", &bg)
                    .unwrap());
                Ok(())
            })?;
            // Inner op ended, outer op still active -> lease must remain held.
            assert_eq!(state.leases.background_worker_active_ops("q-renew"), 1);
            assert!(state.leases.has_background_worker_lease("q-renew"));
            assert!(state
                .acquire_background_worker("q-renew", "w2", None)
                .unwrap()
                .is_none());
            Ok(())
        })
        .unwrap();
    assert_eq!(state.leases.background_worker_active_ops("q-renew"), 0);
    assert!(!state.leases.has_background_worker_lease("q-renew"));

    // 3. Returning Err inside with_*_lease honors deferred release across all three lease types.
    let maint = state
        .acquire_memory_maintenance_worker("m1", None)
        .unwrap()
        .unwrap();
    let err = state
        .with_memory_maintenance_lease(&maint, || -> marinara_core::AppResult<()> {
            assert!(state
                .release_memory_maintenance_worker("m1", &maint)
                .unwrap());
            Err(AppError::new("op_failed", "maint err"))
        })
        .unwrap_err();
    assert_eq!(err.code, "op_failed");
    assert!(!state.leases.has_memory_maintenance_lease());

    let cap = state
        .acquire_memory_capture_worker("c1", None)
        .unwrap()
        .unwrap();
    let err = state
        .with_memory_capture_lease(&cap, || -> marinara_core::AppResult<()> {
            assert!(state.release_memory_capture_worker("c1", &cap).unwrap());
            Err(AppError::new("op_failed", "cap err"))
        })
        .unwrap_err();
    assert_eq!(err.code, "op_failed");
    assert!(!state.leases.has_memory_capture_lease());

    let bg2 = state
        .acquire_background_worker("q-err", "b1", None)
        .unwrap()
        .unwrap();
    let err = state
        .with_background_worker_lease("q-err", &bg2, || -> marinara_core::AppResult<()> {
            assert!(state
                .release_background_worker("q-err", "b1", &bg2)
                .unwrap());
            Err(AppError::new("op_failed", "bg err"))
        })
        .unwrap_err();
    assert_eq!(err.code, "op_failed");
    assert!(!state.leases.has_background_worker_lease("q-err"));
}

// ---------------------------------------------------------------------------
// 2. LLM stream cancellation & foreground activity
// ---------------------------------------------------------------------------

#[test]
fn llm_stream_pending_cancellation_ttl_and_future_timestamp_safety() {
    let registry = LlmStreamRegistry::default();
    let base = Instant::now();

    // Pending cancel inside TTL is retained and fires immediately on registration.
    assert!(!registry.cancel_at("inside-ttl", base).unwrap());
    let (rx, newly_active) = registry
        .register_at(
            "inside-ttl",
            base + PENDING_LLM_CANCEL_TTL - Duration::from_secs(1),
            || {},
        )
        .unwrap();
    assert!(newly_active);
    assert!(*rx.borrow());

    // Pending cancel at or older than TTL is pruned before registration.
    assert!(!registry.cancel_at("expired-ttl", base).unwrap());
    let (rx_expired, newly_active) = registry
        .register_at("expired-ttl", base + PENDING_LLM_CANCEL_TTL, || {})
        .unwrap();
    assert!(newly_active);
    assert!(!*rx_expired.borrow());
    assert!(!registry.pending_contains("expired-ttl"));

    // Future timestamp does not panic and is retained.
    let future = base + Duration::from_secs(120);
    registry.insert_pending_at("future-entry", future);
    assert!(!registry.cancel_at("other", base).unwrap());
    assert!(registry.pending_contains("future-entry"));
    let (rx_future, _) = registry.register_at("future-entry", base, || {}).unwrap();
    assert!(*rx_future.borrow());
}

#[test]
fn llm_stream_pending_map_is_bounded_and_ignores_invalid_ids() {
    let registry = LlmStreamRegistry::default();
    let base = Instant::now();

    // Empty and >256-byte stream IDs are ignored for pending cancellation storage.
    assert!(!registry.cancel_at("", base).unwrap());
    assert_eq!(registry.pending_len(), 0);
    let oversized = "x".repeat(257);
    assert!(!registry.cancel_at(&oversized, base).unwrap());
    assert_eq!(registry.pending_len(), 0);

    // Exactly 256 bytes is allowed.
    let max_valid = "a".repeat(256);
    assert!(!registry.cancel_at(&max_valid, base).unwrap());
    assert_eq!(registry.pending_len(), 1);

    // Flooding past MAX_PENDING_LLM_STREAM_CANCELS evicts oldest and caps map size.
    for index in 0..(MAX_PENDING_LLM_STREAM_CANCELS + 64) {
        let id = format!("stream-{index}");
        let ts = base + Duration::from_micros((index + 1) as u64);
        assert!(!registry.cancel_at(&id, ts).unwrap());
    }
    assert!(registry.pending_len() <= MAX_PENDING_LLM_STREAM_CANCELS);
    assert_eq!(registry.pending_len(), MAX_PENDING_LLM_STREAM_CANCELS);
    assert!(!registry.pending_contains(&max_valid));
    assert!(!registry.pending_contains("stream-0"));
    assert!(registry.pending_contains(&format!("stream-{}", MAX_PENDING_LLM_STREAM_CANCELS + 63)));
}

#[test]
fn llm_stream_reregistration_and_concurrent_lifecycle_keep_foreground_refcount_balanced() {
    let registry = LlmStreamRegistry::default();
    let now = Instant::now();
    let active_count = Arc::new(AtomicUsize::new(0));

    let inc = {
        let active_count = Arc::clone(&active_count);
        move || {
            active_count.fetch_add(1, Ordering::SeqCst);
        }
    };
    let dec = {
        let active_count = Arc::clone(&active_count);
        move || {
            active_count.fetch_sub(1, Ordering::SeqCst);
        }
    };

    let (_rx1, first_active) = registry
        .register_at("dup-stream", now, inc.clone())
        .unwrap();
    assert!(first_active);
    assert_eq!(active_count.load(Ordering::SeqCst), 1);

    // Re-registering the same active stream must not invoke on_newly_active again.
    let (_rx2, second_active) = registry.register_at("dup-stream", now, inc).unwrap();
    assert!(!second_active);
    assert_eq!(active_count.load(Ordering::SeqCst), 1);

    // Unregistering once ends activity; second unregister is a no-op.
    assert!(registry.unregister("dup-stream", dec.clone()));
    assert_eq!(active_count.load(Ordering::SeqCst), 0);
    assert!(!registry.unregister("dup-stream", dec));
    assert_eq!(active_count.load(Ordering::SeqCst), 0);

    // Concurrent register/unregister on the same stream_id must never leak refcount.
    let shared_registry = Arc::new(LlmStreamRegistry::default());
    let shared_count = Arc::new(AtomicUsize::new(0));
    let barrier = Arc::new(Barrier::new(8));
    let handles: Vec<_> = (0..8)
        .map(|_| {
            let reg = Arc::clone(&shared_registry);
            let cnt = Arc::clone(&shared_count);
            let bar = Arc::clone(&barrier);
            std::thread::spawn(move || {
                bar.wait();
                for _ in 0..100 {
                    let _ = reg.register_at("contended", Instant::now(), || {
                        cnt.fetch_add(1, Ordering::SeqCst);
                    });
                    reg.unregister("contended", || {
                        cnt.fetch_sub(1, Ordering::SeqCst);
                    });
                }
            })
        })
        .collect();
    for handle in handles {
        handle.join().unwrap();
    }
    // Clean up if any final register won the race; final refcount must return to 0.
    shared_registry.unregister("contended", || {
        shared_count.fetch_sub(1, Ordering::SeqCst);
    });
    assert_eq!(shared_count.load(Ordering::SeqCst), 0);
}

#[test]
fn register_llm_stream_defers_threshold_compaction_until_unregistered() {
    // 1. With an active LLM stream, a >256 KB lorebooks mutation stays in the journal past the
    //    750ms debounce window instead of compacting into the primary file.
    let deferred_root = temp_dir("llm-defer-compaction");
    let deferred_state = AppState::from_data_dir(deferred_root.0.clone(), Vec::new()).unwrap();
    deferred_state
        .storage
        .create("lorebooks", json!({ "id": "lb-defer", "name": "Base" }))
        .unwrap();
    deferred_state.storage.flush().unwrap();

    let collections = deferred_state.data_dir.join("data").join("collections");
    let primary_before = fs::read(collections.join("lorebooks.json")).unwrap();

    let _rx = deferred_state
        .register_llm_stream("stream-compact")
        .unwrap();
    deferred_state
        .storage
        .patch(
            "lorebooks",
            "lb-defer",
            json!({ "description": "x".repeat(300 * 1024) }),
        )
        .unwrap();
    std::thread::sleep(Duration::from_millis(950));
    assert!(
        collections.join("lorebooks.pending.jsonl").exists(),
        "journal compaction must be deferred while an LLM stream is active"
    );
    assert_eq!(
        fs::read(collections.join("lorebooks.json")).unwrap(),
        primary_before
    );

    deferred_state.unregister_llm_stream("stream-compact");
    deferred_state.storage.flush().unwrap();
    assert!(!collections.join("lorebooks.pending.jsonl").exists());

    // 2. Without an active LLM stream, the same >256 KB mutation compacts automatically after debounce.
    let idle_root = temp_dir("llm-idle-compaction");
    let idle_state = AppState::from_data_dir(idle_root.0.clone(), Vec::new()).unwrap();
    idle_state
        .storage
        .create("lorebooks", json!({ "id": "lb-idle", "name": "Base" }))
        .unwrap();
    idle_state.storage.flush().unwrap();

    let idle_collections = idle_state.data_dir.join("data").join("collections");
    idle_state
        .storage
        .patch(
            "lorebooks",
            "lb-idle",
            json!({ "description": "x".repeat(300 * 1024) }),
        )
        .unwrap();
    std::thread::sleep(Duration::from_millis(1000));
    assert!(
        !idle_collections.join("lorebooks.pending.jsonl").exists(),
        "journal should compact automatically when no LLM stream is active"
    );
}

// ---------------------------------------------------------------------------
// 3. Background path lookup, bundled defaults & symlink/junction guards
// ---------------------------------------------------------------------------

#[test]
fn app_state_startup_does_not_copy_bundled_media_defaults() {
    let root = temp_dir("no-copy-defaults");
    let bundled = temp_dir("no-copy-bundled");
    let bundled_bg = bundled.0.join("backgrounds");
    fs::create_dir_all(&bundled_bg).unwrap();
    fs::write(bundled_bg.join("koi.png"), png_bytes(4, 4)).unwrap();

    let state = AppState::from_data_dir(root.0.join("app"), vec![bundled.0.clone()]).unwrap();
    assert!(!state.data_dir.join("backgrounds").join("koi.png").exists());
    assert_eq!(
        state.background_path("koi.png").unwrap(),
        fs::canonicalize(bundled_bg.join("koi.png")).unwrap()
    );
}

#[test]
fn background_path_rejects_directories_and_respects_multi_root_precedence() {
    let root = temp_dir("bg-multi-root");
    let first = temp_dir("bg-root-1");
    let second = temp_dir("bg-root-2");
    fs::create_dir_all(first.0.join("backgrounds")).unwrap();
    fs::create_dir_all(second.0.join("backgrounds")).unwrap();
    fs::write(first.0.join("backgrounds").join("shared.png"), b"first").unwrap();
    fs::write(second.0.join("backgrounds").join("shared.png"), b"second").unwrap();
    fs::write(second.0.join("backgrounds").join("only-two.png"), b"two").unwrap();

    let state =
        AppState::from_data_dir(root.0.join("app"), vec![first.0.clone(), second.0.clone()])
            .unwrap();

    // First root wins on shared filename; second root serves fallback.
    assert_eq!(
        state.bundled_background_path("shared.png").unwrap(),
        Some(fs::canonicalize(first.0.join("backgrounds").join("shared.png")).unwrap())
    );
    assert_eq!(
        state.bundled_background_path("only-two.png").unwrap(),
        Some(fs::canonicalize(second.0.join("backgrounds").join("only-two.png")).unwrap())
    );

    // background_path(".") and background_path("") must not return the backgrounds directory.
    assert!(state.background_path(".").is_err());
    assert!(state.background_path("").is_err());

    // A managed subdirectory with the same name must not shadow a bundled file.
    fs::create_dir_all(state.data_dir.join("backgrounds").join("only-two.png")).unwrap();
    assert_eq!(
        state.background_path("only-two.png").unwrap(),
        fs::canonicalize(second.0.join("backgrounds").join("only-two.png")).unwrap()
    );
}

#[test]
fn bundled_background_and_migrate_media_reject_symlink_and_junction_directories() {
    let root = temp_dir("symlink-guard");
    let outside = temp_dir("symlink-outside");
    fs::write(outside.0.join("secret.png"), png_bytes(4, 4)).unwrap();

    let bundled = temp_dir("symlink-bundled");
    let linked_bg_dir = bundled.0.join("backgrounds");
    if create_dir_link(&linked_bg_dir, &outside.0) {
        let state = AppState::from_data_dir(root.0.join("app"), vec![bundled.0.clone()]).unwrap();
        assert_eq!(
            state.bundled_background_path("secret.png").unwrap(),
            None,
            "bundled_background_path must reject symlinked/junctioned backgrounds directory"
        );
    }

    // migrate_media_file must reject a file whose parent directory is a symlink/junction.
    let link_parent = root.0.join("linked-parent");
    if create_dir_link(&link_parent, &outside.0) {
        let migrated = migrate_media_file(
            &link_parent.join("secret.png"),
            &root.0.join("app-data"),
            "backgrounds",
            "secret",
        )
        .unwrap();
        assert!(
            migrated.is_none(),
            "migrate_media_file must refuse files under a symlinked/junctioned parent directory"
        );
    }
}

// ---------------------------------------------------------------------------
// 4. Startup migrations
// ---------------------------------------------------------------------------

#[test]
fn read_startup_migration_flags_handles_stringified_and_malformed_values() {
    let root = temp_dir("flags-parsing");
    let storage = FileStorage::new(root.0.join("data")).unwrap();

    // Stringified JSON object is parsed cleanly.
    storage
        .upsert_with_id(
            "app-settings",
            "startup-migrations",
            json!({ "value": "{\"storageJsonFieldsV1\":true,\"other\":false}" }),
        )
        .unwrap();
    let parsed = read_startup_migration_flags(&storage).unwrap();
    assert_eq!(parsed.get("storageJsonFieldsV1"), Some(&json!(true)));
    assert_eq!(parsed.get("other"), Some(&json!(false)));

    // Malformed JSON string falls back to empty map.
    storage
        .upsert_with_id(
            "app-settings",
            "startup-migrations",
            json!({ "value": "{bad json" }),
        )
        .unwrap();
    assert!(read_startup_migration_flags(&storage).unwrap().is_empty());

    // Non-object JSON value falls back to empty map.
    storage
        .upsert_with_id("app-settings", "startup-migrations", json!({ "value": 42 }))
        .unwrap();
    assert!(read_startup_migration_flags(&storage).unwrap().is_empty());
}

#[test]
fn one_shot_marker_skips_rerun_and_failed_migration_retries_next_startup() {
    let root = temp_dir("oneshot-retry");
    let storage = FileStorage::new(root.0.join("data")).unwrap();

    let attempts = AtomicUsize::new(0);
    // First attempt fails -> must NOT be marked applied.
    let err = run_startup_migration_once(&storage, "customMigrationV1", |_storage| {
        attempts.fetch_add(1, Ordering::SeqCst);
        Err(AppError::new("transient_failure", "boom"))
    })
    .unwrap_err();
    assert_eq!(err.code, "transient_failure");
    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    let flags = read_startup_migration_flags(&storage).unwrap();
    assert_ne!(flags.get("customMigrationV1"), Some(&json!(true)));

    // Second attempt succeeds -> marked applied.
    run_startup_migration_once(&storage, "customMigrationV1", |_storage| {
        attempts.fetch_add(1, Ordering::SeqCst);
        Ok(())
    })
    .unwrap();
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
    let flags = read_startup_migration_flags(&storage).unwrap();
    assert_eq!(flags.get("customMigrationV1"), Some(&json!(true)));

    // Third attempt is skipped.
    run_startup_migration_once(&storage, "customMigrationV1", |_storage| {
        attempts.fetch_add(1, Ordering::SeqCst);
        Ok(())
    })
    .unwrap();
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
}

#[test]
fn failed_character_version_v3_does_not_block_unrelated_repairs_and_respects_completed_markers() {
    let root = temp_dir("v3-soft-fail");
    let data_dir = root.0.join("app");
    let ext_dir = temp_dir("v3-soft-fail-ext");
    let ext_avatar = ext_dir.0.join("char.png");
    fs::write(&ext_avatar, png_bytes(16, 16)).unwrap();

    {
        let raw = FileStorage::new(data_dir.join("data")).unwrap();
        // Invalid inline media on character-versions causes characterVersionInlineMediaV3 to fail.
        raw.replace_all(
            "character-versions",
            vec![json!({
                "id": "ver-bad",
                "characterId": "char-1",
                "avatarPath": "data:image/png;base64,bm9wZQ=="
            })],
        )
        .unwrap();
        // Unrelated character needs BOTH JSON repair and local media migration.
        raw.replace_all(
            "characters",
            vec![json!({
                "id": "char-1",
                "name": "Hero",
                "data": "{\"name\":\"Hero\"}",
                "avatarPath": ext_avatar.to_string_lossy().to_string()
            })],
        )
        .unwrap();
        raw.flush().unwrap();
    }

    let state = AppState::from_data_dir(data_dir.clone(), Vec::new())
        .expect("startup should succeed when characterVersionInlineMediaV3 soft-fails");

    // Unrelated character WAS repaired and its local avatar WAS migrated.
    let character = state.storage.get("characters", "char-1").unwrap().unwrap();
    assert!(character["data"].is_object());
    assert!(Path::new(character["avatarFilePath"].as_str().unwrap()).is_file());

    // Markers for v3, retention, storageJsonFieldsV1, and localMediaReferencesV1 must remain unset.
    let flags = read_startup_migration_flags(&state.storage).unwrap();
    assert_ne!(
        flags.get("characterVersionInlineMediaV3"),
        Some(&json!(true))
    );
    assert_ne!(flags.get("characterVersionRetentionV1"), Some(&json!(true)));
    assert_ne!(flags.get("storageJsonFieldsV1"), Some(&json!(true)));
    assert_ne!(flags.get("localMediaReferencesV1"), Some(&json!(true)));

    // Now test fix #8: if storageJsonFieldsV1 and localMediaReferencesV1 are ALREADY marked true,
    // a soft-failed v3 must NOT re-run them on every boot.
    let ext_avatar2 = ext_dir.0.join("char2.png");
    fs::write(&ext_avatar2, png_bytes(16, 16)).unwrap();
    state
        .storage
        .upsert_with_id(
            "app-settings",
            "startup-migrations",
            json!({
                "value": {
                    "storageJsonFieldsV1": true,
                    "localMediaReferencesV1": true
                }
            }),
        )
        .unwrap();
    state
        .storage
        .replace_all(
            "characters",
            vec![json!({
                "id": "char-skip",
                "name": "SkipMe",
                "data": "{\"name\":\"ShouldStayString\"}",
                "avatarPath": ext_avatar2.to_string_lossy().to_string()
            })],
        )
        .unwrap();
    state.storage.flush().unwrap();

    let rebooted = AppState::from_data_dir(data_dir, Vec::new()).unwrap();
    let skipped = rebooted
        .storage
        .get("characters", "char-skip")
        .unwrap()
        .unwrap();
    assert!(
        skipped["data"].is_string(),
        "already-marked storageJsonFieldsV1 must not re-run when v3 soft-fails"
    );
    assert_eq!(
        skipped["avatarPath"].as_str().unwrap(),
        ext_avatar2.to_string_lossy(),
        "already-marked localMediaReferencesV1 must not re-run when v3 soft-fails"
    );
}

#[test]
fn character_version_retention_runs_once_after_v3() {
    let root = temp_dir("retention-once");
    let data_dir = root.0.join("app");

    {
        let raw = FileStorage::new(data_dir.join("data")).unwrap();
        let rows: Vec<_> = (0..55)
            .map(|i| {
                json!({
                    "id": format!("v-{i}"),
                    "characterId": "char-1",
                    "version": format!("1.{i}"),
                    "createdAt": format!("2026-01-{:02}T00:00:00Z", (i % 28) + 1),
                    "pinned": i == 0
                })
            })
            .collect();
        raw.replace_all("character-versions", rows).unwrap();
        raw.flush().unwrap();
    }

    // First startup prunes down to 50 unpinned + 1 pinned = 51 and marks retention applied.
    {
        let state = AppState::from_data_dir(data_dir.clone(), Vec::new()).unwrap();
        assert_eq!(state.storage.list("character-versions").unwrap().len(), 51);
        let flags = read_startup_migration_flags(&state.storage).unwrap();
        assert_eq!(
            flags.get("characterVersionInlineMediaV3"),
            Some(&json!(true))
        );
        assert_eq!(flags.get("characterVersionRetentionV1"), Some(&json!(true)));

        // Add 3 more unpinned versions after first startup.
        for extra in 0..3 {
            state
                .storage
                .create(
                    "character-versions",
                    json!({
                        "id": format!("extra-{extra}"),
                        "characterId": "char-1",
                        "createdAt": "2026-02-01T00:00:00Z",
                        "pinned": false
                    }),
                )
                .unwrap();
        }
        state.storage.flush().unwrap();
    }

    // Second startup skips characterVersionRetentionV1 so the 54 rows remain intact.
    let reopened = AppState::from_data_dir(data_dir, Vec::new()).unwrap();
    assert_eq!(
        reopened.storage.list("character-versions").unwrap().len(),
        54
    );
}

#[test]
fn character_version_retention_retries_source_change_and_does_not_mark_on_cleanup_failure() {
    // 1. Concurrent source change during startup retention retries cleanly and completes.
    let retry_root = temp_dir("retention-source-change");
    let retry_data = retry_root.0.join("app");
    {
        let raw = FileStorage::new(retry_data.join("data")).unwrap();
        let rows: Vec<_> = (0..52)
            .map(|i| {
                json!({
                    "id": format!("v-{i}"),
                    "characterId": "char-1",
                    "createdAt": format!("2026-01-{:02}T00:00:00Z", (i % 28) + 1),
                    "pinned": false
                })
            })
            .collect();
        raw.replace_all("character-versions", rows).unwrap();
        raw.flush().unwrap();
    }
    force_character_version_prune_source_change_for_data_dir(&retry_data);
    let retried = AppState::from_data_dir(retry_data, Vec::new())
        .expect("retention should retry once after concurrent source change");
    let retained = retried.storage.list("character-versions").unwrap();
    assert_eq!(retained.len(), 50);
    assert!(retained.iter().any(|row| row["id"] == "concurrent-version"));
    let flags = read_startup_migration_flags(&retried.storage).unwrap();
    assert_eq!(flags.get("characterVersionRetentionV1"), Some(&json!(true)));

    // 2. Cleanup failure aborts retention without setting marker; next startup completes it.
    let fail_root = temp_dir("retention-cleanup-fail");
    let fail_data = fail_root.0.join("app");
    {
        let raw = FileStorage::new(fail_data.join("data")).unwrap();
        let rows: Vec<_> = (0..52)
            .map(|i| {
                json!({
                    "id": format!("v-{i}"),
                    "characterId": "char-1",
                    "createdAt": format!("2026-01-{:02}T00:00:00Z", (i % 28) + 1),
                    "pinned": false
                })
            })
            .collect();
        raw.replace_all("character-versions", rows).unwrap();
        raw.flush().unwrap();
    }
    force_character_version_prune_cleanup_failure_for_data_dir(&fail_data);
    let err = match AppState::from_data_dir(fail_data.clone(), Vec::new()) {
        Ok(_) => panic!("forced cleanup failure should abort startup"),
        Err(error) => error,
    };
    assert_eq!(err.code, "forced_character_version_cleanup_failure");
    let raw_after_fail = FileStorage::new(fail_data.join("data")).unwrap();
    let flags = read_startup_migration_flags(&raw_after_fail).unwrap();
    assert_ne!(flags.get("characterVersionRetentionV1"), Some(&json!(true)));

    let recovered = AppState::from_data_dir(fail_data, Vec::new())
        .expect("subsequent startup should succeed and mark retention applied");
    let flags = read_startup_migration_flags(&recovered.storage).unwrap();
    assert_eq!(flags.get("characterVersionRetentionV1"), Some(&json!(true)));
}

#[test]
fn message_prompt_snapshot_compaction_and_nested_swipes_migration() {
    let root = temp_dir("msg-compaction-swipes");
    let data_dir = root.0.join("app");

    {
        let raw = FileStorage::new(data_dir.join("data")).unwrap();
        raw.replace_all(
            "messages",
            vec![json!({
                "id": "msg-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "First reply",
                "activeSwipeIndex": 0,
                "extra": {
                    "generationPromptSnapshot": { "messages": [{"role": "user", "content": "hi"}] },
                    "generationPromptSnapshotsBySwipe": {
                        "1": { "messages": [{"role": "user", "content": "hi-2"}] }
                    }
                },
                "swipes": [
                    { "content": "First reply", "extra": {} },
                    { "content": "Second reply", "extra": {} }
                ]
            })],
        )
        .unwrap();
        raw.flush().unwrap();
    }

    let state = AppState::from_data_dir(data_dir, Vec::new()).unwrap();
    let msg = state.storage.get("messages", "msg-1").unwrap().unwrap();
    // Nested swipes were moved to message-swipes sidecar collection.
    assert!(msg.get("swipes").is_none());
    // Legacy prompt snapshot map was compacted off parent extra.
    assert!(msg["extra"]
        .get("generationPromptSnapshotsBySwipe")
        .is_none());

    let swipes = state.storage.list(message_swipes::COLLECTION).unwrap();
    assert_eq!(swipes.len(), 2);
    assert!(swipes
        .iter()
        .any(|s| s["index"] == 0 && s["extra"]["generationPromptSnapshot"].is_object()));
    assert!(swipes
        .iter()
        .any(|s| s["index"] == 1 && s["extra"]["generationPromptSnapshot"].is_object()));
}

#[test]
fn local_media_migration_handles_lorebooks_agents_connections_file_urls_and_avatar_resize() {
    let root = temp_dir("local-media-all");
    let data_dir = root.0.join("app");
    let ext_dir = temp_dir("local-media-ext");

    let lore_src = ext_dir.0.join("world map 2026.png");
    let agent_src = ext_dir.0.join("agent icon.png");
    let conn_src = ext_dir.0.join("conn icon.png");
    fs::write(&lore_src, png_bytes(32, 32)).unwrap();
    fs::write(&agent_src, png_bytes(32, 32)).unwrap();
    fs::write(&conn_src, png_bytes(32, 32)).unwrap();

    // Oversized already-managed character avatar (1600x800 -> resized to 1024x512 in place).
    let managed_avatar_dir = data_dir.join("avatars").join("characters");
    fs::create_dir_all(&managed_avatar_dir).unwrap();
    let existing_avatar = managed_avatar_dir.join("oversized.png");
    fs::write(&existing_avatar, png_bytes(1600, 800)).unwrap();

    let storage = FileStorage::new(data_dir.join("data")).unwrap();
    storage
        .replace_all(
            "lorebooks",
            vec![json!({
                "id": "lb-1",
                "name": "World Map",
                "imagePath": file_url_for(&lore_src),
                "imageUrl": file_url_for(&lore_src)
            })],
        )
        .unwrap();
    storage
        .replace_all(
            "agents",
            vec![json!({
                "id": "ag-1",
                "name": "Director",
                "imagePath": file_url_for(&agent_src),
                "imageUrl": file_url_for(&agent_src)
            })],
        )
        .unwrap();
    storage
        .replace_all(
            "connections",
            vec![json!({
                "id": "conn-1",
                "name": "OpenRouter",
                "imagePath": conn_src.to_string_lossy().to_string()
            })],
        )
        .unwrap();
    storage
        .replace_all(
            "characters",
            vec![json!({
                "id": "char-big",
                "name": "BigAvatar",
                "data": { "name": "BigAvatar" },
                "avatarPath": file_path_asset_url(&existing_avatar),
                "avatarFilePath": existing_avatar.to_string_lossy().to_string(),
                "avatarFilename": "oversized.png"
            })],
        )
        .unwrap();

    migrate_local_media_references(&storage, &data_dir, true).unwrap();

    // Lorebook image uses marinara-lorebook-image:<percent_encoded_filename>.
    let lb = storage.get("lorebooks", "lb-1").unwrap().unwrap();
    let lb_filename = lb["imageFilename"].as_str().unwrap();
    assert_eq!(
        lb["imagePath"].as_str().unwrap(),
        format!("marinara-lorebook-image:{lb_filename}")
    );
    assert_eq!(lb["imageUrl"], lb["imagePath"]);
    assert!(Path::new(lb["imageFilePath"].as_str().unwrap()).is_file());

    // Agent image copied to entity-images/agents with asset URL + mirror updated.
    let ag = storage.get("agents", "ag-1").unwrap().unwrap();
    let ag_path = PathBuf::from(ag["imageFilePath"].as_str().unwrap());
    assert!(ag_path.is_file());
    assert!(ag_path.starts_with(data_dir.join("entity-images").join("agents")));
    assert_eq!(
        ag["imagePath"].as_str().unwrap(),
        file_path_asset_url(&ag_path)
    );
    assert_eq!(ag["imageUrl"], ag["imagePath"]);

    // Connection image copied to entity-images/connections without adding absent mirror.
    let conn = storage.get("connections", "conn-1").unwrap().unwrap();
    let conn_path = PathBuf::from(conn["imageFilePath"].as_str().unwrap());
    assert!(conn_path.is_file());
    assert!(conn_path.starts_with(data_dir.join("entity-images").join("connections")));
    assert_eq!(
        conn["imagePath"].as_str().unwrap(),
        file_path_asset_url(&conn_path)
    );
    assert!(conn.get("imageUrl").is_none());

    // Existing managed avatar was reused in place (no duplicate) and resized to <= 1024px.
    assert_eq!(
        image::image_dimensions(&existing_avatar).unwrap(),
        (1024, 512)
    );
    assert_eq!(fs::read_dir(&managed_avatar_dir).unwrap().count(), 1);
}

#[test]
fn migrate_media_flattens_nested_managed_subdirs_and_enforces_source_extension() {
    let root = temp_dir("media-nested-and-ext");
    let data_dir = root.0.join("app");
    let ext_dir = temp_dir("media-ext-mismatch");

    // 1. Nested managed background & lorebook files must be copied flat into their target roots.
    let nested_bg_dir = data_dir.join("backgrounds").join("pack");
    fs::create_dir_all(&nested_bg_dir).unwrap();
    let nested_bg = nested_bg_dir.join("forest.png");
    fs::write(&nested_bg, png_bytes(8, 8)).unwrap();

    let nested_lb_dir = data_dir.join("lorebooks").join("images").join("sub");
    fs::create_dir_all(&nested_lb_dir).unwrap();
    let nested_lb = nested_lb_dir.join("atlas.png");
    fs::write(&nested_lb, png_bytes(8, 8)).unwrap();

    // 2. Character named "Alice.svg" with actual PNG file must be saved with .png, never .svg.
    let png_src = ext_dir.0.join("real.png");
    fs::write(&png_src, png_bytes(8, 8)).unwrap();

    let storage = FileStorage::new(data_dir.join("data")).unwrap();
    storage
        .replace_all(
            "chats",
            vec![json!({
                "id": "chat-nested",
                "name": "Forest",
                "metadata": { "background": nested_bg.to_string_lossy().to_string() }
            })],
        )
        .unwrap();
    storage
        .replace_all(
            "lorebooks",
            vec![json!({
                "id": "lb-nested",
                "name": "Atlas",
                "imagePath": nested_lb.to_string_lossy().to_string()
            })],
        )
        .unwrap();
    storage
        .replace_all(
            "characters",
            vec![json!({
                "id": "char-svg-name",
                "name": "Alice.svg",
                "data": { "name": "Alice.svg" },
                "avatarPath": png_src.to_string_lossy().to_string()
            })],
        )
        .unwrap();

    migrate_local_media_references(&storage, &data_dir, true).unwrap();

    let chat = storage.get("chats", "chat-nested").unwrap().unwrap();
    let bg_filename = chat["metadata"]["background"].as_str().unwrap();
    assert!(!bg_filename.contains('/'));
    assert!(data_dir.join("backgrounds").join(bg_filename).is_file());

    let lb = storage.get("lorebooks", "lb-nested").unwrap().unwrap();
    let lb_filename = lb["imageFilename"].as_str().unwrap();
    assert!(!lb_filename.contains('/'));
    assert!(data_dir
        .join("lorebooks")
        .join("images")
        .join(lb_filename)
        .is_file());

    let ch = storage.get("characters", "char-svg-name").unwrap().unwrap();
    let ch_filename = ch["avatarFilename"].as_str().unwrap();
    assert_eq!(ch_filename, "Alice.png");
    assert!(Path::new(ch["avatarFilePath"].as_str().unwrap()).is_file());
}

#[test]
fn resolve_local_media_path_rejects_traversal_remote_file_hosts_unc_and_device_paths() {
    // Multibyte UTF-8 and non-local schemes
    assert!(resolve_local_media_path("🔥").is_none());
    assert!(resolve_local_media_path("日本語パス").is_none());
    assert!(resolve_local_media_path("https://example.com/a.png").is_none());
    assert!(resolve_local_media_path("http://example.com/a.png").is_none());
    assert!(resolve_local_media_path("data:image/png;base64,AAA").is_none());
    assert!(resolve_local_media_path("marinara-lorebook-image:a.png").is_none());

    // Relative / traversal paths across URL schemes must be rejected.
    for bad in [
        "relative/pic.png",
        "../secret.png",
        "asset://localhost/relative/pic.png",
        "asset://localhost/../../etc/passwd",
        "http://asset.localhost/relative/pic.png",
        "http://asset.localhost/..%2F..%2Fsecret.png",
        "file://evil.example/share/pic.png",
        "file://127.0.0.1/share/pic.png",
        "file:///C:/Users/../secret.png",
        "file:///tmp/../secret.png",
        "file://localhost/tmp/../secret.png",
        "\\\\evil.example\\share\\pic.png",
        "//evil.example/share/pic.png",
        "\\\\.\\PhysicalDrive0\\pic.png",
        "\\\\?\\C:\\Users\\pic.png",
        "http://asset.localhost/%5C%5Cevil.example%5Cshare%5Cpic.png",
        "asset://localhost/%2F%2Fevil.example%2Fshare%2Fpic.png",
        "file:////evil.example/share/pic.png",
    ] {
        assert!(
            resolve_local_media_path(bad).is_none(),
            "expected '{bad}' to be rejected"
        );
    }

    // Valid local file:// and file://localhost/ URLs on the host OS.
    #[cfg(windows)]
    {
        assert_eq!(
            resolve_local_media_path("file:///C:/Users/my%20name/caf%C3%A9.png"),
            Some(PathBuf::from("C:/Users/my name/café.png"))
        );
        assert_eq!(
            resolve_local_media_path("file://LOCALHOST/C:/Users/pic.png"),
            Some(PathBuf::from("C:/Users/pic.png"))
        );
    }
    #[cfg(not(windows))]
    {
        assert_eq!(
            resolve_local_media_path("file:///tmp/caf%C3%A9.png"),
            Some(PathBuf::from("/tmp/café.png"))
        );
        assert_eq!(
            resolve_local_media_path("file://LOCALHOST/tmp/pic.png"),
            Some(PathBuf::from("/tmp/pic.png"))
        );
    }
}

#[test]
fn legacy_gallery_recovery_skips_duplicates_and_non_images() {
    let root = temp_dir("legacy-gallery-skips");
    let data_dir = root.0.join("app");
    let storage = FileStorage::new(data_dir.join("data")).unwrap();

    let chat_dir = data_dir.join("gallery").join("chat-1");
    fs::create_dir_all(&chat_dir).unwrap();
    let dup_by_legacy = chat_dir.join("already-legacy.png");
    let dup_by_path = chat_dir.join("already-path.png");
    let fresh_img = chat_dir.join("fresh.png");
    let non_img = chat_dir.join("notes.txt");
    fs::write(&dup_by_legacy, png_bytes(4, 4)).unwrap();
    fs::write(&dup_by_path, png_bytes(4, 4)).unwrap();
    fs::write(&fresh_img, png_bytes(4, 4)).unwrap();
    fs::write(&non_img, b"plain text").unwrap();

    storage
        .replace_all(
            "chats",
            vec![json!({ "id": "chat-1", "name": "Test", "mode": "roleplay" })],
        )
        .unwrap();
    storage
        .replace_all(
            "gallery",
            vec![
                json!({
                    "id": "g-legacy",
                    "chatId": "chat-1",
                    "legacyFilePath": "chat-1/already-legacy.png",
                    "filePath": data_dir.join("gallery").join("flat-1.png").to_string_lossy().to_string()
                }),
                json!({
                    "id": "g-path",
                    "chatId": "chat-1",
                    "filePath": dup_by_path.to_string_lossy().to_string()
                }),
            ],
        )
        .unwrap();

    recover_legacy_chat_gallery_files(&storage, &data_dir).unwrap();

    let gallery = storage.list("gallery").unwrap();
    assert_eq!(gallery.len(), 3);
    assert!(gallery
        .iter()
        .any(|row| row["legacyFilePath"] == "chat-1/fresh.png"));
    assert!(!gallery
        .iter()
        .any(|row| row["legacyFilePath"] == "chat-1/notes.txt"));
    assert!(!fresh_img.exists());
    // Skipped files remain untouched.
    assert!(non_img.is_file());
    assert!(dup_by_legacy.is_file());
    assert!(dup_by_path.is_file());
}

#[test]
fn startup_wiring_executes_and_marks_all_remaining_migrations() {
    let root = temp_dir("startup-wiring-all");
    let data_dir = root.0.join("app");
    let inline_png = format!(
        "data:image/png;base64,{}",
        general_purpose::STANDARD.encode(png_bytes(4, 4))
    );

    {
        let raw = FileStorage::new(data_dir.join("data")).unwrap();
        // Seed records touched by inlineImageReferencesV1, orphanedMemoryJobsV1,
        // orphanedKnowledgeEdgesV1, lorebookSelectiveLogicV1, cardRegexApplyModeV1,
        // storedCopyTrimV1, compactStoredVectorsV1, and retireGameAssetLibraryV1.
        raw.replace_all(
            "characters",
            vec![json!({
                "id": "char-inline",
                "name": "Inline",
                "avatarPath": inline_png,
                "data": {
                    "name": "Inline",
                    "extensions": {
                        "regex_scripts": [{
                            "scriptName": "Status panel",
                            "findRegex": "/<status>/g",
                            "markdownOnly": true
                        }]
                    }
                }
            })],
        )
        .unwrap();
        raw.replace_all(
            "regex-scripts",
            vec![json!({
                "id": "rx-1",
                "name": "Status panel",
                "findRegex": "<status>",
                "characterId": "char-inline",
                "targetCharacterIds": ["char-inline"],
                "promptOnly": true
            })],
        )
        .unwrap();
        raw.replace_all(
            "lorebooks",
            vec![json!({ "id": "lb-authored", "generatedBy": "user" })],
        )
        .unwrap();
        raw.replace_all(
            "lorebook-entries",
            vec![json!({
                "id": "lbe-1",
                "lorebookId": "lb-authored",
                "selectiveLogic": "and",
                "secondaryKeys": ["moon", "tide"]
            })],
        )
        .unwrap();
        raw.replace_all(
            "memory-capture-jobs",
            vec![json!({
                "id": "orphan-job",
                "chatId": "missing-chat",
                "status": "queued"
            })],
        )
        .unwrap();
        raw.replace_all(
            "memory-knowledge-edges",
            vec![json!({
                "id": "orphan-edge",
                "memoryId": "missing-memory",
                "holder": { "kind": "character", "id": "char-inline" },
                "stance": "knows",
                "status": "active",
                "provenance": []
            })],
        )
        .unwrap();
        raw.replace_all(
            "memory-index-rows",
            vec![json!({
                "id": "idx-1",
                "vector": [0.25, 0.5, 0.75]
            })],
        )
        .unwrap();
        raw.replace_all(
            "messages",
            vec![json!({
                "id": "msg-trim",
                "chatId": "chat-1",
                "role": "user",
                "content": "hello",
                "extra": {
                    "personaSnapshot": {
                        "name": "Traveler",
                        "description": "long text to trim"
                    }
                }
            })],
        )
        .unwrap();
        raw.flush().unwrap();
    }

    let state = AppState::from_data_dir(data_dir, Vec::new()).unwrap();

    // Verify effects of each wired migration.
    let ch = state
        .storage
        .get("characters", "char-inline")
        .unwrap()
        .unwrap();
    assert!(!ch["avatarPath"].as_str().unwrap().starts_with("data:image"));
    assert_eq!(
        state.storage.get("regex-scripts", "rx-1").unwrap().unwrap()["applyMode"],
        "display"
    );
    assert_eq!(
        state
            .storage
            .get("lorebook-entries", "lbe-1")
            .unwrap()
            .unwrap()["selectiveLogic"],
        "and_all"
    );
    assert!(state
        .storage
        .list("memory-capture-jobs")
        .unwrap()
        .is_empty());
    assert!(state
        .storage
        .list("memory-knowledge-edges")
        .unwrap()
        .is_empty());
    assert!(state
        .storage
        .get("memory-index-rows", "idx-1")
        .unwrap()
        .unwrap()["vector"]
        .as_str()
        .is_some_and(|v| v.starts_with("f32b64:")));
    assert!(
        state.storage.get("messages", "msg-trim").unwrap().unwrap()["extra"]["personaSnapshot"]
            .get("description")
            .is_none()
    );

    // Verify all expected startup migration flags were recorded.
    let flags = read_startup_migration_flags(&state.storage).unwrap();
    for key in [
        "characterVersionInlineMediaV3",
        "characterVersionRetentionV1",
        "storageJsonFieldsV1",
        "localMediaReferencesV1",
        "messagePromptSnapshotCompactionV1",
        "nestedMessageSwipesV1",
        "agentRunRowsV1",
        "legacyChatGroupRootsV1",
        "legacyChatGalleryFilesV1",
        "inlineImageReferencesV1",
        "orphanedMemoryJobsV1",
        "orphanedKnowledgeEdgesV1",
        "lorebookSelectiveLogicV1",
        "cardRegexApplyModeV1",
        "storedCopyTrimV1",
        "compactStoredVectorsV1",
        "removeGameModeV1",
        "retireGameAssetLibraryV1",
    ] {
        assert_eq!(
            flags.get(key),
            Some(&json!(true)),
            "expected startup migration flag '{key}' to be marked true"
        );
    }
}
