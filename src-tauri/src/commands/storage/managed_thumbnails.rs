use super::lorebook_images;
use super::media_uploads::safe_filename;
use super::*;
use image::ImageFormat;
use marinara_security::assert_relative_safe_path;
use std::path::{Path, PathBuf};

pub(crate) const MANAGED_THUMBNAIL_SIZES: &[u32] = &[64, 128, 256, 512];
const DEFAULT_MANAGED_THUMBNAIL_SIZE: u32 = 256;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum ManagedThumbnailKind {
    Background,
    Gallery,
    Lorebook,
}

impl ManagedThumbnailKind {
    pub(crate) fn parse(value: &str) -> AppResult<Self> {
        match value {
            "background" => Ok(Self::Background),
            "gallery" => Ok(Self::Gallery),
            "lorebook" => Ok(Self::Lorebook),
            _ => Err(AppError::not_found("Managed thumbnail type was not found")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Background => "background",
            Self::Gallery => "gallery",
            Self::Lorebook => "lorebook",
        }
    }

    fn source_roots(self, state: &AppState) -> Vec<PathBuf> {
        match self {
            Self::Background => {
                let mut roots = vec![state.data_dir.join("backgrounds")];
                for default_root in &state.default_data_roots {
                    let candidate = default_root.join("backgrounds");
                    if candidate.exists() {
                        roots.push(candidate);
                    }
                }
                roots
            }
            Self::Gallery => vec![state.data_dir.join("gallery")],
            Self::Lorebook => vec![state.data_dir.join("lorebooks").join("images")],
        }
    }

    fn resolve_source(self, state: &AppState, path: &str) -> AppResult<PathBuf> {
        match self {
            Self::Background => state.background_path(path),
            Self::Gallery => Ok(state.data_dir.join("gallery").join(safe_filename(path))),
            Self::Lorebook => {
                let response = lorebook_images::lorebook_image_file_path(state, path)?;
                response
                    .get("path")
                    .and_then(Value::as_str)
                    .map(PathBuf::from)
                    .ok_or_else(|| AppError::not_found("Managed thumbnail source was not found"))
            }
        }
    }

    fn relative_cache_path(self, path: &str) -> Option<PathBuf> {
        match self {
            Self::Background => assert_relative_safe_path(&shared::decode_path(path)).ok(),
            Self::Gallery => Some(PathBuf::from(safe_filename(path))),
            Self::Lorebook => Some(PathBuf::from(safe_filename(&shared::decode_path(path)))),
        }
    }
}

pub(crate) fn managed_asset_thumbnail_file_path(
    state: &AppState,
    kind: &str,
    path: &str,
    size: Option<u32>,
) -> AppResult<Value> {
    let kind = ManagedThumbnailKind::parse(kind)?;
    let size = size.unwrap_or(DEFAULT_MANAGED_THUMBNAIL_SIZE);
    let thumbnail = managed_thumbnail_path(state, kind, path, size)?;
    Ok(json!({ "path": thumbnail.to_string_lossy() }))
}

pub(crate) fn managed_thumbnail_path(
    state: &AppState,
    kind: ManagedThumbnailKind,
    path: &str,
    size: u32,
) -> AppResult<PathBuf> {
    if !MANAGED_THUMBNAIL_SIZES.contains(&size) {
        return Err(AppError::invalid_input(
            "Unsupported managed thumbnail size",
        ));
    }

    let candidate = kind.resolve_source(state, path)?;
    let source = fs::canonicalize(&candidate).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => {
            AppError::not_found("Managed thumbnail source was not found")
        }
        _ => AppError::from(error),
    })?;
    if !source.is_file() {
        return Err(AppError::not_found(
            "Managed thumbnail source was not found",
        ));
    }

    let relative = kind
        .source_roots(state)
        .into_iter()
        .filter_map(|root| fs::canonicalize(root).ok())
        .find_map(|root| source.strip_prefix(&root).ok().map(Path::to_path_buf))
        .ok_or_else(|| {
            AppError::invalid_input("Managed thumbnail source is outside managed assets")
        })?;

    let ext = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" => {}
        "avif" => {
            return Err(AppError::invalid_input(
                "AVIF managed thumbnails are unsupported by the current image decoder",
            ));
        }
        _ => return Ok(source),
    }

    let target = thumbnail_cache_path(&state.data_dir, kind, size, &relative)?;
    if thumbnail_is_fresh(&source, &target)? {
        return Ok(target);
    }

    let decoded = image::open(&source).map_err(|error| {
        AppError::invalid_input(format!(
            "Failed to decode managed thumbnail source: {error}"
        ))
    })?;
    let thumb = decoded.thumbnail(size, size);

    let parent = target.parent().ok_or_else(|| {
        AppError::invalid_input("Managed thumbnail cache path is missing a parent directory")
    })?;
    fs::create_dir_all(parent)?;
    let filename = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| {
            AppError::invalid_input("Managed thumbnail cache path is missing a file name")
        })?;
    let temp_path = parent.join(format!(".{filename}.{}.tmp", new_id()));
    let write_result = (|| -> AppResult<()> {
        let mut file = fs::File::create(&temp_path)?;
        thumb
            .write_to(&mut file, ImageFormat::Png)
            .map_err(|error| {
                AppError::new(
                    "thumbnail_encode_error",
                    format!("Failed to encode managed thumbnail: {error}"),
                )
            })?;
        file.sync_all()?;
        drop(file);
        if let Err(rename_error) = fs::rename(&temp_path, &target) {
            if target.exists() {
                let _ = fs::remove_file(&target);
                fs::rename(&temp_path, &target)?;
            } else {
                return Err(rename_error.into());
            }
        }
        Ok(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    write_result?;
    Ok(target)
}

pub(crate) fn remove_managed_thumbnail_files(
    state: &AppState,
    kind: ManagedThumbnailKind,
    path: &str,
) {
    let Some(relative) = kind.relative_cache_path(path) else {
        return;
    };
    let Some(filename) = relative
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
    else {
        return;
    };
    for &size in MANAGED_THUMBNAIL_SIZES {
        let Ok(target) = thumbnail_cache_path(&state.data_dir, kind, size, &relative) else {
            continue;
        };
        let legacy_target = target.with_file_name(filename);
        for candidate in [target, legacy_target] {
            if let Err(error) = fs::remove_file(&candidate) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    log::warn!(
                        "failed to remove managed thumbnail {}: {error}",
                        candidate.display()
                    );
                }
            }
        }
    }
}

