use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::imageops::FilterType;
use image::{ImageFormat, ImageReader, Limits};
use marinara_core::{new_id, now_iso, AppError, AppResult};
use marinara_security::{assert_inside_dir, assert_relative_safe_path};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::io::{Cursor, ErrorKind};
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;

pub const MANAGED_GAME_ASSET_CATEGORIES: &[&str] =
    &["music", "sfx", "ambient", "sprites", "backgrounds"];

pub const MAX_TEXT_ASSET_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_MEDIA_ASSET_BYTES: usize = 75 * 1024 * 1024;

const GENERATED_BACKGROUND_WIDTH: u32 = 1280;
const GENERATED_BACKGROUND_HEIGHT: u32 = 720;
const MAX_GENERATED_BACKGROUND_DIMENSION: u32 = 8192;
const MAX_GENERATED_BACKGROUND_PIXELS: u64 = 50_000_000;
const MAX_GENERATED_BACKGROUND_ALLOC_BYTES: u64 = 256 * 1024 * 1024;
const GENERATED_BACKGROUND_RESIZE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp"];

const RASTER_IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif"];
const SPRITE_IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"];
const AUDIO_EXTENSIONS: &[&str] = &["mp3", "ogg", "wav", "flac", "m4a", "aac", "opus", "webm"];
const TEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "json", "jsonl", "yaml", "yml", "csv", "log", "js", "ts", "tsx",
    "css", "html",
];

#[derive(Clone)]
pub struct AssetService {
    root: PathBuf,
}

type ManifestEntries = (Vec<Value>, Map<String, Value>, HashSet<String>);
type TransferPlan = (PathBuf, fs::Metadata, PathBuf, String);

