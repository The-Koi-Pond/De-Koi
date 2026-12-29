//! Starts and keeps alive the hosted generation runner (`src/runner`, bundled to `runner.mjs`) next to
//! `de-koi-server`.
//!
//! The runner runs chat replies on the server so they finish and save even when the browser tab closes. It is a
//! Node process that talks back to this server's API over loopback. The server image ships the bundle and sets
//! `DE_KOI_RUNNER_SCRIPT`; without it (desktop app, dev servers, bare-metal installs that don't ship it) nothing
//! starts and the web app keeps running replies in the tab.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const RESTART_DELAY_MIN: Duration = Duration::from_secs(2);
const RESTART_DELAY_MAX: Duration = Duration::from_secs(60);
/// A runner that stayed up this long resets the restart backoff.
const HEALTHY_UPTIME: Duration = Duration::from_secs(120);
/// The runner's V8 heap cap in MiB. The Pi image runs the server and the runner in one container capped at 2 GB
/// (docker-compose.pi.yml); the runner holds the engine bundle plus a few jobs' inputs and token events, so 512 MiB
/// is plenty while leaving the rest for de-koi-server. A runner that hits it restarts instead of starving the
/// server. `DE_KOI_RUNNER_MAX_OLD_SPACE_MB` overrides it.
const DEFAULT_RUNNER_HEAP_MB: u32 = 512;

/// The heap cap to start the runner with: a positive whole number of MiB from the env, else the default.
fn runner_heap_mb(configured: Option<&str>) -> u32 {
    configured
        .and_then(|value| value.trim().parse::<u32>().ok())
        .filter(|mb| *mb > 0)
        .unwrap_or(DEFAULT_RUNNER_HEAP_MB)
}

/// The runtime URL the runner should call: this server over loopback, on the port it listens on.
pub fn loopback_runtime_url(addr: SocketAddr) -> String {
    format!("http://127.0.0.1:{}", addr.port())
}

/// Spawns the supervisor when `DE_KOI_RUNNER_SCRIPT` points at an existing file. Returns whether it started.
pub fn spawn_if_configured(addr: SocketAddr) -> bool {
    spawn_supervised_if_configured(addr).is_some()
}

/// Spawns the supervisor and returns its task handle so callers can cancel and drop the child cleanly on shutdown.
pub fn spawn_supervised_if_configured(addr: SocketAddr) -> Option<tokio::task::JoinHandle<()>> {
    let script = std::env::var_os("DE_KOI_RUNNER_SCRIPT").map(PathBuf::from)?;
    if !script.is_file() {
        eprintln!(
            "[runner] DE_KOI_RUNNER_SCRIPT={} does not exist; replies keep running in the browser tab",
            script.display()
        );
        return None;
    }
    let node = std::env::var("DE_KOI_NODE_BIN").unwrap_or_else(|_| "node".to_string());
    let runtime_url =
        std::env::var("DE_KOI_RUNTIME_URL").unwrap_or_else(|_| loopback_runtime_url(addr));
    let heap_mb = runner_heap_mb(
        std::env::var("DE_KOI_RUNNER_MAX_OLD_SPACE_MB")
            .ok()
            .as_deref(),
    );
    Some(tokio::spawn(supervise(node, script, runtime_url, heap_mb)))
}

async fn supervise(node: String, script: PathBuf, runtime_url: String, heap_mb: u32) {
    let mut delay = RESTART_DELAY_MIN;
    loop {
        let started = Instant::now();
        let mut command = Command::new(&node);
        command
            .arg(format!("--max-old-space-size={heap_mb}"))
            .arg("--enable-source-maps")
            .arg(&script)
            .env("DE_KOI_RUNTIME_URL", &runtime_url)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        match command.spawn() {
            Ok(mut child) => {
                if let Some(stdout) = child.stdout.take() {
                    tokio::spawn(forward_lines(stdout));
                }
                if let Some(stderr) = child.stderr.take() {
                    tokio::spawn(forward_lines(stderr));
                }
                match child.wait().await {
                    Ok(status) => eprintln!("[runner] exited with {status}; restarting"),
                    Err(error) => eprintln!("[runner] wait failed: {error}; restarting"),
                }
            }
            Err(error) => eprintln!("[runner] could not start `{node}`: {error}; retrying"),
        }
        delay = if started.elapsed() >= HEALTHY_UPTIME {
            RESTART_DELAY_MIN
        } else {
            (delay * 2).min(RESTART_DELAY_MAX)
        };
        tokio::time::sleep(delay).await;
    }
}

async fn forward_lines<R: tokio::io::AsyncRead + Unpin>(reader: R) {
    let mut lines = BufReader::new(reader).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        eprintln!("{line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runner_calls_this_server_over_loopback_on_its_port() {
        let addr: SocketAddr = "0.0.0.0:8787".parse().unwrap();
        assert_eq!(loopback_runtime_url(addr), "http://127.0.0.1:8787");
    }

    #[test]
    fn runner_heap_cap_defaults_for_a_small_pi_and_takes_a_valid_override() {
        assert_eq!(runner_heap_mb(None), DEFAULT_RUNNER_HEAP_MB);
        assert_eq!(runner_heap_mb(Some(" 768 ")), 768);
        for invalid in ["", "0", "-5", "lots", "1.5"] {
            assert_eq!(runner_heap_mb(Some(invalid)), DEFAULT_RUNNER_HEAP_MB);
        }
    }
}
