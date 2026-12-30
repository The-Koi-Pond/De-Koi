use super::shared::{provider_local_urls_enabled, required_string};
use super::*;
use marinara_security::{is_allowed_outbound_url, is_local_or_reserved_ip, redact_sensitive_text};
use std::net::{IpAddr, SocketAddr};

const WEBHOOK_LOCAL_URLS_ENABLED_FLAG: &str = "WEBHOOK_LOCAL_URLS_ENABLED";
const CUSTOM_TOOL_WEBHOOK_TIMEOUT_SECS: u64 = 30;
const CUSTOM_TOOL_WEBHOOK_MAX_REDIRECTS: usize = 5;
const CUSTOM_TOOL_WEBHOOK_MAX_RESPONSE_BYTES: usize = 512 * 1024;
const CUSTOM_TOOL_WEBHOOK_ERROR_BODY_MAX_CHARS: usize = 1000;

pub(crate) fn custom_tool_capabilities() -> Value {
    json!({
        "staticResults": true,
        "webhooks": true,
        "scriptExecutionEnabled": false,
    })
}

fn is_webhook_url_key(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .map(|character| character.to_ascii_lowercase())
        .collect();
    normalized == "webhookurl"
}

pub(crate) fn redact_custom_tool_webhook_url(value: &mut Value) {
    let Some(object) = value.as_object_mut() else {
        return;
    };
    for (key, entry) in object.iter_mut() {
        if is_webhook_url_key(key) {
            *entry = Value::Null;
        }
    }
}

pub(crate) fn redact_custom_tool_webhook_urls(value: &mut Value) {
    match value {
        Value::Array(items) => {
            for item in items {
                redact_custom_tool_webhook_urls(item);
            }
        }
        Value::Object(_) => redact_custom_tool_webhook_url(value),
        _ => {}
    }
}

pub(crate) fn custom_tools_for_export(state: &AppState) -> AppResult<Vec<Value>> {
    let mut rows = state.storage.list("custom-tools")?;
    for row in &mut rows {
        redact_custom_tool_webhook_url(row);
    }
    Ok(rows)
}

fn string_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

fn tool_is_enabled(tool: &Value) -> bool {
    match tool.get("enabled") {
        None | Some(Value::Null) => true,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(raw)) => string_bool(raw).unwrap_or(true),
        Some(Value::Number(number)) => number
            .as_i64()
            .map(|value| value != 0)
            .or_else(|| number.as_f64().map(|value| !value.is_nan() && value != 0.0))
            .unwrap_or(true),
        _ => true,
    }
}

async fn validate_custom_tool_webhook_target(
    raw_url: &str,
    allow_local: bool,
) -> AppResult<(reqwest::Url, Option<Vec<SocketAddr>>)> {
    let trimmed = raw_url.trim();
    let url = reqwest::Url::parse(trimmed).map_err(|error| {
        AppError::invalid_input(format!(
            "Custom tool webhook URL is invalid: {}",
            redact_sensitive_text(&error.to_string())
        ))
    })?;
    match url.scheme() {
        "https" => {}
        "http" => {
            if !allow_local {
                return Err(AppError::invalid_input(format!(
                    "Custom tool webhooks require HTTPS (set {WEBHOOK_LOCAL_URLS_ENABLED_FLAG}=true to allow local HTTP targets)"
                )));
            }
        }
        _ => {
            return Err(AppError::invalid_input(
                "Custom tool webhook URL must use http or https",
            ));
        }
    }

    if !is_allowed_outbound_url(url.as_str(), allow_local) {
        return Err(AppError::invalid_input(format!(
            "Custom tool webhook URL is not allowed: {}",
            redact_sensitive_text(url.as_str())
        )));
    }

    let host = url
        .host_str()
        .ok_or_else(|| AppError::invalid_input("Custom tool webhook URL is missing a host"))?;
    let normalized_host = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    let port = url
        .port_or_known_default()
        .unwrap_or(if url.scheme() == "https" { 443 } else { 80 });

    if let Ok(ip) = normalized_host.parse::<IpAddr>() {
        validate_webhook_ip(&url, ip, allow_local)?;
        return Ok((url, None));
    }

    let addresses = tokio::net::lookup_host((normalized_host, port))
        .await
        .map_err(|error| {
            AppError::invalid_input(format!(
                "Custom tool webhook host '{}' did not resolve: {}",
                redact_sensitive_text(normalized_host),
                redact_sensitive_text(&error.to_string())
            ))
        })?
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err(AppError::invalid_input(format!(
            "Custom tool webhook host '{}' did not resolve",
            redact_sensitive_text(normalized_host)
        )));
    }
    for address in &addresses {
        validate_webhook_ip(&url, address.ip(), allow_local)?;
    }
    Ok((url, Some(addresses)))
}

