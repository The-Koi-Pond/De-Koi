use super::connection_secrets;
use super::shared::{
    get_required, list_collection, normalize_legacy_text_bool_fields, prepare_created_record,
    provider_local_urls_enabled, provider_url_not_allowed_error, validate_provider_url_resolution,
};
use super::sidecar;
use crate::state::AppState;
use marinara_core::{ensure_object, now_iso, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::time::Duration;

pub(crate) const EMBEDDING_BATCH_SIZE: usize = 50;

const LEGACY_SIDECAR_CONNECTION_ID: &str = "__local_sidecar__";
const EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG: &str = "EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED";
const EMBEDDING_CONNECT_TIMEOUT_SECS: u64 = 300;
const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com/v1";
const DEFAULT_GOOGLE_BASE_URL: &str = "https://generativelanguage.googleapis.com";
const DEFAULT_GOOGLE_VERTEX_BASE_URL: &str =
    "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1";
const DEFAULT_OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";

fn trimmed_non_empty_str(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn is_legacy_sidecar_connection(connection: &Value) -> bool {
    trimmed_non_empty_str(connection.get("id")) == Some(LEGACY_SIDECAR_CONNECTION_ID)
}

fn is_default_connection(connection: &Value) -> bool {
    connection
        .get("isDefault")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn has_embedding_model(connection: &Value) -> bool {
    !matches!(
        connection.get("provider").and_then(Value::as_str),
        Some("openai_chatgpt" | "claude_subscription" | "google_ai_plan")
    ) && trimmed_non_empty_str(connection.get("embeddingModel")).is_some()
}

fn reject_legacy_sidecar_connection_id(connection_id: &str) -> AppResult<()> {
    if connection_id.trim() == LEGACY_SIDECAR_CONNECTION_ID {
        return Err(AppError::invalid_input(
            "Local Model (sidecar) embeddings are retired in the refactor. Configure a normal embedding-capable connection.",
        ));
    }
    Ok(())
}

fn reject_unsupported_embedding_provider(connection: &Value) -> AppResult<()> {
    match connection.get("provider").and_then(Value::as_str) {
        Some("openai_chatgpt") => Err(AppError::invalid_input(
            "OpenAI (ChatGPT) does not support embeddings through Codex auth. Configure a separate embedding connection.",
        )),
        Some("claude_subscription") => Err(AppError::invalid_input(
            "Claude Subscription does not support embeddings through local subscription auth. Configure a separate embedding connection.",
        )),
        Some("google_ai_plan") => Err(AppError::invalid_input(
            "Google AI Ultra plan does not support embeddings. Configure a separate embedding connection.",
        )),
        _ => Ok(()),
    }
}

pub(crate) fn persist_prepared_prompt_tree(
    state: &AppState,
    preset: Value,
    groups: Vec<Value>,
    sections: Vec<Value>,
    variables: Vec<Value>,
) -> AppResult<Value> {
    state.storage.update_collections_atomically(
        vec![
            "prompts",
            "prompt-groups",
            "prompt-sections",
            "prompt-variables",
        ],
        move |collections| {
            let [prompt_rows, group_rows, section_rows, variable_rows] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Unexpected collection set while persisting prompt tree",
                ));
            };
            prompt_rows.rows_mut().push(preset.clone());
            group_rows.rows_mut().extend(groups);
            section_rows.rows_mut().extend(sections);
            variable_rows.rows_mut().extend(variables);
            Ok(preset)
        },
    )
}

fn remap_child_order(
    source_order: Option<&Value>,
    id_map: &HashMap<String, String>,
    fallback_order: &[String],
) -> Vec<String> {
    let mut remapped = Vec::new();
    let mut seen = HashSet::new();
    if let Some(items) = source_order.and_then(Value::as_array) {
        for item in items {
            let Some(old_id) = item.as_str() else {
                continue;
            };
            if let Some(new_id) = id_map.get(old_id) {
                if seen.insert(new_id.clone()) {
                    remapped.push(new_id.clone());
                }
            }
        }
    }
    for new_id in fallback_order {
        if seen.insert(new_id.clone()) {
            remapped.push(new_id.clone());
        }
    }
    remapped
}

type DuplicatedChildren = (Vec<Value>, HashMap<String, String>, Vec<String>);

fn duplicate_preset_children(
    state: &AppState,
    collection: &str,
    source_preset_id: &str,
    new_preset_id: &str,
) -> AppResult<DuplicatedChildren> {
    let rows = list_collection(state, collection, Some(("presetId", source_preset_id)))?
        .as_array()
        .cloned()
        .unwrap_or_default();
    let mut records = Vec::with_capacity(rows.len());
    let mut id_map = HashMap::with_capacity(rows.len());
    let mut created_order = Vec::with_capacity(rows.len());

    for row in rows {
        let old_id = row.get("id").and_then(Value::as_str).map(ToOwned::to_owned);
        let mut object = ensure_object(row)?;
        object.remove("id");
        object.insert(
            "presetId".to_string(),
            Value::String(new_preset_id.to_string()),
        );
        let prepared = prepare_created_record(Value::Object(object))?;
        let new_id = prepared
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::new("storage_error", "Prepared record is missing id"))?
            .to_string();
        if let Some(old_id) = old_id {
            id_map.insert(old_id, new_id.clone());
        }
        created_order.push(new_id);
        records.push(prepared);
    }

    Ok((records, id_map, created_order))
}

