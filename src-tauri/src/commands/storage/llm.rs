use super::*;
use super::{prompts, sidecar};
#[cfg(any(test, all(target_os = "linux", target_env = "gnu")))]
use crate::performance_diagnostics::enabled_env_flag_value;
use marinara_security::{
    is_allowed_provider_url, is_forbidden_provider_resolved_ip, is_loopback_provider_host,
    redact_sensitive_text,
};
use std::net::{IpAddr, SocketAddr};

const PROVIDER_LOCAL_URLS_ENABLED_FLAG: &str = "PROVIDER_LOCAL_URLS_ENABLED";
const IMAGE_LOCAL_URLS_ENABLED_FLAG: &str = "IMAGE_LOCAL_URLS_ENABLED";
const TRIM_AFTER_LLM_REQUEST_FLAG: &str = "DE_KOI_TRIM_AFTER_LLM_REQUEST";
const PROVIDER_CONFIG_MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024;

#[cfg(any(test, all(target_os = "linux", target_env = "gnu")))]
fn run_allocator_trim_if_enabled(
    value: Option<&str>,
    trim: impl FnOnce() -> std::ffi::c_int,
) -> bool {
    if !enabled_env_flag_value(value) {
        return false;
    }
    let _ = trim();
    true
}

fn release_unused_llm_request_memory() {
    let configured = std::env::var(TRIM_AFTER_LLM_REQUEST_FLAG).ok();
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    run_allocator_trim_if_enabled(configured.as_deref(), || {
        // SAFETY: malloc_trim is a process-wide glibc allocator operation. It does not
        // invalidate live allocations and is called only after the LLM request future
        // has dropped its transient prompt and provider buffers.
        unsafe { libc::malloc_trim(0) }
    });
    #[cfg(not(all(target_os = "linux", target_env = "gnu")))]
    let _ = configured;
}

