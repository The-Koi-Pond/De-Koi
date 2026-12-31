use super::super::images::percent_encode_component;
use super::super::media_uploads::file_path_asset_url;
use crate::state::AppState;
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{now_millis, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

pub(super) const MAX_PROFILE_ASSET_BYTES: u64 = 256 * 1024 * 1024;
pub(super) const PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_LEGACY_INLINE_AVATAR_BYTES: u64 = 32 * 1024 * 1024;

const MANAGED_ASSET_ROOTS: &[&str] = &[
    "avatars",
    "sprites",
    "backgrounds",
    "entity-images",
    "gallery",
    "fonts",
    "knowledge-sources",
    "lorebooks/images",
    "voice-notes",
];

const SORTED_MANAGED_ASSET_ROOTS: &[&str] = &[
    "avatars",
    "backgrounds",
    "entity-images",
    "fonts",
    "gallery",
    "knowledge-sources",
    "lorebooks/images",
    "sprites",
    "voice-notes",
];

const LEGACY_ASSET_FIELDS: &[&str] = &[
    "avatar",
    "avatarPath",
    "avatarUrl",
    "imagePath",
    "imageUrl",
    "background",
    "backgroundUrl",
    "sprite",
    "spritePath",
    "spriteUrl",
];

const LEGACY_ASSET_STRING_MARKERS: &[&str] = &[
    "/api/avatars/file/",
    "avatars/file/",
    "/api/backgrounds/file/",
    "backgrounds/file/",
    "/api/gallery/file/",
    "gallery/file/",
    "/api/sprites/file/",
    "sprites/file/",
    "/api/agents/images/file/",
    "agents/images/",
    "/api/connections/images/file/",
    "connections/images/",
    "/api/lorebook-images/file/",
    "lorebooks/images/",
];

static ASSET_TX_SEQUENCE: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct ProfileExportAsset {
    pub relative: PathBuf,
    pub absolute: PathBuf,
    pub bytes: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct LegacyGalleryAsset {
    pub asset_url: String,
    pub absolute_path: String,
    pub filename: String,
}

#[derive(Debug)]
struct ProfileAssetTransaction {
    data_dir: PathBuf,
    staging_root: PathBuf,
    backup_root: PathBuf,
    installed: Vec<PathBuf>,
    backed_up: Vec<PathBuf>,
    finished: bool,
    rollback_failed: bool,
}

impl ProfileAssetTransaction {
    fn new(data_dir: &Path) -> AppResult<Self> {
        fs::create_dir_all(data_dir)?;
        let pid = std::process::id();
        let nonce = now_millis();
        for attempt in 0..100u32 {
            let seq = ASSET_TX_SEQUENCE.fetch_add(1, Ordering::Relaxed);
            let staging_root = data_dir.join(format!(
                ".profile-import-staging-{pid}-{nonce}-{seq}-{attempt}"
            ));
            let backup_root = data_dir.join(format!(
                ".profile-import-backup-{pid}-{nonce}-{seq}-{attempt}"
            ));
            match fs::create_dir(&staging_root) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error.into()),
            }
            match fs::create_dir(&backup_root) {
                Ok(()) => {
                    return Ok(Self {
                        data_dir: data_dir.to_path_buf(),
                        staging_root,
                        backup_root,
                        installed: Vec::new(),
                        backed_up: Vec::new(),
                        finished: false,
                        rollback_failed: false,
                    });
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    let _ = remove_dir_all_with_retry(&staging_root);
                    continue;
                }
                Err(error) => {
                    let _ = remove_dir_all_with_retry(&staging_root);
                    return Err(error.into());
                }
            }
        }
        Err(AppError::new(
            "profile_asset_staging_unavailable",
            "Could not create temporary staging directory for profile assets",
        ))
    }

    fn staging_root(&self) -> &Path {
        &self.staging_root
    }

    fn install(&mut self) -> AppResult<()> {
        let mut staged_files = Vec::new();
        collect_staged_files(&self.staging_root, Path::new(""), &mut staged_files)?;
        let canonical_data_dir = fs::canonicalize(&self.data_dir)?;
        for relative in staged_files {
            let staged_path = self.staging_root.join(&relative);
            let live_path = self.data_dir.join(&relative);

            let step_result = (|| -> AppResult<()> {
                ensure_no_symlink_ancestors(&self.data_dir, &relative)?;
                match fs::symlink_metadata(&live_path) {
                    Ok(meta) => {
                        if is_symlink_or_reparse(&meta) {
                            return Err(AppError::invalid_input(format!(
                                "Refusing to overwrite symbolic link asset path: {}",
                                relative.display()
                            )));
                        }
                        if meta.is_dir() {
                            return Err(AppError::invalid_input(format!(
                                "Profile asset path conflicts with an existing directory: {}",
                                relative.display()
                            )));
                        }
                        let backup_path = self.backup_root.join(&relative);
                        if let Some(parent) = backup_path.parent() {
                            fs::create_dir_all(parent)?;
                        }
                        fs::rename(&live_path, &backup_path)?;
                        self.backed_up.push(relative.clone());
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(error.into()),
                }
                if let Some(parent) = live_path.parent() {
                    fs::create_dir_all(parent)?;
                    ensure_no_symlink_ancestors(&self.data_dir, &relative)?;
                    let canonical_parent = fs::canonicalize(parent)?;
                    if !canonical_parent.starts_with(&canonical_data_dir) {
                        return Err(AppError::invalid_input(
                            "Profile asset destination escapes data directory",
                        ));
                    }
                }
                fs::rename(&staged_path, &live_path)?;
                self.installed.push(relative.clone());
                Ok(())
            })();

            if let Err(install_error) = step_result {
                if let Err(rollback_error) = self.rollback_installed_and_backups() {
                    return Err(AppError::new(
                        "profile_asset_rollback_failed",
                        format!(
                            "{install_error}; additionally failed to roll back profile assets: {rollback_error}"
                        ),
                    ));
                }
                return Err(install_error);
            }
        }
        Ok(())
    }

    fn rollback_installed_and_backups(&mut self) -> AppResult<()> {
        let mut errors = Vec::new();

        let installed = std::mem::take(&mut self.installed);
        let mut remaining_installed = Vec::new();
        for relative in installed.into_iter().rev() {
            let live_path = self.data_dir.join(&relative);
            match fs::remove_file(&live_path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    errors.push(format!(
                        "failed to remove installed asset {}: {error}",
                        relative.display()
                    ));
                    remaining_installed.push(relative);
                }
            }
        }
        remaining_installed.reverse();
        self.installed = remaining_installed;

        let backed_up = std::mem::take(&mut self.backed_up);
        let mut remaining_backed_up = Vec::new();
        for relative in backed_up.into_iter().rev() {
            let backup_path = self.backup_root.join(&relative);
            let live_path = self.data_dir.join(&relative);
            if let Some(parent) = live_path.parent() {
                if let Err(error) = fs::create_dir_all(parent) {
                    errors.push(format!(
                        "failed to prepare restore directory for {}: {error}",
                        relative.display()
                    ));
                    remaining_backed_up.push(relative);
                    continue;
                }
            }
            if let Err(error) = fs::rename(&backup_path, &live_path) {
                errors.push(format!(
                    "failed to restore backed-up asset {}: {error}",
                    relative.display()
                ));
                remaining_backed_up.push(relative);
            }
        }
        remaining_backed_up.reverse();
        self.backed_up = remaining_backed_up;

        if errors.is_empty() {
            Ok(())
        } else {
            self.rollback_failed = true;
            Err(AppError::new(
                "profile_asset_rollback_failed",
                errors.join("; "),
            ))
        }
    }

    fn commit(mut self) {
        self.finished = true;
        if let Err(error) = remove_dir_all_with_retry(&self.staging_root) {
            log::warn!(
                "failed to remove profile asset staging dir {}: {error}",
                self.staging_root.display()
            );
        }
        if let Err(error) = remove_dir_all_with_retry(&self.backup_root) {
            log::warn!(
                "failed to remove profile asset backup dir {}: {error}",
                self.backup_root.display()
            );
        }
    }

    fn rollback(mut self) -> AppResult<()> {
        if self.finished {
            return Ok(());
        }
        self.finished = true;
        let result = self.rollback_installed_and_backups();
        if let Err(error) = remove_dir_all_with_retry(&self.staging_root) {
            log::warn!(
                "failed to remove profile asset staging dir {}: {error}",
                self.staging_root.display()
            );
        }
        if result.is_ok() && !self.rollback_failed {
            if let Err(error) = remove_dir_all_with_retry(&self.backup_root) {
                log::warn!(
                    "failed to remove profile asset backup dir {}: {error}",
                    self.backup_root.display()
                );
            }
        }
        result
    }
}