pub(crate) fn duplicate_prompt_preset(state: &AppState, preset_id: &str) -> AppResult<Value> {
    let source_preset = get_required(state, "prompts", preset_id)?;
    let source_group_order = source_preset.get("groupOrder").cloned();
    let source_section_order = source_preset.get("sectionOrder").cloned();
    let source_variable_order = source_preset.get("variableOrder").cloned();

    let mut preset_object = ensure_object(source_preset)?;
    preset_object.remove("id");
    if let Some(name) = preset_object
        .get("name")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
    {
        preset_object.insert("name".to_string(), Value::String(format!("{name} Copy")));
    }
    preset_object.insert("isDefault".to_string(), Value::Bool(false));
    preset_object.insert("default".to_string(), Value::Bool(false));
    preset_object.insert("groupOrder".to_string(), json!([]));
    preset_object.insert("sectionOrder".to_string(), json!([]));
    preset_object.insert("variableOrder".to_string(), json!([]));

    let mut prepared_preset = prepare_created_record(Value::Object(preset_object))?;
    let new_preset_id = prepared_preset
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("storage_error", "Prepared prompt preset is missing id"))?
        .to_string();

    let (mut groups, group_id_map, group_fallback_order) =
        duplicate_preset_children(state, "prompt-groups", preset_id, &new_preset_id)?;
    let (mut sections, section_id_map, section_fallback_order) =
        duplicate_preset_children(state, "prompt-sections", preset_id, &new_preset_id)?;
    let (variables, variable_id_map, variable_fallback_order) =
        duplicate_preset_children(state, "prompt-variables", preset_id, &new_preset_id)?;

    let refreshed_at = now_iso();
    for group in &mut groups {
        if let Some(object) = group.as_object_mut() {
            let remapped_parent = object
                .get("parentGroupId")
                .and_then(Value::as_str)
                .and_then(|old_parent_id| group_id_map.get(old_parent_id))
                .cloned()
                .map(Value::String)
                .unwrap_or(Value::Null);
            object.insert("parentGroupId".to_string(), remapped_parent);
            object.insert("updatedAt".to_string(), Value::String(refreshed_at.clone()));
        }
    }

    for section in &mut sections {
        if let Some(object) = section.as_object_mut() {
            if let Some(old_group_id) = object
                .get("groupId")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
            {
                let remapped_group = group_id_map
                    .get(&old_group_id)
                    .cloned()
                    .map(Value::String)
                    .unwrap_or(Value::Null);
                object.insert("groupId".to_string(), remapped_group);
            }
        }
    }

    if let Some(object) = prepared_preset.as_object_mut() {
        object.insert(
            "groupOrder".to_string(),
            json!(remap_child_order(
                source_group_order.as_ref(),
                &group_id_map,
                &group_fallback_order,
            )),
        );
        object.insert(
            "sectionOrder".to_string(),
            json!(remap_child_order(
                source_section_order.as_ref(),
                &section_id_map,
                &section_fallback_order,
            )),
        );
        object.insert(
            "variableOrder".to_string(),
            json!(remap_child_order(
                source_variable_order.as_ref(),
                &variable_id_map,
                &variable_fallback_order,
            )),
        );
        object.insert("updatedAt".to_string(), Value::String(now_iso()));
    }

    persist_prepared_prompt_tree(state, prepared_preset, groups, sections, variables)
}

pub(crate) fn delete_prompt_preset_children(state: &AppState, preset_id: &str) -> AppResult<()> {
    let mut filters = Map::new();
    filters.insert("presetId".to_string(), Value::String(preset_id.to_string()));
    for collection in ["prompt-variables", "prompt-sections", "prompt-groups"] {
        state.storage.delete_where(collection, &filters)?;
    }
    Ok(())
}

pub(crate) fn prompt_preset_bundle(state: &AppState, preset_id: &str) -> AppResult<Value> {
    let Some(preset) = state.storage.get("prompts", preset_id)? else {
        return Ok(Value::Null);
    };
    let sections = list_collection(state, "prompt-sections", Some(("presetId", preset_id)))?;
    let groups = list_collection(state, "prompt-groups", Some(("presetId", preset_id)))?;
    let choice_blocks = list_collection(state, "prompt-variables", Some(("presetId", preset_id)))?;
    Ok(json!({
        "preset": preset,
        "sections": sections,
        "groups": groups,
        "choiceBlocks": choice_blocks
    }))
}

pub(crate) fn value_string_array(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect(),
        Some(Value::String(raw)) => {
            if let Ok(parsed) = serde_json::from_str::<Vec<String>>(raw) {
                return parsed;
            }
            raw.split(',')
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        }
        _ => Vec::new(),
    }
}

fn lorebook_entry_embedding_text(entry: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(name) = trimmed_non_empty_str(entry.get("name")) {
        parts.push(name.to_string());
    }

    let mut all_keys = Vec::new();
    for key in value_string_array(entry.get("keys")) {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            all_keys.push(trimmed.to_string());
        }
    }
    let mut seen_secondary = HashSet::new();
    for field in ["secondaryKeys", "secondary_keys", "keysecondary"] {
        for key in value_string_array(entry.get(field)) {
            let trimmed = key.trim();
            if !trimmed.is_empty() && seen_secondary.insert(trimmed.to_string()) {
                all_keys.push(trimmed.to_string());
            }
        }
    }
    if !all_keys.is_empty() {
        parts.push(all_keys.join(", "));
    }

    if let Some(description) = trimmed_non_empty_str(entry.get("description")) {
        parts.push(description.to_string());
    }
    if let Some(content) = trimmed_non_empty_str(entry.get("content")) {
        parts.push(content.to_string());
    }

    parts.join("\n")
}

pub(crate) async fn vectorize_lorebook(
    state: &AppState,
    lorebook_id: &str,
    body: Value,
) -> AppResult<Value> {
    let requested_model = trimmed_non_empty_str(body.get("model")).map(ToOwned::to_owned);
    let only_missing = body
        .get("onlyMissing")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let entry_ids_filter = body.get("entryIds").and_then(Value::as_array).map(|items| {
        items
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned)
            .collect::<HashSet<_>>()
    });
    let requested_connection_id = trimmed_non_empty_str(
        body.get("connectionId")
            .or_else(|| body.get("connection_id")),
    )
    .map(ToOwned::to_owned);

    let mut lorebook = get_required(state, "lorebooks", lorebook_id)?;
    normalize_legacy_text_bool_fields(&mut lorebook, &["excludeFromVectorization"]);

    let mut filters = Map::new();
    filters.insert(
        "lorebookId".to_string(),
        Value::String(lorebook_id.to_string()),
    );
    let mut entries = state.storage.list_where("lorebook-entries", &filters)?;
    if let Some(filter_ids) = entry_ids_filter.as_ref() {
        entries.retain(|entry| {
            entry
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .is_some_and(|id| filter_ids.contains(id))
        });
    }
    for entry in &mut entries {
        normalize_legacy_text_bool_fields(entry, &["excludeFromVectorization"]);
    }

    if lorebook
        .get("excludeFromVectorization")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Ok(json!({
            "success": true,
            "lorebookId": lorebook_id,
            "model": requested_model.unwrap_or_default(),
            "total": 0,
            "vectorized": 0,
            "skipped": entries.len()
        }));
    }

    let mut total = 0usize;
    let mut skipped = 0usize;
    let mut pending = Vec::new();
    for entry in &entries {
        if entry
            .get("excludeFromVectorization")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            skipped += 1;
            continue;
        }
        total += 1;
        if only_missing
            && entry
                .get("embedding")
                .and_then(Value::as_array)
                .is_some_and(|embedding| !embedding.is_empty())
        {
            skipped += 1;
            continue;
        }
        let Some(entry_id) = trimmed_non_empty_str(entry.get("id")) else {
            skipped += 1;
            continue;
        };
        let text = lorebook_entry_embedding_text(entry);
        if text.trim().is_empty() {
            skipped += 1;
            continue;
        }
        pending.push((entry_id.to_string(), text));
    }

    if pending.is_empty() {
        return Ok(json!({
            "success": true,
            "lorebookId": lorebook_id,
            "model": requested_model.unwrap_or_default(),
            "total": total,
            "vectorized": 0,
            "skipped": skipped
        }));
    }

    let (embedding_connection_id, mut connection) =
        if let Some(connection_id) = requested_connection_id.as_deref() {
            resolve_embedding_connection_for_id_async(state, connection_id).await?
        } else {
            resolve_default_embedding_connection_async(state).await?
        };
    let _sidecar_lease = if sidecar::is_sidecar_connection_id(&embedding_connection_id) {
        Some(sidecar::begin_inference_request(state, true).await?)
    } else {
        None
    };

    let model = embedding_model(&connection, requested_model.as_deref())?;
    if let Some(object) = connection.as_object_mut() {
        object.insert("model".to_string(), Value::String(model.clone()));
    }

    let mut vectorized = 0usize;
    for chunk in pending.chunks(EMBEDDING_BATCH_SIZE) {
        let texts = chunk
            .iter()
            .map(|(_, text)| text.as_str())
            .collect::<Vec<_>>();
        let embeddings = embed_texts(&connection, &model, &texts).await?;
        if embeddings.len() != chunk.len() {
            return Err(AppError::new(
                "embedding_response_error",
                "Embedding provider returned a mismatched vector count",
            ));
        }
        let updated_at = now_iso();
        for ((entry_id, _), embedding) in chunk.iter().zip(embeddings) {
            state.storage.patch(
                "lorebook-entries",
                entry_id,
                json!({
                    "embedding": embedding,
                    "embeddingModel": model,
                    "embeddingConnectionId": embedding_connection_id,
                    "embeddingUpdatedAt": updated_at
                }),
            )?;
            vectorized += 1;
        }
    }

    Ok(json!({
        "success": true,
        "lorebookId": lorebook_id,
        "model": model,
        "total": total,
        "vectorized": vectorized,
        "skipped": skipped
    }))
}