pub(crate) fn resolve_llm_connection_for_request(
    state: &AppState,
    body: &Value,
) -> AppResult<Value> {
    if let Some(connection) = body.get("connection").filter(|value| value.is_object()) {
        return Ok(connection.clone());
    }
    if let Some(connection_id) = body
        .get("connectionId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
    {
        if sidecar::is_sidecar_connection_id(connection_id) {
            return Err(AppError::invalid_input(
                "Local Model is only available through async LLM runtime commands",
            ));
        }
        return connection_secrets::connection_for_runtime(state, connection_id);
    }
    if body.get("provider").is_some() && body.get("model").is_some() {
        return Ok(body.clone());
    }
    let connections = connection_secrets::connections_for_runtime(state)?;
    if let Some(default) = connections
        .iter()
        .find(|connection| {
            connection
                .get("isDefault")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .cloned()
    {
        return Ok(default);
    }
    connections
        .into_iter()
        .next()
        .ok_or_else(|| AppError::invalid_input("No LLM connection is configured"))
}

async fn resolve_llm_connection_for_request_async(
    state: &AppState,
    body: &Value,
) -> AppResult<Value> {
    if let Some(connection) = body.get("connection").filter(|value| value.is_object()) {
        return Ok(connection.clone());
    }
    if let Some(connection_id) = body
        .get("connectionId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
    {
        if sidecar::is_sidecar_connection_id(connection_id) {
            return sidecar::runtime_connection_value(state, true).await;
        }
        return connection_secrets::connection_for_runtime(state, connection_id);
    }
    if body.get("provider").is_some() && body.get("model").is_some() {
        return Ok(body.clone());
    }
    let connections = connection_secrets::connections_for_runtime(state)?;
    if let Some(default) = connections
        .iter()
        .find(|connection| {
            connection
                .get("isDefault")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .cloned()
    {
        return Ok(default);
    }
    connections
        .into_iter()
        .next()
        .ok_or_else(|| AppError::invalid_input("No LLM connection is configured"))
}

pub(crate) async fn llm_request_from_body(
    state: &AppState,
    body: Value,
) -> AppResult<marinara_llm::LlmRequest> {
    let messages = llm_messages_from_body(&body)?;
    let parameters = llm_parameters_from_body(&body)?;
    let tools = llm_tools_from_body(&body)?;
    let connection = resolve_llm_connection_for_request_async(state, &body).await?;
    Ok(marinara_llm::LlmRequest {
        connection: llm_connection_from_value(&connection)?,
        messages,
        parameters,
        tools,
    })
}

fn llm_messages_from_body(body: &Value) -> AppResult<Vec<marinara_llm::LlmMessage>> {
    let messages = body
        .get("messages")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::invalid_input("messages is required"))?
        .iter()
        .map(|message| {
            Ok(marinara_llm::LlmMessage {
                role: message
                    .get("role")
                    .and_then(Value::as_str)
                    .unwrap_or("user")
                    .to_string(),
                content: message
                    .get("content")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                name: message
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                images: message
                    .get("images")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(Value::as_str)
                            .filter(|value| !value.trim().is_empty())
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default(),
                tool_call_id: message
                    .get("tool_call_id")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                tool_calls: message.get("tool_calls").cloned(),
                provider_metadata: message
                    .get("providerMetadata")
                    .or_else(|| message.get("provider_metadata"))
                    .cloned(),
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    if messages.is_empty() {
        return Err(AppError::invalid_input("messages must not be empty"));
    }
    Ok(messages)
}

fn llm_parameters_from_body(body: &Value) -> AppResult<Value> {
    match body.get("parameters") {
        Some(parameters) if !parameters.is_object() => {
            Err(AppError::invalid_input("parameters must be an object"))
        }
        Some(parameters) => Ok(parameters.clone()),
        None => Ok(json!({})),
    }
}

fn llm_tools_from_body(body: &Value) -> AppResult<Vec<Value>> {
    match body.get("tools") {
        Some(Value::Array(tools)) => Ok(tools.clone()),
        Some(_) => Err(AppError::invalid_input("tools must be an array")),
        None => Ok(Vec::new()),
    }
}

/// A completion. With a `cancel_id` the call is registered like a stream, so `llm_stream_cancel` with that id
/// drops the provider request; callers opt in per call (see `LlmCompleteOptions.cancelOnAbort`).
pub(crate) async fn llm_complete(
    state: &AppState,
    body: Value,
    cancel_id: Option<String>,
) -> AppResult<Value> {
    let Some(cancel_id) = cancel_id.filter(|id| !id.trim().is_empty()) else {
        return complete_llm_request(state, body).await;
    };
    let mut cancellation = state.register_llm_stream(&cancel_id)?;
    let _registration = LlmStreamRegistration {
        state,
        stream_id: &cancel_id,
    };
    if *cancellation.borrow() {
        return Err(llm_complete_cancelled_error());
    }
    tokio::select! {
        result = complete_llm_request(state, body) => result,
        _ = cancellation.changed() => Err(llm_complete_cancelled_error()),
    }
}

fn llm_complete_cancelled_error() -> AppError {
    AppError::new("llm_cancelled", "The model call was cancelled.")
}

async fn attach_google_ai_plan_token(
    state: &AppState,
    request: &mut marinara_llm::LlmRequest,
    force_refresh: bool,
) -> AppResult<()> {
    if request.connection.provider == "google_ai_plan" {
        let rejected_token = (force_refresh && !request.connection.api_key.is_empty())
            .then_some(request.connection.api_key.as_str());
        request.connection.api_key = google_ai_plan_login::fresh_access_token_replacing(
            state,
            force_refresh,
            rejected_token,
        )
        .await?;
    }
    Ok(())
}

async fn complete_llm_request(state: &AppState, body: Value) -> AppResult<Value> {
    let _sidecar_lease = if llm_body_uses_sidecar_connection(&body) {
        Some(sidecar::begin_inference_request(state, true).await?)
    } else {
        None
    };
    let mut request = llm_request_from_body(state, body).await?;
    attach_google_ai_plan_token(state, &mut request, false).await?;
    let mut completion = marinara_llm::complete_rich(request.clone()).await;
    if let Err(ref error) = completion {
        if request.connection.provider == "google_ai_plan"
            && error.code == "google_ai_plan_unauthorized"
        {
            attach_google_ai_plan_token(state, &mut request, true).await?;
            completion = marinara_llm::complete_rich(request).await;
        }
    }
    release_unused_llm_request_memory();
    let completion = completion?;
    serde_json::to_value(completion)
        .map_err(|error| AppError::new("llm_response_error", error.to_string()))
}

pub(crate) async fn llm_embed(state: &AppState, body: Value) -> AppResult<Value> {
    let inputs = embedding_inputs(&body)?;
    let (connection_id, mut connection) =
        if let Some(connection) = body.get("connection").filter(|value| value.is_object()) {
            ("request".to_string(), connection.clone())
        } else if body.get("provider").is_some() {
            ("request".to_string(), body.clone())
        } else if let Some(connection_id) = body
            .get("connectionId")
            .or_else(|| body.get("connection_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            prompts::resolve_embedding_connection_for_id_async(state, connection_id).await?
        } else {
            prompts::resolve_default_embedding_connection_for_request_model_async(
                state,
                body.get("model").and_then(Value::as_str),
            )
            .await?
        };
    let _sidecar_lease = if sidecar::is_sidecar_connection_id(&connection_id) {
        Some(sidecar::begin_inference_request(state, true).await?)
    } else {
        None
    };
    let model = prompts::embedding_model(&connection, body.get("model").and_then(Value::as_str))?;
    if let Some(object) = connection.as_object_mut() {
        object.insert("model".to_string(), Value::String(model.clone()));
    }
    // A reply's Memory Recall embeds the user's message alone; the semantic memory search reuses that vector, or
    // waits for this call if it is still out, instead of embedding the same text again
    // (see `canonical_memory/query_embedding_cache.rs`). A failed call drops the ticket.
    let ticket = match inputs.as_slice() {
        [text] if connection_id != "request" => {
            let provider = connection
                .get("provider")
                .and_then(Value::as_str)
                .unwrap_or_default();
            state.begin_query_embedding(canonical_memory::QueryEmbeddingKey::new(
                &connection_id,
                provider,
                &model,
                text,
            ))
        }
        _ => None,
    };
    let mut embeddings = Vec::with_capacity(inputs.len());
    for chunk in inputs.chunks(prompts::EMBEDDING_BATCH_SIZE) {
        let texts = chunk.iter().map(String::as_str).collect::<Vec<_>>();
        embeddings.extend(prompts::embed_texts(&connection, &model, &texts).await?);
    }
    if let (Some(ticket), [vector]) = (ticket, embeddings.as_slice()) {
        ticket.complete(vector);
    }
    let data = embeddings
        .into_iter()
        .enumerate()
        .map(|(index, embedding)| {
            json!({
                "object": "embedding",
                "index": index,
                "embedding": embedding
            })
        })
        .collect::<Vec<_>>();
    Ok(json!({
        "object": "list",
        "data": data,
        "model": model,
        "marinara": {
            "embeddingConnectionId": connection_id
        }
    }))
}

fn embedding_inputs(body: &Value) -> AppResult<Vec<String>> {
    let input = body
        .get("input")
        .ok_or_else(|| AppError::invalid_input("input is required"))?;
    match input {
        Value::String(value) => Ok(vec![value.clone()]),
        Value::Array(items) => {
            let values = items
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(ToOwned::to_owned)
                        .ok_or_else(|| AppError::invalid_input("input array must contain strings"))
                })
                .collect::<AppResult<Vec<_>>>()?;
            if values.is_empty() {
                Err(AppError::invalid_input("input must not be empty"))
            } else {
                Ok(values)
            }
        }
        _ => Err(AppError::invalid_input(
            "input must be a string or an array of strings",
        )),
    }
}

fn value_uses_sidecar_connection(value: &Value) -> bool {
    value
        .get("id")
        .or_else(|| value.get("connectionId"))
        .or_else(|| value.get("connection_id"))
        .and_then(Value::as_str)
        .is_some_and(sidecar::is_sidecar_connection_id)
        || value
            .get("provider")
            .and_then(Value::as_str)
            .is_some_and(|provider| provider.trim() == "sidecar")
}

fn llm_body_uses_sidecar_connection(body: &Value) -> bool {
    body.get("connection")
        .filter(|value| value.is_object())
        .is_some_and(value_uses_sidecar_connection)
        || value_uses_sidecar_connection(body)
}

#[cfg(feature = "desktop")]
pub(crate) async fn llm_stream_channel(
    state: &AppState,
    stream_id: String,
    body: Value,
    on_event: tauri::ipc::Channel<Value>,
) -> AppResult<()> {
    llm_stream_events(state, stream_id, body, |event| {
        on_event
            .send(event)
            .map_err(|error| AppError::new("stream_channel_error", error.to_string()))
    })
    .await
}

struct LlmStreamRegistration<'a> {
    state: &'a AppState,
    stream_id: &'a str,
}

impl Drop for LlmStreamRegistration<'_> {
    fn drop(&mut self) {
        self.state.unregister_llm_stream(self.stream_id);
    }
}

pub(crate) async fn llm_stream_events(
    state: &AppState,
    stream_id: String,
    body: Value,
    mut emit: impl FnMut(Value) -> AppResult<()> + Send,
) -> AppResult<()> {
    let mut cancellation = state.register_llm_stream(&stream_id)?;
    let _registration = LlmStreamRegistration {
        state,
        stream_id: &stream_id,
    };
    if *cancellation.borrow() {
        return Ok(());
    }
    let report_restarts = llm_stream_reports_restarts(&body)?;
    let _sidecar_lease = if llm_body_uses_sidecar_connection(&body) {
        match sidecar::begin_inference_request(state, true).await {
            Ok(lease) => Some(lease),
            Err(error) => {
                return Err(error);
            }
        }
    } else {
        None
    };
    let request_result = tokio::select! {
        result = llm_request_from_body(state, body) => result.map(Some),
        _ = cancellation.changed() => Ok(None),
    };
    let mut request = match request_result {
        Ok(None) => return Ok(()),
        Err(error) => return Err(error),
        Ok(Some(request)) => request,
    };
    attach_google_ai_plan_token(state, &mut request, false).await?;
    if *cancellation.borrow() {
        return Ok(());
    }
    let mut result = if report_restarts {
        tokio::select! {
            result = marinara_llm::stream_events_with_restarts(request.clone(), &mut emit) => result,
            _ = cancellation.changed() => Ok(()),
        }
    } else {
        tokio::select! {
            result = marinara_llm::stream_events(request.clone(), &mut emit) => result,
            _ = cancellation.changed() => Ok(()),
        }
    };
    if let Err(ref error) = result {
        if request.connection.provider == "google_ai_plan"
            && error.code == "google_ai_plan_unauthorized"
            && !*cancellation.borrow()
        {
            attach_google_ai_plan_token(state, &mut request, true).await?;
            result = if report_restarts {
                tokio::select! {
                    result = marinara_llm::stream_events_with_restarts(request, &mut emit) => result,
                    _ = cancellation.changed() => Ok(()),
                }
            } else {
                tokio::select! {
                    result = marinara_llm::stream_events(request, &mut emit) => result,
                    _ = cancellation.changed() => Ok(()),
                }
            };
        }
    }
    release_unused_llm_request_memory();
    result
}

/// A caller that can drop text it already showed asks for `text_reset` events instead of a failed
/// reply when the provider starts the reply over.
fn llm_stream_reports_restarts(body: &Value) -> AppResult<bool> {
    match body.get("reportRestarts") {
        Some(Value::Bool(report)) => Ok(*report),
        Some(_) => Err(AppError::invalid_input("reportRestarts must be a boolean")),
        None => Ok(false),
    }
}

pub(crate) fn llm_stream_cancel(state: &AppState, stream_id: &str) -> AppResult<Value> {
    Ok(json!({ "cancelled": state.cancel_llm_stream(stream_id)? }))
}

struct ModelLookupResult {
    models: Vec<Value>,
    from_provider: bool,
    fallback: bool,
    provider_error: Option<AppError>,
}

pub(crate) async fn llm_models(state: &AppState, connection_id: Option<&str>) -> AppResult<Value> {
    if connection_id.is_some_and(sidecar::is_sidecar_connection_id) {
        return sidecar::models(state).await;
    }
    let lookup = lookup_llm_models(state, connection_id).await?;
    Ok(Value::Array(lookup.models))
}

async fn lookup_llm_models(
    state: &AppState,
    connection_id: Option<&str>,
) -> AppResult<ModelLookupResult> {
    let connection = if let Some(id) = connection_id {
        Some(connection_secrets::connection_for_runtime(state, id)?)
    } else {
        connection_secrets::connections_for_runtime(state)?
            .into_iter()
            .next()
    };
    let provider = connection
        .as_ref()
        .and_then(|value| value.get("provider"))
        .and_then(Value::as_str)
        .unwrap_or("openai");
    let mut from_provider = false;
    let mut fallback = false;
    let mut provider_error = None;
    let mut models = match connection.as_ref() {
        Some(connection) => match fetch_provider_models(connection).await {
            Ok(models) => {
                from_provider = true;
                models
            }
            Err(error) => {
                fallback = true;
                provider_error = Some(error);
                provider_model_catalog(provider)
            }
        },
        None => {
            fallback = true;
            provider_model_catalog(provider)
        }
    };
    if let Some(connection) = connection.as_ref() {
        for key in ["model", "embeddingModel", "imageModel"] {
            if let Some(model) = connection
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
            {
                let model = if provider == "openai_chatgpt" {
                    marinara_llm::normalize_openai_chatgpt_model(model)
                } else {
                    model.to_string()
                };
                push_model(&mut models, &model, provider);
            }
        }
    }
    if fallback {
        for model in &mut models {
            if let Some(object) = model.as_object_mut() {
                object.insert("fromProvider".to_string(), Value::Bool(false));
                object.insert("fallback".to_string(), Value::Bool(true));
                if let Some(error) = provider_error.as_ref() {
                    object.insert(
                        "providerError".to_string(),
                        Value::String(error.message.clone()),
                    );
                    object.insert(
                        "providerErrorCode".to_string(),
                        Value::String(error.code.clone()),
                    );
                }
            }
        }
    }
    Ok(ModelLookupResult {
        models,
        from_provider,
        fallback,
        provider_error,
    })
}
pub(crate) fn llm_connection_from_value(value: &Value) -> AppResult<marinara_llm::LlmConnection> {
    let provider = value
        .get("provider")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::invalid_input("Connection provider is required"))?
        .to_string();
    let raw_model = value
        .get("model")
        .and_then(Value::as_str)
        .filter(|model| !model.trim().is_empty())
        .ok_or_else(|| AppError::invalid_input("Connection model is required"))?;
    let model = if provider == "openai_chatgpt" {
        marinara_llm::normalize_openai_chatgpt_model(raw_model)
    } else {
        raw_model.to_string()
    };
    let api_key = value
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let base_url = value
        .get("baseUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let openrouter_provider = value
        .get("openrouterProvider")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let enable_caching = match value.get("enableCaching") {
        Some(Value::Bool(value)) => *value,
        Some(Value::String(value)) => value.eq_ignore_ascii_case("true"),
        _ => false,
    };
    let caching_at_depth = value.get("cachingAtDepth").and_then(|value| {
        value
            .as_u64()
            .or_else(|| value.as_str()?.parse::<u64>().ok())
    });
    let max_tokens_override = value
        .get("maxTokensOverride")
        .and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_str()?.parse::<u64>().ok())
        })
        .filter(|value| *value > 0);
    let claude_fast_mode = match value.get("claudeFastMode") {
        Some(Value::Bool(value)) => *value,
        Some(Value::String(value)) => value.eq_ignore_ascii_case("true"),
        _ => false,
    };
    Ok(marinara_llm::LlmConnection {
        provider,
        model,
        api_key,
        base_url,
        openrouter_provider,
        enable_caching,
        caching_at_depth,
        max_tokens_override,
        claude_fast_mode,
    })
}

pub(crate) async fn connection_models(state: &AppState, id: &str) -> AppResult<Value> {
    if sidecar::is_sidecar_connection_id(id) {
        return Ok(json!({
            "models": sidecar::models(state).await?,
            "fromProvider": false,
            "fallback": false
        }));
    }
    let lookup = lookup_llm_models(state, Some(id)).await?;
    let mut response = json!({
        "models": lookup.models,
        "fromProvider": lookup.from_provider,
        "fallback": lookup.fallback
    });
    if let Some(error) = lookup.provider_error {
        response["providerError"] = json!(error.message);
        response["providerErrorCode"] = json!(error.code);
    }
    Ok(response)
}

pub(crate) async fn connection_auth_check(state: &AppState, id: &str) -> AppResult<Value> {
    let started = std::time::Instant::now();
    if sidecar::is_sidecar_connection_id(id) {
        let status = sidecar::status(state).await?;
        let configured = status
            .get("configured")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let enabled = status
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let ready = status
            .get("ready")
            .and_then(Value::as_bool)
            .unwrap_or(false)
            && status.get("status").and_then(Value::as_str) == Some("ready");
        let model_downloaded = status
            .get("modelDownloaded")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let has_runtime = status
            .pointer("/runtime/installed")
            .and_then(Value::as_bool)
            .unwrap_or(false)
            || status
                .pointer("/config/executablePath")
                .and_then(Value::as_str)
                .is_some_and(|value| !value.trim().is_empty());
        let current_status = status
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("not_configured");
        let message = if ready {
            "Local Model sidecar is ready."
        } else if !configured {
            "Local Model needs a model path before it can be used."
        } else if !enabled {
            "Local Model is configured but disabled."
        } else if !model_downloaded {
            "Local Model needs a downloaded or selected model before it can be verified."
        } else if !has_runtime {
            "Local Model needs an installed runtime or custom executable before it can be verified."
        } else if current_status == "server_error" {
            status
                .get("startupError")
                .and_then(Value::as_str)
                .unwrap_or("Local Model failed to start.")
        } else {
            "Local Model is configured but has not been verified. Use Test Message to start and verify the sidecar."
        };
        return Ok(json!({
            "success": ready,
            "warning": !ready,
            "message": message,
            "latencyMs": started.elapsed().as_millis(),
            "modelName": status.pointer("/config/model").and_then(Value::as_str)
        }));
    }
    let connection = connection_secrets::connection_for_runtime(state, id)?;
    let model_name = connection
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    let check_result =
        if connection.get("provider").and_then(Value::as_str) == Some("google_ai_plan") {
            google_ai_plan_login::check_auth(state)
                .await
                .map(ConnectionCheckOutcome::success)
        } else {
            check_connection_without_generation(&connection).await
        };
    match check_result {
        Ok(outcome) => Ok(json!({
            "success": !outcome.warning,
            "warning": outcome.warning,
            "message": outcome.message,
            "latencyMs": started.elapsed().as_millis(),
            "modelName": model_name,
        })),
        Err(error) => {
            let mut response = json!({
                "success": false,
                "message": error.message,
                "latencyMs": started.elapsed().as_millis(),
                "modelName": Value::Null,
                "code": error.code,
            });
            if let Some(details) = error.details {
                response["details"] = details;
            }
            Ok(response)
        }
    }
}

pub(crate) async fn connection_diagnose_claude_subscription(
    state: &AppState,
    id: &str,
) -> AppResult<Value> {
    let connection = connection_secrets::connection_for_runtime(state, id)?;
    if connection.get("provider").and_then(Value::as_str) != Some("claude_subscription") {
        return Err(AppError::invalid_input(
            "Not a Claude (Subscription) connection",
        ));
    }
    let model = connection
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let fast_mode = connection
        .get("claudeFastMode")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    tokio::time::timeout(
        std::time::Duration::from_secs(60),
        tokio::task::spawn_blocking(move || {
            marinara_llm::diagnose_claude_subscription_model(&model, fast_mode)
        }),
    )
    .await
    .map_err(|_| {
        AppError::new(
            "claude_subscription_timeout",
            "Claude Code diagnosis timed out.",
        )
    })?
    .map_err(|error| {
        AppError::new(
            "claude_subscription_io_error",
            format!("Claude Code diagnosis did not finish: {error}"),
        )
    })?
}

#[derive(Debug)]
struct ConnectionCheckOutcome {
    message: String,
    warning: bool,
}

impl ConnectionCheckOutcome {
    fn success(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            warning: false,
        }
    }

    fn warning(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            warning: true,
        }
    }
}

async fn check_connection_without_generation(
    connection: &Value,
) -> AppResult<ConnectionCheckOutcome> {
    let provider = connection
        .get("provider")
        .and_then(Value::as_str)
        .unwrap_or("openai");
    match provider {
        "openai_chatgpt" => marinara_llm::check_openai_chatgpt_auth()
            .await
            .map(ConnectionCheckOutcome::success),
        "claude_subscription" => {
            let model = connection
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let fast_mode = connection
                .get("claudeFastMode")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            // The check runs Claude Code and can wait up to its timeout.
            let check = tokio::task::spawn_blocking(move || {
                marinara_llm::check_claude_subscription_available(&model, fast_mode)
            })
            .await
            .map_err(|error| {
                AppError::new(
                    "claude_subscription_io_error",
                    format!("Claude Code check did not finish: {error}"),
                )
            })??;
            Ok(ConnectionCheckOutcome {
                message: check.message,
                warning: check.warning,
            })
        }
        "openrouter" => check_openrouter_key(connection)
            .await
            .map(ConnectionCheckOutcome::success),
        "nanogpt" => check_nanogpt_connection(connection).await,
        "image_generation" => check_image_generation_connection(connection)
            .await
            .map(ConnectionCheckOutcome::success),
        _ => {
            let models = fetch_provider_models(connection).await?;
            if models.is_empty() {
                Ok(ConnectionCheckOutcome::success("Connection successful."))
            } else {
                Ok(ConnectionCheckOutcome::success(format!(
                    "Connection successful. {} model{} available.",
                    models.len(),
                    if models.len() == 1 { "" } else { "s" }
                )))
            }
        }
    }
}

async fn check_nanogpt_connection(connection: &Value) -> AppResult<ConnectionCheckOutcome> {
    let _api_key = connection_api_key(connection)?;
    let models = fetch_provider_models(connection).await?;
    let count = models.len();
    let suffix = if count == 1 { "" } else { "s" };
    Ok(ConnectionCheckOutcome::warning(format!(
        "NanoGPT model list is reachable ({count} model{suffix} available), but this does not verify generation auth/payment. Use Send Test Message to verify the saved key can generate."
    )))
}

async fn check_openrouter_key(connection: &Value) -> AppResult<String> {
    let api_key = connection_api_key(connection)?;
    let base = connection_base_url(connection);
    let url = format!("{}/key", base.trim_end_matches('/'));
    let policy = provider_url_policy_for_connection(connection);
    let json = send_connection_test_get(&url, policy, "OpenRouter", |request| {
        request
            .header("accept", "application/json")
            .bearer_auth(&api_key)
            .header("HTTP-Referer", "https://de-koi.local")
            .header("X-Title", "De-Koi")
    })
    .await?;
    let remaining = json
        .pointer("/data/limit_remaining")
        .and_then(Value::as_f64)
        .map(|value| format!(" Limit remaining: {value}."))
        .unwrap_or_default();
    Ok(format!("OpenRouter API key is valid.{remaining}"))
}

async fn check_image_generation_connection(connection: &Value) -> AppResult<String> {
    let source = super::images::image_generation_source(connection);
    let base = super::images::image_connection_base_url(connection, &source);
    let source = if source.trim().is_empty() {
        "openai"
    } else {
        source.as_str()
    };
    match source {
        "runpod_comfyui" => Ok(
            "RunPod endpoint is configured. Use Test Image to verify generation because RunPod has no lightweight validation endpoint."
                .to_string(),
        ),
        "openrouter" | "gemini_image" => check_openrouter_key_for_base(connection, &base).await,
        "google_image" => {
            // Google's native API authenticates with x-goog-api-key, not bearer auth.
            // Listing models is a lightweight way to validate the AI Studio key.
            let url = format!("{}/models", base.trim_end_matches('/'));
            check_google_api_key_get(&url, connection, "Google").await?;
            Ok("Google AI Studio API key is valid.".to_string())
        }
        "novelai" => {
            check_bearer_get("https://api.novelai.net/user/subscription", connection, "NovelAI")
                .await?;
            Ok("NovelAI API key is valid.".to_string())
        }
        "horde" => {
            let url = build_horde_url(&base, "status/heartbeat");
            let policy = provider_url_policy_for_connection(connection);
            let api_key = connection_api_key_optional(connection);
            send_connection_test_get(&url, policy, "Stable Horde", |request| {
                request
                    .header("accept", "application/json")
                    .header(
                        "apikey",
                        if api_key.trim().is_empty() {
                            "0000000000"
                        } else {
                            api_key.trim()
                        },
                    )
                    .header("Client-Agent", "De-Koi")
            })
            .await?;
            Ok("Stable Horde endpoint is reachable.".to_string())
        }
        "stability" => {
            let url = stability_url(&base, "v1/user/account");
            check_bearer_get(&url, connection, "Stability").await?;
            Ok("Stability API key is valid.".to_string())
        }
        "comfyui" => {
            let url = format!("{base}/system_stats");
            check_optional_bearer_get(&url, connection, "ComfyUI").await?;
            Ok("ComfyUI endpoint is reachable.".to_string())
        }
        "automatic1111" | "drawthings" => {
            let url = super::images::image_sdapi_url(&base, "options");
            check_optional_bearer_get(&url, connection, "Stable Diffusion Web UI").await?;
            Ok("Stable Diffusion Web UI endpoint is reachable.".to_string())
        }
        "pollinations" => {
            let url = format!("{base}/models");
            check_optional_bearer_get(&url, connection, "Pollinations").await?;
            Ok("Pollinations endpoint is reachable.".to_string())
        }
        _ => {
            let url = format!("{base}/models");
            check_bearer_get(&url, connection, "Image provider").await?;
            Ok("Image provider API key is valid.".to_string())
        }
    }
}

async fn check_openrouter_key_for_base(connection: &Value, base: &str) -> AppResult<String> {
    let api_key = connection_api_key(connection)?;
    let url = format!("{}/key", base.trim_end_matches('/'));
    let policy = provider_url_policy_for_connection(connection);
    send_connection_test_get(&url, policy, "OpenRouter", |request| {
        request
            .header("accept", "application/json")
            .bearer_auth(&api_key)
            .header("HTTP-Referer", "https://de-koi.local")
            .header("X-Title", "De-Koi")
    })
    .await?;
    Ok("OpenRouter API key is valid.".to_string())
}

async fn check_bearer_get(url: &str, connection: &Value, label: &str) -> AppResult<Value> {
    let api_key = connection_api_key(connection)?;
    let policy = provider_url_policy_for_connection(connection);
    send_connection_test_get(url, policy, label, |request| {
        request
            .header("accept", "application/json")
            .bearer_auth(&api_key)
    })
    .await
}

/// Like `check_bearer_get`, but authenticates with Google's `x-goog-api-key`
/// header. Google rejects bearer auth on the Generative Language API with a 401
/// "Expected OAuth 2 access token" error, so the API key must travel this way.
async fn check_google_api_key_get(url: &str, connection: &Value, label: &str) -> AppResult<Value> {
    let api_key = connection_api_key(connection)?;
    let policy = provider_url_policy_for_connection(connection);
    send_connection_test_get(url, policy, label, |request| {
        request
            .header("accept", "application/json")
            .header("x-goog-api-key", &api_key)
    })
    .await
}

async fn check_optional_bearer_get(url: &str, connection: &Value, label: &str) -> AppResult<Value> {
    let policy = provider_url_policy_for_connection(connection);
    let api_key = connection_api_key_optional(connection);
    send_connection_test_get(url, policy, label, |request| {
        let request = request.header("accept", "application/json");
        if api_key.trim().is_empty() {
            request
        } else {
            request.bearer_auth(api_key.trim())
        }
    })
    .await
}

async fn send_connection_test_get(
    url: &str,
    policy: ProviderUrlPolicy,
    label: &str,
    configure: impl Fn(reqwest::RequestBuilder) -> reqwest::RequestBuilder,
) -> AppResult<Value> {
    let response = send_provider_get(
        url,
        policy,
        Duration::from_secs(30),
        "connection_client_error",
        "connection_network_error",
        "connection_redirect_error",
        configure,
    )
    .await?;
    read_connection_test_response(response, label).await
}

async fn read_connection_test_response(
    response: reqwest::Response,
    label: &str,
) -> AppResult<Value> {
    let status = response.status();
    if !status.is_success() {
        let text = read_capped_provider_error_text(response, "connection_response_error").await?;
        return Err(AppError::new(
            "connection_provider_error",
            marinara_llm::provider_http_error_message(
                label,
                status,
                Some(&sanitize_provider_body(&text)),
            ),
        ));
    }
    let text = read_limited_provider_text(response, "connection_response_error").await?;
    Ok(serde_json::from_str::<Value>(&text).unwrap_or(Value::Null))
}

async fn send_provider_get(
    url: &str,
    policy: ProviderUrlPolicy,
    timeout: Duration,
    client_error_code: &str,
    network_error_code: &str,
    redirect_error_code: &str,
    configure: impl Fn(reqwest::RequestBuilder) -> reqwest::RequestBuilder,
) -> AppResult<reqwest::Response> {
    let mut current_url = reqwest::Url::parse(url).map_err(|error| {
        AppError::invalid_input(format!("Outbound model URL is invalid: {error}"))
    })?;
    let original_url = current_url.clone();
    for redirect_count in 0..=10 {
        let allow_loopback = redirect_count == 0 || same_origin(&original_url, &current_url);
        let resolved =
            ensure_model_url_allowed(current_url.as_str(), policy, allow_loopback).await?;
        let client = provider_http_client(
            timeout,
            client_error_code,
            current_url.host_str(),
            resolved.as_deref(),
        )?;
        let request = client.get(current_url.clone());
        let request = if same_origin(&original_url, &current_url) {
            configure(request)
        } else {
            request
        };
        let response = request.send().await.map_err(|error| {
            AppError::new(
                network_error_code,
                marinara_llm::provider_transport_error_message(&error),
            )
        })?;
        let status = response.status();
        if !(status.is_redirection() && response.headers().contains_key(reqwest::header::LOCATION))
        {
            return Ok(response);
        }
        if redirect_count == 10 {
            return Err(AppError::new(
                redirect_error_code,
                "Outbound request exceeded redirect limit",
            ));
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| AppError::new(redirect_error_code, "Provider redirect is invalid"))?;
        current_url = current_url
            .join(location)
            .map_err(|error| AppError::new(redirect_error_code, error.to_string()))?;
    }
    Err(AppError::new(
        redirect_error_code,
        "Outbound request exceeded redirect limit",
    ))
}

fn connection_api_key(connection: &Value) -> AppResult<String> {
    let api_key = connection_api_key_optional(connection);
    if api_key.trim().is_empty() {
        Err(AppError::invalid_input(
            "API key is required for this provider.",
        ))
    } else {
        Ok(api_key)
    }
}

fn connection_api_key_optional(connection: &Value) -> String {
    connection
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
}

fn stability_url(base: &str, target_path: &str) -> String {
    let trimmed = base.trim_end_matches('/');
    if let Ok(mut parsed) = reqwest::Url::parse(trimmed) {
        let parts = parsed
            .path()
            .split('/')
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>();
        let version_index = parts
            .iter()
            .position(|part| *part == "v1" || *part == "v2beta");
        let prefix = version_index
            .map(|index| parts[..index].to_vec())
            .unwrap_or(parts);
        let path = prefix
            .into_iter()
            .chain(target_path.split('/').filter(|part| !part.is_empty()))
            .collect::<Vec<_>>()
            .join("/");
        parsed.set_path(&format!("/{path}"));
        parsed.set_query(None);
        parsed.set_fragment(None);
        return parsed.to_string().trim_end_matches('/').to_string();
    }
    format!("{}/{}", trimmed, target_path.trim_start_matches('/'))
}

fn build_horde_url(base: &str, target_path: &str) -> String {
    let trimmed = base.trim_end_matches('/');
    if let Ok(mut parsed) = reqwest::Url::parse(trimmed) {
        let parts = parsed
            .path()
            .split('/')
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>();
        let version_index = parts
            .windows(2)
            .position(|window| window[0] == "api" && window[1] == "v2");
        let mut prefix = version_index
            .map(|index| parts[..index + 2].to_vec())
            .unwrap_or(parts);
        if prefix.is_empty()
            || !prefix
                .windows(2)
                .any(|window| window[0] == "api" && window[1] == "v2")
        {
            prefix.extend(["api", "v2"]);
        }
        let path = prefix
            .into_iter()
            .chain(target_path.split('/').filter(|part| !part.is_empty()))
            .collect::<Vec<_>>()
            .join("/");
        parsed.set_path(&format!("/{path}"));
        parsed.set_query(None);
        parsed.set_fragment(None);
        return parsed.to_string().trim_end_matches('/').to_string();
    }
    format!("{}/api/v2/{}", trimmed, target_path.trim_start_matches('/'))
}

fn provider_model_catalog(provider: &str) -> Vec<Value> {
    let ids: &[&str] = match provider {
        "openai_chatgpt" => &[
            "gpt-5.5",
            "gpt-5.4",
            "gpt-5.4-mini",
            "gpt-5.3-codex-spark",
            "codex-auto-review",
        ],
        "anthropic" => &[
            "claude-opus-5-5",
            "claude-opus-4-8",
            "claude-fable-5",
            "claude-mythos-5",
            "claude-opus-4-7",
            "claude-opus-4-6",
            "claude-sonnet-4-6",
            "claude-haiku-4-5",
            "claude-opus-4-5",
            "claude-sonnet-4-5",
            "claude-3-5-sonnet-latest",
            "claude-3-5-haiku-latest",
            "claude-3-opus-latest",
        ],
        "claude_subscription" => &[
            "claude-opus-5-5",
            "claude-opus-4-8",
            "claude-opus-4-8[1m]",
            "claude-fable-5",
            "claude-sonnet-4-6",
            "claude-haiku-4-5",
            "claude-opus-4-7",
            "claude-opus-4-7[1m]",
            "claude-opus-4-6",
        ],
        "google" | "google_vertex" => &[
            "gemini-3.5-flash",
            "gemini-3.1-pro-preview",
            "gemini-3.1-pro-preview-customtools",
            "gemini-3.1-flash-lite",
            "gemini-3-flash-preview",
            "gemini-2.5-pro",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "text-embedding-004",
        ],
        "openrouter" => &[
            "openai/gpt-4o-mini",
            "anthropic/claude-3.5-sonnet",
            "google/gemini-flash-1.5",
        ],
        "mistral" => &[
            "mistral-medium-3-5",
            "mistral-medium-latest",
            "mistral-small-latest",
            "mistral-small-2603",
            "mistral-large-latest",
            "mistral-large-2512",
            "mistral-medium-2508",
            "ministral-14b-2512",
            "ministral-8b-2512",
            "ministral-3b-2512",
            "magistral-medium-latest",
            "magistral-medium-2509",
            "magistral-small-latest",
            "magistral-small-2509",
            "codestral-latest",
            "codestral-2508",
            "devstral-2512",
        ],
        "cohere" => &[
            "command-a-plus-05-2026",
            "command-a-03-2025",
            "command-a-reasoning-08-2025",
            "command-a-vision-07-2025",
            "command-a-translate-08-2025",
            "command-r7b-12-2024",
            "command-r-08-2024",
            "command-r-plus-08-2024",
            "tiny-aya-global",
            "tiny-aya-earth",
            "tiny-aya-fire",
            "tiny-aya-water",
            "c4ai-aya-expanse-32b",
            "c4ai-aya-vision-32b",
        ],
        "ollama" => &["llama3.1", "mistral", "nomic-embed-text"],
        "xai" => &[
            "grok-4.3",
            "grok-build-0.1",
            "grok-4-1-fast",
            "grok-4.20-multi-agent",
        ],
        "image_generation" => &[
            "gpt-image-2",
            "gpt-image-1.5",
            "dall-e-3",
            "dall-e-2",
            "gpt-image-1",
            "stable-image-core",
            "stable-image-ultra",
            "sd3-large",
            "sd3-large-turbo",
            "sd3-medium",
            "sd3.5-large",
            "sd3.5-large-turbo",
            "sd3.5-medium",
            "sd3.5-flash",
            "black-forest-labs/FLUX.1-schnell-Free",
            "black-forest-labs/FLUX.1-schnell",
            "black-forest-labs/FLUX.1.1-pro",
            "stabilityai/stable-diffusion-xl-base-1.0",
            "gemini-3-pro-image",
            "gemini-3.1-flash-image",
            "gemini-2.5-flash-image",
            "imagen-4.0-generate-001",
            "imagen-4.0-ultra-generate-001",
            "imagen-4.0-fast-generate-001",
            "google/gemini-2.5-flash-image",
            "google/gemini-3.1-flash-image-preview",
            "black-forest-labs/flux.2-pro",
            "black-forest-labs/flux.2-flex",
            "sourceful/riverflow-v2-standard-preview",
            "grok-imagine-image",
            "grok-2-image",
            "nai-diffusion-4-curated-preview",
            "nai-diffusion-4-5-full",
            "nai-diffusion-3",
            "pollinations",
        ],
        _ => &[
            "gpt-4o",
            "gpt-4o-mini",
            "text-embedding-3-small",
            "text-embedding-3-large",
        ],
    };
    ids.iter()
        .map(|id| json!({ "id": id, "name": id, "provider": provider }))
        .collect()
}

fn push_model(models: &mut Vec<Value>, id: &str, provider: &str) {
    if models
        .iter()
        .any(|model| model.get("id").and_then(Value::as_str) == Some(id))
    {
        return;
    }
    models.insert(0, json!({ "id": id, "name": id, "provider": provider }));
}

async fn fetch_provider_models(connection: &Value) -> AppResult<Vec<Value>> {
    let provider = connection
        .get("provider")
        .and_then(Value::as_str)
        .unwrap_or("openai");
    if provider == "image_generation" {
        return fetch_image_models(connection).await;
    }
    if provider == "openai_chatgpt" {
        return marinara_llm::list_openai_chatgpt_models().await;
    }
    if provider == "google_ai_plan" {
        return Ok(marinara_llm::google_ai_plan_models());
    }
    if provider == "claude_subscription" {
        return Ok(provider_model_catalog(provider));
    }
    if provider == "ollama" {
        return fetch_ollama_models(connection).await;
    }
    let base = connection_base_url(connection);
    if base.is_empty() {
        return Ok(provider_model_catalog(provider));
    }
    let url = model_endpoint(provider, &base, connection);
    let policy = provider_url_policy_for_connection(connection);
    let api_key = connection
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let google_vertex_auth_headers = if provider == "google_vertex" {
        marinara_llm::google_vertex_auth_headers_for_credential(&api_key).await?
    } else {
        std::collections::BTreeMap::new()
    };
    let response = send_provider_get(
        &url,
        policy,
        Duration::from_secs(30),
        "models_client_error",
        "models_network_error",
        "models_redirect_error",
        |request| {
            let request = request.header("accept", "application/json");
            if provider == "anthropic" {
                request
                    .header("x-api-key", &api_key)
                    .header("anthropic-version", "2023-06-01")
            } else if provider == "google_vertex" {
                google_vertex_auth_headers
                    .iter()
                    .fold(request, |request, (name, value)| {
                        request.header(name.as_str(), value.as_str())
                    })
            } else if !api_key.is_empty() && provider != "google" {
                request.bearer_auth(&api_key)
            } else {
                request
            }
        },
    )
    .await?;
    let status = response.status();
    if !status.is_success() {
        let text = read_capped_provider_error_text(response, "models_response_error").await?;
        return Err(AppError::new(
            "models_provider_error",
            marinara_llm::provider_http_error_message(
                "Provider",
                status,
                Some(&sanitize_provider_body(&text)),
            ),
        ));
    }
    let text = read_limited_provider_text(response, "models_response_error").await?;
    let json = serde_json::from_str::<Value>(&text)
        .map_err(|error| AppError::new("models_json_error", error.to_string()))?;
    Ok(normalize_models_response(provider, &json))
}

async fn fetch_ollama_models(connection: &Value) -> AppResult<Vec<Value>> {
    let base = connection_base_url(connection);
    let url = format!("{base}/api/tags");
    let policy = provider_url_policy_for_connection(connection);
    let response = send_provider_get(
        &url,
        policy,
        Duration::from_secs(15),
        "models_client_error",
        "models_network_error",
        "models_redirect_error",
        |request| request,
    )
    .await?;
    let status = response.status();
    if !status.is_success() {
        let text = read_capped_provider_error_text(response, "models_response_error").await?;
        return Err(AppError::new(
            "models_provider_error",
            marinara_llm::provider_http_error_message(
                "Ollama",
                status,
                Some(&sanitize_provider_body(&text)),
            ),
        ));
    }
    let text = read_limited_provider_text(response, "models_response_error").await?;
    let json = serde_json::from_str::<Value>(&text)
        .map_err(|error| AppError::new("models_json_error", error.to_string()))?;
    Ok(json
        .get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|model| model.get("name").and_then(Value::as_str))
        .map(|id| json!({ "id": id, "name": id, "provider": "ollama" }))
        .collect())
}

