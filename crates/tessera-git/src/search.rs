//! Find in files and quick open for a checkout: the tracked and untracked (not ignored) files, and a text search
//! through them with `git grep`. Both cap their output so a huge repository stays responsive.
use std::fs;
use std::path::Path;

use crate::{GitError, run};

const WALK_FILE_LIMIT: usize = 20_000;
const SEARCH_BATCH_SIZE: usize = 256;

/// One line that matches a search.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchHit {
    /// Path relative to the checkout.
    pub path: String,
    /// 1-based line number.
    pub line: u32,
    /// 1-based column of the first match on the line.
    pub column: u32,
    /// The line's text (cut to 400 characters).
    pub text: String,
}

/// The result of a search.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    /// More hits than `limit` exist.
    pub truncated: bool,
}

/// Optional path filters shared by search and replacement.
#[derive(Debug, Clone, Copy)]
pub struct SearchGlobs<'a> {
    pub include: &'a str,
    pub exclude: &'a str,
}

/// The tracked and not-ignored files of a checkout, or all files in a non-git folder, at most `limit`, sorted.
pub fn list_files(path: &Path, limit: usize) -> Result<(Vec<String>, bool), GitError> {
    if !is_git_worktree(path)? {
        return walk_files(path, limit);
    }
    let out = run(
        path,
        [
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--deduplicate",
        ],
    )?;
    let mut files = paths_from_nul(&out);
    files.sort();
    files.dedup();
    let truncated = files.len() > limit;
    files.truncate(limit);
    Ok((files, truncated))
}

/// Parses `git grep -n --column -z` output: `path NUL line NUL column NUL text`.
pub(crate) fn parse_grep(output: &[u8], limit: usize) -> SearchResult {
    let mut hits = Vec::new();
    let mut truncated = false;
    for record in output.split(|b| *b == b'\n') {
        if record.is_empty() {
            continue;
        }
        let mut parts = record.splitn(4, |b| *b == 0);
        let (Some(path), Some(line), Some(column), Some(text)) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        if hits.len() >= limit {
            truncated = true;
            break;
        }
        let text = String::from_utf8_lossy(text);
        let text: String = text.trim_end_matches('\r').chars().take(400).collect();
        hits.push(SearchHit {
            path: String::from_utf8_lossy(path).into_owned(),
            line: String::from_utf8_lossy(line).parse().unwrap_or(1),
            column: String::from_utf8_lossy(column).parse().unwrap_or(1),
            text,
        });
    }
    SearchResult { hits, truncated }
}

/// Searches the checkout's files for `query`: plain text unless `regex`, case-insensitive unless `case_sensitive`,
/// whole words when `word`. Binary files are skipped. At most `limit` matching lines.
pub fn search(
    path: &Path,
    query: &str,
    case_sensitive: bool,
    word: bool,
    regex: bool,
    limit: usize,
) -> Result<SearchResult, GitError> {
    search_filtered(
        path,
        query,
        case_sensitive,
        word,
        regex,
        SearchGlobs {
            include: "",
            exclude: "",
        },
        limit,
    )
}

