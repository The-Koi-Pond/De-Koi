use marinara_assets::AssetService;
use marinara_core::{new_id, AppError, AppResult};
use marinara_security::{assert_inside_dir, assert_relative_safe_path};
use marinara_storage::FileStorage;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
#[cfg(feature = "desktop")]
use tauri::{AppHandle, Manager};
use tokio::sync::watch;

use crate::performance_diagnostics::log_span;
use crate::seed_defaults::seed_bundled_defaults;
use crate::storage_commands::{
    canonical_memory::{QueryEmbeddingCache, SemanticVectorCache},
    character_version_media::cleanup_orphaned_character_version_media,
    character_version_retention::prune_character_versions,
    contracts,
    images::percent_encode_component,
    media_uploads::{
        file_path_asset_url, optimize_managed_avatar_file, safe_filename, unique_file_path,
    },
    shared::{
        agent_run_config_info_from_rows, compact_message_legacy_prompt_snapshots,
        normalize_agent_run_row_fields, normalize_typed_json_fields,
        repair_typed_json_fields_for_startup,
    },
};

#[derive(Clone)]
pub struct AppState {
    pub storage: FileStorage,
    pub backgrounds: AssetService,
    pub data_dir: PathBuf,
    pub resource_dir: Option<PathBuf>,
    pub default_data_roots: Vec<PathBuf>,
    llm_stream_cancellations: Arc<Mutex<LlmStreamCancellations>>,
    memory_maintenance_worker: Arc<Mutex<Option<MemoryMaintenanceWorkerLease>>>,
    memory_capture_worker: Arc<Mutex<Option<MemoryCaptureWorkerLease>>>,
    /// One worker lease per background-job queue (see `storage/background_jobs.rs`).
    background_workers: Arc<Mutex<HashMap<String, BackgroundWorkerLease>>>,
    /// Serializes enqueue/claim/finish so a trigger landing mid-run is never lost to the finish.
    background_jobs_lock: Arc<Mutex<()>>,
    /// Serializes read-modify-write mutations on messages and their swipe sidecars
    /// so concurrent swipe appends, edits, deletes, and background `extra` patches
    /// never overwrite each other.
    message_mutations_lock: Arc<Mutex<()>>,
    /// Parsed memory vectors kept between semantic memory searches (see `canonical_memory/vector_cache.rs`).
    semantic_vectors: Arc<Mutex<SemanticVectorCache>>,
    /// The user's message embedded for this reply, reused by the memory search
    /// (see `canonical_memory/query_embedding_cache.rs`).
    query_embeddings: Arc<Mutex<QueryEmbeddingCache>>,
}

struct BackgroundWorkerLease {
    worker_id: String,
    lease_id: String,
    expires_at: Instant,
    active_operations: usize,
    release_requested: bool,
}

struct BackgroundWorkerOpGuard<'a> {
    workers: &'a Mutex<HashMap<String, BackgroundWorkerLease>>,
    queue: String,
    lease_id: String,
}

impl Drop for BackgroundWorkerOpGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut workers) = self.workers.lock() {
            let should_remove = if let Some(current) = workers
                .get_mut(&self.queue)
                .filter(|current| current.lease_id == self.lease_id)
            {
                current.active_operations = current.active_operations.saturating_sub(1);
                current.active_operations == 0 && current.release_requested
            } else {
                false
            };
            if should_remove {
                workers.remove(&self.queue);
            }
        }
    }
}

#[derive(Default)]
struct LlmStreamCancellations {
    active: HashMap<String, watch::Sender<bool>>,
    pending: HashMap<String, Instant>,
}

struct MemoryMaintenanceWorkerLease {
    worker_id: String,
    lease_id: String,
    expires_at: Instant,
    active_operations: usize,
    release_requested: bool,
}

struct MemoryCaptureWorkerLease {
    worker_id: String,
    lease_id: String,
    expires_at: Instant,
    active_operations: usize,
    release_requested: bool,
}

const STARTUP_MIGRATIONS_SETTINGS_ID: &str = "startup-migrations";
const STORAGE_JSON_FIELDS_MIGRATION_KEY: &str = "storageJsonFieldsV1";
const MESSAGE_PROMPT_SNAPSHOT_COMPACTION_KEY: &str = "messagePromptSnapshotCompactionV1";
const NESTED_MESSAGE_SWIPES_MIGRATION_KEY: &str = "nestedMessageSwipesV1";
const AGENT_RUN_ROWS_MIGRATION_KEY: &str = "agentRunRowsV1";
const LEGACY_CHAT_GROUP_ROOTS_MIGRATION_KEY: &str = "legacyChatGroupRootsV1";
const LOCAL_MEDIA_REFERENCES_MIGRATION_KEY: &str = "localMediaReferencesV1";
const LEGACY_CHAT_GALLERY_FILES_MIGRATION_KEY: &str = "legacyChatGalleryFilesV1";
const INLINE_IMAGE_REFERENCES_MIGRATION_KEY: &str = "inlineImageReferencesV1";
const CHARACTER_VERSION_INLINE_MEDIA_MIGRATION_KEY: &str = "characterVersionInlineMediaV3";
const CHARACTER_VERSION_RETENTION_MIGRATION_KEY: &str = "characterVersionRetentionV1";
const ORPHANED_MEMORY_JOBS_MIGRATION_KEY: &str = "orphanedMemoryJobsV1";
const ORPHANED_KNOWLEDGE_EDGES_MIGRATION_KEY: &str = "orphanedKnowledgeEdgesV1";
const REMOVE_GAME_MODE_MIGRATION_KEY: &str = "removeGameModeV1";
const LOREBOOK_SELECTIVE_LOGIC_MIGRATION_KEY: &str = "lorebookSelectiveLogicV1";
const CARD_REGEX_APPLY_MODE_MIGRATION_KEY: &str = "cardRegexApplyModeV1";
const RETIRE_GAME_ASSET_LIBRARY_MIGRATION_KEY: &str = "retireGameAssetLibraryV1";
const STORED_COPY_TRIM_MIGRATION_KEY: &str = "storedCopyTrimV1";
const COMPACT_STORED_VECTORS_MIGRATION_KEY: &str = "compactStoredVectorsV1";
const LLM_STREAM_PENDING_CANCEL_TTL: Duration = Duration::from_secs(60);
const MEMORY_MAINTENANCE_WORKER_LEASE_TTL: Duration = Duration::from_secs(120);
const MEMORY_CAPTURE_WORKER_LEASE_TTL: Duration = Duration::from_secs(30);
const BACKGROUND_WORKER_LEASE_TTL: Duration = Duration::from_secs(30);