impl Drop for ProfileAssetTransaction {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let rollback_ok = self.rollback_installed_and_backups().is_ok();
        let _ = remove_dir_all_with_retry(&self.staging_root);
        if rollback_ok && !self.rollback_failed {
            let _ = remove_dir_all_with_retry(&self.backup_root);
        }
    }
}

#[derive(Debug)]
pub(super) struct RestoredProfileAssets {
    restored: usize,
    warnings: Vec<Value>,
    transaction: Option<ProfileAssetTransaction>,
}

impl RestoredProfileAssets {
    pub(super) fn empty() -> Self {
        Self {
            restored: 0,
            warnings: Vec::new(),
            transaction: None,
        }
    }

    pub(super) fn restored(&self) -> usize {
        self.restored
    }

    pub(super) fn warnings(&self) -> &[Value] {
        &self.warnings
    }

    pub(super) fn staging_root(&self) -> Option<&Path> {
        self.transaction.as_ref().map(|tx| tx.staging_root())
    }

    pub(super) fn install(&mut self) -> AppResult<()> {
        if let Some(tx) = self.transaction.as_mut() {
            tx.install()?;
        }
        Ok(())
    }

    pub(super) fn commit(mut self) {
        if let Some(tx) = self.transaction.take() {
            tx.commit();
        }
    }

    pub(super) fn rollback(mut self) -> AppResult<()> {
        if let Some(tx) = self.transaction.take() {
            tx.rollback()?;
        }
        Ok(())
    }
}

fn collect_staged_files(
    base: &Path,
    relative_dir: &Path,
    output: &mut Vec<PathBuf>,
) -> AppResult<()> {
    let current = if relative_dir.as_os_str().is_empty() {
        base.to_path_buf()
    } else {
        base.join(relative_dir)
    };
    let entries = match fs::read_dir(&current) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        let metadata = fs::symlink_metadata(&path)?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        let rel = if relative_dir.as_os_str().is_empty() {
            PathBuf::from(entry.file_name())
        } else {
            relative_dir.join(entry.file_name())
        };
        if metadata.is_dir() {
            collect_staged_files(base, &rel, output)?;
        } else if metadata.is_file() {
            output.push(rel);
        }
    }
    Ok(())
}

fn is_transient_dir_remove_error(error: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        matches!(error.raw_os_error(), Some(5 | 32 | 145))
    }
    #[cfg(not(windows))]
    {
        let _ = error;
        false
    }
}