fn validate_webhook_ip(url: &reqwest::Url, ip: IpAddr, allow_local: bool) -> AppResult<()> {
    let is_local = is_local_or_reserved_ip(ip);
    if !allow_local && is_local {
        return Err(AppError::invalid_input(format!(
            "Custom tool webhook URL resolves to a local or reserved address: {}",
            redact_sensitive_text(url.as_str())
        )));
    }
    if url.scheme() == "http" && !is_local {
        return Err(AppError::invalid_input(
            "Custom tool webhooks over plain HTTP are only allowed for local or reserved addresses",
        ));
    }
    Ok(())
}

async fn execute_webhook_tool(
    tool_name: &str,
    webhook_url: &str,
    arguments: Value,
) -> AppResult<Value> {
    let allow_local = provider_local_urls_enabled(WEBHOOK_LOCAL_URLS_ENABLED_FLAG);
    let payload = json!({
        "tool": tool_name,
        "arguments": arguments,
    });
    let mut current_url = webhook_url.trim().to_string();

    for redirect_count in 0..=CUSTOM_TOOL_WEBHOOK_MAX_REDIRECTS {
        let (url, resolved_addrs) =
            validate_custom_tool_webhook_target(&current_url, allow_local).await?;
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(CUSTOM_TOOL_WEBHOOK_TIMEOUT_SECS))
            .redirect(reqwest::redirect::Policy::none());
        if let (Some(host), Some(addresses)) = (url.host_str(), resolved_addrs.as_deref()) {
            let normalized_host = host
                .strip_prefix('[')
                .and_then(|value| value.strip_suffix(']'))
                .unwrap_or(host);
            builder = builder.resolve_to_addrs(normalized_host, addresses);
        }
        let client = builder.build().map_err(|error| {
            AppError::new(
                "custom_tool_webhook_error",
                redact_sensitive_text(&error.to_string()),
            )
        })?;

        let mut response = client
            .post(url.clone())
            .json(&payload)
            .send()
            .await
            .map_err(|error| {
                AppError::new(
                    "custom_tool_webhook_error",
                    redact_sensitive_text(&error.to_string()),
                )
            })?;

        if response.status().is_redirection()
            && response.headers().contains_key(reqwest::header::LOCATION)
        {
            if redirect_count == CUSTOM_TOOL_WEBHOOK_MAX_REDIRECTS {
                return Err(AppError::new(
                    "custom_tool_redirect_limit",
                    "Custom tool webhook exceeded the maximum redirect limit",
                ));
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| {
                    AppError::invalid_input("Custom tool webhook redirect Location is invalid")
                })?;
            let next_url = url.join(location).map_err(|error| {
                AppError::invalid_input(format!(
                    "Custom tool webhook redirect URL is invalid: {}",
                    redact_sensitive_text(&error.to_string())
                ))
            })?;
            current_url = next_url.to_string();
            continue;
        }

        let status = response.status();
        if response
            .content_length()
            .is_some_and(|length| length > CUSTOM_TOOL_WEBHOOK_MAX_RESPONSE_BYTES as u64)
        {
            return Err(AppError::new(
                "custom_tool_response_too_large",
                "Custom tool webhook response exceeded the 512 KiB size limit",
            ));
        }

        let mut body_bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| {
            AppError::new(
                "custom_tool_webhook_error",
                redact_sensitive_text(&error.to_string()),
            )
        })? {
            if body_bytes.len().saturating_add(chunk.len()) > CUSTOM_TOOL_WEBHOOK_MAX_RESPONSE_BYTES
            {
                return Err(AppError::new(
                    "custom_tool_response_too_large",
                    "Custom tool webhook response exceeded the 512 KiB size limit",
                ));
            }
            body_bytes.extend_from_slice(&chunk);
        }

        let text = String::from_utf8_lossy(&body_bytes).into_owned();
        if !status.is_success() {
            let truncated = redact_sensitive_text(&text)
                .chars()
                .take(CUSTOM_TOOL_WEBHOOK_ERROR_BODY_MAX_CHARS)
                .collect::<String>();
            return Err(AppError::with_details(
                "custom_tool_webhook_failed",
                format!("Custom tool webhook returned HTTP {status}"),
                json!({
                    "status": status.as_u16(),
                    "body": truncated,
                }),
            ));
        }

        return Ok(json!({
            "success": true,
            "result": text,
        }));
    }

    Err(AppError::new(
        "custom_tool_redirect_limit",
        "Custom tool webhook exceeded the maximum redirect limit",
    ))
}