/// Searches with optional include and exclude glob pathspecs.
pub fn search_filtered(
    path: &Path,
    query: &str,
    case_sensitive: bool,
    word: bool,
    regex: bool,
    globs: SearchGlobs<'_>,
    limit: usize,
) -> Result<SearchResult, GitError> {
    if query.is_empty() || query.contains('\0') {
        return Ok(SearchResult {
            hits: Vec::new(),
            truncated: false,
        });
    }
    let is_repo = is_git_worktree(path)?;
    let mut args: Vec<String> = vec![
        "grep".into(),
        "-n".into(),
        "--column".into(),
        "-z".into(),
        "-I".into(),
        "--no-color".into(),
        // At most this many matches per file, so one huge file cannot fill the list.
        "--max-count=200".into(),
    ];
    if is_repo {
        args.push("--untracked".into());
    } else {
        args.push("--no-index".into());
    }
    if !case_sensitive {
        args.push("-i".into());
    }
    if word {
        args.push("-w".into());
    }
    args.push(if regex { "-E".into() } else { "-F".into() });
    args.push("-e".into());
    args.push(query.into());
    args.push("--".into());

    if is_repo {
        args.extend(pathspecs(globs));
        return run_search(path, &args, limit);
    }
    if limit == 0 {
        return Ok(SearchResult {
            hits: Vec::new(),
            truncated: false,
        });
    }
    let (files, files_truncated) = walk_files(path, WALK_FILE_LIMIT)?;
    let files = filter_globs(files, globs);
    let mut hits = Vec::new();
    let mut truncated = files_truncated;
    for (batch_index, batch) in files.chunks(SEARCH_BATCH_SIZE).enumerate() {
        let mut batch_args = args.clone();
        batch_args.extend(batch.iter().cloned());
        let remaining = limit.saturating_sub(hits.len());
        let found = run_search(path, &batch_args, remaining.saturating_add(1))?;
        hits.extend(found.hits.into_iter().take(remaining));
        if found.truncated || hits.len() >= limit {
            truncated = found.truncated || (batch_index + 1) * SEARCH_BATCH_SIZE < files.len();
            break;
        }
    }
    Ok(SearchResult { hits, truncated })
}

/// Counts or replaces literal matches in files that match the search. Newline bytes are preserved exactly.
pub fn replace_all(
    path: &Path,
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    word: bool,
    globs: SearchGlobs<'_>,
    dry_run: bool,
) -> Result<usize, GitError> {
    if query.is_empty()
        || query.chars().any(|character| matches!(character, '\0' | '\n' | '\r'))
        || replacement
            .chars()
            .any(|character| matches!(character, '\0' | '\n' | '\r'))
    {
        return Ok(0);
    }
    let paths = matching_files(path, query, case_sensitive, word, globs)?;
    let mut count = 0usize;
    for relative in paths {
        let file_path = path.join(&relative);
        match fs::symlink_metadata(&file_path) {
            Ok(metadata) if metadata.file_type().is_file() => {}
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        }
        let bytes = fs::read(&file_path)?;
        if bytes.contains(&0) {
            continue;
        }
        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };
        let (updated, replaced) = replace_text(text, query, replacement, case_sensitive, word);
        count = count.saturating_add(replaced);
        if replaced > 0 && !dry_run {
            fs::write(file_path, updated)?;
        }
    }
    Ok(count)
}

fn run_search(path: &Path, args: &[String], limit: usize) -> Result<SearchResult, GitError> {
    match run(path, args) {
        Ok(out) => Ok(parse_grep(&out, limit)),
        Err(GitError::WorktreeFailed { stderr }) if stderr.is_empty() => Ok(SearchResult {
            hits: Vec::new(),
            truncated: false,
        }),
        Err(error) => Err(error),
    }
}

fn is_git_worktree(path: &Path) -> Result<bool, GitError> {
    match run(path, ["rev-parse", "--is-inside-work-tree"]) {
        Ok(output) => Ok(output.starts_with(b"true")),
        Err(error) if is_not_a_repo(&error) => Ok(false),
        Err(error) => Err(error),
    }
}

fn is_not_a_repo(error: &GitError) -> bool {
    matches!(
        error,
        GitError::WorktreeFailed { stderr }
            if stderr.contains("not a git repository") || stderr.contains("must be run in a work tree")
    )
}

fn walk_files(root: &Path, limit: usize) -> Result<(Vec<String>, bool), GitError> {
    let mut pending = vec![root.to_path_buf()];
    let mut files = Vec::new();
    while let Some(directory) = pending.pop() {
        let mut entries: Vec<_> = fs::read_dir(directory)?.collect::<Result<_, _>>()?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let file_type = entry.file_type()?;
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if !skipped_directory(&entry.file_name()) {
                    pending.push(entry.path());
                }
                continue;
            }
            if file_type.is_file() {
                let relative = entry
                    .path()
                    .strip_prefix(root)
                    .map_err(|error| std::io::Error::other(error.to_string()))?
                    .to_string_lossy()
                    .replace('\\', "/");
                files.push(relative);
                if files.len() > limit {
                    files.sort();
                    files.truncate(limit);
                    return Ok((files, true));
                }
            }
        }
    }
    files.sort();
    Ok((files, false))
}