fn remove_dir_all_with_retry(path: &Path) -> std::io::Result<()> {
    const MAX_ATTEMPTS: u32 = 6;
    for attempt in 0..MAX_ATTEMPTS {
        match fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) if attempt + 1 < MAX_ATTEMPTS && is_transient_dir_remove_error(&error) => {
                thread::sleep(Duration::from_millis(20u64 << attempt));
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

pub(super) fn normalize_profile_path(value: &str) -> String {
    value.replace('\\', "/")
}

fn has_only_clean_segments(normalized: &str) -> bool {
    if normalized.is_empty() || normalized.starts_with('/') || normalized.ends_with('/') {
        return false;
    }
    let path = Path::new(normalized);
    if path.is_absolute() {
        return false;
    }
    if !path
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
    {
        return false;
    }
    normalized
        .split('/')
        .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

fn starts_with_managed_root(normalized: &str) -> bool {
    MANAGED_ASSET_ROOTS.iter().any(|root| {
        normalized
            .strip_prefix(root)
            .is_some_and(|rest| rest.starts_with('/'))
    })
}

pub(super) fn is_skipped_profile_asset_path(value: &str) -> bool {
    let normalized = normalize_profile_path(value);
    if !has_only_clean_segments(&normalized) {
        return false;
    }
    let segments: Vec<&str> = normalized.split('/').collect();
    if segments.len() >= 2 && segments[0] == "game-assets" {
        return true;
    }
    starts_with_managed_root(&normalized) && segments.contains(&".cleanup-backups")
}

fn is_symlink_or_reparse(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn ensure_no_symlink_ancestors(base_dir: &Path, relative: &Path) -> AppResult<()> {
    let mut current = base_dir.to_path_buf();
    for component in relative.components() {
        match component {
            Component::Normal(part) => {
                current.push(part);
                match fs::symlink_metadata(&current) {
                    Ok(meta) => {
                        if is_symlink_or_reparse(&meta) {
                            return Err(AppError::invalid_input(
                                "Profile asset path traverses a symbolic link",
                            ));
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
                    Err(error) => return Err(error.into()),
                }
            }
            _ => return Err(AppError::invalid_input("Invalid profile asset path")),
        }
    }
    Ok(())
}

fn is_windows_reserved_device_name(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or(segment);
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn is_safe_asset_segment(segment: &str) -> bool {
    if segment.is_empty()
        || segment.starts_with('.')
        || segment.ends_with('.')
        || segment.ends_with(' ')
    {
        return false;
    }
    if segment
        .bytes()
        .any(|byte| byte < 0x20 || matches!(byte, b':' | b'<' | b'>' | b'"' | b'|' | b'?' | b'*'))
    {
        return false;
    }
    !is_windows_reserved_device_name(segment)
}

#[derive(Default)]
struct ManifestPathRegistry {
    files: HashSet<String>,
    dirs: HashSet<String>,
}

impl ManifestPathRegistry {
    fn register(&mut self, raw_path: &str) -> AppResult<()> {
        let folded = raw_path.to_ascii_lowercase();
        if self.dirs.contains(&folded) {
            return Err(AppError::invalid_input(format!(
                "Profile asset path conflicts with another asset directory: {raw_path}"
            )));
        }
        let mut ancestors = Vec::new();
        let mut cursor = folded.as_str();
        while let Some((parent, _)) = cursor.rsplit_once('/') {
            if self.files.contains(parent) {
                return Err(AppError::invalid_input(format!(
                    "Profile asset path conflicts with another asset file: {raw_path}"
                )));
            }
            ancestors.push(parent.to_string());
            cursor = parent;
        }
        self.files.insert(folded);
        for ancestor in ancestors {
            self.dirs.insert(ancestor);
        }
        Ok(())
    }
}

pub(super) fn safe_profile_asset_path(value: &str) -> AppResult<PathBuf> {
    let normalized = normalize_profile_path(value);
    if !has_only_clean_segments(&normalized) {
        return Err(AppError::invalid_input("Invalid profile asset path"));
    }
    if !normalized.split('/').all(is_safe_asset_segment) {
        return Err(AppError::invalid_input("Invalid profile asset path"));
    }
    if !starts_with_managed_root(&normalized) {
        return Err(AppError::invalid_input("Invalid profile asset path"));
    }
    Ok(PathBuf::from(normalized))
}

fn walk_export_dir(
    data_dir: &Path,
    relative_dir: &str,
    visit: &mut impl FnMut(ProfileExportAsset) -> AppResult<()>,
    count: &mut usize,
) -> AppResult<()> {
    let dir_path = data_dir.join(relative_dir);
    let read_dir = match fs::read_dir(&dir_path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    let mut entries = Vec::new();
    for entry in read_dir {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        entries.push((name, entry.path()));
    }
    entries.sort_by(|left, right| left.0.cmp(&right.0));

    for (name, path) in entries {
        let metadata = fs::symlink_metadata(&path)?;
        if is_symlink_or_reparse(&metadata) {
            continue;
        }
        let child_relative = format!("{relative_dir}/{name}");
        if metadata.is_dir() {
            walk_export_dir(data_dir, &child_relative, visit, count)?;
        } else if metadata.is_file() {
            let safe_rel = safe_profile_asset_path(&child_relative)?;
            visit(ProfileExportAsset {
                relative: safe_rel,
                absolute: path,
                bytes: metadata.len(),
            })?;
            *count += 1;
        }
    }
    Ok(())
}

fn export_root_is_safe_directory(data_dir: &Path, root: &str) -> AppResult<bool> {
    let mut current = data_dir.to_path_buf();
    for part in root.split('/') {
        current.push(part);
        let metadata = match fs::symlink_metadata(&current) {
            Ok(meta) => meta,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error.into()),
        };
        if is_symlink_or_reparse(&metadata) || !metadata.is_dir() {
            return Ok(false);
        }
    }
    Ok(true)
}

pub(super) fn visit_profile_export_assets(
    state: &AppState,
    mut visit: impl FnMut(ProfileExportAsset) -> AppResult<()>,
) -> AppResult<usize> {
    let mut count = 0usize;
    for root in SORTED_MANAGED_ASSET_ROOTS {
        if !export_root_is_safe_directory(&state.data_dir, root)? {
            continue;
        }
        walk_export_dir(&state.data_dir, root, &mut visit, &mut count)?;
    }
    Ok(count)
}

pub(super) fn profile_assets(state: &AppState) -> AppResult<Vec<Value>> {
    let mut assets = Vec::new();
    visit_profile_export_assets(state, |asset| {
        let bytes = fs::read(&asset.absolute)?;
        let path = normalize_profile_path(&asset.relative.to_string_lossy());
        assets.push(json!({
            "path": path,
            "base64": general_purpose::STANDARD.encode(bytes),
        }));
        Ok(())
    })?;
    Ok(assets)
}

pub(super) fn profile_assets_manifest(state: &AppState) -> AppResult<Vec<Value>> {
    let mut assets = Vec::new();
    visit_profile_export_assets(state, |asset| {
        let path = normalize_profile_path(&asset.relative.to_string_lossy());
        assets.push(json!({
            "path": path,
            "size": asset.bytes,
        }));
        Ok(())
    })?;
    Ok(assets)
}

fn max_base64_encoded_len(limit: u64) -> u64 {
    let groups = limit / 3;
    let rem = if limit.is_multiple_of(3) { 0 } else { 4 };
    groups.saturating_mul(4).saturating_add(rem)
}

fn decode_bounded_asset_base64(raw: &str, name: &str, per_entry_limit: u64) -> AppResult<Vec<u8>> {
    let trimmed = raw.trim();
    let payload = if trimmed
        .get(..5)
        .is_some_and(|head| head.eq_ignore_ascii_case("data:"))
    {
        match trimmed.find(',') {
            Some(comma) => trimmed[comma + 1..].trim(),
            None => trimmed,
        }
    } else {
        trimmed
    };
    let max_encoded = max_base64_encoded_len(per_entry_limit);
    if (payload.len() as u64) > max_encoded {
        return Err(AppError::invalid_input(format!(
            "Profile asset {name} is too large (encoded {} bytes; limit is {per_entry_limit} bytes)",
            payload.len()
        )));
    }
    let decoded = general_purpose::STANDARD
        .decode(payload)
        .map_err(|error| AppError::invalid_input(format!("Invalid profile asset data: {error}")))?;
    if (decoded.len() as u64) > per_entry_limit {
        return Err(AppError::invalid_input(format!(
            "Profile asset {name} is too large ({} bytes; limit is {per_entry_limit} bytes)",
            decoded.len()
        )));
    }
    Ok(decoded)
}

fn charge_aggregate_budget(
    total: &mut u64,
    additional: u64,
    name: &str,
    aggregate_limit: u64,
) -> AppResult<()> {
    let next = total.checked_add(additional).ok_or_else(|| {
        AppError::invalid_input(format!(
            "Profile archive assets exceed the total uncompressed limit after {name} (overflow; limit is {aggregate_limit} bytes)"
        ))
    })?;
    if next > aggregate_limit {
        return Err(AppError::invalid_input(format!(
            "Profile archive assets exceed the total uncompressed limit after {name} ({next} bytes; limit is {aggregate_limit} bytes)"
        )));
    }
    *total = next;
    Ok(())
}

fn copy_bounded_zip_entry<R: Read, W: Write>(
    reader: &mut R,
    writer: &mut W,
    entry_name: &str,
    declared_size: u64,
    total_uncompressed: &mut u64,
    per_entry_limit: u64,
    aggregate_limit: u64,
) -> AppResult<u64> {
    if declared_size > per_entry_limit {
        return Err(AppError::invalid_input(format!(
            "Profile asset {entry_name} is too large ({declared_size} bytes; limit is {per_entry_limit} bytes)"
        )));
    }
    let total_before_entry = *total_uncompressed;
    charge_aggregate_budget(
        total_uncompressed,
        declared_size,
        entry_name,
        aggregate_limit,
    )?;
    let remaining_budget = aggregate_limit.saturating_sub(total_before_entry);
    let hard_limit = per_entry_limit.min(remaining_budget);

    let mut buffer = [0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let allowance = hard_limit.saturating_sub(written).saturating_add(1);
        let to_read = (buffer.len() as u64).min(allowance) as usize;
        let read = reader.read(&mut buffer[..to_read]).map_err(|error| {
            AppError::invalid_input(format!(
                "Could not read profile asset {entry_name}: {error}"
            ))
        })?;
        if read == 0 {
            break;
        }
        let next_written = written.saturating_add(read as u64);
        if next_written > hard_limit {
            if next_written > per_entry_limit {
                return Err(AppError::invalid_input(format!(
                    "Profile asset {entry_name} is too large ({next_written} bytes; limit is {per_entry_limit} bytes)"
                )));
            }
            let actual_total = total_before_entry.saturating_add(next_written);
            return Err(AppError::invalid_input(format!(
                "Profile archive assets exceed the total uncompressed limit after {entry_name} ({actual_total} bytes; limit is {aggregate_limit} bytes)"
            )));
        }
        writer.write_all(&buffer[..read])?;
        written = next_written;
    }

    if written > declared_size {
        charge_aggregate_budget(
            total_uncompressed,
            written - declared_size,
            entry_name,
            aggregate_limit,
        )?;
    }

    Ok(written)
}

fn manifest_entry_path(entry: &Value, index: usize) -> AppResult<String> {
    entry
        .get("path")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(normalize_profile_path)
        .ok_or_else(|| {
            AppError::invalid_input(format!("Profile asset entry {index} is missing path"))
        })
}

fn manifest_inline_base64(entry: &Value, allow_legacy_data: bool) -> Option<&str> {
    entry
        .get("base64")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            if !allow_legacy_data {
                return None;
            }
            entry
                .get("data")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
}

fn missing_json_asset_warning(path: &str) -> Value {
    json!({
        "type": "missing_asset",
        "path": path,
        "message": format!("Profile asset {path} is missing base64 data. Imported the rest of the profile without that asset."),
    })
}

fn missing_zip_asset_warning(path: &str) -> Value {
    json!({
        "type": "missing_asset",
        "path": path,
        "message": format!("Profile ZIP is missing {path}. Imported the rest of the profile without that asset."),
    })
}

pub(super) fn preview_profile_json_assets(
    raw_assets: Option<&Value>,
    allow_legacy_data: bool,
) -> AppResult<(usize, Vec<Value>)> {
    let Some(raw_assets) = raw_assets else {
        return Ok((0, Vec::new()));
    };
    let entries = raw_assets
        .as_array()
        .ok_or_else(|| AppError::invalid_input("Profile assets manifest must be an array"))?;
    let mut restored = 0usize;
    let mut warnings = Vec::new();
    let mut total_uncompressed = 0u64;
    let mut path_registry = ManifestPathRegistry::default();
    for (index, entry) in entries.iter().enumerate() {
        let raw_path = manifest_entry_path(entry, index)?;
        if is_skipped_profile_asset_path(&raw_path) {
            continue;
        }
        let _safe = safe_profile_asset_path(&raw_path)?;
        path_registry.register(&raw_path)?;
        let Some(inline) = manifest_inline_base64(entry, allow_legacy_data) else {
            warnings.push(missing_json_asset_warning(&raw_path));
            continue;
        };
        let decoded = decode_bounded_asset_base64(inline, &raw_path, MAX_PROFILE_ASSET_BYTES)?;
        charge_aggregate_budget(
            &mut total_uncompressed,
            decoded.len() as u64,
            &raw_path,
            PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
        )?;
        restored += 1;
    }
    Ok((restored, warnings))
}

pub(super) fn restore_profile_json_assets(
    state: &AppState,
    raw_assets: Option<&Value>,
    allow_legacy_data: bool,
) -> AppResult<RestoredProfileAssets> {
    let Some(raw_assets) = raw_assets else {
        return Ok(RestoredProfileAssets::empty());
    };
    let entries = raw_assets
        .as_array()
        .ok_or_else(|| AppError::invalid_input("Profile assets manifest must be an array"))?;
    let mut tx: Option<ProfileAssetTransaction> = None;
    let mut restored = 0usize;
    let mut warnings = Vec::new();
    let mut total_uncompressed = 0u64;
    let mut path_registry = ManifestPathRegistry::default();
    for (index, entry) in entries.iter().enumerate() {
        let raw_path = manifest_entry_path(entry, index)?;
        if is_skipped_profile_asset_path(&raw_path) {
            continue;
        }
        let relative = safe_profile_asset_path(&raw_path)?;
        path_registry.register(&raw_path)?;
        let Some(inline) = manifest_inline_base64(entry, allow_legacy_data) else {
            warnings.push(missing_json_asset_warning(&raw_path));
            continue;
        };
        let decoded = decode_bounded_asset_base64(inline, &raw_path, MAX_PROFILE_ASSET_BYTES)?;
        charge_aggregate_budget(
            &mut total_uncompressed,
            decoded.len() as u64,
            &raw_path,
            PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
        )?;
        let staging_root = match tx.as_ref() {
            Some(existing) => existing.staging_root().to_path_buf(),
            None => {
                let created = ProfileAssetTransaction::new(&state.data_dir)?;
                let root = created.staging_root().to_path_buf();
                tx = Some(created);
                root
            }
        };
        let staged_target = staging_root.join(&relative);
        if let Some(parent) = staged_target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&staged_target, &decoded)?;
        restored += 1;
    }
    Ok(RestoredProfileAssets {
        restored,
        warnings,
        transaction: tx,
    })
}

fn build_zip_entry_lookup(names: &[String]) -> HashMap<String, &str> {
    let mut lookup = HashMap::with_capacity(names.len());
    for name in names {
        let normalized = normalize_profile_path(name)
            .trim_start_matches('/')
            .to_ascii_lowercase();
        lookup.entry(normalized).or_insert(name.as_str());
    }
    lookup
}

fn find_zip_asset_entry<'a>(
    lookup: &HashMap<String, &'a str>,
    profile_prefix: &str,
    normalized_path: &str,
) -> Option<&'a str> {
    let prefix = normalize_profile_path(profile_prefix);
    let prefix = prefix.trim_matches('/');
    if !prefix.is_empty() {
        let prefixed = format!("{prefix}/{normalized_path}").to_ascii_lowercase();
        if let Some(found) = lookup.get(&prefixed) {
            return Some(*found);
        }
    }
    lookup.get(&normalized_path.to_ascii_lowercase()).copied()
}

pub(super) fn preview_profile_zip_assets<R: Read + Seek>(
    archive: &mut zip::ZipArchive<R>,
    raw_assets: Option<&Value>,
    names: &[String],
    profile_prefix: &str,
) -> AppResult<(usize, Vec<Value>)> {
    let Some(raw_assets) = raw_assets else {
        return Ok((0, Vec::new()));
    };
    let entries = raw_assets
        .as_array()
        .ok_or_else(|| AppError::invalid_input("Profile assets manifest must be an array"))?;
    let lookup = build_zip_entry_lookup(names);
    let mut restored = 0usize;
    let mut warnings = Vec::new();
    let mut total_uncompressed = 0u64;
    let mut path_registry = ManifestPathRegistry::default();

    for (index, entry) in entries.iter().enumerate() {
        let raw_path = manifest_entry_path(entry, index)?;
        if is_skipped_profile_asset_path(&raw_path) {
            continue;
        }
        let _safe = safe_profile_asset_path(&raw_path)?;
        path_registry.register(&raw_path)?;
        if let Some(inline) = manifest_inline_base64(entry, true) {
            let decoded = decode_bounded_asset_base64(inline, &raw_path, MAX_PROFILE_ASSET_BYTES)?;
            charge_aggregate_budget(
                &mut total_uncompressed,
                decoded.len() as u64,
                &raw_path,
                PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
            )?;
            restored += 1;
            continue;
        }
        let Some(zip_name) = find_zip_asset_entry(&lookup, profile_prefix, &raw_path) else {
            warnings.push(missing_zip_asset_warning(&raw_path));
            continue;
        };
        let mut zip_entry = archive.by_name(zip_name).map_err(|error| {
            AppError::invalid_input(format!("Could not read profile asset {zip_name}: {error}"))
        })?;
        let declared_size = zip_entry.size();
        let mut sink = std::io::sink();
        copy_bounded_zip_entry(
            &mut zip_entry,
            &mut sink,
            zip_name,
            declared_size,
            &mut total_uncompressed,
            MAX_PROFILE_ASSET_BYTES,
            PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
        )?;
        restored += 1;
    }

    Ok((restored, warnings))
}

pub(super) fn restore_profile_zip_assets<R: Read + Seek>(
    state: &AppState,
    archive: &mut zip::ZipArchive<R>,
    names: &[String],
    profile_prefix: &str,
    raw_assets: Option<&Value>,
) -> AppResult<RestoredProfileAssets> {
    let Some(raw_assets) = raw_assets else {
        return Ok(RestoredProfileAssets::empty());
    };
    let entries = raw_assets
        .as_array()
        .ok_or_else(|| AppError::invalid_input("Profile assets manifest must be an array"))?;
    let lookup = build_zip_entry_lookup(names);
    let mut tx: Option<ProfileAssetTransaction> = None;
    let mut restored = 0usize;
    let mut warnings = Vec::new();
    let mut total_uncompressed = 0u64;
    let mut path_registry = ManifestPathRegistry::default();

    for (index, entry) in entries.iter().enumerate() {
        let raw_path = manifest_entry_path(entry, index)?;
        if is_skipped_profile_asset_path(&raw_path) {
            continue;
        }
        let relative = safe_profile_asset_path(&raw_path)?;
        path_registry.register(&raw_path)?;
        if let Some(inline) = manifest_inline_base64(entry, true) {
            let decoded = decode_bounded_asset_base64(inline, &raw_path, MAX_PROFILE_ASSET_BYTES)?;
            charge_aggregate_budget(
                &mut total_uncompressed,
                decoded.len() as u64,
                &raw_path,
                PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
            )?;
            let staging_root = ensure_asset_tx(state, &mut tx)?;
            let staged_target = staging_root.join(&relative);
            if let Some(parent) = staged_target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&staged_target, &decoded)?;
            restored += 1;
            continue;
        }
        let Some(zip_name) = find_zip_asset_entry(&lookup, profile_prefix, &raw_path) else {
            warnings.push(missing_zip_asset_warning(&raw_path));
            continue;
        };
        let mut zip_entry = archive.by_name(zip_name).map_err(|error| {
            AppError::invalid_input(format!("Could not read profile asset {zip_name}: {error}"))
        })?;
        let declared_size = zip_entry.size();
        let staging_root = ensure_asset_tx(state, &mut tx)?;
        let staged_target = staging_root.join(&relative);
        if let Some(parent) = staged_target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out_file = File::create(&staged_target)?;
        copy_bounded_zip_entry(
            &mut zip_entry,
            &mut out_file,
            zip_name,
            declared_size,
            &mut total_uncompressed,
            MAX_PROFILE_ASSET_BYTES,
            PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES,
        )?;
        restored += 1;
    }

    Ok(RestoredProfileAssets {
        restored,
        warnings,
        transaction: tx,
    })
}

fn ensure_asset_tx(
    state: &AppState,
    tx: &mut Option<ProfileAssetTransaction>,
) -> AppResult<PathBuf> {
    if let Some(existing) = tx.as_ref() {
        return Ok(existing.staging_root().to_path_buf());
    }
    let created = ProfileAssetTransaction::new(&state.data_dir)?;
    let root = created.staging_root().to_path_buf();
    *tx = Some(created);
    Ok(root)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum LegacyAssetKind {
    Avatar,
    Background,
    Gallery,
    Sprite,
    AgentImage,
    ConnectionImage,
    LorebookImage,
}

impl LegacyAssetKind {
    fn allowed_root(self) -> &'static str {
        match self {
            Self::Avatar => "avatars",
            Self::Background => "backgrounds",
            Self::Gallery => "gallery",
            Self::Sprite => "sprites",
            Self::AgentImage | Self::ConnectionImage => "entity-images",
            Self::LorebookImage => "lorebooks/images",
        }
    }
}

struct LegacyAssetMatch {
    kind: LegacyAssetKind,
    relative: PathBuf,
    tail: String,
}

fn percent_decode_path(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0usize;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) =
                (hex_nibble(bytes[index + 1]), hex_nibble(bytes[index + 2]))
            {
                output.push((hi << 4) | lo);
                index += 3;
                continue;
            }
        }
        output.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&output).into_owned()
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn strip_ascii_prefix_ci<'a>(value: &'a str, prefix: &str) -> Option<&'a str> {
    value
        .get(..prefix.len())
        .filter(|head| head.eq_ignore_ascii_case(prefix))
        .map(|_| &value[prefix.len()..])
}

