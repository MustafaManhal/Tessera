//! Executable discovery. The caller supplies PATH from the PTY login environment.
use crate::AgentDefinition;
use std::{
    collections::BTreeMap,
    ffi::OsStr,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant, SystemTime},
};

pub const VERSION_TIMEOUT: Duration = Duration::from_secs(3);
#[derive(Debug, Clone, Default)]
pub struct Detection {
    pub binary_path: Option<PathBuf>,
    pub version: Option<String>,
    pub error: Option<String>,
}
/// One finished `--version` probe: the definition's index, the binary, its mtime and the outcome.
type Probed = (usize, PathBuf, Option<SystemTime>, Result<Option<String>, String>);
#[derive(Default)]
pub struct Detector {
    /// Also look in the usual install folders after PATH (the app does; tests with a fixed PATH do not).
    wide: bool,
    cache: BTreeMap<PathBuf, (Option<SystemTime>, Vec<String>, Detection)>,
}
/// PATHEXT expansion is pure so Windows behavior can be tested on macOS.
pub fn binary_candidates(binary: &str, windows: bool, pathext: &str) -> Vec<String> {
    if !windows || Path::new(binary).extension().is_some() {
        return vec![binary.into()];
    }
    // The bare name comes last: on Windows an npm shim without an extension is a shell script that cannot be started.
    let mut names: Vec<String> = Vec::new();
    for ext in pathext
        .split(';')
        .filter(|e| e.starts_with('.') && e.len() > 1 && !e.contains(['/', '\\']))
    {
        names.push(format!("{binary}{ext}"));
        // Allows platform-independent tests on a case-sensitive filesystem.
        let lower = format!("{binary}{}", ext.to_ascii_lowercase());
        if !names.contains(&lower) {
            names.push(lower);
        }
    }
    names.push(binary.into());
    names
}
/// `std::fs::canonicalize` on Windows returns `\\?\C:\...`, which cmd.exe and many tools reject; drop that prefix.
pub fn plain_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.chars().nth(1) == Some(':') => PathBuf::from(rest),
        _ => path,
    }
}
pub fn find_binary(binaries: &[String], path: &OsStr, windows: bool, pathext: &str) -> Option<PathBuf> {
    find_binary_in(binaries, path, &[], windows, pathext)
}

