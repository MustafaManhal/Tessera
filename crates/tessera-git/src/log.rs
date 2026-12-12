//! Commit history for the History view: a page of commits from HEAD, and the files one commit changed.
use std::path::Path;

use crate::{GitError, run};

/// One commit in the history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogCommit {
    /// Full commit id.
    pub hash: String,
    /// Abbreviated commit id.
    pub short: String,
    /// Parent commit ids (two or more for a merge).
    pub parents: Vec<String>,
    /// Author name.
    pub author: String,
    /// Author email.
    pub email: String,
    /// Author time, seconds since the Unix epoch.
    pub time: i64,
    /// The first line of the message.
    pub subject: String,
    /// Branch and tag names pointing at this commit (`HEAD -> main`, `origin/main`, `tag: v1.0`).
    pub refs: Vec<String>,
}

/// A page of history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Log {
    /// The commits, newest first.
    pub commits: Vec<LogCommit>,
    /// More commits follow this page.
    pub more: bool,
    /// Commits on HEAD that the upstream branch does not have yet (all of them when there is no upstream).
    pub unpushed: Vec<String>,
    /// The branch has an upstream to compare with.
    pub has_upstream: bool,
}

/// One file a commit changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitFile {
    /// Path after the commit.
    pub path: String,
    /// Path before a rename or copy.
    pub old_path: Option<String>,
    /// One letter: `A`, `M`, `D`, `R`, `C`, `T`.
    pub status: String,
    /// Lines added; `None` for a binary file.
    pub added: Option<u64>,
    /// Lines deleted; `None` for a binary file.
    pub deleted: Option<u64>,
}

/// One commit's full message and changed files.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitDetail {
    /// The whole message, subject included.
    pub message: String,
    /// Committer name, when different from the author's.
    pub committer: Option<String>,
    /// The changed files (against the first parent).
    pub files: Vec<CommitFile>,
}

const FIELD: char = '\u{1f}';
const RECORD: char = '\u{1e}';
/// The most commits the unpushed marker looks at: enough for any branch a person reviews.
const UNPUSHED_LIMIT: usize = 500;