fn match_legacy_asset_reference(raw: &str) -> Option<LegacyAssetMatch> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("data:")
        || lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("asset:")
        || lower.starts_with("marinara-")
        || lower.starts_with("blob:")
    {
        return None;
    }
    let without_query = trimmed.split(['?', '#']).next().unwrap_or("");
    let normalized = normalize_profile_path(without_query);
    let cleaned = normalized.trim_start_matches('/');

    const PREFIX_RULES: &[(&str, LegacyAssetKind, &str)] = &[
        ("api/avatars/file/", LegacyAssetKind::Avatar, "avatars"),
        ("avatars/file/", LegacyAssetKind::Avatar, "avatars"),
        ("avatars/", LegacyAssetKind::Avatar, "avatars"),
        (
            "api/backgrounds/file/",
            LegacyAssetKind::Background,
            "backgrounds",
        ),
        (
            "backgrounds/file/",
            LegacyAssetKind::Background,
            "backgrounds",
        ),
        ("backgrounds/", LegacyAssetKind::Background, "backgrounds"),
        ("api/gallery/file/", LegacyAssetKind::Gallery, "gallery"),
        ("gallery/file/", LegacyAssetKind::Gallery, "gallery"),
        ("gallery/", LegacyAssetKind::Gallery, "gallery"),
        ("api/sprites/file/", LegacyAssetKind::Sprite, "sprites"),
        ("sprites/file/", LegacyAssetKind::Sprite, "sprites"),
        ("sprites/", LegacyAssetKind::Sprite, "sprites"),
        (
            "api/agents/images/file/",
            LegacyAssetKind::AgentImage,
            "entity-images/agents",
        ),
        (
            "agents/images/file/",
            LegacyAssetKind::AgentImage,
            "entity-images/agents",
        ),
        (
            "agents/images/",
            LegacyAssetKind::AgentImage,
            "entity-images/agents",
        ),
        (
            "api/connections/images/file/",
            LegacyAssetKind::ConnectionImage,
            "entity-images/connections",
        ),
        (
            "connections/images/file/",
            LegacyAssetKind::ConnectionImage,
            "entity-images/connections",
        ),
        (
            "connections/images/",
            LegacyAssetKind::ConnectionImage,
            "entity-images/connections",
        ),
        (
            "api/lorebook-images/file/",
            LegacyAssetKind::LorebookImage,
            "lorebooks/images",
        ),
        (
            "lorebooks/images/file/",
            LegacyAssetKind::LorebookImage,
            "lorebooks/images",
        ),
        (
            "lorebooks/images/",
            LegacyAssetKind::LorebookImage,
            "lorebooks/images",
        ),
    ];

    for (prefix, kind, target_dir) in PREFIX_RULES {
        if let Some(rest) = strip_ascii_prefix_ci(cleaned, prefix) {
            let decoded_tail = percent_decode_path(rest);
            let tail = decoded_tail.trim_start_matches('/').to_string();
            if tail.is_empty() {
                return None;
            }
            let relative_str = format!("{target_dir}/{tail}");
            let relative = safe_profile_asset_path(&relative_str).ok()?;
            return Some(LegacyAssetMatch {
                kind: *kind,
                relative,
                tail,
            });
        }
    }
    None
}