fn skipped_directory(name: &std::ffi::OsStr) -> bool {
    matches!(name.to_str(), Some("node_modules" | "target" | ".git" | "dist"))
}

fn paths_from_nul(output: &[u8]) -> Vec<String> {
    output
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .map(|path| String::from_utf8_lossy(path).into_owned())
        .collect()
}

fn pathspecs(globs: SearchGlobs<'_>) -> Vec<String> {
    let mut specs = Vec::new();
    if !globs.include.trim().is_empty() {
        specs.push(format!(":(glob){}", globs.include.trim()));
    }
    if !globs.exclude.trim().is_empty() {
        specs.push(format!(":(exclude,glob){}", globs.exclude.trim()));
    }
    specs
}

fn filter_globs(files: Vec<String>, globs: SearchGlobs<'_>) -> Vec<String> {
    files
        .into_iter()
        .filter(|path| globs.include.trim().is_empty() || glob_matches(globs.include.trim(), path))
        .filter(|path| globs.exclude.trim().is_empty() || !glob_matches(globs.exclude.trim(), path))
        .collect()
}

fn glob_matches(pattern: &str, path: &str) -> bool {
    if !pattern.contains('/') {
        return path.split('/').any(|part| glob_matches_path(pattern, part));
    }
    glob_matches_path(pattern, path)
}

fn glob_matches_path(pattern: &str, path: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let path: Vec<char> = path.chars().collect();
    let mut table = vec![vec![None; path.len() + 1]; pattern.len() + 1];
    fn matches(pattern: &[char], path: &[char], pi: usize, si: usize, table: &mut [Vec<Option<bool>>]) -> bool {
        if let Some(result) = table[pi][si] {
            return result;
        }
        let result = if pi == pattern.len() {
            si == path.len()
        } else if pattern[pi] == '*' {
            let double = pattern.get(pi + 1) == Some(&'*');
            let next_pi = pi + if double { 2 } else { 1 };
            (double && pattern.get(pi + 2) == Some(&'/') && matches(pattern, path, pi + 3, si, table))
                || matches(pattern, path, next_pi, si, table)
                || (si < path.len() && (double || path[si] != '/') && matches(pattern, path, pi, si + 1, table))
        } else if si < path.len() && ((pattern[pi] == '?' && path[si] != '/') || pattern[pi] == path[si]) {
            matches(pattern, path, pi + 1, si + 1, table)
        } else {
            false
        };
        table[pi][si] = Some(result);
        result
    }
    matches(&pattern, &path, 0, 0, &mut table)
}

fn matching_files(
    path: &Path,
    query: &str,
    case_sensitive: bool,
    word: bool,
    globs: SearchGlobs<'_>,
) -> Result<Vec<String>, GitError> {
    let is_repo = is_git_worktree(path)?;
    let mut args = vec![
        "grep".to_owned(),
        "-l".to_owned(),
        "-z".to_owned(),
        "-I".to_owned(),
        "--max-count=1".to_owned(),
    ];
    if is_repo {
        args.push("--untracked".to_owned());
    } else {
        args.push("--no-index".to_owned());
    }
    if !case_sensitive {
        args.push("-i".to_owned());
    }
    if word {
        args.push("-w".to_owned());
    }
    args.extend(["-F".to_owned(), "-e".to_owned(), query.to_owned(), "--".to_owned()]);
    if is_repo {
        args.extend(pathspecs(globs));
        return match run(path, &args) {
            Ok(output) => Ok(paths_from_nul(&output)),
            Err(GitError::WorktreeFailed { stderr }) if stderr.is_empty() => Ok(Vec::new()),
            Err(error) => Err(error),
        };
    }
    let (files, _) = walk_files(path, WALK_FILE_LIMIT)?;
    let files = filter_globs(files, globs);
    let mut matches = Vec::new();
    for batch in files.chunks(SEARCH_BATCH_SIZE) {
        let mut batch_args = args.clone();
        batch_args.extend(batch.iter().cloned());
        match run(path, &batch_args) {
            Ok(output) => matches.extend(paths_from_nul(&output)),
            Err(GitError::WorktreeFailed { stderr }) if stderr.is_empty() => {}
            Err(error) => return Err(error),
        }
    }
    Ok(matches)
}