impl AssetService {
    pub fn new(root: impl Into<PathBuf>) -> AppResult<Self> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        let root = fs::canonicalize(&root)?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn seed_missing_from(&self, seed_root: &Path) -> AppResult<()> {
        let meta = match fs::symlink_metadata(seed_root) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Ok(());
        }
        seed_dir_recursive(seed_root, &self.root)
    }

    pub fn absolute_path(&self, path: &str) -> AppResult<PathBuf> {
        let normalized = path.replace('\\', "/");
        let relative = assert_relative_safe_path(&normalized)?;
        let resolved = assert_inside_dir(&self.root, &relative)?;
        reject_symlink_components(&self.root, &relative)?;
        Ok(resolved)
    }

    pub fn absolute_path_string(&self, path: &str) -> AppResult<String> {
        Ok(self.absolute_path(path)?.to_string_lossy().into_owned())
    }

    pub fn list(&self, subfolder: Option<&str>) -> AppResult<Vec<Value>> {
        let dir = match subfolder.map(str::trim).filter(|value| !value.is_empty()) {
            Some(sub) => self.absolute_path(sub)?,
            None => self.root.clone(),
        };

        let dir_meta = match fs::symlink_metadata(&dir) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
            return Ok(Vec::new());
        }

        let mut entries: Vec<(bool, String, Value)> = Vec::new();
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if should_skip_entry_name(&name) {
                continue;
            }
            let entry_path = entry.path();
            let meta = match fs::symlink_metadata(&entry_path) {
                Ok(meta) => meta,
                Err(_) => continue,
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            let is_dir = meta.is_dir();
            if !is_dir && !meta.is_file() {
                continue;
            }
            let item = build_list_entry(&self.root, &entry_path, &name, &meta);
            entries.push((is_dir, name, item));
        }

        entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        Ok(entries.into_iter().map(|(_, _, item)| item).collect())
    }

    pub fn tree(&self) -> AppResult<Value> {
        let root_meta = fs::symlink_metadata(&self.root)?;
        let root_descriptions = self.read_root_meta();
        let children = self.build_tree_children(&self.root, &root_descriptions)?;

        Ok(json!({
            "name": "game-assets",
            "path": "",
            "type": "folder",
            "children": children,
            "size": 0,
            "modified": system_time_iso(root_meta.modified()),
            "absolutePath": self.root.to_string_lossy(),
        }))
    }

    pub fn manifest(&self) -> AppResult<Value> {
        let (assets, by_category, _) = self.collect_manifest_entries()?;
        Ok(json!({
            "scannedAt": now_iso(),
            "count": assets.len(),
            "root": self.root.to_string_lossy(),
            "assets": assets,
            "byCategory": by_category,
        }))
    }

    pub fn manifest_with_backgrounds(&self, backgrounds: &AssetService) -> AppResult<Value> {
        let (mut assets, mut by_category, mut seen_tags) = self.collect_manifest_entries()?;
        let mut background_files = Vec::new();
        collect_files_recursive(backgrounds.root(), &mut background_files)?;
        background_files.sort_by(|a, b| {
            relative_slash_path(backgrounds.root(), a)
                .cmp(&relative_slash_path(backgrounds.root(), b))
        });

        for file_path in background_files {
            let Some(ext_lower) = lowercase_extension(&file_path) else {
                continue;
            };
            if !RASTER_IMAGE_EXTENSIONS.contains(&ext_lower.as_str()) {
                continue;
            }
            let rel = relative_slash_path(backgrounds.root(), &file_path);
            if rel.is_empty() {
                continue;
            }
            let stem_path = strip_extension_from_rel(&rel);
            let stem_path_colon = stem_path.replace('/', ":");
            let tag = format!("backgrounds:user:{stem_path_colon}");
            if !seen_tags.insert(tag.clone()) {
                continue;
            }

            let name = file_path
                .file_stem()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default();
            let subcategory = match rel.rsplit_once('/') {
                Some((dir, _)) if !dir.is_empty() => format!("user/{dir}"),
                _ => "user".to_string(),
            };
            let entry = json!({
                "tag": tag,
                "category": "backgrounds",
                "subcategory": subcategory,
                "name": name,
                "path": format!("__user_bg__/{rel}"),
                "absolutePath": file_path.to_string_lossy(),
                "ext": format!(".{ext_lower}"),
                "managedSource": "backgrounds",
            });
            assets.push(entry.clone());
            if let Some(Value::Array(list)) = by_category.get_mut("backgrounds") {
                list.push(entry);
            }
        }

        Ok(json!({
            "scannedAt": now_iso(),
            "count": assets.len(),
            "root": self.root.to_string_lossy(),
            "backgroundRoot": backgrounds.root().to_string_lossy(),
            "assets": assets,
            "byCategory": by_category,
        }))
    }

    pub fn set_folder_description(&self, path: &str, description: &str) -> AppResult<Value> {
        let dir = self.absolute_path(path)?;
        let meta = match fs::symlink_metadata(&dir) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset folder was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !meta.is_dir() {
            return Err(AppError::invalid_input("Asset path is not a folder"));
        }

        let rel = relative_slash_path(&self.root, &dir);
        let trimmed = description.trim().to_string();
        let mut root_meta = self.read_root_meta();
        if trimmed.is_empty() {
            root_meta.remove(&rel);
        } else {
            root_meta.insert(rel.clone(), Value::String(trimmed.clone()));
        }
        self.write_root_meta(&root_meta)?;

        if !rel.is_empty() {
            clean_legacy_folder_description(&dir)?;
        }

        Ok(json!({
            "path": rel,
            "description": trimmed,
        }))
    }

    pub fn read_text(&self, path: &str) -> AppResult<String> {
        let target = self.absolute_path(path)?;
        if !is_text_asset_path(&target) {
            return Err(AppError::invalid_input(
                "Only text asset files can be edited as text",
            ));
        }

        let meta = match fs::symlink_metadata(&target) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset file was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !meta.is_file() {
            return Err(AppError::invalid_input("Asset path is not a file"));
        }
        if meta.len() > MAX_TEXT_ASSET_BYTES as u64 {
            return Err(AppError::invalid_input("Text asset is too large to read"));
        }

        let bytes = fs::read(&target)?;
        if bytes.len() > MAX_TEXT_ASSET_BYTES {
            return Err(AppError::invalid_input("Text asset is too large to read"));
        }
        String::from_utf8(bytes)
            .map_err(|_| AppError::invalid_input("Text asset must be valid UTF-8"))
    }

    pub fn write_text(&self, path: &str, content: &str) -> AppResult<()> {
        let target = self.absolute_path(path)?;
        if !is_text_asset_path(&target) {
            return Err(AppError::invalid_input(
                "Only text asset files can be edited as text",
            ));
        }
        if content.len() > MAX_TEXT_ASSET_BYTES {
            return Err(AppError::invalid_input("Text asset is too large to write"));
        }

        if let Ok(meta) = fs::symlink_metadata(&target) {
            if meta.file_type().is_symlink() {
                return Err(AppError::invalid_input("Symlinks are not allowed"));
            }
            if meta.is_dir() {
                return Err(AppError::invalid_input("Asset path is a folder"));
            }
        }

        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        assert_inside_dir(&self.root, &target)?;
        write_file_atomically(&target, content.as_bytes())
    }

    pub fn create_folder(&self, path: &str) -> AppResult<()> {
        let target = self.absolute_path(path)?;
        if target == self.root || fs::symlink_metadata(&target).is_ok() {
            return Err(AppError::conflict("Asset folder already exists"));
        }
        fs::create_dir_all(&target)?;
        Ok(())
    }

    pub fn remove_folder(&self, path: &str, recursive: bool) -> AppResult<()> {
        let target = self.absolute_path(path)?;
        let rel = relative_slash_path(&self.root, &target);
        if rel.is_empty() || target == self.root {
            return Err(AppError::invalid_input(
                "Game asset root folder cannot be deleted",
            ));
        }
        if is_top_level_managed_category(&rel) {
            return Err(AppError::invalid_input(
                "Managed game asset category folders cannot be deleted",
            ));
        }

        let meta = match fs::symlink_metadata(&target) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset folder was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !meta.is_dir() {
            return Err(AppError::invalid_input("Asset path is not a folder"));
        }

        if recursive {
            fs::remove_dir_all(&target)?;
        } else {
            fs::remove_dir(&target)?;
        }
        self.prune_root_meta_subtree(&rel)?;
        Ok(())
    }

    pub fn remove_file(&self, path: &str) -> AppResult<()> {
        let target = self.absolute_path(path)?;
        let rel = relative_slash_path(&self.root, &target);
        if rel.is_empty() || target == self.root {
            return Err(AppError::invalid_input(
                "Game asset root folder cannot be deleted",
            ));
        }
        if is_top_level_managed_category(&rel) {
            return Err(AppError::invalid_input(
                "Managed game asset category folders cannot be deleted",
            ));
        }

        let meta = match fs::symlink_metadata(&target) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset file was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !meta.is_file() {
            return Err(AppError::invalid_input("Asset path is not a file"));
        }

        fs::remove_file(&target)?;
        Ok(())
    }

    pub fn rename(&self, path: &str, new_name: &str) -> AppResult<Value> {
        if new_name.trim().is_empty() || new_name.contains('/') || new_name.contains('\\') {
            return Err(AppError::invalid_input("Invalid asset name"));
        }
        let sanitized = sanitize_filename(new_name)
            .ok_or_else(|| AppError::invalid_input("Invalid asset name"))?;

        let source = self.absolute_path(path)?;
        let old_rel = relative_slash_path(&self.root, &source);
        if old_rel.is_empty() || source == self.root {
            return Err(AppError::invalid_input(
                "Game asset root folder cannot be renamed",
            ));
        }
        if is_top_level_managed_category(&old_rel) {
            return Err(AppError::invalid_input(
                "Managed game asset category folders cannot be renamed",
            ));
        }

        let meta = match fs::symlink_metadata(&source) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }

        let parent = source
            .parent()
            .ok_or_else(|| AppError::invalid_input("Asset path has no parent directory"))?;
        let candidate = parent.join(&sanitized);
        let target = assert_inside_dir(&self.root, &candidate)?;
        if fs::symlink_metadata(&target).is_ok() {
            return Err(AppError::conflict("Asset already exists"));
        }

        let is_dir = meta.is_dir();
        fs::rename(&source, &target)?;
        let new_rel = relative_slash_path(&self.root, &target);
        if is_dir {
            self.move_root_meta_subtree(&old_rel, &new_rel)?;
        }

        Ok(json!({ "path": new_rel }))
    }

    pub fn copy_to_folder(&self, path: &str, target_folder: &str) -> AppResult<Value> {
        let (source, source_meta, dest_dir, _) =
            self.prepare_transfer(path, target_folder, false)?;
        let file_name = source
            .file_name()
            .ok_or_else(|| AppError::invalid_input("Invalid asset path"))?;
        let target = unique_target_path(&dest_dir.join(file_name), source_meta.is_dir())?;
        let target = assert_inside_dir(&self.root, &target)?;

        if source_meta.is_dir() {
            copy_dir_recursive(&source, &target)?;
        } else {
            fs::copy(&source, &target)?;
        }

        Ok(json!({ "path": relative_slash_path(&self.root, &target) }))
    }

    pub fn move_to_folder(&self, path: &str, target_folder: &str) -> AppResult<Value> {
        let (source, source_meta, dest_dir, old_rel) =
            self.prepare_transfer(path, target_folder, true)?;
        if source.parent() == Some(dest_dir.as_path()) {
            return Ok(json!({ "path": old_rel }));
        }

        let file_name = source
            .file_name()
            .ok_or_else(|| AppError::invalid_input("Invalid asset path"))?;
        let target = unique_target_path(&dest_dir.join(file_name), source_meta.is_dir())?;
        let target = assert_inside_dir(&self.root, &target)?;

        fs::rename(&source, &target)?;
        let new_rel = relative_slash_path(&self.root, &target);
        if source_meta.is_dir() {
            self.move_root_meta_subtree(&old_rel, &new_rel)?;
        }

        Ok(json!({ "path": new_rel }))
    }

    pub fn write_upload(
        &self,
        category: &str,
        subcategory: Option<&str>,
        file: &Value,
    ) -> AppResult<Value> {
        if !MANAGED_GAME_ASSET_CATEGORIES.contains(&category) {
            return Err(AppError::invalid_input("Invalid game asset category"));
        }

        let raw_name = file
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input("Uploaded file is missing a name"))?;
        let base_name = raw_name.rsplit(['/', '\\']).next().unwrap_or(raw_name);
        let sanitized_name = sanitize_filename(base_name)
            .ok_or_else(|| AppError::invalid_input("Invalid asset name"))?;

        let ext = lowercase_extension(Path::new(&sanitized_name)).unwrap_or_default();
        let is_text = !ext.is_empty() && TEXT_EXTENSIONS.contains(&ext.as_str());
        let is_allowed_media = !ext.is_empty()
            && allowed_media_extensions_for_category(category).contains(&ext.as_str());
        if !is_text && !is_allowed_media {
            return Err(AppError::invalid_input(format!(
                "Can't upload .{ext} files to {category}"
            )));
        }

        let active_subcategory = subcategory.filter(|value| !value.trim().is_empty());
        let dest_dir = match active_subcategory {
            Some(sub) => {
                let normalized_sub = sub.replace('\\', "/");
                let safe_sub = assert_relative_safe_path(&normalized_sub)?;
                let relative = PathBuf::from(category).join(safe_sub);
                let resolved = assert_inside_dir(&self.root, &relative)?;
                reject_symlink_components(&self.root, &relative)?;
                resolved
            }
            None => self.absolute_path(category)?,
        };

        let raw_base64 = file
            .get("base64")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::invalid_input("Uploaded file is missing base64 data"))?;
        let base64_payload = strip_data_url_prefix(raw_base64.trim());
        let bytes = STANDARD
            .decode(base64_payload)
            .map_err(|_| AppError::invalid_input("Invalid base64 upload payload"))?;

        let final_bytes = if is_text {
            if bytes.len() > MAX_TEXT_ASSET_BYTES {
                return Err(AppError::invalid_input("Text asset is too large to upload"));
            }
            if std::str::from_utf8(&bytes).is_err() {
                return Err(AppError::invalid_input(
                    "Text asset upload must be valid UTF-8",
                ));
            }
            bytes
        } else {
            if bytes.len() > MAX_MEDIA_ASSET_BYTES {
                return Err(AppError::invalid_input("Uploaded file is too large"));
            }
            if category == "backgrounds" && is_generated_background_subcategory(subcategory) {
                resize_generated_background(&bytes, &ext)?
            } else {
                bytes
            }
        };

        fs::create_dir_all(&dest_dir)?;
        let target = unique_target_path(&dest_dir.join(&sanitized_name), false)?;
        let target = assert_inside_dir(&self.root, &target)?;
        write_file_atomically(&target, &final_bytes)?;

        let meta = fs::symlink_metadata(&target)?;
        let stored_name = target
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or(sanitized_name);
        let item = build_list_entry(&self.root, &target, &stored_name, &meta);

        Ok(json!({
            "uploaded": true,
            "item": item,
        }))
    }

    pub fn delete_many(&self, paths: &[String]) -> Value {
        let mut succeeded = Vec::new();
        let mut failed = Vec::new();

        for path in paths {
            let result = match self.absolute_path(path) {
                Ok(resolved) => match fs::symlink_metadata(&resolved) {
                    Ok(meta) if meta.is_dir() => self.remove_folder(path, true),
                    _ => self.remove_file(path),
                },
                Err(error) => Err(error),
            };
            match result {
                Ok(()) => succeeded.push(Value::String(path.clone())),
                Err(error) => failed.push(json!({
                    "path": path,
                    "error": error.message,
                })),
            }
        }

        json!({
            "succeeded": succeeded,
            "failed": failed,
        })
    }

    pub fn copy_many(&self, paths: &[String], target_folder: &str) -> Value {
        let mut succeeded = Vec::new();
        let mut failed = Vec::new();

        for path in paths {
            match self.copy_to_folder(path, target_folder) {
                Ok(result) => {
                    let next_path = result
                        .get("path")
                        .and_then(Value::as_str)
                        .unwrap_or(path)
                        .to_string();
                    succeeded.push(Value::String(next_path));
                }
                Err(error) => failed.push(json!({
                    "path": path,
                    "error": error.message,
                })),
            }
        }

        json!({
            "succeeded": succeeded,
            "failed": failed,
            "targetFolder": target_folder,
        })
    }

    pub fn move_many(&self, paths: &[String], target_folder: &str) -> Value {
        let mut succeeded = Vec::new();
        let mut failed = Vec::new();

        for path in paths {
            match self.move_to_folder(path, target_folder) {
                Ok(result) => {
                    let next_path = result
                        .get("path")
                        .and_then(Value::as_str)
                        .unwrap_or(path)
                        .to_string();
                    succeeded.push(Value::String(next_path));
                }
                Err(error) => failed.push(json!({
                    "path": path,
                    "error": error.message,
                })),
            }
        }

        json!({
            "succeeded": succeeded,
            "failed": failed,
            "targetFolder": target_folder,
        })
    }

    pub fn file_info(&self, path: &str) -> AppResult<Value> {
        let target = self.absolute_path(path)?;
        let meta = match fs::symlink_metadata(&target) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset file was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !meta.is_file() {
            return Err(AppError::invalid_input("Asset path is not a file"));
        }

        let name = target
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default();
        let rel = relative_slash_path(&self.root, &target);
        let ext_lower = lowercase_extension(&target);
        let format_value = ext_lower
            .as_deref()
            .map(|ext| Value::String(ext.to_string()))
            .unwrap_or(Value::Null);
        let modified = system_time_iso(meta.modified());
        let created = system_time_iso(meta.created().or_else(|_| meta.modified()));

        let mut object = Map::new();
        object.insert("name".to_string(), Value::String(name));
        object.insert("path".to_string(), Value::String(rel));
        object.insert(
            "absolutePath".to_string(),
            Value::String(target.to_string_lossy().into_owned()),
        );
        object.insert("size".to_string(), Value::from(meta.len()));
        object.insert("format".to_string(), format_value);
        object.insert("modified".to_string(), Value::String(modified));
        object.insert("created".to_string(), Value::String(created));

        if ext_lower
            .as_deref()
            .is_some_and(|ext| RASTER_IMAGE_EXTENSIONS.contains(&ext))
        {
            if let Ok((width, height)) = image::image_dimensions(&target) {
                object.insert("width".to_string(), Value::from(width));
                object.insert("height".to_string(), Value::from(height));
            }
        }

        Ok(Value::Object(object))
    }

    fn prepare_transfer(
        &self,
        path: &str,
        target_folder: &str,
        is_move: bool,
    ) -> AppResult<TransferPlan> {
        let source = self.absolute_path(path)?;
        let old_rel = relative_slash_path(&self.root, &source);
        if old_rel.is_empty() || source == self.root {
            return Err(AppError::invalid_input(
                "Game asset root folder cannot be transferred",
            ));
        }
        if is_move && is_top_level_managed_category(&old_rel) {
            return Err(AppError::invalid_input(
                "Managed game asset category folders cannot be moved",
            ));
        }

        let source_meta = match fs::symlink_metadata(&source) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Asset was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if source_meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }

        let dest_dir = if target_folder.trim().is_empty() {
            self.root.clone()
        } else {
            self.absolute_path(target_folder)?
        };
        let dest_meta = match fs::symlink_metadata(&dest_dir) {
            Ok(meta) => meta,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(AppError::not_found("Target folder was not found"));
            }
            Err(error) => return Err(error.into()),
        };
        if dest_meta.file_type().is_symlink() {
            return Err(AppError::invalid_input("Symlinks are not allowed"));
        }
        if !dest_meta.is_dir() {
            return Err(AppError::invalid_input("Target path is not a folder"));
        }

        if source_meta.is_dir() && (dest_dir == source || dest_dir.starts_with(&source)) {
            return Err(AppError::invalid_input(
                "Cannot copy or move a folder into itself",
            ));
        }

        Ok((source, source_meta, dest_dir, old_rel))
    }

    fn build_tree_children(
        &self,
        dir: &Path,
        root_descriptions: &Map<String, Value>,
    ) -> AppResult<Vec<Value>> {
        let mut items: Vec<(bool, String, Value)> = Vec::new();

        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if should_skip_entry_name(&name) {
                continue;
            }
            let entry_path = entry.path();
            let meta = match fs::symlink_metadata(&entry_path) {
                Ok(meta) => meta,
                Err(_) => continue,
            };
            if meta.file_type().is_symlink() {
                continue;
            }

            let rel = relative_slash_path(&self.root, &entry_path);
            let modified = system_time_iso(meta.modified());

            if meta.is_dir() {
                let children = self.build_tree_children(&entry_path, root_descriptions)?;
                let mut node = Map::new();
                node.insert("name".to_string(), Value::String(name.clone()));
                node.insert("path".to_string(), Value::String(rel.clone()));
                node.insert("type".to_string(), Value::String("folder".to_string()));
                node.insert("children".to_string(), Value::Array(children));
                node.insert("size".to_string(), Value::from(0));
                node.insert("modified".to_string(), Value::String(modified));
                node.insert(
                    "absolutePath".to_string(),
                    Value::String(entry_path.to_string_lossy().into_owned()),
                );
                if is_top_level_managed_category(&rel) {
                    node.insert("native".to_string(), Value::Bool(true));
                }
                if let Some(description) =
                    resolve_folder_description(&rel, &entry_path, root_descriptions)
                {
                    node.insert("description".to_string(), Value::String(description));
                }
                items.push((true, name, Value::Object(node)));
            } else if meta.is_file() {
                let ext = lowercase_extension(&entry_path)
                    .map(|value| format!(".{value}"))
                    .unwrap_or_default();
                let node = json!({
                    "name": name,
                    "path": rel,
                    "type": "file",
                    "ext": ext,
                    "size": meta.len(),
                    "modified": modified,
                    "absolutePath": entry_path.to_string_lossy(),
                });
                items.push((false, name, node));
            }
        }

        items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        Ok(items.into_iter().map(|(_, _, value)| value).collect())
    }

    fn collect_manifest_entries(&self) -> AppResult<ManifestEntries> {
        let mut by_category = Map::new();
        for category in MANAGED_GAME_ASSET_CATEGORIES {
            by_category.insert((*category).to_string(), Value::Array(Vec::new()));
        }

        let mut files = Vec::new();
        collect_files_recursive(&self.root, &mut files)?;
        files.sort_by(|a, b| {
            relative_slash_path(&self.root, a).cmp(&relative_slash_path(&self.root, b))
        });

        let mut assets = Vec::new();
        let mut seen_tags = HashSet::new();

        for file_path in files {
            let rel = relative_slash_path(&self.root, &file_path);
            let segments: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
            if segments.len() < 2 {
                continue;
            }
            let category = segments[0];
            if !MANAGED_GAME_ASSET_CATEGORIES.contains(&category) {
                continue;
            }
            let Some(ext_lower) = lowercase_extension(&file_path) else {
                continue;
            };
            if !allowed_media_extensions_for_category(category).contains(&ext_lower.as_str()) {
                continue;
            }

            let name = file_path
                .file_stem()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default();
            let subcategory = if segments.len() > 2 {
                segments[1..segments.len() - 1].join("/")
            } else {
                String::new()
            };
            let stem_path = strip_extension_from_rel(&rel);
            let tag = build_manifest_tag(category, &segments, &name, &stem_path);
            seen_tags.insert(tag.clone());

            let entry = json!({
                "tag": tag,
                "category": category,
                "subcategory": subcategory,
                "name": name,
                "path": rel,
                "absolutePath": file_path.to_string_lossy(),
                "ext": format!(".{ext_lower}"),
            });
            assets.push(entry.clone());
            if let Some(Value::Array(list)) = by_category.get_mut(category) {
                list.push(entry);
            }
        }

        Ok((assets, by_category, seen_tags))
    }

    fn root_meta_path(&self) -> PathBuf {
        self.root.join("meta.json")
    }

    fn read_root_meta(&self) -> Map<String, Value> {
        let meta_path = self.root_meta_path();
        let Ok(meta) = fs::symlink_metadata(&meta_path) else {
            return Map::new();
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Map::new();
        }
        let Ok(raw) = fs::read_to_string(&meta_path) else {
            return Map::new();
        };
        match serde_json::from_str::<Value>(&raw) {
            Ok(Value::Object(map)) => map,
            _ => Map::new(),
        }
    }

    fn write_root_meta(&self, map: &Map<String, Value>) -> AppResult<()> {
        let meta_path = self.root_meta_path();
        if map.is_empty() {
            if let Ok(meta) = fs::symlink_metadata(&meta_path) {
                if !meta.file_type().is_symlink() && meta.is_file() {
                    fs::remove_file(&meta_path)?;
                }
            }
            return Ok(());
        }
        let bytes = serde_json::to_vec_pretty(&Value::Object(map.clone()))?;
        write_file_atomically(&meta_path, &bytes)
    }

    fn prune_root_meta_subtree(&self, rel: &str) -> AppResult<()> {
        let mut map = self.read_root_meta();
        if map.is_empty() {
            return Ok(());
        }
        let prefix = format!("{rel}/");
        let before = map.len();
        map.retain(|key, _| key != rel && !key.starts_with(&prefix));
        if map.len() != before {
            self.write_root_meta(&map)?;
        }
        Ok(())
    }

    fn move_root_meta_subtree(&self, old_rel: &str, new_rel: &str) -> AppResult<()> {
        let map = self.read_root_meta();
        if map.is_empty() {
            return Ok(());
        }
        let old_prefix = format!("{old_rel}/");
        let mut changed = false;
        let mut next = Map::new();

        for (key, value) in map {
            if key == old_rel {
                next.insert(new_rel.to_string(), value);
                changed = true;
            } else if let Some(suffix) = key.strip_prefix(&old_prefix) {
                next.insert(format!("{new_rel}/{suffix}"), value);
                changed = true;
            } else {
                next.insert(key, value);
            }
        }

        if changed {
            self.write_root_meta(&next)?;
        }
        Ok(())
    }
}