fn resolve_regular_file_under_root(
    base_dir: &Path,
    relative: &Path,
    allowed_root_name: &str,
) -> Option<(PathBuf, u64)> {
    ensure_no_symlink_ancestors(base_dir, Path::new(allowed_root_name)).ok()?;
    ensure_no_symlink_ancestors(base_dir, relative).ok()?;
    let candidate = base_dir.join(relative);
    let metadata = fs::symlink_metadata(&candidate).ok()?;
    if is_symlink_or_reparse(&metadata) || !metadata.is_file() {
        return None;
    }
    let canonical_base = fs::canonicalize(base_dir).ok()?;
    let canonical_root = fs::canonicalize(base_dir.join(allowed_root_name)).ok()?;
    if !canonical_root.starts_with(&canonical_base) {
        return None;
    }
    let canonical_file = fs::canonicalize(&candidate).ok()?;
    if !canonical_file.starts_with(&canonical_root) {
        return None;
    }
    Some((canonical_file, metadata.len()))
}

fn resolve_staged_or_live_asset(
    state: &AppState,
    staging_root: Option<&Path>,
    relative: &Path,
    allowed_root_name: &str,
) -> Option<(PathBuf, u64)> {
    if let Some(staging) = staging_root {
        if let Some(found) = resolve_regular_file_under_root(staging, relative, allowed_root_name) {
            return Some(found);
        }
    }
    resolve_regular_file_under_root(&state.data_dir, relative, allowed_root_name)
}

fn image_mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "image/png",
    }
}

fn read_inline_data_url(path: &Path, byte_len: u64) -> Option<String> {
    if byte_len > MAX_LEGACY_INLINE_AVATAR_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if (bytes.len() as u64) > MAX_LEGACY_INLINE_AVATAR_BYTES {
        return None;
    }
    let mime = image_mime_for_path(path);
    Some(format!(
        "data:{mime};base64,{}",
        general_purpose::STANDARD.encode(bytes)
    ))
}

fn field_is_missing_or_blank(object: &Map<String, Value>, key: &str) -> bool {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .is_none_or(str::is_empty)
}

