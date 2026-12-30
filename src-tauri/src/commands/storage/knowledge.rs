use super::shared::decode_uploaded_file;
use crate::state::AppState;
use marinara_core::{ensure_object, new_id, now_iso, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

const ALLOWED_KNOWLEDGE_EXTENSIONS: &[&str] = &[
    ".txt", ".md", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".yaml", ".yml", ".tsv",
    ".pdf",
];

pub(crate) fn knowledge_meta_path(state: &AppState) -> PathBuf {
    state.data_dir.join("knowledge-sources").join("meta.json")
}

pub(crate) fn read_knowledge_meta(state: &AppState) -> AppResult<Map<String, Value>> {
    let path = knowledge_meta_path(state);
    if !path.exists() {
        return Ok(Map::new());
    }
    let raw = fs::read_to_string(path)?;
    let value: Value = serde_json::from_str(&raw)?;
    ensure_object(value)
}

pub(crate) fn write_knowledge_meta(state: &AppState, meta: &Map<String, Value>) -> AppResult<()> {
    let path = knowledge_meta_path(state);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let serialized = serde_json::to_string_pretty(&Value::Object(meta.clone()))?;
    fs::write(path, serialized)?;
    Ok(())
}

pub(crate) fn knowledge_sources_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    body: Value,
) -> AppResult<Value> {
    let dir = state.data_dir.join("knowledge-sources");
    fs::create_dir_all(&dir)?;

    match (method, rest) {
        ("GET", []) => {
            let meta = read_knowledge_meta(state)?;
            let mut items: Vec<Value> = meta.into_values().collect();
            items.sort_by(|a, b| {
                let a_time = a.get("uploadedAt").and_then(Value::as_str).unwrap_or("");
                let b_time = b.get("uploadedAt").and_then(Value::as_str).unwrap_or("");
                b_time.cmp(a_time)
            });
            Ok(Value::Array(items))
        }
        ("POST", ["upload"]) => {
            let (original_name, _content_type, bytes) = decode_uploaded_file(&body)?;
            let ext = Path::new(&original_name)
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| format!(".{}", value.to_ascii_lowercase()))
                .unwrap_or_default();
            if !ALLOWED_KNOWLEDGE_EXTENSIONS.contains(&ext.as_str()) {
                return Err(AppError::invalid_input(format!(
                    "Unsupported knowledge source type: {ext}"
                )));
            }
            let id = new_id();
            let filename = format!("{id}{ext}");
            let target = marinara_security::assert_inside_dir(&dir, Path::new(&filename))?;
            fs::write(target, &bytes)?;
            let entry = json!({
                "id": id,
                "originalName": original_name,
                "filename": filename,
                "size": bytes.len(),
                "uploadedAt": now_iso(),
            });
            let mut meta = read_knowledge_meta(state)?;
            meta.insert(id, entry.clone());
            write_knowledge_meta(state, &meta)?;
            Ok(entry)
        }
        ("DELETE", [id]) => {
            let mut meta = read_knowledge_meta(state)?;
            let entry = meta
                .get(*id)
                .ok_or_else(|| AppError::not_found("Knowledge source not found"))?;
            let validated_path = entry
                .get("filename")
                .and_then(Value::as_str)
                .map(|filename| marinara_security::assert_inside_dir(&dir, Path::new(filename)))
                .transpose()?;
            if let Some(path) = validated_path {
                let _ = fs::remove_file(path);
            }
            meta.remove(*id);
            write_knowledge_meta(state, &meta)?;
            Ok(json!({ "success": true }))
        }
        ("GET", [id, "text"]) => {
            let meta = read_knowledge_meta(state)?;
            let entry = meta
                .get(*id)
                .ok_or_else(|| AppError::not_found("Knowledge source not found"))?;
            let filename = entry
                .get("filename")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| AppError::not_found("Knowledge source file missing"))?;
            let path = marinara_security::assert_inside_dir(&dir, Path::new(filename))?;
            if !path.exists() {
                return Err(AppError::not_found("Knowledge source file missing"));
            }
            let is_pdf = path
                .extension()
                .and_then(|value| value.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"));
            let text = if is_pdf {
                pdf_extract::extract_text(&path)
                    .unwrap_or_else(|_| "[PDF text extraction failed]".to_string())
            } else {
                let bytes = fs::read(&path)?;
                String::from_utf8_lossy(&bytes).into_owned()
            };
            Ok(json!({
                "id": *id,
                "originalName": entry
                    .get("originalName")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                "text": text,
            }))
        }
        _ => Err(AppError::new(
            "route_not_found",
            format!(
                "Unknown knowledge-sources route: {method} /{}",
                rest.join("/")
            ),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "marinara-knowledge-{label}-{}-{nonce}",
            std::process::id()
        ));
        if path.exists() {
            fs::remove_dir_all(&path).expect("stale temp knowledge dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn knowledge_source_rejects_metadata_path_escape_on_read_and_delete() {
        let state = test_state("path-escape");
        let outside_path = state.data_dir.join("outside.txt");
        let secret = "top-secret-outside-content";
        fs::write(&outside_path, secret).expect("outside fixture file should be written");

        let mut meta = Map::new();
        meta.insert(
            "escaped-1".to_string(),
            json!({
                "id": "escaped-1",
                "originalName": "outside.txt",
                "filename": "../outside.txt",
                "size": secret.len(),
                "uploadedAt": now_iso(),
            }),
        );
        write_knowledge_meta(&state, &meta).expect("metadata fixture should be written");

        let read_error = knowledge_sources_call(&state, "GET", &["escaped-1", "text"], Value::Null)
            .expect_err("path escape must be rejected on text read");
        assert_eq!(read_error.code, "invalid_input");
        assert!(!read_error.message.contains(secret));

        let delete_error = knowledge_sources_call(&state, "DELETE", &["escaped-1"], Value::Null)
            .expect_err("path escape must be rejected on delete");
        assert_eq!(delete_error.code, "invalid_input");
        assert!(
            outside_path.exists(),
            "outside file must not be deleted when path escape is rejected"
        );
        assert_eq!(
            fs::read_to_string(&outside_path).expect("outside file should remain readable"),
            secret
        );
        let meta_after = read_knowledge_meta(&state).expect("metadata should remain readable");
        assert!(
            meta_after.contains_key("escaped-1"),
            "metadata must not be mutated when delete rejects a path escape"
        );

        let _ = fs::remove_dir_all(&state.data_dir);
    }
}
