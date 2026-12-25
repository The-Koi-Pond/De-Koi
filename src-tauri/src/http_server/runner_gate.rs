//! Access check for the hosted reply runner (`src/runner/server.ts`).
//!
//! The runner listens on its own port (8790) behind the same nginx as this
//! server, so it must admit exactly the callers this server admits. Rather than
//! keeping a second copy of the rules in TypeScript, the runner asks here for
//! each incoming request: it sends the address its caller connected from plus
//! the caller's access headers, and gets back the verdict this server's own
//! gate would give that caller (address resolution through TRUSTED_PROXIES,
//! IP_ALLOWLIST, Basic Auth and its opt-outs, CSRF, rate limit).
//!
//! Only the runner may ask: the route answers loopback callers only (the
//! supervisor points the runner at this server over loopback), and nginx does
//! not route `/internal/` at all. A loopback caller that sends forwarded
//! headers is demoted by `resolve_client_ip` before this handler sees it, so a
//! proxied request can't reach the route either. The runner always passes the
//! socket address it saw as `peer`, so a caller forging X-Forwarded-For gets
//! the same treatment it would get from this server directly.

use super::{
    api_json_error_response, is_loopback, remote_ip, ApiRateLimitRule, HttpControls, HttpState,
    SecurityRejection, DEFAULT_API_RATE_LIMIT, DEFAULT_API_RATE_WINDOW,
};
use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use std::net::IpAddr;
use std::time::Instant;

pub(super) const RUNNER_AUTHORIZE_PATH: &str = "/internal/runner/authorize";

/// The runner's routes get the CSRF rules of this server's `/api/` routes.
const RUNNER_CSRF_SCOPE: &str = "/api/runner";

const MAX_RUNNER_AUTHORIZE_BODY_BYTES: usize = 64 * 1024;

/// The caller headers the gate reads; anything else the runner sends is ignored.
const RUNNER_ACCESS_HEADERS: [&str; 9] = [
    "authorization",
    "x-forwarded-for",
    "forwarded",
    "x-real-ip",
    "origin",
    "referer",
    "sec-fetch-site",
    super::CSRF_HEADER_NAME,
    super::ADMIN_SECRET_HEADER_NAME,
];

#[derive(Debug, Deserialize)]
struct RunnerAuthorizeRequest {
    /// The address the runner's caller connected from (its socket peer).
    peer: String,
    method: String,
    /// The caller's headers as `[name, value]` pairs, repeats kept.
    headers: Vec<(String, String)>,
}

pub(super) async fn runner_authorize(
    State(state): State<HttpState>,
    request: Request<Body>,
) -> Response {
    runner_authorize_response(&state.controls, request, Instant::now()).await
}

async fn runner_authorize_response(
    controls: &HttpControls,
    request: Request<Body>,
    now: Instant,
) -> Response {
    if !is_loopback(remote_ip(&request)) {
        return api_json_error_response(StatusCode::NOT_FOUND, "not_found", "Not found");
    }
    if has_browser_fetch_headers(request.headers()) {
        return api_json_error_response(
            StatusCode::FORBIDDEN,
            "csrf_cross_site",
            "Browser requests are not allowed on internal routes",
        );
    }
    if !has_json_content_type(request.headers()) {
        return api_json_error_response(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "Content-Type must be application/json",
        );
    }
    let Ok(bytes) =
        axum::body::to_bytes(request.into_body(), MAX_RUNNER_AUTHORIZE_BODY_BYTES).await
    else {
        return invalid_request();
    };
    let Ok(body) = serde_json::from_slice::<RunnerAuthorizeRequest>(&bytes) else {
        return invalid_request();
    };
    let (Ok(peer), Ok(method), Some(headers)) = (
        body.peer.trim().parse::<IpAddr>(),
        Method::from_bytes(body.method.as_bytes()),
        access_headers(&body.headers),
    ) else {
        return invalid_request();
    };

    match controls.runner_caller_verdict(peer.to_canonical(), &method, &headers, now) {
        Ok(is_admin) => Json(json!({ "allowed": true, "isAdmin": is_admin })).into_response(),
        Err(rejection) => Json(json!({
            "allowed": false,
            "status": rejection.status.as_u16(),
            "code": rejection.code,
            "message": rejection.message,
        }))
        .into_response(),
    }
}