fn replace_text(text: &str, query: &str, replacement: &str, case_sensitive: bool, word: bool) -> (String, usize) {
    let mut result = String::with_capacity(text.len());
    let mut total = 0;
    for segment in text.split_inclusive('\n') {
        let (body, ending) = if let Some(body) = segment.strip_suffix("\r\n") {
            (body, "\r\n")
        } else if let Some(body) = segment.strip_suffix('\n') {
            (body, "\n")
        } else {
            (segment, "")
        };
        let (updated, count) = replace_line(body, query, replacement, case_sensitive, word);
        result.push_str(&updated);
        result.push_str(ending);
        total += count;
    }
    (result, total)
}

fn replace_line(line: &str, query: &str, replacement: &str, case_sensitive: bool, word: bool) -> (String, usize) {
    let mut ranges = Vec::new();
    let mut offset = 0;
    while offset + query.len() <= line.len() {
        let Some((relative, matched)) = line[offset..].char_indices().find_map(|(relative, _)| {
            let start = offset + relative;
            let end = start + query.len();
            let candidate = line.get(start..end)?;
            let equal = if case_sensitive {
                candidate == query
            } else {
                candidate.eq_ignore_ascii_case(query)
            };
            equal.then_some((relative, candidate))
        }) else {
            break;
        };
        let start = offset + relative;
        let end = start + matched.len();
        let before_word = line[..start].chars().next_back().is_some_and(is_word_char);
        let after_word = line[end..].chars().next().is_some_and(is_word_char);
        if !word || (!before_word && !after_word) {
            ranges.push((start, end));
            offset = end;
        } else {
            offset = start + line[start..].chars().next().map_or(1, char::len_utf8);
        }
    }
    if ranges.is_empty() {
        return (line.to_owned(), 0);
    }
    let mut result = String::with_capacity(line.len());
    let mut cursor = 0;
    for (start, end) in &ranges {
        result.push_str(&line[cursor..*start]);
        result.push_str(replacement);
        cursor = *end;
    }
    result.push_str(&line[cursor..]);
    (result, ranges.len())
}

