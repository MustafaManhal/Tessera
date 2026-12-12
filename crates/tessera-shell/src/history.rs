//! The commands in the user's shell history files (zsh, bash, fish, PowerShell), read-only, for the command history
//! search. Only the newest part of each file is read, so a huge history stays cheap.
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

/// How much of the end of each history file is read.
const TAIL_BYTES: u64 = 1024 * 1024;

/// One command from a history file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryEntry {
    /// The command line (a multi-line command keeps its newlines).
    pub command: String,
    /// When it ran, in seconds since the Unix epoch, when the file records it (zsh extended history, fish).
    pub at: Option<i64>,
    /// The shell the file belongs to: "zsh", "bash", "fish" or "pwsh".
    pub shell: &'static str,
}

/// The history files to read for a home folder, with the environment's own overrides (`HISTFILE`).
pub fn history_files(home: &Path, histfile: Option<&str>, appdata: Option<&Path>) -> Vec<(PathBuf, &'static str)> {
    let mut files = Vec::new();
    if let Some(path) = histfile.filter(|p| !p.is_empty()) {
        let shell = if path.contains("zsh") { "zsh" } else { "bash" };
        files.push((PathBuf::from(path), shell));
    }
    files.push((home.join(".zsh_history"), "zsh"));
    files.push((home.join(".bash_history"), "bash"));
    files.push((home.join(".local/share/fish/fish_history"), "fish"));
    if let Some(appdata) = appdata {
        files.push((
            appdata.join("Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt"),
            "pwsh",
        ));
    }
    files.dedup_by(|a, b| a.0 == b.0);
    files
}

/// The end of a file as text (lossy), starting at a line boundary.
fn tail(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Some(if start > 0 {
        text.split_once('\n')
            .map(|(_, rest)| rest.to_owned())
            .unwrap_or_default()
    } else {
        text
    })
}

/// zsh: plain lines, or extended `: <start>:<elapsed>;<command>`; a trailing backslash continues the command.
pub fn parse_zsh(text: &str) -> Vec<HistoryEntry> {
    let mut entries = Vec::new();
    let mut pending: Option<(String, Option<i64>)> = None;
    for line in text.lines() {
        let (mut command, at) = match pending.take() {
            Some((mut previous, at)) => {
                previous.push('\n');
                previous.push_str(line);
                (previous, at)
            }
            None => match line.strip_prefix(": ").and_then(|rest| rest.split_once(';')) {
                Some((stamp, command)) => (
                    command.to_owned(),
                    stamp.split(':').next().and_then(|s| s.trim().parse().ok()),
                ),
                None => (line.to_owned(), None),
            },
        };
        if command.ends_with('\\') {
            command.pop();
            pending = Some((command, at));
            continue;
        }
        entries.push(HistoryEntry {
            command,
            at,
            shell: "zsh",
        });
    }
    entries
}

/// bash: one command per line; `#<seconds>` lines (HISTTIMEFORMAT) give the next command's time.
pub fn parse_bash(text: &str) -> Vec<HistoryEntry> {
    let mut entries = Vec::new();
    let mut at = None;
    for line in text.lines() {
        if let Some(stamp) = line.strip_prefix('#').and_then(|s| s.trim().parse::<i64>().ok()) {
            at = Some(stamp);
            continue;
        }
        entries.push(HistoryEntry {
            command: line.to_owned(),
            at: at.take(),
            shell: "bash",
        });
    }
    entries
}

/// fish: YAML-like `- cmd: <command>` then `  when: <seconds>`; `\n` and `\\` are escaped.
pub fn parse_fish(text: &str) -> Vec<HistoryEntry> {
    let mut entries: Vec<HistoryEntry> = Vec::new();
    for line in text.lines() {
        if let Some(command) = line.strip_prefix("- cmd: ") {
            entries.push(HistoryEntry {
                command: command.replace("\\n", "\n").replace("\\\\", "\\"),
                at: None,
                shell: "fish",
            });
        } else if let Some(when) = line.trim_start().strip_prefix("when: ")
            && let Some(last) = entries.last_mut()
        {
            last.at = when.trim().parse().ok();
        }
    }
    entries
}

/// PowerShell (PSReadLine): one command per line; a trailing backtick continues it.
pub fn parse_pwsh(text: &str) -> Vec<HistoryEntry> {
    let mut entries = Vec::new();
    let mut pending: Option<String> = None;
    for line in text.lines() {
        let mut command = match pending.take() {
            Some(mut previous) => {
                previous.push('\n');
                previous.push_str(line);
                previous
            }
            None => line.to_owned(),
        };
        if command.ends_with('`') {
            command.pop();
            pending = Some(command);
            continue;
        }
        entries.push(HistoryEntry {
            command,
            at: None,
            shell: "pwsh",
        });
    }
    entries
}

/// Every command in the given history files, oldest first per file, blank lines and duplicates of the line just
/// before skipped, at most `limit` (the newest).
pub fn read_history(files: &[(PathBuf, &'static str)], limit: usize) -> Vec<HistoryEntry> {
    let mut all = Vec::new();
    for (path, shell) in files {
        let Some(text) = tail(path) else { continue };
        let entries = match *shell {
            "zsh" => parse_zsh(&text),
            "fish" => parse_fish(&text),
            "pwsh" => parse_pwsh(&text),
            _ => parse_bash(&text),
        };
        all.extend(entries);
    }
    all.retain(|entry| !entry.command.trim().is_empty());
    all.dedup_by(|a, b| a.command == b.command);
    let skip = all.len().saturating_sub(limit);
    all.split_off(skip)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zsh_extended_and_continued_lines() {
        let text = ": 1700000000:0;git status\n: 1700000005:2;echo one \\\ntwo\nls -la\n";
        let entries = parse_zsh(text);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].command, "git status");
        assert_eq!(entries[0].at, Some(1_700_000_000));
        assert_eq!(entries[1].command, "echo one \ntwo");
        assert_eq!(entries[2].at, None);
    }

    #[test]
    fn bash_with_timestamps() {
        let entries = parse_bash("#1700000000\nmake test\nnpm i\n");
        assert_eq!(entries[0].at, Some(1_700_000_000));
        assert_eq!(entries[1].command, "npm i");
        assert_eq!(entries[1].at, None);
    }

    #[test]
    fn fish_entries_with_when_and_escapes() {
        let entries = parse_fish("- cmd: echo a\\nb\n  when: 1700000001\n- cmd: cargo build\n  when: 1700000002\n");
        assert_eq!(entries[0].command, "echo a\nb");
        assert_eq!(entries[1].at, Some(1_700_000_002));
    }

    #[test]
    fn pwsh_backtick_continuation() {
        let entries = parse_pwsh("Get-ChildItem `\n  -Recurse\ndir\n");
        assert_eq!(entries[0].command, "Get-ChildItem \n  -Recurse");
        assert_eq!(entries[1].command, "dir");
    }

    #[test]
    fn reads_files_skips_missing_and_keeps_the_newest() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join(".zsh_history"),
            ": 1:0;one\n: 2:0;two\n: 3:0;two\n: 4:0;three\n",
        )
        .unwrap();
        let files = history_files(tmp.path(), None, None);
        let entries = read_history(&files, 2);
        let commands: Vec<_> = entries.iter().map(|e| e.command.as_str()).collect();
        assert_eq!(commands, ["two", "three"]);
    }
}