fn has_browser_fetch_headers(headers: &HeaderMap) -> bool {
    headers.contains_key(header::ORIGIN)
        || headers.contains_key(header::REFERER)
        || headers.contains_key(HeaderName::from_static("sec-fetch-site"))
}

fn has_json_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .map(str::trim)
        .is_some_and(|media_type| media_type.eq_ignore_ascii_case("application/json"))
}

fn invalid_request() -> Response {
    api_json_error_response(
        StatusCode::BAD_REQUEST,
        "invalid_runner_authorize_request",
        "Expected { peer, method, headers }",
    )
}

fn access_headers(pairs: &[(String, String)]) -> Option<HeaderMap> {
    let mut headers = HeaderMap::new();
    for (name, value) in pairs {
        let name = name.trim().to_ascii_lowercase();
        if !RUNNER_ACCESS_HEADERS.contains(&name.as_str()) {
            continue;
        }
        headers.append(
            HeaderName::from_bytes(name.as_bytes()).ok()?,
            HeaderValue::from_str(value).ok()?,
        );
    }
    Some(headers)
}

impl HttpControls {
    /// The verdict this server's middleware gives a caller connecting from
    /// `peer` with these headers: rate limit, then the access rules.
    fn runner_caller_verdict(
        &self,
        peer: IpAddr,
        method: &Method,
        headers: &HeaderMap,
        now: Instant,
    ) -> Result<bool, SecurityRejection> {
        let client_ip = self.security.resolve_client_ip(peer, headers);
        let rule = ApiRateLimitRule {
            key: "runner",
            limit: DEFAULT_API_RATE_LIMIT,
            window: DEFAULT_API_RATE_WINDOW,
        };
        if !self
            .rate_limiter
            .check_rule(client_ip, rule, now)
            .is_allowed()
        {
            return Err(SecurityRejection {
                status: StatusCode::TOO_MANY_REQUESTS,
                code: "rate_limited",
                message: "Too many requests".to_string(),
                www_authenticate: None,
            });
        }
        self.security
            .evaluate_caller(client_ip, method, RUNNER_CSRF_SCOPE, headers)?;
        Ok(super::caller_has_admin_access(client_ip, headers))
    }
}

#[cfg(test)]
mod tests {
    use super::super::{parse_cidr, BasicAuthConfig, SecurityConfig};
    use super::*;
    use axum::extract::ConnectInfo;
    use serde_json::Value;
    use std::net::{Ipv4Addr, SocketAddr};

    fn controls(security: SecurityConfig) -> HttpControls {
        HttpControls::new(security)
    }

    fn base_security() -> SecurityConfig {
        super::super::tests::test_security()
    }

    fn with_basic_auth(security: SecurityConfig) -> SecurityConfig {
        SecurityConfig {
            basic_auth: Some(BasicAuthConfig {
                principal: "user".to_string(),
                expected_header: b"Basic dXNlcjpwYXNz".to_vec(),
            }),
            ..security
        }
    }