/// Like `find_binary`, then the folders where agent CLIs and Node tools usually live (see `extra_search_dirs`).
pub fn find_binary_wide(binaries: &[String], path: &OsStr, windows: bool, pathext: &str) -> Option<PathBuf> {
    // The login shell's PATH first; then the places agent CLIs and Node tools are commonly installed, because a program
    // installed from another terminal app, a version manager or an installer script may not be on that PATH.
    let home = std::env::var_os(if windows { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let extra = extra_search_dirs(home.as_deref(), appdata.as_deref(), local.as_deref(), windows);
    find_binary_in(binaries, path, &extra, windows, pathext)
}

/// What to type in a terminal to run the first of `binaries` found, searched like [`find_binary_wide`]: the bare name
/// when it is on the login shell's PATH (`claude`), otherwise the full path of the file found. Never resolved through
/// links: `~/.local/bin/claude` links into a folder per version and an npm tool links to its `.js` entry file, and
/// neither is what a user types.
pub fn typed_command_wide(binaries: &[String], path: &OsStr, windows: bool, pathext: &str) -> Option<String> {
    let home = std::env::var_os(if windows { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let extra = extra_search_dirs(home.as_deref(), appdata.as_deref(), local.as_deref(), windows);
    typed_command_in(binaries, path, &extra, windows, pathext)
}

/// [`typed_command_wide`] with the extra directories given.
pub fn typed_command_in(
    binaries: &[String],
    path: &OsStr,
    extra: &[PathBuf],
    windows: bool,
    pathext: &str,
) -> Option<String> {
    let (binary, file, on_path) = locate_in(binaries, path, extra, windows, pathext)?;
    Some(if on_path {
        binary
    } else {
        file.to_string_lossy().into_owned()
    })
}

/// The file found for the first of `binaries`, searched like [`find_binary_wide`] but not resolved through links: the
/// link in `~/.local/bin` the user's shell runs, not the versioned file it points to. What an uninstall removes.
pub fn locate_wide(binaries: &[String], path: &OsStr, windows: bool, pathext: &str) -> Option<PathBuf> {
    let home = std::env::var_os(if windows { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let extra = extra_search_dirs(home.as_deref(), appdata.as_deref(), local.as_deref(), windows);
    locate_in(binaries, path, &extra, windows, pathext).map(|(_, file, _)| file)
}

/// The binary name found, its unresolved file, and whether it was on PATH (not only in an extra folder).
fn locate_in(
    binaries: &[String],
    path: &OsStr,
    extra: &[PathBuf],
    windows: bool,
    pathext: &str,
) -> Option<(String, PathBuf, bool)> {
    let on_path: Vec<PathBuf> = std::env::split_paths(path)
        .filter(|d| !d.as_os_str().is_empty())
        .collect();
    for binary in binaries {
        for (index, directory) in on_path.iter().chain(extra.iter()).enumerate() {
            for candidate in binary_candidates(binary, windows, pathext) {
                let file = directory.join(candidate);
                if is_executable(&file, windows) {
                    return Some((binary.clone(), file, index < on_path.len()));
                }
            }
        }
    }
    None
}

/// Directories to look in after PATH. Only directories that exist are returned; version-manager folders with one
/// folder per Node version (nvm, fnm, mise) are expanded, newest name last so it is tried first.
pub fn extra_search_dirs(
    home: Option<&Path>,
    appdata: Option<&Path>,
    local: Option<&Path>,
    windows: bool,
) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let mut expand = |parent: PathBuf, tail: &str| {
        if let Ok(read) = std::fs::read_dir(&parent) {
            let mut versions: Vec<PathBuf> = read.filter_map(Result::ok).map(|e| e.path()).collect();
            versions.sort();
            versions.reverse();
            candidates.extend(versions.into_iter().map(|v| v.join(tail)));
        }
    };
    if let Some(home) = home {
        if windows {
            expand(home.join(".volta").join("tools").join("image").join("node"), "");
        } else {
            expand(home.join(".nvm").join("versions").join("node"), "bin");
            expand(home.join(".fnm").join("node-versions"), "installation/bin");
            expand(home.join(".local/share/fnm/node-versions"), "installation/bin");
            expand(home.join(".local/share/mise/installs/node"), "bin");
        }
    }
    if windows {
        if let Some(appdata) = appdata {
            candidates.push(appdata.join("npm"));
        }
        if let Some(local) = local {
            for tail in [
                "pnpm",
                "Volta/bin",
                "Microsoft/WinGet/Links",
                "Programs/claude",
                "Programs/Cursor/resources/app/bin",
            ] {
                candidates.push(local.join(tail));
            }
        }
        if let Some(home) = home {
            for tail in [
                ".bun/bin",
                ".cargo/bin",
                "scoop/shims",
                ".local/bin",
                ".claude/local",
                ".opencode/bin",
                ".factory/bin",
                ".antigravity/bin",
                ".omp/bin",
                ".grok/bin",
                ".qoder/bin",
                ".mimo/bin",
                ".kimi/bin",
            ] {
                candidates.push(home.join(tail));
            }
        }
        candidates.push(PathBuf::from(r"C:\Program Files\nodejs"));
    } else {
        if let Some(home) = home {
            for tail in [
                ".local/bin",
                ".claude/local",
                ".opencode/bin",
                ".npm-global/bin",
                ".bun/bin",
                ".cargo/bin",
                ".deno/bin",
                "go/bin",
                ".volta/bin",
                ".asdf/shims",
                ".pyenv/shims",
                ".local/share/pnpm",
                "Library/pnpm",
                ".yarn/bin",
                ".config/yarn/global/node_modules/.bin",
                ".local/share/mise/shims",
                ".local/share/uv/tools",
                ".factory/bin",
                ".antigravity/bin",
                ".omp/bin",
                ".grok/bin",
                ".qoder/bin",
                ".mimo/bin",
                ".kimi/bin",
            ] {
                candidates.push(home.join(tail));
            }
        }
        for dir in [
            "/opt/homebrew/bin",
            "/opt/homebrew/sbin",
            "/usr/local/bin",
            "/usr/local/sbin",
            "/opt/local/bin",
            "/snap/bin",
        ] {
            candidates.push(PathBuf::from(dir));
        }
    }
    // Script installers put their CLI in a folder of their own in the home folder (`~/.kilo/bin`, `~/.foo/bin`): look in
    // every such `~/.<name>/bin`, so an agent installed from a terminal is found even when its folder is not on PATH.
    if let Some(home) = home
        && let Ok(read) = std::fs::read_dir(home)
    {
        let mut own: Vec<PathBuf> = read
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().starts_with('.'))
            .map(|entry| entry.path().join("bin"))
            .collect();
        own.sort();
        candidates.extend(own);
    }
    let mut seen = Vec::new();
    candidates
        .into_iter()
        .filter(|dir| dir.is_dir())
        .filter(|dir| {
            let fresh = !seen.contains(dir);
            seen.push(dir.clone());
            fresh
        })
        .collect()
}

/// `find_binary` with the extra directories given: PATH is searched first, then `extra`.
pub fn find_binary_in(
    binaries: &[String],
    path: &OsStr,
    extra: &[PathBuf],
    windows: bool,
    pathext: &str,
) -> Option<PathBuf> {
    let on_path: Vec<PathBuf> = std::env::split_paths(path)
        .filter(|d| !d.as_os_str().is_empty())
        .collect();
    for binary in binaries {
        for directory in on_path.iter().chain(extra.iter()) {
            for candidate in binary_candidates(binary, windows, pathext) {
                let file = directory.join(candidate);
                if is_executable(&file, windows) {
                    return Some(plain_path(std::fs::canonicalize(&file).unwrap_or(file)));
                }
            }
        }
    }
    None
}
fn is_executable(path: &Path, windows: bool) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    if !windows {
        use std::os::unix::fs::PermissionsExt;
        return metadata.permissions().mode() & 0o111 != 0;
    }
    let _ = windows;
    true
}

/// Refuse to start a Windows `.exe` (or extensionless executable) unless it has a PE signature.
/// npm can leave a tiny DOS placeholder when an agent's postinstall was blocked; CreateProcess may show a system
/// “Unsupported 16-Bit Application” dialog for it instead of returning a normal spawn error.
///
/// npm puts a `.cmd` shim on PATH, not the `.exe` itself, so a shim is followed to the executables it starts.
pub fn validate_windows_binary(path: &Path) -> Result<(), String> {
    match path.extension().and_then(OsStr::to_str) {
        Some(ext) if ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat") => shim_executables(path)
            .iter()
            .try_for_each(|target| validate_pe_image(target)),
        Some(ext) if !ext.eq_ignore_ascii_case("exe") => Ok(()),
        _ => validate_pe_image(path),
    }
}

/// The existing `.exe` files a package manager's `.cmd` shim names relative to its own folder: `"%dp0%\\...exe"` (npm)
/// or `"%~dp0\\...exe"` (pnpm, yarn). Empty for any other script.
fn shim_executables(shim: &Path) -> Vec<PathBuf> {
    const SHIM_LIMIT: u64 = 64 * 1024;
    let Some(folder) = shim.parent() else {
        return Vec::new();
    };
    let mut bytes = Vec::new();
    if std::fs::File::open(shim)
        .and_then(|file| file.take(SHIM_LIMIT).read_to_end(&mut bytes))
        .is_err()
    {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&bytes);
    let mut targets = Vec::new();
    for quoted in text.lines().flat_map(|line| line.split('"').skip(1).step_by(2)) {
        let Some(relative) = quoted.strip_prefix("%dp0%").or_else(|| quoted.strip_prefix("%~dp0")) else {
            continue;
        };
        if !relative.to_ascii_lowercase().ends_with(".exe") {
            continue;
        }
        let target = relative
            .split(['\\', '/'])
            .filter(|part| !part.is_empty())
            .fold(folder.to_path_buf(), |path, part| path.join(part));
        // A shim also names an optional `node.exe` beside it, which is usually not there.
        if target.is_file() && !targets.contains(&target) {
            targets.push(target);
        }
    }
    targets
}

fn validate_pe_image(path: &Path) -> Result<(), String> {
    let invalid = || {
        format!(
            "{} is not a valid Windows executable. This can happen when npm blocked the agent's install script. Repair or reinstall the agent so its native Windows binary is installed.",
            path.display()
        )
    };
    let mut file = std::fs::File::open(path).map_err(|_| invalid())?;
    let mut dos = [0_u8; 64];
    file.read_exact(&mut dos).map_err(|_| invalid())?;
    if &dos[..2] != b"MZ" {
        return Err(invalid());
    }
    let pe_offset = u32::from_le_bytes(dos[0x3c..0x40].try_into().expect("four byte field"));
    if !(64..=1_048_576).contains(&pe_offset) {
        return Err(invalid());
    }
    file.seek(SeekFrom::Start(u64::from(pe_offset)))
        .map_err(|_| invalid())?;
    let mut signature = [0_u8; 4];
    file.read_exact(&mut signature).map_err(|_| invalid())?;
    if &signature != b"PE\0\0" {
        return Err(invalid());
    }
    Ok(())
}
impl Detector {
    /// A detector that also searches the usual install folders for agent CLIs.
    pub fn wide() -> Self {
        Self {
            wide: true,
            ..Self::default()
        }
    }

    pub fn detect(&mut self, def: &AgentDefinition, path: &OsStr, pathext: &str, rescan: bool) -> Detection {
        self.detect_all(std::slice::from_ref(def), path, pathext, rescan)
            .pop()
            .unwrap_or_default()
    }

    /// Detects every definition, in order. The `--version` probes that are not cached run at the same time, so a
    /// catalog with several installed agents takes about as long as its slowest CLI, not the sum of them all.
    pub fn detect_all(
        &mut self,
        defs: &[AgentDefinition],
        path: &OsStr,
        pathext: &str,
        rescan: bool,
    ) -> Vec<Detection> {
        // Found binaries and cache hits first; what is left needs a probe.
        let mut results: Vec<Option<Detection>> = Vec::with_capacity(defs.len());
        let mut probes: Vec<(usize, PathBuf, Option<SystemTime>)> = Vec::new();
        for (index, def) in defs.iter().enumerate() {
            let found = if self.wide {
                find_binary_wide(&def.binaries, path, cfg!(windows), pathext)
            } else {
                find_binary(&def.binaries, path, cfg!(windows), pathext)
            };
            let Some(binary) = found else {
                results.push(Some(Detection::default()));
                continue;
            };
            let mtime = binary.metadata().ok().and_then(|m| m.modified().ok());
            if !rescan
                && let Some((old, args, value)) = self.cache.get(&binary)
                && *old == mtime
                && args == &def.version_cmd
            {
                results.push(Some(value.clone()));
                continue;
            }
            results.push(None);
            probes.push((index, binary, mtime));
        }
        // Replace the declared command name with the located executable. Never pass through a shell.
        let probed: Vec<Probed> = std::thread::scope(|scope| {
            let handles: Vec<_> = probes
                .into_iter()
                .map(|(index, binary, mtime)| {
                    let args = &defs[index].version_cmd;
                    scope.spawn(move || {
                        let result = probe_version(&binary, args.get(1..).unwrap_or(&[]), path, VERSION_TIMEOUT);
                        (index, binary, mtime, result)
                    })
                })
                .collect();
            handles.into_iter().filter_map(|handle| handle.join().ok()).collect()
        });
        for (index, binary, mtime, result) in probed {
            let (version, error) = match result {
                Ok(v) => (v, None),
                Err(e) => (None, Some(e)),
            };
            let detection = Detection {
                binary_path: Some(binary.clone()),
                version,
                error,
            };
            self.cache
                .insert(binary, (mtime, defs[index].version_cmd.clone(), detection.clone()));
            results[index] = Some(detection);
        }
        results.into_iter().map(Option::unwrap_or_default).collect()
    }
}
/// Drain bounded output while polling the child so a full pipe cannot defeat the deadline.
/// Reader threads are not joined: an inherited pipe in a grandchild cannot hold up the caller.
pub fn probe_version(
    binary: &Path,
    args: &[String],
    path: &OsStr,
    timeout: Duration,
) -> Result<Option<String>, String> {
    if cfg!(windows) {
        validate_windows_binary(binary)?;
    }
    let mut command = Command::new(binary);
    command
        .args(args)
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("The version command could not start: {e}."))?;
    let (tx, rx) = mpsc::channel();
    for mut stream in [
        Box::new(child.stdout.take().expect("piped stdout")) as Box<dyn Read + Send>,
        Box::new(child.stderr.take().expect("piped stderr")),
    ] {
        let tx = tx.clone();
        thread::spawn(move || {
            let mut captured = Vec::new();
            let mut chunk = [0; 4096];
            while let Ok(n) = stream.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                let keep = n.min(65536_usize.saturating_sub(captured.len()));
                captured.extend_from_slice(&chunk[..keep]);
            }
            let _ = tx.send(captured);
        });
    }
    drop(tx);
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return Err(format!("The version command exited with {status}."));
                }
                let mut outputs = Vec::new();
                for _ in 0..2 {
                    if let Ok(output) = rx.recv_timeout(Duration::from_millis(50)) {
                        outputs.extend(output);
                        outputs.push(b'\n');
                    }
                }
                return Ok(parse_version(&String::from_utf8_lossy(&outputs)));
            }
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(10)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The version command timed out.".into());
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("The version command could not be read: {e}."));
            }
        }
    }
}
pub fn parse_version(text: &str) -> Option<String> {
    // Numeric releases, optional prerelease/build suffix, and date-based Cursor releases.
    regex::Regex::new(r"(?i)\bv?(\d+(?:\.\d+)+(?:[-+][A-Za-z0-9.-]+)?)\b")
        .expect("constant regex")
        .captures(text)
        .map(|m| m[1].into())
}