fn thumbnail_cache_path(
    data_dir: &Path,
    kind: ManagedThumbnailKind,
    size: u32,
    relative: &Path,
) -> AppResult<PathBuf> {
    let filename = relative
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Managed thumbnail path is missing a filename"))?;
    let mut dir = data_dir
        .join(".managed-thumbnails")
        .join(kind.as_str())
        .join(size.to_string());
    if let Some(parent) = relative.parent() {
        if !parent.as_os_str().is_empty() {
            dir = dir.join(parent);
        }
    }
    Ok(dir.join(format!("{filename}.thumb.png")))
}

fn thumbnail_is_fresh(source: &Path, target: &Path) -> AppResult<bool> {
    let source_modified = fs::metadata(source)?.modified()?;
    let Ok(target_modified) = fs::metadata(target).and_then(|metadata| metadata.modified()) else {
        return Ok(false);
    };
    Ok(target_modified >= source_modified)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::thread;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn test_state(label: &str, default_roots: Vec<PathBuf>) -> (AppState, PathBuf) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("de-koi-managed-thumbs-{label}-{nonce}"));
        if root.exists() {
            let _ = fs::remove_dir_all(&root);
        }
        let state = AppState::from_data_dir(root.join("data"), default_roots)
            .expect("test state should initialize");
        (state, root)
    }

    fn write_png(path: &Path, width: u32, height: u32, color: [u8; 4]) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent dir should create");
        }
        RgbaImage::from_pixel(width, height, Rgba(color))
            .save(path)
            .expect("png fixture should write");
    }

    #[test]
    fn generates_caches_invalidates_and_cleans_managed_thumbnails() {
        let (state, root) = test_state("lifecycle", Vec::new());
        let source = state.data_dir.join("gallery").join("scene.png");
        write_png(&source, 640, 320, [255, 0, 0, 255]);

        let first = managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "scene.png", 128)
            .expect("thumbnail should generate");
        assert!(first.is_file());
        assert_eq!(
            image::image_dimensions(&first).expect("thumbnail dims should read"),
            (128, 64)
        );
        let first_mtime = fs::metadata(&first)
            .expect("thumb meta")
            .modified()
            .expect("thumb mtime");

        // Cache hit keeps the same thumbnail file without regenerating
        let cached =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "scene.png", 128)
                .expect("cached thumbnail should return");
        assert_eq!(cached, first);
        let cached_mtime = fs::metadata(&cached)
            .expect("thumb meta")
            .modified()
            .expect("thumb mtime");
        assert_eq!(cached_mtime, first_mtime);

        // Updating source invalidates cache and regenerates with new dimensions
        thread::sleep(Duration::from_millis(50));
        write_png(&source, 320, 640, [0, 255, 0, 255]);
        let refreshed =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "scene.png", 128)
                .expect("refreshed thumbnail should generate");
        assert_eq!(
            image::image_dimensions(&refreshed).expect("refreshed dims should read"),
            (64, 128)
        );

        // Generate another size plus a legacy cache entry and verify cleanup removes all
        let thumb_256 =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "scene.png", 256)
                .expect("256 thumbnail should generate");
        assert!(thumb_256.is_file());
        let legacy_128 = first.parent().expect("thumb parent").join("scene.png");
        fs::write(&legacy_128, b"legacy-thumb").expect("legacy thumb should write");
        assert!(legacy_128.is_file());

        remove_managed_thumbnail_files(&state, ManagedThumbnailKind::Gallery, "scene.png");
        assert!(!first.exists());
        assert!(!legacy_128.exists());
        assert!(!thumb_256.exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_invalid_kind_size_and_avif_and_passes_through_svg() {
        let (state, root) = test_state("validation", Vec::new());

        let kind_err = ManagedThumbnailKind::parse("unknown")
            .expect_err("unknown thumbnail kind must be rejected");
        assert_eq!(kind_err.code, "not_found");

        let size_err =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "scene.png", 100)
                .expect_err("unsupported size must be rejected");
        assert_eq!(size_err.code, "invalid_input");

        let gallery_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&gallery_dir).expect("gallery dir should create");

        let avif = gallery_dir.join("photo.avif");
        fs::write(&avif, b"fake-avif").expect("avif fixture should write");
        let avif_err =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "photo.avif", 128)
                .expect_err("avif thumbnail must be rejected");
        assert_eq!(avif_err.code, "invalid_input");
        assert!(avif_err.message.contains("AVIF"));

        let svg = gallery_dir.join("icon.svg");
        fs::write(&svg, b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>")
            .expect("svg fixture should write");
        let passthrough =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Gallery, "icon.svg", 128)
                .expect("svg should pass through directly");
        assert_eq!(
            fs::canonicalize(&passthrough).expect("canonical passthrough"),
            fs::canonicalize(&svg).expect("canonical svg")
        );

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn supports_built_in_background_thumbnails() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("de-koi-managed-thumbs-builtin-{nonce}"));
        let default_root = root.join("defaults");
        let builtin_bg = default_root.join("backgrounds").join("forest.png");
        write_png(&builtin_bg, 512, 256, [20, 120, 40, 255]);

        let state = AppState::from_data_dir(root.join("data"), vec![default_root])
            .expect("test state should initialize");
        let result = managed_asset_thumbnail_file_path(&state, "background", "forest.png", None)
            .expect("built-in background thumbnail should generate");
        let thumb_path = PathBuf::from(result["path"].as_str().expect("path string"));
        assert!(thumb_path.is_file());
        assert_eq!(
            image::image_dimensions(&thumb_path).expect("dims should read"),
            (256, 128)
        );

        let _ = fs::remove_dir_all(root);
    }
}
