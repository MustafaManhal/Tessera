//! Disk usage and clean build files (M14.17): how much a checkout takes, how much of that git ignores (build output,
//! dependencies, caches), and removing only those ignored files with `git clean -X`. Environment files (`.env*`) and
//! the paths a caller keeps (a project's copied files) are never removed.
use std::{ffi::OsString, path::Path};

use crate::{GitError, run};

/// What a checkout takes on disk.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct DiskUsage {
    /// Every file below the folder, `.git` included (a linked worktree's `.git` is a small file).
    pub total: u64,
    /// The files git ignores, which Clean would remove.
    pub ignored: u64,
}

/// Size of a file, or of a folder's files, without following symbolic links.
pub fn size_of(path: &Path) -> u64 {
    let Ok(meta) = path.symlink_metadata() else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    let mut total = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.path().symlink_metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                total += meta.len();
            }
        }
    }
    total
}

/// The `git clean` arguments after the mode: ignored files only, folders too, keeping `.env*` and `keep`.
fn clean_args(mode: &str, keep: &[String]) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec!["clean".into(), mode.into(), "-d".into(), "-X".into()];
    for pattern in [".env", ".env.*"]
        .iter()
        .map(|p| (*p).to_owned())
        .chain(keep.iter().cloned())
    {
        let pattern = pattern.trim().trim_start_matches('/').to_owned();
        if pattern.is_empty() || pattern.starts_with('!') {
            continue;
        }
        args.push("-e".into());
        args.push(format!("!{pattern}").into());
        args.push("-e".into());
        args.push(format!("!/{pattern}").into());
    }
    args.push("--".into());
    args
}

/// The ignored files and folders `git clean -X` would remove, relative to `path`.
///
/// # Errors
/// Git failures.
pub fn ignored_entries(path: &Path, keep: &[String]) -> Result<Vec<String>, GitError> {
    let out = run(path, clean_args("-n", keep))?;
    Ok(String::from_utf8_lossy(&out)
        .lines()
        .filter_map(|line| line.strip_prefix("Would remove "))
        .map(|entry| entry.trim_end_matches('/').to_owned())
        .collect())
}

/// What the checkout at `path` takes, and how much of it is ignored.
///
/// # Errors
/// Git failures.
pub fn disk_usage(path: &Path, keep: &[String]) -> Result<DiskUsage, GitError> {
    let ignored = ignored_entries(path, keep)?
        .iter()
        .map(|entry| size_of(&path.join(entry)))
        .sum();
    Ok(DiskUsage {
        total: size_of(path),
        ignored,
    })
}

/// Removes the ignored files of the checkout at `path` (never `.env*` or `keep`). Returns the bytes freed.
///
/// # Errors
/// Git failures.
pub fn clean_ignored(path: &Path, keep: &[String]) -> Result<u64, GitError> {
    let before = disk_usage(path, keep)?.ignored;
    run(path, clean_args("-f", keep))?;
    let after = disk_usage(path, keep)?.ignored;
    Ok(before.saturating_sub(after))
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
    fn measures_and_cleans_only_ignored_files_and_keeps_env_files() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join(".gitignore"), "target/\n.env\n.env.local\nkept.txt\n").unwrap();
        std::fs::write(dir.join("main.rs"), "fn main() {}\n").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", "first"]);
        std::fs::create_dir_all(dir.join("target/debug")).unwrap();
        std::fs::write(dir.join("target/debug/app"), vec![0u8; 1000]).unwrap();
        std::fs::write(dir.join(".env"), "SECRET=1\n").unwrap();
        std::fs::write(dir.join(".env.local"), "SECRET=2\n").unwrap();
        std::fs::write(dir.join("kept.txt"), "copied\n").unwrap();
        std::fs::write(dir.join("notes.txt"), "untracked, not ignored\n").unwrap();
        let keep = vec!["kept.txt".to_owned()];

        assert_eq!(ignored_entries(dir, &keep).unwrap(), ["target"]);
        let usage = disk_usage(dir, &keep).unwrap();
        assert_eq!(usage.ignored, 1000);
        assert!(usage.total > 1000);
        assert_eq!(clean_ignored(dir, &keep).unwrap(), 1000);
        assert!(!dir.join("target").exists());
        for file in [".env", ".env.local", "kept.txt", "notes.txt", "main.rs"] {
            assert!(dir.join(file).exists(), "{file} stays");
        }
    }
}