fn rewrite_legacy_asset_field(
    state: &AppState,
    staging_root: Option<&Path>,
    object: &mut Map<String, Value>,
    field: &str,
) -> bool {
    let Some(raw) = object
        .get(field)
        .and_then(Value::as_str)
        .map(str::to_string)
    else {
        return false;
    };
    let Some(matched) = match_legacy_asset_reference(&raw) else {
        return false;
    };
    let Some((source_path, byte_len)) = resolve_staged_or_live_asset(
        state,
        staging_root,
        &matched.relative,
        matched.kind.allowed_root(),
    ) else {
        return false;
    };
    let installed_path = state.data_dir.join(&matched.relative);
    let filename = matched
        .relative
        .file_name()
        .and_then(|value| value.to_str())
        .map(str::to_string);

    match matched.kind {
        LegacyAssetKind::Avatar => {
            let Some(data_url) = read_inline_data_url(&source_path, byte_len) else {
                return false;
            };
            object.insert(field.to_string(), Value::String(data_url));
            if field_is_missing_or_blank(object, "avatarFilePath") {
                object.insert(
                    "avatarFilePath".to_string(),
                    Value::String(installed_path.to_string_lossy().to_string()),
                );
            }
            if let Some(filename) = filename {
                if field_is_missing_or_blank(object, "avatarFilename") {
                    object.insert("avatarFilename".to_string(), Value::String(filename));
                }
            }
            true
        }
        LegacyAssetKind::Background => {
            let rewritten = format!(
                "marinara-background:{}",
                percent_encode_component(&matched.tail)
            );
            object.insert(field.to_string(), Value::String(rewritten));
            true
        }
        LegacyAssetKind::Gallery | LegacyAssetKind::Sprite => {
            let Some(data_url) = read_inline_data_url(&source_path, byte_len) else {
                return false;
            };
            object.insert(field.to_string(), Value::String(data_url));
            true
        }
        LegacyAssetKind::AgentImage | LegacyAssetKind::ConnectionImage => {
            let asset_url = file_path_asset_url(&installed_path);
            object.insert(field.to_string(), Value::String(asset_url));
            if field_is_missing_or_blank(object, "imageFilePath") {
                object.insert(
                    "imageFilePath".to_string(),
                    Value::String(installed_path.to_string_lossy().to_string()),
                );
            }
            if let Some(filename) = filename {
                if field_is_missing_or_blank(object, "imageFilename") {
                    object.insert("imageFilename".to_string(), Value::String(filename));
                }
            }
            true
        }
        LegacyAssetKind::LorebookImage => {
            let rewritten = format!(
                "marinara-lorebook-image:{}",
                percent_encode_component(&matched.tail)
            );
            object.insert(field.to_string(), Value::String(rewritten));
            if field_is_missing_or_blank(object, "imageFilePath") {
                object.insert(
                    "imageFilePath".to_string(),
                    Value::String(installed_path.to_string_lossy().to_string()),
                );
            }
            if let Some(filename) = filename {
                if field_is_missing_or_blank(object, "imageFilename") {
                    object.insert("imageFilename".to_string(), Value::String(filename));
                }
            }
            true
        }
    }
}

fn contains_legacy_asset_marker(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    LEGACY_ASSET_STRING_MARKERS
        .iter()
        .any(|marker| lower.contains(marker))
}

pub(super) fn normalize_legacy_profile_asset_paths(
    state: &AppState,
    staging_root: Option<&Path>,
    value: &mut Value,
) -> bool {
    match value {
        Value::Object(object) => {
            let mut changed = false;
            for field in LEGACY_ASSET_FIELDS {
                if object.contains_key(*field) {
                    changed |= rewrite_legacy_asset_field(state, staging_root, object, field);
                }
            }
            for child in object.values_mut() {
                changed |= normalize_legacy_profile_asset_paths(state, staging_root, child);
            }
            changed
        }
        Value::Array(items) => {
            let mut changed = false;
            for item in items {
                changed |= normalize_legacy_profile_asset_paths(state, staging_root, item);
            }
            changed
        }
        Value::String(raw) => {
            let trimmed = raw.trim();
            if !(trimmed.starts_with('{') || trimmed.starts_with('['))
                || !contains_legacy_asset_marker(trimmed)
            {
                return false;
            }
            let Ok(mut parsed) = serde_json::from_str::<Value>(trimmed) else {
                return false;
            };
            if normalize_legacy_profile_asset_paths(state, staging_root, &mut parsed) {
                if let Ok(serialized) = serde_json::to_string(&parsed) {
                    *raw = serialized;
                    return true;
                }
            }
            false
        }
        _ => false,
    }
}

