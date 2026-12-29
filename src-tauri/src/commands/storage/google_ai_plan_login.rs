//! "Sign in with Google (AI Ultra)": OAuth PKCE + DPoP sign-in for the Google AI Plan provider.
//!
//! Desktop catches the redirect on a one-off loopback listener. A hosted server (Pi, VDS) can't
//! catch a loopback redirect on the user's browser, so the user pastes the redirected URL (or code)
//! back into De-Koi. Credentials are encrypted with the app's master key in `app-settings`.

use super::connection_secrets;
use super::images::percent_encode_component;
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use marinara_llm::{
    generate_google_ai_plan_dpop_key, google_ai_plan_exchange_code, google_ai_plan_oauth_client,
    google_ai_plan_random_b64url, google_ai_plan_refresh_token, google_ai_plan_revoke_token,
    google_ai_plan_sha256_b64url, GoogleAiPlanCredential, GoogleAiPlanDpopKey,
    GOOGLE_AI_PLAN_AUTH_URL, GOOGLE_AI_PLAN_NOTICE, GOOGLE_AI_PLAN_QUOTA_SCOPE,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

const SETTINGS_ID: &str = "google-ai-plan-auth";
const CALLBACK_PATH: &str = "/oauth2callback";
const PASTE_REDIRECT_URI: &str = "http://127.0.0.1:1455/oauth2callback";
const LOGIN_TTL: Duration = Duration::from_secs(10 * 60);
const FINISHED_TTL: Duration = Duration::from_secs(2 * 60);
const REQUEST_READ_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REQUEST_HEAD_BYTES: usize = 8 * 1024;
const TOKEN_REFRESH_MARGIN_MS: i64 = 60_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LoginMode {
    Callback,
    Code,
}

impl LoginMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Callback => "callback",
            Self::Code => "code",
        }
    }
}

#[derive(Clone, Debug)]
enum Outcome {
    Waiting,
    Done(Option<String>),
    Failed(String),
}

struct PendingLogin {
    verifier: Option<String>,
    auth_state: String,
    nonce: String,
    redirect_uri: String,
    dpop_key: GoogleAiPlanDpopKey,
    started: Instant,
    outcome: Outcome,
    finished: Option<Instant>,
    _stop_listener: Option<oneshot::Sender<()>>,
}

fn logins() -> std::sync::MutexGuard<'static, HashMap<String, PendingLogin>> {
    static LOGINS: OnceLock<Mutex<HashMap<String, PendingLogin>>> = OnceLock::new();
    LOGINS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn refresh_lock() -> &'static AsyncMutex<()> {
    static LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn prune_logins(map: &mut HashMap<String, PendingLogin>) {
    let now = Instant::now();
    map.retain(|_, login| {
        if let Some(finished) = login.finished {
            now.duration_since(finished) < FINISHED_TTL
        } else {
            now.duration_since(login.started) < LOGIN_TTL
        }
    });
}

fn load_credential(state: &AppState) -> AppResult<Option<GoogleAiPlanCredential>> {
    let Some(row) = state.storage.get("app-settings", SETTINGS_ID)? else {
        return Ok(None);
    };
    let Some(encrypted) = row
        .get("value")
        .and_then(|v| v.get("credentialEncrypted"))
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
    else {
        return Ok(None);
    };
    let decrypted = connection_secrets::decrypt_secret_with_aad(
        state,
        encrypted,
        connection_secrets::SECRET_DOMAIN_GOOGLE_AI_PLAN,
    )?;
    let cred = serde_json::from_str::<GoogleAiPlanCredential>(&decrypted).map_err(|error| {
        AppError::new(
            "google_ai_plan_corrupt_auth",
            format!("Stored Google AI Plan credentials could not be read: {error}"),
        )
    })?;
    Ok(Some(cred))
}