    fn ip(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(a, b, c, d))
    }

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let owned: Vec<(String, String)> = pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect();
        access_headers(&owned).expect("test headers should be valid")
    }

    fn verdict(
        controls: &HttpControls,
        peer: IpAddr,
        method: Method,
        pairs: &[(&str, &str)],
    ) -> Result<(), &'static str> {
        controls
            .runner_caller_verdict(peer, &method, &headers(pairs), Instant::now())
            .map(|_| ())
            .map_err(|rejection| rejection.code)
    }

    #[test]
    fn basic_auth_install_needs_the_password_from_a_remote_caller() {
        let controls = controls(with_basic_auth(base_security()));
        let remote = ip(203, 0, 113, 10);
        assert_eq!(
            verdict(&controls, remote, Method::GET, &[]),
            Err("authentication_required")
        );
        assert_eq!(
            verdict(
                &controls,
                remote,
                Method::GET,
                &[("authorization", "Basic d3Jvbmc6d3Jvbmc=")]
            ),
            Err("authentication_required")
        );
        assert!(verdict(
            &controls,
            remote,
            Method::GET,
            &[("authorization", "Basic dXNlcjpwYXNz")]
        )
        .is_ok());
    }

    #[test]
    fn no_auth_refuses_a_remote_caller_and_admits_loopback() {
        let controls = controls(base_security());
        assert_eq!(
            verdict(&controls, ip(203, 0, 113, 10), Method::GET, &[]),
            Err("remote_auth_required")
        );
        assert!(verdict(&controls, ip(127, 0, 0, 1), Method::GET, &[]).is_ok());
        // A loopback peer relaying forwarded headers is no longer judged as loopback.
        assert_eq!(
            verdict(
                &controls,
                ip(127, 0, 0, 1),
                Method::GET,
                &[("x-forwarded-for", "203.0.113.10")]
            ),
            Err("remote_auth_required")
        );
    }

    #[test]
    fn ip_allowlist_admits_only_listed_callers() {
        let controls = controls(SecurityConfig {
            ip_allowlist: Some(vec![parse_cidr("192.168.1.5").expect("valid cidr")]),
            ..base_security()
        });
        assert!(verdict(&controls, ip(192, 168, 1, 5), Method::GET, &[]).is_ok());
        assert_eq!(
            verdict(&controls, ip(192, 168, 1, 6), Method::GET, &[]),
            Err("ip_not_allowed")
        );
    }

    /// docker-compose.pi.trusted-lan.yml: nginx in de-koi-web forwards to the
    /// runner exactly as it forwards to this server.
    #[test]
    fn trusted_lan_judges_the_visitor_behind_nginx() {
        let controls = controls(SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("172.16.0.0/12").expect("valid cidr")]),
            allow_unauthenticated_private_network: true,
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            ..base_security()
        });
        let nginx = ip(172, 18, 0, 3);
        assert!(verdict(
            &controls,
            nginx,
            Method::GET,
            &[("x-forwarded-for", "192.168.1.157")]
        )
        .is_ok());
        // Through `tailscale serve` on the host.
        assert!(verdict(
            &controls,
            nginx,
            Method::GET,
            &[("x-forwarded-for", "100.76.80.79, 172.18.0.1")]
        )
        .is_ok());
        // A visitor from the internet, even one forging a private hop.
        assert_eq!(
            verdict(
                &controls,
                nginx,
                Method::GET,
                &[("x-forwarded-for", "192.168.1.157, 8.8.8.8")]
            ),
            Err("remote_auth_required")
        );
    }

    #[test]
    fn tailscale_bypass_admits_tailnet_callers_only_when_switched_on() {
        let tailnet = ip(100, 64, 0, 2);
        assert_eq!(
            verdict(&controls(base_security()), tailnet, Method::GET, &[]),
            Err("remote_auth_required")
        );
        let controls = controls(SecurityConfig {
            bypass_tailscale: true,
            ..base_security()
        });
        assert!(verdict(&controls, tailnet, Method::GET, &[]).is_ok());
    }

    #[test]
    fn untrusted_browser_origin_cannot_start_a_reply() {
        let controls = controls(base_security());
        let loopback = ip(127, 0, 0, 1);
        assert_eq!(
            verdict(
                &controls,
                loopback,
                Method::POST,
                &[("origin", "https://evil.example"), ("x-marinara-csrf", "1")]
            ),
            Err("csrf_origin_not_trusted")
        );
        assert_eq!(
            verdict(
                &controls,
                loopback,
                Method::POST,
                &[("origin", "http://localhost:1420")]
            ),
            Err("csrf_missing_header")
        );
        assert!(verdict(
            &controls,
            loopback,
            Method::POST,
            &[
                ("origin", "http://localhost:1420"),
                ("x-marinara-csrf", "1")
            ]
        )
        .is_ok());
    }

    fn authorize_request(caller: IpAddr, extra: &[(&str, &str)], body: Value) -> Request<Body> {
        let mut builder = Request::builder()
            .method(Method::POST)
            .uri(RUNNER_AUTHORIZE_PATH);
        let has_content_type = extra
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("content-type"));
        if !has_content_type {
            builder = builder.header("content-type", "application/json");
        }
        for (name, value) in extra {
            builder = builder.header(*name, *value);
        }
        let mut request = builder
            .body(Body::from(body.to_string()))
            .expect("request should build");
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::new(caller, 40000)));
        request
    }

    async fn json_body(response: Response) -> (StatusCode, Value) {
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body should read");
        (
            status,
            serde_json::from_slice(&bytes).expect("body should be JSON"),
        )
    }

    #[tokio::test]
    async fn endpoint_returns_the_verdict_for_the_runners_caller() {
        let controls = controls(with_basic_auth(base_security()));
        let loopback = ip(127, 0, 0, 1);
        let denied = authorize_request(
            loopback,
            &[],
            json!({ "peer": "203.0.113.10", "method": "GET", "headers": [] }),
        );
        let (status, body) =
            json_body(runner_authorize_response(&controls, denied, Instant::now()).await).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["allowed"], json!(false));
        assert_eq!(body["status"], json!(401));

        let allowed = authorize_request(
            loopback,
            &[],
            json!({
                "peer": "::ffff:203.0.113.10",
                "method": "GET",
                "headers": [["Authorization", "Basic dXNlcjpwYXNz"]],
            }),
        );
        let (_, body) =
            json_body(runner_authorize_response(&controls, allowed, Instant::now()).await).await;
        assert_eq!(body["allowed"], json!(true));
    }

    #[tokio::test]
    async fn endpoint_answers_loopback_callers_only() {
        // Even on an install that admits the whole private network.
        let controls = controls(SecurityConfig {
            allow_unauthenticated_private_network: true,
            ..base_security()
        });
        let body = json!({ "peer": "127.0.0.1", "method": "GET", "headers": [] });
        let from_lan = authorize_request(ip(192, 168, 1, 20), &[], body.clone());
        let (status, _) =
            json_body(runner_authorize_response(&controls, from_lan, Instant::now()).await).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // The middleware demotes a proxied loopback caller to 0.0.0.0 before the handler runs.
        let demoted = authorize_request(ip(0, 0, 0, 0), &[], body);
        let (status, _) =
            json_body(runner_authorize_response(&controls, demoted, Instant::now()).await).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn endpoint_rejects_a_malformed_request() {
        let controls = controls(base_security());
        let bad = authorize_request(
            ip(127, 0, 0, 1),
            &[],
            json!({ "peer": "not-an-ip", "method": "GET", "headers": [] }),
        );
        let (status, _) =
            json_body(runner_authorize_response(&controls, bad, Instant::now()).await).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn endpoint_rejects_browser_headers_and_non_json_content_type() {
        let controls = controls(base_security());
        let body = json!({ "peer": "203.0.113.10", "method": "GET", "headers": [] });

        let text_plain = authorize_request(
            ip(127, 0, 0, 1),
            &[("content-type", "text/plain")],
            body.clone(),
        );
        let (status, _) =
            json_body(runner_authorize_response(&controls, text_plain, Instant::now()).await).await;
        assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

        let with_origin = authorize_request(
            ip(127, 0, 0, 1),
            &[("origin", "https://evil.example")],
            body,
        );
        let (status, _) =
            json_body(runner_authorize_response(&controls, with_origin, Instant::now()).await)
                .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
}