#[cfg(test)]
mod windows_binary_tests {
    use super::*;

    #[test]
    fn rejects_an_npm_placeholder_before_a_windows_process_is_started() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("opencode.exe");
        std::fs::write(&path, b"MZ npm install script was blocked").unwrap();

        let error = validate_windows_binary(&path).unwrap_err();
        assert!(error.contains("not a valid Windows executable"));
        assert!(error.contains("Repair or reinstall"));

        let extensionless = dir.path().join("opencode");
        std::fs::write(&extensionless, b"MZ npm install script was blocked").unwrap();
        assert!(validate_windows_binary(&extensionless).is_err());
    }

    #[test]
    fn accepts_a_pe_image_and_does_not_treat_command_shims_as_pe_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("opencode.exe");
        let mut image = vec![0_u8; 0x84];
        image[..2].copy_from_slice(b"MZ");
        image[0x3c..0x40].copy_from_slice(&0x80_u32.to_le_bytes());
        image[0x80..0x84].copy_from_slice(b"PE\0\0");
        std::fs::write(&path, image).unwrap();
        assert!(validate_windows_binary(&path).is_ok());

        let shim = dir.path().join("opencode.cmd");
        std::fs::write(&shim, b"@echo off").unwrap();
        assert!(validate_windows_binary(&shim).is_ok());
    }

    #[test]
    fn follows_an_npm_shim_to_the_placeholder_it_would_start() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("node_modules").join("opencode-ai").join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let exe = bin.join("opencode.exe");
        // The text opencode-ai ships in place of its binary until postinstall runs.
        std::fs::write(
            &exe,
            "echo \"Error: opencode-ai's postinstall script was not run.\" >&2\n",
        )
        .unwrap();
        let npm = dir.path().join("opencode.cmd");
        std::fs::write(
            &npm,
            "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\
             \"%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe\"   %*\r\n",
        )
        .unwrap();
        let pnpm = dir.path().join("pnpm.CMD");
        std::fs::write(
            &pnpm,
            "@SETLOCAL\r\n@\"%~dp0\\node_modules\\opencode-ai\\bin\\opencode.exe\" %*\r\n",
        )
        .unwrap();
        for shim in [&npm, &pnpm] {
            let error = validate_windows_binary(shim).unwrap_err();
            assert!(
                error.contains("opencode.exe is not a valid Windows executable"),
                "{error}"
            );
        }

        let mut image = vec![0_u8; 0x84];
        image[..2].copy_from_slice(b"MZ");
        image[0x3c..0x40].copy_from_slice(&0x80_u32.to_le_bytes());
        image[0x80..0x84].copy_from_slice(b"PE\0\0");
        std::fs::write(&exe, image).unwrap();
        assert!(validate_windows_binary(&npm).is_ok());
        assert!(validate_windows_binary(&pnpm).is_ok());
    }

    #[test]
    fn a_node_shim_is_not_refused_for_a_missing_node_exe_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let shim = dir.path().join("codex.cmd");
        std::fs::write(
            &shim,
            "IF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n)\r\n\"%_prog%\" \"%dp0%\\x.js\" %*\r\n",
        )
        .unwrap();
        assert!(validate_windows_binary(&shim).is_ok());
    }
}