async fn fetch_image_models(connection: &Value) -> AppResult<Vec<Value>> {
    let source = super::images::image_generation_source(connection);
    let base = super::images::image_connection_base_url(connection, &source);
    if source == "stability" {
        return Ok(vec![
            json!({ "id": "stable-image-core", "name": "Stable Image Core", "provider": "image_generation" }),
            json!({ "id": "stable-image-ultra", "name": "Stable Image Ultra", "provider": "image_generation" }),
            json!({ "id": "sd3.5-large", "name": "Stable Diffusion 3.5 Large", "provider": "image_generation" }),
            json!({ "id": "sd3.5-medium", "name": "Stable Diffusion 3.5 Medium", "provider": "image_generation" }),
        ]);
    }
    if base.is_empty() {
        return Ok(provider_model_catalog("image_generation"));
    }
    match source.as_str() {
        "comfyui" => {
            fetch_json_models(
                &format!("{base}/object_info/CheckpointLoaderSimple"),
                connection,
                "image_generation",
                |json| {
                    json.get("CheckpointLoaderSimple")
                        .and_then(|value| value.get("input"))
                        .and_then(|value| value.get("required"))
                        .and_then(|value| value.get("ckpt_name"))
                        .and_then(Value::as_array)
                        .and_then(|items| items.first())
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(|id| json!({ "id": id, "name": id, "provider": "image_generation" }))
                        .collect()
                },
            )
            .await
        }
        "automatic1111" | "drawthings" => {
            fetch_json_models(
                &super::images::image_sdapi_url(&base, "sd-models"),
                connection,
                "image_generation",
                |json| {
                    json.as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|model| {
                            model
                                .get("title")
                                .or_else(|| model.get("model_name"))
                                .and_then(Value::as_str)
                        })
                        .map(|id| json!({ "id": id, "name": id, "provider": "image_generation" }))
                        .collect()
                },
            )
            .await
        }
        "horde" => {
            let url = format!(
                "{}/api/v2/status/models?type=image",
                base.trim_end_matches('/')
            );
            fetch_json_models(&url, connection, "image_generation", |json| {
                json.as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|model| {
                        model
                            .get("name")
                            .or_else(|| model.get("id"))
                            .and_then(Value::as_str)
                    })
                    .map(|id| json!({ "id": id, "name": id, "provider": "image_generation" }))
                    .collect()
            })
            .await
        }
        "nanogpt" => {
            fetch_json_models(
                &format!("{base}/image-models"),
                connection,
                "image_generation",
                |json| normalize_openai_data_models(json, "image_generation"),
            )
            .await
        }
        "openrouter" => {
            fetch_json_models(
                &format!("{base}/models?output_modalities=image"),
                connection,
                "image_generation",
                |json| normalize_openai_data_models(json, "image_generation"),
            )
            .await
        }
        _ => Ok(provider_model_catalog("image_generation")),
    }
}

