use de_koi_lib::http_server;
use de_koi_lib::runner_supervisor;
use de_koi_lib::state::AppState;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    if let Err(error) = run().await {
        eprintln!("de-koi-server failed: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let addr: SocketAddr = env_var("DE_KOI_SERVER_ADDR", "MARINARA_SERVER_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8787".to_string())
        .parse()?;
    let data_dir = env_var("DE_KOI_DATA_DIR", "MARINARA_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join("de-koi-server-data")
        });
    let state = AppState::from_data_dir_with_resource_dir(
        data_dir,
        AppState::server_default_roots(),
        AppState::server_resource_dir(),
    )?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let bound_addr = listener.local_addr().unwrap_or(addr);
    println!("de-koi-server listening on http://{bound_addr}");
    let runner_handle = runner_supervisor::spawn_supervised_if_configured(bound_addr);
    if runner_handle.is_some() {
        println!("generation runner starting next to the server");
    }
    let serve_result =
        http_server::serve_listener(state.clone(), listener, shutdown_signal()).await;
    if let Some(handle) = runner_handle {
        handle.abort();
        let _ = handle.await;
    }
    if let Err(error) = marinara_sidecar::shutdown().await {
        eprintln!("de-koi-server sidecar shutdown warning: {error}");
    }
    if let Err(error) = state.storage.flush() {
        eprintln!("de-koi-server storage flush warning: {error}");
    }
    serve_result?;
    Ok(())
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).ok();
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = async {
                if let Some(stream) = sigterm.as_mut() {
                    stream.recv().await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

fn env_var(primary: &str, legacy: &str) -> Result<String, std::env::VarError> {
    std::env::var(primary).or_else(|_| std::env::var(legacy))
}