#[cfg(test)]
#[cfg(unix)]
mod extra_dirs_tests {
    use super::*;
    use std::fs;

    #[cfg(unix)]
    fn make_tool(dir: &Path, name: &str) {
        use std::os::unix::fs::PermissionsExt;
        fs::create_dir_all(dir).unwrap();
        let file = dir.join(name);
        fs::write(&file, "#!/bin/sh\n").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_tool_outside_path_is_found_in_the_usual_install_folders() {
        let home = tempfile::tempdir().unwrap();
        make_tool(&home.path().join(".npm-global/bin"), "gemini");
        make_tool(&home.path().join(".nvm/versions/node/v18.0.0/bin"), "amp");
        make_tool(&home.path().join(".nvm/versions/node/v22.1.0/bin"), "amp");
        make_tool(&home.path().join(".local/bin"), "aider");
        let extra = extra_search_dirs(Some(home.path()), None, None, false);
        assert!(extra.iter().any(|d| d.ends_with(".npm-global/bin")));
        // The newest Node version comes first.
        let amp = find_binary_in(&["amp".into()], OsStr::new(""), &extra, false, "").unwrap();
        assert!(amp.to_string_lossy().contains("v22.1.0"), "{amp:?}");
        for tool in ["gemini", "aider"] {
            assert!(
                find_binary_in(&[tool.into()], OsStr::new(""), &extra, false, "").is_some(),
                "{tool}"
            );
        }
        assert!(find_binary_in(&["nothere".into()], OsStr::new(""), &extra, false, "").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn a_tool_in_its_own_home_folder_is_found() {
        // An installer script that puts its CLI in `~/.<name>/bin`, a folder no list names.
        let home = tempfile::tempdir().unwrap();
        make_tool(&home.path().join(".kilo/bin"), "kilo");
        fs::create_dir_all(home.path().join(".cache")).unwrap();
        let extra = extra_search_dirs(Some(home.path()), None, None, false);
        assert!(extra.iter().any(|d| d.ends_with(".kilo/bin")));
        assert!(!extra.iter().any(|d| d.ends_with(".cache/bin")));
        assert!(find_binary_in(&["kilo".into()], OsStr::new(""), &extra, false, "").is_some());
    }

    #[cfg(unix)]
    #[test]
    fn path_wins_over_the_extra_folders_and_missing_folders_are_skipped() {
        let home = tempfile::tempdir().unwrap();
        let on_path = tempfile::tempdir().unwrap();
        make_tool(on_path.path(), "tool");
        make_tool(&home.path().join(".local/bin"), "tool");
        let extra = extra_search_dirs(Some(home.path()), None, None, false);
        let found = find_binary_in(&["tool".into()], on_path.path().as_os_str(), &extra, false, "").unwrap();
        assert!(found.starts_with(fs::canonicalize(on_path.path()).unwrap()));
        assert!(extra.iter().all(|d| d.is_dir()));
    }

    #[cfg(unix)]
    #[test]
    fn the_typed_command_is_the_name_on_path_or_the_unresolved_path() {
        let home = tempfile::tempdir().unwrap();
        let on_path = tempfile::tempdir().unwrap();
        // `claude` on PATH is a link into a folder per version: the user types `claude`, not `2.1.332`.
        let versions = home.path().join("versions");
        make_tool(&versions, "2.1.332");
        std::os::unix::fs::symlink(versions.join("2.1.332"), on_path.path().join("claude")).unwrap();
        // `qwen` only in an nvm folder off PATH, linking to its `.js` entry: the link's own path is typed.
        let entry = home.path().join("lib/node_modules/qwen/cli-entry.js");
        make_tool(entry.parent().unwrap(), "cli-entry.js");
        let bin = home.path().join(".nvm/versions/node/v22.0.0/bin");
        fs::create_dir_all(&bin).unwrap();
        std::os::unix::fs::symlink(&entry, bin.join("qwen")).unwrap();
        let extra = extra_search_dirs(Some(home.path()), None, None, false);
        let path = on_path.path().as_os_str();
        assert_eq!(
            typed_command_in(&["claude".into()], path, &extra, false, ""),
            Some("claude".into())
        );
        assert_eq!(
            typed_command_in(&["qwen".into()], path, &extra, false, ""),
            Some(bin.join("qwen").to_string_lossy().into_owned())
        );
        assert_eq!(typed_command_in(&["nothere".into()], path, &extra, false, ""), None);
    }
}
