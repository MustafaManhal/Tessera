//! Words to command (M14.18): ask an installed agent CLI, once and without a session, for one shell command that does
//! what the user described. Only the pure parts live here (which agents can answer, their arguments, the question,
//! reading the answer); the app runs the program.

/// The agents that can answer one question and exit, best first.
pub const ASKERS: &[&str] = &["claude", "gemini", "codex", "opencode"];

/// Chooses a requested ask-capable agent, or the first installed one when no choice is supplied.
pub fn choose_asker(requested: &str, installed: &[&str]) -> Option<&'static str> {
    ASKERS
        .iter()
        .copied()
        .find(|id| (requested.is_empty() || *id == requested) && installed.contains(id))
}

/// The shell name for the command question: the file name of the shell Tessera starts (`default_shell`), so "zsh",
/// "fish", "pwsh.exe" or "powershell.exe". Not `ComSpec` on Windows: that names cmd.exe even where terminals run
/// PowerShell.
pub fn shell_name(shell: &str) -> String {
    shell
        .trim()
        .rsplit(['/', '\\'])
        .find(|part| !part.is_empty())
        .unwrap_or("sh")
        .to_owned()
}

/// The arguments that make agent `id` answer `question` once and exit, or None when it cannot.
pub fn ask_args(id: &str, question: &str) -> Option<Vec<String>> {
    let question = question.to_owned();
    match id {
        "claude" | "gemini" => Some(vec!["-p".into(), question]),
        "codex" => Some(vec!["exec".into(), "--skip-git-repo-check".into(), question]),
        "opencode" => Some(vec!["run".into(), question]),
        _ => None,
    }
}

/// The question for a description, the user's shell and system, and the folder it runs in.
pub fn command_question(description: &str, shell: &str, os: &str, cwd: &str) -> String {
    format!(
        "Write one {shell} command for {os} that does this: {description}\n\
         It runs in the folder {cwd}.\n\
         Reply with the command only: no explanation, no Markdown, no code fences. Do not run anything."
    )
}

/// The command in an agent's reply: the inside of the first code fence when there is one, else the first non-empty
/// line; a leading `$ ` prompt and surrounding backticks are taken off. None when the reply is empty.
pub fn read_command(reply: &str) -> Option<String> {
    let mut lines = reply.lines();
    let mut fenced = Vec::new();
    let mut in_fence = false;
    for line in lines.by_ref() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            if in_fence {
                break;
            }
            in_fence = true;
            continue;
        }
        if in_fence {
            fenced.push(line);
        }
    }
    let text = if !fenced.is_empty() {
        fenced.join("\n").trim().to_owned()
    } else {
        reply
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.starts_with("```"))?
            .to_owned()
    };
    let text = text.strip_prefix("$ ").unwrap_or(&text).trim();
    let text = text.trim_matches('`').trim();
    (!text.is_empty()).then(|| text.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_agents_answer_once() {
        assert_eq!(ask_args("claude", "q").unwrap(), ["-p", "q"]);
        assert_eq!(ask_args("gemini", "q").unwrap(), ["-p", "q"]);
        assert_eq!(ask_args("codex", "q").unwrap(), ["exec", "--skip-git-repo-check", "q"]);
        assert_eq!(ask_args("opencode", "q").unwrap(), ["run", "q"]);
        assert!(ask_args("aider", "q").is_none());
    }

    #[test]
    fn selects_only_installed_supported_askers() {
        assert_eq!(choose_asker("codex", &["claude", "codex"]), Some("codex"));
        assert_eq!(choose_asker("", &["opencode", "gemini"]), Some("gemini"));
        assert_eq!(choose_asker("opencode", &["claude"]), None);
        assert_eq!(choose_asker("aider", &["aider"]), None);
    }

    #[test]
    fn names_the_shell_by_its_file_name() {
        assert_eq!(shell_name("/opt/homebrew/bin/fish"), "fish");
        assert_eq!(shell_name("C:\\Program Files\\PowerShell\\7\\pwsh.exe"), "pwsh.exe");
        assert_eq!(shell_name("powershell.exe"), "powershell.exe");
        assert_eq!(shell_name(""), "sh");
    }

    #[test]
    fn reads_the_command_from_plain_fenced_and_prompted_replies() {
        assert_eq!(read_command("ls -la\n").as_deref(), Some("ls -la"));
        assert_eq!(read_command("\n`git status`\n").as_deref(), Some("git status"));
        assert_eq!(read_command("$ du -sh *").as_deref(), Some("du -sh *"));
        assert_eq!(
            read_command("Here you go:\n```bash\nfind . -name '*.log' -delete\n```\nThis deletes logs.").as_deref(),
            Some("find . -name '*.log' -delete")
        );
        assert_eq!(read_command("  \n"), None);
    }

    #[test]
    fn the_question_names_shell_system_and_folder() {
        let question = command_question("list big files", "fish", "macOS", "/repo");
        assert!(question.contains("fish") && question.contains("macOS") && question.contains("/repo"));
        assert!(!question.contains("zsh") && !question.contains("PowerShell"));
    }
}