pub(crate) fn resolve_embedding_connection_for_id(
    state: &AppState,
    connection_id: &str,
) -> AppResult<(String, Value)> {
    let connection_id = connection_id.trim();
    reject_legacy_sidecar_connection_id(connection_id)?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    if let Some(dedicated_id) = trimmed_non_empty_str(connection.get("embeddingConnectionId")) {
        reject_legacy_sidecar_connection_id(dedicated_id)?;
        let dedicated = connection_secrets::connection_for_runtime(state, dedicated_id)?;
        reject_unsupported_embedding_provider(&dedicated)?;
        return Ok((dedicated_id.to_string(), dedicated));
    }
    reject_unsupported_embedding_provider(&connection)?;
    Ok((connection_id.to_string(), connection))
}

pub(crate) async fn resolve_embedding_connection_for_id_async(
    state: &AppState,
    connection_id: &str,
) -> AppResult<(String, Value)> {
    let connection_id = connection_id.trim();
    reject_legacy_sidecar_connection_id(connection_id)?;
    if sidecar::is_sidecar_connection_id(connection_id) {
        return Ok((
            sidecar::SIDECAR_CONNECTION_ID.to_string(),
            sidecar::runtime_connection_value(state, true).await?,
        ));
    }
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    if let Some(dedicated_id) = trimmed_non_empty_str(connection.get("embeddingConnectionId")) {
        reject_legacy_sidecar_connection_id(dedicated_id)?;
        if sidecar::is_sidecar_connection_id(dedicated_id) {
            return Ok((
                sidecar::SIDECAR_CONNECTION_ID.to_string(),
                sidecar::runtime_connection_value(state, true).await?,
            ));
        }
        let dedicated = connection_secrets::connection_for_runtime(state, dedicated_id)?;
        reject_unsupported_embedding_provider(&dedicated)?;
        return Ok((dedicated_id.to_string(), dedicated));
    }
    reject_unsupported_embedding_provider(&connection)?;
    Ok((connection_id.to_string(), connection))
}

pub(crate) async fn resolve_explicit_embedding_connection_async(
    state: &AppState,
    connection_id: &str,
) -> AppResult<(String, Value)> {
    let connection_id = connection_id.trim();
    reject_legacy_sidecar_connection_id(connection_id)?;
    if sidecar::is_sidecar_connection_id(connection_id) {
        return Ok((
            sidecar::SIDECAR_CONNECTION_ID.to_string(),
            sidecar::runtime_connection_value(state, true).await?,
        ));
    }
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    reject_unsupported_embedding_provider(&connection)?;
    Ok((connection_id.to_string(), connection))
}

#[cfg(test)]
pub(crate) fn resolve_default_embedding_connection(state: &AppState) -> AppResult<(String, Value)> {
    let connections = connection_secrets::connections_for_runtime(state)?
        .into_iter()
        .filter(|connection| !is_legacy_sidecar_connection(connection))
        .collect::<Vec<_>>();
    let selected = connections
        .iter()
        .find(|connection| is_default_connection(connection) && has_embedding_model(connection))
        .or_else(|| {
            connections
                .iter()
                .find(|connection| has_embedding_model(connection))
        })
        .or_else(|| {
            connections
                .iter()
                .find(|connection| is_default_connection(connection))
        })
        .or_else(|| connections.first())
        .ok_or_else(|| AppError::invalid_input("No embedding connection is configured"))?;
    let connection_id = trimmed_non_empty_str(selected.get("id"))
        .ok_or_else(|| AppError::invalid_input("No embedding connection is configured"))?;
    resolve_embedding_connection_for_id(state, connection_id)
}

fn ranked_embedding_connection_candidates(state: &AppState) -> AppResult<Vec<Value>> {
    let connections = connection_secrets::connections_for_runtime(state)?;
    let mut ranked = Vec::with_capacity(connections.len());
    for connection in connections
        .iter()
        .filter(|connection| !is_legacy_sidecar_connection(connection))
        .filter(|connection| is_default_connection(connection))
    {
        ranked.push(connection.clone());
    }
    for connection in connections
        .iter()
        .filter(|connection| !is_legacy_sidecar_connection(connection))
        .filter(|connection| !is_default_connection(connection))
    {
        ranked.push(connection.clone());
    }
    Ok(ranked)
}