fn save_credential(state: &AppState, cred: &GoogleAiPlanCredential) -> AppResult<()> {
    let raw = serde_json::to_string(cred)
        .map_err(|error| AppError::new("google_ai_plan_save", error.to_string()))?;
    let encrypted = connection_secrets::encrypt_secret_with_aad(
        state,
        &raw,
        connection_secrets::SECRET_DOMAIN_GOOGLE_AI_PLAN,
    )?;
    let value = json!({
        "version": 1,
        "email": cred.email,
        "credentialEncrypted": encrypted,
    });
    state.storage.upsert_with_id(
        "app-settings",
        SETTINGS_ID,
        json!({
            "id": SETTINGS_ID,
            "value": value,
        }),
    )?;
    Ok(())
}

pub(crate) fn auth_status(state: &AppState) -> AppResult<Value> {
    match load_credential(state) {
        Ok(cred) => Ok(json!({
            "connected": cred.is_some(),
            "email": cred.as_ref().and_then(|c| c.email.clone()),
            "notice": GOOGLE_AI_PLAN_NOTICE,
        })),
        Err(error) if error.code == "connection_secret_error" => Ok(json!({
            "connected": false,
            "email": Value::Null,
            "needsReconnect": true,
            "notice": GOOGLE_AI_PLAN_NOTICE,
        })),
        Err(error) => Err(error),
    }
}

pub(crate) async fn fresh_access_token(state: &AppState, force_refresh: bool) -> AppResult<String> {
    fresh_access_token_replacing(state, force_refresh, None).await
}

pub(crate) async fn fresh_access_token_replacing(
    state: &AppState,
    force_refresh: bool,
    rejected_token: Option<&str>,
) -> AppResult<String> {
    let _guard = refresh_lock().lock().await;
    let cred = load_credential(state)?.ok_or_else(|| {
        AppError::new(
            "google_ai_plan_auth_missing",
            "Sign in with Google (AI Ultra) in Connections first.",
        )
    })?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    let unexpired = cred.expires_ms > now_ms + TOKEN_REFRESH_MARGIN_MS;
    if unexpired
        && (!force_refresh
            || rejected_token
                .is_some_and(|rejected| !rejected.is_empty() && cred.access_token != rejected))
    {
        return Ok(cred.access_token);
    }
    let refreshed = google_ai_plan_refresh_token(&cred).await?;
    save_credential(state, &refreshed)?;
    Ok(refreshed.access_token)
}

pub(crate) async fn check_auth(state: &AppState) -> AppResult<String> {
    let _token = fresh_access_token(state, false).await?;
    let email = load_credential(state)?.and_then(|c| c.email);
    Ok(match email {
        Some(email) => format!("Signed in to Google AI Ultra as {email}."),
        None => "Signed in to Google AI Ultra.".to_string(),
    })
}

pub(crate) async fn disconnect(state: &AppState) -> AppResult<Value> {
    let _guard = refresh_lock().lock().await;
    if let Ok(Some(cred)) = load_credential(state) {
        let _ = google_ai_plan_revoke_token(&cred.refresh_token).await;
    }
    if state.storage.get("app-settings", SETTINGS_ID)?.is_some() {
        state.storage.delete("app-settings", SETTINGS_ID)?;
    }
    Ok(json!({ "connected": false }))
}

