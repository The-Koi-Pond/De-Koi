use super::super::shared::required_string;
use super::*;
use marinara_security::{is_allowed_outbound_url, redact_sensitive_text};
use reqwest::header::{HeaderMap, RETRY_AFTER};
use reqwest::StatusCode;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Instant;

const DISCORD_CONTENT_LIMIT: usize = 2_000;
const DISCORD_USERNAME_LIMIT: usize = 80;
const DISCORD_MIN_INTERVAL: Duration = Duration::from_millis(1_200);
const DISCORD_MAX_RETRY_AFTER: Duration = Duration::from_secs(60);
const DISCORD_MAX_ATTEMPTS: usize = 5;
const DISCORD_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const DISCORD_ERROR_BODY_LIMIT: usize = 500;

struct QueueState {
    last_sent_at: Option<Instant>,
}

type WebhookQueueMap = HashMap<String, Arc<tokio::sync::Mutex<QueueState>>>;

fn webhook_queues() -> &'static StdMutex<WebhookQueueMap> {
    static QUEUES: OnceLock<StdMutex<WebhookQueueMap>> = OnceLock::new();
    QUEUES.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn queue_for_webhook(url: &str) -> Arc<tokio::sync::Mutex<QueueState>> {
    let mut map = webhook_queues()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Arc::clone(
        map.entry(url.to_string()).or_insert_with(|| {
            Arc::new(tokio::sync::Mutex::new(QueueState { last_sent_at: None }))
        }),
    )
}

pub(crate) fn is_valid_discord_webhook_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Some(rest) = trimmed
        .strip_prefix("https://discord.com/api/webhooks/")
        .or_else(|| trimmed.strip_prefix("https://discordapp.com/api/webhooks/"))
    else {
        return false;
    };
    let mut segments = rest.split('/');
    let Some(webhook_id) = segments.next() else {
        return false;
    };
    let Some(webhook_token) = segments.next() else {
        return false;
    };
    if segments.next().is_some() {
        return false;
    }
    !webhook_id.is_empty()
        && webhook_id.bytes().all(|byte| byte.is_ascii_digit())
        && !webhook_token.is_empty()
        && webhook_token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn truncate_discord_content(content: &str) -> String {
    if content.chars().count() <= DISCORD_CONTENT_LIMIT {
        return content.to_string();
    }
    let truncated: String = content.chars().take(DISCORD_CONTENT_LIMIT - 3).collect();
    format!("{truncated}...")
}

fn build_discord_payload(body: &Value) -> AppResult<Value> {
    let content = required_string(body, "content")?.trim();
    let mut payload = Map::new();
    payload.insert(
        "content".to_string(),
        Value::String(truncate_discord_content(content)),
    );
    if let Some(username) = body
        .get("username")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let truncated_username: String = username.chars().take(DISCORD_USERNAME_LIMIT).collect();
        payload.insert("username".to_string(), Value::String(truncated_username));
    }
    if let Some(avatar_url) = body
        .get("avatarUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if !is_allowed_outbound_url(avatar_url, false) {
            return Err(AppError::invalid_input("Invalid Discord avatar URL"));
        }
        payload.insert(
            "avatar_url".to_string(),
            Value::String(avatar_url.to_string()),
        );
    }
    payload.insert("allowed_mentions".to_string(), json!({ "parse": [] }));
    Ok(Value::Object(payload))
}

fn retry_after_delay(headers: &HeaderMap, fallback: Duration) -> Duration {
    headers
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.trim().parse::<f64>().ok())
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
        .map(|seconds| Duration::from_secs_f64(seconds).min(DISCORD_MAX_RETRY_AFTER))
        .unwrap_or(fallback)
}

