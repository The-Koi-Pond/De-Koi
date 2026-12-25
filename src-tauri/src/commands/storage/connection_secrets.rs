use super::shared::{get_required, normalize_update_patch};
use crate::state::AppState;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{ensure_object, AppError, AppResult};
use rand::{rngs::SysRng, TryRng};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;

pub(crate) const API_KEY_MASK: &str = "••••••••";
const SECRET_VERSION: &str = "v1";
const SECRET_VERSION_V2: &str = "v2";
const MASTER_KEY_FILE: &str = "connection-master.key";

pub(crate) const SECRET_DOMAIN_CONNECTION: &str = "connection";
pub(crate) const SECRET_DOMAIN_GOOGLE_AI_PLAN: &str = "google-ai-plan";
pub(crate) const SECRET_DOMAIN_SPOTIFY: &str = "spotify";
pub(crate) const SECRET_DOMAIN_SPOTIFY_SIGN_IN: &str = "spotify-sign-in";
pub(crate) const SECRET_DOMAIN_TTS: &str = "tts";
pub(crate) const SECRET_DOMAIN_GIPHY: &str = "giphy";
pub(crate) const SECRET_DOMAIN_BOT_BROWSER: &str = "bot-browser";

const LEGACY_SPOTIFY_AGENT_TOKEN_FIELDS: &[&str] = &[
    "spotifyAccessToken",
    "spotifyRefreshToken",
    "spotifyAccessTokenEncrypted",
    "spotifyRefreshTokenEncrypted",
    "spotifyExpiresAt",
    "spotifyScope",
];

pub(crate) fn is_reserved_app_settings_id(id: &str) -> bool {
    let trimmed = id.trim();
    matches!(
        trimmed,
        "google-ai-plan-auth" | "music-spotify-account" | "tts" | "giphy"
    ) || trimmed.starts_with("music-spotify-sign-in-")
        || trimmed.starts_with("music-spotify-pending-")
        || trimmed.starts_with("bot-browser-")
}

fn is_omitted_export_app_settings_id(id: &str) -> bool {
    let trimmed = id.trim();
    matches!(
        trimmed,
        "google-ai-plan-auth" | "music-spotify-account" | "giphy"
    ) || trimmed.starts_with("music-spotify-sign-in-")
        || trimmed.starts_with("music-spotify-pending-")
        || trimmed.starts_with("bot-browser-")
}

fn strip_encrypted_secret_fields_recursive(value: &mut Value) {
    match value {
        Value::Array(items) => {
            for item in items {
                strip_encrypted_secret_fields_recursive(item);
            }
        }
        Value::Object(object) => {
            object.retain(|key, _| {
                !matches!(
                    key.as_str(),
                    "apiKeyEncrypted"
                        | "credentialEncrypted"
                        | "refreshTokenEncrypted"
                        | "accessTokenEncrypted"
                        | "verifierEncrypted"
                        | "encryptedValue"
                )
            });
            for child in object.values_mut() {
                strip_encrypted_secret_fields_recursive(child);
            }
        }
        _ => {}
    }
}

/// Scrubs credentials from an `"app-settings"` row for portable exports/backups.
/// Returns `false` if the entire row is server-owned auth/credential state and
/// should be omitted from the export.
pub(crate) fn scrub_app_settings_row_for_export(row: &mut Value) -> bool {
    let Some(object) = row.as_object_mut() else {
        return true;
    };
    let id = object
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if is_omitted_export_app_settings_id(&id) {
        return false;
    }
    if id == "tts" {
        object.remove("apiKey");
        object.remove("apiKeyEncrypted");
        if let Some(value_obj) = object.get_mut("value").and_then(Value::as_object_mut) {
            value_obj.remove("apiKeyEncrypted");
            if value_obj.contains_key("apiKey") {
                value_obj.insert("apiKey".to_string(), Value::String(String::new()));
            }
        }
    }
    strip_encrypted_secret_fields_recursive(row);
    true
}

pub(crate) fn scrub_app_settings_value_for_export(value: &mut Value) {
    if let Value::Array(rows) = value {
        rows.retain_mut(scrub_app_settings_row_for_export);
    } else if value.is_object() && !scrub_app_settings_row_for_export(value) {
        *value = Value::Null;
    }
}