pub(super) fn legacy_profile_gallery_asset_for_path(
    state: &AppState,
    staging_root: Option<&Path>,
    raw_path: &str,
) -> Option<LegacyGalleryAsset> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("data:")
        || lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("asset:")
        || lower.starts_with("marinara-")
        || lower.starts_with("blob:")
    {
        return None;
    }
    let without_query = trimmed.split(['?', '#']).next().unwrap_or("");
    let normalized = normalize_profile_path(without_query);
    let cleaned = normalized.trim_start_matches('/');
    let tail = strip_ascii_prefix_ci(cleaned, "api/gallery/file/")
        .or_else(|| strip_ascii_prefix_ci(cleaned, "gallery/file/"))
        .or_else(|| strip_ascii_prefix_ci(cleaned, "gallery/"))
        .or_else(|| (!cleaned.contains('/') && !cleaned.is_empty()).then_some(cleaned))?;
    let decoded_tail = percent_decode_path(tail);
    let decoded_tail = decoded_tail.trim_start_matches('/');
    if decoded_tail.is_empty() {
        return None;
    }
    let relative = safe_profile_asset_path(&format!("gallery/{decoded_tail}")).ok()?;
    let _found = resolve_staged_or_live_asset(state, staging_root, &relative, "gallery")?;
    let installed_path = state.data_dir.join(&relative);
    let filename = relative.file_name()?.to_str()?.to_string();
    Some(LegacyGalleryAsset {
        asset_url: file_path_asset_url(&installed_path),
        absolute_path: installed_path.to_string_lossy().to_string(),
        filename,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_state(label: &str) -> (TempDir, AppState) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let seq = ASSET_TX_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("dekoi-assets-unit-{label}-{nonce}-{seq}"));
        fs::create_dir_all(&dir).expect("temp dir should create");
        let state = AppState::from_data_dir(dir.clone(), Vec::new()).expect("state should init");
        (TempDir(dir), state)
    }

    struct CountingReader {
        data: Vec<u8>,
        pos: usize,
        bytes_read: usize,
        chunk_cap: usize,
    }

    impl CountingReader {
        fn new(data: Vec<u8>, chunk_cap: usize) -> Self {
            Self {
                data,
                pos: 0,
                bytes_read: 0,
                chunk_cap,
            }
        }
    }

    impl Read for CountingReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let remaining = self.data.len().saturating_sub(self.pos);
            if remaining == 0 {
                return Ok(0);
            }
            let n = remaining.min(buf.len()).min(self.chunk_cap);
            buf[..n].copy_from_slice(&self.data[self.pos..self.pos + n]);
            self.pos += n;
            self.bytes_read += n;
            Ok(n)
        }
    }

    #[test]
    fn zip_streaming_budget_enforces_declared_forged_zero_and_honest_limits() {
        // 1. Declared size exceeding per-entry limit fails before reading any bytes.
        let mut reader = CountingReader::new(vec![b'a'; 100], 64);
        let mut sink = Vec::new();
        let mut total = 0u64;
        let err = copy_bounded_zip_entry(
            &mut reader,
            &mut sink,
            "avatars/big.png",
            11,
            &mut total,
            10,
            100,
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert_eq!(reader.bytes_read, 0);
        assert!(sink.is_empty());

        // 2. Forged declared size inflating past per-entry limit: zero over-budget bytes written,
        //    never decompresses past limit + 1.
        let mut reader = CountingReader::new(vec![b'x'; 500], 64);
        let mut sink = Vec::new();
        let mut total = 0u64;
        let err = copy_bounded_zip_entry(
            &mut reader,
            &mut sink,
            "avatars/bomb.png",
            4,
            &mut total,
            10,
            100,
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(sink.len() <= 10);
        assert_eq!(sink.len(), 0); // single chunk tried to read 11 bytes and rejected before writing
        assert_eq!(reader.bytes_read, 11);

        // 3. Forged declared size inflating past aggregate budget: stops at remaining + 1,
        //    writes zero over-budget bytes.
        let mut reader = CountingReader::new(vec![b'y'; 500], 4);
        let mut sink = Vec::new();
        let mut total = 94u64; // remaining budget = 6
        let err = copy_bounded_zip_entry(
            &mut reader,
            &mut sink,
            "avatars/agg.png",
            2,
            &mut total,
            50,
            100,
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(sink.len() <= 6);
        assert_eq!(reader.bytes_read, 7);

        // 4. Zero remaining budget writes nothing and rejects non-empty payload after 1 byte.
        let mut reader = CountingReader::new(vec![b'z'; 16], 16);
        let mut sink = Vec::new();
        let mut total = 100u64;
        let err = copy_bounded_zip_entry(
            &mut reader,
            &mut sink,
            "avatars/zero.png",
            0,
            &mut total,
            50,
            100,
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(sink.is_empty());
        assert_eq!(reader.bytes_read, 1);

        // 5. Honest size within budget copies byte-identically.
        let payload = b"honest-asset-payload".to_vec();
        let mut reader = Cursor::new(payload.clone());
        let mut sink = Vec::new();
        let mut total = 10u64;
        let copied = copy_bounded_zip_entry(
            &mut reader,
            &mut sink,
            "avatars/ok.png",
            payload.len() as u64,
            &mut total,
            64,
            100,
        )
        .expect("honest copy should succeed");
        assert_eq!(copied, payload.len() as u64);
        assert_eq!(sink, payload);
        assert_eq!(total, 10 + payload.len() as u64);
    }

    #[test]
    fn inline_base64_rejects_encoded_and_decoded_oversize() {
        // Limit = 4 bytes -> max_base64_encoded_len(4) = 8 chars.
        // 12 chars of garbage (not even valid base64) must fail pre-decode as "is too large".
        let err = decode_bounded_asset_base64("!!!!!!!!!!!!", "avatars/huge.png", 4).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("is too large"));

        // 6 bytes encodes to 8 base64 chars, which passes encoded-len check for limit=4 (max 8)
        // and must be rejected on decoded byte length.
        let encoded_six = general_purpose::STANDARD.encode(b"123456");
        assert_eq!(encoded_six.len(), 8);
        let err = decode_bounded_asset_base64(&encoded_six, "avatars/six.png", 4).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("is too large"));

        // Exact limit with data URL prefix decodes cleanly.
        let encoded_four = format!(
            "data:image/png;base64,{}",
            general_purpose::STANDARD.encode(b"1234")
        );
        let decoded = decode_bounded_asset_base64(&encoded_four, "avatars/four.png", 4)
            .expect("exact limit should decode");
        assert_eq!(decoded, b"1234");
    }

    #[test]
    fn asset_transaction_rolls_back_on_rollback_and_drop() {
        let (_guard, state) = temp_state("tx-rollback");
        let existing = state.data_dir.join("avatars/keep.png");
        fs::create_dir_all(existing.parent().unwrap()).unwrap();
        fs::write(&existing, b"original-bytes").unwrap();

        // Explicit rollback after install restores overwritten file and removes new file.
        let mut tx = ProfileAssetTransaction::new(&state.data_dir).unwrap();
        let staging_dir = tx.staging_root().to_path_buf();
        let backup_dir = tx.backup_root.clone();
        fs::create_dir_all(staging_dir.join("avatars")).unwrap();
        fs::write(staging_dir.join("avatars/keep.png"), b"replacement-bytes").unwrap();
        fs::write(staging_dir.join("avatars/added.png"), b"added-bytes").unwrap();

        tx.install().unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"replacement-bytes");
        assert_eq!(
            fs::read(state.data_dir.join("avatars/added.png")).unwrap(),
            b"added-bytes"
        );

        tx.rollback().unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"original-bytes");
        assert!(!state.data_dir.join("avatars/added.png").exists());
        assert!(!staging_dir.exists());
        assert!(!backup_dir.exists());

        // Drop without commit cleans up staging/backup and rolls back installed files.
        let (drop_staging, drop_backup) = {
            let mut tx = ProfileAssetTransaction::new(&state.data_dir).unwrap();
            let s = tx.staging_root().to_path_buf();
            let b = tx.backup_root.clone();
            fs::create_dir_all(s.join("avatars")).unwrap();
            fs::write(s.join("avatars/keep.png"), b"dropped-replacement").unwrap();
            tx.install().unwrap();
            assert_eq!(fs::read(&existing).unwrap(), b"dropped-replacement");
            (s, b)
        };
        assert_eq!(fs::read(&existing).unwrap(), b"original-bytes");
        assert!(!drop_staging.exists());
        assert!(!drop_backup.exists());
    }

    #[test]
    fn legacy_path_rewriting_and_skip_vs_dotfile_rules() {
        let (_guard, state) = temp_state("legacy-paths");

        // Skip rules vs dotfile rejection.
        assert!(is_skipped_profile_asset_path(
            "avatars/.cleanup-backups/old.png"
        ));
        assert!(is_skipped_profile_asset_path(
            "game-assets/tiles/forest.png"
        ));
        assert!(!is_skipped_profile_asset_path("avatars/.secret"));
        assert!(!is_skipped_profile_asset_path("game-assets/../escape.png"));
        assert!(safe_profile_asset_path("avatars/.secret").is_err());
        assert!(safe_profile_asset_path("avatars/ok.png").is_ok());
        assert!(safe_profile_asset_path("lorebooks/images/cover.png").is_ok());

        // Legacy agent, connection, and lorebook image path rewriting from staged dir.
        let staging = state.data_dir.join(".staging-test");
        fs::create_dir_all(staging.join("entity-images/agents")).unwrap();
        fs::create_dir_all(staging.join("entity-images/connections")).unwrap();
        fs::create_dir_all(staging.join("lorebooks/images")).unwrap();
        fs::write(staging.join("entity-images/agents/bot.png"), b"agent-img").unwrap();
        fs::write(
            staging.join("entity-images/connections/conn.png"),
            b"conn-img",
        )
        .unwrap();
        fs::write(staging.join("lorebooks/images/world map.png"), b"lb-img").unwrap();

        let mut agent = json!({ "imagePath": "/api/agents/images/file/bot.png" });
        assert!(normalize_legacy_profile_asset_paths(
            &state,
            Some(&staging),
            &mut agent
        ));
        let expected_agent_path = state.data_dir.join("entity-images/agents/bot.png");
        assert_eq!(
            agent["imagePath"],
            file_path_asset_url(&expected_agent_path)
        );
        assert_eq!(
            agent["imageFilePath"],
            expected_agent_path.to_string_lossy().to_string()
        );
        assert_eq!(agent["imageFilename"], "bot.png");

        let mut connection = json!({ "imageUrl": "connections/images/conn.png?v=1" });
        assert!(normalize_legacy_profile_asset_paths(
            &state,
            Some(&staging),
            &mut connection
        ));
        let expected_conn_path = state.data_dir.join("entity-images/connections/conn.png");
        assert_eq!(
            connection["imageUrl"],
            file_path_asset_url(&expected_conn_path)
        );
        assert_eq!(connection["imageFilename"], "conn.png");

        let mut lorebook = json!({ "imagePath": "/api/lorebook-images/file/world%20map.png" });
        assert!(normalize_legacy_profile_asset_paths(
            &state,
            Some(&staging),
            &mut lorebook
        ));
        assert_eq!(
            lorebook["imagePath"],
            "marinara-lorebook-image:world%20map.png"
        );
        assert_eq!(lorebook["imageFilename"], "world map.png");
        assert_eq!(
            lorebook["imageFilePath"],
            state
                .data_dir
                .join("lorebooks/images/world map.png")
                .to_string_lossy()
                .to_string()
        );
    }

    #[test]
    fn multibyte_utf8_base64_and_invalid_inline_base64_leave_existing_assets_intact() {
        let (_guard, state) = temp_state("utf8-and-bad-b64");
        let existing = state.data_dir.join("avatars/keep.png");
        fs::create_dir_all(existing.parent().unwrap()).unwrap();
        fs::write(&existing, b"keep-original").unwrap();

        for input in ["你好", "ééé", "🦀🦀"] {
            let err = decode_bounded_asset_base64(input, "avatars/utf8.png", 1024).unwrap_err();
            assert_eq!(err.code, "invalid_input");
        }

        let manifest = json!([
            { "path": "avatars/good.png", "base64": general_purpose::STANDARD.encode(b"good") },
            { "path": "avatars/bad.png", "base64": "%%%invalid-base64%%%" }
        ]);
        let err = restore_profile_json_assets(&state, Some(&manifest), false).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert_eq!(fs::read(&existing).unwrap(), b"keep-original");
        assert!(!state.data_dir.join("avatars/good.png").exists());
    }

    #[test]
    fn zip_assets_skip_cleanup_backups_and_game_assets() {
        let (_guard, state) = temp_state("zip-skips");
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for (name, bytes) in [
                ("avatars/.cleanup-backups/old.png", &b"skip-1"[..]),
                ("game-assets/cards/hero.png", &b"skip-2"[..]),
                ("avatars/real.png", &b"real-bytes"[..]),
            ] {
                writer.start_file(name, opts).unwrap();
                writer.write_all(bytes).unwrap();
            }
            writer.finish().unwrap();
        }
        cursor.set_position(0);
        let mut archive = zip::ZipArchive::new(cursor).unwrap();
        let names = archive
            .file_names()
            .map(|n| n.unwrap().into_owned())
            .collect::<Vec<_>>();
        let manifest = json!([
            { "path": "avatars/.cleanup-backups/old.png" },
            { "path": "game-assets/cards/hero.png" },
            { "path": "avatars/real.png" }
        ]);

        let (preview_count, preview_warnings) =
            preview_profile_zip_assets(&mut archive, Some(&manifest), &names, "").unwrap();
        assert_eq!(preview_count, 1);
        assert!(preview_warnings.is_empty());

        let mut restored =
            restore_profile_zip_assets(&state, &mut archive, &names, "", Some(&manifest)).unwrap();
        assert_eq!(restored.restored(), 1);
        assert!(restored.warnings().is_empty());
        restored.install().unwrap();
        restored.commit();

        assert_eq!(
            fs::read(state.data_dir.join("avatars/real.png")).unwrap(),
            b"real-bytes"
        );
        assert!(!state
            .data_dir
            .join("avatars/.cleanup-backups/old.png")
            .exists());
        assert!(!state.data_dir.join("game-assets/cards/hero.png").exists());
    }

    #[test]
    fn transaction_rejects_dir_overwrite_rolls_back_mid_install_and_preserves_failed_backup() {
        let (_guard, state) = temp_state("tx-hardening");
        let existing_file = state.data_dir.join("avatars/a_first.png");
        let existing_dir = state.data_dir.join("avatars/z_dir");
        fs::create_dir_all(&existing_dir).unwrap();
        fs::write(&existing_file, b"original-first").unwrap();
        fs::write(existing_dir.join("nested.png"), b"keep-nested").unwrap();

        // 1. Mid-install failure when second staged file collides with an existing directory:
        //    first file must roll back to original bytes and directory must remain untouched.
        let mut tx = ProfileAssetTransaction::new(&state.data_dir).unwrap();
        let s = tx.staging_root().to_path_buf();
        fs::create_dir_all(s.join("avatars")).unwrap();
        fs::write(s.join("avatars/a_first.png"), b"new-first").unwrap();
        fs::write(s.join("avatars/z_dir"), b"file-over-dir").unwrap();

        let err = tx.install().unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert_eq!(fs::read(&existing_file).unwrap(), b"original-first");
        assert_eq!(
            fs::read(existing_dir.join("nested.png")).unwrap(),
            b"keep-nested"
        );
        drop(tx);

        // 2. Failed rollback must preserve backup_root even after Drop.
        let backup_root = {
            let mut tx = ProfileAssetTransaction::new(&state.data_dir).unwrap();
            let s = tx.staging_root().to_path_buf();
            let b = tx.backup_root.clone();
            fs::create_dir_all(s.join("avatars")).unwrap();
            fs::write(s.join("avatars/a_first.png"), b"replaced").unwrap();
            tx.install().unwrap();
            // Replace live path with a non-empty directory so rollback rename fails.
            fs::remove_file(&existing_file).unwrap();
            fs::create_dir_all(&existing_file).unwrap();
            fs::write(existing_file.join("blocker.txt"), b"block").unwrap();
            let err = tx.rollback().unwrap_err();
            assert_eq!(err.code, "profile_asset_rollback_failed");
            b
        };
        assert!(
            backup_root.join("avatars/a_first.png").is_file(),
            "backup_root must be preserved when rollback fails"
        );
        assert_eq!(
            fs::read(backup_root.join("avatars/a_first.png")).unwrap(),
            b"original-first"
        );
    }

    #[test]
    fn manifest_file_directory_conflicts_rejected_in_preview_and_restore() {
        let (_guard, state) = temp_state("manifest-conflicts");
        let b64 = general_purpose::STANDARD.encode(b"img");
        let conflict_a = json!([
            { "path": "avatars/foo", "base64": b64 },
            { "path": "avatars/foo/bar.png", "base64": b64 }
        ]);
        let conflict_b = json!([
            { "path": "avatars/Sub/bar.png", "base64": b64 },
            { "path": "avatars/sub", "base64": b64 }
        ]);

        for manifest in [&conflict_a, &conflict_b] {
            assert_eq!(
                preview_profile_json_assets(Some(manifest), false)
                    .unwrap_err()
                    .code,
                "invalid_input"
            );
            assert_eq!(
                restore_profile_json_assets(&state, Some(manifest), false)
                    .unwrap_err()
                    .code,
                "invalid_input"
            );
        }

        // Also check ZIP preview and restore reject manifest conflicts.
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let opts = zip::write::SimpleFileOptions::default();
            writer.start_file("avatars/foo", opts).unwrap();
            writer.write_all(b"a").unwrap();
            writer.finish().unwrap();
        }
        cursor.set_position(0);
        let mut archive = zip::ZipArchive::new(cursor).unwrap();
        let names = vec!["avatars/foo".to_string()];
        let zip_conflict = json!([
            { "path": "avatars/foo" },
            { "path": "avatars/foo/bar.png" }
        ]);
        assert_eq!(
            preview_profile_zip_assets(&mut archive, Some(&zip_conflict), &names, "")
                .unwrap_err()
                .code,
            "invalid_input"
        );
        assert_eq!(
            restore_profile_zip_assets(&state, &mut archive, &names, "", Some(&zip_conflict))
                .unwrap_err()
                .code,
            "invalid_input"
        );
    }

    #[test]
    fn windows_unsafe_asset_paths_are_rejected() {
        for bad in [
            "avatars/host.png:ads",
            "avatars/NUL",
            "avatars/nul.png",
            "avatars/com1.txt",
            "avatars/LPT9.webp",
            "avatars/alias.png.",
            "avatars/alias.png ",
            "avatars/bad\0.png",
            "avatars/bad\x1f.png",
            "avatars/bad?name.png",
            "avatars/bad*name.png",
            "avatars/bad<name>.png",
        ] {
            assert_eq!(
                safe_profile_asset_path(bad).unwrap_err().code,
                "invalid_input",
                "unsafe path {bad:?} should be rejected"
            );
        }
    }

    #[test]
    fn legacy_rewriting_reparses_stringified_json_and_inlines_sprites_and_gallery() {
        let (_guard, state) = temp_state("legacy-string-sprite-gallery");
        fs::create_dir_all(state.data_dir.join("sprites")).unwrap();
        fs::create_dir_all(state.data_dir.join("gallery")).unwrap();
        fs::write(state.data_dir.join("sprites/happy.png"), b"sprite-bytes").unwrap();
        fs::write(state.data_dir.join("gallery/scene.webp"), b"gallery-bytes").unwrap();

        let mut value = json!({
            "spritePath": "/api/sprites/file/happy.png",
            "nestedJson": "{\"imageUrl\":\"/api/gallery/file/scene.webp\"}"
        });

        assert!(normalize_legacy_profile_asset_paths(
            &state, None, &mut value
        ));
        assert_eq!(
            value["spritePath"],
            format!(
                "data:image/png;base64,{}",
                general_purpose::STANDARD.encode(b"sprite-bytes")
            )
        );
        let reparsed: Value = serde_json::from_str(value["nestedJson"].as_str().unwrap()).unwrap();
        assert_eq!(
            reparsed["imageUrl"],
            format!(
                "data:image/webp;base64,{}",
                general_purpose::STANDARD.encode(b"gallery-bytes")
            )
        );
    }
}
