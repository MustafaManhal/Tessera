//! The command history search reads the user's shell history files (zsh, bash, fish, PowerShell), read-only.
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::Manager;

use crate::{agent_commands::env_value, error::AppError, state::AppState};

/// One command from a shell history file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct ShellHistoryEntry {
    /// The command line.
    pub command: String,
    /// When it ran (seconds since the Unix epoch), when the file records it.
    pub at: Option<f64>,
    /// "zsh", "bash", "fish" or "pwsh".
    pub shell: String,
}

/// The newest commands of the user's shell history files, oldest first, at most `limit`.
#[tauri::command]
#[specta::specta]
pub async fn shell_history(app: tauri::AppHandle, limit: u32) -> Result<Vec<ShellHistoryEntry>, AppError> {
    let home = app
        .path()
        .home_dir()
        .map_err(|e| AppError::new("history.home", format!("The home folder could not be found: {e}.")))?;
    let env = app.state::<AppState>().pty.login_environment_snapshot();
    let histfile = env_value(&env, "HISTFILE").map(str::to_owned);
    let appdata = env_value(&env, "APPDATA").map(std::path::PathBuf::from);
    tauri::async_runtime::spawn_blocking(move || {
        let files = tessera_shell::history::history_files(&home, histfile.as_deref(), appdata.as_deref());
        tessera_shell::history::read_history(&files, limit.min(20_000) as usize)
            .into_iter()
            .map(|entry| ShellHistoryEntry {
                command: entry.command,
                at: entry.at.map(|at| at as f64),
                shell: entry.shell.to_owned(),
            })
            .collect()
    })
    .await
    .map_err(|e| AppError::new("history.read", format!("The history could not be read: {e}.")))
}