async fn fetch_json_models<F>(
    url: &str,
    connection: &Value,
    provider: &str,
    normalize: F,
) -> AppResult<Vec<Value>>
where
    F: Fn(&Value) -> Vec<Value>,
{
    let policy = provider_url_policy_for_connection(connection);
    let api_key = connection
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(str::to_string);
    let response = send_provider_get(
        url,
        policy,
        Duration::from_secs(30),
        "models_client_error",
        "models_network_error",
        "models_redirect_error",
        |request| {
            let request = request.header("accept", "application/json");
            if let Some(api_key) = api_key.as_deref() {
                request.bearer_auth(api_key)
            } else {
                request
            }
        },
    )
    .await?;
    let status = response.status();
    if !status.is_success() {
        let text = read_capped_provider_error_text(response, "models_response_error").await?;
        return Err(AppError::new(
            "models_provider_error",
            marinara_llm::provider_http_error_message(
                provider,
                status,
                Some(&sanitize_provider_body(&text)),
            ),
        ));
    }
    let text = read_limited_provider_text(response, "models_response_error").await?;
    let json = serde_json::from_str::<Value>(&text)
        .map_err(|error| AppError::new("models_json_error", error.to_string()))?;
    Ok(normalize(&json))
}

fn normalize_models_response(provider: &str, json: &Value) -> Vec<Value> {
    match provider {
        "google" => json
            .get("models")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|model| {
                model
                    .get("supportedGenerationMethods")
                    .and_then(Value::as_array)
                    .is_none_or(|methods| {
                        methods
                            .iter()
                            .any(|method| method.as_str() == Some("generateContent"))
                    })
            })
            .filter_map(|model| {
                let id = model
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim_start_matches("models/");
                (!id.is_empty()).then(|| {
                    model_info(
                        id,
                        model
                            .get("displayName")
                            .and_then(Value::as_str)
                            .unwrap_or(id),
                        provider,
                        model,
                    )
                })
            })
            .collect(),
        "google_vertex" => json
            .get("publisherModels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|model| {
                let id = model
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .rsplit("/models/")
                    .next()
                    .unwrap_or("");
                (!id.is_empty()).then(|| {
                    model_info(
                        id,
                        model
                            .get("displayName")
                            .and_then(Value::as_str)
                            .unwrap_or(id),
                        provider,
                        model,
                    )
                })
            })
            .collect(),
        "anthropic" => json
            .get("data")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|model| model_id(model).map(|id| (id, model)))
            .map(|(id, model)| {
                model_info(
                    id,
                    model
                        .get("display_name")
                        .and_then(Value::as_str)
                        .unwrap_or(id),
                    provider,
                    model,
                )
            })
            .collect(),
        "cohere" => {
            let data_models = normalize_openai_data_models(json, provider);
            if !data_models.is_empty() {
                return data_models;
            }
            json.get("models")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|model| {
                    model
                        .get("endpoints")
                        .and_then(Value::as_array)
                        .is_none_or(|items| items.iter().any(|item| item.as_str() == Some("chat")))
                })
                .filter_map(|model| model.get("name").and_then(Value::as_str))
                .map(|id| json!({ "id": id, "name": id, "provider": provider }))
                .collect()
        }
        _ => normalize_openai_data_models(json, provider),
    }
}

fn normalize_openai_data_models(json: &Value, provider: &str) -> Vec<Value> {
    json.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|model| model_id(model).map(|id| (id, model)))
        .map(|(id, model)| {
            model_info(
                id,
                model.get("name").and_then(Value::as_str).unwrap_or(id),
                provider,
                model,
            )
        })
        .collect()
}