pub(crate) async fn start(state: &AppState, mode: LoginMode) -> AppResult<Value> {
    let (client_id, _) = google_ai_plan_oauth_client()?;
    let login_id = google_ai_plan_random_b64url(18)?;
    let verifier = google_ai_plan_random_b64url(32)?;
    let challenge = google_ai_plan_sha256_b64url(&verifier);
    let auth_state = google_ai_plan_random_b64url(24)?;
    let nonce = google_ai_plan_random_b64url(24)?;
    let dpop_key = generate_google_ai_plan_dpop_key()?;

    let (redirect_uri, stop_listener) = match mode {
        LoginMode::Callback => {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
                .await
                .map_err(|error| {
                    AppError::new(
                        "google_ai_plan_login_listener",
                        format!("Could not start local login listener: {error}"),
                    )
                })?;
            let port = listener
                .local_addr()
                .map_err(|error| {
                    AppError::new(
                        "google_ai_plan_login_listener",
                        format!("Could not read local login port: {error}"),
                    )
                })?
                .port();
            let redirect = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");
            let (stop_tx, stop_rx) = oneshot::channel::<()>();
            let state_clone = state.clone();
            let login_id_clone = login_id.clone();
            tokio::spawn(async move {
                run_callback_listener(listener, stop_rx, state_clone, login_id_clone).await;
            });
            (redirect, Some(stop_tx))
        }
        LoginMode::Code => (PASTE_REDIRECT_URI.to_string(), None),
    };

    let scope = format!("openid email profile {GOOGLE_AI_PLAN_QUOTA_SCOPE}");
    let auth_url = format!(
        "{GOOGLE_AI_PLAN_AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&code_challenge={}&code_challenge_method=S256&state={}&nonce={}&prompt=consent",
        percent_encode_component(&client_id),
        percent_encode_component(&redirect_uri),
        percent_encode_component(&scope),
        percent_encode_component(&challenge),
        percent_encode_component(&auth_state),
        percent_encode_component(&nonce),
    );

    {
        let mut map = logins();
        prune_logins(&mut map);
        map.insert(
            login_id.clone(),
            PendingLogin {
                verifier: Some(verifier),
                auth_state,
                nonce,
                redirect_uri: redirect_uri.clone(),
                dpop_key,
                started: Instant::now(),
                outcome: Outcome::Waiting,
                finished: None,
                _stop_listener: stop_listener,
            },
        );
    }

    Ok(json!({
        "loginId": login_id,
        "authUrl": auth_url,
        "mode": mode.as_str(),
        "redirectUri": redirect_uri,
        "notice": GOOGLE_AI_PLAN_NOTICE,
    }))
}

pub(crate) fn status(login_id: &str) -> AppResult<Value> {
    let mut map = logins();
    prune_logins(&mut map);
    let Some(login) = map.get(login_id) else {
        return Err(AppError::new(
            "google_ai_plan_login_expired",
            "This Google sign-in timed out. Start sign-in again.",
        ));
    };
    Ok(match &login.outcome {
        Outcome::Waiting => json!({ "status": "waiting" }),
        Outcome::Done(email) => json!({ "status": "done", "email": email }),
        Outcome::Failed(error) => json!({ "status": "failed", "error": error }),
    })
}

fn extract_code_and_state(input: &str) -> AppResult<(String, Option<String>)> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(AppError::new(
            "google_ai_plan_invalid_code",
            "Paste the redirected URL or authorization code from Google.",
        ));
    }
    if let Ok(parsed) = reqwest::Url::parse(trimmed) {
        let mut code: Option<String> = None;
        let mut state: Option<String> = None;
        for (k, v) in parsed.query_pairs() {
            if k == "code" && !v.trim().is_empty() {
                code = Some(v.into_owned());
            } else if k == "state" && !v.trim().is_empty() {
                state = Some(v.into_owned());
            } else if k == "error" {
                return Err(AppError::new(
                    "google_ai_plan_login_rejected",
                    format!("Google sign-in returned an error: {v}"),
                ));
            }
        }
        let code = code.ok_or_else(|| {
            AppError::new(
                "google_ai_plan_invalid_code",
                "That URL did not contain a Google authorization code.",
            )
        })?;
        return Ok((code, state));
    }
    Ok((trimmed.to_string(), None))
}