pub(crate) async fn execute_custom_tool(state: &AppState, body: Value) -> AppResult<Value> {
    let tool_name = required_string(&body, "toolName")?;
    let arguments = body.get("arguments").cloned().unwrap_or_else(|| json!({}));

    let tool = state
        .storage
        .list("custom-tools")?
        .into_iter()
        .find(|row| {
            row.get("name").and_then(Value::as_str).map(str::trim) == Some(tool_name)
                && tool_is_enabled(row)
        })
        .ok_or_else(|| {
            AppError::not_found(format!("Enabled custom tool '{tool_name}' was not found"))
        })?;

    let execution_type = tool
        .get("executionType")
        .or_else(|| tool.get("execution_type"))
        .and_then(Value::as_str)
        .map(|raw| raw.trim().to_ascii_lowercase())
        .filter(|raw| !raw.is_empty())
        .unwrap_or_else(|| "static".to_string());

    match execution_type.as_str() {
        "static" => {
            let result = tool
                .get("staticResult")
                .or_else(|| tool.get("static_result"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    AppError::invalid_input(format!(
                        "Custom tool '{tool_name}' is missing a staticResult value"
                    ))
                })?;
            Ok(json!({
                "success": true,
                "result": result,
            }))
        }
        "script" => Err(AppError::with_details(
            "custom_tool_script_unsupported",
            "Script execution for custom tools is no longer supported. Convert this tool to a webhook or static result.",
            json!({
                "executionType": "script",
                "migration": "convert-to-webhook-or-static",
            }),
        )),
        "webhook" => {
            let webhook_url = tool
                .get("webhookUrl")
                .or_else(|| tool.get("webhook_url"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    AppError::invalid_input(format!(
                        "Custom tool '{tool_name}' is missing a webhookUrl"
                    ))
                })?;
            execute_webhook_tool(tool_name, webhook_url, arguments).await
        }
        other => Err(AppError::invalid_input(format!(
            "Unsupported custom tool execution type: {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::super::shared::PROCESS_ENV_TEST_LOCK;
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<std::ffi::OsString>,
    }

    impl EnvVarGuard {
        fn set(key: &'static str, value: Option<&str>) -> Self {
            let previous = std::env::var_os(key);
            match value {
                Some(val) => std::env::set_var(key, val),
                None => std::env::remove_var(key),
            }
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(val) => std::env::set_var(self.key, val),
                None => std::env::remove_var(self.key),
            }
        }
    }

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "marinara-custom-tools-{label}-{}-{nonce}",
            std::process::id()
        ));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn capabilities_report_static_and_webhooks_enabled_and_scripts_disabled() {
        assert_eq!(
            custom_tool_capabilities(),
            json!({
                "staticResults": true,
                "webhooks": true,
                "scriptExecutionEnabled": false,
            })
        );
    }

    #[test]
    fn redaction_nulls_any_webhook_url_key_variant() {
        let mut tools = json!([
            { "id": "t1", "webhookUrl": "https://example.test/a", "staticResult": "ok" },
            { "id": "t2", "webhook_url": "https://example.test/b", "name": "Legacy" },
            { "id": "t3", "Webhook-URL": "https://example.test/c" }
        ]);

        redact_custom_tool_webhook_urls(&mut tools);

        assert_eq!(tools[0]["webhookUrl"], Value::Null);
        assert_eq!(tools[0]["staticResult"], "ok");
        assert_eq!(tools[1]["webhook_url"], Value::Null);
        assert_eq!(tools[2]["Webhook-URL"], Value::Null);
    }

    #[test]
    fn custom_tools_for_export_redacts_stored_webhook_urls() {
        let state = test_state("export");
        state
            .storage
            .upsert_with_id(
                "custom-tools",
                "t1",
                json!({
                    "id": "t1",
                    "name": "Hook",
                    "executionType": "webhook",
                    "webhookUrl": "https://example.test/secret"
                }),
            )
            .expect("tool should write");

        let exported = custom_tools_for_export(&state).expect("export should succeed");
        assert_eq!(exported.len(), 1);
        assert_eq!(exported[0]["webhookUrl"], Value::Null);
    }

    #[tokio::test]
    async fn execute_static_and_script_and_disabled_tools() {
        let state = test_state("static-script");
        state
            .storage
            .upsert_with_id(
                "custom-tools",
                "static-ok",
                json!({
                    "id": "static-ok",
                    "name": "weather",
                    "executionType": "static",
                    "staticResult": "Sunny, 22C",
                    "enabled": "true"
                }),
            )
            .expect("static tool should write");
        state
            .storage
            .upsert_with_id(
                "custom-tools",
                "disabled-tool",
                json!({
                    "id": "disabled-tool",
                    "name": "disabled",
                    "executionType": "static",
                    "staticResult": "hidden",
                    "enabled": "0"
                }),
            )
            .expect("disabled tool should write");
        state
            .storage
            .upsert_with_id(
                "custom-tools",
                "script-tool",
                json!({
                    "id": "script-tool",
                    "name": "legacy_js",
                    "executionType": "script",
                    "enabled": 1
                }),
            )
            .expect("script tool should write");

        let ok = execute_custom_tool(&state, json!({ "toolName": "weather", "arguments": {} }))
            .await
            .expect("static tool should succeed");
        assert_eq!(ok, json!({ "success": true, "result": "Sunny, 22C" }));

        let disabled_err = execute_custom_tool(&state, json!({ "toolName": "disabled" }))
            .await
            .expect_err("disabled tool should not execute");
        assert_eq!(disabled_err.code, "not_found");

        let script_err = execute_custom_tool(&state, json!({ "toolName": "legacy_js" }))
            .await
            .expect_err("script tool should be rejected");
        assert_eq!(script_err.code, "custom_tool_script_unsupported");
        assert_eq!(
            script_err.details,
            Some(json!({
                "executionType": "script",
                "migration": "convert-to-webhook-or-static",
            }))
        );
    }

    #[tokio::test]
    async fn webhook_target_validation_enforces_https_and_local_policy() {
        assert!(
            validate_custom_tool_webhook_target("file:///etc/passwd", true)
                .await
                .is_err()
        );
        assert!(
            validate_custom_tool_webhook_target("http://127.0.0.1:8080/hook", false)
                .await
                .is_err()
        );
        assert!(
            validate_custom_tool_webhook_target("https://127.0.0.1:8080/hook", false)
                .await
                .is_err()
        );
        // Public HTTP must ALWAYS be rejected, even with WEBHOOK_LOCAL_URLS_ENABLED=true.
        assert!(
            validate_custom_tool_webhook_target("http://1.1.1.1/hook", true)
                .await
                .is_err()
        );
        // Local HTTP is allowed when flag is enabled.
        assert!(
            validate_custom_tool_webhook_target("http://127.0.0.1:8080/hook", true)
                .await
                .is_ok()
        );
        // Public HTTPS IP literal is allowed when flag is off.
        assert!(
            validate_custom_tool_webhook_target("https://1.1.1.1/hook", false)
                .await
                .is_ok()
        );
    }

    async fn spawn_http_responder(
        responses: Vec<String>,
    ) -> (SocketAddr, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test listener should bind");
        let addr = listener.local_addr().expect("local addr should exist");
        let handle = tokio::spawn(async move {
            let mut captured = Vec::new();
            for response in responses {
                let (mut socket, _) = listener.accept().await.expect("accept should succeed");
                let mut buffer = vec![0u8; 8192];
                let n = socket.read(&mut buffer).await.unwrap_or(0);
                captured.push(String::from_utf8_lossy(&buffer[..n]).into_owned());
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
            captured
        });
        (addr, handle)
    }

    #[tokio::test]
    async fn webhook_executes_redirects_enforces_limit_size_cap_and_error_redaction() {
        let _lock = PROCESS_ENV_TEST_LOCK.lock().await;
        let _env = EnvVarGuard::set(WEBHOOK_LOCAL_URLS_ENABLED_FLAG, Some("true"));

        // 1. Successful POST after one local redirect
        let (addr, requests) = spawn_http_responder(vec![
            "HTTP/1.1 307 Temporary Redirect\r\nLocation: /final\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string(),
            "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 10\r\nConnection: close\r\n\r\ntool-reply".to_string(),
        ])
        .await;

        let state = test_state("webhook-ok");
        state
            .storage
            .upsert_with_id(
                "custom-tools",
                "hook-1",
                json!({
                    "id": "hook-1",
                    "name": "ping",
                    "executionType": "webhook",
                    "webhookUrl": format!("http://{addr}/start"),
                    "enabled": true
                }),
            )
            .expect("webhook tool should write");

        let reply = execute_custom_tool(
            &state,
            json!({ "toolName": "ping", "arguments": { "target": "koi" } }),
        )
        .await
        .expect("redirected local webhook should succeed");
        assert_eq!(reply, json!({ "success": true, "result": "tool-reply" }));
        let seen = requests.await.expect("server task should finish");
        assert_eq!(seen.len(), 2);
        assert!(seen[1].contains("\"tool\":\"ping\""));

        // 2. Exceeding 5 redirects fails with custom_tool_redirect_limit
        let loop_responses = (0..=CUSTOM_TOOL_WEBHOOK_MAX_REDIRECTS)
            .map(|_| {
                "HTTP/1.1 302 Found\r\nLocation: /loop\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    .to_string()
            })
            .collect::<Vec<_>>();
        let (loop_addr, _loop_handle) = spawn_http_responder(loop_responses).await;
        let loop_err = execute_webhook_tool("ping", &format!("http://{loop_addr}/loop"), json!({}))
            .await
            .expect_err("too many redirects should fail");
        assert_eq!(loop_err.code, "custom_tool_redirect_limit");

        // 3. Oversized response (> 512 KiB) fails with custom_tool_response_too_large
        //    both when Content-Length is declared and when streamed without Content-Length.
        let huge = "a".repeat(CUSTOM_TOOL_WEBHOOK_MAX_RESPONSE_BYTES + 16);
        let huge_response = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{huge}",
            huge.len()
        );
        let (huge_addr, _huge_handle) = spawn_http_responder(vec![huge_response]).await;
        let size_err = execute_webhook_tool("ping", &format!("http://{huge_addr}/big"), json!({}))
            .await
            .expect_err("oversized webhook body with Content-Length should fail");
        assert_eq!(size_err.code, "custom_tool_response_too_large");

        let streamed_huge_response = format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{huge}");
        let (stream_addr, _stream_handle) =
            spawn_http_responder(vec![streamed_huge_response]).await;
        let stream_err =
            execute_webhook_tool("ping", &format!("http://{stream_addr}/stream"), json!({}))
                .await
                .expect_err("oversized streamed webhook body should fail");
        assert_eq!(stream_err.code, "custom_tool_response_too_large");

        // 4. Redirect to public HTTP target is rejected even with local flag enabled.
        let (bad_redir_addr, _bad_redir_handle) = spawn_http_responder(vec![
            "HTTP/1.1 302 Found\r\nLocation: http://1.1.1.1/public\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                .to_string(),
        ])
        .await;
        let bad_redir_err =
            execute_webhook_tool("ping", &format!("http://{bad_redir_addr}/redir"), json!({}))
                .await
                .expect_err("redirect to public HTTP must be rejected");
        assert_eq!(bad_redir_err.code, "invalid_input");

        // 5. Non-2xx returns custom_tool_webhook_failed with redacted, truncated body
        let secret_body = format!("failed api_key=sk-secret-value-123 {}", "x".repeat(1500));
        let fail_response = format!(
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{secret_body}",
            secret_body.len()
        );
        let (fail_addr, _fail_handle) = spawn_http_responder(vec![fail_response]).await;
        let fail_err = execute_webhook_tool("ping", &format!("http://{fail_addr}/fail"), json!({}))
            .await
            .expect_err("non-2xx webhook should fail");
        assert_eq!(fail_err.code, "custom_tool_webhook_failed");
        let details_body = fail_err
            .details
            .as_ref()
            .and_then(|value| value.get("body"))
            .and_then(Value::as_str)
            .expect("error details should include body");
        assert!(details_body.chars().count() <= CUSTOM_TOOL_WEBHOOK_ERROR_BODY_MAX_CHARS);
        assert!(!details_body.contains("sk-secret-value-123"));
    }
}