impl AppState {
    #[cfg(feature = "desktop")]
    pub fn new(app: &AppHandle) -> AppResult<Self> {
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| AppError::new("data_dir_error", error.to_string()))?;
        let default_data_roots = Self::default_data_roots(app);
        let resource_dir = app.path().resource_dir().ok();
        Self::from_data_dir_with_resource_dir(data_dir, default_data_roots, resource_dir)
    }

    pub fn from_data_dir(
        data_dir: impl Into<PathBuf>,
        default_data_roots: Vec<PathBuf>,
    ) -> AppResult<Self> {
        Self::from_data_dir_with_resource_dir(data_dir, default_data_roots, None)
    }

    pub fn from_data_dir_with_resource_dir(
        data_dir: impl Into<PathBuf>,
        default_data_roots: Vec<PathBuf>,
        resource_dir: Option<PathBuf>,
    ) -> AppResult<Self> {
        let data_dir = data_dir.into();
        std::fs::create_dir_all(&data_dir)?;
        let storage = FileStorage::new(data_dir.join("data"))?;
        let backgrounds = AssetService::new(data_dir.join("backgrounds"))?;
        let default_data_roots = existing_default_data_roots(default_data_roots);
        Self::seed_defaults(&storage, &default_data_roots)?;
        let state = Self {
            storage,
            backgrounds,
            data_dir,
            resource_dir,
            default_data_roots,
            llm_stream_cancellations: Arc::new(Mutex::new(LlmStreamCancellations::default())),
            memory_maintenance_worker: Arc::new(Mutex::new(None)),
            memory_capture_worker: Arc::new(Mutex::new(None)),
            background_workers: Arc::new(Mutex::new(HashMap::new())),
            background_jobs_lock: Arc::new(Mutex::new(())),
            message_mutations_lock: Arc::new(Mutex::new(())),
            semantic_vectors: Arc::new(Mutex::new(SemanticVectorCache::default())),
            query_embeddings: Arc::new(Mutex::new(QueryEmbeddingCache::default())),
        };
        let character_version_media_ready = match run_startup_migration_once(
            &state.storage,
            CHARACTER_VERSION_INLINE_MEDIA_MIGRATION_KEY,
            |storage| {
                crate::storage_commands::startup_migrations::migrate_character_version_inline_media(
                    storage,
                    &state.data_dir,
                )
                .map(|_| ())
            },
        ) {
            Ok(()) => {
                cleanup_orphaned_character_version_media(&state.storage, &state.data_dir)?;
                true
            }
            Err(error) => {
                log::warn!(
                    "character version inline media migration remains pending: code={}",
                    error.code
                );
                false
            }
        };
        if character_version_media_ready {
            run_startup_migration_once(
                &state.storage,
                CHARACTER_VERSION_RETENTION_MIGRATION_KEY,
                |_| {
                    let report = prune_character_versions(&state, None)?;
                    log::info!(
                        "character version retention migration completed: affected_characters={} retained_unpinned={} retained_pinned={} pruned_rows={} cleaned_media={} preserved_shared_media={} malformed_ownerless_rows={}",
                        report.affected_characters,
                        report.retained_unpinned,
                        report.retained_pinned,
                        report.pruned_rows,
                        report.cleaned_media,
                        report.preserved_shared_media,
                        report.malformed_ownerless_rows,
                    );
                    Ok(())
                },
            )?;
        }
        // Default seeding and FileStorage load-time recovery remain always-on. The
        // following gates cover legacy full-collection passes that only need one
        // successful run per normalized data directory.
        if character_version_media_ready {
            run_startup_migration_once(
                &state.storage,
                STORAGE_JSON_FIELDS_MIGRATION_KEY,
                |storage| migrate_storage_json_fields(storage, true),
            )?;
            run_startup_migration_once(
                &state.storage,
                LOCAL_MEDIA_REFERENCES_MIGRATION_KEY,
                |storage| migrate_local_media_references(storage, &state.data_dir, true),
            )?;
        } else {
            migrate_storage_json_fields(&state.storage, false)?;
            migrate_local_media_references(&state.storage, &state.data_dir, false)?;
        }
        migrate_message_prompt_snapshots_once(&state.storage)?;
        run_startup_migration_once(
            &state.storage,
            NESTED_MESSAGE_SWIPES_MIGRATION_KEY,
            crate::storage_commands::message_swipes::migrate_nested_message_swipes,
        )?;
        run_startup_migration_once(
            &state.storage,
            AGENT_RUN_ROWS_MIGRATION_KEY,
            migrate_agent_run_rows,
        )?;
        run_startup_migration_once(
            &state.storage,
            LEGACY_CHAT_GROUP_ROOTS_MIGRATION_KEY,
            migrate_legacy_chat_group_roots,
        )?;
        run_startup_migration_once(
            &state.storage,
            LEGACY_CHAT_GALLERY_FILES_MIGRATION_KEY,
            |storage| recover_legacy_chat_gallery_files(storage, &state.data_dir),
        )?;
        run_startup_migration_once(
            &state.storage,
            INLINE_IMAGE_REFERENCES_MIGRATION_KEY,
            |storage| {
                crate::storage_commands::startup_migrations::migrate_inline_image_references(
                    storage,
                    &state.data_dir,
                )
            },
        )?;
        run_startup_migration_once(
            &state.storage,
            ORPHANED_MEMORY_JOBS_MIGRATION_KEY,
            |storage| {
                crate::storage_commands::chats::prune_orphaned_memory_jobs(storage).map(|_| ())
            },
        )?;
        run_startup_migration_once(
            &state.storage,
            ORPHANED_KNOWLEDGE_EDGES_MIGRATION_KEY,
            |storage| {
                crate::storage_commands::knowledge_edges::prune_orphaned_edges(storage).map(|_| ())
            },
        )?;
        run_startup_migration_once(
            &state.storage,
            LOREBOOK_SELECTIVE_LOGIC_MIGRATION_KEY,
            crate::storage_commands::startup_migrations::keep_all_secondary_keys_for_authored_lorebook_entries,
        )?;
        run_startup_migration_once(
            &state.storage,
            CARD_REGEX_APPLY_MODE_MIGRATION_KEY,
            crate::storage_commands::startup_migrations::restore_card_regex_apply_modes,
        )?;
        // Trimming only saves space: a failure is logged and the next start tries again.
        if let Err(error) =
            run_startup_migration_once(&state.storage, STORED_COPY_TRIM_MIGRATION_KEY, |_| {
                crate::storage_commands::stored_copy_trim::trim_stored_copies(&state).map(|_| ())
            })
        {
            log::warn!(
                "Stored copy trim remains pending: code={} message={}",
                error.code,
                error.message
            );
        }
        // Old number-array vectors still read, so a failure is logged and the next start tries again.
        if let Err(error) = run_startup_migration_once(
            &state.storage,
            COMPACT_STORED_VECTORS_MIGRATION_KEY,
            |storage| {
                crate::storage_commands::stored_vector::compact_stored_vectors(storage).map(|_| ())
            },
        ) {
            log::warn!(
                "Stored vector compaction remains pending: code={} message={}",
                error.code,
                error.message
            );
        }
        // A failed Game mode or Game asset removal must not stop the app from starting:
        // nothing is deleted before its backup is published, and the next start retries.
        if let Err(error) =
            run_startup_migration_once(&state.storage, REMOVE_GAME_MODE_MIGRATION_KEY, |_| {
                crate::storage_commands::game_mode_removal::remove_game_mode_data(&state)
                    .map(|_| ())
            })
        {
            log::warn!(
                "Game mode removal remains pending: code={} message={}",
                error.code,
                error.message
            );
        }
        if let Err(error) = run_startup_migration_once(
            &state.storage,
            RETIRE_GAME_ASSET_LIBRARY_MIGRATION_KEY,
            |_| {
                crate::storage_commands::game_mode_removal::retire_game_asset_library(&state)
                    .map(|_| ())
            },
        ) {
            log::warn!(
                "Game asset library retirement remains pending: code={} message={}",
                error.code,
                error.message
            );
        }

        Ok(state)
    }

    pub fn server_default_roots() -> Vec<PathBuf> {
        let mut roots = Vec::new();
        if let Some(resource_dir) = Self::server_resource_dir() {
            roots.push(resource_dir.join("resources").join("default-data"));
            roots.push(resource_dir.join("default-data"));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                roots.push(exe_dir.join("resources").join("default-data"));
                roots.push(
                    exe_dir
                        .join("..")
                        .join("share")
                        .join("de-koi")
                        .join("resources")
                        .join("default-data"),
                );
            }
        }
        roots.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join("default-data"),
        );
        roots
    }

    pub fn server_resource_dir() -> Option<PathBuf> {
        std::env::var_os("DE_KOI_RESOURCE_DIR")
            .or_else(|| std::env::var_os("MARINARA_RESOURCE_DIR"))
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
    }

    #[cfg(feature = "desktop")]
    fn default_data_roots(app: &AppHandle) -> Vec<PathBuf> {
        let mut default_data_roots = Vec::new();
        if let Ok(resource_dir) = app.path().resource_dir() {
            default_data_roots.push(resource_dir.join("resources").join("default-data"));
        }
        default_data_roots.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join("default-data"),
        );
        default_data_roots
    }

    fn seed_defaults(storage: &FileStorage, default_data_roots: &[PathBuf]) -> AppResult<()> {
        let mut seeded_database_defaults = false;
        for default_data in default_data_roots {
            seed_bundled_defaults(storage, default_data)?;
            seeded_database_defaults = true;
        }
        if !seeded_database_defaults {
            seed_bundled_defaults(storage, Path::new(""))?;
        }
        Ok(())
    }

    pub(crate) fn semantic_vectors(
        &self,
    ) -> AppResult<std::sync::MutexGuard<'_, SemanticVectorCache>> {
        self.semantic_vectors
            .lock()
            .map_err(|_| AppError::new("lock_error", "Semantic vector cache lock poisoned"))
    }

    pub(crate) fn query_embeddings(
        &self,
    ) -> AppResult<std::sync::MutexGuard<'_, QueryEmbeddingCache>> {
        self.query_embeddings
            .lock()
            .map_err(|_| AppError::new("lock_error", "Query embedding cache lock poisoned"))
    }

    /// Registers a query embedding call so a memory search for the same text waits for it.
    pub(crate) fn begin_query_embedding(
        &self,
        key: crate::storage_commands::canonical_memory::QueryEmbeddingKey,
    ) -> Option<crate::storage_commands::canonical_memory::QueryEmbeddingTicket> {
        crate::storage_commands::canonical_memory::QueryEmbeddingTicket::begin(
            &self.query_embeddings,
            key,
        )
    }

    pub fn background_path(&self, path: &str) -> AppResult<PathBuf> {
        let managed = PathBuf::from(self.backgrounds.absolute_path_string(path)?);
        if managed.exists() {
            return Ok(managed);
        }
        if let Some(default_path) = self.bundled_background_path(path)? {
            return Ok(default_path);
        }
        Ok(managed)
    }

    pub fn bundled_background_path(&self, path: &str) -> AppResult<Option<PathBuf>> {
        bundled_default_file_path(&self.default_data_roots, "backgrounds", path)
    }

    pub(crate) fn acquire_memory_maintenance_worker(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        let now = Instant::now();
        let mut active = self.memory_maintenance_worker.lock().map_err(|_| {
            AppError::new(
                "memory_maintenance_lease_error",
                "Memory maintenance worker lease is unavailable",
            )
        })?;
        if let Some(requested_lease) = lease_id {
            let Some(current) = active.as_mut() else {
                return Ok(None);
            };
            if current.worker_id != worker_id
                || current.lease_id != requested_lease
                || (current.expires_at <= now && current.active_operations == 0)
            {
                return Ok(None);
            }
            current.expires_at = now + MEMORY_MAINTENANCE_WORKER_LEASE_TTL;
            current.release_requested = false;
            return Ok(Some(current.lease_id.clone()));
        }
        if active
            .as_ref()
            .is_some_and(|current| current.expires_at > now || current.active_operations > 0)
        {
            return Ok(None);
        }
        let lease_id = new_id();
        *active = Some(MemoryMaintenanceWorkerLease {
            worker_id: worker_id.to_string(),
            lease_id: lease_id.clone(),
            expires_at: now + MEMORY_MAINTENANCE_WORKER_LEASE_TTL,
            active_operations: 0,
            release_requested: false,
        });
        Ok(Some(lease_id))
    }

    pub(crate) fn release_memory_maintenance_worker(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        let mut active = self.memory_maintenance_worker.lock().map_err(|_| {
            AppError::new(
                "memory_maintenance_lease_error",
                "Memory maintenance worker lease is unavailable",
            )
        })?;
        let Some(current) = active.as_mut() else {
            return Ok(false);
        };
        if current.worker_id != worker_id || current.lease_id != lease_id {
            return Ok(false);
        }
        if current.active_operations == 0 {
            *active = None;
        } else {
            current.release_requested = true;
        }
        Ok(true)
    }

    pub(crate) fn assert_memory_maintenance_lease(&self, lease_id: &str) -> AppResult<()> {
        let active = self.memory_maintenance_worker.lock().map_err(|_| {
            AppError::new(
                "memory_maintenance_lease_error",
                "Memory maintenance worker lease is unavailable",
            )
        })?;
        let valid = active.as_ref().is_some_and(|current| {
            current.lease_id == lease_id && current.expires_at > Instant::now()
        });
        if !valid {
            return Err(AppError::new(
                "memory_maintenance_lease_lost",
                "Automatic memory maintenance is owned by another runtime",
            ));
        }
        Ok(())
    }

    pub(crate) fn with_memory_maintenance_lease<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        {
            let mut active = self.memory_maintenance_worker.lock().map_err(|_| {
                AppError::new(
                    "memory_maintenance_lease_error",
                    "Memory maintenance worker lease is unavailable",
                )
            })?;
            let Some(current) = active.as_mut() else {
                return Err(AppError::new(
                    "memory_maintenance_lease_lost",
                    "Automatic memory maintenance is owned by another runtime",
                ));
            };
            if current.lease_id != lease_id || current.expires_at <= Instant::now() {
                return Err(AppError::new(
                    "memory_maintenance_lease_lost",
                    "Automatic memory maintenance is owned by another runtime",
                ));
            }
            current.active_operations += 1;
        }
        let result = operation();
        let mut active = self.memory_maintenance_worker.lock().map_err(|_| {
            AppError::new(
                "memory_maintenance_lease_error",
                "Memory maintenance worker lease is unavailable",
            )
        })?;
        if let Some(current) = active
            .as_mut()
            .filter(|current| current.lease_id == lease_id)
        {
            current.active_operations = current.active_operations.saturating_sub(1);
            if current.active_operations == 0 && current.release_requested {
                *active = None;
            }
        }
        result
    }

    pub(crate) fn acquire_memory_capture_worker(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        let now = Instant::now();
        let mut active = self.memory_capture_worker.lock().map_err(|_| {
            AppError::new(
                "memory_capture_lease_error",
                "Memory capture worker lease is unavailable",
            )
        })?;
        if let Some(requested_lease) = lease_id {
            let Some(current) = active.as_mut() else {
                return Ok(None);
            };
            if current.worker_id != worker_id
                || current.lease_id != requested_lease
                || (current.expires_at <= now && current.active_operations == 0)
            {
                return Ok(None);
            }
            current.expires_at = now + MEMORY_CAPTURE_WORKER_LEASE_TTL;
            current.release_requested = false;
            return Ok(Some(current.lease_id.clone()));
        }
        if active
            .as_ref()
            .is_some_and(|current| current.expires_at > now || current.active_operations > 0)
        {
            return Ok(None);
        }
        let lease_id = new_id();
        *active = Some(MemoryCaptureWorkerLease {
            worker_id: worker_id.to_string(),
            lease_id: lease_id.clone(),
            expires_at: now + MEMORY_CAPTURE_WORKER_LEASE_TTL,
            active_operations: 0,
            release_requested: false,
        });
        Ok(Some(lease_id))
    }

    pub(crate) fn release_memory_capture_worker(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        let mut active = self.memory_capture_worker.lock().map_err(|_| {
            AppError::new(
                "memory_capture_lease_error",
                "Memory capture worker lease is unavailable",
            )
        })?;
        let Some(current) = active.as_mut() else {
            return Ok(false);
        };
        if current.worker_id != worker_id || current.lease_id != lease_id {
            return Ok(false);
        }
        if current.active_operations == 0 {
            *active = None;
        } else {
            current.release_requested = true;
        }
        Ok(true)
    }

    pub(crate) fn with_memory_capture_lease<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        {
            let mut active = self.memory_capture_worker.lock().map_err(|_| {
                AppError::new(
                    "memory_capture_lease_error",
                    "Memory capture worker lease is unavailable",
                )
            })?;
            let Some(current) = active.as_mut() else {
                return Err(AppError::new(
                    "memory_capture_lease_lost",
                    "Automatic memory capture is owned by another runtime",
                ));
            };
            if current.lease_id != lease_id || current.expires_at <= Instant::now() {
                return Err(AppError::new(
                    "memory_capture_lease_lost",
                    "Automatic memory capture is owned by another runtime",
                ));
            }
            current.active_operations += 1;
        }
        let result = operation();
        let mut active = self.memory_capture_worker.lock().map_err(|_| {
            AppError::new(
                "memory_capture_lease_error",
                "Memory capture worker lease is unavailable",
            )
        })?;
        if let Some(current) = active
            .as_mut()
            .filter(|current| current.lease_id == lease_id)
        {
            current.active_operations = current.active_operations.saturating_sub(1);
            if current.active_operations == 0 && current.release_requested {
                *active = None;
            }
        }
        result
    }

    fn background_lease_error() -> AppError {
        AppError::new(
            "background_worker_lease_error",
            "Background worker leases are unavailable",
        )
    }

    /// Take (or renew, when `lease_id` is the caller's current one) the worker lease for `queue`.
    /// Returns `None` while another worker holds an unexpired lease.
    pub(crate) fn acquire_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        let now = Instant::now();
        let mut workers = self
            .background_workers
            .lock()
            .map_err(|_| Self::background_lease_error())?;
        if let Some(requested_lease) = lease_id {
            let Some(current) = workers.get_mut(queue) else {
                return Ok(None);
            };
            if current.worker_id != worker_id
                || current.lease_id != requested_lease
                || current.release_requested
                || (current.expires_at <= now && current.active_operations == 0)
            {
                return Ok(None);
            }
            current.expires_at = now + BACKGROUND_WORKER_LEASE_TTL;
            return Ok(Some(current.lease_id.clone()));
        }
        if workers
            .get(queue)
            .is_some_and(|current| current.expires_at > now || current.active_operations > 0)
        {
            return Ok(None);
        }
        let lease_id = new_id();
        workers.insert(
            queue.to_string(),
            BackgroundWorkerLease {
                worker_id: worker_id.to_string(),
                lease_id: lease_id.clone(),
                expires_at: now + BACKGROUND_WORKER_LEASE_TTL,
                active_operations: 0,
                release_requested: false,
            },
        );
        Ok(Some(lease_id))
    }

    pub(crate) fn release_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        let mut workers = self
            .background_workers
            .lock()
            .map_err(|_| Self::background_lease_error())?;
        let Some(current) = workers.get_mut(queue) else {
            return Ok(false);
        };
        if current.worker_id != worker_id || current.lease_id != lease_id {
            return Ok(false);
        }
        if current.active_operations == 0 {
            workers.remove(queue);
        } else {
            current.release_requested = true;
        }
        Ok(true)
    }

    /// Run `operation` only while `lease_id` is the live lease for `queue`.
    pub(crate) fn with_background_worker_lease<T>(
        &self,
        queue: &str,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        {
            let mut workers = self
                .background_workers
                .lock()
                .map_err(|_| Self::background_lease_error())?;
            let Some(current) = workers.get_mut(queue) else {
                return Err(AppError::new(
                    "background_worker_lease_lost",
                    "This background queue is owned by another runtime",
                ));
            };
            if current.lease_id != lease_id
                || current.release_requested
                || current.expires_at <= Instant::now()
            {
                return Err(AppError::new(
                    "background_worker_lease_lost",
                    "This background queue is owned by another runtime",
                ));
            }
            current.active_operations += 1;
        }
        let _guard = BackgroundWorkerOpGuard {
            workers: &self.background_workers,
            queue: queue.to_string(),
            lease_id: lease_id.to_string(),
        };
        operation()
    }

    pub(crate) fn with_background_jobs_lock<T>(
        &self,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let _guard = self
            .background_jobs_lock
            .lock()
            .map_err(|_| Self::background_lease_error())?;
        operation()
    }

    pub(crate) fn with_message_mutations_lock<T>(
        &self,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let _guard = self
            .message_mutations_lock
            .lock()
            .map_err(|_| AppError::new("lock_error", "Message mutation lock poisoned"))?;
        operation()
    }

    pub fn register_llm_stream(&self, stream_id: &str) -> AppResult<watch::Receiver<bool>> {
        let mut cancellations = self.llm_stream_cancellations.lock().map_err(|_| {
            AppError::new(
                "llm_stream_cancel_error",
                "LLM stream cancellation registry is unavailable",
            )
        })?;
        prune_expired_llm_stream_cancellations(&mut cancellations);
        let starts_cancelled = cancellations.pending.remove(stream_id).is_some();
        let (tx, rx) = watch::channel(starts_cancelled);
        let newly_active = cancellations
            .active
            .insert(stream_id.to_string(), tx)
            .is_none();
        if newly_active {
            self.storage.begin_foreground_activity();
        }
        drop(cancellations);
        Ok(rx)
    }

    pub fn unregister_llm_stream(&self, stream_id: &str) {
        let removed_active = if let Ok(mut cancellations) = self.llm_stream_cancellations.lock() {
            let removed = cancellations.active.remove(stream_id).is_some();
            cancellations.pending.remove(stream_id);
            removed
        } else {
            false
        };
        if removed_active {
            self.storage.end_foreground_activity();
        }
    }

    pub fn cancel_llm_stream(&self, stream_id: &str) -> AppResult<bool> {
        let mut cancellations = self.llm_stream_cancellations.lock().map_err(|_| {
            AppError::new(
                "llm_stream_cancel_error",
                "LLM stream cancellation registry is unavailable",
            )
        })?;
        prune_expired_llm_stream_cancellations(&mut cancellations);
        if let Some(tx) = cancellations.active.get(stream_id) {
            let _ = tx.send(true);
            Ok(true)
        } else {
            cancellations
                .pending
                .insert(stream_id.to_string(), Instant::now());
            Ok(false)
        }
    }
}