fn model_info(id: &str, name: &str, provider: &str, source: &Value) -> Value {
    let mut model = json!({ "id": id, "name": name, "provider": provider });
    if let Some(context) = model_number(
        source,
        &[
            "context",
            "context_length",
            "contextLength",
            "context_window",
            "contextWindow",
            "maxContext",
            "max_context",
            "inputTokenLimit",
            "input_token_limit",
        ],
    ) {
        model["context"] = json!(context);
    }
    if let Some(max_output) = model_number(
        source,
        &[
            "maxOutput",
            "max_output",
            "maxOutputTokens",
            "max_output_tokens",
            "maxCompletionTokens",
            "max_completion_tokens",
            "outputTokenLimit",
            "output_token_limit",
            "max_tokens",
        ],
    )
    .or_else(|| {
        source.get("top_provider").and_then(|value| {
            model_number(
                value,
                &[
                    "max_completion_tokens",
                    "maxCompletionTokens",
                    "max_output_tokens",
                    "maxOutputTokens",
                ],
            )
        })
    }) {
        model["maxOutput"] = json!(max_output);
    }
    model
}

fn model_number(source: &Value, keys: &[&str]) -> Option<u64> {
    keys.iter().find_map(|key| {
        source.get(*key).and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_i64().and_then(|value| u64::try_from(value).ok()))
                .or_else(|| value.as_str()?.trim().parse::<u64>().ok())
        })
    })
}

fn model_id(model: &Value) -> Option<&str> {
    model
        .get("id")
        .or_else(|| model.get("name"))
        .and_then(Value::as_str)
        .filter(|id| !id.trim().is_empty())
}

fn model_endpoint(provider: &str, base: &str, connection: &Value) -> String {
    let base = base.trim_end_matches('/');
    match provider {
        "anthropic" if base.ends_with("/v1") => format!("{base}/models"),
        "anthropic" => format!("{base}/v1/models"),
        "google" if base.ends_with("/v1beta") || base.ends_with("/v1") => {
            format!(
                "{base}/models?key={}",
                connection
                    .get("apiKey")
                    .and_then(Value::as_str)
                    .unwrap_or("")
            )
        }
        "google" => format!(
            "{base}/v1beta/models?key={}",
            connection
                .get("apiKey")
                .and_then(Value::as_str)
                .unwrap_or("")
        ),
        "google_vertex" => {
            let base = base.trim_end_matches("/publishers/google/models");
            format!("{base}/publishers/google/models")
        }
        "cohere" if base.ends_with("/compatibility/v1") => format!("{base}/models"),
        "cohere" if base.ends_with("/v2") => {
            format!("{}/v1/models", base.trim_end_matches("/v2"))
        }
        "cohere" if base.ends_with("/v1") => format!("{base}/models"),
        "cohere" => format!("{base}/v1/models"),
        _ => format!("{base}/models"),
    }
}

fn connection_base_url(connection: &Value) -> String {
    let provider = connection
        .get("provider")
        .and_then(Value::as_str)
        .unwrap_or("openai");
    let base = connection
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| provider_default_base_url(provider))
        .trim_end_matches('/')
        .to_string();
    if provider == "google" {
        normalize_google_base_url(base)
    } else {
        base
    }
}

fn normalize_google_base_url(base: String) -> String {
    let lower = base.to_ascii_lowercase();
    let prefix = [
        "https://home.linkapi.ai",
        "https://www.linkapi.ai",
        "https://linkapi.ai",
    ]
    .into_iter()
    .find(|prefix| lower == *prefix || lower.starts_with(&format!("{prefix}/")));
    if let Some(prefix) = prefix {
        let suffix = &base[prefix.len()..];
        format!("https://api.linkapi.ai{suffix}")
    } else {
        base
    }
}

fn provider_default_base_url(provider: &str) -> &'static str {
    match provider {
        "anthropic" => "https://api.anthropic.com",
        "google" => "https://generativelanguage.googleapis.com",
        "google_vertex" => {
            "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1"
        }
        "openrouter" => "https://openrouter.ai/api/v1",
        "xai" => "https://api.x.ai/v1",
        "nanogpt" => "https://nano-gpt.com/api/v1",
        "ollama" => "http://127.0.0.1:11434",
        "mistral" => "https://api.mistral.ai/v1",
        "cohere" => "https://api.cohere.ai/compatibility/v1",
        "togetherai" => "https://api.together.xyz/v1",
        _ => "https://api.openai.com/v1",
    }
}

#[derive(Clone, Copy)]
struct ProviderUrlPolicy {
    allow_private_or_reserved: bool,
    flag_name: &'static str,
}

fn provider_url_policy_for_connection(connection: &Value) -> ProviderUrlPolicy {
    let provider = connection
        .get("provider")
        .and_then(Value::as_str)
        .unwrap_or("openai");
    if provider == "image_generation" {
        let source = super::images::image_generation_source(connection);
        let is_local_image_backend =
            matches!(source.as_str(), "comfyui" | "automatic1111" | "drawthings");
        return ProviderUrlPolicy {
            allow_private_or_reserved: is_local_image_backend
                || local_url_flag_enabled(IMAGE_LOCAL_URLS_ENABLED_FLAG),
            flag_name: IMAGE_LOCAL_URLS_ENABLED_FLAG,
        };
    }
    ProviderUrlPolicy {
        allow_private_or_reserved: local_url_flag_enabled(PROVIDER_LOCAL_URLS_ENABLED_FLAG),
        flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
    }
}

fn local_url_flag_enabled(flag_name: &str) -> bool {
    std::env::var(flag_name).is_ok_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

async fn ensure_model_url_allowed(
    url: &str,
    policy: ProviderUrlPolicy,
    allow_loopback: bool,
) -> AppResult<Option<Vec<SocketAddr>>> {
    let parsed = reqwest::Url::parse(url).map_err(|error| {
        AppError::invalid_input(format!(
            "Outbound model URL is invalid: {}",
            redact_sensitive_text(&error.to_string())
        ))
    })?;
    if !is_allowed_provider_url(parsed.as_str(), policy.allow_private_or_reserved) {
        return Err(provider_url_not_allowed_error(url, policy.flag_name));
    }
    validate_model_url_resolution(&parsed, policy, allow_loopback).await
}

async fn validate_model_url_resolution(
    url: &reqwest::Url,
    policy: ProviderUrlPolicy,
    allow_loopback: bool,
) -> AppResult<Option<Vec<SocketAddr>>> {
    let Some(host) = url.host_str() else {
        return Err(provider_url_not_allowed_error(
            url.as_str(),
            policy.flag_name,
        ));
    };
    if allow_loopback && is_loopback_provider_host(host) {
        return Ok(None);
    }
    if let Some(address) = provider_host_ip(host) {
        if marinara_security::is_link_local_ip(address)
            || is_forbidden_provider_resolved_ip(address, policy.allow_private_or_reserved)
        {
            return Err(provider_url_not_allowed_error(
                url.as_str(),
                policy.flag_name,
            ));
        }
        return Ok(None);
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| {
            AppError::invalid_input(format!(
                "Outbound model URL host '{}' did not resolve: {}",
                redact_sensitive_text(host),
                redact_sensitive_text(&error.to_string())
            ))
        })?;
    let validated_addresses = addresses.collect::<Vec<_>>();
    validate_provider_resolved_addresses(url, policy, validated_addresses)
}

fn validate_provider_resolved_addresses(
    url: &reqwest::Url,
    policy: ProviderUrlPolicy,
    addresses: Vec<SocketAddr>,
) -> AppResult<Option<Vec<SocketAddr>>> {
    if addresses.is_empty() {
        Err(AppError::invalid_input(format!(
            "Outbound model URL host '{}' did not resolve",
            redact_sensitive_text(url.host_str().unwrap_or("<missing>"))
        )))
    } else if addresses.iter().any(|address| {
        marinara_security::is_link_local_ip(address.ip())
            || is_forbidden_provider_resolved_ip(address.ip(), policy.allow_private_or_reserved)
    }) {
        Err(provider_url_not_allowed_error(
            url.as_str(),
            policy.flag_name,
        ))
    } else {
        Ok(Some(addresses))
    }
}

fn provider_host_ip(host: &str) -> Option<IpAddr> {
    let unbracketed = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    unbracketed.parse::<IpAddr>().ok()
}

fn same_origin(left: &reqwest::Url, right: &reqwest::Url) -> bool {
    left.scheme() == right.scheme()
        && left.host_str().map(str::to_ascii_lowercase)
            == right.host_str().map(str::to_ascii_lowercase)
        && left.port_or_known_default() == right.port_or_known_default()
}

fn provider_url_not_allowed_error(url: &str, flag_name: &str) -> AppError {
    AppError::invalid_input(format!(
        "Outbound model URL points to a private, LAN, metadata, or reserved target: {}. Set {flag_name}=true only if you trust that provider target.",
        redact_sensitive_text(url)
    ))
}

fn provider_http_client(
    timeout: Duration,
    error_code: &str,
    host: Option<&str>,
    resolved_addresses: Option<&[SocketAddr]>,
) -> AppResult<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none());
    if let (Some(host), Some(addresses)) = (host, resolved_addresses) {
        builder = builder.resolve_to_addrs(host, addresses);
    }
    builder
        .build()
        .map_err(|error| AppError::new(error_code, error.to_string()))
}