fn is_hash(text: &str) -> bool {
    (4..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Whether the repository has a commit at HEAD (a new repository has none yet).
fn has_head(path: &Path) -> Result<bool, GitError> {
    match run(path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]) {
        Ok(_) => Ok(true),
        Err(GitError::WorktreeFailed { stderr }) if !stderr.contains("not a git repository") => Ok(false),
        Err(GitError::WorktreeFailed { .. }) => Err(GitError::NotAGitRepo),
        Err(error) => Err(error),
    }
}

/// Parses `git log` output written with [`log_format`].
pub(crate) fn parse_log(text: &str) -> Vec<LogCommit> {
    text.split(RECORD)
        .filter_map(|record| {
            let record = record.trim_start_matches(['\n', '\r']);
            if record.is_empty() {
                return None;
            }
            let mut fields = record.splitn(8, FIELD);
            let hash = fields.next()?.to_owned();
            let short = fields.next()?.to_owned();
            let parents = fields.next()?.split_whitespace().map(str::to_owned).collect();
            let author = fields.next()?.to_owned();
            let email = fields.next()?.to_owned();
            let time = fields.next()?.trim().parse().unwrap_or(0);
            let refs = fields
                .next()?
                .split(", ")
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect();
            let subject = fields.next().unwrap_or_default().trim_end().to_owned();
            is_hash(&hash).then_some(LogCommit {
                hash,
                short,
                parents,
                author,
                email,
                time,
                subject,
                refs,
            })
        })
        .collect()
}

fn log_format() -> String {
    format!("--format=%H{FIELD}%h{FIELD}%P{FIELD}%an{FIELD}%ae{FIELD}%at{FIELD}%D{FIELD}%s{RECORD}")
}

/// A page of the history of HEAD, newest first: `limit` commits after skipping `skip`.
///
/// # Errors
/// `git.not_a_repo` outside a repository; git failures.
pub fn log(path: &Path, skip: usize, limit: usize) -> Result<Log, GitError> {
    if !has_head(path)? {
        return Ok(Log {
            commits: Vec::new(),
            more: false,
            unpushed: Vec::new(),
            has_upstream: false,
        });
    }
    let limit = limit.clamp(1, 500);
    let out = run(
        path,
        [
            "log".to_owned(),
            log_format(),
            "--decorate=short".to_owned(),
            format!("--skip={skip}"),
            format!("--max-count={}", limit + 1),
            "HEAD".to_owned(),
            "--".to_owned(),
        ],
    )?;
    let mut commits = parse_log(&String::from_utf8_lossy(&out));
    let more = commits.len() > limit;
    commits.truncate(limit);

    let upstream = run(
        path,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    )
    .is_ok();
    let range = if upstream { "@{upstream}..HEAD" } else { "HEAD" };
    // Without an upstream, nothing of the branch is on a remote unless another remote branch holds it.
    let unpushed_out = if upstream {
        run(
            path,
            ["rev-list", &format!("--max-count={UNPUSHED_LIMIT}"), range, "--"],
        )?
    } else {
        run(
            path,
            [
                "rev-list",
                &format!("--max-count={UNPUSHED_LIMIT}"),
                "HEAD",
                "--not",
                "--remotes",
                "--",
            ],
        )?
    };
    let unpushed = String::from_utf8_lossy(&unpushed_out)
        .lines()
        .map(str::trim)
        .filter(|line| is_hash(line))
        .map(str::to_owned)
        .collect();
    Ok(Log {
        commits,
        more,
        unpushed,
        has_upstream: upstream,
    })
}

/// Parses `git show --format= --numstat -z` and `--name-status -z` output into files.
pub(crate) fn parse_commit_files(numstat: &[u8], names: &[u8]) -> Vec<CommitFile> {
    // --name-status -z: STATUS NUL path NUL (renames and copies: STATUS NUL old NUL new NUL).
    let mut files = Vec::new();
    let mut parts = names.split(|b| *b == 0).filter(|p| !p.is_empty());
    while let Some(state) = parts.next() {
        let state = String::from_utf8_lossy(state).trim().to_owned();
        let letter = state.chars().next().map(String::from).unwrap_or_else(|| "M".into());
        let (old_path, path) = if letter == "R" || letter == "C" {
            let old = parts.next().map(|p| String::from_utf8_lossy(p).into_owned());
            let new = parts.next().map(|p| String::from_utf8_lossy(p).into_owned());
            (old, new)
        } else {
            (None, parts.next().map(|p| String::from_utf8_lossy(p).into_owned()))
        };
        let Some(path) = path else { break };
        files.push(CommitFile {
            path,
            old_path,
            status: letter,
            added: None,
            deleted: None,
        });
    }
    // --numstat -z: "added\tdeleted\tpath NUL", or for a rename "added\tdeleted\t NUL old NUL new NUL".
    let mut records = numstat.split(|b| *b == 0);
    while let Some(record) = records.next() {
        let record = String::from_utf8_lossy(record);
        let record = record.trim_start_matches(['\n', '\r']);
        if record.is_empty() {
            continue;
        }
        let mut cols = record.splitn(3, '\t');
        let (Some(added), Some(deleted), Some(rest)) = (cols.next(), cols.next(), cols.next()) else {
            continue;
        };
        let path = if rest.is_empty() {
            let _old = records.next();
            records.next().map(|p| String::from_utf8_lossy(p).into_owned())
        } else {
            Some(rest.to_owned())
        };
        let Some(path) = path else { continue };
        if let Some(file) = files.iter_mut().find(|f| f.path == path) {
            file.added = added.parse().ok();
            file.deleted = deleted.parse().ok();
        }
    }
    files
}

/// The message and changed files of one commit (against its first parent; a root commit lists every file).
///
/// # Errors
/// `git.invalid_revision` for anything but a commit id; git failures.
pub fn commit_detail(path: &Path, hash: &str) -> Result<CommitDetail, GitError> {
    if !is_hash(hash) {
        return Err(GitError::InvalidRevision);
    }
    let head = run(
        path,
        ["show", "-s", &format!("--format=%an{FIELD}%cn{FIELD}%B"), hash, "--"],
    )?;
    let head = String::from_utf8_lossy(&head).into_owned();
    let mut fields = head.splitn(3, FIELD);
    let author = fields.next().unwrap_or_default().to_owned();
    let committer = fields.next().unwrap_or_default().to_owned();
    let message = fields.next().unwrap_or_default().trim_end().to_owned();
    let common = [
        "--format=",
        "--first-parent",
        "-m",
        "--root",
        "-M",
        "-z",
        "--no-ext-diff",
    ];
    let mut numstat_args: Vec<&str> = vec!["show", "--numstat"];
    numstat_args.extend(common);
    numstat_args.extend([hash, "--"]);
    let mut names_args: Vec<&str> = vec!["show", "--name-status"];
    names_args.extend(common);
    names_args.extend([hash, "--"]);
    let numstat = run(path, &numstat_args)?;
    let names = run(path, &names_args)?;
    Ok(CommitDetail {
        message,
        committer: (committer != author && !committer.is_empty()).then_some(committer),
        files: parse_commit_files(&numstat, &names),
    })
}

/// One file's contents before and after a commit, for the diff viewer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitFileDiff {
    /// In the commit's first parent (empty for an added file or a root commit); None when binary or too large.
    pub base_text: Option<String>,
    /// In the commit (empty for a deleted file); None when binary or too large.
    pub head_text: Option<String>,
    /// Either side exceeds one MiB.
    pub too_large: bool,
    /// Either side is binary.
    pub binary: bool,
}