fn existing_default_data_roots(default_data_roots: Vec<PathBuf>) -> Vec<PathBuf> {
    default_data_roots
        .into_iter()
        .filter(|root| root.exists())
        .collect()
}

fn bundled_default_file_path(
    default_data_roots: &[PathBuf],
    folder: &str,
    path: &str,
) -> AppResult<Option<PathBuf>> {
    let relative = assert_relative_safe_path(path)?;
    for default_data in default_data_roots {
        let root = default_data.join(folder);
        if !root.exists() {
            continue;
        }
        let candidate = assert_inside_dir(&root, &relative)?;
        if candidate.is_file() {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}
fn prune_expired_llm_stream_cancellations(cancellations: &mut LlmStreamCancellations) {
    prune_expired_llm_stream_cancellations_with_now(cancellations, Instant::now());
}

fn prune_expired_llm_stream_cancellations_with_now(
    cancellations: &mut LlmStreamCancellations,
    now: Instant,
) {
    cancellations.pending.retain(|_, created_at| {
        now.saturating_duration_since(*created_at) < LLM_STREAM_PENDING_CANCEL_TTL
    });
}

fn migrate_storage_json_fields(
    storage: &FileStorage,
    include_character_versions: bool,
) -> AppResult<()> {
    for collection in contracts::startup_json_repair_collections() {
        if !include_character_versions && collection == "character-versions" {
            continue;
        }
        migrate_collection_json_fields(storage, collection)?;
    }
    Ok(())
}

fn migrate_collection_json_fields(storage: &FileStorage, collection: &str) -> AppResult<()> {
    let rows = storage.list(collection)?;
    let mut changed = false;
    let mut normalized_rows = Vec::with_capacity(rows.len());
    for mut row in rows {
        let before = row.clone();
        if let Some(object) = row.as_object_mut() {
            if collection == "characters" {
                match object.get("data") {
                    Some(Value::Object(_)) => {}
                    Some(Value::String(raw)) => {
                        let parsed = serde_json::from_str::<Value>(raw)
                            .ok()
                            .filter(Value::is_object)
                            .unwrap_or_else(|| json!({}));
                        object.insert("data".to_string(), parsed);
                    }
                    Some(_) | None => {
                        object.insert("data".to_string(), json!({}));
                    }
                }
            } else {
                if collection == "game-state-snapshots" {
                    repair_snapshot_persona_stats_for_startup(object);
                }
                repair_typed_json_fields_for_startup(collection, object)?;
            }
        }
        changed = changed || row != before;
        normalized_rows.push(row);
    }
    if changed {
        storage.replace_all(collection, normalized_rows)?;
    }
    Ok(())
}

fn migrate_message_prompt_snapshots_once(storage: &FileStorage) -> AppResult<()> {
    run_startup_migration_once(
        storage,
        MESSAGE_PROMPT_SNAPSHOT_COMPACTION_KEY,
        compact_message_prompt_snapshots,
    )
}

fn run_startup_migration_once<F>(storage: &FileStorage, key: &str, migration: F) -> AppResult<()>
where
    F: FnOnce(&FileStorage) -> AppResult<()>,
{
    let started_at = Instant::now();
    if startup_migration_applied(storage, key)? {
        let mut fields = Map::new();
        fields.insert("migrationKey".to_string(), json!(key));
        fields.insert("migrationStatus".to_string(), json!("skipped"));
        log_span("startup", "startup.migration", started_at, "ok", fields);
        return Ok(());
    }

    let result = migration(storage).and_then(|_| mark_startup_migration_applied(storage, key));
    let mut fields = Map::new();
    fields.insert("migrationKey".to_string(), json!(key));
    fields.insert("migrationStatus".to_string(), json!("run"));
    if let Err(error) = &result {
        fields.insert("errorCode".to_string(), json!(&error.code));
    }
    log_span(
        "startup",
        "startup.migration",
        started_at,
        if result.is_ok() { "ok" } else { "error" },
        fields,
    );
    result
}
fn compact_message_prompt_snapshots(storage: &FileStorage) -> AppResult<()> {
    let rows = storage.list("messages")?;
    let mut changed = false;
    let mut compacted_rows = Vec::with_capacity(rows.len());
    for mut row in rows {
        let before = row.clone();
        if let Some(object) = row.as_object_mut() {
            normalize_typed_json_fields("messages", object)?;
            compact_message_legacy_prompt_snapshots(object);
        }
        changed = changed || row != before;
        compacted_rows.push(row);
    }
    if changed {
        storage.replace_all("messages", compacted_rows)?;
    }
    Ok(())
}

fn startup_migration_applied(storage: &FileStorage, key: &str) -> AppResult<bool> {
    Ok(startup_migration_flags(storage)?
        .get(key)
        .and_then(Value::as_bool)
        == Some(true))
}

fn mark_startup_migration_applied(storage: &FileStorage, key: &str) -> AppResult<()> {
    let mut flags = startup_migration_flags(storage)?;
    flags.insert(key.to_string(), Value::Bool(true));
    storage.upsert_with_id(
        "app-settings",
        STARTUP_MIGRATIONS_SETTINGS_ID,
        json!({ "value": Value::Object(flags) }),
    )?;
    Ok(())
}

fn startup_migration_flags(storage: &FileStorage) -> AppResult<Map<String, Value>> {
    let Some(record) = storage.get("app-settings", STARTUP_MIGRATIONS_SETTINGS_ID)? else {
        return Ok(Map::new());
    };
    Ok(record
        .get("value")
        .and_then(json_object_from_value)
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default())
}

fn json_object_from_value(value: &Value) -> Option<Value> {
    match value {
        Value::Object(_) => Some(value.clone()),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .filter(Value::is_object),
        _ => None,
    }
}

fn migrate_agent_run_rows(storage: &FileStorage) -> AppResult<()> {
    let configs = agent_run_config_info_from_rows(storage.list("agents")?);
    let rows = storage.list("agent-runs")?;
    let mut changed = false;
    let mut normalized_rows = Vec::with_capacity(rows.len());
    for mut row in rows {
        let before = row.clone();
        normalize_agent_run_row_fields(&mut row, &configs);
        changed = changed || row != before;
        normalized_rows.push(row);
    }
    if changed {
        storage.replace_all("agent-runs", normalized_rows)?;
    }
    Ok(())
}

fn migrate_legacy_chat_group_roots(storage: &FileStorage) -> AppResult<()> {
    let mut rows = storage.list("chats")?;
    let referenced_group_ids: HashSet<String> = rows
        .iter()
        .filter_map(|row| {
            row.get("groupId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|group_id| !group_id.is_empty())
                .map(ToOwned::to_owned)
        })
        .collect();
    if referenced_group_ids.is_empty() {
        return Ok(());
    }

    let mut changed = false;
    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(id) = object
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned)
        else {
            continue;
        };
        if !referenced_group_ids.contains(&id) {
            continue;
        }
        let has_group_id = object
            .get("groupId")
            .and_then(Value::as_str)
            .is_some_and(|group_id| !group_id.trim().is_empty());
        if has_group_id {
            continue;
        }
        object.insert("groupId".to_string(), Value::String(id));
        changed = true;
    }

    if changed {
        storage.replace_all("chats", rows)?;
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum StoredMediaValue {
    AssetUrl,
    ManagedPrefix(&'static str),
    Filename,
}

#[derive(Clone, Copy)]
struct MediaReferenceMigration {
    collection: &'static str,
    folder: &'static str,
    primary_field: &'static str,
    mirror_fields: &'static [&'static str],
    file_path_field: &'static str,
    filename_field: &'static str,
    value: StoredMediaValue,
}

struct MigratedMediaReference {
    stored_value: String,
    absolute_path: String,
    filename: String,
}

fn migrate_local_media_references(
    storage: &FileStorage,
    data_dir: &Path,
    include_character_versions: bool,
) -> AppResult<()> {
    for migration in [
        MediaReferenceMigration {
            collection: "characters",
            folder: "avatars/characters",
            primary_field: "avatarPath",
            mirror_fields: &["avatar", "avatarUrl"],
            file_path_field: "avatarFilePath",
            filename_field: "avatarFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "character-versions",
            folder: "avatars/characters",
            primary_field: "avatarPath",
            mirror_fields: &["avatar", "avatarUrl"],
            file_path_field: "avatarFilePath",
            filename_field: "avatarFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "personas",
            folder: "avatars/personas",
            primary_field: "avatarPath",
            mirror_fields: &["avatar", "avatarUrl"],
            file_path_field: "avatarFilePath",
            filename_field: "avatarFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "character-groups",
            folder: "avatars/character-groups",
            primary_field: "avatarPath",
            mirror_fields: &["avatar", "avatarUrl"],
            file_path_field: "avatarFilePath",
            filename_field: "avatarFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "persona-groups",
            folder: "avatars/persona-groups",
            primary_field: "avatarPath",
            mirror_fields: &["avatar", "avatarUrl"],
            file_path_field: "avatarFilePath",
            filename_field: "avatarFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "lorebooks",
            folder: "lorebooks/images",
            primary_field: "imagePath",
            mirror_fields: &["imageUrl"],
            file_path_field: "imageFilePath",
            filename_field: "imageFilename",
            value: StoredMediaValue::ManagedPrefix("marinara-lorebook-image:"),
        },
        MediaReferenceMigration {
            collection: "agents",
            folder: "entity-images/agents",
            primary_field: "imagePath",
            mirror_fields: &["imageUrl"],
            file_path_field: "imageFilePath",
            filename_field: "imageFilename",
            value: StoredMediaValue::AssetUrl,
        },
        MediaReferenceMigration {
            collection: "connections",
            folder: "entity-images/connections",
            primary_field: "imagePath",
            mirror_fields: &["imageUrl"],
            file_path_field: "imageFilePath",
            filename_field: "imageFilename",
            value: StoredMediaValue::AssetUrl,
        },
    ] {
        if !include_character_versions && migration.collection == "character-versions" {
            continue;
        }
        migrate_collection_media_references(storage, data_dir, migration)?;
    }
    migrate_chat_background_references(storage, data_dir)
}

fn recover_legacy_chat_gallery_files(storage: &FileStorage, data_dir: &Path) -> AppResult<()> {
    let gallery_dir = data_dir.join("gallery");
    if !gallery_dir.is_dir() {
        return Ok(());
    }

    let chat_ids: HashSet<String> = storage
        .list("chats")?
        .into_iter()
        .filter_map(|row| {
            row.get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(ToOwned::to_owned)
        })
        .collect();
    if chat_ids.is_empty() {
        return Ok(());
    }

    let entries = match fs::read_dir(&gallery_dir) {
        Ok(entries) => entries,
        Err(error) => {
            log::warn!(
                "failed to scan legacy chat gallery directory {}: {error}",
                gallery_dir.display()
            );
            return Ok(());
        }
    };

    for entry in entries {
        let Ok(entry) = entry else {
            continue;
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let chat_id = entry.file_name().to_string_lossy().trim().to_string();
        if !chat_ids.contains(&chat_id) {
            continue;
        }
        recover_legacy_chat_gallery_dir(storage, &gallery_dir, &chat_id, &entry.path())?;
    }

    storage.flush()?;
    Ok(())
}

fn recover_legacy_chat_gallery_dir(
    storage: &FileStorage,
    gallery_dir: &Path,
    chat_id: &str,
    chat_gallery_dir: &Path,
) -> AppResult<()> {
    let mut filters = Map::new();
    filters.insert("chatId".to_string(), Value::String(chat_id.to_string()));
    let existing = storage.list_where("gallery", &filters)?;
    let entries = match fs::read_dir(chat_gallery_dir) {
        Ok(entries) => entries,
        Err(error) => {
            log::warn!(
                "failed to scan legacy gallery directory {}: {error}",
                chat_gallery_dir.display()
            );
            return Ok(());
        }
    };

    for entry in entries {
        let Ok(entry) = entry else {
            continue;
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let source = entry.path();
        if !file_type.is_file() || !is_supported_media_file(&source) {
            continue;
        }
        let Some(filename) = source
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.trim().is_empty())
        else {
            continue;
        };
        let legacy_path = format!("{chat_id}/{filename}");
        let source_path = source.to_string_lossy().to_string();
        if existing
            .iter()
            .any(|row| gallery_row_references_legacy_file(row, &legacy_path, &source_path))
        {
            continue;
        }

        let target_filename = safe_filename(&format!("{chat_id}-{filename}"));
        let target = unique_file_path(&gallery_dir.join(target_filename))?;
        fs::copy(&source, &target)?;
        let recovered_filename = target
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .ok_or_else(|| {
                AppError::invalid_input("Recovered gallery file is missing a filename")
            })?;
        let recovered_path = target.to_string_lossy().to_string();
        let record = json!({
            "chatId": chat_id,
            "filePath": recovered_path,
            "filename": recovered_filename,
            "url": file_path_asset_url(&target),
            "legacyFilePath": legacy_path,
            "prompt": null,
            "provider": null,
            "model": null,
            "width": null,
            "height": null,
        });
        if let Err(error) = storage.create("gallery", record) {
            let _ = fs::remove_file(&target);
            return Err(error);
        }
        if let Err(error) = fs::remove_file(&source) {
            log::warn!(
                "failed to remove recovered legacy gallery file {}: {error}",
                source.display()
            );
        }
    }

    let _ = fs::remove_dir(chat_gallery_dir);
    Ok(())
}

fn gallery_row_references_legacy_file(row: &Value, legacy_path: &str, source_path: &str) -> bool {
    ["legacyFilePath", "filePath"]
        .into_iter()
        .filter_map(|field| row.get(field).and_then(Value::as_str))
        .any(|value| {
            let normalized = value.trim().replace('\\', "/");
            normalized == legacy_path || value.trim() == source_path
        })
}

fn migrate_collection_media_references(
    storage: &FileStorage,
    data_dir: &Path,
    migration: MediaReferenceMigration,
) -> AppResult<()> {
    let mut rows = storage.list(migration.collection)?;
    let mut changed = false;
    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let reference = std::iter::once(migration.primary_field)
            .chain(migration.mirror_fields.iter().copied())
            .filter_map(|field| object.get(field).and_then(Value::as_str))
            .find_map(local_path_from_media_reference)
            .and_then(|path| {
                migrate_media_file(
                    data_dir,
                    migration.folder,
                    &path,
                    &media_filename_hint(migration.collection, object, &path),
                    migration.value,
                )
                .transpose()
            })
            .transpose()?;
        let Some(reference) = reference else {
            continue;
        };
        object.insert(
            migration.primary_field.to_string(),
            Value::String(reference.stored_value.clone()),
        );
        for field in migration.mirror_fields {
            if object.contains_key(*field) {
                object.insert(
                    field.to_string(),
                    Value::String(reference.stored_value.clone()),
                );
            }
        }
        object.insert(
            migration.file_path_field.to_string(),
            Value::String(reference.absolute_path),
        );
        object.insert(
            migration.filename_field.to_string(),
            Value::String(reference.filename),
        );
        changed = true;
    }
    if changed {
        storage.replace_all(migration.collection, rows)?;
    }
    Ok(())
}

fn migrate_chat_background_references(storage: &FileStorage, data_dir: &Path) -> AppResult<()> {
    let mut rows = storage.list("chats")?;
    let mut changed = false;
    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(path) = object
            .get("metadata")
            .and_then(Value::as_object)
            .and_then(|metadata| metadata.get("background"))
            .and_then(Value::as_str)
            .and_then(local_path_from_media_reference)
        else {
            continue;
        };
        let filename_hint = media_filename_hint("chats", object, &path);
        let Some(reference) = migrate_media_file(
            data_dir,
            "backgrounds",
            &path,
            &filename_hint,
            StoredMediaValue::Filename,
        )?
        else {
            continue;
        };
        let Some(metadata) = object.get_mut("metadata").and_then(Value::as_object_mut) else {
            continue;
        };
        metadata.insert(
            "background".to_string(),
            Value::String(reference.stored_value),
        );
        changed = true;
    }
    if changed {
        storage.replace_all("chats", rows)?;
    }
    Ok(())
}

fn migrate_media_file(
    data_dir: &Path,
    folder: &str,
    source: &Path,
    filename_hint: &str,
    value: StoredMediaValue,
) -> AppResult<Option<MigratedMediaReference>> {
    if !source.is_file() || !is_supported_media_file(source) {
        return Ok(None);
    }
    let target_dir = data_dir.join(folder);
    fs::create_dir_all(&target_dir)?;
    let target = if is_path_inside_dir(source, &target_dir) {
        source.to_path_buf()
    } else {
        let filename = managed_media_filename(filename_hint, source);
        let target = unique_file_path(&target_dir.join(filename))?;
        fs::copy(source, &target)?;
        target
    };
    if folder.starts_with("avatars/") {
        if let Err(error) = optimize_managed_avatar_file(&target) {
            log::warn!(
                "failed to resize managed avatar {} during startup migration: {error}",
                target.display()
            );
        }
    }
    let filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Managed media path is missing a filename"))?;
    let stored_value = match value {
        StoredMediaValue::AssetUrl => file_path_asset_url(&target),
        StoredMediaValue::ManagedPrefix(prefix) => {
            format!("{prefix}{}", percent_encode_component(&filename))
        }
        StoredMediaValue::Filename => filename.clone(),
    };
    Ok(Some(MigratedMediaReference {
        stored_value,
        absolute_path: target.to_string_lossy().to_string(),
        filename,
    }))
}

fn local_path_from_media_reference(value: &str) -> Option<PathBuf> {
    let trimmed = value.trim();
    if (trimmed.is_empty()
        || trimmed.starts_with("data:")
        || trimmed.starts_with("blob:")
        || trimmed.starts_with("tauri-api:")
        || trimmed.starts_with("marinara-")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://"))
        && !trimmed.starts_with("http://asset.localhost/")
    {
        return None;
    }

    let path = if let Some(encoded) = trimmed.strip_prefix("asset://localhost/") {
        percent_decode(encoded)
    } else if let Some(encoded) = trimmed.strip_prefix("http://asset.localhost/") {
        percent_decode(encoded)
    } else if let Some(encoded) = trimmed.strip_prefix("file://") {
        let decoded = percent_decode(encoded);
        if cfg!(windows) {
            decoded
                .strip_prefix('/')
                .filter(|path| path.as_bytes().get(1) == Some(&b':'))
                .unwrap_or(&decoded)
                .to_string()
        } else {
            decoded
        }
    } else if is_absolute_filesystem_path(trimmed) {
        trimmed.to_string()
    } else {
        return None;
    };

    Some(PathBuf::from(path))
}

fn is_absolute_filesystem_path(value: &str) -> bool {
    value.starts_with('/')
        || value.starts_with("\\\\")
        || (value.len() >= 3
            && value.as_bytes()[1] == b':'
            && matches!(value.as_bytes()[2], b'\\' | b'/')
            && value.as_bytes()[0].is_ascii_alphabetic())
}

fn is_supported_media_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "svg"
    )
}

fn managed_media_filename(filename_hint: &str, source: &Path) -> String {
    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("png");
    let mut filename = safe_filename(filename_hint);
    if Path::new(&filename).extension().is_none() {
        filename.push('.');
        filename.push_str(ext);
    }
    filename
}

fn media_filename_hint(collection: &str, object: &Map<String, Value>, source: &Path) -> String {
    object
        .get("data")
        .and_then(|data| data.get("name"))
        .or_else(|| object.get("name"))
        .or_else(|| object.get("id"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            source
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| collection.to_string())
}

fn is_path_inside_dir(path: &Path, dir: &Path) -> bool {
    let Ok(path) = fs::canonicalize(path) else {
        return false;
    };
    let Ok(dir) = fs::canonicalize(dir) else {
        return false;
    };
    path.starts_with(dir)
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) =
                    (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
                {
                    output.push((hi << 4) | lo);
                    index += 3;
                } else {
                    output.push(bytes[index]);
                    index += 1;
                }
            }
            byte => {
                output.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&output).to_string()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn repair_snapshot_persona_stats_for_startup(object: &mut Map<String, Value>) {
    let Some(value) = object.get("personaStats") else {
        return;
    };
    if value.is_null() || value.is_array() {
        return;
    }

    let (next, repaired_invalid) = match value.as_str() {
        Some(raw) if raw.trim().is_empty() => (Value::Null, false),
        Some(raw) => match serde_json::from_str::<Value>(raw) {
            Ok(parsed) if parsed.is_array() => (parsed, false),
            Ok(parsed) if parsed.is_null() => (Value::Null, false),
            Ok(_) | Err(_) => (Value::Null, true),
        },
        None => (Value::Null, true),
    };

    if repaired_invalid {
        let row_id = object
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("<unknown>");
        log::trace!(
            "repairing game-state-snapshots row id={row_id} personaStats to null because it is not a JSON array or null"
        );
    }

    object.insert("personaStats".to_string(), next);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempRoot(PathBuf);

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn temp_root(test_name: &str) -> TempRoot {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock should be after epoch")
            .as_nanos();
        TempRoot(std::env::temp_dir().join(format!("marinara-state-{test_name}-{suffix}")))
    }

    fn persist_fixture_storage(storage: &FileStorage) {
        storage.flush().expect("fixture writes should persist");
    }

    fn seed_raw_versions(root: &TempRoot, character_id: &str, count: usize, pinned: &[&str]) {
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "character-versions",
                (0..count)
                    .map(|index| {
                        let id = format!("version-{index}");
                        json!({
                            "id": id,
                            "characterId": character_id,
                            "createdAt": format!("2026-01-{:02}T00:00:00Z", (index % 28) + 1),
                            "version": format!("1.{index}"),
                            "pinned": pinned.contains(&id.as_str()),
                        })
                    })
                    .collect(),
            )
            .expect("version fixture should persist");
        storage.flush().expect("version fixture should flush");
    }

    fn count_versions(storage: &FileStorage, character_id: &str) -> usize {
        storage
            .list("character-versions")
            .unwrap()
            .into_iter()
            .filter(|row| row["characterId"] == character_id)
            .count()
    }

    fn collection_bytes(root: &Path, collection: &str) -> Vec<u8> {
        fs::read(
            root.join("data")
                .join("collections")
                .join(format!("{collection}.json")),
        )
        .expect("collection bytes should exist")
    }

    #[test]
    fn active_memory_maintenance_operation_does_not_block_lease_renewal() {
        let root = temp_root("memory-maintenance-renewal");
        let state = AppState::from_data_dir(root.0.clone(), Vec::new())
            .expect("test app state should initialize");
        let lease_id = state
            .acquire_memory_maintenance_worker("browser-a", None)
            .expect("lease acquisition should work")
            .expect("worker should acquire the lease");
        let operation_state = state.clone();
        let operation_lease = lease_id.clone();
        let (operation_started_tx, operation_started_rx) = std::sync::mpsc::channel();
        let (finish_operation_tx, finish_operation_rx) = std::sync::mpsc::channel();
        let operation = std::thread::spawn(move || {
            operation_state.with_memory_maintenance_lease(&operation_lease, || {
                operation_started_tx
                    .send(())
                    .expect("operation start should be observed");
                finish_operation_rx
                    .recv()
                    .expect("operation finish should be signalled");
                Ok(())
            })
        });
        operation_started_rx
            .recv()
            .expect("fenced operation should start");
        let renewal_state = state.clone();
        let renewal_lease = lease_id.clone();
        let (renewed_tx, renewed_rx) = std::sync::mpsc::channel();
        let renewal = std::thread::spawn(move || {
            let renewed =
                renewal_state.acquire_memory_maintenance_worker("browser-a", Some(&renewal_lease));
            renewed_tx
                .send(renewed)
                .expect("renewal should be observed");
        });

        let renewed = renewed_rx
            .recv_timeout(Duration::from_millis(250))
            .expect("renewal must not wait for the fenced storage operation")
            .expect("lease renewal should work");
        assert_eq!(renewed.as_deref(), Some(lease_id.as_str()));
        finish_operation_tx
            .send(())
            .expect("operation should be released");
        operation
            .join()
            .expect("operation thread should finish")
            .expect("fenced operation should succeed");
        renewal.join().expect("renewal thread should finish");
    }

    fn collection_hash(root: &Path, collection: &str) -> u64 {
        let mut hasher = DefaultHasher::new();
        collection_bytes(root, collection).hash(&mut hasher);
        hasher.finish()
    }

    const INLINE_PNG_DATA_URL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lTmZsgAAAABJRU5ErkJggg==";

    fn assert_managed_image_url(value: &str) {
        assert!(
            !value.starts_with("data:image/"),
            "inline image data should not remain in hot storage"
        );
        assert!(
            value.starts_with("asset://localhost") || value.starts_with("http://asset.localhost"),
            "migrated image should be served as a managed asset URL"
        );
    }

    #[test]
    fn app_state_startup_does_not_copy_bundled_media_defaults() {
        let root = temp_root("lazy-default-media");
        let defaults = temp_root("lazy-default-media-source");
        let default_background = defaults.0.join("backgrounds").join("lake.jpg");
        std::fs::create_dir_all(default_background.parent().expect("background parent"))
            .expect("default background folder should be created");
        std::fs::write(&default_background, b"background")
            .expect("default background should be written");

        let state = AppState::from_data_dir(&root.0, vec![defaults.0.clone()])
            .expect("state should initialize");

        assert!(
            !state.backgrounds.root().join("lake.jpg").exists(),
            "startup should not copy bundled backgrounds into the managed user background root"
        );
    }
    #[test]
    fn startup_migration_once_marks_completion_and_skips_later_runs() {
        let root = temp_root("startup-migration-once");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        let mut runs = 0;

        run_startup_migration_once(&storage, "testMigrationOnceV1", |_| {
            runs += 1;
            Ok(())
        })
        .expect("first migration run should succeed");
        run_startup_migration_once(&storage, "testMigrationOnceV1", |_| {
            runs += 1;
            Ok(())
        })
        .expect("completed migration should skip");

        assert_eq!(runs, 1);
        assert!(startup_migration_applied(&storage, "testMigrationOnceV1")
            .expect("migration marker should load"));
    }

    #[test]
    fn startup_migration_once_does_not_mark_failed_runs() {
        let root = temp_root("startup-migration-failure");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        let error = run_startup_migration_once(&storage, "testMigrationFailureV1", |_| {
            Err(AppError::new("migration_failed", "first run failed"))
        })
        .expect_err("failed migration should return its error");

        assert_eq!(error.code, "migration_failed");
        assert!(
            !startup_migration_applied(&storage, "testMigrationFailureV1")
                .expect("migration marker should load")
        );

        let mut runs = 0;
        run_startup_migration_once(&storage, "testMigrationFailureV1", |_| {
            runs += 1;
            Ok(())
        })
        .expect("unmarked migration should retry later");

        assert_eq!(runs, 1);
        assert!(
            startup_migration_applied(&storage, "testMigrationFailureV1")
                .expect("migration marker should load")
        );
    }

    #[test]
    fn app_state_prunes_existing_history_once_after_media_v3_character_version_retention_v1() {
        let root = temp_root("character-version-retention-v1");
        seed_raw_versions(&root, "char-1", 55, &["version-0"]);

        let first = AppState::from_data_dir(&root.0, vec![]).unwrap();
        assert_eq!(count_versions(&first.storage, "char-1"), 51);
        assert!(startup_migration_applied(
            &first.storage,
            CHARACTER_VERSION_RETENTION_MIGRATION_KEY,
        )
        .unwrap());
        assert!(startup_migration_applied(
            &first.storage,
            CHARACTER_VERSION_INLINE_MEDIA_MIGRATION_KEY,
        )
        .unwrap());
        let first_hash = collection_hash(&root.0, "character-versions");
        drop(first);

        let second = AppState::from_data_dir(&root.0, vec![]).unwrap();
        assert_eq!(collection_hash(&root.0, "character-versions"), first_hash);
        assert_eq!(count_versions(&second.storage, "char-1"), 51);
    }

    #[test]
    fn source_changed_character_version_retention_v1_retries_against_fresh_source() {
        let root = temp_root("character-version-retention-v1-failure");
        seed_raw_versions(&root, "char-1", 55, &[]);
        crate::storage_commands::character_version_retention::force_character_version_prune_source_change_for_data_dir(&root.0);
        let state = AppState::from_data_dir(&root.0, vec![])
            .expect("one source change should be recoverable");
        assert_eq!(count_versions(&state.storage, "char-1"), 50);
        assert!(state
            .storage
            .get("character-versions", "concurrent-version")
            .unwrap()
            .is_some());
        assert!(startup_migration_applied(
            &state.storage,
            CHARACTER_VERSION_RETENTION_MIGRATION_KEY
        )
        .unwrap());
    }

    #[test]
    fn failed_retention_media_cleanup_retries_orphan_before_committing_marker() {
        let root = temp_root("character-version-retention-cleanup-retry");
        seed_raw_versions(&root, "char-1", 55, &[]);
        let media_dir = root.0.join("avatars/characters/versions");
        fs::create_dir_all(&media_dir).unwrap();
        let filename = format!("version-{}.png", "a".repeat(64));
        let media_path = media_dir.join(&filename);
        fs::write(&media_path, b"orphan after prune").unwrap();
        let storage = FileStorage::new(root.0.join("data")).unwrap();
        storage
            .patch(
                "character-versions",
                "version-0",
                json!({
                    "avatarFilename": filename,
                    "avatarFilePath": media_path.to_string_lossy()
                }),
            )
            .unwrap();
        storage.flush().unwrap();
        drop(storage);
        crate::storage_commands::character_version_retention::force_character_version_prune_cleanup_failure_for_data_dir(&root.0);

        let first_error = match AppState::from_data_dir(&root.0, vec![]) {
            Ok(_) => panic!("forced cleanup failure should abort startup"),
            Err(error) => error,
        };
        assert_eq!(first_error.code, "forced_character_version_cleanup_failure");
        assert!(media_path.is_file());
        let storage = FileStorage::new(root.0.join("data")).unwrap();
        assert!(
            !startup_migration_applied(&storage, CHARACTER_VERSION_RETENTION_MIGRATION_KEY)
                .unwrap()
        );
        drop(storage);

        let restarted =
            AppState::from_data_dir(&root.0, vec![]).expect("restart should retry orphan cleanup");
        assert!(!media_path.exists());
        assert!(startup_migration_applied(
            &restarted.storage,
            CHARACTER_VERSION_RETENTION_MIGRATION_KEY
        )
        .unwrap());
    }

    #[test]
    fn app_state_runs_character_version_inline_media_v2_once() {
        const TINY_PNG: &str =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
        let root = temp_root("character-version-inline-media-v2");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "character-versions",
                vec![json!({
                    "id": "version-1",
                    "avatarPath": format!("data:image/png;base64,{TINY_PNG}")
                })],
            )
            .expect("fixture should persist");
        drop(storage);

        let first = AppState::from_data_dir(&root.0, vec![]).expect("state should initialize");
        let first_row = first.storage.list("character-versions").unwrap().remove(0);
        assert!(!first_row["avatarPath"]
            .as_str()
            .unwrap()
            .starts_with("data:image"));
        assert!(startup_migration_applied(
            &first.storage,
            CHARACTER_VERSION_INLINE_MEDIA_MIGRATION_KEY
        )
        .unwrap());
        let first_path = first_row["avatarFilePath"].as_str().unwrap().to_string();
        drop(first);

        let second = AppState::from_data_dir(&root.0, vec![]).expect("second startup should work");
        let second_row = second.storage.list("character-versions").unwrap().remove(0);
        assert_eq!(second_row["avatarFilePath"], first_path);
    }

    #[test]
    fn failed_character_version_media_migration_does_not_block_unrelated_startup_repairs() {
        let root = temp_root("character-version-inline-media-v2-failure");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "character-versions",
                vec![json!({
                    "id": "version-invalid",
                    "avatarPath": "data:image/png;base64,bm9wZQ=="
                })],
            )
            .expect("fixture should persist");
        drop(storage);

        let state = AppState::from_data_dir(&root.0, vec![])
            .expect("unrelated startup repairs should still initialize");

        assert!(!startup_migration_applied(
            &state.storage,
            CHARACTER_VERSION_INLINE_MEDIA_MIGRATION_KEY
        )
        .unwrap());
        assert!(
            !startup_migration_applied(&state.storage, STORAGE_JSON_FIELDS_MIGRATION_KEY).unwrap()
        );
        assert!(startup_migration_applied(&state.storage, AGENT_RUN_ROWS_MIGRATION_KEY).unwrap());
        assert!(
            startup_migration_applied(&state.storage, NESTED_MESSAGE_SWIPES_MIGRATION_KEY).unwrap()
        );
    }
    #[test]
    fn llm_stream_pending_cancellations_inside_ttl_are_retained() {
        let now = Instant::now();
        let mut cancellations = LlmStreamCancellations::default();
        cancellations.pending.insert(
            "recent".to_string(),
            now - LLM_STREAM_PENDING_CANCEL_TTL + Duration::from_millis(1),
        );

        prune_expired_llm_stream_cancellations_with_now(&mut cancellations, now);

        assert!(cancellations.pending.contains_key("recent"));
    }

    #[test]
    fn llm_stream_pending_cancellations_older_than_ttl_are_pruned() {
        let now = Instant::now();
        let mut cancellations = LlmStreamCancellations::default();
        cancellations.pending.insert(
            "expired".to_string(),
            now - LLM_STREAM_PENDING_CANCEL_TTL - Duration::from_millis(1),
        );

        prune_expired_llm_stream_cancellations_with_now(&mut cancellations, now);

        assert!(!cancellations.pending.contains_key("expired"));
    }

    #[test]
    fn llm_stream_pending_cancellations_with_future_timestamps_do_not_panic() {
        let now = Instant::now();
        let mut cancellations = LlmStreamCancellations::default();
        cancellations
            .pending
            .insert("future".to_string(), now + Duration::from_secs(1));

        prune_expired_llm_stream_cancellations_with_now(&mut cancellations, now);

        assert!(cancellations.pending.contains_key("future"));
    }

    #[test]
    fn register_llm_stream_starts_cancelled_for_recent_pending_entry() {
        let root = temp_root("llm-stream-pending-cancel");
        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");

        assert!(!state
            .cancel_llm_stream("stream-1")
            .expect("cancel should register pending"));

        let cancellation = state
            .register_llm_stream("stream-1")
            .expect("stream should register");

        assert!(*cancellation.borrow());
        state.unregister_llm_stream("stream-1");
    }

    #[test]
    fn registered_llm_stream_defers_unrelated_threshold_compaction() {
        let root = temp_root("llm-stream-defers-storage-compaction");
        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let primary = root.0.join("data/collections/characters.json");
        let journal = root.0.join("data/collections/characters.pending.jsonl");
        state
            .storage
            .replace_all(
                "characters",
                vec![json!({ "id": "character-1", "name": "Before" })],
            )
            .unwrap();
        let primary_before = fs::read(&primary).unwrap();

        let _cancellation = state
            .register_llm_stream("stream-1")
            .expect("stream should register");
        state
            .storage
            .patch(
                "characters",
                "character-1",
                json!({ "description": "x".repeat(512 * 1024) }),
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(1_500));

        assert_eq!(
            fs::read(&primary).unwrap(),
            primary_before,
            "a provider stream must keep unrelated deferred compaction off the foreground write path"
        );
        assert!(
            journal.exists(),
            "the generic collection mutation remains durable in its journal"
        );

        state.unregister_llm_stream("stream-1");
        state.storage.flush().unwrap();
        assert!(!journal.exists(), "shutdown still compacts the journal");
    }

    #[test]
    fn app_state_startup_accepts_snapshot_persona_stats_arrays() {
        let root = temp_root("snapshot-persona-stats");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "game-state-snapshots",
                json!({
                    "kind": "tracker",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "presentCharacters": [],
                    "recentEvents": [],
                    "playerStats": null,
                    "personaStats": [{ "name": "Energy", "value": 5, "max": 10 }],
                    "metadata": null
                }),
            )
            .expect("snapshot should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let rows = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should list");

        assert_eq!(rows.len(), 1);
        assert!(rows[0]["personaStats"].is_array());
    }

    #[test]
    fn app_state_startup_repairs_malformed_snapshot_persona_stats_to_null() {
        let root = temp_root("snapshot-persona-stats-repair");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        for (id, persona_stats) in [
            ("bad-string", json!("{\"not\":\"an array\"}")),
            ("bad-object", json!({ "not": "an array" })),
        ] {
            storage
                .create(
                    "game-state-snapshots",
                    json!({
                        "id": id,
                        "kind": "tracker",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "presentCharacters": [],
                        "recentEvents": [],
                        "playerStats": null,
                        "personaStats": persona_stats,
                        "metadata": null
                    }),
                )
                .expect("snapshot should be inserted");
        }
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let rows = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should list");

        assert_eq!(rows.len(), 2);
        for row in rows {
            assert!(row["personaStats"].is_null());
        }
    }

    #[test]
    fn app_state_startup_repairs_legacy_prompt_default_conflicts() {
        let root = temp_root("legacy-prompt-default-conflict");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "prompts",
                vec![json!({
                    "id": "legacy-default-preset",
                    "name": "Legacy Default Preset",
                    "sectionOrder": "[]",
                    "groupOrder": "[]",
                    "variableOrder": "[]",
                    "variableGroups": "[]",
                    "variableValues": "{}",
                    "parameters": "{}",
                    "defaultChoices": "{}",
                    "isDefault": false,
                    "default": true
                })],
            )
            .expect("legacy prompt should be seeded");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let prompt = state
            .storage
            .get("prompts", "legacy-default-preset")
            .expect("prompt should be readable")
            .expect("prompt should remain");

        assert_eq!(prompt["isDefault"], json!(true));
        assert!(prompt.get("default").is_none());
        assert!(prompt["parameters"].is_object());
    }

    #[test]
    fn app_state_startup_repairs_lorebook_entry_roles() {
        let root = temp_root("lorebook-entry-role-repair");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "lorebook-entries",
                vec![
                    json!({
                        "id": "invalid-role",
                        "lorebookId": "book-1",
                        "name": "Invalid",
                        "content": "Lore",
                        "keys": "[]",
                        "role": " narrator "
                    }),
                    json!({
                        "id": "numeric-role",
                        "lorebookId": "book-1",
                        "name": "Numeric",
                        "content": "Lore",
                        "keys": "[]",
                        "role": 2
                    }),
                    json!({
                        "id": "missing-role",
                        "lorebookId": "book-1",
                        "name": "Missing",
                        "content": "Lore",
                        "keys": "[]"
                    }),
                ],
            )
            .expect("legacy lorebook entries should be seeded");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let invalid = state
            .storage
            .get("lorebook-entries", "invalid-role")
            .expect("entry should read")
            .expect("entry should exist");
        let numeric = state
            .storage
            .get("lorebook-entries", "numeric-role")
            .expect("entry should read")
            .expect("entry should exist");
        let missing = state
            .storage
            .get("lorebook-entries", "missing-role")
            .expect("entry should read")
            .expect("entry should exist");

        assert_eq!(invalid["role"], json!("system"));
        assert_eq!(numeric["role"], json!("assistant"));
        assert_eq!(missing["role"], json!("system"));
        assert_eq!(missing["keys"], json!([]));
    }

    #[test]
    fn app_state_startup_normalizes_legacy_agent_run_rows() {
        let root = temp_root("agent-run-normalization");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .replace_all(
                "agents",
                vec![json!({
                    "id": "custom-agent-1",
                    "type": "custom-prophet",
                    "name": "Custom Prophet",
                    "settings": "{}"
                })],
            )
            .expect("agent config should be seeded");
        storage
            .replace_all(
                "agent-runs",
                vec![
                    json!({
                        "id": "agent-run-1",
                        "agent_config_id": "custom-agent-1",
                        "agentType": "stale-agent-type",
                        "agentName": "Stale Agent Name",
                        "chat_id": "chat-1",
                        "message_id": "message-1",
                        "result_type": "context_injection",
                        "result_data": "{\"text\":\"Imported guidance\"}",
                        "tokens_used": "42",
                        "duration_ms": "1200",
                        "success": "true",
                        "createdAt": "storage-row-created-at",
                        "created_at": "2026-05-20T00:01:00Z"
                    }),
                    json!({
                        "id": "agent-run-invalid-created-at",
                        "agent_config_id": "custom-agent-1",
                        "chat_id": "chat-1",
                        "message_id": "message-2",
                        "result_type": "context_injection",
                        "result_data": "{}",
                        "tokens_used": "0",
                        "duration_ms": "0",
                        "success": "true",
                        "createdAt": "2026-05-20T00:02:00Z",
                        "created_at": "not-a-date"
                    }),
                ],
            )
            .expect("legacy agent run should be seeded");

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let run = state
            .storage
            .get("agent-runs", "agent-run-1")
            .expect("agent run lookup should not fail")
            .expect("agent run should still exist");
        assert_eq!(run["agentConfigId"], "custom-agent-1");
        assert_eq!(run["agentType"], "custom-prophet");
        assert_eq!(run["agentName"], "Custom Prophet");
        assert_eq!(run["chatId"], "chat-1");
        assert_eq!(run["messageId"], "message-1");
        assert_eq!(run["resultType"], "context_injection");
        assert_eq!(run["resultData"]["text"], "Imported guidance");
        assert_eq!(run["tokensUsed"], 42);
        assert_eq!(run["durationMs"], 1200);
        assert_eq!(run["success"], true);
        assert_eq!(run["createdAt"], "2026-05-20T00:01:00+00:00");

        let invalid_created_at_run = state
            .storage
            .get("agent-runs", "agent-run-invalid-created-at")
            .expect("agent run lookup should not fail")
            .expect("agent run should still exist");
        assert_eq!(invalid_created_at_run["createdAt"], "2026-05-20T00:02:00Z");

        let mut filters = Map::new();
        filters.insert("chatId".to_string(), Value::String("chat-1".to_string()));
        assert_eq!(
            state
                .storage
                .list_where("agent-runs", &filters)
                .expect("normalized agent run should be queryable by chatId")
                .len(),
            2
        );
    }

    #[test]
    fn app_state_startup_copies_stale_local_avatar_references_into_managed_storage() {
        let root = temp_root("local-avatar-repair");
        let source_root = temp_root("local-avatar-source");
        let source = source_root.0.join("Old Avatar.png");
        std::fs::create_dir_all(&source_root.0).expect("source dir should exist");
        std::fs::write(&source, b"image-bytes").expect("source image should be written");
        let old_asset_url = file_path_asset_url(&source);
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "characters",
                json!({
                    "id": "char-1",
                    "data": { "name": "Dottore" },
                    "comment": "",
                    "avatarPath": old_asset_url,
                    "avatar": source.to_string_lossy()
                }),
            )
            .expect("character should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let character = state
            .storage
            .get("characters", "char-1")
            .expect("character should load")
            .expect("character should exist");
        let avatar_path = character["avatarPath"]
            .as_str()
            .expect("avatar path should be a string");
        let avatar_file_path = PathBuf::from(
            character["avatarFilePath"]
                .as_str()
                .expect("avatar file path should be stored"),
        );

        assert_ne!(avatar_path, old_asset_url);
        assert!(
            avatar_path.starts_with("asset://localhost")
                || avatar_path.starts_with("http://asset.localhost")
        );
        assert!(avatar_file_path.starts_with(root.0.join("avatars/characters")));
        assert!(avatar_file_path.is_file());
        assert_eq!(character["avatar"], character["avatarPath"]);
    }

    #[test]
    fn app_state_startup_resizes_existing_managed_character_avatar() {
        let root = temp_root("managed-avatar-resize");
        let avatar_dir = root.0.join("avatars").join("characters");
        std::fs::create_dir_all(&avatar_dir).expect("avatar dir should exist");
        let avatar_file = avatar_dir.join("huge.png");
        image::RgbaImage::from_pixel(2048, 1536, image::Rgba([255, 64, 64, 255]))
            .save(&avatar_file)
            .expect("large managed avatar should be written");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "characters",
                json!({
                    "id": "char-1",
                    "data": { "name": "Rina" },
                    "avatarPath": file_path_asset_url(&avatar_file),
                    "avatar": file_path_asset_url(&avatar_file),
                    "avatarFilePath": avatar_file.to_string_lossy(),
                    "avatarFilename": "huge.png"
                }),
            )
            .expect("character should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let character = state
            .storage
            .get("characters", "char-1")
            .expect("character should load")
            .expect("character should exist");
        let stored_path = character["avatarFilePath"]
            .as_str()
            .expect("avatar file path should be stored");

        assert_eq!(stored_path, avatar_file.to_string_lossy());
        assert_eq!(
            image::image_dimensions(stored_path).expect("managed avatar should decode"),
            (1024, 768)
        );
    }
    #[test]
    fn app_state_startup_persists_inline_character_and_persona_avatars() {
        let root = temp_root("inline-avatar-repair");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "characters",
                json!({
                    "id": "char-inline",
                    "data": { "name": "Inline Character" },
                    "comment": "",
                    "avatarPath": INLINE_PNG_DATA_URL,
                    "avatar": INLINE_PNG_DATA_URL
                }),
            )
            .expect("character should be inserted");
        storage
            .create(
                "personas",
                json!({
                    "id": "persona-inline",
                    "name": "Inline Persona",
                    "avatarPath": INLINE_PNG_DATA_URL,
                    "avatarUrl": INLINE_PNG_DATA_URL
                }),
            )
            .expect("persona should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let character = state
            .storage
            .get("characters", "char-inline")
            .expect("character should load")
            .expect("character should exist");
        let persona = state
            .storage
            .get("personas", "persona-inline")
            .expect("persona should load")
            .expect("persona should exist");

        let character_avatar = character["avatarPath"]
            .as_str()
            .expect("character avatar path should be stored");
        let character_file = PathBuf::from(
            character["avatarFilePath"]
                .as_str()
                .expect("character avatar file path should be stored"),
        );
        assert_managed_image_url(character_avatar);
        assert_eq!(character["avatar"], character["avatarPath"]);
        assert!(character_file.starts_with(root.0.join("avatars/characters")));
        assert!(character_file.is_file());

        let persona_avatar = persona["avatarPath"]
            .as_str()
            .expect("persona avatar path should be stored");
        let persona_file = PathBuf::from(
            persona["avatarFilePath"]
                .as_str()
                .expect("persona avatar file path should be stored"),
        );
        assert_managed_image_url(persona_avatar);
        assert_eq!(persona["avatarUrl"], persona["avatarPath"]);
        assert!(persona_file.starts_with(root.0.join("avatars/personas")));
        assert!(persona_file.is_file());
    }

    #[test]
    fn app_state_starts_when_game_mode_removal_cannot_finish() {
        let root = temp_root("game-removal-pending");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "chats",
                json!({ "id": "game-1", "name": "Quest", "mode": "game", "characterIds": [] }),
            )
            .expect("game chat should be inserted");
        persist_fixture_storage(&storage);
        // A plain file where the backups folder belongs makes the backup impossible.
        std::fs::write(root.0.join("backups"), b"not a folder").expect("blocker should be written");

        let state = AppState::from_data_dir(&root.0, Vec::new())
            .expect("startup should continue when Game mode removal cannot finish");
        assert!(
            state.storage.get("chats", "game-1").unwrap().is_some(),
            "nothing is deleted without a published backup"
        );
        assert!(
            !startup_migration_applied(&state.storage, REMOVE_GAME_MODE_MIGRATION_KEY).unwrap()
        );

        std::fs::remove_file(root.0.join("backups")).expect("blocker should be removed");
        drop(state);
        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should restart");
        assert!(state.storage.get("chats", "game-1").unwrap().is_none());
        assert!(startup_migration_applied(&state.storage, REMOVE_GAME_MODE_MIGRATION_KEY).unwrap());
    }

    #[test]
    fn app_state_startup_persists_inline_tracker_avatar_state() {
        let root = temp_root("inline-tracker-avatar-repair");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "characterIds": [],
                    "gameState": {
                        "presentCharacters": [
                            { "name": "Tracker NPC", "avatarPath": INLINE_PNG_DATA_URL }
                        ]
                    },
                    "metadata": {
                        "gameNpcs": [
                            {
                                "id": "npc-1",
                                "name": "Generated NPC",
                                "avatarUrl": INLINE_PNG_DATA_URL,
                                "avatarPath": INLINE_PNG_DATA_URL
                            }
                        ],
                        "gameState": {
                            "presentCharacters": [
                                { "name": "Metadata Tracker NPC", "avatarPath": INLINE_PNG_DATA_URL }
                            ]
                        }
                    }
                }),
            )
            .expect("chat should be inserted");
        storage
            .create(
                "game-state-snapshots",
                json!({
                    "id": "snapshot-1",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "kind": "tracker",
                    "presentCharacters": [
                        { "name": "Snapshot NPC", "avatarPath": INLINE_PNG_DATA_URL }
                    ],
                    "recentEvents": [],
                    "metadata": null
                }),
            )
            .expect("snapshot should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should load")
            .expect("chat should exist");
        let snapshot = state
            .storage
            .get("game-state-snapshots", "snapshot-1")
            .expect("snapshot should load")
            .expect("snapshot should exist");

        let tracker_avatar = chat["gameState"]["presentCharacters"][0]["avatarPath"]
            .as_str()
            .expect("tracker avatar path should be stored");
        let npc_avatar = chat["metadata"]["gameNpcs"][0]["avatarUrl"]
            .as_str()
            .expect("npc avatar url should be stored");
        let metadata_tracker_avatar = chat["metadata"]["gameState"]["presentCharacters"][0]
            ["avatarPath"]
            .as_str()
            .expect("metadata tracker avatar path should be stored");
        let snapshot_avatar = snapshot["presentCharacters"][0]["avatarPath"]
            .as_str()
            .expect("snapshot avatar path should be stored");

        assert_managed_image_url(tracker_avatar);
        assert_managed_image_url(npc_avatar);
        assert_eq!(
            chat["metadata"]["gameNpcs"][0]["avatarPath"],
            chat["metadata"]["gameNpcs"][0]["avatarUrl"]
        );
        assert_managed_image_url(metadata_tracker_avatar);
        assert_managed_image_url(snapshot_avatar);
        assert!(
            std::fs::read_dir(root.0.join("avatars/npc"))
                .expect("npc avatar directory should exist")
                .filter_map(Result::ok)
                .count()
                >= 4
        );
    }

    #[test]
    fn app_state_startup_persists_inline_message_attachment_urls() {
        let root = temp_root("inline-message-attachment-repair");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "gallery",
                json!({
                    "id": "gallery-existing",
                    "chatId": "chat-1",
                    "filename": "existing-inline.png",
                    "url": INLINE_PNG_DATA_URL,
                    "prompt": "existing prompt"
                }),
            )
            .expect("gallery row should be inserted");
        storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "generated images",
                    "attachments": [
                        {
                            "type": "image",
                            "galleryId": "gallery-existing",
                            "url": INLINE_PNG_DATA_URL,
                            "data": INLINE_PNG_DATA_URL,
                            "prompt": "existing prompt"
                        },
                        {
                            "type": "image",
                            "imageUrl": INLINE_PNG_DATA_URL,
                            "data": INLINE_PNG_DATA_URL,
                            "prompt": "new prompt",
                            "provider": "test-provider",
                            "model": "test-model",
                            "width": 512,
                            "height": 768
                        },
                        {
                            "type": "image",
                            "data": INLINE_PNG_DATA_URL,
                            "filename": "data-only.png",
                            "prompt": "data-only prompt"
                        }
                    ],
                    "extra": {
                        "attachments": [
                            {
                                "type": "image",
                                "url": INLINE_PNG_DATA_URL,
                                "data": INLINE_PNG_DATA_URL,
                                "prompt": "extra prompt"
                            }
                        ]
                    }
                }),
            )
            .expect("message should be inserted");
        storage
            .replace_all(
                crate::storage_commands::message_swipes::COLLECTION,
                vec![json!({
                    "id": "message-1::swipe::0",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "index": 0,
                    "content": "alternate generated images",
                    "extra": {
                        "attachments": [
                            {
                                "type": "image",
                                "data": INLINE_PNG_DATA_URL,
                                "filename": "sidecar.png",
                                "prompt": "sidecar prompt"
                            }
                        ]
                    }
                })],
            )
            .expect("sidecar swipe should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let gallery_existing = state
            .storage
            .get("gallery", "gallery-existing")
            .expect("gallery row should load")
            .expect("gallery row should exist");
        let existing_url = gallery_existing["url"]
            .as_str()
            .expect("gallery url should be stored");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should load")
            .expect("message should exist");
        let attachments = message["attachments"]
            .as_array()
            .expect("attachments should remain an array");
        let extra_attachments = message["extra"]["attachments"]
            .as_array()
            .expect("extra attachments should remain an array");

        assert_managed_image_url(existing_url);
        assert_eq!(attachments[0]["url"], gallery_existing["url"]);
        assert!(attachments[0]["data"].is_null());

        let new_url = attachments[1]["url"]
            .as_str()
            .expect("new attachment url should be stored");
        assert_managed_image_url(new_url);
        assert_eq!(attachments[1]["imageUrl"], attachments[1]["url"]);
        assert!(attachments[1]["galleryId"].as_str().is_some());
        assert!(attachments[1]["data"].is_null());
        let new_gallery_id = attachments[1]["galleryId"]
            .as_str()
            .expect("new attachment gallery id should be stored");
        let new_gallery = state
            .storage
            .get("gallery", new_gallery_id)
            .expect("new gallery row should load")
            .expect("new gallery row should exist");
        assert_eq!(new_gallery["provider"].as_str(), Some("test-provider"));
        assert_eq!(new_gallery["model"].as_str(), Some("test-model"));
        assert_eq!(new_gallery["width"].as_u64(), Some(512));
        assert_eq!(new_gallery["height"].as_u64(), Some(768));

        let data_only_url = attachments[2]["url"]
            .as_str()
            .expect("data-only attachment url should be stored");
        assert_managed_image_url(data_only_url);
        assert!(attachments[2]["galleryId"].as_str().is_some());
        assert!(attachments[2]["filePath"].as_str().is_some());
        assert!(attachments[2]["filename"].as_str().is_some());
        assert!(attachments[2]["data"].is_null());

        let extra_url = extra_attachments[0]["url"]
            .as_str()
            .expect("extra attachment url should be stored");
        assert_managed_image_url(extra_url);
        assert!(extra_attachments[0]["galleryId"].as_str().is_some());
        assert!(extra_attachments[0]["data"].is_null());

        let sidecars = state
            .storage
            .list(crate::storage_commands::message_swipes::COLLECTION)
            .expect("sidecar rows should list");
        let sidecar_attachment = &sidecars[0]["extra"]["attachments"][0];
        let sidecar_url = sidecar_attachment["url"]
            .as_str()
            .expect("sidecar attachment url should be stored");
        assert_managed_image_url(sidecar_url);
        assert!(sidecar_attachment["galleryId"].as_str().is_some());
        assert!(sidecar_attachment["data"].is_null());
        assert_eq!(
            state
                .storage
                .list("gallery")
                .expect("gallery rows should list")
                .len(),
            5
        );
    }

    #[test]
    fn app_state_startup_copies_stale_chat_background_references_into_managed_storage() {
        let root = temp_root("local-background-repair");
        let source_root = temp_root("local-background-source");
        let source = source_root.0.join("Old Backdrop.webp");
        std::fs::create_dir_all(&source_root.0).expect("source dir should exist");
        std::fs::write(&source, b"image-bytes").expect("source image should be written");
        let old_asset_url = file_path_asset_url(&source);
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "characterIds": [],
                    "metadata": { "background": old_asset_url }
                }),
            )
            .expect("chat should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should load")
            .expect("chat should exist");
        let background = chat["metadata"]["background"]
            .as_str()
            .expect("background should be a string");

        assert_ne!(background, old_asset_url);
        assert_eq!(background, "chat-1.webp");
        assert!(root.0.join("backgrounds/chat-1.webp").is_file());
    }

    #[test]
    fn app_state_startup_recovers_legacy_chat_gallery_files() {
        let root = temp_root("legacy-chat-gallery-recovery");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "characterIds": [],
                    "metadata": {}
                }),
            )
            .expect("chat should be inserted");
        persist_fixture_storage(&storage);
        let legacy_gallery_dir = root.0.join("gallery").join("chat-1");
        std::fs::create_dir_all(&legacy_gallery_dir).expect("gallery dir should exist");
        std::fs::write(legacy_gallery_dir.join("orphan.png"), b"image-bytes")
            .expect("legacy gallery image should be written");
        std::fs::write(legacy_gallery_dir.join("notes.txt"), b"not an image")
            .expect("unsupported gallery file should be written");
        let missing_chat_gallery_dir = root.0.join("gallery").join("missing-chat");
        std::fs::create_dir_all(&missing_chat_gallery_dir)
            .expect("missing chat gallery dir should exist");
        std::fs::write(
            missing_chat_gallery_dir.join("orphan.png"),
            b"missing chat image",
        )
        .expect("missing chat gallery image should be written");

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let rows = state
            .storage
            .list("gallery")
            .expect("gallery rows should list");

        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["chatId"], "chat-1");
        assert!(rows[0]["filename"]
            .as_str()
            .is_some_and(|value| value.ends_with(".png")));
        assert!(
            rows[0]["url"]
                .as_str()
                .is_some_and(|value| value.starts_with("asset://localhost")
                    || value.starts_with("http://asset.localhost")),
            "recovered gallery row should point at a managed asset URL"
        );
        let recovered_path = PathBuf::from(
            rows[0]["filePath"]
                .as_str()
                .expect("recovered file path should be stored"),
        );
        assert!(recovered_path.is_file());
        assert!(recovered_path.starts_with(root.0.join("gallery")));
        assert!(!legacy_gallery_dir.join("orphan.png").exists());
        assert!(legacy_gallery_dir.join("notes.txt").exists());
        assert!(missing_chat_gallery_dir.join("orphan.png").exists());

        let restarted = AppState::from_data_dir(&root.0, Vec::new()).expect("state should restart");
        assert_eq!(
            restarted
                .storage
                .list("gallery")
                .expect("gallery rows should list")
                .len(),
            1,
            "startup recovery should be idempotent"
        );
    }

    #[test]
    fn app_state_startup_enrolls_legacy_ungrouped_chat_roots() {
        let root = temp_root("legacy-chat-root-groups");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        for chat in [
            json!({
                "id": "root-1",
                "mode": "roleplay",
                "groupId": null,
                "characterIds": [],
                "metadata": {}
            }),
            json!({
                "id": "branch-1",
                "mode": "roleplay",
                "groupId": "root-1",
                "characterIds": [],
                "metadata": {}
            }),
            json!({
                "id": "unrelated-root",
                "mode": "conversation",
                "groupId": null,
                "characterIds": [],
                "metadata": {}
            }),
            json!({
                "id": "already-grouped-root",
                "mode": "roleplay",
                "groupId": "existing-group",
                "characterIds": [],
                "metadata": {}
            }),
            json!({
                "id": "existing-branch",
                "mode": "roleplay",
                "groupId": "already-grouped-root",
                "characterIds": [],
                "metadata": {}
            }),
        ] {
            storage
                .create("chats", chat)
                .expect("chat row should be inserted");
        }
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let root_chat = state
            .storage
            .get("chats", "root-1")
            .expect("root lookup should not fail")
            .expect("root should still exist");
        let unrelated = state
            .storage
            .get("chats", "unrelated-root")
            .expect("unrelated lookup should not fail")
            .expect("unrelated chat should still exist");
        let already_grouped = state
            .storage
            .get("chats", "already-grouped-root")
            .expect("grouped root lookup should not fail")
            .expect("grouped root should still exist");

        assert_eq!(root_chat["groupId"], "root-1");
        assert_eq!(unrelated.get("groupId"), Some(&Value::Null));
        assert_eq!(already_grouped["groupId"], "existing-group");
    }

    #[test]
    fn app_state_startup_compacts_legacy_message_prompt_snapshots_once() {
        let root = temp_root("message-prompt-snapshot-compaction");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "second",
                    "activeSwipeIndex": 1,
                    "extra": {
                        "hiddenFromAI": true,
                        "generationPromptSnapshot": { "promptPresetId": "preset-second" },
                        "generationPromptSnapshotsBySwipe": {
                            "0": { "promptPresetId": "preset-first" },
                            "1": { "promptPresetId": "preset-second" }
                        }
                    },
                    "swipes": [
                        { "content": "first", "extra": {} },
                        { "content": "second", "extra": {} }
                    ]
                }),
            )
            .expect("message should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message should load")
            .expect("message should exist");

        assert_eq!(persisted["extra"]["hiddenFromAI"], json!(true));
        assert!(persisted["extra"].get("generationPromptSnapshot").is_none());
        assert!(persisted["extra"]
            .get("generationPromptSnapshotsBySwipe")
            .is_none());
        assert!(persisted.get("swipes").is_none());
        let sidecar_swipes =
            crate::storage_commands::message_swipes::swipes_for_message(&state, "message-1")
                .expect("sidecar swipes should load");
        assert_eq!(
            sidecar_swipes[0]["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-first")
        );
        assert_eq!(
            sidecar_swipes[1]["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-second")
        );

        let flags = state
            .storage
            .get("app-settings", STARTUP_MIGRATIONS_SETTINGS_ID)
            .expect("migration marker should load")
            .expect("migration marker should exist");
        assert_eq!(
            flags["value"][MESSAGE_PROMPT_SNAPSHOT_COMPACTION_KEY],
            json!(true)
        );
    }

    #[test]
    fn app_state_startup_preserves_legacy_no_swipe_message_prompt_snapshots() {
        let root = temp_root("message-prompt-snapshot-no-swipes");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "legacy",
                    "extra": {
                        "generationPromptSnapshot": { "promptPresetId": "preset-legacy" },
                        "generationPromptSnapshotsBySwipe": {
                            "0": { "promptPresetId": "preset-legacy" }
                        }
                    }
                }),
            )
            .expect("message should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message should load")
            .expect("message should exist");

        assert!(persisted.get("swipes").is_none());
        assert_eq!(
            persisted["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-legacy")
        );
        assert_eq!(
            persisted["extra"]["generationPromptSnapshotsBySwipe"]["0"]["promptPresetId"],
            json!("preset-legacy")
        );
    }

    #[test]
    fn app_state_startup_compacts_embedded_swipes_after_message_compaction_marker() {
        let root = temp_root("message-prompt-snapshot-marker");
        let storage = FileStorage::new(root.0.join("data")).expect("storage should initialize");
        let mut marker = Map::new();
        marker.insert(
            MESSAGE_PROMPT_SNAPSHOT_COMPACTION_KEY.to_string(),
            Value::Bool(true),
        );
        storage
            .upsert_with_id(
                "app-settings",
                STARTUP_MIGRATIONS_SETTINGS_ID,
                json!({ "value": Value::Object(marker) }),
            )
            .expect("marker should be inserted");
        storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "activeSwipeIndex": 0,
                    "extra": {
                        "generationPromptSnapshot": { "promptPresetId": "preset-first" },
                        "generationPromptSnapshotsBySwipe": {
                            "0": { "promptPresetId": "preset-first" }
                        }
                    },
                    "swipes": [{ "content": "first", "extra": {} }]
                }),
            )
            .expect("message should be inserted");
        persist_fixture_storage(&storage);

        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let persisted = state
            .storage
            .get("messages", "message-1")
            .expect("message should load")
            .expect("message should exist");

        assert!(persisted["extra"].get("generationPromptSnapshot").is_none());
        assert!(persisted["extra"]
            .get("generationPromptSnapshotsBySwipe")
            .is_none());
        assert!(persisted.get("swipes").is_none());
        let sidecar_swipes =
            crate::storage_commands::message_swipes::swipes_for_message(&state, "message-1")
                .expect("sidecar swipes should load");
        assert_eq!(
            sidecar_swipes[0]["extra"]["generationPromptSnapshot"]["promptPresetId"],
            json!("preset-first")
        );
    }

    #[test]
    fn app_state_startup_requires_manual_recovery_when_collection_and_backup_are_corrupt() {
        let root = temp_root("corrupt-storage-startup");
        let collections = root.0.join("data").join("collections");
        std::fs::create_dir_all(&collections).expect("collections directory should exist");
        let primary = collections.join("messages.json");
        let backup = collections.join("messages.json.bak");
        std::fs::write(&primary, b"\0\0\0").expect("corrupt primary should be written");
        std::fs::write(&backup, b"{ bad backup").expect("corrupt backup should be written");

        let error = match AppState::from_data_dir(&root.0, Vec::new()) {
            Ok(_) => panic!("state should require manual recovery"),
            Err(error) => error,
        };

        assert_eq!(
            error.code, "storage_collection_recovery_required",
            "{error:?}"
        );
        assert!(!primary.exists());
        assert!(!backup.exists());
        assert_eq!(
            std::fs::read_dir(collections)
                .unwrap()
                .filter_map(Result::ok)
                .filter(|entry| entry.file_name().to_string_lossy().contains(".corrupted-"))
                .count(),
            2
        );
    }

    #[test]
    fn background_worker_lease_blocks_takeover_and_defers_release_during_active_operation() {
        let root = temp_root("bg-worker-lease-active-op");
        let state = AppState::from_data_dir(&root.0, Vec::new()).expect("state should initialize");
        let queue = "continuity-director";
        let lease_a = state
            .acquire_background_worker(queue, "worker-a", None)
            .expect("worker a should acquire")
            .expect("lease should be granted");

        state
            .with_background_worker_lease(queue, &lease_a, || {
                // Force expiry while operation is in flight.
                {
                    let mut workers = state.background_workers.lock().unwrap();
                    workers.get_mut(queue).unwrap().expires_at =
                        Instant::now() - Duration::from_secs(1);
                }
                assert!(
                    state
                        .acquire_background_worker(queue, "worker-b", None)
                        .expect("contending acquire should succeed")
                        .is_none(),
                    "another worker must not steal an expired lease with an active operation"
                );
                assert!(state
                    .release_background_worker(queue, "worker-a", &lease_a)
                    .expect("release should record deferred removal"));
                // Still held until the in-flight operation finishes.
                assert!(state
                    .acquire_background_worker(queue, "worker-b", None)
                    .expect("contending acquire should succeed")
                    .is_none());
                // Deferred release also prevents starting a new op or renewing.
                assert!(state
                    .acquire_background_worker(queue, "worker-a", Some(&lease_a))
                    .expect("renewal check should succeed")
                    .is_none());
                Ok(())
            })
            .expect("in-flight operation should succeed");

        // Once the operation finishes, the deferred release takes effect and worker B can acquire.
        let lease_b = state
            .acquire_background_worker(queue, "worker-b", None)
            .expect("worker b acquire should succeed")
            .expect("worker b should acquire after worker a finishes");
        assert_ne!(lease_a, lease_b);

        // Even if an operation panics, the drop guard decrements active_operations and releases.
        let panic_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _: AppResult<()> = state.with_background_worker_lease(queue, &lease_b, || {
                let _ = state.release_background_worker(queue, "worker-b", &lease_b);
                panic!("simulated worker failure");
            });
        }));
        assert!(panic_result.is_err());
        assert!(state
            .acquire_background_worker(queue, "worker-c", None)
            .expect("worker c acquire should succeed")
            .is_some());
    }
}