fn is_word_char(character: char) -> bool {
    character == '_' || character.is_alphanumeric()
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn parses_grep_records_and_caps() {
        let out = b"src/a.rs\x003\x005\x00let needle = 1;\nb.txt\x001\x001\x00needle\n";
        let result = parse_grep(out, 1);
        assert_eq!(result.hits.len(), 1);
        assert!(result.truncated);
        assert_eq!(result.hits[0].path, "src/a.rs");
        assert_eq!((result.hits[0].line, result.hits[0].column), (3, 5));
    }

    #[test]
    fn lists_and_searches_a_real_checkout() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join(".gitignore"), "target/\n").unwrap();
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::create_dir_all(dir.join("target")).unwrap();
        std::fs::write(dir.join("src/main.rs"), "fn main() {\n    println!(\"Hello\");\n}\n").unwrap();
        std::fs::write(dir.join("target/out.txt"), "Hello from build output\n").unwrap();
        git(dir, &["add", "src/main.rs", ".gitignore"]);
        git(dir, &["commit", "-q", "-m", "first"]);
        // Untracked and not ignored: listed and searched.
        std::fs::write(dir.join("notes.md"), "say hello\n").unwrap();
        let (files, truncated) = list_files(dir, 100).unwrap();
        assert_eq!(files, [".gitignore", "notes.md", "src/main.rs"]);
        assert!(!truncated);
        let found = search(dir, "hello", false, false, false, 100).unwrap();
        let paths: Vec<_> = found.hits.iter().map(|h| h.path.as_str()).collect();
        assert_eq!(paths, ["notes.md", "src/main.rs"]);
        assert_eq!(found.hits[1].line, 2);
        assert!(search(dir, "hello", true, false, false, 100).unwrap().hits.len() == 1);
        assert!(
            search(dir, "nothing-like-this", false, false, false, 100)
                .unwrap()
                .hits
                .is_empty()
        );
        assert!(search(dir, "pr.ntln", false, false, true, 100).unwrap().hits.len() == 1);
    }

    #[test]
    fn globs_limit_search_and_replacement_and_line_endings_are_preserved() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        fs::create_dir_all(dir.join("src/nested")).unwrap();
        fs::create_dir_all(dir.join("docs")).unwrap();
        fs::write(dir.join("src/nested/a.txt"), b"needle needle\r\n").unwrap();
        fs::write(dir.join("docs/readme.txt"), b"needle\n").unwrap();
        fs::write(dir.join("src/nested/data.bin"), b"needle\0needle").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", "fixture"]);

        let globs = SearchGlobs {
            include: "src/**/*.txt",
            exclude: "",
        };
        let result = search_filtered(dir, "needle", true, false, false, globs, 100).unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].path, "src/nested/a.txt");
        let preview = replace_all(dir, "needle", "token", true, false, globs, true).unwrap();
        assert_eq!(preview, 2);
        assert_eq!(fs::read(dir.join("src/nested/a.txt")).unwrap(), b"needle needle\r\n");
        let changed = replace_all(dir, "needle", "token", true, false, globs, false).unwrap();
        assert_eq!(changed, 2);
        assert_eq!(fs::read(dir.join("src/nested/a.txt")).unwrap(), b"token token\r\n");
        assert_eq!(fs::read(dir.join("docs/readme.txt")).unwrap(), b"needle\n");
        assert_eq!(fs::read(dir.join("src/nested/data.bin")).unwrap(), b"needle\0needle");
    }

    #[test]
    fn non_git_search_and_quick_open_walk_skip_generated_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir_all(dir.join("src")).unwrap();
        for folder in ["node_modules/pkg", "target/debug", ".git/objects", "dist"] {
            fs::create_dir_all(dir.join(folder)).unwrap();
            fs::write(dir.join(folder).join("hidden.txt"), "needle\n").unwrap();
        }
        fs::write(dir.join("src/app.ts"), "needle\n").unwrap();

        let (files, truncated) = list_files(dir, 100).unwrap();
        assert_eq!(files, ["src/app.ts"]);
        assert!(!truncated);
        let result = search_filtered(
            dir,
            "needle",
            true,
            false,
            false,
            SearchGlobs {
                include: "",
                exclude: "",
            },
            100,
        )
        .unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].path, "src/app.ts");
    }

    #[test]
    fn non_git_search_respects_globs() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("docs")).unwrap();
        fs::write(dir.join("src/app.ts"), "needle\n").unwrap();
        fs::write(dir.join("docs/readme.md"), "needle\n").unwrap();

        let result = search_filtered(
            dir,
            "needle",
            true,
            false,
            false,
            SearchGlobs {
                include: "src/**/*.ts",
                exclude: "",
            },
            100,
        )
        .unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].path, "src/app.ts");
    }

    #[test]
    fn glob_matcher_supports_nested_double_star_and_basename_patterns() {
        assert!(glob_matches("src/**/*.rs", "src/main.rs"));
        assert!(glob_matches("src/**/*.rs", "src/nested/lib.rs"));
        assert!(glob_matches("*.rs", "src/main.rs"));
        assert!(!glob_matches("src/**/*.rs", "docs/readme.md"));
    }

    #[test]
    fn replacement_respects_word_boundaries_and_original_line_endings() {
        let (updated, count) = replace_text("word sword word\r\n", "word", "token", true, true);
        assert_eq!(count, 2);
        assert_eq!(updated, "token sword token\r\n");
    }
}
