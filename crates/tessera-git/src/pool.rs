//! Instant task start (M14.13): one ready worktree per worktree folder, checked out ahead of time at the base branch's
//! commit with no branch (`<root>/.tessera-ready`). A new task whose base is at that commit claims it: the task branch
//! is created there, the worktree is moved to the task's folder and switched to the branch, which changes no file. So
//! the slow part of a new worktree (writing every file) is already done. Local repositories only.
use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
};

use crate::{GitError, Repo, branch_delete, check_branch_name, remote, revision, run};

/// The ready worktree's folder name inside a worktree root. A task slug never starts with a dot, so it never clashes.
pub const READY_NAME: &str = ".tessera-ready";

/// The ready worktree of a worktree root.
pub fn ready_path(root: &Path) -> PathBuf {
    root.join(READY_NAME)
}

/// The path is a ready worktree (to keep it out of the worktree lists people see).
pub fn is_ready_path(path: &Path) -> bool {
    path.file_name() == Some(OsStr::new(READY_NAME))
}

fn commit_of(path: &Path, rev: &str) -> Result<String, GitError> {
    revision(rev)?;
    let out = run(path, ["rev-parse", "--verify", "--quiet", &format!("{rev}^{{commit}}")])?;
    Ok(String::from_utf8_lossy(&out).trim().to_owned())
}

/// The ready worktree is a registered, clean, detached checkout of `commit`.
fn ready_at(slot: &Path, commit: &str) -> bool {
    if !slot.join(".git").exists() {
        return false;
    }
    let head = run(slot, ["rev-parse", "HEAD"]).map(|out| String::from_utf8_lossy(&out).trim().to_owned());
    let detached = run(slot, ["symbolic-ref", "-q", "HEAD"]).is_err();
    let clean = run(slot, ["status", "--porcelain", "--untracked-files=normal"]).is_ok_and(|out| out.is_empty());
    head.is_ok_and(|head| head == commit) && detached && clean
}

/// Makes the ready worktree of `root` a clean checkout of `base`'s commit: creates it, or moves a clean one there
/// (only the files that differ are written). Returns false when it cannot be made ready (a remote repository, a
/// changed or broken folder), which leaves things as they were.
///
/// # Errors
/// Git failures while creating it.
pub fn fill(repo: &Repo, root: &Path, base: &str) -> Result<bool, GitError> {
    if remote::is_remote(&repo.root) || remote::is_remote(root) {
        return Ok(false);
    }
    let commit = commit_of(&repo.root, base)?;
    let slot = ready_path(root);
    if slot.exists() {
        if ready_at(&slot, &commit) {
            return Ok(true);
        }
        let clean = run(&slot, ["status", "--porcelain"]).is_ok_and(|out| out.is_empty());
        let detached = run(&slot, ["symbolic-ref", "-q", "HEAD"]).is_err();
        if !clean || !detached {
            return Ok(false);
        }
        run(&slot, ["checkout", "--quiet", "--detach", &commit])?;
        return Ok(ready_at(&slot, &commit));
    }
    std::fs::create_dir_all(root)?;
    run(
        &repo.root,
        [
            OsStr::new("worktree"),
            OsStr::new("add"),
            OsStr::new("--quiet"),
            OsStr::new("--detach"),
            OsStr::new("--"),
            slot.as_os_str(),
            OsStr::new(&commit),
        ],
    )?;
    Ok(ready_at(&slot, &commit))
}

/// Removes only the registered ready worktree owned by `root`.
pub fn remove_ready(repo: &Repo, root: &Path) -> Result<bool, GitError> {
    let slot = ready_path(root);
    let registered = crate::worktree_list(&repo.root)?.iter().any(|worktree| {
        let path = Path::new(&worktree.path);
        path == slot
            || path
                .canonicalize()
                .ok()
                .zip(slot.canonicalize().ok())
                .is_some_and(|(path, slot)| path == slot)
    });
    if !registered {
        return Ok(false);
    }
    crate::worktree_remove(repo, &slot, true)?;
    Ok(true)
}