fn should_skip_entry_name(name: &str) -> bool {
    name.starts_with('.') || name == "manifest.json" || name == "meta.json"
}

fn is_top_level_managed_category(rel: &str) -> bool {
    !rel.contains('/') && MANAGED_GAME_ASSET_CATEGORIES.contains(&rel)
}

fn allowed_media_extensions_for_category(category: &str) -> &'static [&'static str] {
    match category {
        "music" | "sfx" | "ambient" => AUDIO_EXTENSIONS,
        "sprites" => SPRITE_IMAGE_EXTENSIONS,
        "backgrounds" => RASTER_IMAGE_EXTENSIONS,
        _ => &[],
    }
}

fn is_text_asset_path(path: &Path) -> bool {
    lowercase_extension(path)
        .as_deref()
        .is_some_and(|ext| TEXT_EXTENSIONS.contains(&ext))
}

fn lowercase_extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .filter(|ext| !ext.is_empty())
}

fn relative_slash_path(root: &Path, path: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.components()
        .filter_map(|component| match component {
            Component::Normal(segment) => Some(segment.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn strip_extension_from_rel(rel: &str) -> String {
    match rel.rsplit_once('.') {
        Some((stem, _)) => {
            if let Some(last_slash) = rel.rfind('/') {
                if stem.len() > last_slash + 1 {
                    return stem.to_string();
                }
            } else if !stem.is_empty() {
                return stem.to_string();
            }
            rel.to_string()
        }
        None => rel.to_string(),
    }
}

fn build_manifest_tag(category: &str, segments: &[&str], name: &str, stem_path: &str) -> String {
    if category == "music" && segments.len() == 3 {
        let state = segments[1];
        let intensity = match state {
            "exploration" => Some("tense"),
            "dialogue" => Some("calm"),
            "combat" => Some("intense"),
            "travel_rest" => Some("calm"),
            _ => None,
        };
        if let Some(intensity) = intensity {
            return format!("music:{state}:custom:{intensity}:{name}");
        }
    }
    stem_path.replace('/', ":")
}

fn system_time_iso(time: Result<SystemTime, std::io::Error>) -> String {
    time.ok()
        .map(|value| chrono::DateTime::<chrono::Utc>::from(value).to_rfc3339())
        .unwrap_or_else(now_iso)
}

fn build_list_entry(root: &Path, entry_path: &Path, name: &str, meta: &fs::Metadata) -> Value {
    let is_dir = meta.is_dir();
    let ext = if is_dir {
        String::new()
    } else {
        lowercase_extension(entry_path)
            .map(|value| format!(".{value}"))
            .unwrap_or_default()
    };
    let size = if is_dir { 0 } else { meta.len() };
    json!({
        "path": relative_slash_path(root, entry_path),
        "absolutePath": entry_path.to_string_lossy(),
        "name": name,
        "type": if is_dir { "folder" } else { "file" },
        "isDirectory": is_dir,
        "ext": ext,
        "size": size,
        "modified": system_time_iso(meta.modified()),
    })
}

fn reject_symlink_components(root: &Path, relative: &Path) -> AppResult<()> {
    let mut current = root.to_path_buf();
    for component in relative.components() {
        if let Component::Normal(segment) = component {
            current.push(segment);
            match fs::symlink_metadata(&current) {
                Ok(meta) if meta.file_type().is_symlink() => {
                    return Err(AppError::invalid_input("Symlinks are not allowed"));
                }
                Ok(_) => {}
                Err(error) if error.kind() == ErrorKind::NotFound => break,
                Err(error) => return Err(error.into()),
            }
        }
    }
    Ok(())
}

fn seed_dir_recursive(src: &Path, dst: &Path) -> AppResult<()> {
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let meta = match fs::symlink_metadata(&src_path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let dst_path = dst.join(entry.file_name());
        if meta.is_dir() {
            match fs::symlink_metadata(&dst_path) {
                Ok(dst_meta) => {
                    if dst_meta.file_type().is_symlink() || !dst_meta.is_dir() {
                        continue;
                    }
                }
                Err(error) if error.kind() == ErrorKind::NotFound => {
                    fs::create_dir_all(&dst_path)?;
                }
                Err(error) => return Err(error.into()),
            }
            seed_dir_recursive(&src_path, &dst_path)?;
        } else if meta.is_file() && fs::symlink_metadata(&dst_path).is_err() {
            if let Some(parent) = dst_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> AppResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let meta = match fs::symlink_metadata(&src_path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let dst_path = dst.join(entry.file_name());
        if meta.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if meta.is_file() {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn collect_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) -> AppResult<()> {
    let dir_meta = match fs::symlink_metadata(dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
        return Ok(());
    }

    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if should_skip_entry_name(&name) {
            continue;
        }
        let entry_path = entry.path();
        let meta = match fs::symlink_metadata(&entry_path) {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            collect_files_recursive(&entry_path, out)?;
        } else if meta.is_file() {
            out.push(entry_path);
        }
    }
    Ok(())
}

fn resolve_folder_description(
    rel: &str,
    dir: &Path,
    root_descriptions: &Map<String, Value>,
) -> Option<String> {
    if let Some(description) = root_descriptions
        .get(rel)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Some(description.to_string());
    }
    read_legacy_folder_description(dir)
}

fn read_legacy_folder_description(dir: &Path) -> Option<String> {
    let meta_path = dir.join("meta.json");
    let meta = fs::symlink_metadata(&meta_path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    let raw = fs::read_to_string(&meta_path).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    value
        .get("description")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn clean_legacy_folder_description(dir: &Path) -> AppResult<()> {
    let legacy_path = dir.join("meta.json");
    let meta = match fs::symlink_metadata(&legacy_path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Ok(());
    }
    let Ok(raw) = fs::read_to_string(&legacy_path) else {
        return Ok(());
    };
    let Ok(Value::Object(mut map)) = serde_json::from_str::<Value>(&raw) else {
        return Ok(());
    };
    if map.remove("description").is_none() {
        return Ok(());
    }
    if map.is_empty() {
        fs::remove_file(&legacy_path)?;
    } else {
        let bytes = serde_json::to_vec_pretty(&Value::Object(map))?;
        write_file_atomically(&legacy_path, &bytes)?;
    }
    Ok(())
}

fn sanitize_filename(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return None;
    }
    let cleaned: String = trimmed
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | ' ') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').trim();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return None;
    }
    Some(cleaned.to_string())
}

fn unique_target_path(candidate: &Path, is_dir: bool) -> AppResult<PathBuf> {
    if fs::symlink_metadata(candidate).is_err() {
        return Ok(candidate.to_path_buf());
    }

    let parent = candidate
        .parent()
        .ok_or_else(|| AppError::invalid_input("Asset path has no parent directory"))?;
    let file_name = candidate
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| AppError::invalid_input("Invalid asset name"))?;

    let (stem, ext) = if is_dir {
        (file_name, None)
    } else {
        match (
            candidate.file_stem().and_then(|value| value.to_str()),
            candidate.extension().and_then(|value| value.to_str()),
        ) {
            (Some(stem), Some(ext)) if !stem.is_empty() && !ext.is_empty() => (stem, Some(ext)),
            _ => (file_name, None),
        }
    };

    for index in 1..=9999 {
        let next_name = match ext {
            Some(ext) => format!("{stem}-{index}.{ext}"),
            None => format!("{stem}-{index}"),
        };
        let next_path = parent.join(next_name);
        if fs::symlink_metadata(&next_path).is_err() {
            return Ok(next_path);
        }
    }

    Err(AppError::conflict("Could not allocate unique asset path"))
}

fn strip_data_url_prefix(value: &str) -> &str {
    if value
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("data:"))
    {
        if let Some((_, payload)) = value.split_once(',') {
            return payload;
        }
    }
    value
}

fn is_generated_background_subcategory(subcategory: Option<&str>) -> bool {
    subcategory.is_some_and(|sub| sub.split(['/', '\\']).any(|segment| segment == "generated"))
}

fn resize_generated_background(bytes: &[u8], ext: &str) -> AppResult<Vec<u8>> {
    if !GENERATED_BACKGROUND_RESIZE_EXTENSIONS.contains(&ext) {
        return Err(AppError::invalid_input(
            "Generated background uploads support PNG, JPEG, and WebP",
        ));
    }

    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| {
            AppError::invalid_input("Generated background uploads support PNG, JPEG, and WebP")
        })?;
    let detected_format = reader.format().ok_or_else(|| {
        AppError::invalid_input("Generated background uploads support PNG, JPEG, and WebP")
    })?;
    if !matches!(
        detected_format,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
    ) {
        return Err(AppError::invalid_input(
            "Generated background uploads support PNG, JPEG, and WebP",
        ));
    }

    let (width, height) = reader.into_dimensions().map_err(|_| {
        AppError::invalid_input("Generated background uploads support PNG, JPEG, and WebP")
    })?;
    let pixels = u64::from(width) * u64::from(height);
    if width == 0
        || height == 0
        || width > MAX_GENERATED_BACKGROUND_DIMENSION
        || height > MAX_GENERATED_BACKGROUND_DIMENSION
        || pixels > MAX_GENERATED_BACKGROUND_PIXELS
    {
        return Err(AppError::invalid_input(
            "Generated background dimensions are too large",
        ));
    }

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_GENERATED_BACKGROUND_DIMENSION);
    limits.max_image_height = Some(MAX_GENERATED_BACKGROUND_DIMENSION);
    limits.max_alloc = Some(MAX_GENERATED_BACKGROUND_ALLOC_BYTES);

    let mut decode_reader = ImageReader::with_format(Cursor::new(bytes), detected_format);
    decode_reader.limits(limits);
    let decoded = decode_reader.decode().map_err(|error| {
        AppError::invalid_input(format!("Could not decode generated background: {error}"))
    })?;

    let resized = decoded.resize_to_fill(
        GENERATED_BACKGROUND_WIDTH,
        GENERATED_BACKGROUND_HEIGHT,
        FilterType::Lanczos3,
    );

    let output_format = match ext {
        "png" => ImageFormat::Png,
        "jpg" | "jpeg" => ImageFormat::Jpeg,
        "webp" => ImageFormat::WebP,
        _ => {
            return Err(AppError::invalid_input(
                "Generated background uploads support PNG, JPEG, and WebP",
            ));
        }
    };

    let mut encoded = Vec::new();
    match output_format {
        ImageFormat::Jpeg => {
            resized
                .to_rgb8()
                .write_to(&mut Cursor::new(&mut encoded), ImageFormat::Jpeg)
                .map_err(|error| {
                    AppError::invalid_input(format!(
                        "Could not encode generated background: {error}"
                    ))
                })?;
        }
        ImageFormat::Png | ImageFormat::WebP => {
            resized
                .write_to(&mut Cursor::new(&mut encoded), output_format)
                .map_err(|error| {
                    AppError::invalid_input(format!(
                        "Could not encode generated background: {error}"
                    ))
                })?;
        }
        _ => unreachable!(),
    }

    Ok(encoded)
}

fn write_file_atomically(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::invalid_input("Asset path is missing a parent directory"))?;
    fs::create_dir_all(parent)?;
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| AppError::invalid_input("Asset path is missing a file name"))?;
    let tmp = parent.join(format!(".{filename}.tmp-{}", new_id()));
    let write_result = (|| -> AppResult<()> {
        fs::write(&tmp, bytes)?;
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&tmp)?
            .sync_all()?;
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    write_result
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgb, RgbImage};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir().join(format!("marinara-assets-{label}-{}", new_id()));
            fs::create_dir_all(&path).expect("create temp dir");
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn encode_image_bytes(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(width, height, Rgb([24, 96, 180])));
        let mut bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut bytes), format)
            .expect("encode test image");
        bytes
    }

    fn png_crc32(data: &[u8]) -> u32 {
        let mut crc = 0xffff_ffff_u32;
        for &byte in data {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                if (crc & 1) != 0 {
                    crc = (crc >> 1) ^ 0xedb8_8320;
                } else {
                    crc >>= 1;
                }
            }
        }
        !crc
    }

    fn png_with_declared_dimensions(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = encode_image_bytes(4, 4, ImageFormat::Png);
        // PNG IHDR width is at bytes 16..20, height at bytes 20..24, CRC32 over 12..29 at 29..33.
        bytes[16..20].copy_from_slice(&width.to_be_bytes());
        bytes[20..24].copy_from_slice(&height.to_be_bytes());
        let crc = png_crc32(&bytes[12..29]);
        bytes[29..33].copy_from_slice(&crc.to_be_bytes());
        bytes
    }

    fn try_create_file_symlink(original: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(original, link).is_ok()
        }
        #[cfg(windows)]
        {
            match std::os::windows::fs::symlink_file(original, link) {
                Ok(()) => true,
                Err(error)
                    if error.kind() == ErrorKind::PermissionDenied
                        || error.raw_os_error() == Some(1314) =>
                {
                    false
                }
                Err(error) => panic!("unexpected symlink_file error: {error}"),
            }
        }
    }

    fn try_create_dir_symlink(original: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(original, link).is_ok()
        }
        #[cfg(windows)]
        {
            match std::os::windows::fs::symlink_dir(original, link) {
                Ok(()) => true,
                Err(error)
                    if error.kind() == ErrorKind::PermissionDenied
                        || error.raw_os_error() == Some(1314) =>
                {
                    false
                }
                Err(error) => panic!("unexpected symlink_dir error: {error}"),
            }
        }
    }

    #[test]
    fn text_and_media_uploads_enforce_extensions_utf8_and_limits() {
        let dir = TempDir::new("uploads");
        let service = AssetService::new(&dir.0).expect("init service");

        // Invalid category rejected.
        let err = service
            .write_upload(
                "invalid",
                None,
                &json!({ "name": "note.txt", "base64": STANDARD.encode("hi") }),
            )
            .expect_err("invalid category");
        assert_eq!(err.message, "Invalid game asset category");

        // Disallowed extension rejected with exact message.
        let err = service
            .write_upload(
                "music",
                None,
                &json!({ "name": "photo.png", "base64": STANDARD.encode(b"data") }),
            )
            .expect_err("png not allowed in music");
        assert_eq!(err.message, "Can't upload .png files to music");

        // Valid text upload allowed in any managed category.
        let res = service
            .write_upload(
                "music",
                Some("notes"),
                &json!({ "name": "credits.md", "base64": STANDARD.encode("# Credits\n") }),
            )
            .expect("text upload");
        assert_eq!(res["uploaded"], true);
        assert_eq!(res["item"]["path"], "music/notes/credits.md");
        assert_eq!(
            service
                .read_text("music/notes/credits.md")
                .expect("read uploaded text"),
            "# Credits\n"
        );

        // Duplicate filename allocates unique -1 suffix.
        let dup = service
            .write_upload(
                "music",
                Some("notes"),
                &json!({ "name": "credits.md", "base64": STANDARD.encode("v2") }),
            )
            .expect("duplicate upload");
        assert_eq!(dup["item"]["path"], "music/notes/credits-1.md");

        // Invalid UTF-8 rejected for text uploads.
        let err = service
            .write_upload(
                "music",
                None,
                &json!({ "name": "bad.txt", "base64": STANDARD.encode([0xff_u8, 0xfe_u8]) }),
            )
            .expect_err("invalid utf8");
        assert_eq!(err.message, "Text asset upload must be valid UTF-8");

        // Oversized text upload rejected.
        let oversized_text = vec![b'a'; MAX_TEXT_ASSET_BYTES + 1];
        let err = service
            .write_upload(
                "sfx",
                None,
                &json!({ "name": "huge.txt", "base64": STANDARD.encode(&oversized_text) }),
            )
            .expect_err("oversized text");
        assert_eq!(err.message, "Text asset is too large to upload");

        // Valid media uploads (SVG allowed in sprites, audio in music).
        let svg = service
            .write_upload(
                "sprites",
                Some("icons"),
                &json!({ "name": "star.svg", "base64": STANDARD.encode("<svg></svg>") }),
            )
            .expect("svg sprite upload");
        assert_eq!(svg["item"]["path"], "sprites/icons/star.svg");

        let audio = service
            .write_upload(
                "music",
                Some("exploration"),
                &json!({ "name": "forest.mp3", "base64": STANDARD.encode(b"ID3fake") }),
            )
            .expect("mp3 upload");
        assert_eq!(audio["item"]["path"], "music/exploration/forest.mp3");

        // Non-text file cannot be read or written via text APIs.
        let err = service
            .read_text("music/exploration/forest.mp3")
            .expect_err("non-text read rejected");
        assert_eq!(err.message, "Only text asset files can be edited as text");

        let err = service
            .write_text("music/exploration/forest.mp3", "nope")
            .expect_err("non-text write rejected");
        assert_eq!(err.message, "Only text asset files can be edited as text");

        // Oversized write_text rejected.
        let big_str = "x".repeat(MAX_TEXT_ASSET_BYTES + 1);
        let err = service
            .write_text("music/notes/big.txt", &big_str)
            .expect_err("oversized write_text");
        assert_eq!(err.message, "Text asset is too large to write");

        // Oversized read_text rejected.
        fs::write(
            service.root().join("music/notes/too-big.txt"),
            vec![b'a'; MAX_TEXT_ASSET_BYTES + 1],
        )
        .expect("write oversized file");
        let err = service
            .read_text("music/notes/too-big.txt")
            .expect_err("oversized read_text");
        assert_eq!(err.message, "Text asset is too large to read");
    }

    #[test]
    fn generated_background_upload_cover_resizes_and_enforces_bounds_and_formats() {
        let dir = TempDir::new("gen-bg");
        let service = AssetService::new(&dir.0).expect("init service");

        // PNG, JPEG, and WebP uploaded to generated subcategory are cover-resized to 1280x720.
        for (name, format) in [
            ("vista.png", ImageFormat::Png),
            ("sunset.jpg", ImageFormat::Jpeg),
            ("forest.webp", ImageFormat::WebP),
        ] {
            let raw = encode_image_bytes(640, 480, format);
            let res = service
                .write_upload(
                    "backgrounds",
                    Some("generated"),
                    &json!({ "name": name, "base64": STANDARD.encode(&raw) }),
                )
                .unwrap_or_else(|e| panic!("upload {name} failed: {e}"));
            let rel = res["item"]["path"].as_str().expect("path string");
            let info = service.file_info(rel).expect("file_info");
            assert_eq!(info["width"], 1280, "width for {name}");
            assert_eq!(info["height"], 720, "height for {name}");
        }

        // Nested generated segment also triggers cover-resize.
        let nested_raw = encode_image_bytes(200, 300, ImageFormat::Png);
        let nested_res = service
            .write_upload(
                "backgrounds",
                Some("chapter1/generated/night"),
                &json!({ "name": "moon.png", "base64": STANDARD.encode(&nested_raw) }),
            )
            .expect("nested generated upload");
        let nested_info = service
            .file_info(nested_res["item"]["path"].as_str().expect("path"))
            .expect("nested info");
        assert_eq!(nested_info["width"], 1280);
        assert_eq!(nested_info["height"], 720);

        // Whitespace-padded " generated " segment must NOT match exact "generated" segment.
        let unresized_raw = encode_image_bytes(320, 200, ImageFormat::Png);
        let padded_res = service
            .write_upload(
                "backgrounds",
                Some(" generated "),
                &json!({ "name": "keep.png", "base64": STANDARD.encode(&unresized_raw) }),
            )
            .expect("padded subcategory upload");
        let padded_info = service
            .file_info(padded_res["item"]["path"].as_str().expect("path"))
            .expect("padded info");
        assert_eq!(padded_info["width"], 320);
        assert_eq!(padded_info["height"], 200);

        // Unsupported format (.gif) in generated subcategory is rejected.
        let err = service
            .write_upload(
                "backgrounds",
                Some("generated"),
                &json!({ "name": "anim.gif", "base64": STANDARD.encode(b"GIF89a") }),
            )
            .expect_err("gif rejected for generated background");
        assert_eq!(
            err.message,
            "Generated background uploads support PNG, JPEG, and WebP"
        );

        // Corrupt bytes pretending to be PNG in generated subcategory rejected.
        let err = service
            .write_upload(
                "backgrounds",
                Some("generated"),
                &json!({ "name": "fake.png", "base64": STANDARD.encode(b"not an image") }),
            )
            .expect_err("corrupt png rejected");
        assert_eq!(
            err.message,
            "Generated background uploads support PNG, JPEG, and WebP"
        );

        // Header dimension > 8192 rejected before decoding pixels.
        let too_wide = png_with_declared_dimensions(8193, 100);
        let err = service
            .write_upload(
                "backgrounds",
                Some("generated"),
                &json!({ "name": "wide.png", "base64": STANDARD.encode(&too_wide) }),
            )
            .expect_err("width > 8192 rejected");
        assert_eq!(err.message, "Generated background dimensions are too large");

        // Header pixel count > 50_000_000 (e.g. 8000x7000 = 56M) rejected before decoding.
        let too_many_pixels = png_with_declared_dimensions(8000, 7000);
        let err = service
            .write_upload(
                "backgrounds",
                Some("generated"),
                &json!({ "name": "dense.png", "base64": STANDARD.encode(&too_many_pixels) }),
            )
            .expect_err("pixels > 50M rejected");
        assert_eq!(err.message, "Generated background dimensions are too large");

        // Unsafe subcategory traversal is rejected BEFORE image decoding (even with garbage payload).
        let err = service
            .write_upload(
                "backgrounds",
                Some("../escape/generated"),
                &json!({ "name": "bad.png", "base64": "!!!not-base64!!!" }),
            )
            .expect_err("traversal rejected before decode");
        assert_eq!(err.message, "Path escapes are not allowed here");
    }

    #[test]
    fn symlink_escapes_and_hidden_files_are_rejected_or_skipped() {
        let sandbox = TempDir::new("symlink");
        let root_dir = sandbox.0.join("assets");
        let outside_dir = sandbox.0.join("outside");
        fs::create_dir_all(&outside_dir).expect("create outside dir");
        let secret_file = outside_dir.join("secret.txt");
        fs::write(&secret_file, "top-secret").expect("write secret");

        let service = AssetService::new(&root_dir).expect("init service");
        service
            .create_folder("music/sub")
            .expect("create music/sub");

        // Path traversal rejected.
        assert!(service.absolute_path("../outside/secret.txt").is_err());
        assert!(service.absolute_path("..\\outside\\secret.txt").is_err());
        assert!(service.absolute_path("/etc/passwd").is_err());

        // Dotfiles, manifest.json, and meta.json are skipped in list() and tree().
        fs::write(service.root().join("music/.hidden.mp3"), b"x").expect("dotfile");
        fs::write(service.root().join("music/manifest.json"), b"{}").expect("manifest");
        fs::write(service.root().join("music/meta.json"), b"{}").expect("meta");
        fs::write(service.root().join("music/real.mp3"), b"audio").expect("real");

        let listed = service.list(Some("music")).expect("list music");
        let names: Vec<&str> = listed
            .iter()
            .filter_map(|item| item["name"].as_str())
            .collect();
        assert_eq!(names, vec!["sub", "real.mp3"]);

        // Symlink tests (executed whenever OS permissions permit symlink creation).
        let file_link = service.root().join("music/escape.txt");
        if try_create_file_symlink(&secret_file, &file_link) {
            assert!(service.absolute_path("music/escape.txt").is_err());
            assert!(service.read_text("music/escape.txt").is_err());
            assert!(service.remove_file("music/escape.txt").is_err());
            let listed_after = service.list(Some("music")).expect("list skips symlink");
            assert!(listed_after.iter().all(|item| item["name"] != "escape.txt"));
        }

        let dir_link = service.root().join("backgrounds_link");
        if try_create_dir_symlink(&outside_dir, &dir_link) {
            assert!(service
                .absolute_path("backgrounds_link/secret.txt")
                .is_err());
            let tree = service.tree().expect("tree skips symlink dir");
            let children = tree["children"].as_array().expect("tree children");
            assert!(children
                .iter()
                .all(|node| node["name"] != "backgrounds_link"));
        }

        // seed_missing_from copies missing files, preserves existing, skips symlinks.
        let seed_dir = sandbox.0.join("seed");
        fs::create_dir_all(seed_dir.join("music")).expect("create seed music");
        fs::write(seed_dir.join("music/real.mp3"), b"overwrite-attempt").expect("seed existing");
        fs::write(seed_dir.join("music/seeded.mp3"), b"new-audio").expect("seed new");
        let seed_link = seed_dir.join("music/linked.txt");
        let created_seed_link = try_create_file_symlink(&secret_file, &seed_link);

        service
            .seed_missing_from(&seed_dir)
            .expect("seed missing files");
        assert_eq!(
            fs::read(service.root().join("music/real.mp3")).expect("read existing"),
            b"audio"
        );
        assert_eq!(
            fs::read(service.root().join("music/seeded.mp3")).expect("read seeded"),
            b"new-audio"
        );
        if created_seed_link {
            assert!(fs::symlink_metadata(service.root().join("music/linked.txt")).is_err());
        }
    }

    #[test]
    fn folder_metadata_crud_rename_move_delete_and_legacy_cleanup() {
        let dir = TempDir::new("folder-meta");
        let service = AssetService::new(&dir.0).expect("init service");
        service
            .create_folder("music/tavern/night")
            .expect("create nested");
        service
            .create_folder("music/archive")
            .expect("create archive");

        // Conflict when creating existing folder.
        let err = service
            .create_folder("music/tavern")
            .expect_err("duplicate folder");
        assert_eq!(err.code, "conflict");
        assert_eq!(err.message, "Asset folder already exists");

        // Legacy per-folder meta.json is read as fallback in tree().
        fs::write(
            service.root().join("music/tavern/meta.json"),
            r#"{"description":"Old tavern vibe","keepMe":true}"#,
        )
        .expect("write legacy meta");
        let tree = service.tree().expect("tree with legacy");
        let music_node = tree["children"]
            .as_array()
            .expect("children")
            .iter()
            .find(|n| n["name"] == "music")
            .expect("music node");
        assert_eq!(music_node["native"], true);
        let tavern_node = music_node["children"]
            .as_array()
            .expect("music children")
            .iter()
            .find(|n| n["name"] == "tavern")
            .expect("tavern node");
        assert_eq!(tavern_node["description"], "Old tavern vibe");

        // set_folder_description stores in root meta.json and removes legacy "description" key only.
        let updated = service
            .set_folder_description("music/tavern", "  Cozy fireplace tracks  ")
            .expect("set description");
        assert_eq!(updated["path"], "music/tavern");
        assert_eq!(updated["description"], "Cozy fireplace tracks");

        service
            .set_folder_description("music/tavern/night", "Late night")
            .expect("set child description");

        let legacy_after: Value = serde_json::from_str(
            &fs::read_to_string(service.root().join("music/tavern/meta.json")).expect("legacy"),
        )
        .expect("parse legacy");
        assert!(legacy_after.get("description").is_none());
        assert_eq!(legacy_after["keepMe"], true);

        // Renaming folder moves root meta.json subtree.
        let err = service
            .rename("music/tavern", "bad/name")
            .expect_err("slash rejected");
        assert_eq!(err.message, "Invalid asset name");

        let renamed = service
            .rename("music/tavern", "inn")
            .expect("rename tavern -> inn");
        assert_eq!(renamed["path"], "music/inn");

        let root_meta: Value = serde_json::from_str(
            &fs::read_to_string(service.root().join("meta.json")).expect("root meta"),
        )
        .expect("parse root meta");
        assert!(root_meta.get("music/tavern").is_none());
        assert_eq!(root_meta["music/inn"], "Cozy fireplace tracks");
        assert_eq!(root_meta["music/inn/night"], "Late night");

        // Moving folder into itself or subfolder is rejected.
        assert!(service.move_to_folder("music/inn", "music/inn").is_err());
        assert!(service
            .move_to_folder("music/inn", "music/inn/night")
            .is_err());
        assert!(service
            .copy_to_folder("music/inn", "music/inn/night")
            .is_err());

        // Moving folder updates root meta.json subtree.
        let moved = service
            .move_to_folder("music/inn", "music/archive")
            .expect("move inn -> archive");
        assert_eq!(moved["path"], "music/archive/inn");

        let root_meta_moved: Value = serde_json::from_str(
            &fs::read_to_string(service.root().join("meta.json")).expect("root meta"),
        )
        .expect("parse root meta");
        assert_eq!(
            root_meta_moved["music/archive/inn"],
            "Cozy fireplace tracks"
        );
        assert_eq!(root_meta_moved["music/archive/inn/night"], "Late night");

        // Root and managed category folders cannot be deleted.
        let err = service.remove_folder("", true).expect_err("root protected");
        assert_eq!(err.message, "Game asset root folder cannot be deleted");
        let err = service
            .remove_folder("music", true)
            .expect_err("managed category protected");
        assert_eq!(
            err.message,
            "Managed game asset category folders cannot be deleted"
        );

        // Deleting folder prunes root meta.json subtree and deletes empty root meta.json.
        service
            .remove_folder("music/archive/inn", true)
            .expect("remove moved folder");
        assert!(!service.root().join("meta.json").exists());
    }

    #[test]
    fn manifest_music_tags_and_user_backgrounds_match_spec() {
        let game_dir = TempDir::new("manifest-game");
        let bg_dir = TempDir::new("manifest-bg");
        let assets = AssetService::new(&game_dir.0).expect("init game assets");
        let backgrounds = AssetService::new(&bg_dir.0).expect("init backgrounds");

        // Create categorized game assets.
        for (rel, bytes) in [
            ("music/exploration/forest.mp3", b"a".as_slice()),
            ("music/dialogue/tavern.ogg", b"a".as_slice()),
            ("music/combat/boss.wav", b"a".as_slice()),
            ("music/travel_rest/camp.flac", b"a".as_slice()),
            ("music/other/theme.mp3", b"a".as_slice()),
            ("music/exploration/deep/cave.mp3", b"a".as_slice()),
            ("sfx/click.wav", b"a".as_slice()),
            ("sprites/hero/idle.svg", b"<svg/>".as_slice()),
            ("backgrounds/user/castle.png", b"img".as_slice()),
            ("backgrounds/forest.jpg", b"img".as_slice()),
            ("music/notes.txt", b"ignored text".as_slice()),
            ("stray.png", b"ignored top-level".as_slice()),
        ] {
            let full = assets.root().join(rel);
            fs::create_dir_all(full.parent().expect("parent")).expect("mkdir");
            fs::write(full, bytes).expect("write asset");
        }

        // Create user backgrounds (including one colliding with backgrounds:user:castle).
        for (rel, bytes) in [
            ("castle.png", b"dup".as_slice()),
            ("sunset.webp", b"img".as_slice()),
            ("night/harbor.jpg", b"img".as_slice()),
            ("readme.txt", b"ignored".as_slice()),
        ] {
            let full = backgrounds.root().join(rel);
            fs::create_dir_all(full.parent().expect("parent")).expect("mkdir");
            fs::write(full, bytes).expect("write bg");
        }

        let manifest = assets.manifest().expect("manifest");
        let tags: Vec<&str> = manifest["assets"]
            .as_array()
            .expect("assets array")
            .iter()
            .filter_map(|entry| entry["tag"].as_str())
            .collect();
        assert_eq!(manifest["count"], tags.len());
        assert!(tags.contains(&"music:exploration:custom:tense:forest"));
        assert!(tags.contains(&"music:dialogue:custom:calm:tavern"));
        assert!(tags.contains(&"music:combat:custom:intense:boss"));
        assert!(tags.contains(&"music:travel_rest:custom:calm:camp"));
        assert!(tags.contains(&"music:other:theme"));
        assert!(tags.contains(&"music:exploration:deep:cave"));
        assert!(tags.contains(&"sfx:click"));
        assert!(tags.contains(&"sprites:hero:idle"));
        assert!(tags.contains(&"backgrounds:user:castle"));
        assert!(tags.contains(&"backgrounds:forest"));
        assert!(!tags
            .iter()
            .any(|tag| tag.contains("notes") || tag.contains("stray")));

        let combined = assets
            .manifest_with_backgrounds(&backgrounds)
            .expect("manifest with backgrounds");
        assert_eq!(
            combined["backgroundRoot"],
            backgrounds.root().to_string_lossy().as_ref()
        );
        let combined_assets = combined["assets"].as_array().expect("combined assets");
        // Duplicate backgrounds:user:castle was skipped (still only 1 entry).
        let castle_entries: Vec<&Value> = combined_assets
            .iter()
            .filter(|entry| entry["tag"] == "backgrounds:user:castle")
            .collect();
        assert_eq!(castle_entries.len(), 1);
        assert!(castle_entries[0].get("managedSource").is_none());

        let sunset = combined_assets
            .iter()
            .find(|entry| entry["tag"] == "backgrounds:user:sunset")
            .expect("sunset entry");
        assert_eq!(sunset["path"], "__user_bg__/sunset.webp");
        assert_eq!(sunset["subcategory"], "user");
        assert_eq!(sunset["managedSource"], "backgrounds");

        let harbor = combined_assets
            .iter()
            .find(|entry| entry["tag"] == "backgrounds:user:night:harbor")
            .expect("harbor entry");
        assert_eq!(harbor["path"], "__user_bg__/night/harbor.jpg");
        assert_eq!(harbor["subcategory"], "user/night");
        assert_eq!(harbor["managedSource"], "backgrounds");
    }

    #[test]
    fn bulk_copy_move_delete_and_file_info_work_with_partial_failures() {
        let dir = TempDir::new("bulk");
        let service = AssetService::new(&dir.0).expect("init service");
        service.create_folder("sfx/src").expect("src");
        service.create_folder("sfx/dest").expect("dest");
        service.create_folder("sfx/archive").expect("archive");

        service
            .write_text("sfx/src/a.txt", "alpha")
            .expect("write a");
        service
            .write_text("sfx/src/b.txt", "beta")
            .expect("write b");

        // copy_many handles both valid paths and invalid/missing paths.
        let copied = service.copy_many(
            &[
                "sfx/src/a.txt".to_string(),
                "sfx/src/missing.txt".to_string(),
            ],
            "sfx/dest",
        );
        assert_eq!(copied["targetFolder"], "sfx/dest");
        assert_eq!(copied["succeeded"], json!(["sfx/dest/a.txt"]));
        assert_eq!(copied["failed"].as_array().expect("failed").len(), 1);
        assert_eq!(copied["failed"][0]["path"], "sfx/src/missing.txt");

        // Copying again into same folder allocates unique -1 suffix.
        let copied_again = service
            .copy_to_folder("sfx/src/a.txt", "sfx/dest")
            .expect("copy unique");
        assert_eq!(copied_again["path"], "sfx/dest/a-1.txt");

        // move_many moves valid files and reports failures for missing ones.
        let moved = service.move_many(
            &[
                "sfx/src/b.txt".to_string(),
                "sfx/src/does-not-exist.txt".to_string(),
            ],
            "sfx/archive",
        );
        assert_eq!(moved["targetFolder"], "sfx/archive");
        assert_eq!(moved["succeeded"], json!(["sfx/archive/b.txt"]));
        assert_eq!(moved["failed"].as_array().expect("failed").len(), 1);
        assert!(service.read_text("sfx/src/b.txt").is_err());
        assert_eq!(
            service.read_text("sfx/archive/b.txt").expect("moved file"),
            "beta"
        );

        // file_info returns metadata without width/height for non-images, and with width/height for images.
        let text_info = service.file_info("sfx/archive/b.txt").expect("text info");
        assert_eq!(text_info["name"], "b.txt");
        assert_eq!(text_info["format"], "txt");
        assert_eq!(text_info["size"], 4);
        assert!(text_info.get("width").is_none());

        let png = encode_image_bytes(32, 16, ImageFormat::Png);
        fs::write(service.root().join("sfx/archive/icon.png"), png).expect("write png");
        let img_info = service.file_info("sfx/archive/icon.png").expect("img info");
        assert_eq!(img_info["format"], "png");
        assert_eq!(img_info["width"], 32);
        assert_eq!(img_info["height"], 16);

        // delete_many handles files, folders, and reports failures for protected categories.
        let deleted = service.delete_many(&[
            "sfx/dest/a.txt".to_string(),
            "sfx/archive".to_string(),
            "sfx".to_string(),
        ]);
        assert_eq!(
            deleted["succeeded"],
            json!(["sfx/dest/a.txt", "sfx/archive"])
        );
        assert_eq!(deleted["failed"].as_array().expect("failed").len(), 1);
        assert_eq!(deleted["failed"][0]["path"], "sfx");
    }
}