async fn read_limited_provider_text(
    mut response: reqwest::Response,
    error_code: &str,
) -> AppResult<String> {
    if response
        .content_length()
        .is_some_and(|length| length > PROVIDER_CONFIG_MAX_RESPONSE_BYTES as u64)
    {
        return Err(provider_response_too_large_error(error_code));
    }

    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        AppError::new(
            error_code,
            marinara_llm::provider_transport_error_message(&error),
        )
    })? {
        if body.len().saturating_add(chunk.len()) > PROVIDER_CONFIG_MAX_RESPONSE_BYTES {
            return Err(provider_response_too_large_error(error_code));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

async fn read_capped_provider_error_text(
    mut response: reqwest::Response,
    error_code: &str,
) -> AppResult<String> {
    let mut body = Vec::new();
    let mut truncated = false;

    while let Some(chunk) = response.chunk().await.map_err(|error| {
        AppError::new(
            error_code,
            marinara_llm::provider_transport_error_message(&error),
        )
    })? {
        let remaining = PROVIDER_CONFIG_MAX_RESPONSE_BYTES.saturating_sub(body.len());
        if chunk.len() > remaining {
            body.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        body.extend_from_slice(&chunk);
    }

    let mut text = String::from_utf8_lossy(&body).into_owned();
    if truncated {
        text.push_str(" [truncated]");
    }
    Ok(text)
}

fn provider_response_too_large_error(error_code: &str) -> AppError {
    AppError::new(
        error_code,
        format!(
            "Provider response exceeds {} bytes",
            PROVIDER_CONFIG_MAX_RESPONSE_BYTES
        ),
    )
}

fn sanitize_provider_body(body: &str) -> String {
    marinara_llm::provider_error_body_summary(body)
        .chars()
        .take(300)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use std::cell::Cell;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn llm_allocator_release_runs_only_for_enabled_values() {
        for value in ["1", "true", "yes", "on", " TRUE "] {
            let called = Cell::new(false);
            assert!(run_allocator_trim_if_enabled(Some(value), || {
                called.set(true);
                1
            }));
            assert!(
                called.get(),
                "enabled value {value:?} must run allocator trim"
            );
        }

        for value in [None, Some(""), Some("0"), Some("false"), Some("off")] {
            let called = Cell::new(false);
            assert!(!run_allocator_trim_if_enabled(value, || {
                called.set(true);
                1
            }));
            assert!(
                !called.get(),
                "disabled value {value:?} must skip allocator trim"
            );
        }
    }

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-llm-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp LLM dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<std::ffi::OsString>,
    }

    impl EnvVarGuard {
        fn set_path(key: &'static str, value: &std::path::Path) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            if let Some(previous) = self.previous.as_ref() {
                std::env::set_var(self.key, previous);
            } else {
                std::env::remove_var(self.key);
            }
        }
    }

    #[test]
    fn llm_connection_from_value_normalizes_openai_chatgpt_legacy_model() {
        let connection = llm_connection_from_value(&json!({
            "provider": "openai_chatgpt",
            "model": "chat-latest"
        }))
        .expect("ChatGPT connection should parse");

        assert_eq!(connection.model, "gpt-5.4-mini");
    }

    #[test]
    fn anthropic_fallback_catalog_includes_limited_access_mythos() {
        let models = provider_model_catalog("anthropic");
        let ids = models
            .iter()
            .filter_map(|model| model.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();

        assert!(ids.contains(&"claude-mythos-5"));
    }

    async fn serve_model_failure(status: &'static str, body: impl Into<String>) -> String {
        let body = body.into();
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 2048];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response");
        });
        format!("http://{address}/v1")
    }

    async fn serve_chunked_failure(status: &'static str, chunks: Vec<Vec<u8>>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 2048];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response headers");
            for chunk in chunks {
                let header = format!("{:x}\r\n", chunk.len());
                stream
                    .write_all(header.as_bytes())
                    .await
                    .expect("test model server should write chunk header");
                stream
                    .write_all(&chunk)
                    .await
                    .expect("test model server should write chunk body");
                stream
                    .write_all(b"\r\n")
                    .await
                    .expect("test model server should write chunk terminator");
            }
            stream
                .write_all(b"0\r\n\r\n")
                .await
                .expect("test model server should write final chunk");
        });
        format!("http://{address}/v1")
    }

    async fn serve_redirect_loop(location: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buffer = [0_u8; 2048];
                    let _ = stream.read(&mut buffer).await;
                    let response = format!(
                        "HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                    let _ = stream.write_all(response.as_bytes()).await;
                });
            }
        });
        format!("http://{address}/v1")
    }

    async fn serve_models_asserting_request(
        expected_path: &'static str,
        expected_auth: &'static str,
        body: &'static str,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 4096];
            let read = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let request = String::from_utf8_lossy(&buffer[..read]);
            assert!(request.starts_with(&format!("GET {expected_path} HTTP/1.1")));
            assert!(request.to_ascii_lowercase().contains(&format!(
                "\r\nauthorization: {}\r\n",
                expected_auth.to_ascii_lowercase()
            )));
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response");
        });
        format!("http://{address}")
    }

    async fn serve_model_redirect(location: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 2048];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let response = format!(
                "HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response");
        });
        format!("http://{address}/v1")
    }

    async fn serve_model_success(body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 2048];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response");
        });
        format!("http://{address}/v1")
    }

    async fn serve_bounded_batched_embedding_requests() -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test embedding server should bind");
        let address = listener
            .local_addr()
            .expect("test embedding server address should be readable");
        tokio::spawn(async move {
            for batch in [(0..50), (50..51)] {
                let (mut stream, _) = listener
                    .accept()
                    .await
                    .expect("test embedding server should accept one bounded request");
                let mut buffer = [0_u8; 4096];
                let read = stream
                    .read(&mut buffer)
                    .await
                    .expect("test embedding server should read request");
                let request = String::from_utf8_lossy(&buffer[..read]);
                let body = request
                    .split("\r\n\r\n")
                    .nth(1)
                    .expect("embedding request should contain a body");
                let body: Value =
                    serde_json::from_str(body).expect("embedding request body should be JSON");
                let inputs = batch
                    .clone()
                    .map(|index| format!("input-{index}"))
                    .collect::<Vec<_>>();
                assert_eq!(body["input"], json!(inputs));

                let data = batch
                    .clone()
                    .enumerate()
                    .rev()
                    .map(|(index, global_index)| {
                        json!({ "index": index, "embedding": [global_index as f64] })
                    })
                    .collect::<Vec<_>>();
                let body = json!({ "data": data }).to_string();
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream
                    .write_all(response.as_bytes())
                    .await
                    .expect("test embedding server should write response");
            }
        });
        format!("http://{address}/v1")
    }

    async fn serve_sequential_ollama_embedding_requests() -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test embedding server should bind");
        let address = listener
            .local_addr()
            .expect("test embedding server address should be readable");
        tokio::spawn(async move {
            for (index, expected_prompt) in ["first", "second", "third"].into_iter().enumerate() {
                let (mut stream, _) = listener
                    .accept()
                    .await
                    .expect("single-input provider should receive every input");
                let mut buffer = [0_u8; 4096];
                let read = stream
                    .read(&mut buffer)
                    .await
                    .expect("test embedding server should read request");
                let request = String::from_utf8_lossy(&buffer[..read]);
                let body = request
                    .split("\r\n\r\n")
                    .nth(1)
                    .expect("embedding request should contain a body");
                let body: Value =
                    serde_json::from_str(body).expect("embedding request body should be JSON");
                assert_eq!(body["prompt"], expected_prompt);

                let body = format!(r#"{{"embedding":[{}]}}"#, index + 1);
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream
                    .write_all(response.as_bytes())
                    .await
                    .expect("test embedding server should write response");
            }
        });
        format!("http://{address}")
    }

    async fn serve_recording_target() -> (String, Arc<AtomicBool>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        let contacted = Arc::new(AtomicBool::new(false));
        let contacted_for_task = Arc::clone(&contacted);
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                contacted_for_task.store(true, Ordering::SeqCst);
                let response =
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
                let _ = stream.write_all(response.as_bytes()).await;
            }
        });
        (format!("http://{address}/blocked"), contacted)
    }

    async fn serve_request_recording_target() -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        let handle = tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test model server should accept one request");
            let mut buffer = [0_u8; 4096];
            let read = stream
                .read(&mut buffer)
                .await
                .expect("test model server should read request");
            let response = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write response");
            String::from_utf8_lossy(&buffer[..read]).to_string()
        });
        (format!("http://{address}/redirected"), handle)
    }

    async fn serve_same_origin_authenticated_redirect() -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test model server should bind");
        let address = listener
            .local_addr()
            .expect("test model server address should be readable");
        tokio::spawn(async move {
            let (mut first, _) = listener
                .accept()
                .await
                .expect("test model server should accept redirect request");
            let mut buffer = [0_u8; 2048];
            let _ = first
                .read(&mut buffer)
                .await
                .expect("test model server should read redirect request");
            first
                .write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: /v1/models2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await
                .expect("test model server should write redirect");

            let (mut second, _) = listener
                .accept()
                .await
                .expect("test model server should accept follow-up request");
            let mut buffer = [0_u8; 4096];
            let read = second
                .read(&mut buffer)
                .await
                .expect("test model server should read follow-up request");
            let request = String::from_utf8_lossy(&buffer[..read]).to_ascii_lowercase();
            assert!(request.contains("\r\nauthorization: bearer sk-test-key\r\n"));
            let body = r#"{"data":[{"id":"same-origin-model"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            second
                .write_all(response.as_bytes())
                .await
                .expect("test model server should write model body");
        });
        format!("http://{address}/v1/models")
    }

    #[test]
    fn google_vertex_model_lookup_uses_aiplatform_endpoint() {
        assert_eq!(
            provider_default_base_url("google_vertex"),
            "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1"
        );
        assert_eq!(
            model_endpoint(
                "google_vertex",
                "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1",
                &json!({}),
            ),
            "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/publishers/google/models"
        );
        assert_eq!(
            model_endpoint(
                "google_vertex",
                "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/publishers/google/models",
                &json!({}),
            ),
            "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/publishers/google/models"
        );
    }

    #[test]
    fn cohere_model_lookup_uses_compatibility_models_path() {
        assert_eq!(
            provider_default_base_url("cohere"),
            "https://api.cohere.ai/compatibility/v1"
        );
        assert_eq!(
            model_endpoint(
                "cohere",
                "https://api.cohere.ai/compatibility/v1",
                &json!({ "apiKey": "sk-test-key" })
            ),
            "https://api.cohere.ai/compatibility/v1/models"
        );
    }

    #[tokio::test]
    async fn cohere_connection_models_compatibility_endpoint_sends_authorization() {
        let state = test_state("cohere-compat-models");
        let base_url = format!(
            "{}/compatibility/v1",
            serve_models_asserting_request(
                "/compatibility/v1/models",
                "Bearer sk-test-key",
                r#"{"data":[{"id":"command-a"}]}"#
            )
            .await
        );
        state
            .storage
            .upsert_with_id(
                "connections",
                "cohere-compat",
                json!({
                    "provider": "cohere",
                    "baseUrl": base_url,
                    "apiKey": "sk-test-key",
                    "model": "command-a"
                }),
            )
            .expect("connection should be stored");

        let result = connection_models(&state, "cohere-compat")
            .await
            .expect("Cohere model lookup should use compatibility endpoint");

        assert_eq!(result["fromProvider"], true);
        assert_eq!(result["fallback"], false);
        assert_eq!(result["models"][0]["id"], "command-a");
    }

    #[tokio::test]
    async fn llm_embed_batches_compatible_inputs_with_a_provider_bound_and_restores_order() {
        let state = test_state("batched-compatible-embeddings");
        let input = (0..51)
            .map(|index| Value::String(format!("input-{index}")))
            .collect::<Vec<_>>();
        let result = llm_embed(
            &state,
            json!({
                "connection": {
                    "provider": "openai",
                    "baseUrl": serve_bounded_batched_embedding_requests().await,
                    "apiKey": "sk-test-key",
                    "embeddingModel": "test-embedding-model"
                },
                "input": input
            }),
        )
        .await
        .expect("compatible embeddings should use bounded provider batches");

        assert_eq!(result["data"][0]["index"], 0);
        assert_eq!(result["data"][0]["embedding"], json!([0.0]));
        assert_eq!(result["data"][1]["index"], 1);
        assert_eq!(result["data"][1]["embedding"], json!([1.0]));
        assert_eq!(result["data"][50]["index"], 50);
        assert_eq!(result["data"][50]["embedding"], json!([50.0]));
    }

    #[tokio::test]
    async fn llm_embed_keeps_single_input_providers_sequential() {
        let state = test_state("sequential-ollama-embeddings");
        let result = llm_embed(
            &state,
            json!({
                "connection": {
                    "provider": "ollama",
                    "baseUrl": serve_sequential_ollama_embedding_requests().await,
                    "embeddingModel": "test-embedding-model"
                },
                "input": ["first", "second", "third"]
            }),
        )
        .await
        .expect("single-input providers should preserve sequential fallback");

        assert_eq!(result["data"][0]["embedding"], json!([1.0]));
        assert_eq!(result["data"][1]["embedding"], json!([2.0]));
        assert_eq!(result["data"][2]["embedding"], json!([3.0]));
    }

    #[tokio::test]
    async fn llm_embed_preserves_claude_subscription_embedding_error() {
        let state = test_state("claude-subscription-embedding-error");
        let error = llm_embed(
            &state,
            json!({
                "connection": {
                    "provider": "claude_subscription",
                    "embeddingBaseUrl": "http://127.0.0.1:9/v1",
                    "embeddingModel": "test-embedding-model"
                },
                "input": ["first", "second"]
            }),
        )
        .await
        .expect_err("Claude Subscription embeddings should remain unsupported");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("does not support embeddings"));
    }

    /// Answers every embedding request, after `delay`, with one small vector per input, and records the inputs it
    /// was sent as each request arrives. Requests are served concurrently.
    async fn serve_recording_embedding_requests(
        delay: std::time::Duration,
    ) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test embedding server should bind");
        let address = listener
            .local_addr()
            .expect("test embedding server address should be readable");
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let recorded = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let recorded = Arc::clone(&recorded);
                tokio::spawn(async move {
                    let mut buffer = vec![0_u8; 16 * 1024];
                    let read = stream.read(&mut buffer).await.unwrap_or(0);
                    let request = String::from_utf8_lossy(&buffer[..read]).to_string();
                    let body: Value = request
                        .split("\r\n\r\n")
                        .nth(1)
                        .and_then(|body| serde_json::from_str(body).ok())
                        .unwrap_or(Value::Null);
                    let inputs = match &body["input"] {
                        Value::String(text) => vec![text.clone()],
                        Value::Array(items) => items
                            .iter()
                            .filter_map(Value::as_str)
                            .map(ToOwned::to_owned)
                            .collect(),
                        _ => Vec::new(),
                    };
                    let data = inputs
                        .iter()
                        .enumerate()
                        .map(|(index, _)| json!({ "index": index, "embedding": [1.0, 0.0] }))
                        .collect::<Vec<_>>();
                    recorded.lock().unwrap().extend(inputs);
                    tokio::time::sleep(delay).await;
                    let body = json!({ "data": data }).to_string();
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(response.as_bytes()).await;
                });
            }
        });
        (format!("http://{address}/v1"), seen)
    }

    fn store_recording_embedding_connection(state: &AppState, base_url: &str) {
        state
            .storage
            .upsert_with_id(
                "connections",
                "embedding-connection",
                json!({
                    "provider": "openai",
                    "baseUrl": base_url,
                    "apiKey": "sk-test-key",
                    "embeddingModel": "test-embedding-model"
                }),
            )
            .expect("connection should be stored");
    }

    fn store_chat_memory(state: &AppState, id: &str, content: &str) {
        canonical_memory::create_memory(
            state,
            json!({
                "id": id,
                "kind": "fact",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": content,
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] }
            }),
        )
        .expect("memory should be stored");
    }

    async fn search_chat_memories(state: &AppState, query: &str) -> Vec<String> {
        canonical_memory::query_memories_semantic(
            state,
            json!({
                "queryText": query,
                "connectionId": "embedding-connection",
                "queries": [{ "scope": { "kind": "chat", "id": "chat-1" } }]
            }),
        )
        .await
        .expect("memory search should succeed")
        .as_array()
        .unwrap()
        .iter()
        .map(|found| {
            found["memory"]["id"]
                .as_str()
                .unwrap_or_default()
                .to_string()
        })
        .collect()
    }

    #[tokio::test]
    async fn memory_search_waits_for_the_recall_embedding_still_out() {
        let state = test_state("memory-search-waits-for-recall-embedding");
        let (base_url, seen) =
            serve_recording_embedding_requests(std::time::Duration::from_millis(300)).await;
        store_recording_embedding_connection(&state, &base_url);
        store_chat_memory(
            &state,
            "memory-key",
            "The brass key is under the lighthouse mat.",
        );
        let message = "where did we leave the brass key?";

        // Memory Recall's call goes out as the turn starts; the search starts while it is still out.
        let recall_state = state.clone();
        let recall = tokio::spawn(async move {
            llm_embed(
                &recall_state,
                json!({
                    "connectionId": "embedding-connection",
                    "model": "test-embedding-model",
                    "input": [message]
                }),
            )
            .await
        });
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        let found = search_chat_memories(&state, message).await;
        recall
            .await
            .unwrap()
            .expect("recall embedding should succeed");

        assert_eq!(found, vec!["memory-key".to_string()]);
        let sent = seen.lock().unwrap().clone();
        assert_eq!(
            sent.iter()
                .filter(|input| input.as_str() == message)
                .count(),
            1,
            "the search must wait for the call still out, not send the message again: {sent:?}"
        );
    }

    #[tokio::test]
    async fn memories_saved_since_the_last_search_are_embedded_after_it() {
        let state = test_state("memory-vectors-filled-after-search");
        let (base_url, seen) =
            serve_recording_embedding_requests(std::time::Duration::from_millis(200)).await;
        store_recording_embedding_connection(&state, &base_url);
        store_chat_memory(&state, "memory-old", "Sam likes green tea.");
        // Nothing has a vector yet: the first search fills in before ranking, as before.
        assert_eq!(
            search_chat_memories(&state, "what tea?").await,
            vec!["memory-old".to_string()]
        );

        // A capture saves a new memory after that reply.
        let new_content = "Sam reorganized the desk drawers tonight.";
        store_chat_memory(&state, "memory-new", new_content);
        let started = std::time::Instant::now();
        let found = search_chat_memories(&state, "anything new?").await;
        let elapsed = started.elapsed();
        // Ranked with the vectors at hand: one provider call (the message), not a second one for the new memory.
        assert_eq!(found, vec!["memory-old".to_string()]);
        assert!(
            elapsed < std::time::Duration::from_millis(390),
            "the search waited on the new memory's embedding ({elapsed:?})"
        );
        // A search right after, while that fill is still out, does not embed the new memory a second time.
        search_chat_memories(&state, "and now?").await;

        // The fill finishes in the background, and the next search finds the new memory.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut found = Vec::new();
        while std::time::Instant::now() < deadline {
            found = search_chat_memories(&state, "still there?").await;
            if found.len() == 2 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert_eq!(
            found.len(),
            2,
            "the new memory never got a vector: {found:?}"
        );
        assert!(found.contains(&"memory-new".to_string()));
        let sent = seen.lock().unwrap().clone();
        assert_eq!(
            sent.iter()
                .filter(|input| input.as_str() == new_content)
                .count(),
            1,
            "the new memory must be embedded once: {sent:?}"
        );
    }

    #[tokio::test]
    async fn memory_search_reuses_the_recall_embedding_of_the_same_message() {
        let state = test_state("memory-search-reuses-recall-embedding");
        let (base_url, seen) = serve_recording_embedding_requests(std::time::Duration::ZERO).await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "embedding-connection",
                json!({
                    "provider": "openai",
                    "baseUrl": base_url,
                    "apiKey": "sk-test-key",
                    "embeddingModel": "test-embedding-model"
                }),
            )
            .expect("connection should be stored");
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "memory-key",
                "kind": "fact",
                "status": "active",
                "scope": { "kind": "chat", "id": "chat-1" },
                "content": "The brass key is under the lighthouse mat.",
                "confidence": 0.9,
                "provenance": { "sourceChatId": "chat-1", "messageIds": ["message-1"] }
            }),
        )
        .expect("memory should be stored");
        let message = "where did we leave the brass key?";

        // Memory Recall embeds the user's message as the reply starts.
        llm_embed(
            &state,
            json!({
                "connectionId": "embedding-connection",
                "model": "test-embedding-model",
                "input": [message]
            }),
        )
        .await
        .expect("recall embedding should succeed");
        let matches = canonical_memory::query_memories_semantic(
            &state,
            json!({
                "queryText": message,
                "connectionId": "embedding-connection",
                "queries": [{ "scope": { "kind": "chat", "id": "chat-1" } }]
            }),
        )
        .await
        .expect("memory search should succeed");

        assert_eq!(matches.as_array().map(Vec::len), Some(1));
        let sent = |text: &str| {
            seen.lock()
                .unwrap()
                .iter()
                .filter(|input| input.as_str() == text)
                .count()
        };
        assert_eq!(
            sent(message),
            1,
            "the message must reach the provider once, not again for the memory search: {:?}",
            seen.lock().unwrap()
        );

        // A message Memory Recall did not embed is embedded by the search itself.
        let other = "something else entirely";
        canonical_memory::query_memories_semantic(
            &state,
            json!({
                "queryText": other,
                "connectionId": "embedding-connection",
                "queries": [{ "scope": { "kind": "chat", "id": "chat-1" } }]
            }),
        )
        .await
        .expect("memory search should succeed");
        assert_eq!(sent(other), 1);
    }

    #[test]
    fn google_connection_base_normalizes_linkapi_console_hosts() {
        assert_eq!(
            connection_base_url(&json!({
                "provider": "google",
                "baseUrl": "https://home.linkapi.ai"
            })),
            "https://api.linkapi.ai"
        );
        assert_eq!(
            connection_base_url(&json!({
                "provider": "google",
                "baseUrl": "https://www.linkapi.ai/v1beta"
            })),
            "https://api.linkapi.ai/v1beta"
        );
        assert_eq!(
            connection_base_url(&json!({
                "provider": "openai",
                "baseUrl": "https://home.linkapi.ai"
            })),
            "https://home.linkapi.ai"
        );
    }

    #[tokio::test]
    async fn model_url_rejection_redacts_query_secret() {
        let error = ensure_model_url_allowed(
            "ftp://example.test/v1beta/models?key=AIzaSecretValue123",
            ProviderUrlPolicy {
                allow_private_or_reserved: false,
                flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
            },
            true,
        )
        .await
        .expect_err("disallowed model URL should fail");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("[REDACTED]"));
        assert!(!error.message.contains("AIzaSecretValue123"));
    }

    #[tokio::test]
    async fn provider_model_url_policy_allows_loopback_but_blocks_private_targets() {
        let policy = ProviderUrlPolicy {
            allow_private_or_reserved: false,
            flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
        };

        for url in [
            "http://127.0.0.1:11434/api/tags",
            "http://localhost:11434/api/tags",
            "http://[::ffff:127.0.0.1]:11434/api/tags",
        ] {
            ensure_model_url_allowed(url, policy, true)
                .await
                .expect("loopback provider URL should remain allowed");
        }
        let error =
            ensure_model_url_allowed("http://169.254.169.254/latest/meta-data", policy, true)
                .await
                .expect_err("metadata target should be blocked without provider opt-in");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
        assert!(error.message.contains("private"));
    }

    #[tokio::test]
    async fn provider_model_url_policy_blocks_private_dns_answers() {
        let policy = ProviderUrlPolicy {
            allow_private_or_reserved: false,
            flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
        };
        let url = reqwest::Url::parse("https://public-looking.example.test/v1/models")
            .expect("test URL should parse");
        let error = validate_provider_resolved_addresses(
            &url,
            policy,
            vec![
                "10.0.0.1:443".parse().expect("private address parses"),
                "[::ffff:10.0.0.1]:443"
                    .parse()
                    .expect("mapped private address parses"),
            ],
        )
        .expect_err("private DNS answers should be rejected");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
    }

    #[tokio::test]
    async fn provider_model_url_policy_blocks_public_host_resolving_to_loopback() {
        let policy = ProviderUrlPolicy {
            allow_private_or_reserved: false,
            flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
        };
        let url = reqwest::Url::parse("https://public-looking.example.test/v1/models")
            .expect("test URL should parse");
        let error = validate_provider_resolved_addresses(
            &url,
            policy,
            vec![
                "127.0.0.1:443".parse().expect("loopback address parses"),
                "[::1]:443".parse().expect("IPv6 loopback address parses"),
                "[::ffff:127.0.0.1]:443"
                    .parse()
                    .expect("mapped loopback address parses"),
            ],
        )
        .expect_err("loopback DNS answers should be rejected for public-looking hosts");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
    }

    #[tokio::test]
    async fn provider_config_success_response_body_is_capped() {
        let body = "x".repeat(PROVIDER_CONFIG_MAX_RESPONSE_BYTES + 1);
        let base_url = serve_model_failure("200 OK", body).await;
        let error = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "gpt-custom"
        }))
        .await
        .expect_err("oversized successful model lookup response should fail");

        assert_eq!(error.code, "models_response_error");
        assert!(error.message.contains("exceeds"));
    }

    #[tokio::test]
    async fn oversized_provider_config_error_preserves_status() {
        let body = "x".repeat(PROVIDER_CONFIG_MAX_RESPONSE_BYTES + 1024);
        let base_url = serve_model_failure("500 Internal Server Error", body).await;
        let error = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "gpt-custom"
        }))
        .await
        .expect_err("oversized model lookup error should stay status-bearing");

        assert_eq!(error.code, "models_provider_error");
        assert!(error
            .message
            .contains("Provider returned HTTP 500 Internal Server Error"));
        assert!(!error.message.contains("exceeds"));
        assert!(error.message.len() < 600);
    }

    #[tokio::test]
    async fn chunked_connection_error_is_bounded_sanitized_and_status_bearing() {
        let base_url = serve_chunked_failure(
            "429 Too Many Requests",
            vec![
                b"rate limited sk-test-secret ".to_vec(),
                vec![b'x'; PROVIDER_CONFIG_MAX_RESPONSE_BYTES + 1024],
            ],
        )
        .await;
        let error = check_connection_without_generation(&json!({
            "provider": "image_generation",
            "baseUrl": base_url,
            "imageGenerationSource": "pollinations",
            "apiKey": "sk-test-key",
            "model": "test-image-model"
        }))
        .await
        .expect_err("chunked connection error should stay status-bearing");

        assert_eq!(error.code, "connection_provider_error");
        assert!(error
            .message
            .contains("Pollinations returned HTTP 429 Too Many Requests"));
        assert!(error.message.contains("[REDACTED]"));
        assert!(!error.message.contains("sk-test-secret"));
        assert!(!error.message.contains("exceeds"));
        assert!(error.message.len() < 600);
    }

    #[tokio::test]
    async fn image_generation_model_fallbacks_are_image_only() {
        let models = fetch_provider_models(&json!({
            "provider": "image_generation",
            "baseUrl": "",
            "imageGenerationSource": "pollinations"
        }))
        .await
        .expect("image generation fallbacks should load");
        let ids = models
            .iter()
            .filter_map(|model| model.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();

        assert!(!ids.is_empty());
        assert!(!ids.contains(&"gpt-4o"));
        assert!(!ids.contains(&"gpt-4o-mini"));
        assert!(!ids.contains(&"text-embedding-3-small"));
        assert!(!ids.contains(&"text-embedding-3-large"));
        assert!(models.iter().all(|model| {
            model.get("provider").and_then(Value::as_str) == Some("image_generation")
        }));
    }

    #[tokio::test]
    async fn connection_redirect_limit_uses_connection_error_code() {
        let base_url = serve_redirect_loop("/v1/key").await;
        let error = check_connection_without_generation(&json!({
            "provider": "openrouter",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "openai/gpt-4o-mini"
        }))
        .await
        .expect_err("connection redirect loop should fail");

        assert_eq!(error.code, "connection_redirect_error");
        assert!(error.message.contains("redirect limit"));
    }

    #[tokio::test]
    async fn model_redirect_limit_keeps_models_error_code() {
        let base_url = serve_redirect_loop("/v1/models").await;
        let error = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "gpt-custom"
        }))
        .await
        .expect_err("model redirect loop should fail");

        assert_eq!(error.code, "models_redirect_error");
        assert!(error.message.contains("redirect limit"));
    }

    #[tokio::test]
    async fn provider_model_redirect_revalidates_private_target() {
        let base_url = serve_model_redirect("http://169.254.169.254/latest/meta-data").await;
        let error = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "gpt-custom"
        }))
        .await
        .expect_err("private redirect target should be blocked before follow");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
    }

    #[tokio::test]
    async fn provider_model_redirect_rejects_loopback_before_contacting_target() {
        let (target_url, contacted) = serve_recording_target().await;
        let target_url: &'static str = Box::leak(target_url.into_boxed_str());
        let base_url = serve_model_redirect(target_url).await;
        let error = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "gpt-custom"
        }))
        .await
        .expect_err("loopback redirect target should be blocked before follow");

        assert_eq!(error.code, "invalid_input");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        assert!(!contacted.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn provider_model_redirect_allows_loopback_when_local_opt_in_allows_it() {
        let target_url = serve_model_success(r#"{"data":[{"id":"redirected-model"}]}"#).await;
        let target_url: &'static str = Box::leak(target_url.into_boxed_str());
        let base_url = serve_model_redirect(target_url).await;
        let response = send_provider_get(
            &base_url,
            ProviderUrlPolicy {
                allow_private_or_reserved: true,
                flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
            },
            Duration::from_secs(5),
            "models_client_error",
            "models_network_error",
            "models_redirect_error",
            |request| request,
        )
        .await
        .expect("local image provider opt-in should allow redirect through manual loop");

        assert!(response.status().is_success());
        let text = read_limited_provider_text(response, "models_response_error")
            .await
            .expect("redirect response body should read");
        assert!(text.contains("redirected-model"));
    }

    #[tokio::test]
    async fn provider_model_redirect_strips_credentials_on_cross_origin_follow() {
        let (target_url, target_request) = serve_request_recording_target().await;
        let target_url: &'static str = Box::leak(target_url.into_boxed_str());
        let base_url = serve_model_redirect(target_url).await;
        let response = send_provider_get(
            &base_url,
            ProviderUrlPolicy {
                allow_private_or_reserved: true,
                flag_name: PROVIDER_LOCAL_URLS_ENABLED_FLAG,
            },
            Duration::from_secs(5),
            "models_client_error",
            "models_network_error",
            "models_redirect_error",
            |request| {
                request
                    .header("accept", "application/json")
                    .header("authorization", "Bearer sk-test-key")
                    .header("x-api-key", "sk-test-key")
                    .header("x-goog-api-key", "AIzaSecretValue")
                    .header("apikey", "horde-secret")
            },
        )
        .await
        .expect("cross-origin redirect target is network-allowed");

        assert!(response.status().is_success());
        let request = target_request
            .await
            .expect("target request should be captured")
            .to_ascii_lowercase();
        assert!(!request.contains("\r\nauthorization:"));
        assert!(!request.contains("\r\nx-api-key:"));
        assert!(!request.contains("\r\nx-goog-api-key:"));
        assert!(!request.contains("\r\napikey:"));
    }

    #[tokio::test]
    async fn provider_model_redirect_keeps_credentials_on_same_origin_follow() {
        let base_url = serve_same_origin_authenticated_redirect().await;
        let models = fetch_provider_models(&json!({
            "provider": "openai",
            "baseUrl": base_url.trim_end_matches("/v1/models"),
            "apiKey": "sk-test-key",
            "model": "same-origin-model"
        }))
        .await
        .expect("same-origin redirect should retain model auth");

        assert_eq!(models[0]["id"], "same-origin-model");
    }

    #[test]
    fn openai_compatible_model_metadata_preserves_context_and_output_limits() {
        let models = normalize_openai_data_models(
            &json!({
                "data": [{
                    "id": "remote-model",
                    "name": "Remote Model",
                    "context_length": 1048576,
                    "top_provider": { "max_completion_tokens": 65536 }
                }]
            }),
            "openrouter",
        );

        assert_eq!(models[0]["id"], "remote-model");
        assert_eq!(models[0]["context"], 1048576);
        assert_eq!(models[0]["maxOutput"], 65536);
    }

    #[tokio::test]
    async fn connection_models_marks_fallback_when_provider_lookup_fails() {
        let state = test_state("provider-error");
        let base_url = serve_model_failure(
            "500 Internal Server Error",
            r#"{"error":"bad key sk-test-secret","api_key":"sk-test-secret"}"#,
        )
        .await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "bad-openai",
                json!({
                    "provider": "openai",
                    "baseUrl": base_url,
                    "apiKey": "bad-key",
                    "model": "gpt-custom"
                }),
            )
            .expect("connection should be stored");

        let result = connection_models(&state, "bad-openai")
            .await
            .expect("model lookup should return fallback metadata");

        assert_eq!(result["fromProvider"], false);
        assert_eq!(result["fallback"], true);
        assert!(result["providerError"]
            .as_str()
            .is_some_and(|message| message.contains("Provider returned HTTP")));
        assert!(!result["providerError"]
            .as_str()
            .unwrap_or_default()
            .contains("sk-test-secret"));
        assert!(result["models"]
            .as_array()
            .is_some_and(|models| models.iter().any(|model| model["id"] == "gpt-custom")));
    }

    #[tokio::test]
    async fn openai_chatgpt_connection_models_falls_back_when_local_auth_missing() {
        let state = test_state("chatgpt-missing-auth-models");
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let codex_home = std::env::temp_dir().join(format!("marinara-empty-codex-{nonce}"));
        std::fs::create_dir_all(&codex_home).expect("empty Codex home should be created");
        let _codex_home = EnvVarGuard::set_path("CODEX_HOME", &codex_home);
        state
            .storage
            .upsert_with_id(
                "connections",
                "chatgpt-local",
                json!({
                    "provider": "openai_chatgpt",
                    "model": "gpt-custom"
                }),
            )
            .expect("connection should be stored");

        let result = connection_models(&state, "chatgpt-local")
            .await
            .expect("ChatGPT model lookup should fall back without local auth");

        assert_eq!(result["fromProvider"], false);
        assert_eq!(result["fallback"], true);
        assert_eq!(result["providerErrorCode"], "openai_chatgpt_auth_missing");
        assert!(result["providerError"]
            .as_str()
            .is_some_and(|message| message.contains("local Codex auth.json credential file")));
        assert!(!result["providerError"]
            .as_str()
            .unwrap_or_default()
            .contains(codex_home.to_string_lossy().as_ref()));
        assert!(result["models"]
            .as_array()
            .is_some_and(|models| models.iter().any(|model| model["id"] == "gpt-custom")));
    }

    #[tokio::test]
    async fn nanogpt_connection_test_requires_api_key_before_model_lookup() {
        let base_url = serve_model_failure("200 OK", r#"{"data":[{"id":"model-a"}]}"#).await;

        let error = check_connection_without_generation(&json!({
            "provider": "nanogpt",
            "baseUrl": base_url,
            "apiKey": "",
            "model": "model-a"
        }))
        .await
        .expect_err("NanoGPT test should reject missing generation credentials");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("API key is required"));
    }

    #[tokio::test]
    async fn nanogpt_connection_test_labels_model_lookup_as_generation_unverified() {
        let base_url = serve_model_failure("200 OK", r#"{"data":[{"id":"model-a"}]}"#).await;

        let outcome = check_connection_without_generation(&json!({
            "provider": "nanogpt",
            "baseUrl": base_url,
            "apiKey": "sk-test-key",
            "model": "model-a"
        }))
        .await
        .expect("NanoGPT model lookup should remain usable");

        assert!(outcome.warning);
        assert!(outcome
            .message
            .contains("does not verify generation auth/payment"));
    }

    #[tokio::test]
    async fn nanogpt_connection_auth_check_returns_warning_state() {
        let state = test_state("nanogpt-warning");
        let base_url = serve_model_failure("200 OK", r#"{"data":[{"id":"model-a"}]}"#).await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "nanogpt-warning",
                json!({
                    "provider": "nanogpt",
                    "baseUrl": base_url,
                    "apiKey": "sk-test-key",
                    "model": "model-a"
                }),
            )
            .expect("connection should be stored");

        let result = connection_auth_check(&state, "nanogpt-warning")
            .await
            .expect("NanoGPT connection check should return model-list result");

        assert_eq!(result["success"], false);
        assert_eq!(result["warning"], true);
        assert!(result["message"]
            .as_str()
            .is_some_and(|message| message.contains("does not verify generation auth/payment")));
    }

    #[tokio::test]
    async fn llm_stream_cancelled_before_sidecar_resolution_does_not_start_sidecar() {
        let state = test_state("sidecar-stream-pre-cancel");
        let stream_id = "sidecar-pre-cancel";
        assert!(!state
            .cancel_llm_stream(stream_id)
            .expect("pending cancellation should register"));
        let mut emitted = false;

        llm_stream_events(
            &state,
            stream_id.to_string(),
            json!({
                "connectionId": sidecar::SIDECAR_CONNECTION_ID,
                "messages": [{ "role": "user", "content": "hello" }]
            }),
            |_| {
                emitted = true;
                Ok(())
            },
        )
        .await
        .expect("pre-cancelled stream should exit before sidecar resolution");

        assert!(!emitted);
        assert!(!state
            .cancel_llm_stream(stream_id)
            .expect("completed stream should be unregistered"));
        state.unregister_llm_stream(stream_id);
    }

    #[tokio::test]
    async fn llm_complete_with_cancel_id_stops_when_cancelled() {
        let state = test_state("complete-cancel");
        // A provider that accepts the request and never answers.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("listener should bind");
        let address = listener.local_addr().expect("listener address");
        let server = tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((socket, _)) = listener.accept().await {
                held.push(socket);
            }
        });
        let body = json!({
            "connection": {
                "provider": "openai",
                "baseUrl": format!("http://{address}/v1"),
                "apiKey": "sk-test-key",
                "model": "gpt-4o"
            },
            "messages": [{ "role": "user", "content": "hello" }]
        });
        let cancel_id = "complete-cancel-1";

        let (result, _) = tokio::time::timeout(Duration::from_secs(10), async {
            tokio::join!(
                llm_complete(&state, body, Some(cancel_id.to_string())),
                async {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    state.cancel_llm_stream(cancel_id)
                }
            )
        })
        .await
        .expect("a cancelled completion should stop without waiting for the provider");
        server.abort();

        assert_eq!(
            result.expect_err("a cancelled completion fails").code,
            "llm_cancelled"
        );
        assert!(!state
            .cancel_llm_stream(cancel_id)
            .expect("finished completion should be unregistered"));
        state.unregister_llm_stream(cancel_id);
    }

    #[test]
    fn llm_stream_reports_restarts_only_when_the_request_asks() {
        assert!(llm_stream_reports_restarts(&json!({ "reportRestarts": true })).unwrap());
        assert!(!llm_stream_reports_restarts(&json!({ "reportRestarts": false })).unwrap());
        assert!(!llm_stream_reports_restarts(&json!({})).unwrap());
        assert_eq!(
            llm_stream_reports_restarts(&json!({ "reportRestarts": "yes" }))
                .expect_err("a non-boolean flag is a bad request")
                .code,
            "invalid_input"
        );
    }

    #[tokio::test]
    async fn llm_stream_rejects_a_non_boolean_restart_flag_before_the_provider_call() {
        let state = test_state("stream-bad-restart-flag");
        let stream_id = "bad-restart-flag";

        let error = llm_stream_events(
            &state,
            stream_id.to_string(),
            json!({
                "reportRestarts": 1,
                "messages": [{ "role": "user", "content": "hello" }]
            }),
            |_| Ok(()),
        )
        .await
        .expect_err("invalid restart flag should fail before provider call");

        assert_eq!(error.code, "invalid_input");
        assert!(!state
            .cancel_llm_stream(stream_id)
            .expect("failed stream should be unregistered"));
        state.unregister_llm_stream(stream_id);
    }

    #[tokio::test]
    async fn llm_stream_request_construction_error_unregisters_stream() {
        let state = test_state("stream-construction-error-unregisters");
        let stream_id = "bad-stream-request";

        let error = llm_stream_events(&state, stream_id.to_string(), json!({}), |_| Ok(()))
            .await
            .expect_err("invalid stream request should fail before provider call");

        assert_eq!(error.code, "invalid_input");
        assert!(!state
            .cancel_llm_stream(stream_id)
            .expect("failed stream should be unregistered"));
        state.unregister_llm_stream(stream_id);
    }

    #[tokio::test]
    async fn llm_stream_sidecar_start_error_unregisters_stream() {
        let state = test_state("sidecar-stream-start-error-unregisters");
        let stream_id = "sidecar-start-error";

        let error = llm_stream_events(
            &state,
            stream_id.to_string(),
            json!({
                "connectionId": sidecar::SIDECAR_CONNECTION_ID,
                "messages": [{ "role": "user", "content": "hello" }]
            }),
            |_| Ok(()),
        )
        .await
        .expect_err("disabled sidecar should fail before provider call");

        assert_eq!(error.code, "invalid_input");
        assert!(!state
            .cancel_llm_stream(stream_id)
            .expect("failed sidecar stream should be unregistered"));
        state.unregister_llm_stream(stream_id);
    }

    #[tokio::test]
    async fn sidecar_connection_auth_check_missing_runtime_is_warning_not_success() {
        let state = test_state("sidecar-auth-missing-runtime");
        let model_path = state.data_dir.join("local-model.gguf");
        std::fs::write(&model_path, b"gguf").expect("model fixture should be writable");
        sidecar::update_config(
            &state,
            json!({
                "enabled": true,
                "modelPath": model_path.to_string_lossy(),
                "model": sidecar::SIDECAR_MODEL
            }),
        )
        .await
        .expect("sidecar config should update");

        let result = connection_auth_check(&state, sidecar::SIDECAR_CONNECTION_ID)
            .await
            .expect("sidecar auth check should report readiness");

        assert_eq!(result["success"], json!(false));
        assert_eq!(result["warning"], json!(true));
        assert!(result["message"].as_str().unwrap_or("").contains("runtime"));
    }

    #[tokio::test]
    async fn connection_models_keep_provider_success_distinct_from_fallback() {
        let state = test_state("provider-success");
        let base_url = serve_model_failure("200 OK", r#"{"data":[{"id":"live-model"}]}"#).await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "good-openai",
                json!({
                    "provider": "openai",
                    "baseUrl": base_url,
                    "apiKey": "valid-key",
                    "model": "live-model"
                }),
            )
            .expect("connection should be stored");

        let result = connection_models(&state, "good-openai")
            .await
            .expect("model lookup should return provider metadata");

        assert_eq!(result["fromProvider"], true);
        assert_eq!(result["fallback"], false);
        assert!(result.get("providerError").is_none());
        assert_eq!(result["models"][0]["id"], "live-model");
    }
}
