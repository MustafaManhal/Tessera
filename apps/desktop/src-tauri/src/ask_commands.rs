//! Words to command (M14.18): the prompt bar's `#` asks an installed agent CLI for one shell command. The command is
//! only returned: the app types it into the terminal for the user to read, edit and run.
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::Manager;
use tessera_git::NoWindow;

use crate::{agent_commands::load_catalog, error::AppError, state::AppState};

/// How long an agent may take to answer.
const TIMEOUT: Duration = Duration::from_secs(90);

/// A suggested command and the agent that wrote it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct CommandSuggestion {
    pub command: String,
    /// The agent's id ("claude", "gemini", …).
    pub agent: String,
}

/// Runs `program args` in `cwd` with `env`, returning stdout, or an error after [`TIMEOUT`] (the child is killed).
fn run(
    program: &str,
    args: &[String],
    cwd: &str,
    env: &std::collections::BTreeMap<String, String>,
) -> Result<String, String> {
    let mut child = Command::new(program)
        .no_window()
        .args(args)
        .current_dir(cwd)
        .envs(env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdout = child.stdout.take().ok_or("no output")?;
    let mut stderr = child.stderr.take().ok_or("no output")?;
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        let mut out = String::new();
        let mut err = String::new();
        let _ = stdout.read_to_string(&mut out);
        let _ = stderr.read_to_string(&mut err);
        let _ = send.send((out, err));
    });
    match receive.recv_timeout(TIMEOUT) {
        Ok((out, err)) => {
            let status = child.wait().map_err(|e| e.to_string())?;
            if status.success() {
                Ok(out)
            } else {
                Err(err
                    .lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("the agent failed")
                    .to_owned())
            }
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            Err("the agent did not answer in time".into())
        }
    }
}

/// Asks the first installed agent that can answer once (Claude Code, Gemini CLI, Codex, OpenCode) for a shell command
/// that does `description` in `cwd`. `shell` names the user's shell for the question.
#[tauri::command]
#[specta::specta]
pub async fn suggest_command(
    app: tauri::AppHandle,
    description: String,
    cwd: String,
    agent_id: String,
) -> Result<CommandSuggestion, AppError> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let catalog = load_catalog(&handle, false)?;
        let installed: Vec<&str> = catalog
            .iter()
            .filter(|info| info.installed && info.binary_path.is_some())
            .map(|info| info.id.as_str())
            .collect();
        let agent = tessera_agents::ask::choose_asker(&agent_id, &installed).ok_or_else(|| {
            if agent_id.trim().is_empty() {
                AppError::new(
                    "ask.no_agent",
                    "Install Claude Code, Gemini CLI, Codex or OpenCode to turn words into commands.",
                )
            } else {
                AppError::new("ask.agent_unavailable", "That agent cannot answer command questions.")
            }
        })?;
        let program = catalog
            .iter()
            .find(|info| info.id == agent && info.installed)
            .and_then(|info| info.binary_path.clone())
            .ok_or_else(|| AppError::new("ask.agent_unavailable", "That agent cannot answer command questions."))?;
        crate::agent_launch_commands::validate_launch_binary(std::path::Path::new(&program), cfg!(windows), false)?;
        let os = if cfg!(windows) { "Windows" } else { "macOS" };
        let env = handle.state::<AppState>().pty.login_environment_snapshot();
        let shell =
            tessera_agents::ask::shell_name(&tessera_pty::default_shell(&env, tessera_pty::Platform::current()));
        let question = tessera_agents::ask::command_question(&description, &shell, os, &cwd);
        let args = tessera_agents::ask::ask_args(agent, &question).unwrap_or_default();
        let folder = if std::path::Path::new(&cwd).is_dir() {
            cwd.clone()
        } else {
            std::env::temp_dir().to_string_lossy().into_owned()
        };
        let reply = run(&program, &args, &folder, &env).map_err(|message| AppError::new("ask.failed", message))?;
        let command = tessera_agents::ask::read_command(&reply)
            .ok_or_else(|| AppError::new("ask.empty", "The agent did not suggest a command."))?;
        Ok(CommandSuggestion {
            command,
            agent: agent.to_owned(),
        })
    })
    .await
    .map_err(|e| AppError::new("ask.failed", e.to_string()))?
}