pub(crate) async fn resolve_default_embedding_connection_async(
    state: &AppState,
) -> AppResult<(String, Value)> {
    let candidates = ranked_embedding_connection_candidates(state)?;
    let mut last_error: Option<AppError> = None;

    for candidate in candidates {
        let Some(connection_id) = trimmed_non_empty_str(candidate.get("id")) else {
            continue;
        };
        match resolve_embedding_connection_for_id_async(state, connection_id).await {
            Ok((resolved_id, resolved_connection)) => {
                if has_embedding_model(&resolved_connection) {
                    return Ok((resolved_id, resolved_connection));
                }
            }
            Err(error) => {
                last_error = Some(error);
            }
        }
    }

    Err(last_error.unwrap_or_else(|| {
        AppError::invalid_input("No embedding connection with an embedding model is configured")
    }))
}

pub(crate) async fn resolve_default_embedding_connection_for_request_model_async(
    state: &AppState,
    explicit_model: Option<&str>,
) -> AppResult<(String, Value)> {
    if explicit_model
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none()
    {
        return resolve_default_embedding_connection_async(state).await;
    }

    let candidates = ranked_embedding_connection_candidates(state)?;
    let mut last_error: Option<AppError> = None;

    for candidate in candidates {
        let Some(connection_id) = trimmed_non_empty_str(candidate.get("id")) else {
            continue;
        };
        let needs_async = sidecar::is_sidecar_connection_id(connection_id)
            || trimmed_non_empty_str(candidate.get("embeddingConnectionId")).is_some();
        let resolved = if needs_async {
            resolve_embedding_connection_for_id_async(state, connection_id).await
        } else {
            resolve_embedding_connection_for_id(state, connection_id)
        };
        match resolved {
            Ok(resolved) => return Ok(resolved),
            Err(error) => {
                last_error = Some(error);
            }
        }
    }

    Err(last_error
        .unwrap_or_else(|| AppError::invalid_input("No embedding connection is configured")))
}

pub(crate) fn embedding_model(connection: &Value, explicit: Option<&str>) -> AppResult<String> {
    explicit
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| trimmed_non_empty_str(connection.get("embeddingModel")))
        .or_else(|| trimmed_non_empty_str(connection.get("model")))
        .map(ToOwned::to_owned)
        .ok_or_else(|| AppError::invalid_input("Embedding model is required"))
}

fn embedding_api_key(connection: &Value) -> Option<&str> {
    trimmed_non_empty_str(connection.get("apiKey"))
}

fn embedding_base_url(connection: &Value, fallback: &str) -> String {
    let raw = trimmed_non_empty_str(connection.get("embeddingBaseUrl"))
        .or_else(|| trimmed_non_empty_str(connection.get("baseUrl")))
        .unwrap_or(fallback);
    let cleaned = match reqwest::Url::parse(raw) {
        Ok(mut url) => {
            url.set_query(None);
            url.set_fragment(None);
            url.to_string()
        }
        Err(_) => raw.to_string(),
    };
    cleaned.trim_end_matches('/').to_string()
}

