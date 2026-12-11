use crate::error::AppError;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{fs, path::Path};
use tauri::Manager;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeTeamMember {
    pub name: String,
    pub agent_id: String,
    pub agent_type: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TeamConfig {
    members: Vec<ClaudeTeamMember>,
}

fn team_directory(session_id: &str) -> Result<String, AppError> {
    let prefix = session_id
        .get(..8)
        .filter(|prefix| prefix.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
        .ok_or_else(|| {
            AppError::new(
                "claude.team_session_invalid",
                "The Claude Code session ID is not valid for looking up its team.",
            )
        })?;
    Ok(format!("session-{prefix}"))
}

fn read_team(home: &Path, session_id: &str) -> Result<Option<Vec<ClaudeTeamMember>>, AppError> {
    let directory = team_directory(session_id)?;
    let path = home.join(".claude").join("teams").join(directory).join("config.json");
    let json = match fs::read_to_string(path) {
        Ok(json) => json,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(AppError::new(
                "claude.team_read_failed",
                format!("Could not read the Claude Code team roster: {error}."),
            ));
        }
    };
    let config: TeamConfig = serde_json::from_str(&json).map_err(|error| {
        AppError::new(
            "claude.team_parse_failed",
            format!("The Claude Code team roster is not valid JSON: {error}."),
        )
    })?;
    Ok(Some(config.members))
}

#[tauri::command]
#[specta::specta]
pub async fn claude_team_members(
    app: tauri::AppHandle,
    session_id: String,
) -> Result<Option<Vec<ClaudeTeamMember>>, AppError> {
    let home = app.path().home_dir().map_err(|error| {
        AppError::new(
            "claude.team_read_failed",
            format!("The home directory could not be resolved: {error}."),
        )
    })?;
    tauri::async_runtime::spawn_blocking(move || read_team(&home, &session_id))
        .await
        .map_err(|error| {
            AppError::new(
                "claude.team_read_failed",
                format!("The Claude Code team roster could not be read: {error}."),
            )
        })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};
    use tempfile::tempdir;

    const TEAM_FIXTURE: &str = include_str!("../tests/fixtures/claude-team.json");

    #[test]
    fn reads_only_the_team_derived_from_the_session_id() {
        let home = tempdir().expect("temporary home");
        let config = Path::new(home.path())
            .join(".claude/teams/session-fixture-")
            .join("config.json");
        fs::create_dir_all(config.parent().expect("parent")).expect("team folder");
        fs::write(&config, TEAM_FIXTURE).expect("fixture");

        let members = read_team(home.path(), "fixture-session-0001")
            .expect("team config")
            .expect("team exists");
        assert_eq!(members.len(), 2);
        assert_eq!(members[0].name, "team-lead");
        assert_eq!(members[0].agent_type.as_deref(), Some("team-lead"));
        assert_eq!(members[1].name, "researcher");
        assert_eq!(members[1].agent_id, "researcher@session-fixture-");
    }

    #[test]
    fn missing_team_is_not_an_error_and_invalid_ids_are_rejected() {
        let home = tempdir().expect("temporary home");
        assert_eq!(read_team(home.path(), "abcdefgh-session").expect("missing team"), None);
        assert_eq!(
            team_directory("../../../../"),
            Err(AppError::new(
                "claude.team_session_invalid",
                "The Claude Code session ID is not valid for looking up its team.",
            ))
        );
    }

    #[test]
    fn rejects_a_malformed_team_config() {
        let home = tempdir().expect("temporary home");
        let config = Path::new(home.path())
            .join(".claude/teams/session-fixture-")
            .join("config.json");
        fs::create_dir_all(config.parent().expect("parent")).expect("team folder");
        fs::write(&config, "{\"members\":").expect("malformed fixture");
        assert_eq!(
            read_team(home.path(), "fixture-session-0001")
                .expect_err("invalid JSON")
                .code,
            "claude.team_parse_failed"
        );
    }
}
