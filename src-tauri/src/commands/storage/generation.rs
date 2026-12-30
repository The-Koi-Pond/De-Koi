use super::shared::json_object_value;
use super::{connection_secrets, llm, sidecar};
use crate::state::AppState;
use marinara_core::AppResult;
use serde_json::{json, Value};
use std::time::Instant;

pub(crate) async fn test_connection(state: &AppState, id: &str) -> AppResult<Value> {
    llm::connection_auth_check(state, id).await
}

pub(crate) async fn test_message(state: &AppState, id: &str) -> AppResult<Value> {
    let started = Instant::now();
    if sidecar::is_sidecar_connection_id(id) {
        return sidecar::test_message(state).await;
    }
    let connection = connection_secrets::connection_for_runtime(state, id)?;
    let parameters =
        json_object_value(connection.get("defaultParameters")).unwrap_or_else(|| json!({}));
    let request = marinara_llm::LlmRequest {
        connection: llm::llm_connection_from_value(&connection)?,
        messages: vec![marinara_llm::LlmMessage {
            role: "user".to_string(),
            content: "hi".to_string(),
            name: None,
            images: Vec::new(),
            tool_call_id: None,
            tool_calls: None,
            provider_metadata: None,
        }],
        parameters,
        tools: Vec::new(),
    };
    let response = marinara_llm::complete(request).await?;
    Ok(json!({
        "success": true,
        "response": response,
        "latencyMs": started.elapsed().as_millis(),
    }))
}
