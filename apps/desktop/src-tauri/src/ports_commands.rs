//! The ports panel (M14.11): every TCP port a process of this user listens on, and stopping one.
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::error::AppError;

/// A process listening on a TCP port.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PortListener {
    pub port: u16,
    pub pid: u32,
    /// The program's name, empty when unknown.
    pub command: String,
    /// Only on the loopback address.
    pub local_only: bool,
}

/// The TCP ports this user's processes listen on, sorted by port.
#[tauri::command]
#[specta::specta]
pub async fn ports_list() -> Result<Vec<PortListener>, AppError> {
    tauri::async_runtime::spawn_blocking(|| {
        tessera_store::task_ports::listeners()
            .into_iter()
            .map(|l| PortListener {
                port: l.port,
                pid: l.pid,
                command: l.command,
                local_only: l.local_only,
            })
            .collect()
    })
    .await
    .map_err(|e| AppError::new("ports.failed", format!("The ports could not be read: {e}.")))
}

/// Stops process `pid`, which must be listening on `port` now (and is never Tessera itself).
#[tauri::command]
#[specta::specta]
pub async fn port_stop(port: u16, pid: u32) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || tessera_store::task_ports::stop_listener(port, pid))
        .await
        .map_err(|e| AppError::new("ports.failed", format!("The process could not be stopped: {e}.")))?
        .map_err(|message| AppError::new("ports.stop_failed", message))
}