pub(crate) async fn finish(state: &AppState, login_id: &str, input: &str) -> AppResult<Value> {
    let (code, pasted_state) = extract_code_and_state(input)?;
    let (verifier, redirect_uri, nonce, dpop_key) = {
        let mut map = logins();
        prune_logins(&mut map);
        let login = map.get_mut(login_id).ok_or_else(|| {
            AppError::new(
                "google_ai_plan_login_expired",
                "This Google sign-in timed out. Start sign-in again.",
            )
        })?;
        if let Some(ref received_state) = pasted_state {
            if received_state != &login.auth_state {
                return Err(AppError::new(
                    "google_ai_plan_invalid_code",
                    "That redirect URL does not match this sign-in session. Try signing in again.",
                ));
            }
        }
        let verifier = login.verifier.take().ok_or_else(|| {
            AppError::new(
                "google_ai_plan_login_expired",
                "This Google sign-in was already used. Start sign-in again if needed.",
            )
        })?;
        (
            verifier,
            login.redirect_uri.clone(),
            login.nonce.clone(),
            login.dpop_key.clone(),
        )
    };

    let exchanged =
        google_ai_plan_exchange_code(&code, &redirect_uri, &verifier, &nonce, dpop_key).await;
    match exchanged {
        Ok(cred) => {
            let email = cred.email.clone();
            {
                let _guard = refresh_lock().lock().await;
                save_credential(state, &cred)?;
            }
            let mut map = logins();
            if let Some(login) = map.get_mut(login_id) {
                login.outcome = Outcome::Done(email.clone());
                login.finished = Some(Instant::now());
            }
            Ok(json!({ "status": "done", "email": email }))
        }
        Err(error) => {
            let mut map = logins();
            if let Some(login) = map.get_mut(login_id) {
                login.outcome = Outcome::Failed(error.message.clone());
                login.finished = Some(Instant::now());
            }
            Err(error)
        }
    }
}

async fn run_callback_listener(
    listener: TcpListener,
    mut stop_rx: oneshot::Receiver<()>,
    state: AppState,
    login_id: String,
) {
    let deadline = tokio::time::sleep(LOGIN_TTL);
    tokio::pin!(deadline);
    loop {
        let accepted = tokio::select! {
            _ = &mut stop_rx => return,
            _ = &mut deadline => return,
            res = listener.accept() => res,
        };
        let Ok((mut stream, _)) = accepted else {
            return;
        };
        if handle_callback_connection(&mut stream, &state, &login_id).await {
            return;
        }
    }
}

async fn handle_callback_connection(
    stream: &mut TcpStream,
    state: &AppState,
    login_id: &str,
) -> bool {
    let mut buf = vec![0u8; MAX_REQUEST_HEAD_BYTES];
    let n = match tokio::time::timeout(REQUEST_READ_TIMEOUT, stream.read(&mut buf)).await {
        Ok(Ok(n)) if n > 0 => n,
        _ => return false,
    };
    let head = String::from_utf8_lossy(&buf[..n]);
    let request_line = head.lines().next().unwrap_or_default();
    let target = request_line.split_whitespace().nth(1).unwrap_or_default();
    let Ok(parsed) = reqwest::Url::parse(&format!("http://127.0.0.1{target}")) else {
        let _ = write_html_response(stream, 400, "Invalid callback request.").await;
        return false;
    };
    if parsed.path() != CALLBACK_PATH {
        let _ = write_html_response(stream, 404, "Not found.").await;
        return false;
    }

    let expected_state = {
        let map = logins();
        map.get(login_id).map(|l| l.auth_state.clone())
    };
    let received_state = parsed
        .query_pairs()
        .find(|(k, _)| k == "state")
        .map(|(_, v)| v.into_owned());
    if expected_state.as_deref() != received_state.as_deref() {
        // Ignore stray requests with mismatched state.
        let _ = write_html_response(stream, 400, "Sign-in state mismatch. Return to De-Koi.").await;
        return false;
    }

    match finish(state, login_id, parsed.as_str()).await {
        Ok(_) => {
            let _ = write_html_response(
                stream,
                200,
                "Signed in to Google AI Ultra. You can close this tab and return to De-Koi.",
            )
            .await;
            true
        }
        Err(error) => {
            let _ = write_html_response(stream, 400, &error.message).await;
            true
        }
    }
}

async fn write_html_response(
    stream: &mut TcpStream,
    status: u16,
    message: &str,
) -> std::io::Result<()> {
    let status_text = if status == 200 { "OK" } else { "Bad Request" };
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>De-Koi</title></head><body style=\"font-family:sans-serif;max-width:480px;margin:64px auto;padding:0 20px\"><h2>De-Koi</h2><p>{}</p></body></html>",
        message.replace('<', "&lt;").replace('>', "&gt;")
    );
    let response = format!(
        "HTTP/1.1 {status} {status_text}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes()).await?;
    stream.flush().await
}