/// Gives the ready worktree next to `path` to a new task: creates `branch` at `base`, moves the worktree to `path` and
/// checks the branch out there. Returns false, changing nothing, when no ready worktree is at `base`'s commit.
///
/// # Errors
/// Git failures after the claim began; the branch it made is deleted again and the worktree goes back.
pub fn claim(repo: &Repo, branch: &str, path: &Path, base: &str) -> Result<bool, GitError> {
    let Some(root) = path.parent() else {
        return Ok(false);
    };
    if remote::is_remote(&repo.root) || path.exists() || check_branch_name(branch).is_err() {
        return Ok(false);
    }
    let slot = ready_path(root);
    let Ok(commit) = commit_of(&repo.root, base) else {
        return Ok(false);
    };
    if !ready_at(&slot, &commit) {
        return Ok(false);
    }
    run(&repo.root, ["branch", "--", branch, &commit])?;
    let moved = run(
        &repo.root,
        [
            OsStr::new("worktree"),
            OsStr::new("move"),
            OsStr::new("--"),
            slot.as_os_str(),
            path.as_os_str(),
        ],
    );
    if let Err(error) = moved {
        let _ = branch_delete(repo, branch, true);
        return Err(error);
    }
    if let Err(error) = run(path, ["switch", "--quiet", branch]) {
        // Put the worktree back where it was ready, and take the branch away.
        let _ = run(
            &repo.root,
            [
                OsStr::new("worktree"),
                OsStr::new("move"),
                OsStr::new("--"),
                path.as_os_str(),
                slot.as_os_str(),
            ],
        );
        let _ = branch_delete(repo, branch, true);
        return Err(error);
    }
    tracing::info!(branch, path = %path.display(), "claimed the ready worktree");
    Ok(true)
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
    fn fills_claims_and_refills_a_ready_worktree() {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("repo");
        std::fs::create_dir_all(&main).unwrap();
        git(&main, &["init", "-q", "-b", "main"]);
        // Windows runners set core.autocrlf, which would check a.txt out with CRLF in the worktrees.
        git(&main, &["config", "core.autocrlf", "false"]);
        std::fs::write(main.join("a.txt"), "one\n").unwrap();
        git(&main, &["add", "a.txt"]);
        git(&main, &["commit", "-q", "-m", "first"]);
        let repo = Repo::open(&main).unwrap();
        let root = tmp.path().join("worktrees");

        assert!(fill(&repo, &root, "main").unwrap());
        assert!(fill(&repo, &root, "main").unwrap(), "a second fill keeps the ready one");
        let task = root.join("login");
        assert!(claim(&repo, "tessera/login", &task, "main").unwrap());
        assert!(!ready_path(&root).exists());
        assert_eq!(std::fs::read_to_string(task.join("a.txt")).unwrap(), "one\n");
        let head = run(&task, ["symbolic-ref", "--short", "HEAD"]).unwrap();
        assert_eq!(String::from_utf8_lossy(&head).trim(), "tessera/login");

        // Nothing is ready now: a claim changes nothing.
        assert!(!claim(&repo, "tessera/other", &root.join("other"), "main").unwrap());

        // The base moves on: a refill follows it.
        assert!(fill(&repo, &root, "main").unwrap());
        std::fs::write(main.join("a.txt"), "two\n").unwrap();
        git(&main, &["commit", "-q", "-am", "second"]);
        assert!(!claim(&repo, "tessera/stale", &root.join("stale"), "main").unwrap());
        assert!(fill(&repo, &root, "main").unwrap());
        assert_eq!(
            std::fs::read_to_string(ready_path(&root).join("a.txt")).unwrap(),
            "two\n"
        );

        // A changed ready worktree is left alone.
        std::fs::write(ready_path(&root).join("a.txt"), "edited\n").unwrap();
        assert!(!claim(&repo, "tessera/dirty", &root.join("dirty"), "main").unwrap());
        assert!(!fill(&repo, &root, "main").unwrap());
    }

    #[test]
    fn removes_only_the_ready_worktree() {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("repo");
        std::fs::create_dir_all(&main).unwrap();
        git(&main, &["init", "-q", "-b", "main"]);
        // Windows runners set core.autocrlf, which would check a.txt out with CRLF in the worktrees.
        git(&main, &["config", "core.autocrlf", "false"]);
        std::fs::write(main.join("a.txt"), "one\n").unwrap();
        git(&main, &["add", "a.txt"]);
        git(&main, &["commit", "-q", "-m", "first"]);
        let repo = Repo::open(&main).unwrap();
        let root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&root).unwrap();
        let kept_file = root.join("keep.txt");
        std::fs::write(&kept_file, "keep\n").unwrap();
        let task = root.join("task");
        git(
            &main,
            &["worktree", "add", "-q", "--detach", task.to_str().unwrap(), "main"],
        );

        assert!(fill(&repo, &root, "main").unwrap());
        assert!(remove_ready(&repo, &root).unwrap());
        assert!(!ready_path(&root).exists());
        assert!(task.join("a.txt").exists());
        assert_eq!(std::fs::read_to_string(kept_file).unwrap(), "keep\n");
        assert!(!remove_ready(&repo, &root).unwrap());
    }
}