/// The blob at `spec` (`<rev>:<path>`), empty when the path is not in that commit, and whether it is too large to show.
fn blob(path: &Path, rev: &str, file: &str) -> Result<(Vec<u8>, bool), GitError> {
    let listed = run(path, ["--literal-pathspecs", "ls-tree", "-z", rev, "--", file])?;
    if listed.is_empty() {
        return Ok((Vec::new(), false));
    }
    let spec = format!("{rev}:{file}");
    let size = run(path, ["cat-file", "-s", &spec])?;
    let size = String::from_utf8_lossy(&size)
        .trim()
        .parse::<usize>()
        .unwrap_or(usize::MAX);
    if size > crate::diff::LIMIT {
        return Ok((Vec::new(), true));
    }
    Ok((run(path, ["cat-file", "blob", &spec])?, false))
}

/// The file `file` (at `old_path` before a rename) before and after commit `hash`, compared with its first parent.
///
/// # Errors
/// `git.invalid_revision` for anything but a commit id, `git.invalid_path` for a path outside the checkout, git
/// failures.
pub fn commit_file_diff(
    path: &Path,
    hash: &str,
    file: &str,
    old_path: Option<&str>,
    parent_index: usize,
) -> Result<CommitFileDiff, GitError> {
    if !is_hash(hash) || !(1..=2).contains(&parent_index) {
        return Err(GitError::InvalidRevision);
    }
    crate::diff::relative(file)?;
    let old = old_path.unwrap_or(file);
    crate::diff::relative(old)?;
    let parents_output = run(path, ["rev-list", "--parents", "-n", "1", hash])?;
    let ancestry_text = String::from_utf8_lossy(&parents_output);
    let mut ancestry = ancestry_text.split_whitespace();
    let _commit = ancestry.next();
    let parents: Vec<_> = ancestry.collect();
    let parent = parents.get(parent_index - 1).copied();
    if parent_index == 2 && parent.is_none() {
        return Err(GitError::InvalidRevision);
    }
    let (base, base_large) = match parent {
        Some(parent) => blob(path, parent, old)?,
        None => (Vec::new(), false),
    };
    let (head, head_large) = blob(path, hash, file)?;
    let too_large = base_large || head_large;
    let binary = crate::diff::binary(&base) || crate::diff::binary(&head);
    let text = |bytes: &[u8]| (!too_large && !binary).then(|| String::from_utf8_lossy(bytes).into_owned());
    Ok(CommitFileDiff {
        base_text: text(&base),
        head_text: text(&head),
        too_large,
        binary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_log_records_with_refs_and_merges() {
        let text = format!(
            "aaaaaaaa{FIELD}aaaa{FIELD}bbbbbbbb cccccccc{FIELD}Ada{FIELD}ada@x{FIELD}1700000000{FIELD}HEAD -> main, origin/main, tag: v1{FIELD}Merge it{RECORD}\n\
             bbbbbbbb{FIELD}bbbb{FIELD}{FIELD}Bo{FIELD}bo@x{FIELD}1690000000{FIELD}{FIELD}First: a{FIELD}b{RECORD}\n"
        );
        let commits = parse_log(&text);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].parents.len(), 2);
        assert_eq!(commits[0].refs, ["HEAD -> main", "origin/main", "tag: v1"]);
        assert_eq!(commits[1].refs, Vec::<String>::new());
        assert!(commits[1].parents.is_empty());
        assert_eq!(commits[1].subject, format!("First: a{FIELD}b"));
    }

    #[test]
    fn parses_commit_files_with_renames_and_binaries() {
        let names = b"M\0src/a.rs\0R100\0old.txt\0new.txt\0A\0img.png\0";
        let numstat = b"3\t1\tsrc/a.rs\x000\t0\t\0old.txt\0new.txt\0-\t-\timg.png\0";
        let files = parse_commit_files(numstat, names);
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].path, "src/a.rs");
        assert_eq!((files[0].added, files[0].deleted), (Some(3), Some(1)));
        assert_eq!(files[1].status, "R");
        assert_eq!(files[1].old_path.as_deref(), Some("old.txt"));
        assert_eq!(files[1].added, Some(0));
        assert_eq!(files[2].added, None);
    }

    #[test]
    fn rejects_revisions_that_are_not_commit_ids() {
        assert!(matches!(
            commit_detail(Path::new("."), "--output=/tmp/x"),
            Err(GitError::InvalidRevision)
        ));
    }

    fn git(dir: &Path, args: &[&str]) {
        let ok = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args([
                "-c",
                "user.name=T",
                "-c",
                "user.email=t@x",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .expect("git runs")
            .status
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn reads_a_real_history_page_by_page() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        // No commits yet: an empty history, not an error.
        let empty = log(dir, 0, 10).unwrap();
        assert!(empty.commits.is_empty() && !empty.more);
        for n in 0..3 {
            std::fs::write(dir.join(format!("f{n}.txt")), format!("{n}\n")).unwrap();
            git(dir, &["add", "."]);
            git(dir, &["commit", "-q", "-m", &format!("commit {n}\n\nbody {n}")]);
        }
        let page = log(dir, 0, 2).unwrap();
        assert_eq!(page.commits.len(), 2);
        assert!(page.more);
        assert_eq!(page.commits[0].subject, "commit 2");
        assert!(page.commits[0].refs.iter().any(|r| r.contains("main")));
        // No remote: every commit is unpushed.
        assert_eq!(page.unpushed.len(), 3);
        let rest = log(dir, 2, 2).unwrap();
        assert_eq!(rest.commits.len(), 1);
        assert!(!rest.more);
        let detail = commit_detail(dir, &page.commits[0].hash).unwrap();
        assert_eq!(detail.message, "commit 2\n\nbody 2");
        assert_eq!(detail.files.len(), 1);
        assert_eq!(detail.files[0].path, "f2.txt");
        assert_eq!((detail.files[0].added, detail.files[0].status.as_str()), (Some(1), "A"));
        let root = commit_detail(dir, &rest.commits[0].hash).unwrap();
        assert_eq!(root.files[0].path, "f0.txt");
    }

    #[test]
    fn a_folder_outside_git_is_not_a_repo() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(matches!(log(tmp.path(), 0, 10), Err(GitError::NotAGitRepo)));
    }

    #[test]
    fn commit_file_diff_reads_both_sides_of_a_commit() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(dir, &["add", "a.txt"]);
        git(dir, &["commit", "-q", "-m", "first"]);
        let first = String::from_utf8(run(dir, ["rev-parse", "HEAD"]).unwrap()).unwrap();
        let first = first.trim();
        std::fs::write(dir.join("a.txt"), "two\n").unwrap();
        git(dir, &["commit", "-q", "-am", "second"]);
        let second = String::from_utf8(run(dir, ["rev-parse", "HEAD"]).unwrap()).unwrap();
        let second = second.trim();

        let added = commit_file_diff(dir, first, "a.txt", None, 1).unwrap();
        assert_eq!(added.base_text.as_deref(), Some(""));
        assert_eq!(added.head_text.as_deref(), Some("one\n"));
        let changed = commit_file_diff(dir, second, "a.txt", None, 1).unwrap();
        assert_eq!(changed.base_text.as_deref(), Some("one\n"));
        assert_eq!(changed.head_text.as_deref(), Some("two\n"));
        assert!(matches!(
            commit_file_diff(dir, second, "../etc/passwd", None, 1),
            Err(GitError::InvalidPath { .. })
        ));
        assert!(matches!(
            commit_file_diff(dir, second, "a.txt", None, 2),
            Err(GitError::InvalidRevision)
        ));
    }

    #[test]
    fn commit_file_diff_compares_a_merge_with_either_parent() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "alpha\nmiddle-1\nmiddle-2\nmiddle-3\nbeta\n").unwrap();
        git(dir, &["add", "a.txt"]);
        git(dir, &["commit", "-q", "-m", "base"]);

        git(dir, &["checkout", "-q", "-b", "side"]);
        std::fs::write(dir.join("a.txt"), "alpha\nmiddle-1\nmiddle-2\nmiddle-3\nside\n").unwrap();
        git(dir, &["commit", "-q", "-am", "side change"]);

        git(dir, &["checkout", "-q", "main"]);
        std::fs::write(dir.join("a.txt"), "main\nmiddle-1\nmiddle-2\nmiddle-3\nbeta\n").unwrap();
        git(dir, &["commit", "-q", "-am", "main change"]);
        git(dir, &["merge", "--no-ff", "-q", "-m", "merge side", "side"]);
        let merge = String::from_utf8_lossy(&run(dir, ["rev-parse", "HEAD"]).unwrap())
            .trim()
            .to_owned();

        let first = commit_file_diff(dir, &merge, "a.txt", None, 1).unwrap();
        let second = commit_file_diff(dir, &merge, "a.txt", None, 2).unwrap();
        assert_eq!(
            first.base_text.as_deref(),
            Some("main\nmiddle-1\nmiddle-2\nmiddle-3\nbeta\n")
        );
        assert_eq!(
            second.base_text.as_deref(),
            Some("alpha\nmiddle-1\nmiddle-2\nmiddle-3\nside\n")
        );
        assert_eq!(first.head_text, second.head_text);
    }
}