async fn send_discord_payload_to_url(
    url: &str,
    payload: &Value,
    min_interval: Duration,
) -> AppResult<Value> {
    let queue_mutex = queue_for_webhook(url);
    let mut queue = queue_mutex.lock().await;

    if let Some(last_sent) = queue.last_sent_at {
        let elapsed = last_sent.elapsed();
        if elapsed < min_interval {
            tokio::time::sleep(min_interval - elapsed).await;
        }
    }

    let client = reqwest::Client::builder()
        .timeout(DISCORD_REQUEST_TIMEOUT)
        .build()
        .map_err(|error| {
            AppError::new(
                "discord_webhook_request_error",
                redact_sensitive_text(&error.to_string()),
            )
        })?;

    for attempt in 0..DISCORD_MAX_ATTEMPTS {
        let response = client
            .post(url)
            .json(payload)
            .send()
            .await
            .map_err(|error| {
                queue.last_sent_at = Some(Instant::now());
                AppError::new(
                    "discord_webhook_request_error",
                    redact_sensitive_text(&error.to_string()),
                )
            })?;
        queue.last_sent_at = Some(Instant::now());

        let status = response.status();
        if status.is_success() {
            return Ok(json!({ "success": true }));
        }

        if status == StatusCode::TOO_MANY_REQUESTS && attempt + 1 < DISCORD_MAX_ATTEMPTS {
            let delay = retry_after_delay(response.headers(), min_interval);
            tokio::time::sleep(delay).await;
            continue;
        }

        let response_body = response.text().await.unwrap_or_default();
        let redacted_body: String = redact_sensitive_text(&response_body)
            .chars()
            .take(DISCORD_ERROR_BODY_LIMIT)
            .collect();
        return Err(AppError::with_details(
            "discord_webhook_failed",
            format!("Discord webhook returned HTTP {status}"),
            json!({ "body": redacted_body }),
        ));
    }

    Err(AppError::new(
        "discord_webhook_failed",
        "Discord webhook failed after maximum retry attempts",
    ))
}