async fn embedding_http_client(raw_url: &str) -> AppResult<(reqwest::Client, reqwest::Url)> {
    let url = reqwest::Url::parse(raw_url).map_err(|error| {
        AppError::invalid_input(format!(
            "Outbound URL is invalid: {}",
            marinara_security::redact_sensitive_text(&error.to_string())
        ))
    })?;
    let allow_private_or_reserved =
        provider_local_urls_enabled(EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG);
    if !marinara_security::is_allowed_provider_url(url.as_str(), allow_private_or_reserved) {
        return Err(provider_url_not_allowed_error(
            url.as_str(),
            EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG,
        ));
    }
    let resolved = validate_provider_url_resolution(
        &url,
        allow_private_or_reserved,
        EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG,
    )
    .await?;

    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(EMBEDDING_CONNECT_TIMEOUT_SECS))
        .redirect(reqwest::redirect::Policy::none());
    if let (Some(host), Some(addresses)) = (url.host_str(), resolved.as_deref()) {
        let normalized_host = host
            .strip_prefix('[')
            .and_then(|value| value.strip_suffix(']'))
            .unwrap_or(host);
        builder = builder.resolve_to_addrs(normalized_host, addresses);
    }
    let client = builder.build().map_err(|error| {
        AppError::new(
            "embedding_request_error",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    Ok((client, url))
}

async fn execute_embedding_json_request(request: reqwest::RequestBuilder) -> AppResult<Value> {
    let response = request.send().await.map_err(|error| {
        AppError::new(
            "embedding_request_error",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    let status = response.status();
    let body_text = response.text().await.map_err(|error| {
        AppError::new(
            "embedding_response_error",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;

    if !status.is_success() {
        let parsed = serde_json::from_str::<Value>(&body_text)
            .unwrap_or_else(|_| Value::String(body_text.clone()));
        return Err(AppError::with_details(
            "embedding_provider_error",
            format!("Embedding provider returned HTTP {status}"),
            marinara_security::redact_sensitive_json(parsed),
        ));
    }

    serde_json::from_str::<Value>(&body_text).map_err(|error| {
        AppError::new(
            "embedding_response_error",
            format!(
                "Embedding provider returned invalid JSON: {}",
                marinara_security::redact_sensitive_text(&error.to_string())
            ),
        )
    })
}

fn parse_embedding_vector(value: Option<&Value>) -> AppResult<Vec<f64>> {
    let items = value.and_then(Value::as_array).ok_or_else(|| {
        AppError::new(
            "embedding_response_error",
            "Embedding provider response is missing embedding vector",
        )
    })?;
    if items.is_empty() {
        return Err(AppError::new(
            "embedding_response_error",
            "Embedding provider returned an empty embedding vector",
        ));
    }
    let mut vector = Vec::with_capacity(items.len());
    for item in items {
        let number = item
            .as_f64()
            .filter(|value| value.is_finite())
            .ok_or_else(|| {
                AppError::new(
                    "embedding_response_error",
                    "Embedding provider returned a non-numeric embedding value",
                )
            })?;
        vector.push(number);
    }
    Ok(vector)
}

fn order_embeddings_by_index(json: &Value, expected: usize) -> AppResult<Vec<Vec<f64>>> {
    let data = json.get("data").and_then(Value::as_array).ok_or_else(|| {
        AppError::new(
            "embedding_response_error",
            "Embedding provider response is missing data array",
        )
    })?;
    let mut slots: Vec<Option<Vec<f64>>> = vec![None; expected];
    for (position, item) in data.iter().enumerate() {
        let vector = parse_embedding_vector(item.get("embedding"))?;
        match item.get("index") {
            Some(raw_index) if !raw_index.is_null() => {
                let index = raw_index
                    .as_u64()
                    .and_then(|value| usize::try_from(value).ok())
                    .filter(|&value| value < expected)
                    .ok_or_else(|| {
                        AppError::new(
                            "embedding_response_error",
                            "Embedding provider returned an out-of-range embedding index",
                        )
                    })?;
                if slots[index].is_some() {
                    return Err(AppError::new(
                        "embedding_response_error",
                        format!("Embedding provider returned duplicate embedding index {index}"),
                    ));
                }
                slots[index] = Some(vector);
            }
            _ => {
                if let Some(slot) = slots.get_mut(position) {
                    slot.get_or_insert(vector);
                }
            }
        }
    }

    let mut ordered = Vec::with_capacity(expected);
    for (index, slot) in slots.into_iter().enumerate() {
        let Some(vector) = slot else {
            return Err(AppError::new(
                "embedding_response_error",
                format!("Embedding provider omitted embedding for index {index}"),
            ));
        };
        ordered.push(vector);
    }
    Ok(ordered)
}

async fn embed_openai_compatible_batch(
    connection: &Value,
    model: &str,
    texts: &[&str],
) -> AppResult<Vec<Vec<f64>>> {
    let base = embedding_base_url(connection, DEFAULT_OPENAI_BASE_URL);
    let endpoint = format!("{base}/embeddings");
    let (client, url) = embedding_http_client(&endpoint).await?;
    let mut request = client.post(url).json(&json!({
        "model": model,
        "input": texts
    }));
    if let Some(api_key) = embedding_api_key(connection) {
        request = request.bearer_auth(api_key);
    }
    let response = execute_embedding_json_request(request).await?;
    order_embeddings_by_index(&response, texts.len())
}

async fn embed_google_text(
    connection: &Value,
    model: &str,
    text: &str,
    is_vertex: bool,
) -> AppResult<Vec<f64>> {
    let model_name = model.strip_prefix("models/").unwrap_or(model);
    let endpoint = if is_vertex {
        let base = embedding_base_url(connection, DEFAULT_GOOGLE_VERTEX_BASE_URL);
        let trimmed_base = base
            .strip_suffix("/publishers/google/models")
            .unwrap_or(&base);
        format!("{trimmed_base}/publishers/google/models/{model_name}:embedContent")
    } else {
        let base = embedding_base_url(connection, DEFAULT_GOOGLE_BASE_URL);
        format!("{base}/v1beta/models/{model_name}:embedContent")
    };
    let (client, url) = embedding_http_client(&endpoint).await?;
    let mut request = client.post(url).json(&json!({
        "content": {
            "parts": [{ "text": text }]
        }
    }));
    if let Some(api_key) = embedding_api_key(connection) {
        if is_vertex {
            for (name, value) in
                marinara_llm::google_vertex_auth_headers_for_credential(api_key).await?
            {
                request = request.header(name, value);
            }
        } else {
            request = request.header("x-goog-api-key", api_key);
        }
    }
    let response = execute_embedding_json_request(request).await?;
    parse_embedding_vector(
        response
            .get("embedding")
            .and_then(|item| item.get("values")),
    )
}

async fn embed_ollama_text(connection: &Value, model: &str, text: &str) -> AppResult<Vec<f64>> {
    let base = embedding_base_url(connection, DEFAULT_OLLAMA_BASE_URL);
    let endpoint = format!("{base}/api/embeddings");
    let (client, url) = embedding_http_client(&endpoint).await?;
    let request = client.post(url).json(&json!({
        "model": model,
        "prompt": text
    }));
    let response = execute_embedding_json_request(request).await?;
    parse_embedding_vector(response.get("embedding"))
}

pub(crate) async fn embed_text(connection: &Value, model: &str, text: &str) -> AppResult<Vec<f64>> {
    reject_unsupported_embedding_provider(connection)?;
    match connection.get("provider").and_then(Value::as_str) {
        Some("google") => embed_google_text(connection, model, text, false).await,
        Some("google_vertex") => embed_google_text(connection, model, text, true).await,
        Some("ollama") => embed_ollama_text(connection, model, text).await,
        _ => {
            let mut batch = embed_openai_compatible_batch(connection, model, &[text]).await?;
            batch.pop().ok_or_else(|| {
                AppError::new(
                    "embedding_response_error",
                    "Embedding provider returned no vectors",
                )
            })
        }
    }
}

pub(crate) async fn embed_texts(
    connection: &Value,
    model: &str,
    texts: &[&str],
) -> AppResult<Vec<Vec<f64>>> {
    reject_unsupported_embedding_provider(connection)?;
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    match connection.get("provider").and_then(Value::as_str) {
        Some("google" | "google_vertex" | "ollama") => {
            let mut results = Vec::with_capacity(texts.len());
            for text in texts {
                results.push(embed_text(connection, model, text).await?);
            }
            Ok(results)
        }
        _ => embed_openai_compatible_batch(connection, model, texts).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-prompts-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[derive(Clone, Debug)]
    struct CapturedHttpRequest {
        path: String,
        headers: HashMap<String, String>,
        body: String,
    }

    async fn spawn_mock_http_server(
        responses: Vec<(u16, Value)>,
    ) -> (
        String,
        Arc<Mutex<Vec<CapturedHttpRequest>>>,
        tokio::task::JoinHandle<()>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("mock listener should bind");
        let addr = listener.local_addr().expect("mock addr should resolve");
        let captured = Arc::new(Mutex::new(Vec::new()));
        let captured_clone = Arc::clone(&captured);

        let handle = tokio::spawn(async move {
            for (status, body) in responses {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let mut raw = Vec::new();
                let mut buffer = [0u8; 4096];
                let mut header_end = None;
                let mut content_length = 0usize;

                while header_end.is_none() || raw.len() < header_end.unwrap_or(0) + content_length {
                    let Ok(read) = stream.read(&mut buffer).await else {
                        break;
                    };
                    if read == 0 {
                        break;
                    }
                    raw.extend_from_slice(&buffer[..read]);
                    if header_end.is_none() {
                        if let Some(pos) = raw.windows(4).position(|window| window == b"\r\n\r\n") {
                            let end = pos + 4;
                            header_end = Some(end);
                            let header_str = String::from_utf8_lossy(&raw[..pos]);
                            for line in header_str.lines().skip(1) {
                                if let Some((name, value)) = line.split_once(':') {
                                    if name.trim().eq_ignore_ascii_case("content-length") {
                                        content_length = value.trim().parse::<usize>().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }
                }

                let split = header_end.unwrap_or(raw.len());
                let header_text = String::from_utf8_lossy(&raw[..split]).to_string();
                let mut lines = header_text.lines();
                let request_line = lines.next().unwrap_or_default();
                let path = request_line
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_string();
                let mut headers = HashMap::new();
                for line in lines {
                    if let Some((name, value)) = line.split_once(':') {
                        headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
                    }
                }
                let body_bytes = if split <= raw.len() {
                    &raw[split..raw.len().min(split + content_length)]
                } else {
                    &[]
                };
                let body_str = String::from_utf8_lossy(body_bytes).to_string();

                captured_clone
                    .lock()
                    .expect("captured lock")
                    .push(CapturedHttpRequest {
                        path,
                        headers,
                        body: body_str,
                    });

                let payload = body.to_string();
                let reason = match status {
                    200 => "OK",
                    401 => "Unauthorized",
                    500 => "Internal Server Error",
                    _ => "Error",
                };
                let response = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                    payload.len()
                );
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        (format!("http://{addr}"), captured, handle)
    }

    #[test]
    fn duplicate_prompt_preset_remaps_children_and_orders_atomically() {
        let state = test_state("duplicate-preset");
        persist_prepared_prompt_tree(
            &state,
            json!({
                "id": "preset-1",
                "name": "Story Preset",
                "isDefault": true,
                "default": true,
                "groupOrder": ["g-child", "g-parent", "g-child"],
                "sectionOrder": ["s-2", "s-1"],
                "variableOrder": ["v-1"]
            }),
            vec![
                json!({ "id": "g-parent", "presetId": "preset-1", "name": "Parent", "parentGroupId": null }),
                json!({ "id": "g-child", "presetId": "preset-1", "name": "Child", "parentGroupId": "g-parent" }),
                json!({ "id": "g-orphan", "presetId": "preset-1", "name": "Orphan", "parentGroupId": "missing-parent" }),
            ],
            vec![
                json!({ "id": "s-1", "presetId": "preset-1", "name": "S1", "groupId": "g-parent", "sortOrder": 1 }),
                json!({ "id": "s-2", "presetId": "preset-1", "name": "S2", "groupId": "missing-group", "sortOrder": 2 }),
            ],
            vec![
                json!({ "id": "v-1", "presetId": "preset-1", "name": "Tone" }),
                json!({ "id": "v-2", "presetId": "preset-1", "name": "Pacing" }),
            ],
        )
        .expect("initial tree should persist");

        let copy = duplicate_prompt_preset(&state, "preset-1").expect("duplicate should succeed");
        let copy_id = copy["id"].as_str().expect("copy id should exist");
        assert_ne!(copy_id, "preset-1");
        assert_eq!(copy["name"], json!("Story Preset Copy"));
        assert_eq!(copy["isDefault"], json!(false));
        assert_eq!(copy["default"], json!(false));

        let bundle = prompt_preset_bundle(&state, copy_id).expect("bundle should load");
        let groups = bundle["groups"].as_array().expect("groups array");
        let sections = bundle["sections"].as_array().expect("sections array");
        let vars = bundle["choiceBlocks"].as_array().expect("variables array");
        assert_eq!(groups.len(), 3);
        assert_eq!(sections.len(), 2);
        assert_eq!(vars.len(), 2);

        let parent_copy_id = groups
            .iter()
            .find(|g| g["name"] == "Parent")
            .and_then(|g| g["id"].as_str())
            .expect("parent group copy");
        let child_copy = groups
            .iter()
            .find(|g| g["name"] == "Child")
            .expect("child group copy");
        let orphan_copy = groups
            .iter()
            .find(|g| g["name"] == "Orphan")
            .expect("orphan group copy");
        assert_eq!(child_copy["parentGroupId"], json!(parent_copy_id));
        assert!(orphan_copy["parentGroupId"].is_null());

        let s1_copy = sections.iter().find(|s| s["name"] == "S1").unwrap();
        let s2_copy = sections.iter().find(|s| s["name"] == "S2").unwrap();
        assert_eq!(s1_copy["groupId"], json!(parent_copy_id));
        assert!(s2_copy["groupId"].is_null());

        let group_order = copy["groupOrder"].as_array().unwrap();
        assert_eq!(group_order.len(), 3);
        assert_eq!(group_order[0], child_copy["id"]);
        assert_eq!(group_order[1], json!(parent_copy_id));

        let var_order = copy["variableOrder"].as_array().unwrap();
        assert_eq!(var_order.len(), 2);

        delete_prompt_preset_children(&state, copy_id).expect("children delete should succeed");
        let after_delete = prompt_preset_bundle(&state, copy_id).unwrap();
        assert_eq!(after_delete["groups"].as_array().unwrap().len(), 0);
        assert_eq!(after_delete["sections"].as_array().unwrap().len(), 0);
        assert_eq!(after_delete["choiceBlocks"].as_array().unwrap().len(), 0);

        let original_bundle = prompt_preset_bundle(&state, "preset-1").unwrap();
        assert_eq!(original_bundle["groups"].as_array().unwrap().len(), 3);
        assert!(prompt_preset_bundle(&state, "missing").unwrap().is_null());
    }

    #[test]
    fn value_string_array_and_embedding_model_handle_all_formats() {
        assert_eq!(
            value_string_array(Some(&json!(["a", "b", 123]))),
            vec!["a", "b"]
        );
        assert_eq!(
            value_string_array(Some(&json!("[\"x\",\"y\"]"))),
            vec!["x", "y"]
        );
        assert_eq!(
            value_string_array(Some(&json!(" alpha , , beta "))),
            vec!["alpha", "beta"]
        );
        assert!(value_string_array(None).is_empty());

        let conn = json!({ "embeddingModel": "emb-1", "model": "chat-1" });
        assert_eq!(
            embedding_model(&conn, Some(" explicit ")).unwrap(),
            "explicit"
        );
        assert_eq!(embedding_model(&conn, None).unwrap(), "emb-1");
        assert_eq!(
            embedding_model(&json!({ "model": "chat-1" }), Some("  ")).unwrap(),
            "chat-1"
        );
        assert_eq!(
            embedding_model(&json!({}), None)
                .expect_err("missing model should error")
                .code,
            "invalid_input"
        );
    }

    #[tokio::test]
    async fn embedding_connection_resolution_enforces_redirects_and_rejections() {
        let state = test_state("embedding-resolution");
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": LEGACY_SIDECAR_CONNECTION_ID,
                    "provider": "openai",
                    "isDefault": true,
                    "embeddingModel": "legacy-emb"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-emb",
                    "provider": "openai",
                    "embeddingModel": "text-embedding-3-small",
                    "model": "gpt-4o-mini"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-codex-redirect",
                    "provider": "openai_chatgpt",
                    "isDefault": true,
                    "embeddingConnectionId": "conn-emb"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-claude",
                    "provider": "claude_subscription"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-google-plan",
                    "provider": "google_ai_plan"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-chat-only",
                    "provider": "openai",
                    "model": "gpt-4o"
                }),
            )
            .unwrap();

        assert!(
            resolve_embedding_connection_for_id(&state, LEGACY_SIDECAR_CONNECTION_ID)
                .expect_err("legacy sidecar must be rejected")
                .message
                .contains("retired")
        );
        assert!(resolve_embedding_connection_for_id(&state, "conn-claude")
            .expect_err("claude_subscription must be rejected")
            .message
            .contains("Claude Subscription"));
        assert!(
            resolve_embedding_connection_for_id(&state, "conn-google-plan")
                .expect_err("google_ai_plan must be rejected")
                .message
                .contains("Google AI Ultra")
        );

        let (redirected_id, _) = resolve_embedding_connection_for_id(&state, "conn-codex-redirect")
            .expect("redirect to dedicated embedding connection should succeed");
        assert_eq!(redirected_id, "conn-emb");

        assert!(
            resolve_explicit_embedding_connection_async(&state, "conn-codex-redirect")
                .await
                .expect_err("explicit resolver must not follow embeddingConnectionId")
                .message
                .contains("OpenAI (ChatGPT)")
        );

        let (default_sync_id, _) =
            resolve_default_embedding_connection(&state).expect("sync default should resolve");
        assert_eq!(default_sync_id, "conn-emb");

        let (default_async_id, _) = resolve_default_embedding_connection_async(&state)
            .await
            .expect("async default should resolve through default redirect");
        assert_eq!(default_async_id, "conn-emb");

        // When no connection has an embeddingModel, default_async errors,
        // while request_model_async allows an explicit model on a chat-only connection.
        let chat_only_state = test_state("embedding-chat-only");
        chat_only_state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-plain",
                    "provider": "openai",
                    "isDefault": true,
                    "model": "gpt-4o"
                }),
            )
            .unwrap();
        assert_eq!(
            resolve_default_embedding_connection_async(&chat_only_state)
                .await
                .expect_err("missing embeddingModel should fail")
                .code,
            "invalid_input"
        );
        let (explicit_model_conn_id, _) =
            resolve_default_embedding_connection_for_request_model_async(
                &chat_only_state,
                Some("text-embedding-3-large"),
            )
            .await
            .expect("explicit model should allow connection without embeddingModel");
        assert_eq!(explicit_model_conn_id, "conn-plain");
    }

    #[test]
    fn order_embeddings_by_index_validates_ordering_duplicates_and_bounds() {
        let ordered = order_embeddings_by_index(
            &json!({
                "data": [
                    { "index": 1, "embedding": [2.0, 2.5] },
                    { "index": 0, "embedding": [1.0, 1.5] }
                ]
            }),
            2,
        )
        .expect("out-of-order indices should reorder");
        assert_eq!(ordered, vec![vec![1.0, 1.5], vec![2.0, 2.5]]);

        let unindexed = order_embeddings_by_index(
            &json!({
                "data": [
                    { "embedding": [3.0] },
                    { "embedding": [4.0] }
                ]
            }),
            2,
        )
        .expect("unindexed items should use array order");
        assert_eq!(unindexed, vec![vec![3.0], vec![4.0]]);

        for bad in [
            json!({ "data": [{ "index": 2, "embedding": [1.0] }, { "index": 0, "embedding": [2.0] }] }),
            json!({ "data": [{ "index": 0, "embedding": [1.0] }, { "index": 0, "embedding": [2.0] }] }),
            json!({ "data": [{ "index": -1, "embedding": [1.0] }] }),
            json!({ "data": [{ "index": 0, "embedding": [1.0] }] }),
            json!({ "data": [{ "index": 0, "embedding": [] }] }),
            json!({ "data": [{ "index": 0, "embedding": ["not-num"] }] }),
            json!({ "missing": [] }),
        ] {
            let expected = if bad["data"].as_array().map(Vec::len).unwrap_or(0) == 1
                && bad["data"][0]["index"] == json!(0)
                && bad["data"][0]["embedding"] == json!([1.0])
            {
                2
            } else {
                bad["data"].as_array().map(Vec::len).unwrap_or(1).max(1)
            };
            assert_eq!(
                order_embeddings_by_index(&bad, expected)
                    .expect_err("malformed embedding response must fail")
                    .code,
                "embedding_response_error"
            );
        }
    }

    #[tokio::test]
    async fn embedding_http_client_blocks_private_and_metadata_urls() {
        let _env_lock = super::super::shared::PROCESS_ENV_TEST_LOCK.lock().await;
        std::env::remove_var(EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG);

        for blocked in [
            "http://169.254.169.254/latest/meta-data",
            "http://10.0.0.5:8080/v1/embeddings",
            "http://internal.local/v1/embeddings",
        ] {
            let error = embedding_http_client(blocked)
                .await
                .expect_err("private/metadata URL must be blocked");
            assert_eq!(error.code, "invalid_input");
            assert!(error
                .message
                .contains(EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED_FLAG));
        }

        assert_eq!(
            embedding_base_url(
                &json!({ "embeddingBaseUrl": "https://example.com/v1/?api_key=secret#frag" }),
                DEFAULT_OPENAI_BASE_URL,
            ),
            "https://example.com/v1"
        );
    }

    #[tokio::test]
    async fn embed_texts_supports_openai_ollama_google_vertex_and_redacts_errors() {
        // OpenAI-compatible batched with out-of-order response
        let (base_url, captured, handle) = spawn_mock_http_server(vec![(
            200,
            json!({
                "data": [
                    { "index": 1, "embedding": [0.2, 0.3] },
                    { "index": 0, "embedding": [0.1, 0.4] }
                ]
            }),
        )])
        .await;
        let vectors = embed_texts(
            &json!({
                "provider": "openai",
                "baseUrl": base_url,
                "apiKey": "sk-test-openai"
            }),
            "text-embedding-3-small",
            &["first", "second"],
        )
        .await
        .expect("openai batch should succeed");
        handle.await.unwrap();
        assert_eq!(vectors, vec![vec![0.1, 0.4], vec![0.2, 0.3]]);
        {
            let reqs = captured.lock().unwrap();
            assert_eq!(reqs[0].path, "/embeddings");
            assert_eq!(
                reqs[0].headers.get("authorization").map(String::as_str),
                Some("Bearer sk-test-openai")
            );
        }

        // Ollama single-input
        let (ollama_url, ollama_captured, ollama_handle) = spawn_mock_http_server(vec![
            (200, json!({ "embedding": [1.0, 2.0] })),
            (200, json!({ "embedding": [3.0, 4.0] })),
        ])
        .await;
        let ollama_vectors = embed_texts(
            &json!({ "provider": "ollama", "baseUrl": ollama_url }),
            "nomic-embed-text",
            &["a", "b"],
        )
        .await
        .expect("ollama embed should succeed");
        ollama_handle.await.unwrap();
        assert_eq!(ollama_vectors, vec![vec![1.0, 2.0], vec![3.0, 4.0]]);
        assert_eq!(ollama_captured.lock().unwrap()[0].path, "/api/embeddings");

        // Google & Google Vertex
        let (google_url, google_captured, google_handle) = spawn_mock_http_server(vec![
            (200, json!({ "embedding": { "values": [0.5, 0.6] } })),
            (200, json!({ "embedding": { "values": [0.7, 0.8] } })),
        ])
        .await;
        let g_vec = embed_text(
            &json!({
                "provider": "google",
                "baseUrl": google_url,
                "apiKey": "goog-key-123"
            }),
            "text-embedding-004",
            "hello",
        )
        .await
        .expect("google embed should succeed");
        assert_eq!(g_vec, vec![0.5, 0.6]);

        let v_vec = embed_text(
            &json!({
                "provider": "google_vertex",
                "baseUrl": format!("{google_url}/v1/projects/p/locations/us/publishers/google/models"),
                "apiKey": "vertex-api-key"
            }),
            "text-embedding-005",
            "hello",
        )
        .await
        .expect("google_vertex embed should succeed");
        google_handle.await.unwrap();
        assert_eq!(v_vec, vec![0.7, 0.8]);
        {
            let g_reqs = google_captured.lock().unwrap();
            assert_eq!(
                g_reqs[0].path,
                "/v1beta/models/text-embedding-004:embedContent"
            );
            assert_eq!(
                g_reqs[0].headers.get("x-goog-api-key").map(String::as_str),
                Some("goog-key-123")
            );
            assert_eq!(
                g_reqs[1].path,
                "/v1/projects/p/locations/us/publishers/google/models/text-embedding-005:embedContent"
            );
        }

        // Non-2xx error redacts sensitive fields in details
        let (err_url, _, err_handle) = spawn_mock_http_server(vec![(
            401,
            json!({
                "error": {
                    "message": "Invalid key",
                    "apiKey": "sk-super-secret-value"
                }
            }),
        )])
        .await;
        let err = embed_texts(
            &json!({ "provider": "openai", "baseUrl": err_url, "apiKey": "sk-super-secret-value" }),
            "text-embedding-3-small",
            &["hello"],
        )
        .await
        .expect_err("401 should fail");
        err_handle.await.unwrap();
        assert_eq!(err.code, "embedding_provider_error");
        assert!(err.message.contains("401"));
        assert!(!json!(err.details)
            .to_string()
            .contains("sk-super-secret-value"));
    }

    #[tokio::test]
    async fn vectorize_lorebook_handles_exclusions_early_return_and_patching() {
        let state = test_state("vectorize-lorebook");
        state
            .storage
            .create(
                "lorebooks",
                json!({
                    "id": "lb-excluded",
                    "name": "Excluded Book",
                    "excludeFromVectorization": "true"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "lorebook-entries",
                json!({ "id": "e-ex", "lorebookId": "lb-excluded", "content": "Ignored" }),
            )
            .unwrap();

        // Excluded lorebook returns immediately without any connection configured
        let excluded_result = vectorize_lorebook(&state, "lb-excluded", json!({}))
            .await
            .expect("excluded lorebook should succeed without connection");
        assert_eq!(excluded_result["total"], json!(0));
        assert_eq!(excluded_result["vectorized"], json!(0));
        assert_eq!(excluded_result["skipped"], json!(1));

        // Active lorebook with mixed entries
        state
            .storage
            .create("lorebooks", json!({ "id": "lb-1", "name": "World Lore" }))
            .unwrap();
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "e-1",
                    "lorebookId": "lb-1",
                    "name": "Citadel",
                    "keys": ["citadel"],
                    "secondaryKeys": ["fortress", "keep"],
                    "secondary_keys": ["keep", "tower"],
                    "keysecondary": "tower, spire",
                    "description": "High walls",
                    "content": "Built on granite"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "e-existing",
                    "lorebookId": "lb-1",
                    "content": "Already embedded",
                    "embedding": [0.9, 0.1]
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "e-skip",
                    "lorebookId": "lb-1",
                    "content": "Excluded entry",
                    "excludeFromVectorization": "true"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "e-blank",
                    "lorebookId": "lb-1",
                    "content": "   "
                }),
            )
            .unwrap();

        // When filtering only already-embedded entry with onlyMissing=true, returns early with no connection!
        let early = vectorize_lorebook(
            &state,
            "lb-1",
            json!({ "entryIds": ["e-existing"], "onlyMissing": true }),
        )
        .await
        .expect("early return should not require connection");
        assert_eq!(early["total"], json!(1));
        assert_eq!(early["vectorized"], json!(0));
        assert_eq!(early["skipped"], json!(1));

        // Now configure mock embedding connection and run full vectorization
        let (mock_url, captured, handle) = spawn_mock_http_server(vec![(
            200,
            json!({ "data": [{ "index": 0, "embedding": [0.25, 0.75] }] }),
        )])
        .await;
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "conn-vec",
                    "provider": "openai",
                    "baseUrl": mock_url,
                    "isDefault": true,
                    "embeddingModel": "text-embedding-3-small"
                }),
            )
            .unwrap();

        let result = vectorize_lorebook(&state, "lb-1", json!({}))
            .await
            .expect("vectorization should succeed");
        handle.await.unwrap();

        assert_eq!(result["success"], json!(true));
        assert_eq!(result["lorebookId"], json!("lb-1"));
        assert_eq!(result["model"], json!("text-embedding-3-small"));
        assert_eq!(result["total"], json!(3));
        assert_eq!(result["vectorized"], json!(1));
        assert_eq!(result["skipped"], json!(3));

        let sent_body: Value = serde_json::from_str(&captured.lock().unwrap()[0].body).unwrap();
        assert_eq!(
            sent_body["input"],
            json!(["Citadel\ncitadel, fortress, keep, tower, spire\nHigh walls\nBuilt on granite"])
        );

        let patched = state
            .storage
            .get("lorebook-entries", "e-1")
            .unwrap()
            .unwrap();
        assert_eq!(patched["embedding"], json!([0.25, 0.75]));
        assert_eq!(patched["embeddingModel"], json!("text-embedding-3-small"));
        assert_eq!(patched["embeddingConnectionId"], json!("conn-vec"));
        assert!(patched["embeddingUpdatedAt"].as_str().is_some());
    }
}
