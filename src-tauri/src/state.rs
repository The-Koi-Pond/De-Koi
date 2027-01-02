use crate::seed_defaults::seed_bundled_defaults;
use crate::storage_commands::canonical_memory::{
    QueryEmbeddingCache, QueryEmbeddingKey, QueryEmbeddingTicket, SemanticVectorCache,
};
use leases::{LlmStreamRegistry, WorkerLeases};
use marinara_assets::AssetService;
use marinara_core::{AppError, AppResult};
use marinara_security::{assert_inside_dir, assert_relative_safe_path};
use marinara_storage::FileStorage;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;
#[cfg(feature = "desktop")]
use tauri::{AppHandle, Manager};
use tokio::sync::watch;

#[path = "state/leases.rs"]
mod leases;
#[path = "state/migrations.rs"]
mod migrations;

#[cfg(test)]
#[path = "state/blackbox_tests.rs"]
mod blackbox_tests;
#[cfg(test)]
#[path = "state/unit_tests.rs"]
mod unit_tests;

fn is_symlink_or_reparse_point(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

#[derive(Clone)]
pub struct AppState {
    pub storage: FileStorage,
    pub backgrounds: AssetService,
    pub data_dir: PathBuf,
    pub resource_dir: Option<PathBuf>,
    pub default_data_roots: Vec<PathBuf>,
    semantic_vectors: Arc<Mutex<SemanticVectorCache>>,
    query_embeddings: Arc<Mutex<QueryEmbeddingCache>>,
    background_jobs_lock: Arc<Mutex<()>>,
    message_mutations_lock: Arc<Mutex<()>>,
    leases: WorkerLeases,
    llm_streams: LlmStreamRegistry,
}

impl AppState {
    #[cfg(feature = "desktop")]
    pub fn new(app: &AppHandle) -> AppResult<Self> {
        let data_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| AppError::new("data_dir_error", error.to_string()))?;
        let roots = default_data_roots(app);
        let resource_dir = app.path().resource_dir().ok();
        Self::from_data_dir_with_resource_dir(data_dir, roots, resource_dir)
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
        fs::create_dir_all(&data_dir)?;

        let storage = FileStorage::new(data_dir.join("data"))?;
        let backgrounds = AssetService::new(data_dir.join("backgrounds"))?;
        let existing_roots: Vec<PathBuf> = default_data_roots
            .into_iter()
            .filter(|root| root.exists())
            .collect();

        if existing_roots.is_empty() {
            seed_bundled_defaults(&storage, Path::new(""))?;
        } else {
            for root in &existing_roots {
                seed_bundled_defaults(&storage, root)?;
            }
        }

        let state = Self {
            storage,
            backgrounds,
            data_dir,
            resource_dir,
            default_data_roots: existing_roots,
            semantic_vectors: Arc::new(Mutex::new(SemanticVectorCache::default())),
            query_embeddings: Arc::new(Mutex::new(QueryEmbeddingCache::default())),
            background_jobs_lock: Arc::new(Mutex::new(())),
            message_mutations_lock: Arc::new(Mutex::new(())),
            leases: WorkerLeases::new(),
            llm_streams: LlmStreamRegistry::default(),
        };

        migrations::run_startup_migrations(&state)?;
        Ok(state)
    }

    pub fn server_resource_dir() -> Option<PathBuf> {
        ["DE_KOI_RESOURCE_DIR", "MARINARA_RESOURCE_DIR"]
            .into_iter()
            .find_map(|key| {
                std::env::var(key)
                    .ok()
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
                    .map(PathBuf::from)
            })
    }

    pub fn server_default_roots() -> Vec<PathBuf> {
        let mut roots = Vec::new();
        if let Some(resource_dir) = Self::server_resource_dir() {
            roots.push(resource_dir.join("resources").join("default-data"));
            roots.push(resource_dir.join("default-data"));
        }
        if let Some(exe_dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
        {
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
        roots.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join("default-data"),
        );
        roots
    }

    pub fn background_path(&self, path: &str) -> AppResult<PathBuf> {
        let managed = PathBuf::from(self.backgrounds.absolute_path_string(path)?);
        if managed.is_file() {
            return Ok(managed);
        }
        if let Some(bundled) = self.bundled_background_path(path)? {
            return Ok(bundled);
        }
        if managed.is_dir() {
            return Err(AppError::invalid_input(
                "Background path must reference a file",
            ));
        }
        Ok(managed)
    }

    pub fn bundled_background_path(&self, path: &str) -> AppResult<Option<PathBuf>> {
        let relative = assert_relative_safe_path(path)?;
        for root in &self.default_data_roots {
            let bg_root = root.join("backgrounds");
            let Ok(bg_meta) = fs::symlink_metadata(&bg_root) else {
                continue;
            };
            if is_symlink_or_reparse_point(&bg_meta) || !bg_meta.is_dir() {
                continue;
            }
            let (Ok(canonical_root), Ok(canonical_bg_root)) =
                (fs::canonicalize(root), fs::canonicalize(&bg_root))
            else {
                continue;
            };
            if !canonical_bg_root.starts_with(&canonical_root) {
                continue;
            }

            let mut probe = bg_root.clone();
            let mut has_symlink_component = false;
            for component in relative.components() {
                probe.push(component.as_os_str());
                if let Ok(meta) = fs::symlink_metadata(&probe) {
                    if is_symlink_or_reparse_point(&meta) {
                        has_symlink_component = true;
                        break;
                    }
                }
            }
            if has_symlink_component {
                continue;
            }

            let candidate = assert_inside_dir(&bg_root, &relative)?;
            let Ok(candidate_meta) = fs::symlink_metadata(&candidate) else {
                continue;
            };
            if !is_symlink_or_reparse_point(&candidate_meta) && candidate_meta.is_file() {
                return Ok(Some(candidate));
            }
        }
        Ok(None)
    }

    pub(crate) fn semantic_vectors(&self) -> AppResult<MutexGuard<'_, SemanticVectorCache>> {
        self.semantic_vectors
            .lock()
            .map_err(|_| AppError::new("lock_error", "Semantic vector cache lock poisoned"))
    }

    pub(crate) fn query_embeddings(&self) -> AppResult<MutexGuard<'_, QueryEmbeddingCache>> {
        self.query_embeddings
            .lock()
            .map_err(|_| AppError::new("lock_error", "Query embedding cache lock poisoned"))
    }

    pub(crate) fn begin_query_embedding(
        &self,
        key: QueryEmbeddingKey,
    ) -> Option<QueryEmbeddingTicket> {
        QueryEmbeddingTicket::begin(&self.query_embeddings, key)
    }

    pub(crate) fn with_background_jobs_lock<T>(
        &self,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let _guard = self.background_jobs_lock.lock().map_err(|_| {
            AppError::new(
                "background_worker_lease_error",
                "Background worker leases are unavailable",
            )
        })?;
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

    pub(crate) fn acquire_memory_maintenance_worker(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.leases.acquire_memory_maintenance(worker_id, lease_id)
    }

    pub(crate) fn release_memory_maintenance_worker(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.leases.release_memory_maintenance(worker_id, lease_id)
    }

    pub(crate) fn assert_memory_maintenance_lease(&self, lease_id: &str) -> AppResult<()> {
        self.leases.assert_memory_maintenance(lease_id)
    }

    pub(crate) fn with_memory_maintenance_lease<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.leases.with_memory_maintenance(lease_id, operation)
    }

    pub(crate) fn acquire_memory_capture_worker(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.leases.acquire_memory_capture(worker_id, lease_id)
    }

    pub(crate) fn release_memory_capture_worker(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.leases.release_memory_capture(worker_id, lease_id)
    }

    pub(crate) fn with_memory_capture_lease<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.leases.with_memory_capture(lease_id, operation)
    }

    pub(crate) fn acquire_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.leases
            .acquire_background_worker(queue, worker_id, lease_id)
    }

    pub(crate) fn release_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.leases
            .release_background_worker(queue, worker_id, lease_id)
    }

    pub(crate) fn with_background_worker_lease<T>(
        &self,
        queue: &str,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.leases
            .with_background_worker(queue, lease_id, operation)
    }

    pub fn register_llm_stream(&self, stream_id: &str) -> AppResult<watch::Receiver<bool>> {
        let (rx, _) = self
            .llm_streams
            .register_at(stream_id, Instant::now(), || {
                self.storage.begin_foreground_activity();
            })?;
        Ok(rx)
    }

    pub fn unregister_llm_stream(&self, stream_id: &str) {
        self.llm_streams.unregister(stream_id, || {
            self.storage.end_foreground_activity();
        });
    }

    pub fn cancel_llm_stream(&self, stream_id: &str) -> AppResult<bool> {
        self.llm_streams.cancel_at(stream_id, Instant::now())
    }
}

#[cfg(feature = "desktop")]
fn default_data_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        roots.push(resource_dir.join("resources").join("default-data"));
    }
    roots.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("default-data"),
    );
    roots
}