pub(crate) async fn discord_webhook_send(body: Value) -> AppResult<Value> {
    let webhook_url = body
        .get("webhookUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if !is_valid_discord_webhook_url(webhook_url) || !is_allowed_outbound_url(webhook_url, false) {
        return Err(AppError::invalid_input("Invalid Discord webhook URL"));
    }

    let payload = build_discord_payload(&body)?;
    send_discord_payload_to_url(webhook_url, &payload, DISCORD_MIN_INTERVAL).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::HeaderValue;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn webhook_url_validation_accepts_only_discord_two_segment_webhooks() {
        assert!(is_valid_discord_webhook_url(
            "https://discord.com/api/webhooks/123456789012345678/abc_DEF-0123"
        ));
        assert!(is_valid_discord_webhook_url(
            "  https://discordapp.com/api/webhooks/987654321/token_1-2  "
        ));

        for invalid in [
            "",
            "http://discord.com/api/webhooks/123/abc",
            "https://evil.example/api/webhooks/123/abc",
            "https://discord.com/api/webhooks/",
            "https://discord.com/api/webhooks/123",
            "https://discord.com/api/webhooks/123/",
            "https://discord.com/api/webhooks//abc",
            "https://discord.com/api/webhooks/123abc/token",
            "https://discord.com/api/webhooks/123/token/extra",
            "https://discord.com/api/webhooks/123/token/",
            "https://discord.com/api/webhooks/123/token?wait=true",
            "https://discord.com/api/webhooks/123/token#frag",
            "https://discord.com/api/webhooks/123/tok.en",
        ] {
            assert!(
                !is_valid_discord_webhook_url(invalid),
                "expected webhook URL to be rejected: {invalid}"
            );
        }
    }

    #[test]
    fn payload_builder_truncates_content_and_username_and_disables_mentions() {
        let long_content = "a".repeat(2_050);
        let long_username = "u".repeat(120);
        let payload = build_discord_payload(&json!({
            "content": format!("  {long_content}  "),
            "username": format!(" {long_username} "),
            "avatarUrl": "https://cdn.example.com/avatar.png",
        }))
        .expect("payload should build");

        let content = payload["content"].as_str().expect("content string");
        assert_eq!(content.chars().count(), DISCORD_CONTENT_LIMIT);
        assert!(content.ends_with("..."));

        let username = payload["username"].as_str().expect("username string");
        assert_eq!(username.chars().count(), DISCORD_USERNAME_LIMIT);
        assert_eq!(payload["avatar_url"], "https://cdn.example.com/avatar.png");
        assert_eq!(payload["allowed_mentions"], json!({ "parse": [] }));
    }

    #[test]
    fn payload_builder_rejects_local_avatar_url_and_blank_content() {
        let avatar_err = build_discord_payload(&json!({
            "content": "hello",
            "avatarUrl": "http://127.0.0.1:8080/secret.png",
        }))
        .expect_err("loopback avatar URL should reject");
        assert_eq!(avatar_err.code, "invalid_input");
        assert!(avatar_err.message.contains("Invalid Discord avatar URL"));

        let content_err = build_discord_payload(&json!({
            "content": "   ",
        }))
        .expect_err("blank content should reject");
        assert_eq!(content_err.code, "invalid_input");
    }

    #[test]
    fn retry_after_parser_clamps_valid_values_and_falls_back_on_invalid() {
        let mut headers = HeaderMap::new();
        assert_eq!(
            retry_after_delay(&headers, DISCORD_MIN_INTERVAL),
            DISCORD_MIN_INTERVAL
        );

        headers.insert(RETRY_AFTER, HeaderValue::from_static("2.5"));
        assert_eq!(
            retry_after_delay(&headers, DISCORD_MIN_INTERVAL),
            Duration::from_millis(2_500)
        );

        headers.insert(RETRY_AFTER, HeaderValue::from_static("0"));
        assert_eq!(
            retry_after_delay(&headers, DISCORD_MIN_INTERVAL),
            Duration::ZERO
        );

        headers.insert(RETRY_AFTER, HeaderValue::from_static("999"));
        assert_eq!(
            retry_after_delay(&headers, DISCORD_MIN_INTERVAL),
            DISCORD_MAX_RETRY_AFTER
        );

        for invalid in ["-1", "NaN", "inf", "not-a-number", ""] {
            headers.insert(RETRY_AFTER, HeaderValue::from_static(invalid));
            assert_eq!(
                retry_after_delay(&headers, DISCORD_MIN_INTERVAL),
                DISCORD_MIN_INTERVAL,
                "invalid Retry-After {invalid:?} should use fallback"
            );
        }
    }

    #[tokio::test]
    async fn discord_webhook_send_rejects_invalid_url_before_network() {
        let error = discord_webhook_send(json!({
            "webhookUrl": "https://example.com/hook",
            "content": "hello",
        }))
        .await
        .expect_err("non-discord webhook URL should fail");
        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("Invalid Discord webhook URL"));
    }

    async fn read_http_request(socket: &mut tokio::net::TcpStream) -> String {
        let mut data = Vec::new();
        let mut buf = [0u8; 4096];
        let mut expected_total: Option<usize> = None;
        loop {
            let count = socket.read(&mut buf).await.unwrap_or(0);
            if count == 0 {
                break;
            }
            data.extend_from_slice(&buf[..count]);
            if expected_total.is_none() {
                if let Some(pos) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                    let header_end = pos + 4;
                    let headers_text = String::from_utf8_lossy(&data[..header_end]);
                    let content_length = headers_text
                        .lines()
                        .find_map(|line| {
                            let (name, value) = line.split_once(':')?;
                            name.trim()
                                .eq_ignore_ascii_case("content-length")
                                .then(|| value.trim().parse::<usize>().ok())
                                .flatten()
                        })
                        .unwrap_or(0);
                    expected_total = Some(header_end + content_length);
                }
            }
            if expected_total.is_some_and(|total| data.len() >= total) {
                break;
            }
        }
        String::from_utf8_lossy(&data).into_owned()
    }

    #[tokio::test]
    async fn send_retries_on_429_and_succeeds() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind test listener");
        let addr = listener.local_addr().expect("local addr");
        let hits = Arc::new(AtomicUsize::new(0));
        let server_hits = Arc::clone(&hits);

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await.expect("accept");
                let _ = read_http_request(&mut socket).await;
                let count = server_hits.fetch_add(1, Ordering::SeqCst);
                let response = if count == 0 {
                    "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 0.01\r\nContent-Length: 12\r\n\r\nrate limited"
                } else {
                    "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n"
                };
                socket.write_all(response.as_bytes()).await.expect("write");
            }
        });

        let url = format!("http://{addr}/api/webhooks/123/retry-ok");
        let payload = json!({ "content": "hi", "allowed_mentions": { "parse": [] } });
        let result = send_discord_payload_to_url(&url, &payload, Duration::from_millis(5))
            .await
            .expect("retry should recover");
        assert_eq!(result, json!({ "success": true }));
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        server.await.expect("server task");
    }

    #[tokio::test]
    async fn send_redacts_sensitive_error_bodies_on_non_2xx() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind test listener");
        let addr = listener.local_addr().expect("local addr");

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut socket).await;
            let body = "rejected Authorization: Bearer supersecret123456";
            let response = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.expect("write");
        });

        let url = format!("http://{addr}/api/webhooks/123/forbidden");
        let payload = json!({ "content": "hi", "allowed_mentions": { "parse": [] } });
        let error = send_discord_payload_to_url(&url, &payload, Duration::from_millis(5))
            .await
            .expect_err("403 should fail");
        assert_eq!(error.code, "discord_webhook_failed");
        assert!(error.message.contains("403"));
        let detail_body = error
            .details
            .as_ref()
            .and_then(|d| d.get("body"))
            .and_then(Value::as_str)
            .unwrap_or("");
        assert!(!detail_body.contains("supersecret123456"));
        assert!(detail_body.contains("[REDACTED]"));
        server.await.expect("server task");
    }
}