pub(crate) fn app_settings_for_export(state: &AppState) -> AppResult<Vec<Value>> {
    let mut rows = state.storage.list("app-settings")?;
    rows.retain_mut(scrub_app_settings_row_for_export);
    Ok(rows)
}

pub(crate) fn redact_chat_row_for_export(row: &mut Value) {
    let Some(object) = row.as_object_mut() else {
        return;
    };
    match object.get_mut("metadata") {
        Some(Value::Object(metadata)) => {
            metadata.remove("discordWebhookUrl");
            metadata.remove("discord_webhook_url");
        }
        Some(Value::String(raw)) => {
            if let Ok(mut parsed) = serde_json::from_str::<Value>(raw) {
                if let Some(metadata) = parsed.as_object_mut() {
                    let removed_camel = metadata.remove("discordWebhookUrl").is_some();
                    let removed_snake = metadata.remove("discord_webhook_url").is_some();
                    if removed_camel || removed_snake {
                        if let Ok(serialized) = serde_json::to_string(&parsed) {
                            *raw = serialized;
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

pub(crate) fn redact_chats_value_for_export(value: &mut Value) {
    match value {
        Value::Array(rows) => {
            for row in rows {
                redact_chat_row_for_export(row);
            }
        }
        Value::Object(_) => redact_chat_row_for_export(value),
        _ => {}
    }
}

pub(crate) fn chats_for_export(state: &AppState) -> AppResult<Vec<Value>> {
    let mut rows = state.storage.list("chats")?;
    for row in &mut rows {
        redact_chat_row_for_export(row);
    }
    Ok(rows)
}

pub(crate) fn redact_agent_row_for_export(row: &mut Value) {
    let Some(object) = row.as_object_mut() else {
        return;
    };
    for field in LEGACY_SPOTIFY_AGENT_TOKEN_FIELDS {
        object.remove(*field);
    }
    match object.get_mut("settings") {
        Some(Value::Object(settings)) => {
            for field in LEGACY_SPOTIFY_AGENT_TOKEN_FIELDS {
                settings.remove(*field);
            }
        }
        Some(Value::String(raw)) => {
            if let Ok(mut parsed) = serde_json::from_str::<Value>(raw) {
                if let Some(settings) = parsed.as_object_mut() {
                    let mut changed = false;
                    for field in LEGACY_SPOTIFY_AGENT_TOKEN_FIELDS {
                        if settings.remove(*field).is_some() {
                            changed = true;
                        }
                    }
                    if changed {
                        if let Ok(serialized) = serde_json::to_string(&parsed) {
                            *raw = serialized;
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

pub(crate) fn redact_agents_value_for_export(value: &mut Value) {
    match value {
        Value::Array(rows) => {
            for row in rows {
                redact_agent_row_for_export(row);
            }
        }
        Value::Object(_) => redact_agent_row_for_export(value),
        _ => {}
    }
}

pub(crate) fn agents_for_export(state: &AppState) -> AppResult<Vec<Value>> {
    let mut rows = state.storage.list("agents")?;
    for row in &mut rows {
        redact_agent_row_for_export(row);
    }
    Ok(rows)
}

fn is_masked_api_key(value: &str) -> bool {
    value.trim() == API_KEY_MASK
}

fn has_stored_secret_value(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty() && !is_masked_api_key(value)
}

pub(crate) fn mask_connection_for_read(value: &mut Value) {
    let Some(object) = value.as_object_mut() else {
        return;
    };
    let has_secret = object
        .get("apiKeyEncrypted")
        .and_then(Value::as_str)
        .is_some_and(has_stored_secret_value)
        || object
            .get("apiKey")
            .and_then(Value::as_str)
            .is_some_and(has_stored_secret_value);
    object.remove("apiKeyEncrypted");
    object.remove("apiKeyHash");
    object.remove("apiKeyMasked");
    object.insert("hasApiKey".to_string(), Value::Bool(has_secret));
    if has_secret {
        object.insert(
            "apiKey".to_string(),
            Value::String(API_KEY_MASK.to_string()),
        );
    } else {
        object.remove("apiKey");
    }
}

pub(crate) fn mask_connection_rows_for_read(rows: &mut [Value]) {
    for row in rows {
        mask_connection_for_read(row);
    }
}

pub(crate) fn prepare_connection_for_external_create(
    state: &AppState,
    value: Value,
) -> AppResult<Value> {
    let mut object = ensure_object(value)?;
    object.remove("apiKeyEncrypted");
    normalize_connection_secret_object(state, &mut object, true)?;
    Ok(Value::Object(object))
}

pub(crate) fn prepare_connection_for_create(state: &AppState, value: Value) -> AppResult<Value> {
    let mut object = ensure_object(value)?;
    normalize_connection_secret_object(state, &mut object, true)?;
    Ok(Value::Object(object))
}

pub(crate) fn url_origin_key(raw: &str) -> Option<(String, String, Option<u16>)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    let host = parsed
        .host_str()?
        .trim_end_matches('.')
        .to_ascii_lowercase();
    Some((
        parsed.scheme().to_ascii_lowercase(),
        host,
        parsed.port_or_known_default(),
    ))
}

fn default_provider_origin_url(provider: &str) -> Option<&'static str> {
    match provider {
        "openai" => Some("https://api.openai.com/v1"),
        "anthropic" => Some("https://api.anthropic.com"),
        "google" | "gemini" => Some("https://generativelanguage.googleapis.com"),
        "openrouter" => Some("https://openrouter.ai/api/v1"),
        "deepseek" => Some("https://api.deepseek.com/v1"),
        "xai" => Some("https://api.x.ai/v1"),
        "groq" => Some("https://api.groq.com/openai/v1"),
        "mistral" => Some("https://api.mistral.ai/v1"),
        "together" => Some("https://api.together.xyz/v1"),
        "fireworks" => Some("https://api.fireworks.ai/inference/v1"),
        "perplexity" => Some("https://api.perplexity.ai"),
        "cohere" => Some("https://api.cohere.com"),
        "novelai" => Some("https://api.novelai.net"),
        _ => None,
    }
}

fn normalized_provider_name(object: &Map<String, Value>) -> String {
    object
        .get("provider")
        .and_then(Value::as_str)
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "openai".to_string())
}

fn normalized_image_subprovider(object: &Map<String, Value>) -> String {
    ["imageGenerationSource", "imageService", "service", "model"]
        .into_iter()
        .filter_map(|key| object.get(key).and_then(Value::as_str))
        .map(|value| value.trim().to_ascii_lowercase())
        .find(|value| !value.is_empty())
        .unwrap_or_default()
}

fn connection_endpoint_changed(existing: &Map<String, Value>, patch: &Map<String, Value>) -> bool {
    let prev_provider = normalized_provider_name(existing);
    let mut merged = existing.clone();
    for (key, value) in patch {
        merged.insert(key.clone(), value.clone());
    }
    let next_provider = normalized_provider_name(&merged);
    if patch.contains_key("provider") && next_provider != prev_provider {
        return true;
    }
    if next_provider == "image_generation"
        && ["imageGenerationSource", "imageService", "service", "model"]
            .into_iter()
            .any(|key| patch.contains_key(key))
        && normalized_image_subprovider(&merged) != normalized_image_subprovider(existing)
    {
        return true;
    }
    patch.get("baseUrl").is_some_and(|next_value| {
        let next_raw = next_value.as_str().map(str::trim).unwrap_or_default();
        let prev_raw = existing
            .get("baseUrl")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default();
        if next_raw == prev_raw {
            return false;
        }
        let prev_effective = if prev_raw.is_empty() {
            default_provider_origin_url(&prev_provider).unwrap_or("")
        } else {
            prev_raw
        };
        let next_effective = if next_raw.is_empty() {
            default_provider_origin_url(&next_provider).unwrap_or("")
        } else {
            next_raw
        };
        if prev_effective.is_empty() || next_effective.is_empty() {
            return prev_effective != next_effective;
        }
        match (
            url_origin_key(next_effective),
            url_origin_key(prev_effective),
        ) {
            (Some(next_origin), Some(prev_origin)) => next_origin != prev_origin,
            _ => true,
        }
    })
}

pub(crate) fn patch_connection(state: &AppState, id: &str, patch: Value) -> AppResult<Value> {
    let mut patch = ensure_object(patch)?;
    patch.remove("apiKeyEncrypted");
    let fresh_api_key_supplied = patch
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|value| !value.is_empty() && !is_masked_api_key(value));
    let explicit_api_key = patch.contains_key("apiKey");
    let id_owned = id.to_string();
    let updated =
        state
            .storage
            .update_collections_atomically(vec!["connections"], move |collections| {
                let rows = collections[0].rows_mut();
                let row = rows
                    .iter_mut()
                    .find(|row| row.get("id").and_then(Value::as_str) == Some(id_owned.as_str()))
                    .ok_or_else(|| {
                        AppError::not_found(format!("connections/{id_owned} was not found"))
                    })?;
                let object = row
                    .as_object_mut()
                    .ok_or_else(|| AppError::invalid_input("Stored record is not an object"))?;
                let clear_secret_for_endpoint_change =
                    connection_endpoint_changed(object, &patch) && !fresh_api_key_supplied;
                for (key, value) in &patch {
                    object.insert(key.clone(), value.clone());
                }
                if clear_secret_for_endpoint_change {
                    object.remove("apiKeyEncrypted");
                    object.remove("apiKey");
                }
                normalize_connection_secret_object(state, object, explicit_api_key)?;
                object.insert(
                    "updatedAt".to_string(),
                    Value::String(marinara_core::now_iso()),
                );
                Ok(Value::Object(object.clone()))
            })?;
    let mut masked = updated;
    mask_connection_for_read(&mut masked);
    Ok(masked)
}

pub(crate) fn save_default_parameters(
    state: &AppState,
    id: &str,
    params: Value,
) -> AppResult<Value> {
    if !params.is_object() && !params.is_null() {
        return Err(AppError::invalid_input(
            "defaultParameters must be a JSON object or null",
        ));
    }
    let patch = normalize_update_patch(
        "connections",
        json!({
            "defaultParameters": params,
        }),
    )?;
    patch_connection(state, id, patch)
}

pub(crate) fn connection_for_runtime(state: &AppState, id: &str) -> AppResult<Value> {
    let raw = get_required(state, "connections", id)?;
    materialize_connection_for_runtime(state, raw)
}

pub(crate) fn connections_for_runtime(state: &AppState) -> AppResult<Vec<Value>> {
    state
        .storage
        .list("connections")?
        .into_iter()
        .map(|row| materialize_connection_for_runtime(state, row))
        .collect()
}

pub(crate) fn connections_for_export(state: &AppState) -> AppResult<Vec<Value>> {
    state
        .storage
        .list("connections")?
        .into_iter()
        .map(|mut connection| {
            mask_connection_for_read(&mut connection);
            Ok(connection)
        })
        .collect()
}

pub(crate) fn materialize_connection_for_runtime(
    state: &AppState,
    mut connection: Value,
) -> AppResult<Value> {
    let Some(object) = connection.as_object_mut() else {
        return Ok(connection);
    };
    if let Some(secret) = object
        .get("apiKeyEncrypted")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if is_masked_api_key(secret) {
            object.remove("apiKeyEncrypted");
        } else {
            let api_key = decrypt_secret_with_aad(state, secret, SECRET_DOMAIN_CONNECTION)?;
            object.insert("apiKey".to_string(), Value::String(api_key));
            return Ok(connection);
        }
    }
    if object
        .get("apiKey")
        .and_then(Value::as_str)
        .is_some_and(is_masked_api_key)
    {
        object.remove("apiKey");
        return Ok(connection);
    }
    if let Some(api_key) = object
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != API_KEY_MASK)
        .map(ToOwned::to_owned)
    {
        let connection_id = object
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        if let Some(connection_id) = connection_id {
            migrate_legacy_api_key(state, &connection_id, &api_key).ok();
        }
        object.insert("apiKey".to_string(), Value::String(api_key));
    }
    Ok(connection)
}

fn normalize_connection_secret_object(
    state: &AppState,
    object: &mut Map<String, Value>,
    explicit_api_key: bool,
) -> AppResult<()> {
    object.remove("apiKeyMasked");
    object.remove("hasApiKey");
    object.remove("apiKeyHash");
    if object
        .get("apiKeyEncrypted")
        .and_then(Value::as_str)
        .is_some_and(|value| !has_stored_secret_value(value))
    {
        object.remove("apiKeyEncrypted");
    }
    let provider = object
        .get("provider")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let local_auth_provider = matches!(
        provider,
        "openai_chatgpt" | "claude_subscription" | "google_ai_plan"
    );
    let api_key = object
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .map(ToOwned::to_owned);

    if explicit_api_key {
        match api_key.as_deref() {
            Some(value) if !value.is_empty() && value != API_KEY_MASK => {
                object.insert(
                    "apiKeyEncrypted".to_string(),
                    Value::String(encrypt_secret_with_aad(
                        state,
                        value,
                        SECRET_DOMAIN_CONNECTION,
                    )?),
                );
                object.remove("apiKey");
            }
            Some(_) if local_auth_provider => {
                object.remove("apiKey");
                object.remove("apiKeyEncrypted");
            }
            _ => {
                object.remove("apiKey");
            }
        }
        return Ok(());
    }

    if let Some(value) = api_key.as_deref().filter(|value| !value.is_empty()) {
        if value != API_KEY_MASK {
            object.insert(
                "apiKeyEncrypted".to_string(),
                Value::String(encrypt_secret_with_aad(
                    state,
                    value,
                    SECRET_DOMAIN_CONNECTION,
                )?),
            );
        }
        object.remove("apiKey");
    }
    Ok(())
}

fn migrate_legacy_api_key(state: &AppState, id: &str, api_key: &str) -> AppResult<()> {
    state
        .storage
        .patch_with("connections", id, json!({}), |object, _| {
            if object
                .get("apiKeyEncrypted")
                .and_then(Value::as_str)
                .is_some_and(|value| !value.trim().is_empty())
            {
                object.remove("apiKey");
                return Ok(());
            }
            object.insert(
                "apiKeyEncrypted".to_string(),
                Value::String(encrypt_secret_with_aad(
                    state,
                    api_key,
                    SECRET_DOMAIN_CONNECTION,
                )?),
            );
            object.remove("apiKey");
            Ok(())
        })
        .map(|_| ())
}

pub(crate) fn encrypt_secret_with_aad(
    state: &AppState,
    value: &str,
    domain: &str,
) -> AppResult<String> {
    let key = master_key(state)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret key"))?;
    let mut nonce = [0u8; 12];
    SysRng.try_fill_bytes(&mut nonce).map_err(|_| {
        AppError::new(
            "connection_secret_error",
            "Failed to generate encryption nonce",
        )
    })?;
    let cipher_nonce = Nonce::try_from(nonce.as_slice())
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret nonce"))?;
    let ciphertext = cipher
        .encrypt(
            &cipher_nonce,
            Payload {
                msg: value.as_bytes(),
                aad: domain.as_bytes(),
            },
        )
        .map_err(|_| AppError::new("connection_secret_error", "Failed to encrypt secret"))?;
    Ok(format!(
        "{SECRET_VERSION_V2}:{}:{}",
        general_purpose::STANDARD_NO_PAD.encode(nonce),
        general_purpose::STANDARD_NO_PAD.encode(ciphertext)
    ))
}

pub(crate) fn decrypt_secret_with_aad(
    state: &AppState,
    value: &str,
    domain: &str,
) -> AppResult<String> {
    let mut parts = value.split(':');
    let version = parts.next().unwrap_or_default();
    if version == SECRET_VERSION {
        return decrypt_secret(state, value);
    }
    let nonce = parts.next().unwrap_or_default();
    let ciphertext = parts.next().unwrap_or_default();
    if version != SECRET_VERSION_V2 || parts.next().is_some() {
        return Err(decrypt_error());
    }
    let nonce = general_purpose::STANDARD_NO_PAD
        .decode(nonce)
        .map_err(|_| decrypt_error())?;
    let ciphertext = general_purpose::STANDARD_NO_PAD
        .decode(ciphertext)
        .map_err(|_| decrypt_error())?;
    if nonce.len() != 12 {
        return Err(decrypt_error());
    }
    let nonce = Nonce::try_from(nonce.as_slice()).map_err(|_| decrypt_error())?;
    let key = master_key(state)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret key"))?;
    let plaintext = cipher
        .decrypt(
            &nonce,
            Payload {
                msg: ciphertext.as_ref(),
                aad: domain.as_bytes(),
            },
        )
        .map_err(|_| decrypt_error())?;
    String::from_utf8(plaintext).map_err(|_| decrypt_error())
}

#[cfg(test)]
pub(crate) fn encrypt_secret(state: &AppState, value: &str) -> AppResult<String> {
    let key = master_key(state)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret key"))?;
    let mut nonce = [0u8; 12];
    SysRng.try_fill_bytes(&mut nonce).map_err(|_| {
        AppError::new(
            "connection_secret_error",
            "Failed to generate encryption nonce",
        )
    })?;
    let cipher_nonce = Nonce::try_from(nonce.as_slice())
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret nonce"))?;
    let ciphertext = cipher
        .encrypt(&cipher_nonce, value.as_bytes())
        .map_err(|_| AppError::new("connection_secret_error", "Failed to encrypt secret"))?;
    Ok(format!(
        "{SECRET_VERSION}:{}:{}",
        general_purpose::STANDARD_NO_PAD.encode(nonce),
        general_purpose::STANDARD_NO_PAD.encode(ciphertext)
    ))
}

pub(crate) fn decrypt_secret(state: &AppState, value: &str) -> AppResult<String> {
    let mut parts = value.split(':');
    let version = parts.next().unwrap_or_default();
    let nonce = parts.next().unwrap_or_default();
    let ciphertext = parts.next().unwrap_or_default();
    if version != SECRET_VERSION || parts.next().is_some() {
        return Err(decrypt_error());
    }
    let nonce = general_purpose::STANDARD_NO_PAD
        .decode(nonce)
        .map_err(|_| decrypt_error())?;
    let ciphertext = general_purpose::STANDARD_NO_PAD
        .decode(ciphertext)
        .map_err(|_| decrypt_error())?;
    if nonce.len() != 12 {
        return Err(decrypt_error());
    }
    let nonce = Nonce::try_from(nonce.as_slice()).map_err(|_| decrypt_error())?;
    let key = master_key(state)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| AppError::new("connection_secret_error", "Invalid connection secret key"))?;
    let plaintext = cipher
        .decrypt(&nonce, ciphertext.as_ref())
        .map_err(|_| decrypt_error())?;
    String::from_utf8(plaintext).map_err(|_| decrypt_error())
}

fn decrypt_error() -> AppError {
    AppError::new(
        "connection_secret_error",
        "Stored secret could not be decrypted. Re-enter the credential.",
    )
}

fn master_key(state: &AppState) -> AppResult<[u8; 32]> {
    let dir = state.data_dir.join("secrets");
    fs::create_dir_all(&dir)?;
    harden_secret_directory_permissions(&dir)?;
    let path = dir.join(MASTER_KEY_FILE);
    if path.exists() {
        harden_master_key_permissions(&path)?;
        let encoded = fs::read_to_string(&path)?;
        let decoded = general_purpose::STANDARD_NO_PAD
            .decode(encoded.trim())
            .map_err(|_| {
                AppError::new(
                    "connection_secret_error",
                    "Connection secret key is invalid",
                )
            })?;
        return key_from_bytes(&decoded);
    }
    let mut key = [0u8; 32];
    SysRng.try_fill_bytes(&mut key).map_err(|_| {
        AppError::new(
            "connection_secret_error",
            "Failed to generate connection secret key",
        )
    })?;
    let encoded = general_purpose::STANDARD_NO_PAD.encode(key);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(owner_only_file_mode());
    }
    let mut file = options.open(&path)?;
    file.write_all(encoded.as_bytes())?;
    file.sync_all()?;
    harden_master_key_permissions(&path)?;
    Ok(key)
}

#[cfg(any(unix, test))]
const fn owner_only_file_mode() -> u32 {
    0o600
}

#[cfg(unix)]
fn harden_secret_directory_permissions(path: &std::path::Path) -> AppResult<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(AppError::from)
}

#[cfg(not(unix))]
fn harden_secret_directory_permissions(_path: &std::path::Path) -> AppResult<()> {
    Ok(())
}

#[cfg(unix)]
fn harden_master_key_permissions(path: &std::path::Path) -> AppResult<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(owner_only_file_mode()))
        .map_err(AppError::from)
}

#[cfg(not(unix))]
fn harden_master_key_permissions(_path: &std::path::Path) -> AppResult<()> {
    Ok(())
}

fn key_from_bytes(bytes: &[u8]) -> AppResult<[u8; 32]> {
    if bytes.len() == 32 {
        let mut key = [0u8; 32];
        key.copy_from_slice(bytes);
        return Ok(key);
    }
    let hash = Sha256::digest(bytes);
    let mut key = [0u8; 32];
    key.copy_from_slice(&hash);
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> (AppState, std::path::PathBuf) {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("de-koi-{label}-{}-{suffix}", std::process::id()));
        let state =
            AppState::from_data_dir(&root, Vec::new()).expect("test state should initialize");
        (state, root)
    }

    #[test]
    fn connection_secret_round_trip_preserves_existing_ciphertext_contract() {
        let (state, root) = test_state("secret-round-trip");
        let encrypted = encrypt_secret(&state, "provider-secret").expect("secret should encrypt");

        assert!(encrypted.starts_with("v1:"));
        assert_eq!(
            decrypt_secret(&state, &encrypted).expect("secret should decrypt"),
            "provider-secret"
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn decrypt_secret_accepts_legacy_v1_ciphertext_fixture() {
        let (state, root) = test_state("legacy-secret");
        let key_dir = state.data_dir.join("secrets");
        std::fs::create_dir_all(&key_dir).expect("secret key directory should be created");
        std::fs::write(
            key_dir.join(MASTER_KEY_FILE),
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
        )
        .expect("legacy master key fixture should be written");

        let stored = "v1:AAECAwQFBgcICQoL:K2exeqac72v/LuHi1YwKQPCz5EaVD/1Px7sq4oqLHQu52f3FIuA";
        assert_eq!(
            decrypt_secret(&state, stored).expect("legacy secret should decrypt"),
            "legacy-provider-secret"
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn master_key_owner_only_mode_is_restrictive() {
        assert_eq!(owner_only_file_mode(), 0o600);
    }

    #[test]
    fn domain_separated_secrets_reject_cross_domain_decryption() {
        let (state, root) = test_state("secret-aad");
        let tts_cipher = encrypt_secret_with_aad(&state, "tts-secret", SECRET_DOMAIN_TTS)
            .expect("v2 secret should encrypt");
        assert!(tts_cipher.starts_with("v2:"));
        assert_eq!(
            decrypt_secret_with_aad(&state, &tts_cipher, SECRET_DOMAIN_TTS)
                .expect("matching domain should decrypt"),
            "tts-secret"
        );
        assert!(
            decrypt_secret_with_aad(&state, &tts_cipher, SECRET_DOMAIN_CONNECTION).is_err(),
            "cross-domain ciphertext must not decrypt under connection domain"
        );

        let prepared = prepare_connection_for_external_create(
            &state,
            json!({
                "name": "External",
                "provider": "openai",
                "apiKeyEncrypted": tts_cipher,
            }),
        )
        .expect("external create should strip caller apiKeyEncrypted");
        assert!(prepared.get("apiKeyEncrypted").is_none());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn export_scrubbers_strip_app_settings_chat_webhooks_and_legacy_agent_tokens() {
        let mut settings = json!([
            { "id": "ui", "value": { "theme": "pond" } },
            { "id": "google-ai-plan-auth", "value": { "credentialEncrypted": "v2:a:b" } },
            { "id": "music-spotify-account", "refreshTokenEncrypted": "v2:a:b" },
            { "id": "giphy", "apiKey": "plain-giphy" },
            { "id": "tts", "value": { "enabled": true, "apiKey": "plain-tts", "apiKeyEncrypted": "v2:a:b" } }
        ]);
        scrub_app_settings_value_for_export(&mut settings);
        let rows = settings.as_array().expect("array");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], "ui");
        assert_eq!(rows[1]["id"], "tts");
        assert_eq!(rows[1]["value"]["enabled"], true);
        assert_eq!(rows[1]["value"]["apiKey"], "");
        assert!(rows[1]["value"].get("apiKeyEncrypted").is_none());

        let mut chat = json!({
            "id": "chat-1",
            "metadata": {
                "discordWebhookUrl": "https://discord.com/api/webhooks/1/secret",
                "title": "keep"
            }
        });
        redact_chat_row_for_export(&mut chat);
        assert!(chat["metadata"].get("discordWebhookUrl").is_none());
        assert_eq!(chat["metadata"]["title"], "keep");

        let mut agent = json!({
            "id": "agent-1",
            "settings": {
                "spotifyAccessToken": "tok-a",
                "spotifyRefreshToken": "tok-r",
                "clientId": "keep-id"
            }
        });
        redact_agent_row_for_export(&mut agent);
        assert!(agent["settings"].get("spotifyAccessToken").is_none());
        assert!(agent["settings"].get("spotifyRefreshToken").is_none());
        assert_eq!(agent["settings"]["clientId"], "keep-id");
    }

    #[test]
    fn patch_connection_clears_saved_api_key_on_base_url_origin_or_provider_change() {
        let (state, root) = test_state("clear-secret-on-endpoint-change");
        let prepared = prepare_connection_for_external_create(
            &state,
            json!({
                "id": "conn-endpoint",
                "name": "OpenAI",
                "provider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-original-secret"
            }),
        )
        .expect("connection should prepare");
        let mut created = state
            .storage
            .create("connections", prepared)
            .expect("connection should create");
        mask_connection_for_read(&mut created);
        assert_eq!(created["hasApiKey"], json!(true));

        let same_origin = patch_connection(
            &state,
            "conn-endpoint",
            json!({
                "baseUrl": "https://api.openai.com/v1/chat",
                "apiKey": API_KEY_MASK
            }),
        )
        .expect("same-origin update should succeed");
        assert_eq!(same_origin["hasApiKey"], json!(true));

        let cross_origin = patch_connection(
            &state,
            "conn-endpoint",
            json!({
                "baseUrl": "https://evil.example/v1",
                "apiKey": API_KEY_MASK
            }),
        )
        .expect("cross-origin update should succeed");
        assert_eq!(cross_origin["hasApiKey"], json!(false));
        let runtime = connection_for_runtime(&state, "conn-endpoint").expect("runtime read");
        assert!(runtime.get("apiKey").is_none());

        let rekeyed = patch_connection(
            &state,
            "conn-endpoint",
            json!({ "apiKey": "sk-rekeyed-secret" }),
        )
        .expect("rekey should succeed");
        assert_eq!(rekeyed["hasApiKey"], json!(true));

        let switched_provider =
            patch_connection(&state, "conn-endpoint", json!({ "provider": "anthropic" }))
                .expect("provider switch should succeed");
        assert_eq!(switched_provider["hasApiKey"], json!(false));

        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn existing_master_key_permissions_are_hardened_when_loaded() {
        use std::os::unix::fs::PermissionsExt;

        let (state, root) = test_state("secret-permissions");
        encrypt_secret(&state, "first").expect("master key should be created");
        let key_path = state.data_dir.join("secrets").join(MASTER_KEY_FILE);
        std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o644))
            .expect("test should broaden key permissions");

        encrypt_secret(&state, "second").expect("existing master key should load");

        let mode = std::fs::metadata(&key_path)
            .expect("key metadata should load")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
        let _ = std::fs::remove_dir_all(root);
    }
}
